"""Run from the repository root without touching Desktop state."""

import json
import os
import shutil
import subprocess
import tempfile

os.chdir("private-app")

with tempfile.TemporaryDirectory() as tmp:
    for d in ["ui", "lib"]:
        shutil.copytree("../ncdu-app/" + d, tmp + "/" + d)
    shutil.copy("../ncdu-app/index.html", tmp)
    subprocess.run(["python3", "worker.py", tmp], check=True)
    rows = [
        dict(
            path="/demo/<img" + str(i),
            name="file",
            size=10,
            alloc=4096,
            mtime=100,
            nlink=1,
            kind="file",
        )
        for i in range(4)
    ]
    data = dict(
        status=dict(
            state="complete",
            gen=1,
            current=1,
            provider="hostfs",
            root="/demo",
            files=4,
            dirs=3,
            bytes=40,
            available=True,
            totals=dict(alloc=4096, scanned=2),
        ),
        results=[dict(rows=rows, total=4)] * 2,
    )
    exit(
        subprocess.run(
            ["node", "check-ui.cjs", tmp], input=json.dumps(data), text=True
        ).returncode
    )
