// Package inventory collects metadata without reading file contents.
package inventory

import (
	"context"
	"os/user"
	"path"
	"runtime"
	"slices"
	"strings"

	"github.com/pkg/errors"
	"github.com/wesen/ncdu-agent/disk-scan/pkg/walk"
	"golang.org/x/sync/errgroup"
)

// Exclusions are exact paths below a home root. They never appear in the output.
func Exclusions(root string, extra []string) ([]string, error) {
	u, err := user.Current()
	if err != nil {
		return nil, err
	}
	if root == u.HomeDir {
		extra = append(slices.Clone(extra), strings.Fields(".ssh .gnupg .aws .azure .kube .docker .config .password-store .local/share/keyrings .local/share/kwalletd .mozilla .thunderbird .codex .claude .pi .pki .netrc .git-credentials .npmrc .env")...)
	}
	return extra, nil
}

type directory struct {
	Path    string `json:"path"`
	Bytes   int64  `json:"bytes"`
	Alloc   int64  `json:"alloc"`
	Files   int64  `json:"nfiles"`
	Dirs    int64  `json:"ndirs"`
	Dup     int64  `json:"dup_bytes"`
	Scanned int    `json:"scanned"`
}
type file struct {
	Path  string `json:"path"`
	Size  int64  `json:"size"`
	Alloc int64  `json:"alloc"`
	Mtime int64  `json:"mtime"`
	Nlink uint64 `json:"nlink"`
}
type problem struct {
	Path string `json:"path"`
	Err  string `json:"err"`
}
type task struct{ dir, cursor string }
type result struct {
	task
	page walk.Page
	err  error
}
type emitFunc func(string, any) error

// Workers return one page at a time. Only this coordinator mutates the queue,
// accumulators and stream. A blocked worker never owns a queue lock.
func scan(ctx context.Context, root *walk.Root, emit emitFunc) error {
	ctx, cancel := context.WithCancel(ctx)
	group, ctx := errgroup.WithContext(ctx)
	jobs := make(chan task)
	pages := make(chan result)
	for range runtime.GOMAXPROCS(0) {
		group.Go(func() error {
			for {
				select {
				case <-ctx.Done():
					return nil
				case j := <-jobs:
					p, err := root.Walk(j.dir, j.cursor)
					select {
					case pages <- result{j, p, err}:
					case <-ctx.Done():
						return nil
					}
				}
			}
		})
	}
	defer func() { cancel(); _ = group.Wait() }()
	queue := []task{{dir: "."}}
	dirs := map[string]*directory{".": {Path: "/demo", Scanned: 1}}
	// Discovery order is parent-first even with out-of-order page returns.
	order := []string{"."}
	links := map[string]file{}
	active := 0
	for len(queue) > 0 || active > 0 {
		var send chan task
		var next task
		if len(queue) > 0 {
			send = jobs
			next = queue[len(queue)-1]
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case send <- next:
			queue = queue[:len(queue)-1]
			active++
		case r := <-pages:
			active--
			d := dirs[r.dir]
			if r.err != nil {
				if r.dir == "." {
					return errors.Wrap(r.err, "reading scan root")
				}
				d.Scanned = 2
				if err := emit("errors", problem{d.Path, "inaccessible"}); err != nil {
					return err
				}
				continue
			}
			if r.page.Excluded {
				d.Scanned = 2
			}
			if r.page.Next != "" {
				queue = append(queue, task{r.dir, r.page.Next})
			}
			for _, e := range r.page.Entries {
				p := d.Path + "/" + e.Name
				if e.Err != "" {
					d.Scanned = 2
					if err := emit("errors", problem{p, "inaccessible"}); err != nil {
						return err
					}
					continue
				}
				switch e.Kind {
				case "dir":
					rel := path.Join(r.dir, e.Name)
					if dirs[rel] != nil {
						return errors.New("directory repeated during traversal")
					}
					dirs[rel] = &directory{Path: p, Scanned: 1}
					order = append(order, rel)
					queue = append(queue, task{dir: rel})
				case "file":
					if e.Nlink == 0 {
						d.Scanned = 2
						continue
					}
					f := file{p, e.Size, e.Alloc, e.Mtime, e.Nlink}
					if err := emit("files", f); err != nil {
						return err
					}
					d.Files++
					if e.LinkKey == "" {
						d.Bytes += f.Size
						d.Alloc += f.Alloc
						continue
					}
					// Defer charging the smallest name until every link has been seen.
					prev, seen := links[e.LinkKey]
					if !seen {
						links[e.LinkKey] = f
						continue
					}
					if f.Path < prev.Path {
						links[e.LinkKey], f = f, prev
					}
					dirs[parent(f.Path)].Dup += f.Alloc
				}
			}
		}
	}
	for _, f := range links {
		d := dirs[parent(f.Path)]
		d.Bytes += f.Size
		d.Alloc += f.Alloc
	}
	for i := len(order) - 1; i >= 0; i-- {
		if err := ctx.Err(); err != nil {
			return err
		}
		rel := order[i]
		d := dirs[rel]
		if err := emit("dirs", d); err != nil {
			return err
		}
		if rel == "." {
			break
		}
		p := dirs[path.Dir(rel)]
		p.Bytes += d.Bytes
		p.Alloc += d.Alloc
		p.Dup += d.Dup
		p.Files += d.Files
		p.Dirs += 1 + d.Dirs
		p.Scanned = max(p.Scanned, d.Scanned)
	}
	return nil
}
func parent(p string) string { return path.Dir(strings.TrimPrefix(p, "/demo/")) }
