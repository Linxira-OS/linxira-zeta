// SPDX-License-Identifier: Apache-2.0

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

const defaultCDPPort = 43155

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

// nativeCDPConfig decides the WebView2 browser arguments and whether the
// native terminal host can advertise an internal CDP endpoint to shell
// guests. Linux WebKitGTK has no CDP; Windows WebView2 gets a deterministic
// port unless the user already supplied one. An explicit port 0 is kept but
// the endpoint stays unadvertised because the actual port is ephemeral.
func nativeCDPConfig(goos, currentArgs string) (args, endpoint string) {
	trimmed := strings.TrimSpace(currentArgs)
	if goos != "windows" {
		return trimmed, ""
	}
	if port, ok := parseRemoteDebuggingPort(trimmed); ok {
		if port <= 0 {
			return trimmed, ""
		}
		return trimmed, fmt.Sprintf("http://127.0.0.1:%d", port)
	}
	if trimmed == "" {
		return fmt.Sprintf("--remote-debugging-port=%d", defaultCDPPort),
			fmt.Sprintf("http://127.0.0.1:%d", defaultCDPPort)
	}
	return trimmed + fmt.Sprintf(" --remote-debugging-port=%d", defaultCDPPort),
		fmt.Sprintf("http://127.0.0.1:%d", defaultCDPPort)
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
