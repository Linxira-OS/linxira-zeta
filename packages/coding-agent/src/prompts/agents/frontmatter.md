---

name: {{jsonStringify name}}
{{#if displayName}}display-name: {{jsonStringify displayName}}
{{/if}}description: {{jsonStringify description}}
{{#if groups}}groups: {{jsonStringify groups}}
{{/if}}{{#if spawns}}spawns: {{jsonStringify spawns}}
{{/if}}{{#if model}}model: {{jsonStringify model}}
{{/if}}{{#if thinkingLevel}}thinking-level: {{jsonStringify thinkingLevel}}
{{/if}}{{#if blocking}}blocking: true
{{/if}}{{#if prewalk}}prewalk: {{jsonStringify prewalk}}
{{/if}}{{#if advisor}}advisor: {{jsonStringify advisor}}
{{/if}}{{#if autoloadSkills}}autoloadSkills: {{jsonStringify autoloadSkills}}
{{/if}}{{#if ownsTodo}}owns-todo: true
{{/if}}{{#if requiredHostGrants}}requires-host-grants: {{jsonStringify requiredHostGrants}}
{{/if}}---
{{body}}
