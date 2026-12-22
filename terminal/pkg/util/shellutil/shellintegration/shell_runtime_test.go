// SPDX-License-Identifier: Apache-2.0

package shellintegration

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func testShellPath(t *testing.T, names ...string) string {
	t.Helper()
	for _, name := range names {
		if filepath.IsAbs(name) {
			if _, err := os.Stat(name); err == nil {
				return name
			}
			continue
		}
		if path, err := exec.LookPath(name); err == nil {
			return path
		}
	}
	return ""
}

func testWsh(t *testing.T, dir string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "wsh"), []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "wsh.cmd"), []byte("@echo off\r\nexit /b 0\r\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestBashIntegrationEmitsCwdWithSpaces(t *testing.T) {
	bash := testShellPath(t,
		`E:\Program Files\Git\bin\bash.exe`,
		`C:\Program Files\Git\bin\bash.exe`,
	)
	if bash == "" {
		if runtime.GOOS == "windows" {
			t.Skip("Git Bash not installed; system32 bash is WSL and does not use the MSYS path contract")
		}
		bash = testShellPath(t, "bash")
	}
	if bash == "" {
		t.Skip("bash not installed")
	}
	dir := t.TempDir()
	testWsh(t, dir)
	target := filepath.Join(dir, "dir with space")
	if err := os.MkdirAll(target, 0o700); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile("bash_bashrc.sh")
	if err != nil {
		t.Fatal(err)
	}
	script := strings.ReplaceAll(string(body), "{{.WSHBINDIR}}", dir)
	preexec, err := os.ReadFile("bash_preexec.sh")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "bash_preexec.sh"), preexec, 0o600); err != nil {
		t.Fatal(err)
	}
	scriptPath := filepath.Join(dir, "bashrc")
	if err := os.WriteFile(scriptPath, []byte(script), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(bash, "--noprofile", "--norc", "-c",
		`source "$TEST_SCRIPT"; cd "$TEST_TARGET"; _waveterm_si_osc7`)
	cmd.Env = append(os.Environ(),
		"HOME="+dir,
		"TEST_SCRIPT="+scriptPath,
		"TEST_TARGET="+target,
		"WAVETERM_SWAPTOKEN=test",
		"PATH="+dir+string(os.PathListSeparator)+os.Getenv("PATH"),
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("bash integration failed: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "]7;file://localhost/") {
		t.Fatalf("bash integration did not emit OSC 7: %q", string(out))
	}
}

func TestPwshIntegrationEmitsCwd(t *testing.T) {
	pwsh := testShellPath(t, "pwsh")
	if pwsh == "" {
		t.Skip("pwsh 7+ not installed")
	}
	dir := t.TempDir()
	testWsh(t, dir)
	target := filepath.Join(dir, "dir with space")
	if err := os.MkdirAll(target, 0o700); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile("pwsh_wavepwsh.sh")
	if err != nil {
		t.Fatal(err)
	}
	script := strings.ReplaceAll(string(body), "{{.WSHBINDIR_PWSH}}", dir)
	script = strings.ReplaceAll(script, "{{.PATHSEP}}", string(os.PathListSeparator))
	scriptPath := filepath.Join(dir, "wavepwsh.ps1")
	if err := os.WriteFile(scriptPath, []byte(script), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(pwsh, "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath)
	cmd.Dir = target
	cmd.Env = append(os.Environ(),
		"WAVETERM_SWAPTOKEN=test",
		"PATH="+dir+string(os.PathListSeparator)+os.Getenv("PATH"),
	)
	// Call the integration function at the end of the generated script by
	// appending a wrapper script; -File cannot take a command after the file.
	wrapper := filepath.Join(dir, "run.ps1")
	if err := os.WriteFile(wrapper, []byte(". '"+strings.ReplaceAll(scriptPath, "'", "''")+"'\n_waveterm_si_osc7\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd = exec.Command(pwsh, "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", wrapper)
	cmd.Dir = target
	cmd.Env = append(os.Environ(),
		"WAVETERM_SWAPTOKEN=test",
		"PATH="+dir+string(os.PathListSeparator)+os.Getenv("PATH"),
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("pwsh integration failed: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "]7;file://localhost/") {
		t.Fatalf("pwsh integration did not emit OSC 7: %q", string(out))
	}
}
