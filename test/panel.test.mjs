import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildPanelData, textsFor } from '../panel.js';
import { _panelInternals } from '../panel.js';

test('textsFor: ru/en/zh', () => {
  assert.equal(textsFor('ru-RU').title, 'Home Assistant');
  assert.equal(textsFor('en').title, 'Home Assistant');
  assert.equal(textsFor('zh-CN').title, 'Home Assistant');
  assert.equal(textsFor(undefined).modeHub, 'через MCP-хаб');
  assert.equal(textsFor('en').modeHub, 'via MCP hub');
  assert.equal(textsFor('zh').modeHub, '通过 MCP 集线器');
  assert.equal(_panelInternals.PANEL_ID, 'home-assistant');
});

test('buildPanelData: режимы, callout, токен', () => {
  const base = {
    settings: { enabled: true, url: 'http://192.0.2.10:8123/api/mcp', ssh: { host: 'jump', remoteHost: '192.0.2.10', remotePort: 8123 } },
    mode: 'hub',
    tokenConfigured: true,
    connectorStatus: 'connected',
  };
  const data = buildPanelData({ locale: 'ru' }, base);
  // статус из mcpManager.list() приоритетнее режима в summary (локализован)
  assert.ok(data.summary.includes('Подключено'));
  assert.ok(data.summary.includes('http://192.0.2.10:8123/api/mcp'));
  assert.ok(data.summary.includes('jump'));
  assert.equal(data.callout, '');

  const noToken = buildPanelData({ locale: 'ru' }, { ...base, tokenConfigured: false, connectorStatus: null });
  assert.ok(noToken.callout.includes('Токен не задан'));
  assert.equal(noToken.calloutTone, 'info');

  const noUrl = buildPanelData(
    { locale: 'en' },
    { settings: { enabled: true, url: '' }, mode: 'none', tokenConfigured: true },
  );
  assert.ok(noUrl.callout.includes('URL is not set'));
  assert.equal(noUrl.calloutTone, 'warn');

  const noEditor = buildPanelData(
    { locale: 'en' },
    { settings: { enabled: true, url: 'http://x/api/mcp' }, mode: 'row', warning: 'no-editor', tokenConfigured: true },
  );
  assert.ok(noEditor.callout.includes('configEditor'));

  const noSettings = buildPanelData(
    { locale: 'ru' },
    { settings: { enabled: true, url: 'http://x/api/mcp' }, mode: 'hub', warning: 'no-settings', tokenConfigured: true },
  );
  assert.ok(noSettings.callout.includes('Настройки недоступны'));
  assert.equal(noSettings.calloutTone, 'warn');

  const hubError = buildPanelData(
    { locale: 'ru' },
    { settings: { enabled: true, url: 'http://x/api/mcp' }, mode: 'hub', hubStatus: 'error: boom', tokenConfigured: true },
  );
  assert.ok(hubError.callout.includes('Не удалось записать'));
  assert.ok(hubError.callout.includes('boom'));
  assert.equal(hubError.calloutTone, 'bad');

  // статус из mcpManager.list() приоритетнее режима в summary (локализован)
  const withStatus = buildPanelData({ locale: 'ru' }, base);
  assert.ok(withStatus.summary.includes('Подключено'));
  assert.equal(withStatus.statusValue, 'Подключено');
});
// ---------- регистрация панели через ctx.inject(['dshGo']) ----------

