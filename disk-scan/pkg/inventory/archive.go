package inventory

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"

	"github.com/pkg/errors"
	"github.com/wesen/ncdu-agent/disk-scan/pkg/walk"
)

// The default body limit of the target mount, excluding the archive envelope.
const archiveVersion = 2
const maxBody = 1 << 20

var sourcePattern = regexp.MustCompile("^[a-zA-Z0-9_.-]+$")
var idPattern = regexp.MustCompile("^[0-9a-f]{32}$")

type line struct {
	Route string          `json:"route"`
	Body  json.RawMessage `json:"body"`
}
type header struct {
	V      int    `json:"v"`
	ID     string `json:"id"`
	Source string `json:"source"`
}
type manifest struct {
	Batches int `json:"batches"`
	Files   int `json:"files"`
	Dirs    int `json:"dirs"`
	Errors  int `json:"errors"`
}
type Summary struct {
	ID, Source                               string
	Files, Dirs, Errors, Batches, Generation int
}
type batch struct {
	Batch int               `json:"batch"`
	Rows  []json.RawMessage `json:"rows"`
}

func collect(ctx context.Context, root *walk.Root, source string, w io.Writer) (Summary, error) {
	var key [16]byte
	if _, err := rand.Read(key[:]); err != nil {
		return Summary{}, err
	}
	s := Summary{ID: hex.EncodeToString(key[:]), Source: source}
	encoder := json.NewEncoder(w)
	write := func(route string, v any) error {
		body, err := json.Marshal(v)
		if err != nil {
			return err
		}
		if len(body) > maxBody {
			return errors.New("batch exceeds mount limit")
		}
		return encoder.Encode(line{route, body})
	}
	if err := write("scans", header{archiveVersion, s.ID, source}); err != nil {
		return s, err
	}
	// Keep a separate partial buffer per row kind so errors cannot fragment file batches.
	type pending struct {
		rows []json.RawMessage
		size int
	}
	buffers := map[string]*pending{"files": {}, "dirs": {}, "errors": {}}
	flush := func(kind string) error {
		p := buffers[kind]
		if len(p.rows) == 0 {
			return nil
		}
		if err := write(kind, batch{s.Batches, p.rows}); err != nil {
			return err
		}
		s.Batches++
		*p = pending{}
		return nil
	}
	err := scan(ctx, root, func(kind string, row any) error {
		b, err := json.Marshal(row)
		if err != nil {
			return err
		}
		p := buffers[kind]
		// Reserve an envelope large enough for the maximum safe JS batch number.
		const overhead = len(`{"batch":9007199254740991,"rows":[]}`)
		if p.size+len(b)+1+overhead > maxBody {
			if err := flush(kind); err != nil {
				return err
			}
		}
		p.rows = append(p.rows, b)
		p.size += len(b) + 1
		switch kind {
		case "files":
			s.Files++
		case "dirs":
			s.Dirs++
		case "errors":
			s.Errors++
		}
		return nil
	})
	if err != nil {
		return s, err
	}
	for _, k := range []string{"files", "dirs", "errors"} {
		if err := flush(k); err != nil {
			return s, err
		}
	}
	return s, write("complete", manifest{s.Batches, s.Files, s.Dirs, s.Errors})
}

// Create never overwrites a previous inventory. Only a finished archive can be replayed.
func Create(ctx context.Context, root, source, name string, exclude []string) (s Summary, err error) {
	if !sourcePattern.MatchString(source) {
		return s, errors.New("use letters, numbers, dot, dash or underscore for source")
	}
	exclude, err = Exclusions(root, exclude)
	if err != nil {
		return s, err
	}
	r, err := walk.Open(root, exclude...)
	if err != nil {
		return s, err
	}
	defer r.Close()
	dir, err := filepath.Abs(filepath.Dir(name))
	if err != nil {
		return s, err
	}
	dir, err = filepath.EvalSymlinks(dir)
	if err != nil {
		return s, err
	}
	if rel, e := filepath.Rel(root, dir); e != nil || filepath.IsLocal(rel) {
		return s, errors.New("put the inventory outside the scan root")
	}
	f, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return s, err
	}
	defer func() {
		closeErr := f.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			_ = os.Remove(name)
		}
	}()
	w := bufio.NewWriter(f)
	s, err = collect(ctx, r, source, w)
	if err == nil {
		err = w.Flush()
	}
	if err == nil {
		err = f.Sync()
	}
	return
}
