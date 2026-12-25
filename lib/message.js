// The message is a row of phrases. Nothing leaves the page until the signer has approved every one.

const CONTRACTIONS = {
  "can't": "cannot", "won't": "will not", "don't": "do not", "doesn't": "does not", "didn't": "did not",
  "isn't": "is not", "aren't": "are not", "wasn't": "was not", "i'm": "i am", "it's": "it is", "i've": "i have",
  "i'll": "i will", "we're": "we are", "they're": "they are", "haven't": "have not", "hasn't": "has not",
};
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

export function normalize(text) {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[a-z]+'[a-z]+/g, (w) => CONTRACTIONS[w] ?? w)
    .replace(/\bcan not\b/g, "cannot")
    .replace(/(\d)[:.](\d)/g, "$1_$2")
    .replace(/[^a-z0-9_' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (NUMBER_WORDS.includes(w) ? String(NUMBER_WORDS.indexOf(w)) : w))
    .join(" ");
}

export const sameMeaningOnPaper = (a, b) => normalize(a) === normalize(b);

// Two models split the same clip in their own places. Join spans that share time into one phrase.
export function alignReadings(first, second, slack = 0.15) {
  const spans = [
    ...first.map((s) => ({ ...s, side: "first" })),
    ...second.map((s) => ({ ...s, side: "second" })),
  ].sort((x, y) => x.start - y.start || x.end - y.end);
  const groups = [];
  for (const s of spans) {
    const g = groups.at(-1);
    if (g && s.start < g.end - slack) {
      g.end = Math.max(g.end, s.end);
      g[s.side].push(s);
    } else {
      groups.push({ start: s.start, end: s.end, first: [], second: [], [s.side]: [s] });
    }
  }
  return groups.map((g) => makePhrase(g));
}

export function makePhrase({ start, end, first, second }) {
  const readings = [];
  for (const side of [first, second]) {
    const text = side.map((s) => s.text.trim()).filter(Boolean).join(" ");
    if (!text) continue;
    if (readings.some((r) => sameMeaningOnPaper(r.text, text))) continue;
    readings.push({ text, segmentIds: side.map((s) => s.id) });
  }
  // One model saw signing here and the other saw nothing: that is a disagreement too.
  const oneSided = !first.length || !second.length;
  return { start, end, readings, doubtful: readings.length > 1 || oneSided, approved: null, via: null };
}

// Which words of `text` are missing from `other`? The page marks them, so the eye goes straight
// to the place where two readings part. Spelling that normalize() treats as equal is not marked.
export function markDifferences(text, other) {
  const split = (t) => t.trim().split(/\s+/).filter(Boolean);
  const parts = (ws) => ws.flatMap((w, i) => normalize(w).split(" ").filter(Boolean).map((t) => ({ t, i })));
  const words = split(text);
  const a = parts(words), b = parts(split(other));
  // longest common subsequence of the normalized words
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      L[i][j] = a[i].t === b[j].t ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  const differs = new Set();
  for (let i = 0, j = 0; i < a.length;) {
    if (j < b.length && a[i].t === b[j].t) { i++; j++; }
    else if (j < b.length && L[i][j + 1] >= L[i + 1][j]) j++;
    else differs.add(a[i++].i);
  }
  return words.map((w, i) => ({ text: w, differs: differs.has(i) }));
}
// The details that change what happens next if they are wrong.
const DETAILS = [
  ["a “not”", /\b(no|not|never|none|nothing|without|cannot|\w+n['’]t)\b/i],
  ["a time", /\b(\d{1,2}(:\d{2})?\s?(a\.?m\.?|p\.?m\.?)|\d{1,2}:\d{2}|noon|midnight|o['’]clock)/i],
  ["a day", /\b(today|tonight|tomorrow|yesterday|(mon|tues|wednes|thurs|fri|satur|sun)day|(january|february|march|april|june|july|august|september|october|november|december)\b)/i],
  ["an amount", /([$€£]\s?\d|\b\d+(\.\d+)?\s?(dollars|percent|mg|ml|miles|hours?|minutes?|days?|weeks?)\b)/i],
  ["a number", /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i],
];
export function detailsToCheck(text) {
  const found = DETAILS.filter(([, rx]) => rx.test(text)).map(([name]) => name);
  // A time or an amount already covers the bare number inside it.
  return found.some((n) => n === "a time" || n === "an amount") ? found.filter((n) => n !== "a number") : found;
}

export function approve(phrase, text, via) {
  const clean = text.trim();
  if (!clean) throw new Error("There is nothing to approve in this phrase.");
  return { ...phrase, approved: clean, via };
}
export const reopen = (phrase) => ({ ...phrase, approved: null, via: null });

export function release(phrases) {
  if (!phrases.length || phrases.some((p) => !p.approved)) return null;
  return phrases.map((p) => p.approved).join(" ");
}

// What to report to the API's feedback endpoint once the signer has decided.
export function feedbackFor(phrase) {
  if (!phrase.approved) return [];
  return phrase.readings.flatMap((r) => {
    const good = sameMeaningOnPaper(r.text, phrase.approved);
    // A correction for the whole phrase can only be pinned to a reading made of one segment.
    if (!good && r.segmentIds.length > 1) return r.segmentIds.map((id) => ({ id, rating: "bad" }));
    return r.segmentIds.map((id) => (good ? { id, rating: "good" } : { id, rating: "bad", correction: phrase.approved }));
  });
}
