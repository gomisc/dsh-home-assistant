import { test } from 'node:test';
import assert from 'node:assert/strict';

import { apply, Config } from '../index.js';
import {
  createConnector,
  buildHubEntry,
  buildDirectEntry,
  normalizeSettings,
  normalizeSsh,
  bearerTemplate,
  BEARER_TEMPLATE,
} from '../lib/connector.js';
import { loadSkills, parseSkillMarkdown, registerSkills } from '../lib/skills.js';

// ---------- helpers ----------

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** Volatile-подобный конфиг: поля — ref с .get(); значение меняется в тесте. */
function createVolatileConfig(fields) {
  let current = { ...fields };
  const config = {};
  for (const key of ['enabled', 'url', 'ssh', 'toolLoading', 'tokenKey', 'hubId']) {
    config[key] = { get: () => current[key] };
  }
  return {
    config,
    get: () => ({ ...current }),
    set: (next) => {
      current = { ...current, ...next };
    },
  };
}

function setAtPath(target, keys, value) {
  let node = target;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const key = keys[i];
    if (!node[key] || typeof node[key] !== 'object') node[key] = {};
    node = node[key];
  }
  node[keys[keys.length - 1]] = value;
}

function unsetAtPath(target, keys) {
  let node = target;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const key = keys[i];
    if (!node[key] || typeof node[key] !== 'object') return;
    node = node[key];
  }
  delete node[keys[keys.length - 1]];
}

function applySettingsOps(current, ops) {
  for (const op of ops) {
    if (!Array.isArray(op.path)) throw new Error('unexpected settings op path');
    if (op.op === 'set') setAtPath(current, op.path, op.value);
    else if (op.op === 'unset') unsetAtPath(current, op.path);
    else throw new Error(`unexpected settings op ${op.op}`);
  }
  return current;
}

/**
 * Стаб-контекст: захватывает register/list mcpManager, mutate настроек,
 * credentials, listeners, effects, dshGo-панель.
 */
function createStubContext(options = {}) {
  const logs = {
    info: (message) => logLines.info.push(String(message)),
    warn: (message) => logLines.warn.push(String(message)),
    error: (message) => logLines.error.push(String(message)),
  };
  const logLines = { info: [], warn: [], error: [] };
  const listeners = new Map();
  const effects = [];
  const panels = [];
  const handlers = new Map();
  const registrations = new Map();
  const mutates = [];
  const credentialsStore = new Map(options.token ? [[options.tokenKey ?? 'HA_MCP_TOKEN', options.token]] : []);

  let manager = options.mcpManager
    ? {
      register(name, entry) {
        registrations.set(name, cloneJson(entry));
        return () => registrations.delete(name);
      },
      list() {
        return [...registrations.keys()].map((name) => ({ name, configured: true, status: options.status ?? 'connected' }));
      },
    }
    : undefined;

  const hub = options.mcpHub ? { name: 'mcpHub' } : undefined;

  const settings = options.settings
    ? {
      async mutate(ns, ops) {
        mutates.push({ ns, ops: cloneJson(ops) });
        if (options.settingsFail) throw new Error(options.settingsFail);
        if (ns !== 'home-assistant' && ns !== (options.ownNs ?? 'home-assistant')) {
          provided.hubServers = provided.hubServers ?? {};
          applySettingsOps(provided.hubServers, ops);
        }
      },
    }
    : undefined;

  const credentials = options.credentials
    ? {
      async describe(key) {
        return { configured: credentialsStore.has(key) };
      },
      async set(key, value) {
        credentialsStore.set(key, value);
      },
      async unset(key) {
        credentialsStore.delete(key);
      },
    }
    : undefined;

  const provided = {};
  const rows = new Map(); // id → { id, name, config }
  const editorCalls = [];
  const editor = options.configEditor === false ? undefined : {
    entries: () => [...rows.values()].map((row) => ({ options: { id: row.id, config: row.config } })),
    insert: async (row) => {
      editorCalls.push(['insert', row.id]);
      if (rows.has(row.id)) throw new Error(`Configuration entry "${row.id}" already exists`);
      rows.set(row.id, { id: row.id, name: row.name, config: cloneJson(row.config) });
    },
    editRow: async (entry, change) => {
      editorCalls.push(['editRow', entry.options.id]);
      const row = rows.get(entry.options.id);
      if (!row) throw new Error('no longer available');
      row.config = cloneJson(change(row.config, {}));
    },
    remove: async (entry) => {
      editorCalls.push(['remove', entry.options.id]);
      rows.delete(entry.options.id);
    },
  };

  const ctx = {
    logger: {
      info: logs.info,
      warn: logs.warn,
      error: logs.error,
    },
    get(name) {
      if (name === 'mcpManager') return manager;
      if (name === 'mcpHub') return hub;
      if (name === 'settings') return settings;
      if (name === 'credentials') return credentials;
      if (name === 'configEditor') return editor;
      return undefined;
    },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(handler);
      return () => {
        const list = listeners.get(event);
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
      };
    },
    emit(event, args = []) {
      for (const handler of listeners.get(event) ?? []) handler(...args);
    },
    effect(fn) {
      const cleanup = fn();
      const disposer = async () => {
        if (typeof cleanup === 'function') await cleanup();
      };
      effects.push(disposer);
      return disposer;
    },
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({
          dshGo: {
            panel(id, def) {
              panels.push({ id, def });
              return () => {};
            },
            on(id, handler) {
              handlers.set(id, handler);
              return () => handlers.delete(id);
            },
          },
        });
      }
      if (Array.isArray(deps) && deps.includes('skills') && options.skills !== false) {
        callback({ skills: options.skillsService });
      }
      return () => {};
    },
  };

  return {
    ctx,
    logs,
    logLines,
    panels,
    handlers,
    registrations,
    mutates,
    credentialsStore,
    provided,
    effects,
    setManager: (next) => { manager = next; },
    rows,
    editorCalls,
    dispose: async () => {
      for (const dispose of effects.reverse()) await dispose();
    },
  };
}

