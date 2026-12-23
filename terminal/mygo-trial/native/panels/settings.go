// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"fmt"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// SettingKind is a native settings control type.
type SettingKind int

const (
	SettingToggle SettingKind = iota
	SettingText
	SettingNumber
	SettingSelect
	SettingAction
	SettingReadOnly
)

// SettingField describes one named setting.
type SettingField struct {
	Key         string
	Label       string
	Description string
	Kind        SettingKind
	// Initial string form of the value ("true"/"false" for toggles, option
	// name for selects, numeric text for numbers, text otherwise).
	Value string
	// Options holds the stored values of a select; OptionLabels, when set
	// to the same length, holds the localized labels shown for them.
	Options      []string
	OptionLabels []string
	OnChange     func(key, value string)
}

// SettingsSection groups fields under a heading.
type SettingsSection struct {
	Title  string
	Fields []SettingField
}

// SettingsLabels holds the localized chrome strings of a settings form.
type SettingsLabels struct {
	FilterPlaceholder string
	NoMatches         string
	UnsavedChanges    string
	Reset             string
	Save              string
}

func defaultSettingsLabels() SettingsLabels {
	return SettingsLabels{
		FilterPlaceholder: "Filter settings",
		NoMatches:         "No settings match",
		UnsavedChanges:    "Unsaved changes",
		Reset:             "Reset",
		Save:              "Save",
	}
}

// SettingsModel is a reactive native settings form with dirty tracking.
type SettingsModel struct {
	sections []SettingsSection
	values   map[string]*ui.Signal[string]
	bools    map[string]*ui.Signal[bool]
	initial  map[string]string
	dirty    *ui.Signal[bool]
	query    *ui.Signal[string]
	onSave   func(map[string]string)
	onReset  func()
	labels   SettingsLabels
}

// NewSettingsModel builds a form model. onSave receives current string values.
func NewSettingsModel(sections []SettingsSection, onSave func(map[string]string)) *SettingsModel {
	m := &SettingsModel{
		sections: sections, values: make(map[string]*ui.Signal[string]),
		bools: make(map[string]*ui.Signal[bool]), initial: make(map[string]string),
		dirty: ui.NewSignal(false), query: ui.NewSignal(""), onSave: onSave,
		labels: defaultSettingsLabels(),
	}
	for _, sec := range sections {
		for _, f := range sec.Fields {
			m.initial[f.Key] = f.Value
			switch f.Kind {
			case SettingToggle:
				sig := ui.NewSignal(strings.EqualFold(strings.TrimSpace(f.Value), "true"))
				m.bools[f.Key] = sig
			case SettingText, SettingNumber, SettingSelect:
				sig := ui.NewSignal(f.Value)
				m.values[f.Key] = sig
			}
		}
	}
	return m
}

func (m *SettingsModel) updateDirty() {
	// Called from view effects, where signals are tracked.
	dirty := false
	for key, sig := range m.values {
		if sig.Get() != m.initial[key] {
			dirty = true
			break
		}
	}
	if !dirty {
		for key, sig := range m.bools {
			want := strings.EqualFold(strings.TrimSpace(m.initial[key]), "true")
			if sig.Get() != want {
				dirty = true
				break
			}
		}
	}
	m.dirty.Set(dirty)
}

// SetLabels overrides the form's localized chrome strings. Empty fields keep
// the previous labels.
func (m *SettingsModel) SetLabels(labels SettingsLabels) {
	if labels.FilterPlaceholder != "" {
		m.labels.FilterPlaceholder = labels.FilterPlaceholder
	}
	if labels.NoMatches != "" {
		m.labels.NoMatches = labels.NoMatches
	}
	if labels.UnsavedChanges != "" {
		m.labels.UnsavedChanges = labels.UnsavedChanges
	}
	if labels.Reset != "" {
		m.labels.Reset = labels.Reset
	}
	if labels.Save != "" {
		m.labels.Save = labels.Save
	}
}

// Values returns the current string value map.
func (m *SettingsModel) Values() map[string]string {
	out := make(map[string]string)
	for key, sig := range m.values {
		out[key] = sig.Peek()
	}
	for key, sig := range m.bools {
		out[key] = fmt.Sprintf("%t", sig.Peek())
	}
	return out
}

// Dirty reports whether any field changed.
func (m *SettingsModel) Dirty() bool { return m.dirty.Peek() }

// SetQuery filters the rendered settings by key, label and description.
func (m *SettingsModel) SetQuery(q string) { m.query.Set(q) }

// Query returns the current filter text.
func (m *SettingsModel) Query() string { return m.query.Peek() }

// Save invokes onSave with the current values.
func (m *SettingsModel) Save() {
	vals := m.Values()
	if m.onSave != nil {
		m.onSave(vals)
	}
	for k, v := range vals {
		m.initial[k] = v
	}
	m.dirty.Set(false)
}

