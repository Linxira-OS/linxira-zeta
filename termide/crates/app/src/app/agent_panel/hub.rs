//! Temporary view driven by the selected agent's ACP connection.

use std::collections::VecDeque;
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use crossterm::event::{KeyCode, KeyModifiers};
use ratatui::{buffer::Buffer, layout::Rect};
use serde_json::{json, Value};
use termide_agent_core::acp::AgentHubLink;
use termide_core::{KeyChord, Panel, PanelEvent, RenderContext};
use termide_panel_agent::AgentPanel;
use termide_panel_terminal::{paint_terminal_screen, StreamParser, TerminalScreen};

use crate::app::App;

const POLL: Duration = Duration::from_millis(200);

#[derive(Clone, Copy, PartialEq, Eq)]
struct Size {
    columns: u16,
    rows: u16,
}

impl From<Rect> for Size {
    fn from(area: Rect) -> Self {
        Self {
            columns: area.width.clamp(1, 400),
            rows: area.height.clamp(1, 200),
        }
    }
}

struct Update {
    size: Size,
    key: Option<Value>,
}

struct HubPanel {
    changes: mpsc::Sender<Update>,
    replies: mpsc::Receiver<Result<Value, String>>,
    screen: Arc<RwLock<TerminalScreen>>,
    parser: StreamParser,
    size: Size,
    requested_size: Size,
    keys: VecDeque<Value>,
    in_flight: bool,
    next_poll: Instant,
}

impl App {
    pub(in crate::app) fn handle_open_zeta_agent_hub(&mut self) {
        let link = self
            .layout_manager
            .active_panel()
            .and_then(|panel| panel.downcast_ref::<AgentPanel>())
            .and_then(AgentPanel::agent_hub);
        let Some(link) = link else {
            self.show_error_modal(termide_i18n::t().zeta_agent_hub_select_session().to_owned());
            return;
        };
        let area = termide_layout::overlay_area(self.main_area());
        let size = Rect::new(
            0,
            0,
            area.width.saturating_sub(2),
            area.height.saturating_sub(2),
        )
        .into();
        match HubPanel::new(link, size) {
            Ok(panel) => {
                self.close_overlay();
                self.layout_manager.overlay = Some(Box::new(panel));
                self.state.needs_redraw = true;
            }
            Err(error) => self.show_error_modal(error.to_string()),
        }
    }
}

impl HubPanel {
    fn new(link: AgentHubLink, size: Size) -> std::io::Result<Self> {
        let (changes, updates) = mpsc::channel();
        let (output, replies) = mpsc::channel();
        std::thread::Builder::new()
            .name("zeta-agent-hub".into())
            .spawn(move || run_view(link, size, updates, output))?;
        let screen = Arc::new(RwLock::new(TerminalScreen::new(
            size.rows.into(),
            size.columns.into(),
        )));
        let parser = StreamParser::new(
            Arc::new(Mutex::new(Box::new(std::io::sink()))),
            Arc::clone(&screen),
        );
        Ok(Self {
            changes,
            replies,
            screen,
            parser,
            size,
            requested_size: size,
            keys: VecDeque::new(),
            in_flight: true,
            next_poll: Instant::now(),
        })
    }

    fn apply_frame(&mut self, lines: &[Value]) -> bool {
        if lines.len() > usize::from(self.requested_size.rows)
            || lines
                .iter()
                .any(|row| row.as_str().is_none_or(|row| row.len() > 65_536))
        {
            return false;
        }
        self.screen
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .resize(
                self.requested_size.rows.into(),
                self.requested_size.columns.into(),
            );
        self.parser.feed(b"\x1b[0m\x1b[2J");
        for (i, line) in lines.iter().enumerate() {
            self.parser
                .feed(format!("\x1b[{};1H\x1b[0m", i + 1).as_bytes());
            self.parser
                .feed(line.as_str().unwrap_or_default().as_bytes());
        }
        self.parser.flush();
        true
    }
}

