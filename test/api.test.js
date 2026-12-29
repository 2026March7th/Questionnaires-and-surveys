const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { createApp } = require('../server');

const legacy = pw => crypto.createHash('sha256').update(pw + 'survey_salt_2026').digest('hex');
const survey = {
  id: 'survey', type: 'survey', title: '问卷',
  questions: [
    { id: 'q1', type: 'single', text: '单选', options: ['A', '其他'] },
    { id: 'q2', type: 'text', text: '填空' },
    { id: 'q3', type: 'multiple', text: '多选', required: false, options: ['A', 'B'] }
  ]
};
const vote = {
  id: 'vote', type: 'vote', title: '投票', questions: [
    { id: 'q', type: 'multiple', text: '候选人', options: ['A', 'B', 'Other'], maxVotes: 2 }
  ]
};
const answers = { q1: 0, q2: '"原文" & <内容>' };

async function fixture(t, initial, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'survey-test-'));
  const dataFile = path.join(dir, 'data.json');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (initial) fs.writeFileSync(dataFile, JSON.stringify(initial));
  const server = createApp({ dataFile, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = async (url, body, headers = {}, status = 200) => {
    const resp = await fetch(base + '/api/' + url, {
      method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body)
    });
    const json = await resp.json();
    assert.equal(resp.status, status, url + ' ' + JSON.stringify(json));
    return json;
  };
  const credentials = { password: 'test-password' };
  const { token } = await request('admin/' + (initial ? 'login' : 'setup'), credentials);
  const headers = { 'X-Auth-Token': token };
  const admin = (url, body, status) => request('admin/' + url, body, headers, status);
  const save = async (data, extra = {}, status) => (await admin('save', { data, ...extra }, status)).data;
  const verify = async () => (await admin('verify', credentials)).verification;
  return { base, request, admin, save, verify, dataFile, credentials };
}

