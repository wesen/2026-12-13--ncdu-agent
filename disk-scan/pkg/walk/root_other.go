//go:build !linux

package walk

import "errors"

func Open(string, ...string) (*Root, error)     { return nil, errors.New("walk needs Linux openat2") }
func (*Root) Walk(string, string) (Page, error) { return Page{}, ErrDirectory }
