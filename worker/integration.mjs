import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import auth from '../auth.js';

const script = readFileSync(new URL('./dist/worker.mjs', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('Worker • HTTPS、SQLite 持久化、并发限额、备份回滚与会话回收', async t => {
  const path = mkdtempSync(join(tmpdir(), 'survey-worker-'));
  const password = 'local-integration-only';
  const hash = await auth.hashPassword(password);
  function start() {
    return new Miniflare(convertV4MiniflareOptions({
      cf: false, resourcePersistencePath: path, workers: [{
        name: 'survey', modules: true, script,
        compatibilityDate: '2026-12-17', compatibilityFlags: ['nodejs_compat'],
        bindings: { WORKSPACE: 'primary', INITIAL_ADMIN_HASH: hash },
        durableObjects: { SURVEYS: { className: 'SurveyWorkspace', useSQLite: true } }
      }]
    }));
  }
  let mf = start();
  t.after(async () => {
    await mf.dispose();
    rmSync(path, { recursive: true, force: true });
  });
  let token;
  async function call(url, data, status = 200) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers['X-Auth-Token'] = token;
    const response = await mf.dispatchFetch('https://survey.test/api/' + url, {
      method: data === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(data)
    });
    const body = await response.json();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (status !== null) assert.equal(response.status, status, url + ' ' + (body.error || ''));
    return body;
  }
  const redirect = await mf.dispatchFetch('http://survey.test/admin/?a=b', { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), 'https://survey.test/admin/?a=b');
  const admin = await mf.dispatchFetch('https://survey.test/admin/');
  assert.equal(admin.status, 200);
  assert.match(await admin.text(), /admin/i);
  for (const name of ['ui.css', 'form.css']) {
    const styles = await mf.dispatchFetch('https://survey.test/' + name);
    assert.equal(styles.status, 200);
    assert.match(styles.headers.get('content-type'), /^text\/css/);
    assert.ok((await styles.text()).includes('var(--'));
  }
  const qr = await mf.dispatchFetch('https://survey.test/qr.js');
  assert.equal(qr.status, 200);
  assert.match(await qr.text(), /var qrcode/);
  assert.deepEqual(await call('version'), { version: pkg.version, runtime: 'worker' });
  assert.deepEqual(await call('admin/status'), { needSetup: false });
  await call('admin/setup', { password }, 409);
  token = (await call('admin/login', { password })).token;
  const initial = await call('admin/data');
  assert.equal(initial.runtime, 'worker');
  assert.deepEqual(initial.items, []);
  await call('admin/save', { data: { ...initial, freshStart: true } }, 400);
  const vote = { id: 'a', title: '投票', type: 'vote', responseLimit: 1,
    questions: [{ id: 'q', text: '地点', type: 'single', options: ['甲', '乙'] }] };
  const saved = (await call('admin/save', { data: { ...initial, items: [vote] } })).data;
  const result = { answers: { q: 0 }, requestId: '0'.repeat(32) };
  const votes = await Promise.all(['0','1','2'].map(n => call('submit/a',
    { result: { ...result, requestId: n.repeat(32) } }, null)));
  assert.equal(votes.filter(r => r.success).length, 1);
  assert.equal(votes.filter(r => r.code === 'FULL').length, 2);
  assert.equal((await call('items')).items[0].state, 'full');
  await mf.dispose();
  mf = start();
  const snapshot = await call('admin/data');
  assert.equal(snapshot.resultCount, 1);
  assert.deepEqual(snapshot.items[0].results[0].answers, result.answers);
  await call('admin/save', { operation: 'clear', clearId: 'a', data: saved }, 409);
  const verify = async () => (await call('admin/verify', { password })).verification;
  const verification = await verify();
  const empty = (await call('admin/save', { operation: 'clear', clearId: 'a', data: snapshot, verification })).data;
  assert.equal((await call('admin/data')).resultCount, 0);
  const restore = { operation: 'import', data: { ...empty, items: snapshot.items }, verification };
  await call('admin/save', restore, 403);
  restore.verification = await verify();
  const tooLarge = structuredClone(restore);
  tooLarge.data.items[0].description = 'x'.repeat(1900001);
  await call('admin/save', tooLarge, 413);
  assert.deepEqual(await call('admin/data'), empty);
  restore.verification = await verify();
  await call('admin/save', restore);
  assert.equal((await call('admin/data')).resultCount, 1);
  await call('admin/logout', {});
  await call('admin/data', undefined, 401);
});
