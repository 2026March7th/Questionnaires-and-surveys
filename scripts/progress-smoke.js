const { runBrowser } = require('./browser-fixture');
const assert = require('node:assert/strict');

runBrowser(async ({ context, read }) => {
  const user = await context.newPage();
  const api = context.request;
  const setup = await api.post('/api/admin/setup', { data: { password: 'local-only' } });
  const headers = { 'X-Auth-Token': (await setup.json()).token };
  const survey = { id: 'one', type: 'survey', title: '出行', requireUsername: true, questions: [
    { id: 'q1', type: 'single', text: '工具', options: ['其他','巴士'] },
    { id: 'q2', type: 'text', text: '说明' }
  ] };
  const vote = { id: 'two', type: 'vote', title: '活动', showResultsBefore: true, questions: [
    { id: 'q', type: 'multiple', text: '地点', options: ['甲','乙','丙'], maxVotes: 2 }
  ] };
  const save = async data => {
    const response = await api.post('/api/admin/save', { headers, data: { data } });
    assert.ok(response.ok());
    return (await response.json()).data;
  };
  const initial = await save({ items: [survey, vote] });
  const link = '/survey.html?id=one';
  await user.goto(link);
  await user.waitForSelector('.option');
  await user.fill('#usernameInput', '测试');
  await user.locator('.option').first().click();
  await user.reload();
  await user.waitForSelector('.option');
  assert.equal(await user.inputValue('#usernameInput'), '');
  assert.equal(await user.locator('.option.selected').count(), 0);
  await user.check('#rememberProgress');
  await user.fill('#usernameInput', '小王');
  await user.locator('.option').first().click();
  await user.fill('.other-input.show', '步行');
  await user.click('#btnNext');
  await user.fill('.text-input', '一行\n二行');
  await user.reload();
  await user.waitForSelector('.text-input');
  assert.equal(await user.inputValue('#usernameInput'), '小王');
  assert.equal(await user.inputValue('.text-input'), '一行\n二行');
  assert.match(await user.innerText('#progressNote'), /恢复/);
  await user.click('#btnPrev');
  assert.equal(await user.inputValue('.other-input.show'), '步行');
  await user.click('#btnNext');
  await user.route('**/api/submit/one', async route => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await user.click('#btnNext');
  await user.waitForSelector('#error.show');
  await user.reload();
  await user.waitForSelector('.text-input');
  await user.click('#btnNext');
  await user.waitForSelector('#modalOverlay.show .success');
  assert.equal(read().items[0].results.length, 1);
  await user.goto(link);
  await user.waitForSelector('.option');
  assert.equal(await user.isChecked('#rememberProgress'), false);
  assert.equal(await user.inputValue('#usernameInput'), '');
  console.log('默认不暂存、刷新恢复姓名与多行内容、断线重载不重复记票、成功清除通过');

  await user.goto('/vote.html?id=two&lang=en');
  await user.check('#rememberProgress');
  await user.locator('.candidate').nth(1).click();
  await user.reload();
  await user.waitForSelector('.candidate.selected');
  await user.click('#voteActions .btn-secondary');
  await user.waitForSelector('.result-actions .btn-secondary');
  assert.ok(!await user.isVisible('#rememberProgress'));
  await user.click('.result-actions .btn-secondary');
  await user.uncheck('#rememberProgress');
  await user.reload();
  await user.waitForSelector('.candidate');
  assert.equal(await user.locator('.candidate.selected').count(), 0);
  await user.check('#rememberProgress');
  await user.locator('.candidate').nth(2).click();
  initial.items[1].description = '新版本';
  await save(initial);
  await user.reload();
  await user.waitForSelector('.candidate');
  assert.equal(await user.locator('.candidate.selected').count(), 0);
  assert.ok(!await user.isChecked('#rememberProgress'));
  console.log('投票暂存隔离、主动取消、预览和问卷变更后丢弃旧进度通过');
}).catch(error => { console.error(error); process.exitCode = 1; });
