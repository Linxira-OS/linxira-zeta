//! VT100/ANSI escape sequence parser implementation.
//!
//! This module provides the VtPerformer struct which implements the vte::Perform trait
//! to parse and handle VT100/ANSI escape sequences for terminal emulation.

#![allow(clippy::needless_range_loop)]

use std::io::Write;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use vte::{Params, Parser, Perform};

use crate::pty_input::ReplySink;

use super::{
    csi_handlers::{handle_cursor_movement, handle_private_sequence, handle_sgr},
    Cell, Charset, KeyboardProtocolMode, TerminalScreen, SIDEBAR_APC_PREFIX,
};

/// Bells closer together than this ring once: a program printing BEL in
/// a loop (`yes $'\a'`) must not flood the host terminal or the screen lock.
pub const BELL_INTERVAL: Duration = Duration::from_millis(100);

/// Batched screen operation to reduce mutex contention.
///
/// Instead of acquiring a lock for each character, we batch operations
/// and apply them all at once with a single lock.
#[derive(Clone)]
pub enum ScreenOp {
    PutChar(char),
    Newline,
    CarriageReturn,
    Backspace,
    Tab,
}

/// VT100 parser and performer.
///
/// Implements the vte::Perform trait to handle ANSI/VT100 escape sequences
/// and update the terminal screen state accordingly.
///
/// Uses batching to reduce lock contention: simple operations (print, execute)
/// are collected in a buffer and applied with a single lock via `flush()`.
pub struct VtPerformer {
    /// Where replies to the program's queries go; never blocks.
    pub replies: ReplySink,
    pub screen: Arc<RwLock<TerminalScreen>>,
    /// Buffer for batching screen operations
    pub pending_ops: Vec<ScreenOp>,
    /// Mirror of `TerminalScreen::sync_output`, which only this performer
    /// changes: lets CR/LF/BS/TAB decide without taking a lock.
    sync_output: bool,
    /// When a bell was last passed on, for `BELL_INTERVAL`.
    last_bell: Option<Instant>,
}

impl ScreenOp {
    fn apply(self, screen: &mut TerminalScreen) {
        match self {
            ScreenOp::PutChar(ch) => screen.put_char(ch),
            ScreenOp::Newline => screen.newline(),
            ScreenOp::CarriageReturn => screen.carriage_return(),
            ScreenOp::Backspace => screen.backspace(),
            ScreenOp::Tab => screen.tab(),
        }
    }
}

/// Apply batched operations to a screen already locked by the caller.
fn apply_ops(ops: &mut Vec<ScreenOp>, screen: &mut TerminalScreen) {
    if ops.is_empty() {
        return;
    }
    for op in ops.drain(..) {
        op.apply(screen);
    }
    screen.dirty = true;
}

impl VtPerformer {
    pub fn new(replies: ReplySink, screen: Arc<RwLock<TerminalScreen>>) -> Self {
        let sync_output = screen.read().map(|s| s.sync_output).unwrap_or(false);
        Self {
            replies,
            screen,
            pending_ops: Vec::with_capacity(8192),
            sync_output,
            last_bell: None,
        }
    }

    /// Apply all pending operations with a single write lock.
    ///
    /// This significantly reduces lock contention when processing
    /// large amounts of terminal output (e.g., from Claude Code).
    pub fn flush(&mut self) {
        if self.pending_ops.is_empty() {
            return;
        }
        if let Ok(mut screen) = self.screen.write() {
            apply_ops(&mut self.pending_ops, &mut screen);
        }
    }

    fn write_response(&self, data: &[u8]) {
        self.replies.reply(data);
    }

    /// Apply one completed graphics APC (`ESC _ ... ESC \`).
    ///
    /// The APC body is removed from the VT stream by
    /// [`crate::kitty::ApcScanner`] before it reaches vte; this is where it
    /// meets the screen. Pending print operations are applied first: the
    /// cursor they leave behind is the cell the placement anchors to.
    pub fn apc(&mut self, payload: &[u8]) {
        // Zeta sidebar snapshot sideband: the TUI describes its gutter column
        // out of band (`ESC _ zeta;sidebar; <body> ESC \`) for a native
        // renderer. Keep the body for the host; it draws no cell and touches
        // neither the cursor, the grid nor the graphics store.
        if let Some(body) = payload.strip_prefix(SIDEBAR_APC_PREFIX) {
            let mut screen = match self.screen.write() {
                Ok(screen) => screen,
                Err(poisoned) => poisoned.into_inner(),
            };
            screen.sidebar_apc = Some(body.to_vec());
            return;
        }
        if payload.first() != Some(&b'G') {
            return;
        }
        let mut screen = match self.screen.write() {
            Ok(screen) => screen,
            Err(poisoned) => poisoned.into_inner(),
        };
        apply_ops(&mut self.pending_ops, &mut screen);
        let cursor = screen.cursor;
        // `Graphics::apc` takes the payload with its leading `G`.
        let reply = screen.graphics.apc(payload, cursor);
        screen.dirty = true;
        drop(screen);
        if let Some(reply) = reply {
            if let Some(sequence) = reply.sequence() {
                self.write_response(&sequence);
            }
        }
    }

    /// Reject an APC the scanner refused as too large: build the error from
    /// the payload's leading bytes so the child still hears about it.
    pub fn apc_oversized(&mut self, head: &[u8]) {
        let reply = {
            let mut screen = match self.screen.write() {
                Ok(screen) => screen,
                Err(poisoned) => poisoned.into_inner(),
            };
            screen.graphics.oversized(head)
        };
        if let Some(reply) = reply {
            if let Some(sequence) = reply.sequence() {
                self.write_response(&sequence);
            }
        }
    }
}

/// Longest OSC string the parser buffers. vte keeps an OSC payload in an
/// unbounded `Vec` until its terminator, so an unterminated one (binary
/// output, a truncated stream) would grow memory without limit. The OSCs
/// the panel acts on (7, 9;9) are short; longer ones are dropped whole.
pub const MAX_OSC_LEN: usize = 64 * 1024;

/// Where the byte stream stands relative to an OSC string.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum OscState {
    #[default]
    Other,
    /// Just after an ESC: a `]` here starts an OSC.
    Escape,
    /// Inside an OSC, with this many payload bytes so far.
    Osc(usize),
    /// Past an OSC that ran over `MAX_OSC_LEN`: bytes are swallowed up to
    /// its terminator.
    Discarding,
}

/// The vte parser with a cap on OSC length; feed it the PTY output.
#[derive(Default)]
pub struct VtParser {
    parser: Parser,
    osc: OscState,
}

impl VtParser {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn advance(&mut self, performer: &mut VtPerformer, byte: u8) {
        // BEL, CAN, SUB and ESC end an OSC string in vte (ESC as the start
        // of ST or of the next sequence).
        let ends_osc = matches!(byte, 0x07 | 0x18 | 0x1A | 0x1B);
        self.osc = match self.osc {
            OscState::Discarding if ends_osc => {
                if byte != 0x1B {
                    // The terminator of a dropped OSC: no bell, no output.
                    self.osc = OscState::Other;
                    return;
                }
                OscState::Escape
            }
            OscState::Discarding => return,
            OscState::Osc(_) | OscState::Other if byte == 0x1B => OscState::Escape,
            OscState::Osc(_) if ends_osc => OscState::Other,
            OscState::Osc(len) if len >= MAX_OSC_LEN => {
                // Forget the buffered payload and swallow the rest.
                self.parser = Parser::new();
                self.osc = OscState::Discarding;
                return;
            }
            OscState::Osc(len) => OscState::Osc(len + 1),
            OscState::Escape if byte == b']' => OscState::Osc(0),
            OscState::Escape if byte == 0x1B => OscState::Escape,
            OscState::Escape | OscState::Other => OscState::Other,
        };
        self.parser.advance(performer, byte);
    }
}

/// The repeat count of an edit or scroll sequence: its first parameter,
/// where an omitted parameter (which vte reports as 0) and an explicit 0
/// both mean 1.
fn count_param(params: &Params) -> usize {
    params
        .iter()
        .next()
        .and_then(|p| p.first())
        .copied()
        .unwrap_or(0)
        .max(1) as usize
}

