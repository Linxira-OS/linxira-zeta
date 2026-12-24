// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellexec

import (
	"testing"

	"golang.org/x/crypto/ssh"
)

func TestSessionWrapSetSizeMapsRowsToHeight(t *testing.T) {
	prev := sshWindowChange
	t.Cleanup(func() { sshWindowChange = prev })

	tests := []struct {
		name string
		rows int
		cols int
	}{
		{"default", 24, 80},
		{"wide", 40, 160},
		{"single-cell", 1, 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var gotHeight, gotWidth, calls int
			sshWindowChange = func(session *ssh.Session, height int, width int) error {
				calls++
				gotHeight, gotWidth = height, width
				return nil
			}
			sw := SessionWrap{}
			if err := sw.SetSize(tt.rows, tt.cols); err != nil {
				t.Fatalf("SetSize(%d, %d): %v", tt.rows, tt.cols, err)
			}
			if calls != 1 {
				t.Fatalf("ssh WindowChange called %d times, want 1", calls)
			}
			if gotHeight != tt.rows || gotWidth != tt.cols {
				t.Fatalf("ssh WindowChange got (h=%d, w=%d), want (h=%d, w=%d)", gotHeight, gotWidth, tt.rows, tt.cols)
			}
		})
	}
}
