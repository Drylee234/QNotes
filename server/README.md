# Lazy Notes server

Keeps a copy of your notes (sent by the extension) and shows them on your
phone as a read-only website.

## Run it on your computer

```bash
cd server
pip install -r requirements.txt
LAZYNOTES_KEY=pick-a-long-secret python app.py
```

Or `python app.py --dev`, which makes up a key and prints it.

It listens on port 8787. On your phone (same Wi-Fi), open
`http://<your computer's IP>:8787` and type the key. In the extension, set the
server address to `http://<your computer's IP>:8787` (or
`http://localhost:8787`) with the same key.

Without `DATABASE_URL`, notes are kept in `server/lazynotes.db` (SQLite;
change with `LAZYNOTES_DB`).

## Put it online (Render, free)

1. Push this repo to GitHub, then in Render: **New → Blueprint** and pick the
   repo. `render.yaml` creates the web service and a free Postgres database.
2. Open the service's **Environment** tab and copy `LAZYNOTES_KEY` (Render
   generated it). Use it in the extension and on your phone.
3. Your site is `https://lazy-notes-xxxx.onrender.com`.

Free services sleep after about 15 minutes without visits and wake on the
next request (up to a minute). The extension checks `/api/health` and retries,
so syncs still arrive. Render's free Postgres expires after a while (see
their current limits), so keep downloading backups from the extension too.

## Move the database (e.g. Render Postgres → Supabase)

The server only reads `DATABASE_URL`. To move without losing accounts or notes:

1. Make the new Postgres (Supabase: **Connect** › **Session pooler** string,
   `postgresql://postgres.<ref>:<password>@aws-…pooler.supabase.com:5432/postgres`;
   the "Direct connection" host is IPv6-only and Render can't reach it).
2. On Render › lazy-notes › Environment, set `OLD_DATABASE_URL` to the old
   database's **Internal Database URL** and `DATABASE_URL` to the new string,
   in one save (one deploy).
3. On start the server copies every table over in one go (all or nothing;
   logs say `Copied: users N, …`) and notes it in `db_move`, so it never copies
   twice. If the copy fails, the deploy fails and Render keeps the previous
   one running.
4. Check the logs and log in, then delete `OLD_DATABASE_URL`.

If something was saved in the new database before the copy ran, those rows are
kept in `early_<table>`. New accounts (and their notes) are added next to the
old ones; an account that repeats an old name or email, and the owner's early
snapshots, only stay in `early_<table>` (the old data wins).

Supabase pauses free projects that go unused for about a week. `/api/health`
reads the database at most every 30 minutes, so an uptime monitor on that
address keeps the project in use.

On Postgres the server turns on row level security for its tables (no
policies), so Supabase's public web API can't read them; the server itself
connects as the tables' owner and isn't affected.

## API

All `/api` calls except health need `Authorization: Bearer <LAZYNOTES_KEY>`.

| Call | Does |
|---|---|
| `GET /api/health` | `{"ok": true, "app": "lazy-notes"}`, no key needed |
| `PUT /api/snapshot` | body `{"app":"lazy-notes","version":1,"sentAt":…,"data":{"lazynotes":…,"lnDocs":…}}` → `{"ok":true,"savedAt":…}` (max 30 MB) |
| `GET /api/snapshot` | `{"savedAt":…,"data":…}`, or 404 before the first sync |
| `POST /api/ai` | body `{"system":…,"prompt":…,"max_tokens":…}` → `{"ok":true,"text":…}` — see **AI key** below |

The latest snapshot and the 5 before it are kept.

## The web app writes too (2026-12-09)

On a computer the web app (`/app`) takes notes on its own. Every edit is a
small step sent to `POST /api/changes` (`{items: [change…]}`; the steps are in
`shared/note-changes.js`, mirrored by `apply_change` here). The server applies
it to the latest notes at once and, if the account has an extension (its
snapshots carry `lnExtAt`), queues it; the extension applies the queue after
its sync and deletes each step with `DELETE /api/changes/<id>?v=2` (older
extensions can only delete `add_topic`). Until then, every snapshot the
extension sends gets the queued steps applied again, so nothing written on the
web is lost. Web edits mark the snapshot `lnWebEdit` and change the newest copy
in place when it was the web's too (the extension's copies stay as backups).