/// Shift `lines[row..=bottom]` by `n` (clamped to the span): down for
/// IL (`insert`), blanks at `row` and the lines pushed past `bottom` lost;
/// up for DL, blanks at `bottom`. Lines below `bottom` never move.
fn shift_lines<T>(
    lines: &mut std::collections::VecDeque<T>,
    row: usize,
    bottom: usize,
    n: usize,
    insert: bool,
    blank: impl Fn() -> T,
) {
    let Some(last) = lines.len().checked_sub(1) else {
        return;
    };
    let bottom = bottom.min(last);
    if row > bottom {
        return;
    }
    let span = &mut lines.make_contiguous()[row..=bottom];
    let n = n.min(span.len());
    let blanks = if insert {
        span.rotate_right(n);
        0..n
    } else {
        span.rotate_left(n);
        span.len() - n..span.len()
    };
    for line in &mut span[blanks] {
        *line = blank();
    }
}

/// One PTY byte stream: the VT parser, the graphics APC scanner, and the
/// performer that applies both to one screen.
///
/// The reader thread owns one of these for the life of the child; exposing it
/// also lets a host (or a test) feed child output without a PTY.
pub struct StreamParser {
    parser: VtParser,
    apc: crate::kitty::ApcScanner,
    performer: VtPerformer,
}

impl StreamParser {
    /// A parser whose replies are written straight to `writer` (the Zeta GUI's
    /// serve backend and its image tests own the writer already).
    pub fn new(
        writer: Arc<std::sync::Mutex<Box<dyn std::io::Write + Send>>>,
        screen: Arc<RwLock<TerminalScreen>>,
    ) -> Self {
        Self::new_with_replies(ReplySink::from_writer(writer), screen)
    }

    /// A parser whose replies go through the panel's non-blocking queue.
    pub fn new_with_replies(replies: ReplySink, screen: Arc<RwLock<TerminalScreen>>) -> Self {
        Self {
            parser: VtParser::new(),
            apc: crate::kitty::ApcScanner::new(),
            performer: VtPerformer::new(replies, screen),
        }
    }

    /// Feed PTY bytes.
    ///
    /// Graphics APCs are cut out of the byte stream (their base64 payload is
    /// never syntax) and applied to the screen directly; every other byte goes
    /// through the VT parser.
    pub fn feed(&mut self, bytes: &[u8]) {
        use crate::kitty::Step;
        for byte in bytes {
            match self.apc.feed(*byte) {
                Step::Forward => self.parser.advance(&mut self.performer, *byte),
                Step::Replay => {
                    self.parser.advance(&mut self.performer, 0x1b);
                    self.parser.advance(&mut self.performer, *byte);
                }
                Step::Hold | Step::Start | Step::Swallowed => {}
                Step::Payload => self.performer.apc(self.apc.payload()),
                Step::TooLarge => self.performer.apc_oversized(self.apc.head()),
            }
        }
    }

    /// Apply the print operations batched since the last flush.
    pub fn flush(&mut self) {
        self.performer.flush();
    }
}

impl Perform for VtPerformer {
    fn print(&mut self, ch: char) {
        // Filter control characters that shouldn't be displayed
        // (except printable characters)
        if ch.is_control() && ch != '\t' && ch != '\n' && ch != '\r' {
            return;
        }

        // Batch the operation instead of acquiring lock immediately
        self.pending_ops.push(ScreenOp::PutChar(ch));
    }

    fn execute(&mut self, byte: u8) {
        match byte {
            b'\n' | b'\r' | b'\x08' | b'\t' => {
                let op = match byte {
                    b'\n' => ScreenOp::Newline,
                    b'\r' => ScreenOp::CarriageReturn,
                    b'\x08' => ScreenOp::Backspace,
                    _ => ScreenOp::Tab,
                };
                if self.sync_output {
                    // During sync output, batch operations for efficiency
                    self.pending_ops.push(op);
                } else if let Ok(mut screen) = self.screen.write() {
                    // Outside sync output, apply immediately (after what is
                    // pending) to keep the cursor position accurate, under
                    // one lock.
                    // NOTE: the op itself does not set dirty: CR/LF/BS/TAB are
                    // cursor movement, not content changes. Setting dirty here
                    // causes render to show intermediate states between sync
                    // blocks (duplicate prompts bug).
                    apply_ops(&mut self.pending_ops, &mut screen);
                    op.apply(&mut screen);
                }
            }
            b'\x07' => {
                // Bell character - forward to parent terminal, and note it
                // so the panel asks for attention until it is shown focused.
                let now = Instant::now();
                if self
                    .last_bell
                    .is_some_and(|last| now.saturating_duration_since(last) < BELL_INTERVAL)
                {
                    return;
                }
                self.last_bell = Some(now);
                print!("\x07");
                let _ = std::io::stdout().flush();
                if let Ok(mut screen) = self.screen.write() {
                    screen.bell = true;
                }
            }
            // SO / SI: print from G1 / G0, after the text before them.
            0x0E | 0x0F => {
                if let Ok(mut screen) = self.screen.write() {
                    apply_ops(&mut self.pending_ops, &mut screen);
                    screen.shift_out = byte == 0x0E;
                }
            }
            _ => {}
        }
    }

