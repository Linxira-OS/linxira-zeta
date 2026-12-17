//! Panel creation: instantiate and add new panels (Terminal, Editor, FileManager, etc.)

use anyhow::Result;
use std::path::PathBuf;

use super::App;
use crate::PanelExt;

use termide_core::ReferenceLocation;
use termide_panel_editor::Editor;
use termide_panel_file_manager::FileManager;
use termide_panel_misc::{JournalPanel as Journal, ReferencesPanel};
use termide_panel_terminal::Terminal;

impl App {
    /// Create new terminal using the default shell (from config or auto-detect)
    pub(super) fn handle_new_terminal(&mut self) -> Result<()> {
        let shell = self.state.config.terminal.default_shell.clone();
        self.handle_new_terminal_with_shell(shell.as_deref())
    }

    /// Create new terminal with a specific shell (or auto-detect if None)
    pub(super) fn handle_new_terminal_with_shell(
        &mut self,
        shell_path: Option<&str>,
    ) -> Result<()> {
        // Get working directory from current active panel
        let working_dir = self
            .layout_manager
            .active_panel_mut()
            .and_then(|p| p.get_working_directory());

        // Create new terminal
        let width = self.state.terminal.width;
        let height = self.state.terminal.height;
        let term_height = height.saturating_sub(3);
        let term_width = width.saturating_sub(2);

        let result = match shell_path {
            Some(path) => Terminal::new_with_shell(term_height, term_width, path, working_dir),
            None => Terminal::new_with_cwd(term_height, term_width, working_dir),
        };

        if let Ok(terminal_panel) = result {
            self.add_panel(Box::new(terminal_panel));
            self.auto_save_layout();
        }
        Ok(())
    }

    /// Save shell preference to the global settings, even with a project
    /// file: a project's file may not name the shell (it is a program
    /// termide starts), so it would be dropped there at the next load. The
    /// global layer is saved, not the running config, which carries the
    /// project's settings. Callers have already set it in `state.config`, so
    /// newly-spawned terminals see the new default shell without a restart.
    pub(super) fn save_shell_preference(&mut self, shell_path: &str) -> Result<()> {
        super::agent_panel::publish_shell(Some(shell_path));
        let mut global = (*self.state.global_baseline).clone();
        global.terminal.default_shell = Some(shell_path.to_string());
        global.save_global()?;
        self.state.global_baseline = std::sync::Arc::new(global);
        Ok(())
    }

    /// Create new file manager
    pub(super) fn handle_new_file_manager(&mut self) -> Result<()> {
        // Check if active panel is a remote FileManager and clone it
        let remote_info = self
            .layout_manager
            .active_panel_mut()
            .and_then(|p| p.as_file_manager_mut())
            .filter(|fm| fm.is_remote())
            .map(|fm| (fm.display_path(), fm.vfs_manager_arc()));

        let fm_panel = if let Some((vfs_url, vfs_manager)) = remote_info {
            // Clone remote panel with same VFS URL
            FileManager::new_with_vfs_url(&vfs_url, vfs_manager)?
        } else {
            // Fallback to local filesystem
            let working_dir = self
                .layout_manager
                .active_panel_mut()
                .and_then(|p| p.get_working_directory())
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/")));
            FileManager::new_with_path(working_dir)
        };

        self.add_panel(Box::new(fm_panel));
        self.auto_save_layout();
        Ok(())
    }

    /// Create new editor
    pub(super) fn handle_new_editor(&mut self) -> Result<()> {
        // Get working directory from current active panel (e.g., FileManager)
        let initial_directory = self
            .layout_manager
            .active_panel_mut()
            .and_then(|p| p.get_working_directory());

        let mut config = self.state.editor_config();
        config.initial_directory = initial_directory;

        let editor_panel = Editor::with_config(config);
        self.add_panel(Box::new(editor_panel));
        self.auto_save_layout();
        Ok(())
    }

    /// Create new journal panel (singleton - only one instance allowed)
    pub(super) fn handle_new_journal(&mut self) -> Result<()> {
        // Check if Journal panel already exists and focus it
        if self.focus_existing_journal_panel() {
            return Ok(());
        }

        // No existing Journal panel found, create new one
        let journal_panel = Journal::new(self.state.theme);
        self.add_panel(Box::new(journal_panel));
        self.auto_save_layout();
        Ok(())
    }

    /// Find and focus existing Journal panel if it exists
    /// Returns true if Journal panel was found and focused
    fn focus_existing_journal_panel(&mut self) -> bool {
        // Iterate through all panel groups
        for (group_idx, group) in self.layout_manager.panel_groups.iter_mut().enumerate() {
            // Check each panel in the group
            for (panel_idx, panel) in group.panels().iter().enumerate() {
                if panel.is_journal() {
                    // Found Journal panel - set it as expanded and focus the group
                    group.set_expanded(panel_idx);
                    self.layout_manager.focus = group_idx;
                    return true;
                }
            }
        }

        false
    }

