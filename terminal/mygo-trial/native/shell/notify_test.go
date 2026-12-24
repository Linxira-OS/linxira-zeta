// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"testing"
	"time"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
)

func TestTerminalNotificationCollapsesRepeats(t *testing.T) {
	app := NewApp(nil)
	repeat := term.Notification{Title: "Zetacode", Body: "Waiting for input"}

	if _, title, body, show := app.resolveTerminalNotification(repeat); !show {
		t.Fatalf("first notification was suppressed")
	} else if title != "Zetacode" || body != "Waiting for input" {
		t.Fatalf("first notification = %q / %q", title, body)
	}
	if _, _, _, show := app.resolveTerminalNotification(repeat); show {
		t.Fatalf("repeated notification was not collapsed")
	}

	other := term.Notification{Title: "Zetacode", Body: "Download finished"}
	if _, _, body, show := app.resolveTerminalNotification(other); !show || body != "Download finished" {
		t.Fatalf("distinct body = %q, show = %v", body, show)
	}
	if _, _, _, show := app.resolveTerminalNotification(repeat); !show {
		t.Fatalf("notification after a distinct one was collapsed")
	}
}

func TestTerminalNotificationKeepsExplicitIdentity(t *testing.T) {
	app := NewApp(nil)
	agent := term.Notification{ID: "agent-1", Title: "Zetacode", Body: "Build finished"}

	id, _, _, show := app.resolveTerminalNotification(agent)
	if !show || id != "agent-1" {
		t.Fatalf("explicit id = %q, show = %v", id, show)
	}
	if _, _, _, show := app.resolveTerminalNotification(agent); !show {
		t.Fatalf("identical agent notification with an id was collapsed")
	}
}

func TestTerminalNotifyGateWindow(t *testing.T) {
	var gate terminalNotifyGate
	now := time.Unix(1000, 0)
	if !gate.allow("Zetacode", "/home/zeta", now) {
		t.Fatalf("first report suppressed")
	}
	if gate.allow("Zetacode", "/home/zeta", now.Add(terminalNotifyDedupeWindow/2)) {
		t.Fatalf("report inside the window was shown")
	}
	if !gate.allow("Zetacode", "/home/zeta", now.Add(terminalNotifyDedupeWindow)) {
		t.Fatalf("report after the window was suppressed")
	}
}
