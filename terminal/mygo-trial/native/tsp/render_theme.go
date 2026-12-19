// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	s "github.com/egoist/mygo/style"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// Spacing, radius and type scale of the TSP native renderer. These alias the
// shared native theme tokens so chrome, panels and TSP use one visual scale.
const (
	spaceNone = 0
	spaceXS   = theme.SpaceXS
	spaceSM   = theme.SpaceSM
	spaceMD   = theme.SpaceMD
	spaceLG   = theme.SpaceLG
	spaceXL   = theme.SpaceXL

	radiusSM   = theme.RadiusSM
	radiusMD   = theme.RadiusMD
	radiusLG   = theme.RadiusLG
	radiusPill = theme.RadiusPill

	fontXS = theme.FontXS
	fontSM = theme.FontSM
	fontMD = theme.FontMD
	fontLG = theme.FontLG
	fontXL = theme.FontXL
	font2X = theme.Font2XL

	lineBody  = theme.LineBody
	lineMono  = theme.LineMono
	iconSize  = theme.IconSM
	smallSize = theme.FontSM
)

// Adaptive semantic colors come from the shared theme package.
var (
	colorInfo    = theme.ColorInfo
	colorPending = theme.ColorPending
	colorUser    = theme.ColorUser

	bgInfo    = theme.BgInfo
	bgSuccess = theme.BgSuccess
	bgWarning = theme.BgWarning
	bgError   = theme.BgError
	bgPending = theme.BgPending
	bgUser    = theme.BgUser

	codeBg     = theme.CodeBg
	codeBorder = theme.CodeBorder

	ansiColors = theme.AnsiColors
)

// toneText returns the semantic foreground color of a tone.
func toneText(tone Tone) s.Color {
	return theme.ToneText(theme.Tone(tone))
}

// toneSoftBg returns the subtle tinted background of a tone.
func toneSoftBg(tone Tone) s.Color {
	return theme.ToneSoftBg(theme.Tone(tone))
}

func toneBorder(tone Tone) s.Color {
	return theme.ToneBorder(theme.Tone(tone))
}

func toneOf(v any) Tone {
	t := Tone(asString(v))
	switch t {
	case ToneAccent, ToneInfo, ToneSuccess, ToneWarning, ToneError, TonePending, ToneMuted, ToneUser, ToneNeutral:
		return t
	}
	return ToneNeutral
}

// Shared style bundles. They are constants made from palette tokens, so they
// follow the window's light or dark appearance without bindings.
var (
	baseTextStyle   = s.Of(s.FontSize(fontMD), s.LineHeight(lineBody), s.TextColor(s.Palette.Text))
	mutedTextStyle  = s.Of(s.FontSize(fontSM), s.TextColor(s.Palette.TextMuted))
	smallMutedStyle = s.Of(s.FontSize(fontXS), s.TextColor(s.Palette.TextMuted))
	strongTextStyle = s.Of(s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
	headingStyle    = s.Of(s.FontSize(fontLG), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
	titleStyle      = s.Of(s.FontSize(fontXL), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
	monoStyle       = s.Of(s.Font("monospace"), s.FontSize(fontSM), s.LineHeight(lineMono), s.TextColor(s.Palette.Text))
	monoMutedStyle  = s.Of(monoStyle, s.TextColor(s.Palette.TextMuted))
	monoSmallStyle  = s.Of(s.Font("monospace"), s.FontSize(fontXS), s.TextColor(s.Palette.TextMuted))

	cardStyle = s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
		s.Padding(spaceMD), s.Radius(radiusLG),
		s.Background(theme.CardBg), s.BorderWidth(1), s.BorderColor(theme.BorderSubtle),
		s.Shadow(theme.CardShadow),
	)
	sectionStyle = s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM, 0),
	)
	insetCardStyle = s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
		s.Padding(spaceSM), s.Radius(radiusMD), s.Background(theme.InsetBg),
	)
	panelStyle = s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
		s.Padding(spaceMD), s.Radius(radiusLG), s.Background(theme.OverlayBg),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border), s.Shadow(theme.OverlayShadow),
	)
	codeBlockStyle = s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM), s.Radius(radiusMD), s.Background(codeBg),
		s.BorderWidth(1), s.BorderColor(codeBorder),
	)
	rowCenterStyle   = s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM))
	rowWrapStyle     = s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true))
	buttonQuietStyle = s.Of(
		s.Background(s.Palette.Background), s.BorderWidth(0),
		s.TextColor(s.Palette.Text),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	buttonDangerStyle = s.Of(
		s.Background(s.Palette.Danger), s.BorderWidth(0), s.TextColor(s.Palette.AccentText),
		s.Hover(s.Background(s.Palette.Danger)),
		s.Pressed(s.Background(s.Palette.Danger)),
	)
	buttonPrimaryStyle = s.Of(
		s.Background(s.Palette.Accent), s.BorderWidth(0), s.TextColor(s.Palette.AccentText),
		s.Hover(s.Background(s.Palette.AccentHover)),
		s.Pressed(s.Background(s.Palette.AccentPressed)),
	)
	buttonSmallStyle = s.Of(s.Padding(3, 8), s.FontSize(fontSM), s.Radius(radiusSM))
	badgeBaseStyle   = s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(3),
		s.Padding(1, 6), s.Radius(radiusPill), s.FontSize(fontXS), s.FontWeight(s.Medium),
		s.Background(theme.InsetBg), s.TextColor(s.Palette.TextMuted),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)
	keyCapStyle = s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Padding(1, 5), s.Radius(3), s.Font("monospace"), s.FontSize(fontXS),
		s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		s.TextColor(s.Palette.TextMuted),
	)
	iconStyle = s.Of(s.FontSize(iconSize), s.TextColor(s.Palette.TextMuted))

	dividerStyle = s.Of(s.Background(s.Palette.Border), s.MinHeight(1), s.MinWidth(1))

	animateHoverAttr = s.Of(
		s.Cursor(s.CursorPointer),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	)
)

func badgeStyle(tone Tone) s.Attr {
	if tone == ToneAccent {
		return s.Of(badgeBaseStyle, s.Background(s.Palette.Accent), s.TextColor(s.Palette.AccentText), s.BorderColor(s.Palette.Accent))
	}
	return s.Of(badgeBaseStyle, s.Background(toneSoftBg(tone)), s.TextColor(toneText(tone)), s.BorderColor(toneBorder(tone)))
}

// dotColor maps a status string used by tools, agents, cards and pickers to
// a semantic chrome color.
func statusTone(status string) Tone {
	return Tone(theme.StatusTone(status))
}
