#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""LTX 资源库 · 本地版服务（仅监听 127.0.0.1，不经过 Cloudflare，不用域名）

用法（一般直接双击仓库根目录的「启动本地版.cmd」）：
    python local/server.py [--port 8787] [--no-open]

它做四件事：
  1. 把本仓库目录当成静态站点（index.html / data/chunks / xd_plus.js ...）通过
     http://127.0.0.1:<port>/ 提供，只有本机可以访问；
  2. /api/img  -> 本地图片代理：先查程序目录里的磁盘缓存（local/cache/img），
                  没有才去源站取，取回后也存这里（随程序走、不占 C 盘，清浏览器也不丢）；
  3. /api/sync -> 执行 git pull --ff-only（就是页面右上角「更新」按钮做的事）；
  4. 其它 /api/* -> 给页面返回安全的本地空数据 / 明确提示（本地没有 KV、评论、提交）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PORT = 8787

# 与 functions/api/img.js 相同的图片白名单（只代理这些图床）
ALLOWED_IMAGE_HOSTS = {
    "c0.jdbstatic.com", "c1.jdbstatic.com", "c2.jdbstatic.com",
    "c3.jdbstatic.com", "c4.jdbstatic.com", "c5.jdbstatic.com",
    "cf.javfree.me", "javfree.me", "pics.dmm.co.jp",
    "pbs.twimg.com", "video.twimg.com", "abs.twimg.com",
}

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36"
)

# 本地版是给自己用的：图片缓存直接放在程序目录（仓库内）的 local/cache/img。
# 不占 C 盘、不随浏览器清理而丢失，换机器把整个目录拷走也还在。
# 这个目录在 .gitignore 里，不会被提交进 Git。
CACHE_DIR = ROOT / "local" / "cache" / "img"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

# 图片源在国内经常需要走/不走系统代理速度差很多：优先直连（实测快几十倍），
# 失败再回退到系统代理，两条都不行才算失败。
_OPENER_DIRECT = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_OPENER_SYSTEM = urllib.request.build_opener()

_EXT_BY_TYPE = {
    "image/webp": "webp",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/avif": "avif",
}
_TYPE_BY_EXT = {
    "webp": "image/webp",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "gif": "image/gif",
    "avif": "image/avif",
    "bin": "application/octet-stream",
}

_img_locks: dict[str, threading.Lock] = {}
_img_locks_guard = threading.Lock()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def get_img_lock(key: str) -> threading.Lock:
    with _img_locks_guard:
        lock = _img_locks.get(key)
        if lock is None:
            lock = _img_locks[key] = threading.Lock()
        return lock


def cache_stats() -> tuple[int, int]:
    """返回 (缓存文件数, 缓存总字节数)。"""
    files = total = 0
    try:
        for p in CACHE_DIR.iterdir():
            try:
                if p.is_file() and ".tmp." not in p.name:
                    files += 1
                    total += p.stat().st_size
            except OSError:
                pass
    except OSError:
        pass
    return files, total


def find_git() -> str | None:
    for cand in (
        shutil.which("git"),
        r"C:\Program Files\Git\cmd\git.exe",
        r"C:\Program Files (x86)\Git\cmd\git.exe",
    ):
        if cand and Path(cand).is_file():
            return cand
    return None


def fetch_image(url: str) -> tuple[bytes, str] | None:
    """下载一张图片（wb  = 返回 (bytes, content_type)；失败返回 None）。"""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Referer": "https://javdb.com/",
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        },
    )
    for opener in (_OPENER_DIRECT, _OPENER_SYSTEM):
        try:
            with opener.open(req, timeout=20) as r:
                ct = (r.headers.get_content_type() or "").split(";")[0].strip().lower()
                data = r.read(20 * 1024 * 1024 + 1)
                if data and len(data) <= 20 * 1024 * 1024 and ct.startswith("image/"):
                    return data, ct
        except Exception:
            pass
    return None


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True
    # 在 Windows 上 SO_REUSEADDR 允许两个进程同时绑定同一端口，
    # 会让启动脚本重复起实例；所以 Windows 关闭它，先用 probe_existing 探测。
    allow_reuse_address = (os.name != "nt")


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    # ---- 基础响应工具 -------------------------------------------------
    def end_headers(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        if not path.startswith("/api/"):
            # 本地文件：HTML/JS/CSS/data 每次都向本机服务器校验（只花毫秒），
            # 这样「更新」之后刷新页面马上拿到新版本；图片由 /api/img 自己设长缓存。
            if (
                path in ("", "/", "/index.html", "/sw.js", "/rss.xml")
                or path.endswith((".js", ".css", ".html"))
                or path.startswith("/data/")
            ):
                self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def guess_type(self, path):
        lower = str(path).lower()
        if lower.endswith(".json"):
            return "application/json; charset=utf-8"
        if lower.endswith(".js"):
            return "text/javascript; charset=utf-8"
        if lower.endswith(".css"):
            return "text/css; charset=utf-8"
        if lower.endswith(".html"):
            return "text/html; charset=utf-8"
        if lower.endswith(".webp"):
            return "image/webp"
        if lower.endswith(".woff2"):
            return "font/woff2"
        return super().guess_type(path)

    def log_message(self, fmt, *args):  # noqa: A003 - Python API name
        # 页面会发很多请求；默认日志太吵，这里只留 API 错误在控制台里。
        return

    def _send_bytes(self, data: bytes, content_type: str, status: int = 200, cache: str = "no-store") -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", cache)
            if content_type.startswith("image/"):
                self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def _send_json(self, obj, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send_bytes(body, "application/json; charset=utf-8", status)

    def _read_body(self) -> bytes:
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if n <= 0:
            return b""
        return self.rfile.read(min(n, 2 * 1024 * 1024))

    # ---- 路由 ---------------------------------------------------------
    def do_GET(self):  # noqa: N802 - Python API name
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path == "/api/img":
            return self._handle_image(parsed)
        if path == "/api/local-info":
            files, total = cache_stats()
            return self._send_json({
                "ok": True, "local": True, "name": "LTX 本地版",
                "root": str(ROOT), "img_cache": str(CACHE_DIR),
                "img_cache_files": files, "img_cache_bytes": total,
            })
        if path.startswith("/api/"):
            return self._handle_api_get(path)
        if path.startswith("/.git") or path.startswith("/local/") or path.startswith("/functions/"):
            return self.send_error(404, "Not found")
        return super().do_GET()

    def do_HEAD(self):  # noqa: N802 - Python API name
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path.startswith("/api/"):
            return self._send_json({"ok": True}, 200)
        if path.startswith("/.git") or path.startswith("/local/") or path.startswith("/functions/"):
            return self.send_error(404, "Not found")
        return super().do_HEAD()

    def do_POST(self):  # noqa: N802 - Python API name
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        body = self._read_body()
        if path == "/api/sync":
            return self._handle_sync()
        if path.startswith("/api/"):
            return self._send_json(
                {"ok": False, "reason": "本地版不支持这个操作（评论/提交/反馈只在在线版可用）"},
                403,
            )
        return self.send_error(405, "Method Not Allowed")

    # ---- /api/img：本地图片代理 + 磁盘缓存 ---------------------------
    def _handle_image(self, parsed) -> None:
        q = urllib.parse.parse_qs(parsed.query)
        target = (q.get("u") or [""])[0].strip()
        if not target:
            return self._send_bytes(b"missing u", "text/plain; charset=utf-8", 400)
        try:
            pu = urllib.parse.urlsplit(target)
            host = (pu.hostname or "").lower()
        except ValueError:
            return self._send_bytes(b"bad url", "text/plain; charset=utf-8", 400)
        if pu.scheme not in ("http", "https") or host not in ALLOWED_IMAGE_HOSTS:
            return self._send_bytes(b"host not allowed", "text/plain; charset=utf-8", 403)

        w = (q.get("w") or [""])[0].strip()
        h = (q.get("h") or [""])[0].strip()
        key = hashlib.sha1(f"{target}|{w}|{h}".encode("utf-8")).hexdigest()

        # 1) 先查本地磁盘缓存
        hit: Path | None = None
        for ext in ("webp", "jpg", "jpeg", "png", "gif", "avif", "bin"):
            p = CACHE_DIR / f"{key}.{ext}"
            if p.is_file():
                hit = p
                break
        if hit is not None:
            try:
                data = hit.read_bytes()
                return self._send_bytes(
                    data, _TYPE_BY_EXT.get(hit.suffix.lstrip("."), "application/octet-stream"),
                    200, "public, max-age=604800, immutable",
                )
            except OSError:
                pass

        # 2) 缓存没有：同一张图只让一个线程去取，避免并发重复下载
        lock = get_img_lock(key)
        with lock:
            for ext in ("webp", "jpg", "jpeg", "png", "gif", "avif", "bin"):
                p = CACHE_DIR / f"{key}.{ext}"
                if p.is_file():
                    try:
                        return self._send_bytes(
                            p.read_bytes(), _TYPE_BY_EXT.get(ext, "application/octet-stream"),
                            200, "public, max-age=604800, immutable",
                        )
                    except OSError:
                        break

            # 有 w 参数时优先走 wsrv.nl 压缩（和线上 /api/img 一样，体积小很多），
            # 再回退到原始图片地址。两条路都优先直连，失败才用系统代理。
            tries = []
            if w:
                qs = urllib.parse.urlencode({"w": w, "output": "webp", "q": "80", "url": target})
                if h:
                    qs += "&h=" + urllib.parse.quote(h) + "&fit=cover"
                tries.append("https://wsrv.nl/?" + qs)
            tries.append(target)

            for url in tries:
                got = fetch_image(url)
                if not got:
                    continue
                data, ct = got
                ext = _EXT_BY_TYPE.get(ct, "bin")
                out = CACHE_DIR / f"{key}.{ext}"
                tmp = CACHE_DIR / f"{key}.{ext}.tmp.{os.getpid()}.{threading.get_ident()}"
                try:
                    tmp.write_bytes(data)
                    os.replace(tmp, out)
                except OSError:
                    try:
                        tmp.unlink(missing_ok=True)
                    except OSError:
                        pass
                print(f"  [图片] 缓存 {host} {w or '-'}x{h or '-'} {len(data)//1024}KB", flush=True)
                return self._send_bytes(data, ct, 200, "public, max-age=604800, immutable")

        print(f"  [图片] 失败 {host} {w or '-'}x{h or '-'}", flush=True)
        return self._send_bytes(b"upstream failed", "text/plain; charset=utf-8", 502)

    # ---- /api/* 本地兜底 ---------------------------------------------
    def _handle_api_get(self, path: str) -> None:
        clean = path.rstrip("/") or "/"
        if clean == "/api/status":
            return self._send_json({
                "ok": True,
                "status": "ok",
                "data": {
                    "comments": 0,
                    "submissions": 0,
                    "feedback": 0,
                    "updated_at": now_iso(),
                    "backend": "local",
                },
            })
        if clean == "/api/comments":
            return self._send_json({"ok": True, "data": {"items": []}})
        if clean in ("/api/submissions", "/api/feedback"):
            http_status = 200
            return self._send_json({"ok": True, "data": {"items": [], "blocked": False}}, http_status)
        return self._send_json({"ok": False, "reason": "本地版没有这个接口"}, 404)

    # ---- /api/sync：执行 git pull ------------------------------------
    def _handle_sync(self) -> None:
        git = find_git()
        if not git:
            return self._send_json({
                "ok": False,
                "error": "没有找到 git，请安装 Git for Windows 后再试（也可双击 更新本地数据.cmd）",
            })
        # 先记下 HEAD，输出里方便看是否真的拉到了新提交
        env = dict(os.environ)
        env["GIT_TERMINAL_PROMPT"] = "0"
        try:
            p = subprocess.run(
                [git, "-C", str(ROOT), "pull", "--ff-only"],
                capture_output=True, timeout=90, env=env,
            )
        except subprocess.TimeoutExpired:
            return self._send_json({"ok": False, "error": "git pull 超时（检查网络/代理后再点更新）"})
        except Exception as e:  # pragma: no cover - just report it to the page
            return self._send_json({"ok": False, "error": f"git pull 失败：{e}"})
        out = (p.stdout or b"").decode("utf-8", "replace") + (p.stderr or b"").decode("utf-8", "replace")
        out = out.strip()
        if p.returncode != 0:
            tail = out[-500:] if out else f"exit {p.returncode}"
            print("  [更新] git pull 失败:\n" + tail, flush=True)
            return self._send_json({"ok": False, "error": tail})
        print("  [更新] " + (out.splitlines()[-1] if out else "git pull 完成"), flush=True)
        return self._send_json({"ok": True, "message": "本地数据已更新", "detail": out[-1000:]})


def probe_existing(port: int) -> bool:
    """探测该端口是否已经有另一个 LTX 本地版在跑。"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/local-info", timeout=1.5) as r:
            j = json.loads(r.read(4096))
            return bool(j.get("local"))
    except Exception:
        return False


def main(argv=None) -> int:
    global CACHE_DIR
    parser = argparse.ArgumentParser(description="LTX 资源库本地版服务")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"监听端口（默认 {DEFAULT_PORT}）")
    parser.add_argument("--no-open", action="store_true", help="启动后不自动打开浏览器")
    parser.add_argument("--cache-dir", default="", help=r"图片缓存目录（默认：程序目录\local\cache\img）")
    args = parser.parse_args(argv)
    if args.cache_dir:
        CACHE_DIR = Path(args.cache_dir).expanduser().resolve()
        CACHE_DIR.mkdir(parents=True, exist_ok=True)

    url = f"http://127.0.0.1:{args.port}/"

    # 先探测：同一个本地版已经在运行时不要再起第二个（Windows 的 SO_REUSEADDR
    # 会让两个进程同时监听同一端口，必须提前拦住）。
    if probe_existing(args.port):
        print(f"LTX 本地版已经在运行：{url}")
        if not args.no_open:
            try:
                import webbrowser
                webbrowser.open(url)
            except Exception:
                pass
        return 0

    try:
        httpd = LocalServer(("127.0.0.1", args.port), Handler)
    except OSError as e:
        if probe_existing(args.port):
            print(f"LTX 本地版已经在运行：{url}")
            if not args.no_open:
                try:
                    import webbrowser
                    webbrowser.open(url)
                except Exception:
                    pass
            return 0
        print(f"端口 {args.port} 被占用，无法启动：{e}")
        print(f"可以换一个端口：python local/server.py --port {args.port + 1}")
        return 1

    print("=" * 60)
    print("  LTX 本地版已启动（只监听本机 127.0.0.1，不经过 Cloudflare）")
    print(f"  浏览器打开：{url}")
    print(f"  数据目录：  {ROOT / 'data'}")
    print(f"  图片缓存：  {CACHE_DIR}")
    print("  手动更新：  双击「更新本地数据.cmd」，或点页面右上角「更新」")
    print("  停止服务：  在这个窗口按 Ctrl+C（或直接关闭窗口）")
    print("=" * 60, flush=True)

    if not args.no_open:
        try:
            import webbrowser
            webbrowser.open(url)
        except Exception:
            pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止 LTX 本地版。")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
