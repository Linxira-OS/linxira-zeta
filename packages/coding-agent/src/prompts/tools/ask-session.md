Ask another Zeta session a question and return its final answer.

Use `ask_session` when the user wants an answer that lives in another conversation:
a closed or past session in this repository, a session in another repository, or
another live session whose own context matters.

- A running `zetacode serve` is required. Without one the call fails with
  `no-serve` and sends nothing.
- A closed target is activated temporarily for exactly one turn, then shut
  down again. The target keeps its own copy of the question and answer; this
  session keeps the returned answer in the tool result.
- Every ask needs an explicit user decision: Deny, Allow once, or Always allow
  (remembered per target repository or session). A headless session has no way
  to approve and is refused.
- Select `latest` (default), `oldest`, or a past index in the target repository,
  or name an exact `sessionId`. The asking session is never a candidate.
- Do not use this to talk to the current session; use a normal reply instead.
- A busy target is refused rather than steered. An ask timeout returns no
  partial answer and shuts a temporary activation down.