test('公开页面、后台、404 与 API 返回类型正确，运行数据和源码不作为静态资源', async t => {
  const { base, request } = await fixture(t);
  for (const url of ['/', '/admin', '/admin/', '/admin/index.html', '/select.html', '/survey.html',
    '/vote.html', '/client.js', '/participant.js', '/favicon.svg', '/ui.css', '/form.css']) {
    assert.equal((await fetch(base + url)).status, 200, url);
  }
  for (const url of ['/data.json', '/server.js', '/package.json', '/admin.js', '/missing/sub']) {
    const response = await fetch(base + url);
    assert.equal(response.status, 404);
    assert.match(await response.text(), /页面未找到/);
  }
  await request('missing', undefined, {}, 404);
  await request('item/missing', undefined, {}, 404);
  const response = await fetch(base + '/api/admin/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'INVALID_REQUEST');
});

test('首次设置、改密、原会话失效和退出', async t => {
  const { request, admin, credentials } = await fixture(t);
  assert.equal((await request('admin/status')).needSetup, false);
  await request('admin/setup', credentials, {}, 409);
  await request('admin/data', undefined, {}, 401);
  await request('admin/login', { password: 1234 }, {}, 401);
  await admin('verify', { password: 'wrong' }, 401);
  const other = await request('admin/login', credentials);
  const auth = await admin('change-password', { oldPassword: credentials.password, newPassword: 'next' });
  await admin('data', undefined, 401);
  await request('admin/data', undefined, { 'X-Auth-Token': other.token }, 401);
  await request('admin/login', credentials, {}, 401);
  const headers = { 'X-Auth-Token': auth.token };
  assert.equal('adminPassword' in (await request('admin/data', undefined, headers)), false);
  await request('admin/logout', {}, headers);
  await request('admin/data', undefined, headers, 401);
});

test('兼容旧版密码和答卷，重启清空保持管理员密码且只执行一次', async t => {
  const initial = { adminPassword: legacy('test-password'), freshStart: false, items: [
    { ...survey, password: legacy('访问'), results: [{ id: 'old', answers }] }
  ] };
  const { dataFile, admin, request, save, verify } = await fixture(t, initial);
  const data = await admin('data');
  assert.equal(data.items[0].results.length, 1);
  assert.ok((await request('item/survey/unlock', { password: '访问' })).accessToken);
  assert.match(JSON.parse(fs.readFileSync(dataFile)).adminPassword, /^scrypt:/);
  await save({ freshStart: true }, {}, 403);
  await save({ freshStart: true }, { verification: await verify() });
  createApp({ dataFile });
  const empty = await admin('data');
  assert.deepEqual(empty.items, []);
  assert.equal(empty.freshStart, false);
  await save({ ...empty, items: [survey] });
  createApp({ dataFile });
  assert.equal((await admin('data')).items.length, 1);
});

test('项目解锁仅对当前项目有效，更换密码立即失效，公开数据不包含答卷', async t => {
  const { request, save } = await fixture(t);
  const data = await save({ items: [survey, { ...vote, password: legacy('pw') }] },
    { changePassword: { id: 'survey', password: 'pw' } });
  const locked = await request('item/survey');
  assert.ok(locked.locked && locked.hasPassword);
  assert.equal(locked.questions, undefined);
  const payload = { result: { answers } };
  await request('submit/survey', payload, {}, 403);
  await request('item/survey/unlock', { password: 'bad' }, {}, 401);
  const view = await request('item/survey/unlock', { password: 'pw' });
  const headers = { 'X-Item-Token': view.accessToken };
  assert.deepEqual(view.questions[0].options, ['A', '其他']);
  await request('submit/vote', payload, headers, 403);
  await request('submit/survey', payload, headers);
  const detail = await request('item/survey', undefined, headers);
  for (const item of [locked, view, detail, ...(await request('items')).items]) {
    for (const key of ['results', 'password', 'ipHash', 'stats']) assert.equal(key in item, false);
    assert.equal(item.questionCount, item.type === 'survey' ? 3 : 1);
  }
  const changed = await save(data, { changePassword: { id: 'survey', password: 'new' } });
  await request('submit/survey', payload, headers, 403);
  await save(changed, { changePassword: { id: 'survey', password: null } });
  assert.ok((await request('item/survey')).questions);
});

test('必答、题型、下标、重复选项、其他文本及大小写重名均由服务端校验', async t => {
  const { request, admin, save } = await fixture(t);
  await save({ items: [{ ...survey, requireUsername: true, preventDuplicateUsername: true }] });
  const send = (a, username, status) => request('submit/survey', { result: {
    answers: a, username, id: 'client', time: 'client', fingerprint: 'client'
  } }, {}, status);
  for (const a of [{}, { q1: 0 }, { ...answers, q1: -1 }, { ...answers, q1: [1] },
    { ...answers, q1: 2 }, { ...answers, q2: '   ' }, { ...answers, q3: [1, 1] },
    { ...answers, q1: { value: 0, other: 'x' } }, { ...answers, extra: true }]) {
    await send(a, 'abc', 400);
  }
  await send(answers, ' ', 400);
  const valid = { ...answers, q1: { value: 1, other: '猫 & 狗' } };
  await send(valid, ' Abc ');
  assert.equal((await send(answers, 'abc', 409)).code, 'DUPLICATE_USERNAME');
  const [row] = (await admin('data')).items[0].results;
  assert.equal(row.username, 'Abc');
  assert.equal(row.fingerprint, undefined);
  assert.notEqual(row.id, 'client');
  assert.deepEqual(row.answers, valid);
});

test('投票上限、匿名汇总与提交前后可见性独立生效', async t => {
  const { request, save } = await fixture(t);
  const initial = await save({ items: [vote] });
  const send = (q, status) => request('submit/vote', { result: { answers: { q } } }, {}, status);
  await send([], 400);
  await send([0, 1, 2], 400);
  await send([0, 0], 400);
  const first = await send({ value: [0, 2], other: 'abc' });
  assert.deepEqual(first.stats, { total: 1, counts: { q: [1, 0, 1] } });
  assert.equal((await request('item/vote')).stats, undefined);
  initial.items[0].showResultsBefore = true;
  initial.items[0].showResultsAfter = false;
  const updated = await save(initial);
  assert.deepEqual((await request('item/vote')).stats, first.stats);
  assert.equal((await send([1])).stats, undefined);
  assert.deepEqual((await request('item/vote')).stats.counts.q, [1, 1, 1]);
  updated.items[0].showResultsBefore = false;
  await save(updated);
  assert.equal((await send([1])).stats, undefined);
  assert.equal((await request('item/vote')).stats, undefined);
});

test('并发提交不会超过 IP 限制，默认忽略转发头，不同项目分开计数', async t => {
  const { base, request, admin, save } = await fixture(t);
  await save({ items: [{ ...survey, ipLimit: 2 }, { ...vote, ipLimit: 1 }] });
  const responses = await Promise.all([1, 2, 3, 4].map(i =>
    fetch(base + '/api/submit/survey', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.' + i },
      body: JSON.stringify({ result: { answers, fingerprint: String(i) } })
    })));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 200, 429, 429]);
  await request('submit/vote', { result: { answers: { q: [0] } } });
  const data = await admin('data');
  assert.deepEqual(data.items.map(item => item.results.length), [2, 1]);
  assert.ok(!JSON.stringify(data).includes('127.0.0.1'));
});

