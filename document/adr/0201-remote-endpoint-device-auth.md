# 0201. Remote endpoints: device pairing, endpoint identity, and 2FA policy

- **Status:** Proposed — S1 endpoint `kind`/fingerprint registry is implemented on main (`8900ab7c150`); S2 pairing/2FA policy is implemented on `feat/remote-auth-s2` after the owner accepted the conservative draft choices (2026-12-25); owner acceptance/merge of S2 is still pending
- **Date:** 2026-12-25
- **Deciders:** Design draft requested by the Zeta owner (2026-12-25); S1 is additive and does not decide the S2 policy
- **Links:** [0195](0195-remote-ssh-managed-tunnel-and-host-registry.md), [0125](0125-zetacode-host-owns-sessions.md), [0139](0139-standalone-first-serve-optional.md), [0174](0174-liveness-safe-attach-and-cross-host-resume.md), [0180](0180-next-version-surface-and-unify-unify.md), [remote-host design](../remote-host-design.md), [remote workspaces](../../docs/remote-workspaces.md)

## Context

ADR-0195 shipped the first remote-host slice: SSH hosts use a managed
loopback tunnel, `zetacode remote attach` renders the remote serve session, and
SSH trust is the endpoint authentication boundary. It explicitly deferred
QR/device pairing, per-endpoint/device 2FA, and a phone-facing policy to a
follow-up ADR. The pending ledger records the same gap.

Three access directions are now in play and must not be collapsed into one
"server" shape:

1. **This machine → a remote dev machine or server.** Outbound SSH already
   exists; the agent runs on the remote host and the local client only renders.
2. **This machine → a LAN development machine.** Direct `serve` over
   LAN/TLS, or SSH when the LAN machine is already an SSH account.
3. **A phone → this machine.** Inbound from the phone's network; often behind
   NAT or a port forward, and IP addresses change between networks.

SSH keys (including RSA) are one authentication mechanism, not the model. The
model needs endpoint identity, device identity, session authentication, and a
step-up policy; RSA is only a legacy-compatible SSH key algorithm (ed25519 is
preferred). A private key must never travel in a QR code, and an IP address
must never be a device identity.

### Current access forms (verified in this tree)

| Form | Transport | Authentication today | Gap |
|---|---|---|---|
| Local TUI / attached TUI | Loopback socket | None (loopback trust) | — |
| Remote SSH / SSH tunnel | SSH | SSH host key + user key; **no Zeta TOTP** (ADR-0195) | Per-device policy UI |
| LAN/public serve | HTTPS (plaintext only by explicit opt-out) | `remote.token` or per-device `zdt_` token; TOTP write gate | Endpoint fingerprint policy, per-device 2FA |
| Phone pairing | Browser over LAN/tunnel | 60 s single-use `#zeta-pair` code → pages cookie/CSRF + per-device token; hashed `devices.json`, revocable | Device public-key binding/host-key pin is follow-up intent, not shipped |
| MyGo Remote SSH | SSH tunnel | Same as Remote SSH; MyGo stores no registry/key | Native remote TSP/ACP blocks |
| MCP/ACP/editor clients | Host/gateway | Separate grants/scopes | — |

The shipped pairing mints a **token** (`zdt_…`, SHA-256 at rest) per device; it
does not yet bind a device public key. Treat public-key device binding and
host-key/TLS pinning as hardening steps, not as existing behavior.

## Decision

1. **Endpoint classes and identity.**
   - `ssh`: the existing ADR-0195 host entry. Identity is the OpenSSH host key
     pinned in `known_hosts`; user authentication is the existing SSH
     key/agent.
   - `serve`: a direct HTTPS endpoint (loopback/LAN or a user-owned tunnel).
     Identity is a TLS SPKI SHA-256 fingerprint shown at pairing and recorded
     with the device. S2 displays and records it and refuses a substituted pin
     at pair time; checking it again on reconnect is a later hardening step.
   - `phone` is a client class, not a host class: the phone is bound as a
     device key to one or more endpoints.
   - The registry is the existing host/SSH account store, extended with
     `kind`, fingerprint, and device-binding records. No second host registry.
   - Discovery is explicit registration. Automatic mDNS/LAN scanning is off by
     default; it can be added later behind a setting.

2. **Transport boundaries.** SSH remains the default for developer machines
   and remote servers. Direct `serve` is loopback by default; LAN exposure
   requires TLS plus pairing. Cross-network phone access uses a user-owned
   tunnel (SSH forwarding, WireGuard, Tailscale, or an explicitly configured
   port forward). Zeta does not ship a public relay or open a public listener
   by default. Port mapping is user infrastructure, not a hidden Zeta cloud.

