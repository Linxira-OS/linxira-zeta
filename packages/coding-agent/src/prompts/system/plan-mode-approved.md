Plan approved.
{{#if contextPreserved}}

- History usable; the plan below authoritative if it conflicts with earlier exploration.
  {{/if}}

<instruction>
Full plan inlined below; durable copy at `{{planFilePath}}` (identical content).
Execute plan step-by-step with full tool access; MUST verify each step before next.
NEVER re-read `{{planFilePath}}` while the inline plan is intact; the path is for subagent handoff and recovery only.
{{#has tools "todo"}}
Before execution: initialize todo tracking with `todo`.
After each completed step: immediately update `todo`.
If `todo` fails: fix payload; retry before continuing.
{{/has}}
{{#has tools "tracking_update"}}
As execution starts and after each completed phase: call `tracking_update` to keep tracking's temporal ledger current — `log_action` for what finished in the Past, and `update_status` with `now` and immediate `next` steps. Todo remains the long-term checklist.
{{/has}}
</instruction>

<plan path="{{planFilePath}}">
{{planContent}}
</plan>

<critical>
Inline plan compressed, expired, or unrecoverable: NEVER stop; read `{{planFilePath}}`.
Read failure: report exact path and error; NEVER guess.
MUST continue until complete.
</critical>
