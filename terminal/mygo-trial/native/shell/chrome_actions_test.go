package shell

import (
	"testing"
	"time"
)

// The + button opens its block menu only after the pointer rests on it for
// app:addmenuhoverdelay; a click adds a new big tab instead.
func TestAddMenuHoverDelay(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()

	if got := app.addMenuHoverDelay(); got != defaultAddMenuHoverDelay {
		t.Fatalf("default delay = %v, want %v", got, defaultAddMenuHoverDelay)
	}

	app.applyFullConfig(map[string]any{"app:addmenuhoverdelay": float64(1200)}, "", "")
	if got := app.addMenuHoverDelay(); got != 1200*time.Millisecond {
		t.Fatalf("configured delay = %v, want 1.2s", got)
	}

	app.applyFullConfig(map[string]any{"app:addmenuhoverdelay": "0"}, "", "")
	if got := app.addMenuHoverDelay(); got != 0 {
		t.Fatalf("zero delay = %v, want 0", got)
	}

	app.applyFullConfig(map[string]any{"app:addmenuhoverdelay": float64(9000)}, "", "")
	if got := app.addMenuHoverDelay(); got != 5*time.Second {
		t.Fatalf("clamped delay = %v, want 5s", got)
	}

	app.applyFullConfig(map[string]any{"app:addmenuhoverdelay": "nope"}, "", "")
	if got := app.addMenuHoverDelay(); got != defaultAddMenuHoverDelay {
		t.Fatalf("invalid delay = %v, want default %v", got, defaultAddMenuHoverDelay)
	}
}