3. **Phone pairing and device identity.** Keep the shipped token-based pairing
   as the base: a short-lived, single-use code, a per-device `zdt_` token
   (SHA-256 at rest), per-device revocation, and the existing pages
   cookie/CSRF. Add the endpoint fingerprint to the pairing display and record
   it with the device. A later hardening step may bind a phone-generated
   ed25519 public key (and pin the SSH host key/TLS SPKI), but it must not block
   today's pairing; a private key never crosses the QR. The code expires, is
   rate-limited, and is consumed once.

4. **Authentication chain.**
   - Endpoint identity: SSH host key or TLS SPKI pin.
   - User/device identity: SSH key/agent for machines; registered device
     public key for phones.
   - Session: the existing serve pair cookie/CSRF; no bearer token in a URL.
   - Step-up: an optional per-endpoint/device 2FA policy for destructive
     actions (delete, cleanup, push). SSH endpoints keep ADR-0195's SSH-trust
     default; requiring a second TOTP per tunnel is not the default because it
     duplicates the SSH boundary and breaks unattended reconnects. Direct
     HTTPS keeps the existing serve gates and may add step-up.

5. **Destructive actions are a separate surface.** The Resume page remains
   read-only (no resume, steer, delete). Session deletion and storage cleanup
   move to a management surface with step-up, audit and retention rules. The
   dropped "Resume delete/cleanup" plan items belong there, not in the
   read-only page.

6. **Rollout slices.**
   - S1: endpoint registry `kind`/fingerprint fields and explicit registration;
     no new network listener.
   - S2: device pairing, revocation, per-endpoint/device 2FA/step-up.
   - S3: remote TSP/ACP agent blocks over the attach contract (ADR-0195 keeps
     them out of its slice).
   - S4: the destructive management surface and retention policy.

### S1 contract (additive, no policy decision)

- `ssh.json` is still the single host store. A new entry may carry
  `kind: "serve"` and a TLS SPKI `fingerprint`; absent `kind` means today's SSH
  account, so existing files and wire payloads do not change.
- Canonical fingerprint form is `sha256:<64 lowercase hex>`; the CLI accepts
  hex or base64 SPKI forms and normalizes them. A serve entry must not carry
  SSH `username`, `port`, or `keyPath`; converting an existing SSH account to
  serve (or the reverse) is refused rather than silently replacing credentials.
- `remote add --kind serve --fingerprint …`, `remote list`, and the pages
  `remote.hosts.list` projection expose the endpoint kind and fingerprint.
  `remote tunnel` / `remote attach` fail closed for a serve entry in S1: there
  is no direct-HTTPS attach transport yet, and falling back to an SSH tunnel
  would hide the trust boundary.
- SSH-only surfaces (`ssh_exec`, SSH discovery, `/ssh`, the SSH CLI) ignore
  serve entries. No listener is opened and no private key is read or copied.
- **S1 implementation evidence:** `remote/fingerprint.ts`, `remote/registry.ts`,
  `commands/remote.ts`, the pages `remote.hosts.list` projection, SSH-surface
  filtering, and focused tests (`remote-endpoints`, `remote-endpoint-filtering`,
  pages) pass; `bun run check:ts` passes. S1 is additive and does not decide S2.

### S2 decisions still owed by the owner

The shipped pairing already mints one-time codes and revocable `zdt_` tokens,
and the existing global TOTP gate covers remote writes. S2 adds endpoint/device
scoping; these choices change the security contract and are not inferred from
S1:

1. **Device binding.** Keep token-based pairing as the base (the shipped
   design) and add the endpoint fingerprint to the pairing display/record; or
   require a phone-generated public key in the same step. The draft recommends
   the token base and public-key binding as a later hardening step.
2. **Default per-device/endpoint 2FA.** Keep the current global `required`
   default and let a device opt in/out only with a local or step-up-approved
   change; or make direct-HTTPS destructive writes require a fresh TOTP by
   default while SSH stays at SSH-trust. The draft recommends the former until
   a device inventory UI exists.
3. **Management surface.** Whether the device inventory/step-up policy lives
   in the existing Remote Access settings or needs the S4 destructive management
   page. The draft recommends the existing settings surface first.

Until those are accepted, S1 may be implemented and tested; S2 code must not
silently choose a weaker or stronger default.

### S2 owner direction and implementation evidence

On 2026-12-25 the owner reviewed these choices and directed the draft's
conservative options: keep the one-time-code + `zdt_` token pairing as the
base; add the serve endpoint's TLS SPKI pin to the pairing display/record
without requiring a phone-generated key or ever putting a private key in the
QR; add only `inherit | required` per device (no opt-out) under the unchanged
global default; and keep the inventory/policy in the existing Remote Access
settings/devices surface. The ADR stays Proposed until the S2 branch is
accepted and merged.

