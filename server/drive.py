"""Google Drive folders for Q-notes: pick a Drive folder, and the files in it
show up in the extension (and later the phone) on their own.

The server does the Google side, so nothing about Google lives in Chrome:
it keeps each account's Drive refresh token (sealed with the server's own
secret), lists the folders and hands the files over. It reuses the Google
sign-in client (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) and its return
address /auth/google/callback, so no new redirect URI is needed. The Google
Cloud project needs the Google Drive API switched on.

Scope: drive.readonly (whole folders, also ones shared with you). Google
calls that a "restricted" scope: fine for a private app (Testing mode, or
published but unverified). In Testing mode Google ends the connection after
7 days: the extension then shows "Reconnect".

Routes (all /api ones need the usual Bearer token):
  GET    /api/drive                      { connected, email, folders, setup }
  POST   /api/drive/connect              { url }  open it in a tab
  GET    /auth/drive?s=…                 → Google → /auth/google/callback → /auth/done#drive=1
  POST   /api/drive/disconnect
  GET    /api/drive/browse?parent=root|shared|<id>   folders to pick from
  POST   /api/drive/folders              { link | id, course, sub }  add (or change) one
  DELETE /api/drive/folders/<id>
  GET    /api/drive/files                { folders: [{ id, name, course, files: [...] , error }] }
  GET    /api/drive/file/<id>            the file's bytes (Google Docs/Slides come as .docx/.pptx)
"""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from flask import Response, jsonify, redirect, request

