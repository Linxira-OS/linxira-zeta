// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	// DatabaseViewName is the block view id the native host routes here.
	DatabaseViewName = "database"
	// DatabaseMetaFileKey stores only the chosen local file path.
	DatabaseMetaFileKey = "db:file"
	// DatabaseMetaQueryKey stores only the last read-only query text.
	DatabaseMetaQueryKey = "db:query"

	databasePersistDelay = 400 * time.Millisecond
	databaseSidebarWidth = 220
)

// DatabaseMeta builds block metadata for a new Database block. Results are
// never part of it; only the chosen path and last query are persisted.
func DatabaseMeta(file, query string) map[string]any {
	meta := map[string]any{"view": DatabaseViewName}
	if strings.TrimSpace(file) != "" {
		meta[DatabaseMetaFileKey] = file
	}
	if query != "" {
		meta[DatabaseMetaQueryKey] = query
	}
	return meta
}

// DatabaseMetaFromBlock reads the persisted path and query from a block.
func DatabaseMetaFromBlock(block *wavesrv.Block) (file, query string) {
	if block == nil || block.Meta == nil {
		return "", ""
	}
	file, _ = block.Meta[DatabaseMetaFileKey].(string)
	query, _ = block.Meta[DatabaseMetaQueryKey].(string)
	return strings.TrimSpace(file), query
}

type databaseErrorKind int

const (
	databaseErrorNone databaseErrorKind = iota
	databaseErrorPath
	databaseErrorMissing
	databaseErrorTimeout
	databaseErrorOpen
	databaseErrorQuery
	databaseErrorEmpty
	databaseErrorMultiple
	databaseErrorUnsupported
	databaseErrorPragma
	databaseErrorUnsafeFunction
	databaseErrorExplain
	databaseErrorTooLarge
	databaseErrorRejected
)

type databaseErrorState struct {
	Kind   databaseErrorKind
	Detail string
}

type databaseResultMeta struct {
	HasResult       bool
	Rows            int
	Bytes           int
	Duration        time.Duration
	Truncated       bool
	TableCount      int
	ViewCount       int
	SchemaTruncated bool
}

type databaseRow struct {
	Index int
	Cells []string
}

type databaseViewState struct {
	fileSig    *ui.Signal[string]
	querySig   *ui.Signal[string]
	tablesSig  *ui.Signal[[]databaseTable]
	columnsSig *ui.Signal[[]string]
	rowsSig    *ui.Signal[[]databaseRow]
	statusSig  *ui.Signal[databaseResultMeta]
	errSig     *ui.Signal[databaseErrorState]
	loadingSig *ui.Signal[bool]
	openedSig  *ui.Signal[bool]
	runner     databaseRunner

	mu           sync.Mutex
	bound        bool
	started      bool
	loading      bool
	path         string
	persistTimer *time.Timer
	saveMu       sync.Mutex
	saveRunning  bool
	savePending  bool
}

func newDatabaseViewState() *databaseViewState {
	return &databaseViewState{
		fileSig:    ui.NewSignal(""),
		querySig:   ui.NewSignal(""),
		tablesSig:  ui.NewSignalFunc([]databaseTable(nil), equalDatabaseTables),
		columnsSig: ui.NewSignalFunc([]string(nil), equalStringSlice),
		rowsSig:    ui.NewSignalFunc([]databaseRow(nil), equalDatabaseRows),
		statusSig:  ui.NewSignal(databaseResultMeta{}),
		errSig:     ui.NewSignal(databaseErrorState{}),
		loadingSig: ui.NewSignal(false),
		openedSig:  ui.NewSignal(false),
		runner:     defaultDatabaseRunner(),
	}
}

func equalDatabaseTables(a, b []databaseTable) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalStringSlice(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalDatabaseRows(a, b []databaseRow) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].Index != b[i].Index || !equalStringSlice(a[i].Cells, b[i].Cells) {
			return false
		}
	}
	return true
}

type databaseStateKey struct {
	app     *App
	blockID string
}

var databaseStates sync.Map // databaseStateKey -> *databaseViewState

func (a *App) databaseState(blockID string) *databaseViewState {
	key := databaseStateKey{app: a, blockID: blockID}
	if value, ok := databaseStates.Load(key); ok {
		return value.(*databaseViewState)
	}
	actual, _ := databaseStates.LoadOrStore(key, newDatabaseViewState())
	return actual.(*databaseViewState)
}

