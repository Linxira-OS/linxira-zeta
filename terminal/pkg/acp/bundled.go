// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"os"
	"path/filepath"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// BundledZetcode returns the native CLI shipped with the Terminal application.
// A product package carries the matching CLI in resources/ (or next to the app),
// so installed users never need an npm launcher or a PATH entry. An explicit
// ZETACODE_PATH still wins at the call sites; the MyGo trial's -cli flag
// exports exactly that variable for development launches.
func BundledZetcode() (string, bool) {
	return findBundledZetcode(wavebase.GetWaveAppResourcesPath(), os.Executable)
}

func findBundledZetcode(resources string, executable func() (string, error)) (string, bool) {
	if path, ok := zetaCodeInDir(resources); ok {
		return path, true
	}
	exe, err := executable()
	if err != nil {
		return "", false
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	dir := filepath.Dir(exe)
	for _, candidateDir := range [...]string{
		filepath.Join(dir, "resources"),
		dir,
		filepath.Join(dir, "cli"),
		filepath.Join(filepath.Dir(dir), "zetacode"),
	} {
		if path, ok := zetaCodeInDir(candidateDir); ok {
			return path, true
		}
	}
	return "", false
}

func zetaCodeInDir(dir string) (string, bool) {
	if !filepath.IsAbs(dir) {
		return "", false
	}
	for _, name := range [...]string{"zetacode", "zetacode.exe"} {
		path := filepath.Join(dir, name)
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path, true
		}
	}
	return "", false
}