    fn csi_dispatch(&mut self, params: &Params, intermediates: &[u8], _ignore: bool, c: char) {
        // Single lock acquisition for both flush and CSI dispatch (critical optimization)
        // This eliminates double lock acquisition that occurred on every CSI sequence
        if let Ok(mut screen) = self.screen.write() {
            // Inline flush: apply pending operations with the same lock
            apply_ops(&mut self.pending_ops, &mut screen);

            // Handle private sequences (start with '?')
            if !intermediates.is_empty() && intermediates[0] == b'?' {
                if c == 'u' {
                    let flags = match screen.keyboard_protocol {
                        KeyboardProtocolMode::Legacy => 0,
                        KeyboardProtocolMode::CsiUCompat => 1,
                        KeyboardProtocolMode::ModifyOtherKeys2 => 0,
                    };
                    drop(screen);
                    self.write_response(format!("\x1b[?{}u", flags).as_bytes());
                    return;
                }
                handle_private_sequence(&mut screen, params, c);
                self.sync_output = screen.sync_output;
                return;
            }

            if !intermediates.is_empty() && intermediates[0] == b'>' {
                if c == 'u' {
                    let flag = params
                        .iter()
                        .next()
                        .and_then(|p| p.first())
                        .copied()
                        .unwrap_or(0);
                    // The push payload is a flag bitmask (kitty: 1 =
                    // disambiguate escape codes, 2 = report event types, …).
                    // Honour the disambiguate bit rather than requiring the
                    // mask to equal 1 exactly, so `>1u`, `>3u`, and any set
                    // that includes bit 1 all enable CSI-u reporting.
                    screen.keyboard_protocol = if flag & 1 == 1 {
                        KeyboardProtocolMode::CsiUCompat
                    } else {
                        KeyboardProtocolMode::Legacy
                    };
                    screen.dirty = true;
                    return;
                }
                if c == 'm' {
                    let option = params
                        .iter()
                        .next()
                        .and_then(|p| p.first())
                        .copied()
                        .unwrap_or(0);
                    let value = params
                        .iter()
                        .nth(1)
                        .and_then(|p| p.first())
                        .copied()
                        .unwrap_or(u16::MAX);
                    if option == 4 {
                        screen.keyboard_protocol = match value {
                            2 => KeyboardProtocolMode::ModifyOtherKeys2,
                            u16::MAX => KeyboardProtocolMode::Legacy,
                            0 => KeyboardProtocolMode::Legacy,
                            _ => screen.keyboard_protocol,
                        };
                    }
                    screen.dirty = true;
                    return;
                }
                // XTVERSION: the one query a client uses to name the
                // terminal. Reply in the DCS form every emulator uses, so a
                // hosted TUI can print "zetawork 0.41.0" instead of guessing.
                if c == 'q' {
                    drop(screen);
                    self.write_response(crate::reports::xtversion().as_bytes());
                    return;
                }
            }

            if !intermediates.is_empty() && intermediates[0] == b'<' && c == 'u' {
                screen.keyboard_protocol = KeyboardProtocolMode::Legacy;
                screen.dirty = true;
                return;
            }

            // Ignore other intermediate bytes
            if !intermediates.is_empty() {
                return;
            }
            // Try cursor movement commands first
            if handle_cursor_movement(&mut screen, params, c) {
                screen.dirty = true;
                return;
            }

            match c {
                'c' => {
                    drop(screen);
                    self.write_response(crate::reports::PRIMARY_DA);
                    return;
                }
                // Window manipulation reports. A hosted TUI asks these three
                // before it rasterizes an image: without an answer it assumes
                // 9×18 cells and every picture is resampled into blur.
                't' => {
                    let param = params
                        .iter()
                        .next()
                        .and_then(|p| p.first())
                        .copied()
                        .unwrap_or(0);
                    let reply = crate::reports::window_report(
                        param,
                        screen.rows,
                        screen.cols,
                        screen.cell_px,
                    );
                    drop(screen);
                    if let Some(reply) = reply {
                        self.write_response(reply.as_bytes());
                    }
                    return;
                }
                'J' => {
                    // ED - Erase in Display
                    let param = params
                        .iter()
                        .next()
                        .and_then(|p| p.first())
                        .copied()
                        .unwrap_or(0);
                    let (row, col) = screen.cursor;
                    let empty_cell = Cell::blank(screen.current_style);

                    match param {
                        0 => {
                            // Clear from cursor to end of screen
                            let style = screen.current_style;
                            screen.blank_cells(row, col, usize::MAX, style);
                            // Clear all lines below
                            let buffer = screen.active_buffer_mut();
                            for r in (row + 1)..buffer.len() {
                                buffer[r].fill(empty_cell);
                            }
                            screen.erased_below(row + usize::from(col > 0));
                            // Force cache invalidation to show cleared content immediately
                            screen.force_cache_invalidation = true;
                        }
                        1 => {
                            // Clear from start of screen to cursor
                            let style = screen.current_style;
                            // Clear all lines above
                            let buffer = screen.active_buffer_mut();
                            for r in 0..row.min(buffer.len()) {
                                buffer[r].fill(empty_cell);
                            }
                            // Clear current line up to and including cursor
                            screen.blank_cells(row, 0, col + 1, style);
                            // Force cache invalidation to show cleared content immediately
                            screen.force_cache_invalidation = true;
                        }
                        2 => {
                            // Clear entire screen and move cursor to (0,0)
                            let buffer = screen.active_buffer_mut();
                            for row in buffer.iter_mut() {
                                row.fill(empty_cell);
                            }
                            // Move cursor to home position (compatibility with old behavior)
                            screen.cursor = (0, 0);
                            screen.erased_below(0);
                            // Force cache invalidation to show cleared screen immediately
                            screen.force_cache_invalidation = true;
                        }
                        3 => {
                            // Erase the saved lines (xterm): the scrollback
                            // only; the screen and the cursor stay. `clear`
                            // sends `CSI 2 J` before it for the screen. The
                            // scrollback is the main screen's: a full-screen
                            // program leaves it alone.
                            if !screen.use_alt_screen {
                                let dropped = screen.scrollback.len();
                                screen.marks.drop_front(dropped);
                                screen.scrollback.clear();
                                screen.scrollback_wrapped.clear();
                                screen.scroll_offset = 0;
                                // Force cache invalidation to show the change immediately
                                screen.force_cache_invalidation = true;
                            }
                        }
                        _ => {}
                    }
                }
                'K' => {
                    // EL - Erase in Line
                    let param = params
                        .iter()
                        .next()
                        .and_then(|p| p.first())
                        .copied()
                        .unwrap_or(0);
                    let (row, col) = screen.cursor;
                    let style = screen.current_style;

                    if row < screen.active_buffer().len() {
                        match param {
                            // From cursor to end of line
                            0 => screen.blank_cells(row, col, usize::MAX, style),
                            // From start of line to cursor (inclusive)
                            1 => screen.blank_cells(row, 0, col + 1, style),
                            // Entire line
                            2 => screen.blank_cells(row, 0, usize::MAX, style),
                            _ => {}
                        }
                        // Force cache invalidation to show erased content immediately
                        screen.force_cache_invalidation = true;
                    }
                }
                'P' => {
                    // DCH - Delete Character
                    let n = count_param(params);
                    let (row, col) = screen.cursor;
                    let style = screen.current_style;
                    let cols = screen.active_buffer().get(row).map_or(0, Vec::len);

                    if col < cols {
                        let n = n.min(cols - col);
                        // Cutting through a wide character removes both halves.
                        screen.split_wide_at(row, col, style);
                        screen.split_wide_at(row, col + n, style);
                        let line = &mut screen.active_buffer_mut()[row];
                        line.copy_within(col + n..cols, col);
                        line[cols - n..].fill(Cell::blank(style));
                    }
                    // Force cache invalidation after character deletion
                    screen.force_cache_invalidation = true;
                }
                'X' => {
                    // ECH - Erase Character
                    let n = count_param(params);
                    let (row, col) = screen.cursor;
                    let style = screen.current_style;
                    screen.blank_cells(row, col, col.saturating_add(n), style);
                    // Force cache invalidation after character erasure
                    screen.force_cache_invalidation = true;
                }
                '@' => {
                    // ICH - Insert Character (shift characters right)
                    let n = count_param(params);
                    let (row, col) = screen.cursor;
                    let style = screen.current_style;
                    let cols = screen.active_buffer().get(row).map_or(0, Vec::len);

                    if col < cols {
                        let n = n.min(cols - col);
                        // Inserting inside a wide character erases it, and a wide
                        // character pushed past the right edge goes entirely.
                        screen.split_wide_at(row, col, style);
                        screen.split_wide_at(row, cols - n, style);
                        let line = &mut screen.active_buffer_mut()[row];
                        line.copy_within(col..cols - n, col + n);
                        line[col..col + n].fill(Cell::blank(style));
                    }
                    // Force cache invalidation after character insertion
                    screen.force_cache_invalidation = true;
                }
                'L' | 'M' => {
                    // IL / DL - Insert / Delete Lines. Per ECMA-48 and xterm
                    // they act only with the cursor inside the scroll region,
                    // move the lines from the cursor down to the bottom
                    // margin (no further) and put the cursor in column 0.
                    let n = count_param(params);
                    let row = screen.cursor.0;
                    let (top, bottom) = (screen.scroll_top, screen.scroll_bottom);
                    if row < top || row > bottom {
                        return;
                    }
                    let blank = Cell::blank(screen.current_style);
                    let cols = screen.cols;
                    let insert = c == 'L';
                    shift_lines(screen.active_buffer_mut(), row, bottom, n, insert, || {
                        vec![blank; cols]
                    });
                    shift_lines(screen.active_wrapped_mut(), row, bottom, n, insert, || {
                        false
                    });
                    screen.cursor.1 = 0;
                    screen.wrap_pending = false;
                    // Ensure buffer size invariant after the operation
                    screen.ensure_buffer_size();
                    // Force cache invalidation after line insertion/deletion
                    screen.force_cache_invalidation = true;
                }
                'S' => {
                    // SU - Scroll Up (scroll within region)
                    let n = count_param(params);
                    let cols = screen.cols;
                    let top = screen.scroll_top;
                    let bottom = screen.scroll_bottom;
                    let empty_cell = Cell::blank(screen.current_style);

                    let region_size = bottom.saturating_sub(top) + 1;
                    let effective_n = n.min(region_size);

                    // Full-screen scroll (use efficient VecDeque ops)
                    if top == 0 && bottom == screen.rows.saturating_sub(1) {
                        let buffer = screen.active_buffer_mut();
                        for _ in 0..effective_n {
                            if !buffer.is_empty() {
                                buffer.pop_front();
                            }
                            buffer.push_back(vec![empty_cell; cols]);
                        }
                        let wrapped = screen.active_wrapped_mut();
                        for _ in 0..effective_n {
                            if !wrapped.is_empty() {
                                wrapped.pop_front();
                            }
                            wrapped.push_back(false);
                        }
                    } else {
                        // Region scroll
                        let buffer = screen.active_buffer_mut();
                        for _ in 0..effective_n {
                            if top < buffer.len() {
                                buffer.remove(top);
                            }
                            let insert_pos = bottom.min(buffer.len());
                            buffer.insert(insert_pos, vec![empty_cell; cols]);
                        }
                        let wrapped = screen.active_wrapped_mut();
                        for _ in 0..effective_n {
                            if top < wrapped.len() {
                                wrapped.remove(top);
                            }
                            let insert_pos = bottom.min(wrapped.len());
                            wrapped.insert(insert_pos, false);
                        }
                    }
                    // Ensure buffer size invariant after SU operation
                    screen.ensure_buffer_size();
                    // Force cache invalidation after scroll up
                    screen.force_cache_invalidation = true;
                }
                'T' => {
                    // SD - Scroll Down (scroll within region)
                    let n = count_param(params);
                    let cols = screen.cols;
                    let rows = screen.rows;
                    let top = screen.scroll_top;
                    let bottom = screen.scroll_bottom;
                    let empty_cell = Cell::blank(screen.current_style);

                    let region_size = bottom.saturating_sub(top) + 1;
                    let effective_n = n.min(region_size);

                    // Full-screen scroll (use efficient VecDeque ops)
                    if top == 0 && bottom == rows.saturating_sub(1) {
                        let buffer = screen.active_buffer_mut();
                        for _ in 0..effective_n {
                            if buffer.len() >= rows {
                                buffer.pop_back();
                            }
                            buffer.push_front(vec![empty_cell; cols]);
                        }
                        let wrapped = screen.active_wrapped_mut();
                        for _ in 0..effective_n {
                            if wrapped.len() >= rows {
                                wrapped.pop_back();
                            }
                            wrapped.push_front(false);
                        }
                    } else {
                        // Region scroll
                        let buffer = screen.active_buffer_mut();
                        for _ in 0..effective_n {
                            if bottom < buffer.len() {
                                buffer.remove(bottom);
                            }
                            buffer.insert(top, vec![empty_cell; cols]);
                        }
                        let wrapped = screen.active_wrapped_mut();
                        for _ in 0..effective_n {
                            if bottom < wrapped.len() {
                                wrapped.remove(bottom);
                            }
                            wrapped.insert(top, false);
                        }
                    }
                    // Ensure buffer size invariant after SD operation
                    screen.ensure_buffer_size();
                    // Force cache invalidation after scroll down
                    screen.force_cache_invalidation = true;
                }
                'm' => {
                    // SGR - set style (colors, bold, etc.)
                    handle_sgr(&mut screen, params);
                }
                's' => {
                    // Save cursor position
                    screen.save_cursor();
                }
                'u' => {
                    // Restore cursor position
                    screen.restore_cursor();
                }
                'r' => {
                    // DECSTBM - Set Top and Bottom Margins
                    let mut iter = params.iter();
                    let top = iter.next().and_then(|p| p.first()).copied().unwrap_or(1) as usize;
                    let bottom = iter
                        .next()
                        .and_then(|p| p.first())
                        .copied()
                        .map(|b| b as usize)
                        .unwrap_or(screen.rows);
                    screen.set_scroll_region(top, bottom);
                }
                'n' => {
                    let param = params
                        .iter()
                        .next()
                        .and_then(|p| p.first())
                        .copied()
                        .unwrap_or(0);
                    let reply = match param {
                        5 => Some(b"\x1b[0n".to_vec()),
                        6 => Some(
                            format!("\x1b[{};{}R", screen.cursor.0 + 1, screen.cursor.1 + 1)
                                .into_bytes(),
                        ),
                        _ => None,
                    };
                    drop(screen);
                    if let Some(reply) = reply {
                        self.write_response(&reply);
                    }
                    return;
                }
                'l' | 'h' => {
                    // Set/Reset Mode (ignore but don't break)
                }
                _ => {}
            }
            screen.dirty = true;
        }
    }

