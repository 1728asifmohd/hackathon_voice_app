# Bayaan: Grand Finale Plan (Sunday 13 December)

## How we are scored (Evaluation round 1, by mentors, 100 points)

| Area | Weight | What mentors check | Where Bayaan stands today |
| --- | --- | --- | --- |
| Build depth | 50% | Logic, data and fallbacks built beyond the APIs | Strong, but hidden: rules, two-pass doubt check, noise monitor, crash-safe audio are not visible on screen |
| Live reliability | 20% | Mentors use it themselves, off-script | **Weakest.** The live link has no server speech; only the two prepared demos are reliable |
| Voice-first flow | 15% | How much of the core task runs on voice | Recording and read-back (haan/nahi) use voice; review and consent are taps |
| User fit for voice | 15% | Clear user, real pain, why voice wins | Strong story (BNSS s.173 read-back), needs a 30-second version |

Top 15 then go to Evaluation round 2 with the jury.

**Rule for both days:** build what moves points. No new screens. Every change must work on a phone.

---

## Today (Saturday 12 Dec): main build day

### P0: Live reliability (do first)
Mentors will tap **New Statement** and speak their own words. That must work.

1. **Server speech on the live link.**
   - Move the two server routes (`/api/transcribe`, `/api/translate`) into Vercel functions, so the key stays on the server.
   - Add `SARVAM_API_KEY` in Vercel settings. Check how much credit the key has left.
   - Alternative: host `server.js` as is on Render or Railway (no code change, but a new URL and a cold-start delay).
2. **Automatic fallback chain**, shown as a small badge:
   server speech → browser speech → record-only. Switch on error or after a timeout. Audio is never lost.
3. **Read-back without a Hindi voice:** if the phone has no Hindi text-to-speech voice, play the speaker's own recorded clip for that sentence and show the text.
4. **Edge cases to fix**
   - Re-recording a sentence in read-back can blank a form field (`replaceSentence` drops roles).
   - Sign button looks broken until both boxes have ink: add "Draw here" in each box.
   - Microphone denied, no internet, very short or empty recording: clear message and next step.
   - Reload in the middle of recording: offer to recover the saved audio.
5. **Test on real devices:** Android Chrome, iPhone Safari, laptop Chrome. Speak off-script in Hindi, Bhojpuri and English mixed.

### P1: Voice-first (15%)
Goal: the whole statement can be done by voice except the signature.

1. **Spoken consent:** speaker says "haan" instead of a tap on **Speaker agreed**.
2. **Voice commands while recording:** "shuru", "ruko", "band karo", "officer", "gawah".
3. **Voice in review:** "agla" (next flag), "sahi hai" (confirm), or say the correct word to replace it.
4. **Read-back listens by default** (turn the voice checkbox on).
5. Count taps before and after, so we can say "from N taps to M".

### P1: Make build depth visible (50%)
The logic exists; mentors must see it.

1. **"Why flagged?" on each flag:** for example "the two passes disagreed", "date: always confirmed", "noise at 0:35", "speaker corrected 10 → 12".
2. **"How it works" panel** (one screen, linked from home): the pipeline and every fallback, with what runs on the device and what calls an API.
3. **Offline queue:** record without internet, transcribe automatically when back online.
4. **Tests** for each new rule (voice commands, fallback switch, answer parsing). Keep `npm test` green.

### End of day
- Commit and push to GitHub, redeploy the live link, run the full browser test again.
- Record a short backup video of the live flow, in case venue internet fails.

---

## Sunday (13 Dec): 5-hour sprint

| Time | Task |
| --- | --- |
| Hour 1 | Ask mentors early for feedback; list it; pick only the small fixes |
| Hours 2–3 | Fix mentor feedback and any bug found on Saturday night |
| Hour 4 | Freeze features. Final deploy. Test on 2 phones with mobile data, not venue Wi-Fi |
| Hour 5 | Practise the demo and the 30-second pitch; prepare answers below |

**Do not start any new feature after hour 3.**

---

## Pitch (30 seconds)
> "Lakhs of people sign FIRs they cannot read, often in Hindi when they spoke Bhojpuri or Maithili. The law says the statement must be read back, but nothing proves it was. With Bayaan, the speaker just talks. It writes every word as spoken, flags what it is unsure of, reads each line back, and the speaker answers haan or nahi by voice. Signing stays locked until every line is confirmed. Voice wins because the person who most needs to check the record often cannot read it."

## Questions to prepare
- **Doesn't this already exist?** AI-CopWriter (Hyderabad police) and Adalat AI (courts) help officials write faster. Bayaan proves the speaker confirmed it.
- **How accurate is Bhojpuri?** Not measured yet. That is why every doubtful word is flagged and every line is read back.
- **What if the API fails?** Show the fallback chain live.
- **Data and privacy?** Audio stays on the device unless server speech is on; the key never reaches the browser.

## Checklist before demo
- [ ] Live link works on phone with mobile data
- [ ] Server speech badge shows "server"; fallback tested by turning Wi-Fi off
- [ ] Both demos complete to signed PDF
- [ ] Laptop and phone charged, hotspot ready
- [ ] Backup video on the laptop
- [ ] GitHub repo pushed; README updated with new features