func (st *databaseViewState) bind(block *wavesrv.Block) {
	st.mu.Lock()
	if st.bound {
		st.mu.Unlock()
		return
	}
	st.bound = true
	st.mu.Unlock()
	file, query := DatabaseMetaFromBlock(block)
	st.fileSig.Set(file)
	st.querySig.Set(query)
}

// initialLoad returns the persisted file/query once per block so the first
// render can open the database without doing disk work on every frame.
func (st *databaseViewState) initialLoad() (file, query string, ok bool) {
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.started {
		return "", "", false
	}
	st.started = true
	file = st.fileSig.Peek()
	query = st.querySig.Peek()
	if strings.TrimSpace(file) == "" {
		return "", "", false
	}
	return file, query, true
}

func (st *databaseViewState) beginLoad() bool {
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.loading {
		return false
	}
	st.loading = true
	return true
}

func (st *databaseViewState) endLoad() {
	st.mu.Lock()
	st.loading = false
	st.mu.Unlock()
}

func (st *databaseViewState) activePath() string {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.path
}

func databaseErrorFromQuery(err error) databaseErrorState {
	var queryErr *databaseQueryError
	if errors.As(err, &queryErr) {
		switch queryErr.Reason {
		case databaseQueryEmpty:
			return databaseErrorState{Kind: databaseErrorEmpty}
		case databaseQueryTooLarge:
			return databaseErrorState{Kind: databaseErrorTooLarge}
		case databaseQueryMultiple:
			return databaseErrorState{Kind: databaseErrorMultiple}
		case databaseQueryPragmaWrite:
			return databaseErrorState{Kind: databaseErrorPragma}
		case databaseQueryUnsafeFunction:
			return databaseErrorState{Kind: databaseErrorUnsafeFunction, Detail: queryErr.Detail}
		case databaseQueryExplainTarget:
			return databaseErrorState{Kind: databaseErrorExplain}
		case databaseQueryDotCommand:
			return databaseErrorState{Kind: databaseErrorUnsupported}
		default:
			return databaseErrorState{Kind: databaseErrorUnsupported}
		}
	}
	return databaseErrorState{Kind: databaseErrorRejected}
}

func databaseErrorStateFor(err error, stage databaseErrorKind) databaseErrorState {
	if err == nil {
		return databaseErrorState{}
	}
	switch {
	case errors.Is(err, ErrDatabasePath):
		return databaseErrorState{Kind: databaseErrorPath}
	case errors.Is(err, ErrDatabaseSQLiteMissing):
		return databaseErrorState{Kind: databaseErrorMissing}
	case errors.Is(err, ErrDatabaseTimeout):
		return databaseErrorState{Kind: databaseErrorTimeout}
	case errors.Is(err, ErrDatabaseQueryRejected):
		return databaseErrorFromQuery(err)
	default:
		return databaseErrorState{Kind: stage, Detail: databaseBoundedText(err.Error(), 2000)}
	}
}

func (a *App) databaseErrorText(state databaseErrorState) string {
	switch state.Kind {
	case databaseErrorPath:
		return a.t(i18n.DatabasePathError)
	case databaseErrorMissing:
		return a.t(i18n.DatabaseMissingHint)
	case databaseErrorTimeout:
		return a.t(i18n.DatabaseTimeout)
	case databaseErrorOpen:
		if state.Detail == databaseExecFallback {
			return a.t(i18n.DatabaseExecFailed)
		}
		return a.tf(i18n.DatabaseOpenFailedFormat, state.Detail)
	case databaseErrorQuery:
		if state.Detail == databaseExecFallback {
			return a.t(i18n.DatabaseExecFailed)
		}
		return a.tf(i18n.DatabaseQueryFailedFormat, state.Detail)
	case databaseErrorEmpty:
		return a.t(i18n.DatabaseQueryEmpty)
	case databaseErrorMultiple:
		return a.t(i18n.DatabaseQueryMultiple)
	case databaseErrorUnsupported:
		return a.t(i18n.DatabaseQueryUnsupported)
	case databaseErrorPragma:
		return a.t(i18n.DatabaseQueryPragmaWrite)
	case databaseErrorUnsafeFunction:
		return a.tf(i18n.DatabaseQueryUnsafeFormat, state.Detail)
	case databaseErrorExplain:
		return a.t(i18n.DatabaseQueryExplainTarget)
	case databaseErrorTooLarge:
		return a.t(i18n.DatabaseQueryTooLarge)
	case databaseErrorRejected:
		return a.t(i18n.DatabaseQueryRejected)
	default:
		return ""
	}
}

