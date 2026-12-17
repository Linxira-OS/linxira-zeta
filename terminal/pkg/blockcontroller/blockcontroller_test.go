// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package blockcontroller

import (
	"reflect"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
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

func TestCreateCmdStrAndOptsDirectArgv(t *testing.T) {
	meta := waveobj.MetaMapType{
		waveobj.MetaKey_Cmd:      "zetacode",
		waveobj.MetaKey_CmdShell: false,
		waveobj.MetaKey_CmdArgs:  []any{"--standalone", "a b"},
	}
	_, opts, err := createCmdStrAndOpts("test-block", meta, "local")
	if err != nil {
		t.Fatalf("createCmdStrAndOpts: %v", err)
	}
	want := []string{"zetacode", "--standalone", "a b"}
	if !reflect.DeepEqual(opts.Argv, want) {
		t.Fatalf("Argv = %#v, want %#v", opts.Argv, want)
	}
}

func TestCreateCmdStrAndOptsShellHasNoArgv(t *testing.T) {
	meta := waveobj.MetaMapType{
		waveobj.MetaKey_Cmd:      "echo hi",
		waveobj.MetaKey_CmdShell: true,
	}
	_, opts, err := createCmdStrAndOpts("test-block", meta, "local")
	if err != nil {
		t.Fatalf("createCmdStrAndOpts: %v", err)
	}
	if len(opts.Argv) != 0 {
		t.Fatalf("Argv = %#v, want empty for shell command", opts.Argv)
	}
}

func TestSwapTokenEnvRendererContract(t *testing.T) {
	cases := []struct {
		name          string
		renderer      string
		wantNative    string
		wantMarker    string
		wantTspEnable string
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
			if got := env["TSP_ENABLE"]; got != tc.wantTspEnable {
				t.Errorf("TSP_ENABLE = %q, want %q", got, tc.wantTspEnable)
			}
			if got := env["TERM_PROGRAM"]; got != "zetaterm" {
				t.Errorf("TERM_PROGRAM = %q, want zetaterm", got)
			}
		})
	}
}
