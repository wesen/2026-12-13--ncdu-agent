// Run with go test -tags sqlite_fts5 /absolute/path/to/permissions_test.go
// in the Slop worktree. Use that runtime's actual parser and decision logic.
package permissions

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/go-go-golems/slop-computer/pkg/rt"
)

func TestPersonalPreferences(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	root := filepath.Join(filepath.Dir(file), "../../../../../..")
	for _, app := range []string{"ncdu-app", "private-app"} {
		t.Run(app, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join(root, app, "app.json"))
			if err != nil {
				t.Fatal(err)
			}
			caps, err := rt.ParseManifest(raw, nil)
			if err != nil {
				t.Fatal(err)
			}
			rules := caps.Rules
			for _, path := range []string{"threads/alice", "layout/alice"} {
				for _, test := range []struct {
					user        string
					level       rt.Level
					read, write bool
				}{
					{"alice", rt.LevelOwner, true, true},
					{"alice", rt.LevelInteract, app == "ncdu-app", app == "ncdu-app"},
					{"alice", rt.LevelView, app == "ncdu-app", false},
					{"bob", rt.LevelOwner, false, false},
					{"", rt.LevelOwner, false, false},
				} {
					read := rules.CanRead(path, test.user, test.level)
					write := rules.CanWrite(path, test.user, test.level)
					if read != test.read || write != test.write {
						t.Errorf("%s %q at %s got read=%t write=%t, want %t %t", path, test.user, test.level, read, write, test.read, test.write)
					}
				}
			}
		})
	}
}
