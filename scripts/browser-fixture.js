// 可选浏览器回归。使用独立的临时数据文件和浏览器上下文。
const { chromium } = require('playwright');
const { createApp } = require('../server');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

async function runBrowser(scenario) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'survey-ui-'));
  const dataFile = path.join(dir, 'data.json');
  const read = () => JSON.parse(fs.readFileSync(dataFile));
  const server = createApp({ dataFile }).listen(0, '127.0.0.1');
  let browser;
  try {
    await once(server, 'listening');
    const baseURL = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
    const context = await browser.newContext({ baseURL });
    context.setDefaultTimeout(12000);
    const errors = [];
    context.on('page', page => {
      page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    });
    await scenario({ context, read, baseURL, dir });
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { runBrowser };
