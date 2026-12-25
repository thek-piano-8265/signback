// Small client for the Sign-Speak v1 REST API. Browser and Node 20+.
// Docs: https://docs.sign-speak.com

export class ApiError extends Error {
  constructor(status, body) {
    const e = body?.error ?? {};
    super(e.message || `Sign-Speak returned HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.code = e.code || `http_${status}`;
    this.requestId = body?.request_id;
  }
}

const FINAL = new Set(["completed", "failed", "canceled"]);
const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });

export class SignSpeak {
  constructor({ key, base = "https://api.sign-speak.com/v1", fetch: f, sleep = wait } = {}) {
    if (!key) throw new Error("A Sign-Speak key is needed.");
    this.key = key;
    this.base = base.replace(/\/$/, "");
    this.fetch = f ?? ((...a) => globalThis.fetch(...a));
    this.sleep = sleep;
  }

  async request(method, path, { json, form, headers = {}, signal, raw = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(this.base + path, {
        method,
        signal,
        headers: {
          Authorization: `Bearer ${this.key}`,
          ...(json ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: json ? JSON.stringify(json) : form,
      });
      if (res.ok) return raw ? res : res.status === 204 ? null : res.json();
      const body = await res.json().catch(() => null);
      const after = Number(res.headers.get("Retry-After"));
      // rate_limited carries Retry-After; quota_exceeded does not and will not clear by waiting.
      const retry = (res.status === 429 && after > 0) || res.status === 503;
      if (!retry || attempt >= 3) throw new ApiError(res.status, body);
      await this.sleep(Math.min(after > 0 ? after * 1000 : 1000 * 2 ** attempt, 20000), signal);
    }
  }

  // Create a background job, then poll it. The Idempotency-Key makes a retried create safe.
  async job(path, json, { signal, onStatus, timeoutMs = 240000 } = {}) {
    let job = await this.request("POST", path, {
      json, signal, headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    const started = Date.now();
    let gap = 700;
    try {
      while (!FINAL.has(job.status)) {
        onStatus?.(job.status);
        if (Date.now() - started > timeoutMs) throw new Error("This is taking too long. Please try again.");
        await this.sleep(gap, signal);
        gap = Math.min(gap * 1.25, 3000);
        job = await this.request("GET", `${path}/${job.id}`, { signal });
      }
    } catch (err) {
      // Stop paying for work nobody is waiting for.
      this.request("POST", `${path}/${job.id}/cancel`).catch(() => {});
      throw err;
    }
    if (job.status !== "completed") {
      throw new ApiError(200, { error: job.error ?? { code: job.status, message: `The job was ${job.status}.` } });
    }
    return job;
  }

  // Send `purpose` before `file`, then wait until the file is ready to be used as input.
  async upload(blob, { signal } = {}) {
    const form = new FormData();
    form.append("purpose", "input");
    form.append("file", blob, blob.type.includes("mp4") ? "clip.mp4" : "clip.webm");
    let file = await this.request("POST", "/files", { form, signal });
    for (let i = 0; file.status === "processing" && i < 60; i++) {
      await this.sleep(500, signal);
      file = await this.request("GET", `/files/${file.id}`, { signal });
    }
    if (file.status !== "ready") throw new Error(file.error?.message || "That video could not be read.");
    return file;
  }

  deleteFile(id) {
    return this.request("DELETE", `/files/${id}`);
  }

  // Signing in, English out (IRIS 5). `source` is the id of a file uploaded with upload(),
  // or an https link such as the output of sign(). The file_id that a generation returns
  // is not an input file, so a generated clip is read through its link.
  readSigning(source, { model = "iris.5.glance", hint, ...opts } = {}) {
    const input = /^https:\/\//.test(source) ? { url: source } : { file_id: source };
    return this.job("/sign/translations", { model, input, ...(hint ? { hint } : {}) }, opts);
  }

  // English in, a signing avatar out.
  sign(text, { avatar = "default-female", model = "slg.3.md", ...opts } = {}) {
    return this.job("/sign/generations", { model, input: { text }, avatar }, opts);
  }

  // Tell the model's makers what a phrase should have said.
  feedback(segmentId, rating, correction, comment) {
    return this.request("POST", "/feedback", {
      json: { segment_id: segmentId, rating, ...(correction ? { correction } : {}), ...(comment ? { comment } : {}) },
    });
  }
}
