// SPDX-License-Identifier: Apache-2.0

package shellintegration

import (
	"os"
	"strings"
	"testing"
)

// readScript loads a sibling shell integration template.
func readScript(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(name)
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	return string(data)
}

// TestShellIntegrationEmitsOSC7 verifies every supported shell integration
// emits OSC 7 working-directory reports in the format the native terminal
// parser consumes, including cross-platform path normalization for MSYS/Git
// Bash and PowerShell.
func TestShellIntegrationEmitsOSC7(t *testing.T) {
	cases := []struct {
		file string
		want []string
	}{
		{
			file: "nu_config.nu",
			want: []string{
				"shell_integration.osc7 true",
				"nu --config",
			},
		},
		{
			file: "bash_bashrc.sh",
			want: []string{
				"_waveterm_si_osc7_path",
				"cygpath -m",
				"[A-Za-z]:*",
				`printf '\033]7;file://localhost%s\007'`,
			},
		},
		{
			file: "zsh_zshrc.sh",
			want: []string{
				"_waveterm_si_osc7_path",
				"cygpath -m",
				"[A-Za-z]:*",
				`printf '\033]7;file://localhost%s\007'`,
				"add-zsh-hook chpwd",
			},
		},
		{
			file: "fish_wavefish.sh",
			want: []string{
				"_waveterm_si_osc7_path",
				"cygpath -m",
				"string escape --style=url",
				"'%2F'",
				`printf '\033]7;file://localhost%s\007'`,
				"--on-variable PWD",
			},
		},
		{
			file: "pwsh_wavepwsh.sh",
			want: []string{
				"_waveterm_si_osc7_url",
				`-replace '\\', '/'`,
				"EscapeDataString",
				"file://localhost",
				"file://$($parts[0])/$encodedShare",
				"`e]7;$url`a",
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.file, func(t *testing.T) {
			body := readScript(t, tc.file)
			for _, want := range tc.want {
				if !strings.Contains(body, want) {
					t.Errorf("%s is missing %q", tc.file, want)
				}
			}
		})
	}
}
