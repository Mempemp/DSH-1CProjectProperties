// Регрессия обхода индекса: сборочные каталоги пропускаются по маркеру, а не по одному имени.
// Ключевой случай — отслеживаемый модуль в папке `venv` или `node_modules`: его апстрим обещал
// индексировать, значит и наш обход обязан его видеть. Python берётся из PATH, сеть не нужна.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "fastwalk-walk-"));
const libDir = fileURLToPath(new URL("../lib", import.meta.url));

const touch = (path) => {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, "// модуль\n", "utf8");
};

// Настоящие исходники: конфигурация, расширение, модуль с именем «venv».
touch("src/cf/CommonModules/ОбщиеФункции/Ext/Module.bsl");
touch("src/cfe/Расширение/CommonModules/Своё/Ext/Module.bsl");
touch("src/cf/CommonModules/venv/Ext/Module.bsl");
touch("plain/node_modules/Ext/Module.bsl");

// Сборка и окружения — должны быть пропущены.
touch("venv/pyvenv.cfg");
touch("venv/Lib/site-packages/thing.bsl");
touch("node_modules/package.json");
touch("node_modules/pkg/index.bsl");
touch(".pnpm-store/v10/files/aa/bb.bsl");
touch(".git/config");
touch(".git/Ext/Module.bsl");
touch("build/__pycache__/cache.bsl");

const driver = join(root, "walk.py");
writeFileSync(
  driver,
  [
    "import json, os, sys",
    "sys.path.insert(0, sys.argv[1])",
    "from fastwalk import bsl_files",
    "base = sys.argv[2]",
    "print(json.dumps(sorted(os.path.relpath(p, base).replace(os.sep, '/') for p in bsl_files(base))))",
    "",
  ].join("\n"),
  "utf8",
);

const out = execFileSync("python", [driver, libDir, root], { encoding: "utf8" }).trim();
const found = new Set(JSON.parse(out || "[]"));

let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || extra === "" ? "" : " — " + extra}`);
  if (!ok) failed += 1;
};

check("модуль конфигурации найден", found.has("src/cf/CommonModules/ОбщиеФункции/Ext/Module.bsl"));
check("модуль расширения найден", found.has("src/cfe/Расширение/CommonModules/Своё/Ext/Module.bsl"));
check(
  "модуль в папке venv без pyvenv.cfg найден",
  found.has("src/cf/CommonModules/venv/Ext/Module.bsl"),
  "ответ автора rlm: отслеживаемый модуль в venv индексируется",
);
check(
  "папка node_modules без package.json не выкидывает модуль",
  found.has("plain/node_modules/Ext/Module.bsl"),
  "маркер решает, а не имя",
);
check("питоновское окружение пропущено", !found.has("venv/Lib/site-packages/thing.bsl"));
check("node_modules сборки пропущены", !found.has("node_modules/pkg/index.bsl"));
check("хранилище pnpm пропущено", !found.has(".pnpm-store/v10/files/aa/bb.bsl"));
check("каталог .git пропущен", !found.has(".git/Ext/Module.bsl"));
check("__pycache__ пропущен", !found.has("build/__pycache__/cache.bsl"));
check("всего файлов четыре", found.size === 4, [...found].join(", "));

rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nвсе проверки прошли" : `\nпровалов: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
