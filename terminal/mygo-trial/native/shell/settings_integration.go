// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const settingsDialogStateKey = "__settings_dialog__"

type settingValueKind int

const (
	settingKindString settingValueKind = iota
	settingKindBool
	settingKindNumber
)

type fullConfigReply struct {
	Settings  map[string]any `json:"settings"`
	Version   string         `json:"version"`
	BuildTime string         `json:"buildtime"`
}

type settingOptionSpec struct {
	Value string
	Label i18n.Key
}

type settingSpec struct {
	Key         string
	Section     string
	Label       i18n.Key
	Description i18n.Key
	Kind        settingValueKind
	Default     string
	Options     []settingOptionSpec
	// DisabledOptions are accepted enum values that stay visible but cannot
	// be selected in this build (window:layout Floating and Dock).
	DisabledOptions []settingOptionSpec
	ReservedNote    i18n.Key
	// Invert displays a bool as the opposite of the stored value (e.g.
	// "Inline images" while wavesrv stores term:disableinlineimages).
	Invert   bool
	IsNumber bool
}

var settingsKnownSpecs = []settingSpec{
	{
		Key: "app:language", Section: "general",
		Label: i18n.SettingsLanguage, Description: i18n.SettingsLanguageDescription,
		Kind: settingKindString, Default: i18n.LocaleEnglish,
		Options: []settingOptionSpec{
			{Value: i18n.LocaleEnglish, Label: i18n.SettingsLanguageEn},
			{Value: i18n.LocaleChinese, Label: i18n.SettingsLanguageZh},
		},
	},
	{
		Key: "app:defaultnewblock", Section: "general",
		Label: i18n.SettingsDefaultNewBlock, Description: i18n.SettingsDefaultNewBlockDesc,
		Kind: settingKindString, Default: "term",
		Options: []settingOptionSpec{
			{Value: "term", Label: i18n.SettingsDefaultNewBlockTerminal},
			{Value: "web", Label: i18n.SettingsDefaultNewBlockBrowser},
			{Value: "preview", Label: i18n.SettingsDefaultNewBlockPreview},
		},
	},
	{
		Key: "app:addmenuhoverdelay", Section: "general",
		Label: i18n.SettingsAddMenuDelay, Description: i18n.SettingsAddMenuDelayDesc,
		Kind: settingKindNumber, Default: "800", IsNumber: true,
	},
	{
		Key: "window:reducedmotion", Section: "general",
		Label: i18n.SettingsReduceMotion, Description: i18n.SettingsReduceMotionDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: layoutSettingKey, Section: "general",
		Label: i18n.SettingsWindowLayout, Description: i18n.SettingsWindowLayoutDesc,
		Kind: settingKindString, Default: layoutTiled,
		Options: []settingOptionSpec{
			{Value: layoutTiled, Label: i18n.SettingsWindowLayoutTiled},
			{Value: layoutSidebar, Label: i18n.SettingsWindowLayoutSidebar},
			{Value: layoutStudio, Label: i18n.SettingsWindowLayoutStudio},
		},
		DisabledOptions: []settingOptionSpec{
			{Value: layoutFloating, Label: i18n.SettingsWindowLayoutFloating},
			{Value: layoutDock, Label: i18n.SettingsWindowLayoutDock},
		},
		ReservedNote: i18n.SettingsWindowLayoutReserved,
	},
	{
		Key: "term:localshellpath", Section: "terminal",
		Label: i18n.SettingsShellPath, Description: i18n.SettingsShellPathDesc,
		Kind: settingKindString, Default: "",
	},
	{
		Key: "term:scrollback", Section: "terminal",
		Label: i18n.SettingsScrollback, Description: i18n.SettingsScrollbackDesc,
		Kind: settingKindNumber, Default: "2000", IsNumber: true,
	},
	{
		Key: "term:copyonselect", Section: "terminal",
		Label: i18n.SettingsCopyOnSelect, Description: i18n.SettingsCopyOnSelectDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:shiftenternewline", Section: "terminal",
		Label: i18n.SettingsShiftEnterNewline, Description: i18n.SettingsShiftEnterNewlineDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "term:disableinlineimages", Section: "terminal",
		Label: i18n.SettingsInlineImages, Description: i18n.SettingsInlineImagesDesc,
		Kind: settingKindBool, Default: "false", Invert: true,
	},
	{
		Key: "term:durable", Section: "terminal",
		Label: i18n.SettingsDurableTerminal, Description: i18n.SettingsDurableTerminalDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "app:ctrlvpaste", Section: "terminal",
		Label: i18n.SettingsCtrlVPaste, Description: i18n.SettingsCtrlVPasteDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:bellsound", Section: "terminal",
		Label: i18n.SettingsBellSound, Description: i18n.SettingsBellSoundDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:bellindicator", Section: "terminal",
		Label: i18n.SettingsBellIndicator, Description: i18n.SettingsBellIndicatorDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "term:desktopnotifications", Section: "terminal",
		Label: i18n.SettingsDesktopNotifications, Description: i18n.SettingsDesktopNotificationsDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "term:cursor", Section: "terminal",
		Label: i18n.SettingsCursorShape, Description: i18n.SettingsCursorShapeDesc,
		Kind: settingKindString, Default: "block",
		Options: []settingOptionSpec{
			{Value: "block", Label: i18n.SettingsCursorBlock},
			{Value: "bar", Label: i18n.SettingsCursorBar},
			{Value: "underline", Label: i18n.SettingsCursorUnderline},
		},
	},
	{
		Key: "term:cursorblink", Section: "terminal",
		Label: i18n.SettingsCursorBlink, Description: i18n.SettingsCursorBlinkDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:trimtrailingwhitespace", Section: "terminal",
		Label: i18n.SettingsTrimTrailingWhitespace, Description: i18n.SettingsTrimTrailingWhitespaceDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "web:defaulturl", Section: "browser",
		Label: i18n.SettingsBrowserHome, Description: i18n.SettingsBrowserHomeDesc,
		Kind: settingKindString, Default: "https://github.com/Linxira-OS/linxira-zeta",
	},
	{
		Key: "web:defaultsearch", Section: "browser",
		Label: i18n.SettingsBrowserSearch, Description: i18n.SettingsBrowserSearchDesc,
		Kind: settingKindString, Default: "https://www.google.com/search?q={query}",
	},
	{
		Key: "agent:renderer", Section: "agent",
		Label: i18n.SettingsAgentRenderer, Description: i18n.SettingsAgentRendererDesc,
		Kind: settingKindString, Default: "tui",
		Options: []settingOptionSpec{
			{Value: "tui", Label: i18n.SettingsAgentRendererTui},
			{Value: "tsp", Label: i18n.SettingsAgentRendererTsp},
		},
	},
}

