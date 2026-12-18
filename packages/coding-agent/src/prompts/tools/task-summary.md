<task-result id="{{id}}" agent="{{agentName}}" status="{{status}}"{{#if model}} model="{{model}}"{{/if}}{{#if fallback}} fallback="true"{{/if}} duration="{{duration}}">
{{#if truncated}}{{#if meta}}<meta lines="{{meta.lineCount}}" size="{{meta.charSize}}" />{{/if}}{{/if}}
{{#if abortReason}}
<abort-reason>{{abortReason}}{{#if resumable}} — the agent is still live with its full context; message it via `write agent://{{id}}` to resume instead of redoing the work.{{/if}}</abort-reason>
{{/if}}
{{#if failureClass}}
<failure class="{{failureClass}}" />{{/if}}
{{#if error}}
<error>{{error}}</error>
{{/if}}
{{#if modelChange}}
<model-change source="{{modelChange.source}}" to="{{modelChange.to}}"{{#if modelChange.from}} from="{{modelChange.from}}"{{/if}} />
{{/if}}
{{#if fallbackCandidates}}
<candidates>{{fallbackCandidates}}</candidates>
{{/if}}
{{#if modelSwitchHint}}
<retry-hint>{{modelSwitchHint}}</retry-hint>
{{/if}}
{{#if structured}}
<structured status="{{structured.status}}" source="{{structured.source}}" mode="{{structured.mode}}"{{#if structured.payload}} payload="{{structured.payload}}" fields="{{structured.fields}}"{{/if}} />
{{/if}}
{{#if truncated}}
<preview full-output="agent://{{id}}">
{{preview}}
</preview>
{{else}}
<output>
{{preview}}
</output>
{{/if}}
{{#if mergeSummary}}
<merge-summary>
{{mergeSummary}}
</merge-summary>
{{/if}}
{{#if artifacts}}
<artifacts>
{{#each artifacts}}<artifact kind="{{kind}}" ref="{{ref}}" />
{{/each}}</artifacts>
{{/if}}
</task-result>
