// SPDX-License-Identifier: Apache-2.0

// Package theme is the shared visual token layer for Zeta Terminal's native
// MyGo UI. Shell chrome, TSP rendering, panels and browser chrome draw from
// these values so Windows and Linux share one visual scale.
package theme

import s "github.com/egoist/mygo/style"

// Layout, spacing, radius and type tokens. The numeric scale is shared with
// the web surfaces (document/agents/surface/design-tokens.md); the palette in
// app_theme.go stays MyGo's selectable terminal palette. New UI should compose
// these values instead of introducing local constants.
const (
	Hairline = 1

	// Shared spacing ladder (px). The T-shirt aliases below preserve the
	// original call sites.
	Space2  = 2
	Space4  = 4
	Space6  = 6
	Space8  = 8
	Space10 = 10
	Space12 = 12
	Space14 = 14
	Space16 = 16
	Space20 = 20
	Space24 = 24
	Space32 = 32

	SpaceTiny = Space2
	SpaceXS   = Space4
	SpaceSM   = Space8
	SpaceMD   = Space12
	SpaceLG   = Space16
	SpaceXL   = Space24

	// Shared radius ladder: small (r-4) 6, control (r-6) 9, card (r-8) 12,
	// modal (r-10) 16, pill 999.
	RadiusSM   = 6
	RadiusMD   = 9
	RadiusLG   = 12
	RadiusXL   = 16
	RadiusPill = 999

	// Shared type ladder (px).
	FontXS  = 11
	FontSM  = 12
	FontMD  = 14
	FontLG  = 16
	FontXL  = 18
	Font2XL = 22

	LineBody = 1.45
	LineMono = 1.45

	IconXS  = 12
	IconSM  = 14
	IconMD  = 16
	DotSize = 6

	ControlXS = 20
	ControlSM = 24
	ControlMD = 28
	ControlLG = 32

	TabBarHeight     = 40
	ChromeBarHeight  = 42
	BigTabHeight     = 34
	SmallTabHeight   = 24
	ToolbarHeight    = 32
	PaneBarHeight    = 30
	BottomBarHeight  = 48
	RightRailWidth   = 48
	RailButtonWidth  = 44
	RailButtonHeight = 46
	RailFontSize     = 10
	SidebarWidth     = 220
	SidebarMinWidth  = 160
	SidebarMaxWidth  = 420
	SidebarRowHeight = 28
	FileRowHeight    = 24
	SettingsMaxWidth = 760
	SplitMinPane     = 80
	ActiveLine       = 2
)

