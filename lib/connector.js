/**
 * lib/connector.js — ядро подключения Home Assistant для @sh4de/dsh-home-assistant.
 *
 * Режимы:
 *  - «строка профиля» (direct, SSH выключен): строка профиля
 *    `mcp-server-home-assistant` с плагином '@deepseek-ai/dsh-mcp-manager/server'
 *    через сервис ctx.configEditor (insert/editRow/remove/entries). Строка
 *    регистрирует сервер в ctx.mcpManager и видна во вкладке «Коннекторы»
 *    DSH Go. Своя хаб-запись при этом не держится (снимается).
 *  - «SSH» (ssh.enabled + host + remoteHost): запись servers.home-assistant в
 *    настройки dsh-mcp-hub (direct и/или ssh апстримы) через settings.mutate;
 *    свою строку профиля удаляем. SSH-туннели умеет только dsh-mcp-hub.
 *  - enabled=false / removeConnector: снимаем и строку, и хаб-запись (только
 *    свои).
 *
 * Статус: mcpManager.list() в обоих режимах + событие mcp-manager/status
 * (кэш в коннекторе, getState() синхронный).
 *
 * Токен никогда не попадает в конфиг/профиль/хаб/логи: в headers всегда —
 * Credential-шаблон `Bearer ${credential:<tokenKey>}`; если ключ ещё не
 * configured, mcp-client штатно ждёт credentials (waiting-credentials).
 */

const SERVER_NAME = 'home-assistant';
const CREDENTIAL_KEY = 'HA_MCP_TOKEN';
const MCP_PATH = '/api/mcp';
const NO_SETTINGS_RE = /No configurable plugin entry|has no volatile fields/i;
/** Id и плагин строки профиля MCP-сервера (вкладка «Коннекторы» фильтрует по name). */
export const ROW_ID = 'mcp-server-home-assistant';
export const ROW_PLUGIN = '@deepseek-ai/dsh-mcp-manager/server';

/** Credential-шаблон для Authorization (разрешает dsh-mcp-client). */
export function bearerTemplate(credentialKey) {
  const key = typeof credentialKey === 'string' && credentialKey.length > 0 ? credentialKey : CREDENTIAL_KEY;
  return `Bearer \${credential:${key}}`;
}

/** Шаблон по умолчанию (для совместимости экспортов и тестов). */
export const BEARER_TEMPLATE = bearerTemplate(CREDENTIAL_KEY);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Целое число 1..65535, иначе undefined. */
function validPort(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 65535 ? number : undefined;
}

/** Значение volatile-поля: обычное значение или ref с .get(). */
export function readValue(ref) {
  if (ref !== null && typeof ref === 'object' && typeof ref.get === 'function') {
    try {
      return ref.get();
    } catch {
      return undefined;
    }
  }
  return ref === undefined ? '' : ref;
}

/** Нормализация ssh-секции конфига (всё необязательное, пустое — нет). */
export function normalizeSsh(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const host = typeof source.host === 'string' ? source.host.trim() : '';
  const user = typeof source.user === 'string' ? source.user.trim() : '';
  const identityFile = typeof source.identityFile === 'string' ? source.identityFile.trim() : '';
  const remoteHost = typeof source.remoteHost === 'string' ? source.remoteHost.trim() : '';
  return {
    enabled: source.enabled === true,
    host,
    user: user || undefined,
    port: validPort(source.port),
    identityFile: identityFile || undefined,
    remoteHost,
    remotePort: validPort(source.remotePort),
  };
}

/** Полные параметры подключения из конфига (после readValue всех volatile-полей). */
export function normalizeSettings(configRaw) {
  const root = isPlainObject(configRaw) ? configRaw : {};
  const url = typeof root.url === 'string' ? root.url.trim() : '';
  const ssh = normalizeSsh(root.ssh);
  return {
    enabled: root.enabled !== false,
    url: url || undefined,
    ssh,
    toolLoading: root.toolLoading === 'eager' ? 'eager' : 'on-demand',
    tokenKey: typeof root.tokenKey === 'string' && root.tokenKey.trim().length > 0
      ? root.tokenKey.trim()
      : CREDENTIAL_KEY,
    hubId: typeof root.hubId === 'string' && root.hubId.trim().length > 0 ? root.hubId.trim() : 'mcp-hub',
  };
}

/**
 * Config строки профиля `mcp-server-home-assistant` (плагин server-row;
 * поле enabled в строке запрещено — выключение это удаление строки).
 */
