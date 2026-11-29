// Снимок каталога правил bsl-analyzer для интерфейса плагина.
//
// Описания движок отдаёт HTML-ом (`rules export --format json --lang ru`).
// В интерфейсе нужен текст: разметку раскладываем на блоки «заголовок,
// абзац, пункт, пример кода». Раньше описание резалось по длине строки, и
// каждое правило заканчивалось на полуслове — окно правил читалось как поломка.
//
// Запуск: node tools/catalog-export.mjs [--engine <путь к exe>]
// Результат: lib/bsl-checks/catalog.json — единственный источник каталога.
// Порядок правил — как в выгрузке движка: по нему строятся категории окна.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "lib", "bsl-checks", "catalog.json");

function enginePath() {
  const arg = process.argv.indexOf("--engine");
  if (arg > 0 && process.argv[arg + 1]) return resolve(process.argv[arg + 1]);
  if (process.env.DSH_BSL_CHECKER_BIN) return process.env.DSH_BSL_CHECKER_BIN;
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() ? process.env.DSH_HOME.trim() : join(homedir(), ".dsh");
  const dir = join(home, "bsl-analyzer");
  if (!existsSync(dir)) return "";
  const file = readdirSync(dir).find((name) => /^bsl-analyzer-app.*\.exe$/i.test(name) || name === "bsl-analyzer-app");
  return file ? join(dir, file) : "";
}

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'" };

function decode(text) {
  return text.replace(/&(lt|gt|amp|quot|apos|nbsp|#39|#x27);/g, (whole, name) => ENTITIES[name] ?? whole);
}

// Строчная разметка внутри абзаца: ссылка остаётся адресом рядом с текстом,
// инлайн-код — обратными кавычками. Остальные теги только мешают читать.
function inline(html) {
  const linked = html.replace(
    /<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
    (whole, href, text) => decode(text.replace(/<[^>]+>/g, "")).trim() + " — " + href,
  );
  const coded = linked.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (whole, text) => "`" + decode(text).trim() + "`");
  return decode(coded.replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

const BLOCK = /<pre>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>|<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>|<p[^>]*>([\s\S]*?)<\/p>|<li[^>]*>([\s\S]*?)<\/li>/gi;

function blocks(html) {
  const out = [];
  let match;
  while ((match = BLOCK.exec(html))) {
    const [, code, heading, paragraph, item] = match;
    if (code !== undefined) {
      const text = decode(code.replace(/<[^>]+>/g, "")).replace(/^\n+|\s+$/g, "");
      if (text) out.push(["code", text]);
      continue;
    }
    if (heading !== undefined) {
      const text = inline(heading);
      // Первый заголовок всегда «Описание диагностики» — он ничего не сообщает.
      if (text && !/^описание диагностики$/i.test(text)) out.push(["h", text]);
      continue;
    }
    if (paragraph !== undefined) {
      const text = inline(paragraph);
      if (text) out.push(["p", text]);
      continue;
    }
    const text = inline(item);
    if (text) out.push(["li", text]);
  }
  return out;
}

const engine = enginePath();
if (!engine) {
  console.error("не найден бинарник bsl-analyzer: укажите --engine <путь к exe> или DSH_BSL_CHECKER_BIN");
  process.exit(1);
}

const raw = JSON.parse(
  execFileSync(engine, ["rules", "export", "--format", "json", "--lang", "ru"], {
    maxBuffer: 64 * 1024 * 1024,
    encoding: "utf8",
  }),
);

// Движок отдаёт важность в шкале SonarQube (BLOCKER … INFO), а в находках и в
// интерфейсе живут четыре уровня. Соответствие проверено на живых находках
// (`UnreachableCode` MINOR/BUG → error, `MagicNumber` MINOR/CODE_SMELL → info,
// `CodeOutOfRegion` INFO → hint, `UnusedLocalVariable` MAJOR → warning):
// всё, что относится к ошибкам и уязвимостям, — error; замечания к качеству
// и hotspot-ы — по своей важности, где блокирующее и серьёзное читается как
// предупреждение, а мягкое уходит в инфо и подсказку.
const LEVELS = {
  BUG: "error",
  VULNERABILITY: "error",
};
const SMELL_LEVELS = { BLOCKER: "warning", CRITICAL: "warning", MAJOR: "warning", MINOR: "info", INFO: "hint" };

function levelOf(rule) {
  const type = String(rule.type || "").toUpperCase();
  const severity = String(rule.severity || "").toUpperCase();
  return LEVELS[type] || SMELL_LEVELS[severity] || "hint";
}

const rows = raw.map((rule) => ({
  c: rule.code,
  n: rule.name,
  s: levelOf(rule),
  t: rule.type,
  g: Array.isArray(rule.tags) ? rule.tags : [],
  d: blocks(String(rule.description || "")),
  ad: rule.active !== false,
}));

const empty = rows.filter((rule) => !rule.d.length);
if (empty.length) console.error("без описания: " + empty.map((rule) => rule.c).join(", "));

writeFileSync(OUT, JSON.stringify(rows, null, 1) + "\n", "utf8");
const chars = rows.reduce((sum, rule) => sum + rule.d.reduce((inner, block) => inner + block[1].length, 0), 0);
console.log("правил: " + rows.length + ", символов описаний: " + chars + " → " + OUT);
