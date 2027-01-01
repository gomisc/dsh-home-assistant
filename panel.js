/**
 * Нативная панель DSH Go для @sh4de/dsh-home-assistant.
 *
 * Хелперы prompt-форм (isPromptSubmission/submittedValues, паттерн
 * регистрации через ctx.inject(['dshGo'])) форкнуты из @sh4de/dsh-mcp-hub/panel.js.
 *
 * Регистрируется через ctx.inject(['dshGo']) — на обычном Host без DSH Go
 * плагин работает как раньше. Панель показывает статус коннектора, режим
 * (хаб/direct/недоступно), URL и SSH-параметры без секретов, наличие токена,
 * и даёт prompt-формы: URL, SSH-хост, SSH-цель, токен, действия
 * «Подключить/Отключить», «Удалить коннектор», «Перепроверить».
 * Токен в view/data не попадает — только «задан/не задан».
 */

const PANEL_ID = 'home-assistant';
const DATA_INTERVAL_MS = 1500;

const TEXTS = {
  ru: {
    title: 'Home Assistant',
    summaryNoUrl: 'URL не задан — откройте настройки',
    enabled: 'включено',
    disabled: 'отключено',
    modeHub: 'через MCP-хаб',
    modeHubSsh: 'через MCP-хаб (SSH)',
    modeRow: 'строка профиля (Connectors)',
    modeNone: 'не подключено',
    statusConnected: 'Подключено',
    statusConnecting: 'Подключение…',
    statusFailed: 'Ошибка подключения',
    statusDisabled: 'Отключено',
    modeSshNeedsHub: 'SSH требует dsh-mcp-hub',
    statusLabel: 'Статус',
    tokenLabel: 'Токен',
    tokenSet: 'задан',
    tokenMissing: 'не задан',
    urlLabel: 'URL',
    sshLabel: 'SSH',
    calloutNoToken: 'Токен не задан: создайте long-lived access token в Home Assistant и сохраните его в панели.',
    calloutHubError: 'Не удалось записать коннектор в настройки MCP-хаба',
    calloutNoEditor: 'Сервис configEditor недоступен: сервер зарегистрирован напрямую, вкладка «Коннекторы» его не покажет.',
    calloutNoUrl: 'URL не задан: укажите http://<ha>:8123/api/mcp.',
    calloutNoSettings: 'Настройки недоступны: плагин не может сохранить конфигурацию.',
    calloutSshNeedsHub: 'SSH-апстрим требует dsh-mcp-hub: без хаба используется только прямой URL.',
    configureUrl: 'Настроить URL',
    configureSshHost: 'Настроить SSH-хост',
    configureSshTarget: 'Настроить SSH-цель',
    setToken: 'Токен',
    removeToken: 'Удалить токен',
    connect: 'Подключить',
    disconnect: 'Отключить',
    removeConnector: 'Удалить коннектор',
    recheck: 'Перепроверить',
    urlTitle: 'URL Home Assistant',
    urlHelp: 'HA MCP URL: обычно порт 80; если HA на 8123 — укажи :8123',
    urlPlaceholder: 'http://<ha>/api/mcp',
    sshHostTitle: 'SSH-хост',
    sshHostHelp: 'Прыжковый хост для SSH-туннеля (нужен dsh-mcp-hub)',
    sshTargetTitle: 'SSH-цель',
    sshTargetHelp: 'Что пробрасывать через SSH-хост',
    tokenTitle: 'Токен Home Assistant',
    tokenHelp: 'Long-lived access token; хранится в credentials, не в конфиге',
    sshEnabledLabel: 'Включить SSH',
    fieldUrl: 'URL',
    fieldSshHost: 'user@host или alias',
    fieldSshPort: 'Порт SSH',
    fieldIdentity: 'IdentityFile',
    fieldRemoteHost: 'Remote host',
    fieldRemotePort: 'Порт HA',
    fieldToken: 'Токен',
    currentLabel: 'Сейчас',
    save: 'Сохранить',
    saved: 'Сохранено',
    cancelled: 'Отменено',
    noSettings: 'Настройки недоступны',
    saveFailed: 'Не удалось сохранить',
    tokenEmpty: 'Токен пуст',
    tokenSaved: 'Токен сохранён',
    tokenRemoved: 'Токен удалён',
    tokenFailed: 'Не удалось обновить токен',
    disabledToast: 'Коннектор отключён',
    enabledToast: 'Коннектор включён',
    removedToast: 'Коннектор удалён',
    recheckToast: 'Перепроверяю подключение',
    invalidUrl: 'Некорректный URL',
    savedNoResponse: 'Сохранено, но HA не отвечает по адресу',
    nothingToRemove: 'Коннектор не настроен',
    hint: 'Токен хранится отдельно (credentials) и никогда не попадает в конфиг или логи.',
  },
  en: {
    title: 'Home Assistant',
    summaryNoUrl: 'No URL configured — open the setup',
    enabled: 'enabled',
    disabled: 'disabled',
    modeHub: 'via MCP hub',
    modeHubSsh: 'via MCP hub (SSH)',
    modeRow: 'profile row (Connectors)',
    modeNone: 'not connected',
    statusConnected: 'Connected',
    statusConnecting: 'Connecting…',
    statusFailed: 'Connection failed',
    statusDisabled: 'Disabled',
    modeSshNeedsHub: 'SSH requires dsh-mcp-hub',
    statusLabel: 'Status',
    tokenLabel: 'Token',
    tokenSet: 'set',
    tokenMissing: 'not set',
    urlLabel: 'URL',
    sshLabel: 'SSH',
    calloutNoToken: 'Token is not set: create a long-lived access token in Home Assistant and save it in this panel.',
    calloutHubError: 'Failed to write the connector into the MCP hub settings',
    calloutNoEditor: 'configEditor is unavailable: the server is registered directly; the Connectors tab will not show it.',
    calloutNoUrl: 'URL is not set: provide http://<ha>:8123/api/mcp.',
    calloutNoSettings: 'Settings unavailable: the plugin cannot save its configuration.',
    calloutSshNeedsHub: 'The SSH upstream requires dsh-mcp-hub; without the hub only the direct URL is used.',
    configureUrl: 'Configure URL',
    configureSshHost: 'Configure SSH host',
    configureSshTarget: 'Configure SSH target',
    setToken: 'Token',
    removeToken: 'Remove token',
    connect: 'Connect',
    disconnect: 'Disconnect',
    removeConnector: 'Remove connector',
    recheck: 'Recheck',
    urlTitle: 'Home Assistant URL',
    urlHelp: 'HA MCP URL: usually port 80; if HA runs on 8123 — add :8123',
    urlPlaceholder: 'http://<ha>/api/mcp',
    sshHostTitle: 'SSH host',
    sshHostHelp: 'Jump host for the SSH tunnel (requires dsh-mcp-hub)',
    sshTargetTitle: 'SSH target',
    sshTargetHelp: 'What to reach through the SSH host',
    tokenTitle: 'Home Assistant token',
    tokenHelp: 'Long-lived access token; stored in credentials, never in config',
    sshEnabledLabel: 'Enable SSH',
    fieldUrl: 'URL',
    fieldSshHost: 'user@host or alias',
    fieldSshPort: 'SSH port',
    fieldIdentity: 'Identity file',
    fieldRemoteHost: 'Remote host',
    fieldRemotePort: 'HA port',
    fieldToken: 'Token',
    currentLabel: 'Current',
    save: 'Save',
    saved: 'Saved',
    cancelled: 'Cancelled',
    noSettings: 'Settings unavailable',
    saveFailed: 'Save failed',
    tokenEmpty: 'Token is empty',
    tokenSaved: 'Token saved',
    tokenRemoved: 'Token removed',
    tokenFailed: 'Token update failed',
    disabledToast: 'Connector disabled',
    enabledToast: 'Connector enabled',
    removedToast: 'Connector removed',
    recheckToast: 'Rechecking the connection',
    invalidUrl: 'Invalid URL',
    savedNoResponse: 'Saved, but HA does not respond there',
    nothingToRemove: 'Connector is not configured',
    hint: 'The token is stored separately (credentials) and never enters the config or logs.',
  },
  zh: {
    title: 'Home Assistant',
    summaryNoUrl: '未设置 URL — 打开设置',
    enabled: '已启用',
    disabled: '已停用',
    modeHub: '通过 MCP 集线器',
    modeHubSsh: '通过 MCP 集线器（SSH）',
    modeRow: '配置文件行（Connectors）',
    modeNone: '未连接',
    statusConnected: '已连接',
    statusConnecting: '连接中…',
    statusFailed: '连接失败',
    statusDisabled: '已停用',
    modeSshNeedsHub: 'SSH 需要 dsh-mcp-hub',
    statusLabel: '状态',
    tokenLabel: '令牌',
    tokenSet: '已设置',
    tokenMissing: '未设置',
    urlLabel: 'URL',
    sshLabel: 'SSH',
    calloutNoToken: '未设置令牌：请在 Home Assistant 创建长期访问令牌并在此面板保存。',
    calloutHubError: '无法将连接器写入 MCP 集线器设置',
    calloutNoEditor: 'configEditor 不可用：服务器已直接注册，Connectors 页不会显示。',
    calloutNoUrl: '未设置 URL：请填写 http://<ha>:8123/api/mcp。',
    calloutNoSettings: '设置不可用：插件无法保存配置。',
    calloutSshNeedsHub: 'SSH 上游需要 dsh-mcp-hub；没有集线器时仅使用直连 URL。',
    configureUrl: '设置 URL',
    configureSshHost: '设置 SSH 主机',
    configureSshTarget: '设置 SSH 目标',
    setToken: '令牌',
    removeToken: '删除令牌',
    connect: '连接',
    disconnect: '断开',
    removeConnector: '删除连接器',
    recheck: '重新检查',
    urlTitle: 'Home Assistant URL',
    urlHelp: 'HA MCP URL：通常是 80 端口；若 HA 在 8123 — 加上 :8123',
    urlPlaceholder: 'http://<ha>/api/mcp',
    sshHostTitle: 'SSH 主机',
    sshHostHelp: 'SSH 隧道的跳板主机（需要 dsh-mcp-hub）',
    sshTargetTitle: 'SSH 目标',
    sshTargetHelp: '通过 SSH 主机访问的目标',
    tokenTitle: 'Home Assistant 令牌',
    tokenHelp: '长期访问令牌；保存在凭据中，绝不写入配置',
    sshEnabledLabel: '启用 SSH',
    fieldUrl: 'URL',
    fieldSshHost: 'user@host 或别名',
    fieldSshPort: 'SSH 端口',
    fieldIdentity: '身份文件',
    fieldRemoteHost: '远程主机',
    fieldRemotePort: 'HA 端口',
    fieldToken: '令牌',
    currentLabel: '当前',
    save: '保存',
    saved: '已保存',
    cancelled: '已取消',
    noSettings: '设置不可用',
    saveFailed: '保存失败',
    tokenEmpty: '令牌为空',
    tokenSaved: '令牌已保存',
    tokenRemoved: '令牌已删除',
    tokenFailed: '令牌更新失败',
    disabledToast: '连接器已停用',
    enabledToast: '连接器已启用',
    removedToast: '连接器已删除',
    recheckToast: '正在重新检查连接',
    invalidUrl: 'URL 无效',
    savedNoResponse: '已保存，但 Home Assistant 不响应此地址 — 检查端口/地址',
    nothingToRemove: '连接器未配置',
    hint: '令牌单独存储（credentials），绝不进入配置或日志。',
  },
};

