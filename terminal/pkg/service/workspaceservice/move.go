// Copyright 2026, Linxira-OS.
// SPDX-License-Identifier: Apache-2.0

package workspaceservice

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/panichandler"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

func (svc *WorkspaceService) MoveTabToNewWindow_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:       "move a tab into its own workspace and new window",
		ArgNames:   []string{"workspaceId", "tabId", "winSize"},
		ReturnDesc: "moveTabToNewWindowRtn",
	}
}

// MoveTabToNewWindow moves a big/workspace tab into a new window. The tab,
// layout and blocks keep their identities so running programs survive.
func (svc *WorkspaceService) MoveTabToNewWindow(ctx context.Context, workspaceId string, tabId string, winSize *waveobj.WinSize) (*wcore.MoveTabToNewWindowRtn, error) {
	ctx, cancelFn := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancelFn()
	ctx = waveobj.ContextWithUpdates(ctx)
	rtn, err := wcore.MoveTabToNewWindow(ctx, workspaceId, tabId, winSize)
	if err != nil {
		return nil, fmt.Errorf("error moving tab: %w", err)
	}
	updates := waveobj.ContextGetUpdatesRtn(ctx)
	wps.Broker.Publish(wps.WaveEvent{Event: wps.Event_WorkspaceUpdate})
	go func() {
		defer func() {
			panichandler.PanicHandler("WorkspaceService:MoveTabToNewWindow:SendUpdateEvents", recover())
		}()
		wps.Broker.SendUpdateEvents(updates)
	}()
	return rtn, nil
}

func (svc *WorkspaceService) MoveSubBlockToNewWindow_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:       "move a pane tab into its own tab and new window",
		ArgNames:   []string{"paneId", "blockId", "winSize"},
		ReturnDesc: "moveSubBlockToNewWindowRtn",
	}
}

// MoveSubBlockToNewWindow moves one small/pane tab into a new window while
// keeping the block controller alive.
func (svc *WorkspaceService) MoveSubBlockToNewWindow(ctx context.Context, paneId string, blockId string, winSize *waveobj.WinSize) (*wcore.MoveSubBlockToNewWindowRtn, error) {
	ctx, cancelFn := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancelFn()
	ctx = waveobj.ContextWithUpdates(ctx)
	rtn, err := wcore.MoveSubBlockToNewWindow(ctx, paneId, blockId, winSize)
	if err != nil {
		return nil, fmt.Errorf("error moving pane tab: %w", err)
	}
	updates := waveobj.ContextGetUpdatesRtn(ctx)
	wps.Broker.Publish(wps.WaveEvent{Event: wps.Event_WorkspaceUpdate})
	go func() {
		defer func() {
			panichandler.PanicHandler("WorkspaceService:MoveSubBlockToNewWindow:SendUpdateEvents", recover())
		}()
		wps.Broker.SendUpdateEvents(updates)
	}()
	return rtn, nil
}
