"use client";

/**
 * Composer container: the ported `ChipComposer` plus the wiring Zeta's runtime
 * actually has.
 *
 * Studio kept a *local* draft queue (`queueEdit.ts` + `MessageQueueBar`) that it
 * flushed through `core.prompt` when the run ended, and mutated the runtime's
 * own queue through `session.queue.*` commands. Zeta's runtime owns the queue
 * and exposes only its contents (`AgentState.queuedMessages`) plus two appends
 * (`steer`, `follow_up`); there is no remove/promote route, so this container
 * shows the queue and offers the one action the gateway supports — inserting a
 * correction into the running turn.
 */

import { useMemo, useRef, useState } from "react";
import type { ComposerChip, ComposerSnapshot } from "./types";
import { ChipComposer, type ChipComposerHandle } from "./ChipComposer";
import { loadMentions, createMentionSources, createWorkspaceFileIndex } from "./mentions";
import { catalogWithGatewayCommands, resolveSlashExecute, BUILTIN_SLASH_CATALOG, type SlashNativeUi, type StudioSlashCommand } from "./commands";
import { createComposerDispatchGate } from "./dispatch";

export interface GatewaySlashCommand {
  readonly name: string;
  readonly description?: string;
  readonly source: "extension" | "prompt" | "skill";
}

export interface StudioComposerProps {
  /** Session commands the gateway advertises (`get_state.commands` / `useAgentSession.slashCommands`). */
  readonly gatewayCommands?: readonly GatewaySlashCommand[];
  /** Workspace root; `@` mentions and file capsules resolve against it. */
  readonly cwd: string;
  /** A turn is in flight: Enter queues as a follow-up instead of prompting. */
  readonly running: boolean;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  /** Runtime queue, straight from `AgentState.queuedMessages`. */
  readonly queued?: { readonly steering: readonly string[]; readonly followUp: readonly string[] };
  /** Send a prompt. The shell maps this onto `handleSend` from `useAgentSession`. */
  readonly onPrompt: (text: string, images: ComposerSnapshot["images"], chips: readonly ComposerChip[]) => void;
  /** Queue a follow-up for after the current turn. */
  readonly onFollowUp: (text: string, images: ComposerSnapshot["images"]) => void;
  /** Insert a correction into the running turn. */
  readonly onSteer: (text: string) => void;
  /** `/model`, `/skills`, … the shell navigates or opens a picker. */
  readonly onOpenSurface: (surface: SlashNativeUi) => void;
  /** `/model provider/model`, `/thinking high`, `/compact`, `/plan`. */
  readonly onAgentCommand: (name: string, input: Record<string, unknown>) => void;
  readonly onError?: (message: string) => void;
}

export function StudioComposer({
  gatewayCommands,
  cwd,
  running,
  disabled = false,
  placeholder,
  queued,
  onPrompt,
  onFollowUp,
  onSteer,
  onOpenSurface,
  onAgentCommand,
  onError,
}: StudioComposerProps) {
  const composerRef = useRef<ChipComposerHandle>(null);
  // One synchronous gate for both Enter paths: a double submit would otherwise
  // send the same draft twice before React re-rendered `running`.
  const gate = useRef(createComposerDispatchGate());
  const [empty, setEmpty] = useState(true);
  const sources = useMemo(() => createMentionSources(cwd), [cwd]);
  const files = useMemo(() => createWorkspaceFileIndex(cwd), [cwd]);
  const catalog = useMemo(
    () => catalogWithGatewayCommands(BUILTIN_SLASH_CATALOG, gatewayCommands ?? []),
    [gatewayCommands],
  );

  const snapshotNow = (): ComposerSnapshot | null => composerRef.current?.getSnapshot() ?? null;

  const clear = () => composerRef.current?.clear();

  const runSlash = (command: StudioSlashCommand, args: string): void => {
    const execute = resolveSlashExecute(command, args);
    if (execute.kind === "none") return;
    clear();
    if (execute.kind === "native-ui") {
      onOpenSurface(execute.ui);
      return;
    }
    onAgentCommand(execute.name, execute.input);
  };

  const submit = (): void => {
    if (!gate.current.tryEnter()) return;
    try {
      const snapshot = snapshotNow();
      if (snapshot === null || (snapshot.text.trim().length === 0 && snapshot.images.length === 0)) return;
      const chips = snapshot.doc.nodes.flatMap((node) => (node.type === "chip" ? [node.chip] : []));
      onPrompt(snapshot.text, snapshot.images, chips);
      clear();
    } finally {
      gate.current.leave();
    }
  };

  const submitFollowUp = (): void => {
    if (!gate.current.tryEnter()) return;
    try {
      const snapshot = snapshotNow();
      if (snapshot === null || (snapshot.text.trim().length === 0 && snapshot.images.length === 0)) return;
      onFollowUp(snapshot.text, snapshot.images);
      clear();
    } finally {
      gate.current.leave();
    }
  };

  const queueCount = (queued?.steering.length ?? 0) + (queued?.followUp.length ?? 0);

  return (
    <div className="composer-shell studio-composer">
      {queueCount > 0 ? (
        <div className="composer-queue" role="group" aria-label="排队消息">
          <span className="cq-title">{running ? "本轮结束后发送" : "等待发送"} · {queueCount}</span>
          <ul className="cq-list">
            {(queued?.steering ?? []).map((text, index) => (
              <li key={`s-${index}`} className="cq-item is-steering">
                <span className="cq-text">{text}</span>
                <span className="cq-kind">纠偏</span>
              </li>
            ))}
            {(queued?.followUp ?? []).map((text, index) => (
              <li key={`f-${index}`} className="cq-item is-follow-up">
                <span className="cq-text">{text}</span>
                <span className="cq-kind">跟进</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <ChipComposer
        ref={composerRef}
        {...(placeholder === undefined ? {} : { placeholder })}
        disabled={disabled}
        running={running}
        slashCatalog={catalog}
        loadMentions={(trigger, query) => loadMentions(sources, trigger, query, files)}
        onRunCommand={runSlash}
        onChange={(snapshot) => setEmpty(snapshot.text.length === 0 && snapshot.images.length === 0)}
        onSubmit={submit}
        onQueue={submitFollowUp}
        onFollowUp={submitFollowUp}
        {...(onError === undefined ? {} : { onError })}
      />
      <div className="composer-hint" data-empty={empty ? "true" : "false"}>
        <span className="ch-keys">
          <kbd>Enter</kbd> 发送 · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> 跟进 · <kbd>@</kbd> 引用 · <kbd>/</kbd> 指令
        </span>
        {running ? (
          <button
            type="button"
            className="btn small ghost composer-steer"
            disabled={empty}
            onClick={() => {
              const snapshot = snapshotNow();
              if (snapshot === null || snapshot.text.trim().length === 0) return;
              onSteer(snapshot.text);
              clear();
            }}
          >
            插入纠偏
          </button>
        ) : null}
      </div>
    </div>
  );
}