| Variable | Meaning |
|---|---|
| `WEB_SIGNUPS` | `on` (default): accounts can be made on the login page too · `off`: only in the extension |

## Accounts and sharing

`LAZYNOTES_KEY` still works and is "the owner" (the notes you already synced).
People can also make accounts (extension: Settings › Sync › Create account; the
phone site logs in with the same username and password). Each account has its
own notes; a login gives a token that works everywhere the key does (sync, AI).

| Variable | Meaning |
|---|---|
| `INVITE_CODE` | optional: new accounts must type this code |
| `SIGNUPS` | `open` (default without `INVITE_CODE`) · `invite` (default with one) · `closed` |

Never give out `LAZYNOTES_KEY` as an invite: it opens the owner's own notes.

Every account has a **username** (3–32 letters, numbers, `. _ -`, no `@`) **and an
email** (unique; used for password resets, and for sharing). Logging in, Forgot
password and "send to" all take either one.

Routes: `GET /api/signup-info`, `POST /api/signup {username, email, password, invite}` (only from the extension: `Origin: chrome-extension://…`; the phone site only logs in;
errors `BAD_USERNAME`, `BAD_EMAIL`, `USERNAME_TAKEN`, `EMAIL_TAKEN`, `SHORT_PASSWORD`),
`POST /api/login {username (or email), password}`, `POST /api/logout`,
`GET /api/me` → `{username, email, needsEmail, needsUsername, googleOnly}`,
`POST /api/account/email {email, password}` (password not needed for Google-only accounts),
`POST /api/account/username {username}` (only the name changes: notes, shares,
inbox and documents are kept by account id).

Older accounts: on start the server copies an email-shaped username into the
empty email column (usernames are never changed). Username-only accounts get
"Add your email" in the extension (`needsEmail`); email-as-username and old Google
accounts get "Pick a username" (`needsUsername`). An old extension that sends only
`{username, password}` to `/api/signup` still works (an email there becomes both).
New Google accounts get a username made from the email (`sam.k`, `sam.k2`, …).
Sharing: `POST /api/share {course, topic, notes, to?}` → `{url: /s/<id>}`, a
read-only copy anyone with the link can open (`GET /api/share/<id>`); with
`to`, it also lands in that account's inbox (`GET /api/inbox`). Accounts can use
the server's AI too.

### Forgot password

`/reset` is the "Forgot your password?" page (linked from the phone login and
the extension's Account & sync). Routes: `POST /api/forgot {username}` (emails a
30-minute, one-use link `…/reset#t=…` to the account's email (the request names
the account by username or email); always the
same answer, 5 an hour per IP and per username), `POST /api/reset {token, password}`
(sets it, logs the account out everywhere, returns a new login token), and
`POST /api/reset-link {username}` with the server key → `{link}` valid 24 h, to
send a tester by hand when there's no email:

    curl -X POST https://<server>/api/reset-link -H "Authorization: Bearer $LAZYNOTES_KEY" \
         -H "Content-Type: application/json" -d '{"username":"friend@gmail.com"}'