export function buildRowConfig(settings) {
  return {
    serverName: SERVER_NAME,
    transport: 'streamable-http',
    url: settings.url,
    headers: { Authorization: bearerTemplate(settings.tokenKey) },
    toolLoading: settings.toolLoading,
  };
}

/**
 * Запись сервера для dsh-mcp-hub (entry без upstreams недопустима).
 * headers с Credential-шаблоном пишутся всегда: без настроенного ключа
 * mcp-client штатно ждёт credentials (waiting-credentials), а не падает.
 */
export function buildHubEntry(settings) {
  const upstreams = [];
  if (settings.url) {
    upstreams.push({ name: 'direct', type: 'direct', url: settings.url });
  }
  const { ssh } = settings;
  if (ssh.enabled && ssh.host && ssh.remoteHost) {
    upstreams.push({
      name: 'via-ssh',
      type: 'ssh',
      ssh: {
        host: ssh.host,
        ...(ssh.user ? { user: ssh.user } : {}),
        ...(ssh.port ? { port: ssh.port } : {}),
        ...(ssh.identityFile ? { identityFile: ssh.identityFile } : {}),
      },
      remoteHost: ssh.remoteHost,
      remotePort: ssh.remotePort ?? 8123,
      path: MCP_PATH,
    });
  }
  const mcp = {
    ...(upstreams.length > 1 ? { path: MCP_PATH } : {}),
    headers: { Authorization: bearerTemplate(settings.tokenKey) },
    toolLoading: settings.toolLoading,
  };
  return { upstreams, mcp };
}

/** Запись для fallback-регистрации в mcpManager (нет configEditor; SSH не поддерживается). */
export function buildDirectEntry(settings) {
  return {
    transport: 'streamable-http',
    url: settings.url,
    headers: { Authorization: bearerTemplate(settings.tokenKey) },
    toolLoading: settings.toolLoading,
  };
}

/** Привести статус из mcpManager (list/event) к строке: строка или {state}. */
function statusToString(status) {
  if (status === null || status === undefined) return null;
  if (typeof status === 'string') return status;
  if (isPlainObject(status)) {
    if (typeof status.state === 'string') return status.state;
    if (typeof status.status === 'string') return status.status;
  }
  return String(status);
}

