// Платформенный контекст 1С — супервизор внешнего MCP-сервера.
//
// Справку по API платформы отдаёт сторонний бинарник bsl-context-rs
// (vendor/bsl-context-rs, MIT): он читает синтакс-помощник выбранной версии
// платформы (shcntx_ru.hbk) и поднимает MCP по streamable-http на loopback.
// Плагин владеет жизненным циклом этого процесса: кладёт конфиг в
// $DSH_HOME/1c-platform-context, запускает его с путём к платформе из общих
// настроек, ждёт готовности индекса, отдаёт статус в UI и по /1cprops/*,
// а маршрут к серверу отдаёт MCP-менеджеру (ctx.mcpManager).
//
// Путь к платформе здесь тот же, что у выгрузки: значение из общих настроек.
// Пока оно пустое, сервер всё равно поднимается — инструменты отвечают отказом
// с подсказкой, и это ожидаемое состояние первой установки, а не ошибка.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Имя сервера в MCP-менеджере; инструменты агента видны как mcp__<имя>__<tool>. */
export const PLATFORM_CONTEXT_SERVER = "1c-platform-context";

/** Порт по умолчанию — тот же, что в примере конфига bsl-context-rs. */
export const PREFERRED_PORT = 8007;

/** Ключи верхнего уровня, которые плагин пишет сам: их значения берутся из настроек. */
const MANAGED_KEYS = [
  "host",
  "port",
  "platform_path",
  "log_dir",
  "log_level",
  "default_validation_level",
];

/** Границы блока, который плагин перезаписывает: всё вне его остаётся как есть. */
const MANAGED_BEGIN = "# >>> dsh-1c-project-properties: блок перезаписывается при каждом запуске";
const MANAGED_END = "# <<< конец блока dsh-1c-project-properties";

/** Комментарии прежнего формата: их заменяет новый блок, чтобы файл не пух. */
const LEGACY_COMMENTS = [
  "# Конфиг bsl-context-rs, который пишет dsh-1c-project-properties.",
  "# Файл перезаписывается при каждом запуске — правьте настройки плагина,",
  "# а не этот файл.",
];

/** Сколько ждём готовности индекса платформы (у нас на прогоне — секунды). */
const HEALTH_TIMEOUT_MS = 120_000;

/** Хвост stdout/stderr бинарника, который показываем в статусе. */
const LOG_TAIL_LINES = 40;

const VENDOR_EXE = fileURLToPath(
  new URL("../vendor/bsl-context-rs/bsl-context-rs.exe", import.meta.url)
);

const state = {
  child: null,
  pid: 0,
  port: 0,
  url: "",
  platformPath: "",
  symbolSources: [],
  sourcesSignature: "",
  configFile: "",
  startedAt: 0,
  health: null,
  indexing: null,
  error: "",
  logTail: [],
};

/** Путь к распространяемому бинарнику — для статуса и диагностики. */
export function platformContextExe() {
  return VENDOR_EXE;
}

function pushLog(chunk) {
  const text = String(chunk || "");
  if (!text) return;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    state.logTail.push(line.trim());
  }
  if (state.logTail.length > LOG_TAIL_LINES) {
    state.logTail.splice(0, state.logTail.length - LOG_TAIL_LINES);
  }
}

/** Каталог платформы, который понимает bsl-context-rs: сам каталог версии или его bin. */
export function platformDirFrom(raw) {
  const value = String(raw || "").trim();
  if (!value) return { error: "путь к платформе 1С не задан" };

  // Принимаем и файл (…\bin\1cv8.exe), и каталог версии, и каталог bin:
  // bsl-context-rs ищет shcntx_ru.hbk и в <path>, и в <path>/bin.
  let isDir = false;
  try {
    isDir = statSync(value).isDirectory();
  } catch {
    return { error: "путь к платформе не найден: " + value };
  }
  const candidates = isDir ? [value, join(value, "bin")] : [dirname(value)];
  for (const dir of candidates) {
    if (existsSync(join(dir, "shcntx_ru.hbk"))) return { dir };
  }
  return { error: "рядом нет shcntx_ru.hbk: " + candidates.join(" / ") };
}

