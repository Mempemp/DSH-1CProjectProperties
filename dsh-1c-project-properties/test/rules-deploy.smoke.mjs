// Раскладка правил в проект: один слой — AGENTS.md, плейбуки, USER-RULES.md.
// Повторный запуск не перезаписывает правки, удаление — только
// явной командой removeRules.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { deployRules, removeRules, rulesStatus, rulesSummary } = await import("../lib/rules-deploy.js");
const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const skillFiles = [
  "mxl-info/SKILL.md",
  "mxl-info/scripts/mxl-info.ps1",
  "mxl-decompile/SKILL.md",
  "mxl-decompile/scripts/mxl-decompile.ps1",
  "mxl-compile/SKILL.md",
  "mxl-compile/scripts/mxl-compile.ps1",
  "mxl-compile/reference/drawings.md",
  "mxl-compile/reference/groups.md",
  "mxl-compile/reference/input-cells.md",
  "mxl-compile/reference/layout.md",
  "mxl-compile/reference/notes.md",
  "mxl-compile/reference/print.md",
  "mxl-compile/reference/style-properties.md",
  "mxl-validate/SKILL.md",
  "mxl-validate/scripts/mxl-validate.ps1",
  "template-add/SKILL.md",
  "template-add/scripts/add-template.ps1",
];

