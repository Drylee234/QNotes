"""A stand-in for Google sign-in + the Drive API, to test Drive folders
(server/drive.py) without a real Google account.

    python tools/fake-google-drive.py 8790
    GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=y \
    GOOGLE_AUTH_URL=http://127.0.0.1:8790/auth GOOGLE_TOKEN_URL=http://127.0.0.1:8790/token \
    GOOGLE_REVOKE_URL=http://127.0.0.1:8790/revoke DRIVE_API_URL=http://127.0.0.1:8790/drive/v3 \
    LAZYNOTES_KEY=k python server/app.py

POST /fake/add {parent, name, kind}  drops a new file into a folder (to test "new files").
"""
import base64
import json
import sys
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

FOLDER = "application/vnd.google-apps.folder"
MIME = {"pdf": "application/pdf",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "gslides": "application/vnd.google-apps.presentation", "txt": "text/plain"}


def tiny_pdf(title):
    text = f"BT /F1 24 Tf 72 700 Td ({title}) Tj ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>\nstream\n" % len(text) + text + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x)
    return out


T0 = "2026-12-01T10:00:00.000Z"
FILES = {
    "folderBME213xx": {"name": "BME213 slides", "mimeType": FOLDER, "parents": ["root"]},
    "folderGET201xx": {"name": "GET 201", "mimeType": FOLDER, "parents": ["root"]},
    "folderWeek2xxx": {"name": "Week 2", "mimeType": FOLDER, "parents": ["folderBME213xx"]},
    "fileLect3xxxxx": {"name": "Lecture 3 - Basics.pdf", "mimeType": MIME["pdf"], "parents": ["folderBME213xx"]},
    "fileLect4xxxxx": {"name": "Lecture 4 - Transport.pdf", "mimeType": MIME["pdf"], "parents": ["folderWeek2xxx"]},
    "fileGslidesxxx": {"name": "Blood cells", "mimeType": MIME["gslides"], "parents": ["folderBME213xx"]},
    "fileNotesTxtxx": {"name": "readme.txt", "mimeType": MIME["txt"], "parents": ["folderBME213xx"]},
    "fileGet201axxx": {"name": "GET 201 outline.pdf", "mimeType": MIME["pdf"], "parents": ["folderGET201xx"]},
}
for f in FILES.values():
    f.setdefault("createdTime", T0)
    f.setdefault("modifiedTime", T0)
REFRESH = {}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body=b"", ctype="application/json", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def form(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n).decode()
        try:
            return json.loads(raw)
        except Exception:
            return dict(urllib.parse.parse_qsl(raw))

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        if u.path == "/auth":   # consent screen: say yes at once
            back = q["redirect_uri"] + "?" + urllib.parse.urlencode({"code": "code-" + q["state"][-6:], "state": q["state"], "scope": q["scope"]})
            return self.send(302, headers={"Location": back})
        if self.headers.get("Authorization") != "Bearer access-1":
            return self.send(401, {"error": {"message": "bad token"}})
        if u.path == "/drive/v3/files":
            cond = q.get("q", "")
            out = []
            for fid, f in FILES.items():
                if "sharedWithMe" in cond:
                    continue
                parent = cond.split("'")[1]
                if parent not in f["parents"]:
                    continue
                if "mimeType = " in cond and f["mimeType"] != FOLDER:
                    continue
                out.append({"id": fid, **{k: v for k, v in f.items() if k != "parents"}, "size": "999"})
            return self.send(200, {"files": out})
        parts = u.path.split("/")
        if len(parts) >= 5 and parts[3] == "files":
            f = FILES.get(parts[4])
            if not f:
                return self.send(404, {"error": {"message": "not found"}})
            if u.path.endswith("/export") or q.get("alt") == "media":
                return self.send(200, tiny_pdf(f["name"]), "application/pdf")
            return self.send(200, {"id": parts[4], "name": f["name"], "mimeType": f["mimeType"], "size": "999"})
        self.send(404, {})

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        b = self.form()
        if u.path == "/token":
            if b.get("grant_type") == "authorization_code":
                idt = base64.urlsafe_b64encode(json.dumps({"email": "student@example.com"}).encode()).decode().rstrip("=")
                REFRESH["r"] = "refresh-1"
                return self.send(200, {"access_token": "access-1", "expires_in": 3600, "refresh_token": "refresh-1", "id_token": f"x.{idt}.y"})
            if b.get("refresh_token") == REFRESH.get("r"):
                return self.send(200, {"access_token": "access-1", "expires_in": 3600})
            return self.send(400, {"error": "invalid_grant"})
        if u.path == "/revoke":
            REFRESH.clear()
            return self.send(200, {})
        if u.path == "/fake/add":
            fid = "fileNew" + str(int(time.time() * 1000))[-7:]
            now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
            FILES[fid] = {"name": b["name"], "mimeType": MIME[b.get("kind", "pdf")], "parents": [b["parent"]], "createdTime": now, "modifiedTime": now}
            return self.send(200, {"id": fid})
        self.send(404, {})


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1] if len(sys.argv) > 1 else 8790)), H).serve_forever()