/** Свободен ли порт на loopback; иначе берём любой свободный (0 → эфемерный). */
function pickPort(preferred) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", () => {
      const fallback = createServer();
      fallback.unref();
      fallback.once("error", () => resolve(0));
      fallback.listen(0, "127.0.0.1", () => {
        const port = fallback.address().port;
        fallback.close(() => resolve(port));
      });
    });
    probe.listen(preferred, "127.0.0.1", () => {
      probe.close(() => resolve(preferred));
    });
  });
}

function tomlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function tomlString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function trimEdges(lines) {
  const copy = lines.slice();
  while (copy.length && !copy[0].trim()) copy.shift();
  while (copy.length && !copy[copy.length - 1].trim()) copy.pop();
  return copy;
}

/**
 * Чужие ключи и секции из прежнего файла: их плагин не ведёт и не затирает.
 * Ключи и секции разделены: в TOML ключ после заголовка таблицы принадлежит ей,
 * поэтому место вставки каждого из них сборка выбирает сама.
 * @param {string} previous прежний текст config.toml
 */
export function foreignConfigParts(previous) {
  const head = [];
  const tail = [];
  let inSections = false;
  for (const line of String(previous || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith(MANAGED_BEGIN) || trimmed.startsWith(MANAGED_END)) continue;
    if (LEGACY_COMMENTS.includes(trimmed)) continue;
    if (trimmed.startsWith("[")) inSections = true;
    if (inSections) {
      tail.push(line);
      continue;
    }
    const key = /^([A-Za-z_][\w-]*)\s*=/.exec(trimmed);
    if (key && MANAGED_KEYS.includes(key[1])) continue;
    head.push(line);
  }
  return { head: trimEdges(head), tail: trimEdges(tail) };
}

/**
 * Текст конфига bsl-context-rs: наш блок и то, что человек дописал в файл сам.
 * @param {{ dir: string, platformPath: string, port: number, symbolSources?: { repo: string, kind?: string, root: string, dbPath?: string }[] }} options
 * @param {string} [previous] прежний текст файла
 */
export function buildPlatformContextConfig({ dir, platformPath, port, symbolSources = [] }, previous = "") {
  const { head, tail } = foreignConfigParts(previous);
  const lines = [
    MANAGED_BEGIN,
    'host = "127.0.0.1"',
    `port = ${port}`,
  ];
  if (platformPath) lines.push(`platform_path = ${tomlLiteral(platformPath)}`);
  lines.push(`log_dir = ${tomlLiteral(join(dir, "logs"))}`);
  lines.push('log_level = "info"');
  lines.push("default_validation_level = 1");
  if (head.length) lines.push("", ...head);
  for (const source of symbolSources) {
    // Без источника имён validate_module проверяет только платформу и молчит об этом.
    lines.push("", "[[symbol_sources]]");
    lines.push(`repo = ${tomlString(source.repo)}`);
    lines.push(`kind = "${source.kind || "lite"}"`);
    lines.push(`root = ${tomlLiteral(source.root)}`);
    if (source.dbPath) lines.push(`db_path = ${tomlLiteral(source.dbPath)}`);
  }
  if (tail.length) lines.push("", ...tail);
  lines.push(MANAGED_END, "");
  return lines.join("\n");
}