const waitFor = async (condition, { timeout = 2000, interval = 20, label = 'condition' } = {}) => {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
};

// ---------- Config ----------

test('Config: defaults and volatile markers', () => {
  const result = Config['~standard'].validate({});
  // volatile-поля валидированы как ref'ы (объекты с .get()), обычные — значения.
  assert.equal(typeof result.value.url.get, 'function');
  assert.equal(result.value.url.get(), '');
  assert.equal(result.value.enabled.get(), true);
  assert.equal(result.value.toolLoading.get(), 'on-demand');
  assert.deepEqual(result.value.ssh.get(), {});
  assert.equal(result.value.tokenKey, 'HA_MCP_TOKEN');
  assert.equal(result.value.hubId, 'mcp-hub');
  assert.equal(Config.dict.url.meta.volatile, true);
  assert.equal(Config.dict.enabled.meta.volatile, true);
  assert.equal(Config.dict.ssh.meta.volatile, true);
  assert.equal(Config.dict.toolLoading.meta.volatile, true);
  assert.equal(Config.dict.tokenKey.meta.volatile, undefined);
  // пустые/неверные значения не роняют схему
  const empty = Config['~standard'].validate({ url: '', ssh: { enabled: false, host: '', port: 0 } });
  assert.equal(empty.value.url.get(), '');
});

// ---------- builder helpers ----------

test('normalizeSettings/normalizeSsh: пустые значения безопасны, порты 1..65535', () => {
  const settings = normalizeSettings({ url: '', ssh: { enabled: false, host: '', port: 0 } });
  assert.equal(settings.url, undefined);
  assert.equal(settings.ssh.host, '');
  assert.equal(settings.ssh.port, undefined);
  assert.equal(settings.tokenKey, 'HA_MCP_TOKEN');
  const loose = normalizeSettings({ url: 42, ssh: 'nope', toolLoading: 'oops', tokenKey: 'MY_KEY' });
  assert.equal(loose.url, undefined);
  assert.deepEqual(loose.ssh, normalizeSsh('nope'));
  assert.equal(loose.toolLoading, 'on-demand');
  assert.equal(loose.hubId, 'mcp-hub');
  assert.equal(loose.tokenKey, 'MY_KEY');
  // порты вне 1..65535 → undefined
  const ports = normalizeSsh({ port: 0, remotePort: 70000 });
  assert.equal(ports.port, undefined);
  assert.equal(ports.remotePort, undefined);
  assert.equal(normalizeSsh({ port: 22, remotePort: 8123 }).port, 22);
  assert.equal(bearerTemplate('MY_KEY'), 'Bearer ${credential:MY_KEY}');
  assert.equal(BEARER_TEMPLATE, 'Bearer ${credential:HA_MCP_TOKEN}');
});

test('buildHubEntry: direct + ssh апстримы, path /api/mcp, header всегда с credential-шаблоном', () => {
  const settings = normalizeSettings({
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', user: 'alice', port: 2222, identityFile: '/id', remoteHost: '192.0.2.10', remotePort: 8123 },
    toolLoading: 'on-demand',
  });
  const entry = buildHubEntry(settings);
  assert.equal(entry.upstreams.length, 2);
  assert.deepEqual(entry.upstreams[0], { name: 'direct', type: 'direct', url: 'http://192.0.2.10:8123/api/mcp' });
  const ssh = entry.upstreams[1];
  assert.equal(ssh.name, 'via-ssh');
  assert.equal(ssh.type, 'ssh');
  assert.deepEqual(ssh.ssh, { host: 'jump.example', user: 'alice', port: 2222, identityFile: '/id' });
  assert.equal(ssh.remoteHost, '192.0.2.10');
  assert.equal(ssh.remotePort, 8123);
  assert.equal(ssh.path, '/api/mcp');
  assert.equal(entry.mcp.path, '/api/mcp');
  assert.deepEqual(entry.mcp.headers, { Authorization: 'Bearer ${credential:HA_MCP_TOKEN}' });
  assert.equal(entry.mcp.toolLoading, 'on-demand');
  // свой tokenKey → шаблон из него; только direct — без mcp.path
  const custom = buildHubEntry(normalizeSettings({ url: 'http://192.0.2.10:8123/api/mcp', tokenKey: 'HA_TOKEN' }));
  assert.equal(custom.upstreams.length, 1);
  assert.equal(custom.mcp.path, undefined);
  assert.deepEqual(custom.mcp.headers, { Authorization: 'Bearer ${credential:HA_TOKEN}' });
});

test('buildDirectEntry: streamable-http + headers всегда с credential-шаблоном', () => {
  const settings = normalizeSettings({ url: 'http://192.0.2.10:8123/api/mcp', toolLoading: 'on-demand' });
  assert.deepEqual(buildDirectEntry(settings), {
    transport: 'streamable-http',
    url: 'http://192.0.2.10:8123/api/mcp',
    headers: { Authorization: 'Bearer ${credential:HA_MCP_TOKEN}' },
    toolLoading: 'on-demand',
  });
});

// ---------- connector: hub-режим ----------

test('connector hub-режим (SSH): mutate пишет servers.home-assistant с direct+ssh', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10', remotePort: 8123 },
    toolLoading: 'on-demand',
    tokenKey: 'HA_MCP_TOKEN',
    hubId: 'mcp-hub',
  });
  const stub = createStubContext({ mcpHub: true, mcpManager: true, settings: true, credentials: true, token: 'secret-token' });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(stub.mutates.length, 1);
  assert.equal(stub.mutates[0].ns, 'mcp-hub');
  const op = stub.mutates[0].ops[0];
  assert.deepEqual(op.path, ['servers', 'home-assistant']);
  assert.equal(op.value.upstreams.length, 2);
  assert.equal(op.value.upstreams[1].path, '/api/mcp');
  assert.equal(op.value.mcp.headers.Authorization, 'Bearer ${credential:HA_MCP_TOKEN}');
  assert.equal(connector.getState().mode, 'hub');
  // токен не должен нигде попадать в ops
  assert.ok(!JSON.stringify(stub.mutates).includes('secret-token'));
  await connector.dispose();
});

