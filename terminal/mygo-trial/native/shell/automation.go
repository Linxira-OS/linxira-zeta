// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/browser"
)

type webSelectorRequest struct {
	WorkspaceID string `json:"workspaceid"`
	BlockID     string `json:"blockid"`
	TabID       string `json:"tabid"`
	Selector    string `json:"selector"`
	Opts        *struct {
		All   bool `json:"all"`
		Inner bool `json:"inner"`
	} `json:"opts"`
}

type webTabRequest struct {
	WorkspaceID string `json:"workspaceid"`
	BlockID     string `json:"blockid"`
	TabID       string `json:"tabid"`
	URL         string `json:"url"`
	Persist     bool   `json:"persist"`
}

// handleWSHCommand re-homes the Electron main browser automation commands in
// the native host. The agent browser tool invokes these through `wsh web tab`.
func (a *App) handleWSHCommand(ctx context.Context, command string, raw json.RawMessage) (any, error) {
	switch command {
	case "webselector":
		var req webSelectorRequest
		if len(raw) != 0 {
			if err := json.Unmarshal(raw, &req); err != nil {
				return nil, fmt.Errorf("webselector: %w", err)
			}
		}
		if req.BlockID == "" || req.TabID == "" || req.Selector == "" {
			return nil, errors.New("webselector: blockid, tabid and selector are required")
		}
		mgr := a.browserAutomation()
		if mgr == nil {
			return nil, errors.New("webselector: browser manager is not ready")
		}
		all, inner := false, false
		if req.Opts != nil {
			all, inner = req.Opts.All, req.Opts.Inner
		}
		return mgr.WebSelector(ctx, req.BlockID, req.TabID, req.Selector, all, inner)
	case "webtablist":
		var req webTabRequest
		if len(raw) != 0 {
			if err := json.Unmarshal(raw, &req); err != nil {
				return nil, fmt.Errorf("webtablist: %w", err)
			}
		}
		if req.BlockID == "" {
			return nil, errors.New("webtablist: blockid is required")
		}
		mgr := a.browserAutomation()
		if mgr == nil {
			return nil, errors.New("webtablist: browser manager is not ready")
		}
		tabs := mgr.ListTabs(req.BlockID)
		if tabs == nil {
			tabs = []browser.TabInfo{}
		}
		return tabs, nil
	case "webtabopen":
		var req webTabRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, fmt.Errorf("webtabopen: %w", err)
		}
		if req.BlockID == "" {
			return nil, errors.New("webtabopen: blockid is required")
		}
		mgr := a.browserAutomation()
		if mgr == nil {
			return nil, errors.New("webtabopen: browser manager is not ready")
		}
		url := req.URL
		if url == "" {
			url = "about:blank"
		}
		return mgr.OpenTab(req.BlockID, url, req.Persist)
	case "webtabclose":
		var req webTabRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, fmt.Errorf("webtabclose: %w", err)
		}
		if req.BlockID == "" || req.TabID == "" {
			return nil, errors.New("webtabclose: blockid and tabid are required")
		}
		mgr := a.browserAutomation()
		if mgr == nil {
			return nil, errors.New("webtabclose: browser manager is not ready")
		}
		return mgr.CloseTab(req.BlockID, req.TabID)
	case "webtabactivate":
		var req webTabRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, fmt.Errorf("webtabactivate: %w", err)
		}
		if req.BlockID == "" || req.TabID == "" {
			return nil, errors.New("webtabactivate: blockid and tabid are required")
		}
		mgr := a.browserAutomation()
		if mgr == nil {
			return nil, errors.New("webtabactivate: browser manager is not ready")
		}
		return mgr.ActivateTab(req.BlockID, req.TabID)
	case "webtabpersist":
		var req webTabRequest
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, fmt.Errorf("webtabpersist: %w", err)
		}
		if req.BlockID == "" || req.TabID == "" {
			return nil, errors.New("webtabpersist: blockid and tabid are required")
		}
		mgr := a.browserAutomation()
		if mgr == nil {
			return nil, errors.New("webtabpersist: browser manager is not ready")
		}
		return mgr.PersistTab(req.BlockID, req.TabID, req.Persist)
	default:
		return nil, fmt.Errorf("command %q not implemented", command)
	}
}
