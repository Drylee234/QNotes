"""AI routing: many free AI services and models, picked automatically.

Each service gets ONE key, set on Render (lazy-notes › Environment). A service
without a key is simply skipped. Free plans limit each account per model per
day; this spreads the questions over every model you have a key for, so the
total free allowance is the sum of all of them.

    GROQ_KEY          https://console.groq.com/keys                 (gsk_…)
    GEMINI_KEY        https://aistudio.google.com/apikey            (AIza…)
    CEREBRAS_KEY      https://cloud.cerebras.ai  › API keys         (csk-…)
    OPENROUTER_KEY    https://openrouter.ai/keys                    (sk-or-…)
    MISTRAL_KEY       https://console.mistral.ai/api-keys           (free "Experiment" plan)
    GITHUB_MODELS_KEY https://github.com/settings/tokens  fine-grained token with "Models: read"
    CLOUDFLARE_KEY    https://dash.cloudflare.com › AI › Workers AI › API token
      + CLOUDFLARE_ACCOUNT_ID  (the account id shown on that page)
    SAMBANOVA_KEY     https://cloud.sambanova.ai/apis
    ANTHROPIC_KEY     https://console.anthropic.com › API keys      (sk-ant-…, paid: costs credits)
      + ANTHROPIC_DAILY  Claude questions per day for the whole server (default 100)
      + ANTHROPIC_EFFORT how hard Claude thinks: low (default, quicker), medium, high

The old single-service set-up (AI_KEY + AI_PROVIDER + AI_MODEL) still works and
is added to the pool.

Optional:
    AI_MODELS_<SERVICE>   your own comma-separated model list for a service,
                          e.g. AI_MODELS_GROQ=llama-3.3-70b-versatile,openai/gpt-oss-20b
    AI_BASE_<SERVICE>     a different address (used by the tests)
    AI_DAILY_CAP          questions per account per day (default 40; 0 = no cap).
                          The server owner (LAZYNOTES_KEY) has no cap.

How a question is routed
  1. Only routes (service + model) that aren't resting and have room left
     this minute and today are considered.
  2. The strong ones first: Gemini's and Claude's best models (PREMIUM below,
     or your own list in AI_PREMIUM=gemini,anthropic). Only when those are
     used up, resting or out of credit do the others get a turn: then the
     best tier first (big models), and inside a tier the route with the
     largest share of today's allowance still unused, so the load spreads.
  3. "Too many requests" → that route rests (until the time the service gives,
     or a minute, or till midnight UTC for a daily limit) and the next is tried.
     Model not found → skipped for a day. Key refused → that service skipped
     for an hour. Out of credit (Claude) → skipped for 6 hours.
     Service error / timeout → rests 2 minutes.
  4. At most 5 tries and ~50 seconds in all (the extension waits 60).
  5. A question that carries a picture (a figure from a textbook) only goes to
     routes that can read pictures (VISION below, or your own list in
     AI_VISION_MODELS=model,model). The text-only ones are skipped, so a
     circuit is never "described" by a model that can't see it.

Counts live in memory (one gunicorn worker); a restart forgets them, and the
services' own "too many requests" answers teach them again.

Free limits change often; the numbers below are a best guess (late 2026) and
only steer the spreading. A wrong model name costs one quick skip.
"""
import json
import os
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

