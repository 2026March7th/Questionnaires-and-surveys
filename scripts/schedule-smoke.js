const { runBrowser } = require('./browser-fixture');
const assert = require('node:assert/strict');

runBrowser(async ({ context }) => {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const now = Date.UTC(2041, 1, 17, 10);
  const future = { id: 'a', shortId: '00001111', type: 'survey', title: '活动登记', description: '',
    questionCount: 1, state: 'scheduled', startsAt: new Date(now + 1800).toISOString() };
  const live = { ...future, state: 'open', version: 1, questions: [{ id: 'q', type: 'text', text: '题目' }] };
  let attempts = 0;
  await page.route('**/api/items', route => {
    attempts++;
    if (attempts === 1 || attempts === 4) return route.fulfill({ status: 503, json: { error: 'busy' } });
    return route.fulfill({ json: { serverTime: now, items: [attempts === 2 ? future : live] } });
  });
  await page.goto('/select.html');
  await page.waitForSelector('#emptyMsg');
  await page.waitForFunction(() => document.getElementById('emptyMsg').textContent.includes('失败'));
  await page.click('#reloadItems');
  await page.waitForSelector('.state.waiting');
  await page.fill('#searchInput', '登记');
  await page.click('[data-filter=open]');
  await page.waitForSelector('#noResults');
  await page.waitForSelector('.item-card');
  assert.match(await page.innerText('.state'), /收集中/);
  assert.equal(await page.inputValue('#searchInput'), '登记');
  await page.click('#reloadItems');
  await page.waitForSelector('#listWarning:not([hidden])');
  assert.equal(await page.locator('.item-card').count(), 1);
  await page.click('#reloadItems');
  await page.waitForSelector('#listWarning', { state: 'hidden' });
  assert.equal(await page.getAttribute('[data-filter=open]', 'aria-pressed'), 'true');
  let loads = 0;
  await page.route('**/api/item/a', route => route.fulfill({ json: {
    ...(loads++ === 0 ? future : live), serverTime: now
  } }));
  await page.click('.item-card');
  await page.waitForSelector('#modalOverlay.show');
  assert.match(await page.innerText('#modal'), /尚未开始/);
  await page.waitForSelector('.text-input');
  assert.equal(loads, 2);
  console.log('目录加载失败重试、自动开放、保留搜索和筛选、网络错误保留旧列表、等待页自动进入通过');
}).catch(error => { console.error(error); process.exitCode = 1; });
