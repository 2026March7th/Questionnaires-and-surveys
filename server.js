const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const { openStore } = require('./storage');
const { createAuth } = require('./auth');
const { registerAdmin } = require('./admin');
const { ApiError, check, record, summary, publicItem, statistics, submit } = require('./items');

const route = handler => (req, res, next) => handler(req, res).catch(next);

function createApp({ dataFile = path.join(__dirname, 'data.json'), trustProxy = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('trust proxy', trustProxy);
  const store = openStore(dataFile);
  const auth = createAuth(store);

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    res.set('X-Frame-Options', 'DENY');
    next();
  });

  // 只公开前端文件，避免将数据文件、依赖和服务端源码作为静态资源提供。
  const send = file => (req, res) => res.sendFile(path.join(__dirname, file));
  app.get('/', send('index.html'));
  app.get(['/admin', '/admin/index.html'], send('admin/index.html'));
  for (const file of ['index.html', 'select.html', 'vote.html', 'survey.html', '404.html',
    'client.js', 'participant.js', 'favicon.svg', 'robots.txt']) {
    app.get('/' + file, send(file));
  }

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  }, auth.sweep, express.json({ limit: '10mb' }), (req, res, next) => {
    if (req.method === 'POST') check(record(req.body));
    next();
  });

  auth.register(app, route);
  registerAdmin(app, store, auth, route);

  function find(data, id) {
    const item = data.items.find(i => i.id === id);
    if (!item) throw new ApiError(404, 'NOT_FOUND', '项目不存在');
    return item;
  }

  app.get('/api/items', (req, res) => res.json({ items: store.read().items.map(summary) }));

  app.get('/api/item/:id', (req, res) => {
    const item = find(store.read(), req.params.id);
    if (!auth.accessible(req, item)) return res.json({ ...summary(item), locked: true });
    res.json(publicItem(item));
  });

  app.post('/api/item/:id/unlock', route(async (req, res) => {
    const item = find(store.read(), req.params.id);
    if (!item.password) return res.json(publicItem(item));
    const scope = 'item/' + item.id;
    await auth.verify(req, req.body.password, item.password, scope);
    const latest = find(store.read(), item.id);
    if (latest.password !== item.password) throw new ApiError(409, 'STALE_ITEM', '项目已变更，请刷新页面');
    res.json({ ...publicItem(latest), accessToken: auth.issue(scope, item.password) });
  }));

  app.post('/api/submit/:id', (req, res) => {
    const data = store.read();
    const item = find(data, req.params.id);
    if (!auth.accessible(req, item)) throw new ApiError(403, 'LOCKED', '请先验证项目密码');
    if (req.body.version !== undefined && req.body.version !== (item.version || 0)) {
      throw new ApiError(409, 'STALE_ITEM', '项目已变更，请刷新页面');
    }
    data.ipKey ||= crypto.randomBytes(32).toString('hex');
    const ip = req.ip.replace(/^::ffff:/, '');
    const ipHash = crypto.createHmac('sha256', data.ipKey).update(item.id + '/' + ip).digest('hex');
    const inserted = submit(item, req.body.result, ipHash);
    const stats = item.type === 'vote' && item.showResultsAfter !== false ? statistics(item) : undefined;
    if (inserted) store.write(data);
    res.json({ success: true, stats });
  });

  app.use('/api', (req, res) => res.status(404).json({ code: 'NOT_FOUND', error: '接口不存在' }));
  app.use((req, res) => res.status(404).sendFile(path.join(__dirname, '404.html')));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ApiError) return res.status(err.status).json({ code: err.code, error: err.message });
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ code: 'INVALID_REQUEST', error: '请求格式错误或内容过大' });
    }
    console.error(JSON.stringify({ level: 'error', code: err.code || err.name, route: req.route?.path }));
    res.status(500).json({ code: 'SERVER_ERROR', error: '服务器错误，请检查数据文件或稍后重试' });
  });
  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT 无效');
  const app = createApp({ trustProxy: process.env.TRUST_PROXY || false });
  const server = app.listen(port, () => {
    const base = 'http://localhost:' + server.address().port;
    console.log('客户端 ' + base + '\n管理面板 ' + base + '/admin');
  });
}

module.exports = { createApp };
