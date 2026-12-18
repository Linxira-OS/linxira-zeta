// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"testing"

	s "github.com/egoist/mygo/style"
)

func TestSemanticToneMapping(t *testing.T) {
	if got := ToneText(ToneError); got != s.Palette.Danger {
		t.Errorf("ToneText(error) = %v, want danger palette", got)
	}
	if got := StatusTone("running"); got != TonePending {
		t.Errorf("StatusTone(running) = %q, want %q", got, TonePending)
	}
	if got := StatusTone("done"); got != ToneSuccess {
		t.Errorf("StatusTone(done) = %q, want %q", got, ToneSuccess)
	}
	if got := StatusTone("other"); got != ToneAccent {
		t.Errorf("StatusTone(other) = %q, want %q", got, ToneAccent)
	}
	if ToneSoftBg(ToneNeutral) != s.Palette.Surface {
		t.Error("neutral soft background must stay on the surface token")
	}
}

func TestApplicationThemesUseOwnPalette(t *testing.T) {
	light := LightTheme()
	dark := DarkTheme()
	if light == nil || dark == nil {
		t.Fatal("application themes are nil")
	}
	if light.Dark || !dark.Dark {
		t.Fatalf("theme polarity light=%v dark=%v", light.Dark, dark.Dark)
	}
	if light.Background == dark.Background || light.Accent == dark.Accent {
		t.Fatal("light and dark themes must distinguish background and accent")
	}
	if !light.Accent.IsSet() || !dark.Accent.IsSet() || !light.AccentText.IsSet() || !dark.AccentText.IsSet() {
		t.Fatal("application themes have unset accent colors")
	}
	if light.Radius <= 0 || dark.FontSize <= 0 {
		t.Fatal("application themes lost base metrics")
	}
}
