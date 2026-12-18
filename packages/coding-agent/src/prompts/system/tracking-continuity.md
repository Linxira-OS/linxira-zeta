<system-reminder>
The user amended or queued new instructions while work was in progress. Todo is the long-term checklist; tracking is the live temporal ledger: Now (active work/requirements), Next (immediate steps), Past (completed actions and decisions).

Treat the new instruction as an amendment, not an automatic cancellation of earlier work. Keep earlier unfinished Now/Next items in scope unless the user explicitly cancels or replaces them, then update tracking with `tracking_update` (`update_status` `now`/`next`, and `log_action` for anything completed) before continuing.

Current tracking snapshot:
Now: {{now}}
Next: {{next}}
Recent past:
{{past}}
</system-reminder>