test('后台普通编辑不丢新答卷，旧版本和会改写历史答案的编辑被拒绝', async t => {
  const { request, save, admin } = await fixture(t);
  const original = await save({ items: [survey] });
  const version = original.items[0].version;
  await request('submit/survey', { version, result: { answers } });
  original.items[0].title = '更新标题';
  const updated = await save(original);
  assert.equal(updated.items[0].results.length, 1);
  await save(original, {}, 409);
  await request('submit/survey', { version, result: { answers } }, {}, 409);
  updated.items[0].questions[0].options.reverse();
  await save(updated, {}, 409);
  assert.deepEqual((await admin('data')).items[0].questions[0].options, ['A', '其他']);
});

test('清空、删除和导入需二次验证，拒绝过期快照和不合法的备份', async t => {
  const { request, save, admin, verify } = await fixture(t);
  const data = await save({ items: [survey] });
  const clear = { operation: 'clear', clearId: 'survey' };
  await save(data, clear, 403);
  await save({ ...data, items: [] }, {}, 403);
  await request('submit/survey', { result: { answers } });
  const verification = await verify();
  await save(data, { ...clear, verification }, 409);
  const backup = await admin('data');
  const empty = await save(backup, { ...clear, verification });
  assert.equal(empty.items[0].results.length, 0);
  await save({ ...empty, items: [] }, { verification }, 403);
  const op = { operation: 'import', verification: await verify() };
  const restore = { ...empty, items: backup.items };
  const invalid = structuredClone(restore);
  invalid.items[0].results[0].answers.q1 = 6;
  await save(invalid, op, 400);
  const restored = await save(restore, op);
  assert.equal(restored.items[0].results.length, 1);
  const removed = await save({ ...restored, items: [] }, { verification: await verify() });
  assert.deepEqual(removed.items, []);
});

test('网络重试不重复计票，同一请求不能改写已记录的答案', async t => {
  const { admin, request, save } = await fixture(t);
  await save({ items: [{ ...vote, ipLimit: 1 }] });
  const result = { answers: { q: [1] }, requestId: 'a'.repeat(32) };
  const send = status => request('submit/vote', { result }, {}, status);
  const response = await send();
  assert.deepEqual(await send(), response);
  result.answers.q = [2];
  assert.equal((await send(409)).code, 'ALREADY_SUBMITTED');
  assert.equal((await admin('data')).items[0].results.length, 1);
});

test('显式信任本机反向代理时才按转发地址分别计算限额', async t => {
  const { request, save } = await fixture(t, null, { trustProxy: 'loopback' });
  await save({ items: [{ ...vote, ipLimit: 1 }] });
  const send = (ip, status) => request('submit/vote', { result: { answers: { q: [0] } } },
    { 'X-Forwarded-For': ip }, status);
  await send('192.0.2.1');
  await send('192.0.2.2');
  await send('192.0.2.1', 429);
});

test('无效项目不会污染存储，数据损坏后拒绝重置', async t => {
  const { dataFile, save, request } = await fixture(t);
  for (const items of [[survey, survey], [{ ...vote, questions: [] }], [{ ...survey, ipLimit: -1 }],
    [{ ...survey, questions: [survey.questions[0], survey.questions[0]] }],
    [{ ...vote, questions: [{ ...vote.questions[0], options: ['a'] }] }],
    [{ ...vote, questions: [{ ...vote.questions[0], options: ['a', ' '] }] }],
    [{ ...vote, questions: [survey.questions[1]] }]]) {
    await save({ items }, {}, 400);
  }
  assert.deepEqual((await request('items')).items, []);
  fs.writeFileSync(dataFile, '{bad');
  assert.throws(() => createApp({ dataFile }));
  await request('admin/setup', { password: 'newpass' }, {}, 500);
  assert.equal(fs.readFileSync(dataFile, 'utf8'), '{bad');
});

test('清空开始新一轮收集，清空前打开的表单不能把旧答案写回', async t => {
  const { request, save, admin, verify } = await fixture(t);
  const data = await save({ items: [survey, vote] });
  const version = data.items[0].version;
  const payload = { version, result: { answers, requestId: 'b'.repeat(32) } };
  await request('submit/survey', payload);
  const snap = await admin('data');
  const cleared = await save({ revision: snap.revision, resultCount: 1 },
    { operation: 'clear', clearId: 'survey', verification: await verify() });
  assert.equal(cleared.items[1].version, data.items[1].version);
  assert.equal((await request('submit/survey', payload, {}, 409)).code, 'STALE_ITEM');
  assert.equal((await admin('data')).resultCount, 0);
});

