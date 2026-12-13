// Run in the Slop module. Arguments are the absolute ncdu checkout and
// an original local v1 archive. Print aggregate results only.
package main

import (
	"bufio"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path"
	"strings"
	"time"

	"github.com/dop251/goja"
	_ "github.com/mattn/go-sqlite3"
)

func check(err error) {
	if err != nil {
		panic(err)
	}
}
func read(file string) string {
	b, e := os.ReadFile(path.Join(os.Args[1], "ncdu-app", file))
	check(e)
	return string(b)
}

// Freeze the same 43 file batches used in the original profile.
// Only the benchmark sees old rows. The application has no v1 reader.
func sample() ([]string, []string, int) {
	f, e := os.Open(os.Args[2])
	check(e)
	defer f.Close()
	r := bufio.NewReader(f)
	var a, b []string
	count := 0
	for len(a) < 43 {
		raw, e := r.ReadBytes('\n')
		check(e)
		var line struct {
			Route string
			Body  json.RawMessage
		}
		check(json.Unmarshal(raw, &line))
		if line.Route != "files" {
			continue
		}
		var batch struct {
			Rows []struct {
				Path                      string
				Size, Alloc, Mtime, Nlink int64
			}
		}
		check(json.Unmarshal(line.Body, &batch))
		var tuples [][]any
		for _, v := range batch.Rows {
			name := path.Base(v.Path)
			ext := ""
			if i := strings.LastIndexByte(name, '.'); i > 0 {
				ext = strings.ToLower(name[i+1:])
			}
			tuples = append(tuples, []any{path.Dir(v.Path), name, ext, v.Size, v.Alloc, v.Mtime, v.Nlink})
		}
		count += len(tuples)
		data, e := json.Marshal(map[string]any{"batch": len(b), "rows": tuples})
		check(e)
		if len(data) > 1<<20 {
			panic("oversize")
		}
		a = append(a, string(line.Body))
		b = append(b, string(data))
	}
	return a, b, count
}

func measure(label, src string, bodies []string, deferIndex bool) string {
	dir, e := os.MkdirTemp("", "ncdu-sql-")
	check(e)
	defer os.RemoveAll(dir)
	db, e := sql.Open("sqlite3", "file:"+dir+"/store.db?_journal_mode=WAL")
	check(e)
	defer db.Close()
	db.SetMaxOpenConns(1)
	execSQL := func(q string) { _, e := db.Exec(q); check(e) }
	execSQL(read("sql/001_index.sql"))
	execSQL(read("sql/004_walk.sql"))
	execSQL(read("sql/005_upload.sql"))
	execSQL("INSERT INTO fs_gen(gen,root,provider,started) VALUES(1,'/demo','upload',0)")
	execSQL("INSERT INTO uploads(id,gen,source) VALUES('" + strings.Repeat("a", 32) + "',1,'home')")
	var indexes []string
	if deferIndex {
		for _, line := range strings.Split(read("sql/001_index.sql"), "\n") {
			if strings.HasPrefix(line, "CREATE INDEX IF NOT EXISTS fs_entries_") {
				indexes = append(indexes, line)
				execSQL("DROP INDEX " + strings.Fields(line)[5])
			}
		}
	}
	var tx *sql.Tx
	rt := goja.New()
	check(rt.Set("one", func(q string, args ...any) map[string]any {
		rs, e := tx.Query(q, args...)
		check(e)
		defer rs.Close()
		if !rs.Next() {
			return nil
		}
		cols, e := rs.Columns()
		check(e)
		vals := make([]any, len(cols))
		ptr := make([]any, len(cols))
		for i := range vals {
			ptr[i] = &vals[i]
		}
		check(rs.Scan(ptr...))
		m := map[string]any{}
		for i, k := range cols {
			m[k] = vals[i]
		}
		return m
	}))
	check(rt.Set("write", func(q string, args ...any) map[string]any {
		result, e := tx.Exec(q, args...)
		check(e)
		n, e := result.RowsAffected()
		check(e)
		return map[string]any{"changes": n}
	}))
	check(rt.Set("hash", func(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }))
	_, e = rt.RunString(`const module={};
 ` + src + `
 const crypto={createHash(){return {update(s){return {digest(){return hash(s)}}}}}};
 const post=module.exports.routes({one,run:write},crypto)['POST /api/scans/:id/files'];
 function run(body){post.run({visitor:{claims:{source:'home'}},fail(c,m){throw Error(m)}},{body,params:{id:'a'.repeat(32)}})}
 `)
	check(e)
	run, ok := goja.AssertFunction(rt.Get("run"))
	if !ok {
		panic("handler")
	}
	bytes := 0
	start := time.Now()
	for _, body := range bodies {
		bytes += len(body)
		tx, e = db.Begin()
		check(e)
		_, e = run(goja.Undefined(), rt.ToValue(body))
		check(e)
		check(tx.Commit())
	}
	loaded := time.Now()
	for _, q := range indexes {
		execSQL(q)
	}
	finish := time.Now()
	var n, recv int
	check(db.QueryRow("SELECT count(*),(SELECT files FROM uploads) FROM fs_entries").Scan(&n, &recv))
	if n != recv {
		panic("counts")
	}
	fmt.Printf("%s rows=%d bytes=%d load=%.3fs rebuild=%.3fs total=%.3fs indexes=%d\n", label, n, bytes, loaded.Sub(start).Seconds(), finish.Sub(loaded).Seconds(), finish.Sub(start).Seconds(), len(indexes))
	// Compare every stored file column in input order, outside the timed interval.
	rs, e := db.Query("SELECT json_array(path,name,parent,ext,kind,size,alloc,mtime,nlink) FROM fs_entries ORDER BY rowid")
	check(e)
	defer rs.Close()
	h := sha256.New()
	for rs.Next() {
		var s string
		check(rs.Scan(&s))
		fmt.Fprintln(h, s)
	}
	check(rs.Err())
	return string(h.Sum(nil))
}
func main() {
	old, e := exec.Command("git", "-C", os.Args[1], "show", "99dc462:ncdu-app/lib/ingest.js").Output()
	check(e)
	current := read("lib/ingest.js")
	a, b, n := sample()
	fmt.Println("input rows", n)
	var x, y, z string
	original := func() { x = measure("original", string(old), a, false) }
	tuples := func() { y = measure("tuples", current, b, false) }
	deferred := func() { z = measure("deferred", current, b, true) }
	if len(os.Args) > 3 && os.Args[3] == "reverse" {
		deferred()
		tuples()
		original()
	} else {
		original()
		tuples()
		deferred()
	}
	if x != y || x != z {
		panic("stored columns differ")
	}
	fmt.Println("All projected file columns match")
}
