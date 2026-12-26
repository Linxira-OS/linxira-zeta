/**
 * The only looks of the shared components (ADR-0207 D1): one role painter
 * per manifest entry, registered here and nowhere else. The core kind
 * painters under `@linxiraos/pi-tui/term/painters/` remain the fallback for
 * hosts that never load this module; a page may not register a second look
 * for these roles.
 */
import "./action-row";
import "./button";
import "./card";
import "./close";
import "./icon-button";