test('connector hub-режим (SSH): повторный reconcile без изменений не пишет mutate (guard)', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' },
  });
  const stub = createStubContext({ mcpHub: true, settings: true, credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(stub.mutates.length, 1);
  // эмулируем loader/volatile-update от собственного mutate: повтор без изменений
  await connector.reconcile();
  await connector.reconcile();
  assert.equal(stub.mutates.length, 1, 'no extra mutate without changes');
  // изменение URL → новый mutate
  volatile.set({ url: 'http://192.0.2.11:8123/api/mcp', ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' } });
  await connector.reconcile();
  assert.equal(stub.mutates.length, 2);
  assert.equal(stub.mutates[1].ops[0].value.upstreams[0].url, 'http://192.0.2.11:8123/api/mcp');
  await connector.dispose();
});

test('connector: без url и без ssh коннектор не создаётся; unset снимает только своё имя', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: '', ssh: {}, toolLoading: 'on-demand' });
  const stub = createStubContext({ mcpHub: true, mcpManager: true, settings: true, credentials: true });
  stub.provided.hubServers = { servers: { 'home-assistant': { upstreams: [{ name: 'stale' }] }, HA: { upstreams: [{ name: 'other' }] } } };
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(connector.getState().mode, 'none');
  // unset только servers.home-assistant; чужие имена (HA) не тронуты
  assert.equal(stub.mutates.length, 1);
  assert.deepEqual(stub.mutates[0].ops, [{ op: 'unset', path: ['servers', 'home-assistant'] }]);
  assert.ok(stub.provided.hubServers.servers.HA, 'чужая запись HA цела');
  assert.ok(!stub.provided.hubServers.servers['home-assistant'], 'наша старая запись снята');
  await connector.dispose();
  // повторный unset не пишется (guard)
  const count = stub.mutates.length;
  await connector.dispose();
  assert.equal(stub.mutates.length, count);
});

test('connector: settings.mutate «No configurable plugin entry» — не падает', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' },
  });
  const stub = createStubContext({ mcpHub: true, settings: true, settingsFail: 'No configurable plugin entry' });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(connector.getState().mode, 'hub');
  assert.equal(connector.getState().hubStatus, 'unavailable');
  await connector.dispose();
});

test('connector: ошибка mutate хаба → hubStatus error (показывается в панели)', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' },
  });
  const stub = createStubContext({ mcpHub: true, settings: true, settingsFail: 'boom write failed' });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.ok(connector.getState().hubStatus.startsWith('error:'));
  assert.ok(connector.getState().hubStatus.includes('boom write failed'));
  assert.ok(stub.logLines.warn.some((line) => line.includes('hub settings update failed')));
  await connector.dispose();
});

// ---------- connector: direct-режим ----------

test('connector direct-режим (configEditor есть): строка профиля mcp-server-home-assistant, хаб не пишется', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    toolLoading: 'on-demand',
  });
  const stub = createStubContext({ mcpHub: true, mcpManager: true, settings: true, credentials: true, token: 'tok' });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(connector.getState().mode, 'row');
  assert.ok(stub.rows.has('mcp-server-home-assistant'), 'profile row created');
  const row = stub.rows.get('mcp-server-home-assistant');
  assert.equal(row.name, '@deepseek-ai/dsh-mcp-manager/server');
  assert.equal(row.config.serverName, 'home-assistant');
  assert.equal(row.config.transport, 'streamable-http');
  assert.equal(row.config.url, 'http://192.0.2.10:8123/api/mcp');
  assert.deepEqual(row.config.headers, { Authorization: 'Bearer ${credential:HA_MCP_TOKEN}' });
  assert.equal(row.config.toolLoading, 'on-demand');
  // свою хаб-запись не держим: единственная мутация — unset старых записей
  assert.equal(stub.mutates.filter((c) => c.ops.some((op) => op.op === 'set')).length, 0, 'no hub set');
  // статус обновляется событием mcp-manager/status
  connector.applyStatus('home-assistant', { state: 'connected' });
  assert.equal(connector.getState().connectorStatus, 'connected');
  await connector.dispose();
  // строка — постоянная настройка: dispose её НЕ снимает
  assert.ok(stub.rows.has('mcp-server-home-assistant'));
});

test('connector direct-режим: повторный reconcile без изменений не трогает строку (guard)', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(stub.editorCalls.filter((c) => c[0] === 'insert').length, 1);
  await connector.reconcile();
  await connector.reconcile();
  assert.equal(stub.editorCalls.filter((c) => c[0] === 'insert').length, 1, 'no repeated insert');
  assert.equal(stub.editorCalls.filter((c) => c[0] === 'editRow').length, 0, 'no edit without changes');
  volatile.set({ url: 'http://192.0.2.11:8123/api/mcp' });
  await connector.reconcile();
  assert.equal(stub.rows.get('mcp-server-home-assistant').config.url, 'http://192.0.2.11:8123/api/mcp');
  await connector.dispose();
});

