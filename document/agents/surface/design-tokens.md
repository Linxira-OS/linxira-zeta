# Shared design tokens and theme contract (ADR-0180)

ADR-0180 establishes one visual language across `zeta-pages`, the States usage
panel (`packages/stats`), the TSP host chrome (`terminal/frontend`) and MyGo
native (`terminal/mygo-trial/native`). This file is the canonical contract for
semantic names, numeric scales and theme persistence.

**No cross-workspace imports.** Each surface ships its own CSS/Go bundle and
cannot import another workspace's stylesheet or TypeScript module. Core values
are therefore repeated at each bundle boundary, and parity is enforced by
tests instead of imports:

- `packages/stats/test/client-theme.test.ts` — Stats CSS/theme parity with
  `zeta-pages`.
- `terminal/frontend/zeta-pages/tests/designTokens.test.ts` — zeta-pages,
  TSP host CSS and MyGo numeric-scale parity.
- `terminal/mygo-trial/native/theme/theme_test.go` — MyGo native scale parity.

`terminal/frontend/zeta-pages/styles/tokens.css` is the reference copy of the
core palette; the tables below mirror it. Change a core value there first,
then update the other surfaces and run the parity tests.

## Theme contract

- **Attribute:** the resolved theme is written to
  `html[data-theme="light" | "dark"]`; both values must define every core
  token and set matching `color-scheme`.
- **Preferences:** `"system" | "light" | "dark"`. `"system"` resolves through
  `prefers-color-scheme: dark`.
- **Persistence:** canonical per-origin `localStorage` key **`zeta.theme`**.
  Never read another origin's storage; a browser origin cannot share storage
  with another origin anyway.
- **Legacy keys (same origin only, one-time fallback):**
  - `zeta.pages.theme` → zeta-pages
  - `zeta-stats-theme` → Stats
  Read the legacy key only when `zeta.theme` is absent or invalid, write the
  value to `zeta.theme`, and remove the legacy key when `removeItem` is
  available. Unknown/cross-surface keys are ignored.
- **Apply:** write `dataset.theme` (resolved), `dataset.themePreference`
  (preference), inline `style.colorScheme` (resolved), and the
  `meta[name="color-scheme"]` content (`"dark light"` / `"light dark"`).
  Stats `build.ts` performs the same migration in its pre-paint inline script.
- **Defaults:** preserve existing surface behavior when no preference is
  stored: zeta-pages defaults to `"dark"`; Stats defaults to `"system"`.

## Semantic color vocabulary

Core token names are fixed. Surfaces must not invent alternative names for
these roles, and must not redeclare core values with a different palette.
Surface-specific palettes (below) are additive only.

### Background and surface

| Token | Role | Light | Dark |
|---|---|---|---|
| `--bg` | Page/app canvas | `#fbfbfc` | `#121519` |
| `--bg-inset` | Inset canvas / input well | `#ffffff` | `#0e1013` |
| `--surface` | Default panel/card | `#ffffff` | `#1a1b1f` |
| `--surface-2` | Secondary raised surface | `#f2f2f5` | `#222329` |
| `--surface-3` | Pressed/strongest surface step | `#e8e8ec` | `#2b2c33` |
| `--surface-hover` | Hover wash | `rgba(20, 20, 30, 0.045)` | `rgba(235, 235, 245, 0.05)` |
| `--surface-active` | Pressed/selected wash | `rgba(20, 20, 30, 0.08)` | `rgba(235, 235, 245, 0.09)` |
| `--overlay` | Translucent layer above content | `rgba(15, 18, 25, 0.45)` | `rgba(0, 0, 0, 0.6)` |

`--overlay` is a scrim in zeta-pages. Stats uses the same name for a frosted
sheet (`backdrop-filter`); it may keep its local alpha values because the
compositing capability differs. All other surface tokens use the table values.

### Text, border and accent

