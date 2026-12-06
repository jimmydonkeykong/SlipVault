"""Builds assets/icon.ico from web/icon.svg (run once; the .ico is committed).
Renders the SVG at several sizes with headless Edge, then packs the PNGs into an ICO."""
import os
import struct
import subprocess
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SVG = os.path.join(ROOT, "web", "icon.svg")
OUT = os.path.join(ROOT, "assets", "icon.ico")
SIZES = [256, 64, 48, 32, 24, 16]
EDGE = next(p for p in [
    os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
    os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
] if os.path.exists(p))


def render(size, tmp):
    svg = open(SVG, encoding="utf-8").read().replace("<svg ", f'<svg width="{size}" height="{size}" ', 1)
    html = os.path.join(tmp, f"i{size}.html")
    png = os.path.join(tmp, f"i{size}.png")
    with open(html, "w", encoding="utf-8") as f:
        f.write(f"<html><body style='margin:0;background:transparent'>{svg}</body></html>")
    subprocess.run([EDGE, "--headless", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000",
                    f"--user-data-dir={os.path.join(tmp, 'profile')}",
                    f"--window-size={size},{size}", f"--screenshot={png}", "file:///" + html.replace("\\", "/")],
                   check=True, capture_output=True, timeout=60)
    return open(png, "rb").read()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        pngs = [(s, render(s, tmp)) for s in SIZES]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    header = struct.pack("<HHH", 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    entries, blobs = b"", b""
    for size, data in pngs:
        dim = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        blobs += data
        offset += len(data)
    with open(OUT, "wb") as f:
        f.write(header + entries + blobs)
    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