# rpm = requests per minute, rpd = per day, tier 1 = best. "bucket": routes
# that share one allowance (OpenRouter, Mistral, Cloudflare count per account).
SERVICES = {
    "groq": {
        "env": "GROQ_KEY", "shape": "openai", "base": "https://api.groq.com/openai/v1",
        "models": [
            ("openai/gpt-oss-120b", 1, 30, 1000),
            ("llama-3.3-70b-versatile", 1, 30, 1000),
            ("moonshotai/kimi-k2-instruct", 1, 60, 1000),
            ("qwen/qwen3-32b", 2, 60, 1000),
            ("openai/gpt-oss-20b", 2, 30, 1000),
            ("meta-llama/llama-4-scout-17b-16e-instruct", 2, 30, 1000),
            ("llama-3.1-8b-instant", 3, 30, 14400),
        ],
    },
    "gemini": {
        "env": "GEMINI_KEY", "shape": "gemini", "base": "https://generativelanguage.googleapis.com/v1beta",
        "models": [
            ("gemini-flash-latest", 1, 10, 20),
            ("gemini-3.5-flash", 1, 10, 20),
            ("gemini-2.5-flash", 1, 10, 20),   # retired for new keys (404): the server then skips it for a day
            ("gemini-3.5-flash-lite", 2, 15, 1000),
            ("gemini-flash-lite-latest", 2, 15, 1000),
            ("gemini-2.5-flash-lite", 2, 15, 1000),
            ("gemini-2.0-flash", 2, 15, 200),
        ],
    },
    "cerebras": {
        "env": "CEREBRAS_KEY", "shape": "openai", "base": "https://api.cerebras.ai/v1",
        "models": [
            ("gpt-oss-120b", 1, 30, 14400),
            ("llama-3.3-70b", 1, 30, 14400),
            ("qwen-3-235b-a22b-instruct-2507", 1, 30, 14400),
            ("qwen-3-32b", 2, 30, 14400),
            ("llama3.1-8b", 3, 30, 14400),
        ],
    },
    "openrouter": {
        "env": "OPENROUTER_KEY", "shape": "openai", "base": "https://openrouter.ai/api/v1", "bucket": 50,
        "models": [
            ("deepseek/deepseek-chat-v3.1:free", 1, 20, 50),
            ("meta-llama/llama-3.3-70b-instruct:free", 1, 20, 50),
            ("qwen/qwen3-235b-a22b:free", 1, 20, 50),
            ("openai/gpt-oss-120b:free", 1, 20, 50),
            ("mistralai/mistral-small-3.2-24b-instruct:free", 2, 20, 50),
        ],
    },
    "mistral": {
        "env": "MISTRAL_KEY", "shape": "openai", "base": "https://api.mistral.ai/v1", "bucket": 2000,
        "models": [
            ("mistral-medium-latest", 1, 60, 2000),
            ("mistral-small-latest", 2, 60, 2000),
            ("open-mistral-nemo", 3, 60, 2000),
        ],
    },
    "github": {
        "env": "GITHUB_MODELS_KEY", "shape": "openai", "base": "https://models.github.ai/inference",
        "models": [
            ("openai/gpt-4.1-mini", 1, 15, 150),
            ("openai/gpt-4o-mini", 2, 15, 150),
            ("meta/Llama-3.3-70B-Instruct", 1, 15, 150),
        ],
    },
    "cloudflare": {
        "env": "CLOUDFLARE_KEY", "shape": "openai", "bucket": 300,
        "base": "https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1",
        "models": [
            ("@cf/openai/gpt-oss-120b", 1, 60, 300),
            ("@cf/meta/llama-3.3-70b-instruct-fp8-fast", 1, 60, 300),
            ("@cf/meta/llama-3.1-8b-instruct", 3, 60, 300),
        ],
    },
    "anthropic": {
        # Paid: every question costs credits. One daily allowance for all
        # Claude models (ANTHROPIC_DAILY), so a busy day can't empty the account.
        "env": "ANTHROPIC_KEY", "shape": "anthropic", "base": "https://api.anthropic.com/v1", "bucket": 100,
        "models": [
            ("claude-opus-5-5", 1, 50, 100),
            ("claude-sonnet-5-5", 1, 50, 100),
        ],
    },
    "sambanova": {
        "env": "SAMBANOVA_KEY", "shape": "openai", "base": "https://api.sambanova.ai/v1",
        "models": [
            ("Meta-Llama-3.3-70B-Instruct", 1, 20, 400),
            ("DeepSeek-V3.1", 1, 20, 400),
            ("Meta-Llama-3.1-8B-Instruct", 3, 20, 400),
        ],
    },
}