test('connector: SSH-режим пишет хаб-запись и удаляет свою строку', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
  });
  const stub = createStubContext({ mcpHub: true, settings: true, credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  // сначала direct-строка (SSH выключен)
  await connector.reconcile();
  assert.ok(stub.rows.has('mcp-server-home-assistant'));
  // direct-ветка сняла возможную старую хаб-запись (unset, не set)
  assert.ok(stub.mutates.every((call) => call.ops.every((op) => op.op === 'unset')));
  // включили SSH → хаб-запись + удаление строки
  volatile.set({ ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10', remotePort: 8123 } });
  await connector.reconcile();
  assert.equal(connector.getState().mode, 'hub');
  assert.equal(connector.getState().warning, 'ssh-in-hub');
  assert.ok(!stub.rows.has('mcp-server-home-assistant'), 'row removed');
  const setCall = stub.mutates.find((call) => call.ops.some((op) => op.op === 'set'));
  assert.ok(setCall, 'hub set called');
  const op = setCall.ops.find((candidate) => candidate.op === 'set');
  assert.deepEqual(op.path, ['servers', 'home-assistant']);
  assert.equal(op.value.upstreams.length, 2);
  await connector.dispose();
});

test('connector: removeConnector снимает строку и хаб-запись', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ settings: true, credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.ok(stub.rows.has('mcp-server-home-assistant'));
  const result = await connector.actions.removeConnector();
  assert.equal(result.ok, true);
  assert.ok(!stub.rows.has('mcp-server-home-assistant'), 'row removed');
  const own = stub.mutates.filter((call) => call.ns !== 'mcp-hub');
  assert.ok(own.some((call) => call.ops.some((op) => op.path.join('.') === 'enabled' && op.value === false)));
  await connector.dispose();
});

test('connector: enabled=false снимает строку профиля', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.ok(stub.rows.has('mcp-server-home-assistant'));
  volatile.set({ enabled: false });
  await connector.reconcile();
  assert.ok(!stub.rows.has('mcp-server-home-assistant'));
  assert.equal(connector.getState().mode, 'none');
  await connector.dispose();
});

test('connector: applyStatus обновляет кэш статуса для панели', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  connector.applyStatus('other-server', { state: 'failed' });
  assert.equal(connector.getState().connectorStatus, null, 'чужой сервер игнорируется');
  connector.applyStatus('home-assistant', { state: 'connected' });
  assert.equal(connector.getState().connectorStatus, 'connected');
  connector.applyStatus('home-assistant', 'failed');
  assert.equal(connector.getState().connectorStatus, 'failed');
  await connector.dispose();
});

test('connector direct-режим fallback (нет configEditor): register со streamable-http и headers', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    toolLoading: 'on-demand',
  });
  const stub = createStubContext({ mcpManager: true, settings: true, credentials: true, token: 'tok', configEditor: false });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(stub.registrations.size, 1);
  const entry = stub.registrations.get('home-assistant');
  assert.equal(entry.transport, 'streamable-http');
  assert.equal(entry.url, 'http://192.0.2.10:8123/api/mcp');
  assert.deepEqual(entry.headers, { Authorization: 'Bearer ${credential:HA_MCP_TOKEN}' });
  assert.equal(connector.getState().mode, 'row');
  await connector.dispose();
  assert.equal(stub.registrations.size, 0);
});

test('connector direct-режим: header с шаблоном есть и без настроенного токена', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ mcpManager: true, credentials: true, configEditor: false });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  const entry = stub.registrations.get('home-assistant');
  // mcp-client штатно ждёт credentials (waiting-credentials), поэтому шаблон пишем всегда
  assert.deepEqual(entry.headers, { Authorization: 'Bearer ${credential:HA_MCP_TOKEN}' });
  assert.equal(connector.getState().tokenConfigured, false);
  await connector.dispose();
});

test('connector: SSH с host+remoteHost без configEditor → хаб-режим или fallback с предупреждением', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' },
  });
  // нет хаба и нет settings: SSH-ветка пишет в хаб (unavailable) и НЕ делает
  // fallback-регистрацию; строку не создаёт (SSH не поддерживается без хаба).
  const stub = createStubContext({ mcpManager: true, credentials: true, configEditor: false });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(connector.getState().mode, 'hub');
  assert.equal(connector.getState().hubStatus, 'unavailable');
  assert.ok(!stub.rows.has('mcp-server-home-assistant'));
  await connector.dispose();
});

test('connector: смена mcpManager перерегистрирует direct-сервер', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ credentials: true, configEditor: false });
  const first = {
    register: (n, e) => { stub.registrations.set(n, cloneJson(e)); return () => stub.registrations.delete(n); },
    list: () => [{ name: 'home-assistant', status: 'connected' }],
  };
  const second = {
    register: (n, e) => { stub.registrations.set(`second:${n}`, cloneJson(e)); return () => stub.registrations.delete(`second:${n}`); },
    list: () => [{ name: 'home-assistant', status: 'connecting' }],
  };
  stub.setManager(first);
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.ok(stub.registrations.has('home-assistant'));
  // смена сервиса mcpManager → reconcile → перерегистрация
  stub.setManager(second);
  await connector.reconcile();
  assert.ok(stub.registrations.has('second:home-assistant'), 're-registration on new manager');
  assert.equal(connector.getState().mode, 'row');
  await connector.dispose();
});

test('connector: исчезновение mcpManager снимает прямую регистрацию', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ mcpManager: true, credentials: true, configEditor: false });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.ok(stub.registrations.has('home-assistant'));
  stub.setManager(undefined);
  await connector.reconcile();
  assert.ok(!stub.registrations.has('home-assistant'), 'dispose on manager loss');
  assert.equal(connector.getState().mode, 'none');
  await connector.dispose();
});

test('connector: direct-режим снимает СТАРУЮ хаб-запись даже при createdByHub=false', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ mcpHub: true, settings: true, credentials: true });
  // старая запись прежней версии плагина: плагин её ещё не «создавал»
  stub.provided.hubServers = {
    servers: {
      'home-assistant': { upstreams: [{ name: 'direct', type: 'direct', url: 'http://192.0.2.10:8123/api/mcp' }], mcp: {} },
      HA: { upstreams: [{ name: 'direct-192.0.2.79', type: 'direct', url: 'http://192.0.2.79:8123/api/mcp' }] },
    },
  };
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(connector.getState().createdByHub, false);
  // строка профиля создана
  assert.ok(stub.rows.has('mcp-server-home-assistant'));
  // старая хаб-запись снята, чужая 'HA' цела
  assert.ok(!stub.provided.hubServers.servers['home-assistant'], 'stale hub entry removed');
  assert.ok(stub.provided.hubServers.servers.HA, 'foreign HA entry untouched');
  const unset = stub.mutates.filter((call) => call.ops.some((op) => op.op === 'unset' && op.path[0] === 'servers'));
  assert.ok(unset.length >= 1);
  assert.ok(unset.every((call) => call.ops.every((op) => op.path[1] !== 'HA')), 'only home-assistant unset');
  await connector.dispose();
});

