"""From the repository root, compare preview receipts to generation 1 without printing private paths."""

import json
import sqlite3
import sys


def read_db(name):
    db = sqlite3.connect(f"file:private-app/state/data/{name}.db?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    return db


log = read_db("agent/timeline")
index = read_db("stores/ncdu1/store")


def previews(session):
    sql = """SELECT json_extract(payload_json,'$.result') AS result
             FROM sessionstream_entities WHERE session_id LIKE ? AND kind='ChatFrontendToolCall'
             ORDER BY created_ordinal"""
    for row in log.execute(sql, (session + "%",)):
        if row["result"].startswith('{"preview":"shown"'):
            yield json.loads(row["result"])["results"][0]


if len(sys.argv) != 3:
    sys.exit("Supply session prefixes for cleanup (both turns) and extensions.")
first, second = previews(sys.argv[1])
(extensions,) = previews(sys.argv[2])
assert all(r.get("gen", 1) == 1 for r in [first, second, extensions])
dirs = list(
    index.execute("""SELECT path,alloc,nfiles FROM fs_dirs
  WHERE gen=1 AND name IN ('node_modules','.venv') ORDER BY alloc DESC""")
)
assert first["total"] == len(dirs)
expected = []
for directory in dirs[:10]:
    path = directory["path"] + "/"
    # Literal substring match instead of the implementation's range scan.
    newest = index.execute(
        """SELECT path,mtime FROM fs_entries WHERE gen=1
       AND kind <> 'dir' AND substr(path,1,length(?))=? ORDER BY mtime DESC,path LIMIT 1""",
        (path, path),
    ).fetchone()
    expected.append(
        dict(
            directory,
            newestFilePath=newest["path"] if newest else None,
            newestFileMtime=newest["mtime"] if newest else None,
        )
    )
# The first prompt asks when. Only the second explicitly asks which file.
assert len(first["rows"]) == len(expected)
for measured, actual in zip(first["rows"], expected):
    assert {"path", "alloc", "nfiles", "newestFileMtime"} <= set(measured)
    assert measured == {k:actual[k] for k in measured}
assert second["total"] == 2 and second["rows"] == expected[:2]
print("Verified all cleanup rows, activity and exact selection")
groups = list(
    index.execute("""SELECT ifnull(nullif(ext,''),'(none)') AS key,
          sum(alloc) AS alloc, count(*) AS files FROM fs_entries
          WHERE gen=1 AND kind<>'dir' GROUP BY 1 ORDER BY alloc DESC""")
)
assert extensions["total"] == len(groups)
assert extensions["rows"] == [dict(r) for r in groups[:5]]
print("Verified five extension groups and total")
