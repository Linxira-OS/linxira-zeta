// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellutil

import (
	"os"
	"testing"
)

func unsetCDPEnv(t *testing.T) {
	t.Helper()
	old, ok := os.LookupEnv("ZETA_TERMINAL_CDP_URL")
	if err := os.Unsetenv("ZETA_TERMINAL_CDP_URL"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if ok {
			_ = os.Setenv("ZETA_TERMINAL_CDP_URL", old)
		} else {
			_ = os.Unsetenv("ZETA_TERMINAL_CDP_URL")
		}
	})
}

func TestTerminalEnvVarsRendererContract(t *testing.T) {
	unsetCDPEnv(t)
	cases := []struct {
		name          string
		renderer      string
		wantNative    string
		wantMarker    string
		wantTspEnable string
	}{
		{"agent:renderer unset", "", "0", AgentRendererTui, "0"},
		{"agent:renderer tui", AgentRendererTui, "0", AgentRendererTui, "0"},
		{"agent:renderer tsp", AgentRendererTsp, "1", AgentRendererTsp, "1"},
		{"unknown renderer falls back to tui", "native", "0", AgentRendererTui, "0"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := TerminalEnvVars(DefaultTermType, tc.renderer)
			if got := env["TERM"]; got != DefaultTermType {
				t.Errorf("TERM = %q, want %q", got, DefaultTermType)
			}
			if got := env["TERM_PROGRAM"]; got != "zetaterm" {
				t.Errorf("TERM_PROGRAM = %q, want zetaterm", got)
			}
			if got := env["TERM_PROGRAM_VERSION"]; got == "" {
				t.Error("TERM_PROGRAM_VERSION is empty")
			}
			if got := env["ZETA_TERMINAL"]; got != "1" {
				t.Errorf("ZETA_TERMINAL = %q, want 1", got)
			}
			if got := env["ZETA_BROWSER_CDP_URL"]; got != "http://127.0.0.1:43155" {
				t.Errorf("ZETA_BROWSER_CDP_URL = %q", got)
			}
			if got := env["PI_TUI_NATIVE"]; got != tc.wantNative {
				t.Errorf("PI_TUI_NATIVE = %q, want %q", got, tc.wantNative)
			}
			if got := env["ZETA_AGENT_RENDERER"]; got != tc.wantMarker {
				t.Errorf("ZETA_AGENT_RENDERER = %q, want %q", got, tc.wantMarker)
			}
			if got := env["TSP_ENABLE"]; got != tc.wantTspEnable {
				t.Errorf("TSP_ENABLE = %q, want %q", got, tc.wantTspEnable)
			}
		})
	}
}

func TestTerminalEnvVarsCDPOverride(t *testing.T) {
	t.Run("empty suppresses internal endpoint", func(t *testing.T) {
		t.Setenv("ZETA_TERMINAL_CDP_URL", "")
		env := TerminalEnvVars(DefaultTermType, AgentRenderer())
		if value, ok := env["ZETA_BROWSER_CDP_URL"]; ok {
			t.Fatalf("ZETA_BROWSER_CDP_URL = %q, want omitted", value)
		}
	})
	t.Run("whitespace suppresses internal endpoint", func(t *testing.T) {
		t.Setenv("ZETA_TERMINAL_CDP_URL", "   ")
		env := TerminalEnvVars(DefaultTermType, AgentRenderer())
		if value, ok := env["ZETA_BROWSER_CDP_URL"]; ok {
			t.Fatalf("ZETA_BROWSER_CDP_URL = %q, want omitted", value)
		}
	})
	t.Run("explicit endpoint is trimmed", func(t *testing.T) {
		t.Setenv("ZETA_TERMINAL_CDP_URL", " http://127.0.0.1:9222 ")
		env := TerminalEnvVars(DefaultTermType, AgentRenderer())
		if value := env["ZETA_BROWSER_CDP_URL"]; value != "http://127.0.0.1:9222" {
			t.Fatalf("ZETA_BROWSER_CDP_URL = %q", value)
		}
	})
}

func TestTerminalEnvVarsLocalAndSSH(t *testing.T) {
	unsetCDPEnv(t)
	sharedKeys := []string{
		"TERM_PROGRAM",
		"TERM_PROGRAM_VERSION",
		"ZETA_TERMINAL",
		"ZETA_BROWSER_CDP_URL",
		"PI_TUI_NATIVE",
		"ZETA_AGENT_RENDERER",
		"TSP_ENABLE",
	}
	for _, renderer := range []string{"", AgentRendererTui, AgentRendererTsp} {
		name := renderer
		if name == "" {
			name = "unset"
		}
		t.Run(name, func(t *testing.T) {
			local := TerminalEnvVars(DefaultTermType, renderer)
			ssh := TerminalEnvVars("", renderer)
			if got := local["TERM"]; got != DefaultTermType {
				t.Errorf("local TERM = %q, want %q", got, DefaultTermType)
			}
			if got, ok := ssh["TERM"]; ok {
				t.Errorf("SSH env sets TERM=%q; the remote PTY owns TERM", got)
			}
			for _, key := range sharedKeys {
				if local[key] != ssh[key] {
					t.Errorf("%s differs: local %q, ssh %q", key, local[key], ssh[key])
				}
			}
		})
	}
}

func TestWaveshellLocalEnvVarsUsesTerminalEnvVars(t *testing.T) {
	unsetCDPEnv(t)
	env := WaveshellLocalEnvVars(DefaultTermType)
	base := TerminalEnvVars(DefaultTermType, AgentRenderer())
	for key, want := range base {
		if got := env[key]; got != want {
			t.Errorf("%s = %q, want %q", key, got, want)
		}
	}
	for _, key := range []string{"WAVETERM", "WAVETERM_VERSION", "WAVETERM_WSHBINDIR"} {
		if env[key] == "" {
			t.Errorf("%s is empty", key)
		}
	}
}
