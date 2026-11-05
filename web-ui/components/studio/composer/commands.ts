/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * The `/` menu is a session-command menu, not a skill picker. Studio's catalog
 * was written against its own Host command names; this one is written against
 * Zeta's agent commands (`POST /api/agent/:id`), so every entry either maps to
 * one of those names or opens a shell surface. An entry with no Zeta counterpart
 * is absent rather than disabled — the menu never advertises a command the
 * gateway would reject.
 */

import { snapshotFromDoc, snapshotIsEmpty } from "./serialize";
import type { ComposerDoc, ComposerSnapshot } from "./types";

/** Agent command names the composer is allowed to dispatch. */
export type SlashCommandName =
  | "prompt"
  | "steer"
  | "follow_up"
  | "abort"
  | "fork"
  | "compact"
  | "set_model"
  | "set_thinking_level"
  | "enter_plan_mode"
  | "plan_approve"
  | "mode_enter"
  | "mode_exit"
  | "bash";

export type SlashGroup = "session" | "mode" | "model" | "context" | "capability" | "workspace" | "help";

/** Shell surfaces a slash command can open instead of running an agent command. */
export type SlashNativeUi =
  | "model-picker"
  | "thinking-picker"
  | "settings"
  | "model-config"
  | "skills"
  | "agent-hub"
  | "git"
  | "usage"
  | "new-chat"
  | "plan-review"
  | "user-message-branch";

export type SlashSelect = "run-now" | "complete-args" | "native-ui" | "chip";

export type SlashTyped = {
  readonly name: SlashCommandName;
  readonly fromArgs?: (args: string) => Record<string, unknown>;
};

export type SlashSubcommand = {
  readonly name: string;
  readonly description: string;
  readonly usage?: string;
};

export type StudioSlashCommand = {
  readonly side?: boolean;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly description: string;
  readonly group: SlashGroup;
  readonly allowArgs: boolean;
  readonly hint?: string;
  readonly subcommands?: readonly SlashSubcommand[];
  readonly availability: "available" | "hidden" | "disabled";
  readonly disabledReason?: string;
  readonly risk: "normal" | "sensitive" | "destructive";
  readonly select: SlashSelect;
  readonly ui?: SlashNativeUi;
  readonly typed?: SlashTyped;
  /** Catalog rows contributed by the gateway (`/api/... get_commands`), not by this table. */
  readonly source?: "extension" | "prompt" | "skill";
};

export type SlashDraft = {
  readonly name: string;
  readonly args: string;
  readonly text: string;
};

export type SlashExecute =
  | { readonly kind: "native-ui"; readonly ui: SlashNativeUi }
  | { readonly kind: "typed"; readonly name: SlashCommandName; readonly input: Record<string, unknown> }
  | { readonly kind: "none" };

export const SLASH_GROUP_KEY: Record<SlashGroup, string> = {
  session: "composer.slashGroupSession",
  mode: "composer.slashGroupMode",
  model: "composer.slashGroupModel",
  context: "composer.slashGroupContext",
  capability: "composer.slashGroupCapability",
  workspace: "composer.slashGroupWorkspace",
  help: "composer.slashGroupHelp",
};

export const SLASH_GROUP_LABEL: Record<SlashGroup, string> = {
  session: "会话",
  mode: "模式",
  model: "模型",
  context: "上下文",
  capability: "能力",
  workspace: "工作区",
  help: "帮助",
};

const GROUP_ORDER: readonly SlashGroup[] = ["mode", "model", "session", "context", "capability", "workspace", "help"];

/** Zeta has one mutually-exclusive mode (plan); there are no solo modes. */
export const MODE_MUTEX = ["plan"] as const;
export const MODE_SOLO = [] as const;
export const MODE_CHIP_NAMES: Readonly<Record<string, true>> = { plan: true };

function cmd(
  name: string,
  description: string,
  group: SlashGroup,
  extra: Partial<Omit<StudioSlashCommand, "name" | "description" | "group">> = {},
): StudioSlashCommand {
  return {
    name,
    aliases: extra.aliases ?? [],
    description,
    group,
    allowArgs: extra.allowArgs === true,
    availability: extra.availability ?? "available",
    risk: extra.risk ?? "normal",
    select: extra.select ?? (extra.ui !== undefined ? "native-ui" : extra.allowArgs === true ? "complete-args" : "run-now"),
    ...(extra.hint === undefined ? {} : { hint: extra.hint }),
    ...(extra.subcommands === undefined ? {} : { subcommands: extra.subcommands }),
    ...(extra.disabledReason === undefined ? {} : { disabledReason: extra.disabledReason }),
    ...(extra.ui === undefined ? {} : { ui: extra.ui }),
    ...(extra.typed === undefined ? {} : { typed: extra.typed }),
    ...(extra.source === undefined ? {} : { source: extra.source }),
  };
}

