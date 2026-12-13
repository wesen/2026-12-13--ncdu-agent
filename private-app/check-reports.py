"""Browser integration with only synthetic measurements and an intercepted save."""

import argparse
import base64
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
APP = HERE.parent / "ncdu-app"
ORIGIN = "https://workbench.invalid"
SAMPLE = (
    """# Dependency review

Published generation **7** under `/demo`. Coverage is partial.
These figures count allocated space. Directory totals can overlap.

## Largest directories

| Directory | MiB | Files |
| --- | ---: | ---: |
| `/demo/alpha/node_modules` | 85 | 101 |
| `/demo/beta/.venv` | 42 | 21 |

```mermaid
xychart-beta
    title "Allocated space (MiB)"
    x-axis [alpha, beta]
    y-axis "MiB" 0 --> 100
    bar [85, 42]
```

## Recommendations

1. Verify the lockfile for **alpha** and confirm the dependencies can be rebuilt.
2. Check the owner of *beta* before considering changes.

> Modification times cannot establish actual use.

```mermaid
flowchart LR
    A[Review] --> B[Verify owner]
    B --> C[Confirm rebuild]
```

## File inventory

| File | Bytes |
| --- | ---: |
"""
    + "".join(f"| `/demo/alpha/{'a' * 95}/file-{i}.js` | {i} |\n" for i in range(42))
    + """
End of inventory.
"""
)

PAGE = """<!doctype html><meta charset=utf-8><link rel=stylesheet href="ui/styles.css">
<div id=host></div><script src="ui/h.js"></script>
<script src="lib/spec.js"></script><script src="ui/reports.js"></script>
<script>
window.saved = {}
window.claude = {use:async name=>{
  if(name!=='downloads') throw Error('unexpected capability')
  return {save:async ({filename,data})=>{
    if (window.decline) throw {code:'declined'}
    const reader = new FileReader()
    await new Promise((ok,bad)=>{
      reader.onload = ok; reader.onerror = bad
      reader.readAsDataURL(new Blob([data]))
    })
    saved[filename]=reader.result.split(',')[1]
    return {status:'saved'}
  }}
}}
</script>"""


