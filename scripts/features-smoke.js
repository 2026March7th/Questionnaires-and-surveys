const { runBrowser } = require('./browser-fixture');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const jsQR = require('jsqr');

runBrowser(async ({ context, read, baseURL }) => {
  const admin = await context.newPage();
  const user = await context.newPage();
  const password = 'browser-smoke-test';
  await admin.goto('/admin/');
  await admin.fill('#loginPwd', password);
  await admin.fill('#loginPwdConfirm', password);
  await admin.click('#loginBtn');
  await admin.waitForSelector('#mainPanel');
  const survey = {
    id: 'poll', title: '出行安排', type: 'survey', responseLimit: 22,
    questions: [
      { id: 'q', text: '选填', type: 'single', options: ['地铁', '其他'], required: false },
      { id: 'm', text: '日期', type: 'multiple', options: ['星期五','星期六'] }
    ],
    results: Array.from({ length: 21 }, (_, i) => ({
      id: 'r' + i, time: new Date(1700000000000 + 60000 * i).toISOString(),
      answers: { q: i === 20 ? { value: 1, other: '火车' } : 0, m: [0,1] }
    }))
  };
  const upcoming = { id: 'upcoming', type: 'vote', title: '下次活动', startsAt: '2099-01-01T00:00:00.000Z',
    questions: [{ id: 'a', text: '何时开始', type: 'single', options: ['早上','晚上'] }] };
  async function pick(items) {
    await admin.setInputFiles('#backupInput', {
      name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from('\uFEFF' + JSON.stringify({ items }))
    });
  }
  await pick([{ id: 'invalid' }]);
  await admin.waitForSelector('#toast.show');
  assert.equal(read().items.length, 0);
  await pick([survey, upcoming]);
  await admin.waitForSelector('#confirmModal.show');
  assert.match(await admin.innerText('#confirmDesc'), /2 个项目、21 份答卷/);
  assert.equal(read().items.length, 0);
  await admin.fill('#confirmPwd', password);
  await admin.click('#confirmBtn');
  await admin.click('#finalConfirmModal .btn-danger');
  await admin.waitForSelector('.item-card:nth-child(2)');
  await admin.click('#backupMenu summary');
  const download = admin.waitForEvent('download');
  await admin.click('[data-i18n=backupDownload]');
  const file = await download;
  assert.match(file.suggestedFilename(), /\.json$/);
  const backup = JSON.parse(fs.readFileSync(await file.path(), 'utf8'));
  assert.deepEqual(backup, { items: read().items });
  console.log('备份文件下载、带 BOM 的 JSON 预检、无效导入拦截、二次确认与恢复通过');

  await admin.click('.item-card .details');
  await admin.waitForSelector('#refresh:enabled');
  assert.equal(await admin.locator('.result-card').count(), 20);
  assert.match(await admin.innerText('#breakdown'), /20 · 95.2%/);
  await admin.locator('#pager button').last().click();
  assert.equal(await admin.locator('.result-card').count(), 1);
  await admin.fill('#answerSearch', '火车');
  assert.match(await admin.innerText('#answerCount'), /1 \/ 21/);
  assert.match(await admin.innerText('#breakdown'), /1 · 100%/);
  const exportFile = admin.waitForEvent('download');
  await admin.click('#saveCSV');
  const csv = fs.readFileSync(await (await exportFile).path(), 'utf8');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /其他 \(火车\)/);
  assert.doesNotMatch(csv, /"r19"|ipHash|requestId/);
  await admin.fill('#answerSearch', '不存在');
  assert.ok(await admin.isDisabled('#saveCSV'));
  await admin.fill('#answerSearch', '');
  console.log('答卷分页、单题统计、搜索、按筛选范围导出 CSV 通过');

  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  await admin.bringToFront();
  await admin.click('.item-card .share');
  await admin.waitForFunction(() => document.getElementById('toast').textContent.includes('参与链接已复制'));
  const link = await admin.evaluate(() => navigator.clipboard.readText());
  assert.equal(link, baseURL + '/survey.html?id=poll&lang=zh-CN');
  await admin.click('.item-card .qr');
  await admin.waitForSelector('#shareDialog[open]');
  const { png, pixels, size } = await admin.locator('#shareImage').evaluate(canvas => {
    const image = document.createElement('canvas');
    const size = image.width = image.height = canvas.width / 3;
    const ctx = image.getContext('2d');
    ctx.drawImage(canvas, 0, 0, size, size);
    return { png: canvas.toDataURL().split(',')[1], pixels: [...ctx.getImageData(0, 0, size, size).data], size };
  });
  assert.equal(jsQR(Uint8ClampedArray.from(pixels), size, size).data, link);
  const savingImage = admin.waitForEvent('download');
  await admin.click('#downloadShare');
  assert.equal(fs.readFileSync(await (await savingImage).path(), 'base64'), png);
  await admin.click('#dismissShare');
  console.log('二维码解码地址与原参与链接一致，下载 PNG 与画布逐字节一致');
  await admin.locator('.item-card .duplicate').nth(1).click();
  const draft = admin.locator('.item-card').nth(2);
  await draft.waitFor();
  assert.equal(await draft.locator('.share').count(), 0);
  assert.equal(await draft.locator('.qr').count(), 0);
  const duplicate = read().items[2];
  assert.equal(duplicate.status, 'draft');
  assert.equal(duplicate.startsAt, null);
  await admin.click('#statusFilters [data-state=draft]');
  assert.equal(await admin.locator('.item-card').count(), 1);
  await admin.fill('#search', '没有这个项目');
  assert.equal(await admin.locator('.item-card').count(), 0);
  await admin.fill('#search', '');
  await admin.click('#statusFilters [data-state=all]');
  assert.equal(await admin.locator('.item-card').count(), 3);
  assert.notEqual(duplicate.id, upcoming.id);
  assert.notEqual(duplicate.questions[0].id, upcoming.questions[0].id);
  await user.goto('/select.html?lang=en');
  await user.waitForSelector('.item-card:nth-child(2)');
  assert.equal(await user.locator('.item-card').count(), 2);
  await user.click('[data-filter=open]');
  assert.equal(await user.locator('.item-card').count(), 1);
  await user.click('[data-filter=vote]');
  assert.match(await user.innerText('.state'), /Not started/);
  await user.click('.item-card');
  await user.waitForSelector('#modalOverlay.show');
  assert.match(await user.innerText('#modal'), /Not started/);
  console.log('分享链接、复制草稿、列表筛选和未开放提示通过');

  for (const width of [320, 375, 768, 1280]) {
    await admin.setViewportSize({ width, height: 760 });
    assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'width ' + width);
  }
  await user.goto(link);
  await user.locator('.option').nth(1).click();
  await user.fill('.other-input.show', '撤回');
  await user.locator('.option').nth(1).click();
  assert.equal(await user.locator('.option.selected').count(), 0);
  await user.click('#btnNext');
  await user.locator('.option').first().click();
  await user.click('#btnNext');
  await user.waitForSelector('#modalOverlay.show .success');
  assert.deepEqual(read().items[0].results.at(-1).answers, { m: [0] });
  await user.goto(link);
  await user.waitForSelector('#modalOverlay.show');
  assert.match(await user.innerText('#modal'), /名额已满/);
  console.log('窄屏布局、可选单选撤回、最后一个名额及满额提示通过');
}).catch(error => { console.error(error); process.exitCode = 1; });
