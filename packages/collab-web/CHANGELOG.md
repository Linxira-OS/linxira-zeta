# Changelog

## [Unreleased]

### Changed

- Kept collaboration browser links on the Zeta room protocol after the 19.3 merge.


## [19.3.0] - 2026-11-28

### Added

- Shared sessions and HTML exports now display GitLab tool activity.
- Edit cards in shared sessions and HTML exports now indicate when an edit modifies a sibling Git worktree ([#20823](https://github.com/can1357/oh-my-pi/pull/20823) by [@Quantum-Quasar](https://github.com/Quantum-Quasar)).

## [19.1.0] - 2026-11-21

### Added

- Enhanced guest collaboration APIs: `GuestClient.sendPrompt` now supports sending images, while `sendResume`, `sendDeliverQueue`, and the `followUp` option enable continuing the host’s agent, interrupting it to deliver queued messages, or queueing a follow-up prompt.

### Changed

- Tool commands run inside a bash call render as nested cards under the bash card
- Tool cards in shared sessions and HTML exports show brief intent labels instead of detailed ranking instructions.

## [19.0.0] - 2026-11-18

### Fixed

- Fixed web search cards without a synthesized answer displaying raw numbered result lists; they now show a concise excerpt for each source instead.

