// Run from Slop's module with the ncdu-app path and archive as arguments.
// Print aggregate timings only. No access to the production database.
package main

import (
	"bufio"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"github.com/dop251/goja"
	_ "github.com/mattn/go-sqlite3"
	"os"
	"strings"
	"time"
)

func check(e error) {
	if e != nil {
		panic(e)
	}
}
func read(p string) string { b, e := os.ReadFile(os.Args[1] + "/" + p); check(e); return string(b) }
func main() {
	db, e := sql.Open("sqlite3", ":memory:")
	check(e)
	defer db.Close()
	_, e = db.Exec(read("sql/001_index.sql"))
	check(e)
	src := read("lib/ingest.js")
	// Alternative only in the benchmark copy. Keep the Unicode and root checks.
	if len(os.Args) > 3 && os.Args[3] == "paths" {
		src = strings.Replace(src, "!p.slice(1).split('/').some(x => !x || x === '.' || x === '..')",
			"!p.endsWith('/') && !p.includes('//') && !p.includes('/./') && !p.includes('/../') && !p.endsWith('/.') && !p.endsWith('/..')", 1)
	}
	marks := [][2]string{{"const body =", "begin"}, {"const id =", "parse"}, {"const digest =", "setup"}, {"if (batch <", "hash"}, {"const rows =", "checks"}, {"const [table,", "map"}, {"sql.run('INSERT INTO '", "plan"}, {"sql.run('INSERT INTO upload_receipts", "insert"}}
	if len(os.Args) > 3 && os.Args[3] == "detail" {
		marks = append(marks, [2]string{"const p = row.path", "callback"}, [2]string{"check(typeof p ===", "timer"}, [2]string{"if (route === 'errors')", "path"}, [2]string{"const unsigned =", "names"}, [2]string{"const dot =", "numbers"}, [2]string{"return [p,name,parent,dot", "ext"})
	}
	for _, m := range marks {
		if strings.Count(src, m[0]) != 1 {
			panic(m[0])
		}
		src = strings.Replace(src, m[0], "mark('"+m[1]+"'); "+m[0], 1)
	}
	src = strings.Replace(src, "JSON.stringify(rows)", "encoded(rows)", 1)
	rt := goja.New()
	times := map[string]time.Duration{}
	var prev time.Time
	mark := func(s string) {
		now := time.Now()
		if s != "begin" {
			times[s] += now.Sub(prev)
		}
		prev = now
	}
	check(rt.Set("mark", mark))
	check(rt.Set("hash", func(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }))
	check(rt.Set("insert", func(q, s string) { _, e := db.Exec(q, 1, s); check(e) }))
	_, e = rt.RunString(`const module={};function encoded(rows){mark("prep");const s=JSON.stringify(rows);mark("stringify");return s}
 ` + src + `
 const fake={one(){return {gen:1,next:seq,state:'running'}},run(q,g,s){if(q.startsWith("INSERT INTO fs_entries"))insert(q,s)}};
 const crypto={createHash(){return {update(s){return {digest(){return hash(s)}}}}}};
 const endpoint=module.exports.routes(fake,crypto)['POST /api/scans/:id/files'];
 let seq;
 function run(body,b){seq=b;endpoint.run({visitor:{claims:{source:"home"}}},{body,params:{id:"a".repeat(32)}})}
 `)
	check(e)
	run, ok := goja.AssertFunction(rt.Get("run"))
	if !ok {
		panic("run")
	}
	f, e := os.Open(os.Args[2])
	check(e)
	defer f.Close()
	r := bufio.NewReader(f)
	var n, bytes, rows int
	var sender time.Duration
	// Volume read by the live uploader over the 15-second pidstat sample.
	for bytes < 2935*1024*15 {
		line, e := r.ReadBytes('\n')
		check(e)
		start := time.Now()
		var l struct {
			Route string
			Body  json.RawMessage
		}
		check(json.Unmarshal(line, &l))
		if l.Route != "files" {
			continue
		}
		var b struct {
			Batch int
			Rows  []json.RawMessage
		}
		check(json.Unmarshal(l.Body, &b))
		sender += time.Since(start)
		_, e = run(goja.Undefined(), rt.ToValue(string(l.Body)), rt.ToValue(b.Batch))
		check(e)
		bytes += len(line)
		rows += len(b.Rows)
		n++
	}
	fmt.Println("batches bytes rows sender", n, bytes, rows, sender)
	var total time.Duration
	for _, k := range []string{"parse", "setup", "hash", "checks", "callback", "timer", "path", "names", "numbers", "ext", "map", "plan", "prep", "stringify", "insert"} {
		fmt.Printf("%s %.2f ms/batch %.2f us/row\n", k, times[k].Seconds()*1000/float64(n), times[k].Seconds()*1e6/float64(rows))
		total += times[k]
	}
	fmt.Println("total", total)
}
