from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path

APP_DISPLAY_NAME = "微阅"
# 旧版目录名（历史版本使用），首次启动时自动迁移到新名称。
LEGACY_DIRS = ("GZHReader",)


def _migrate_dir(old: Path, new: Path) -> None:
    """Rename the legacy data directory once so user data survives the rename."""
    if not old.exists() or new.exists():
        return
    try:
        old.rename(new)
    except OSError:
        # 迁移失败时不阻塞启动：继续使用旧目录所在位置会丢上下文，
        # 退而求其次让新目录按空目录创建。
        pass


@dataclass(frozen=True, slots=True)
class AppPaths:
    root: Path
    db: Path
    logs: Path
    briefings: Path
    browser_profile: Path
    link_browser_profile: Path
    secrets: Path
    backups: Path


def _workspace_root() -> Path:
    if sys.platform == "win32":
        local = Path(os.getenv("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
        base = local / APP_DISPLAY_NAME
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / APP_DISPLAY_NAME
    else:
        # Linux and other Unix-like systems follow XDG conventions.
        xdg_data = Path(os.getenv("XDG_DATA_HOME") or Path.home() / ".local" / "share")
        base = xdg_data / APP_DISPLAY_NAME
    for legacy in LEGACY_DIRS:
        _migrate_dir(base.parent / legacy, base)
    return base / "workspace-v3"


def _briefings_dir() -> Path:
    if sys.platform == "win32":
        documents = Path(os.getenv("USERPROFILE") or Path.home()) / "Documents"
    else:
        documents = Path(os.getenv("XDG_DOCUMENTS_DIR") or Path.home() / "Documents")
    base = documents / APP_DISPLAY_NAME
    for legacy in LEGACY_DIRS:
        _migrate_dir(documents / legacy, base)
    return base / "Briefings"


def get_paths() -> AppPaths:
    root = _workspace_root()
    value = AppPaths(
        root=root,
        db=root / "gzhreader.db",
        logs=root / "logs",
        briefings=_briefings_dir(),
        browser_profile=root / "browser",
        link_browser_profile=root / "link-browser",
        secrets=root / "secrets",
        backups=root / "backups",
    )
    for path in (
        value.root,
        value.logs,
        value.briefings,
        value.browser_profile,
        value.link_browser_profile,
        value.secrets,
        value.backups,
    ):
        path.mkdir(parents=True, exist_ok=True)
    return value
