# Legacy web-ui + zetawork GUI archive

- **Source**: root `main` @ `381acebe3e6bfe7c2a02b495aaf14eac03474272`
- **Archive date**: 2026-11-12
- **Contents**:
  - `web-ui/` — 1081 files (frozen OMP Web snapshot; see `web-ui/AGENTS.md`)
  - `main/crates/zetawork-gui/` — 92 files
  - this `README.md`
- **Purpose**: 被移除代码的局部备份（partial backup of code being removed from
  `main`). It is an archive only: **do not build, merge, or publish**.
- **Restore**:
  ```sh
  git checkout archive/web-ui-zetawork-gui-2026-11-12 -- web-ui main/crates/zetawork-gui
  ```
- **Licenses**:
  - `web-ui/`: frozen OMP Web snapshot; see `web-ui/AGENTS.md` and the upstream
    notices retained in that tree.
  - `main/crates/zetawork-gui/`: per root `main/LICENSE`, AGPL-3.0-only.
