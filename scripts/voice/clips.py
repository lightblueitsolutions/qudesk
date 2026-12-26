"""
The built-in voice clips (03 §12, 06 §8): numbers 0 to 999, "Token number", "please go to",
"Recall", "Counter" (the numbered fallback) and the letters A to Z, in each visitor
language of this build. Generated once with a local neural text-to-speech model (Piper);
a native speaker approves a 20-clip sample before tenants rely on a language.

Usage: python3 -I clips.py <out_dir> <language> <piper_model.onnx> <voice name> [<folder with the clips of today>]
Writes <out_dir>/<language>/<key>.mp3, for example en/n/23.mp3 and ml/phrase/recall.mp3, with
texts.json (what each clip says) and voice.txt. A clip that says the same in the same voice is
copied, not made again: the model never makes the same sound twice, and an approved clip stays.
"""
# One file per language, kept outside the repository (D-0401): scripts/voice/pack.ts.
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PHRASES = {
    "en": {"token_number": "Token number", "please_go_to": "please go to", "recall": "Recall", "counter": "Counter"},
    # Malayalam puts the place before the verb; the player orders the clips (lib/tv/voice.ts).
    "ml": {"token_number": "ടോക്കൺ നമ്പർ", "please_go_to": "ലേക്ക് പോകുക", "recall": "വീണ്ടും വിളിക്കുന്നു", "counter": "കൗണ്ടർ"},
}

ML_UNITS = ["പൂജ്യം", "ഒന്ന്", "രണ്ട്", "മൂന്ന്", "നാല്", "അഞ്ച്", "ആറ്", "ഏഴ്", "എട്ട്", "ഒമ്പത്"]


def number_text(lang: str, n: int) -> str:
    # Piper's phonemizer reads digits in each language; zero is spelled out for clarity.
    if lang == "ml" and n == 0:
        return ML_UNITS[0]
    if lang == "en" and n == 0:
        return "zero"
    return str(n)


def letter_text(lang: str, ch: str) -> str:
    return ch.upper() + "."


def clips(lang: str):
    for key, text in PHRASES[lang].items():
        yield f"phrase/{key}", text
    for n in range(0, 1000):
        yield f"n/{n}", number_text(lang, n)
    for ch in "abcdefghijklmnopqrstuvwxyz":
        yield f"letter/{ch}", letter_text(lang, ch)


def main() -> None:
    out, lang, model, voice = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
    have = Path(sys.argv[5]) if len(sys.argv) > 5 else None
    if lang not in PHRASES:
        raise SystemExit(f"unknown language {lang}")
    old = {}
    if have and (have / "voice.txt").read_text().strip() == voice:
        old = json.loads((have / "texts.json").read_text(encoding="utf-8"))
    texts, made = {}, 0
    with tempfile.TemporaryDirectory() as tmp:
        for key, text in clips(lang):
            texts[key] = text
            target = out / lang / f"{key}.mp3"
            target.parent.mkdir(parents=True, exist_ok=True)
            if old.get(key) == text:
                shutil.copyfile(have / f"{key}.mp3", target)
                continue
            made += 1
            wav = Path(tmp) / "c.wav"
            subprocess.run(["piper", "--model", model, "--output_file", str(wav), "--sentence_silence", "0"],
                           input=text.encode("utf-8"), check=True, capture_output=True)
            # Trim leading and trailing silence; mono 48 kbps MP3 keeps each clip a few KB.
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav),
                            "-af", "silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=1:stop_threshold=-45dB:stop_duration=0.15",
                            "-ac", "1", "-ar", "22050", "-b:a", "48k", str(target)], check=True)
    (out / lang / "texts.json").write_text(json.dumps(texts, ensure_ascii=False), encoding="utf-8")
    (out / lang / "voice.txt").write_text(voice, encoding="utf-8")
    print(f"{lang}: {made} made, {len(texts) - made} kept")


if __name__ == "__main__":
    main()