func (a *App) databaseStatusText(meta databaseResultMeta) string {
	if meta.HasResult {
		return a.tf(i18n.DatabaseStatusFormat,
			meta.Rows, databaseFormatBytes(meta.Bytes), meta.Duration.Round(time.Millisecond).String())
	}
	if meta.ViewCount > 0 {
		return a.tf(i18n.DatabaseTablesViewsFormat, meta.TableCount, meta.ViewCount)
	}
	return a.tf(i18n.DatabaseTablesFormat, meta.TableCount)
}

func databaseFormatBytes(size int) string {
	switch {
	case size < 1024:
		return fmt.Sprintf("%d B", size)
	case size < 1024*1024:
		return fmt.Sprintf("%.1f KB", float64(size)/1024)
	default:
		return fmt.Sprintf("%.1f MB", float64(size)/(1024*1024))
	}
}

func (a *App) openDatabaseBlock(st *databaseViewState, blockID, rawPath, query string) {
	rawPath = strings.TrimSpace(rawPath)
	if rawPath == "" {
		st.errSig.Set(databaseErrorState{Kind: databaseErrorPath})
		st.openedSig.Set(false)
		st.tablesSig.Set(nil)
		st.clearDatabaseResult()
		return
	}
	if !st.beginLoad() {
		return
	}
	st.loadingSig.Set(true)
	st.openedSig.Set(false)
	st.errSig.Set(databaseErrorState{})
	st.tablesSig.Set(nil)
	st.columnsSig.Set(nil)
	st.rowsSig.Set(nil)
	st.statusSig.Set(databaseResultMeta{})
	runner := st.runner
	go func() {
		result := loadDatabase(context.Background(), runner, a.WorkingDir(), rawPath, query)
		a.post(func() {
			st.endLoad()
			st.loadingSig.Set(false)
			a.applyDatabaseLoad(st, blockID, result)
		})
	}()
}

func (a *App) applyDatabaseLoad(st *databaseViewState, blockID string, result databaseLoadResult) {
	defer a.persistDatabaseNow(st, blockID)
	if result.Path != "" {
		st.fileSig.Set(result.Path)
		st.mu.Lock()
		st.path = result.Path
		st.mu.Unlock()
	}
	if result.Missing {
		st.errSig.Set(databaseErrorState{Kind: databaseErrorMissing})
		return
	}
	st.openedSig.Set(result.Opened)
	if result.Opened {
		st.tablesSig.Set(result.Tables)
		tableCount, viewCount := databaseTableCounts(result.Tables)
		st.statusSig.Set(databaseResultMeta{
			TableCount:      tableCount,
			ViewCount:       viewCount,
			SchemaTruncated: result.SchemaTruncated,
		})
	}
	if result.Err != nil {
		st.errSig.Set(databaseErrorStateFor(result.Err, databaseErrorOpen))
		st.clearDatabaseResult()
		return
	}
	st.errSig.Set(databaseErrorState{})
	if result.Query != nil {
		a.applyDatabaseQuery(st, *result.Query)
	}
}

func (a *App) startDatabaseRun(st *databaseViewState, blockID string) {
	query := st.querySig.Peek()
	if err := ValidateDatabaseQuery(query); err != nil {
		st.errSig.Set(databaseErrorFromQuery(err))
		st.clearDatabaseResult()
		return
	}
	path := st.activePath()
	rawFile := st.fileSig.Peek()
	resolved, err := ResolveDatabasePath(a.WorkingDir(), rawFile)
	if err != nil || path == "" || resolved != path {
		a.openDatabaseBlock(st, blockID, rawFile, query)
		return
	}
	if !st.beginLoad() {
		return
	}
	st.loadingSig.Set(true)
	st.errSig.Set(databaseErrorState{})
	st.columnsSig.Set(nil)
	st.rowsSig.Set(nil)
	runner := st.runner
	go func() {
		result := runDatabaseQuery(context.Background(), runner, path, query)
		a.post(func() {
			st.endLoad()
			st.loadingSig.Set(false)
			a.applyDatabaseQuery(st, result)
			a.persistDatabaseNow(st, blockID)
		})
	}()
}