impl Panel for HubPanel {
    fn name(&self) -> &'static str {
        "zeta-agent-hub"
    }

    fn title(&self) -> String {
        termide_i18n::t().help_desc_open_zeta_agent_hub().to_owned()
    }

    fn render(&mut self, area: Rect, buf: &mut Buffer, ctx: &RenderContext) {
        self.size = area.into();
        let screen = self
            .screen
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        paint_terminal_screen(&screen, area, buf, ctx.theme);
    }

    fn handle_key(&mut self, chord: KeyChord) -> Vec<PanelEvent> {
        let mut key = chord.canonical;
        if let KeyCode::BackTab = key.code {
            key.code = KeyCode::Tab;
            key.modifiers.insert(KeyModifiers::SHIFT);
        }
        let code = match key.code {
            KeyCode::Char(' ') => "space".to_owned(),
            KeyCode::Char(c) => c.to_lowercase().to_string(),
            KeyCode::Esc => "escape".to_owned(),
            KeyCode::Enter => "enter".to_owned(),
            KeyCode::Backspace => "backspace".to_owned(),
            KeyCode::Tab => "tab".to_owned(),
            KeyCode::Up => "up".to_owned(),
            KeyCode::Down => "down".to_owned(),
            KeyCode::Left => "left".to_owned(),
            KeyCode::Right => "right".to_owned(),
            KeyCode::Home => "home".to_owned(),
            KeyCode::End => "end".to_owned(),
            KeyCode::PageUp => "pageUp".to_owned(),
            KeyCode::PageDown => "pageDown".to_owned(),
            KeyCode::Delete => "delete".to_owned(),
            _ => return vec![],
        };
        let mut id = String::new();
        for (flag, name) in [
            (KeyModifiers::CONTROL, "ctrl+"),
            (KeyModifiers::ALT, "alt+"),
            (KeyModifiers::SHIFT, "shift+"),
            (KeyModifiers::SUPER, "super+"),
        ] {
            if key.modifiers.contains(flag) {
                id.push_str(name);
            }
        }
        id.push_str(&code);
        let text = match chord.raw.code {
            KeyCode::Char(c)
                if !c.is_control()
                    && !key.modifiers.intersects(
                        KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER,
                    ) =>
            {
                Some(c.to_string())
            }
            _ => None,
        };
        let mut event = json!({ "id": id });
        if let Some(text) = text {
            event["text"] = json!(text);
        }
        if self.keys.len() < 64 {
            self.keys.push_back(event);
        }
        vec![]
    }

    fn tick(&mut self) -> Vec<PanelEvent> {
        let mut events = Vec::new();
        match self.replies.try_recv() {
            Ok(Ok(frame)) if frame["closed"] == true => return vec![PanelEvent::ClosePanel],
            Ok(Ok(frame)) => {
                self.in_flight = false;
                if let Some(lines) = frame["lines"].as_array() {
                    if !self.apply_frame(lines) {
                        return vec![PanelEvent::ClosePanel];
                    }
                    events.push(PanelEvent::NeedsRedraw);
                }
            }
            Ok(Err(error)) => {
                return vec![
                    PanelEvent::ClosePanel,
                    PanelEvent::SetStatusMessage {
                        message: error,
                        is_error: true,
                    },
                ]
            }
            Err(mpsc::TryRecvError::Disconnected) => return vec![PanelEvent::ClosePanel],
            Err(mpsc::TryRecvError::Empty) => {}
        }
        let now = Instant::now();
        if !self.in_flight
            && (!self.keys.is_empty() || self.size != self.requested_size || now >= self.next_poll)
        {
            let update = Update {
                size: self.size,
                key: self.keys.pop_front(),
            };
            if self.changes.send(update).is_err() {
                return vec![PanelEvent::ClosePanel];
            }
            self.in_flight = true;
            self.requested_size = self.size;
            self.next_poll = now + POLL;
        }
        events
    }
}

fn run_view(
    link: AgentHubLink,
    size: Size,
    updates: mpsc::Receiver<Update>,
    output: mpsc::Sender<Result<Value, String>>,
) {
    let first = match link(json!({ "action": "open", "columns": size.columns, "rows": size.rows }))
    {
        Ok(frame) => frame,
        Err(error) => {
            let _ = output.send(Err(error));
            return;
        }
    };
    let Some(view_id) = first["viewId"].as_str().map(str::to_owned) else {
        let _ = output.send(Ok(json!({ "closed": true })));
        return;
    };
    let mut revision = first["revision"].as_u64();
    if output.send(Ok(first)).is_ok() {
        for update in updates {
            let mut params = json!({
                "action": "update", "viewId": view_id, "revision": revision,
                "columns": update.size.columns, "rows": update.size.rows,
            });
            if let Some(key) = update.key {
                params["key"] = key;
            }
            let outcome = link(params);
            let keep_open = outcome.as_ref().is_ok_and(|frame| frame["closed"] != true);
            if let Ok(frame) = &outcome {
                revision = frame["revision"].as_u64();
            }
            if output.send(outcome).is_err() || !keep_open {
                break;
            }
        }
    }
    let _ = link(json!({ "action": "close", "viewId": view_id }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hub_replaces_styled_rows_without_leaving_stale_cells() {
        let (output, replies) = mpsc::channel();
        let size = Size {
            columns: 8,
            rows: 3,
        };
        let screen = Arc::new(RwLock::new(TerminalScreen::new(3, 8)));
        let parser = StreamParser::new(
            Arc::new(Mutex::new(Box::new(std::io::sink()))),
            Arc::clone(&screen),
        );
        let (changes, _updates) = mpsc::channel();
        let mut hub = HubPanel {
            changes,
            replies,
            parser,
            screen,
            size,
            requested_size: size,
            keys: VecDeque::new(),
            in_flight: true,
            next_poll: Instant::now() + POLL,
        };
        output
            .send(Ok(json!({"lines": ["\x1b[31mold", "stale"]})))
            .unwrap();
        hub.tick();
        output.send(Ok(json!({"lines": ["\x1b[32mnew"]}))).unwrap();
        hub.tick();
        let area = Rect::new(1, 1, 8, 3);
        let mut buf = Buffer::empty(area);
        let screen = hub.screen.read().unwrap();
        paint_terminal_screen(
            &screen,
            area,
            &mut buf,
            &termide_core::ThemeColors::default(),
        );
        assert_eq!(buf[(1, 1)].symbol(), "n");
        assert_eq!(buf[(1, 1)].fg, ratatui::style::Color::Green);
        assert_eq!(buf[(1, 2)].symbol(), " ");
    }
}
