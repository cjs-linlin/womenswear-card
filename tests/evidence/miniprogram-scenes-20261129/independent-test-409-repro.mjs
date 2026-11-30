// 独立复现旧问卷409后切换revision时的提示边界；只使用临时fixture。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneFixture } from '../../miniprogram/scene-fixture.mjs';
import { mountPage, event } from '../../miniprogram/scene-harness.mjs';

test('independent observation: an open required form submitted after publication sync must request answer reconfirmation', async t => {
  const f = await sceneFixture(t), owner = await f.create('merchant');
  const { company, template, published } = await f.seed(owner);
  const { calls } = f.bridge();
  const page = mountPage('pages/card/index.js');
  t.after(() => page.onUnload());
  await page.onLoad({ card: published.card });
  page.selectTab(event({ tab: 'contact' }));
  await page.refreshContact();
  page.revealContact();
  for (const question of page.data.questions) page.setQuestionAnswer(question.id,
    question.type === 'multiple' ? [question.options[0]] : question.type === 'select' ? question.options[0] : '保留的旧答案');
  const oldRevision = page.data.contactRevision;
  await owner.request('/company/profile', { method: 'PUT', body: { ...company, description: '同步后的新简介' } });
  await owner.request(`/cards/templates/${template.id}/refresh`, { method: 'POST' });
  await owner.request(`/cards/templates/${template.id}/sync`, { method: 'POST' });
  await page.submitQuestionnaire();
  const observation = {
    revisionChanged: page.data.contactRevision !== oldRevision,
    questionnaireOpen: page.data.questionnaireOpen,
    draftRetained: page.data.answers.requirement === '保留的旧答案',
    questionnaireError: page.data.questionnaireError,
    contactError: page.data.contactError,
    contactPostCount: calls.filter(call => call.method === 'POST' && call.path.endsWith('/contact')).length,
    leads: f.inspector.prepare('SELECT COUNT(*) AS n FROM card_leads').get().n,
  };
  console.log(JSON.stringify(observation));
  assert.equal(observation.revisionChanged, true);
  assert.equal(observation.questionnaireOpen, true);
  assert.equal(observation.leads, 0);
  assert.match(observation.questionnaireError, /名片信息已更新.*确认答案/);
});