    fn osc_dispatch(&mut self, params: &[&[u8]], _bell_terminated: bool) {
        // Apply characters printed before the sequence with the link state
        // that was current when they were printed (same inline flush as
        // csi_dispatch), then switch state for what follows.
        if let Ok(mut screen) = self.screen.write() {
            if !self.pending_ops.is_empty() {
                for op in self.pending_ops.drain(..) {
                    match op {
                        ScreenOp::PutChar(ch) => screen.put_char(ch),
                        ScreenOp::Newline => screen.newline(),
                        ScreenOp::CarriageReturn => screen.carriage_return(),
                        ScreenOp::Backspace => screen.backspace(),
                        ScreenOp::Tab => screen.tab(),
                    }
                }
                screen.dirty = true;
            }

            // OSC 0 / OSC 2: the child names itself (icon+title / title).
            // An empty title clears. Stored on the screen; the host app
            // polls it (the PTY reader thread runs this — it cannot emit
            // PanelEvents itself).
            if params
                .first()
                .is_some_and(|p| p.len() == 1 && (p[0] == b'0' || p[0] == b'2'))
            {
                let title: Option<&[u8]> = params.get(1).copied().filter(|t| !t.is_empty());
                screen.title = title.map(|t| String::from_utf8_lossy(t).into_owned());
                screen.dirty = true;
            }

            // OSC 8 ; params ; URI — an empty URI closes the open link.
            // params[1] (the `id=…` hint) is accepted but ignored: cells
            // reference the interned URI directly.
            if params.first().is_some_and(|p| p.len() == 1 && p[0] == b'8') {
                let uri: Option<&[u8]> = params.get(2).copied().filter(|uri| !uri.is_empty());
                match uri {
                    Some(uri) => {
                        let text = String::from_utf8_lossy(uri);
                        let id = screen.hyperlink_intern(&text);
                        screen.current_hyperlink = Some(id);
                    }
                    None => screen.current_hyperlink = None,
                }
                screen.dirty = true;
            }
        }

        // OSC 133: the shell marks where a prompt, a command and its output
        // begin and end. The mark is where the cursor is after all the text
        // before it.
        if params.first() == Some(&&b"133"[..]) {
            self.flush();
            let kind = params.get(1).and_then(|kind| kind.first()).copied();
            let exit = params
                .get(2)
                .and_then(|code| std::str::from_utf8(code).ok())
                .and_then(|code| code.parse().ok());
            if let (Some(kind), Ok(mut screen)) = (kind, self.screen.write()) {
                screen.shell_mark(kind, exit);
            }
            return;
        }

        // OSC 7 / OSC 9;9: the shell reports its working directory in-band.
        // PowerShell's `Set-Location` leaves the process directory untouched,
        // so on Windows this report is the only thing that follows it.
        if !matches!(params.first(), Some(&b"7") | Some(&b"9")) {
            return;
        }
        let local_host = std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_default();
        if let Some(cwd) = super::osc_cwd::parse_osc_cwd(params, &local_host) {
            if let Ok(mut screen) = self.screen.write() {
                screen.reported_cwd = Some(cwd);
            }
        }
    }

    fn esc_dispatch(&mut self, intermediates: &[u8], _ignore: bool, byte: u8) {
        self.flush();
        if let [slot @ (b'(' | b')')] = intermediates {
            // SCS: designate a character set into G0 or G1. Sets other than
            // DEC Special Graphics (`0`) show as ASCII.
            let set = if byte == b'0' {
                Charset::DecSpecialGraphics
            } else {
                Charset::Ascii
            };
            if let Ok(mut screen) = self.screen.write() {
                screen.charsets[usize::from(*slot == b')')] = set;
            }
            return;
        }
        // `ESC # 8` and the like are other functions entirely.
        if !intermediates.is_empty() {
            return;
        }
        if let Ok(mut screen) = self.screen.write() {
            match byte {
                // DECSC / DECRC - save and restore the cursor. A client that
                // places a kitty image above the line it writes (`ESC 7` +
                // CUU, APC, `ESC 8`) relies on the restore: without it the
                // cursor stays on the image's row and the following text
                // overwrites it.
                b'7' => screen.save_cursor(),
                b'8' => screen.restore_cursor(),
                // RIS - full reset
                b'c' => {
                    screen.reset();
                    self.sync_output = false;
                }
                b'D' => {
                    // IND - Index: move down, scroll at bottom margin
                    if screen.cursor.0 >= screen.scroll_bottom {
                        screen.scroll_up();
                    } else {
                        screen.cursor.0 += 1;
                    }
                }
                b'M' => {
                    // RI - Reverse Index: move up, scroll at top margin
                    if screen.cursor.0 <= screen.scroll_top {
                        screen.scroll_down_region();
                    } else {
                        screen.cursor.0 -= 1;
                    }
                }
                _ => {}
            }
            screen.dirty = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pty_input::PtyInput;

    type PerformerHarness = (VtPerformer, PtyInput, Arc<RwLock<TerminalScreen>>);

    /// A performer whose replies stay queued in the returned input.
    fn performer() -> PerformerHarness {
        let input = PtyInput::unspawned();
        let screen = Arc::new(RwLock::new(TerminalScreen::new(24, 80)));
        let performer = VtPerformer::new(input.replies(), Arc::clone(&screen));
        (performer, input, screen)
    }

    fn feed(performer: &mut VtPerformer, bytes: &[u8]) {
        let mut parser = VtParser::new();
        for byte in bytes {
            parser.advance(performer, *byte);
        }
    }

    fn row_text(screen: &Arc<RwLock<TerminalScreen>>, row: usize) -> String {
        let s = screen.read().unwrap();
        let mut text = String::new();
        for cell in &s.active_buffer()[row] {
            cell.push_text(&mut text);
        }
        text.trim_end().to_string()
    }

    #[test]
    fn sgr_faint_is_stored_and_cleared_by_22() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"A\x1b[2mB\x1b[22mC");
        performer.flush();
        let s = screen.read().unwrap();
        let row = &s.active_buffer()[0];
        assert!(!row[0].style.dim, "A keeps normal intensity");
        assert!(row[1].style.dim, "B is faint (SGR 2)");
        assert!(!row[2].style.dim, "C is normal again (SGR 22)");
    }

