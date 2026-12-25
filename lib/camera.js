// Camera helpers. 640x480 is the size the API docs suggest for speed.
export async function openCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false,
  });
  video.srcObject = stream;
  await video.play();
  return stream;
}

export function closeCamera(video) {
  video.srcObject?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}

// Returns { stop, done }. `done` resolves with a Blob.
export function record(stream, { maxMs = 30000 } = {}) {
  const type = ["video/mp4", "video/webm;codecs=vp8", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 2_000_000 } : undefined);
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const done = new Promise((resolve, reject) => {
    rec.onstop = () => resolve(new Blob(parts, { type: (rec.mimeType || "video/webm").split(";")[0] }));
    rec.onerror = (e) => reject(e.error ?? new Error("Recording failed."));
  });
  rec.start(250);
  const timer = setTimeout(() => stop(), maxMs);
  const stop = () => { clearTimeout(timer); if (rec.state !== "inactive") rec.stop(); };
  return { stop, done };
}
