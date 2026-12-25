import test from "node:test";
import assert from "node:assert/strict";
import { alignReadings, approve, detailsToCheck, feedbackFor, markDifferences, normalize, release, reopen, sameMeaningOnPaper } from "../lib/message.js";

const seg = (id, start, end, text) => ({ id, start, end, text });

test("small spelling differences are not disagreements", () => {
  assert.ok(sameMeaningOnPaper("I can't come at two.", "I cannot come at 2"));
  assert.ok(!sameMeaningOnPaper("I can come at 2", "I can't come at 2"));
  assert.notEqual(normalize("9:30"), normalize("930"));
});

test("readings that share time become one phrase", () => {
  const p = alignReadings(
    [seg("a1", 0, 2, "Hello."), seg("a2", 2.1, 5, "The heat is off.")],
    [seg("b1", 0, 2.05, "Hello"), seg("b2", 2.1, 3.4, "The heat"), seg("b3", 3.4, 5.1, "is on.")],
  );
  assert.equal(p.length, 2);
  assert.equal(p[0].doubtful, false);
  assert.equal(p[0].readings.length, 1);
  assert.equal(p[1].doubtful, true);
  assert.deepEqual(p[1].readings.map((r) => r.text), ["The heat is off.", "The heat is on."]);
  assert.deepEqual(p[1].readings[1].segmentIds, ["b2", "b3"]);
});

test("a phrase only one model saw is doubtful", () => {
  const p = alignReadings([seg("a1", 0, 2, "Hello.")], []);
  assert.equal(p[0].doubtful, true);
});

test("details that change the outcome are named", () => {
  assert.deepEqual(detailsToCheck("Do not come."), ["a “not”"]);
  assert.deepEqual(detailsToCheck("Come at 9:30 am tomorrow"), ["a time", "a day"]);
  assert.deepEqual(detailsToCheck("Bring two forms"), ["a number"]);
  assert.deepEqual(detailsToCheck("I may move in"), []);
});

test("nothing is released until every phrase is approved", () => {
  let p = alignReadings([seg("a1", 0, 1, "Hi."), seg("a2", 2, 3, "It leaks.")], [seg("b1", 0, 1, "Hi."), seg("b2", 2, 3, "It leaks.")]);
  assert.equal(release(p), null);
  assert.equal(release([]), null);
  p = p.map((x) => approve(x, x.readings[0].text, "reading"));
  assert.equal(release(p), "Hi. It leaks.");
  p[1] = reopen(p[1]);
  assert.equal(release(p), null);
  assert.throws(() => approve(p[0], "  ", "typed"));
});

test("feedback rates both readings and corrects the wrong one", () => {
  const [p] = alignReadings([seg("a", 0, 1, "I can come.")], [seg("b", 0, 1, "I can't come.")]);
  assert.deepEqual(feedbackFor(p), []);
  assert.deepEqual(feedbackFor(approve(p, "I can't come.", "reading")), [
    { id: "a", rating: "bad", correction: "I can't come." },
    { id: "b", rating: "good" },
  ]);
});

test("a reading that drops the word not is put in front of the signer", () => {
  const [p] = alignReadings([seg("a", 0, 2, "The heat is working.")], [seg("b", 0, 2, "The heat is not working.")]);
  assert.equal(p.doubtful, true);
  assert.deepEqual(p.readings.map((r) => r.text), ["The heat is working.", "The heat is not working."]);
  assert.equal(release([p]), null);
});

const marked = (a, b) => markDifferences(a, b).filter((w) => w.differs).map((w) => w.text);

test("only the words that differ between two readings are marked", () => {
  assert.deepEqual(marked("Please come before 9 tomorrow.", "Please come before 9."), ["tomorrow."]);
  assert.deepEqual(marked("Please come before 9.", "Please come before 9 tomorrow."), []);
  assert.deepEqual(marked("The thing in my apartment isn't working.", "The heat in my apartment is not working."), ["thing"]);
  assert.deepEqual(marked("The heat in my apartment is not working.", "The thing in my apartment isn't working."), ["heat"]);
  assert.deepEqual(marked("The heat is working.", "The heat is not working."), []);
  assert.deepEqual(marked("The heat is not working.", "The heat is working."), ["not"]);
  assert.deepEqual(marked("Lvaux.", "Alvarez."), ["Lvaux."]);
  assert.deepEqual(marked("Come at nine", "Come at 9"), []);
});

test("marking keeps every word of the reading, in order", () => {
  const text = "When you're done, press the button again.";
  assert.equal(markDifferences(text, "When you finish, press the button again.").map((w) => w.text).join(" "), text);
  assert.deepEqual(marked(text, "When you finish, press the button again."), ["you're", "done,"]);
  assert.deepEqual(markDifferences("", "Hello"), []);
});