async function readHealth(port, timeoutMs = 3000) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** Ждём, пока сервер ответит на /health (и, если путь задан, соберёт индекс). */
async function waitForHealth(port, needsIndex, deadline) {
  let last = null;
  while (Date.now() < deadline) {
    if (state.child && state.child.exitCode !== null) return { health: last, exited: true };
    const health = await readHealth(port);
    if (health) {
      last = health;
      if (!needsIndex || health.index_loaded === true) return { health, exited: false };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { health: last, exited: false, timeout: true };
}

/** Разобрать ответ streamable-http: JSON или строка `data:` из SSE. */
function parseMcpReply(text) {
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    const payload = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
    if (!payload.startsWith("{")) continue;
    try {
      return JSON.parse(payload);
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Вызвать инструмент MCP-сервера по HTTP. Сервер stateless: хватает initialize,
 * уведомления и самого вызова, сессию держать не нужно.
 * @param {number} port порт сервера
 * @param {string} name имя инструмента
 * @param {Record<string, unknown>} args аргументы
 * @param {number} [timeoutMs] предел ожидания одного запроса
 */
async function callMcpTool(port, name, args, timeoutMs = 20_000) {
  const url = `http://127.0.0.1:${port}/mcp`;
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const post = async (body) => {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: response.status, json: parseMcpReply(await response.text()) };
  };
  await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "dsh-1c-project-properties" },
    },
  });
  await post({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  const reply = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
  const error = reply.json?.error;
  if (error) throw new Error(String(error.message || JSON.stringify(error)));
  return reply.json?.result ?? null;
}

/** Каталоги, в которых имён конфигурации не бывает: обход выгрузки их пропускает. */
const DUMP_SKIP_DIRS = new Set([".git", ".svn", ".dsh", ".tmp", "node_modules"]);

/** Предел обхода: выгрузка на 20 тысяч модулей укладывается с запасом. */
const DUMP_SCAN_LIMIT = 400_000;

/**
 * Время самого свежего файла выгрузки. Нужно, чтобы отличить «база имён отстала»
 * от «всё как было»: каталог меняет mtime не от правки содержимого, а разбор
 * выгрузки стоит секунды, и делать его на каждый запуск без нужды незачем.
 * @param {string} root корень выгрузки
 */
export function newestFileTime(root) {
  let newest = 0;
  let seen = 0;
  const stack = [root];
  while (stack.length > 0 && seen < DUMP_SCAN_LIMIT) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!DUMP_SKIP_DIRS.has(entry.name.toLowerCase())) stack.push(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      seen += 1;
      try {
        const time = statSync(join(dir, entry.name)).mtimeMs;
        if (time > newest) newest = time;
      } catch {
        continue;
      }
    }
  }
  return newest;
}

/**
 * База имён отстала от выгрузки: её надо пересобрать. Отдельной функцией, чтобы
 * правило проверялось тестом, а не наблюдением за логами.
 * @param {{ root?: string, dbPath?: string }} source
 */
export function symbolSourceStale({ root, dbPath }) {
  if (!dbPath || !existsSync(dbPath)) return true;
  if (!root) return true;
  return newestFileTime(root) > statSync(dbPath).mtimeMs;
}

/**
 * Собрать lite-индексы, которых ещё нет: без базы источник не даёт имён, и
 * validate_module проверяет только платформу. Сборка идёт в фоне — сервер
 * продолжает отвечать справкой, пока индекс строится.
 * @param {{ port: number, sources: { repo: string, root: string, dbPath?: string }[] }} options
 */
async function ensureSymbolIndexes({ port, sources }) {
  for (const source of sources) {
    if (!source.dbPath) continue;
    // База старше самого свежего файла выгрузки — имена в ней от прошлой версии
    // конфигурации: новый объект она назовёт несуществующим.
    if (!symbolSourceStale(source)) continue;
    const hasDb = existsSync(source.dbPath);
    state.indexing = { repo: source.repo, startedAt: Date.now(), error: "" };
    try {
      await callMcpTool(port, "rebuild_symbol_index", { repo: source.repo });
      pushLog(`[индекс] ${source.repo}: ${hasDb ? "пересобран" : "база имён собрана"}`);
    } catch (error) {
      state.indexing = { repo: source.repo, startedAt: state.indexing.startedAt, error: String(error?.message || error) };
      pushLog(`[индекс] ${source.repo}: не собрался — ${error?.message || error}`);
    } finally {
      state.indexing = state.indexing && state.indexing.repo === source.repo && !state.indexing.error ? null : state.indexing;
    }
  }
  const health = await readHealth(port, 5000);
  if (health) state.health = health;
}

function killChild() {
  const child = state.child;
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    // процесс мог уйти сам — цель достигнута
  }
}

/** Остановить сервер и забыть о нём. */
export function stopPlatformContext() {
  killChild();
  state.child = null;
  state.pid = 0;
  state.port = 0;
  state.url = "";
  state.health = null;
  state.startedAt = 0;
}

/**
 * Запустить сервер с указанным путём к платформе (пустой путь допустим).
 * Повторный вызов без изменений — no-op; путь или источники имён изменились — перезапуск.
 * @param {{ dataDir: string, platformPath?: string, port?: number, symbolSources?: { repo: string, kind?: string, root: string, dbPath?: string }[] }} options
 */