var settingsSpecByKey = func() map[string]settingSpec {
	out := make(map[string]settingSpec, len(settingsKnownSpecs))
	for _, spec := range settingsKnownSpecs {
		out[spec.Key] = spec
	}
	return out
}()

type settingsNavItem struct {
	ID      string
	Label   i18n.Key
	Section string
}

var (
	settingsTerminalNav = []settingsNavItem{
		{ID: "terminal-general", Label: i18n.SettingsNavTerminalGeneral, Section: "general"},
		{ID: "terminal-terminal", Label: i18n.SettingsNavTerminalTerminal, Section: "terminal"},
		{ID: "terminal-browser", Label: i18n.SettingsNavTerminalBrowser, Section: "browser"},
	}
	settingsZetaNav = []settingsNavItem{
		{ID: "zeta-agent", Label: i18n.SettingsNavZetaAgent, Section: "agent"},
		{ID: "zeta-models", Label: i18n.SettingsNavZetaModels, Section: "models"},
	}
)

type settingsState struct {
	loading    bool
	err        string
	saveErr    string
	saveNotice string
	settings   map[string]any
	locale     string

	values      map[string]*ui.Signal[string]
	bools       map[string]*ui.Signal[bool]
	initial     map[string]string
	dirty       *ui.Signal[bool]
	query       *ui.Signal[string]
	section     *ui.Signal[string]
	autostart   *ui.Signal[bool]
	closeToTray *ui.Signal[bool]

	agentLoading bool
	agentLoaded  bool
	agentTab     *ui.Signal[string]
	modelsText   *ui.Signal[string]
	modelsBase   string
	modelsExists bool
	envExists    bool
	env          *envFile
	agentRows    []*agentEnvRow
	newEnvKey    *ui.Signal[string]
	newEnvValue  *ui.Signal[string]
	modelsDirty  *ui.Signal[bool]
	envDirty     *ui.Signal[bool]
	agentErr     string
	agentNotice  string
	modelsPath   string
	envPath      string
}