function bareSlashName(name: string): string {
  return name.startsWith("/") ? name.slice(1) : name;
}

function normalizedSlashName(name: string): string {
  return bareSlashName(name).trim().toLowerCase();
}

/** Split `provider/model` from a `/model` argument. */
function modelRef(arg: string): { provider: string; modelId: string } | null {
  const value = arg.trim();
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return null;
  return { provider: value.slice(0, slash), modelId: value.slice(slash + 1) };
}

/** Full Zeta catalog for the composer `/` menu. */
export const BUILTIN_SLASH_CATALOG: readonly StudioSlashCommand[] = [
  cmd("model", "切换本会话模型", "model", {
    aliases: ["models"],
    allowArgs: true,
    hint: "[provider/model]",
    select: "native-ui",
    ui: "model-picker",
    typed: { name: "set_model", fromArgs: (args) => modelRef(args) ?? {} },
  }),
  cmd("thinking", "切换思考强度", "model", {
    aliases: ["effort"],
    allowArgs: true,
    hint: "[off|low|medium|high|xhigh]",
    select: "native-ui",
    ui: "thinking-picker",
    typed: { name: "set_thinking_level", fromArgs: (args) => ({ level: args.trim() }) },
  }),
  cmd("plan", "进入计划模式", "mode", {
    allowArgs: true,
    hint: "[prompt]",
    select: "chip",
    typed: { name: "enter_plan_mode", fromArgs: (args) => (args ? { initialPrompt: args } : {}) },
  }),
  cmd("exit-plan", "退出计划模式", "mode", {
    select: "run-now",
    typed: { name: "mode_exit", fromArgs: () => ({ mode: "plan" }) },
  }),
  cmd("compact", "压缩当前会话上下文", "context", {
    allowArgs: true,
    hint: "[focus instructions]",
    typed: { name: "compact", fromArgs: (args) => (args ? { customInstructions: args } : {}) },
  }),
  cmd("new", "开始新会话", "session", { select: "native-ui", ui: "new-chat" }),
  cmd("fork", "从先前消息分叉", "session", { select: "native-ui", ui: "user-message-branch" }),
  cmd("queue", "排队到本轮结束后发送", "session", {
    allowArgs: true,
    hint: "<message>",
    typed: { name: "follow_up", fromArgs: (args) => ({ text: args }) },
  }),
  cmd("steer", "插入纠偏，打断当前回合", "session", {
    allowArgs: true,
    hint: "<message>",
    typed: { name: "steer", fromArgs: (args) => ({ text: args }) },
  }),
  cmd("stop", "中止当前回合", "session", {
    aliases: ["abort"],
    select: "run-now",
    typed: { name: "abort" },
  }),
  cmd("bash", "运行一条 shell 命令", "context", {
    allowArgs: true,
    hint: "<command>",
    risk: "sensitive",
    typed: { name: "bash", fromArgs: (args) => ({ command: args }) },
  }),
  cmd("settings", "打开设置", "help", { select: "native-ui", ui: "settings" }),
  cmd("providers", "供应商与登录", "capability", {
    aliases: ["setup", "login", "logout"],
    select: "native-ui",
    ui: "model-config",
  }),
  cmd("skills", "技能管理", "capability", { select: "native-ui", ui: "skills" }),
  cmd("agents", "打开 Agent Hub", "capability", { select: "native-ui", ui: "agent-hub" }),
  cmd("git", "源码管理", "workspace", { select: "native-ui", ui: "git" }),
  cmd("usage", "用量看板", "help", { select: "native-ui", ui: "usage" }),
  cmd("plan-review", "重新打开计划评审", "mode", { select: "native-ui", ui: "plan-review", availability: "hidden" }),
];

const CATALOG_BY_NAME = new Map<string, StudioSlashCommand>();
for (const command of BUILTIN_SLASH_CATALOG) {
  CATALOG_BY_NAME.set(command.name, command);
  for (const alias of command.aliases) CATALOG_BY_NAME.set(alias, command);
}

/**
 * Slash menu follows typed `/…` at the start of the draft.
 * Skill capsules serialize as `/skill:name` and must not open the command menu.
 * Mode capsules serialize empty, so they are skipped.
 */
export function typedSlashSource(doc: ComposerDoc): string {
  let text = "";
  for (const node of doc.nodes) {
    if (node.type === "chip") {
      if (node.chip.kind === "mode") continue;
      break;
    }
    text += node.value;
  }
  return text;
}

