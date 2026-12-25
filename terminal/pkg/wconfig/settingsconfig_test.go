// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wconfig

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// A false terminal:disablewebgl is the explicit WebGL opt-in. The field must
// therefore be a pointer: a plain bool with omitempty is dropped from the
// GetFullConfig JSON payload, making the frontend unable to distinguish
// "user chose false" from "setting absent".
func TestDefaultAgentRendererIsTui(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.AgentRenderer != "tui" {
		t.Fatalf("default agent:renderer = %q, want tui", fullConfig.Settings.AgentRenderer)
	}
}

func TestDefaultWindowLayoutIsTiled(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.WindowLayout != "tiled" {
		t.Fatalf("default window:layout = %q, want tiled", fullConfig.Settings.WindowLayout)
	}
}

func TestWindowLayoutValueSurvivesFullConfig(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})
	if err := os.WriteFile(filepath.Join(configDir, SettingsFile), []byte(`{"window:layout": "studio"}`), 0o600); err != nil {
		t.Fatalf("write settings.json: %v", err)
	}

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.WindowLayout != "studio" {
		t.Fatalf("window:layout = %q, want studio", fullConfig.Settings.WindowLayout)
	}

	data, err := json.Marshal(fullConfig)
	if err != nil {
		t.Fatalf("marshal full config: %v", err)
	}
	var payload struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatalf("unmarshal full config: %v", err)
	}
	if got := payload.Settings[ConfigKey_WindowLayout]; got != "studio" {
		t.Fatalf("window:layout payload = %v, want studio", got)
	}
}

func TestTermDisableWebGlFalseSurvivesFullConfig(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})
	if err := os.WriteFile(filepath.Join(configDir, SettingsFile), []byte(`{"term:disablewebgl": false}`), 0o600); err != nil {
		t.Fatalf("write settings.json: %v", err)
	}

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.TermDisableWebGl == nil {
		t.Fatal("term:disablewebgl is nil after merge; explicit false was lost")
	}
	if *fullConfig.Settings.TermDisableWebGl {
		t.Fatalf("term:disablewebgl = true, want false")
	}

	data, err := json.Marshal(fullConfig)
	if err != nil {
		t.Fatalf("marshal full config: %v", err)
	}
	var payload struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatalf("unmarshal full config: %v", err)
	}
	value, ok := payload.Settings["term:disablewebgl"]
	if !ok {
		t.Fatal("term:disablewebgl omitted from full config JSON; frontend cannot see the opt-in")
	}
	if value != false {
		t.Fatalf("term:disablewebgl = %v, want false", value)
	}
}
