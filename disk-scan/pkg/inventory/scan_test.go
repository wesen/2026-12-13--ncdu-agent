package inventory

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
func TestCollectPublish(t *testing.T) {
	tmp := t.TempDir()
	root := tmp + "/tree"
	for _, name := range []string{"a", "b/deep", "secret", "two"} {
		must(t, os.MkdirAll(root+"/"+name, 0700))
	}
	must(t, os.WriteFile(root+"/a/name\n🌳.js", []byte("hello"), 0600))
	must(t, os.Link(root+"/a/name\n🌳.js", root+"/b/link"))
	must(t, os.WriteFile(root+"/b/deep/empty", nil, 0600))
	must(t, os.Truncate(root+"/b/deep/empty", 65536))
	must(t, os.Symlink(tmp, root+"/escape"))
	for _, d := range []string{"secret", "two"} {
		must(t, os.WriteFile(root+"/"+d+"/hidden", []byte("hidden"), 0600))
	}
	ctx := context.Background()
	if _, err := Create(ctx, root, "laptop", root+"/out", nil); err == nil {
		t.Fatal("self scan")
	}
	name := tmp + "/scan.ndjson"
	s, err := Create(ctx, root, "laptop", name, []string{"secret", "two"})
	must(t, err)
	if s.Files != 3 || s.Dirs != 4 {
		t.Fatal(s)
	}
	if _, err = Create(ctx, root, "laptop", name, nil); err == nil {
		t.Fatal("overwrite")
	}
	raw, err := os.ReadFile(name)
	must(t, err)
	for _, s := range []string{"hidden", "secret", "escape", tmp, "hello"} {
		if strings.Contains(string(raw), s) {
			t.Fatal(s)
		}
	}
	dirs := map[string][]any{}
	var files [][]any
	for _, row := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		var l line
		must(t, json.Unmarshal([]byte(row), &l))
		var b struct{ Rows [][]any }
		must(t, json.Unmarshal(l.Body, &b))
		switch l.Route {
		case "files":
			files = append(files, b.Rows...)
		case "dirs":
			for _, r := range b.Rows {
				p := "/demo"
				if r[0] != nil {
					p = r[0].(string) + "/" + r[1].(string)
				}
				dirs[p] = r
			}
		}
	}
	rootRow := dirs["/demo"]
	if len(dirs) != 4 || rootRow[0] != nil || rootRow[1] != "demo" || rootRow[2] != 0.0 || rootRow[5] != 3.0 || rootRow[3] != 65541.0 || rootRow[8] != 2.0 || dirs["/demo/a"][3] != 5.0 || dirs["/demo/b"][3] != 65536.0 || rootRow[7] != dirs["/demo/a"][4] {
		t.Fatal(dirs)
	}
	if len(files) != 3 {
		t.Fatal(files)
	}
	for _, f := range files {
		if len(f) != 7 || (f[0] == "/demo/a" && (f[1] != "name\n🌳.js" || f[2] != "js" || f[3] != 5.0 || f[6] != 2.0)) {
			t.Fatal(f)
		}
	}
	for name, ext := range map[string]string{".env": "", "a.tar.GZ": "gz", "a.": "", "a.Ä": "ä"} {
		if (file{}).row("/demo", name)[2] != ext {
			t.Fatal(name)
		}
	}
	token := filepath.Join(tmp, "token")
	must(t, os.WriteFile(token, []byte("fixture"), 0600))
	var seen int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer fixture" || r.Method != "POST" {
			t.Error("authorization")
		}
		seen++
		if seen == 2 {
			w.WriteHeader(503)
			return
		}
		_, _ = w.Write([]byte(`{"gen":3}`))
	}))
	defer server.Close()
	if _, err := Replay(ctx, name, server.URL, token); err == nil {
		t.Fatal("missing rejection")
	}
	published, err := Replay(ctx, name, server.URL, token)
	must(t, err)
	if published.Generation != 3 || published.ID != s.ID || seen != s.Batches+4 {
		t.Fatal(published)
	}
	if _, err := publisher("http://remote.invalid", token); err == nil {
		t.Fatal("insecure URL")
	}
	must(t, os.Chmod(token, 0644))
	if _, err := publisher(server.URL, token); err == nil {
		t.Fatal("unsafe permissions")
	}
}
func TestCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	name := t.TempDir() + "/scan"
	if _, err := Create(ctx, t.TempDir(), "x", name, nil); err == nil {
		t.Fatal("not cancelled")
	}
	if _, err := os.Stat(name); !os.IsNotExist(err) {
		t.Fatal("partial archive")
	}
}