| Token | Role | Light | Dark |
|---|---|---|---|
| `--text` | Primary text | `#1d2129` | `#e7e8eb` |
| `--text-2` | Secondary text | `#4e5560` | `#a7abb4` |
| `--text-3` | Tertiary text (alias `--muted`) | `#5c636e` | `#8b909a` |
| `--text-faint` | Faintest readable text | `#6d7480` | `#7c828c` |
| `--text-on-accent` | Text/icon on accent fills | `#ffffff` | `#121316` |
| `--border` | Default hairline | `rgba(15, 18, 25, 0.09)` | `rgba(255, 255, 255, 0.07)` |
| `--border-strong` | Strong hairline / divider | `rgba(15, 18, 25, 0.16)` | `rgba(255, 255, 255, 0.12)` |
| `--accent` | Brand/interactive accent | `#2563eb` | `#60a5fa` |
| `--accent-hover` | Accent hover | `#1d4ed8` | `#93c5fd` |
| `--accent-soft` | Tinted accent fill | `rgba(37, 99, 235, 0.1)` | `rgba(96, 165, 250, 0.14)` |
| `--accent-softer` | Subtler accent fill | `rgba(37, 99, 235, 0.06)` | `rgba(96, 165, 250, 0.08)` |
| `--accent-border` | Accent outline | `rgba(37, 99, 235, 0.35)` | `rgba(96, 165, 250, 0.4)` |

`--muted` must resolve to `--text-3`. Focus rings use `--accent`
(`--focus: var(--accent)` where a surface exposes a legacy `--focus`).

### Status

| Role | Token (+ soft) | Light | Dark |
|---|---|---|---|
| Success | `--green` / `--green-soft` | `#137a52` / `rgba(19, 122, 82, 0.12)` | `#46b983` / `rgba(70, 185, 131, 0.15)` |
| Warning | `--amber` / `--amber-soft` | `#8f5a05` / `rgba(143, 90, 5, 0.12)` | `#e0a23c` / `rgba(224, 162, 60, 0.15)` |
| Danger | `--red` / `--red-soft` | `#c0272c` / `rgba(192, 39, 44, 0.1)` | `#f06568` / `rgba(240, 101, 104, 0.14)` |
| Info | `--blue` / `--blue-soft` | `#1f6ba3` / `rgba(31, 107, 163, 0.12)` | `#5da9e0` / `rgba(93, 169, 224, 0.15)` |

Legacy aliases must forward to these tokens, not duplicate values:
`--ok → --green`, `--warn → --amber`, `--bad`/`--danger → --red`,
`--yellow → --amber`. Stats keeps its `--*-soft` status aliases and `--live`
(reserved for the live indicator; resolves to `--green`).

### Surface-specific palettes (additive only)

These are allowed where the surface capability requires them; they must not
redefine any core token above:

- **TSP host / MyGo terminal chrome:** selectable Light+/Dark+ chrome and
  16-colour ANSI/terminal palettes (`--term-*`, `--ansi-*`, `s.Palette`,
  `AnsiColors`) are terminal capabilities, not page chrome.
- **Stats data visualisation:** `--chart-grid`, `--chart-axis`,
  `--chart-cursor`, `--chart-primary`, `--chart-secondary`, the cyan→pink
  hero gradient pair (`--accent-a`, `--accent-b`, `--accent-gradient`),
  elevation `--shadow-*`, and the frosted `--overlay` alpha above.
- **zeta-pages data chrome:** file-type (`--ftype-*`), git status (`--git-*`,
  `--diff-*`), context/tint palettes and code highlight tokens.

## Numeric scale

The same numbers are used everywhere. Surfaces may alias legacy names to
these tokens, but must not introduce a different value for the same role.

### Radius

| Canonical token | Value | Role |
|---|---|---|
| `--r-4` | `6px` | small: chips, inline controls, tree rows |
| `--r-6` | `9px` | controls: buttons, menu items, inputs |
| `--r-8` | `12px` | cards, panels, popovers |
| `--r-10` | `16px` | modals, sheets, composer |
| `--r-full` | `999px` | pills and circles |