test('registerHomeAssistantPanel: регистрирует панель через ctx.inject, view/data/actions на месте', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const panels = [];
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({
          dshGo: {
            panel(id, def) {
              panels.push({ id, def });
              return () => {};
            },
          },
        });
      }
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, {
    getState: () => ({
      settings: { enabled: true, url: 'http://192.0.2.10:8123/api/mcp', ssh: {} },
      mode: 'direct',
      tokenConfigured: true,
      connectorStatus: 'connected',
    }),
    actions: { saveOwn: async () => ({ ok: true }), recheck: () => ({ ok: true }) },
    log: { warn() {} },
  });
  assert.equal(panels.length, 1);
  assert.equal(panels[0].id, 'home-assistant');
  const def = panels[0].def;
  assert.equal(typeof def.view, 'function');
  assert.equal(typeof def.data, 'function');
  assert.equal(typeof def.actions, 'object');
  // view — stack с title и children
  const view = def.view({}, { locale: 'ru' });
  assert.equal(view.type, 'stack');
  assert.ok(Array.isArray(view.children) && view.children.length > 0);
  // data синхронная: emit приходит сразу
  let emitted = null;
  const stop = def.data({}, (payload) => { emitted = payload; }, { locale: 'ru' });
  assert.ok(emitted && typeof emitted.summary === 'string');
  assert.equal(emitted.statusValue, 'Подключено');
  if (typeof stop === 'function') stop();
  // все действия панели определены
  for (const action of ['url', 'sshHost', 'sshTarget', 'token', 'removeToken', 'enable', 'disable', 'removeConnector', 'recheck']) {
    assert.equal(typeof def.actions[action], 'function', `action ${action}`);
  }
});

test('registerHomeAssistantPanel: dshGo появляется позже — регистрация откладывается до его появления', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const panels = [];
  let pendingCallback = null;
  const ctx = {
    inject(deps, callback) {
      // Cordis-семантика: если сервиса нет, колбэк сохранится и сработает позже.
      if (Array.isArray(deps) && deps.includes('dshGo')) pendingCallback = callback;
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, {
    getState: () => ({ settings: { enabled: true }, mode: 'none' }),
    actions: {},
    log: { warn() {} },
  });
  assert.equal(panels.length, 0, 'до появления dshGo панель не регистрируется');
  assert.equal(typeof pendingCallback, 'function');
  // поздняя доставка dshGo (бридж грузится после профиля)
  pendingCallback({
    dshGo: {
      panel(id, def) {
        panels.push({ id, def });
        return () => {};
      },
    },
  });
  assert.equal(panels.length, 1);
  assert.equal(panels[0].id, 'home-assistant');
});

test('registerHomeAssistantPanel: без dshGo и без ctx.inject не падает', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  assert.doesNotThrow(() => registerHomeAssistantPanel({}, { getState: () => ({}), actions: {}, log: { warn() {} } }));
  assert.doesNotThrow(() => registerHomeAssistantPanel(null, {}));
  const warns = [];
  registerHomeAssistantPanel({ inject() { throw new Error('boom'); } }, {
    getState: () => ({}),
    actions: {},
    log: { warn: (m) => warns.push(String(m)) },
  });
  assert.ok(warns.some((line) => line.includes('cannot register the DSH Go panel')));
});

// ---------- probe Home Assistant ----------

test('probeHomeAssistant: любой HTTP-ответ = сервер есть, сетевой error = нет', async () => {
  const { probeHomeAssistant } = await import('../panel.js');
  // ok-ответ
  assert.equal(await probeHomeAssistant('http://192.0.2.79:8123/api/mcp', async () => ({ status: 200 })), true);
  // 4xx тоже «сервер есть»
  assert.equal(await probeHomeAssistant('http://192.0.2.79/api/mcp', async () => ({ status: 401 })), true);
  // сетевой error
  assert.equal(await probeHomeAssistant('http://192.0.2.79/api/mcp', async () => { throw new Error('ECONNREFUSED'); }), false);
  // timeout (AbortSignal)
  assert.equal(await probeHomeAssistant('http://192.0.2.79/api/mcp', async (_url, options) => {
    if (options?.signal?.aborted) throw new Error('aborted');
    throw new Error('timeout');
  }), false);
  // мусорный URL — не бросает
  assert.equal(await probeHomeAssistant('не-url', async () => ({ status: 200 })), false);
});

