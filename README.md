# Signback

Sign a message in ASL. See what the software understood, signed back to you. Approve it, then share it.

Signback was built for the IRIS 5 Hackathon. It runs in the browser, with no build step and no server of its own. Every language step is done by the Sign-Speak API.

## Why

When you dictate a message, you see your words before you press send. A signer who uses sign-to-text gets that check only in written English. Signback gives the check in ASL. Two IRIS 5 models read the signing, an avatar signs each reading back, and nothing can be shared until the signer has approved every phrase.

## Try it

**Judges:** open the prototype link in the submission form. It ends in `#k=...`. That is a publishable key with a credit cap, made only for judging. The page keeps the key for that tab and takes it out of the address bar.

1. Read the first screen and agree. Nothing is sent to Sign-Speak before that.
2. Press **No camera? Try a sample**. An avatar signs a short message to a landlord, and that clip goes through the same steps as a recording. It takes about a minute.
3. Watch each phrase. Where the two readers differ, the differing words are marked. Pick the reading that matches, or fix the words.
4. When every phrase is approved, **Share message** and **Show it large** open.

With a camera, press **Sign a message**, sign, then press **Done signing**. "Sign it again" replaces one phrase and keeps the rest.

Opened without a key, the page only says what it is and offers a field for your own publishable key. The deployed page carries no key, so it is not a public service.

## Run it yourself

You need Node 20 or newer and a Sign-Speak **publishable** key (`s8k_pk_...`).

```
npm test        # 15 unit tests, no network
npm start       # serves this folder at http://localhost:8080
```

Then open `http://localhost:8080/#k=YOUR_PUBLISHABLE_KEY`, or open the page and paste the key into the field.

There is no build step and the app has no dependencies. `npm start` uses `npx http-server` to serve the files. Any static host will do.

`config.js` ships with an empty key on purpose. Secret keys (`s8k_sk_`) are refused by the code, because they do not belong in a browser.

## How it works

| Step | Code | Sign-Speak API |
|---|---|---|
| Consent comes first. A wrapper around `fetch` rejects every call until the person has agreed. | `lib/gate.js` | none |
| The recording is uploaded. | `upload` in `lib/signspeak.js` | `POST /files` |
| Two models read the same clip. | `readSigning` | `POST /sign/translations` with `iris.5.glance` and with `iris.5.gaze` |
| The upload is deleted as soon as the readings are back. | `deleteFile` | `DELETE /files/{id}` |
| The readings are paired by segment time. A phrase is flagged when the two differ in more than spelling. The differing words are marked, and details that deserve a second look are named: a "not", a time, a day, an amount, a number. | `lib/message.js` | none |
| Each reading is signed back by an avatar. | `sign` | `POST /sign/generations` with `slg.3.md` |
| The signer picks a reading, signs the phrase again, fixes the words, or leaves the phrase out. Sharing stays locked until every phrase is approved. | `lib/message.js`, `app.js` | the same calls for a new take |
| When the message is shared, the signer's choices go back as feedback: a rating for each reading, and the corrected words where there are any. | `feedback` | `POST /feedback` |

The sample needs no camera. `POST /sign/generations` makes a clip of an avatar signing a set sentence, and that clip is read through its link.

The three "in ASL" clips on the page (`signs/`) were also made with `POST /sign/generations`. `signs/readback.json` holds the text that was signed and what both IRIS 5 models read back from each clip. The written text on the page is the full version.

## What has been checked

- `npm test` covers the consent gate, the key rules, pairing readings by time, the approval lock, the feedback that is sent, and the marking of differing words. One test is a reading that drops the word "not".
- The whole flow was run against the live API in Chrome on a desktop, by script: the sample path, and the recording path with a video file fed in as the camera. That video showed avatar signing, not a person.

Not checked yet: phones, Safari and Firefox, screen readers, and use by Deaf signers. The last one matters most.

## Privacy

- The video you record goes to Sign-Speak to be read. Signback asks Sign-Speak to delete it as soon as it has been read. Your own clip is shown from your device.
- The words that were read go to Sign-Speak again to be signed back. When you share the message, your choices go to Sign-Speak as feedback.
- Signback has no server and keeps nothing. Your agreement and the key last for one browser tab.
- Sign-Speak's terms let it use what it receives to run and improve its services, including to train its AI. The first screen says so before anything is sent.

## Limits

- Two models can make the same mistake. That is why the signer checks every phrase, not only the ones the models disagree on.
- The avatar's signing can be wrong too. If a phrase looks odd, sign it again or fix the words.
- Links to generated clips stop working after about an hour. Start over to make them again.
- Signback is for short everyday messages. It is not an interpreter, and it is not for medical, legal, financial or emergency matters.

The signing avatars and the models are Sign-Speak's.