// Adaptive semantic colors beyond MyGo's base palette. Every pair is made
// once here; packages select a Tone or a named color instead of writing hex
// values inline. Light values follow VS Code Light+ diffs and status colors;
// dark values follow Dark+.
var (
	// Chrome layers. The editor canvas is Palette.Background; sidebar and
	// toolbars use SidebarBg/ToolbarBg, cards and dialogs lift onto CardBg /
	// OverlayBg, and inset surfaces (code blocks, badges, list wells) use
	// InsetBg. Adaptive LightDark pairs keep both appearances coherent.
	SidebarBg    = s.LightDark(s.Hex("#f3f3f3"), s.Hex("#252526"))
	ToolbarBg    = s.LightDark(s.Hex("#f3f3f3"), s.Hex("#252526"))
	PanelBg      = s.LightDark(s.Hex("#f8f8f8"), s.Hex("#202020"))
	CardBg       = s.LightDark(s.Hex("#ffffff"), s.Hex("#252526"))
	OverlayBg    = s.LightDark(s.Hex("#ffffff"), s.Hex("#252526"))
	InsetBg      = s.LightDark(s.Hex("#f6f6f6"), s.Hex("#2a2a2a"))
	RowActiveBg  = s.LightDark(s.Hex("#e7edf5"), s.Hex("#37373d"))
	TabActiveBg  = s.LightDark(s.Hex("#ffffff"), s.Hex("#1e1e1e"))
	BorderSubtle = s.LightDark(s.Hex("#ececec"), s.Hex("#333333"))
	ShadowColor  = s.LightDark(s.RGBA(0, 0, 0, 0.16), s.RGBA(0, 0, 0, 0.48))

	// Glass surfaces keep text readable over MyGo's Acrylic/translucent window
	// material while letting the desktop blur through. Reduce Transparency
	// turns glass.Glass materials opaque in MyGo itself.
	GlassWindowBg  = s.LightDark(s.RGBA(244, 246, 250, 0.70), s.RGBA(24, 26, 31, 0.70))
	GlassChromeBg  = s.LightDark(s.RGBA(248, 249, 252, 0.62), s.RGBA(22, 24, 29, 0.58))
	GlassSidebarBg = s.LightDark(s.RGBA(244, 246, 250, 0.58), s.RGBA(20, 22, 27, 0.52))
	GlassPanelBg   = s.LightDark(s.RGBA(255, 255, 255, 0.80), s.RGBA(30, 32, 38, 0.78))
	GlassBorder    = s.LightDark(s.RGBA(15, 23, 42, 0.12), s.RGBA(255, 255, 255, 0.10))

	SmallTabActiveBg   = s.LightDark(s.Hex("#dbeafe"), s.Hex("#1e3a54"))
	SmallTabActiveText = s.LightDark(s.Hex("#0b5cab"), s.Hex("#8ec8ff"))

	ColorInfo    = s.LightDark(s.Hex("#005fb8"), s.Hex("#3794ff"))
	ColorPending = s.LightDark(s.Hex("#8250df"), s.Hex("#c586c0"))
	ColorUser    = s.LightDark(s.Hex("#1f4f9c"), s.Hex("#9cdcfe"))

	BgInfo    = s.LightDark(s.Hex("#e8f2ff"), s.Hex("#16283a"))
	BgSuccess = s.LightDark(s.Hex("#e6ffec"), s.Hex("#12261e"))
	BgWarning = s.LightDark(s.Hex("#fff8c5"), s.Hex("#2d2a12"))
	BgError   = s.LightDark(s.Hex("#ffebe9"), s.Hex("#2d1517"))
	BgPending = s.LightDark(s.Hex("#f3efff"), s.Hex("#241b2f"))
	BgUser    = s.LightDark(s.Hex("#eef4ff"), s.Hex("#1a2333"))

	BgAdd   = s.LightDark(s.Hex("#e6ffec"), s.Hex("#12261e"))
	TextAdd = s.LightDark(s.Hex("#1a7f37"), s.Hex("#7ee787"))
	BgDel   = s.LightDark(s.Hex("#ffebe9"), s.Hex("#2d1517"))
	TextDel = s.LightDark(s.Hex("#cd3131"), s.Hex("#ffa198"))

	CodeBg     = s.LightDark(s.Hex("#f6f8fa"), s.Hex("#181818"))
	CodeBorder = s.LightDark(s.Hex("#e5e5e5"), s.Hex("#333333"))

	// CardShadow and OverlayShadow add real depth to raised chrome without
	// drifting from the neutral palette. They resolve through ShadowColor.
	CardShadow    = s.BoxShadow{Y: 1, Blur: 4, Color: ShadowColor}
	OverlayShadow = s.BoxShadow{Y: 8, Blur: 24, Color: ShadowColor}

	// AnsiColors mirrors the classic VS Code integrated terminal defaults:
	// Dark+ for the dark appearance and Light+ for the light appearance.
	AnsiColors = [16]s.Color{
		s.LightDark(s.Hex("#000000"), s.Hex("#000000")), // black
		s.LightDark(s.Hex("#cd3131"), s.Hex("#cd3131")), // red
		s.LightDark(s.Hex("#00bc00"), s.Hex("#0dbc79")), // green
		s.LightDark(s.Hex("#949800"), s.Hex("#e5e510")), // yellow
		s.LightDark(s.Hex("#0451a5"), s.Hex("#2472c8")), // blue
		s.LightDark(s.Hex("#bc05bc"), s.Hex("#bc3fbc")), // magenta
		s.LightDark(s.Hex("#0598bc"), s.Hex("#11a8cd")), // cyan
		s.LightDark(s.Hex("#555555"), s.Hex("#e5e5e5")), // white
		s.LightDark(s.Hex("#666666"), s.Hex("#666666")), // bright black
		s.LightDark(s.Hex("#cd3131"), s.Hex("#f14c4c")), // bright red
		s.LightDark(s.Hex("#14ce14"), s.Hex("#23d18b")), // bright green
		s.LightDark(s.Hex("#b5ba00"), s.Hex("#f5f543")), // bright yellow
		s.LightDark(s.Hex("#0451a5"), s.Hex("#3b8eea")), // bright blue
		s.LightDark(s.Hex("#bc05bc"), s.Hex("#d670d6")), // bright magenta
		s.LightDark(s.Hex("#0598bc"), s.Hex("#29b8db")), // bright cyan
		s.LightDark(s.Hex("#a5a5a5"), s.Hex("#ffffff")), // bright white
	}
)

