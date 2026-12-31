/**
 * lib/skills.js — загрузка и регистрация навыков Home Assistant.
 *
 * Читает каталоги вида <dir>/<имя>/SKILL.md: простой YAML-frontmatter
 * (строки `key: value`, кавычки снимаются), тело — всё после закрывающего
 * `---`. Пустой или отсутствующий каталог — не ошибка.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Разобрать frontmatter + тело одного SKILL.md. */
export function parseSkillMarkdown(text, fallbackName) {
  const source = typeof text === 'string' ? text : '';
  let meta = {};
  let content = source;
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n[\s\S]*)$/.exec(source);
  if (match) {
    meta = parseSimpleYaml(match[1]);
    content = match[2];
  }
  const rawName = typeof meta.name === 'string' && meta.name.trim().length > 0
    ? meta.name.trim()
    : String(fallbackName ?? '');
  const name = SKILL_NAME_RE.test(rawName) ? rawName : '';
  const description = typeof meta.description === 'string' ? meta.description.trim() : '';
  const whenToUse = typeof meta.whenToUse === 'string' ? meta.whenToUse.trim() : '';
  return { name, description, content, whenToUse: whenToUse || undefined };
}

/** Простой YAML: строки `key: value`, поддержка кавычек (одинарные/двойные). */
export function parseSimpleYaml(text) {
  const result = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf(':');
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    if (key.length === 0) continue;
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/** Прочитать все каталоги <dir>/<имя> с SKILL.md. Ошибки чтения пропускаются. */
export async function loadSkills(dir) {
  const root = typeof dir === 'string' ? dir : '';
  if (root.length === 0) return [];
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const skills = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    let text;
    try {
      text = await fs.readFile(path.join(root, entry.name, 'SKILL.md'), 'utf8');
    } catch {
      continue;
    }
    const parsed = parseSkillMarkdown(text, entry.name);
    if (parsed.name.length > 0 && parsed.description.length > 0) {
      skills.push({ ...parsed, dir: path.join(root, entry.name) });
    }
  }
  return skills;
}

/**
 * Зарегистрировать навыки из <dir> через ctx.skills.register.
 * @returns массив disposer'ов (безопасных к вызову).
 */
/**
 * Зарегистрировать навыки из <dir> через ctx.skills.register.
 * @param control { disposed } — флаг выгрузки; index.js выставляет disposed=true
 *   при unload, и поздние регистрации в цикле сразу снимаются (без гонки).
 * @returns массив disposer'ов (безопасных к вызову).
 */
export function registerSkills(skillsService, dir, control = {}) {
  const disposers = [];
  if (!skillsService || typeof skillsService.register !== 'function') return disposers;
  void (async () => {
    let skills;
    try {
      skills = await loadSkills(dir);
    } catch {
      return;
    }
    for (const skill of skills) {
      try {
        const dispose = skillsService.register({
          name: skill.name,
          description: skill.description,
          content: skill.content,
          ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
          // resourceBase: каталог навыка — агент может читать references/
          // и другие ресурсы через skill tool (API dsh-skill: SkillResourceBase).
          ...(skill.dir ? { resourceBase: { kind: 'directory', path: skill.dir } } : {}),
          source: 'custom',
        });
        if (typeof dispose !== 'function') continue;
        if (control.disposed === true) {
          // disposeAll() уже отработал — снимаем только что зарегистрированное.
          try {
            dispose();
          } catch {
            // ignore
          }
          continue;
        }
        disposers.push(dispose);
      } catch {
        // Навык с невалидным именем/описанием пропускаем; остальные регистрируем.
      }
    }
  })();
  return disposers;
}
