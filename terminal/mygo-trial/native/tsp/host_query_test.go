// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"testing"
)

func TestHostQueryDispatchWithoutReply(t *testing.T) {
	var host *Host
	var commands []string
	var fields []map[string]any
	host, sent, _ := testHost(t, func(options *HostOptions) {
		options.OnHostQuery = func(command string, query map[string]any) bool {
			// The callback runs outside the host lock: reading the snapshot
			// back must not deadlock.
			_ = host.Snapshot()
			commands = append(commands, command)
			fields = append(fields, query)
			return command == "rail.toggle"
		}
	})
	hello(host)
	*sent = nil

	host.Accept([]byte(guest("q", map[string]any{"q": "host", "cmd": "rail.toggle", "side": "left"})))
	if len(commands) != 1 || commands[0] != "rail.toggle" {
		t.Fatalf("host commands = %v, want [rail.toggle]", commands)
	}
	if got := fields[0]["side"]; got != "left" {
		t.Fatalf("side = %v, want left", got)
	}
	if len(*sent) != 0 {
		t.Fatalf("host command produced a reply: %q", *sent)
	}

	host.Accept([]byte(guest("q", map[string]any{"q": "host", "cmd": "sidebar.toggle"})))
	if len(commands) != 2 || commands[1] != "sidebar.toggle" {
		t.Fatalf("unknown host command was not passed through for ignoring: %v", commands)
	}
	if len(*sent) != 0 {
		t.Fatalf("unknown host command produced a reply: %q", *sent)
	}

	host.Accept([]byte(guest("q", map[string]any{"q": "host", "side": "left"})))
	if len(commands) != 2 {
		t.Fatalf("host query without cmd reached the callback: %v", commands)
	}
	if len(*sent) != 0 {
		t.Fatalf("malformed host query produced a reply: %q", *sent)
	}
}
