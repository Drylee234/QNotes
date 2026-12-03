#!/usr/bin/env python3
"""Checks that a question with a picture only reaches models that can read pictures,
and that each service gets the picture in its own shape. No network, no keys:
a fake `opener` stands in for the AI services.

    python3 tools/test-ai-router-pictures.py
"""
import io, json, os, sys, urllib.error
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "server"))
import ai_router  # noqa: E402

PIC = ("image/jpeg", "QUJD")  # (mime, base64)
calls = []


def fake(reply="ok", fail_models=()):
    def opener(req, timeout=0):
        body = json.loads(req.data)
        model = body.get("model") or req.full_url.split("/models/")[-1].split(":")[0]
        calls.append((req.full_url, model, body))
        if any(m in model for m in fail_models):
            raise urllib.error.HTTPError(req.full_url, 429, "busy", {}, io.BytesIO(b'{"error":{"message":"per day"}}'))
        data = {"candidates": [{"content": {"parts": [{"text": reply}]}}]} if "generateContent" in req.full_url \
            else {"choices": [{"message": {"content": reply}, "finish_reason": "stop"}]}
        return io.BytesIO(json.dumps(data).encode())
    return opener


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        check.bad += 1
check.bad = 0

# 1. Gemini + Groq: a picture goes to a vision route (never gpt-oss) and arrives as inline_data.
r = ai_router.Router({"GROQ_KEY": "g", "GEMINI_KEY": "m", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, images=[PIC], opener=fake())
check("picture → a vision model", ok and out["model"].startswith("gemini"))
parts = calls[-1][2]["contents"][0]["parts"]
check("gemini gets inline_data", parts[1]["inline_data"] == {"mime_type": "image/jpeg", "data": "QUJD"})
check("newer Gemini (thinks by itself) gets extra room for pictures", "thinkingConfig" not in calls[-1][2]["generationConfig"] and calls[-1][2]["generationConfig"]["maxOutputTokens"] >= 600)
calls.clear()
r = ai_router.Router({"GEMINI_KEY": "m", "AI_MODELS_GEMINI": "gemini-2.5-flash", "AI_DAILY_CAP": "0"})
r.ask("sys", "q", 300, images=[PIC], opener=fake())
check("Gemini 2.5 thinks a little for pictures", calls[-1][2]["generationConfig"]["thinkingConfig"]["thinkingBudget"] == 1024)

# 2. Groq only: Llama 4 Scout, OpenAI image_url shape.
calls.clear()
r = ai_router.Router({"GROQ_KEY": "g", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, images=[PIC], opener=fake())
check("groq-only picture → llama-4-scout", ok and "llama-4-scout" in out["model"])
c = calls[-1][2]["messages"][1]["content"]
check("openai shape: text + image_url", c[0]["type"] == "text" and c[1]["image_url"]["url"] == "data:image/jpeg;base64,QUJD")

# 3. A text question is untouched (still the big text model, plain string content).
calls.clear()
ok, out = r.ask("sys", "q", 300, opener=fake())
check("text question unchanged", ok and isinstance(calls[-1][2]["messages"][1]["content"], str))

# 4. Only text-only models configured → a clear AI_NO_VISION, no call made.
calls.clear()
r = ai_router.Router({"CEREBRAS_KEY": "c", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, images=[PIC], opener=fake())
check("no vision model → AI_NO_VISION, nothing sent", not ok and out[0] == "AI_NO_VISION" and not calls)

# 5. A chosen text-only model is not used for a picture, and the answer says why.
r = ai_router.Router({"GROQ_KEY": "g", "GEMINI_KEY": "m", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, images=[PIC], prefer="groq:openai/gpt-oss-120b", opener=fake())
check("chosen text model skipped for a picture", ok and "gpt-oss" not in out["model"] and out.get("wanted_why") == "it can't read pictures")

# 6. The first vision model is used up → the next vision model answers.
calls.clear()
r = ai_router.Router({"GROQ_KEY": "g", "GEMINI_KEY": "m", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, images=[PIC], opener=fake(fail_models=("gemini",)))
check("falls through to the next vision model", ok and "llama-4-scout" in out["model"] and all(("gpt-oss" not in m and "llama-3" not in m) for _, m, _ in calls))

# 7. AI_VISION_MODELS adds your own.
r = ai_router.Router({"CEREBRAS_KEY": "c", "AI_VISION_MODELS": "llama-3.3-70b", "AI_DAILY_CAP": "0"})
check("AI_VISION_MODELS marks a model", [x.model for x in r.routes if x.vision] == ["llama-3.3-70b"])

# 11. Several pages: Llama 4 Scout takes 5 pictures; more go to Gemini, and with Groq alone they're refused clearly.
calls.clear()
r = ai_router.Router({"GROQ_KEY": "g", "GEMINI_KEY": "m", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, images=[PIC] * 6, opener=fake())
check("6 pictures → a route that takes 6 (Gemini)", ok and out["provider"] == "gemini")
r = ai_router.Router({"GROQ_KEY": "g", "AI_DAILY_CAP": "0"})
calls.clear()
ok, out = r.ask("sys", "q", 300, images=[PIC] * 6, opener=fake())
check("Groq alone: 6 pictures refused, nothing sent", (not ok) and out[0] == "AI_NO_VISION" and not calls)
ok, out = r.ask("sys", "q", 300, images=[PIC] * 5, opener=fake())
check("Groq alone: 5 pictures fine", ok)

sys.exit(1 if check.bad else 0)
