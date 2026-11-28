"""Shader golden-image runner.

Loads /dev/golden in headless Chromium (SwiftShader/ANGLE WebGL2), collects each
stage's render, checks semantic assertions reported by the page and compares the
PNG against tests/golden/ref/<name>.png (mean abs diff <= 3/255). Use --update to
(re)write references.  Usage: python3 tests/golden/run_golden.py [--url URL] [--update]
"""
import argparse, base64, io, json, os, sys
from playwright.sync_api import sync_playwright

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    Image = None

HERE = os.path.dirname(os.path.abspath(__file__))
REF = os.path.join(HERE, "ref")

def decode(png_url):
    raw = base64.b64decode(png_url.split(",", 1)[1])
    return Image.open(io.BytesIO(raw)).convert("RGB")

def diff(a, b):
    if a.size != b.size:
        return 255.0
    pa, pb = a.tobytes(), b.tobytes()
    return sum(abs(x - y) for x, y in zip(pa, pb)) / len(pa)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:3000/dev/golden")
    ap.add_argument("--update", action="store_true")
    args = ap.parse_args()
    os.makedirs(REF, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get("CHROMIUM", "/usr/bin/chromium"),
                              args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        page = b.new_page()
        logs = []
        page.on("console", lambda m: logs.append(f"{m.type}: {m.text}"))
        page.on("pageerror", lambda e: logs.append(f"pageerror: {e}"))
        page.goto(args.url)
        page.wait_for_function("window.__golden && window.__golden.done", timeout=180000)
        data = page.evaluate("window.__golden")
        b.close()
    if data.get("error"):
        print("SUITE ERROR:", data["error"]); print("\n".join(logs[-30:])); sys.exit(1)
    print("caps:", json.dumps(data.get("caps")))
    failed = 0
    for r in data["results"]:
        status = "PASS" if r["ok"] else "FAIL"
        note = r["error"] or ""
        if r["png"] and Image is not None:
            ref_path = os.path.join(REF, r["name"] + ".png")
            img = decode(r["png"])
            if args.update or not os.path.exists(ref_path):
                img.save(ref_path)
                note += " (ref written)"
            else:
                d = diff(img, Image.open(ref_path).convert("RGB"))
                if d > 3:
                    status, note = "FAIL", note + f" golden diff {d:.2f}"
                else:
                    note += f" golden diff {d:.2f}"
        if status == "FAIL":
            failed += 1
        m = r["stats"]["mean"]
        print(f"{status:4} {r['stage']:12} {r['name']:24} mean=({m[0]:.0f},{m[1]:.0f},{m[2]:.0f}) {note}")
    errs = [l for l in logs if l.startswith("error") or l.startswith("pageerror")]
    if errs:
        print("console errors:"); print("\n".join(errs[:20]))
    print(f"{len(data['results']) - failed}/{len(data['results'])} passed")
    sys.exit(1 if failed else 0)

if __name__ == "__main__":
    main()