SCOPE = "https://www.googleapis.com/auth/drive.readonly"
DRIVE_API = os.environ.get("DRIVE_API_URL", "https://www.googleapis.com/drive/v3").rstrip("/")
GOOGLE_REVOKE = os.environ.get("GOOGLE_REVOKE_URL", "https://oauth2.googleapis.com/revoke")
UA = {"User-Agent": "LazyNotesServer/1.0"}
FOLDER = "application/vnd.google-apps.folder"
MAX_FOLDERS = 20          # per account
MAX_SUB = 40              # sub-folders looked into per watched folder
FILE_MAX = 80 * 1024 * 1024
KINDS = {   # Drive mimeType → (kind, export mimeType or None)
    "application/pdf": ("pdf", None),
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ("pptx", None),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ("docx", None),
    "application/epub+zip": ("epub", None),
    "application/vnd.google-apps.presentation": ("pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    "application/vnd.google-apps.document": ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
}
EXT = {"pdf": ".pdf", "pptx": ".pptx", "docx": ".docx", "epub": ".epub"}

_states = {}          # "d.<random>" → (user_key, expires); one worker, so memory is fine
_access = {}          # user_key → (access_token, expires)
_lock = threading.Lock()


class DriveError(Exception):
    def __init__(self, code, reason, status=502):
        super().__init__(reason)
        self.code, self.reason, self.status = code, reason, status


def register(app, ctx):
    """ctx: store(), who(), user_key_of(w), google() → (id, secret, auth_url, token_url),
    secret() → the server's own secret (for sealing tokens)."""

    # ── storage ──
    def conn():
        return ctx.store()._conn()

    def q(sql):
        return ctx.store().q(sql)

    def ensure_table():
        js = "JSONB" if ctx.store().pg else "TEXT"
        with conn() as c:
            c.execute(f"CREATE TABLE IF NOT EXISTS drive_links (user_key TEXT PRIMARY KEY, email TEXT, token TEXT, "
                      f"folders {js}, at TEXT NOT NULL)")

    ready = {"done": False}

    def table():
        if not ready["done"]:
            ensure_table()
            ready["done"] = True

    def row(user_key):
        table()
        with conn() as c:
            r = c.execute(q("SELECT email, token, folders FROM drive_links WHERE user_key = ?"), (user_key,)).fetchone()
        if not r:
            return None
        folders = r[2] if isinstance(r[2], list) else json.loads(r[2] or "[]")
        return {"email": r[0], "token": r[1], "folders": folders}

    def save(user_key, **patch):
        table()
        cur = row(user_key) or {"email": None, "token": None, "folders": []}
        cur.update(patch)
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        with conn() as c:
            c.execute(q("DELETE FROM drive_links WHERE user_key = ?"), (user_key,))
            c.execute(q("INSERT INTO drive_links (user_key, email, token, folders, at) VALUES (?, ?, ?, ?, ?)"),
                      (user_key, cur["email"], cur["token"], json.dumps(cur["folders"]), now))
        return cur

    # ── the refresh token, sealed with the server's secret ──
    def _k():
        return hashlib.sha256(("q-notes drive|" + (os.environ.get("DRIVE_SECRET") or ctx.secret() or "")).encode()).digest()

    def _stream(nonce, n):
        out, i = b"", 0
        while len(out) < n:
            out += hmac.new(_k(), nonce + i.to_bytes(4, "big"), hashlib.sha256).digest()
            i += 1
        return out[:n]

    def seal(text):
        nonce = secrets.token_bytes(16)
        raw = text.encode()
        ct = bytes(a ^ b for a, b in zip(raw, _stream(nonce, len(raw))))
        tag = hmac.new(_k(), nonce + ct, hashlib.sha256).digest()[:16]
        return base64.urlsafe_b64encode(nonce + tag + ct).decode()

    def unseal(blob):
        try:
            data = base64.urlsafe_b64decode(blob.encode())
            nonce, tag, ct = data[:16], data[16:32], data[32:]
            if not hmac.compare_digest(tag, hmac.new(_k(), nonce + ct, hashlib.sha256).digest()[:16]):
                return None
            return bytes(a ^ b for a, b in zip(ct, _stream(nonce, len(ct)))).decode()
        except Exception:
            return None

    # ── Google ──
    def http(url, data=None, headers=None, timeout=30, raw=False):
        req = urllib.request.Request(url, data=data, headers={**UA, **(headers or {})})
        try:
            r = urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            try:
                j = json.loads(body)
            except Exception:
                j = {}
            return e.code, j
        except Exception:
            raise DriveError("DRIVE_UNREACHABLE", "Couldn't reach Google Drive. Try again in a minute.")
        if raw:
            return r.status, r
        with r:
            return r.status, json.loads(r.read().decode() or "{}")

    def access_token(user_key):
        with _lock:
            got = _access.get(user_key)
        if got and got[1] > time.time() + 60:
            return got[0]
        link = row(user_key)
        refresh = unseal(link["token"]) if link and link.get("token") else None
        if not refresh:
            raise DriveError("DRIVE_NOT_CONNECTED", "Google Drive isn't connected.", 409)
        gid, gsecret, _auth, token_url = ctx.google()
        status, j = http(token_url, urllib.parse.urlencode({
            "client_id": gid, "client_secret": gsecret, "refresh_token": refresh, "grant_type": "refresh_token"}).encode())
        if status != 200 or not j.get("access_token"):
            if j.get("error") in ("invalid_grant", "unauthorized_client"):
                # Testing-mode tokens end after 7 days, or access was taken away.
                save(user_key, token=None)
                raise DriveError("DRIVE_RECONNECT", "Google ended the Drive connection. Reconnect it.", 409)
            raise DriveError("DRIVE_ERROR", "Google Drive didn't answer properly. Try again.")
        with _lock:
            _access[user_key] = (j["access_token"], time.time() + int(j.get("expires_in") or 3000))
        return j["access_token"]

    def api(user_key, path, params=None):
        tok = access_token(user_key)
        url = f"{DRIVE_API}/{path}" + (("?" + urllib.parse.urlencode(params)) if params else "")
        status, j = http(url, headers={"Authorization": f"Bearer {tok}"})
        if status == 401:
            with _lock:
                _access.pop(user_key, None)
            tok = access_token(user_key)
            status, j = http(url, headers={"Authorization": f"Bearer {tok}"})
        if status == 404:
            raise DriveError("DRIVE_NOT_FOUND", "That folder isn't there any more, or this Google account can't open it.", 404)
        if status == 403:
            msg = str((j.get("error") or {}).get("message") or "")
            if "has not been used" in msg or "disabled" in msg:
                raise DriveError("DRIVE_API_OFF", "The Google Drive API is switched off for this server's Google project.", 503)
            raise DriveError("DRIVE_FORBIDDEN", "Google Drive refused (no access, or too many requests). Try again later.", 403)
        if status != 200:
            raise DriveError("DRIVE_ERROR", "Google Drive didn't answer properly. Try again.")
        return j

    def list_children(user_key, parent, folders_only=False, extra=""):
        out, page = [], None
        cond = f"'{parent}' in parents and trashed = false" if parent not in ("shared",) else "sharedWithMe = true and trashed = false"
        if folders_only:
            cond += f" and mimeType = '{FOLDER}'"
        for _ in range(10):   # 10 pages × 200: enough for any lecture folder
            params = {"q": cond + extra, "pageSize": 200, "supportsAllDrives": "true", "includeItemsFromAllDrives": "true",
                      "fields": "nextPageToken, files(id, name, mimeType, size, modifiedTime, createdTime)", "orderBy": "name"}
            if page:
                params["pageToken"] = page
            j = api(user_key, "files", params)
            out += j.get("files") or []
            page = j.get("nextPageToken")
            if not page:
                break
        return out

    def folder_id_from(text):
        text = str(text or "").strip()
        m = re.search(r"/folders/([A-Za-z0-9_-]{10,})", text) or re.search(r"[?&]id=([A-Za-z0-9_-]{10,})", text)
        if m:
            return m.group(1)
        return text if re.fullmatch(r"[A-Za-z0-9_-]{10,}", text) else None

    def fail(e):
        return jsonify(ok=False, code=e.code, reason=e.reason), e.status

    def me():
        w = ctx.who()
        return None if w is None else ctx.user_key_of(w)

    def setup_ok():
        gid, gsecret, _a, _t = ctx.google()
        return bool(gid and gsecret)

    # ── routes ──
    @app.get("/api/drive")
    def drive_info():
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        link = row(k) or {}
        return jsonify(ok=True, setup=setup_ok(), connected=bool(link.get("token")), email=link.get("email"),
                       folders=link.get("folders") or [])

    @app.post("/api/drive/connect")
    def drive_connect():
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        if not setup_ok():
            return jsonify(ok=False, code="DRIVE_NOT_SET_UP", reason="Google isn't set up on this server."), 503
        now = time.time()
        for s in [s for s, v in _states.items() if v[1] < now]:
            _states.pop(s, None)
        state = "d." + secrets.token_urlsafe(24)
        _states[state] = (k, now + 900)
        return jsonify(ok=True, url=request.host_url.rstrip("/") + "/auth/drive?s=" + urllib.parse.quote(state))

    @app.get("/auth/drive")
    def drive_start():
        state = request.args.get("s", "")
        st = _states.get(state)
        if not st or st[1] < time.time():
            return ctx.done({"error": "That link is old. Press Connect Google Drive again.", "drive": "1", "from": "ext"})
        gid, _s, auth_url, _t = ctx.google()
        params = {"client_id": gid, "redirect_uri": request.host_url.rstrip("/") + "/auth/google/callback",
                  "response_type": "code", "scope": "openid email " + SCOPE, "state": state,
                  "access_type": "offline", "prompt": "consent select_account", "include_granted_scopes": "true"}
        return redirect(f"{auth_url}?{urllib.parse.urlencode(params)}")

    def owns_state(state):
        return str(state or "").startswith("d.")

    def callback():
        """/auth/google/callback for a Drive connection (state "d.…")."""
        st = _states.pop(request.args.get("state", ""), None)
        if not st or st[1] < time.time():
            return ctx.done({"error": "That took too long. Press Connect Google Drive again.", "drive": "1", "from": "ext"})
        user_key = st[0]
        code = request.args.get("code", "")
        if not code:
            return ctx.done({"error": "Drive wasn't connected (cancelled).", "drive": "1", "from": "ext"})
        if SCOPE not in str(request.args.get("scope", SCOPE)):
            return ctx.done({"error": "Tick the Google Drive box on Google's page so Q-notes can see your folders.", "drive": "1", "from": "ext"})
        gid, gsecret, _a, token_url = ctx.google()
        try:
            status, tok = http(token_url, urllib.parse.urlencode({
                "code": code, "client_id": gid, "client_secret": gsecret,
                "redirect_uri": request.host_url.rstrip("/") + "/auth/google/callback",
                "grant_type": "authorization_code"}).encode())
        except DriveError:
            status, tok = 0, {}
        if status != 200 or not tok.get("refresh_token"):
            return ctx.done({"error": "Google didn't give Drive access. Try again.", "drive": "1", "from": "ext"})
        email = ""
        try:
            payload = tok.get("id_token", "").split(".")[1]
            email = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4))).get("email", "")
        except Exception:
            pass
        save(user_key, email=email, token=seal(tok["refresh_token"]))
        with _lock:
            _access[user_key] = (tok.get("access_token"), time.time() + int(tok.get("expires_in") or 3000))
        return ctx.done({"drive": "1", "email": email, "from": "ext"})

    @app.post("/api/drive/disconnect")
    def drive_disconnect():
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        link = row(k)
        refresh = unseal(link["token"]) if link and link.get("token") else None
        if refresh:
            try:
                http(GOOGLE_REVOKE, urllib.parse.urlencode({"token": refresh}).encode(), timeout=10)
            except DriveError:
                pass
        if link:
            save(k, token=None, email=None)   # the folder list stays, for a reconnect
        with _lock:
            _access.pop(k, None)
        return jsonify(ok=True)

    @app.get("/api/drive/browse")
    def drive_browse():
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        parent = request.args.get("parent", "root")
        if parent not in ("root", "shared") and not re.fullmatch(r"[A-Za-z0-9_-]{10,}", parent):
            return jsonify(ok=False, reason="bad folder"), 400
        try:
            items = list_children(k, parent, folders_only=True)
            name = {"root": "My Drive", "shared": "Shared with me"}.get(parent)
            if not name:
                name = api(k, f"files/{parent}", {"fields": "name", "supportsAllDrives": "true"}).get("name")
        except DriveError as e:
            return fail(e)
        return jsonify(ok=True, name=name, folders=[{"id": f["id"], "name": f["name"]} for f in items])

    @app.post("/api/drive/folders")
    def drive_add_folder():
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        b = request.get_json(silent=True) or {}
        fid = folder_id_from(b.get("id") or b.get("link"))
        if not fid:
            return jsonify(ok=False, code="DRIVE_BAD_LINK", reason="That isn't a Drive folder link. Copy it from the folder's Share › Copy link."), 400
        link = row(k) or {"folders": []}
        folders = [f for f in link.get("folders") or [] if f.get("id") != fid]
        if len(folders) >= MAX_FOLDERS:
            return jsonify(ok=False, code="DRIVE_TOO_MANY", reason=f"Up to {MAX_FOLDERS} folders."), 400
        try:
            meta = api(k, f"files/{fid}", {"fields": "id, name, mimeType", "supportsAllDrives": "true"})
        except DriveError as e:
            return fail(e)
        if meta.get("mimeType") != FOLDER:
            return jsonify(ok=False, code="DRIVE_NOT_FOLDER", reason="That link is a file, not a folder."), 400
        entry = {"id": fid, "name": meta.get("name") or "Folder", "course": str(b.get("course") or "")[:200] or None,
                 "sub": b.get("sub") is not False, "added": int(time.time() * 1000)}
        old = next((f for f in link.get("folders") or [] if f.get("id") == fid), None)
        if old:
            entry["added"] = old.get("added") or entry["added"]
        save(k, folders=folders + [entry])
        return jsonify(ok=True, folder=entry)

    @app.delete("/api/drive/folders/<fid>")
    def drive_remove_folder(fid):
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        link = row(k)
        if link:
            save(k, folders=[f for f in link.get("folders") or [] if f.get("id") != fid])
        return jsonify(ok=True)

    def files_in(k, folder):
        """The readable files in a watched folder (and its sub-folders, if asked)."""
        files, todo, seen = [], [(folder["id"], "")], set()
        while todo and len(seen) <= MAX_SUB:
            fid, path = todo.pop(0)
            if fid in seen:
                continue
            seen.add(fid)
            for f in list_children(k, fid):
                mt = f.get("mimeType")
                if mt == FOLDER:
                    if folder.get("sub", True):
                        todo.append((f["id"], (path + " › " if path else "") + f["name"]))
                    continue
                kind = KINDS.get(mt, (None,))[0]
                if not kind:
                    n = f.get("name", "").lower()
                    kind = next((k2 for k2, e in EXT.items() if n.endswith(e)), None)
                if not kind:
                    continue
                name = f["name"] if KINDS.get(mt, (None, None))[1] is None else f["name"] + EXT[kind]
                files.append({"id": f["id"], "name": name, "kind": kind, "size": int(f.get("size") or 0),
                              "modified": f.get("modifiedTime"), "created": f.get("createdTime"), "path": path})
        files.sort(key=lambda x: x.get("created") or "", reverse=True)
        return files

    @app.get("/api/drive/files")
    def drive_files():
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        link = row(k) or {}
        if not link.get("token"):
            return jsonify(ok=False, code="DRIVE_RECONNECT" if link.get("folders") else "DRIVE_NOT_CONNECTED",
                           reason="Google Drive isn't connected.", folders=link.get("folders") or []), 409
        out = []
        for folder in link.get("folders") or []:
            item = {k2: folder.get(k2) for k2 in ("id", "name", "course", "sub", "added")}
            try:
                item["files"] = files_in(k, folder)
            except DriveError as e:
                if e.code in ("DRIVE_RECONNECT", "DRIVE_UNREACHABLE", "DRIVE_API_OFF"):
                    return fail(e)
                item["files"], item["error"] = [], e.reason
            out.append(item)
        return jsonify(ok=True, email=link.get("email"), folders=out, at=int(time.time() * 1000))

    @app.get("/api/drive/file/<fid>")
    def drive_file(fid):
        k = me()
        if k is None:
            return jsonify(ok=False, reason="wrong or missing key"), 401
        if not re.fullmatch(r"[A-Za-z0-9_-]{10,}", fid):
            return jsonify(ok=False, reason="bad file"), 400
        try:
            meta = api(k, f"files/{fid}", {"fields": "id, name, mimeType, size", "supportsAllDrives": "true"})
            kind, export = KINDS.get(meta.get("mimeType"), (None, None))
            if not kind:
                n = meta.get("name", "").lower()
                kind = next((k2 for k2, e in EXT.items() if n.endswith(e)), None)
            if not kind:
                return jsonify(ok=False, code="DRIVE_NOT_READABLE", reason="Q-notes reads PDF, .pptx, .docx, .epub, Google Slides and Google Docs."), 415
            if int(meta.get("size") or 0) > FILE_MAX:
                return jsonify(ok=False, code="DRIVE_TOO_BIG", reason="That file is over 80 MB."), 413
            path = f"files/{fid}/export?" + urllib.parse.urlencode({"mimeType": export}) if export \
                else f"files/{fid}?alt=media&supportsAllDrives=true"
            tok = access_token(k)
            status, r = http(f"{DRIVE_API}/{path}", headers={"Authorization": f"Bearer {tok}"}, timeout=120, raw=True)
            if status != 200:
                raise DriveError("DRIVE_ERROR", "Google Drive didn't send the file. Try again.")
        except DriveError as e:
            return fail(e)

        def chunks():
            with r:
                while True:
                    b = r.read(256 * 1024)
                    if not b:
                        break
                    yield b
        name = meta.get("name") or "document"
        if export:
            name += EXT[kind]
        resp = Response(chunks(), mimetype={"pdf": "application/pdf"}.get(kind, export or meta.get("mimeType")))
        resp.headers["X-Drive-Kind"] = kind
        resp.headers["X-Drive-Name"] = urllib.parse.quote(name)
        resp.headers["Access-Control-Expose-Headers"] = "X-Drive-Kind, X-Drive-Name"
        resp.headers["Cache-Control"] = "private, no-store"
        return resp

    return owns_state, callback
