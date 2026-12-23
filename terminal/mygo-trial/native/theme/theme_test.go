// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"math"
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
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

// TestSharedNumericScaleParity pins the Go constants to the shared contract in
// document/agents/surface/design-tokens.md. The palette stays surface-specific
// (LightTheme/DarkTheme above); only the spacing, radius and type ladder is
// portable across TSP, pages, Stats and MyGo.
func TestSharedNumericScaleParity(t *testing.T) {
	spacing := []struct {
		name string
		got  float32
		want float32
	}{
		{"Space2", Space2, 2},
		{"Space4", Space4, 4},
		{"Space6", Space6, 6},
		{"Space8", Space8, 8},
		{"Space10", Space10, 10},
		{"Space12", Space12, 12},
		{"Space14", Space14, 14},
		{"Space16", Space16, 16},
		{"Space20", Space20, 20},
		{"Space24", Space24, 24},
		{"Space32", Space32, 32},
		{"SpaceTiny", SpaceTiny, 2},
		{"SpaceXS", SpaceXS, 4},
		{"SpaceSM", SpaceSM, 8},
		{"SpaceMD", SpaceMD, 12},
		{"SpaceLG", SpaceLG, 16},
		{"SpaceXL", SpaceXL, 24},
	}
	for _, tc := range spacing {
		if tc.got != tc.want {
			t.Errorf("%s = %v, want %v", tc.name, tc.got, tc.want)
		}
	}

	radius := []struct {
		name string
		got  float32
		want float32
	}{
		{"RadiusSM", RadiusSM, 6},
		{"RadiusMD", RadiusMD, 9},
		{"RadiusLG", RadiusLG, 12},
		{"RadiusXL", RadiusXL, 16},
		{"RadiusPill", RadiusPill, 999},
	}
	for _, tc := range radius {
		if tc.got != tc.want {
			t.Errorf("%s = %v, want %v", tc.name, tc.got, tc.want)
		}
	}

	typography := []struct {
		name string
		got  float32
		want float32
	}{
		{"FontXS", FontXS, 11},
		{"FontSM", FontSM, 12},
		{"FontMD", FontMD, 14},
		{"FontLG", FontLG, 16},
		{"FontXL", FontXL, 18},
		{"Font2XL", Font2XL, 22},
	}
	for _, tc := range typography {
		if tc.got != tc.want {
			t.Errorf("%s = %v, want %v", tc.name, tc.got, tc.want)
		}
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

func TestApplicationPaletteIsClassicSoftwarePalette(t *testing.T) {
	light := LightTheme()
	dark := DarkTheme()
	checks := []struct {
		name string
		got  s.Color
		want s.Color
	}{
		{"light background (Light+)", light.Background, s.Hex("#ffffff")},
		{"light surface (Light+)", light.Surface, s.Hex("#f3f3f3")},
		{"light accent (Light+ button)", light.Accent, s.Hex("#005fb8")},
		{"light text (Light+)", light.Text, s.Hex("#333333")},
		{"dark background (Dark+)", dark.Background, s.Hex("#1e1e1e")},
		{"dark surface (Dark+)", dark.Surface, s.Hex("#252526")},
		{"dark accent (Dark+ focus)", dark.Accent, s.Hex("#007acc")},
		{"dark text (Dark+)", dark.Text, s.Hex("#d4d4d4")},
	}
	for _, tc := range checks {
		if tc.got != tc.want {
			t.Errorf("%s = %v, want %v", tc.name, tc.got, tc.want)
		}
	}
	if CardShadow.Color != ShadowColor || !CardShadow.Color.IsSet() {
		t.Errorf("card shadow must use the adaptive shadow token: %+v", CardShadow)
	}
	if OverlayShadow.Y <= CardShadow.Y || OverlayShadow.Blur <= CardShadow.Blur {
		t.Fatalf("overlay shadow must sit above card shadow: card=%+v overlay=%+v", CardShadow, OverlayShadow)
	}
	for i, c := range AnsiColors {
		if !c.IsSet() {
			t.Errorf("ANSI color %d is unset", i)
		}
	}
}

func TestOpaqueNativeSurfaces(t *testing.T) {
	surfaces := map[string]s.Color{
		"SidebarBg": SidebarBg,
		"ToolbarBg": ToolbarBg,
		"PanelBg":   PanelBg,
		"CardBg":    CardBg,
		"OverlayBg": OverlayBg,
		"InsetBg":   InsetBg,
	}
	for name, color := range surfaces {
		if color.A != 255 {
			t.Errorf("%s alpha = %d, want opaque 255", name, color.A)
		}
	}
	for name, palette := range map[string]*ui.Theme{"light": LightTheme(), "dark": DarkTheme()} {
		for token, color := range map[string]s.Color{
			"Background": palette.Background,
			"Surface":    palette.Surface,
		} {
			if color.A != 255 {
				t.Errorf("%s palette %s alpha = %d, want opaque 255", name, token, color.A)
			}
		}
	}
}

func TestThemeSemanticContrast(t *testing.T) {
	light := LightTheme()
	dark := DarkTheme()
	type pair struct {
		name   string
		fg, bg s.Color
	}
	cases := []pair{
		{"light text/background", light.Text, light.Background},
		{"light muted/background", light.TextMuted, light.Background},
		{"light text/surface", light.Text, light.Surface},
		{"light muted/surface", light.TextMuted, light.Surface},
		{"light accent text/accent", light.AccentText, light.Accent},
		{"light danger/background", light.Danger, light.Background},
		{"light warning/background", light.Warning, light.Background},
		{"light success/background", light.Success, light.Background},
		{"dark text/background", dark.Text, dark.Background},
		{"dark muted/background", dark.TextMuted, dark.Background},
		{"dark text/surface", dark.Text, dark.Surface},
		{"dark muted/surface", dark.TextMuted, dark.Surface},
		{"dark accent text/accent", dark.AccentText, dark.Accent},
		{"dark danger/background", dark.Danger, dark.Background},
		{"dark warning/background", dark.Warning, dark.Background},
		{"dark success/background", dark.Success, dark.Background},
	}
	for _, tc := range cases {
		if ratio := contrastRatio(tc.fg, tc.bg); ratio < 4.5 {
			t.Errorf("%s contrast %.2f < 4.5 (%v on %v)", tc.name, ratio, tc.fg, tc.bg)
		}
	}
}

func contrastRatio(a, b s.Color) float64 {
	la := relativeLuminance(a)
	lb := relativeLuminance(b)
	if la < lb {
		la, lb = lb, la
	}
	return (la + 0.05) / (lb + 0.05)
}

func relativeLuminance(c s.Color) float64 {
	channel := func(v uint8) float64 {
		x := float64(v) / 255
		if x <= 0.03928 {
			return x / 12.92
		}
		return math.Pow((x+0.055)/1.055, 2.4)
	}
	return 0.2126*channel(c.R) + 0.7152*channel(c.G) + 0.0722*channel(c.B)
}
