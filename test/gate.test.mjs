import test from "node:test";
import assert from "node:assert/strict";
import { Gate, keyKind, readLink } from "../lib/gate.js";
import { SignSpeak } from "../lib/signspeak.js";

const PK = "s8k_pk_0123456789abcdef";
const SK = "s8k_sk_0123456789abcdef";

// sessionStorage for one tab, in memory
const tab = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("only a publishable key is a key for the browser", () => {
  assert.equal(keyKind(PK), "publishable");
  assert.equal(keyKind(`  ${PK} `), "publishable");
  assert.equal(keyKind(SK), "secret");
  assert.equal(keyKind("hello"), "unknown");
  assert.equal(keyKind(""), "empty");
  assert.equal(keyKind(undefined), "empty");
});

test("the judging link gives up its key and leaves the rest of the address alone", () => {
  assert.deepEqual(readLink(`#k=${PK}`), { key: PK, rest: "" });
  assert.deepEqual(readLink(`#top&k=${PK}`), { key: PK, rest: "#top" });
  assert.deepEqual(readLink(`#k=${encodeURIComponent(PK)}&x=1`), { key: PK, rest: "#x=1" });
  assert.deepEqual(readLink("#top"), { key: "", rest: "#top" });
  assert.deepEqual(readLink(""), { key: "", rest: "" });
});

test("a secret key is never kept", () => {
  const store = tab();
  const gate = new Gate(store);
  assert.equal(gate.offer(SK), "secret");
  assert.equal(gate.key, "");
  assert.equal(gate.offer("nonsense"), "unknown");
  assert.equal(gate.key, "");
  assert.equal(gate.offer(PK), "publishable");
  assert.equal(gate.key, PK);
  gate.forget();
  assert.equal(gate.key, "");
  // a secret key written into config.js by mistake is ignored too
  assert.equal(new Gate(tab(), SK).key, "");
});

test("the gate opens only with consent and a key", () => {
  const gate = new Gate(tab());
  assert.equal(gate.open, false);
  gate.offer(PK);
  assert.equal(gate.open, false);
  gate.agree();
  assert.equal(gate.open, true);
  // another tab starts closed
  assert.equal(new Gate(tab()).open, false);
});

test("nothing is sent to Sign-Speak before the person agrees", async () => {
  const gate = new Gate(tab());
  gate.offer(PK);
  let calls = 0;
  const api = new SignSpeak({
    key: gate.key,
    base: "https://api.example/v1",
    fetch: gate.guard(async () => { calls++; return reply({ id: "slg_1", status: "completed", output: { url: "https://clips.example/a.mp4" } }); }),
  });
  await assert.rejects(api.sign("Hello."), /before you agree/);
  await assert.rejects(api.readSigning("https://clips.example/a.mp4"), /before you agree/);
  await assert.rejects(api.feedback("seg_1", "good"), /before you agree/);
  assert.equal(calls, 0);
  gate.agree();
  const made = await api.sign("Hello.");
  assert.equal(made.output.url, "https://clips.example/a.mp4");
  assert.equal(calls, 1);
});

test("a generated clip is read through its link, an upload through its id", async () => {
  const sent = [];
  const api = new SignSpeak({
    key: PK,
    base: "https://api.example/v1",
    fetch: async (url, init) => { sent.push(JSON.parse(init.body)); return reply({ id: "slrtx_1", status: "completed", text: "Hello.", segments: [] }); },
  });
  await api.readSigning("https://clips.example/a.mp4?sig=1", { model: "iris.5.gaze", hint: "Mr. Alvarez" });
  await api.readSigning("file_123");
  assert.deepEqual(sent[0], { model: "iris.5.gaze", input: { url: "https://clips.example/a.mp4?sig=1" }, hint: "Mr. Alvarez" });
  assert.deepEqual(sent[1], { model: "iris.5.glance", input: { file_id: "file_123" } });
});
