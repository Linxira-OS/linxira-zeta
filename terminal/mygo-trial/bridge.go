// SPDX-License-Identifier: Apache-2.0

package main

import (
	"crypto/subtle"
	"io/fs"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"path"
	"strconv"
	"strings"
)

const authKeyHeader = "X-AuthKey"

type bridge struct {
	host, origin, prefix string
	assets               http.Handler
	web, ws              http.Handler
}

func newBridge(host, capability string, files fs.FS, backend *backend) *bridge {
	return &bridge{
		host: host, origin: "http://" + host, prefix: "/" + capability,
		assets: http.FileServerFS(files),
		web:    backendProxy(backend.web, backend.key),
		ws:     backendProxy(backend.ws, backend.key),
	}
}

func loopbackURL(endpoint string) (*url.URL, error) {
	host, port, err := net.SplitHostPort(endpoint)
	n, portErr := strconv.ParseUint(port, 10, 16)
	if err != nil || host != "127.0.0.1" || portErr != nil || n == 0 {
		return nil, &url.Error{Op: "parse loopback endpoint", URL: endpoint, Err: net.InvalidAddrError(endpoint)}
	}
	return &url.URL{Scheme: "http", Host: endpoint}, nil
}

func backendProxy(target *url.URL, key string) *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Transport: &http.Transport{Proxy: nil, DialContext: (&net.Dialer{}).DialContext},
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(target)
			r.Out.Header.Del("Cookie")
			r.Out.Header.Del("Authorization")
			r.Out.Header.Del("Referer")
			r.Out.Header.Set(authKeyHeader, key)
		},
		ModifyResponse: func(r *http.Response) error {
			r.Header.Del("Set-Cookie")
			r.Header.Del("Access-Control-Allow-Origin")
			r.Header.Del("Access-Control-Allow-Credentials")
			if r.StatusCode >= 300 && r.StatusCode < 400 {
				return http.ErrNotSupported
			}
			return nil
		},
	}
}

func (b *bridge) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if r.Host != b.host || r.URL.RawPath != "" || len(p) <= len(b.prefix) || p[len(b.prefix)] != '/' ||
		subtle.ConstantTimeCompare([]byte(p[:len(b.prefix)]), []byte(b.prefix)) != 1 {
		http.NotFound(w, r)
		return
	}
	p = p[len(b.prefix):]
	if p != "/" && (!fs.ValidPath(p[1:]) || strings.Contains(p, `\`)) {
		http.NotFound(w, r)
		return
	}
	origin := r.Header.Get("Origin")
	if origin != "" && origin != b.origin {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")

	switch p {
	case "/wave/service":
		if r.Method == http.MethodPost && origin == b.origin {
			b.forward(b.web, w, r, p)
			return
		}
	case "/wave/file":
		// These are byte streams consumed by PTY and ACP renderers, not documents.
		name := r.URL.Query().Get("name")
		if r.Method == http.MethodGet && (origin == b.origin || r.Header.Get("Sec-Fetch-Site") == "same-origin" ||
			strings.HasPrefix(r.Referer(), b.origin+b.prefix+"/")) &&
			(name == "term" || name == "cache:term:full" || name == "agent") {
			w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
			b.forward(b.web, w, r, p)
			return
		}
	case "/ws":
		if r.Method == http.MethodGet && origin == b.origin && strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			b.forward(b.ws, w, r, p)
			return
		}
	default:
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			break
		}
		// Only the build entry point may create a same-origin document.
		if p != "/" {
			switch path.Ext(p) {
			case ".js", ".mjs":
				w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			case ".css":
				w.Header().Set("Content-Type", "text/css; charset=utf-8")
			case ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".woff", ".woff2", ".ttf", ".wasm", ".json", ".map", ".mp3", ".wav", ".avif":
			default:
				http.NotFound(w, r)
				return
			}
		}
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' ws://"+b.host+"; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
		b.forward(b.assets, w, r, p)
		return
	}
	http.Error(w, "request not allowed", http.StatusForbidden)
}

func (b *bridge) forward(handler http.Handler, w http.ResponseWriter, r *http.Request, p string) {
	req := r.WithContext(r.Context())
	uri := *r.URL
	uri.Path = p
	req.URL = &uri
	handler.ServeHTTP(w, req)
}
