// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package blockcontroller

import (
	"testing"

	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
)

func TestSwapTokenEnvMatchesWaveshellEnv(t *testing.T) {
	tokenEnv := makeSwapTokenEnv(shellutil.AgentRenderer())
	wshEnv := shellutil.WaveshellLocalEnvVars(shellutil.DefaultTermType)
	for key, want := range tokenEnv {
		if got, ok := wshEnv[key]; !ok || got != want {
			t.Errorf("swap token env %s=%q, WaveshellLocalEnvVars has %q (present=%v)", key, want, got, ok)
		}
	}
	if got, ok := tokenEnv["TERM"]; ok {
		t.Errorf("swap token must not set TERM, got %q", got)
	}
}

func TestSwapTokenEnvRendererContract(t *testing.T) {
	cases := []struct {
		name        string
		renderer    string
		wantNative  string
		wantMarker  string
		wantTernTsp string
	}{
		{"agent:renderer unset", "", "0", shellutil.AgentRendererTui, "0"},
		{"agent:renderer tui", shellutil.AgentRendererTui, "0", shellutil.AgentRendererTui, "0"},
		{"agent:renderer tsp", shellutil.AgentRendererTsp, "1", shellutil.AgentRendererTsp, "1"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := makeSwapTokenEnv(tc.renderer)
			if got := env["PI_TUI_NATIVE"]; got != tc.wantNative {
				t.Errorf("PI_TUI_NATIVE = %q, want %q", got, tc.wantNative)
			}
			if got := env["ZETA_AGENT_RENDERER"]; got != tc.wantMarker {
				t.Errorf("ZETA_AGENT_RENDERER = %q, want %q", got, tc.wantMarker)
			}
			if got := env["TERN_TSP"]; got != tc.wantTernTsp {
				t.Errorf("TERN_TSP = %q, want %q", got, tc.wantTernTsp)
			}
			if got := env["TERM_PROGRAM"]; got != "tern" {
				t.Errorf("TERM_PROGRAM = %q, want tern", got)
			}
		})
	}
}
