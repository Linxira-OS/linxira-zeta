# {{id}} ({{status}})

{{#if publishedEmpty}}
Published output is empty.{{#if transcriptAvailable}} Concise transcript: `history://{{id}}`.{{/if}}
{{else}}
No final output yet: `agent://{{id}}` shows progress until the run publishes its output.{{#if transcriptAvailable}} Concise transcript: `history://{{id}}`.{{else}} Transcript unavailable from this instance.{{/if}}
{{/if}}
{{#each sections}}

## Yield{{#if labels}} [{{labels}}]{{/if}}

```json
{{data}}
```

{{/each}}
{{#if lastText}}

## Latest assistant text

{{lastText}}
{{/if}}
{{#if empty}}

Nothing produced yet.
{{/if}}
