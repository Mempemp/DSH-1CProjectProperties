// Строка сервера в хранилище MCP-менеджера (mcp.json).
//
// Панель «Пользовательские MCP-серверы» в настройках DSH показывает только
// хранилище: запись, сделанная через registerServer/register, живёт в памяти
// менеджера и в списке не появляется. Поэтому серверы плагина дублируются
// строкой в mcp.json — тем же способом, что и движок rlm.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const MANAGER_PACKAGE = "@wingsky-1/dsh-mcp-manager";

function dshHome() {
  const env = process.env.DSH_HOME;
  return env && env.trim() ? resolve(env.trim()) : join(homedir(), ".dsh");
}

export function managerStorePath() {
  return join(dshHome(), MANAGER_PACKAGE, "mcp.json");
}

/** Чтение хранилища; битый файл не роняем — отвечаем, что не разобран. */
function readStore(file) {
  if (!existsSync(file)) return { ok: true, data: { version: 1, servers: [] } };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { ok: false, error: "файл не разобран как { version, servers }: " + (error?.message || String(error)) };
  }
  if (!parsed || !Array.isArray(parsed.servers)) {
    return { ok: false, error: "файл не разобран как { version, servers }" };
  }
  if (!parsed.version) parsed.version = 1;
  return { ok: true, data: parsed };
}

function writeStore(file, data) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: "запись не удалась: " + (error?.message || String(error)) };
  }
}

/**
 * Вставить или обновить строку сервера. Чужие строки не трогаются, прочие поля
 * нашей строки (если их дописал пользователь) сохраняются.
 * @returns {{ok: boolean, action?: "added"|"updated"|"unchanged", file?: string, error?: string}}
 */
export function upsertManagedStoreEntry({ name, url, description = "", toolCallTimeoutMs } = {}) {
  if (!name || !url) return { ok: false, error: "нужны name и url" };
  const file = managerStorePath();
  const store = readStore(file);
  if (!store.ok) return { ok: false, file, error: store.error };
  const data = store.data;
  const entry = { transport: "streamable-http", url, enabled: true, name };
  if (description) entry.description = description;
  if (Number(toolCallTimeoutMs) > 0) entry.toolCallTimeoutMs = Number(toolCallTimeoutMs);
  const index = data.servers.findIndex((item) => item && item.name === name);
  const next = index >= 0 ? { ...data.servers[index], ...entry } : entry;
  if (index >= 0 && JSON.stringify(next) === JSON.stringify(data.servers[index])) {
    return { ok: true, action: "unchanged", file };
  }
  if (index >= 0) data.servers[index] = next;
  else data.servers.push(next);
  const written = writeStore(file, data);
  if (!written.ok) return { ok: false, file, error: written.error };
  return { ok: true, action: index >= 0 ? "updated" : "added", file };
}
