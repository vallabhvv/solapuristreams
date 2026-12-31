"""Pretend provider with awkward streams, for the iPhone tests (CI) and by hand. Serves an M3U playlist and its streams.

    python3 -I stream_lab.py DIR [port=8090]      # DIR: made by make_streams.sh (ffmpeg test pictures, no real content)
Playlist: http://127.0.0.1:8090/lab.m3u     100,000 channels: /big.m3u     What was asked for: the log (paths only)
"""
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

DIR = os.path.realpath(sys.argv[1])
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8090
BASE = f"http://127.0.0.1:{PORT}"
busy = {}  # path -> how often it was refused so far

# name, address after BASE, extra lines before the address
CHANNELS = [
    ("Interlaced 1080i", "/live/interlaced", 'tvg-id="lab.1" catchup="default" catchup-source="' + BASE + '/archive/${start}/{duration}.ts" catchup-days="3"', []),
    ("Cookie HLS", "/cookie/index.m3u8|User-Agent=Lab/1.0&Cookie=given=1", 'tvg-id="unknown-number-2"', []),
    ("Link without ending", "/noending/stream", "", []),
    ("DASH stream", "/dash/manifest.mpd", "", []),
    ("Two languages", "/live/languages", "", []),
    ("Breaks after 8 seconds", "/break/clean", "", []),
    ("Busy at first", "/busy/clean", "", []),
    ("Refused 403", "/refused/clean.ts", "", []),
    ("Off air", "/offair/clean.ts", "", []),
    ("Protected", "/dash/manifest.mpd?drm=1", "", ["#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha", "#KODIPROP:inputstream.adaptive.license_key=http://127.0.0.1/none"]),
    ("A channel with a very long name that does not fit on the screen of a small iPhone in one line HD", "/live/clean", "", []),
    ("Plain channel", "/live/clean", "", []),
]
MOVIES = ["Avengers Endgame (2019)", "Spider-Man No Way Home (2021)", "Baahubali 2 (2017)", "Mirzapur The Film (2024)", "Lab Film (2026)"]


def playlist():
    out = [f'#EXTM3U url-tvg="{BASE}/guide1.xml"']
    for i, (name, path, attrs, extra) in enumerate(CHANNELS):
        if i == 6:
            out.append(f'#EXTM3U x-tvg-url="{BASE}/guide2.xml"')  # a second playlist joined to the first
        out.append(f'#EXTINF:-1 tvg-logo="{BASE}/pictures/{i % 5 + 1}.png" group-title="{"Lab" if i < 8 else "Other"}" {attrs},{name}')
        out += extra
        out.append(BASE + path)
    for i, name in enumerate(MOVIES):
        out.append(f'#EXTINF:-1 tvg-logo="{BASE}/pictures/{i % 5 + 1}.png" group-title="Films",{name}\n{BASE}/movies/film{i}.mp4')
    for e in (1, 2):
        out.append(f'#EXTINF:-1 tvg-logo="{BASE}/pictures/{e}.png" group-title="Shows",Lab Show S01 E0{e}\n{BASE}/movies/show{e}.mp4')
    return "\n".join(out) + "\n"


