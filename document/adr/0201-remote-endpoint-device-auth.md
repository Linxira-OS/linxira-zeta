# 0201. Remote endpoints: device pairing, endpoint identity, and 2FA policy

- **Status:** Proposed
- **Date:** 2026-12-25
- **Deciders:** Design draft requested by the Zeta owner (2026-12-25); acceptance still pending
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
     Identity is a recorded TLS SPKI SHA-256 fingerprint, shown at pairing and
     required to match on reconnect.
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

## Consequences

- SSH remote hosts keep working exactly as in ADR-0195; no extra TOTP is
  forced on the tunnel.
- Phones can pair to a loopback/LAN serve endpoint without copying a private
  key; a lost phone is revoked by device id, not by rotating the user's SSH
  key.
- Cross-network access depends on a user-supplied tunnel; Zeta does not run a
  relay, so the product does not become a public rendezvous service.
- A changed endpoint fingerprint or SSH host key fails closed; IP changes do
  not invalidate a device binding.
- The Resume page keeps its read-only contract; delete/cleanup needs the S4
  surface before R1/R3-style behavior can be considered done.
- A follow-up UI is required for device inventory and step-up policy; until
  then the default policy is SSH trust for SSH and the existing serve gates
  for direct HTTPS.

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