func newSettingsState() *settingsState {
	return &settingsState{
		loading:     true,
		values:      make(map[string]*ui.Signal[string]),
		bools:       make(map[string]*ui.Signal[bool]),
		initial:     make(map[string]string),
		dirty:       ui.NewSignal(false),
		query:       ui.NewSignal(""),
		section:     ui.NewSignal("terminal-general"),
		autostart:   ui.NewSignal(false),
		closeToTray: ui.NewSignal(true),
		agentTab:    ui.NewSignal(agentConfigTabModels),
		modelsText:  ui.NewSignal(""),
		newEnvKey:   ui.NewSignal(""),
		newEnvValue: ui.NewSignal(""),
		modelsDirty: ui.NewSignal(false),
		envDirty:    ui.NewSignal(false),
	}
}

func (a *App) ensureSettingsState(key string) *settingsState {
	if a.settingsStates == nil {
		a.settingsStates = make(map[string]*settingsState)
	}
	if st := a.settingsStates[key]; st != nil {
		return st
	}
	st := newSettingsState()
	a.settingsStates[key] = st
	go a.loadSettings(key, st)
	return st
}

// renderSettingsBlock keeps old waveconfig blocks useful: settings now lives
// in the unified in-window sheet rather than a pane block.
func (a *App) renderSettingsBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	title := a.blockTitleText(snap, block.OID)
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, "")
		widgets.EmptyState(a.t(i18n.SettingsBlockMovedTitle), a.t(i18n.SettingsBlockMovedDesc))
		ui.Row().Style(s.Width(s.Fill), s.Justify(s.Center), s.Padding(0, 0, theme.SpaceXL, 0)).Children(func() {
			widgets.PrimaryButton(a.t(i18n.SettingsOpen), a.openSettings)
		})
	})
}