test('probeHomeAssistant: probe идёт на базовый адрес (origin), с таймаутом 2с', async () => {
  const { probeHomeAssistant } = await import('../panel.js');
  const calls = [];
  await probeHomeAssistant('http://192.0.2.79:8123/api/mcp', async (url, options) => {
    calls.push({ url, signal: options?.signal });
    return { status: 200 };
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://192.0.2.79:8123/');
  assert.ok(calls[0].signal, 'AbortSignal передаётся');
});

test('панель: после сохранения недоступного URL — предупреждающий toast, сохранение не отменяется', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const saved = [];
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({
          dshGo: {
            panel(id, def) { saved.def = def; return () => {}; },
          },
        });
      }
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, {
    getState: () => ({ settings: { enabled: true, url: '' }, mode: 'none' }),
    actions: { saveOwn: async () => ({ ok: true }) },
    probeFetch: async () => { throw new Error('ECONNREFUSED'); },
    log: { warn() {} },
  });
  const result = await saved.def.actions.url({}, {
    locale: 'ru',
    value: { submitted: true, values: { url: 'http://192.0.2.99:8123/api/mcp' } },
  });
  assert.equal(result.toast, 'Сохранено, но HA не отвечает по адресу');
  assert.equal(result.refresh, true);
});

test('панель: после сохранения доступного URL — обычный toast «Сохранено»', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const saved = {};
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({ dshGo: { panel(id, def) { saved.def = def; return () => {}; } } });
      }
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, {
    getState: () => ({ settings: { enabled: true, url: '' }, mode: 'none' }),
    actions: { saveOwn: async () => ({ ok: true }) },
    probeFetch: async () => ({ status: 200 }),
    log: { warn() {} },
  });
  const result = await saved.def.actions.url({}, {
    locale: 'ru',
    value: { submitted: true, values: { url: 'http://192.0.2.79/api/mcp' } },
  });
  assert.equal(result.toast, 'Сохранено');
  assert.equal(result.refresh, true);
});

// ---------- лимиты prompt-эффектов бриджа dsh-go ----------

const PROMPT_LIMITS = { title: 24, description: 80, submitLabel: 12, fieldLabel: 24, placeholder: 40 };
const FIELD_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;

/** Проверка prompt-ответа на лимиты effects.js (dsh-go bridge). */
function assertPromptWithinLimits(prompt, actionName, locale) {
  const at = `${actionName} (${locale})`;
  assert.equal(prompt.type, 'prompt', `${at}: type`);
  assert.equal(prompt.action, actionName, `${at}: action`);
  assert.ok(prompt.title.length > 0 && prompt.title.length <= PROMPT_LIMITS.title, `${at}: title ${prompt.title.length}`);
  if (prompt.description !== undefined) {
    assert.ok(prompt.description.length > 0 && prompt.description.length <= PROMPT_LIMITS.description, `${at}: description ${prompt.description.length}`);
  }
  assert.ok(prompt.submitLabel.length > 0 && prompt.submitLabel.length <= PROMPT_LIMITS.submitLabel, `${at}: submitLabel ${prompt.submitLabel.length}`);
  assert.ok(Array.isArray(prompt.fields) && prompt.fields.length >= 1 && prompt.fields.length <= 3, `${at}: fields ${prompt.fields?.length}`);
  const seen = new Set();
  for (const field of prompt.fields) {
    assert.match(field.name, FIELD_NAME_RE, `${at}: field name ${field.name}`);
    assert.ok(!seen.has(field.name), `${at}: duplicate field ${field.name}`);
    seen.add(field.name);
    assert.ok(['text', 'number', 'toggle', 'select'].includes(field.type), `${at}: field type ${field.type}`);
    assert.ok(field.label.length > 0 && field.label.length <= PROMPT_LIMITS.fieldLabel, `${at}: label ${field.label.length}`);
    if (field.placeholder !== undefined) {
      assert.ok(field.type === 'text' || field.type === 'number', `${at}: placeholder on ${field.type}`);
      assert.ok(field.placeholder.length > 0 && field.placeholder.length <= PROMPT_LIMITS.placeholder, `${at}: placeholder ${field.placeholder.length}`);
    }
    if (field.type === 'text') {
      const maxLength = field.maxLength ?? 500;
      assert.ok(Number.isInteger(maxLength) && maxLength >= 1 && maxLength <= 500, `${at}: maxLength ${maxLength}`);
      if (field.default !== undefined) {
        assert.equal(typeof field.default, 'string', `${at}: text default must be string`);
        assert.ok(field.default.length <= maxLength, `${at}: default exceeds maxLength`);
      }
      // value не поддерживается бриджем — только default
      assert.equal(field.value, undefined, `${at}: field uses unsupported 'value'`);
    }
    if (field.type === 'number' && field.default !== undefined) {
      assert.equal(typeof field.default, 'number', `${at}: number default must be number`);
    }
    if (field.type === 'toggle' && field.default !== undefined) {
      assert.equal(typeof field.default, 'boolean', `${at}: toggle default must be boolean`);
    }
  }
}