// Common text and surface attrs built from palette tokens.
var (
	TextMuted   = s.TextColor(s.Palette.TextMuted)
	TextPrimary = s.TextColor(s.Palette.Text)
	TextStrong  = s.Of(s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
)

// Tone is the semantic chrome colour shared by shells, badges and TSP nodes.
type Tone string

const (
	ToneNeutral Tone = "neutral"
	ToneAccent  Tone = "accent"
	ToneInfo    Tone = "info"
	ToneSuccess Tone = "success"
	ToneWarning Tone = "warning"
	ToneError   Tone = "error"
	TonePending Tone = "pending"
	ToneMuted   Tone = "muted"
	ToneUser    Tone = "user"
)

// ToneText returns the semantic foreground colour of a tone.
func ToneText(tone Tone) s.Color {
	switch tone {
	case ToneAccent:
		return s.Palette.Accent
	case ToneInfo:
		return ColorInfo
	case ToneSuccess:
		return s.Palette.Success
	case ToneWarning:
		return s.Palette.Warning
	case ToneError:
		return s.Palette.Danger
	case TonePending:
		return ColorPending
	case ToneMuted:
		return s.Palette.TextMuted
	case ToneUser:
		return ColorUser
	default:
		return s.Palette.Text
	}
}

// ToneSoftBg returns the subtle tinted background of a tone.
func ToneSoftBg(tone Tone) s.Color {
	switch tone {
	case ToneInfo:
		return BgInfo
	case ToneSuccess:
		return BgSuccess
	case ToneWarning:
		return BgWarning
	case ToneError:
		return BgError
	case TonePending:
		return BgPending
	case ToneUser:
		return BgUser
	default:
		return s.Palette.Surface
	}
}

// ToneBorder returns the border colour matching a tone.
func ToneBorder(tone Tone) s.Color {
	switch tone {
	case ToneAccent:
		return s.Palette.Accent
	case ToneInfo:
		return ColorInfo
	case ToneSuccess:
		return s.Palette.Success
	case ToneWarning:
		return s.Palette.Warning
	case ToneError:
		return s.Palette.Danger
	case TonePending:
		return ColorPending
	case ToneUser:
		return ColorUser
	case ToneMuted:
		return s.Palette.Border
	default:
		return s.Palette.Border
	}
}

// StatusTone maps a status string used by tools, agents and cards to a
// semantic chrome tone.
func StatusTone(status string) Tone {
	switch status {
	case "error", "failed", "fail", "blocked":
		return ToneError
	case "running", "pending", "active":
		return TonePending
	case "done", "success", "ok", "ready":
		return ToneSuccess
	case "warning", "warn":
		return ToneWarning
	case "idle", "muted", "dropped":
		return ToneMuted
	default:
		return ToneAccent
	}
}
