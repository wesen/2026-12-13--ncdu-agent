package walk

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const confined = unix.RESOLVE_BENEATH | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_XDEV

// Open pins one directory. Exclusions are exact root-relative paths and their descendants.
func Open(path string, exclude ...string) (*Root, error) {
	excluded := make(map[string]bool, len(exclude))
	for _, name := range exclude {
		if name == "." || !fs.ValidPath(name) {
			return nil, errors.New("walk: exclusion must be a clean relative path below the root")
		}
		excluded[name] = true
	}
	if !filepath.IsAbs(path) || path == "/" || filepath.Clean(path) != path {
		return nil, errors.New("walk needs a clean absolute directory below /")
	}
	fd, err := unix.Openat2(unix.AT_FDCWD, path, &unix.OpenHow{
		Flags: unix.O_PATH | unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS,
	})
	if err != nil {
		return nil, fmt.Errorf("walk: pin directory: %w", err)
	}
	return &Root{excluded: excluded, file: os.NewFile(uintptr(fd), "walk")}, nil
}

// Walk holds the root alive for one getdents buffer. Re-resolve each child
// from the pinned root in case a directory moved since enumeration.
func (r *Root) Walk(dir, cursor string) (Page, error) {
	if !fs.ValidPath(dir) {
		return Page{}, ErrDirectory
	}
	// Enforce direct calls as well as listings, including nested paths.
	for p := dir; p != "."; p = path.Dir(p) {
		if r.excluded[p] {
			return Page{}, ErrDirectory
		}
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	root := int(r.file.Fd())
	fd, err := unix.Openat2(root, dir, &unix.OpenHow{
		Flags: unix.O_RDONLY | unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: confined,
	})
	if err != nil {
		return Page{}, ErrDirectory
	}
	defer unix.Close(fd)
	if cursor != "" {
		pos, e := strconv.ParseInt(cursor, 10, 64)
		if e != nil || pos <= 0 {
			return Page{}, ErrDirectory
		}
		if _, e = unix.Seek(fd, pos, 0); e != nil {
			return Page{}, ErrDirectory
		}
	}
	buf := make([]byte, os.Getpagesize())
	n, err := unix.Getdents(fd, buf)
	if err != nil {
		return Page{}, ErrDirectory
	}
	p := Page{Entries: []Entry{}}
	if n == 0 {
		return p, nil
	}
	pos, err := unix.Seek(fd, 0, 1)
	if err != nil || pos <= 0 || strconv.FormatInt(pos, 10) == cursor {
		return Page{}, ErrDirectory
	}
	p.Next = strconv.FormatInt(pos, 10)
	_, _, names := unix.ParseDirent(buf[:n], -1, nil)
	for _, name := range names {
		if !utf8.ValidString(name) {
			return Page{}, errors.New("walk: unsupported filename encoding")
		}
		if len(r.excluded) > 0 && r.excluded[path.Join(dir, name)] {
			p.Excluded = true
			continue
		}
		p.Entries = append(p.Entries, metadata(root, dir, name))
	}
	return p, nil
}

func metadata(root int, dir, name string) Entry {
	e := Entry{Name: name, Kind: "unknown", Err: "inaccessible"}
	fd, err := unix.Openat2(root, dir+"/"+name, &unix.OpenHow{
		Flags: unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC, Resolve: confined,
	})
	if err != nil {
		return e
	}
	defer unix.Close(fd)
	var st unix.Stat_t
	if unix.Fstat(fd, &st) != nil {
		return e
	}
	e.Err = ""
	e.Mtime = int64(st.Mtim.Sec)
	e.Nlink = uint64(st.Nlink)
	switch st.Mode & unix.S_IFMT {
	case unix.S_IFDIR:
		e.Kind = "dir"
	case unix.S_IFLNK:
		e.Kind = "symlink"
	case unix.S_IFREG:
		e.Kind = "file"
		e.Size = st.Size
		e.Alloc = st.Blocks * 512
		if e.Nlink > 1 {
			e.LinkKey = fmt.Sprintf("%d:%d", st.Dev, st.Ino)
		}
	default:
		e.Kind = "special"
	}
	return e
}