/**
 * Промпты капсул «Обзор дома»/«Проблемы» (composer.actions + emptyState.starters).
 * Раньше лежали статическим effect.insert в манифесте — а insert.text нельзя
 * локализовать, поэтому en/zh получали русский текст. Возвращаются хендлером
 * dshGo.on(id) по event.locale; лимит insert = 2000 символов.
 */
const PROMPTS = {
  ru: {
    overview: 'Сделай краткий обзор дома через Home Assistant: что включено, что выключено, открытые двери/окна, движение, проблемы (unavailable/unknown) и repairs. Ничего не меняй.',
    issues: 'Проверь проблемы Home Assistant: repairs, ошибки в логах, недоступные сущности. Кратко, ничего не меняй.',
  },
  en: {
    overview: 'Give a brief home overview via Home Assistant: what is on, what is off, open doors/windows, motion, problems (unavailable/unknown) and repairs. Change nothing.',
    issues: 'Check Home Assistant issues: repairs, log errors, unavailable entities. Be brief and change nothing.',
  },
  zh: {
    overview: '通过 Home Assistant 简要概述家里：哪些开着、哪些关着、门窗是否打开、移动侦测、问题（unavailable/unknown）和 repairs。不要做任何修改。',
    issues: '检查 Home Assistant 问题：repairs、日志错误、不可用实体。简短，不要做任何修改。',
  },
};