func (st *databaseViewState) clearDatabaseResult() {
	tableCount, viewCount := databaseTableCounts(st.tablesSig.Peek())
	st.columnsSig.Set(nil)
	st.rowsSig.Set(nil)
	st.statusSig.Set(databaseResultMeta{TableCount: tableCount, ViewCount: viewCount})
}

func (a *App) applyDatabaseQuery(st *databaseViewState, result databaseQueryResult) {
	if result.Missing {
		st.errSig.Set(databaseErrorState{Kind: databaseErrorMissing})
		st.openedSig.Set(false)
		st.clearDatabaseResult()
		return
	}
	if result.TimedOut {
		st.errSig.Set(databaseErrorState{Kind: databaseErrorTimeout})
		st.clearDatabaseResult()
		return
	}
	if result.Err != nil {
		st.errSig.Set(databaseErrorStateFor(result.Err, databaseErrorQuery))
		st.clearDatabaseResult()
		return
	}
	st.errSig.Set(databaseErrorState{})
	rows := make([]databaseRow, len(result.Rows))
	for i, cells := range result.Rows {
		rows[i] = databaseRow{Index: i + 1, Cells: cells}
	}
	st.columnsSig.Set(result.Columns)
	st.rowsSig.Set(rows)
	st.statusSig.Set(databaseResultMeta{
		HasResult: true,
		Rows:      len(result.Rows),
		Bytes:     result.Bytes,
		Duration:  result.Duration,
		Truncated: result.Truncated,
	})
}

func databaseTableCounts(tables []databaseTable) (tableCount, viewCount int) {
	for _, table := range tables {
		if table.Kind == "view" {
			viewCount++
		} else {
			tableCount++
		}
	}
	return tableCount, viewCount
}

func (a *App) runDatabaseTable(st *databaseViewState, blockID, name string) {
	query := databaseTableQuery(name)
	st.querySig.Set(query)
	a.scheduleDatabasePersist(st, blockID)
	a.startDatabaseRun(st, blockID)
}

func (a *App) browseDatabaseFile(st *databaseViewState, blockID string) {
	go func() {
		paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
			Parent:      a.Win,
			Title:       a.t(i18n.DatabaseTitle),
			ButtonLabel: a.t(i18n.DatabaseOpen),
			Filters: []mygo.FileFilter{{
				Name:       a.t(i18n.DatabaseFileFilter),
				Extensions: []string{"db", "sqlite", "sqlite3", "db3", "s3db"},
			}},
		})
		if err != nil {
			a.post(func() {
				st.errSig.Set(databaseErrorState{Kind: databaseErrorOpen, Detail: databaseBoundedText(err.Error(), 2000)})
			})
			return
		}
		if len(paths) == 0 {
			return
		}
		a.post(func() {
			st.fileSig.Set(paths[0])
			a.openDatabaseBlock(st, blockID, paths[0], st.querySig.Peek())
		})
	}()
}

func (a *App) scheduleDatabasePersist(st *databaseViewState, blockID string) {
	st.mu.Lock()
	if st.persistTimer != nil {
		st.persistTimer.Stop()
	}
	st.persistTimer = time.AfterFunc(databasePersistDelay, func() {
		a.requestDatabaseSave(st, blockID)
	})
	st.mu.Unlock()
}

func (a *App) requestDatabaseSave(st *databaseViewState, blockID string) {
	if blockID == "" {
		return
	}
	file := strings.TrimSpace(st.fileSig.Peek())
	query := st.querySig.Peek()
	st.saveMu.Lock()
	if st.saveRunning {
		st.savePending = true
		st.saveMu.Unlock()
		return
	}
	st.saveRunning = true
	st.saveMu.Unlock()
	go a.databaseSaveLoop(st, blockID, file, query)
}

// databaseSaveLoop serializes block-meta writes and coalesces bursts, so the
// newest debounced path/query wins without blocking the UI on an RPC.
func (a *App) databaseSaveLoop(st *databaseViewState, blockID, file, query string) {
	for {
		a.writeDatabaseMeta(blockID, file, query)
		st.saveMu.Lock()
		if st.savePending {
			st.savePending = false
			file = strings.TrimSpace(st.fileSig.Peek())
			query = st.querySig.Peek()
			st.saveMu.Unlock()
			continue
		}
		st.saveRunning = false
		st.saveMu.Unlock()
		return
	}
}