test('connector: enabled=false убирает нашу запись из хаба', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' },
  });
  const stub = createStubContext({ mcpHub: true, mcpManager: false, settings: true, credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(stub.mutates.length, 1);
  volatile.set({ enabled: false });
  await connector.reconcile();
  assert.equal(stub.mutates.length, 2);
  assert.deepEqual(stub.mutates[1].ops[0], { op: 'unset', path: ['servers', 'home-assistant'] });
  assert.equal(connector.getState().mode, 'none');
  await connector.dispose();
});

test('connector: dispose при выгрузке снимает НАШУ запись в хабе', async () => {
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' },
  });
  const stub = createStubContext({ mcpHub: true, settings: true, credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  assert.equal(stub.mutates.length, 1);
  await connector.dispose();
  assert.equal(stub.mutates.length, 2);
  assert.deepEqual(stub.mutates[1].ops[0], { op: 'unset', path: ['servers', 'home-assistant'] });
});

// ---------- apply: подписки, late-сервисы, панель ----------

test('apply: подписки volatile-update и internal/service, late-появление configEditor-строки', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: '', toolLoading: 'on-demand' });
  const stub = createStubContext({ settings: true, credentials: true, skills: false });
  // url пустой — строка не создаётся
  apply(stub.ctx, volatile.config);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(stub.rows.size, 0);
  // панель видна сразу
  assert.equal(stub.panels.length, 1);
  assert.equal(stub.panels[0].id, 'home-assistant');
  // ввод URL → volatile-update → строка профиля
  volatile.set({ url: 'http://192.0.2.10:8123/api/mcp' });
  stub.ctx.emit('loader/volatile-update', [['url']]);
  await waitFor(() => stub.rows.has('mcp-server-home-assistant'), { label: 'late row creation' });
  assert.equal(stub.rows.get('mcp-server-home-assistant').config.url, 'http://192.0.2.10:8123/api/mcp');
  await stub.dispose();
});

test('apply: dshGo.on регистрирует 4 промпт-хендлера капсул/starters с локализованными { insert }', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: '', toolLoading: 'on-demand' });
  const stub = createStubContext({ skills: false });
  apply(stub.ctx, volatile.config);
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (const id of ['ha-overview', 'ha-check', 'ha-starter-overview', 'ha-starter-check']) {
    assert.equal(typeof stub.handlers.get(id), 'function', `handler ${id}`);
    for (const locale of ['ru', 'en', 'zh']) {
      const result = stub.handlers.get(id)({}, { locale });
      assert.equal(typeof result.insert, 'string');
      assert.ok(result.insert.length > 0 && result.insert.length <= 2000, `${id} (${locale}) insert ≤2000`);
    }
  }
  // en и zh тексты отличаются от ru
  const ru = stub.handlers.get('ha-overview')({}, { locale: 'ru' }).insert;
  const en = stub.handlers.get('ha-overview')({}, { locale: 'en' }).insert;
  const zh = stub.handlers.get('ha-overview')({}, { locale: 'zh' }).insert;
  assert.notEqual(en, ru);
  assert.notEqual(zh, ru);
  await stub.dispose();
});

test('apply: токен не попадает в конфиг, мутации, строки и логи', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ mcpManager: true, settings: true, credentials: true, token: 'super-secret' });
  apply(stub.ctx, volatile.config);
  await waitFor(() => stub.rows.size === 1, { label: 'row creation' });
  const all = JSON.stringify({ mutates: stub.mutates, rows: [...stub.rows.values()], logs: stub.logLines });
  assert.ok(!all.includes('super-secret'), 'token must not leak into config/mutations/rows/logs');
  await stub.dispose();
});

test('apply: internal/service игнорирует чужие сервисы', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ mcpManager: true, credentials: true });
  apply(stub.ctx, volatile.config);
  await waitFor(() => stub.rows.size === 1, { label: 'row creation' });
  stub.ctx.emit('internal/service', ['some-unrelated-service', { whatever: true }]);
  // не падает и не трогает строку
  assert.equal(stub.rows.size, 1);
  await stub.dispose();
});

// ---------- connector actions: token ----------

test('connector: setToken/unsetToken вызывают reconcile', async () => {
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  const stub = createStubContext({ mcpManager: true, credentials: true });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  await connector.reconcile();
  const setResult = await connector.actions.setToken('fresh-token');
  assert.equal(setResult.ok, true);
  assert.equal(stub.credentialsStore.get('HA_MCP_TOKEN'), 'fresh-token');
  await waitFor(() => connector.getState().tokenConfigured === true, { label: 'token cache after set' });
  const unsetResult = await connector.actions.unsetToken();
  assert.equal(unsetResult.ok, true);
  await waitFor(() => connector.getState().tokenConfigured === false, { label: 'token cache after unset' });
  await connector.dispose();
});

// ---------- skills ----------