# The strong services: their tier-1 models are always tried before anyone
# else's. AI_PREMIUM=gemini,anthropic on Render changes the list ("none" = off).
PREMIUM = ("gemini", "anthropic")

# The old single-service names (AI_PROVIDER) → this table.
LEGACY = {"groq": "groq", "gemini": "gemini", "openrouter": "openrouter", "anthropic": "anthropic"}

# Routes that can read pictures ("service:model"). Everything else is text-only.
# Free models change often: AI_VISION_MODELS=model,model on Render adds more.
VISION = {
    "groq:meta-llama/llama-4-scout-17b-16e-instruct",
    "gemini:gemini-2.5-flash", "gemini:gemini-flash-latest", "gemini:gemini-2.5-flash-lite",
    "gemini:gemini-3.5-flash", "gemini:gemini-3.5-flash-lite",
    "gemini:gemini-flash-lite-latest", "gemini:gemini-2.0-flash",
    "github:openai/gpt-4.1-mini", "github:openai/gpt-4o-mini",
    "mistral:mistral-medium-latest", "mistral:mistral-small-latest",
    "openrouter:mistralai/mistral-small-3.2-24b-instruct:free",
    "anthropic:*",
}
MAX_IMAGES = 8   # several pages of a book at once
# Some services take fewer pictures per question than the server allows ("service:model" → most).
IMAGE_CAP = {"groq:meta-llama/llama-4-scout-17b-16e-instruct": 5}
IMAGE_TYPES = ("image/png", "image/jpeg", "image/webp", "image/gif")
MAX_IMAGE_B64 = 7_000_000   # ~5 MB each

MAX_TRIES = 5
TOTAL_SECONDS = 50
TRY_SECONDS = 30
UA = "LazyNotesServer/1.0"   # Cloudflare in front of Groq blocks Python's default UA


def _today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _secs_to_midnight():
    now = datetime.now(timezone.utc)
    return 86400 - (now.hour * 3600 + now.minute * 60 + now.second) + 5


class Route:
    def __init__(self, service, model, tier, rpm, rpd, key, shape, base, bucket, vision=False):
        self.service, self.model, self.tier, self.rpm, self.rpd = service, model, tier, rpm, rpd
        self.key, self.shape, self.base, self.bucket, self.vision = key, shape, base, bucket, vision

    @property
    def name(self):
        return f"{self.service}:{self.model}"


