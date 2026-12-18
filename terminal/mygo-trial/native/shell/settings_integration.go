// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"sort"
	"strconv"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

type settingsState struct {
	loading bool
	err     string
	model   *panels.SettingsModel
	kinds   map[string]bool // true when the value was a boolean
}

type fullConfigReply struct {
	Settings map[string]any `json:"settings"`
}

func (a *App) renderSettingsBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if a.settingsStates == nil {
		a.settingsStates = make(map[string]*settingsState)
	}
	st := a.settingsStates[block.OID]
	if st == nil {
		st = &settingsState{loading: true, kinds: make(map[string]bool)}
		a.settingsStates[block.OID] = st
		go a.loadSettings(block.OID, st)
	}
	header := func() {
		widgets.PageHeader(blockTitleText(snap, block.OID), "wavesrv configuration")
	}
	if st.err != "" {
		ui.Column().Style(blockStyle).Children(func() {
			header()
			ui.Column().Style(s.Width(s.Fill), s.Grow(1), s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM)).Children(func() {
				ui.Text("Settings unavailable").Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold))
				ui.Text(st.err).Style(muted, s.FontSize(theme.FontSM)).Selectable()
				ui.Button("Retry").OnClick(func() {
					st.err = ""
					st.loading = true
					go a.loadSettings(block.OID, st)
				})
			})
		})
		return
	}
	if st.model == nil {
		ui.Column().Style(blockStyle).Children(func() {
			header()
			ui.Column().Style(s.Width(s.Fill), s.Grow(1), s.Padding(theme.SpaceXL)).Children(func() {
				ui.Text("Loading settings…").Style(muted, s.FontSize(theme.FontSM))
			})
		})
		return
	}
	ui.Column().Style(blockStyle).Children(func() {
		header()
		ui.Column().Style(blockContentStyle).Children(func() {
			st.model.View("Save settings")
		})
	})
}

func (a *App) loadSettings(blockID string, st *settingsState) {
	var rpc *wavesrv.RPC
	for i := 0; i < 50; i++ {
		rpc = a.rpcClient()
		if rpc != nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if rpc == nil {
		a.post(func() {
			st.loading = false
			st.err = "wavesrv connection is not ready"
		})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	var reply fullConfigReply
	if err := rpc.Call(ctx, "getfullconfig", nil, &reply); err != nil {
		a.post(func() {
			st.loading = false
			st.err = err.Error()
		})
		return
	}
	a.post(func() {
		st.loading = false
		st.err = ""
		st.model, st.kinds = buildSettingsModel(reply.Settings, func(vals map[string]string) {
			a.saveSettings(st, vals)
		})
	})
}

func (a *App) saveSettings(st *settingsState, vals map[string]string) {
	rpc := a.rpcClient()
	if rpc == nil {
		a.post(func() { st.err = "wavesrv connection is not ready" })
		return
	}
	updates := make(map[string]any)
	for key, val := range vals {
		if st.kinds[key] {
			updates[key] = strings.EqualFold(val, "true")
		} else {
			updates[key] = val
		}
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		if err := rpc.Call(ctx, "setconfig", updates, nil); err != nil {
			a.post(func() { st.err = err.Error() })
		}
	}()
}

func buildSettingsModel(settings map[string]any, onSave func(map[string]string)) (*panels.SettingsModel, map[string]bool) {
	keys := make([]string, 0, len(settings))
	for k, v := range settings {
		switch v.(type) {
		case bool, string, float64:
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	fields := make([]panels.SettingField, 0, len(keys))
	kinds := make(map[string]bool, len(keys))
	for _, key := range keys {
		switch v := settings[key].(type) {
		case bool:
			kinds[key] = true
			fields = append(fields, panels.SettingField{
				Key: key, Label: key, Kind: panels.SettingToggle, Value: strconv.FormatBool(v),
			})
		case string:
			fields = append(fields, panels.SettingField{
				Key: key, Label: key, Kind: panels.SettingText, Value: v,
			})
		case float64:
			fields = append(fields, panels.SettingField{
				Key: key, Label: key, Kind: panels.SettingText,
				Value: strconv.FormatFloat(v, 'f', -1, 64),
			})
		}
	}
	model := panels.NewSettingsModel([]panels.SettingsSection{{
		Title: "Settings (settings.json)", Fields: fields,
	}}, onSave)
	return model, kinds
}
