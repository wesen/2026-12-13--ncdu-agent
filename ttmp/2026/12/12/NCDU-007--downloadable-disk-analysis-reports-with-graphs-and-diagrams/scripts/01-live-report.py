"""Run from the repo root in tmux after private-app/run.sh login.

Pass the Chromium executable and optionally --sample for a synthetic model
call without tools. No scan, changes to the agent history or private input.
Chrome deletes temporary downloads on close. Print only test diagnostics.
"""

from pathlib import Path
import subprocess
import sys

from playwright.sync_api import Error, sync_playwright

SOURCE = """# Fixture review

| Name | MiB |
| --- | --- |
| alpha | 85 |
| beta | 42 |

```mermaid
xychart-beta
  x-axis [alpha, beta]
  bar [85, 42]
```

```mermaid
flowchart TD
  A[Identify] --> B[Check rebuild]
```
"""


def workbench(page):
    for _ in range(60):
        try:
            for frame in page.frames:
                if frame.locator(".write-report").count():
                    frame.locator(".history-open:enabled").wait_for()
                    return frame
        except Error as exc:
            if "navigation" not in str(exc) and "detached" not in str(exc):
                raise
        page.wait_for_timeout(500)
    raise RuntimeError("No report button")


def check(page):
    page.goto(Path("private-app/state/login.html").resolve().as_uri())
    with page.expect_popup() as tab:
        page.get_by_text("1. Sign in as owner").click()
    tab.value.wait_for_load_state()
    page.get_by_text("2. Open disk usage").click()
    page.wait_for_load_state()
    frame = workbench(page)
    print("Workbench ready")
    source = SOURCE
    if "--sample" in sys.argv:
        source = frame.evaluate("""async () => {
          const api = NCDU.reports, sample = await window.claude.use("sample");
          const draft = document.createElement("textarea");
          api.draftButton(draft).click();
          const reply = await sample(api.instructions + "\\n" + draft.value +
            "\\nUse ONLY this invented fixture. No tools. Published generation 7, complete. " +
            "There are two files /demo/alpha.bin and /demo/beta.log. " +
            "Logical and allocated sizes both 85 MiB and 42 MiB respectively, one link each. " +
            "Keep it concise. Include both Mermaid figures.", {modelTier:"quick"});
          return reply.text;
        }""")
        print(
            "Model response",
            len(source),
            "chars,",
            source.count("```mermaid"),
            "figures",
        )
        assert all(term in source for term in ["alpha.bin", "beta.log", "85", "42"])
    frame.evaluate(
        """source => {
      const card = document.createElement('div');
      card.id='trial';
      card.style.cssText='position:fixed;inset:0;background:var(--panel);overflow:auto;z-index:10000';
      document.body.append(card);
      NCDU.reports.finish(card, source, false);
    }""",
        source,
    )
    card = frame.locator("#trial")
    card.locator(".report-md").wait_for()
    frame.wait_for_function(
        "()=> !document.querySelector('#trial [role=status]').textContent"
    )
    print(
        "Rendered figures",
        card.locator("img").count(),
        "warnings",
        card.locator(".figure-warning").count(),
    )
    assert card.locator("table").count()
    dialog = page.locator(".shell-dialog")
    card.locator(".report-md").click()
    dialog.get_by_text("Cancel").click()
    card.get_by_text("Download cancelled.").wait_for()
    print("Owner cancellation passed")
    for fmt in ("md", "html", "pdf"):
        card.locator(".report-" + fmt).click()
        try:
            dialog.wait_for(timeout=10000)
        except Error:
            print(
                "No confirmation",
                fmt,
                "pdf script loaded",
                frame.evaluate("!!NCDU.reportPdf"),
            )
            raise
        with page.expect_download() as event:
            dialog.get_by_text("Save", exact=True).click()
        download = event.value
        assert download.suggested_filename.endswith("." + fmt)
        path = download.path()
        print(fmt, path.stat().st_size)
        if fmt == "md":
            assert path.read_text() == source
        if fmt == "html":
            assert "<script" not in path.read_text()
        if fmt == "pdf":
            subprocess.run(
                ["qpdf", "--check", path], check=True, stdout=subprocess.DEVNULL
            )
            assert b"85" in subprocess.check_output(["pdftotext", path, "-"])
        card.locator(".report-md:enabled").wait_for()
    assert card.locator("img").count() >= 2
    assert not card.locator(".figure-warning").count()
    print("All three real Slop downloads passed")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=sys.argv[1])
    try:
        check(browser.new_page(viewport={"width": 1600, "height": 1050}))
    except Exception as exc:
        print(
            "Test failed",
            type(exc).__name__,
            "at line",
            exc.__traceback__.tb_next.tb_lineno,
        )
        sys.exit(1)
    finally:
        browser.close()
