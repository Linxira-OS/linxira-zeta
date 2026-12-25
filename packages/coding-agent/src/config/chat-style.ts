/**
 * How the agent's first screen is composed (`display.chatStyle`).
 *
 * - `reader`: a centered reading column (the default): narrow transcript and
 *   composer, generous side margins.
 * - `main`: the main column: full-width content with a left-aligned first
 *   screen.
 * - `console`: the terminal-native console: plain, full-width rows with the
 *   first screen centered on a narrower card.
 *
 * The same vocabulary is rendered by the terminal painter and by TSP hosts, so
 * it lives outside both.
 */
export const CHAT_STYLES = ["reader", "main", "console"] as const;

export type ChatStyle = (typeof CHAT_STYLES)[number];