func (a *App) loadSettings(_ string, st *settingsState) {
	if a.Client == nil {
		a.post(func() {
			st.loading = false
			st.err = a.t(i18n.SettingsRPCNotReady)
			a.bumpSettingsRev()
		})
		return
	}
	var rpc *wavesrv.RPC
	for range 50 {
		rpc = a.rpcClient()
		if rpc != nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if rpc == nil {
		a.post(func() {
			st.loading = false
			st.err = a.t(i18n.SettingsRPCNotReady)
			a.bumpSettingsRev()
		})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	reply, err := a.loadFullConfig(ctx, rpc)
	if err != nil {
		a.post(func() {
			st.loading = false
			st.err = err.Error()
			a.bumpSettingsRev()
		})
		return
	}
	a.post(func() {
		st.loading = false
		st.err = ""
		st.saveErr = ""
		a.applyFullConfig(reply.Settings, reply.Version, reply.BuildTime)
		st.settings = cloneSettingsMap(reply.Settings)
		st.initSignals()
		a.syncNativeSettingsSignals(st)
		a.bumpSettingsRev()
	})
}

func cloneSettingsMap(src map[string]any) map[string]any {
	out := make(map[string]any, len(src))
	for key, val := range src {
		out[key] = val
	}
	return out
}

func scalarSettingString(raw any) (string, bool) {
	switch val := raw.(type) {
	case nil:
		return "", true
	case bool:
		return strconv.FormatBool(val), true
	case string:
		return val, true
	case float64:
		return strconv.FormatFloat(val, 'f', -1, 64), true
	case float32:
		return strconv.FormatFloat(float64(val), 'f', -1, 32), true
	case int:
		return strconv.Itoa(val), true
	case int32:
		return strconv.FormatInt(int64(val), 10), true
	case int64:
		return strconv.FormatInt(val, 10), true
	case uint:
		return strconv.FormatUint(uint64(val), 10), true
	case uint32:
		return strconv.FormatUint(uint64(val), 10), true
	case uint64:
		return strconv.FormatUint(val, 10), true
	case json.Number:
		return val.String(), true
	default:
		return "", false
	}
}

func boolSettingString(raw any, fallback bool) bool {
	if value, ok := termBoolValue(raw); ok {
		return value
	}
	return fallback
}

func (st *settingsState) displayValue(spec settingSpec, raw any, exists bool) string {
	if spec.Kind == settingKindBool {
		stored := boolSettingString(raw, strings.EqualFold(spec.Default, "true"))
		if !exists {
			stored = strings.EqualFold(spec.Default, "true")
		}
		if spec.Invert {
			stored = !stored
		}
		return strconv.FormatBool(stored)
	}
	if exists {
		text, ok := scalarSettingString(raw)
		if !ok {
			text = spec.Default
		}
		if spec.Options != nil {
			valid := false
			for _, opt := range spec.Options {
				if opt.Value == text {
					valid = true
					break
				}
			}
			if !valid {
				text = spec.Default
			}
		}
		return text
	}
	return spec.Default
}

func (st *settingsState) initSignals() {
	if st.settings == nil {
		st.settings = map[string]any{}
	}
	for _, spec := range settingsKnownSpecs {
		raw, exists := st.settings[spec.Key]
		text := st.displayValue(spec, raw, exists)
		st.initial[spec.Key] = text
		if spec.Kind == settingKindBool {
			sig := st.bools[spec.Key]
			if sig == nil {
				sig = ui.NewSignal(false)
				st.bools[spec.Key] = sig
			}
			sig.Set(strings.EqualFold(text, "true"))
		} else {
			sig := st.values[spec.Key]
			if sig == nil {
				sig = ui.NewSignal(text)
				st.values[spec.Key] = sig
			}
			sig.Set(text)
		}
	}
	st.dirty.Set(false)
	st.locale = ""
}

func (st *settingsState) currentValue(spec settingSpec) string {
	if spec.Kind == settingKindBool {
		sig := st.bools[spec.Key]
		if sig == nil {
			return "false"
		}
		return strconv.FormatBool(sig.Get())
	}
	sig := st.values[spec.Key]
	if sig == nil {
		return ""
	}
	return sig.Get()
}

func (st *settingsState) updateDirty() {
	if st == nil || st.dirty == nil {
		return
	}
	dirty := false
	for _, spec := range settingsKnownSpecs {
		if st.currentValue(spec) != st.initial[spec.Key] {
			dirty = true
			break
		}
	}
	if dirty != st.dirty.Get() {
		st.dirty.Set(dirty)
	}
}

func (a *App) syncNativeSettingsSignals(st *settingsState) {
	if st == nil {
		return
	}
	if st.autostart != nil && a.Hooks.Autostart != nil {
		st.autostart.Set(a.Hooks.Autostart())
	}
	if st.closeToTray != nil && a.Hooks.CloseToTray != nil {
		st.closeToTray.Set(a.Hooks.CloseToTray())
	}
}

func (a *App) saveSettings(st *settingsState) {
	if st == nil || st.settings == nil {
		return
	}
	updates := make(map[string]any)
	for _, spec := range settingsKnownSpecs {
		current := st.currentValue(spec)
		if current == st.initial[spec.Key] {
			continue
		}
		switch spec.Kind {
		case settingKindBool:
			val, _ := strconv.ParseBool(current)
			if spec.Invert {
				val = !val
			}
			updates[spec.Key] = val
		case settingKindNumber:
			trimmed := strings.TrimSpace(current)
			parsed, err := strconv.ParseFloat(trimmed, 64)
			if err != nil {
				a.post(func() {
					st.saveErr = a.tf(i18n.SettingsInvalidNumber, a.t(spec.Label))
					a.bumpSettingsRev()
				})
				return
			}
			updates[spec.Key] = parsed
		default:
			updates[spec.Key] = current
		}
	}
	if len(updates) == 0 {
		return
	}
	rpc := a.rpcClient()
	if rpc == nil {
		st.saveErr = a.t(i18n.SettingsRPCNotReady)
		a.bumpSettingsRev()
		return
	}
	st.saveErr = ""
	st.saveNotice = ""
	for key, val := range updates {
		st.settings[key] = val
	}
	if raw, ok := updates["app:language"]; ok {
		if lang, ok := raw.(string); ok {
			a.applyLanguageSetting(lang)
		}
	}
	a.applySavedSettings(updates, st)
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		if err := rpc.Call(ctx, "setconfig", updates, nil); err != nil {
			a.post(func() {
				st.saveErr = a.tf(i18n.SettingsSaveFailed, err.Error())
				a.bumpSettingsRev()
			})
			return
		}
		a.post(func() {
			for key, spec := range settingsSpecByKey {
				if _, ok := updates[key]; ok {
					raw, exists := st.settings[key]
					st.initial[key] = st.displayValue(spec, raw, exists)
				}
			}
			st.saveErr = ""
			st.saveNotice = a.t(i18n.SettingsSaved)
			st.dirty.Set(false)
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) reloadSettings(st *settingsState) {
	if st == nil || st.loading {
		return
	}
	st.loading = true
	st.err = ""
	st.saveErr = ""
	st.saveNotice = ""
	a.bumpSettingsRev()
	go a.loadSettings(settingsDialogStateKey, st)
}

func (a *App) openSettings() {
	a.openSettingsDialog()
}

// OpenSettings opens the settings sheet from the native host/tray on the UI
// thread.
func (a *App) OpenSettings() {
	a.post(func() { a.openSettings() })
}

func (a *App) openSettingsDialog() {
	if a.settingsDialogOpen == nil {
		return
	}
	a.settingsDialogOpen.Set(true)
	st := a.ensureSettingsState(settingsDialogStateKey)
	a.syncNativeSettingsSignals(st)
	if !st.loading && st.settings != nil {
		a.bumpSettingsRev()
	}
}

func (a *App) closeSettingsDialog() {
	if a.settingsDialogOpen != nil {
		a.settingsDialogOpen.Set(false)
	}
}

func (a *App) renderSettingsDialog() {
	ui.Dialog(a.settingsDialogOpen, func(panel ui.Element) {
		st := a.ensureSettingsState(settingsDialogStateKey)
		panel.Style(
			s.Width(s.Px(940)), s.MaxWidth(s.Percent(94)),
			s.Height(s.Px(660)), s.MaxHeight(s.Percent(94)),
			s.Padding(0),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(0),
			s.Background(theme.OverlayBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusXL), s.Overflow(s.Clip),
			s.Shadow(theme.OverlayShadow),
		).Label(a.t(i18n.SettingsTitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.BottomBarHeight), s.Padding(0, theme.SpaceLG),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Icon(widgets.Icons.Settings).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD),
				s.TextColor(s.Palette.Accent),
			)
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
				ui.Text(a.t(i18n.SettingsTitle)).Style(
					s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
				)
				ui.Text(a.t(i18n.SettingsSubtitle)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			})
			widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.SettingsReload), func() {
				a.reloadSettings(st)
				a.reloadAgentConfigFiles(st)
			})
			widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), a.closeSettingsDialog)
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0)),
			s.Direction(s.Horizontal), s.Align(s.Stretch),
		).Children(func() {
			a.renderSettingsNav(st)
			ui.Box().Style(s.Width(theme.Hairline), s.Height(s.Fill), s.Background(theme.BorderSubtle))
			ui.Column().Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
				s.Background(s.Palette.Background),
			).Children(func() {
				ui.Dynamic(func() {
					_ = a.settingsRev.Get()
					a.renderSettingsContent(st)
				})
			})
		})
		a.renderSettingsFooter(st)
	})
}