export async function startPlatformContext({ dataDir, platformPath, port, symbolSources }) {
  const wanted = String(platformPath || "").trim();
  const sources = Array.isArray(symbolSources) ? symbolSources : [];
  const signature = JSON.stringify(
    sources.map((source) => [source.repo, source.kind || "lite", source.root, source.dbPath || ""]),
  );
  if (
    state.child &&
    state.child.exitCode === null &&
    state.platformPath === wanted &&
    state.sourcesSignature === signature
  ) {
    return { ok: true, reused: true, ...platformContextStatus() };
  }
  if (state.child) stopPlatformContext();

  state.platformPath = wanted;
  state.symbolSources = sources;
  state.sourcesSignature = signature;
  state.error = "";

  if (!existsSync(VENDOR_EXE)) {
    state.error = "не найден бинарник платформенного контекста: " + VENDOR_EXE;
    return { ok: false, ...platformContextStatus() };
  }

  mkdirSync(dataDir, { recursive: true });
  const configFile = join(dataDir, "config.toml");
  const chosen = await pickPort(Number(port) > 0 ? Number(port) : PREFERRED_PORT);
  // Прежний текст читаем до записи: чужие секции (ручные [[symbol_sources]],
  // правки allowed_hosts) переживают перезапуск, а не пропадают молча.
  const previous = existsSync(configFile) ? readFileSync(configFile, "utf8") : "";
  writeFileSync(
    configFile,
    buildPlatformContextConfig({ dir: dataDir, platformPath: wanted, port: chosen, symbolSources: sources }, previous),
    "utf8",
  );
  state.configFile = configFile;

  const child = spawn(VENDOR_EXE, ["--config", configFile], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  state.child = child;
  state.pid = child.pid ?? 0;
  state.port = chosen;
  state.url = `http://127.0.0.1:${chosen}/mcp`;
  state.startedAt = Date.now();
  state.logTail = [];
  child.stdout?.on("data", pushLog);
  child.stderr?.on("data", pushLog);
  child.on("error", (error) => {
    state.error = error?.message || String(error);
  });
  child.on("exit", (code) => {
    if (state.child === child) {
      state.child = null;
      state.port = 0;
      state.url = "";
      if (code !== 0 && code !== null) state.error = `сервер завершился с кодом ${code}`;
    }
  });

  const { health, timeout, exited } = await waitForHealth(
    chosen,
    wanted !== "",
    Date.now() + HEALTH_TIMEOUT_MS
  );
  state.health = health;
  if (exited) state.error = state.error || "сервер завершился сразу после запуска";
  else if (!health) state.error = "сервер не ответил на /health";
  else if (timeout) state.error = "индекс платформы не собрался за отведённое время";
  // Базы имён у новых источников нет: собираем в фоне, готовность сервера не ждём.
  else if (sources.length) void ensureSymbolIndexes({ port: chosen, sources }).catch(() => {});

  return { ok: Boolean(health), ...platformContextStatus() };
}

/** Снимок состояния для роутов, UI и регистрации в MCP-менеджере. */
export function platformContextStatus() {
  const running = Boolean(state.child && state.child.exitCode === null);
  const health = state.health || null;
  return {
    server: PLATFORM_CONTEXT_SERVER,
    running,
    pid: state.pid,
    port: state.port,
    url: state.url,
    platformPath: state.platformPath,
    configFile: state.configFile,
    exe: VENDOR_EXE,
    startedAt: state.startedAt,
    version: health?.version || "",
    indexLoaded: health?.index_loaded === true,
    indexStats: health?.index_stats || null,
    // Источники имён: без них validate_module проверяет только платформу, и это
    // видно здесь, а не догадкой по «valid: true».
    symbolSources: state.symbolSources.slice(),
    symbolSourcesStatus: health?.symbol_sources_status || null,
    symbolsConfigured: state.symbolSources.length,
    indexing: state.indexing,
    error: state.error,
    logTail: state.logTail.slice(-LOG_TAIL_LINES),
  };
}

/** Перезапуск с новым путём (например, после смены общих настроек). */
export async function restartPlatformContext({ dataDir, platformPath, port }) {
  stopPlatformContext();
  return startPlatformContext({ dataDir, platformPath, port });
}
