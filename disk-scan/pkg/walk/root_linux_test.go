package walk

import (
	"fmt"
	"golang.org/x/sys/unix"
	"os"
	"testing"
)

func TestWalk(t *testing.T) {
	d := t.TempDir()
	check := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	check(os.Mkdir(d+"/child", 0700))
	check(os.WriteFile(d+"/a", []byte("test"), 0600))
	check(os.Link(d+"/a", d+"/z"))
	check(unix.Mkfifo(d+"/pipe", 0600))
	check(os.Symlink(t.TempDir(), d+"/link"))
	r, e := Open(d)
	check(e)
	defer r.Close()
	for _, s := range []string{"..", "/", "link", "child/..", "pipe"} {
		if _, err := r.Walk(s, ""); err == nil {
			t.Fatal(s)
		}
	}
	// Enough fixed-size records to require more than one kernel page.
	count := os.Getpagesize()/24 + 1
	for i := range count {
		check(os.Link(d+"/a", fmt.Sprintf("%s/file%d", d, i)))
	}
	seen := map[string]Entry{}
	pages := 0
	for c := ""; ; {
		p, e := r.Walk(".", c)
		check(e)
		pages++
		for _, f := range p.Entries {
			if _, ok := seen[f.Name]; ok {
				t.Fatal("duplicate", f)
			}
			seen[f.Name] = f
		}
		if p.Next == "" {
			break
		}
		c = p.Next
	}
	t.Logf("%d names in %d pages including EOF", len(seen), pages)
	if len(seen) != count+5 || seen["link"].Kind != "symlink" || seen["pipe"].Kind != "special" || seen["a"].Size != 4 || seen["z"].LinkKey == "" || seen["z"].LinkKey != seen["a"].LinkKey {
		t.Fatal("metadata mismatch")
	}
	check(os.Rename(d+"/child", d+"/old"))
	check(os.Symlink(d+"/old", d+"/child"))
	if _, e := r.Walk("child", ""); e == nil {
		t.Fatal("followed replacement")
	}
}

func TestMountBoundary(t *testing.T) {
	var dev, shm unix.Stat_t
	if unix.Stat("/dev", &dev) != nil || unix.Stat("/dev/shm", &shm) != nil || dev.Dev == shm.Dev {
		t.Skip("no separate shm mount")
	}
	r, err := Open("/dev")
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if _, err := r.Walk("shm", ""); err == nil {
		t.Fatal("crossed mount")
	}
}

func TestRootReplacement(t *testing.T) {
	d := t.TempDir()
	if err := os.Mkdir(d+"/root", 0700); err != nil {
		t.Fatal(err)
	}
	r, e := Open(d + "/root")
	if e != nil {
		t.Fatal(e)
	}
	if e = os.Rename(d+"/root", d+"/original"); e != nil {
		t.Fatal(e)
	}
	if e = os.Symlink(d, d+"/root"); e != nil {
		t.Fatal(e)
	}
	p, e := r.Walk(".", "")
	if e != nil || len(p.Entries) != 0 {
		t.Fatal("root changed")
	}
	if err := r.Close(); err != nil {
		t.Fatal(err)
	}
	if _, e = r.Walk(".", ""); e == nil {
		t.Fatal("closed root still available")
	}
}

func TestExclude(t *testing.T) {
	d := t.TempDir()
	for _, name := range []string{"private/child", "private-copy", "public/hidden", "public/visible"} {
		if err := os.MkdirAll(d+"/"+name, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{".", "", "/etc", "../private", "public/../private"} {
		if r, err := Open(d, name); err == nil {
			r.Close()
			t.Fatal("accepted", name)
		}
	}
	r, err := Open(d, "private", "public/hidden")
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	for _, dir := range []string{"private", "private/child", "public/hidden"} {
		if _, err := r.Walk(dir, ""); err != ErrDirectory {
			t.Fatal(dir, err)
		}
	}
	for dir, want := range map[string]int{".": 2, "public": 1, "private-copy": 0} {
		page, err := r.Walk(dir, "")
		if err != nil || len(page.Entries) != want || page.Excluded != (dir != "private-copy") {
			t.Fatal(dir, page, err)
		}
		for _, e := range page.Entries {
			if e.Name == "private" || e.Name == "hidden" {
				t.Fatal(e)
			}
		}
	}
}