func (a *App) renderSettingsNav(st *settingsState) {
	ui.Column().Style(
		s.Width(s.Px(212)), s.Height(s.Fill),
		s.Padding(theme.SpaceMD, theme.SpaceSM),
		s.Gap(theme.SpaceXS), s.Background(theme.PanelBg),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.ControlMD), s.Padding(0, theme.SpaceSM),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
			s.Background(theme.CardBg), s.Radius(theme.RadiusMD),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Icon(widgets.Icons.Search).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), theme.TextMuted,
			)
			ui.TextInput(st.query).Placeholder(a.t(i18n.SettingsSearch)).
				Label(a.t(i18n.SettingsSearch)).
				Style(s.Grow(1), s.FontSize(theme.FontSM))
		})
		ui.ScrollView().Style(s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0))).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceTiny)).Children(func() {
				ui.Dynamic(func() {
					_ = st.section.Get()
					_ = a.locale.Get()
					if strings.TrimSpace(st.query.Get()) != "" {
						return
					}
					widgets.SectionLabel(a.t(i18n.SettingsNavTerminal)).Style(
						s.Padding(theme.SpaceSM, theme.SpaceSM, theme.SpaceXS, theme.SpaceSM),
					)
					for _, item := range settingsTerminalNav {
						a.renderSettingsNavItem(st, item)
					}
					widgets.SectionLabel(a.t(i18n.SettingsNavZeta)).Style(
						s.Padding(theme.SpaceMD, theme.SpaceSM, theme.SpaceXS, theme.SpaceSM),
					)
					for _, item := range settingsZetaNav {
						a.renderSettingsNavItem(st, item)
					}
				})
			})
		})
	})
}