Legacy aliases: Stats `--r-chip/--r-control/--r-card/--r-panel/--r-pill` map to
the five steps above; TSP `--block-border-radius` is `--r-6` and
`--modal-border-radius` is `--r-4`; MyGo `RadiusSM/MD/LG/XL/Pill` are
`6/9/12/16/999`.

### Spacing

| Canonical token | Value | | Canonical token | Value |
|---|---|---|---|---|
| `--sp-2` | `2px` | | `--sp-12` | `12px` |
| `--sp-4` | `4px` | | `--sp-14` | `14px` |
| `--sp-6` | `6px` | | `--sp-16` | `16px` |
| `--sp-8` | `8px` | | `--sp-20` | `20px` |
| `--sp-10` | `10px` | | `--sp-24` | `24px` |
|  |  | | `--sp-32` | `32px` |

Web surfaces express the ladder as `calc(Npx * var(--density-scale))` with
`--density-scale: 1` by default (zeta-pages also supports `compact` 0.85 and
`cozy` 1.15). TSP and MyGo use the same numeric values at density 1; MyGo
exposes `Space2 … Space32` with T-shirt aliases.

### Type

| Canonical token | Value | Role |
|---|---|---|
| `--fs-11` | `11px` | metadata, timestamps, helper text |
| `--fs-12` | `12px` | labels, buttons, tree rows |
| `--fs-14` | `14px` | body, inputs, emphasized text |
| `--fs-16` | `16px` | section headings |
| `--fs-18` | `18px` | page titles, modal titles |
| `--fs-22` | `22px` | large headings, welcome |

Web surfaces express the ladder as `calc(Npx * var(--ui-font-scale))` with
`--ui-font-scale: 1`. MyGo `FontXS/SM/MD/LG/XL/2XL` are
`11/12/14/16/18/22`. Sub-11px micro labels that already exist in dense
terminal/chart chrome (`--text-xxs: 10px`, chart tick labels) are
surface-specific exceptions and must not grow the core ladder.

### Motion

| Token | Value | Role |
|---|---|---|
| `--dur-tactile` | `80ms` | press acknowledgement |
| `--dur-fast` | `120ms` | hover/colour, popovers |
| `--dur` | `180ms` | single element state change |
| `--dur-slow` | `250ms` | region size/place change |
| `--dur-slower` | `320ms` | whole surface arrival |
| `--dur-hero` | `480ms` | meaningful morph |
| `--loop-spin` | `800ms` | working spinner |
| `--loop-pulse` | `1400ms` | alive pulse/shimmer |
| `--loop-drift` | `2400ms` | ambient drift |
| `--loop-orbit` | `3200ms` | light orbit |
| `--loop-ambient` | `18000ms` | ambient field |
| `--stagger` | `40ms` | cascade gap |
| `--tip-delay` | `500ms` | hover-tip delay |
| `--shift-xs/sm/md/lg` | `4px/8px/12px/16px` | travel distance by size |
| `--ease` | `cubic-bezier(0.25, 0.1, 0.25, 1)` | state/colour |
| `--ease-out` | `cubic-bezier(0.16, 0.84, 0.44, 1)` | arrive |
| `--ease-in` | `cubic-bezier(0.5, 0, 0.75, 0)` | leave |
| `--ease-nav` | `cubic-bezier(0.32, 0.72, 0, 1)` | surface travel |
| `--ease-ios` | `cubic-bezier(0.25, 0.46, 0.45, 0.94)` | gesture settle |
| `--ease-emphasis` | `cubic-bezier(0.38, 0, 0.08, 1)` | morph |
| `--ease-loop` | `cubic-bezier(0.42, 0, 0.58, 1)` | there-and-back loops |

Stats keeps `--dur-1`, `--dur-2`, `--dur-3` as aliases for
`--dur-fast`, `--dur`, `--dur-slower` so existing route CSS keeps working.
