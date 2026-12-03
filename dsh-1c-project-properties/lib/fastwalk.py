"""Обход дерева .bsl без сборочного мусора (патч DSH: индекс не уходит в node_modules/.pnpm-store).

Временный слой: апстрим обещал учитывать .gitignore в index build/update/info, после его выпуска
патч становится пустышкой сам — подменять станет нечего, `rglob` в коде движка не останется.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

# Каталоги, которые исходников конфигурации не содержат никогда: служебные каталоги систем контроля
# версий, редакторов и кэшей. Внутри них бывают сотни тысяч записей и пути длиннее лимита Windows.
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
        ".tox",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
        "__pycache__",
        "bower_components",
    }
)

SKIP_SUFFIXES = frozenset({".egg-info"})

# Каталоги сборки и виртуальные окружения пропускаем, только если внутри есть их маркер.
# Имя ничего не доказывает: модуль конфигурации может лежать в папке `venv` или `node_modules`,
# и такой отслеживаемый Git модуль обязан попасть в индекс (обещание апстрима).
MARKED_DIRS = {
    "node_modules": frozenset({"package.json", ".package-lock.json", ".modules.yaml"}),
    ".pnpm-store": frozenset({"files", "index"}),
    ".pnpm": frozenset({"v10", "v9", "v3", "store"}),
    ".npm-cache": frozenset({"_cacache"}),
    ".yarn": frozenset({"cache", "unplugged", "install-state.gz"}),
    "venv": frozenset({"pyvenv.cfg"}),
    ".venv": frozenset({"pyvenv.cfg"}),
    ".venv-rlm": frozenset({"pyvenv.cfg"}),
}

_STORE_VERSION = re.compile(r"^v\d+$")


def _skip(name: str) -> bool:
    folded = name.casefold()
    return folded in SKIP_DIRS or any(folded.endswith(suffix) for suffix in SKIP_SUFFIXES)


def _build_dir(path: str, name: str) -> bool:
    """Каталог сборки или окружение? Смотрим маркер внутри, а не только имя."""
    markers = MARKED_DIRS.get(name.casefold())
    if markers is None:
        return False
    try:
        with os.scandir(path) as entries:
            for entry in entries:
                folded = entry.name.casefold()
                if folded in markers or _STORE_VERSION.match(folded):
                    return True
    except OSError:
        # не смогли заглянуть внутрь — ведём себя как раньше и пропускаем каталог
        return True
    return False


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
                            if not _skip(entry.name) and not _build_dir(entry.path, entry.name):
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
