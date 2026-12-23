// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

package cmd

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
	"github.com/wavetermdev/waveterm/pkg/wshutil"
)

var webCmd = &cobra.Command{
	Use:               "web [open|get|set|tab]",
	Short:             "web commands",
	PersistentPreRunE: preRunSetupRpcClient,
}

var webOpenCmd = &cobra.Command{
	Use:   "open url",
	Short: "open a url a web widget",
	Args:  cobra.ExactArgs(1),
	RunE:  webOpenRun,
}

var webGetCmd = &cobra.Command{
	Use:    "get [--inner] [--all] [--json] css-selector",
	Short:  "get the html for a css selector",
	Args:   cobra.ExactArgs(1),
	Hidden: true,
	RunE:   webGetRun,
}

var webGetInner bool
var webGetAll bool
var webGetJson bool
var webOpenMagnified bool
var webOpenReplaceBlock string

var webTabCmd = &cobra.Command{
	Use:   "tab [open|close|activate|list|persist]",
	Short: "control browser tabs inside a web block",
}

var webTabOpenCmd = &cobra.Command{
	Use:   "open [url]",
	Short: "open a browser tab in the web block's tab strip",
	Args:  cobra.MaximumNArgs(1),
	RunE:  webTabOpenRun,
}

var webTabCloseCmd = &cobra.Command{
	Use:   "close tabid",
	Short: "close a browser tab",
	Args:  cobra.ExactArgs(1),
	RunE:  webTabCloseRun,
}

var webTabActivateCmd = &cobra.Command{
	Use:   "activate tabid",
	Short: "activate a browser tab",
	Args:  cobra.ExactArgs(1),
	RunE:  webTabActivateRun,
}

var webTabListCmd = &cobra.Command{
	Use:   "list",
	Short: "list browser tabs in the web block",
	Args:  cobra.NoArgs,
	RunE:  webTabListRun,
}

var webTabPersistCmd = &cobra.Command{
	Use:   "persist tabid",
	Short: "keep a browser tab after the agent session ends",
	Args:  cobra.ExactArgs(1),
	RunE:  webTabPersistRun,
}

var webTabJSON bool
var webTabOpenPersist bool
var webTabPersistOff bool

func init() {
	webOpenCmd.Flags().BoolVarP(&webOpenMagnified, "magnified", "m", false, "open view in magnified mode")
	webOpenCmd.Flags().StringVarP(&webOpenReplaceBlock, "replace", "r", "", "replace block")
	webCmd.AddCommand(webOpenCmd)
	webGetCmd.Flags().BoolVarP(&webGetInner, "inner", "", false, "get inner html (instead of outer)")
	webGetCmd.Flags().BoolVarP(&webGetAll, "all", "", false, "get all matches (querySelectorAll)")
	webGetCmd.Flags().BoolVarP(&webGetJson, "json", "", false, "output as json")
	webCmd.AddCommand(webGetCmd)
	webTabCmd.PersistentFlags().BoolVar(&webTabJSON, "json", false, "output as json")
	webTabOpenCmd.Flags().BoolVar(&webTabOpenPersist, "persist", false, "keep the tab after the agent session ends")
	webTabPersistCmd.Flags().BoolVar(&webTabPersistOff, "off", false, "clear the persist flag")
	webTabCmd.AddCommand(webTabOpenCmd)
	webTabCmd.AddCommand(webTabCloseCmd)
	webTabCmd.AddCommand(webTabActivateCmd)
	webTabCmd.AddCommand(webTabListCmd)
	webTabCmd.AddCommand(webTabPersistCmd)
	webCmd.AddCommand(webTabCmd)
	rootCmd.AddCommand(webCmd)
}

func webGetRun(cmd *cobra.Command, args []string) error {
	fullORef, err := resolveBlockArg()
	if err != nil {
		return fmt.Errorf("resolving blockid: %w", err)
	}
	blockInfo, err := wshclient.BlockInfoCommand(RpcClient, fullORef.OID, nil)
	if err != nil {
		return fmt.Errorf("getting block info: %w", err)
	}
	if blockInfo.Block.Meta.GetString(waveobj.MetaKey_View, "") != "web" {
		return fmt.Errorf("block %s is not a web block", fullORef.OID)
	}
	data := wshrpc.CommandWebSelectorData{
		WorkspaceId: blockInfo.WorkspaceId,
		BlockId:     fullORef.OID,
		TabId:       blockInfo.TabId,
		Selector:    args[0],
		Opts: &wshrpc.WebSelectorOpts{
			Inner: webGetInner,
			All:   webGetAll,
		},
	}
	output, err := wshclient.WebSelectorCommand(RpcClient, data, &wshrpc.RpcOpts{
		Route:   wshutil.ElectronRoute,
		Timeout: 5000,
	})
	if err != nil {
		return err
	}
	if webGetJson {
		barr, err := json.MarshalIndent(output, "", "  ")
		if err != nil {
			return fmt.Errorf("json encoding: %w", err)
		}
		WriteStdout("%s\n", string(barr))
	} else {
		for _, item := range output {
			WriteStdout("%s\n", item)
		}
	}
	return nil
}

