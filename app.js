import { KEY, BASE } from "./config.js";
import { SignSpeak } from "./lib/signspeak.js";
import { Gate, readLink } from "./lib/gate.js";
import { openCamera, closeCamera, record } from "./lib/camera.js";
import { alignReadings, approve, detailsToCheck, feedbackFor, markDifferences, release, reopen } from "./lib/message.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const SAMPLE = "Hello Mr. Alvarez. The heat in my apartment is not working. Please come before 9 am tomorrow.";
// A fast reader and a careful one. Where they differ, the signer decides.
const READERS = ["iris.5.glance", "iris.5.gaze"];

let api = null;
let run = null; // { files, clipUrl, who, sample, phrases, signed, abort, sent }

function say(text, bad = false, busy = false) {
  $("status").textContent = text;
  $("status").classList.toggle("bad", bad);
  $("status").classList.toggle("busy", busy);
}

// ---- the gate: a publishable key and the person's consent come before any call ----
const gate = new Gate(sessionStorage, KEY);
const KEY_HELP = {
  secret: "That is a secret key. Signback refuses secret keys. Please use a publishable key (it starts with s8k_pk_).",
  unknown: "That does not look like a Sign-Speak publishable key. It should start with s8k_pk_.",
};
// A judging link carries a key after "#k=". Keep it for this tab and take it out of the address bar at once.
const link = readLink(location.hash);
let keyProblem = "";
if (link.key) {
  history.replaceState(null, "", location.pathname + location.search + link.rest);
  keyProblem = KEY_HELP[gate.offer(link.key)] ?? "";
}

function show(id) {
  for (const s of ["nokey", "consent", "start"]) $(s).hidden = s !== id;
  const heading = $(id).querySelector("h2");
  if (heading) return heading.focus();
  // The start screen has no heading of its own. Go back to the top and put focus on the first action,
  // so that nobody is left half way down the page with focus on a button that is gone.
  scrollTo(0, 0);
  $("rec").focus({ preventScroll: true });
}
function route() {
  if (!gate.key) {
    api = null;
    $("keyerror").textContent = keyProblem;
    return show("nokey");
  }
  if (!gate.agreed) return show("consent");
  api = new SignSpeak({ key: gate.key, base: BASE, fetch: gate.guard((...a) => fetch(...a)) });
  show("start");
}
$("keyform").onsubmit = (e) => {
  e.preventDefault();
  keyProblem = KEY_HELP[gate.offer($("key").value)] ?? "";
  $("key").value = "";
  route();
};
$("consentform").onsubmit = (e) => {
  e.preventDefault();
  if (!$("agree").checked) return;
  gate.agree();
  route();
};

const explain = (err) => {
  if (err.name === "NotAllowedError") return "The camera is blocked. Allow it in your browser, or try the sample.";
  if (err.name === "NotFoundError") return "No camera was found. Try the sample.";
  if (err.code === "invalid_api_key") return "Sign-Speak did not accept this key.";
  if (err.code === "quota_exceeded" || err.code === "insufficient_credits") return "This demo has used up its Sign-Speak credit.";
  return err.message || "Something went wrong. Please try again.";
};

// The signed "how to start" clip shows only while nothing else is going on.
function tidy() {
  $("howstart").hidden = !$("stage").hidden || !$("check").hidden || !$("preview").hidden;
}
// While the readers work, the person watches the clip that is being read.
function preview(src) {
  $("preview").replaceChildren(...(src ? [clip(run.who, src)] : []));
  $("preview").hidden = !src;
  tidy();
}

// ---- recording ----
async function capture() {
  $("rec").disabled = true;
  $("stage").hidden = false;
  tidy();
  try {
    const stream = await openCamera($("cam"));
    for (const n of ["3", "2", "1"]) {
      $("count").textContent = n;
      await new Promise((r) => setTimeout(r, 800));
    }
    $("count").textContent = "";
    $("light").hidden = false;
    const rec = record(stream);
    $("rec").textContent = "Done signing";
    $("rec").onclick = rec.stop;
    $("rec").disabled = false;
    $("rec").focus();
    return await rec.done;
  } finally {
    $("light").hidden = true;
    $("count").textContent = "";
    $("rec").textContent = "Sign a message";
    $("rec").onclick = startCamera;
    $("rec").disabled = false;
    closeCamera($("cam"));
    $("stage").hidden = true;
    tidy();
  }
}

