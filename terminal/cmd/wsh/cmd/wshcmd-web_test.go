// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"encoding/json"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestPickWebBlockID(t *testing.T) {
	entries := []wshrpc.BlocksListEntry{
		{TabId: "tab-a", BlockId: "term-1", Meta: waveobj.MetaMapType{waveobj.MetaKey_View: "term"}},
		{TabId: "tab-a", BlockId: "no-meta"},
		{TabId: "tab-a", BlockId: "web-1", Meta: waveobj.MetaMapType{waveobj.MetaKey_View: "web"}},
		{TabId: "tab-a", BlockId: "web-2", Meta: waveobj.MetaMapType{waveobj.MetaKey_View: "web"}},
		{TabId: "tab-b", BlockId: "web-b", Meta: waveobj.MetaMapType{waveobj.MetaKey_View: "web"}},
	}

	if got := pickWebBlockID(entries, "tab-a"); got != "web-1" {
		t.Fatalf("pickWebBlockID(tab-a) = %q, want web-1", got)
	}
	if got := pickWebBlockID(entries, "tab-b"); got != "web-b" {
		t.Fatalf("pickWebBlockID(tab-b) = %q, want web-b", got)
	}
	if got := pickWebBlockID(entries, "tab-missing"); got != "" {
		t.Fatalf("pickWebBlockID(tab-missing) = %q, want empty", got)
	}
}

func TestCommandWebTabInfoJSONFields(t *testing.T) {
	info := wshrpc.CommandWebTabInfo{
		BlockId:       "block-1",
		TabId:         "tab-1",
		TargetId:      "target-1",
		WebContentsId: 42,
		Url:           "about:blank",
	}
	barr, err := json.Marshal(info)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var fields map[string]any
	if err := json.Unmarshal(barr, &fields); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	for _, key := range []string{"blockid", "tabid", "targetid", "webcontentsid"} {
		if _, ok := fields[key]; !ok {
			t.Fatalf("JSON is missing %q: %s", key, string(barr))
		}
	}
}
