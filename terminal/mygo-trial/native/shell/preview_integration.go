// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

func (a *App) renderPreviewBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	a.syncFollowCwdPreviews(snap)
	path, _ := block.Meta["file"].(string)
	path = strings.TrimSpace(path)
	if path == "" {
		a.renderGenericBlock(snap, block, "preview")
		return
	}
	conn, _ := block.Meta["connection"].(string)
	if conn != "" && conn != "local" {
		ui.Column().Style(blockStyle).Children(func() {
			a.renderPreviewHeader(path, nil, block.OID)
			ui.Column().Style(s.Width(s.Fill), s.Grow(1), s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM)).Children(func() {
				ui.Text(a.t(i18n.PreviewRemoteTitle)).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold))
				ui.Text(path).Style(muted, s.FontSize(theme.FontSM)).Selectable()
				ui.Text(a.t(i18n.PreviewRemoteHint)).Style(muted, s.FontSize(theme.FontSM))
			})
		})
		return
	}
	if !filepath.IsAbs(path) {
		if wd := a.WorkingDir(); wd != "" {
			path = filepath.Join(wd, path)
		}
	}
	if info, err := os.Stat(path); err == nil && info.IsDir() {
		key := block.OID + "|" + path
		tree := a.previewTrees[key]
		if tree == nil {
			tree = panels.NewFileTree(path, func(selected string, isDir bool) {
				if !isDir {
					a.openPreviewPath(block.OID, selected)
				}
			})
			a.previewTrees[key] = tree
		}
		tree.SetOnUp(a.previewParentAction(block.OID, path))
		ui.Column().Style(blockStyle).Children(func() {
			a.renderPreviewHeader(path, nil, block.OID)
			tree.View().Style(s.Width(s.Fill), s.Height(s.Fill))
		})
		return
	}
	key := block.OID + "|" + path
	model := a.previews[key]
	if model == nil {
		loaded, err := panels.NewPreviewFromPath(path, func(raw string) {
			if ui.SafeToOpen(raw) {
				_ = mygo.Shell.OpenExternal(raw)
			}
		})
		if err != nil {
			ui.Column().Style(blockStyle).Children(func() {
				a.renderPreviewHeader(path, a.previewParentAction(block.OID, path), block.OID)
				ui.Column().Style(s.Width(s.Fill), s.Grow(1), s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM)).Children(func() {
					ui.Text(a.t(i18n.PreviewCannotOpen)).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold))
					ui.Text(path).Style(muted, s.FontSize(theme.FontSM)).Selectable()
					ui.Text(err.Error()).Style(muted, s.FontSize(theme.FontSM)).Selectable()
				})
			})
			return
		}
		a.previews[key] = loaded
		model = loaded
	}
	ui.Column().Style(blockStyle).Children(func() {
		a.renderPreviewHeader(path, a.previewParentAction(block.OID, path), block.OID)
		ui.Column().Style(blockContentStyle).Children(func() {
			model.View().Style(s.Width(s.Fill), s.Height(s.Fill))
		})
	})
}

func (a *App) previewParentAction(blockID, path string) func() {
	parent := filepath.Dir(path)
	if parent == "" || parent == path {
		return nil
	}
	return func() { a.openPreviewPath(blockID, parent) }
}

func (a *App) openPreviewPath(blockID, path string) {
	path = strings.TrimSpace(path)
	if blockID == "" || path == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		if rpc := a.rpcClient(); rpc != nil {
			return rpc.SetMeta(ctx, "block:"+blockID, map[string]any{"file": path})
		}
		snap := a.currentSnapshot()
		if snap == nil {
			return errors.New("workspace is not ready")
		}
		return a.Client.UpdateObjectMeta(ctx, snap.WindowID, snap.TabID, "block:"+blockID, map[string]any{"file": path})
	})
}

func previewHeaderPath(path string) (label, parent string) {
	path = filepath.Clean(strings.TrimSpace(path))
	if path == "." || path == "" {
		return path, ""
	}
	label = filepath.Base(path)
	parent = filepath.Dir(path)
	if parent == "." || parent == string(filepath.Separator) {
		parent = ""
	}
	return label, parent
}

func (a *App) renderPreviewHeader(path string, onUp func(), blockID string) {
	label, parent := previewHeaderPath(path)
	widgets.Toolbar(func() {
		if onUp != nil {
			widgets.IconButton(widgets.Icons.ArrowUp, a.t(i18n.PreviewParentFolder), onUp)
		}
		ui.Icon(widgets.Icons.File).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM),
			s.TextColor(s.Palette.TextMuted),
		)
		ui.Text(label).Tooltip(path).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
			s.SingleLine(true),
		)
		if parent != "" {
			ui.Text(parent).Tooltip(path).Style(
				s.FontSize(theme.FontXS), muted,
				s.SingleLine(true), s.Grow(1), s.MinWidth(s.Px(0)),
			)
		} else {
			ui.Box().Style(s.Grow(1))
		}
		widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() {
			a.closeBlockByID(blockID)
		})
	})
}

// WorkingDir returns the local home directory for relative preview paths.
func (a *App) WorkingDir() string {
	if a.HomeDir != "" {
		return a.HomeDir
	}
	if a.StorageDir != "" {
		return filepath.Dir(a.StorageDir)
	}
	return ""
}
