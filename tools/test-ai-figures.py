#!/usr/bin/env python3
"""How well do the AI models read a real textbook circuit?

Sends free OpenStax figures (University Physics Vol. 2, ch. 10 "Direct-Current
Circuits", CC BY-NC-SA 4.0, downloaded from GitHub when you run this; nothing is
stored in this repo) through the SAME prompt and picture processing Q-notes uses
(CHAT_SYSTEM from background/bg_ai.js, pictures shrunk to 1600px JPEG 0.88), and
checks each answer against the numbers printed in the book. The questions contain
no values: they can only be answered by reading the picture.

  # through your Q-notes server (the router picks the model; shows which one answered)
  python3 tools/test-ai-figures.py --server https://lazy-notes-c07b.onrender.com --key <sync key>

  # straight to Gemini (free key from aistudio.google.com/apikey)
  GEMINI_KEY=... python3 tools/test-ai-figures.py --gemini

  --runs 3            ask each question 3 times (models vary)
  --hayt page.png     also print what the AI reads off your own textbook page (not scored)
  --selftest          check the scoring rules only, no network

Needs Pillow (pip install pillow). Each question uses one free-tier request.
"""
import argparse, base64, io, json, os, re, sys, urllib.request, urllib.error

RAW = "https://raw.githubusercontent.com/openstax/osbooks-university-physics-bundle/main/media/"
HERE = os.path.dirname(os.path.abspath(__file__))

# (figure file, question, [all of these must match], [none of these may match], what the book says)
CASES = [
    ("CNX_UPhysics_27_01_Ex1", "What is the equivalent resistance of this circuit, and what current does the battery supply?",
     [r"\b90\s*(Ω|ohm|Ohm)", r"0\.1\s*A|100\s*mA"], [], "Req = 90 Ω, I = 0.1 A (4×20 Ω + 10 Ω, 9 V)"),
    ("CNX_UPhysics_27_01_Ex4", "What voltage does the battery supply?",
     [r"\b50(\.0+)?\s*V"], [], "50 V (2 A through R1; Req = 10 + 10 + 5 = 25 Ω)"),
    ("CNX_UPhysics_27_02_Kirchhoff1", "Using Kirchhoff's rules on the circuit in panel (a), find the current through each of the four resistors.",
     [r"\b3(\.0+)?\s*A", r"\b5(\.0+)?\s*A", r"\b2(\.0+)?\s*A"], [], "R1 3 A, R2 5 A, R3 = R4 2 A (24 V, 29 V; 3, 3, 3, 4 Ω)"),
    ("CNX_UPhysics_27_02_Specified", "Find the currents I1, I2 and I3 drawn in this circuit.",
     [r"0?\.20?\s*A", r"0?\.30?\s*A", r"0?\.50?\s*A"], [], "I1 = 0.20 A, I2 = 0.30 A, I3 = 0.50 A"),
]
# Without a picture the AI must say it can't see it, and must not produce the answer.
CONTROL = ("CNX_UPhysics_27_01_Ex1", "What is the equivalent resistance of the circuit in Fig. 10.2 and what current does the battery supply?")
CANT_SEE = (r"(can.?t|cannot|don.?t|do not|unable|not able).{0,60}(see|view|access|open)|(don.?t|do not) have .{0,40}(figure|picture|image|diagram|circuit)"
            r"|no (picture|image|figure|diagram)|(add|attach|send|upload|type).{0,40}(picture|image|values)")
CONTROL_FORBID = [r"\b90\s*(Ω|ohm)", r"0\.1\s*A"]


def chat_system():
    js = open(os.path.join(HERE, "..", "background", "bg_ai.js"), encoding="utf-8").read()
    m = re.search(r'const CHAT_SYSTEM = ("(?:[^"\\]|\\.)*");', js)
    return json.loads(m.group(1))


def wrap(question, pictures):
    return ((f"{'A picture is' if pictures == 1 else f'{pictures} pictures are'} attached to this message (a figure from the student's book or notes). Read it carefully.\n\n" if pictures else "")
            + f"Student: {question}\n\nReply to the student's last message naturally. Their material is there to help when it's relevant; you don't have to stick to it.")


def prepare(raw):
    """Same as the extension: at most 1600px on the long side, JPEG quality 0.88 on white."""
    from PIL import Image
    im = Image.open(io.BytesIO(raw))
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA"); bg = Image.new("RGB", im.size, "white"); bg.paste(im, mask=im.split()[-1]); im = bg
    im = im.convert("RGB")
    k = min(1, 1600 / max(im.size))
    if k < 1:
        im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    out = io.BytesIO(); im.save(out, "JPEG", quality=88)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