export function parseSlashDraft(text: string): SlashDraft | null {
  if (!text.startsWith("/")) return null;
  const firstLine = text.split(/\r?\n/, 1)[0] ?? text;
  const body = firstLine.slice(1);
  if (body.length === 0) return { name: "", args: "", text: firstLine };
  const firstWhitespace = body.search(/\s/u);
  const firstColon = body.indexOf(":");
  const firstSeparator =
    firstWhitespace === -1 ? firstColon : firstColon === -1 ? firstWhitespace : Math.min(firstWhitespace, firstColon);
  if (firstSeparator === -1) return { name: body, args: "", text: firstLine };
  return {
    name: body.slice(0, firstSeparator),
    args: body.slice(firstSeparator + 1).trim(),
    text: firstLine,
  };
}

export function lookupSlashCommand(name: string, catalog?: readonly StudioSlashCommand[]): StudioSlashCommand | undefined {
  const key = normalizedSlashName(name);
  if (catalog === undefined) return CATALOG_BY_NAME.get(key);
  return catalog.find((command) => [command.name, ...command.aliases].some((candidate) => normalizedSlashName(candidate) === key));
}

export function visibleSlashCatalog(): StudioSlashCommand[] {
  return BUILTIN_SLASH_CATALOG.filter((command) => command.availability !== "hidden");
}

function scoreCommand(command: StudioSlashCommand, needle: string): number {
  if (command.name === needle) return 0;
  if (command.aliases.some((alias) => alias === needle)) return 1;
  if (command.name.startsWith(needle)) return 2;
  if (command.aliases.some((alias) => alias.startsWith(needle))) return 3;
  if (command.name.includes(needle)) return 4;
  if (command.description.toLowerCase().includes(needle)) return 5;
  return 9;
}

export function filterSlashCommands(query: string, catalog: readonly StudioSlashCommand[] = visibleSlashCatalog()): StudioSlashCommand[] {
  const needle = query.trim().toLowerCase();
  const pool = catalog.filter((command) => command.availability !== "hidden");
  if (!needle) {
    return [...pool].sort((left, right) => {
      const group = GROUP_ORDER.indexOf(left.group) - GROUP_ORDER.indexOf(right.group);
      if (group !== 0) return group;
      return pool.indexOf(left) - pool.indexOf(right);
    });
  }
  return pool
    .map((command) => ({ command, score: scoreCommand(command, needle) }))
    .filter((entry) => entry.score < 9)
    .sort((left, right) => left.score - right.score || left.command.name.localeCompare(right.command.name))
    .map((entry) => entry.command);
}

/**
 * Gateway prompt/skill commands from `get_commands`, presented beside the
 * builtin catalog. These carry no local mapping: they are sent as prompt text,
 * which is how Zeta's runtime expands `/name`.
 */
export function catalogWithGatewayCommands(
  builtin: readonly StudioSlashCommand[],
  gateway: ReadonlyArray<{ name: string; description?: string; source: "extension" | "prompt" | "skill" }>,
): StudioSlashCommand[] {
  const known = new Set(builtin.flatMap((command) => [command.name, ...command.aliases]));
  const extra = gateway
    .filter((command) => !known.has(normalizedSlashName(command.name)))
    .map((command) =>
      cmd(bareSlashName(command.name), command.description ?? bareSlashName(command.name), "capability", {
        allowArgs: true,
        select: "complete-args",
        source: command.source,
      }),
    );
  return [...builtin, ...extra];
}

export function resolveSlashExecute(command: StudioSlashCommand, args: string): SlashExecute {
  const trimmed = args.trim();
  if (command.availability !== "available") return { kind: "none" };
  if (trimmed.length > 0) {
    if (command.typed?.fromArgs !== undefined) {
      return { kind: "typed", name: command.typed.name, input: command.typed.fromArgs(trimmed) };
    }
    return { kind: "none" };
  }
  if (command.ui !== undefined) return { kind: "native-ui", ui: command.ui };
  if (command.typed !== undefined) {
    return { kind: "typed", name: command.typed.name, input: command.typed.fromArgs?.("") ?? {} };
  }
  return { kind: "none" };
}

export function slashNeedsArgs(command: StudioSlashCommand, args: string): boolean {
  if (!command.allowArgs) return false;
  if (command.select !== "complete-args") return false;
  return args.trim().length === 0;
}

export function modeChipConflictsWith(name: string, existing: string): boolean {
  if (name === existing) return true;
  const mutex: readonly string[] = MODE_MUTEX;
  return mutex.includes(name) && mutex.includes(existing);
}

export type SlashApply = {
  readonly command: StudioSlashCommand;
  readonly args: string;
};

export type SlashSendPlan =
  | { readonly kind: "prompt"; readonly snapshot: ComposerSnapshot }
  | { readonly kind: "follow-up"; readonly snapshot: ComposerSnapshot }
  | { readonly kind: "execute"; readonly command: StudioSlashCommand; readonly args: string }
  | {
      readonly kind: "apply-then-prompt";
      readonly apply: readonly SlashApply[];
      readonly snapshot: ComposerSnapshot;
    };

