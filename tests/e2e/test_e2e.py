"""
End-to-end test: import -> edit -> preset -> AI ghost -> persistence -> export.

Runs against a live dev or production server:
    E2E_URL=http://localhost:3000 python3 tests/e2e/test_e2e.py
Requires Python Playwright and a Chromium with WebGL2 (SwiftShader works).
Screenshots are written to tests/e2e/out/.
"""
from __future__ import annotations

import io
import os
import sys
import time
import zipfile
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

URL = os.environ.get("E2E_URL", "http://localhost:3000").rstrip("/")
ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).parent / "out"
FIXTURES = [
    Path(os.environ.get("E2E_FIXTURE_DIR", "/home/ubuntu/lumaai_assets")) / "sample-coast.jpg",
    Path(os.environ.get("E2E_FIXTURE_DIR", "/home/ubuntu/lumaai_assets")) / "sample-portrait.jpg",
]
CHROMIUM = os.environ.get("CHROMIUM", "/usr/bin/chromium")

results: list[tuple[str, bool, str]] = []


def step(name: str):
    def deco(fn):
        def run(*a, **k):
            t = time.time()
            try:
                fn(*a, **k)
                results.append((name, True, f"{time.time() - t:.1f}s"))
                print(f"  PASS  {name}")
            except Exception as e:  # noqa: BLE001
                results.append((name, False, str(e).splitlines()[0][:200]))
                print(f"  FAIL  {name}: {e}")
                raise
        return run
    return deco


def canvas_png(page: Page) -> bytes:
    return page.get_by_test_id("develop-canvas").locator("canvas").first.screenshot()


def slider_value(page: Page, label: str) -> float:
    v = page.get_by_role("slider", name=label, exact=True).first.get_attribute("aria-valuenow")
    return float(v or "nan")


@step("import photos via file picker")
def t_import(page: Page):
    page.goto(URL + "/", wait_until="networkidle")
    page.locator('input[type="file"]').first.set_input_files([str(p) for p in FIXTURES])
    expect(page.get_by_text("sample-coast.jpg").first).to_be_visible(timeout=60_000)
    page.screenshot(path=str(OUT / "01-library.png"))


@step("open develop with D")
def t_open(page: Page):
    page.get_by_text("sample-coast.jpg").first.click()
    page.keyboard.press("d")
    page.wait_for_function("location.pathname.startsWith('/develop/')", timeout=20_000)
    expect(page.get_by_test_id("develop-page")).to_be_visible()
    page.wait_for_timeout(2500)


@step("exposure slider changes the rendered image")
def t_edit(page: Page):
    before = canvas_png(page)
    s = page.get_by_role("slider", name="Exposure", exact=True).first
    s.focus()
    for _ in range(10):
        page.keyboard.press("ArrowRight")
    page.wait_for_timeout(800)
    v = slider_value(page, "Exposure")
    assert v > 0, f"exposure did not increase ({v})"
    after = canvas_png(page)
    assert before != after, "canvas did not change after exposure edit"
    page.screenshot(path=str(OUT / "02-edited.png"))


@step("undo / redo")
def t_undo(page: Page):
    v = slider_value(page, "Exposure")
    page.locator("body").click(position={"x": 5, "y": 880})
    page.get_by_test_id("undo").click()
    page.wait_for_timeout(300)
    assert slider_value(page, "Exposure") < v, "undo did not revert"
    page.get_by_test_id("redo").click()
    page.wait_for_timeout(300)
    assert abs(slider_value(page, "Exposure") - v) < 1e-6, "redo did not restore"


@step("apply a built-in preset")
def t_preset(page: Page):
    before = canvas_png(page)
    page.get_by_text("Coastal Clarity", exact=True).first.click()
    page.wait_for_timeout(1000)
    after = canvas_png(page)
    assert before != after, "preset did not change the image"
    expect(page.get_by_test_id("undo")).to_be_enabled()


@step("auto enhance ghost -> accept")
def t_ai(page: Page):
    page.get_by_test_id("auto-enhance").click()
    card = page.get_by_test_id("ghost-card")
    expect(card).to_be_visible(timeout=20_000)
    page.screenshot(path=str(OUT / "03-ghost.png"))
    page.get_by_test_id("ghost-accept").click()
    expect(card).to_be_hidden(timeout=5000)


@step("edits persist across reload")
def t_persist(page: Page):
    v = slider_value(page, "Exposure")
    # wait until the debounced write has landed in IndexedDB
    page.wait_for_function(
        """async (v) => {
          const name = (await indexedDB.databases()).map(d => d.name).find(n => /luma/i.test(n || ""));
          if (!name) return false;
          const rows = await new Promise(res => { const r = indexedDB.open(name); r.onsuccess = () => {
            const g = r.result.transaction("edits").objectStore("edits").getAll(); g.onsuccess = () => res(g.result); }; });
          return rows.some(e => Math.abs(e.stack.basic.exposure - v) < 1e-6);
        }""", arg=v, timeout=15_000)
    page.reload(wait_until="networkidle")
    expect(page.get_by_test_id("develop-page")).to_be_visible(timeout=20_000)
    page.wait_for_timeout(2500)
    v2 = slider_value(page, "Exposure")
    assert abs(v - v2) < 1e-6, f"exposure not persisted ({v} vs {v2})"


@step("export a JPEG download")
def t_export(page: Page):
    page.get_by_test_id("export-button").click()
    dlg = page.get_by_role("dialog")
    expect(dlg).to_be_visible()
    page.screenshot(path=str(OUT / "04-export-dialog.png"))
    with page.expect_download(timeout=120_000) as dl:
        dlg.get_by_role("button", name="Export", exact=False).last.click()
    d = dl.value
    path = OUT / d.suggested_filename
    d.save_as(str(path))
    data = path.read_bytes()
    if path.suffix == ".zip":
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            names = z.namelist()
            assert names, "empty zip"
            data = z.read(names[0])
    assert data[:3] == b"\xff\xd8\xff", f"not a JPEG: {data[:8]!r}"
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    assert max(im.size) >= 2000, f"export resolution too small {im.size}"
    print(f"        exported {path.name} {im.size} {len(data) // 1024} KiB")


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=CHROMIUM,
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
        )
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
        page = ctx.new_page()
        errors: list[str] = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        try:
            for t in (t_import, t_open, t_edit, t_undo, t_preset, t_ai, t_persist, t_export):
                t(page)
        except Exception:  # noqa: BLE001
            page.screenshot(path=str(OUT / "failure.png"))
        browser.close()
    ok = all(r[1] for r in results) and len(results) == 8
    print(f"\n{sum(r[1] for r in results)}/8 steps passed")
    if errors:
        print("page errors:", *errors[:5], sep="\n  ")
    return 0 if ok and not errors else 1


if __name__ == "__main__":
    sys.exit(main())
