const { runBrowser } = require('./browser-fixture');
const assert = require('node:assert/strict');

runBrowser(async ({ context, read }) => {
  const p = await context.newPage();
  const req = context.request;
  const password = 'fixture-only';
  const { token } = await (await req.post('/api/admin/setup', { data: { password } })).json();
  const items = Array.from({ length: 43 }, (_, i) => ({
    id: 's' + i, title: '活动报名 ' + i, type: 'survey',
    questions: [{ id: 'q', type: 'single', text: '首选时段', options: ['上午', '晚上'] }]
  }));
  const res = await req.post('/api/admin/save', { headers: { 'X-Auth-Token': token }, data: { data: { items } } });
  assert.ok(res.ok());
  const data = await res.json();
  const submit = await req.post('/api/submit/s0', { data: {
    result: { answers: { q: 0 } }, version: data.data.items[0].version
  } });
  assert.ok(submit.ok());

  await p.setViewportSize({ width: 360, height: 680 });
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.goto('/');
  await p.locator('[name=lang]:checked').focus();
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.getAttribute('html', 'lang'), 'zh-TW');
  await p.click('#btnConfirm');
  await p.waitForSelector('.item-card');
  const cards = p.locator('.item-card');
  const nextPage = p.locator('#projectPager button').last();
  assert.equal(await cards.count(), 20);
  await nextPage.click();
  await nextPage.click();
  assert.equal(await cards.count(), 3);
  assert.equal(await nextPage.isDisabled(), true);
  await p.click('#reloadItems');
  await p.waitForSelector('#reloadItems:enabled');
  assert.match(await cards.first().innerText(), /报名 40/);
  await p.fill('#searchInput', '报名 31');
  assert.equal(await cards.count(), 1);
  assert.match(await cards.first().innerText(), /报名 31/);
  assert.ok(await p.isHidden('#projectPager'));
  await p.fill('#searchInput', '');
  assert.match(await cards.first().innerText(), /报名 0/);
  console.log('键盘切换语言、43 项目录翻页、刷新保留页码、跨页搜索和清空搜索通过');

  let qrLoads = 0;
  await p.route('**/qr.js', route => ++qrLoads === 1 ? route.abort() : route.continue());
  await p.goto('/admin/');
  await p.fill('#loginPwd', password);
  await p.click('#loginBtn');
  await p.waitForSelector('.item-card');
  assert.equal(qrLoads, 0);
  await p.click('.item-card .qr');
  await p.waitForSelector('#toast.show');
  assert.equal(qrLoads, 1);
  await p.click('.item-card .qr');
  await p.waitForSelector('#shareDialog[open]');
  assert.equal(qrLoads, 2);
  await p.click('#dismissShare');
  await p.click('.item-card .details');
  await p.waitForSelector('#refresh:enabled');
  await p.fill('#answerSearch', '上午');
  await p.route('**/api/admin/data', route => route.fulfill({ status: 503, json: { error: 'busy' } }), { times: 1 });
  await p.click('#refresh');
  await p.waitForSelector('#refresh:enabled');
  assert.equal(await p.locator('.result-card').count(), 1);
  assert.equal(await p.inputValue('#answerSearch'), '上午');
  await p.click('#refresh');
  await p.waitForSelector('#refresh:enabled');
  assert.equal(await p.locator('.result-card').count(), 1);
  await nextPage.click();
  assert.match(await cards.first().innerText(), /报名 20/);
  await p.fill('#search', '活动');
  await p.click('[data-i18n=newSurvey]');
  assert.ok(await p.evaluate(() => document.activeElement.id === 'editTitle'));
  await p.keyboard.press('Tab');
  assert.ok(await p.evaluate(() => document.activeElement.closest('#editModal') !== null));
  const nameSwitch = p.locator('.toggle:has(#editRequireUsername)');
  const duplicateSwitch = p.locator('.toggle:has(#editDupUsername)');
  assert.ok(await duplicateSwitch.isDisabled());
  await nameSwitch.press('Space');
  assert.equal(await nameSwitch.getAttribute('aria-checked'), 'true');
  assert.ok(await duplicateSwitch.isEnabled());
  await duplicateSwitch.press('Enter');
  assert.equal(await duplicateSwitch.getAttribute('aria-checked'), 'true');
  await nameSwitch.press('Enter');
  assert.equal(await duplicateSwitch.getAttribute('aria-checked'), 'false');
  assert.ok(await duplicateSwitch.isDisabled());
  console.log('二维码按需请求和重试、后台翻页、刷新失败保留答卷及搜索、编辑窗口焦点和键盘开关通过');

  await p.fill('#editTitle', '周末安排');
  await p.click('#questionsEditor + button');
  await p.fill('.question-editor .form-group input', '日期');
  await p.fill('.option-row input', '周六');
  await p.click('.batch-toggle');
  const text = '周日\n下周 & <待定>';
  await p.fill('.batch textarea', text);
  await p.click('#questionsEditor + button');
  const questions = p.locator('.question-editor');
  await questions.first().locator('.move-down').click();
  assert.equal(await questions.last().locator('.batch textarea').inputValue(), text);
  await questions.first().locator('.qe-header .btn-del').click();
  await p.click('.batch-toggle');
  await p.click('#saveItemBtn');
  assert.equal(read().items.length, 43);
  assert.ok(await p.isVisible('.batch textarea'));
  assert.equal(await p.inputValue('.batch textarea'), text);
  await p.click('.batch-add');
  await p.click('#saveItemBtn');
  await p.waitForSelector('#editModal', { state: 'hidden' });
  assert.equal(await p.inputValue('#search'), '');
  assert.equal(await cards.count(), 4);
  assert.match(await cards.last().innerText(), /周末安排/);
  assert.deepEqual(read().items[43].questions[0].options, ['周六', '周日', '下周 & <待定>']);
  await p.click('[data-state=open]');
  await p.fill('#search', '周末');
  await p.click('.item-card .item-actions button');
  await p.selectOption('#editStatus', 'draft');
  await p.click('#saveItemBtn');
  await p.waitForSelector('#editModal', { state: 'hidden' });
  assert.equal(await p.getAttribute('[data-state=all]', 'aria-pressed'), 'true');
  assert.equal(await p.inputValue('#search'), '周末');
  assert.equal(await cards.count(), 1);
  console.log('批量选项在增删、排序、隐藏后保留，未应用时拦截保存，跨页定位和切换草稿保留匹配搜索通过');

  const options = Array.from({ length: 35 }, (_, i) => 'Choice ' + i);
  const item = { type: 'survey', id: 'long', version: 1, title: 'Preferences', state: 'open',
    questions: [
      { id: 'f', type: 'single', text: 'First question', options },
      { id: 's', type: 'single', text: 'Second question', options: options.slice(0, 25) }
    ] };
  await p.route('**/api/item/long', route => route.fulfill({ json: item }));
  async function inView(selector) {
    const rect = await p.locator(selector).boundingBox();
    assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= p.viewportSize().height, selector);
  }
  await p.goto('/survey.html?id=long');
  await p.locator('.option').last().click();
  await p.click('#btnNext');
  await inView('.question-text');
  assert.match(await p.innerText('#pageIndicator'), /2 \/ 2/);
  await p.click('#btnPrev');
  await inView('.question-text');
  assert.equal(await p.locator('.option.selected').count(), 1);

  item.type = 'vote';
  item.showResultsBefore = true;
  item.stats = { total: 10, counts: { f: Array(35).fill(0), s: Array(25).fill(0) } };
  item.stats.counts.f[0] = 1;
  item.questions[0].options[0] = 'Long answer '.repeat(8);
  await p.goto('/vote.html?id=long');
  await p.click('#voteActions .btn-secondary');
  await p.waitForSelector('.result-header');
  await inView('.result-header');
  assert.ok(await p.locator('.bar-label').first().evaluate(e => e.clientWidth >= e.scrollWidth && e.clientHeight >= e.scrollHeight));
  assert.match(await p.locator('.bar-numbers').first().innerText(), /10%/);
  await p.click('.result-actions .btn-secondary');
  await inView('.vote-item:first-child .vote-item-header');
  assert.equal(await p.evaluate(() => document.getAnimations().length), 0);
  console.log('长问卷前进和返回、长投票预览和返回、完整选项和低比例显示通过');
}).catch(error => { console.error(error); process.exitCode = 1; });