Implementation evidence (`feat/remote-auth-s2`):

- `server/auth/endpoint-identity.ts` snapshots the listener's certificate
  (never the private key) at `ZetaServer.start`, keeping a tri-state
  unknown/plaintext/TLS record and canonical `sha256:<hex>` SPKI. Pairing never
  falls back to the mutable `remote.tls` config, and an in-place certificate
  rotation cannot change the pin until restart. A pin is attached only when the
  advertised origin is a listener origin (configured host, loopback, or a local
  interface for a wildcard bind) and the request carries no forwarding header;
  otherwise the response says `no_tls`, `proxy_unverified`, or
  `certificate_unreadable`.
- `server/pairing.ts` adds the `zeta-fingerprint` fragment to the QR payload;
  `GET /api/remote/pairing` returns `endpointFingerprint` and
  `endpointFingerprintReason`; `POST /api/v1/pair` records the live pin and
  refuses a supplied mismatch (409) before spending the one-time code.
- `device-registry.ts` stores optional `endpointFingerprint` and
  `twoFactor: "inherit" | "required"` (default inherit, omitted from JSON),
  keeping old `devices.json` files readable without migration.
- `two-factor-auth.ts` resolves the calling device in the write/step-up gates;
  `required` adds the grant requirement while the global policy is off, and a
  required device with no enrolled secret answers
  `403 two_factor_required / not_enrolled`. Legacy machine tokens, local
  callers and `inherit` devices keep their existing behavior.
- `PUT /api/remote/devices/:id/two-factor` requires `write` scope plus the
  machine or a fresh step-up; the handler re-checks `write` with the same
  credential resolver (covering pages session cookies). The existing Identity
  & devices page lists each paired device with its recorded pin and an
  `inherit`/`required` selector, and the pairing view shows the code plus the
  endpoint pin or its unavailable reason.
- Focused tests: `remote-pairing-fingerprint`, `device-two-factor-policy`,
  plus the existing `pages-host-auth`, `two-factor-gateway-writes`,
  `two-factor-identity`, `gateway-auth-boundary`, `pages-step-up-policy`,
  `remote-endpoints`, `remote-endpoint-filtering` and
  `rpc-attachment-revocation` suites pass; package `bun check` passes.

## Consequences

- SSH remote hosts keep working exactly as in ADR-0195; no extra TOTP is
  forced on the tunnel.
- Phones can pair to a loopback/LAN serve endpoint without copying a private
  key; a lost phone is revoked by device id, not by rotating the user's SSH
  key.
- Cross-network access depends on a user-supplied tunnel; Zeta does not run a
  relay, so the product does not become a public rendezvous service.
- A changed endpoint fingerprint is not detected after pairing in S2; a
  substituted pin is refused at pair time, and reconnect enforcement is a
  later hardening step. IP changes do not invalidate a device binding.
- The Resume page keeps its read-only contract; delete/cleanup needs the S4
  surface before R1/R3-style behavior can be considered done.
- Device inventory and the per-device 2FA policy live in the existing Remote
  Access settings/devices surface; a dedicated management page is still
  required for destructive session actions and retention (S4).

## Alternatives

- **Private-key QR transfer:** rejected; QR is observable and a reusable key
  expands the blast radius. Only a one-time code and public key cross the QR.
- **A built-in public relay:** rejected; it would create a new internet
  listener, a central trust point, and a service to operate. Use user-owned
  tunnels.
- **Treat RSA as the authentication model:** rejected; RSA is only one SSH
  key algorithm. Prefer ed25519 and keep RSA for compatibility.
- **Bind devices to IP addresses:** rejected; phone and LAN IPs change.
- **Put delete/cleanup in the read-only Resume page:** rejected; destructive
  actions need step-up, audit and retention, and the page's contract is
  read-only.
- **Force Zeta TOTP on every SSH tunnel:** rejected by ADR-0195; duplicates
  SSH and breaks reconnects.

## Links

- [ADR-0195: Remote SSH managed tunnels and SSH-trust policy](0195-remote-ssh-managed-tunnel-and-host-registry.md)
- [ADR-0139: standalone first, serve optional](0139-standalone-first-serve-optional.md)
- [ADR-0174: liveness-safe attach and cross-host resume](0174-liveness-safe-attach-and-cross-host-resume.md)
- [Remote host design](../remote-host-design.md)
- [Remote workspaces](../../docs/remote-workspaces.md)
- [Pending investigation: Remote SSH phone pairing and endpoint 2FA policy](../pending-investigations.md)
