# Навыки печатных форм (cc-1c-skills)

Пять навыков для макетов табличных документов (печатных форм) взяты из набора
[cc-1c-skills](https://github.com/Nikolay-Shirokov/cc-1c-skills) (автор — Nick Shirokov),
лицензия MIT © 2025–2026 Nick Shirokov (полный текст — в [`LICENSE`](LICENSE)).

| Поле | Значение |
| --- | --- |
| Репозиторий | https://github.com/Nikolay-Shirokov/cc-1c-skills |
| Коммит | `5d658188f1e9eada2328d5a92f62cc0f18f19bbc` (16.12.2026) |
| Лицензия | MIT, Copyright (c) 2025-2026 Nick Shirokov |

Взяты только пять навыков: `mxl-info`, `mxl-decompile`, `mxl-compile` (с `reference/`),
`mxl-validate`, `template-add`. В каждом лежат адаптированный под DSH `SKILL.md`,
PowerShell-скрипт из `scripts/*.ps1` без изменений (в исходной кодировке UTF-8 с BOM) и
справочники `reference/*.md` у `mxl-compile`. Python-порты, остальные навыки набора и
инфраструктура исходного репозитория не входят.

| Навык | Скрипт | Назначение |
| --- | --- | --- |
| `mxl-info` | `mxl-info.ps1` | структура макета: области, параметры, наборы колонок |
| `mxl-decompile` | `mxl-decompile.ps1` | макет `Template.xml` → JSON-определение |
| `mxl-compile` | `mxl-compile.ps1` | JSON-определение → макет `Template.xml` |
| `mxl-validate` | `mxl-validate.ps1` | структурная проверка макета |
| `template-add` | `add-template.ps1` | новый пустой макет у объекта 1С |

Правка `SKILL.md` относительно исходника: убраны Claude-специфичные поля (`allowed-tools`,
`argument-hint`) и слэш-команды, пути к скриптам переписаны на `.dsh/skills/<навык>/`,
описания — на русском с триггерами, вызов — через `pwsh` или встроенный `powershell.exe`
с явными путями. Обновление: скопировать нужные `SKILL.md`, `scripts/*.ps1` и `reference/*.md`
из нового коммита, повторить адаптацию `SKILL.md` и обновить таблицу.
