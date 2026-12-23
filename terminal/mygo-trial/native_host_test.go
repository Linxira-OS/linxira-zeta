// SPDX-License-Identifier: Apache-2.0

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func TestHostPrefsDefaultAndRoundTrip(t *testing.T) {
	dir := t.TempDir()
	if !loadHostPrefs(dir) {
		t.Fatal("close-to-tray should default on")
	}
	if !loadHostPrefs("") {
		t.Fatal("empty storage dir should default close-to-tray on")
	}
	if err := writeHostPrefs(dir, false); err != nil {
		t.Fatalf("writeHostPrefs: %v", err)
	}
	if loadHostPrefs(dir) {
		t.Fatal("saved close-to-tray=false did not persist")
	}
	if err := os.WriteFile(filepath.Join(dir, "native-host.json"), []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !loadHostPrefs(dir) {
		t.Fatal("corrupt prefs should fall back to close-to-tray on")
	}
}

func TestFindBundledZetacodePrefersSiblingCLI(t *testing.T) {
	dir := t.TempDir()
	host := filepath.Join(dir, "zeta-terminal")
	if got := findBundledZetacode(host); got != "" {
		t.Fatalf("found missing CLI: %q", got)
	}
	cli := filepath.Join(dir, "zetacode")
	if err := os.WriteFile(cli, []byte("#!/bin/sh\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	if got := findBundledZetacode(host); got != cli {
		t.Fatalf("findBundledZetacode = %q, want %q", got, cli)
	}
	if got := findBundledZetacode(""); got != "" {
		t.Fatalf("empty host path returned %q", got)
	}
}

func TestHostSetCloseToTrayPersistsAndSyncsLocale(t *testing.T) {
	dir := t.TempDir()
	host := newNativeHost(nil, dir, t.TempDir(), "")
	if !host.closeToTrayEnabled() {
		t.Fatal("new host should close to tray by default")
	}
	if err := host.setCloseToTray(false); err != nil {
		t.Fatalf("setCloseToTray: %v", err)
	}
	if host.closeToTrayEnabled() || loadHostPrefs(dir) {
		t.Fatal("close-to-tray false was not applied/persisted")
	}
	host.setLocale(i18n.LocaleChinese)
	if host.currentLocale() != i18n.LocaleChinese {
		t.Fatalf("locale = %q", host.currentLocale())
	}
	if got := host.t(i18n.TrayOpen); got == "" {
		t.Fatal("empty tray label")
	}
}

func TestHostBackendControlHooksAndServeLabels(t *testing.T) {
	host := newNativeHost(nil, t.TempDir(), t.TempDir(), "")
	for _, key := range []i18n.Key{
		i18n.TrayServeRefresh,
		i18n.TrayServeRestart,
		i18n.TrayServeStop,
		i18n.DialogCloseRunningTitle,
		i18n.DialogCloseRunningBody,
		i18n.DialogCloseAndHide,
		i18n.DialogKeepOpen,
	} {
		if got := host.t(key); got == "" {
			t.Fatalf("empty i18n label for %q", key)
		}
	}
	done := make(chan string, 1)
	host.SetBackendControl(
		func() error { done <- "refresh"; return nil },
		func() error { done <- "restart"; return nil },
		func() error { done <- "stop"; return nil },
	)
	host.mu.Lock()
	actions := []func() error{host.backendRefresh, host.backendRestart, host.backendStop}
	host.mu.Unlock()
	for _, action := range actions {
		host.backendAction(action)
		<-done
	}
}