func (a *App) writeDatabaseMeta(blockID, file, query string) {
	ctx, cancel := context.WithTimeout(context.Background(), databaseQueryTimeout)
	defer cancel()
	snap := a.currentSnapshot()
	if snap == nil {
		return
	}
	_ = a.setBlockMeta(ctx, snap, blockID, map[string]any{
		DatabaseMetaFileKey:  file,
		DatabaseMetaQueryKey: query,
	})
}

func (a *App) persistDatabaseNow(st *databaseViewState, blockID string) {
	st.mu.Lock()
	if st.persistTimer != nil {
		st.persistTimer.Stop()
		st.persistTimer = nil
	}
	st.mu.Unlock()
	a.requestDatabaseSave(st, blockID)
}

// RenderDatabaseBlock renders the built-in Database view. view.go routes the
// "database" block id here; only this file and its helpers own the view.
func (a *App) RenderDatabaseBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if block == nil {
		return
	}
	st := a.databaseState(block.OID)
	st.bind(block)
	if file, query, ok := st.initialLoad(); ok {
		blockID := block.OID
		a.post(func() { a.openDatabaseBlock(st, blockID, file, query) })
	}
	title := a.explicitBlockTitle(block)
	if strings.TrimSpace(title) == "" {
		title = a.t(i18n.DatabaseTitle)
	}
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.DatabaseSubtitle))
		ui.Column().Style(
			blockContentStyle, s.Padding(theme.SpaceLG, theme.SpaceXL),
			s.Gap(theme.SpaceSM), s.Align(s.Stretch),
		).Children(func() {
			a.renderDatabaseFileRow(st, block)
			a.renderDatabaseQueryRow(st, block)
			a.renderDatabaseStatusRow(st)
			a.renderDatabaseError(st)
			a.renderDatabaseBody(st, block)
		})
	})
}

func (a *App) renderDatabaseFileRow(st *databaseViewState, block *wavesrv.Block) {
	open := func() {
		a.openDatabaseBlock(st, block.OID, st.fileSig.Peek(), st.querySig.Peek())
	}
	ui.Column().Style(s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
		ui.Text(a.t(i18n.DatabaseFilePath)).Style(s.FontSize(theme.FontXS), muted)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
		).Children(func() {
			input := ui.TextInput(st.fileSig).
				Placeholder(a.t(i18n.DatabaseFilePathPlaceholder)).
				OnSubmit(open).
				OnChange(func() { a.scheduleDatabasePersist(st, block.OID) })
			input.Label(a.t(i18n.DatabaseFilePath))
			input.Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Height(theme.ControlMD), s.FontSize(theme.FontSM))
			ui.Button(a.t(i18n.DatabaseBrowse)).OnClick(func() {
				a.browseDatabaseFile(st, block.OID)
			}).Style(s.Height(theme.ControlMD), s.FontSize(theme.FontSM), s.NoShrink(true))
			ui.Button(a.t(i18n.DatabaseOpen)).OnClick(open).Style(
				s.Height(theme.ControlMD), s.FontSize(theme.FontSM), s.NoShrink(true),
			)
			databaseReadOnlyBadge(a.t(i18n.DatabaseReadOnly))
		})
	})
}

func databaseReadOnlyBadge(label string) ui.Element {
	return ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny),
		s.Padding(theme.SpaceTiny, theme.SpaceSM), s.Radius(theme.RadiusPill),
		s.Background(theme.InsetBg), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.BorderSubtle), s.NoShrink(true),
	).Children(func() {
		ui.Icon(widgets.Icons.Lock).Style(
			s.Width(theme.IconXS), s.Height(theme.IconXS),
			s.TextColor(s.Palette.Accent),
		)
		ui.Text(label).Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Accent),
			s.SingleLine(true), s.NoShrink(true),
		)
	})
}