test('prompt-ответы всех действий во всех локалях укладываются в лимиты бриджа', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const captured = {};
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({ dshGo: { panel(id, def) { captured.def = def; return () => {}; } } });
      }
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, {
    getState: () => ({
      settings: {
        enabled: true,
        url: 'http://192.0.2.79:8123/api/mcp',
        ssh: { enabled: true, host: 'jump.example', port: 2222, identityFile: '/home/user/.ssh/id', remoteHost: '192.0.2.79', remotePort: 8123 },
      },
      mode: 'row',
      tokenConfigured: true,
      connectorStatus: 'connected',
    }),
    actions: { saveOwn: async () => ({ ok: true }) },
    probeFetch: async () => ({ status: 200 }),
    log: { warn() {} },
  });
  const actions = ['url', 'sshHost', 'sshTarget', 'token'];
  for (const locale of ['ru', 'en', 'zh']) {
    for (const name of actions) {
      const prompt = await captured.def.actions[name]({}, { locale });
      assertPromptWithinLimits(prompt, name, locale);
    }
  }
});

test('prompt url: текущий URL передаётся через default, description с «Сейчас» только если влезает', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const captured = {};
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({ dshGo: { panel(id, def) { captured.def = def; return () => {}; } } });
      }
      return () => {};
    },
  };
  const state = {
    settings: { enabled: true, url: 'http://192.0.2.79:8123/api/mcp', ssh: {} },
    mode: 'row',
  };
  registerHomeAssistantPanel(ctx, { getState: () => state, actions: {}, log: { warn() {} } });
  // короткий URL: базовый description ≤80; «Сейчас» добавляется только если влезает
  const short = await captured.def.actions.url({}, { locale: 'ru' });
  assert.ok(short.description.length <= 80);
  assert.equal(short.fields[0].default, 'http://192.0.2.79:8123/api/mcp');
  // длинный URL → «Сейчас» не добавляем (итог >80)
  state.settings.url = `http://${'a'.repeat(60)}:8123/api/mcp`;
  const long = await captured.def.actions.url({}, { locale: 'ru' });
  assert.ok(!long.description.includes('Сейчас'), 'длинный URL: «Сейчас» не добавлен');
  // короткий SSH-host → «Сейчас» влезает и добавляется
  state.settings = { enabled: true, url: '', ssh: { host: 'jump' } };
  const sshHost = await captured.def.actions.sshHost({}, { locale: 'ru' });
  assert.ok(sshHost.description.includes('Сейчас: jump'), 'короткий host: «Сейчас» добавлен');
  assert.ok(long.description.length <= 80);
  assert.equal(long.fields[0].default, `http://${'a'.repeat(60)}:8123/api/mcp`);
  // placeholder короткий
  assert.ok(short.fields[0].placeholder.length <= 40);
});

// ---------- лимиты toast и промпт-хендлеры капсул ----------

const TOAST_KEYS = [
  'saved', 'cancelled', 'noSettings', 'saveFailed', 'tokenEmpty', 'tokenSaved',
  'tokenRemoved', 'tokenFailed', 'disabledToast', 'enabledToast', 'removedToast',
  'recheckToast', 'invalidUrl', 'savedNoResponse', 'nothingToRemove',
];

