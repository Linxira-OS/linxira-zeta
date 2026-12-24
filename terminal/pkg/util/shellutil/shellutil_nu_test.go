// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellutil

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
)

func TestResolveLocalShellPath(t *testing.T) {
	tests := []struct {
		name             string
		nuPath           string
		loginShellPath   string
		defaultShellPath string
		want             string
	}{
		{name: "nushell wins", nuPath: "/usr/bin/nu", loginShellPath: "/usr/bin/fish", defaultShellPath: "/bin/bash", want: "/usr/bin/nu"},
		{name: "login shell fallback", loginShellPath: "/usr/bin/fish", defaultShellPath: "/bin/bash", want: "/usr/bin/fish"},
		{name: "default fallback", defaultShellPath: "/bin/bash", want: "/bin/bash"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := resolveLocalShellPath(tt.nuPath, tt.loginShellPath, tt.defaultShellPath)
			if got != tt.want {
				t.Fatalf("resolveLocalShellPath() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGetShellTypeFromShellPathNushell(t *testing.T) {
	for _, path := range []string{"nu", "nu.exe", filepath.Join("usr", "bin", "nu"), filepath.Join("tools", "nushell", "NU.EXE")} {
		if got := GetShellTypeFromShellPath(path); got != ShellType_nushell {
			t.Errorf("GetShellTypeFromShellPath(%q) = %q, want %q", path, got, ShellType_nushell)
		}
	}
}

func TestHardQuoteNu(t *testing.T) {
	tests := []struct {
		input string
		want  string
	}{
		{"", `""`},
		{"simple", `"simple"`},
		{"true", `"true"`},
		{`a"b`, `"a\"b"`},
		{`C:\Users\Zeta`, `"C:\\Users\\Zeta"`},
		{"line1\nline2", `"line1\nline2"`},
		{"$HOME", `"\$HOME"`},
		{"\x1b", `"\u{1b}"`},
	}
	for _, tt := range tests {
		if got := HardQuoteNu(tt.input); got != tt.want {
			t.Errorf("HardQuoteNu(%q) = %s, want %s", tt.input, got, tt.want)
		}
	}
}

func TestEncodeEnvVarsForNushell(t *testing.T) {
	out, err := EncodeEnvVarsForShell(ShellType_nushell, map[string]string{
		"ZETA_B": "2",
		"ZETA_A": `a b"c\d`,
		"ZETA_C": "$HOME",
	})
	if err != nil {
		t.Fatalf("EncodeEnvVarsForShell() error = %v", err)
	}
	want := "$env.ZETA_A = \"a b\\\"c\\\\d\"\n$env.ZETA_B = \"2\"\n$env.ZETA_C = \"\\$HOME\"\n"
	if out != want {
		t.Fatalf("EncodeEnvVarsForShell() = %q, want %q", out, want)
	}
}

func TestEncodeEnvVarsForNushellRejectsInvalidName(t *testing.T) {
	if _, err := EncodeEnvVarsForShell(ShellType_nushell, map[string]string{"BAD-NAME": "x"}); err == nil {
		t.Fatal("EncodeEnvVarsForShell() expected an error for an invalid env var name")
	}
}

func TestEnsureNuUserConfig(t *testing.T) {
	nuDir := t.TempDir()
	userConfig := filepath.Join(t.TempDir(), "config.nu")
	if got, err := ensureNuUserConfig(nuDir, userConfig); err != nil || got != userConfig {
		t.Fatalf("ensureNuUserConfig() = %q, %v; want %q", got, err, userConfig)
	}
	fallback, err := ensureNuUserConfig(nuDir, "")
	if err != nil {
		t.Fatalf("ensureNuUserConfig() fallback error = %v", err)
	}
	wantFallback := filepath.Join(nuDir, "empty_user_config.nu")
	if fallback != wantFallback {
		t.Fatalf("ensureNuUserConfig() fallback = %q, want %q", fallback, wantFallback)
	}
	info, err := os.Stat(fallback)
	if err != nil {
		t.Fatalf("fallback config does not exist: %v", err)
	}
	if info.Size() != 0 {
		t.Fatalf("fallback config size = %d, want 0", info.Size())
	}
}

func TestNuStartupConfigRendering(t *testing.T) {
	configFile := filepath.Join(t.TempDir(), "config.nu")
	userConfig := `"C:\\Users\\Zeta User\\AppData\\Roaming\\nushell\\config.nu"`
	params := map[string]string{
		"WSHBINDIR_NU": `"C:\\Zeta\\bin"`,
		"NUUSERCONFIG": userConfig,
	}
	if err := utilfn.WriteTemplateToFile(configFile, NuStartup_Config, params); err != nil {
		t.Fatalf("WriteTemplateToFile() error = %v", err)
	}
	data, err := os.ReadFile(configFile)
	if err != nil {
		t.Fatalf("ReadFile() error = %v", err)
	}
	contents := string(data)
	for _, want := range []string{
		`let zeta_wshbindir = "C:\\Zeta\\bin"`,
		"source " + userConfig,
		`shell: "nushell"`,
		"shell_integration.osc7",
		"shell_integration.osc133",
		"shell_integration.osc9_9 false",
		"16162;M",
		"16162;D",
		"16162;A",
		"16162;C",
		"pre_prompt",
		"pre_execution",
	} {
		if !strings.Contains(contents, want) {
			t.Errorf("generated Nu config is missing %q", want)
		}
	}
	if strings.Contains(contents, "{{") {
		t.Error("generated Nu config contains an unrendered template expression")
	}
}

func TestNuStartupConfigParses(t *testing.T) {
	nuPath, err := exec.LookPath("nu")
	if err != nil {
		t.Skip("nu is not installed")
	}
	version, err := getShellVersion(nuPath, ShellType_nushell)
	if err != nil {
		t.Skipf("unable to determine Nu version: %v", err)
	}
	major, minor := parseMajorMinor(t, version)
	if major == 0 && minor < 100 {
		t.Skipf("Nu %s is older than the supported 0.100.0", version)
	}

	configFile := filepath.Join(t.TempDir(), "config.nu")
	userConfigFile := filepath.Join(t.TempDir(), "user_config.nu")
	if err := os.WriteFile(userConfigFile, []byte{}, 0644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	params := map[string]string{
		"WSHBINDIR_NU": `""`,
		"NUUSERCONFIG": HardQuoteNu(userConfigFile),
	}
	if err := utilfn.WriteTemplateToFile(configFile, NuStartup_Config, params); err != nil {
		t.Fatalf("WriteTemplateToFile() error = %v", err)
	}
	configHome := t.TempDir()
	if err := os.MkdirAll(filepath.Join(configHome, "nushell"), 0755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	cmd := exec.Command(nuPath, "--config", configFile, "-c",
		`print ($env.config.hooks.pre_prompt | length); print ($env.ZETA_NU_SI_FIRST_PROMPT? | default false)`)
	cmd.Env = append(os.Environ(), "XDG_CONFIG_HOME="+configHome, "APPDATA="+configHome)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("nu failed to parse generated config: %v\n%s", err, out)
	}
	outLines := strings.Split(strings.TrimSpace(string(out)), "\n")
	if len(outLines) < 2 {
		t.Fatalf("unexpected Nu integration output: %q", out)
	}
	lastTwo := outLines[len(outLines)-2:]
	if lastTwo[0] != "1" || lastTwo[1] != "true" {
		t.Fatalf("unexpected Nu integration output: %q", out)
	}
}

func TestDetectNushellVersion(t *testing.T) {
	nuPath, err := exec.LookPath("nu")
	if err != nil {
		t.Skip("nu is not installed")
	}
	shellType, version, err := DetectShellTypeAndVersionFromPath(nuPath)
	if err != nil {
		t.Fatalf("DetectShellTypeAndVersionFromPath() error = %v", err)
	}
	if shellType != ShellType_nushell {
		t.Fatalf("shell type = %q, want %q", shellType, ShellType_nushell)
	}
	if !regexp.MustCompile(`^\d+\.\d+\.\d+$`).MatchString(version) {
		t.Fatalf("unexpected Nu version %q", version)
	}
}

func parseMajorMinor(t *testing.T, version string) (int, int) {
	t.Helper()
	parts := strings.Split(version, ".")
	if len(parts) < 2 {
		t.Fatalf("invalid version %q", version)
	}
	major, err := strconv.Atoi(parts[0])
	if err != nil {
		t.Fatalf("invalid major version %q", version)
	}
	minor, err := strconv.Atoi(parts[1])
	if err != nil {
		t.Fatalf("invalid minor version %q", version)
	}
	return major, minor
}

func TestGetShellTypeFromShellPathCommonShells(t *testing.T) {
	cases := map[string]string{
		"bash":                              ShellType_bash,
		"bash.exe":                          ShellType_bash,
		`E:\Program Files\Git\bin\bash.exe`: ShellType_bash,
		"zsh":                               ShellType_zsh,
		"zsh.exe":                           ShellType_zsh,
		"fish":                              ShellType_fish,
		"fish.exe":                          ShellType_fish,
		"pwsh":                              ShellType_pwsh,
		"pwsh.exe":                          ShellType_pwsh,
	}
	for path, want := range cases {
		if got := GetShellTypeFromShellPath(path); got != want {
			t.Errorf("GetShellTypeFromShellPath(%q) = %q, want %q", path, got, want)
		}
	}
}
