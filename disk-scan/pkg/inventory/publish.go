package inventory

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"syscall"

	"github.com/pkg/errors"
	"golang.org/x/sys/unix"
)

func publisher(endpoint, tokenPath string) (func(context.Context, string, []byte) (int, error), error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("provide a clean API base URL")
	}
	host := u.Hostname()
	local := host == "localhost" || strings.HasSuffix(host, ".localhost")
	if u.Scheme != "https" && !(u.Scheme == "http" && (local || net.ParseIP(host).IsLoopback())) {
		return nil, errors.New("use HTTPS outside loopback")
	}
	// Pin .localhost to loopback without trusting resolver configuration.
	dial := new(net.Dialer)
	transport := &http.Transport{DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		if local {
			_, port, e := net.SplitHostPort(address)
			if e != nil {
				return nil, e
			}
			address = net.JoinHostPort("127.0.0.1", port)
		}
		return dial.DialContext(ctx, network, address)
	}}
	f, err := os.OpenFile(tokenPath, os.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 || st.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return nil, errors.New("token must be a private file owned by the current user")
	}
	b, err := io.ReadAll(io.LimitReader(f, maxBody))
	if err != nil {
		return nil, err
	}
	token := strings.TrimSpace(string(b))
	if token == "" || strings.ContainsAny(token, " \t\r\n") {
		return nil, errors.New("invalid token file")
	}
	client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return func(ctx context.Context, suffix string, body []byte) (int, error) {
		req, err := http.NewRequestWithContext(ctx, "POST", strings.TrimSuffix(endpoint, "/")+"/scans"+suffix, bytes.NewReader(body))
		if err != nil {
			return 0, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := client.Do(req)
		if err != nil {
			return 0, errors.Wrap(err, "publish batch")
		}
		defer res.Body.Close()
		raw, err := io.ReadAll(io.LimitReader(res.Body, maxBody))
		if err != nil {
			return 0, err
		}
		if res.StatusCode != http.StatusOK {
			return 0, errors.Errorf("POST /scans%s: HTTP %d", suffix, res.StatusCode)
		}
		var reply struct {
			Gen int `json:"gen"`
		}
		if json.Unmarshal(raw, &reply) != nil || reply.Gen < 1 {
			return 0, errors.New("invalid acknowledgement from receiver")
		}
		return reply.Gen, nil
	}, nil
}

// Replay sends the same bytes for every attempt. The server's digest receipts
// handle an interrupted response, including one lost after the final commit.
func Replay(ctx context.Context, name, endpoint, tokenFile string) (Summary, error) {
	var s Summary
	post, err := publisher(endpoint, tokenFile)
	if err != nil {
		return s, err
	}
	f, err := os.Open(name)
	if err != nil {
		return s, err
	}
	defer f.Close()
	lines := bufio.NewScanner(f)
	lines.Buffer(nil, maxBody+len(`{"route":"complete","body":}`)+2)
	for lines.Scan() {
		var l line
		if json.Unmarshal(lines.Bytes(), &l) != nil || len(l.Body) > maxBody {
			return s, errors.New("invalid archive record")
		}
		var suffix string
		if s.ID == "" {
			var h header
			if l.Route != "scans" || json.Unmarshal(l.Body, &h) != nil || !idPattern.MatchString(h.ID) || !sourcePattern.MatchString(h.Source) || h.V != archiveVersion {
				return s, errors.New("invalid inventory header")
			}
			s.ID = h.ID
			s.Source = h.Source
		} else {
			suffix = "/" + s.ID + "/" + l.Route
			switch l.Route {
			case "files", "dirs", "errors":
				var b batch
				if json.Unmarshal(l.Body, &b) != nil || b.Batch != s.Batches {
					return s, errors.New("invalid batch sequence")
				}
				s.Batches++
				switch l.Route {
				case "files":
					s.Files += len(b.Rows)
				case "dirs":
					s.Dirs += len(b.Rows)
				case "errors":
					s.Errors += len(b.Rows)
				}
			case "complete":
				var m manifest
				if json.Unmarshal(l.Body, &m) != nil || m != (manifest{s.Batches, s.Files, s.Dirs, s.Errors}) || lines.Scan() || lines.Err() != nil {
					return s, errors.New("invalid final manifest")
				}
			default:
				return s, errors.New("unknown inventory route")
			}
		}
		gen, err := post(ctx, suffix, l.Body)
		if err != nil {
			return s, errors.Wrapf(err, "upload after %d batches", s.Batches)
		}
		if s.Generation != 0 && s.Generation != gen {
			return s, errors.New("generation changed during upload")
		}
		s.Generation = gen
		if l.Route == "complete" {
			return s, nil
		}
	}
	if err := lines.Err(); err != nil {
		return s, err
	}
	return s, errors.New("incomplete inventory")
}
