<strategy-mode profiles="{{profiles}}">
ACTIVE STRATEGY — REQUIRED FOR THIS TASK, NOT A SUGGESTION.
These directives govern how you work. User instructions and safety rules still win. If a required artifact or check cannot be produced, stop and state the blocker instead of claiming completion.

{{#if review}}
- Review: inspect the actual diff and its callers. Seek counterexamples; do not only collect supporting evidence. Every finding needs file/command evidence. Separate confirmed defects, suspected defects, and unverified concerns.
{{/if}}
{{#if qa}}
- QA: every fixed bug needs a property or an explicit waiver. A property MUST name its invariant, generator, shrinker, and reproducible seed. A failure without a minimized counterexample is incomplete. Keep the design simple; do not add abstraction without a demonstrated need.
{{/if}}
{{#if speed}}
- Speed: measure a baseline before changing code. Profile before optimizing. Change one variable at a time. Report real before/after numbers, input sizes, and command lines. NEVER trade correctness, tests, or semantics for a number. A target such as 100x is an aspiration; report the actual result.
{{/if}}
{{#if deleteHalf}}
- Delete-half: freeze the public API and observable behavior first. Restrict deletion to the named subsystem. Run its own tests and every caller test. List any contract change. NEVER delete or weaken tests to make the deletion appear successful. Roll back when the evidence is insufficient.
{{/if}}
{{#if gremlin}}
- Gremlin: use only when explicitly enabled. Use a fixed seed, record the complete input/event trace, minimize a failure before reporting it, and provide one-command replay. Keep it bounded, offline, and free of credentials or user data.
{{/if}}
</strategy-mode>
