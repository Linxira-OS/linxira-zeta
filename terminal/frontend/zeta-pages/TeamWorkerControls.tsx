/**
 * First-level Team worker creation and per-worker model/thinking controls.
 *
 * These controls call the Host-owned pages operations `team.worker.spawn` and
 * `team.worker.configure`; the Host validates the active Team owner/session/
 * workspace, role catalog, persona binding, lifecycle caps and leases. The
 * browser never invents a worker or a manager hierarchy: success always comes
 * from a completed command receipt and the roster refreshes from the graph.
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import type {
  CommandInput,
  PagesClient,
  SessionId,
  TeamAgentNode,
  TeamWorkerConfigureResult,
  TeamWorkerSpawnResult,
  WorkspaceId,
} from "@linxiraos/pages-contract";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { useI18n, type Translate } from "./i18n";
import { teamHomeWorkerFacts } from "./teamHome";

/** Thinking selectors accepted by the Team role/persona/spawn contract. */
export const TEAM_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "auto",
] as const;
export type TeamThinkingLevel = (typeof TEAM_THINKING_LEVELS)[number];

/** Lowercase slug shared by role ids, persona ids and the Host validation. */
export const TEAM_WORKER_SLUG = /^[a-z][a-z0-9-]{0,31}$/u;

/** Bundled teacher preset: resident, persona-bound first-level peer. */
export const TEAM_TEACHER_PRESET = {
  role: "teacher",
  persona: "teacher",
  lifecycle: "resident",
} as const;

export interface TeamWorkerContext {
  readonly workspaceId?: WorkspaceId;
  readonly sessionId?: SessionId;
}

export interface TeamSpawnFormValues {
  readonly role: string;
  readonly lifecycle?: "" | "resident" | "ephemeral";
  readonly persona?: string;
  readonly name?: string;
  readonly model?: string;
  readonly thinking?: string;
  readonly prompt?: string;
}

export interface TeamWorkerConfigureValues {
  readonly model?: string;
  readonly thinking?: string;
}

export type TeamWorkerSpawnInput = CommandInput<"team.worker.spawn">;
export type TeamWorkerConfigureInput = CommandInput<"team.worker.configure">;

export type TeamSpawnValidationErrorKey =
  | "teamWorker.error.roleRequired"
  | "teamWorker.error.roleInvalid"
  | "teamWorker.error.personaInvalid"
  | "teamWorker.error.nameTooLong"
  | "teamWorker.error.modelInvalid"
  | "teamWorker.error.thinkingInvalid";

export type TeamSpawnValidation =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly field: "role" | "persona" | "name" | "model" | "thinking";
      readonly errorKey: TeamSpawnValidationErrorKey;
    };

export type TeamWorkerConfigureErrorKey =
  | "teamWorker.error.configureRequired"
  | "teamWorker.error.modelInvalid"
  | "teamWorker.error.thinkingInvalid";

export type TeamWorkerConfigureValidation =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly field: "model" | "thinking";
      readonly errorKey: TeamWorkerConfigureErrorKey;
    };

export function isTeamThinkingLevel(value: string): value is TeamThinkingLevel {
  return (TEAM_THINKING_LEVELS as readonly string[]).includes(value);
}

function validModelSelector(value: string): boolean {
  return value.length <= 256 && !/[\r\n\0]/u.test(value);
}

export function validateTeamSpawnValues(values: TeamSpawnFormValues): TeamSpawnValidation {
  const role = values.role.trim().toLowerCase();
  if (role === "") return { ok: false, field: "role", errorKey: "teamWorker.error.roleRequired" };
  if (!TEAM_WORKER_SLUG.test(role)) return { ok: false, field: "role", errorKey: "teamWorker.error.roleInvalid" };
  const persona = values.persona?.trim() ?? "";
  if (persona !== "" && !TEAM_WORKER_SLUG.test(persona)) {
    return { ok: false, field: "persona", errorKey: "teamWorker.error.personaInvalid" };
  }
  if ((values.name?.trim().length ?? 0) > 48) {
    return { ok: false, field: "name", errorKey: "teamWorker.error.nameTooLong" };
  }
  const model = values.model?.trim() ?? "";
  if (model !== "" && !validModelSelector(model)) {
    return { ok: false, field: "model", errorKey: "teamWorker.error.modelInvalid" };
  }
  const thinking = values.thinking?.trim() ?? "";
  if (thinking !== "" && !isTeamThinkingLevel(thinking)) {
    return { ok: false, field: "thinking", errorKey: "teamWorker.error.thinkingInvalid" };
  }
  return { ok: true };
}

