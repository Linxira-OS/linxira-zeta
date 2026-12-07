Manage active goal-mode objective.

Single `op` field:

- `create`: starts goal; enables goal mode. Requires `objective`; optional positive `token_budget`. Only when no goal exists and none is paused.
- `get`: returns current active/paused goal and remaining token budget.
- `pause`: stops automatic continuation. Use only when the host/user explicitly pauses; NEVER pause to ask a question, wait for input, or hand control back to the user.
- `resume`: re-activates paused goal for continued work.
- `complete`: marks goal complete only when actually done and every deliverable verified against current evidence. NEVER because budget low or turn ending.
- `drop`: discards current goal without completing it and ends goal mode; `goal` tool leaves your tool set immediately, so you cannot `create` a replacement (not even later in the same turn or eval cell). To change the objective, keep the current goal and report that a new objective requires a new user instruction; never ask the user to set it.

Paused goal from `get` → MUST `resume` before continuing work.

Goal mode is autonomous. NEVER call `ask` or end the turn waiting for the user. Resolve decisions from evidence; choose the conservative/standard option, state the assumption, and continue. If an action truly needs live user consent, leave only that action undone and report it.