test('skills: loadSkills читает frontmatter (включая whenToUse), пустой каталог — не ошибка', async (t) => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ha-skills-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  assert.deepEqual(await loadSkills(path.join(dir, 'nope')), []);
  assert.deepEqual(await loadSkills(''), []);

  await fs.mkdir(path.join(dir, 'ha-lights'), { recursive: true });
  await fs.writeFile(path.join(dir, 'ha-lights', 'SKILL.md'), [
    '---',
    'name: ha-lights',
    'description: "Управление светом Home Assistant."',
    'whenToUse: Когда просят включить свет',
    '---',
    '',
    '# Свет',
    'Используй light.turn_on.',
  ].join('\n'), 'utf8');

  const skills = await loadSkills(dir);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].name, 'ha-lights');
  assert.equal(skills[0].description, 'Управление светом Home Assistant.');
  assert.equal(skills[0].whenToUse, 'Когда просят включить свет');
  assert.ok(skills[0].content.includes('# Свет'));

  // fallback на имя каталога, если frontmatter без name
  const parsed = parseSkillMarkdown('---\ndescription: x\n---\nbody', 'dir-name');
  assert.equal(parsed.name, 'dir-name');
  assert.equal(parsed.whenToUse, undefined);
});

test('skills: реальный каталог skills/ плагина — 5 навыков, resourceBase, references', async () => {
  const path = await import('node:path');
  const skillsDir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'skills');
  const skills = await loadSkills(skillsDir);
  const names = skills.map((s) => s.name).sort();
  assert.deepEqual(names, [
    'home-assistant',
    'home-assistant-automation',
    'home-assistant-best-practices',
    'home-assistant-control',
    'home-assistant-diagnostics',
  ]);
  // каталог references/ внутри навыка не считается навыком (нет SKILL.md)
  const bp = skills.find((s) => s.name === 'home-assistant-best-practices');
  assert.ok(bp, 'best-practices навык загружен');
  assert.ok(bp.dir.endsWith('home-assistant-best-practices'));
  // resourceBase в registerSkills указывает на каталог навыка
  const registered = [];
  const service = { register: (skill) => { registered.push(skill); return () => {}; } };
  registerSkills(service, skillsDir);
  await waitFor(() => registered.length === 5, { label: 'real skills registered' });
  const bpReg = registered.find((s) => s.name === 'home-assistant-best-practices');
  assert.deepEqual(bpReg.resourceBase, { kind: 'directory', path: bp.dir });
  assert.equal(bpReg.source, 'custom');
  // references существуют и читаемы
  const fs = await import('node:fs/promises');
  const refs = await fs.readdir(path.join(bp.dir, 'references'));
  assert.ok(refs.length >= 16, `references: ${refs.length} файлов`);
  const content = await fs.readFile(path.join(bp.dir, 'references', 'triggers-and-conditions.md'), 'utf8');
  assert.ok(content.length > 100);
  // LICENSE рядом (атрибуция upstream MIT)
  const license = await fs.readFile(path.join(bp.dir, 'LICENSE'), 'utf8');
  assert.ok(license.startsWith('MIT License'));
});

