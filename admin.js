const { isDeepStrictEqual } = require('node:util');
const { hashPassword } = require('./auth');
const { ApiError, check, record, normalizeItems, importResults, preservesAnswers } = require('./items');

function resultCount(data) {
  return data.items.reduce((n, item) => n + (item.results?.length || 0), 0);
}

function snapshot(data, store) {
  return { items: data.items, freshStart: data.freshStart, revision: data.revision,
    runtime: store.runtime || 'node', resultCount: resultCount(data) };
}

function conflict() {
  throw new ApiError(409, 'STALE_DATA', '数据已更新，请刷新后再操作');
}

function readBackup(raw) {
  const items = normalizeItems(raw);
  items.forEach((item, i) => { item.results = importResults(item, raw[i].results); });
  return items;
}

// 只有显式导入可以替换答卷。平时编辑只发送项目设置，合并写入前最新的结果。
function save(store, auth, req) {
  const { data, operation = 'edit', clearId } = req.body;
  const current = store.read();
  check(record(data) && ['edit', 'clear', 'import'].includes(operation));
  if ((data.revision ?? 0) !== current.revision) conflict();
  check(data.freshStart === undefined || typeof data.freshStart === 'boolean');
  const freshStart = data.freshStart ?? current.freshStart;
  check(!freshStart || store.runtime !== 'worker', '云端不支持重启清空');
  const importing = operation === 'import';
  const clearing = operation === 'clear';
  const old = new Map(current.items.map(item => [item.id, item]));
  check(!clearing || old.has(clearId));
  check(data.items !== undefined || (!importing && (clearing || data.freshStart !== undefined)));
  const items = importing ? readBackup(data.items) :
    data.items === undefined ? current.items : normalizeItems(data.items);
  const ids = new Set(items.map(item => item.id));
  const deleting = current.items.some(item => !ids.has(item.id));

  const destructive = clearing || deleting || importing || freshStart !== current.freshStart;
  if (!importing && (clearing || deleting) && record(data.expectedCounts)) {
    for (const item of current.items) {
      if ((item.id === clearId || !ids.has(item.id)) &&
        data.expectedCounts[item.id] !== (item.results?.length || 0)) conflict();
    }
  } else if ((clearing || deleting || importing) && data.resultCount !== resultCount(current)) {
    conflict();
  }

  if (data.items !== undefined) {
    items.forEach((item, index) => {
      const prev = old.get(item.id);
      const input = data.items[index];
      if (!importing) {
        if (prev && input.password === undefined) item.password = prev.password;
        item.results = prev?.results || [];
        if (item.results.length && !preservesAnswers(prev, item)) {
          throw new ApiError(409, 'HAS_RESULTS', '已有答卷，不能删除或改写原题、题型和已有选项');
        }
      }
      item.version = current.revision + 1;
      if (prev && !importing) {
        const { results, version = 0, ...fields } = prev;
        const { results: nextResults, version: nextVersion, ...nextFields } = item;
        if (isDeepStrictEqual(fields, nextFields)) item.version = version;
      }
    });
  }
  if (clearing) {
    check(ids.has(clearId));
    const target = items.find(item => item.id === clearId);
    target.results = [];
    target.version = current.revision + 1;
  }
  if (destructive) auth.consumeConfirmation(req);
  current.items = items;
  current.freshStart = freshStart;
  current.revision++;
  store.write(current, { importing, clearId: clearing ? clearId : null, deleting });
  return { success: true, data: snapshot(current, store) };
}

function adminEndpoints(store, auth) {
  return {
    'GET admin/data': req => {
      auth.admin(req);
      return snapshot(store.read(), store);
    },
    'POST admin/preview-import': req => {
      auth.admin(req);
      const items = readBackup(req.body.items);
      const current = store.read();
      return { items: items.length, results: resultCount({ items }), currentItems: current.items.length,
        currentResults: resultCount(current), revision: current.revision };
    },
    'POST admin/save': async req => {
      auth.admin(req);
      const { data, changePassword } = req.body;
      if (changePassword !== undefined) {
        check(record(changePassword) && Array.isArray(data?.items));
        const item = data.items.find(i => i?.id === changePassword.id);
        check(item);
        item.password = changePassword.password === null ? null : await hashPassword(changePassword.password);
        // 哈希计算期间，原会话可能已注销或被撤销。
        auth.admin(req);
      }
      return save(store, auth, req);
    }
  };
}

module.exports = { adminEndpoints };
