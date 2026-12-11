import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {withUiDependencies} from '../support/admin-ui-module-fixture.mjs';
import { resolveUiConfig, validateExpireAt, validateUiConfig } from '../../src/server/local-ui-config.mjs';

const source = withUiDependencies(await readFile(new URL('../../src/admin-web/app.js', import.meta.url), 'utf8'));
// Exercise the DOM-free helpers from the served script itself; no separate unserved browser module.
const helpers = runInNewContext(source.slice(0, source.indexOf('const byId ='))
  + '\n({ UI_PRESETS, CONFIG_TEXT_LIMITS, sceneUiConfig, uiConfigOverrides, expireAtDate, dateToExpireAt, configTextError })');
const plain = value => JSON.parse(JSON.stringify(value));

test('admin presets exactly match both backend presets and return independent drafts', () => {
  for (const scene of ['merchant', 'personal']) {
    assert.deepEqual(plain(helpers.UI_PRESETS[scene]), resolveUiConfig(scene));
    assert.deepEqual(plain(helpers.sceneUiConfig(scene)), resolveUiConfig(scene));
  }
  const first = helpers.sceneUiConfig('merchant');
  first.tabs.company = '另一个标题';
  assert.equal(helpers.sceneUiConfig('merchant').tabs.company, '介绍');
  assert.equal(helpers.sceneUiConfig(undefined).contact.questionnaireMode, 'required');
});

test('every browser text limit agrees with backend Unicode validation at both boundaries', () => {
  for (const [section, fields] of Object.entries(helpers.CONFIG_TEXT_LIMITS)) {
    for (const [key, maximum] of Object.entries(fields)) {
      for (const character of ['字', '😀']) {
        const valid = character.repeat(maximum), invalid = character.repeat(maximum + 1);
        assert.equal(helpers.configTextError(valid, maximum), '');
        assert.ok(helpers.configTextError(invalid, maximum));
        validateUiConfig({ [section]: { [key]: valid } });
        assert.throws(() => validateUiConfig({ [section]: { [key]: invalid } }), { status: 400 });
      }
      assert.ok(helpers.configTextError('  ', maximum));
      assert.equal(helpers.configTextError('  标题  ', maximum), '');
    }
  }
});

test('date input expires at the end of the chosen Beijing day and round-trips independently of host timezone', () => {
  assert.equal(helpers.dateToExpireAt(''), null);
  assert.equal(helpers.dateToExpireAt('2026-12-01'), '2026-12-01T15:59:59.999Z');
  assert.equal(helpers.expireAtDate('2026-12-01T16:00:00.000Z'), '2026-12-02');
  assert.equal(helpers.expireAtDate('2026-12-01T15:59:59.999Z'), '2026-12-01');
  assert.equal(helpers.expireAtDate(null), '');
  assert.equal(helpers.expireAtDate('bad'), '');
  for (const value of ['2026-12-01', '2028-02-29', '0001-01-01', '9999-12-31']) {
    const iso = helpers.dateToExpireAt(value);
    assert.equal(validateExpireAt(iso), iso);
    assert.equal(helpers.expireAtDate(iso), value);
  }
  for (const value of ['2026-02-30', '2026-02-29', '2026-13-01', '2026-1-1', '0000-01-01', '10000-01-01', 'bad']) {
    assert.throws(() => helpers.dateToExpireAt(value));
  }
});

test('saving a full draft replaces all sparse overrides and restoring defaults sends null', () => {
  const config = helpers.sceneUiConfig('merchant', { tabs: { company: '工作室' }, showcase: { showCode: false } });
  config.contact.questionnaireMode = 'optional';
  assert.deepEqual(plain(helpers.uiConfigOverrides('merchant', config)), {
    tabs: { company: '工作室' }, showcase: { showCode: false }, contact: { questionnaireMode: 'optional' },
  });
  assert.equal(helpers.uiConfigOverrides('merchant', helpers.sceneUiConfig('merchant')), null);
  assert.equal(helpers.uiConfigOverrides('personal', helpers.sceneUiConfig('personal')), null);
  const personal = helpers.sceneUiConfig('personal');
  personal.showcase.showCode = true;
  const overrides = plain(helpers.uiConfigOverrides('personal', personal));
  validateUiConfig(overrides);
  assert.deepEqual(resolveUiConfig('personal', overrides), plain(personal));
});
