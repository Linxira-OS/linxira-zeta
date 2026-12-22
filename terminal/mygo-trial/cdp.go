// SPDX-License-Identifier: Apache-2.0

package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

const (
	defaultCDPPort = 43155
	cdpPortEnv     = "ZETA_TERMINAL_CDP_PORT"
)

// parseRemoteDebuggingPort extracts a positive/zero --remote-debugging-port
// value from WebView2 browser arguments. It accepts both
// "--remote-debugging-port=9222" and "--remote-debugging-port 9222".
func parseRemoteDebuggingPort(args string) (int, bool) {
	fields := strings.Fields(args)
	for i := 0; i < len(fields); i++ {
		field := fields[i]
		raw := ""
		switch {
		case strings.HasPrefix(field, "--remote-debugging-port="):
			raw = strings.TrimPrefix(field, "--remote-debugging-port=")
		case field == "--remote-debugging-port" && i+1 < len(fields):
			raw = fields[i+1]
			i++
		default:
			continue
		}
		port, err := strconv.Atoi(raw)
		if err != nil {
			return 0, false
		}
		return port, true
	}
	return 0, false
}

func parseConfiguredCDPPort(raw string) (int, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, false
	}
	port, err := strconv.Atoi(raw)
	if err != nil || port < 0 || port > 65535 {
		return 0, false
	}
	return port, true
}

// cdpPortProbe verifies a loopback port before the host advertises it to
// shell guests. The production probe binds 127.0.0.1 to prove the port is
// free; tests inject a deterministic probe.
type cdpPortProbe interface {
	available(port int) bool
	allocate(preferred int) (int, bool)
}

type loopbackCDPPortProbe struct{}

func listenCDPLoopback(port int) (net.Listener, error) {
	return net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
}

func (loopbackCDPPortProbe) available(port int) bool {
	if port <= 0 || port > 65535 {
		return false
	}
	ln, err := listenCDPLoopback(port)
	if err != nil {
		return false
	}
	_ = ln.Close()
	return true
}

func (loopbackCDPPortProbe) allocate(preferred int) (int, bool) {
	if preferred > 0 && preferred <= 65535 {
		if ln, err := listenCDPLoopback(preferred); err == nil {
			addr, ok := ln.Addr().(*net.TCPAddr)
			_ = ln.Close()
			if ok && addr.Port > 0 {
				return addr.Port, true
			}
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, false
	}
	defer ln.Close()
	addr, ok := ln.Addr().(*net.TCPAddr)
	if !ok || addr.Port <= 0 {
		return 0, false
	}
	return addr.Port, true
}

func withRemoteDebuggingPort(args string, port int) string {
	flag := fmt.Sprintf("--remote-debugging-port=%d", port)
	if args == "" {
		return flag
	}
	return args + " " + flag
}

// nativeCDPConfig decides the WebView2 browser arguments and whether the
// native terminal host can advertise an internal CDP endpoint to shell
// guests. Linux WebKitGTK has no CDP. On Windows the port comes from an
// explicit browser argument, ZETA_TERMINAL_CDP_PORT, or the default; it is
// verified to be bindable before advertising, and a free loopback port is
// chosen when the preferred one is busy. An endpoint is never advertised when
// the port cannot be verified (explicit busy port, ephemeral port 0, or a
// failed probe).
func nativeCDPConfig(goos, currentArgs string) (args, endpoint string) {
	return nativeCDPConfigWith(goos, currentArgs, os.Getenv(cdpPortEnv), loopbackCDPPortProbe{})
}

func nativeCDPConfigWith(goos, currentArgs, envPort string, probe cdpPortProbe) (args, endpoint string) {
	trimmed := strings.TrimSpace(currentArgs)
	if goos != "windows" {
		return trimmed, ""
	}
	if port, ok := parseRemoteDebuggingPort(trimmed); ok {
		if port <= 0 || port > 65535 || probe == nil || !probe.available(port) {
			return trimmed, ""
		}
		return trimmed, fmt.Sprintf("http://127.0.0.1:%d", port)
	}
	preferred := defaultCDPPort
	if configured, ok := parseConfiguredCDPPort(envPort); ok {
		if configured == 0 {
			return withRemoteDebuggingPort(trimmed, 0), ""
		}
		preferred = configured
	}
	if probe == nil {
		return trimmed, ""
	}
	port, ok := probe.allocate(preferred)
	if !ok || port <= 0 || port > 65535 {
		return trimmed, ""
	}
	return withRemoteDebuggingPort(trimmed, port), fmt.Sprintf("http://127.0.0.1:%d", port)
}

// configureNativeCDP prepares the WebView2 environment and the internal
// endpoint contract consumed by wavesrv's TerminalEnvVars. It is called before
// the backend starts so every shell guest sees the same answer as the host.
func configureNativeCDP(profile string) (string, error) {
	if runtime.GOOS == "windows" {
		if err := os.Setenv("WEBVIEW2_USER_DATA_FOLDER", filepath.Join(profile, "webview")); err != nil {
			return "", err
		}
	}
	args, endpoint := nativeCDPConfig(runtime.GOOS, os.Getenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"))
	if args != "" {
		if err := os.Setenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", args); err != nil {
			return "", err
		}
	}
	if err := os.Setenv("ZETA_TERMINAL_CDP_URL", endpoint); err != nil {
		return "", err
	}
	return endpoint, nil
}
