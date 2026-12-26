const crypto = require('node:crypto');
const { createAuth } = require('./auth');
const { adminEndpoints } = require('./admin');
const { collectionState } = require('./collection');
const { ApiError, check, record, summary, publicItem, statistics, submit } = require('./items');
const { version } = require('./package.json');

function apiError(err, route) {
  if (err instanceof ApiError) {
    const body = { code: err.code, error: err.message };
    if (err.code === 'NEED_SETUP') body.needSetup = true;
    return { status: err.status, body };
  }
  if (err.status >= 400 && err.status < 500) {
    return { status: err.status, body: { code: 'INVALID_REQUEST', error: '请求格式错误或内容过大' } };
  }
  console.error(JSON.stringify({ level: 'error', code: err.code || err.name, route }));
  return { status: 500, body: { code: 'SERVER_ERROR', error: '服务器错误，请检查数据或稍后重试' } };
}

function find(data, id) {
  const item = data.items.find(i => i.id === id);
  if (!item || item.status === 'draft') throw new ApiError(404, 'NOT_FOUND', '项目不存在');
  return item;
}

// 两种运行环境共享校验和业务逻辑，所有异步验证完成后再读取当前快照。
function createApi(store) {
  const auth = createAuth(store);
  const endpoints = {
    ...auth.endpoints,
    ...adminEndpoints(store, auth),
    'GET version': () => ({ version, runtime: store.runtime || 'node' }),
    'GET items': () => ({ serverTime: Date.now(), items: store.read().items.filter(i => i.status !== 'draft').map(summary) })
  };

  async function unlock(req, item) {
    if (!item.password || collectionState(item) !== 'open') return publicItem(item);
    const scope = 'item/' + item.id;
    await auth.verify(req, req.body.password, item.password, scope);
    const latest = find(store.read(), item.id);
    if (collectionState(latest) !== 'open') return summary(latest);
    if (latest.password !== item.password) throw new ApiError(409, 'STALE_ITEM', '项目已变更，请刷新页面');
    return { ...publicItem(latest), accessToken: auth.issue(scope, item.password) };
  }

  function saveAnswer(req, data, item) {
    if (!auth.accessible(req, item)) throw new ApiError(403, 'LOCKED', '请先验证项目密码');
    if (req.body.version !== undefined && req.body.version !== (item.version || 0)) {
      throw new ApiError(409, 'STALE_ITEM', '项目已变更，请刷新页面');
    }
    data.ipKey ||= crypto.randomBytes(32).toString('hex');
    const ip = req.ip.replace(/^::ffff:/, '');
    const ipHash = crypto.createHmac('sha256', data.ipKey).update(item.id + '/' + ip).digest('hex');
    const row = submit(item, req.body.result, ipHash);
    if (row) store.write(data, { append: { item, row } });
    const stats = item.type === 'vote' && item.showResultsAfter !== false ? statistics(item) : undefined;
    return { success: true, stats };
  }

  return async function handle(req) {
    auth.sweep();
    if (req.method === 'POST') check(record(req.body));
    const route = req.method + ' ' + req.path.replace(/\/$/, '');
    if (Object.hasOwn(endpoints, route)) return endpoints[route](req);
    const parts = /^(GET item|POST item|POST submit)\/([A-Za-z0-9_-]{1,128})(\/unlock)?$/.exec(route);
    if (!parts || (parts[1] === 'POST item') !== !!parts[3]) {
      throw new ApiError(404, 'NOT_FOUND', '接口不存在');
    }
    const data = store.read();
    const item = find(data, parts[2]);
    if (parts[1] === 'POST item') return unlock(req, item);
    if (parts[1] === 'POST submit') return saveAnswer(req, data, item);
    if (collectionState(item) !== 'open') return summary(item);
    if (!auth.accessible(req, item)) return { ...summary(item), locked: true };
    return publicItem(item);
  };
}

module.exports = { createApi, apiError };
