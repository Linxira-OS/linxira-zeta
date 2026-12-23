// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * The small view contract between a TSP host and this renderer.
 *
 * The host owns the wire protocol, the surface lifecycle and the mapping
 * between wire ids and the nodes below. This module only describes what the
 * renderer reads and what it reports back, so the host can adapt its parser
 * without this view importing any terminal or protocol code.
 */

/** Semantic colour of a node's chrome. Unknown values are treated as `neutral`. */
export type TspTone = "neutral" | "accent" | "info" | "success" | "warning" | "error" | "pending" | "muted" | "user";

/** One styled run of text (`s` is space-separated semantic tokens). */
export interface TspSpan {
    /** Literal text. Rendered as a text node, never as markup. */
    t: string;
    /** Space-separated style tokens (`muted`, `strong`, `accent`, `code`, …). */
    s?: string;
    /** Per-span clock effect. */
    fx?: "shimmer" | "pulse" | "none" | (string & {});
    /** Destination of a link span. Unsafe schemes are ignored. */
    href?: string;
    /** Sources the run cites: numbered chips follow it, opened on click. */
    cite?: TspCite | readonly TspCite[];
    /** Zeta extension: a fleet mark's state (drawn by the mark's own role). */
    status?: string;
}

/** One source a span cites (the wire's `TspCite`). */
export interface TspCite {
    /** Destination; a cite without a safe one is ignored. */
    href: string;
    title?: string;
    /** The number shown; by default the next free one, in order of first appearance. */
    n?: number;
    site?: string;
    snippet?: string;
}

/** Text given either as one plain string or as styled spans. */
export type TspText = string | readonly TspSpan[];

/** Scroll steps a scroller accepts (mirrors the wire `scroll` op). */
export type TspScrollBy = "line-up" | "line-down" | "page-up" | "page-down" | "start" | "end";

/** Where a revealed node lands inside its scroller (mirrors the wire `reveal` op). */
export type TspRevealAt = "start" | "end" | "nearest";

/** A node in a TSP document, already normalized by the host. */
export interface TspNode {
    /** Wire id, unique within the document. */
    id: string;
    /** Component kind (`text`, `button`, `editor`, …). Unknown kinds render a fallback. */
    kind: string;
    /** Kind-specific and common props. Unknown props are ignored. */
    props: Readonly<Record<string, unknown>>;
    /** Child nodes in document order. */
    children: readonly TspNode[];
    /**
     * The last `reveal` directive for this node, from the wire. The surface acts
     * on it when the document revision changes (or once when no revision is set).
     */
    reveal?: TspRevealAt;
    /** The last `scroll` directive for this node, from the wire. */
    scroll?: TspScrollBy;
}

/** A whole surface: roots plus an index of every reachable node. */
export interface TspDocument {
    /** Ids of the top-level nodes, in paint order. */
    rootIds: readonly string[];
    /** Node index; lookups of missing ids render nothing. */
    nodes: ReadonlyMap<string, TspNode>;
}

/** A typed value carried by `change` events. */
export type TspEventValue = boolean | number | string | readonly string[] | null;

/** A decoded blob the host holds for `image`/`media` nodes. */
export interface TspBlobData {
    /** MIME type from the upload (`image/png`, `image/svg+xml`, …). */
    mime: string;
    /** Raw bytes, content-addressed by the node's `blob` prop. */
    bytes: Uint8Array<ArrayBuffer>;
}

/**
 * An annotated picture the surface hands back for an `image` node: standard
 * base64 `data` of a `mime` image at its new pixel size. The wire's
 * `TspPicture`; a crop makes the size smaller than the original blob.
 */
export interface TspPicture {
    mime: "image/png" | "image/jpeg";
    data: string;
    w: number;
    h: number;
}

/**
 * An event the renderer reports to the host.
 *
 * It mirrors the TSP event vocabulary minus `sf` (the host knows the surface)
 * and adds full-value editor state: an editor `change` with the new text,
 * caret and selection, and `editor` after every text, caret or selection move.
 * `edit` stays the wire contract; adapters that cannot apply range edits use
 * the full-value events.
 */