def main(page, bundle, output):
    output.mkdir(parents=True, exist_ok=True)
    outside = []

    def route(req):
        url = req.request.url
        if url == ORIGIN + "/":
            req.fulfill(content_type="text/html", body=PAGE)
        elif url.startswith(ORIGIN + "/ui/") or url.startswith(ORIGIN + "/lib/"):
            req.fulfill(path=bundle / urlparse(url).path[1:])
        else:
            outside.append(url)
            req.abort()

    page.context.route("**/*", route)
    page.on("pageerror", lambda error: print("browser:", str(error)[:160]))
    page.goto(ORIGIN + "/")
    page.evaluate(
        "s=>document.querySelector('#host').append(NCDU.reports.panel(s))", SAMPLE
    )
    page.wait_for_function("()=>!document.querySelector('[role=status]').textContent")
    assert page.locator(".report-paper img").count() == 2, page.locator(
        ".figure-warning"
    ).all_text_contents()
    assert page.evaluate("Object.keys(saved).length") == 0
    page.locator(".report-back").click()
    assert page.locator(".report-md:focus").count() == 1
    page.evaluate("window.decline = true")
    page.locator(".report-md").click()
    page.get_by_text("Download cancelled.").wait_for()
    assert page.evaluate("Object.keys(saved).length") == 0
    page.evaluate("window.decline = false")
    for ext in ["md", "html", "pdf"]:
        page.locator(".report-" + ext).click()
        page.wait_for_function("()=>!document.querySelector('.report-md').disabled")
        filename = "ncdu-dependency-review." + ext
        encoded = page.evaluate("key=>saved[key]", filename)
        assert encoded, page.locator("[role=status]").inner_text()
        path = output / filename
        path.write_bytes(base64.b64decode(encoded))
        print(ext, path.stat().st_size)
        if ext == "md":
            assert path.read_text() == SAMPLE
        elif ext == "pdf":
            subprocess.run(
                ["qpdf", "--check", path], check=True, stdout=subprocess.DEVNULL
            )
            text = subprocess.check_output(["pdftotext", path, "-"]).decode()
            assert all(
                word in text
                for word in [
                    "Dependency review",
                    "Recommendations",
                    "85",
                    "End of inventory.",
                ]
            )
            assert text.count("\f") > 1 and text.count("Bytes") > 1
        else:
            html = path.read_text()
            assert html.count("data:image/png;base64,") == 2
            assert "Content-Security-Policy" in html and "<script" not in html
            snapshot = page.context.new_page()
            snapshot.set_content(html)
            assert snapshot.locator("img").evaluate_all(
                "(a)=>a.every(i=>i.naturalWidth>0)"
            )
            assert snapshot.locator("table").count() == 2
            snapshot.close()

    # A Mermaid chart can parse successfully but have no data, invalid
    # coordinates, mismatched labels or a misleading bar baseline.
    plots = [
        "sequenceDiagram\nOwner->>Agent: Check metadata",
        "xychart-beta\nx-axis [a,b]\nline [1,2]",
        "xychart-beta\nx-axis [a,b]\nbar [85,42]",
        "xychart-beta\nbar [bad, 3]",
        "xychart-beta\nx-axis [a,b]",
        "xychart-beta\nx-axis [a,b]\nbar [5]",
        "xychart-beta\ny-axis 40 --> 90\nbar [85,42]",
    ]
    page.evaluate(
        "s=>document.querySelector('#host').replaceChildren(NCDU.reports.panel(s))",
        "\n\n".join("```mermaid\n" + plot + "\n```" for plot in plots),
    )
    page.wait_for_function("()=>!document.querySelector('[role=status]').textContent")
    assert page.locator(".report-paper img").count() == 3
    assert page.locator(".figure-warning").count() == 4
    assert page.locator(".language-mermaid").all_text_contents() == [
        plot + "\n" for plot in plots[3:]
    ]
    print("Sequence, line, bar and invalid chart fallback passed")

    bad = """# Bad </title><script>alert(1)</script>
<img src=https://forbidden.invalid/a>
![image](https://forbidden.invalid/b)
[open](ncdu:ask?text=secret)

```mermaid
not a supported diagram
```

```mermaid
flowchart TD
A --> B
click A "https://forbidden.invalid/"
```

```tile
{"should":"be literal"}
```"""
    page.evaluate(
        "s=>document.querySelector('#host').replaceChildren(NCDU.reports.panel(s))", bad
    )
    page.wait_for_function("()=>!document.querySelector('[role=status]').textContent")
    assert page.locator(".figure-warning").count() == 2
    assert not page.locator(".disk-report :is(img,a,script,iframe)").count()
    page.locator(".report-html").click()
    page.wait_for_function("()=>!document.querySelector('.report-html').disabled")
    bad_html = base64.b64decode(page.evaluate("Object.values(saved).at(-1)")).decode()
    assert "<script" not in bad_html and "<img" not in bad_html
    assert "shown as source" in bad_html
    page.evaluate("window.claude.use=async()=>null")
    page.locator(".report-md").click()
    page.get_by_text("Downloads unavailable.", exact=False).wait_for()
    assert page.locator(".report-md:enabled").count() == 1
    assert not outside, outside
    print(
        "Two figures, multipage PDF, standalone HTML, source, decline, fallback and no external requests passed"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--chromium")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        bundle = Path(tmp)
        for folder in ("ui", "lib"):
            shutil.copytree(APP / folder, bundle / folder)
        shutil.copy(APP / "index.html", bundle)
        subprocess.run(["python3", HERE / "worker.py", bundle], check=True)
        browser = p.chromium.launch(executable_path=args.chromium)
        main(browser.new_context().new_page(), bundle, args.output or bundle)
        browser.close()