export function splitModeChips(snapshot: ComposerSnapshot): {
  readonly names: readonly string[];
  readonly snapshot: ComposerSnapshot;
} {
  const names: string[] = [];
  const nodes = snapshot.doc.nodes.filter((node) => {
    if (node.type !== "chip" || node.chip.kind !== "mode") return true;
    names.push(node.chip.name ?? node.chip.label.replace(/^\//u, ""));
    return false;
  });
  return { names, snapshot: snapshotFromDoc({ nodes }) };
}

function resolveModeApplies(names: readonly string[]): string[] {
  let mutex: string | undefined;
  const solos: string[] = [];
  for (const name of names) {
    if ((MODE_MUTEX as readonly string[]).includes(name)) mutex = name;
    else if (!solos.includes(name)) solos.push(name);
  }
  return mutex === undefined ? solos : [...solos, mutex];
}

function lookupAvailable(name: string, catalog?: readonly StudioSlashCommand[]): StudioSlashCommand | undefined {
  const command = lookupSlashCommand(name, catalog);
  if (command === undefined || command.availability !== "available") return undefined;
  return command;
}

/**
 * Drop the leading `/{token}` (and one separator) from the first text node.
 * Capsules stay in place so `@path` / `[图N]` are not serialized twice.
 */
export function stripLeadingSlashCommand(snapshot: ComposerSnapshot, commandToken: string): ComposerSnapshot {
  const prefix = `/${commandToken}`;
  const nodes: ComposerSnapshot["doc"]["nodes"][number][] = [];
  let stripped = false;
  for (const node of snapshot.doc.nodes) {
    if (!stripped && node.type === "text") {
      const index = node.value.indexOf(prefix);
      if (index !== -1) {
        const rest = node.value.slice(index + prefix.length).replace(/^[ \t:]+/u, "");
        stripped = true;
        if (rest.length > 0) nodes.push({ type: "text", value: rest });
        continue;
      }
    }
    nodes.push(node);
  }
  return snapshotFromDoc({ nodes });
}

function appliesOf(names: readonly string[], catalog?: readonly StudioSlashCommand[]): SlashApply[] {
  const apply: SlashApply[] = [];
  for (const name of resolveModeApplies(names)) {
    const command = lookupAvailable(name, catalog);
    if (command) apply.push({ command, args: "" });
  }
  return apply;
}

/** Decide whether sending a composer snapshot runs a builtin, applies a mode then prompts, or goes to the model. */
export function planComposerSend(snapshot: ComposerSnapshot, catalog?: readonly StudioSlashCommand[]): SlashSendPlan {
  const peeled = splitModeChips(snapshot);
  const trimmed = peeled.snapshot.text.trim();
  const draft = parseSlashDraft(trimmed);
  const command = draft && draft.name.length > 0 ? lookupAvailable(draft.name, catalog) : undefined;
  const chipApplies = appliesOf(peeled.names, catalog);

  if (command !== undefined && draft !== null) {
    if (command.select === "chip") {
      const next = stripLeadingSlashCommand(peeled.snapshot, draft.name);
      const apply = [...chipApplies.filter((item) => item.command.name !== command.name), { command, args: "" }];
      if (snapshotIsEmpty(next)) return { kind: "execute", command, args: "" };
      return { kind: "apply-then-prompt", apply, snapshot: next };
    }

    if (command.select === "native-ui" || command.select === "run-now") {
      if (draft.args.length > 0) return { kind: "prompt", snapshot: peeled.snapshot };
      return { kind: "execute", command, args: "" };
    }

    if (command.select === "complete-args") {
      // `/queue` is text-only on the agent command; clipboard images would lose
      // their bytes. Follow-up carries the same queue and images.
      if (command.name === "queue" && peeled.snapshot.images.length > 0) {
        return { kind: "follow-up", snapshot: stripLeadingSlashCommand(peeled.snapshot, draft.name) };
      }
      return { kind: "execute", command, args: draft.args };
    }
  }

  if (chipApplies.length > 0) {
    if (snapshotIsEmpty(peeled.snapshot)) {
      const last = chipApplies[chipApplies.length - 1];
      if (last && chipApplies.length === 1) return { kind: "execute", command: last.command, args: "" };
    }
    return { kind: "apply-then-prompt", apply: chipApplies, snapshot: peeled.snapshot };
  }

  return { kind: "prompt", snapshot: peeled.snapshot };
}

/** Slash-only sends that must not wait on a prompt channel. */
export function composerSlashExecute(
  snapshot: ComposerSnapshot,
  catalog?: readonly StudioSlashCommand[],
): Extract<SlashSendPlan, { kind: "execute" }> | undefined {
  const plan = planComposerSend(snapshot, catalog);
  return plan.kind === "execute" ? plan : undefined;
}
