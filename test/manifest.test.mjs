import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const c = pkg.dshGo.contributes;

test('манифест: 2 composer.actions с insert-эффектами', () => {
  assert.equal(c['composer.actions'].length, 2);
  const [overview, check] = c['composer.actions'];
  assert.equal(overview.id, 'ha-overview');
  assert.equal(check.id, 'ha-check');
  for (const action of [overview, check]) {
    assert.equal(typeof action.label.ru, 'string');
    assert.equal(typeof action.label.en, 'string');
    assert.equal(typeof action.label.zh, 'string');
    // лимит composerAction = 10 символов
    for (const label of Object.values(action.label)) {
      assert.ok(label.length <= 10, `label «${label}» ≤ 10`);
    }
    assert.equal(action.effect.type, 'insert');
    assert.ok(action.effect.text.includes('Home Assistant'));
  }
  assert.ok(overview.effect.text.includes('обзор'));
  assert.ok(check.effect.text.includes('repairs'));
  // ru-лейбл胶囊 ≤10: «Проблемы» (вариант «Проблемы HA» — 11, не проходит лимит)
  assert.equal(check.label.ru, 'Проблемы');
});

test('манифест: 2 emptyState.starters с теми же текстами', () => {
  assert.equal(c['emptyState.starters'].length, 2);
  const [overview, check] = c['emptyState.starters'];
  assert.equal(overview.icon, 'home');
  assert.equal(check.icon, 'warning');
  for (const starter of [overview, check]) {
    assert.equal(typeof starter.title.ru, 'string');
    assert.equal(typeof starter.subtitle.ru, 'string');
    // лимиты: starterTitle 20, starterSubtitle 40
    for (const label of Object.values(starter.title)) assert.ok(label.length <= 20);
    for (const label of Object.values(starter.subtitle)) assert.ok(label.length <= 40);
    assert.equal(starter.effect.type, 'insert');
  }
  assert.equal(overview.effect.text, c['composer.actions'][0].effect.text);
  assert.equal(check.effect.text, c['composer.actions'][1].effect.text);
});