func (a *App) renderDatabaseQueryRow(st *databaseViewState, block *wavesrv.Block) {
	run := func() { a.startDatabaseRun(st, block.OID) }
	ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Start),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	).Children(func() {
		area := ui.TextArea(st.querySig).
			Placeholder(a.t(i18n.DatabaseQueryPlaceholder)).
			Lines(3, 5).
			OnSubmit(run).
			OnChange(func() { a.scheduleDatabasePersist(st, block.OID) })
		area.Label(a.t(i18n.DatabaseQueryLabel))
		area.Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Height(s.Px(92)), s.FontSize(theme.FontSM))
		ui.Column().Style(s.Width(s.Px(128)), s.NoShrink(true), s.Gap(theme.SpaceXS)).Children(func() {
			ui.Button(a.t(i18n.DatabaseRun)).OnClick(run).Style(
				s.Width(s.Fill), s.Height(theme.ControlMD), s.FontSize(theme.FontSM),
			)
			ui.Text(a.t(i18n.DatabaseReadOnlyHint)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
		})
	})
}

func (a *App) renderDatabaseStatusRow(st *databaseViewState) {
	ui.Dynamic(func() {
		if st.loadingSig.Get() {
			ui.Text(a.t(i18n.DatabaseLoading)).Style(s.FontSize(theme.FontXS), muted)
			return
		}
		if !st.openedSig.Get() {
			return
		}
		meta := st.statusSig.Get()
		ui.Text(func() string { return a.databaseStatusText(meta) }).Style(
			s.FontSize(theme.FontXS), muted, s.SingleLine(true),
		)
		if meta.Truncated || meta.SchemaTruncated {
			ui.Text(a.t(i18n.DatabaseTruncated)).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
			)
		}
	})
}

func (a *App) renderDatabaseError(st *databaseViewState) {
	ui.Dynamic(func() {
		state := st.errSig.Get()
		if state.Kind == databaseErrorNone {
			return
		}
		missing := state.Kind == databaseErrorMissing
		title := a.t(i18n.DatabaseErrorTitle)
		if missing {
			title = a.t(i18n.DatabaseMissingTitle)
		}
		bg := theme.BgError
		tone := s.Palette.Danger
		icon := widgets.Icons.Error
		if missing {
			bg = theme.BgWarning
			tone = s.Palette.Warning
			icon = widgets.Icons.Warning
		}
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Start),
			s.Gap(theme.SpaceSM), s.Padding(theme.SpaceMD, theme.SpaceLG),
			s.Background(bg), s.Radius(theme.RadiusMD),
			s.BorderWidth(theme.Hairline), s.BorderColor(tone),
		).Children(func() {
			ui.Icon(icon).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD), s.TextColor(tone), s.NoShrink(true),
			)
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
				ui.Text(title).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.TextColor(tone),
				)
				ui.Text(a.databaseErrorText(state)).Selectable().Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Text), s.Wrap(true),
				)
			})
		})
	})
}

func (a *App) renderDatabaseBody(st *databaseViewState, block *wavesrv.Block) {
	ui.Dynamic(func() {
		if !st.openedSig.Get() {
			if st.loadingSig.Get() || st.errSig.Get().Kind != databaseErrorNone {
				return
			}
			widgets.EmptyState(a.t(i18n.DatabaseNoFileTitle), a.t(i18n.DatabaseNoFileHint))
			return
		}
		ui.Row().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Direction(s.Horizontal), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
		).Children(func() {
			a.renderDatabaseSidebar(st, block)
			a.renderDatabaseResults(st)
		})
	})
}