test('все toast-значения TEXTS ≤40 символов (лимит bridge toast)', () => {
  const { TEXTS } = _panelInternals;
  for (const locale of ['ru', 'en', 'zh']) {
    for (const key of TOAST_KEYS) {
      const value = TEXTS[locale][key];
      assert.equal(typeof value, 'string', `${locale}.${key} существует`);
      assert.ok(value.length > 0 && value.length <= 40, `${locale}.${key} = «${value}» (${value.length}) ≤ 40`);
    }
  }
});

test('dshGo.on: хендлеры 4 id возвращают локализованный { insert } ≤2000', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const handlers = new Map();
  const panels = [];
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({
          dshGo: {
            panel(id, def) { panels.push({ id, def }); return () => {}; },
            on(id, handler) { handlers.set(id, handler); return () => handlers.delete(id); },
          },
        });
      }
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, { getState: () => ({}), actions: {}, log: { warn() {} } });
  assert.equal(panels.length, 1);
  for (const id of ['ha-overview', 'ha-check', 'ha-starter-overview', 'ha-starter-check']) {
    assert.equal(typeof handlers.get(id), 'function', `handler ${id} зарегистрирован`);
  }
  const expected = {
    'ha-overview': 'overview', 'ha-starter-overview': 'overview',
    'ha-check': 'issues', 'ha-starter-check': 'issues',
  };
  for (const locale of ['ru', 'en', 'zh']) {
    const byKind = {};
    for (const [id, kind] of Object.entries(expected)) {
      const result = handlers.get(id)({}, { locale });
      assert.equal(typeof result.insert, 'string', `${id} (${locale})`);
      assert.ok(result.insert.length > 0 && result.insert.length <= 2000, `${id} (${locale}) insert ≤2000`);
      assert.ok(result.insert.includes('Home Assistant'), `${id} (${locale}) содержит Home Assistant`);
      byKind[kind] = result.insert;
    }
    // overview и issues — разные тексты
    assert.notEqual(byKind.overview, byKind.issues, `${locale}: overview ≠ issues`);
  }
  // en/zh тексты не русские и различаются между локалями
  const { PROMPTS } = _panelInternals;
  assert.notEqual(PROMPTS.en.overview, PROMPTS.ru.overview);
  assert.notEqual(PROMPTS.zh.issues, PROMPTS.ru.issues);
  assert.notEqual(PROMPTS.en.issues, PROMPTS.zh.issues);
  assert.ok(!/[а-я]{3,}/i.test(PROMPTS.en.overview) && !/[а-я]{3,}/i.test(PROMPTS.en.issues));
  assert.ok(!/[а-я]{3,}/i.test(PROMPTS.zh.overview) && !/[а-я]{3,}/i.test(PROMPTS.zh.issues));
});

test('dshGo без on: панель регистрируется, промпт-хендлеры не ломают регистрацию', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const panels = [];
  const warns = [];
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({ dshGo: { panel(id, def) { panels.push({ id, def }); return () => {}; } } });
      }
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, { getState: () => ({}), actions: {}, log: { warn: (m) => warns.push(String(m)) } });
  assert.equal(panels.length, 1, 'панель зарегистрирована даже без dshGo.on');
  assert.equal(warns.length, 0);
});

test('prompt token: значение токена не подставляется', async () => {
  const { registerHomeAssistantPanel } = await import('../panel.js');
  const captured = {};
  const ctx = {
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({ dshGo: { panel(id, def) { captured.def = def; return () => {}; } } });
      }
      return () => {};
    },
  };
  registerHomeAssistantPanel(ctx, {
    getState: () => ({ settings: { enabled: true }, mode: 'row', tokenConfigured: true }),
    actions: {},
    log: { warn() {} },
  });
  const prompt = await captured.def.actions.token({}, { locale: 'ru' });
  assert.equal(prompt.fields[0].name, 'token');
  assert.equal(prompt.fields[0].default, undefined, 'токен не подставляется в default');
  assertPromptWithinLimits(prompt, 'token', 'ru');
});
