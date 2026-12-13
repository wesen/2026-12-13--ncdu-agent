"""Bundle the original worker for an opaque-origin frame with no network access."""

from pathlib import Path
import json
import re
import subprocess
import sys

bundle = Path(sys.argv[1])
source = (bundle / "ui/eval-worker.js").read_text()


def inline(match):
    scripts = re.findall(r"'([^']+)'", match[1])
    return "\n".join((bundle / "ui" / s).read_text() for s in scripts)


source = re.sub(r"importScripts\((.*?)\);", inline, source, count=1)
(bundle / "ui/worker-source.js").write_text(
    "window.NCDU.workerSource = " + json.dumps(source) + ";"
)
here = Path(__file__).resolve().parent


def build(*args):
    subprocess.run(
        [
            here / "node_modules/.bin/esbuild",
            *args,
            "--bundle",
            "--minify",
            "--loader:.css=text",
            "--outdir=" + str((bundle / "ui").resolve()),
        ],
        cwd=here,
        check=True,
    )


build("reports/reports.mjs", "reports/pdf.mjs")
# Select ELK's in-process module export. Its standalone worker mode takes
# over onmessage and cannot be used by beautiful-mermaid in our own worker.
build("reports/diagrams.mjs", "--define:self=undefined", "--define:global=globalThis")
page = bundle / "index.html"
page.write_text(
    page.read_text().replace(
        '<script src="ui/agent.js">',
        '<script src="ui/worker-source.js"></script>\n'
        '<script src="ui/reports.js"></script>\n<script src="ui/agent.js">',
    )
)
