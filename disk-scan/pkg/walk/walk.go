// Package walk exposes one page of directory metadata, never file bytes.
package walk

import (
	"errors"
	"os"
	"sync"
)

type Root struct {
	mu       sync.RWMutex
	file     *os.File
	excluded map[string]bool
}

func (r *Root) Close() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.file.Close()
}

type Page struct {
	Excluded bool    `json:"excluded"`
	Entries  []Entry `json:"entries"`
	Next     string  `json:"next"`
}

type Entry struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Size    int64  `json:"size"`
	Alloc   int64  `json:"alloc"`
	Mtime   int64  `json:"mtime"`
	Nlink   uint64 `json:"nlink"`
	LinkKey string `json:"linkKey"`
	Err     string `json:"err"`
}

var ErrDirectory = errors.New("walk: cannot enumerate directory")