func (a *App) renderSettingsNavItem(st *settingsState, item settingsNavItem) {
	active := st.section.Get() == item.ID
	rowStyle := s.Of(
		s.Width(s.Fill), s.Height(theme.ControlLG), s.Padding(0, theme.SpaceMD),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Radius(theme.RadiusMD), s.Cursor(s.CursorPointer),
		s.FontSize(theme.FontSM), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
	)
	if active {
		rowStyle = s.Of(
			s.Width(s.Fill), s.Height(theme.ControlLG), s.Padding(0, theme.SpaceMD),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.Radius(theme.RadiusMD), s.Cursor(s.CursorPointer),
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
			s.Background(theme.SmallTabActiveBg), s.TextColor(theme.SmallTabActiveText),
		)
	}
	ui.Row().Style(rowStyle).Role(ui.RoleButton).OnClick(func() {
		st.section.Set(item.ID)
		st.query.Set("")
	}).Children(func() {
		ui.Box().Style(
			s.Width(theme.DotSize), s.Height(theme.DotSize), s.Radius(theme.RadiusPill),
			s.Background(func() s.Color {
				if active {
					return s.Palette.Accent
				}
				return s.Transparent
			}()),
		)
		ui.Text(a.t(item.Label)).Style(s.SingleLine(true))
	})
}

func (a *App) renderSettingsContent(st *settingsState) {
	if st.err != "" {
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.Padding(theme.SpaceXL),
			s.Gap(theme.SpaceMD), s.Align(s.Center), s.Justify(s.Center),
		).Children(func() {
			ui.Icon(widgets.Icons.Warning).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD), s.TextColor(s.Palette.Danger),
			)
			ui.Text(a.t(i18n.SettingsUnavailable)).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold),
			)
			ui.Text(st.err).Selectable().Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
			ui.Button(a.t(i18n.CommonRetry)).OnClick(func() { a.reloadSettings(st); a.reloadAgentConfigFiles(st) })
		})
		return
	}
	if st.loading && st.settings == nil {
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.Padding(theme.SpaceXL),
			s.Align(s.Center), s.Justify(s.Center),
		).Children(func() {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
		})
		return
	}
	query := strings.ToLower(strings.TrimSpace(st.query.Get()))
	if query != "" {
		a.renderSettingsSearchResults(st, query)
		return
	}
	section := st.section.Get()
	for _, item := range append(append([]settingsNavItem{}, settingsTerminalNav...), settingsZetaNav...) {
		if item.ID != section {
			continue
		}
		a.renderSettingsSection(st, item)
		return
	}
	a.renderSettingsSection(st, settingsTerminalNav[0])
}

func (a *App) renderSettingsSection(st *settingsState, item settingsNavItem) {
	title := a.t(item.Label)
	subtitle := ""
	if strings.HasPrefix(item.ID, "terminal-") {
		subtitle = a.t(i18n.SettingsTerminalSectionDesc)
	} else {
		subtitle = a.t(i18n.SettingsZetaSectionDesc)
	}
	ui.ScrollView().Style(
		s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)),
	).Children(func() {
		ui.Column().Style(
			s.Width(s.Fill), s.MaxWidth(s.Px(760)),
			s.Padding(theme.SpaceXL, theme.SpaceXL, theme.SpaceLG, theme.SpaceXL),
			s.Gap(theme.SpaceMD), s.Align(s.Stretch),
		).Children(func() {
			widgets.SectionLabel(strings.ToUpper(a.t(i18n.SettingsNavTerminal) + " · " + title))
			ui.Text(title).Style(
				s.FontSize(theme.Font2XL), s.FontWeight(s.Semibold), s.SingleLine(true),
			)
			ui.Text(subtitle).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
			switch item.Section {
			case "models":
				a.renderAgentConfigFiles(st)
				return
			case "general":
				a.renderNativeToggle(st, a.t(i18n.SettingsStartAtLogin), a.t(i18n.SettingsStartAtLoginDesc), st.autostart, func(v bool) {
					a.setStartAtLogin(st, v)
				})
				a.renderNativeToggle(st, a.t(i18n.SettingsCloseToTray), a.t(i18n.SettingsCloseToTrayDesc), st.closeToTray, func(v bool) {
					a.setCloseToTray(st, v)
				})
			case "browser":
				a.renderBrowserEngineCard()
			}
			for _, spec := range settingsKnownSpecs {
				if spec.Section != item.Section {
					continue
				}
				a.renderSettingsField(st, spec)
			}
		})
	})
}

