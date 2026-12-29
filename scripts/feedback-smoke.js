// 在同一项目上模拟并发新增答卷和慢响应，再对照编辑预览、正式作答及窄屏错误位置。
const { runBrowser } = require('./browser-fixture');
const assert = require('node:assert/strict');

runBrowser(async ({ context }) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 620 });
  const item = {
    id: 'mix', shortId: '12345678', title: '春游', state: 'open', type: 'vote', version: 1, questionCount: 3,
    requireUsername: true,
    questions: [
      { id: 'q', type: 'multiple', text: '游玩地点', maxVotes: 1, required: true, options: ['图书馆', '其他', '校园'] },
      { id: 'time', type: 'single', text: '出发时间', required: false, options: ['上午', '下午'] },
      { id: 'walk', type: 'single', text: '备选方案', required: true, options: Array.from({ length: 28 }, (_, i) => '行程 ' + i) }
    ]
  };
  const snapshot = n => ({
    runtime: 'worker', resultCount: n, revision: 1, items: [{ ...item,
      results: Array.from({ length: n }, (_, k) => ({
        id: 'row' + (k + 1), time: '2026-09-12T11:12:00.000Z', answers: { q: [0], walk: k }
      }))
    }]
  });
  let entries = 1;
  let requests = 0;
  let writes = 0;
  page.on('request', req => { if (req.method() === 'POST') writes++; });
  await page.addInitScript(() => sessionStorage.setItem('admin_token', 'fixture'));
  await page.route('**/api/admin/data', route => {
    requests++;
    return route.fulfill({ json: snapshot(entries) });
  });
  await page.route('**/api/item/mix', route => route.fulfill({ json: item }));
  await page.goto('/admin/');
  await page.waitForSelector('.item-card');
  entries = 2;
  await page.click('.details');
  await page.waitForSelector('#refresh:enabled');
  assert.equal(requests, 2);
  assert.match(await page.innerText('#answerCount'), /2 \/ 2/);
  await page.click('#summary > summary');
  await page.fill('#answerSearch', '行程');
  assert.equal(await page.locator('#breakdown *').count(), 0);

  let unblock;
  const loading = new Promise(resolve => { unblock = resolve; });
  await page.route('**/api/admin/data', async route => {
    await loading;
    await route.fulfill({ json: snapshot(3) });
  }, { times: 1 });
  await page.click('#refresh');
  await page.fill('#answerSearch', '图书馆');
  await page.locator('#answerSearch').evaluate(el => el.setSelectionRange(1, 2));
  unblock();
  await page.waitForSelector('#refresh:enabled');
  assert.deepEqual(await page.evaluate(() => {
    const box = document.activeElement;
    return [box.id, box.selectionStart, box.selectionEnd];
  }), ['answerSearch', 1, 2]);
  assert.match(await page.innerText('#answerCount'), /3 \/ 3/);
  assert.equal(await page.locator('#breakdown *').count(), 0);
  await page.fill('#answerSearch', '行程 2');
  await page.click('#summary > summary');
  await page.waitForSelector('#breakdown section');
  assert.match(await page.innerText('#answerCount'), /1 \/ 3/);
  assert.match(await page.innerText('#breakdown'), /1 · 100%/);
  console.log('查看答卷时刷新最新回复，慢刷新保留选区，折叠统计不渲染，展开后重算通过');

  let sendNewCount;
  const pending = new Promise(resolve => { sendNewCount = resolve; });
  await page.route('**/api/admin/data', async route => {
    await pending;
    await route.fulfill({ json: snapshot(4) });
  }, { times: 1 });
  await page.route('**/api/admin/verify', route => route.fulfill({ json: { verification: 'fixture' } }));
  let saves = 0;
  await page.route('**/api/admin/save', route => { saves++; return route.abort(); });
  await page.click('#refresh');
  await page.click('#clearResults');
  assert.match(await page.innerText('#confirmDesc'), /3 份/);
  sendNewCount();
  await page.waitForSelector('#refresh:enabled');
  await page.fill('#confirmPwd', 'fixture');
  await page.click('#confirmBtn');
  await page.click('#finalConfirmModal .btn-danger');
  await page.waitForSelector('#toast.show');
  assert.match(await page.innerText('#toast'), /数据已更新/);
  assert.equal(saves, 0);
  assert.equal(writes, 1);
  writes = 0;
  console.log('清空确认过程中新增答卷，中止操作且未发出保存请求');

  await page.click('.item-actions button');
  await page.click('#previewQuestions');
  const q0 = page.locator('#previewDialog fieldset').first();
  const q1 = page.locator('#previewDialog fieldset').nth(1);
  const primary = q0.locator('input[type=checkbox]').first();
  const other = q0.locator('input[type=checkbox]').nth(1);
  await primary.click();
  await other.click();
  assert.equal(await q0.locator('input:checked').count(), 1);
  assert.ok(await primary.isChecked());
  assert.ok(await q0.locator('.preview-other').isHidden());
  assert.match(await q0.locator('.preview-limit').innerText(), /最多可选 1 项/);
  await primary.click();
  await other.click();
  await q0.locator('.preview-other').fill('园区');
  await other.click();
  assert.ok(await q0.locator('.preview-other').isHidden());
  assert.equal(await q0.locator('.preview-other').inputValue(), '');
  await q1.locator('input').first().click();
  await q1.locator('input').first().click();
  assert.equal(await q1.locator('input:checked').count(), 0);
  await page.keyboard.press('Escape');
  const type = page.locator('.qe-header select').nth(1);
  await page.selectOption('#editType', 'survey');
  await type.selectOption('text');
  await page.selectOption('#editType', 'vote');
  await page.selectOption('#editType', 'survey');
  assert.equal(await type.inputValue(), 'text');
  await type.selectOption('single');
  assert.deepEqual(await page.locator('.question-editor').nth(1).locator('.option-row input')
    .evaluateAll(inputs => inputs.map(input => input.value)), ['上午', '下午']);
  assert.equal(writes, 0);
  console.log('预览遵守限票、可选单选撤回和其他选项联动，未发送写入请求');

  async function errorVisible(pattern) {
    const el = page.locator('#error.show');
    assert.match(await el.innerText(), pattern);
    const rect = await el.boundingBox();
    assert.ok(rect.y >= 0 && rect.y + rect.height <= page.viewportSize().height);
    assert.equal(await page.locator('[aria-errormessage=error]').count(), 1);
  }
  await page.goto('/vote.html?id=mix');
  await page.click('#btnSubmit');
  await errorVisible(/第 1 题/);
  const choices = page.locator('.candidate');
  await choices.first().click();
  await choices.nth(1).click();
  await errorVisible(/最多可选 1 项/);
  assert.equal(await page.locator('.candidate.selected').count(), 1);
  await choices.first().click();
  await choices.nth(2).click();
  assert.ok(await page.isHidden('#error'));
  assert.equal(await page.innerText('.candidate.selected'), '校园');
  await choices.last().click();
  await page.click('#btnSubmit');
  await errorVisible(/用户名/);
  await page.fill('#usernameInput', '报名测试');
  assert.ok(await page.isHidden('#error'));
  assert.equal(writes, 0);
  console.log('手机长投票缺答、超限、用户名提示均在视口内，修正后提示消失且选项序号正确');
}).catch(error => { console.error(error); process.exitCode = 1; });