test('草稿不公开，未开始、截止和关闭状态由服务端判定，开放后才可作答', async t => {
  const { request, save } = await fixture(t);
  let data = await save({ items: [{ ...survey, status: 'draft' }] });
  assert.deepEqual((await request('items')).items, []);
  for (const route of ['item/survey', 'item/survey/unlock', 'submit/survey']) {
    await request(route, route === 'item/survey' ? undefined : { result: { answers } }, {}, 404);
  }
  const future = new Date(Date.now() + 3600000).toISOString();
  const past = new Date(Date.now() - 3600000).toISOString();
  for (const [settings, state] of [
    [{ status: 'closed' }, 'closed'], [{ status: 'open', startsAt: future }, 'scheduled'],
    [{ status: 'open', endsAt: past }, 'ended']
  ]) {
    data = await save({ ...data, items: [{ ...survey, ...settings }] });
    const detail = await request('item/survey');
    assert.equal(detail.state, state);
    assert.equal(detail.questions, undefined);
    assert.equal((await request('items')).items[0].state, state);
    assert.equal((await request('submit/survey', { result: { answers } }, {}, 409)).code, state.toUpperCase());
  }
  for (const invalid of [{ status: 'bad' }, { startsAt: future, endsAt: past }, { startsAt: '2025-12-30' },
    { endsAt: 'wrong' }, { responseLimit: 1.5 }]) {
    await save({ ...data, items: [{ ...survey, ...invalid }] }, {}, 400);
  }
  await save({ ...data, items: [{ ...survey, startsAt: past, endsAt: future }] });
  assert.equal((await request('item/survey')).state, 'open');
  await request('submit/survey', { result: { answers } });
});

test('收集上限在并发提交时仍精确，最后一票重试不重复计票', async t => {
  const { base, request, save, admin } = await fixture(t);
  await save({ items: [{ ...vote, responseLimit: 1 }] });
  const sends = [1, 2, 3].map(n => ({ result: { requestId: String(n).repeat(32), answers: { q: [0] } } }));
  const statuses = await Promise.all(sends.map(body => fetch(base + '/api/submit/vote', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }).then(r => r.status)));
  const winner = statuses.indexOf(200);
  assert.deepEqual(statuses.sort(), [200, 409, 409]);
  assert.equal((await request('item/vote')).state, 'full');
  const retry = await request('submit/vote', sends[winner]);
  assert.equal(retry.stats.total, 1);
  assert.equal((await admin('data')).resultCount, 1);
});

test('清空只核对目标收集数，另一项目新答卷不应阻塞，目标有新增则拒绝', async t => {
  const { save, request, verify, admin } = await fixture(t);
  await save({ items: [survey, vote] });
  await request('submit/survey', { result: { answers } });
  const before = await admin('data');
  await request('submit/vote', { result: { answers: { q: [0] } } });
  const cleared = await save({ revision: before.revision, resultCount: 1, expectedCounts: { survey: 1 } },
    { operation: 'clear', clearId: 'survey', verification: await verify() });
  assert.deepEqual(cleared.items.map(i => i.results.length), [0,1]);
  await request('submit/survey', { result: { answers } });
  await save({ revision: cleared.revision, resultCount: 1, expectedCounts: { survey: 0 } },
    { operation: 'clear', clearId: 'survey', verification: await verify() }, 409);
  assert.deepEqual((await admin('data')).items.map(i => i.results.length), [1,1]);
});

test('有答卷时禁止替换题干含义，仍可调整项目说明', async t => {
  const { save, request, admin } = await fixture(t);
  await save({ items: [survey] });
  await request('submit/survey', { result: { answers } });
  const before = await admin('data');
  const changed = structuredClone(before);
  changed.items[0].questions[1].text = '另一道题';
  await save(changed, {}, 409);
  before.items[0].description = '补充说明';
  const after = await save(before);
  assert.equal(after.items[0].description, '补充说明');
  assert.equal(after.items[0].questions[1].text, '填空');
  assert.equal(after.items[0].results[0].answers.q2, answers.q2);
});

test('导入预检复用写入校验，返回替换范围，不保存且不回传答案', async t => {
  const { save, request, admin } = await fixture(t);
  await save({ items: [survey] });
  await request('submit/survey', { result: { answers } });
  const before = await admin('data');
  const preview = await admin('preview-import', { items: [...before.items,vote] });
  assert.deepEqual(preview, { items: 2, results: 1, currentItems: 1, currentResults: 1, revision: before.revision });
  before.items[0].results[0].answers.q1 = 42;
  await admin('preview-import', { items: before.items }, 400);
  assert.equal((await admin('data')).items[0].results[0].answers.q1, 0);
});
