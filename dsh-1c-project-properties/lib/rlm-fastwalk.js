// Патч обхода дерева в движке индекса (rlm-bsl-index) поверх установленного пакета rlm-tools-bsl.
//
// Движок ищет модули через Path.rglob("*.bsl"), а pathlib не пропускает скрытые каталоги и
// node_modules. В рабочем каталоге 1С рядом с выгрузкой лежит .pnpm-store — сотни тысяч записей и
// пути длиннее лимита Windows: проверка свежести идёт минутами, сборка не доходит до разбора.
// Патч кладёт в пакет модуль _fastwalk.py (обход через os.scandir со списком пропуска: те же файлы
// и тот же порядок) и подменяет вызовы rglob в bsl_index.py и cli.py на него.
//
// Накладывается после каждой установки пакета (uv tool install возвращает исходные файлы) и при
// первом обращении, если пакет уже стоит. Идемпотентен: повторный запуск ничего не добавляет и
// ничего не портит. Апстрим (Dach-Coin/rlm-tools-bsl) взял правку на себя: в ближайшем релизе
// index build/update/info будут учитывать .gitignore, а отслеживаемый модуль попадёт в индекс.
// После такого релиза rglob в пакете не останется — патч сам станет пустышкой (`state: "ready"`).
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FASTWALK_SOURCE = join(HERE, "fastwalk.py");
const PACKAGE = "rlm_tools_bsl";
const TARGETS = ["bsl_index.py", "cli.py"];
const IMPORT_LINE = "from rlm_tools_bsl._fastwalk import bsl_files as _fastwalk_bsl_files\n";
const FUTURE_MARK = "from __future__ import annotations\n";
// Приёмник вызова (base / Path(base_path)) сохраняется: замена не меняет ни файлы, ни порядок.
const PATTERNS = [
  [/sorted\(\s*((?:base|Path\(base_path\)))\.rglob\("\*\.bsl"\)\s*\)/g, "_fastwalk_bsl_files($1)"],
  [/((?:base|Path\(base_path\)))\.rglob\("\*\.bsl"\)/g, "_fastwalk_bsl_files($1)"],
];

function packageDir(toolDir, serverName) {
  const root = join(toolDir, serverName);
  const candidates = [join(root, "Lib", "site-packages", PACKAGE)];
  try {
    for (const entry of readdirSync(join(root, "lib"), { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith("python")) {
        candidates.push(join(root, "lib", entry.name, "site-packages", PACKAGE));
      }
    }
  } catch {
    // lib/ есть только у POSIX-раскладки venv
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return "";
}

/**
 * Наложить патч обхода на установленный пакет движка.
 * @returns {{state: "patched"|"ready"|"absent"|"failed", replaced: number, dir: string, error?: string}}
 */
export function patchIndexWalk(toolDir, serverName, log) {
  const dir = packageDir(toolDir, serverName);
  if (!dir) return { state: "absent", replaced: 0, dir: "" };
  if (!existsSync(FASTWALK_SOURCE)) {
    return { state: "failed", replaced: 0, dir, error: "нет lib/fastwalk.py в пакете плагина" };
  }
  const module = join(dir, "_fastwalk.py");
  const expected = readFileSync(FASTWALK_SOURCE, "utf8");
  let current = "";
  try {
    current = existsSync(module) ? readFileSync(module, "utf8") : "";
  } catch (error) {
    return { state: "failed", replaced: 0, dir, error: error?.message || String(error) };
  }
  if (current !== expected) {
    try {
      copyFileSync(FASTWALK_SOURCE, module);
    } catch (error) {
      return { state: "failed", replaced: 0, dir, error: error?.message || String(error) };
    }
  }
  let replaced = 0;
  try {
    for (const name of TARGETS) {
      const path = join(dir, name);
      if (!existsSync(path)) continue;
      const before = readFileSync(path, "utf8");
      // Апстрим уже обходит через .gitignore: подменять нечего, чужой код не трогаем.
      if (!before.includes('rglob("*.bsl")')) continue;
      let after = before;
      if (!after.includes(IMPORT_LINE)) {
        // Импорт ставится после блока __future__: раньше него Python его не примет.
        after = after.includes(FUTURE_MARK) ? after.replace(FUTURE_MARK, FUTURE_MARK + IMPORT_LINE) : IMPORT_LINE + after;
      }
      for (const [pattern, replacement] of PATTERNS) {
        after = after.replace(pattern, replacement);
      }
      if (after !== before) {
        replaced += (before.match(/rglob\("\*\.bsl"\)/g) || []).length;
        writeFileSync(path, after, "utf8");
      }
    }
  } catch (error) {
    return { state: "failed", replaced, dir, error: error?.message || String(error) };
  }
  if (replaced && log) log(`обход индекса: подменено вызовов rglob — ${replaced} (пакет движка ${dir})`);
  return { state: replaced ? "patched" : "ready", replaced, dir };
}
