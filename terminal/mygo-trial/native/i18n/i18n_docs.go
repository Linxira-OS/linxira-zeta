// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package i18n

// Keys for the native Notes ("note") and Notebook ("notebook") block views.
// English is the source of truth; both catalogs carry the same set.
const (
	BlockNotes    Key = "block.notes"
	BlockNotebook Key = "block.notebook"

	BlockNewNotes    Key = "block.newNotes"
	BlockNewNotebook Key = "block.newNotebook"

	NotesSubtitle    Key = "notes.subtitle"
	NotesEditorLabel Key = "notes.editorLabel"
	NotesPlaceholder Key = "notes.placeholder"
	NotesDamaged     Key = "notes.damaged"
	NotesTrimmed     Key = "notes.trimmed"
	NotesSizeFormat  Key = "notes.sizeFormat"

	SaveStatusSaved   Key = "save.saved"
	SaveStatusPending Key = "save.pending"
	SaveStatusSaving  Key = "save.saving"
	SaveStatusError   Key = "save.error"
	SaveErrorFormat   Key = "save.errorFormat"

	NotebookSubtitle              Key = "notebook.subtitle"
	NotebookAddMarkdown           Key = "notebook.addMarkdown"
	NotebookAddText               Key = "notebook.addText"
	NotebookEmptyTitle            Key = "notebook.emptyTitle"
	NotebookEmptyHint             Key = "notebook.emptyHint"
	NotebookCellLabelFormat       Key = "notebook.cellLabelFormat"
	NotebookCellEditorLabelFormat Key = "notebook.cellEditorLabelFormat"
	NotebookCellFormatMenu        Key = "notebook.cellFormatMenu"
	NotebookKindMarkdown          Key = "notebook.kindMarkdown"
	NotebookKindText              Key = "notebook.kindText"
	NotebookMoveUp                Key = "notebook.moveUp"
	NotebookMoveDown              Key = "notebook.moveDown"
	NotebookDeleteCell            Key = "notebook.deleteCell"
	NotebookCellCountFormat       Key = "notebook.cellCountFormat"
	NotebookCellLimitFormat       Key = "notebook.cellLimitFormat"
	NotebookDamaged               Key = "notebook.damaged"
	NotebookTrimmed               Key = "notebook.trimmed"
	NotebookPlaceholderMarkdown   Key = "notebook.placeholderMarkdown"
	NotebookPlaceholderText       Key = "notebook.placeholderText"
)

func init() {
	messages := map[Key][2]string{
		BlockNotes:    {"Notes", "笔记"},
		BlockNotebook: {"Notebook", "笔记本"},

		BlockNewNotes:    {"New Notes", "新建笔记"},
		BlockNewNotebook: {"New Notebook", "新建笔记本"},

		NotesSubtitle:    {"Markdown notes saved with this block", "随此区块保存的 Markdown 笔记"},
		NotesEditorLabel: {"Notes editor", "笔记编辑器"},
		NotesPlaceholder: {"Write notes in Markdown…", "使用 Markdown 编写笔记…"},
		NotesDamaged: {
			"The saved note could not be read. The editor starts empty.",
			"无法读取已保存的笔记，编辑器已清空。",
		},
		NotesTrimmed: {
			"The note reached its size limit. Extra text was trimmed.",
			"笔记已达到大小上限，多余文本已截断。",
		},
		NotesSizeFormat: {"%d / %d bytes", "%d / %d 字节"},

		SaveStatusSaved:   {"Saved", "已保存"},
		SaveStatusPending: {"Unsaved changes", "有未保存的更改"},
		SaveStatusSaving:  {"Saving…", "正在保存…"},
		SaveStatusError:   {"Couldn't save", "保存失败"},
		SaveErrorFormat:   {"Couldn't save: %s", "保存失败：%s"},

		NotebookSubtitle:    {"Ordered Markdown and text cells saved with this block", "随此区块保存的有序 Markdown 与文本单元格"},
		NotebookAddMarkdown: {"Add Markdown cell", "添加 Markdown 单元格"},
		NotebookAddText:     {"Add text cell", "添加文本单元格"},
		NotebookEmptyTitle:  {"No cells yet", "暂无单元格"},
		NotebookEmptyHint: {
			"Add a Markdown or text cell to start this notebook.",
			"添加 Markdown 或文本单元格以开始使用此笔记本。",
		},
		NotebookCellLabelFormat:       {"Cell %d", "第 %d 个单元格"},
		NotebookCellEditorLabelFormat: {"Cell %d editor", "第 %d 个单元格编辑器"},
		NotebookCellFormatMenu:        {"Cell %d format", "第 %d 个单元格格式"},
		NotebookKindMarkdown:          {"Markdown", "Markdown"},
		NotebookKindText:              {"Text", "文本"},
		NotebookMoveUp:                {"Move cell up", "上移单元格"},
		NotebookMoveDown:              {"Move cell down", "下移单元格"},
		NotebookDeleteCell:            {"Delete cell", "删除单元格"},
		NotebookCellCountFormat:       {"Cells: %d", "单元格：%d"},
		NotebookCellLimitFormat:       {"Cell limit reached (%d).", "已达到单元格上限（%d）。"},
		NotebookDamaged: {
			"The saved notebook could not be fully read. Readable cells were restored.",
			"无法完整读取已保存的笔记本，已恢复可读取的单元格。",
		},
		NotebookTrimmed: {
			"Some cell text reached the size limit and was trimmed.",
			"部分单元格文本已达到大小上限并被截断。",
		},
		NotebookPlaceholderMarkdown: {"Write Markdown…", "编写 Markdown…"},
		NotebookPlaceholderText:     {"Write text…", "编写文本…"},
	}
	for key, pair := range messages {
		catalog[LocaleEnglish][key] = pair[0]
		catalog[LocaleChinese][key] = pair[1]
	}
}