def guide(channels):
    now = int(time.time()) // 1800 * 1800
    stamp = lambda t: time.strftime("%Y%m%d%H%M%S +0000", time.gmtime(t))
    out = ['<?xml version="1.0" encoding="UTF-8"?><tv>']
    out += [f'<channel id="{i}"><display-name>{n}</display-name></channel>' for i, n in channels]
    for i, n in channels:
        for k in range(-16, 24):
            s = now + k * 1800
            out.append(f'<programme start="{stamp(s)}" stop="{stamp(s + 1800)}" channel="{i}"><title>{n} show {k + 17}</title><desc>Test programme.</desc></programme>')
    return "".join(out) + "</tv>"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *args):
        pass

    def note(self, text):
        print(text, flush=True)

    def answer(self, body, kind, code=200, headers=()):
        body = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def file(self, name, kind, slow=0.0):
        """A file, also from the middle (Range). slow: seconds to take for all of it."""
        path = os.path.realpath(os.path.join(DIR, name))
        if os.path.commonpath([path, DIR]) != DIR or not os.path.isfile(path):
            return self.answer("no", "text/plain", 404)
        size = os.path.getsize(path)
        start = 0
        asked = self.headers.get("Range", "")
        if asked.startswith("bytes="):
            start = int(asked[6:].split("-")[0] or 0)
            self.note(f"RANGE {name} from {start}")
            if start >= size:
                return self.answer("", kind, 416)
        self.send_response(206 if start else 200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(size - start))
        self.send_header("Accept-Ranges", "bytes")
        if start:
            self.send_header("Content-Range", f"bytes {start}-{size - 1}/{size}")
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            while part := f.read(64 * 1024):
                self.wfile.write(part)
                if slow:
                    time.sleep(slow * len(part) / size)

    def endless(self, name, stop_after=None):
        """A live channel: the file at the speed it plays, again and again."""
        path = os.path.join(DIR, name + ".ts")
        if not os.path.isfile(path):
            return self.answer("no", "text/plain", 404)
        self.send_response(200)
        self.send_header("Content-Type", "video/mp2t")
        self.end_headers()
        rate = os.path.getsize(path) / 30.0  # every file is 30 seconds long
        began, sent = time.time(), 0
        while True:
            with open(path, "rb") as f:
                while part := f.read(188 * 100):
                    self.wfile.write(part)
                    sent += len(part)
                    ahead = sent / rate - (time.time() - began) - 3  # three seconds ahead
                    if ahead > 0:
                        time.sleep(ahead)
                    if stop_after and time.time() - began > stop_after:
                        return

    def do_GET(self):
        url = urlparse(self.path)
        parts = [p for p in url.path.split("/") if p]
        agent = self.headers.get("User-Agent", "")
        cookie = self.headers.get("Cookie", "")
        self.note(f"GET {url.path} agent={agent[:60]}")
        try:
            self.route(url, parts, agent, cookie)
        except (BrokenPipeError, ConnectionResetError):
            self.note(f"CLOSED {url.path}")

    def route(self, url, parts, agent, cookie):
        head = parts[0] if parts else ""
        if url.path == "/lab.m3u":
            return self.answer(playlist(), "audio/x-mpegurl")
        if url.path == "/big.m3u":
            n = int(parse_qs(url.query).get("n", ["100000"])[0])
            names = ("News", "Movies", "Sports", "Music", "Kids")
            return self.answer("#EXTM3U\n" + "".join(f'#EXTINF:-1 group-title="Group {i % 400 + 1}",CH {i + 1:06d} {names[i % 5]} HD\n{BASE}/live/clean?c={i}\n' for i in range(n)), "audio/x-mpegurl")
        if url.path == "/guide1.xml":
            return self.answer(guide([("lab.1", "Interlaced 1080i"), ("cookie", "Cookie HLS")]), "application/xml")
        if url.path == "/guide2.xml":
            return self.answer(guide([("busy", "Busy at first"), ("plain", "Plain channel")]), "application/xml")
        if head == "pictures":
            return self.file("/".join(parts), "image/png")
        if head == "live":
            return self.endless(parts[1])
        if head == "archive":
            self.note(f"ARCHIVE start={parts[1]} length={parts[2]}")
            return self.file("clean.ts", "video/mp2t")
        if head == "break":
            return self.endless(parts[1], stop_after=8)
        if head == "busy":
            busy[url.path] = busy.get(url.path, 0) + 1
            if busy[url.path] <= 2:
                return self.answer("busy", "text/plain", 429 if busy[url.path] == 1 else 502)
            return self.endless(parts[1])
        if head == "refused":
            return self.answer("no", "text/html", 403)
        if head == "offair":
            self.send_response(200)
            self.send_header("Content-Type", "video/mp2t")
            self.end_headers()
            time.sleep(120)
            return
        if head == "cookie":
            if parts[1].endswith(".m3u8"):
                self.note(f"COOKIE playlist given={'given=1' in cookie} agent={agent == 'Lab/1.0'}")
                with open(os.path.join(DIR, "hls", parts[1]), "rb") as f:
                    return self.answer(f.read(), "application/vnd.apple.mpegurl", headers=[("Set-Cookie", "token=lab; path=/")])
            good = "given=1" in cookie and "token=lab" in cookie
            self.note(f"COOKIE piece {'ok' if good else 'MISSING'}")
            return self.file("hls/" + parts[1], "video/mp2t") if good else self.answer("no cookie", "text/plain", 403)
        if head == "noending":
            if parts[1] == "stream":
                with open(os.path.join(DIR, "hls", "index.m3u8"), "rb") as f:
                    return self.answer(f.read(), "application/octet-stream")
            return self.file("hls/" + parts[1], "video/mp2t")
        if head == "dash":
            return self.file("dash/" + "/".join(parts[1:]), "application/dash+xml" if parts[-1].endswith(".mpd") else "video/mp4")
        if head == "movies":
            return self.file("film.mp4", "video/mp4", slow=6.0)
        self.answer("no", "text/plain", 404)


print(f"stream lab on {BASE} (files from {DIR})", flush=True)
ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
