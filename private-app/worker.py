"""Bundle the original worker for an opaque-origin frame with no network access."""
from pathlib import Path
import json, re, sys

bundle = Path(sys.argv[1])
source = (bundle/'ui/eval-worker.js').read_text()

def inline(match):
    scripts = re.findall(r"'([^']+)'", match[1])
    return '\n'.join((bundle/'ui'/s).read_text() for s in scripts)

source = re.sub(r'importScripts\((.*?)\);', inline, source, count=1)
(bundle/'ui/worker-source.js').write_text('window.NCDU.workerSource = '+json.dumps(source)+';')
page = bundle/'index.html'
page.write_text(page.read_text().replace('<script src="ui/agent.js">',
    '<script src="ui/worker-source.js"></script>\n<script src="ui/agent.js">'))
