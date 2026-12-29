// 将 Chromium 的站内请求交给真实 Worker 包并用内存中的独立 SQLite 库完成作答。
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import auth from '../auth.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const password = 'worker-browser-integration';
const hash = await auth.hashPassword(password);
const script = readFileSync(new URL('./dist/worker.mjs', import.meta.url), 'utf8');
const mf = new Miniflare(convertV4MiniflareOptions({
  cf: false, workers: [{
    name: 'local', modules: true, script,
    compatibilityDate: '2026-12-17', compatibilityFlags: ['nodejs_compat'],
    bindings: { WORKSPACE: 'test', INITIAL_ADMIN_HASH: hash },
    durableObjects: { SURVEYS: { className: 'SurveyWorkspace', useSQLite: true } }
  }]
}));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const context = await browser.newContext({ baseURL: 'https://survey.test' });
  context.setDefaultTimeout(10000);
  const errors = [];
  context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
  await context.route('**/*', async route => {
    const request = route.request();
    if (new URL(request.url()).origin !== 'https://survey.test') {
      errors.push('unexpected external request');
      return route.abort();
    }
    const response = await mf.dispatchFetch(request.url(), {
      method: request.method(), headers: request.headers(), body: request.postDataBuffer() ?? undefined
    });
    const headers = Object.fromEntries(response.headers);
    delete headers['content-encoding'];
    delete headers['content-length'];
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  });
  const admin = await context.newPage();
  await admin.goto('/admin/');
  await admin.fill('#loginPwd', password);
  await admin.click('#loginBtn');
  await admin.waitForSelector('#mainPanel');
  assert.ok(await admin.isHidden('#freshToggle'));
  await admin.click('[data-i18n=newSurvey]');
  await admin.fill('#editTitle', '云端验收');
  await admin.fill('#editItemPwd', '只在本地使用');
  await admin.fill('#editIpLimit', '1');
  await admin.click('#questionsEditor + button');
  await admin.selectOption('.question-editor select', 'text');
  await admin.fill('.question-editor .form-group input', '意见');
  await admin.click('#saveItemBtn');
  await admin.click('.item-card .qr');
  await admin.waitForSelector('#shareDialog[open]');
  const link = await admin.inputValue('#shareURL');
  assert.match(link, /^https:\/\/survey\.test\/survey\.html\?id=item_[a-z0-9]+&lang=zh-CN$/);
  await admin.click('#dismissShare');
  const user = await context.newPage();
  await user.setViewportSize({ width: 360, height: 800 });
  for (let attempt = 0; attempt < 2; attempt++) {
    await user.goto(link);
    await user.fill('#pwdGateInput', '只在本地使用');
    await user.click('#pwdGateBtn');
    await user.fill('.text-input', '保存后的答卷\n第 ' + attempt + ' 次');
    await user.click('#btnNext');
    if (attempt === 0) {
      await user.waitForSelector('#modalOverlay.show .success');
    } else {
      await user.waitForSelector('#error.show');
      assert.match(await user.innerText('#error'), /上限|次数/);
    }
  }
  await admin.reload();
  await admin.click('.item-card .details');
  await admin.waitForSelector('#refresh:enabled');
  assert.equal(await admin.locator('.result-card').count(), 1);
  assert.match(await admin.innerText('.answer-row'), /第 0 次/);
  await admin.click('[data-i18n=logout]');
  await admin.waitForSelector('#loginPage');
  assert.deepEqual(errors, []);
  console.log('Worker 实包浏览器回归通过：后台登录、加密问卷、二维码、IP 限额、答卷回读和登出');
} finally {
  await browser?.close();
  await mf.dispose();
}
