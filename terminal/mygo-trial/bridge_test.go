// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestBridge(t *testing.T) {
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(authKeyHeader) != "backend-secret" || r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" {
			t.Error("backend received incorrect authentication headers")
		}
		if _, redirect := r.URL.Query()["redirect"]; redirect {
			http.Redirect(w, r, "https://example.test", http.StatusFound)
			return
		}
		w.Header().Set("Set-Cookie", "backend=secret")
		fmt.Fprint(w, "web:"+r.URL.RequestURI())
	}))
	defer web.Close()
	ws := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(authKeyHeader) != "backend-secret" || r.Header.Get("Upgrade") != "websocket" {
			t.Error("WebSocket request lost authentication or upgrade")
		}
		fmt.Fprint(w, "ws:"+r.URL.RequestURI())
	}))
	defer ws.Close()
	webURL, _ := url.Parse(web.URL)
	wsURL, _ := url.Parse(ws.URL)
	b := newBridge("127.0.0.1:1234", "trial", fstest.MapFS{
		"index.html":    {Data: []byte("<!doctype html><script src='./app.js'></script>")},
		"app.js":        {Data: []byte("console.log('test')")},
		"untrusted.htm": {Data: []byte("<!doctype html>")},
	}, &backend{web: webURL, ws: wsURL, key: "backend-secret"})
	for _, tc := range []struct {
		name, method, path, origin string
		status                     int
		body, contentType          string
	}{
		{"entry", "GET", "/trial/", "", 200, "<!doctype html>", "text/html"},
		{"script", "GET", "/trial/app.js", "", 200, "console.log", "text/javascript"},
		{"service", "POST", "/trial/wave/service?method=GetClientData", b.origin, 200, "web:/wave/service?method=GetClientData", ""},
		{"term bytes", "GET", "/trial/wave/file?name=term", b.origin, 200, "web:/wave/file?name=term", ""},
		{"WebSocket", "GET", "/trial/ws?stableid=tab%3A1", b.origin, 200, "ws:/ws?stableid=tab%3A1", ""},
		{"wrong capability", "POST", "/other/wave/service", b.origin, 404, "", ""},
		{"cross-origin POST", "POST", "/trial/wave/service", "https://example.test", 403, "", ""},
		{"missing origin", "POST", "/trial/wave/service", "", 403, "", ""},
		{"external socket", "GET", "/trial/ws", "https://example.test", 403, "", ""},
		{"direct socket", "GET", "/trial/ws", "", 403, "", ""},
		{"streamed file", "GET", "/trial/wave/stream-file?path=any", b.origin, 404, "", ""},
		{"block document", "GET", "/trial/wave/file?name=vdom", b.origin, 403, "", ""},
		{"second document", "GET", "/trial/untrusted.htm", b.origin, 404, "", ""},
		{"encoded segment", "POST", "/trial/wave/%73ervice", b.origin, 404, "", ""},
		{"redirect", "POST", "/trial/wave/service?redirect=1", b.origin, 502, "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(tc.method, b.origin+tc.path, nil)
			r.Header.Set("Origin", tc.origin)
			r.Header.Set(authKeyHeader, "client-provided")
			r.Header.Set("Cookie", "frontend=secret")
			r.Header.Set("Authorization", "client-provided")
			if strings.HasPrefix(tc.path, "/trial/ws") {
				r.Header.Set("Connection", "Upgrade")
				r.Header.Set("Upgrade", "websocket")
			}
			w := httptest.NewRecorder()
			b.ServeHTTP(w, r)
			if w.Code != tc.status || !strings.HasPrefix(w.Body.String(), tc.body) || !strings.HasPrefix(w.Header().Get("Content-Type"), tc.contentType) {
				t.Fatalf("status=%d content-type=%q body=%q", w.Code, w.Header().Get("Content-Type"), w.Body.String())
			}
			if w.Header().Get("Set-Cookie") != "" || w.Header().Get("Location") != "" || strings.Contains(w.Body.String(), "backend-secret") {
				t.Fatal("backend response exposed a cookie, a redirect, or the key")
			}
		})
	}
}

func TestProfileRefusesExistingUnmarkedData(t *testing.T) {
	profile := t.TempDir()
	if err := os.WriteFile(filepath.Join(profile, "settings.json"), []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := prepareProfile(profile); err == nil {
		t.Fatal("accepted a nonempty profile without a marker")
	}
	if _, err := os.Stat(filepath.Join(profile, profileMarker)); !os.IsNotExist(err) {
		t.Fatalf("refused profile was modified: %v", err)
	}
}

func testBackendPaths(t *testing.T) (dist, bin, profile string) {
	t.Helper()
	dist = os.Getenv("ZETA_MYGO_TEST_DIST")
	if dist == "" {
		t.Skip("set ZETA_MYGO_TEST_DIST to exercise real wavesrv")
	}
	var err error
	dist, err = filepath.Abs(dist)
	if err != nil {
		t.Fatal(err)
	}
	bin, err = wavesrvPath(dist)
	if err != nil {
		t.Fatal(err)
	}
	// A short name avoids the Unix-socket limit on developer machines with deep worktrees.
	tmp, err := os.MkdirTemp(os.Getenv("ZETA_MYGO_TEST_TMPDIR"), "mg-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(tmp) })
	profile, err = prepareProfile(tmp)
	if err != nil {
		t.Fatal(err)
	}
	return dist, bin, profile
}

func TestBackendReopensSameTab(t *testing.T) {
	dist, bin, profile := testBackendPaths(t)
	open := func() initOptions {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		b, err := startBackend(ctx, bin, dist, profile)
		if err != nil {
			t.Fatal(err)
		}
		defer b.close()
		view, err := b.initialView(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return view
	}
	first := open()
	if reopened := open(); reopened != first {
		t.Fatalf("reopened workspace %+v, want %+v", reopened, first)
	}
}