function tryGet(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Создать коннектор Home Assistant.
 *
 * @param ctx контекст Cordis (или совместимый стаб)
 * @param options.getConfig () => объект конфига (volatile-поля как ref или значения)
 * @param options.log логгер { info, warn }
 * @returns API: { reconcile(), getState(), dispose(), applyStatus(), actions }
 */
export function createConnector(ctx, options = {}) {
  const log = {
    info: (message) => {
      try {
        if (options.log && typeof options.log.info === 'function') options.log.info(message);
      } catch {
        // ignore
      }
    },
    warn: (message) => {
      try {
        if (options.log && typeof options.log.warn === 'function') options.log.warn(message);
      } catch {
        // ignore
      }
    },
  };
  const getConfig = options.getConfig;

  let disposed = false;
  /** Disposer fallback-регистрации в mcpManager (нет configEditor). */
  let directDispose = null;
  /** Менеджер fallback-регистрации (смена сервиса → перерегистрация). */
  let directManager = null;
  /** Последний signature fallback-регистрации. */
  let lastDirectSignature = null;
  /** Строка профиля создана/обновлена этим коннектором. */
  let rowOwned = false;
  /** Последний signature строки профиля (guard от циклов с loader/configEditor). */
  let lastRowSignature = null;
  /** Мы создавали запись в хабе? (информация для панели). */
  let createdByHub = false;
  /** Наша запись в хабе уже снята (guard: повторный unset не пишем). */
  let hubCleared = false;
  /** Последний signature записи хаба (guard от циклов mutate). */
  let lastHubSignature = null;
  /** Последний режим: 'row' | 'hub' | 'none' | 'ssh-needs-hub'. */
  let mode = 'none';
  /** Статус записи в хаб settings (null — ещё не писали). */
  let hubStatus = null;
  /** Последнее warning-сообщение для панели. */
  let warning = null;
  /** Синхронный кэш «токен configured» (обновляется в reconcile). */
  let tokenConfiguredCache = false;
  /** Синхронный кэш статуса коннектора из mcpManager (обновляется в reconcile и по mcp-manager/status). */
  let connectorStatusCache = null;

  const readConfig = () => {
    const raw = typeof getConfig === 'function' ? getConfig() : undefined;
    const source = isPlainObject(raw) ? raw : {};
    // volatile-поля могут приходить как ref'ы (.get()) — читаем их здесь,
    // чтобы Коннектор работал и с сырым config-объектом Cordis.
    const resolved = {};
    for (const key of ['enabled', 'url', 'ssh', 'toolLoading', 'tokenKey', 'hubId']) {
      resolved[key] = readValue(source[key]);
    }
    return resolved;
  };
  const settingsOf = () => normalizeSettings(readConfig());

  const hubNamespace = () => settingsOf().hubId;

  /** Обновить кэш tokenConfigured из credentials.describe (асинхронно, молча). */
  const refreshTokenCache = async () => {
    const credentials = tryGet(ctx, 'credentials');
    if (!credentials || typeof credentials.describe !== 'function') {
      tokenConfiguredCache = false;
      return;
    }
    try {
      const info = await credentials.describe(settingsOf().tokenKey);
      tokenConfiguredCache = Boolean(info?.configured);
    } catch {
      tokenConfiguredCache = false;
    }
  };

  /** Обновить кэш статуса из mcpManager.list() (оба режима; асинхронно, молча). */
  const refreshStatusCache = async (manager) => {
    const source = manager ?? tryGet(ctx, 'mcpManager');
    if (!source || typeof source.list !== 'function') {
      connectorStatusCache = null;
      return;
    }
    try {
      const list = source.list();
      const found = Array.isArray(list)
        ? list.find((item) => isPlainObject(item) && item.name === SERVER_NAME)
        : undefined;
      connectorStatusCache = found ? statusToString(found.status) : null;
    } catch {
      connectorStatusCache = null;
    }
  };

  const setMode = (next, nextWarning) => {
    mode = next;
    warning = nextWarning ?? null;
  };

  // ---------- строка профиля (configEditor) ----------

  const findRow = (editor) => {
    try {
      const entries = editor.entries();
      if (!Array.isArray(entries)) return undefined;
      return entries.find((entry) => isPlainObject(entry) && entry.options?.id === ROW_ID);
    } catch {
      return undefined;
    }
  };

  /** Создать/обновить строку профиля mcp-server-home-assistant (signature guard). */
  const syncRow = async (editor, settings) => {
    const config = buildRowConfig(settings);
    const signature = JSON.stringify(config);
    if (rowOwned && signature === lastRowSignature) return;
    const entry = findRow(editor);
    if (!entry) {
      try {
        await editor.insert({ id: ROW_ID, name: ROW_PLUGIN, config });
        rowOwned = true;
        lastRowSignature = signature;
      } catch (error) {
        const message = errorMessage(error);
        if (!/already exists/i.test(message)) {
          log.warn(`home-assistant: profile row insert failed: ${message}`);
        }
      }
      return;
    }
    try {
      await editor.editRow(entry, () => config);
      rowOwned = true;
      lastRowSignature = signature;
    } catch (error) {
      log.warn(`home-assistant: profile row edit failed: ${errorMessage(error)}`);
    }
  };

  /** Удалить строку профиля mcp-server-home-assistant (только её; чужие id не трогаем). */
  const removeRow = async () => {
    lastRowSignature = null;
    const editor = tryGet(ctx, 'configEditor');
    if (!editor || typeof editor.remove !== 'function') return;
    const entry = findRow(editor);
    if (!entry) {
      rowOwned = false;
      return;
    }
    try {
      await editor.remove(entry);
    } catch (error) {
      const message = errorMessage(error);
      // «строка уже удалена» / «не доступна» — нормальное состояние.
      if (!/not a row|no longer available|already|not found/i.test(message)) {
        log.warn(`home-assistant: profile row remove failed: ${message}`);
      }
    }
    rowOwned = false;
  };

  // ---------- запись в настройки dsh-mcp-hub (SSH-режим) ----------

  const writeHub = async (settings) => {
    const entry = buildHubEntry(settings);
    if (entry.upstreams.length === 0) {
      createdByHub = false;
      lastHubSignature = null;
      return;
    }
    const settingsService = tryGet(ctx, 'settings');
    if (!settingsService || typeof settingsService.mutate !== 'function') {
      hubStatus = 'unavailable';
      return;
    }
    const namespace = settings.hubId;
    const signature = JSON.stringify({ namespace, entry });
    // Повторный mutate без изменений не пишем: loader/volatile-update на наш
    // же mutate может зациклиться.
    if (createdByHub && signature === lastHubSignature) return;
    try {
      await settingsService.mutate(namespace, [{ op: 'set', path: ['servers', SERVER_NAME], value: entry }]);
      createdByHub = true;
      hubCleared = false;
      lastHubSignature = signature;
      hubStatus = 'ok';
    } catch (error) {
      const message = errorMessage(error);
      if (NO_SETTINGS_RE.test(message)) {
        hubStatus = 'unavailable';
      } else {
        hubStatus = `error: ${message}`;
        log.warn(`home-assistant: hub settings update failed: ${message}`);
      }
    }
  };

  /**
   * Снять запись servers.home-assistant из настроек хаба — независимо от
   * createdByHub: имя сервера home-assistant принадлежит этому плагину, а
   * старая запись (от прежней версии плагина) иначе остаётся навсегда и даёт
   * коллизию имён с строкой профиля. Чужие имена (например, 'HA') не трогает.
   */
  const unsetHub = async () => {
    lastHubSignature = null;
    if (hubCleared) return;
    const settingsService = tryGet(ctx, 'settings');
    if (!settingsService || typeof settingsService.mutate !== 'function') return;
    try {
      await settingsService.mutate(hubNamespace(), [{ op: 'unset', path: ['servers', SERVER_NAME] }]);
      createdByHub = false;
      hubCleared = true;
      hubStatus = null;
    } catch (error) {
      const message = errorMessage(error);
      if (!NO_SETTINGS_RE.test(message)) {
        log.warn(`home-assistant: hub settings unset failed: ${message}`);
      }
    }
  };

  // ---------- fallback: прямая регистрация в mcpManager ----------

  const disposeDirect = () => {
    if (!directDispose) return;
    const dispose = directDispose;
    directDispose = null;
    directManager = null;
    lastDirectSignature = null;
    try {
      dispose();
    } catch (error) {
      log.warn(`home-assistant: direct dispose failed: ${errorMessage(error)}`);
    }
  };

  const syncDirect = async (manager, settings) => {
    if (directDispose && directManager !== manager) disposeDirect();
    const entry = buildDirectEntry(settings);
    const signature = JSON.stringify(entry);
    if (directDispose && signature === lastDirectSignature) return;
    disposeDirect();
    try {
      directDispose = manager.register(SERVER_NAME, entry);
      directManager = manager;
      lastDirectSignature = signature;
    } catch (error) {
      const message = errorMessage(error);
      log.warn(`home-assistant: mcpManager.register failed: ${message}`);
    }
  };

  /** Приватный reconcile: один проход без сериализации. */
  const reconcileOnce = async () => {
    if (disposed) return;
    const settings = settingsOf();
    await refreshTokenCache();
    const { ssh } = settings;
    const sshUsable = ssh.enabled && Boolean(ssh.host) && Boolean(ssh.remoteHost);
    const manager = tryGet(ctx, 'mcpManager');

    if (!settings.enabled || (!settings.url && !sshUsable)) {
      await unsetHub();
      await removeRow();
      disposeDirect();
      await refreshStatusCache(manager);
      setMode('none', null);
      return;
    }

    if (sshUsable) {
      // SSH-режим: туннели умеет только dsh-mcp-hub — запись в его настройки,
      // свою строку профиля удаляем (строка и хаб-запись collide по имени).
      await removeRow();
      disposeDirect();
      await writeHub(settings);
      setMode('hub', 'ssh-in-hub');
      await refreshStatusCache(manager);
      return;
    }

    // direct-режим: строка профиля (видна во вкладке «Коннекторы»).
    const editor = tryGet(ctx, 'configEditor');
    if (editor && typeof editor.insert === 'function' && typeof editor.remove === 'function') {
      await unsetHub();
      disposeDirect();
      await syncRow(editor, settings);
      setMode('row', null);
      await refreshStatusCache(manager);
      return;
    }

    if (manager && typeof manager.register === 'function') {
      // Fallback без configEditor: прямая регистрация (Connectors её не увидит).
      await unsetHub();
      await syncDirect(manager, settings);
      setMode('row', 'no-editor');
      log.warn('home-assistant: configEditor is not available; registered directly in mcpManager (Connectors tab will not show it)');
      await refreshStatusCache(manager);
      return;
    }

    // Ни строки-редактора, ни менеджера: подождём late-появления сервиса.
    await unsetHub();
    await removeRow();
    disposeDirect();
    await refreshStatusCache(null);
    setMode('none', 'no-manager');
  };

  let reconcilePromise = null;
  /** Пропущенные во время прохода запросы reconcile (изменения при проходе). */
  let reconcileAgain = false;
  const reconcile = () => {
    if (disposed) return Promise.resolve();
    if (reconcilePromise) {
      reconcileAgain = true;
      return reconcilePromise;
    }
    const run = async () => {
      try {
        do {
          reconcileAgain = false;
          await reconcileOnce();
        } while (reconcileAgain && !disposed);
      } catch (error) {
        log.warn(`home-assistant: reconcile failed: ${errorMessage(error)}`);
      } finally {
        reconcilePromise = null;
      }
    };
    reconcilePromise = run();
    return reconcilePromise;
  };

  /** Синхронный снимок состояния для панели (кэши токена/статуса). */
  const getState = () => ({
    serverName: SERVER_NAME,
    credentialKey: settingsOf().tokenKey,
    mode,
    warning,
    settings: settingsOf(),
    hubNamespace: hubNamespace(),
    hubStatus,
    rowId: ROW_ID,
    rowOwned,
    tokenConfigured: tokenConfiguredCache,
    connectorStatus: connectorStatusCache,
    directRegistered: Boolean(directDispose),
    createdByHub,
  });

  /** Событие mcp-manager/status: обновить кэш статуса (слушатель не падает). */
  const applyStatus = (name, status) => {
    if (disposed) return;
    if (name !== SERVER_NAME) return;
    connectorStatusCache = statusToString(status);
  };

  /** Действия панели: всё возвращает { ok, reason? } без ожидания reconcile. */
  const actions = {
    /** Сохранить поле своего конфига (settings.mutate в свой ns). */
    async saveOwn(ops) {
      const settingsService = tryGet(ctx, 'settings');
      if (!settingsService || typeof settingsService.mutate !== 'function') {
        return { ok: false, reason: 'unavailable' };
      }
      let namespace = 'home-assistant';
      try {
        const id = ctx?.fiber?.entry?.options?.id;
        if (typeof id === 'string' && id.length > 0) namespace = id;
      } catch {
        // ignore
      }
      try {
        await settingsService.mutate(namespace, ops);
        return { ok: true };
      } catch (error) {
        const message = errorMessage(error);
        if (NO_SETTINGS_RE.test(message)) return { ok: false, reason: 'unavailable' };
        return { ok: false, reason: message };
      }
    },
    /** Установить токен в credentials; после успеха — reconcile. */
    async setToken(value) {
      const credentials = tryGet(ctx, 'credentials');
      if (!credentials || typeof credentials.set !== 'function') {
        return { ok: false, reason: 'unavailable' };
      }
      try {
        await credentials.set(settingsOf().tokenKey, value);
        void reconcile();
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: errorMessage(error) };
      }
    },
    /** Удалить токен; после успеха — reconcile. */
    async unsetToken() {
      const credentials = tryGet(ctx, 'credentials');
      if (!credentials || typeof credentials.unset !== 'function') {
        return { ok: false, reason: 'unavailable' };
      }
      try {
        await credentials.unset(settingsOf().tokenKey);
        void reconcile();
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: errorMessage(error) };
      }
    },
    /** Отключить плагин (enabled=false); reconcile снимет строку и хаб-запись. */
    async disable() {
      return actions.saveOwn([{ op: 'set', path: ['enabled'], value: false }]);
    },
    /** Включить. */
    async enable() {
      return actions.saveOwn([{ op: 'set', path: ['enabled'], value: true }]);
    },
    /** Удалить коннектор: строка + хаб-запись + enabled=false. */
    async removeConnector() {
      await removeRow();
      await unsetHub();
      disposeDirect();
      return actions.saveOwn([{ op: 'set', path: ['enabled'], value: false }]);
    },
    /** Перепроверить. */
    recheck() {
      void reconcile();
      return { ok: true };
    },
  };

  /**
   * Выгрузка плагина: снимаем fallback-регистрацию и НАШУ хаб-запись.
   * Строку профиля НЕ удаляем: это постоянная настройка пользователя,
   * её снимает только «Отключить»/«Удалить коннектор».
   */
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    disposeDirect();
    await unsetHub();
  };

  return { reconcile, getState, dispose, applyStatus, actions };
}