class Router:
    def __init__(self, env=None):
        self.env = env if env is not None else os.environ
        self.lock = threading.Lock()
        self.routes = self._build()
        self.day = _today()
        self.used = {}        # route/bucket name → count today
        self.minute = {}      # route name → [timestamps in the last 60 s]
        self.rest = {}        # route name or "svc:<service>" → until (epoch s)
        self.why = {}         # same keys → last reason (for /api/ai/status)
        self.users = {}       # user key → count today
        p = (self.env.get("AI_PREMIUM") or "").strip().lower()
        self.premium = set(PREMIUM) if not p else {x.strip() for x in p.split(",") if x.strip() and x.strip() != "none"}
        self.limits = {}      # service → daily allowance shared by its models
        try:
            self.limits["anthropic"] = max(0, int(self.env.get("ANTHROPIC_DAILY", "100")))
        except ValueError:
            pass
        try:
            self.cap = int(self.env.get("AI_DAILY_CAP", "40"))
        except ValueError:
            self.cap = 40

    # ── set-up ──
    def _build(self):
        routes = []
        e = self.env
        for svc, s in SERVICES.items():
            key = (e.get(s["env"]) or "").strip()
            if not key:
                continue
            base = (e.get(f"AI_BASE_{svc.upper()}") or s["base"]).rstrip("/")
            if "{account}" in base:
                acct = (e.get("CLOUDFLARE_ACCOUNT_ID") or "").strip()
                if not acct:
                    continue
                base = base.replace("{account}", acct)
            models = s["models"]
            own = [m.strip() for m in (e.get(f"AI_MODELS_{svc.upper()}") or "").split(",") if m.strip()]
            if own:
                known = {m[0]: m for m in models}
                models = [known.get(m, (m, 1, 20, 500)) for m in own]
            bucket = f"{svc}:*" if s.get("bucket") else None
            for (model, tier, rpm, rpd) in models:
                routes.append(Route(svc, model, tier, rpm, rpd, key, s["shape"], base, bucket))
        # The old one-service set-up: AI_KEY (+ AI_PROVIDER, AI_MODEL, AI_BASE).
        old_key = (e.get("AI_KEY") or "").strip()
        if old_key:
            prov = (e.get("AI_PROVIDER") or "groq").strip().lower()
            model = (e.get("AI_MODEL") or "").strip()
            base = (e.get("AI_BASE") or "").strip().rstrip("/")
            if prov == "anthropic" and not any(r.service == "anthropic" for r in routes):
                routes.append(Route("anthropic", model or "claude-opus-5-5", 1, 50, 100, old_key, "anthropic",
                                    base or "https://api.anthropic.com/v1", "anthropic:*"))
            elif prov in SERVICES and not any(r.service == prov and r.key == old_key for r in routes):
                s = SERVICES[prov]
                for (m, tier, rpm, rpd) in ([x for x in s["models"] if x[0] == model] or [(model, 1, 30, 1000)] if model else s["models"]):
                    routes.append(Route(prov, m, tier, rpm, rpd, old_key, s["shape"], base or s["base"],
                                        f"{prov}:*" if s.get("bucket") else None))
            elif prov not in SERVICES and base:
                routes.append(Route(prov, model or "default", 1, 30, 1000, old_key, "openai", base, None))
        extra = {m.strip() for m in (e.get("AI_VISION_MODELS") or "").split(",") if m.strip()}
        for r in routes:
            r.vision = (r.name in VISION or f"{r.service}:*" in VISION or r.model in extra or r.name in extra)
        return routes

    def catalog(self):
        """The models a student can choose from (names only, nothing secret)."""
        return [{"id": r.name, "model": r.model, "service": r.service, "tier": r.tier, "vision": r.vision} for r in self.routes]

    def services(self):
        return sorted({r.service for r in self.routes})

    # ── bookkeeping ──
    def _roll(self):
        if self.day != _today():
            self.day, self.used, self.users = _today(), {}, {}

    def _limit_of(self, r):
        if r.bucket and r.service in self.limits:
            return self.limits[r.service]
        return SERVICES.get(r.service, {}).get("bucket") or r.rpd

    def _count(self, r):
        return self.used.get(r.bucket or r.name, 0)

    def _ok_now(self, r, now):
        if self.rest.get(r.name, 0) > now or self.rest.get(f"svc:{r.service}", 0) > now:
            return False
        if self._count(r) >= self._limit_of(r):
            return False
        recent = [t for t in self.minute.get(r.name, []) if t > now - 60]
        self.minute[r.name] = recent
        return len(recent) < r.rpm

    def _sees(self, r, pictures):
        """Can this route take that many pictures (0 = no pictures: any route)?"""
        return not pictures or (r.vision and pictures <= IMAGE_CAP.get(r.name, MAX_IMAGES))

    def _unusable(self, prefer, pictures=0):
        """Why a chosen model can't be used right now, or None if it can."""
        now = time.time()
        r = next((x for x in self.routes if x.name == prefer), None)
        if r is None:
            return "it isn't on the server any more"
        if pictures and not r.vision:
            return "it can't read pictures"
        if not self._sees(r, pictures):
            return f"it takes at most {IMAGE_CAP.get(r.name, MAX_IMAGES)} pictures"
        if self._ok_now(r, now):
            return None
        why = self.why.get(r.name) or self.why.get(f"svc:{r.service}")
        if self.rest.get(r.name, 0) > now or self.rest.get(f"svc:{r.service}", 0) > now:
            return {"used up": "its allowance is used up for now", "model not found": "it doesn't exist any more",
                    "key refused": "its key was refused", "blocked": "its service blocked the server",
                    "no credit": "its credit has run out"}.get(why, "it had a problem a moment ago")
        if self._count(r) >= self._limit_of(r):
            return "today's allowance for it is used up"
        return "it has had too many questions this minute"

    def _pick(self, tried, prefer=None, pictures=0):
        now = time.time()
        # A model the student chose: use it if it has room; else carry on as usual.
        if prefer:
            for r in self.routes:
                if r.name == prefer and r.name not in tried and self._ok_now(r, now) and self._sees(r, pictures):
                    return r
        free = [r for r in self.routes if r.name not in tried and self._ok_now(r, now) and self._sees(r, pictures)]
        if not free:
            return None
        # Gemini's and Claude's best first; the rest only when those can't answer.
        strong = [r for r in free if r.service in self.premium and r.tier == 1]
        free = strong or free
        best_tier = min(r.tier for r in free)
        tier = [r for r in free if r.tier == best_tier]
        # Most of today's allowance left (as a share) first; ties → fewest used.
        return max(tier, key=lambda r: (1 - self._count(r) / max(1, self._limit_of(r)), -self._count(r)))

    def _note_use(self, r):
        self.used[r.bucket or r.name] = self._count(r) + 1
        self.minute.setdefault(r.name, []).append(time.time())

    def _rest(self, key, seconds, why):
        self.rest[key] = time.time() + seconds
        self.why[key] = why

    # ── the per-account cap ──
    def over_cap(self, user_key):
        """True when this account has used today's questions (owner: never)."""
        if user_key is None or self.cap <= 0:
            return False
        with self.lock:
            self._roll()
            return self.users.get(user_key, 0) >= self.cap

    def _count_user(self, user_key):
        if user_key is not None:
            self.users[user_key] = self.users.get(user_key, 0) + 1

    # ── asking ──
    def ask(self, system, prompt, max_tokens, user_key=None, opener=None, prefer=None, images=None):
        """→ (True, {text, model, provider}) or (False, (code, reason, status, upstream)).
        images: [(mime, base64)] → only routes that can read pictures are used."""
        opener = opener or urllib.request.urlopen
        images = images or []
        if images and self.routes and not any(r.vision for r in self.routes):
            return False, ("AI_NO_VISION", "None of this server's AI models can read pictures. Add GEMINI_KEY (or GROQ_KEY with the Llama 4 Scout model) in Render › lazy-notes › Environment, or type the figure's values instead.", 503, None)
        if images and self.routes and not any(self._sees(r, len(images)) for r in self.routes):
            most = max(IMAGE_CAP.get(r.name, MAX_IMAGES) for r in self.routes if r.vision)
            return False, ("AI_NO_VISION", f"None of this server's AI models take {len(images)} pictures at once (the most is {most}). Send fewer pages, or add GEMINI_KEY for more.", 503, None)
        if not self.routes:
            return False, ("NO_AI_KEY", "This server has no AI key: add GROQ_KEY or GEMINI_KEY (or another service's key) in Render › lazy-notes › Environment.", 503, None)
        if self.over_cap(user_key):
            return False, ("AI_DAILY_CAP", f"You've used today's {self.cap} AI questions. They come back at midnight (UTC). The offline helpers still work.", 429, None)
        start = time.time()
        tried, last = set(), None
        wanted_why = None   # why the model the student picked wasn't the one used
        if prefer:
            with self.lock:
                self._roll()
                wanted_why = self._unusable(prefer, len(images))
        while len(tried) < MAX_TRIES and time.time() - start < TOTAL_SECONDS - 3:
            with self.lock:
                self._roll()
                r = self._pick(tried, prefer, len(images))
                if r is None:
                    break
                self._note_use(r)
            tried.add(r.name)
            left = max(5, min(TRY_SECONDS, TOTAL_SECONDS - (time.time() - start)))
            ok, out = self._call(r, system, prompt, max_tokens, left, opener, images)
            if ok:
                with self.lock:
                    self._count_user(user_key)
                res = {"text": out, "model": r.model, "provider": r.service}
                if prefer and r.name != prefer and wanted_why:
                    res["wanted"], res["wanted_why"] = prefer, wanted_why
                return True, res
            code, reason, status, upstream, rest = out
            if prefer and r.name == prefer:
                wanted_why = {"AI_RATE_LIMIT": "its allowance is used up", "AI_MODEL_NOT_FOUND": "it doesn't exist any more",
                              "AI_TIMEOUT": "it took too long", "AI_KEY_REFUSED": "its key was refused",
                              "AI_BLOCKED": "its service blocked the server",
                              "AI_NO_CREDIT": "its credit has run out", "AI_REFUSED": "it declined that question"}.get(code, "it had a problem")
            last = (code, reason, status, upstream)
            with self.lock:
                if rest:
                    self._rest(*rest)
            if code in ("AI_BAD_REQUEST",) and upstream == 400 and "context" in reason.lower():
                continue   # too long for this model: another may take it
        if last is None and images:
            return False, ("AI_RATE_LIMIT", "Every AI that can read pictures is used up for now. Try again in a minute, or type the figure's values instead (text questions have more room).", 503, None)
        if last is None:
            return False, ("AI_RATE_LIMIT", "Every free AI model is used up for now. Try again in a minute; the daily ones come back at midnight (UTC). The offline helpers still work.", 503, None)
        if last[0] in ("AI_RATE_LIMIT",) or len(tried) > 1:
            return False, ("AI_RATE_LIMIT" if last[0] == "AI_RATE_LIMIT" else last[0],
                           f"Tried {len(tried)} AI model(s), none answered. Last: {last[1]}", last[2], last[3])
        return False, last

    # ── one service call ──
    def _request(self, r, system, prompt, max_tokens, images=None):
        model = r.model
        images = images or []
        if r.shape == "gemini":
            url = f"{r.base}/models/{model}:generateContent"
            headers = {"x-goog-api-key": r.key}
            gen = {"maxOutputTokens": max_tokens, "temperature": 0.2}
            if "2.5" in model and images:
                # A figure needs some working out (nodes, KCL); thinking counts against the room.
                gen["thinkingConfig"] = {"thinkingBudget": 1024}
                gen["maxOutputTokens"] = max_tokens + 1024
            elif "2.5" in model:
                gen["thinkingConfig"] = {"thinkingBudget": 0}   # answer, don't think (thinking eats the room)
            else:
                gen["maxOutputTokens"] = max(max_tokens * 2, 1024)
            parts = [{"text": prompt}] + [{"inline_data": {"mime_type": m, "data": d}} for (m, d) in images]
            payload = {"contents": [{"role": "user", "parts": parts}], "generationConfig": gen}
            if system:
                payload["systemInstruction"] = {"parts": [{"text": system}]}
        elif r.shape == "anthropic":
            url = f"{r.base}/messages"
            headers = {"x-api-key": r.key, "anthropic-version": "2023-06-01"}
            content = prompt if not images else (
                [{"type": "image", "source": {"type": "base64", "media_type": m, "data": d}} for (m, d) in images]
                + [{"type": "text", "text": prompt}])
            payload = {"model": model, "max_tokens": max_tokens, "messages": [{"role": "user", "content": content}]}
            if system:
                payload["system"] = system
            if re.match(r"claude-(opus|sonnet|haiku|fable)-5", model):
                # Claude 5 models always think a little; thinking counts against
                # max_tokens, so give it room, and keep it quick (effort).
                effort = (self.env.get("ANTHROPIC_EFFORT") or "low").strip().lower()
                payload["max_tokens"] = max_tokens + 4000
                payload["output_config"] = {"effort": effort if effort in ("low", "medium", "high") else "low"}
                if re.match(r"claude-(opus|sonnet)-5-5", model):
                    # A question Claude's safety check declines is retried on a
                    # model that can answer it, inside the same call.
                    headers["anthropic-beta"] = "server-side-fallback-2026-07-01"
                    payload["fallbacks"] = "default"
        else:
            url = f"{r.base}/chat/completions"
            headers = {"Authorization": f"Bearer {r.key}"}
            content = prompt if not images else (
                [{"type": "text", "text": prompt}]
                + [{"type": "image_url", "image_url": {"url": f"data:{m};base64,{d}"}} for (m, d) in images])
            messages = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": content}]
            thinking = re.search(r"gpt-oss|qwen3|qwen-3|deepseek-r1|reason", model, re.I)
            payload = {"model": model, "max_tokens": max(max_tokens, 400) if thinking else max_tokens,
                       "temperature": 0.2, "messages": messages}
            if "gpt-oss" in model.lower() and r.service in ("groq", "cerebras", "openrouter"):
                payload["reasoning_effort"] = "low"
        headers.update({"Content-Type": "application/json", "Accept": "application/json", "User-Agent": UA})
        return url, headers, payload

    def _call(self, r, system, prompt, max_tokens, timeout, opener, images=None):
        """→ (True, text) or (False, (code, reason, status, upstream, rest))
        where rest = (key, seconds, why) or None."""
        url, headers, payload = self._request(r, system, prompt, max_tokens, images)
        req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=headers, method="POST")
        who = f"{r.service} · {r.model}"
        try:
            with opener(req, timeout=timeout) as answer:
                raw = answer.read().decode("utf-8", "replace")
            data = json.loads(raw or "{}")
        except urllib.error.HTTPError as err:
            raw = err.read().decode("utf-8", "replace")[:600]
            detail = raw
            try:
                j = json.loads(raw)
                e = j.get("error") if isinstance(j, dict) else None
                if isinstance(j, list) and j:
                    e = (j[0] or {}).get("error")
                detail = (e.get("message") if isinstance(e, dict) else e) or (j.get("message") if isinstance(j, dict) else None) or raw
            except Exception:
                pass
            detail = str(detail).strip()[:240]
            st = err.code
            if st == 429:
                retry = err.headers.get("retry-after") if err.headers else None
                try:
                    wait = float(retry) if retry else None
                except ValueError:
                    wait = None
                if wait is None:   # Gemini puts it in the body: "retryDelay": "34s"
                    m = re.search(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"', raw)
                    wait = float(m.group(1)) if m else None
                daily = re.search(r"per.?day|daily|RPD|TPD|requests per day|tokens per day", raw, re.I)
                secs = _secs_to_midnight() if daily else (wait if wait and wait < 6 * 3600 else 60)
                # Account-wide services (OpenRouter, Mistral, Cloudflare) rest as a whole.
                rest_key = f"svc:{r.service}" if r.bucket else r.name
                return False, ("AI_RATE_LIMIT", f"{who}: allowance used up. {detail}", 502, st, (rest_key, secs, "used up"))
            if st == 402 or (st == 400 and re.search(r"credit balance|billing", raw, re.I)):
                return False, ("AI_NO_CREDIT", f"{who}: out of credit; top up at console.anthropic.com or the free models carry on. {detail}", 502, st, (f"svc:{r.service}", 6 * 3600, "no credit"))
            if st in (401, 403) and ("1010" in raw or "cloudflare" in raw.lower()) and r.service != "cloudflare":
                return False, ("AI_BLOCKED", f"{who}: the service's firewall blocked this server. {detail}", 502, st, (f"svc:{r.service}", 3600, "blocked"))
            if st in (401, 403):
                return False, ("AI_KEY_REFUSED", f"{who}: the key was refused; check {SERVICES.get(r.service, {}).get('env', 'AI_KEY')} on Render. {detail}", 502, st, (f"svc:{r.service}", 3600, "key refused"))
            if st == 404 or (st == 400 and re.search(r"model.*(not|does not|doesn't) (exist|found|available|supported)|unknown model|invalid model|decommissioned|deprecated", raw, re.I)):
                return False, ("AI_MODEL_NOT_FOUND", f"{who}: no such model any more. {detail}", 502, st, (r.name, 86400, "model not found"))
            if st == 400 or st == 413:
                return False, ("AI_BAD_REQUEST", f"{who}: didn't accept the request. {detail}", 502, st, None)
            return False, ("AI_SERVICE_ERROR", f"{who}: service problem ({st}). {detail}", 502, st, (r.name, 120, f"error {st}"))
        except (socket.timeout, TimeoutError):
            return False, ("AI_TIMEOUT", f"{who}: took too long.", 504, None, (r.name, 120, "timeout"))
        except urllib.error.URLError as err:
            why = getattr(err, "reason", err)
            if isinstance(why, (socket.timeout, TimeoutError)):
                return False, ("AI_TIMEOUT", f"{who}: took too long.", 504, None, (r.name, 120, "timeout"))
            return False, ("AI_UNREACHABLE", f"{who}: couldn't reach {urllib.parse.urlsplit(url).hostname} ({why}).", 502, None, (f"svc:{r.service}", 120, "unreachable"))
        except ValueError:
            return False, ("AI_BAD_REPLY", f"{who}: answered with something that isn't JSON.", 502, None, (r.name, 120, "bad reply"))
        except Exception as err:
            return False, ("AI_UNREACHABLE", f"{who}: {type(err).__name__}: {err}", 502, None, (r.name, 120, "error"))

        if r.shape == "gemini":
            parts = ((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
            text = "".join(p.get("text") or "" for p in parts if not p.get("thought"))
        elif r.shape == "anthropic":
            if data.get("stop_reason") == "refusal":
                return False, ("AI_REFUSED", f"{who}: declined to answer that.", 502, None, None)
            text = "".join(b.get("text") or "" for b in (data.get("content") or []) if b.get("type") == "text")
        else:
            text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        text = re.sub(r"^\s*<think>.*?</think>\s*", "", text or "", flags=re.S).strip()
        if not text:
            finish = (data.get("choices") or [{}])[0].get("finish_reason") if r.shape == "openai" else ""
            if finish == "length":
                return False, ("AI_TOO_SHORT", f"{who}: used all its room thinking and wrote no answer.", 502, None, None)
            return False, ("AI_EMPTY", f"{who}: answered with nothing.", 502, None, None)
        return True, text

    # ── for /api/ai/status ──
    def status(self, detail=False):
        now = time.time()
        with self.lock:
            self._roll()
            out = {"services": self.services(), "routes": len(self.routes), "daily_cap": self.cap,
                   "ready": sum(1 for r in self.routes if self._ok_now(r, now))}
            if detail:
                out["table"] = [{
                    "route": r.name, "tier": r.tier, "used_today": self._count(r), "limit_today": self._limit_of(r),
                    "resting_for_s": int(max(self.rest.get(r.name, 0), self.rest.get(f"svc:{r.service}", 0)) - now) if max(self.rest.get(r.name, 0), self.rest.get(f"svc:{r.service}", 0)) > now else 0,
                    "why": self.why.get(r.name) or self.why.get(f"svc:{r.service}") or "",
                } for r in self.routes]
                out["accounts_today"] = len(self.users)
            return out
