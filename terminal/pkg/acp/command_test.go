// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestResolveScriptCommandReadsNpmLauncher(t *testing.T) {
	if runtime.GOOS == "windows" && os.Getenv("PATH") == "" {
		t.Skip("needs a launcher runtime on PATH")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "node_modules", "@linxiraos", "zeta", "dist", "cli.js")
	if err := os.MkdirAll(filepath.Dir(script), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(script, []byte("// fixture\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	shim := filepath.Join(dir, "zetacode.cmd")
	if err := os.WriteFile(shim, []byte("@ECHO off\r\n\"%_prog%\" \"%dp0%\\node_modules\\@linxiraos\\zeta\\dist\\cli.js\" %*\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	command, args, err := ResolveScriptCommand(shim)
	if err != nil {
		t.Fatalf("ResolveScriptCommand: %v", err)
	}
	if !strings.Contains(command, "bun") && !strings.Contains(command, "node") {
		t.Fatalf("unexpected runtime %q", command)
	}
	want := filepath.Join(dir, "node_modules", "@linxiraos", "zeta", "dist", "cli.js")
	if len(args) != 2 || args[0] != want || args[1] != "acp" {
		t.Fatalf("args = %#v, want [%q acp]", args, want)
	}
}

func TestResolveScriptCommandRejectsForeignShim(t *testing.T) {
	dir := t.TempDir()
	shim := filepath.Join(dir, "zetacode.cmd")
	if err := os.WriteFile(shim, []byte("@echo off\r\ncustom %*\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ResolveScriptCommand(shim); err == nil {
		t.Fatal("expected a foreign shim to be rejected")
	}
}
