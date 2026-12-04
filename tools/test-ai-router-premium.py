#!/usr/bin/env python3
"""Checks Claude in the router and the "strong first" order: Gemini's and
Claude's best models answer first; the others only when those are used up,
resting or out of credit. No network, no keys: a fake opener stands in.

    python3 tools/test-ai-router-premium.py
"""
import io, json, os, sys, urllib.error
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "server"))
import ai_router  # noqa: E402

calls = []


def fake(fail=None, refuse=()):
    """fail: {model-substring: (status, body)}; refuse: models that decline."""
    fail = fail or {}
    def opener(req, timeout=0):
        body = json.loads(req.data)
        model = body.get("model") or req.full_url.split("/models/")[-1].split(":")[0]
        calls.append((req.full_url, model, body, dict(req.header_items())))
        for k, (st, b) in fail.items():
            if k in model:
                raise urllib.error.HTTPError(req.full_url, st, "no", {}, io.BytesIO(b.encode()))
        if "generateContent" in req.full_url:
            data = {"candidates": [{"content": {"parts": [{"text": "gem"}]}}]}
        elif req.full_url.endswith("/messages"):
            data = {"stop_reason": "refusal", "content": []} if model in refuse else \
                {"stop_reason": "end_turn", "content": [{"type": "text", "text": "claude"}]}
        else:
            data = {"choices": [{"message": {"content": "free"}, "finish_reason": "stop"}]}
        return io.BytesIO(json.dumps(data).encode())
    return opener


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        check.bad += 1
check.bad = 0

ALL = {"GROQ_KEY": "g", "GEMINI_KEY": "m", "ANTHROPIC_KEY": "a", "CEREBRAS_KEY": "c", "AI_DAILY_CAP": "0"}

# 1. Strong first: every answer comes from Gemini or Claude while they have room.
r = ai_router.Router(dict(ALL))
used = []
for _ in range(20):
    ok, out = r.ask("sys", "q", 300, opener=fake())
    used.append(out["provider"])
check("first 20 answers all from Gemini/Claude", set(used) <= {"gemini", "anthropic"})
check("both strong services take turns", {"gemini", "anthropic"} <= set(used))

# 2. Claude's request shape.
calls.clear()
r = ai_router.Router({"ANTHROPIC_KEY": "a", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, images=[("image/png", "QUJD")], opener=fake())
url, model, body, hdr = calls[-1]
check("claude answers", ok and out["provider"] == "anthropic" and out["text"] == "claude")
check("claude: x-api-key + version", hdr.get("X-api-key") == "a" and hdr.get("Anthropic-version") == "2023-06-01")
check("claude: picture as an image block before the text",
      body["messages"][0]["content"][0] == {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "QUJD"}}
      and body["messages"][0]["content"][-1]["type"] == "text")
check("claude: no temperature, room for thinking, low effort",
      "temperature" not in body and body["max_tokens"] == 4300 and body["output_config"] == {"effort": "low"})
check("claude: system prompt sent", body["system"] == "sys")
check("claude 5.5: refusal fallback on", body.get("fallbacks") == "default" and hdr.get("Anthropic-beta") == "server-side-fallback-2026-07-01")

# 3. Out of credit → Claude rests 6 h, the question is answered by Gemini / the rest.
calls.clear()
r = ai_router.Router({"ANTHROPIC_KEY": "a", "GROQ_KEY": "g", "AI_DAILY_CAP": "0"})
credit = (400, '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}')
ok, out = r.ask("sys", "q", 300, opener=fake({"claude": credit}))
check("no credit → a free model answers", ok and out["provider"] == "groq")
check("no credit → Claude rests for hours", r.rest.get("svc:anthropic", 0) - __import__("time").time() > 5 * 3600)
n = len(calls)
ok, out = r.ask("sys", "q", 300, opener=fake())
check("…and isn't tried again meanwhile", ok and out["provider"] == "groq" and all("claude" not in c[1] for c in calls[n:]))
r = ai_router.Router({"ANTHROPIC_KEY": "a", "GROQ_KEY": "g", "AI_DAILY_CAP": "0"})
ok, out = r.ask("sys", "q", 300, opener=fake({"claude": (402, '{"type":"error","error":{"type":"billing_error","message":"billing"}}')}))
check("402 billing_error → free model", ok and out["provider"] == "groq" and r.why.get("svc:anthropic") == "no credit")

# 4. Daily allowance for Claude (ANTHROPIC_DAILY), shared by its models.
r = ai_router.Router({"ANTHROPIC_KEY": "a", "GROQ_KEY": "g", "ANTHROPIC_DAILY": "3", "AI_DAILY_CAP": "0"})
prov = [r.ask("sys", "q", 300, opener=fake())[1]["provider"] for _ in range(5)]
check("ANTHROPIC_DAILY=3 → 3 Claude, then free", prov == ["anthropic"] * 3 + ["groq"] * 2)

# 5. Gemini used up for the day → Claude; both gone → the free ones.
r = ai_router.Router({"GEMINI_KEY": "m", "GROQ_KEY": "g", "AI_DAILY_CAP": "0"})
day = (429, '{"error":{"message":"Quota exceeded: requests per day"}}')
ok, out = r.ask("sys", "q", 300, opener=fake({"gemini-flash-latest": day, "gemini-3.5-flash": day, "gemini-2.5-flash": day}))
check("Gemini's best used up → the others", ok and out["provider"] == "groq")

# 6. A declined question goes to the next model.
r = ai_router.Router({"ANTHROPIC_KEY": "a", "GROQ_KEY": "g", "AI_DAILY_CAP": "0", "AI_MODELS_ANTHROPIC": "claude-opus-5-5"})
ok, out = r.ask("sys", "q", 300, opener=fake(refuse=("claude-opus-5-5",)))
check("refusal → next model answers", ok and out["provider"] == "groq")

# 7. AI_PREMIUM=none → old order (tier first, spread); the student's own pick still wins.
r = ai_router.Router(dict(ALL, AI_PREMIUM="none"))
prov = {r.ask("sys", "q", 300, opener=fake())[1]["provider"] for _ in range(12)}
check("AI_PREMIUM=none spreads over everyone", len(prov) >= 3)
r = ai_router.Router(dict(ALL))
ok, out = r.ask("sys", "q", 300, opener=fake(), prefer="groq:openai/gpt-oss-120b")
check("a chosen model still wins over the strong ones", out["model"] == "openai/gpt-oss-120b")

# 8. Old set-up (AI_KEY + AI_PROVIDER=anthropic) still works, no double route with ANTHROPIC_KEY.
r = ai_router.Router({"AI_KEY": "a", "AI_PROVIDER": "anthropic", "AI_DAILY_CAP": "0"})
check("legacy anthropic route", [x.name for x in r.routes] == ["anthropic:claude-opus-5-5"])
r = ai_router.Router({"AI_KEY": "a", "AI_PROVIDER": "anthropic", "ANTHROPIC_KEY": "a", "AI_DAILY_CAP": "0"})
check("no duplicate when both set", sum(1 for x in r.routes if x.model == "claude-opus-5-5") == 1)
check("claude can read pictures", all(x.vision for x in r.routes if x.service == "anthropic"))

print("ALL PASS" if not check.bad else f"{check.bad} FAILED")
sys.exit(1 if check.bad else 0)