    /// Open the help window on the keys of the panel in focus.
    pub(super) fn handle_new_help(&mut self) -> Result<()> {
        use termide_modal::{ActiveModal, HelpModal};
        let panel = self.layout_manager.active_panel().map(|p| p.name());
        let modal = HelpModal::new(&self.state.config, panel);
        self.state
            .show_message_modal(ActiveModal::Help(Box::new(modal)));
        self.state.needs_redraw = true;
        Ok(())
    }

    /// Close the help window.
    pub(super) fn finish_help(&mut self) {
        self.state.close_modal();
        self.state.needs_redraw = true;
    }

    /// Open Settings modal with tabbed interface.
    ///
    /// The modal is seeded from `state.config` (the effective config —
    /// defaults + global + project) and the global layer. The settings are
    /// stored in the project exactly when its `.termide/config.toml`
    /// exists; every change is saved at once (see `flush_settings_save`).
    pub(super) fn open_settings_modal(&mut self) {
        use termide_modal::{ActiveModal, SettingsModal};

        let config = (*self.state.config).clone();
        // Shown with the session's overrides, as the running config is:
        // otherwise "reset to global" would turn `--no-lsp` off.
        let global_layer = self
            .state
            .runtime_overrides
            .applied_to(&self.state.global_baseline);
        let in_project = termide_config::project_config_path(&self.project_root).exists();
        // The flags a debugger gets on this system with none set (Delve's in
        // Termux), for the Debug tab to show.
        let debugger_defaults = termide_debug::dap::Adapter::ALL
            .into_iter()
            .map(|adapter| (adapter.as_str().to_string(), adapter.default_args()))
            .filter(|(_, args)| !args.is_empty())
            .collect();
        let plugin_names = self.plugin_names();
        let command_hotkeys = self
            .commands_registry()
            .map(|registry| {
                registry
                    .commands_with_hotkeys()
                    .into_iter()
                    .map(|(command, key)| (key.to_string(), command.name.clone()))
                    .collect()
            })
            .unwrap_or_default();
        let modal = SettingsModal::new(config, global_layer, in_project)
            .with_command_hotkeys(command_hotkeys)
            .with_plugins(plugin_names)
            .with_debugger_defaults(debugger_defaults)
            .with_stored_api_keys(self.vault.stored_api_keys());
        self.settings_model_fetch = None;
        self.state.set_pending_action(
            crate::state::PendingAction::Settings,
            ActiveModal::Settings(Box::new(modal)),
        );
    }

