// Регрессия патча обхода индекса: подмена rglob в установленном пакете движка, идемпотентность и
// честный отказ, когда пакета нет. Сеть и uv не нужны — пакет подделывается каталогом.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patchIndexWalk } from "../lib/rlm-fastwalk.js";

const root = mkdtempSync(join(tmpdir(), "rlm-fastwalk-"));
const toolDir = join(root, "tool");
const pkg = join(toolDir, "rlm-tools-bsl", "Lib", "site-packages", "rlm_tools_bsl");
mkdirSync(pkg, { recursive: true });

const indexSource = [
  "from __future__ import annotations",
  "",
  "def collect(base_path):",
  '    rows = sorted(base.rglob("*.bsl"))',
  "    return rows",
  "",
];
writeFileSync(join(pkg, "bsl_index.py"), indexSource.join("\n"), "utf8");
writeFileSync(join(pkg, "cli.py"), 'base = 1\nrows = list(Path(base_path).rglob("*.bsl"))\n', "utf8");

let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || extra === "" ? "" : " — " + extra}`);
  if (!ok) failed += 1;
};

check("нет пакета — absent", patchIndexWalk(join(root, "empty"), "rlm-tools-bsl").state === "absent");

const first = patchIndexWalk(toolDir, "rlm-tools-bsl");
check("первый вызов — patched", first.state === "patched", first.state);
check("заменено два вызова", first.replaced === 2, String(first.replaced));
const patched = readFileSync(join(pkg, "bsl_index.py"), "utf8");
check("модуль обхода скопирован", existsSync(join(pkg, "_fastwalk.py")));
check("импорт после __future__", patched.startsWith("from __future__ import annotations\nfrom rlm_tools_bsl._fastwalk import"));
check("rglob заменён", patched.includes("_fastwalk_bsl_files(base)") && !patched.includes('rglob("*.bsl")'));
check("cli.py тоже", readFileSync(join(pkg, "cli.py"), "utf8").includes("_fastwalk_bsl_files(Path(base_path))"));

const second = patchIndexWalk(toolDir, "rlm-tools-bsl");
check("второй вызов — ready, ничего не меняет", second.state === "ready" && second.replaced === 0, JSON.stringify(second));
check("файл не переписан", readFileSync(join(pkg, "bsl_index.py"), "utf8") === patched);

// Апстрим выпустил свою правку: rglob в движке больше нет — патч обязан стать пустышкой.
const toolDir2 = join(root, "tool2");
const pkg2 = join(toolDir2, "rlm-tools-bsl", "Lib", "site-packages", "rlm_tools_bsl");
mkdirSync(pkg2, { recursive: true });
const upstreamSource = [
  "from __future__ import annotations",
  "",
  "def collect(base_path):",
  "    return sorted(gitignore_walk(base_path, '.bsl'))",
  "",
].join("\n");
writeFileSync(join(pkg2, "bsl_index.py"), upstreamSource, "utf8");
writeFileSync(join(pkg2, "cli.py"), 'rows = sorted(gitignore_walk(base_path, ".bsl"))\n', "utf8");
const fixed = patchIndexWalk(toolDir2, "rlm-tools-bsl");
check("после правки апстрима — ready, без подмен", fixed.state === "ready" && fixed.replaced === 0, JSON.stringify({state: fixed.state, replaced: fixed.replaced}));
check("код движка не тронут", readFileSync(join(pkg2, "bsl_index.py"), "utf8") === upstreamSource);

rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nвсе проверки прошли" : `\nпровалов: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