test('skills: registerSkills регистрирует 4 фикстуры с whenToUse и не падает на мусоре', async (t) => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ha-skills4-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const names = ['ha-status', 'ha-lights', 'ha-automation', 'ha-dashboards'];
  for (const name of names) {
    await fs.mkdir(path.join(dir, name), { recursive: true });
    await fs.writeFile(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: desc-${name}\nwhenToUse: use-${name}\n---\nbody-${name}\n`, 'utf8');
  }
  await fs.mkdir(path.join(dir, 'BAD NAME'), { recursive: true });
  await fs.writeFile(path.join(dir, 'BAD NAME', 'SKILL.md'), '---\nname: bad name\n---\n', 'utf8');

  const registered = [];
  const service = { register: (skill) => { registered.push(skill); return () => {}; } };
  registerSkills(service, dir);
  await waitFor(() => registered.length === 4, { label: 'skill registration' });
  assert.deepEqual(registered.map((s) => s.name).sort(), [...names].sort());
  for (const skill of registered) {
    assert.equal(skill.source, 'custom');
    assert.ok(typeof skill.content === 'string');
    assert.equal(skill.whenToUse, `use-${skill.name}`);
  }
  // пустой каталог — не ошибка
  registerSkills(service, path.join(dir, 'missing'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(registered.length, 4);
  // без сервиса — возвращает массив, не падает
  assert.deepEqual(registerSkills(null, dir), []);
});

test('skills: выгрузка во время загрузки не оставляет висящих навыков', async (t) => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ha-skills-race-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'ha-x'), { recursive: true });
  await fs.writeFile(path.join(dir, 'ha-x', 'SKILL.md'), '---\nname: ha-x\ndescription: d\n---\nbody\n', 'utf8');
  const control = { disposed: false };
  let disposed = 0;
  const service = { register: () => { return () => { disposed += 1; }; } };
  const disposers = registerSkills(service, dir, control);
  // Ждём, пока асинхронная регистрация завершится, потом «выгрузка».
  await waitFor(() => disposers.length === 1, { label: 'skill registered' });
  control.disposed = true;
  for (const dispose of disposers) dispose();
  assert.equal(disposed, 1);
  // Гонка: disposed выставлен ДО регистрации — поздняя регистрация снимается сразу.
  const control2 = { disposed: true };
  registerSkills(service, dir, control2);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(disposed, 2, 'поздняя регистрация должна быть снята');
});

// ---------- panel ----------

/** Мок globalThis.fetch: URL считается доступным (иначе probe ждёт реальный таймаут 2с). */
function stubFetchOk() {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200 });
  return () => { globalThis.fetch = original; };
}

function capturePanel(connectorOptions = {}) {
  const stub = createStubContext({
    settings: true,
    credentials: true,
    token: connectorOptions.token,
    mcpManager: connectorOptions.mcpManager !== false,
  });
  const volatile = createVolatileConfig(connectorOptions.config ?? {
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    toolLoading: 'on-demand',
  });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  // статус из mcpManager.list(): строка/регистрация есть → connected
  stub.setManager({
    register: (n, e) => { stub.registrations.set(n, cloneJson(e)); return () => stub.registrations.delete(n); },
    list: () => (stub.rows.size > 0 ? [{ name: 'home-assistant', status: 'connected' }] : []),
  });
  const panels = stub.panels;
  apply(stub.ctx, volatile.config);
  return { stub, connector, volatile, def: panels[0]?.def };
}

test('panel: view возвращает компоненты, синхронные данные', async () => {
  const { stub, connector, def } = capturePanel();
  assert.ok(def, 'panel must be registered');
  await connector.reconcile();
  const view = def.view({}, { locale: 'ru-RU' });
  assert.equal(view.type, 'stack');
  assert.equal(view.title, 'Home Assistant');
  const types = view.children.map((child) => child.type);
  assert.ok(types.includes('actions'));
  assert.ok(types.includes('callout'));
  assert.ok(types.includes('keyValue'));
  // data синхронная: emit приходит сразу при вызове
  let emitted = null;
  const stop = def.data({}, (payload) => { emitted = payload; }, { locale: 'ru' });
  assert.ok(emitted, 'emit must be called synchronously');
  assert.equal(typeof emitted.summary, 'string');
  assert.equal(typeof emitted.callout, 'string');
  if (typeof stop === 'function') stop();
  await stub.dispose();
});

test('panel: интеграция — токен задан, статус и callout из реального состояния', async () => {
  const { stub, connector, def } = capturePanel({ token: 'real-token' });
  await connector.reconcile();
  connector.applyStatus('home-assistant', { state: 'connected' });
  const state = connector.getState();
  assert.equal(state.tokenConfigured, true);
  assert.equal(state.connectorStatus, 'connected');
  let emitted = null;
  const stop = def.data({}, (payload) => { emitted = payload; }, { locale: 'ru' });
  assert.equal(emitted.callout, '', 'без проблем callout пуст');
  assert.equal(emitted.tokenValue, 'задан');
  assert.equal(emitted.statusValue, 'Подключено');
  assert.ok(!JSON.stringify(emitted).includes('real-token'), 'токен не попадает в data');
  if (typeof stop === 'function') stop();
  await stub.dispose();
});

test('panel: ошибка записи в хаб видна в callout', async () => {
  const stub = createStubContext({ mcpHub: true, settings: true, settingsFail: 'boom', credentials: true });
  const volatile = createVolatileConfig({
    enabled: true,
    url: 'http://192.0.2.10:8123/api/mcp',
    ssh: { enabled: true, host: 'jump.example', remoteHost: '192.0.2.10' },
  });
  const connector = createConnector(stub.ctx, { getConfig: () => volatile.config, log: stub.logs });
  apply(stub.ctx, volatile.config);
  const def = stub.panels[0].def;
  await connector.reconcile();
  let emitted = null;
  const stop = def.data({}, (payload) => { emitted = payload; }, { locale: 'ru' });
  assert.ok(emitted.callout.includes('Не удалось записать'), 'callout про ошибку хаба');
  assert.equal(emitted.calloutTone, 'bad');
  assert.ok(emitted.callout.includes('boom'));
  if (typeof stop === 'function') stop();
  await stub.dispose();
});

test('panel: action url открывает prompt с полем url; submit пишет settings.mutate', async () => {
  const restoreFetch = stubFetchOk();
  try {
  const { stub, def } = capturePanel({ config: { enabled: true, url: '' } });
  const prompt = await def.actions.url({}, { locale: 'ru' });
  assert.equal(prompt.type, 'prompt');
  assert.equal(prompt.action, 'url');
  assert.equal(prompt.fields.length, 1);
  assert.equal(prompt.fields[0].name, 'url');
  // пустой URL — description без «Сейчас»
  assert.ok(!prompt.description.includes('Сейчас'));
  const result = await def.actions.url({}, {
    locale: 'ru',
    value: { submitted: true, values: { url: 'http://192.0.2.10:8123/api/mcp' } },
  });
  assert.equal(result.toast, 'Сохранено');
  assert.equal(result.refresh, true);
  // mutate был в свой ns (id строки профиля или 'home-assistant')
  const own = stub.mutates.find((call) => call.ns !== 'mcp-hub');
  assert.ok(own, 'own settings.mutate must be called');
  // ввод URL подключает: set url + set enabled true
  assert.deepEqual(own.ops, [
    { op: 'set', path: ['url'], value: 'http://192.0.2.10:8123/api/mcp' },
    { op: 'set', path: ['enabled'], value: true },
  ]);
  await stub.dispose();
  } finally {
    restoreFetch();
  }
});

test('panel: сохранённый URL виден в форме URL и в summary', async () => {
  const { stub, connector, def } = capturePanel({ config: { enabled: false, url: 'http://192.0.2.50:8123/api/mcp' } });
  await connector.reconcile();
  // prompt-форма URL показывает текущее значение через default; description
  // с «Сейчас» — только если влезает в лимит 80 (длинный URL — не влезает)
  const prompt = await def.actions.url({}, { locale: 'ru' });
  assert.equal(prompt.fields[0].default, 'http://192.0.2.50:8123/api/mcp');
  assert.ok(prompt.description.length <= 80);
  // summary содержит URL даже при enabled=false
  let emitted = null;
  const stop = def.data({}, (payload) => { emitted = payload; }, { locale: 'ru' });
  assert.ok(emitted.summary.includes('http://192.0.2.50:8123/api/mcp'));
  assert.ok(emitted.summary.includes('отключено'));
  if (typeof stop === 'function') stop();
  await stub.dispose();
});

test('panel: submit токена вызывает credentials.set', async () => {
  const { stub, def } = capturePanel();
  const prompt = await def.actions.token({}, { locale: 'en' });
  assert.equal(prompt.type, 'prompt');
  assert.equal(prompt.fields[0].name, 'token');
  const result = await def.actions.token({}, {
    locale: 'en',
    value: { submitted: true, values: { token: 'new-token' } },
  });
  assert.equal(result.toast, 'Token saved');
  assert.equal(stub.credentialsStore.get('HA_MCP_TOKEN'), 'new-token');
  const removed = await def.actions.removeToken({}, { locale: 'en' });
  assert.equal(removed.toast, 'Token removed');
  assert.equal(stub.credentialsStore.has('HA_MCP_TOKEN'), false);
  await stub.dispose();
});

test('panel: removeToken без credentials → «настройки недоступны»', async () => {
  const stub = createStubContext({ mcpManager: true });
  const volatile = createVolatileConfig({ enabled: true, url: 'http://192.0.2.10:8123/api/mcp' });
  apply(stub.ctx, volatile.config);
  const def = stub.panels[0].def;
  const result = await def.actions.removeToken({}, { locale: 'ru' });
  assert.equal(result.toast, 'Настройки недоступны');
  await stub.dispose();
});

test('panel: после submit URL mutate + volatile-update коннектор видит новый url и включается', async () => {
  const restoreFetch = stubFetchOk();
  try {
  const stub = createStubContext({ credentials: true });
  // mutate в свой ns применяет ops к volatile-конфигу и эмитит
  // loader/volatile-update — как настоящий Cordis settings.
  const fields = { enabled: false, url: '', toolLoading: 'on-demand' };
  const volatile = {
    config: {},
    get: () => ({ ...fields }),
    set: (next) => Object.assign(fields, next),
  };
  for (const key of ['enabled', 'url', 'ssh', 'toolLoading', 'tokenKey', 'hubId']) {
    volatile.config[key] = { get: () => fields[key] };
  }
  stub.ctx.get = (name) => {
    if (name === 'mcpManager') return {
      register: (n, e) => { stub.registrations.set(n, cloneJson(e)); return () => stub.registrations.delete(n); },
      list: () => (stub.rows.has('mcp-server-home-assistant') ? [{ name: 'home-assistant', status: 'connected' }] : []),
    };
    if (name === 'settings') return {
      mutate: async (ns, ops) => {
        stub.mutates.push({ ns, ops: cloneJson(ops) });
        if (ns === 'home-assistant') {
          for (const op of ops) {
            if (op.op === 'set' && op.path.length === 1) volatile.set({ [op.path[0]]: op.value });
          }
          stub.ctx.emit('loader/volatile-update', [ops.map((op) => op.path)]);
        }
      },
    };
    if (name === 'credentials') return { describe: async () => ({ configured: false }) };
    if (name === 'configEditor') return {
      entries: () => [...stub.rows.values()].map((row) => ({ options: { id: row.id, config: row.config } })),
      insert: async (row) => { stub.rows.set(row.id, { id: row.id, name: row.name, config: cloneJson(row.config) }); },
      editRow: async (entry, change) => { const row = stub.rows.get(entry.options.id); if (row) row.config = cloneJson(change(row.config, {})); },
      remove: async (entry) => { stub.rows.delete(entry.options.id); },
    };
    return undefined;
  };
  apply(stub.ctx, volatile.config);
  const def = stub.panels[0].def;
  // включаем через форму URL
  const result = await def.actions.url({}, {
    locale: 'ru',
    value: { submitted: true, values: { url: 'http://192.0.2.79:8123/api/mcp' } },
  });
  assert.equal(result.toast, 'Сохранено');
  // volatile-update → reconcile → строка профиля создана с новым url и включена
  await waitFor(() => stub.rows.has('mcp-server-home-assistant'), { label: 'row after URL submit' });
  const row = stub.rows.get('mcp-server-home-assistant');
  assert.equal(row.config.url, 'http://192.0.2.79:8123/api/mcp');
  // панель видит обновлённое состояние
  let emitted = null;
  const stop = def.data({}, (payload) => { emitted = payload; }, { locale: 'ru' });
  assert.ok(emitted.summary.includes('http://192.0.2.79:8123/api/mcp'));
  assert.ok(!emitted.summary.includes('отключено'), 'коннектор включён');
  // единственный ожидаемый callout — «токен не задан» (credentials пустой)
  assert.ok(emitted.callout.includes('Токен не задан'));
  if (typeof stop === 'function') stop();
  await stub.dispose();
  } finally {
    restoreFetch();
  }
});

test('panel: sshHost/sshTarget формы и toggle submit', async () => {
  const { stub, def } = capturePanel({ config: { enabled: true, url: 'http://192.0.2.10:8123/api/mcp' } });
  const sshHostPrompt = await def.actions.sshHost({}, { locale: 'ru' });
  assert.equal(sshHostPrompt.fields.length, 3);
  assert.deepEqual(sshHostPrompt.fields.map((f) => f.name), ['sshHost', 'sshPort', 'identityFile']);
  const targetPrompt = await def.actions.sshTarget({}, { locale: 'ru' });
  assert.deepEqual(targetPrompt.fields.map((f) => f.name), ['remoteHost', 'remotePort', 'sshEnabled']);
  assert.equal(targetPrompt.fields[2].type, 'toggle');
  const result = await def.actions.sshTarget({}, {
    locale: 'ru',
    value: { submitted: true, values: { remoteHost: '192.0.2.10', remotePort: 8123, sshEnabled: true } },
  });
  assert.equal(result.toast, 'Сохранено');
  const own = stub.mutates.find((call) => call.ns !== 'mcp-hub');
  assert.ok(own);
  const paths = own.ops.map((op) => op.path.join('.'));
  assert.ok(paths.includes('ssh.remoteHost'));
  assert.ok(paths.includes('ssh.enabled'));
  await stub.dispose();
});

test('panel: removeConnector в direct-режиме отключает и снимает строку профиля', async () => {
  const { stub, connector, def } = capturePanel();
  await connector.reconcile();
  await waitFor(() => stub.rows.has('mcp-server-home-assistant'), { label: 'row creation' });
  const result = await def.actions.removeConnector({}, { locale: 'ru' });
  assert.equal(result.toast, 'Коннектор удалён');
  assert.ok(!stub.rows.has('mcp-server-home-assistant'));
  const own = stub.mutates.filter((call) => call.ns !== 'mcp-hub');
  assert.ok(own.some((call) => call.ops.some((op) => op.path.join('.') === 'enabled' && op.value === false)));
  await stub.dispose();
});