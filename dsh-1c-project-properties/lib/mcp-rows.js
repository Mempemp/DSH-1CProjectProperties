// Строки MCP-серверов плагина в профиле DSH 0.3.
//
// Нативный менеджер (@deepseek-ai/dsh-mcp-manager) хранит серверы строками
// профиля `@deepseek-ai/dsh-mcp-manager/server` в cordis.patch.yml — только их
// показывает и редактирует вкладка «Коннекторы». Плагин создаёт и обновляет
// свои строки через штатный ConfigEditor, а не через старый mcp.json.
export const NATIVE_MCP_SERVER_ROW = "@deepseek-ai/dsh-mcp-manager/server";

const EDITABLE_KEYS = [
  "transport",
  "command",
  "args",
  "env",
  "cwd",
  "url",
  "headers",
  "startupTimeoutMs",
  "toolCallTimeoutMs",
  "closeTimeoutMs",
  "toolLoading",
];

const state = { editor: null, tail: Promise.resolve(), errors: new Map() };

export function setMcpRowEditor(editor) {
  state.editor = editor ?? null;
}

export function mcpRowEditorAvailable() {
  return state.editor !== null;
}

export function mcpRowError(name) {
  return state.errors.get(name) ?? "";
}

function configOf(entry) {
  const raw = entry?.options?.config;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
}

function rowsOf(editor) {
  try {
    if (typeof editor.configuration === "function") {
      return editor.configuration().map((item) => ({ entry: item.entry, inserted: item.inserted === true }));
    }
    if (typeof editor.entries === "function") return editor.entries().map((entry) => ({ entry, inserted: true }));
  } catch {
    // редактор недоступен — строк нет
  }
  return [];
}

function findRow(editor, name) {
  return rowsOf(editor).find(({ entry }) => entry?.options?.name === NATIVE_MCP_SERVER_ROW && configOf(entry)?.serverName === name) ?? null;
}

function pickFields(source) {
  const out = {};
  if (!source || typeof source !== "object") return out;
  for (const key of EDITABLE_KEYS) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function rowMatches(entry, desired) {
  const current = configOf(entry) ?? {};
  if (current.serverName !== desired.serverName) return false;
  for (const [key, value] of Object.entries(pickFields(desired))) {
    if (!sameValue(current[key], value)) return false;
  }
  return true;
}

function uniqueRowId(editor, base) {
  const used = new Set(rowsOf(editor).map(({ entry }) => entry?.options?.id).filter((id) => typeof id === "string"));
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "server";
}

function serialize(job) {
  const next = state.tail.then(job, job);
  state.tail = next.then(() => {}, () => {});
  return next;
}

/**
 * Создать или обновить строку сервера в профиле. Выключенную человеком строку
 * (disabled у записи) не включаем — правим только конфигурацию.
 * @param {string} name
 * @param {object} entry поля MCP-сервера (transport, url/command, args, env, ...)
 * @returns {Promise<{ok: boolean, action: string, id?: string, error?: string}>}
 */
export function ensureServerRow(name, entry) {
  const desired = { serverName: name, ...pickFields(entry) };
  return serialize(async () => {
    const editor = state.editor;
    if (editor === null) {
      const error = "редактор конфигурации профиля недоступен";
      state.errors.set(name, error);
      return { ok: false, action: "unavailable", error };
    }
    try {
      const existing = findRow(editor, name);
      if (existing !== null) {
        if (rowMatches(existing.entry, desired)) {
          state.errors.delete(name);
          return { ok: true, action: "unchanged" };
        }
        await editor.editRow(existing.entry, (current) => ({
          ...pickFields(current),
          ...pickFields(desired),
          serverName: name,
        }));
        state.errors.delete(name);
        return { ok: true, action: "updated", id: existing.entry.options.id };
      }
      const id = uniqueRowId(editor, `mcp-server-${slug(name)}`);
      await editor.insert({ id, name: NATIVE_MCP_SERVER_ROW, config: desired });
      state.errors.delete(name);
      return { ok: true, action: "added", id };
    } catch (error) {
      const message = String(error?.message ?? error);
      state.errors.set(name, message);
      return { ok: false, action: "error", error: message };
    }
  });
}

/**
 * Удалить строку сервера, добавленную этим профилем. Унаследованную строку
 * пакета не трогаем.
 * @param {string} name
 */
export function removeServerRow(name) {
  return serialize(async () => {
    const editor = state.editor;
    if (editor === null) return { ok: false, action: "unavailable", error: "редактор конфигурации профиля недоступен" };
    try {
      const found = findRow(editor, name);
      if (found === null) return { ok: true, action: "absent" };
      if (!found.inserted) return { ok: true, action: "inherited" };
      await editor.remove(found.entry);
      state.errors.delete(name);
      return { ok: true, action: "removed" };
    } catch (error) {
      const message = String(error?.message ?? error);
      state.errors.set(name, message);
      return { ok: false, action: "error", error: message };
    }
  });
}

/** Строки серверов профиля для визарда и карточек (без старого mcp.json). */
export function listServerRows() {
  const editor = state.editor;
  if (editor === null) return [];
  return rowsOf(editor)
    .filter(({ entry }) => entry?.options?.name === NATIVE_MCP_SERVER_ROW)
    .map(({ entry }) => {
      const config = configOf(entry) ?? {};
      return {
        name: typeof config.serverName === "string" ? config.serverName : entry.options.id,
        enabled: !entry.disabled,
        transport: config.transport,
        url: config.url,
        command: config.command,
      };
    })
    .filter((row) => typeof row.name === "string" && row.name.trim() !== "");
}