Email is off until `SMTP_HOST` is set (without it `/api/forgot` says "ask
whoever gave you Q-notes"):

| Variable | Meaning |
|---|---|
| `SMTP_HOST` | `smtp.gmail.com` (Gmail) or `smtp-relay.brevo.com` (Brevo, free) |
| `SMTP_PORT` | `587` (default, STARTTLS) or `465` (SSL) |
| `SMTP_USER` | Gmail address / Brevo SMTP login |
| `SMTP_PASS` | Gmail **App password** (needs 2-step verification) / Brevo SMTP key |
| `MAIL_FROM` | sender address (default `SMTP_USER`; on Brevo a verified sender) |
| `PUBLIC_URL` | optional: the address links point to (Render's own address is used by default) |

### Sign in with Google (optional)

1. [Google Cloud Console](https://console.cloud.google.com/) › APIs & Services › **OAuth consent screen**: External, app name "Lazy Notes", your email; add yourself (and testers) under Test users, or publish it.
2. **Credentials › Create credentials › OAuth client ID** › Web application. Authorized redirect URI: `https://<your server>/auth/google/callback` (for Render: `https://lazy-notes-c07b.onrender.com/auth/google/callback`).
3. On Render › Environment add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The "Continue with Google" buttons appear by themselves (extension and phone).

New Google accounts are only made from the extension; on the phone Google only logs in to an existing account. A Google sign-in logs in to the account with that email (its email, or an old account named by it).

### Google Drive folders (optional, needs Sign in with Google above)

Home › Google Drive › Connect Drive / + Add a folder: the files in a Drive folder are **listed** in the extension (marked "Drive"); a file only downloads when you press Open. Code: `server/drive.py`, `background/bg_drive.js`, `sidepanel/drive-home.js`.

1. Google Cloud Console (same project as the sign-in client) › APIs & Services › Library › **Google Drive API** › Enable.
2. OAuth consent screen › Data access › add the scope `.../auth/drive.readonly` (a "restricted" scope: fine unverified for a private app).
3. Nothing to add on Render: it reuses `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` and the same return address.

While the consent screen is in **Testing**, Google ends each Drive connection after 7 days (the panel shows "Reconnect"). Publishing it ("In production", unverified) stops that; people then see Google's "unverified app" screen once.
Refresh tokens are kept sealed with `DRIVE_SECRET` (or `LAZYNOTES_KEY` when unset; changing it means everyone reconnects).
Routes: `GET /api/drive`, `POST /api/drive/connect`, `POST /api/drive/disconnect`, `GET /api/drive/browse?parent=`, `POST /api/drive/folders`, `DELETE /api/drive/folders/<id>`, `GET /api/drive/files`, `GET /api/drive/file/<id>`. Test without Google: `tools/fake-google-drive.py`.

## Many free AI services at once (auto-routing)

Put one key per service on Render › lazy-notes › Environment. A service without
a key is skipped. The strong ones answer first: Gemini's and Claude's best
models. Only when those are used up, resting or out of credit do the others
(Groq, Cerebras, …) get a turn: then the best model that still has free
allowance left today, spread evenly; "too many requests" → the next one is tried
at once. Full list, models and rules: `ai_router.py` (top of the file).

| Variable | Where to get it |
|---|---|
| `GEMINI_KEY` | https://aistudio.google.com/apikey |
| `GROQ_KEY` | https://console.groq.com/keys |
| `CEREBRAS_KEY` | https://cloud.cerebras.ai › API keys |
| `OPENROUTER_KEY` | https://openrouter.ai/keys |
| `MISTRAL_KEY` | https://console.mistral.ai/api-keys |
| `GITHUB_MODELS_KEY` | GitHub › Settings › Developer settings › fine-grained token, "Models: read" |
| `CLOUDFLARE_KEY` + `CLOUDFLARE_ACCOUNT_ID` | dash.cloudflare.com › AI › Workers AI |
| `SAMBANOVA_KEY` | https://cloud.sambanova.ai/apis |
| `ANTHROPIC_KEY` | https://console.anthropic.com › API keys (Claude; **paid**, every question uses credits) |
| `ANTHROPIC_DAILY` | Claude questions per day for the whole server (default 100; 0 = Claude off) |
| `ANTHROPIC_EFFORT` | how hard Claude thinks: `low` (default, quicker), `medium`, `high` |
| `AI_PREMIUM` | which services go first (default `gemini,anthropic`; `none` = no favourites) |
| `AI_DAILY_CAP` | questions per account per day (default 40, 0 = no cap; the server key has none) |
| `AI_MODELS_<SERVICE>` | your own model list, comma-separated, e.g. `AI_MODELS_GROQ` |

`GET /api/ai/status` with the server key shows every route: used today, its
limit, and whether it's resting and why. Testers only see "ready" or not. The old
`AI_KEY` / `AI_PROVIDER` / `AI_MODEL` below still work and join the pool.

## AI key on the server (so it isn't in Chrome)

The extension can ask this server to do its AI jobs instead of holding an AI
key itself. The key then lives in one place — a Render environment variable —
works on every device you use, and can be changed without touching Chrome.

Set these on the service's **Environment** tab, then **Save** (Render
restarts it):

| Variable | What to put |
|---|---|
| `AI_KEY` | the AI service's key (required) — a **Groq API key** unless you set `AI_PROVIDER` to something else |
| `AI_PROVIDER` | `groq` (the default), `gemini`, `anthropic` or `openrouter` |
| `AI_MODEL` | a model name; left out, the provider's usual one is used |
| `AI_BASE` | only for something else OpenAI-shaped (Mistral, Cerebras, …) |

Then in the extension: **Settings › AI › Service → My Lazy Notes server**, and
press **Test connection**. There is no key or model to type: it uses the sync
address and sync key you already set, and the AI key never leaves Render.

`POST /api/ai` needs the same `LAZYNOTES_KEY` as everything else. The
extension still writes the jobs themselves (`background/bg_ai.js`), so this
endpoint only adds the key and translates between the services' request
shapes. Nothing it relays — no prompt, no note text, no key — is stored or
logged here.

A free Render service sleeps after a while, so the first AI press after a
quiet spell waits for it to wake (up to about a minute), exactly like sync.

## AI error codes
Every `/api/ai` failure returns `{ ok:false, code, reason }` and the extension shows `[CODE]`.
`GET /api/ai/status` (Bearer sync key) says how AI is set up without calling the AI: `has_key`, `key_length`, `key_looks_like`, `provider`, `model`. It never returns the key.

| Code | Meaning / fix |
|---|---|
| SYNC_KEY_WRONG | Extension's sync key ≠ `LAZYNOTES_KEY` |
| NO_AI_KEY | Add `AI_KEY` on Render |
| BAD_PROVIDER | `AI_PROVIDER` unknown and no `AI_BASE` |
| AI_KEY_REFUSED | The service said 401: wrong/expired key, or the key is for another service than `AI_PROVIDER` |
| AI_FORBIDDEN / AI_BLOCKED | 403 / firewall (Cloudflare) |
| AI_MODEL_NOT_FOUND | Fix `AI_MODEL` |
| AI_RATE_LIMIT | Free allowance used up |
| AI_BAD_REQUEST / AI_SERVICE_ERROR | 400 / 5xx from the service |
| AI_NO_VISION | A question carried pictures but none of the server's models can read them (or take that many: up to 8 per question, Llama 4 Scout on Groq 5): add `GEMINI_KEY`, or `AI_VISION_MODELS=model,…` for your own |
| AI_TOO_SHORT | A "thinking" model (gpt-oss…) used all its tokens thinking; the server now gives it room + reasoning_effort low |
| AI_TIMEOUT / AI_UNREACHABLE | No answer / network from Render |
| Extension only: SERVER_WAKING, SERVER_OLD, UNREACHABLE, TIMEOUT, OFFLINE, KEY_REFUSED, RATE_LIMIT… | Shown when the server can't answer, or on the direct route |

### Deleting an account
- `POST /api/account/delete {password}` (logged in; a Google-only account sends `{confirm: "DELETE"}`): deletes the account and everything the server keeps for it (logins, reset links, synced notes, topics it shared and copies sent to it, documents, usage reports). Notes on the person's computer stay. In the extension: Settings › Account & sync › "Delete my account…".
- `POST /api/admin/delete-account {username}` with the server key: the owner deletes any account by username or email.
