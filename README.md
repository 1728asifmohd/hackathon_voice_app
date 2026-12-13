# Bayaan

Bayaan turns spoken statements in police stations and courts into a word-for-word written record. The speaker talks in Bhojpuri, Maithili, Awadhi or Hindi. The app flags what it is unsure about, reads every sentence back, and cannot be signed until the speaker has confirmed each one.

Live: https://bayaan-two.vercel.app (server speech is on; use Chrome on a phone or laptop).

## Start

```
docker compose up --build
```

Open http://localhost:3000. The demos need no key and no `.env` file.

Without Docker, use Node 20 or newer: `node server.js`. There are no npm dependencies.

## Try it in three minutes

1. On the home screen, choose **Bhojpuri FIR: stolen motorcycle**, then **Start**. The app asks for consent aloud; say "haan" or press **Speaker agreed**.
2. Press **Start** on the mic button. Watch the speaker correct "दस तारीख" to "बारह तारीख", and the noise warning at about 0:35. **Skip to review** jumps ahead.
3. In **Review**, the box at the top shows what was checked. Press **Next one** to go through each flag: play the clip, then pick, type or confirm. **Why flagged?** gives the reason. Or press **Check by voice** and answer each flag by speaking (see below).
4. Press **Read back**. The app reads each sentence and listens; say "haan" or "nahi", or press the buttons.
5. Sign for both people, then download the PDF. In a police witness statement only the officer signs (BNSS section 181).

The Maithili demo adds overlapping speech and a field that was never spoken, shown as "Not mentioned". **How it works** (in the footer and in Review) lists every step, what runs on the phone, what calls an API, and what happens if that fails.

## Voice steps

| Step | Say | Otherwise |
| --- | --- | --- |
| Consent | "haan" / "nahi" | **Speaker agreed** button |
| Review, each flag | "sahi hai" (confirm), the right word (correct), "agla" (skip), "dobara" (play again), "saaf nahi" (leave as unclear), "band karo" (stop) | Tap, pick or type |
| Read-back, each sentence | "haan" / "nahi" | **Haan** / **Nahi** buttons |

An answer that is not understood is asked again, then left to the buttons. It is never taken as "haan". Every voice answer is written to the edit log.

## Live speech

| Mode | Key | Where audio goes |
| --- | --- | --- |
| Browser speech (Hindi) | none | In Chrome, to Google's recogniser |
| Server speech API | `SARVAM_API_KEY` | To Sarvam AI through this server |
| Record only | none | Stays on the device |

For the server mode, copy `.env.example` to `.env`, set the key and restart. On Vercel, add `SARVAM_API_KEY` as an environment variable of type Secret. The key never reaches the browser.

If server speech fails twice in a row, or the key, quota or network is gone, the app switches to browser speech, then to record only. The switch is shown on screen and written to the log.

The read-back voice uses, in order: the prepared demo audio, the phone's Hindi voice, the server voice (`/api/speak`, cached so **Repeat** is free), and finally asks the officer to read aloud.

Raw audio is always saved on the device as WAV, in pieces during recording, so a closed tab does not lose it. The microphone needs `localhost` or https.

## How doubt is measured

- **Server mode:** the API returns no word confidence, so the same audio is transcribed twice with different settings. Words that differ are marked below 80%.
- **Browser mode:** the recogniser's alternatives are compared with each other, and its own confidence is used as a ceiling.
- **Always confirmed:** names, dates, times, amounts, numbers, phone numbers, vehicle numbers and addresses that the app recognises.
- **Form fields:** copied from spoken words only. Nothing is inferred.

## Known limits

- Bhojpuri and Awadhi have no model in the speech API used, so the Hindi model reads them. Expect more flags. Accuracy on real speakers has not been measured.
- Two people speaking at once is marked by the operator in live mode. Automatic detection is not built.
- On Android, Chrome may not share the microphone between recording and browser speech. Audio is kept and can be typed later.
- Language detection, names and places use word lists, so some will be missed.
- Without a key, the Hindi column is a labelled word-by-word draft for dialects. English shows "key not set".
- The downloaded PDF has image pages. **Print / searchable PDF** gives searchable text.
- Not yet tested on many phone models. Voice review takes about 10 to 15 seconds per flag.
- The officer name is a demo login. Data is kept, unencrypted, in this browser. The hashes show later changes only if a copy is kept elsewhere. A thumb mark is not a biometric.
- The prototype is an assistant to the official writer. It is not an approved legal process.

## Code

- `server.js`: static files, and the API routes for Docker / `node server.js`
- `lib/api.js`: the speech (`/api/transcribe`), translation (`/api/translate`) and read-back voice (`/api/speak`) proxy, with a rate limit and timeouts, shared by `server.js` and the Vercel functions in `api/`
- `public/js/stt.js`: server and browser speech, the fallback, and short spoken answers
- `public/js/nlp.js`: language, entity, confidence, correction, flag-reason, voice-command and sign-off rules
- `public/js/views/`: the screens; `how.js` is the How it works screen
- `public/demos/`: demo transcripts
- `test/`: run with `npm test`
- `tools/make_audio.py`: rebuilds the synthetic demo audio

## Credits

Demo people and events are fictional. Demo audio and prompts were generated with [Piper](https://github.com/rhasspy/piper) Hindi voices: rohan (IIT Madras IndicTTS data), pratham and priyamvada (CC BY-NC-SA 4.0, non-commercial; replace before commercial use). Fonts: Mukta and Tiro Devanagari Hindi, SIL Open Font License (`public/fonts/`).