async function startCamera() {
  try {
    say("Look at the camera. Recording starts after the count.");
    $("sample").disabled = true;
    const blob = await capture();
    begin(URL.createObjectURL(blob), "You");
    await read(blob);
  } catch (err) {
    fail(err);
  } finally {
    $("sample").disabled = false;
  }
}

async function startSample() {
  try {
    begin(null, "Sample signer (avatar)");
    run.sample = true;
    say("Making the sample: an avatar is signing a short message. This takes about 20 seconds.", false, true);
    const made = await api.sign(SAMPLE, { avatar: "default-male", signal: run.abort.signal });
    run.clipUrl = made.output.url;
    // A generated clip is read through its link. Its file_id is not an input file.
    await read(made.output.url);
  } catch (err) {
    fail(err);
  }
}

function begin(clipUrl, who) {
  reset();
  run = { files: [], clipUrl, who, sample: false, phrases: [], signed: new Map(), abort: new AbortController(), sent: false };
  $("rec").disabled = $("sample").disabled = true;
}
function fail(err) {
  if (err.name !== "AbortError") say(explain(err), true);
  $("rec").disabled = $("sample").disabled = false;
  $("preview").replaceChildren();
  $("preview").hidden = true;
  tidy();
  if (err.code === "invalid_api_key") {
    gate.forget();
    keyProblem = "Sign-Speak did not accept that key.";
    route();
  }
}

// ---- reading and signing back ----
function drop(mine, id) {
  mine.files = mine.files.filter((f) => f !== id);
  api.deleteFile(id).catch(() => {});
}
// `input` is a recording (a Blob) or the link of a generated clip.
// A recording is uploaded, read by both readers, and deleted again straight away.
async function readings(mine, input, hint) {
  const both = async (source) => {
    say("Two readers are looking at the signing. This can take half a minute.", false, true);
    const got = await Promise.allSettled(
      READERS.map((model) => api.readSigning(source, { model, hint, signal: mine.abort.signal })),
    );
    const ok = got.filter((g) => g.status === "fulfilled").map((g) => g.value);
    if (!ok.length) throw got[0].reason;
    // If one reader failed, every phrase is marked as seen by one reader only.
    return alignReadings(ok[0].segments ?? [], ok[1]?.segments ?? []);
  };
  if (typeof input === "string") return both(input);
  say("Sending your video.", false, true);
  const file = await api.upload(input, { signal: mine.abort.signal });
  mine.files.push(file.id);
  try {
    return await both(file.id);
  } finally {
    drop(mine, file.id);
  }
}

async function read(input) {
  const mine = run;
  preview(mine.clipUrl);
  const phrases = await readings(mine, input, $("hint").value.trim());
  if (mine !== run) return;
  if (!phrases.length) throw new Error("No signing was found in this video. Please try again with your hands in view.");
  mine.phrases = phrases;
  preview(null);
  $("samplenote").hidden = !mine.sample;
  $("samplenote").textContent = mine.sample
    ? `The sample signer signed: “${SAMPLE}” A real signer knows what they meant. Here it is shown so that you can judge each reading.`
    : "";
  $("check").hidden = false;
  tidy();
  $("rec").disabled = $("sample").disabled = false;
  draw();
  $("checktitle").focus();
  say(mine.phrases.some((p) => p.readings.length > 1)
    ? "The two readers disagree in places. Pick the one that matches."
    : "Watch each phrase and say if it is right.");
  await Promise.all(mine.phrases.map((p) => signBack(mine, p)));
}

async function signBack(mine, phrase) {
  // Phrases can move or be replaced while a clip is being made, so find the row again each time.
  const row = () => mine.phrases.findIndex((p) => p.readings === phrase.readings);
  await Promise.all(phrase.readings.map(async (r) => {
    if (r.video) return;
    try {
      r.video = await signed(mine, r.text);
    } catch (err) {
      if (err.name === "AbortError") return;
      r.failed = true;
    }
    if (mine === run && row() >= 0) draw(row());
  }));
}

