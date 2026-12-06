"""SlipVault launcher: starts the local backend and opens the app in its own window.
Double-click this file (or the desktop shortcut) to run SlipVault."""
import json
import os
import subprocess
import sys
import threading
import urllib.request
import webbrowser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402

LOCK = os.path.join(server.DATA, "server.json")


def existing_instance():
    try:
        with open(LOCK, encoding="utf-8") as f:
            info = json.load(f)
        req = urllib.request.Request(f"http://127.0.0.1:{info['port']}/api/ping", headers={"X-Token": info["token"]})
        urllib.request.urlopen(req, timeout=1.5).read()
        return info
    except Exception:
        return None


def find_browser():
    cands = [
        os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%LocalAppData%\Google\Chrome\Application\chrome.exe"),
    ]
    return next((c for c in cands if os.path.exists(c)), None)


def open_window(url):
    browser = find_browser()
    if browser:
        profile = os.path.join(server.DATA, "window-profile")
        subprocess.Popen([browser, f"--app={url}", f"--user-data-dir={profile}", "--window-size=1480,940",
                          "--no-first-run", "--no-default-browser-check", "--disable-features=Translate",
                          "--autoplay-policy=no-user-gesture-required"])
    else:
        webbrowser.open(url)


def main():
    info = existing_instance()
    if info:
        open_window(f"http://127.0.0.1:{info['port']}/")
        return
    srv = server.serve(0)
    port = srv.server_address[1]
    with open(LOCK, "w", encoding="utf-8") as f:
        json.dump({"port": port, "token": server.TOKEN}, f)
    threading.Thread(target=server.watchdog, args=(180,), daemon=True).start()
    open_window(f"http://127.0.0.1:{port}/")
    srv.serve_forever()


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--pick":  # file-picker child (see server.pick)
        server.pick_child(sys.argv[2], sys.argv[3])
    else:
        main()