func webOpenRun(cmd *cobra.Command, args []string) (rtnErr error) {
	defer func() {
		sendActivity("web", rtnErr == nil)
	}()

	var replaceBlockORef *waveobj.ORef
	if webOpenReplaceBlock != "" {
		var err error
		replaceBlockORef, err = resolveSimpleId(webOpenReplaceBlock)
		if err != nil {
			return fmt.Errorf("resolving -r blockid: %w", err)
		}
	}
	if replaceBlockORef != nil && webOpenMagnified {
		return fmt.Errorf("cannot use --replace and --magnified together")
	}

	tabId := getTabIdFromEnv()
	if tabId == "" {
		return fmt.Errorf("no WAVETERM_TABID env var set")
	}

	wshCmd := wshrpc.CommandCreateBlockData{
		TabId: tabId,
		BlockDef: &waveobj.BlockDef{
			Meta: map[string]any{
				waveobj.MetaKey_View: "web",
				waveobj.MetaKey_Url:  args[0],
			},
		},
		Magnified: webOpenMagnified,
		Focused:   true,
	}
	if replaceBlockORef != nil {
		wshCmd.TargetBlockId = replaceBlockORef.OID
		wshCmd.TargetAction = wshrpc.CreateBlockAction_Replace
	}
	oref, err := wshclient.CreateBlockCommand(RpcClient, wshCmd, nil)
	if err != nil {
		return fmt.Errorf("creating block: %w", err)
	}
	WriteStdout("created block %s\n", oref)
	return nil
}

// webTabHost is the web block whose tab strip a tab command drives. The
// renderer owns the tabs themselves; this only resolves where they live.
type webTabHost struct {
	WorkspaceId string
	BlockId     string
	TabId       string
}

const webTabRpcTimeoutMs = 20000

// pickWebBlockID returns the first web block in tabId, in the stable order
// BlocksListCommand reports. Split out for tests.
func pickWebBlockID(entries []wshrpc.BlocksListEntry, tabId string) string {
	for _, entry := range entries {
		if tabId != "" && entry.TabId != tabId {
			continue
		}
		if entry.Meta == nil {
			continue
		}
		if entry.Meta.GetString(waveobj.MetaKey_View, "") == "web" {
			return entry.BlockId
		}
	}
	return ""
}

// resolveWebTabHost resolves the web block an agent's shell targets. The
// caller's WAVETERM_BLOCKID is a terminal block, so a plain block lookup is
// not enough: when that block is not a web block, the first web block in the
// same Terminal tab hosts the tabs. An open creates one when the tab has none.
func resolveWebTabHost(createIfMissing bool) (*webTabHost, error) {
	if blockArg != "" {
		oref, err := resolveBlockArgWithOverride("")
		if err != nil {
			return nil, err
		}
		blockInfo, err := wshclient.BlockInfoCommand(RpcClient, oref.OID, nil)
		if err != nil {
			return nil, fmt.Errorf("getting block info: %w", err)
		}
		return webTabHostForBlock(blockInfo, oref.OID, createIfMissing)
	}
	if envBlockId := os.Getenv("WAVETERM_BLOCKID"); envBlockId != "" {
		blockInfo, err := wshclient.BlockInfoCommand(RpcClient, envBlockId, nil)
		if err != nil {
			return nil, fmt.Errorf("getting block info: %w", err)
		}
		return webTabHostForBlock(blockInfo, envBlockId, createIfMissing)
	}
	workspaceId := os.Getenv("WAVETERM_WORKSPACEID")
	tabId := getTabIdFromEnv()
	if workspaceId == "" || tabId == "" {
		return nil, fmt.Errorf("no WAVETERM_BLOCKID or WAVETERM_WORKSPACEID/WAVETERM_TABID env vars set")
	}
	return findWebTabHost(workspaceId, tabId, createIfMissing)
}

func webTabHostForBlock(blockInfo *wshrpc.BlockInfoData, fallbackBlockId string, createIfMissing bool) (*webTabHost, error) {
	if blockInfo == nil {
		return nil, fmt.Errorf("block info unavailable")
	}
	blockId := blockInfo.BlockId
	if blockId == "" {
		blockId = fallbackBlockId
	}
	view := ""
	if blockInfo.Block != nil {
		view = blockInfo.Block.Meta.GetString(waveobj.MetaKey_View, "")
	}
	if view == "web" {
		return &webTabHost{WorkspaceId: blockInfo.WorkspaceId, BlockId: blockId, TabId: blockInfo.TabId}, nil
	}
	return findWebTabHost(blockInfo.WorkspaceId, blockInfo.TabId, createIfMissing)
}