// The same words are signed only once per message, however often they come up.
function signed(mine, text) {
  if (!mine.signed.has(text)) {
    mine.signed.set(text, api.sign(text, { signal: mine.abort.signal }).then(
      (made) => made.output.url,
      (err) => { mine.signed.delete(text); throw err; },
    ));
  }
  return mine.signed.get(text);
}

// Clips play only while they are on screen, so a long message does not play everything at once.
// People who asked their device for less motion press play themselves.
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const inView = new IntersectionObserver((seen) => {
  for (const s of seen) {
    if (!s.isIntersecting) s.target.pause();
    else if (!calm) s.target.play().catch(() => {});
  }
}, { threshold: 0.2 });

// Loop one phrase of a longer clip. A very short phrase gets a little of what comes
// before and after it, so that there is something to watch.
function loopPart(video, start, end) {
  const pad = Math.max(0, (1.2 - (end - start)) / 2);
  const from = Math.max(0, start - pad);
  const to = end + pad;
  video.addEventListener("loadedmetadata", () => { video.currentTime = from; });
  video.addEventListener("timeupdate", () => {
    if (video.currentTime >= to || video.currentTime < from - 0.3) video.currentTime = from;
  });
}

function clip(caption, src, range) {
  const v = el("video", { muted: true, playsInline: true, controls: true, loop: true, preload: "metadata" });
  v.setAttribute("aria-label", caption);
  // Sign-Speak serves generated clips without a video content type, so say what they are.
  const source = el("source", { src });
  if (!src.startsWith("blob:")) source.type = "video/mp4";
  // Links to generated clips stop working after about an hour.
  source.addEventListener("error", () => {
    v.replaceWith(el("div", { className: "waiting", textContent: "This clip is no longer available. Start over to make it again." }));
  });
  v.append(source);
  if (range) loopPart(v, range.start, range.end);
  inView.observe(v);
  return el("figure", {}, el("figcaption", { textContent: caption }), v);
}

function drawPhrase(p, i) {
  const li = el("li", { className: "phrase" + (p.approved ? " done" : p.doubtful ? " doubt" : "") });
  if (p.approved) {
    li.append(el("span", { className: "tag state", textContent: "✓ Approved by you" }), el("p", { textContent: p.approved }));
    li.append(el("button", { textContent: "Change", onclick: () => update(i, reopen(p)) }));
    return li;
  }
  if (p.readings.length > 1) li.append(el("span", { className: "tag", textContent: "The readers disagree" }));
  else if (p.doubtful) li.append(el("span", { className: "tag", textContent: "Only one reader saw this" }));
  const details = [...new Set(p.readings.flatMap((r) => detailsToCheck(r.text)))];
  if (details.length) li.append(el("span", { className: "tag", textContent: `Look for: ${details.join(", ")}` }));

  const clips = el("div", { className: "clips" });
  if (p.clip ?? run.clipUrl) clips.append(clip(run.who, p.clip ?? run.clipUrl, p.clip ? null : p));
  p.readings.forEach((r, k) => {
    const name = p.readings.length > 1 ? `Understood ${k ? "B" : "A"}` : "Understood";
    const fig = r.video
      ? clip(name, r.video)
      : el("figure", {}, el("figcaption", { textContent: name }),
          el("div", { className: "waiting", textContent: r.failed ? "Could not sign this one. Read the words instead." : "Signing it back…" }));
    // Where two readings differ, the differing words are marked.
    const words = el("p", { className: "words" });
    if (p.readings.length > 1) {
      words.append(...markDifferences(r.text, p.readings[1 - k].text)
        .flatMap((w, n) => [n ? " " : "", w.differs ? el("mark", { textContent: w.text }) : w.text]));
    } else words.textContent = r.text;
    fig.append(words,
      el("button", { className: "main", disabled: !r.video && !r.failed, textContent: p.readings.length > 1 ? "This is me" : "Yes, that is what I signed",
        onclick: () => update(i, approve(p, r.text, "reading")) }));
    clips.append(fig);
  });
  li.append(clips);

  const row = el("div", { className: "row" });
  row.append(el("button", { textContent: p.readings.length > 1 ? "Neither. Sign it again" : "No. Sign it again", onclick: () => redo(p) }));
  row.append(el("button", { textContent: "Fix the words", onclick: () => typeIt(li, p, i) }));
  row.append(el("button", { textContent: "Leave this out", onclick: () => { run.phrases.splice(run.phrases.indexOf(p), 1); draw(); } }));
  li.append(row);
  return li;
}