    /// Start the model fetch the settings modal asks for when it opens a
    /// connection, and feed the list into the modal once it arrives; drop the
    /// fetch if the modal has since closed. Cheap and safe to call every loop
    /// — a no-op with nothing asked and no fetch in flight.
    pub(super) fn poll_settings_model_fetch(&mut self) {
        use termide_modal::ActiveModal;
        let asked = match self.state.active_modal.as_mut() {
            Some(ActiveModal::Settings(modal)) => modal.take_model_fetch_request(),
            _ => None,
        };
        // A newer request replaces the fetch in flight: its list is for a
        // connection no longer open.
        if let Some((name, connection)) = asked {
            let api_key = self.settings_api_key(&name, &connection);
            self.settings_model_fetch =
                super::agent_panel::spawn_settings_model_fetch(&connection, api_key);
            if self.settings_model_fetch.is_none() {
                if let Some(ActiveModal::Settings(modal)) = self.state.active_modal.as_mut() {
                    modal.set_model_options(Vec::new());
                }
            }
        }
        if self.settings_model_fetch.is_none() {
            return;
        }
        let Some(ActiveModal::Settings(modal)) = self.state.active_modal.as_mut() else {
            self.settings_model_fetch = None;
            return;
        };
        // The model field's spinner turns while the list is on its way.
        self.state.needs_redraw = true;
        let received = self
            .settings_model_fetch
            .as_ref()
            .and_then(|rx| match rx.try_recv() {
                Ok(result) => Some(result),
                Err(std::sync::mpsc::TryRecvError::Empty) => None,
                Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                    Some(Err("the model fetch ended without a list".to_string()))
                }
            });
        let Some(result) = received else {
            return;
        };
        self.settings_model_fetch = None;
        let models = match result {
            Ok(models) => models
                .into_iter()
                .map(|m| {
                    let name = m.name.unwrap_or_else(|| m.id.clone());
                    (m.id, name)
                })
                .collect(),
            Err(error) => {
                log::warn!("cannot list the connection's models: {error}");
                Vec::new()
            }
        };
        modal.set_model_options(models);
    }

    /// Open or refresh the References panel with LSP find-references results.
    ///
    /// If the panel is already open, updates its contents and focuses it.
    /// Otherwise creates a new panel.
    pub(super) fn handle_open_references_panel(
        &mut self,
        locations: Vec<ReferenceLocation>,
        symbol_name: Option<String>,
    ) -> Result<()> {
        // Find existing panel (immutable check)
        let panel_exists = self
            .layout_manager
            .iter_all_panels_mut()
            .any(|p| p.name() == "references");

        if panel_exists {
            // Update existing panel with new results, then focus it
            let mut update_data = Some((locations, symbol_name));
            for panel in self.layout_manager.iter_all_panels_mut() {
                if let Some(refs_panel) = panel.downcast_mut::<ReferencesPanel>() {
                    if let Some((locs, sym)) = update_data.take() {
                        refs_panel.update(locs, sym);
                    }
                    break;
                }
            }
            self.find_and_focus_panel_by_name("references");
        } else {
            let panel = ReferencesPanel::new(locations, symbol_name, self.state.theme);
            self.add_panel(Box::new(panel));
        }
        Ok(())
    }

    /// Open or focus the Outline panel (singleton).
    pub(super) fn handle_open_outline(&mut self) -> Result<()> {
        if !self.find_and_focus_panel_by_name("outline") {
            let outline = termide_panel_outline::OutlinePanel::new(*self.state.theme);
            self.add_panel(Box::new(outline));
        }
        // On first open: populate from any available editor
        self.populate_outline_from_any_editor();
        self.auto_save_layout();
        Ok(())
    }

    /// Open Diagnostics panel
    pub(super) fn handle_open_diagnostics(&mut self) -> Result<()> {
        if !self.find_and_focus_panel_by_name("diagnostics") {
            let mut diagnostics_panel =
                termide_panel_diagnostics::DiagnosticsPanel::new(self.state.theme);

            // Initialize with existing diagnostics from all files
            for (path, diags) in &self.state.all_diagnostics {
                diagnostics_panel.update_diagnostics(path.clone(), diags);
            }

            self.add_panel(Box::new(diagnostics_panel));
        }
        self.auto_save_layout();
        Ok(())
    }

    /// Open a Git Status panel.
    ///
    /// Always creates a NEW panel (like editors/terminals) rather than focusing
    /// an existing one, so several repositories can be watched side by side —
    /// each instance tracks its own repo via the repo dropdown.
    ///
    /// Outside a git repository a plugin's status command stands in for it,
    /// such as Perforce's opened files: git comes first.
    pub(super) fn handle_open_git_status(&mut self) -> Result<()> {
        if termide_git::find_repo_root(&self.project_root).is_none() {
            if let Some(action) = self.plugin_stand_in(termide_plugins::protocol::STATUS_ACTION) {
                self.run_plugin_command(&action);
                return Ok(());
            }
        }

        let paths = self.collect_repo_search_paths();
        let git_status_panel =
            termide_panel_git_status::GitStatusPanel::new(&paths, Some(&self.project_root));
        self.add_panel(Box::new(git_status_panel));
        self.auto_save_layout();
        Ok(())
    }

    /// Open the Agent-owned Git view without moving or saving the IDE layout.
    pub(super) fn handle_open_zeta_git(&mut self) {
        let git = self.layout_manager.active_panel().and_then(|panel| {
            panel
                .downcast_ref::<termide_panel_git_status::GitStatusPanel>()
                .or_else(|| {
                    panel
                        .downcast_ref::<termide_panel_ide::IdePage>()?
                        .git_status()
                })
        });
        let cwd = if let Some(git) = git {
            match git.selected_checkout() {
                Ok(path) => path,
                Err(message) => {
                    self.show_error_modal(message.to_owned());
                    return;
                }
            }
        } else {
            let cwd = self.get_focused_panel_cwd();
            termide_git::find_repo_root(&cwd).unwrap_or(cwd)
        };
        let result = (|| -> Result<Terminal> {
            let mut argv = zeta_git_program()?;
            argv.push("git".to_owned());
            let area = termide_layout::overlay_area(self.main_area());
            Terminal::new_with_program(
                area.height.saturating_sub(2).max(1),
                area.width.saturating_sub(2).max(1),
                &argv,
                Some(cwd),
                &[
                    ("TSP_ENABLE".into(), "0".into()),
                    ("PI_TUI_NATIVE".into(), "0".into()),
                ],
            )
        })();
        match result {
            Ok(terminal) => {
                self.close_overlay();
                self.layout_manager.overlay = Some(Box::new(terminal));
                self.state.needs_redraw = true;
            }
            Err(error) => {
                self.show_error_modal(termide_i18n::t().command_run_failed_fmt(&error.to_string()))
            }
        }
    }

    /// Open the standard IDE page (singleton): tabs, the file tree over git,
    /// and the editor in one fixed layout.
    pub(super) fn handle_open_ide(&mut self) -> Result<()> {
        if !self.find_and_focus_panel_by_name("ide") {
            self.add_panel(Box::new(termide_panel_ide::IdePage::new()));
        }
        self.auto_save_layout();
        Ok(())
    }

    /// Open a prompt/Markdown document. The first document is
    /// `.zeta/documents/untitled.md`; later ones get a numbered name.
    pub(super) fn handle_new_document(&mut self) -> Result<()> {
        let dir = self.project_root.join(".zeta").join("documents");
        std::fs::create_dir_all(&dir)?;
        let mut name = "untitled.md".to_owned();
        for n in 2.. {
            if !dir.join(&name).exists() {
                break;
            }
            name = format!("untitled-{n}.md");
        }
        let relative = format!(".zeta/documents/{name}");
        let panel = termide_panel_ide::DocumentPanel::open(
            &self.project_root,
            &relative,
            termide_panel_ide::DocumentKind::Markdown,
        )?;
        self.add_panel(Box::new(panel));
        self.auto_save_layout();
        Ok(())
    }

    /// Open the workspace note (`<workspace>/.zeta/notepad.md`, singleton).
    pub(super) fn handle_open_notepad(&mut self) -> Result<()> {
        if !self.find_and_focus_panel_by_name("notepad") {
            let root = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
            self.add_panel(Box::new(termide_panel_ide::NotepadPanel::new(&root)));
        }
        self.auto_save_layout();
        Ok(())
    }

    /// Open the theme palette (singleton): pick a colour, Enter copies it.
    pub(super) fn handle_open_colors(&mut self) -> Result<()> {
        if !self.find_and_focus_panel_by_name("colors") {
            let colors = termide_core::panel::ThemeColors::from(self.state.theme);
            self.add_panel(Box::new(termide_panel_ide::ColorPickerPanel::new(&colors)));
        }
        self.auto_save_layout();
        Ok(())
    }

    /// Spell-check `path` in a panel. One at a time: a second file replaces the
    /// first, because two stale word lists side by side answer nothing.
    pub(super) fn handle_open_spell(&mut self, path: std::path::PathBuf) -> Result<()> {
        if self.find_and_focus_panel_by_name("spell") {
            self.close_panel_at_index();
        }
        self.add_panel(Box::new(termide_panel_ide::SpellPanel::new(path)));
        self.auto_save_layout();
        Ok(())
    }

    /// Open Git Log panel (singleton)
    pub(super) fn handle_open_git_log(&mut self) -> Result<()> {
        if !self.find_and_focus_panel_by_name("git_log") {
            let paths = self.collect_repo_search_paths();
            let git_log_panel =
                termide_panel_git_log::GitLogPanel::new(&paths, Some(&self.project_root));
            self.add_panel(Box::new(git_log_panel));
        }
        self.auto_save_layout();
        Ok(())
    }
}