func findWebTabHost(workspaceId string, tabId string, createIfMissing bool) (*webTabHost, error) {
	if workspaceId == "" || tabId == "" {
		return nil, fmt.Errorf("cannot locate a web block without a workspace and Terminal tab")
	}
	entries, err := wshclient.BlocksListCommand(RpcClient, wshrpc.BlocksListRequest{WorkspaceId: workspaceId}, nil)
	if err != nil {
		return nil, fmt.Errorf("listing blocks: %w", err)
	}
	if blockId := pickWebBlockID(entries, tabId); blockId != "" {
		return &webTabHost{WorkspaceId: workspaceId, BlockId: blockId, TabId: tabId}, nil
	}
	if !createIfMissing {
		return nil, fmt.Errorf("tab %s has no web block to host browser tabs", tabId)
	}
	oref, err := wshclient.CreateBlockCommand(RpcClient, wshrpc.CommandCreateBlockData{
		TabId: tabId,
		BlockDef: &waveobj.BlockDef{
			Meta: map[string]any{
				waveobj.MetaKey_View: "web",
				waveobj.MetaKey_Url:  "about:blank",
			},
		},
		Focused: false,
	}, nil)
	if err != nil {
		return nil, fmt.Errorf("creating web block: %w", err)
	}
	return &webTabHost{WorkspaceId: workspaceId, BlockId: oref.OID, TabId: tabId}, nil
}

func webTabRpcOpts() *wshrpc.RpcOpts {
	return &wshrpc.RpcOpts{Route: wshutil.ElectronRoute, Timeout: webTabRpcTimeoutMs}
}

func writeWebTabInfo(info wshrpc.CommandWebTabInfo) error {
	if webTabJSON {
		barr, err := json.MarshalIndent(info, "", "  ")
		if err != nil {
			return fmt.Errorf("json encoding: %w", err)
		}
		WriteStdout("%s\n", string(barr))
		return nil
	}
	active := ""
	if info.Active {
		active = " active"
	}
	WriteStdout("blockid=%s tabid=%s targetid=%s webcontentsid=%d%s %s\n",
		info.BlockId, info.TabId, info.TargetId, info.WebContentsId, active, info.Url)
	return nil
}

func writeWebTabList(infos []wshrpc.CommandWebTabInfo) error {
	if webTabJSON {
		barr, err := json.MarshalIndent(infos, "", "  ")
		if err != nil {
			return fmt.Errorf("json encoding: %w", err)
		}
		WriteStdout("%s\n", string(barr))
		return nil
	}
	for _, info := range infos {
		active := ""
		if info.Active {
			active = " active"
		}
		WriteStdout("blockid=%s tabid=%s targetid=%s webcontentsid=%d%s %s\n",
			info.BlockId, info.TabId, info.TargetId, info.WebContentsId, active, info.Url)
	}
	return nil
}

func webTabOpenRun(cmd *cobra.Command, args []string) error {
	url := "about:blank"
	if len(args) > 0 && strings.TrimSpace(args[0]) != "" {
		url = args[0]
	}
	host, err := resolveWebTabHost(true)
	if err != nil {
		return err
	}
	info, err := wshclient.WebTabOpenCommand(RpcClient, wshrpc.CommandWebTabData{
		WorkspaceId: host.WorkspaceId,
		BlockId:     host.BlockId,
		Url:         url,
		Persist:     webTabOpenPersist,
	}, webTabRpcOpts())
	if err != nil {
		return err
	}
	return writeWebTabInfo(info)
}

func webTabCloseRun(cmd *cobra.Command, args []string) error {
	host, err := resolveWebTabHost(false)
	if err != nil {
		return err
	}
	info, err := wshclient.WebTabCloseCommand(RpcClient, wshrpc.CommandWebTabData{
		WorkspaceId: host.WorkspaceId,
		BlockId:     host.BlockId,
		TabId:       args[0],
	}, webTabRpcOpts())
	if err != nil {
		return err
	}
	return writeWebTabInfo(info)
}

func webTabActivateRun(cmd *cobra.Command, args []string) error {
	host, err := resolveWebTabHost(false)
	if err != nil {
		return err
	}
	info, err := wshclient.WebTabActivateCommand(RpcClient, wshrpc.CommandWebTabData{
		WorkspaceId: host.WorkspaceId,
		BlockId:     host.BlockId,
		TabId:       args[0],
	}, webTabRpcOpts())
	if err != nil {
		return err
	}
	return writeWebTabInfo(info)
}

func webTabListRun(cmd *cobra.Command, args []string) error {
	host, err := resolveWebTabHost(false)
	if err != nil {
		return err
	}
	infos, err := wshclient.WebTabListCommand(RpcClient, wshrpc.CommandWebTabData{
		WorkspaceId: host.WorkspaceId,
		BlockId:     host.BlockId,
	}, webTabRpcOpts())
	if err != nil {
		return err
	}
	return writeWebTabList(infos)
}

func webTabPersistRun(cmd *cobra.Command, args []string) error {
	host, err := resolveWebTabHost(false)
	if err != nil {
		return err
	}
	info, err := wshclient.WebTabPersistCommand(RpcClient, wshrpc.CommandWebTabData{
		WorkspaceId: host.WorkspaceId,
		BlockId:     host.BlockId,
		TabId:       args[0],
		Persist:     !webTabPersistOff,
	}, webTabRpcOpts())
	if err != nil {
		return err
	}
	return writeWebTabInfo(info)
}
