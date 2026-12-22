"""Take the reference screenshots again, or serve the reference screens to click through.

    uv run python docs/design/ui-reference/shoot.py              # every screen, into screens/
    uv run python docs/design/ui-reference/shoot.py Pod Logs     # only these
    uv run python docs/design/ui-reference/shoot.py --serve      # http://127.0.0.1:8097/Main.dc.html

Needs Google Chrome (set CHROME to use another path) and a network connection for the fonts.
"""

import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def server(port):
    handler = functools.partial(Quiet, directory=str(HERE / "canvas"))
    return http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)


def shoot(names):
    boards = json.loads((HERE / "canvas" / "canvas.json").read_text())["boards"]
    known = {file.removesuffix(".dc.html"): board for file, board in boards.items()}
    unknown = [name for name in names if name not in known]
    if unknown:
        sys.exit(f"No such screen: {', '.join(unknown)}. Known: {', '.join(known)}")
    httpd = server(0)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    def one(name):
        # Chrome sometimes takes the picture and then does not exit, so the picture is what counts.
        for _ in range(2):
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
                shot = Path(tmp) / "shot.png"
                command = [
                    CHROME,
                    "--headless=new",
                    "--hide-scrollbars",
                    "--no-first-run",
                    "--disable-default-apps",
                    "--disable-extensions",
                    "--disable-background-networking",
                    "--disable-component-update",
                    f"--user-data-dir={tmp}/profile",
                    f"--window-size={known[name]['w']},{known[name]['h']}",
                    "--virtual-time-budget=5000",
                    f"--screenshot={shot}",
                    f"http://127.0.0.1:{httpd.server_port}/{name}.dc.html",
                ]
                try:
                    subprocess.run(command, check=True, capture_output=True, timeout=15)
                except subprocess.TimeoutExpired:
                    pass
                if shot.exists() and shot.read_bytes().endswith(b"IEND\xaeB`\x82"):
                    out = HERE / "screens" / f"{name}.png"
                    shutil.copyfile(shot, out)
                    return out.relative_to(HERE)
        raise RuntimeError(f"Chrome took no picture of {name}")

    with ThreadPoolExecutor(max_workers=4) as pool:
        for done in pool.map(one, names or known):
            print(done)


if __name__ == "__main__":
    if sys.argv[1:] == ["--serve"]:
        print("http://127.0.0.1:8097/Main.dc.html")
        server(8097).serve_forever()
    else:
        shoot(sys.argv[1:])
