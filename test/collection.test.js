const { test } = require('node:test');
const assert = require('node:assert/strict');
const { collectionState } = require('../collection');

test('收集对开始时刻含边界，对截止时刻不含边界，草稿和暂停优先于日期', () => {
  const start = Date.UTC(2026, 2, 7);
  const end = start + 60000;
  const item = { startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() };
  assert.equal(collectionState(item, start - 1), 'scheduled');
  assert.equal(collectionState(item, start), 'open');
  assert.equal(collectionState(item, end - 1), 'open');
  assert.equal(collectionState(item, end), 'ended');
  assert.equal(collectionState({ ...item, status: 'draft' }, start), 'draft');
  assert.equal(collectionState({ ...item, status: 'closed' }, start), 'closed');
});
