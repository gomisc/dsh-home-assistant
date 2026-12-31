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