function typeIt(li, p, i) {
  const input = el("input", { value: p.readings[0]?.text ?? "", ariaLabel: "Correct words for this phrase" });
  const form = el("form", { className: "row" }, input, el("button", { className: "main", textContent: "Use these words" }));
  form.onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) update(i, approve(p, input.value, "typed")); };
  li.lastElementChild.replaceWith(form);
  input.focus();
}

// Sign one phrase again. The new take replaces only that phrase.
async function redo(phrase) {
  const mine = run;
  try {
    $("sample").disabled = true;
    $("start").scrollIntoView({ block: "start" });
    say("Sign only that phrase again.");
    const blob = await capture();
    const fresh = await readings(mine, blob);
    if (mine !== run) return;
    const at = mine.phrases.indexOf(phrase);
    if (at < 0) return;
    if (!fresh.length) throw new Error("No signing was found in the new take. The old phrase is still here.");
    const clipUrl = URL.createObjectURL(blob);
    fresh.forEach((p) => { p.clip = clipUrl; });
    mine.phrases.splice(at, 1, ...fresh);
    draw();
    say("Here is the new take.");
    document.querySelectorAll(".phrase")[at]?.scrollIntoView({ block: "center" });
    await Promise.all(fresh.map((p) => signBack(mine, p)));
  } catch (err) {
    fail(err);
  } finally {
    $("sample").disabled = false;
  }
}

function update(i, phrase) {
  run.phrases[i] = phrase;
  draw(i);
}

function draw(only) {
  const list = $("phrases");
  if (only !== undefined && list.children[only] && list.children.length === run.phrases.length) {
    list.children[only].replaceWith(drawPhrase(run.phrases[only], only));
  } else list.replaceChildren(...run.phrases.map(drawPhrase));
  const text = release(run.phrases);
  const left = run.phrases.filter((p) => !p.approved).length;
  $("final").textContent = text ?? "";
  $("share").disabled = $("show").disabled = !text;
  $("why").textContent = text ? "You approved every phrase." : `${left} ${left === 1 ? "phrase" : "phrases"} left to approve before you can share.`;
}

// Runs once, when the approved message leaves the page (shared or shown to someone).
// The signer's choices go back to Sign-Speak as feedback on each reading.
async function finish() {
  if (run.sent) return;
  const mine = run;
  mine.sent = true;
  const notes = mine.phrases.flatMap(feedbackFor);
  const comment = mine.sample ? "Signback sample: the clip was a Sign-Speak avatar signing a set sentence." : undefined;
  const done = await Promise.allSettled([
    ...notes.map((n) => api.feedback(n.id, n.rating, n.correction, comment)),
    ...mine.files.splice(0).map((id) => api.deleteFile(id)),
  ]);
  if (mine === run && notes.length && done.some((d) => d.status === "fulfilled")) {
    $("why").textContent = "You approved every phrase. Your choices were sent to Sign-Speak as feedback.";
  }
}
$("share").onclick = async () => {
  const text = release(run.phrases);
  if (!text) return;
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); say("Copied. Paste it anywhere."); }
    finish();
  } catch (err) {
    if (err.name !== "AbortError") say("Sharing did not work here. Use “Show it large” instead.", true);
  }
};
$("show").onclick = () => {
  const text = release(run.phrases);
  if (!text) return;
  $("bigtext").textContent = text;
  $("big").showModal();
  finish();
};
$("bigclose").onclick = () => $("big").close();
function reset() {
  if (run) {
    run.abort.abort(new DOMException("Started over", "AbortError"));
    run.files.forEach((id) => api.deleteFile(id).catch(() => {}));
  }
  run = null;
  $("check").hidden = true;
  $("phrases").replaceChildren();
  $("preview").replaceChildren();
  $("preview").hidden = true;
  tidy();
  say("");
}
$("again").onclick = () => { reset(); $("rec").focus(); };
$("rec").onclick = startCamera;
$("sample").onclick = startSample;
route();
