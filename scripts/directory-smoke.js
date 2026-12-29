const { runBrowser } = require('./browser-fixture');
const assert = require('node:assert/strict');

runBrowser(async ({ context }) => {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.setViewportSize({ width: 320, height: 620 });
  const items = Array.from({ length: 50 }, (_, i) => ({
    type: 'survey', id: 's' + i, title: '活动报名 ' + i, description: '示例', questionCount: 1,
    state: 'open', shortId: String(i).padStart(8, '0')
  }));
  items.push({ ...items[0], id: 'b', title: '春游地点', type: 'vote' });
  let requests = 0;
  await page.route('**/api/items', route => {
    requests++;
    return route.fulfill({ json: { items } });
  });
  await page.goto('/select.html');
  await page.waitForSelector('.item-card');
  await page.fill('#searchInput', '报名');
  await page.click('[data-filter=survey]');
  await page.click('#projectPager button:last-child');
  await page.selectOption('#langSelect', 'en');
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  assert.equal(await page.inputValue('#searchInput'), '报名');
  assert.equal(await page.getAttribute('[data-filter=survey]', 'aria-pressed'), 'true');
  assert.match(await page.innerText('#projectPager'), /Previous\s*2 \/ 3/);
  assert.equal(await page.innerText('.item-name'), '活动报名 20');
  assert.match(await page.innerText('.item-meta'), /1 question · ID/);
  assert.match(await page.getAttribute('.item-card', 'href'), /lang=en/);
  assert.equal(new URL(page.url()).search, '?lang=en');
  await page.fill('#searchInput', 'unmatched');
  await page.selectOption('#langSelect', 'zh-TW');
  assert.match(await page.innerText('#noResults'), /搜尋和篩選/);
  await page.click('#resetFilters');
  assert.equal(await page.inputValue('#searchInput'), '');
  assert.equal(await page.getAttribute('[data-filter=all]', 'aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'searchInput');
  assert.equal(await page.innerText('.item-name'), '活动报名 0');
  assert.equal(requests, 1);
  console.log('列表无刷新切换三种语言，页码、输入、筛选及参与链接正确，无匹配时可一次重置');

  const now = Date.UTC(2041, 1, 17, 10);
  const scheduled = { ...items[0], state: 'scheduled', startsAt: new Date(now + 2000).toISOString() };
  let attempts = 0;
  await page.route('**/api/items', route => {
    attempts++;
    if (attempts === 2) return route.fulfill({ status: 503, json: { error: 'busy' } });
    return route.fulfill({ json: { serverTime: now, items: [attempts === 1 ? scheduled : items[0]] } });
  });
  await page.goto('/select.html');
  await page.waitForSelector('.state.waiting');
  await page.click('#reloadItems');
  await page.waitForSelector('#listWarning');
  await page.selectOption('#langSelect', 'en');
  assert.equal(await page.innerText('#reloadItems'), 'Retry');
  assert.match(await page.innerText('#listWarning'), /Could not load/);
  await page.waitForSelector('.state:not(.waiting)');
  assert.equal(await page.innerText('.state'), 'Open');
  assert.equal(await page.isVisible('#listWarning'), false);
  assert.equal(attempts, 3);
  console.log('手动刷新失败后保留服务器计划，定时重新加载，恢复后清除警告');

  await page.clock.install();
  const response = await page.goto('/missing?lang=en');
  assert.equal(response.status(), 404);
  assert.equal(await page.innerText('h1'), 'Page not found');
  assert.equal(await page.getAttribute('#home', 'href'), '/?lang=en');
  await page.click('#stay');
  await page.clock.runFor(11000);
  assert.match(page.url(), /missing/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto('/missing?lang=zh-TW');
  assert.equal(await page.innerText('h1'), '找不到頁面');
  await page.clock.runFor(11000);
  await page.waitForURL('**/?lang=zh-TW');
  assert.equal(await page.getAttribute('html', 'lang'), 'zh-TW');
  console.log('404 多语言、窄屏布局、取消跳转及倒计时回到对应语言首页通过');
}).catch(error => { console.error(error); process.exitCode = 1; });
