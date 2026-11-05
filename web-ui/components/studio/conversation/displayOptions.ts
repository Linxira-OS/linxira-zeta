/**
 * Transcript display options.
 *
 * Studio read these from its own settings store. Zeta's `/api/settings` schema
 * has no transcript-display rows, so the port ships the defaults that match
 * Studio's, in one object the shell may override by passing `displayOptions`
 * down. No hidden second settings store.
 */

export type ToolActivityDetail = "full" | "concise" | "hidden";

export interface StudioDisplayOptions {
  /** Render the thinking summary above an assistant batch. */
  readonly showThinkingSummary: boolean;
  /** How much of a tool card is open by default. */
  readonly toolActivity: ToolActivityDetail;
  /** Show the intent line above a tool call. */
  readonly showToolIntent: boolean;
  /** Animate a still-streaming reply. */
  readonly streaming: boolean;
}

export const DEFAULT_DISPLAY_OPTIONS: StudioDisplayOptions = {
  showThinkingSummary: true,
  toolActivity: "concise",
  showToolIntent: true,
  streaming: true,
};