func (a *App) renderDatabaseSidebar(st *databaseViewState, block *wavesrv.Block) {
	ui.Column().Style(
		s.Width(s.Px(databaseSidebarWidth)), s.NoShrink(true), s.Height(s.Fill),
		s.MinHeight(s.Px(0)), s.Align(s.Stretch), s.Gap(theme.SpaceTiny),
		s.Padding(theme.SpaceSM), s.Background(theme.SidebarBg),
		s.Radius(theme.RadiusLG), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.BorderSubtle), s.Overflow(s.Clip),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceXS),
		).Children(func() {
			ui.Icon(widgets.Icons.List).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), s.TextColor(s.Palette.TextMuted),
			)
			ui.Text(a.t(i18n.DatabaseTables)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.SingleLine(true),
			)
		})
		ui.Show(func() bool { return len(st.tablesSig.Get()) == 0 }, func() {
			ui.Text(a.t(i18n.DatabaseNoTables)).Style(
				s.FontSize(theme.FontXS), muted, s.Padding(theme.SpaceXS), s.Wrap(true),
			)
		})
		list := ui.List(st.tablesSig, func(table databaseTable) string { return table.Name }, func(table databaseTable, row ui.ListRow) {
			kindKey := i18n.DatabaseTableKind
			if table.Kind == "view" {
				kindKey = i18n.DatabaseViewKind
			}
			ui.Icon(widgets.Icons.File).Style(
				s.Width(theme.IconXS), s.Height(theme.IconXS), s.TextColor(s.Palette.TextMuted),
			)
			ui.Text(table.Name).Tooltip(table.Name).Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM), s.SingleLine(true),
			)
			ui.Text(a.t(kindKey)).Style(s.FontSize(theme.FontXS), muted, s.NoShrink(true))
			row.Element().OnClick(func() {
				a.runDatabaseTable(st, block.OID, table.Name)
			}).ContextMenu(func(m *ui.Menu) {
				widgets.StyleMenu(m)
				m.Item(a.t(i18n.DatabaseQueryTable)).Icon(widgets.MenuIconFor(widgets.Icons.Play)).OnClick(func() {
					a.runDatabaseTable(st, block.OID, table.Name)
				})
				m.Item(a.t(i18n.DatabaseCopyName)).Icon(widgets.MenuIconFor(widgets.Icons.Copy)).OnClick(func() {
					a.copyText(table.Name)
				})
			})
		})
		list.RowHeight(theme.SidebarRowHeight).
			Label(a.t(i18n.DatabaseTables)).
			RowStyle(s.Of(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
				s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceXS),
				s.Radius(theme.RadiusSM), s.Cursor(s.CursorPointer),
				s.Hover(s.Background(s.Palette.SurfaceHover)),
			)).
			OnActivate(func(table databaseTable) {
				a.runDatabaseTable(st, block.OID, table.Name)
			}).
			Style(s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
	})
}

func (a *App) renderDatabaseResults(st *databaseViewState) {
	ui.Dynamic(func() {
		meta := st.statusSig.Get()
		if !meta.HasResult {
			if st.errSig.Get().Kind == databaseErrorNone && !st.loadingSig.Get() {
				widgets.EmptyState(a.t(i18n.DatabaseNoResults), "")
			}
			return
		}
		columns := st.columnsSig.Get()
		if len(columns) == 0 {
			widgets.EmptyState(a.t(i18n.DatabaseNoResults), "")
			return
		}
		tableColumns := make([]ui.TableColumn, 0, len(columns)+1)
		tableColumns = append(tableColumns, ui.TableColumn{
			Title: "#", ID: "row", Width: 44, MinWidth: 36, Fixed: true, RowHeader: true,
		})
		for i, name := range columns {
			title := name
			if strings.TrimSpace(title) == "" {
				title = a.tf(i18n.DatabaseColumnFormat, i+1)
			}
			tableColumns = append(tableColumns, ui.TableColumn{
				Title: title, ID: "c" + strconv.Itoa(i),
				Width: 180, MinWidth: 72, MaxWidth: 520,
			})
		}
		table := ui.Table(st.rowsSig, func(row databaseRow) int { return row.Index }, tableColumns,
			func(row databaseRow, column int) {
				if column == 0 {
					ui.Text(strconv.Itoa(row.Index)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.TextMuted), s.SingleLine(true),
					)
					return
				}
				index := column - 1
				value := ""
				if index < len(row.Cells) {
					value = row.Cells[index]
				}
				ui.Text(databaseCellText(value)).Tooltip(databaseBoundedText(value, 2000)).Style(
					s.FontSize(theme.FontSM), s.SingleLine(true),
				)
			})
		table.Label(a.t(i18n.DatabaseTitle))
		table.RowHeight(32).CellMenu(func(menu *ui.Menu, row databaseRow, column int) {
			if column == 0 || column-1 >= len(row.Cells) {
				return
			}
			value := row.Cells[column-1]
			widgets.StyleMenu(menu)
			menu.Item(a.t(i18n.DatabaseCopyCell)).Icon(widgets.MenuIconFor(widgets.Icons.Copy)).OnClick(func() {
				a.copyText(value)
			})
		}).Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Background(theme.CardBg), s.Radius(theme.RadiusLG),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
			s.Overflow(s.Clip),
		)
	})
}