let failed = 0;
let total = 0;
function check(name, ok, detail) {
  total += 1;
  if (!ok) failed += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : " — " + detail}`);
}

function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, "utf8");
}

function read(file) {
  return readFileSync(file, "utf8");
}

const work = mkdtempSync(join(tmpdir(), "dsh1c-rules-"));
const home = join(work, "home");
mkdirSync(home, { recursive: true });

const project = join(work, "project");
write(join(project, "Configuration.xml"), "<Configuration><CompatibilityMode>8.3.24</CompatibilityMode></Configuration>");

console.log("раскладка");
const first = deployRules({ dshHome: home, projectPath: project });
check("развёртывание прошло", first.ok === true, first.error);

const own = join(project, ".dsh", "rules-own");
const expected = [
  "code.md", "db.md", "edit.md", "find.md", "its.md", "metadata.md",
  "platform.md", "query.md", "reports.md", "review.md", "ui.md",
];
const present = readdirSync(own).sort();
check("плейбуки на месте", expected.every((name) => present.includes(name)), present.join(", "));
check("в проекте только наш слой", !existsSync(join(project, ".dsh", "rules-1c")) && !existsSync(join(project, "openspec")));
check("параметры платформы в проект не пишутся", !existsSync(join(project, ".dev.env")));
check("AGENTS.md создан", existsSync(join(project, "AGENTS.md")));
check("USER-RULES.md создан", existsSync(join(project, "USER-RULES.md")));

console.log("навыки печатных форм");
const skills = join(project, ".dsh", "skills");
for (const rel of skillFiles) {
  const deployed = join(skills, rel);
  const packed = join(pkgRoot, "skills", rel);
  check(
    "навык разложен: " + rel,
    existsSync(deployed) && existsSync(packed) && readFileSync(deployed).equals(readFileSync(packed)),
  );
}
check(
  "в навыках нет Python-портов",
  !readdirSync(skills, { recursive: true }).some((path) => String(path).endsWith(".py")),
);
const ps1Files = skillFiles.filter((rel) => rel.endsWith(".ps1"));
check(
  "скрипты .ps1 сохранены с UTF-8 BOM",
  ps1Files.every((rel) => {
    const bytes = readFileSync(join(skills, rel));
    return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  }),
);
const skillDocs = skillFiles.filter((rel) => rel.endsWith("SKILL.md"));
check(
  "SKILL.md без Claude-специфики",
  skillDocs.every((rel) => {
    const text = read(join(skills, rel));
    return !/\$\{CLAUDE_SKILL_DIR\}|allowed-tools|argument-hint|(?:^|\s)\/(?:mxl-|template-add|img-grid)/m.test(text);
  }),
);
check(
  "SKILL.md ссылаются на скрипты в .dsh/skills",
  skillDocs.every((rel) => {
    const name = rel.split("/")[0];
    return read(join(skills, rel)).includes(`.dsh/skills/${name}/scripts/`);
  }),
);
check(
  "лицензия и провенанс cc-1c-skills лежат в пакете",
  existsSync(join(pkgRoot, "vendor", "cc-1c-skills", "LICENSE")) &&
    read(join(pkgRoot, "vendor", "cc-1c-skills", "LICENSE")).includes("Nick Shirokov") &&
    read(join(pkgRoot, "vendor", "cc-1c-skills", "VENDORED.md")).includes("5d658188f1e9eada2328d5a92f62cc0f18f19bbc"),
);
check(
  "плейбук метаданных ведёт к навыкам печатных форм",
  read(join(own, "metadata.md")).includes("mxl-info") &&
    read(join(own, "metadata.md")).includes("mxl-validate") &&
    read(join(own, "metadata.md")).includes("template-add"),
);

console.log("AGENTS.md");
const agents = read(join(project, "AGENTS.md"));
check("маршрут к code.md", agents.includes(".dsh/rules-own/code.md"));
check("маршрут к review.md", agents.includes(".dsh/rules-own/review.md"));
check("маршрут к its.md", agents.includes(".dsh/rules-own/its.md"));
check("маршрут к reports.md", agents.includes(".dsh/rules-own/reports.md"));
check("без вызовов чужих инструментов", !/mcp__|comol|ai_rules_1c/u.test(agents));
check("без пояснений и оправданий", !/оправдан|не нужен|поэтому|в отличие|больше не/u.test(agents));
check("без блоков второго набора", !/ruleset:|расширенный набор|справочник в пакете/u.test(agents));

check("справки о сгенерированных файлах нет", !existsSync(join(own, "environment.md")));

// Прежние раскладки держали environment.md в манифесте: наш файл убираем,
// правленый оставляем человеку.
const legacyProject = join(work, "legacy");
mkdirSync(legacyProject, { recursive: true });
deployRules({ dshHome: home, projectPath: legacyProject, force: true });
const legacyEnv = join(legacyProject, ".dsh", "rules-own", "environment.md");
writeFileSync(legacyEnv, "# Окружение DSH\n", "utf8");
const legacyManifestPath = join(legacyProject, ".dsh", "1c-rules.json");
const legacyManifest = JSON.parse(read(legacyManifestPath));
legacyManifest.files.push({ path: ".dsh/rules-own/environment.md", digest: createHash("sha256").update("# Окружение DSH\n", "utf8").digest("hex") });
writeFileSync(legacyManifestPath, JSON.stringify(legacyManifest, null, 2) + "\n", "utf8");
deployRules({ dshHome: home, projectPath: legacyProject });
check("старая справка убрана", !existsSync(legacyEnv));

console.log("манифест и состояние");
const manifest = JSON.parse(read(join(project, ".dsh", "1c-rules.json")));
check("манифест: файлы записаны", Array.isArray(manifest.files) && manifest.files.length >= expected.length);
check("манифест: без следов набора", manifest.withComol === undefined && manifest.payload === undefined);
const status = rulesStatus({ dshHome: home, projectPath: project });
check("состояние: развёрнуто", status.deployed === true && status.counts.files === manifest.files.length);
check("состояние: правок нет", status.modified.length === 0, status.modified.join(", "));
check("сводка: развёрнуто", rulesSummary(project).deployed === true);

console.log("повторная раскладка");
const second = deployRules({ dshHome: home, projectPath: project });
check("повтор прошёл", second.ok === true, second.error);
check("повтор ничего не переписал", second.files.every((file) => file.status !== "written"), JSON.stringify(second.files.slice(0, 3)));

console.log("правки пользователя");
const codeFile = join(own, "code.md");
write(codeFile, read(codeFile) + "\n<!-- моя правка -->\n");
const skillEdit = join(skills, "mxl-info", "SKILL.md");
write(skillEdit, read(skillEdit) + "\n<!-- моя правка -->\n");
const foreignSkill = join(skills, "custom", "SKILL.md");
write(foreignSkill, "---\nname: custom\ndescription: мой навык\n---\n");
const third = deployRules({ dshHome: home, projectPath: project });
check("правка не перезаписана", read(codeFile).includes("<!-- моя правка -->"));
check("правка навыка не перезаписана", read(skillEdit).includes("<!-- моя правка -->"));
check("чужой навык не тронут", existsSync(foreignSkill));
check(
  "отчёт: файл сохранён",
  third.files.some((file) => file.status === "preserved" && file.path === ".dsh/rules-own/code.md"),
);
check(
  "отчёт: навык сохранён",
  third.files.some((file) => file.status === "preserved" && file.path === ".dsh/skills/mxl-info/SKILL.md"),
);
check(
  "состояние: правка видна",
  rulesStatus({ dshHome: home, projectPath: project }).modified.includes(".dsh/rules-own/code.md") &&
    rulesStatus({ dshHome: home, projectPath: project }).modified.includes(".dsh/skills/mxl-info/SKILL.md"),
);

console.log("чужой AGENTS.md");
const project2 = join(work, "project-foreign");
write(join(project2, "Configuration.xml"), "<Configuration/>");
write(join(project2, "AGENTS.md"), "# Чужой AGENTS\n\nНе трогать.\n");
const foreign = deployRules({ dshHome: home, projectPath: project2 });
check("раскладка в чужой проект прошла", foreign.ok === true, foreign.error);
check("прежний AGENTS.md сохранён", existsSync(join(project2, "AGENTS.md.bak.md")));
check(
  "прежний текст вклеен в USER-RULES.md",
  read(join(project2, "USER-RULES.md")).includes("Перенесено из AGENTS.md") &&
    read(join(project2, "USER-RULES.md")).includes("# Чужой AGENTS"),
);

console.log("проверка пути");
const missing = deployRules({ dshHome: home, projectPath: join(work, "нет-такой-папки") });
check("нет папки — отказ с текстом", missing.ok === false && typeof missing.error === "string");

console.log("удаление правил");
const removed = removeRules({ projectPath: project });
check("удаление прошло", removed.ok === true, removed.error);
check("AGENTS.md удалён", !existsSync(join(project, "AGENTS.md")));
check("USER-RULES.md остался", existsSync(join(project, "USER-RULES.md")));
check("манифест удалён", !existsSync(join(project, ".dsh", "1c-rules.json")));
check("правка пользователя осталась", existsSync(codeFile) && read(codeFile).includes("<!-- моя правка -->"));
check("нетронутый навык удалён", !existsSync(join(skills, "template-add", "SKILL.md")));
check("правленый навык остался", existsSync(skillEdit) && read(skillEdit).includes("<!-- моя правка -->"));
check("чужой навык остался", existsSync(foreignSkill));

console.log("");
if (failed > 0) {
  console.log(`провалено ${failed} из ${total}`);
  process.exit(1);
}
console.log(`все проверки пройдены (${total})`);
