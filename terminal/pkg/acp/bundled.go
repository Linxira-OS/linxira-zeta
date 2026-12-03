// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"os"
	"path/filepath"
	"strings"
)

// BundledZetcode returns the native CLI shipped with the Terminal application.
// A product package carries the matching CLI in resources/ (or next to the app),
// so installed users never need an npm launcher or a PATH entry. An explicit
// ZETACODE_PATH still wins at the call sites.
func BundledZetcode() (string, bool) {
	exe, err := os.Executable()
	if err != nil {
		return "", false
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	dir := filepath.Dir(exe)
	names := []string{"zetacode", "zetacode.exe"}
	dirs := []string{
		filepath.Join(dir, "resources"),
		dir,
		filepath.Join(dir, "cli"),
		filepath.Join(filepath.Dir(dir), "zetacode"),
	}
	for _, candidateDir := range dirs {
		for _, name := range names {
			path := filepath.Join(candidateDir, name)
			info, err := os.Stat(path)
			if err != nil || info.IsDir() {
				continue
			}
			switch strings.ToLower(filepath.Ext(path)) {
			case ".cmd", ".bat", ".ps1":
				continue
			}
			return path, true
		}
	}
	return "", false
}
