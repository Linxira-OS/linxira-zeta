<task>
Write one handoff document for a new conversation. You are not starting that conversation; you only write the file.
</task>

<preconditions>
Stop and tell the user, without writing anything, when:
- this session has no meaningful work to hand off;
- `goal` or `vibe` mode is on: they grant autonomy only the user can revoke. Ask the user to run `/goal off` or `/vibe off`, then run `/relay` again;
- a response is still streaming.
`plan` mode may stay on: it only restricts you.
</preconditions>

<procedure>
1. Read this session's transcript. Quote the user's own requests; NEVER paraphrase them and NEVER reconstruct them from memory.
2. Fill the sections below. Every bullet must be concrete: file paths, commands, test results, decisions, and why.
3. Write the document to `{{path}}`. Create no other file and change nothing else in the repository.
4. Report the absolute path, then tell the user the next step:
   - ordinary session: run `/new`, then hand the new session that path;
   - team mode: run `/clear` in this session. It resets the model context in place and keeps the session id, so team mode, workers, rooms, tracking and the board all survive. Do NOT run `/new` in team mode: a new session id orphans every worker.
</procedure>

<document>
# HANDOFF CONTEXT

## USER REQUESTS (AS-IS)
- Verbatim requests only.

## GOAL
One sentence: what the next conversation should do.

## WORK COMPLETED
- What was done, in first person, with file paths and key decisions.

## CURRENT STATE
- State of the code or task, build/test status, environment facts that matter.

## PENDING TASKS
- What is unfinished, the next logical step, and any blocker or open question.

## KEY FILES
- At most 10 paths, ordered by importance, each with its role in one line.

## IMPORTANT DECISIONS
- What was decided, why, and which trade-off was accepted.

## EXPLICIT CONSTRAINTS
- Verbatim constraints only, from the user or the repository rules. Write `None` when there are none.

## CONTEXT FOR CONTINUATION
- What the next conversation must know: warnings, gotchas, references.

## DISCARDED
- What must NOT be carried over: polluted compaction text, conclusions later proven wrong, dead ends, and why they are wrong.
</document>

<team>
When team mode is on, additionally write `{{path}}.worker-<name>.md` for each first-level worker: its task, the files it owns, what it finished, what remains. Keep the main document free of per-worker detail.
</team>

{{#if focus}}
<focus>
{{focus}}
</focus>
{{/if}}