func (a *App) renderSettingsSearchResults(st *settingsState, query string) {
	ui.ScrollView().Style(
		s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)),
	).Children(func() {
		ui.Column().Style(
			s.Width(s.Fill), s.MaxWidth(s.Px(760)),
			s.Padding(theme.SpaceXL, theme.SpaceXL, theme.SpaceLG, theme.SpaceXL),
			s.Gap(theme.SpaceSM), s.Align(s.Stretch),
		).Children(func() {
			matched := 0
			for _, spec := range settingsKnownSpecs {
				haystack := strings.ToLower(a.t(spec.Label) + " " + a.t(spec.Description))
				if !strings.Contains(haystack, query) {
					continue
				}
				matched++
				a.renderSettingsField(st, spec)
			}
			if matched == 0 {
				ui.Text(a.t(i18n.SettingsNoMatches)).Style(s.FontSize(theme.FontSM), muted)
			}
		})
	})
}

func (a *App) renderSettingsField(st *settingsState, spec settingSpec) {
	label := a.t(spec.Label)
	ui.Effect(func() {
		_ = st.query.Get()
		for _, s := range settingsKnownSpecs {
			_ = st.currentValue(s)
		}
		st.updateDirty()
	})
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceLG), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS)).Children(func() {
				ui.Text(label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Wrap(true))
				if spec.Description != "" {
					ui.Text(a.t(spec.Description)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
				}
			})
			ui.Column().Style(s.MinWidth(s.Px(220)), s.Align(s.End)).Children(func() {
				switch spec.Kind {
				case settingKindBool:
					sig := st.bools[spec.Key]
					ui.Checkbox(sig, "").Label(label).OnChange(func() {
						st.updateDirty()
					})
				case settingKindNumber, settingKindString:
					if len(spec.Options) > 0 {
						options := make([]string, 0, len(spec.Options))
						labels := make([]string, 0, len(spec.Options))
						for _, opt := range spec.Options {
							options = append(options, opt.Value)
							labels = append(labels, a.t(opt.Label))
						}
						sig := st.values[spec.Key]
						idx := ui.NewSignal(optionIndex(options, sig.Peek()))
						ui.Segmented(idx, labels...).Label(label).OnChange(func() {
							i := idx.Peek()
							if i >= 0 && i < len(options) {
								sig.Set(options[i])
								st.updateDirty()
							}
						})
						if len(spec.DisabledOptions) > 0 {
							ui.Row().Style(
								s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.End),
								s.Gap(theme.SpaceXS), s.Wrap(true), s.Width(s.Fill), s.MinWidth(s.Px(0)),
							).Children(func() {
								for _, opt := range spec.DisabledOptions {
									ui.Button(a.t(opt.Label)).Disabled(func() bool { return true }).Style(
										s.FontSize(theme.FontXS), s.TextColor(s.Palette.TextMuted),
									)
								}
							})
						}
						if spec.ReservedNote != "" {
							ui.Text(a.t(spec.ReservedNote)).Style(
								s.FontSize(theme.FontXS), muted, s.TextAlign(s.End), s.Wrap(true),
							)
						}
					} else {
						sig := st.values[spec.Key]
						var input *ui.TextInputElement
						if spec.Key == "term:localshellpath" {
							input = ui.TextInput(sig).Placeholder(a.defaultShellPlaceholder())
						} else {
							input = ui.TextInput(sig)
						}
						input.Label(label).
							Style(s.Width(s.Px(240)), s.FontSize(theme.FontSM)).
							OnChange(func() { st.updateDirty() })
					}
				}
			})
		})
	})
}

func (a *App) defaultShellPlaceholder() string {
	if runtime.GOOS == "windows" {
		return "pwsh"
	}
	return "nu"
}

