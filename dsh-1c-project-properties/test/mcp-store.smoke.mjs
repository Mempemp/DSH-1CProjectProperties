// Строки серверов плагина в хранилище MCP-менеджера (mcp.json).
//
// Запуск: node test/mcp-store.smoke.mjs
//
// Панель «Пользовательские MCP-серверы» читает только хранилище, поэтому
// проверяем: строки добавляются, обновляются, чужие и пользовательские поля
// не теряются. Снятия нет намеренно: строка объявляет сервер и тогда, когда
// тот не отвечает — пропавшая строка скрыла бы проблему.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const work = mkdtempSync(join(tmpdir(), "dsh-mcp-store-"));
process.env.DSH_HOME = work;

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log("  ok   " + label);
    return;
  }
  failures += 1;
  console.log("  FAIL " + label + (detail === undefined ? "" : " — " + detail));
}

const { managerStorePath, upsertManagedStoreEntry } = await import(
  pathToFileURL(join(process.cwd(), "lib", "mcp-store.js")).href
);

const file = managerStorePath();
check("файл в DSH_HOME", file.startsWith(work), file);

const first = upsertManagedStoreEntry({ name: "1c-bsl-checks", url: "http://127.0.0.1:5001/mcp", description: "Проверки", toolCallTimeoutMs: 240000 });
check("строка добавлена", first.ok === true && first.action === "added", JSON.stringify(first));
let data = JSON.parse(readFileSync(file, "utf8"));
check("серверов в файле один", data.servers.length === 1, String(data.servers.length));
check("url записан", data.servers[0].url === "http://127.0.0.1:5001/mcp");
check("транспорт streamable-http", data.servers[0].transport === "streamable-http");
check("включён", data.servers[0].enabled === true);
check("описание и потолок вызова", data.servers[0].description === "Проверки" && data.servers[0].toolCallTimeoutMs === 240000);

const again = upsertManagedStoreEntry({ name: "1c-bsl-checks", url: "http://127.0.0.1:5001/mcp", description: "Проверки", toolCallTimeoutMs: 240000 });
check("повтор без изменений", again.action === "unchanged", JSON.stringify(again));

const moved = upsertManagedStoreEntry({ name: "1c-bsl-checks", url: "http://127.0.0.1:5002/mcp", description: "Проверки", toolCallTimeoutMs: 240000 });
check("новый порт — обновление", moved.action === "updated", JSON.stringify(moved));
data = JSON.parse(readFileSync(file, "utf8"));
check("url сменился", data.servers[0].url === "http://127.0.0.1:5002/mcp");

// Чужая строка (rlm) и строка с пользовательским полем не должны теряться.
data.servers.unshift({ name: "rlm", transport: "streamable-http", url: "http://127.0.0.1:9330/mcp", enabled: true });
data.servers[1].note = "правил пользователь";
mkdirSync(join(work, "@wingsky-1", "dsh-mcp-manager"), { recursive: true });
writeFileSync(file, JSON.stringify(data, null, 2), "utf8");

upsertManagedStoreEntry({ name: "1c-platform-context", url: "http://127.0.0.1:8007/mcp", description: "Справка" });
upsertManagedStoreEntry({ name: "1c-bsl-checks", url: "http://127.0.0.1:5003/mcp" });
data = JSON.parse(readFileSync(file, "utf8"));
check("чужая строка на месте", data.servers.some((item) => item.name === "rlm"), JSON.stringify(data.servers.map((s) => s.name)));
check("два наших сервера", data.servers.filter((item) => item.name.startsWith("1c-")).length === 2);
const checks = data.servers.find((item) => item.name === "1c-bsl-checks");
check("пользовательское поле сохранено", checks.note === "правил пользователь", JSON.stringify(checks));
check("описание не стёрлось пустым", checks.description === "Проверки", JSON.stringify(checks));

check("оба наших сервера на месте", data.servers.length === 3, String(data.servers.length));

writeFileSync(file, "{ это не json", "utf8");
const broken = upsertManagedStoreEntry({ name: "1c-bsl-checks", url: "http://127.0.0.1:5004/mcp" });
check("битый файл не роняет", broken.ok === false && String(broken.error).includes("не разобран"), JSON.stringify(broken));

try {
  rmSync(work, { recursive: true, force: true });
} catch {
  // Windows может держать каталог
}
if (failures) {
  console.log("\nпровалено проверок: " + failures);
  process.exit(1);
}
console.log("\nвсе проверки пройдены");
process.exit(0);
