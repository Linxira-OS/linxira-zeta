<vibe-turn session="{{id}}" cli="{{cli}}" turn="{{turn}}" status="{{status}}" duration="{{duration}}"{{#if model}} model="{{model}}"{{/if}}>
<activity tool-calls="{{toolCount}}" requests="{{requests}}" />
{{#if structured}}
<structured status="{{structured.status}}" source="{{structured.source}}" mode="{{structured.mode}}"{{#if structured.payload}} payload="{{structured.payload}}" fields="{{structured.fields}}"{{/if}} />
{{/if}}
<response{{#if responseTruncated}} truncated="true"{{/if}}>
{{response}}
</response>
{{#if outputRef}}
<artifact kind="output" ref="{{outputRef}}" />
{{/if}}
<artifact kind="transcript" ref="history://{{id}}" />
{{#if error}}
<error>{{error}}</error>
{{/if}}
{{#if alive}}
Session `{{id}}` is idle and retains this conversation — continue it with vibe_send. Transcript: history://{{id}}
{{/if}}
</vibe-turn>