func (a *App) renderNativeToggle(st *settingsState, label, description string, sig *ui.Signal[bool], onChange func(bool)) {
	if sig == nil {
		return
	}
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceLG), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS)).Children(func() {
				ui.Text(label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Wrap(true))
				ui.Text(description).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
			})
			ui.Checkbox(sig, "").Label(label).OnChange(func() {
				onChange(sig.Peek())
			})
		})
	})
}

func (a *App) setStartAtLogin(st *settingsState, enabled bool) {
	if a.Hooks.SetAutostart == nil {
		if st != nil && st.autostart != nil {
			st.autostart.Set(false)
		}
		return
	}
	if err := a.Hooks.SetAutostart(enabled); err != nil {
		if st != nil {
			st.saveErr = a.tf(i18n.SettingsSaveFailed, err.Error())
			if st.autostart != nil {
				st.autostart.Set(a.Hooks.Autostart())
			}
			a.bumpSettingsRev()
		}
		return
	}
	if st != nil {
		st.saveErr = ""
		st.saveNotice = a.t(i18n.SettingsSaved)
		a.bumpSettingsRev()
	}
}

func (a *App) setCloseToTray(st *settingsState, enabled bool) {
	if a.Hooks.SetCloseToTray == nil {
		if st != nil && st.closeToTray != nil {
			st.closeToTray.Set(true)
		}
		return
	}
	if err := a.Hooks.SetCloseToTray(enabled); err != nil {
		if st != nil {
			st.saveErr = a.tf(i18n.SettingsSaveFailed, err.Error())
			if st.closeToTray != nil {
				st.closeToTray.Set(a.Hooks.CloseToTray())
			}
			a.bumpSettingsRev()
		}
		return
	}
	if st != nil {
		st.saveErr = ""
		st.saveNotice = a.t(i18n.SettingsSaved)
		a.bumpSettingsRev()
	}
}

func (a *App) renderBrowserEngineCard() {
	engine := "WebView"
	platform := runtime.GOOS
	switch platform {
	case "windows":
		engine = a.t(i18n.SettingsBrowserEngineWindows)
	case "linux":
		engine = a.t(i18n.SettingsBrowserEngineLinux)
	}
	available := true
	if a.Win != nil {
		available = mygo.WebViewAvailable()
	}
	status := a.t(i18n.SettingsBrowserUnavailable)
	tone := s.Palette.Danger
	if available {
		status = a.t(i18n.SettingsBrowserAvailable)
		tone = s.Palette.Success
	}
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceXS),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Icon(widgets.Icons.Globe).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), theme.TextMuted,
			)
			ui.Text(a.t(i18n.SettingsBrowserEngine)).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Grow(1),
			)
			ui.Text(status).Style(s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.TextColor(tone))
		})
		ui.Text(engine).Style(s.FontSize(theme.FontSM))
		ui.Text(a.t(i18n.SettingsBrowserEngineDesc)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
	})
}

func optionIndex(options []string, value string) int {
	for i, opt := range options {
		if opt == value {
			return i
		}
	}
	return 0
}

func (a *App) renderSettingsFooter(st *settingsState) {
	ui.Row().Style(
		s.Width(s.Fill), s.Height(theme.BottomBarHeight), s.Padding(0, theme.SpaceLG),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Background(theme.PanelBg),
		s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Dynamic(func() {
			_ = a.settingsRev.Get()
			if st.saveErr != "" {
				ui.Text(st.saveErr).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger),
					s.Grow(1), s.MinWidth(s.Px(0)), s.SingleLine(true),
				)
				return
			}
			if st.saveNotice != "" {
				ui.Text(st.saveNotice).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success),
					s.Grow(1), s.SingleLine(true),
				)
				return
			}
			if st.dirty.Get() {
				ui.Text(a.t(i18n.SettingsUnsaved)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning),
					s.Grow(1), s.SingleLine(true),
				)
				return
			}
			ui.Box().Style(s.Grow(1))
		})
		ui.Button(a.t(i18n.SettingsReset)).Disabled(func() bool { return !st.dirty.Get() }).OnClick(func() {
			st.initSignals()
			st.saveErr = ""
			st.saveNotice = ""
			a.bumpSettingsRev()
		})
		ui.PrimaryButton(a.t(i18n.SettingsSave)).Disabled(func() bool { return !st.dirty.Get() }).OnClick(func() {
			a.saveSettings(st)
		})
	})
}
