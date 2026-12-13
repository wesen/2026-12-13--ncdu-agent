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
	var dirs = map[string]directory{}
	for _, row := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		var l line
		must(t, json.Unmarshal([]byte(row), &l))
		if l.Route == "dirs" {
			var b batch
			must(t, json.Unmarshal(l.Body, &b))
			for _, r := range b.Rows {
				var d directory
				must(t, json.Unmarshal(r, &d))
				dirs[d.Path] = d
			}
		}
	}
	if d := dirs["/demo"]; d.Files != 3 || d.Bytes != 65541 || d.Scanned != 2 || d.Dirs != 3 || dirs["/demo/a"].Bytes != 5 || dirs["/demo/b"].Bytes != 65536 || d.Dup != dirs["/demo/a"].Alloc {
		t.Fatal(dirs)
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