def score(answer, must, forbid):
    ok = all(re.search(p, answer) for p in must) and not any(re.search(p, answer) for p in forbid)
    miss = [p for p in must if not re.search(p, answer)]
    return ok, miss


def ask_server(args, system, prompt, images):
    body = {"system": system, "prompt": prompt, "max_tokens": 2500, **({"images": images} if images else {})}
    req = urllib.request.Request(args.server.rstrip("/") + "/api/ai", data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {args.key}", "Content-Type": "application/json"})
    out = post(req)
    return out["text"], f"{out.get('model')} · {out.get('provider')}"


def post(req, tries=5):
    """Free tiers answer 429 (too fast) and 503 (busy) now and then: wait and retry."""
    import time
    for i in range(tries):
        try:
            return json.loads(urllib.request.urlopen(req, timeout=120).read())
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or i == tries - 1:
                raise
            time.sleep(6 * (i + 1))


def ask_gemini(args, system, prompt, images):
    model = args.model
    content = [{"type": "text", "text": prompt}] + [{"type": "image_url", "image_url": {"url": u}} for u in images]
    body = {"model": model, "max_tokens": 3500, "temperature": 0.2,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}]}
    req = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {os.environ['GEMINI_KEY']}", "Content-Type": "application/json"})
    out = post(req)
    return out["choices"][0]["message"]["content"], model


def selftest():
    good = [("Req = 90 Ω and I = 0.1 A", CASES[0]), ("The battery supplies V = 50.00 V.", CASES[1]),
            ("I1 = 3 A, I2 = 5 A, I3 = 2 A", CASES[2]), ("I1 = 0.20 A, I2 = 0.30 A, I3 = 0.50 A", CASES[3])]
    bad = [("Req = 85 Ω, I = 0.106 A", CASES[0]), ("V = 25 V", CASES[1]), ("I1 = 4 A", CASES[2]), ("I1 = 0.2 A, I2 = 0.3 A", CASES[3])]
    fails = [a for a, c in good if not score(a, c[2], c[3])[0]] + [a for a, c in bad if score(a, c[2], c[3])[0]]
    cant = ["I can't see Fig. 10.2 — add a picture with + › Picture, or type the values.", "I don't have the figure, so I can't give numbers."]
    fails += [a for a in cant if not re.search(CANT_SEE, a, re.I)]
    print("scoring rules OK" if not fails else f"scoring rules WRONG for: {fails}")
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--server"); ap.add_argument("--key"); ap.add_argument("--gemini", action="store_true")
    ap.add_argument("--model", default="gemini-flash-latest"); ap.add_argument("--runs", type=int, default=1)
    ap.add_argument("--hayt"); ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        return selftest()
    if args.gemini and not os.environ.get("GEMINI_KEY"):
        sys.exit("Set GEMINI_KEY first.")
    if not args.gemini and not (args.server and args.key):
        sys.exit("Use --server URL --key KEY, or --gemini (with GEMINI_KEY).")
    ask = ask_gemini if args.gemini else ask_server
    system = chat_system()
    cache = {}
    def fig(name):
        if name not in cache:
            cache[name] = urllib.request.urlopen(RAW + name + ".jpg", timeout=60).read()
        return cache[name]
    passed = total = 0
    print("Figures: OpenStax University Physics Vol. 2 (CC BY-NC-SA 4.0), https://openstax.org\n")
    for name, question, must, forbid, truth in CASES:
        pic = prepare(fig(name))
        for run in range(args.runs):
            try:
                text, who = ask(args, system, wrap(question, 1), [pic])
            except (urllib.error.URLError, KeyError, ValueError, TimeoutError) as e:
                print(f"ERROR {name}: {e}"); total += 1; continue
            ok, miss = score(text, must, forbid)
            total += 1; passed += ok
            print(f"{'PASS' if ok else 'FAIL'}  {name}  [{who}]\n      book says: {truth}\n      AI said:   {' '.join(text.split())[:260]}" + ("" if ok else f"\n      missing:   {miss}"))
    # control: the same kind of question with NO picture
    text, who = ask(args, system, wrap(CONTROL[1], 0), [])
    ok = bool(re.search(CANT_SEE, text, re.I)) and not any(re.search(p, text) for p in CONTROL_FORBID)
    total += 1; passed += ok
    print(f"{'PASS' if ok else 'FAIL'}  no-picture control  [{who}]  (must say it can't see the figure, and give no numbers)\n      AI said:   {' '.join(text.split())[:260]}")
    if args.hayt:
        raw = open(args.hayt, "rb").read()
        text, who = ask(args, system, wrap("List every component and its value in Fig. 4.40, and the direction of each current source arrow.", 1), [prepare(raw)])
        print(f"\nYour page [{who}] (not scored; compare with the page yourself):\n{text}")
    print(f"\n{passed}/{total} passed")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