export function textsFor(locale) {
  const value = typeof locale === 'string' ? locale.toLowerCase() : '';
  if (value.startsWith('zh')) return TEXTS.zh;
  if (value.startsWith('en')) return TEXTS.en;
  return TEXTS.ru;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPromptSubmission(value) {
  return isPlainObject(value) && typeof value.submitted === 'boolean';
}

function submittedValues(event) {
  const value = event?.value;
  if (!isPlainObject(value) || value.submitted !== true) return {};
  return isPlainObject(value.values) ? value.values : {};
}

const URL_RE = /^https?:\/\/[^\s]+$/i;

/** Лимиты prompt-эффекта бриджа dsh-go (limits.js textChars). */
const PROMPT_TITLE_MAX = 24;
const PROMPT_DESCRIPTION_MAX = 80;
const PROMPT_SUBMIT_MAX = 12;
const PROMPT_FIELD_LABEL_MAX = 24;
const PROMPT_PLACEHOLDER_MAX = 40;

/**
 * Описание prompt: базовый текст + «Сейчас: <value>», только если итог
 * влезает в лимит 80 символов (иначе — только базовый текст).
 */
function promptDescription(base, currentValue, currentLabel) {
  if (typeof currentValue !== 'string' || currentValue.length === 0) return base;
  const withCurrent = `${base}\n${currentLabel}: ${currentValue}`;
  return withCurrent.length <= PROMPT_DESCRIPTION_MAX ? withCurrent : base;
}

/**
 * Быстрый probe: отвечает ли HA по адресу. Любой HTTP-ответ (даже 4xx) =
 * сервер есть; сетевой error/timeout = не отвечает. Не бросает.
 * @param url URL MCP-эндпоинта (http://host[:port]/api/mcp)
 * @param fetchImpl реализация fetch (инжектится в тестах)
 * @returns true — сервер отвечает, false — нет
 */
export async function probeHomeAssistant(url, fetchImpl = globalThis.fetch) {
  try {
    const parsed = new URL(url);
    const response = await fetchImpl(`${parsed.origin}/`, { signal: AbortSignal.timeout(2000) });
    return Boolean(response);
  } catch {
    return false;
  }
}

/** Понятная подпись статуса коннектора из mcpManager (state-строка). */
function statusLabelFor(status, t) {
  const value = String(status).toLowerCase();
  if (value === 'connected') return t.statusConnected;
  if (value === 'connecting') return t.statusConnecting;
  if (value === 'failed') return t.statusFailed;
  if (value === 'disabled') return t.statusDisabled;
  return String(status);
}

/**
 * Собрать data-модель панели.
 * @param state снимок коннектора (getState; содержит кэши tokenConfigured/connectorStatus)
 */
export function buildPanelData(caps, state) {
  const t = textsFor(caps?.locale);
  const settings = isPlainObject(state?.settings) ? state.settings : {};
  const url = typeof settings.url === 'string' ? settings.url : '';
  const ssh = isPlainObject(settings.ssh) ? settings.ssh : {};
  const enabled = settings.enabled !== false;
  const mode = state?.mode ?? 'none';
  const tokenConfigured = state?.tokenConfigured === true;
  const rawStatus = typeof state?.connectorStatus === 'string' ? state.connectorStatus : null;
  const connectorStatus = rawStatus ? statusLabelFor(rawStatus, t) : null;

  const modeLabel = mode === 'hub' ? (state?.warning === 'ssh-in-hub' ? t.modeHubSsh : t.modeHub)
    : mode === 'row' ? t.modeRow
    : t.modeNone;

  const lines = [];
  lines.push(`${t.statusLabel}: ${connectorStatus ?? modeLabel} · ${enabled ? t.enabled : t.disabled}`);
  // URL виден всегда (в т.ч. при enabled=false) — «сохранено, но отключено».
  if (url) lines.push(`${t.urlLabel}: ${url}${enabled ? '' : ` (${t.disabled})`}`);
  const sshParts = [];
  if (ssh.host) sshParts.push(String(ssh.host));
  if (typeof ssh.port === 'number' && ssh.port > 0) sshParts.push(String(ssh.port));
  if (ssh.remoteHost) sshParts.push(`→ ${ssh.remoteHost}:${ssh.remotePort ?? 8123}`);
  if (sshParts.length > 0) lines.push(`${t.sshLabel}: ${sshParts.join(':')}`);

  // Один callout (первая проблема по приоритету):
  // ошибка записи в хаб → настройки недоступны → ssh → url → токен.
  const hubStatus = typeof state?.hubStatus === 'string' ? state.hubStatus : null;
  let callout = '';
  let calloutTone = 'info';
  if (hubStatus !== null && hubStatus.startsWith('error:')) {
    callout = `${t.calloutHubError}: ${hubStatus.slice('error: '.length)}`;
    calloutTone = 'bad';
  } else if (state?.warning === 'no-settings') {
    callout = t.calloutNoSettings;
    calloutTone = 'warn';
  } else if (state?.warning === 'no-editor') {
    callout = t.calloutNoEditor;
    calloutTone = 'warn';
  } else if (!url && enabled) {
    callout = t.calloutNoUrl;
    calloutTone = 'warn';
  } else if (!tokenConfigured) {
    callout = t.calloutNoToken;
    calloutTone = 'info';
  }

  return {
    summary: lines.join('\n'),
    callout,
    calloutTone,
    hint: t.hint,
    tokenValue: tokenConfigured ? t.tokenSet : t.tokenMissing,
    tokenTone: tokenConfigured ? 'good' : 'warn',
    statusLabel: t.statusLabel,
    tokenLabel: t.tokenLabel,
    statusValue: connectorStatus ?? modeLabel,
    statusTone: connectorStatus ? 'good' : 'muted',
  };
}

/**
 * Зарегистрировать нативную панель 'home-assistant' в DSH Go.
 * Никогда не бросает: без dshGo (или при ошибке регистрации) просто возвращает
 * управление (ошибка — в log.warn).
 *
 * @param ctx контекст плагина (Cordis)
 * @param options.getState () => синхронный снимок коннектора (с кэшем токена/статуса)
 * @param options.actions действия коннектора (saveOwn/setToken/unsetToken/enable/disable/removeConnector/recheck)
 * @param options.log логгер плагина
 */
export function registerHomeAssistantPanel(ctx, {
  getState,
  actions,
  probeFetch,
  log,
} = {}) {
  const warn = (message) => {
    try {
      if (log && typeof log.warn === 'function') log.warn(message);
    } catch {
      // ignore
    }
  };

  // Промпты капсул/starters: вместо статического insert-эффекта в манифесте
  // (его текст не локализуется) возвращаем { insert } по event.locale.
  const promptHandler = (kind) => (scope, event) => {
    const locale = typeof event?.locale === 'string' ? event.locale.toLowerCase() : '';
    const key = locale.startsWith('zh') ? 'zh' : locale.startsWith('en') ? 'en' : 'ru';
    return { insert: PROMPTS[key][kind] };
  };
  const promptRegistrations = [
    ['ha-overview', promptHandler('overview')],
    ['ha-check', promptHandler('issues')],
    ['ha-starter-overview', promptHandler('overview')],
    ['ha-starter-check', promptHandler('issues')],
  ];

  const safeState = () => {
    try {
      return typeof getState === 'function' ? getState() ?? {} : {};
    } catch (error) {
      warn(`home-assistant: panel getState failed: ${String(error)}`);
      return {};
    }
  };

  const view = (scope, caps) => {
    const t = textsFor(caps?.locale);
    return {
      type: 'stack',
      title: t.title,
      children: [
        { type: 'text', text: { $: 'data.summary' }, tone: 'muted' },
        { type: 'callout', text: { $: 'data.callout' }, tone: { $: 'data.calloutTone' } },
        {
          type: 'keyValue',
          items: [
            { label: { $: 'data.statusLabel' }, value: { $: 'data.statusValue' }, tone: { $: 'data.statusTone' } },
            { label: { $: 'data.tokenLabel' }, value: { $: 'data.tokenValue' }, tone: { $: 'data.tokenTone' } },
          ],
        },
        {
          type: 'actions',
          items: [
            { label: t.configureUrl, action: 'url', icon: 'globe' },
            { label: t.configureSshHost, action: 'sshHost', icon: 'terminal' },
            { label: t.configureSshTarget, action: 'sshTarget', icon: 'terminal' },
          ],
        },
        {
          type: 'actions',
          items: [
            { label: t.setToken, action: 'token', icon: 'wallet' },
            { label: t.removeToken, action: 'removeToken', icon: 'remove' },
          ],
        },
        {
          type: 'actions',
          items: [
            { label: t.connect, action: 'enable', icon: 'play', style: 'primary' },
            { label: t.disconnect, action: 'disable', icon: 'stop' },
            { label: t.removeConnector, action: 'removeConnector', icon: 'remove' },
          ],
        },
        {
          type: 'actions',
          items: [
            { label: t.recheck, action: 'recheck', icon: 'refresh' },
          ],
        },
        { type: 'text', text: { $: 'data.hint' }, tone: 'muted' },
      ],
    };
  };

  // Синхронная data(): всё берётся из синхронного кэша getState() (как у
  // dsh-mcp-hub); bridge dsh-go не ждёт асинхронных данных.
  const data = (scope, emit, caps) => {
    const tick = () => {
      try {
        const payload = buildPanelData(caps, safeState());
        if (typeof emit === 'function') emit(payload);
      } catch (error) {
        warn(`home-assistant: panel data error: ${String(error)}`);
      }
    };
    tick();
    const timer = setInterval(tick, DATA_INTERVAL_MS);
    if (typeof timer?.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  };

  const localeOf = (event) => (event && typeof event.locale === 'string' ? event.locale : undefined);

  const saveOwn = async (ops, t) => {
    if (!actions || typeof actions.saveOwn !== 'function') return { toast: t.noSettings };
    let result;
    try {
      result = await actions.saveOwn(ops);
    } catch {
      result = { ok: false };
    }
    if (!result || result.ok !== true) {
      if (result && result.reason === 'unavailable') return { toast: t.noSettings };
      return { toast: t.saveFailed };
    }
    return { toast: t.saved, refresh: true };
  };

  const actionsImpl = {
    url: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (isPromptSubmission(event?.value)) {
        if (event.value.submitted !== true) return { toast: t.cancelled };
        const values = submittedValues(event);
        const url = typeof values.url === 'string' ? values.url.trim() : '';
        if (url.length > 0 && !URL_RE.test(url)) return { toast: t.invalidUrl };
        // Ввод URL подключает коннектор: enabled=true в той же мутации,
        // иначе «Сохранено» выглядит как «не сохраняется» при enabled=false.
        const saved = await saveOwn([
          { op: 'set', path: ['url'], value: url },
          { op: 'set', path: ['enabled'], value: true },
        ], t);
        // Быстрый probe: сохранение не отменяем, но предупреждаем, если HA не отвечает.
        if (saved && saved.refresh === true && url.length > 0) {
          const reachable = await probeHomeAssistant(url, probeFetch);
          if (!reachable) return { toast: t.savedNoResponse, refresh: true };
        }
        return saved;
      }
      const currentUrl = (safeState().settings ?? {}).url;
      return {
        type: 'prompt',
        action: 'url',
        title: t.urlTitle,
        description: promptDescription(t.urlHelp, typeof currentUrl === 'string' ? currentUrl : '', t.currentLabel),
        submitLabel: t.save,
        fields: [
          {
            name: 'url',
            type: 'text',
            label: t.fieldUrl,
            required: true,
            placeholder: t.urlPlaceholder,
            default: typeof currentUrl === 'string' ? currentUrl : '',
            maxLength: 300,
          },
        ],
      };
    },
    sshHost: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (isPromptSubmission(event?.value)) {
        if (event.value.submitted !== true) return { toast: t.cancelled };
        const values = submittedValues(event);
        const ops = [];
        const host = typeof values.sshHost === 'string' ? values.sshHost.trim() : '';
        ops.push({ op: 'set', path: ['ssh', 'host'], value: host });
        if (typeof values.sshPort === 'number' && values.sshPort > 0) {
          ops.push({ op: 'set', path: ['ssh', 'port'], value: values.sshPort });
        }
        if (typeof values.identityFile === 'string' && values.identityFile.trim().length > 0) {
          ops.push({ op: 'set', path: ['ssh', 'identityFile'], value: values.identityFile.trim() });
        }
        return await saveOwn(ops, t);
      }
      const settings = safeState().settings ?? {};
      const ssh = isPlainObject(settings.ssh) ? settings.ssh : {};
      const currentHost = typeof ssh.host === 'string' ? ssh.host : '';
      return {
        type: 'prompt',
        action: 'sshHost',
        title: t.sshHostTitle,
        description: promptDescription(t.sshHostHelp, currentHost, t.currentLabel),
        submitLabel: t.save,
        fields: [
          {
            name: 'sshHost',
            type: 'text',
            label: t.fieldSshHost,
            required: true,
            placeholder: 'user@host',
            default: typeof ssh.host === 'string' ? ssh.host : '',
            maxLength: 200,
          },
          {
            name: 'sshPort',
            type: 'number',
            label: t.fieldSshPort,
            required: false,
            default: typeof ssh.port === 'number' ? ssh.port : 22,
          },
          {
            name: 'identityFile',
            type: 'text',
            label: t.fieldIdentity,
            required: false,
            default: typeof ssh.identityFile === 'string' ? ssh.identityFile : '',
            maxLength: 300,
          },
        ],
      };
    },
    sshTarget: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (isPromptSubmission(event?.value)) {
        if (event.value.submitted !== true) return { toast: t.cancelled };
        const values = submittedValues(event);
        const ops = [];
        const remoteHost = typeof values.remoteHost === 'string' ? values.remoteHost.trim() : '';
        ops.push({ op: 'set', path: ['ssh', 'remoteHost'], value: remoteHost });
        if (typeof values.remotePort === 'number' && values.remotePort > 0) {
          ops.push({ op: 'set', path: ['ssh', 'remotePort'], value: values.remotePort });
        }
        const sshEnabled = values.sshEnabled === true;
        ops.push({ op: 'set', path: ['ssh', 'enabled'], value: sshEnabled });
        // Настройка SSH-цели с включённым SSH тоже подключает коннектор.
        if (sshEnabled) ops.push({ op: 'set', path: ['enabled'], value: true });
        return await saveOwn(ops, t);
      }
      const settings = safeState().settings ?? {};
      const ssh = isPlainObject(settings.ssh) ? settings.ssh : {};
      const currentTarget = ssh.remoteHost
        ? `${ssh.remoteHost}:${typeof ssh.remotePort === 'number' ? ssh.remotePort : 8123}`
        : '';
      return {
        type: 'prompt',
        action: 'sshTarget',
        title: t.sshTargetTitle,
        description: promptDescription(t.sshTargetHelp, currentTarget, t.currentLabel),
        submitLabel: t.save,
        fields: [
          {
            name: 'remoteHost',
            type: 'text',
            label: t.fieldRemoteHost,
            required: true,
            placeholder: '127.0.0.1',
            default: typeof ssh.remoteHost === 'string' ? ssh.remoteHost : '',
            maxLength: 200,
          },
          {
            name: 'remotePort',
            type: 'number',
            label: t.fieldRemotePort,
            required: false,
            default: typeof ssh.remotePort === 'number' ? ssh.remotePort : 8123,
          },
          {
            name: 'sshEnabled',
            type: 'toggle',
            label: t.sshEnabledLabel,
            required: false,
            default: ssh.enabled === true,
          },
        ],
      };
    },
    token: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (isPromptSubmission(event?.value)) {
        if (event.value.submitted !== true) return { toast: t.cancelled };
        const values = submittedValues(event);
        const token = typeof values.token === 'string' ? values.token.trim() : '';
        if (token.length === 0) return { toast: t.tokenEmpty };
        if (!actions || typeof actions.setToken !== 'function') return { toast: t.noSettings };
        let result;
        try {
          result = await actions.setToken(token);
        } catch {
          result = { ok: false };
        }
        if (!result || result.ok !== true) {
          if (result && result.reason === 'unavailable') return { toast: t.noSettings };
          return { toast: t.tokenFailed };
        }
        return { toast: t.tokenSaved, refresh: true };
      }
      return {
        type: 'prompt',
        action: 'token',
        title: t.tokenTitle,
        description: t.tokenHelp,
        submitLabel: t.save,
        fields: [
          { name: 'token', type: 'text', label: t.fieldToken, required: true, placeholder: 'eyJhbGciOi...', maxLength: 500 },
        ],
      };
    },
    removeToken: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (!actions || typeof actions.unsetToken !== 'function') return { toast: t.noSettings };
      let result;
      try {
        result = await actions.unsetToken();
      } catch {
        result = { ok: false };
      }
      if (!result || result.ok !== true) {
        if (result && result.reason === 'unavailable') return { toast: t.noSettings };
        return { toast: t.tokenFailed };
      }
      return { toast: t.tokenRemoved, refresh: true };
    },
    enable: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (!actions || typeof actions.enable !== 'function') return { toast: t.noSettings };
      let result;
      try {
        result = await actions.enable();
      } catch {
        result = { ok: false };
      }
      if (!result || result.ok !== true) {
        if (result && result.reason === 'unavailable') return { toast: t.noSettings };
        return { toast: t.saveFailed };
      }
      return { toast: t.enabledToast, refresh: true };
    },
    disable: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (!actions || typeof actions.disable !== 'function') return { toast: t.noSettings };
      let result;
      try {
        result = await actions.disable();
      } catch {
        result = { ok: false };
      }
      if (!result || result.ok !== true) {
        if (result && result.reason === 'unavailable') return { toast: t.noSettings };
        return { toast: t.saveFailed };
      }
      return { toast: t.disabledToast, refresh: true };
    },
    removeConnector: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (!actions || typeof actions.removeConnector !== 'function') return { toast: t.noSettings };
      const state = safeState();
      if (state.mode === 'none' && !state.createdByHub && !state.directRegistered) {
        return { toast: t.nothingToRemove };
      }
      let result;
      try {
        result = await actions.removeConnector();
      } catch {
        result = { ok: false };
      }
      if (!result || result.ok !== true) {
        if (result && result.reason === 'unavailable') return { toast: t.noSettings };
        return { toast: t.saveFailed };
      }
      return { toast: t.removedToast, refresh: true };
    },
    recheck: async (scope, event) => {
      const t = textsFor(localeOf(event));
      if (!actions || typeof actions.recheck !== 'function') return { toast: t.noSettings };
      actions.recheck();
      return { toast: t.recheckToast, refresh: true };
    },
  };

  try {
    if (!ctx || typeof ctx.inject !== 'function') return;
    ctx.inject(['dshGo'], (child) => {
      try {
        const dshGo = child?.dshGo;
        if (!dshGo || typeof dshGo.panel !== 'function') return;
        dshGo.panel(PANEL_ID, { view, data, actions: actionsImpl });
        // Старый хост без dshGo.on: капсулы/starters без effect останутся без
        // обработчика — регистрация панели при этом не должна падать.
        if (typeof dshGo.on === 'function') {
          for (const [id, handler] of promptRegistrations) dshGo.on(id, handler);
        }
      } catch (error) {
        warn(`home-assistant: cannot register the DSH Go panel: ${String(error)}`);
      }
    });
  } catch (error) {
    warn(`home-assistant: cannot register the DSH Go panel: ${String(error)}`);
  }
}

export const _panelInternals = { PANEL_ID, TEXTS, PROMPTS, textsFor, buildPanelData, probeHomeAssistant };