    #[test]
    fn sgr_22_clears_bold_as_well_as_faint() {
        // ECMA-48: 22 is "normal intensity" — it clears bold *and* faint.
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x1b[1m\x1b[2mX\x1b[22mY");
        performer.flush();
        let s = screen.read().unwrap();
        let row = &s.active_buffer()[0];
        assert!(row[0].style.bold && row[0].style.dim);
        assert!(!row[1].style.bold && !row[1].style.dim);
    }

    #[test]
    fn psreadline_inline_prediction_is_faint_and_italic() {
        // The exact bytes PSReadLine 2.4.5 emits for an inline history
        // prediction after "git com": typed text, then the suffix in
        // `97;2;3`, then the cursor returns to the end of the input.
        let (mut performer, _capture, screen) = performer();
        feed(
            &mut performer,
            b"PS> \x1b[93mgit \x1b[37mcom\x1b[97m\x1b[2m\x1b[3mmit -m \"hi\"\x1b[5;27H\x1b[?25h",
        );
        performer.flush();

        assert_eq!(row_text(&screen, 0), "PS> git commit -m \"hi\"");
        let s = screen.read().unwrap();
        let row = &s.active_buffer()[0];
        // "PS> git com" is 11 columns: the typed 'c' sits at 8, the
        // predicted suffix starts at 11.
        assert!(
            !row[8].style.dim && !row[8].style.italic,
            "typed text is normal intensity"
        );
        assert!(row[11].style.dim, "the predicted suffix is faint");
        assert!(row[11].style.italic);
        assert_eq!(
            s.cursor,
            (4, 26),
            "cursor returns to the end of the typed input"
        );
    }

    #[test]
    fn backslashes_and_brackets_are_printed_verbatim() {
        // `\[` / `\]` are bash PS1 markup that readline consumes; they never
        // reach the terminal, so program output containing them (regexes,
        // LaTeX, escaped markdown) must not be mangled.
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"s/\\[a\\]//g \\\r\nnext");
        performer.flush();
        assert_eq!(row_text(&screen, 0), "s/\\[a\\]//g \\");
        assert_eq!(row_text(&screen, 1), "next");
    }

    #[test]
    fn erase_in_line_removes_both_halves_of_a_wide_char() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, "中文x\x1b[2G\x1b[K".as_bytes());
        assert_eq!(row_text(&screen, 0), "");
        feed(&mut performer, "\x1b[1;1H中文x\x1b[4G\x1b[1X".as_bytes());
        assert_eq!(row_text(&screen, 0), "中  x");
    }

