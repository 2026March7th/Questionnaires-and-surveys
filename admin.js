const { isDeepStrictEqual } = require('node:util');
const { hashPassword } = require('./auth');
const { ApiError, check, record, normalizeItems, importResults, preservesAnswers } = require('./items');

function resultCount(data) {
  return data.items.reduce((n, item) => n + (item.results?.length || 0), 0);
}

function snapshot(data) {
  return { items: data.items, freshStart: data.freshStart, revision: data.revision, resultCount: resultCount(data) };
}

function conflict() {
  throw new ApiError(409, 'STALE_DATA', '数据已更新，请刷新后再操作');
}

// 只有显式导入可以替换答卷。平时编辑只发送项目设置，合并写入前最新的结果。
function save(store, req, res) {
  const { data, operation = 'edit', clearId, verification } = req.body;
  const current = store.read();
  check(record(data) && ['edit', 'clear', 'import'].includes(operation));
  if ((data.revision ?? 0) !== current.revision) conflict();
  check(data.freshStart === undefined || typeof data.freshStart === 'boolean');
  const freshStart = data.freshStart ?? current.freshStart;
  const importing = operation === 'import';
  const clearing = operation === 'clear';
  const old = new Map(current.items.map(item => [item.id, item]));
  check(!clearing || old.has(clearId));
  check(data.items !== undefined || (!importing && (clearing || data.freshStart !== undefined)));
  const items = data.items === undefined ? current.items : normalizeItems(data.items);
  const ids = new Set(items.map(item => item.id));
  const deleting = current.items.some(item => !ids.has(item.id));

  const destructive = clearing || deleting || importing || freshStart !== current.freshStart;
  if (destructive) {
    const confirmation = req.session.confirmation;
    if (!confirmation || confirmation.expires <= Date.now() || confirmation.key !== verification) {
      throw new ApiError(403, 'VERIFY_REQUIRED', '请先验证管理员密码');
    }
    if ((clearing || deleting || importing) && data.resultCount !== resultCount(current)) conflict();
  }

  if (data.items !== undefined) {
    items.forEach((item, index) => {
      const prev = old.get(item.id);
      const input = data.items[index];
      if (importing) {
        item.results = importResults(item, input.results);
      } else {
        if (prev && input.password === undefined) item.password = prev.password;
        item.results = prev?.results || [];
        if (item.results.length && !preservesAnswers(prev, item)) {
          throw new ApiError(409, 'HAS_RESULTS', '已有答卷，不能删除题目、更换题型或改动已有选项');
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
    items.find(item => item.id === clearId).results = [];
  }
  if (destructive) delete req.session.confirmation;
  current.items = items;
  current.freshStart = freshStart;
  current.revision++;
  store.write(current);
  res.json({ success: true, data: snapshot(current) });
}

function registerAdmin(app, store, auth, route) {
  app.get('/api/admin/data', auth.admin, (req, res) => res.json(snapshot(store.read())));
  app.post('/api/admin/save', auth.admin, route(async (req, res) => {
    const { data, changePassword } = req.body;
    if (changePassword !== undefined) {
      check(record(changePassword) && Array.isArray(data?.items));
      const item = data.items.find(i => i?.id === changePassword.id);
      check(item);
      item.password = changePassword.password === null ? null : await hashPassword(changePassword.password);
    }
    // 密码派生是异步的，再次检查会话和最新数据，防止覆盖同时提交的答卷。
    auth.admin(req, res, () => save(store, req, res));
  }));
}

module.exports = { registerAdmin };
