// The gate decides when this page may talk to Sign-Speak:
// only after the person has agreed, and only with a publishable key.
// It has no DOM code, so `npm test` can check it.

const AGREED = "signback-agreed";
const KEY = "signback-key";

export function keyKind(value) {
  const v = String(value ?? "").trim();
  if (!v) return "empty";
  if (v.startsWith("s8k_sk_")) return "secret";
  if (/^s8k_pk_[\w-]{8,}$/.test(v)) return "publishable";
  return "unknown";
}

// A judging link ends in "#k=<publishable key>". Returns the key and the hash without it,
// so the caller can take the key out of the address bar.
export function readLink(hash) {
  const text = String(hash ?? "");
  const parts = text.replace(/^#/, "").split("&").filter(Boolean);
  const mine = parts.find((p) => p.startsWith("k="));
  if (mine === undefined) return { key: "", rest: text };
  let key = mine.slice(2);
  try { key = decodeURIComponent(key); } catch { /* keep it as typed */ }
  const others = parts.filter((p) => p !== mine);
  return { key: key.trim(), rest: others.length ? `#${others.join("&")}` : "" };
}

export class Gate {
  // `store` is sessionStorage in the browser: the answers last for one tab only.
  constructor(store, builtIn = "") {
    this.store = store;
    this.builtIn = keyKind(builtIn) === "publishable" ? String(builtIn).trim() : "";
  }

  get agreed() {
    return this.store.getItem(AGREED) === "yes";
  }
  agree() {
    this.store.setItem(AGREED, "yes");
  }

  get key() {
    return this.builtIn || this.store.getItem(KEY) || "";
  }
  // Says what kind of key was offered. Only a publishable key is kept.
  offer(value) {
    const kind = keyKind(value);
    if (kind === "publishable") this.store.setItem(KEY, String(value).trim());
    return kind;
  }
  forget() {
    this.store.removeItem(KEY);
  }

  get open() {
    return this.agreed && Boolean(this.key);
  }

  // Wrap fetch so that a mistake elsewhere still cannot send anything before consent.
  guard(fetchImpl) {
    return (...args) =>
      this.agreed
        ? fetchImpl(...args)
        : Promise.reject(new Error("Nothing is sent to Sign-Speak before you agree."));
  }
}
