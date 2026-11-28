// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
package shellutil

import "testing"

func TestWaveshellLocalEnvVarsAdvertisesTsp(t *testing.T) {
	env := WaveshellLocalEnvVars(DefaultTermType)
	if env["ZETA_TSP"] != "1" {
		t.Fatalf("ZETA_TSP = %q, want 1", env["ZETA_TSP"])
	}
	// The host keeps its own identity: it is not a Tern pane.
	if env["TERM_PROGRAM"] != "waveterm" {
		t.Fatalf("TERM_PROGRAM = %q, want waveterm", env["TERM_PROGRAM"])
	}
	if env["TERM"] != DefaultTermType {
		t.Fatalf("TERM = %q, want %q", env["TERM"], DefaultTermType)
	}
}
