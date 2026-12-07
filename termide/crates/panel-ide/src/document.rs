//! A limited document surface for prompts, Markdown notes and read-only
//! artifacts. It is deliberately the editor panel pointed at one document,
//! not a second IDE: no file tree, no git pane and no LSP setup.

use std::path::{Path, PathBuf};

use crossterm::event::MouseEvent;
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use termide_core::event::PanelEvent;
use termide_core::key_chord::KeyChord;
use termide_core::panel::{Panel, RenderContext};
use termide_panel_editor::{Editor, EditorConfig};

/// What a `DocumentPanel` holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DocumentKind {
    Prompt,
    Markdown,
    Artifact,
}

/// One document, edited by the same engine as the code editor. Artifacts are
/// mounted from text and stay read-only, so their model scratch path never
/// reaches the UI.
pub struct DocumentPanel {
    editor: Editor,
    title: String,
    path: Option<PathBuf>,
    kind: DocumentKind,
}

impl DocumentPanel {
    /// Open a prompt or Markdown file, creating it when it is absent.
    pub fn open(root: &Path, relative: &str, kind: DocumentKind) -> anyhow::Result<Self> {
        let path = root.join(relative);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if !path.exists() {
            std::fs::write(&path, "")?;
        }
        let editor = Editor::open_file_with_config(path.clone(), EditorConfig::default())?;
        let title = path.file_name().map_or_else(
            || relative.to_owned(),
            |name| name.to_string_lossy().into_owned(),
        );
        Ok(Self {
            editor,
            title,
            path: Some(path),
            kind,
        })
    }

    /// A read-only artifact view. The text is mounted in memory; no local://
    /// path is exposed and nothing is written to the workspace.
    pub fn from_artifact(title: impl Into<String>, text: &str) -> Self {
        let title = title.into();
        Self {
            editor: Editor::from_text(text, title.clone()),
            title,
            path: None,
            kind: DocumentKind::Artifact,
        }
    }

    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    pub fn kind(&self) -> DocumentKind {
        self.kind
    }

    pub fn is_read_only(&self) -> bool {
        self.editor.is_read_only()
    }
}

impl Panel for DocumentPanel {
    fn name(&self) -> &'static str {
        "document"
    }

    fn title(&self) -> String {
        self.title.clone()
    }

    fn prepare_render(
        &mut self,
        theme: &termide_theme::Theme,
        config: &std::sync::Arc<termide_config::Config>,
    ) {
        self.editor.prepare_render(theme, config);
    }

    fn render(&mut self, area: Rect, buf: &mut Buffer, ctx: &RenderContext) {
        self.editor.render(area, buf, ctx);
    }

    fn handle_key(&mut self, chord: KeyChord) -> Vec<PanelEvent> {
        self.editor.handle_key(chord)
    }

    fn handle_mouse(&mut self, event: MouseEvent, panel_area: Rect) -> Vec<PanelEvent> {
        self.editor.handle_mouse(event, panel_area)
    }

    fn handle_scroll(&mut self, delta: i32, panel_area: Rect) -> Vec<PanelEvent> {
        self.editor.handle_scroll(delta, panel_area)
    }

    fn tick(&mut self) -> Vec<PanelEvent> {
        self.editor.tick()
    }

    fn status_segments(&self) -> Vec<termide_core::panel::StatusSegment> {
        self.editor.status_segments()
    }

    fn reload(&mut self) -> anyhow::Result<()> {
        if self.path.is_some() {
            self.editor.reload_from_disk()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_markdown_document_keeps_its_content() {
        let dir = tempfile::tempdir().expect("temp dir");
        let relative = ".zeta/prompts/review.md";
        let path = dir.path().join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "# Review\n\nkeep me\n").unwrap();

        let panel = DocumentPanel::open(dir.path(), relative, DocumentKind::Prompt).unwrap();
        assert_eq!(panel.path(), Some(path.as_path()));
        assert_eq!(panel.title(), "review.md");
        assert_eq!(panel.kind(), DocumentKind::Prompt);
        assert!(!panel.is_read_only());
        assert_eq!(
            std::fs::read_to_string(path).unwrap(),
            "# Review\n\nkeep me\n"
        );
    }

    #[test]
    fn a_new_document_is_created_without_a_path_in_its_title() {
        let dir = tempfile::tempdir().expect("temp dir");
        let panel =
            DocumentPanel::open(dir.path(), "notes/plan.md", DocumentKind::Markdown).unwrap();
        assert_eq!(panel.title(), "plan.md");
        assert!(panel.path().unwrap().is_file());
    }

    #[test]
    fn an_artifact_is_a_read_only_memory_document() {
        let panel = DocumentPanel::from_artifact("report.md", "# Report\n");
        assert_eq!(panel.kind(), DocumentKind::Artifact);
        assert_eq!(panel.title(), "report.md");
        assert!(panel.path().is_none());
        assert!(panel.is_read_only());
    }
}