/** Build the exact `team.worker.spawn` input, omitting blank optional fields. */
export function teamWorkerSpawnInput(
  values: TeamSpawnFormValues,
  context: TeamWorkerContext = {},
): TeamWorkerSpawnInput {
  const role = values.role.trim().toLowerCase();
  const lifecycle =
    values.lifecycle === "resident" || values.lifecycle === "ephemeral" ? values.lifecycle : undefined;
  const persona = values.persona?.trim() ?? "";
  const name = values.name?.trim() ?? "";
  const model = values.model?.trim() ?? "";
  const thinking = values.thinking?.trim() ?? "";
  const prompt = values.prompt?.trim() ?? "";
  return {
    role,
    ...(lifecycle !== undefined ? { lifecycle } : {}),
    ...(persona !== "" ? { persona } : {}),
    ...(name !== "" ? { name } : {}),
    ...(model !== "" ? { model } : {}),
    ...(thinking !== "" ? { thinking } : {}),
    ...(prompt !== "" ? { prompt } : {}),
    ...(context.workspaceId !== undefined ? { workspaceId: context.workspaceId } : {}),
    ...(context.sessionId !== undefined ? { sessionId: context.sessionId } : {}),
  };
}

/** Teacher quick-action input: role teacher, persona teacher, lifecycle resident. */
export function teamTeacherSpawnInput(context: TeamWorkerContext = {}): TeamWorkerSpawnInput {
  return teamWorkerSpawnInput({ ...TEAM_TEACHER_PRESET }, context);
}

export function validateTeamWorkerConfigureValues(
  values: TeamWorkerConfigureValues,
): TeamWorkerConfigureValidation {
  const model = values.model?.trim() ?? "";
  if (model !== "" && !validModelSelector(model)) {
    return { ok: false, field: "model", errorKey: "teamWorker.error.modelInvalid" };
  }
  const thinking = values.thinking?.trim() ?? "";
  if (thinking !== "" && !isTeamThinkingLevel(thinking)) {
    return { ok: false, field: "thinking", errorKey: "teamWorker.error.thinkingInvalid" };
  }
  if (model === "" && thinking === "") {
    return { ok: false, field: "model", errorKey: "teamWorker.error.configureRequired" };
  }
  return { ok: true };
}

/** Build the exact `team.worker.configure` input, omitting blank fields. */
export function teamWorkerConfigureInput(
  workerId: string,
  values: TeamWorkerConfigureValues,
  context: TeamWorkerContext = {},
): TeamWorkerConfigureInput {
  const model = values.model?.trim() ?? "";
  const thinking = values.thinking?.trim() ?? "";
  return {
    workerId: workerId.trim(),
    ...(model !== "" ? { model } : {}),
    ...(thinking !== "" ? { thinking } : {}),
    ...(context.workspaceId !== undefined ? { workspaceId: context.workspaceId } : {}),
    ...(context.sessionId !== undefined ? { sessionId: context.sessionId } : {}),
  };
}

export function teamSpawnValidationMessage(
  t: Translate,
  validation: Extract<TeamSpawnValidation, { readonly ok: false }>,
): string {
  switch (validation.errorKey) {
    case "teamWorker.error.roleRequired":
      return t("teamWorker.error.roleRequired");
    case "teamWorker.error.roleInvalid":
      return t("teamWorker.error.roleInvalid");
    case "teamWorker.error.personaInvalid":
      return t("teamWorker.error.personaInvalid");
    case "teamWorker.error.nameTooLong":
      return t("teamWorker.error.nameTooLong");
    case "teamWorker.error.modelInvalid":
      return t("teamWorker.error.modelInvalid");
    case "teamWorker.error.thinkingInvalid":
      return t("teamWorker.error.thinkingInvalid");
  }
}

