"""Host path resolution for robzeta.

The container always sets explicit `ROBZETA_*` paths, so these defaults are for
host CLI runs: a user-state directory rather than the process cwd, honoring
XDG on POSIX, LOCALAPPDATA on Windows, and Zeta's `~/.zeta` fallback.
"""

from __future__ import annotations

import os
import platform
from collections.abc import Mapping
from pathlib import Path

DATA_DIR_ENV = "ROBZETA_DATA_DIR"


def _dotenv_values() -> Mapping[str, str]:
    """Read `.env` with the same cwd-relative contract as `Settings`.

    Process environment always wins; this only supplies keys that are not
    already exported. A missing/unreadable file is ignored here because the
    settings loader reports its own configuration errors later.
    """
    path = Path(".env")
    if not path.is_file():
        return {}
    try:
        from dotenv import dotenv_values

        parsed = dotenv_values(path)
    except Exception:
        return {}
    return {key: value for key, value in parsed.items() if value is not None}


def _merged_env() -> Mapping[str, str]:
    values = dict(os.environ)
    for key, value in _dotenv_values().items():
        values.setdefault(key, value)
    return values


def resolve_data_dir(
    *,
    env: Mapping[str, str] | None = None,
    home: Path | None = None,
    system: str | None = None,
) -> Path:
    """Return the robzeta data root.

    Precedence: explicit `ROBZETA_DATA_DIR` (process env, then `.env`);
    Windows `%LOCALAPPDATA%\\Zeta\\robzeta`; POSIX
    `$XDG_STATE_HOME/zeta/robzeta`; fallback `~/.zeta/robzeta`. Empty values are
    ignored. Passing `env` disables the `.env` overlay (tests / explicit
    mappings).
    """
    values = _merged_env() if env is None else env
    home_dir = Path.home() if home is None else home
    system_name = platform.system() if system is None else system

    override = values.get(DATA_DIR_ENV, "").strip()
    if override:
        return Path(override).expanduser()

    if system_name.lower() == "windows":
        local_app_data = values.get("LOCALAPPDATA", "").strip()
        base = Path(local_app_data).expanduser() if local_app_data else home_dir / "AppData" / "Local"
        return base / "Zeta" / "robzeta"

    xdg_state = values.get("XDG_STATE_HOME", "").strip()
    if xdg_state:
        return Path(xdg_state).expanduser() / "zeta" / "robzeta"

    return home_dir / ".zeta" / "robzeta"


def default_workspace_root() -> Path:
    return resolve_data_dir() / "workspaces"


def default_sqlite_path() -> Path:
    return resolve_data_dir() / "robzeta.sqlite"


def default_log_dir() -> Path:
    return resolve_data_dir() / "logs"


def default_natives_cache_root() -> Path:
    return resolve_data_dir() / "natives-cache"