export type TspSurfaceEvent =
    | {
          ev: "action";
          id: string;
          act: string;
          value?: string;
          mods?: readonly string[];
          checked?: boolean;
      }
    | { ev: "select"; id: string; item: string }
    | { ev: "activate"; id: string; item: string }
    | { ev: "toggle"; id: string; open?: boolean; item?: string; collapsed?: boolean }
    | { ev: "change"; id: string; item: string; value: TspEventValue }
    /** An `el` checkbox or radio flipped; `name` is its form-control group. */
    | { ev: "change"; id: string; checked?: boolean; name?: string }
    /**
     * An `image` node's annotated picture, sent when the user finishes in the
     * annotator. Only these flattened bytes reach the guest: the original blob
     * id, bytes and annotation marks stay local.
     */
    | { ev: "change"; id: string; value: TspPicture }
    /** A `doc`'s full new Markdown source after in-place editing. */
    | { ev: "change"; id: string; text: string }
    /**
     * An `editor`/`input`'s full new text after one user mutation. `cursor` is
     * the caret (UTF-16); `anchor` its selection anchor (`null` when collapsed).
     * The range edit above is the wire contract; this carries the whole value
     * for adapters that cannot apply range edits.
     */
    | {
          ev: "change";
          id: string;
          text: string;
          cursor: number;
          anchor: number | null;
          selection?: readonly [number, number];
          mode?: string;
      }
    /** In-place editing of a `doc` started (`on: true`) or ended. */
    | { ev: "editing"; id: string; on: boolean }
    | {
          ev: "edit";
          id: string;
          from: number;
          to: number;
          text: string;
          cursor: number;
          /** Length of the text the user edited; a mismatch makes the edit stale. */
          len: number;
      }
    /**
     * Full editor state after a text, caret or selection change. `edit` carries
     * the minimal range a wire guest should apply; `editor` is the local
     * convenience state event (TSP v1 has no wire event for a selection move).
     */
    | {
          ev: "editor";
          id: string;
          text: string;
          cursor: number;
          anchor: number | null;
          selection?: readonly [number, number];
          mode?: string;
      }
    | { ev: "paste"; id: string; text: string; cursor?: number; anchor?: number }
    | { ev: "focus"; id: string };

/** Size of the surface's viewport, in CSS pixels. */
export interface TspSurfaceSize {
    width: number;
    height: number;
}

/** Props of the controlled surface component. */
export interface TspSurfaceProps {
    /** The document to paint. The renderer never mutates it. */
    doc: TspDocument;
    /** Receives every user interaction; absent renders a read-only surface. */
    onEvent?: (event: TspSurfaceEvent) => void;
    /** Sends application shortcuts and submit keys from the focused surface. */
    onKeySequence?: (sequence: string) => void;
    /** Send a targeted paste instead of treating its contents as typed characters. */
    pasteToField?: boolean;
    /** Reports the surface's viewport after mount and whenever it changes. */
    onResize?: (size: TspSurfaceSize) => void;
    /** Extra class for the outer element (host theming/layout hooks). */
    className?: string;
    /** Base face requested by the program's `open` font. */
    font?: "sans" | "mono";
    /** Decoded image blobs held by the host, keyed by content address. */
    blobs?: ReadonlyMap<string, TspBlobData>;
    /** Features the host advertised in its hello reply (`annotate`, …). */
    features?: readonly string[];
    /**
     * Id of the node that owns keyboard focus from the wire `focus` op, when
     * the host forwards it. An editor matching it takes the DOM focus.
     */
    focusedId?: string | null;
    /** Whether the owning pane may take focus on a wire focus change. */
    focusEnabled?: boolean;
    /** Source surfaces covered by a page in a different pane are display-only. */
    interactive?: boolean;
    /** A window preference from the owning pane; 0 is opaque. */
    transparency?: number;
    /** Restore the view when the surface is shown again. */
    visible?: boolean;
    conversation?: boolean;
    /** Stylesheets installed by the program's `stylesheet` messages. */
    styles?: ReadonlyMap<string, string>;
    /** The program allows the user to dismiss this surface. */
    closable?: boolean;
    /** Dismiss request from the close affordance. */
    onClose?: () => void;
}