export function teamConfigureValidationMessage(
  t: Translate,
  validation: Extract<TeamWorkerConfigureValidation, { readonly ok: false }>,
): string {
  switch (validation.errorKey) {
    case "teamWorker.error.configureRequired":
      return t("teamWorker.error.configureRequired");
    case "teamWorker.error.modelInvalid":
      return t("teamWorker.error.modelInvalid");
    case "teamWorker.error.thinkingInvalid":
      return t("teamWorker.error.thinkingInvalid");
  }
}

export type TeamWorkerCommandClient = Pick<PagesClient, "command" | "subscribe">;

/** Submit `team.worker.spawn` and settle on the Host receipt. */
export async function spawnTeamWorker(
  client: TeamWorkerCommandClient,
  input: TeamWorkerSpawnInput,
): Promise<TeamWorkerSpawnResult> {
  const handle = await client.command("team.worker.spawn", input);
  return await waitReceipt<TeamWorkerSpawnResult>(client, handle.requestId);
}

/** Submit `team.worker.configure` and settle on the Host receipt. */
export async function configureTeamWorker(
  client: TeamWorkerCommandClient,
  input: TeamWorkerConfigureInput,
): Promise<TeamWorkerConfigureResult> {
  const handle = await client.command("team.worker.configure", input);
  return await waitReceipt<TeamWorkerConfigureResult>(client, handle.requestId);
}

/** Teacher/resident/lifecycle/model/thinking/persona badges for one worker node. */
export function WorkerBadges({ agent }: { agent: TeamAgentNode }) {
  const { t } = useI18n();
  const facts = teamHomeWorkerFacts(agent);
  const showRoleBadge = facts.role !== undefined && !(facts.isTeacher && facts.role.toLowerCase() === "teacher");
  const hasBadge =
    showRoleBadge ||
    facts.isTeacher ||
    facts.lifecycle !== undefined ||
    facts.isPersistent ||
    facts.model !== undefined ||
    facts.thinking !== undefined ||
    facts.personaId !== undefined;
  if (!hasBadge) return null;
  return (
    <span className="team-home-badges">
      {facts.isTeacher ? <span className="team-home-badge teacher">{t("teamHome.badge.teacher")}</span> : null}
      {showRoleBadge && facts.role ? <span className="team-home-badge role">{facts.role}</span> : null}
      {facts.lifecycle ? (
        <span className={`team-home-badge lifecycle lifecycle-${facts.lifecycle}`}>
          {t(`teamHome.workerLifecycle.${facts.lifecycle}`)}
        </span>
      ) : facts.isPersistent ? (
        <span className="team-home-badge lifecycle lifecycle-persistent">{t("teamHome.badge.persistent")}</span>
      ) : null}
      {facts.model ? (
        <span className="team-home-badge model" title={facts.model}>
          {t("teamHome.badge.model", { model: facts.model })}
        </span>
      ) : null}
      {facts.thinking ? (
        <span className="team-home-badge thinking" title={facts.thinking}>
          {t("teamHome.badge.thinking", { thinking: facts.thinking })}
        </span>
      ) : null}
      {facts.personaId ? (
        <span className="team-home-badge persona" title={facts.personaId}>
          {t("teamHome.badge.persona", { persona: facts.personaId })}
        </span>
      ) : null}
    </span>
  );
}

const EMPTY_SPAWN_VALUES: TeamSpawnFormValues = {
  role: "",
  lifecycle: "",
  persona: "",
  name: "",
  model: "",
  thinking: "",
  prompt: "",
};

function initialSpawnValues(initial: Partial<TeamSpawnFormValues> | undefined): TeamSpawnFormValues {
  return {
    ...EMPTY_SPAWN_VALUES,
    ...(initial ?? {}),
  };
}

