"""Обход дерева .bsl без сборочного мусора (патч DSH: индекс не уходит в node_modules/.pnpm-store)."""

from __future__ import annotations

import os
from pathlib import Path

# Каталоги, которые не содержат исходников конфигурации: внутри них сотни тысяч записей и пути
# длиннее лимита Windows. Список — объединение обычного мусора и типовых папок рабочих каталогов 1С.
SKIP_DIRS = frozenset(
    {
        ".git",
        ".hg",
        ".svn",
        ".idea",
        ".vscode",
        ".hermes",
        ".claude",
        ".agent-teams",
        ".opencode",
        ".dsh",
        ".dsh_better_edit",
        ".tmp",
        ".cache",
        "node_modules",
        ".pnpm-store",
        ".pnpm",
        ".npm-cache",
        ".yarn",
        "bower_components",
        "__pycache__",
        ".venv",
        ".venv-rlm",
        "venv",
        ".tox",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
    }
)

SKIP_SUFFIXES = frozenset({".egg-info"})


def _skip(name: str) -> bool:
    folded = name.casefold()
    return folded in SKIP_DIRS or any(folded.endswith(suffix) for suffix in SKIP_SUFFIXES)


def find_files(base_path: str | Path, suffix: str) -> list[str]:
    """Пути файлов с суффиксом, без захода в каталоги сборки; ошибки обхода не прерывают поиск."""
    root = os.fspath(Path(base_path))
    suffix = suffix.casefold()
    found: list[str] = []
    stack = [root]
    while stack:
        current = stack.pop()
        try:
            with os.scandir(current) as entries:
                for entry in entries:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            if not _skip(entry.name):
                                stack.append(entry.path)
                        elif entry.name.casefold().endswith(suffix):
                            found.append(entry.path)
                    except OSError:
                        # длинный путь, нет прав, битая запись — файла для индекса всё равно нет
                        continue
        except OSError:
            continue
    return found


def bsl_files(base_path: str | Path) -> list[Path]:
    """То же, что sorted(Path(base_path).rglob('*.bsl')), но без обхода сборочных каталогов."""
    return sorted(Path(path) for path in find_files(base_path, ".bsl"))