fn zeta_git_program() -> Result<Vec<String>> {
    use termide_config::lsp::find_in_path;

    let name = if cfg!(windows) {
        "zetacode.exe"
    } else {
        "zetacode"
    };
    let path = std::env::var_os("PATH");
    let bundled = std::env::current_exe().ok().and_then(|exe| {
        let dir = exe.parent()?;
        [dir.join(name), dir.parent()?.join("cli").join(name)]
            .into_iter()
            .find(|file| file.is_file())
    });
    if let Some(binary) = bundled.or_else(|| find_in_path(name, path.as_deref())) {
        return Ok(vec![binary.into_os_string().into_string().map_err(
            |_| anyhow::anyhow!("zetacode executable path is not UTF-8"),
        )?]);
    }

    #[cfg(windows)]
    if let Some(shim) = find_in_path("zetacode.cmd", path.as_deref()) {
        if let Some(dir) = shim.parent() {
            let script = dir.join("node_modules/@linxiraos/zeta/dist/cli.js");
            if let Some(bun) = find_in_path("bun.exe", path.as_deref()).filter(|_| script.is_file())
            {
                return [bun, script]
                    .into_iter()
                    .map(|file| {
                        file.into_os_string()
                            .into_string()
                            .map_err(|_| anyhow::anyhow!("zetacode launcher path is not UTF-8"))
                    })
                    .collect();
            }
        }
    }
    anyhow::bail!("zetacode")
}
