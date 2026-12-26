import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { openSqlStore } from './sql-store.js';
import api from '../api.js';

test('旧表迁移后，目录、限额、请求重试和用户名检查无需读出整套答卷', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let fullReads = 0;
  const storage = {
    sql: {
      exec(query, ...args) {
        const statement = db.prepare(query);
        if (/SELECT data FROM responses WHERE item=\? ORDER BY seq/.test(query)) fullReads++;
        const rows = statement.all(...args);
        return { toArray: () => rows, one: () => rows[0], [Symbol.iterator]: () => rows.values() };
      }
    },
    transactionSync(callback) {
      db.exec('BEGIN');
      try { callback(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
  db.exec('CREATE TABLE settings(id INTEGER PRIMARY KEY,data TEXT NOT NULL);' +
    'CREATE TABLE responses(seq INTEGER PRIMARY KEY,item TEXT NOT NULL,data TEXT NOT NULL)');
  const item = { type: 'survey', id: 'a', title: '问卷', responseLimit: 1100, ipLimit: 1,
    requireUsername: true, preventDuplicateUsername: true, questions: [{ id: 'q', type: 'text', text: '姓名' }] };
  db.prepare('INSERT INTO settings VALUES(1,?)').run(JSON.stringify({ ipKey: 'test', items: [item] }));
  const insert = db.prepare('INSERT INTO responses(item,data) VALUES(?,?)');
  for (let i = 0; i < 1000; i++) {
    insert.run('a', JSON.stringify({ id: 'old' + i, username: 'Édition' + i, answers: { q: '历史答卷' } }));
  }
  const handle = api.createApi(openSqlStore(storage));
  assert.equal((await handle({ method: 'GET', path: 'items' })).items[0].state, 'open');
  function send(username, id) {
    return handle({ method: 'POST', path: 'submit/a', ip: '192.0.2.1',
      body: { result: { username, requestId: id.repeat(32), answers: { q: '新答卷' } } } });
  }
  await assert.rejects(send(' édition999 ', '1'), { code: 'DUPLICATE_USERNAME' });
  assert.ok((await send('新用户', '2')).success);
  assert.ok((await send('新用户', '2')).success);
  await assert.rejects(send('其他用户', '3'), { code: 'IP_LIMIT' });
  assert.equal(fullReads, 0);
  const stored = openSqlStore(storage).read().items[0].results;
  assert.equal(stored.length, 1001);
  assert.equal(stored[999].username, 'Édition999');
  assert.equal(stored.at(-1).username, '新用户');
});
