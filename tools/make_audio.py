"""Builds the SYNTHETIC demo recordings and spoken prompts with Piper (offline TTS).
Usage: python tools/make_audio.py <folder with hi_IN-*.onnx voices>
Needs: pip install piper-tts lameenc numpy. Output is committed, so the app never runs this."""
import json, re, sys
from pathlib import Path
import numpy as np, lameenc
from piper import PiperVoice, SynthesisConfig

ROOT = Path(__file__).resolve().parent.parent / "public"
VOICES = Path(sys.argv[1])
SR = 22050
cache = {}

def voice(name):
    if name not in cache:
        cache[name] = PiperVoice.load(str(VOICES / f"hi_IN-{name}-medium.onnx"))
    return cache[name]

def say(text, name, scale=1.05):
    text = text.replace("FIR", "एफ आई आर").replace("mobile", "मोबाइल").replace("police", "पुलिस").replace("call", "कॉल")
    chunks = [c.audio_float_array for c in voice(name).synthesize(text, SynthesisConfig(length_scale=scale))]
    return np.concatenate(chunks)

def mp3(path, audio, rate=40):
    enc = lameenc.Encoder()
    enc.set_bit_rate(rate); enc.set_in_sample_rate(SR); enc.set_channels(1); enc.set_quality(2)
    pcm = (np.clip(audio, -1, 1) * 32000).astype(np.int16)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(enc.encode(pcm.tobytes()) + enc.flush())

def plain(src):
    src = re.sub(r"\{([^|}]+)[^}]*\}", r"\1", src)
    return re.sub(r"\[([^~\]]+)~[^\]]*\]", r"\1", src)

rng = np.random.default_rng(7)
def noise(n):
    w = np.cumsum(rng.normal(0, 1, n)); w -= np.convolve(w, np.ones(400) / 400, "same")
    return w / np.abs(w).max()

demos = json.loads((ROOT / "demos/demos.json").read_text("utf-8"))
prompts = json.loads((ROOT / "demos/prompts.json").read_text("utf-8"))
timings, speak = {}, set(prompts.values())
for d in demos:
    track, t, rows = [], 0.0, []
    def add(a):
        global_len = len(a) / SR
        track.append(a); return global_len
    t += add(np.zeros(int(.6 * SR)))
    witness = "pratham" if d["id"] == "bho-fir" else "priyamvada"
    for s in d["segments"]:
        a = say(s.get("voice") or plain(s["src"]), "rohan" if s["who"] == "O" else witness)
        if s.get("kind") == "unclear":
            a = np.concatenate([np.zeros(SR // 3), a, np.zeros(SR // 3)])
            a = a * .35 + noise(len(a)) * .75
        if s.get("kind") == "overlap":
            b = say(s["voice2"], "rohan"); n = max(len(a), len(b))
            a = np.pad(a, (0, n - len(a))) * .6 + np.pad(b, (0, n - len(b))) * .6
        start = t; t += add(a)
        rows.append([round(start, 2), round(t, 2)])
        t += add(np.zeros(int(.55 * SR)))
        if s.get("src"):
            speak.add(plain(s["src"]))
            for e in re.findall(r"\{([^|}]+)\|(\w+)", s["src"]):
                speak.add(f"आपने कहा {e[0]}, सही है?")
        for x in s.get("alts", []): speak.add(x)
        if s.get("fixed"): speak.add(plain(s["src"]).replace("दस तारीख", "बारह तारीख"))
    timings[d["id"]] = {"duration": round(t, 2), "segments": rows}
    mp3(ROOT / f"audio/{d['id']}.mp3", np.concatenate(track), 56)

manifest = {}
for i, text in enumerate(sorted(speak)):
    mp3(ROOT / f"audio/tts/{i}.mp3", say(text, "rohan", 1.12), 40)
    manifest[text] = f"/audio/tts/{i}.mp3"
(ROOT / "demos/timings.json").write_text(json.dumps(timings), "utf-8")
(ROOT / "audio/tts/manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=0), "utf-8")
print(timings, len(manifest))
