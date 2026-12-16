// Строки MCP-серверов плагина в профиле через ConfigEditor (DSH 0.3).
//
// Запуск: node test/mcp-rows.smoke.mjs
import { setMcpRowEditor, ensureServerRow, removeServerRow, listServerRows, mcpRowError, NATIVE_MCP_SERVER_ROW } from "../lib/mcp-rows.js";

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log("  ok   " + label);
    return;
  }
  failures += 1;
  console.log("  FAIL " + label + (detail === undefined ? "" : " — " + detail));
}

class FakeEditor {
  constructor() {
    this.rows = [];
    this.inserts = 0;
    this.edits = 0;
    this.removes = 0;
  }
  configuration() {
    return this.rows.map((row) => ({ entry: row, inserted: row.inserted !== false }));
  }
  entries() {
    return this.rows;
  }
  async insert({ id, name, config }) {
    this.inserts += 1;
    this.rows.push({ options: { id, name, config }, disabled: false });
  }
  async editRow(entry, change) {
    this.edits += 1;
    entry.options.config = change(entry.options.config);
  }
  async remove(entry) {
    this.removes += 1;
    const index = this.rows.indexOf(entry);
    if (index >= 0) this.rows.splice(index, 1);
  }
}

const editor = new FakeEditor();
setMcpRowEditor(editor);

let result = await ensureServerRow("rlm", { transport: "streamable-http", url: "http://127.0.0.1:9330/mcp" });
check("строка добавлена", result.ok && result.action === "added" && result.id === "mcp-server-rlm", JSON.stringify(result));
check("в конфиге есть serverName и url", editor.rows[0]?.options?.config?.serverName === "rlm" && editor.rows[0]?.options?.config?.url === "http://127.0.0.1:9330/mcp" && editor.rows[0]?.options?.config?.transport === "streamable-http", JSON.stringify(editor.rows[0]?.options?.config));
check("имя строки — модуль менеджера", editor.rows[0]?.options?.name === NATIVE_MCP_SERVER_ROW);

result = await ensureServerRow("rlm", { transport: "streamable-http", url: "http://127.0.0.1:9330/mcp" });
check("повтор без изменений ничего не пишет", result.ok && result.action === "unchanged" && editor.edits === 0, JSON.stringify(result));

result = await ensureServerRow("rlm", { transport: "streamable-http", url: "http://127.0.0.1:9440/mcp" });
check("смена порта обновляет строку", result.ok && result.action === "updated" && editor.rows[0]?.options?.config?.url === "http://127.0.0.1:9440/mcp", JSON.stringify(result));

editor.rows[0].disabled = true;
result = await ensureServerRow("rlm", { transport: "streamable-http", url: "http://127.0.0.1:9441/mcp" });
check("выключенная человеком строка остаётся выключенной", editor.rows[0]?.disabled === true && editor.rows[0]?.options?.config?.url === "http://127.0.0.1:9441/mcp", JSON.stringify(editor.rows[0]));

result = await ensureServerRow("1c-bsl-checks", { transport: "streamable-http", url: "http://127.0.0.1:50001/mcp", toolCallTimeoutMs: 240000 });
check("вторая строка добавлена", result.ok && result.action === "added" && editor.rows.length === 2, JSON.stringify(result));
check("таймаут вызова записан", editor.rows[1]?.options?.config?.toolCallTimeoutMs === 240000);
check("старое поле description не пишется", !("description" in (editor.rows[1]?.options?.config ?? {})));
check("неизвестные поля конфигурации не пишутся", !("enabled" in (editor.rows[1]?.options?.config ?? {})));

const listed = listServerRows();
check("список строк для визарда", listed.length === 2 && listed.some((row) => row.name === "rlm" && row.enabled === false) && listed.some((row) => row.name === "1c-bsl-checks" && row.enabled === true), JSON.stringify(listed));

result = await removeServerRow("rlm");
check("строка удалена", result.ok && result.action === "removed" && !editor.rows.some((row) => row.options.config.serverName === "rlm"), JSON.stringify(result));
result = await removeServerRow("rlm");
check("повторное удаление — absent", result.ok && result.action === "absent", JSON.stringify(result));

editor.rows.push({ options: { id: "bundle-row", name: NATIVE_MCP_SERVER_ROW, config: { serverName: "bundle-srv", transport: "streamable-http", url: "http://x/mcp" } }, disabled: false, inserted: false });
result = await removeServerRow("bundle-srv");
check("унаследованная строка не удаляется", result.ok && result.action === "inherited" && editor.rows.some((row) => row.options.id === "bundle-row"), JSON.stringify(result));

editor.rows.push({ options: { id: "mcp-server-rlm", name: NATIVE_MCP_SERVER_ROW, config: { serverName: "other", transport: "streamable-http", url: "http://y/mcp" } }, disabled: false });
result = await ensureServerRow("rlm", { transport: "streamable-http", url: "http://127.0.0.1:9330/mcp" });
check("занятый id обходится суффиксом", result.ok && result.id === "mcp-server-rlm-2", JSON.stringify(result));

setMcpRowEditor(null);
result = await ensureServerRow("rlm", { transport: "streamable-http", url: "http://127.0.0.1:9330/mcp" });
check("без редактора — отказ с причиной", !result.ok && result.action === "unavailable" && /редактор/.test(mcpRowError("rlm")), JSON.stringify(result));

console.log(failures === 0 ? "\nвсе проверки прошли" : `\nпровалов: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
