// SPDX-License-Identifier: Apache-2.0

// Package theme is the shared visual token layer for Zeta Terminal's native
// MyGo UI. Shell chrome, TSP rendering, panels and browser chrome draw from
// these values so Windows and Linux share one visual scale.
package theme

import s "github.com/egoist/mygo/style"

// Layout, spacing, radius and type tokens. The scale is intentionally small:
// new UI should compose these values instead of introducing local constants.
const (
	Hairline = 1

	SpaceTiny = 2
	SpaceXS   = 4
	SpaceSM   = 8
	SpaceMD   = 12
	SpaceLG   = 16
	SpaceXL   = 24

	RadiusSM   = 4
	RadiusMD   = 6
	RadiusLG   = 8
	RadiusPill = 999

	FontXS  = 11
	FontSM  = 12
	FontMD  = 13
	FontLG  = 15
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

	TabBarHeight     = 32
	ToolbarHeight    = 32
	PaneBarHeight    = 28
	BottomBarHeight  = 48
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
// values inline.
var (
	ColorInfo    = s.LightDark(s.Hex("#3a63d8"), s.Hex("#9db4ff"))
	ColorPending = s.LightDark(s.Hex("#7a5af8"), s.Hex("#c0a8ff"))
	ColorUser    = s.LightDark(s.Hex("#5b5bd6"), s.Hex("#b1b8ff"))

	BgInfo    = s.LightDark(s.Hex("#eef3ff"), s.Hex("#151d31"))
	BgSuccess = s.LightDark(s.Hex("#ecf8f3"), s.Hex("#12271f"))
	BgWarning = s.LightDark(s.Hex("#fcf4e8"), s.Hex("#2b2113"))
	BgError   = s.LightDark(s.Hex("#fdf0f2"), s.Hex("#2d151b"))
	BgPending = s.LightDark(s.Hex("#f3efff"), s.Hex("#1f1a33"))
	BgUser    = s.LightDark(s.Hex("#eef0ff"), s.Hex("#181a2e"))

	BgAdd   = s.LightDark(s.Hex("#ecf7f0"), s.Hex("#12251d"))
	TextAdd = s.LightDark(s.Hex("#1e6b4c"), s.Hex("#7dd3ae"))
	BgDel   = s.LightDark(s.Hex("#fdf0f1"), s.Hex("#2d151a"))
	TextDel = s.LightDark(s.Hex("#b23a4a"), s.Hex("#ff9aa6"))

	CodeBg     = s.LightDark(s.Hex("#f4f6fb"), s.Hex("#12151f"))
	CodeBorder = s.Palette.Border

	AnsiColors = [16]s.Color{
		s.LightDark(s.Hex("#3b4252"), s.Hex("#4c566a")), // black
		s.LightDark(s.Hex("#c94f63"), s.Hex("#f28b9c")), // red
		s.LightDark(s.Hex("#3f8f6b"), s.Hex("#7dd3ae")), // green
		s.LightDark(s.Hex("#b07a2a"), s.Hex("#e6c07b")), // yellow
		s.LightDark(s.Hex("#4f6ef7"), s.Hex("#8aa4ff")), // blue
		s.LightDark(s.Hex("#8b5cf6"), s.Hex("#c4b5fd")), // magenta
		s.LightDark(s.Hex("#3b82a8"), s.Hex("#7dd3fc")), // cyan
		s.LightDark(s.Hex("#d8dee9"), s.Hex("#e5e9f0")), // white
		s.LightDark(s.Hex("#667085"), s.Hex("#6f7a93")), // bright black
		s.LightDark(s.Hex("#d95d72"), s.Hex("#ff9aab")), // bright red
		s.LightDark(s.Hex("#4aa47d"), s.Hex("#92e3c0")), // bright green
		s.LightDark(s.Hex("#c08a35"), s.Hex("#f2d391")), // bright yellow
		s.LightDark(s.Hex("#6b84ff"), s.Hex("#a8bcff")), // bright blue
		s.LightDark(s.Hex("#a078ff"), s.Hex("#d7c7ff")), // bright magenta
		s.LightDark(s.Hex("#4f9cc7"), s.Hex("#a5e3ff")), // bright cyan
		s.LightDark(s.Hex("#f7f9fe"), s.Hex("#ffffff")), // bright white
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