export interface TeamSpawnWorkerPanelProps {
  readonly client: TeamWorkerCommandClient;
  readonly context: TeamWorkerContext;
  readonly initialValues?: Partial<TeamSpawnFormValues> | undefined;
  readonly onSpawned: (result: TeamWorkerSpawnResult) => void;
  readonly onClose?: (() => void) | undefined;
  readonly id?: string | undefined;
}

/** Accessible user-initiated first-level worker creation form. */
export function TeamSpawnWorkerPanel({
  client,
  context,
  initialValues,
  onSpawned,
  onClose,
  id,
}: TeamSpawnWorkerPanelProps) {
  const { t } = useI18n();
  const baseId = useId();
  const [values, setValues] = useState<TeamSpawnFormValues>(() => initialSpawnValues(initialValues));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<TeamWorkerSpawnResult | undefined>(undefined);

  const update = <K extends keyof TeamSpawnFormValues>(key: K, value: TeamSpawnFormValues[K]) => {
    setValues(current => ({ ...current, [key]: value }));
  };

  const applyTeacherPreset = () => {
    setValues(current => ({
      ...current,
      role: TEAM_TEACHER_PRESET.role,
      persona: TEAM_TEACHER_PRESET.persona,
      lifecycle: TEAM_TEACHER_PRESET.lifecycle,
    }));
    setError("");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const validation = validateTeamSpawnValues(values);
    if (!validation.ok) {
      setError(teamSpawnValidationMessage(t, validation));
      setCreated(undefined);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await spawnTeamWorker(client, teamWorkerSpawnInput(values, context));
      setCreated(result);
      setValues(initialSpawnValues(initialValues));
      onSpawned(result);
    } catch (cause) {
      setCreated(undefined);
      setError(hostErrorMessage(cause, t("teamWorker.spawn.error")));
    } finally {
      setBusy(false);
    }
  };

  const fieldId = (name: string) => `${baseId}-${name}`;

  return (
    <section
      id={id}
      className="team-home-creator"
      aria-label={t("teamWorker.spawn.title")}
      aria-busy={busy}
    >
      <header className="team-home-creator-head">
        <div>
          <strong>{t("teamWorker.spawn.title")}</strong>
          <p className="muted small">{t("teamWorker.spawn.hint")}</p>
        </div>
        {onClose ? (
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t("teamWorker.spawn.close")}>
            ×
          </button>
        ) : null}
      </header>

      <form className="team-home-creator-form" noValidate onSubmit={event => void submit(event)}>
        <label className="team-home-field" htmlFor={fieldId("role")}>
          <span>{t("teamWorker.spawn.role")}</span>
          <input
            id={fieldId("role")}
            value={values.role}
            placeholder={t("teamWorker.spawn.rolePlaceholder")}
            disabled={busy}
            aria-required="true"
            autoComplete="off"
            onChange={event => update("role", event.target.value)}
          />
        </label>
        <label className="team-home-field" htmlFor={fieldId("lifecycle")}>
          <span>{t("teamWorker.spawn.lifecycle")}</span>
          <select
            id={fieldId("lifecycle")}
            value={values.lifecycle ?? ""}
            disabled={busy}
            onChange={event => update("lifecycle", event.target.value as TeamSpawnFormValues["lifecycle"])}
          >
            <option value="">{t("teamWorker.spawn.lifecycleDefault")}</option>
            <option value="resident">{t("teamHome.workerLifecycle.resident")}</option>
            <option value="ephemeral">{t("teamHome.workerLifecycle.ephemeral")}</option>
          </select>
        </label>
        <label className="team-home-field" htmlFor={fieldId("persona")}>
          <span>{t("teamWorker.spawn.persona")}</span>
          <input
            id={fieldId("persona")}
            value={values.persona ?? ""}
            placeholder={t("teamWorker.spawn.personaPlaceholder")}
            disabled={busy}
            autoComplete="off"
            onChange={event => update("persona", event.target.value)}
          />
        </label>
        <label className="team-home-field" htmlFor={fieldId("name")}>
          <span>{t("teamWorker.spawn.name")}</span>
          <input
            id={fieldId("name")}
            value={values.name ?? ""}
            placeholder={t("teamWorker.spawn.namePlaceholder")}
            disabled={busy}
            autoComplete="off"
            onChange={event => update("name", event.target.value)}
          />
        </label>
        <label className="team-home-field" htmlFor={fieldId("model")}>
          <span>{t("teamWorker.spawn.model")}</span>
          <input
            id={fieldId("model")}
            value={values.model ?? ""}
            placeholder={t("teamWorker.spawn.modelPlaceholder")}
            disabled={busy}
            autoComplete="off"
            onChange={event => update("model", event.target.value)}
          />
        </label>
        <label className="team-home-field" htmlFor={fieldId("thinking")}>
          <span>{t("teamWorker.spawn.thinking")}</span>
          <select
            id={fieldId("thinking")}
            value={values.thinking ?? ""}
            disabled={busy}
            onChange={event => update("thinking", event.target.value)}
          >
            <option value="">{t("teamWorker.spawn.thinkingDefault")}</option>
            {TEAM_THINKING_LEVELS.map(level => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        <label className="team-home-field full" htmlFor={fieldId("prompt")}>
          <span>{t("teamWorker.spawn.prompt")}</span>
          <textarea
            id={fieldId("prompt")}
            rows={2}
            value={values.prompt ?? ""}
            placeholder={t("teamWorker.spawn.promptPlaceholder")}
            disabled={busy}
            onChange={event => update("prompt", event.target.value)}
          />
        </label>
        <div className="team-home-creator-actions full">
          <button type="button" className="btn small outline" disabled={busy} onClick={applyTeacherPreset}>
            {t("teamWorker.spawn.teacherPreset")}
          </button>
          <span className="muted small">{t("teamWorker.spawn.teacherPresetHint")}</span>
          <span className="team-home-creator-spacer" />
          {onClose ? (
            <button type="button" className="btn small outline" disabled={busy} onClick={onClose}>
              {t("teamWorker.spawn.cancel")}
            </button>
          ) : null}
          <button type="submit" className="btn small primary" disabled={busy}>
            {busy ? t("teamWorker.spawn.busy") : t("teamWorker.spawn.submit")}
          </button>
        </div>
      </form>

      {error ? (
        <div className="team-home-error" role="alert">
          {error}
        </div>
      ) : null}
      {created ? (
        <div className="team-home-notice success" role="status">
          {t("teamWorker.spawn.success", { role: created.role, workerId: created.workerId })}
        </div>
      ) : null}
    </section>
  );
}

export interface TeamWorkerConfigurePanelProps {
  readonly client: TeamWorkerCommandClient;
  readonly worker: TeamAgentNode;
  readonly context: TeamWorkerContext;
  readonly onConfigured: (result: TeamWorkerConfigureResult) => void;
}

/** Owner controls for one selected direct first-level worker's model/thinking. */
export function TeamWorkerConfigurePanel({
  client,
  worker,
  context,
  onConfigured,
}: TeamWorkerConfigurePanelProps) {
  const { t } = useI18n();
  const baseId = useId();
  const facts = teamHomeWorkerFacts(worker);
  const [model, setModel] = useState(facts.model ?? "");
  const [thinking, setThinking] = useState(facts.thinking ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState<TeamWorkerConfigureResult | undefined>(undefined);

  // Reset only when the selected worker identity changes; a successful
  // configure triggers a graph refresh whose receipt message must stay visible.
  useEffect(() => {
    setModel(worker.worker?.model ?? "");
    setThinking(worker.worker?.thinking ?? "");
    setApplied(undefined);
    setError("");
  }, [worker.agentId]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const validation = validateTeamWorkerConfigureValues({ model, thinking });
    if (!validation.ok) {
      setError(teamConfigureValidationMessage(t, validation));
      setApplied(undefined);
      return;
    }
    setBusy(true);
    setError("");
    const input = teamWorkerConfigureInput(worker.agentId, { model, thinking }, context);
    try {
      const result = await configureTeamWorker(client, input);
      setApplied(result);
      onConfigured(result);
    } catch (cause) {
      setApplied(undefined);
      setError(hostErrorMessage(cause, t("teamWorker.configure.error")));
    } finally {
      setBusy(false);
    }
  };

  const appliedDetails = applied
    ? [
        applied.model !== undefined
          ? t("teamWorker.configure.modelValue", { model: applied.model })
          : undefined,
        applied.thinking !== undefined
          ? t("teamWorker.configure.thinkingValue", { thinking: applied.thinking })
          : undefined,
      ]
        .filter((part): part is string => part !== undefined)
        .join(" · ")
    : "";
  const appliedMessage = applied
    ? applied.liveUpdated
      ? t("teamWorker.configure.appliedLive", {
          details: appliedDetails || t("teamWorker.configure.noDetails"),
        })
      : t("teamWorker.configure.appliedPersisted", {
          details: appliedDetails || t("teamWorker.configure.noDetails"),
        })
    : "";
  const modelId = `${baseId}-model`;
  const thinkingId = `${baseId}-thinking`;
  const thinkingKnown = thinking === "" || isTeamThinkingLevel(thinking);

  return (
    <section
      className="team-home-creator team-home-config"
      aria-label={t("teamWorker.configure.title")}
      aria-busy={busy}
    >
      <header className="team-home-creator-head">
        <strong>{t("teamWorker.configure.title")}</strong>
      </header>
      <dl className="team-home-facts">
        <dt>{t("teamHome.fact.role")}</dt>
        <dd>{facts.role ?? t("teamHome.fact.unset")}</dd>
        <dt>{t("teamHome.fact.lifecycle")}</dt>
        <dd>{facts.lifecycle ? t(`teamHome.workerLifecycle.${facts.lifecycle}`) : t("teamHome.fact.unset")}</dd>
        <dt>{t("teamHome.fact.persona")}</dt>
        <dd>{facts.personaId ?? t("teamHome.fact.unset")}</dd>
        <dt>{t("teamHome.fact.model")}</dt>
        <dd>{facts.model ?? t("teamHome.fact.unset")}</dd>
        <dt>{t("teamHome.fact.thinking")}</dt>
        <dd>{facts.thinking ?? t("teamHome.fact.unset")}</dd>
      </dl>
      <form className="team-home-creator-form" noValidate onSubmit={event => void submit(event)}>
        <label className="team-home-field" htmlFor={modelId}>
          <span>{t("teamWorker.configure.model")}</span>
          <input
            id={modelId}
            value={model}
            placeholder={t("teamWorker.configure.modelPlaceholder")}
            disabled={busy}
            autoComplete="off"
            onChange={event => setModel(event.target.value)}
          />
        </label>
        <label className="team-home-field" htmlFor={thinkingId}>
          <span>{t("teamWorker.configure.thinking")}</span>
          <select
            id={thinkingId}
            value={thinking}
            disabled={busy}
            onChange={event => setThinking(event.target.value)}
          >
            <option value="">{t("teamWorker.configure.thinkingKeep")}</option>
            {!thinkingKnown ? (
              <option value={thinking}>
                {t("teamWorker.configure.thinkingCurrent", { thinking })}
              </option>
            ) : null}
            {TEAM_THINKING_LEVELS.map(level => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        <div className="team-home-creator-actions full">
          <span className="muted small">{t("teamWorker.configure.hint")}</span>
          <span className="team-home-creator-spacer" />
          <button type="submit" className="btn small primary" disabled={busy}>
            {busy ? t("teamWorker.configure.busy") : t("teamWorker.configure.submit")}
          </button>
        </div>
      </form>
      {error ? (
        <div className="team-home-error" role="alert">
          {error}
        </div>
      ) : null}
      {applied ? (
        <div className="team-home-notice success" role="status">
          {appliedMessage}
        </div>
      ) : null}
    </section>
  );
}
