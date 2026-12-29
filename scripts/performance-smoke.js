// 在临时站点模拟大量项目和答卷，不访问真实服务，不写入用户数据。
// npm run bench:browser，启动方式及环境变量见 README。
const { runBrowser } = require('./browser-fixture');
const assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');
const { readFileSync } = require('node:fs');

const questions = Array.from({ length: 8 }, (_, q) => ({
  id: 'q' + q, type: 'single', text: '活动时段 ' + q, options: ['上午', '下午', '晚上']
}));
const results = Array.from({ length: 3000 }, (_, i) => ({
  id: 'r' + i, time: '2026-05-05T13:10:00.000Z',
  answers: Object.fromEntries(questions.map((q, j) => [q.id, (i + j) % 3]))
}));
const items = Array.from({ length: 500 }, (_, i) => ({
  id: 's' + i, title: '活动报名 ' + i, description: '请选择场次与时间',
  shortId: String(i).padStart(8, '0'), type: i % 2 ? 'vote' : 'survey', state: 'open',
  endsAt: '2099-01-01T00:00:00.000Z', questionCount: questions.length
}));
const stats = {};
async function measure(page, input, selector, queries) {
  return page.evaluate(({ input, selector, queries }) => {
    const el = document.querySelector(input);
    const runs = [];
    const count = document.querySelectorAll(selector).length;
    const layout = () => document.body.offsetHeight;
    layout();
    for (let i = 0; i < 4; i++) {
      for (const value of queries) {
        el.value = value;
        const start = performance.now();
        el.dispatchEvent(new Event('input', { bubbles: true }));
        layout();
        if (i) runs.push(performance.now() - start);
      }
    }
    runs.sort((a,b) => a - b);
    const ms = index => +runs[index].toFixed(1);
    return { count, samples: runs.length, medianMs: ms(Math.floor(runs.length / 2)), maxMs: ms(runs.length - 1) };
  }, { input, selector, queries });
}

runBrowser(async ({ context }) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    sessionStorage.setItem('admin_token', 'local-fixture');
    window.layoutShift = 0;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.layoutShift += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.route('**/api/items', route => route.fulfill({ json: { items, serverTime: Date.now() } }));
  await page.route('**/api/admin/data', route => route.fulfill({ json: {
    items: items.map((it, i) => ({ ...it, questions, results: i === 0 ? results : [] })), runtime: 'worker'
  } }));
  const queries = ['活', '活动', '活动报名 1', '活动报名 123', '不存在', ''];
  for (const [url, search] of [['/select.html', '#searchInput'], ['/admin/', '#search']]) {
    await page.goto(url);
    await page.waitForSelector('.item-card');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const metrics = await page.evaluate(() => ({
      dom: document.querySelectorAll('*').length,
      layoutShift: +window.layoutShift.toFixed(4),
      scripts: [...document.scripts].filter(s => s.src).map(s => new URL(s.src).pathname)
    }));
    const sizes = [url === '/admin/' ? 'admin/index.html' : 'select.html',
      ...metrics.scripts.map(p => p === '/qr.js' ? require.resolve('qrcode-generator') : p.slice(1)),
      ...await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].map(e => new URL(e.href).pathname.slice(1)))];
    metrics.gzipBytes = sizes.reduce((n, file) => n + gzipSync(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).length, 0);
    stats[url] = { ...metrics, ...await measure(page, search, '.item-card', queries) };
    await page.fill(search, '活动报名 499');
    assert.equal(await page.locator('.item-card').count(), 1);
    await page.fill(search, '');
  }
  await page.click('.item-card .details');
  await page.waitForSelector('#refresh:enabled');
  stats.report = await measure(page, '#answerSearch', '.result-card', ['上', '上午', 'r2', 'r20', '不存在', '']);
  assert.match(await page.innerText('#answerCount'), /3000 \/ 3000/);
  const item = {
    type: 'vote', id: 'options', version: 1, title: '偏好', state: 'open',
    questions: [{ id: 'q', type: 'multiple', text: '选出你喜欢的活动',
      options: Array.from({ length: 500 }, (_, i) => '活动 ' + i) }]
  };
  await page.route('**/api/item/options', route => route.fulfill({ json: item }));
  await page.goto('/vote.html?id=options');
  await page.waitForSelector('.candidate');
  stats.choices = await page.evaluate(() => {
    const choices = [...document.querySelectorAll('.candidate')];
    const observer = new MutationObserver(() => {});
    observer.observe(document.querySelector('.candidates'), { subtree: true, attributes: true });
    const times = [];
    for (let i = 0; i < 150; i++) {
      const start = performance.now();
      choices[i].click();
      void document.body.offsetHeight;
      times.push(performance.now() - start);
    }
    const edits = observer.takeRecords().length;
    observer.disconnect();
    times.sort((a, b) => a - b);
    return { edits, pressed: document.querySelectorAll('[aria-pressed=true]').length,
      medianMs: +times[75].toFixed(1), p95Ms: +times[142].toFixed(1) };
  });
  console.log(JSON.stringify(stats, null, 2));
  // 断言节点数和操作量，避免把某台电脑的计时当作其他设备的通过标准。
  assert.equal(stats['/select.html'].count, 20);
  assert.equal(stats['/admin/'].count, 20);
  assert.ok(!stats['/admin/'].scripts.includes('/qr.js'));
  assert.equal(stats.choices.pressed, 150);
  assert.ok(stats.choices.edits <= 450);
}).catch(error => { console.error(error); process.exitCode = 1; });
