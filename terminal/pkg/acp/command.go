// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

const npmZetaCliMarker = "node_modules/@linxiraos/zeta/dist/cli.js"

// ResolveScriptCommand turns an npm-generated zetacode launcher into the native
// runtime plus the bundled CLI path, so the ACP client can still spawn without
// a shell. npm writes .cmd/.ps1 scripts on Windows and a shell script on POSIX;
// the package payload is the same dist/cli.js in both cases.
func ResolveScriptCommand(launcher string) (string, []string, error) {
	data, err := os.ReadFile(launcher)
	if err != nil {
		return "", nil, err
	}
	text := strings.ReplaceAll(string(data), "\\", "/")
	start := strings.Index(text, npmZetaCliMarker)
	if start < 0 {
		return "", nil, fmt.Errorf("%q does not point at %s", launcher, npmZetaCliMarker)
	}
	end := start + len(npmZetaCliMarker)
	for end < len(text) {
		switch text[end] {
		case '"', '\'', ' ', '\t', '\r', '\n':
			goto done
		}
		end++
	}
done:
	script := filepath.Join(filepath.Dir(launcher), filepath.FromSlash(text[start:end]))
	if info, err := os.Stat(script); err != nil || info.IsDir() {
		if err == nil {
			err = fmt.Errorf("is a directory")
		}
		return "", nil, fmt.Errorf("resolved %s: %w", script, err)
	}
	for _, runtime := range []string{"bun", "node"} {
		if path, err := exec.LookPath(runtime); err == nil {
			return path, []string{script, "acp"}, nil
		}
	}
	return "", nil, fmt.Errorf("%s needs bun or node on PATH to run %s", launcher, script)
}