// Reset restores initial values.
func (m *SettingsModel) Reset() {
	for key, val := range m.initial {
		if sig := m.values[key]; sig != nil {
			sig.Set(val)
		}
		if sig := m.bools[key]; sig != nil {
			sig.Set(strings.EqualFold(strings.TrimSpace(val), "true"))
		}
	}
	m.dirty.Set(false)
	if m.onReset != nil {
		m.onReset()
	}
}

// View renders the settings form natively.
func (m *SettingsModel) View(saveLabel string) ui.Element {
	if saveLabel == "" {
		saveLabel = m.labels.Save
	}
	return ui.Column().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(s.Palette.Background), s.Align(s.Stretch),
	).Children(func() {
		ui.Effect(m.updateDirty)
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.ToolbarHeight), s.Padding(0, theme.SpaceLG),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.Background(theme.ToolbarBg),
			s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Icon(widgets.Icons.Search).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), theme.TextMuted,
			)
			ui.TextInput(m.query).Placeholder(m.labels.FilterPlaceholder).
				Style(s.Grow(1), s.FontSize(theme.FontSM))
		})
		ui.ScrollView().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0))).Children(func() {
			ui.Dynamic(func() {
				query := strings.ToLower(strings.TrimSpace(m.query.Get()))
				matched := false
				ui.Column().Style(
					s.Width(s.Fill), s.MaxWidth(theme.SettingsMaxWidth),
					s.Padding(theme.SpaceLG, theme.SpaceXL), s.Gap(theme.SpaceLG), s.Align(s.Stretch),
				).Children(func() {
					for _, sec := range m.sections {
						sec := sec
						fields := make([]SettingField, 0, len(sec.Fields))
						for _, f := range sec.Fields {
							if query != "" && !strings.Contains(strings.ToLower(f.Key+" "+f.Label+" "+f.Description), query) {
								continue
							}
							fields = append(fields, f)
						}
						if len(fields) == 0 {
							continue
						}
						matched = true
						ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch)).Children(func() {
							if sec.Title != "" {
								widgets.SectionLabel(sec.Title)
							}
							for _, f := range fields {
								f := f
								ui.Column().Style(
									s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
									s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
									s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
									s.Gap(theme.SpaceXS), s.Align(s.Stretch),
								).Children(func() {
									switch f.Kind {
									case SettingToggle:
										sig := m.bools[f.Key]
										ui.Checkbox(sig, f.Label).OnChange(func() {
											if f.OnChange != nil {
												f.OnChange(f.Key, fmt.Sprintf("%t", sig.Peek()))
											}
										})
									case SettingText:
										ui.Text(f.Label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium))
										sig := m.values[f.Key]
										ui.TextInput(sig).Style(s.Width(s.Fill), s.FontSize(theme.FontSM)).OnChange(func() {
											if f.OnChange != nil {
												f.OnChange(f.Key, sig.Peek())
											}
										})
									case SettingNumber:
										ui.Text(f.Label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium))
										sig := m.values[f.Key]
										ui.TextInput(sig).Style(s.Width(s.Fill), s.FontSize(theme.FontSM)).OnChange(func() {
											if f.OnChange != nil {
												f.OnChange(f.Key, sig.Peek())
											}
										})
									case SettingSelect:
										ui.Text(f.Label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium))
										idx := ui.NewSignal(optionIndex(f.Options, m.values[f.Key].Peek()))
										labels := f.Options
										if len(f.OptionLabels) == len(f.Options) {
											labels = f.OptionLabels
										}
										ui.Segmented(idx, labels...).Label(f.Label).OnChange(func() {
											i := idx.Peek()
											if i >= 0 && i < len(f.Options) {
												m.values[f.Key].Set(f.Options[i])
												if f.OnChange != nil {
													f.OnChange(f.Key, f.Options[i])
												}
											}
										})
									case SettingAction:
										ui.Button(f.Label).OnClick(func() {
											if f.OnChange != nil {
												f.OnChange(f.Key, "")
											}
										})
									case SettingReadOnly:
										if f.Label != "" {
											ui.Text(f.Label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium))
										}
										ui.Text(f.Value).Selectable().Style(s.FontSize(theme.FontXS), theme.TextMuted)
									}
									if f.Description != "" {
										ui.Text(f.Description).Style(s.FontSize(theme.FontXS), theme.TextMuted)
									}
								})
							}
						})
					}
					if !matched {
						ui.Text(m.labels.NoMatches).Style(
							s.FontSize(theme.FontSM), theme.TextMuted,
						)
					}
				})
			})
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.BottomBarHeight), s.Padding(0, theme.SpaceLG),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.Background(theme.PanelBg),
			s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Text(m.labels.UnsavedChanges).Style(s.Dynamic(func() s.Attr {
				if m.dirty.Get() {
					return s.Of(s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning))
				}
				return s.Of(s.FontSize(theme.FontXS), s.Opacity(0))
			}))
			ui.Spacer()
			ui.Button(m.labels.Reset).Disabled(func() bool { return !m.dirty.Get() }).OnClick(m.Reset)
			ui.PrimaryButton(saveLabel).Disabled(func() bool { return !m.dirty.Get() }).OnClick(m.Save)
		})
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
