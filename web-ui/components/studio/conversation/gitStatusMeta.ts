/** Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt. */

import type { TreeGitStatus } from "./toolMeta";

export interface GitStatusMeta {
  /** Single-letter porcelain badge. */
  readonly letter: string;
  /** Class suffix on `.git-st`. */
  readonly className: string;
  readonly label: string;
}

export const GIT_STATUS_META: Readonly<Record<TreeGitStatus, GitStatusMeta>> = {
  modified: { letter: "M", className: "m", label: "已修改" },
  added: { letter: "A", className: "a", label: "已暂存新增" },
  deleted: { letter: "D", className: "d", label: "已删除" },
  renamed: { letter: "R", className: "r", label: "已重命名" },
  untracked: { letter: "U", className: "u", label: "未跟踪" },
  conflicted: { letter: "!", className: "x", label: "存在冲突" },
};