    /// OSC 133 marks land where the text before them left the cursor,
    /// and the end mark carries the exit code; in a full-screen program
    /// they mean nothing.
    #[test]
    fn shell_marks_are_placed_at_the_cursor() {
        use crate::terminal::marks::ShellCommand;
        let (mut performer, _capture, screen) = performer();
        feed(
            &mut performer,
            b"]133;A$ ls
]133;Ca
b]133;D;2
]133;A;click_events=1\\$ ",
        );
        feed(&mut performer, b"[?1049h]133;A");
        let commands: Vec<ShellCommand> =
            screen.read().unwrap().marks.commands().copied().collect();
        assert_eq!(
            commands,
            vec![
                ShellCommand {
                    prompt: 0,
                    output: Some(1),
                    end: Some(3),
                    exit: Some(2),
                },
                ShellCommand {
                    prompt: 3,
                    output: None,
                    end: None,
                    exit: None,
                },
            ]
        );
    }

    #[test]
    fn a_bell_is_noted_but_an_osc_ended_by_bel_is_not() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x1b]0;title\x07$ ");
        assert!(!screen.read().unwrap().bell);
        feed(&mut performer, b"\x07");
        assert!(screen.read().unwrap().bell);
    }

    #[test]
    fn bells_in_quick_succession_ring_once() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x07");
        assert!(screen.read().unwrap().bell);
        screen.write().unwrap().bell = false;

        feed(&mut performer, b"\x07\r\n\x07");
        assert!(
            !screen.read().unwrap().bell,
            "a bell within the interval rang"
        );

        performer.last_bell = Instant::now().checked_sub(BELL_INTERVAL);
        feed(&mut performer, b"\x07");
        assert!(screen.read().unwrap().bell);
    }

    #[test]
    fn line_controls_are_batched_only_inside_a_synchronized_update() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"ab\r\n");
        assert!(performer.pending_ops.is_empty());
        assert_eq!(screen.read().unwrap().cursor, (1, 0));

        feed(&mut performer, b"\x1b[?2026hcd\r\n");
        assert_eq!(screen.read().unwrap().cursor, (1, 0), "applied mid-update");
        feed(&mut performer, b"\x1b[?2026l");
        assert_eq!(screen.read().unwrap().cursor, (2, 0));
        assert_eq!(row_text(&screen, 1), "cd");

        feed(&mut performer, b"\x1b[?2026h\x1bc\r\n");
        assert_eq!(
            screen.read().unwrap().cursor,
            (1, 0),
            "reset left batching on"
        );
    }

    #[test]
    fn osc_cwd_reports_are_recorded_and_print_nothing() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x1b]9;9;\"D:\\work\"\x1b\\$ ");
        performer.flush();
        assert_eq!(
            screen.read().unwrap().reported_cwd,
            Some(std::path::PathBuf::from(r"D:\work"))
        );
        assert_eq!(row_text(&screen, 0), "$");

        feed(&mut performer, b"\x1b]7;file:///tmp/x\x07");
        assert_eq!(
            screen.read().unwrap().reported_cwd,
            Some(std::path::PathBuf::from("/tmp/x"))
        );
    }

    #[test]
    fn an_osc_longer_than_the_cap_is_dropped_whole() {
        let (mut performer, _capture, screen) = performer();
        let mut parser = VtParser::new();
        let mut input = b"\x1b]0;".to_vec();
        input.resize(input.len() + 3 * MAX_OSC_LEN, b'x');
        for byte in input {
            parser.advance(&mut performer, byte);
        }
        // vte's buffer was dropped at the cap instead of growing on.
        assert_eq!(parser.osc, OscState::Discarding);
        for &byte in b"\x07after\x1b]7;file:///tmp/y\x1b\\!" {
            parser.advance(&mut performer, byte);
        }
        performer.flush();
        let s = screen.read().unwrap();
        assert!(!s.bell, "the terminator of a dropped OSC rang the bell");
        assert_eq!(s.reported_cwd, Some(std::path::PathBuf::from("/tmp/y")));
        drop(s);
        assert_eq!(row_text(&screen, 0), "after!");
    }

    #[test]
    fn a_dropped_osc_ended_by_esc_lets_the_next_sequence_through() {
        let (mut performer, _capture, screen) = performer();
        let mut parser = VtParser::new();
        let mut input = b"\x1b]2;".to_vec();
        input.resize(input.len() + MAX_OSC_LEN + 10, b'x');
        input.extend_from_slice(b"\x1b[2;3Hz");
        for byte in input {
            parser.advance(&mut performer, byte);
        }
        performer.flush();
        assert_eq!(row_text(&screen, 0), "");
        assert_eq!(row_text(&screen, 1), "  z");
    }

    #[test]
    fn keyboard_query_reply_is_emitted() {
        let (mut performer, capture, _screen) = performer();
        feed(&mut performer, b"\x1b[?u");
        assert_eq!(capture.take_queued(), b"\x1b[?0u");
    }

    #[test]
    fn keyboard_modes_toggle_via_escape_sequences() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x1b[>1u");
        assert_eq!(
            screen.read().unwrap().keyboard_protocol,
            KeyboardProtocolMode::CsiUCompat
        );
        feed(&mut performer, b"\x1b[>4;2m");
        assert_eq!(
            screen.read().unwrap().keyboard_protocol,
            KeyboardProtocolMode::ModifyOtherKeys2
        );
        feed(&mut performer, b"\x1b[>4m");
        assert_eq!(
            screen.read().unwrap().keyboard_protocol,
            KeyboardProtocolMode::Legacy
        );
    }

    /// A cursor saved on a large screen, restored after the panel shrank,
    /// used to land outside the grid; the next insert sliced past the row
    /// and panicked the reader thread.
    #[test]
    fn cursor_saved_before_a_shrink_is_restored_inside_the_grid() {
        let cases: [(&[u8], &[u8]); 2] = [
            (b"\x1b[20;70H\x1b[s", b"\x1b[u"),
            (b"\x1b[20;70H\x1b[?1049h", b"\x1b[?1049l"),
        ];
        for (save, restore) in cases {
            let (mut performer, _capture, screen) = performer();
            feed(&mut performer, save);
            screen.write().unwrap().resize(5, 10);
            feed(&mut performer, restore);
            assert_eq!(screen.read().unwrap().cursor, (4, 9));
            feed(&mut performer, b"\x1b[3@\x1b[3P\x1b[3X\x1b[2L\x1b[2Mx");
            performer.flush();
            // IL/DL leave the cursor in column 0.
            assert_eq!(row_text(&screen, 4), "x");
        }

        // A saved position outside the grid is clamped on restore as well.
        let (mut performer, _capture, screen) = performer();
        screen.write().unwrap().saved_cursor = Some((99, 999));
        feed(&mut performer, b"\x1b[u\x1b[@");
        assert_eq!(screen.read().unwrap().cursor, (23, 79));
    }

    /// terminfo's dch1/il1/dl1 for xterm-256color are the parameterless
    /// `CSI P`, `CSI L` and `CSI M`; vte reports the omitted parameter as 0.
    #[test]
    fn edit_and_scroll_sequences_without_a_count_act_once() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"abcd\x1b[1G\x1b[P");
        assert_eq!(row_text(&screen, 0), "bcd");
        feed(&mut performer, b"\x1b[0@");
        assert_eq!(row_text(&screen, 0), " bcd");
        feed(&mut performer, b"\x1b[2G\x1b[X");
        assert_eq!(row_text(&screen, 0), "  cd");

        feed(&mut performer, b"\x1b[H\x1b[2J1\r\n2\r\n3\x1b[1;1H\x1b[L");
        assert_eq!(row_text(&screen, 0), "");
        assert_eq!(row_text(&screen, 1), "1");
        feed(&mut performer, b"\x1b[M");
        assert_eq!(row_text(&screen, 0), "1");
        feed(&mut performer, b"\x1b[S");
        assert_eq!(row_text(&screen, 0), "2");
        feed(&mut performer, b"\x1b[T");
        assert_eq!(row_text(&screen, 0), "");
        assert_eq!(row_text(&screen, 1), "2");
    }

    /// IL and DL (`CSI L` / `CSI M`) do nothing with the cursor outside
    /// the scroll region; inside it they move only the lines from the
    /// cursor down to the bottom margin, and put the cursor in column 0
    /// (ECMA-48, xterm).
    #[test]
    fn insert_and_delete_lines_keep_to_the_scroll_region() {
        let (mut performer, _capture, screen) = performer();
        let rows = |screen: &Arc<RwLock<TerminalScreen>>| -> Vec<String> {
            (0..8).map(|row| row_text(screen, row)).collect()
        };
        let fill = |performer: &mut VtPerformer| {
            feed(
                performer,
                b"\x1b[r\x1b[H\x1b[2J0\r\n1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n7",
            );
            // Region rows 2..=5 (0-based); DECSTBM homes the cursor.
            feed(performer, b"\x1b[3;6r");
        };
        let untouched = ["0", "1", "2", "3", "4", "5", "6", "7"];

        // Above and below the region: nothing moves, the cursor stays put.
        for (at, op) in [(b"\x1b[1;5H", b"\x1b[L"), (b"\x1b[8;5H", b"\x1b[M")] {
            fill(&mut performer);
            feed(&mut performer, at);
            feed(&mut performer, op);
            assert_eq!(rows(&screen), untouched, "{op:?}");
            let cursor = screen.read().unwrap().cursor;
            assert_eq!(cursor.1, 4, "{op:?} moved the cursor");
        }
        fill(&mut performer);
        feed(&mut performer, b"\x1b[1;5H\x1b[M\x1b[8;5H\x1b[L");
        assert_eq!(rows(&screen), untouched);

        // IL inside: blanks at the cursor, lines pushed past the bottom
        // margin are lost, the line below the region stays.
        fill(&mut performer);
        feed(&mut performer, b"\x1b[4;6H\x1b[2L");
        assert_eq!(rows(&screen), ["0", "1", "2", "", "", "3", "6", "7"]);
        assert_eq!(screen.read().unwrap().cursor, (3, 0));

        // DL inside: the region closes up over the cursor, blanks come in
        // at the bottom margin, the line below the region does not.
        fill(&mut performer);
        feed(&mut performer, b"\x1b[3;4H\x1b[3M");
        assert_eq!(rows(&screen), ["0", "1", "5", "", "", "", "6", "7"]);
        assert_eq!(screen.read().unwrap().cursor, (2, 0));

        // A count beyond the region clears it to the bottom margin.
        fill(&mut performer);
        feed(&mut performer, b"\x1b[4;1H\x1b[99L");
        assert_eq!(rows(&screen), ["0", "1", "2", "", "", "", "6", "7"]);
        fill(&mut performer);
        feed(&mut performer, b"\x1b[4;1H\x1b[99M");
        assert_eq!(rows(&screen), ["0", "1", "2", "", "", "", "6", "7"]);
    }

    #[test]
    fn esc_7_and_esc_8_save_and_restore_cursor_and_style() {
        let (mut performer, _capture, screen) = performer();
        feed(
            &mut performer,
            b"\x1b[3;5H\x1b[1m\x1b7\x1b[m\x1b[10;10Hx\x1b8y",
        );
        performer.flush();
        let s = screen.read().unwrap();
        assert_eq!(s.cursor, (2, 5));
        assert!(s.active_buffer()[2][4].style.bold, "style was not restored");
        assert_eq!(s.active_buffer()[2][4].ch, 'y');
        drop(s);

        // `ESC # 8` (DECALN) shares the final byte but is not DECRC.
        feed(&mut performer, b"\x1b[1;1H\x1b#8");
        assert_eq!(screen.read().unwrap().cursor, (0, 0));
    }

    #[test]
    fn esc_c_resets_the_screen_but_keeps_scrollback() {
        let (mut performer, _capture, screen) = performer();
        for _ in 0..30 {
            feed(&mut performer, b"line\r\n");
        }
        feed(
            &mut performer,
            b"\x1b[1;31m\x1b[5;10r\x1b[?25l\x1b[?1h\x1b[?2004htext",
        );
        performer.flush();
        let scrollback = screen.read().unwrap().scrollback.len();
        assert!(scrollback > 0);

        feed(&mut performer, b"\x1bc");
        let s = screen.read().unwrap();
        assert_eq!(s.cursor, (0, 0));
        assert!(s.active_buffer().iter().flatten().all(|c| c.ch == ' '));
        assert_eq!((s.scroll_top, s.scroll_bottom), (0, 23));
        assert!(s.cursor_visible && !s.application_cursor_keys && !s.bracketed_paste_mode);
        assert!(!s.current_style.bold);
        assert_eq!(s.scrollback.len(), scrollback);
    }

    #[test]
    fn resize_to_zero_is_floored_and_cursor_motion_stays_safe() {
        let (mut performer, _capture, screen) = performer();
        screen.write().unwrap().resize(0, 0);
        {
            let s = screen.read().unwrap();
            assert_eq!((s.rows, s.cols), (1, 1));
        }
        feed(
            &mut performer,
            b"\x1b[5B\x1b[5C\x1b[9E\x1b[9G\x1b[9d\x1b[@\x1b[Px",
        );
        performer.flush();
        assert_eq!(screen.read().unwrap().cursor, (0, 0));
        assert_eq!(row_text(&screen, 0), "x");
    }

    /// ncurses (6.1+, xterm-256color) enables mouse reporting as
    /// `CSI ? 1006 ; 1000 h`: every mode in the list applies.
    #[test]
    fn every_private_mode_in_a_list_applies() {
        use crate::terminal::MouseTrackingMode;
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x1b[?1006;1000;2004h");
        {
            let s = screen.read().unwrap();
            assert!(s.sgr_mouse_mode && s.bracketed_paste_mode);
            assert!(s.mouse_tracking == MouseTrackingMode::Normal);
        }
        feed(&mut performer, b"\x1b[?1000;1006l");
        let s = screen.read().unwrap();
        assert!(!s.sgr_mouse_mode);
        assert!(s.mouse_tracking == MouseTrackingMode::None);
    }

    /// `ESC ( 0` draws lines from letters (tmux, mc, ncurses without UTF-8
    /// line drawing), in G0 or in G1 behind Shift Out; `ESC ( B` and Shift
    /// In bring back ASCII.
    #[test]
    fn dec_special_graphics_draw_lines() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x1b(0lqqk\x1b(B lqk\r\n");
        feed(&mut performer, b"\x1b)0x\x0ex\x0fx\r\n");
        performer.flush();
        assert_eq!(row_text(&screen, 0), "┌──┐ lqk");
        assert_eq!(row_text(&screen, 1), "x│x");
        // A reset goes back to ASCII.
        feed(&mut performer, b"\x1b(0\x1bcq");
        performer.flush();
        assert_eq!(row_text(&screen, 0), "q");
    }

    /// A DECSC/DECRC pair inside a full-screen program uses the alternate
    /// screen's slot: leaving it still puts the cursor back where the
    /// shell had it.
    #[test]
    fn each_screen_keeps_its_own_saved_cursor() {
        let (mut performer, _capture, screen) = performer();
        feed(
            &mut performer,
            b"\x1b[5;7H\x1b[?1049h\x1b[2;3H\x1b7\x1b[9;9H\x1b8",
        );
        assert_eq!(screen.read().unwrap().cursor, (1, 2));
        feed(&mut performer, b"\x1b[?1049l");
        assert_eq!(screen.read().unwrap().cursor, (4, 6));
        // ESC 7 / ESC 8 on the main screen are untouched by the alternate one.
        feed(
            &mut performer,
            b"\x1b[3;3H\x1b7\x1b[?1049h\x1b7\x1b[?1049l\x1b[1;1H\x1b8",
        );
        assert_eq!(screen.read().unwrap().cursor, (2, 2));
    }

    /// `CSI 3 J` erases the scrollback only; the screen and the cursor stay.
    #[test]
    fn erase_saved_lines_keeps_the_screen() {
        let (mut performer, _capture, screen) = performer();
        for i in 0..30 {
            feed(&mut performer, format!("line{i}\r\n").as_bytes());
        }
        feed(&mut performer, b"$ ");
        performer.flush();
        let cursor = screen.read().unwrap().cursor;
        feed(&mut performer, b"\x1b[3J");
        let s = screen.read().unwrap();
        assert!(s.scrollback.is_empty());
        assert_eq!(s.cursor, cursor);
        drop(s);
        assert_eq!(row_text(&screen, 23), "$");
        assert_eq!(row_text(&screen, 0), "line7");
    }

    #[test]
    fn da_and_dsr_replies_use_current_screen_state() {
        let (mut performer, capture, screen) = performer();
        screen.write().unwrap().cursor = (1, 2);

        feed(&mut performer, b"\x1b[c");
        feed(&mut performer, b"\x1b[6n");

        assert_eq!(&*capture.take_queued(), b"\x1b[?1;2c\x1b[2;3R");
    }

    #[test]
    fn identity_and_cell_geometry_replies_name_the_workbench() {
        let (mut performer, capture, screen) = performer();
        screen.write().unwrap().cell_px = (12, 24);

        feed(&mut performer, b"\x1b[16t");
        feed(&mut performer, b"\x1b[14t");
        feed(&mut performer, b"\x1b[18t");
        feed(&mut performer, b"\x1b[>q");

        // 80 cols × 12 px = 960, 24 rows × 24 px = 576; the text area is 24×80
        // cells; XTVERSION names the terminal the client is really talking to.
        assert_eq!(
            &*capture.take_queued(),
            concat!(
                "\x1b[6;24;12t",
                "\x1b[4;576;960t",
                "\x1b[8;24;80t",
                "\x1bP>|zetawork(",
                env!("CARGO_PKG_VERSION"),
                ")\x1b\\"
            )
            .as_bytes()
        );
    }

    #[test]
    fn cell_size_queries_stay_unanswered_until_the_renderer_reports_a_cell() {
        // A pane painted by a native terminal owns no pixels: silence is honest,
        // and the client keeps its own fallback instead of being told a lie.
        let (mut performer, capture, screen) = performer();
        assert_eq!(screen.read().unwrap().cell_px, (0, 0));

        feed(&mut performer, b"\x1b[16t\x1b[14t");
        assert!(capture.take_queued().is_empty());

        screen.write().unwrap().cell_px = (9, 18);
        feed(&mut performer, b"\x1b[16t");
        assert_eq!(&*capture.take_queued(), b"\x1b[6;18;9t");
    }

    #[test]
    fn a_kitty_apc_is_cut_out_of_the_stream_and_placed_at_the_cursor() {
        let capture = PtyInput::unspawned();
        let screen = Arc::new(RwLock::new(TerminalScreen::new(10, 20)));
        screen.write().unwrap().cell_px = (12, 24);
        let mut stream = StreamParser::new_with_replies(capture.replies(), Arc::clone(&screen));

        // 1×1 red RGBA at row 2, column 3 (1-based CSI), 3×2 cells, then text.
        stream.feed(b"\x1b[2;3H");
        stream.feed(b"\x1b_Ga=T,f=32,i=42,c=3,r=2,s=1,v=1,q=0;/wAA/w==\x1b\\");
        stream.feed(b"X");
        stream.flush();

        {
            let screen = screen.read().unwrap();
            let placements = screen.graphics.placements();
            assert_eq!(placements.len(), 1);
            let (placement, image) = &placements[0];
            assert_eq!((placement.row, placement.column), (1, 2));
            assert_eq!(
                placement.rect(image, screen.cell_px),
                crate::kitty::Rect {
                    x: 24,
                    y: 24,
                    width: 36,
                    height: 48
                }
            );
            assert_eq!(image.rgba, vec![255, 0, 0, 255]);
        }
        // The payload is never printed, and the cursor never moved: `X` lands
        // in the placement's own cell.
        assert_eq!(row_text(&screen, 1), "  X");
        assert_eq!(&*capture.take_queued(), b"\x1b_Gi=42;OK\x1b\\");
    }

    #[test]
    fn a_sidebar_snapshot_apc_is_captured_and_never_drawn() {
        let capture = PtyInput::unspawned();
        let screen = Arc::new(RwLock::new(TerminalScreen::new(10, 20)));
        let mut stream = StreamParser::new_with_replies(capture.replies(), Arc::clone(&screen));

        stream.feed(b"A");
        stream.feed(b"\x1b_zeta;sidebar;eyJ2IjoxfQ==\x1b\\");
        stream.feed(b"B");
        stream.flush();

        {
            let mut screen = screen.write().unwrap();
            assert_eq!(
                screen.take_sidebar_apc().as_deref(),
                Some(b"eyJ2IjoxfQ==".as_slice()),
                "the body after the prefix arrives intact"
            );
            assert!(
                screen.take_sidebar_apc().is_none(),
                "taking the snapshot empties the slot"
            );
        }
        // A sideband, not output: the grid keeps only the printed text, no
        // graphics reply is written back, and no image is placed.
        assert_eq!(row_text(&screen, 0), "AB");
        assert!(capture.take_queued().is_empty());
        assert!(screen.read().unwrap().graphics.placements().is_empty());
    }

    #[test]
    fn an_empty_sidebar_body_replaces_the_previous_snapshot() {
        let capture = PtyInput::unspawned();
        let screen = Arc::new(RwLock::new(TerminalScreen::new(4, 10)));
        let mut stream = StreamParser::new_with_replies(capture.replies(), Arc::clone(&screen));

        stream.feed(b"\x1b_zeta;sidebar;b25l\x1b\\");
        // The TUI's clear frame: the host drops the column.
        stream.feed(b"\x1b_zeta;sidebar;\x1b\\");
        assert_eq!(
            screen.write().unwrap().take_sidebar_apc(),
            Some(Vec::new()),
            "an empty body is still a snapshot: it means clear"
        );
    }

    #[test]
    fn a_sidebar_apc_does_not_disturb_graphics() {
        let capture = PtyInput::unspawned();
        let screen = Arc::new(RwLock::new(TerminalScreen::new(6, 10)));
        screen.write().unwrap().cell_px = (12, 24);
        let mut stream = StreamParser::new_with_replies(capture.replies(), Arc::clone(&screen));

        stream.feed(b"\x1b_zeta;sidebar;eyJ2IjoxfQ==\x1b\\");
        stream.feed(b"\x1b_Ga=T,f=32,i=7,c=1,r=1,s=1,v=1,q=0;/wAA/w==\x1b\\");
        stream.flush();

        let mut screen = screen.write().unwrap();
        assert_eq!(
            screen.graphics.placements().len(),
            1,
            "the image still lands"
        );
        assert_eq!(
            screen.take_sidebar_apc().as_deref(),
            Some(b"eyJ2IjoxfQ==".as_slice()),
            "both sidebands keep their own slot"
        );
    }

    #[test]
    fn an_image_placed_over_the_cursor_line_restores_the_cursor() {
        // What the client emits for a block's last line: save, step up to the
        // block's first row, place the image there, restore, keep writing.
        let capture = PtyInput::unspawned();
        let screen = Arc::new(RwLock::new(TerminalScreen::new(10, 20)));
        screen.write().unwrap().cell_px = (12, 24);
        let mut stream = StreamParser::new_with_replies(capture.replies(), Arc::clone(&screen));

        stream.feed(b"\x1b[5;1H");
        stream.feed(b"\x1b7\x1b[2A");
        stream.feed(b"\x1b_Ga=T,f=32,i=8,c=2,r=3,s=1,v=1,q=2;/wAA/w==\x1b\\");
        stream.feed(b"\x1b8X");
        stream.flush();

        let placements = screen.read().unwrap().graphics.placements();
        assert_eq!(placements.len(), 1);
        // Row 5 (1-based) minus the two CUU steps lands on row 2, 0-based.
        assert_eq!((placements[0].0.row, placements[0].0.column), (2, 0));
        // The restore put the cursor back on row 4, so the text lands there and
        // not over the placement.
        assert_eq!(row_text(&screen, 4), "X");
        assert_eq!(row_text(&screen, 2), "");
    }

    #[test]
    fn a_deleted_kitty_image_leaves_nothing_to_paint() {
        let capture = PtyInput::unspawned();
        let screen = Arc::new(RwLock::new(TerminalScreen::new(10, 20)));
        let mut stream = StreamParser::new_with_replies(capture.replies(), Arc::clone(&screen));
        stream.feed(b"\x1b_Ga=T,f=32,i=5,c=2,r=2,s=1,v=1,q=2;/wAA/w==\x1b\\");
        assert_eq!(screen.read().unwrap().graphics.placements().len(), 1);
        stream.feed(b"\x1b_Ga=d,d=I,i=5,q=2\x1b\\");
        assert!(screen.read().unwrap().graphics.placements().is_empty());
    }

    fn row_links(screen: &Arc<RwLock<TerminalScreen>>, row: usize) -> Vec<Option<u32>> {
        let s = screen.read().unwrap();
        s.active_buffer()[row]
            .iter()
            .map(|cell| cell.link)
            .collect()
    }

    #[test]
    fn osc8_open_stamps_cells_and_close_clears() {
        let (mut performer, _capture, screen) = performer();
        // BEL-terminated open, then a BEL-terminated close.
        feed(
            &mut performer,
            b"\x1b]8;id=abc;file:///tmp/a.rs\x07link\x1b]8;;\x07done",
        );
        performer.flush();

        let s = screen.read().unwrap();
        assert_eq!(s.hyperlink_uri(0), Some("file:///tmp/a.rs"));
        let links = row_links(&screen, 0);
        // 'l','i','n','k' linked; 'done' is not.
        assert_eq!(links[0], Some(0));
        assert_eq!(links[3], Some(0));
        assert_eq!(links[4], None);
        assert_eq!(links[7], None);
        assert_eq!(row_text(&screen, 0), "linkdone");
    }

    #[test]
    fn osc8_accepts_st_terminator() {
        let (mut performer, _capture, screen) = performer();
        feed(
            &mut performer,
            "\x1b]8;;file:///tmp/b.rs\x1b\\x\x1b]8;;\x1b\\y".as_bytes(),
        );
        performer.flush();

        let s = screen.read().unwrap();
        assert_eq!(s.hyperlink_uri(0), Some("file:///tmp/b.rs"));
        assert_eq!(row_links(&screen, 0)[0], Some(0));
        assert_eq!(row_links(&screen, 0)[1], None);
    }

    #[test]
    fn osc8_reopen_without_close_switches_uri() {
        let (mut performer, _capture, screen) = performer();
        feed(
            &mut performer,
            b"\x1b]8;;file:///a.rs\x07aa\x1b]8;;file:///b.rs\x07bb",
        );
        performer.flush();

        let s = screen.read().unwrap();
        assert_eq!(s.hyperlink_uri(0), Some("file:///a.rs"));
        assert_eq!(s.hyperlink_uri(1), Some("file:///b.rs"));
        let links = row_links(&screen, 0);
        assert_eq!(links[0], Some(0)); // 'a'
        assert_eq!(links[1], Some(0));
        assert_eq!(links[2], Some(1)); // 'b'
        assert_eq!(links[3], Some(1));
    }

    #[test]
    fn osc8_deduplicates_identical_uris() {
        let (mut performer, _capture, screen) = performer();
        feed(
            &mut performer,
            b"\x1b]8;;file:///same.rs\x07a\x1b]8;;\x07 \x1b]8;;file:///same.rs\x07b",
        );
        performer.flush();
        assert_eq!(screen.read().unwrap().hyperlinks.len(), 1);
    }

    #[test]
    fn osc8_region_survives_newlines_and_wrap() {
        let (mut performer, _capture, screen) = performer();
        // One open link spanning a hard newline and an auto-wrap (the row is
        // filled to width 80).
        let long = "z".repeat(80);
        feed(
            &mut performer,
            format!("\x1b]8;;file:///multi.rs\x07first{long}\r\nsecond\x1b]8;;\x07").as_bytes(),
        );
        performer.flush();

        let s = screen.read().unwrap();
        assert_eq!(s.hyperlink_uri(0), Some("file:///multi.rs"));
        assert_eq!(s.hyperlinks.len(), 1);
        // Row 0: fully linked (soft-wrapped at width 80).
        assert!(row_links(&screen, 0).iter().all(|l| *l == Some(0)));
        // Row 1: the wrapped tail of the link (5 z's, cols 0-4).
        assert_eq!(row_links(&screen, 1)[0], Some(0));
        assert_eq!(row_links(&screen, 1)[4], Some(0));
        assert_eq!(row_links(&screen, 1)[5], None);
        // The hard newline moves to row 2: 'second' is still inside the
        // same link there.
        assert_eq!(row_links(&screen, 2)[0], Some(0));
        assert_eq!(row_links(&screen, 2)[5], Some(0));
    }

    #[test]
    fn osc0_and_osc2_titles_are_stored() {
        let (mut performer, _capture, screen) = performer();
        // OSC 0 with BEL, OSC 2 with ST — both must land.
        feed(&mut performer, b"\x1b]0;bel title\x07");
        feed(&mut performer, "\x1b]2;st title\x1b\\".as_bytes());
        performer.flush();
        assert_eq!(screen.read().unwrap().title.as_deref(), Some("st title"));
    }

    #[test]
    fn osc_titles_overwrite_and_empty_clears() {
        let (mut performer, _capture, screen) = performer();
        feed(&mut performer, b"\x1b]2;first\x07");
        feed(&mut performer, b"\x1b]0;second\x07");
        performer.flush();
        assert_eq!(screen.read().unwrap().title.as_deref(), Some("second"));

        feed(&mut performer, b"\x1b]2;\x07");
        performer.flush();
        assert_eq!(screen.read().unwrap().title, None, "an empty title clears");
    }
}
