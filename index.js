/**
 * @sh4de/dsh-home-assistant
 *
 * Cordis-плагин DSH: регистрирует MCP-сервер Home Assistant (Streamable HTTP,
 * URL http://<ha>:8123/api/mcp) и поставляет навыки HA.
 *
 * Режимы регистрации:
 *  - при наличии сервиса mcpHub (@sh4de/dsh-mcp-hub) — запись
 *    servers.home-assistant через settings.mutate (direct и/или ssh-апстрим);
 *  - иначе — прямая регистрация в ctx.mcpManager (только URL; SSH требует хаб).
 *
 * Токен хранится в credentials (HA_MCP_TOKEN) и никогда не попадает в конфиг
 * или логи: в заголовках — Credential-шаблон ${credential:HA_MCP_TOKEN}.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import z from '@deepseek-ai/schemastery';
import { createConnector } from './lib/connector.js';
import { registerSkills } from './lib/skills.js';
import { registerHomeAssistantPanel } from './panel.js';

export const name = '@sh4de/dsh-home-assistant';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SKILLS_DIR = path.join(HERE, 'skills');

/**
 * Схема конфига. url/enabled/toolLoading — volatile (редактируются из панели
 * DSH Go через settings.mutate и приходят как ref с .get()). tokenKey/hubId —
 * обычные поля с дефолтами. Все поля tolerate: z.any().default(...) — неверный
 * тип не роняет схему (нормализует normalizeSettings в lib/connector.js).
 */
export const Config = z.object({
  enabled: z.any().default(true).volatile(),
  url: z.any().default('').volatile(),
  ssh: z.any().default({}).volatile(),
  toolLoading: z.any().default('on-demand').volatile(),
  tokenKey: z.string().default('HA_MCP_TOKEN'),
  hubId: z.string().default('mcp-hub'),
});

function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** apply(ctx, config). Возвращает undefined; вся очистка — через ctx.effect. */
export function apply(ctx, config) {
  const log = {
    info: (message) => {
      try {
        ctx.logger?.info?.(message);
      } catch {
        // ignore
      }
    },
    warn: (message) => {
      try {
        ctx.logger?.warn?.(message);
      } catch {
        // ignore
      }
    },
  };

  const connector = createConnector(ctx, {
    getConfig: () => {
      // volatile-поля приходят как ref'ы (.get()) — их читает сам коннектор.
      return config;
    },
    log,
  });

  // Панель DSH Go — регистрируем сразу (видна даже без URL); внутри ctx.inject.
  registerHomeAssistantPanel(ctx, {
    getState: () => connector.getState(),
    actions: connector.actions,
    log,
  });

  // Навыки: без сервиса skills плагин работает дальше.
  const disposers = [];
  const skillsControl = { disposed: false };
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['skills'], (child) => {
        try {
          const service = child?.skills
            ?? (typeof child?.get === 'function' ? child.get('skills') : undefined);
          for (const dispose of registerSkills(service, SKILLS_DIR, skillsControl)) {
            disposers.push(dispose);
          }
        } catch (error) {
          log.warn(`home-assistant: cannot register skills: ${errorMessage(error)}`);
        }
      });
    }
  } catch (error) {
    log.warn(`home-assistant: cannot inject skills: ${errorMessage(error)}`);
  }

  // Подписки и очистка.
  let offVolatile = null;
  let offService = null;
  let offStatus = null;
  try {
    offVolatile = ctx.on('loader/volatile-update', () => {
      void connector.reconcile();
    });
  } catch (error) {
    log.warn(`home-assistant: cannot listen to loader/volatile-update: ${errorMessage(error)}`);
  }
  // mcp-manager/status: обновляем кэш статуса для панели (слушатель не падает).
  try {
    offStatus = ctx.on('mcp-manager/status', (serverName, status) => {
      try {
        connector.applyStatus(serverName, status);
      } catch {
        // ignore
      }
    });
  } catch (error) {
    log.warn(`home-assistant: cannot listen to mcp-manager/status: ${errorMessage(error)}`);
  }
  try {
    offService = ctx.on('internal/service', (serviceName, value) => {
      try {
        if (serviceName === 'mcpManager' || serviceName === 'mcpHub'
          || serviceName === 'settings' || serviceName === 'credentials') {
          void connector.reconcile();
        }
      } catch {
        // слушатель не должен падать
      }
    });
  } catch (error) {
    log.warn(`home-assistant: cannot listen to internal/service: ${errorMessage(error)}`);
  }

  return ctx.effect(() => {
    void connector.reconcile();
    return async () => {
      // Снимаем и прямую регистрацию, и НАШУ запись в хабе (createdByHub).
      await connector.dispose();
      skillsControl.disposed = true;
      for (const off of [offVolatile, offService, offStatus]) {
        try {
          if (typeof off === 'function') off();
        } catch {
          // ignore
        }
      }
      for (const dispose of disposers) {
        try {
          dispose();
        } catch {
          // ignore
        }
      }
    };
  });
}
