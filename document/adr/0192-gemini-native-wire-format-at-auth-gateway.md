# 0192. Auth-gateway accepts native Gemini `generateContent` and `streamGenerateContent`

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Zeta owner (explicit direction: the callable gateway must support the common caller formats, including Gemini, Anthropic, OpenAI Chat Completions, and OpenAI Responses)
- **Links:** [auth gateway](../../docs/auth-broker-gateway.md), [gateway server](../../packages/ai/src/auth-gateway/server.ts), [Gemini wire types](../../packages/ai/src/providers/google-types.ts), [gateway tests](../../packages/ai/test/auth-gateway-gemini.test.ts), [OpenAI gateway test](../../packages/ai/test/auth-gateway-openai-chat.test.ts)

## Context

`zetacode auth-gateway serve` is the HTTP surface external SDKs use without
receiving provider credentials. It currently translates three chat wires:

- `POST /v1/chat/completions` (`openai-chat`)
- `POST /v1/messages` (`anthropic-messages`)
- `POST /v1/responses` (`openai-responses`)

A Gemini SDK cannot target any of them. It calls
`POST /v1beta/models/{model}:generateContent` or
`POST /v1beta/models/{model}:streamGenerateContent?alt=sse`, puts the model in
the URL path instead of the body, and uses the Gemini request/response envelope
(`contents`, `systemInstruction`, `generationConfig`, `candidates`, `parts`).
`FORMAT_ROUTES` in `packages/ai/src/auth-gateway/server.ts` is an exact-path
table, and `handleFormatEndpoint` currently requires a top-level body `model`.
The gateway auth reader also accepts only `Authorization: Bearer`, while the
Gemini SDK authenticates with `x-goog-api-key` (Anthropic SDKs use `x-api-key`).

The owner has narrowed this batch to callable compatibility, not a new provider
runtime and not AxonHub-style multi-key routing research.

## Decision

1. **Add a fourth translated chat wire.** Register Gemini native
   `generateContent` and `streamGenerateContent` paths for `/v1beta` (and the
   `/v1` alias) under the existing `AuthGatewayFormatModule` contract. Requests
   are translated to the canonical pi-ai `Context` and dispatched through the
   existing `streamSimple`/`completeSimple` path, so credential selection,
   scoped client tokens, usage accounting, provider session state, and error
   classification remain shared with the other formats.
2. **The path owns the model id.** A dynamic path matcher extracts and
   percent-decodes the model id; `models/` is stripped. The body model is not
   required for this route. Existing formats keep their body `model` contract.
3. **Support the Gemini chat shape we can faithfully express.** The parser
   accepts `contents`, `systemInstruction`, function declarations, function
   calls/responses, inline/file media, generation controls, thinking config,
   service tier, and cached content. Unknown fields are ignored rather than
   rejected. The encoder emits `candidates` with text, thought summaries,
   function calls, finish reasons, and `usageMetadata`; streaming emits
   `alt=sse` frames only.
4. **Auth accepts the SDK-native key headers.** `x-api-key` and
   `x-goog-api-key` are accepted as gateway credentials after
   `Authorization: Bearer`. Query-string `key=` is deliberately not accepted;
   callers can use the header, and URL credentials remain rejected by the
   existing misplaced-bearer check.
5. **Do not add a passthrough or a second provider stack.** The route uses the
   existing provider implementation for the resolved model, so a Gemini-format
   request may resolve to a non-Google provider and vice versa. Unsupported
   Gemini-only controls are dropped with the same typed-option debug logging as
   other routes.
6. **Documentation and tests are part of the contract.** The runtime auth
   gateway docs list the new paths, the accepted SDK auth headers, and a Gemini
   SDK example. Focused tests cover parsing, encoding, streaming, auth, dynamic
   path resolution, and malformed input.

## Consequences

- Gemini SDKs can use the gateway as a drop-in base URL without an
  OpenAI-compatible shim or a separate listener.
- `serve` now has a dynamic POST route; unauthorized request logs must not log
  the caller-supplied model path. The path is reduced to a static label.
- Streaming is SSE-only for this wire. A caller that omits `alt=sse` receives an
  explicit validation error instead of a JSON-array stream that the gateway
  cannot encode.
- Gemini-only fields with no pi-ai equivalent (for example safety settings,
  candidate count, cached-content lifecycle beyond the existing option, and
  response schema where the upstream provider does not consume it) are
  accepted and ignored, not silently sent as another provider's field.
- The route does not add key-pool strategies, model aliases, or a public
  unauthenticated listener. Those remain separate decisions.

## Alternatives

- **Tell Gemini users to use Google's OpenAI-compatible shim:** rejected; the
  shim is not available for every model/account and does not satisfy the
  native-format requirement.
- **Proxy Gemini bytes directly to Google:** rejected; it bypasses credential
  selection, rotation, scoped clients, usage accounting, and the broker's
  credential isolation.
- **Accept `?key=` as well as `x-goog-api-key`:** rejected; query credentials
  leak through logs, proxies, and browser history. The SDK header is sufficient.
- **Make the gateway depend on AxonHub-style routing first:** rejected by the
  owner; callable protocol coverage comes before routing sophistication.

## Links

- [Auth broker / gateway runtime docs](../../docs/auth-broker-gateway.md)
- [Gateway format modules](../../packages/ai/src/auth-gateway/types.ts)
- [Gateway server routes](../../packages/ai/src/auth-gateway/server.ts)
- [Gemini wire types](../../packages/ai/src/providers/google-types.ts)
- [Gemini gateway tests](../../packages/ai/test/auth-gateway-gemini.test.ts)
