const express = require('express');
const path = require('node:path');
const { openStore } = require('./storage');
const { createApi, apiError } = require('./api');
const { staticFiles } = require('./public-files');

function createApp({ dataFile = path.join(__dirname, 'data.json'), trustProxy = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('trust proxy', trustProxy);
  const store = openStore(dataFile);
  const handle = createApi(store);

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    res.set('X-Frame-Options', 'DENY');
    next();
  });

  for (const [url, file] of Object.entries(staticFiles)) {
    app.get(url, (req, res) => res.sendFile(path.join(__dirname, file)));
  }
  app.get('/qr.js', (req, res) => res.sendFile(require.resolve('qrcode-generator')));

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  }, express.json({ limit: '10mb' }), (req, res, next) => {
    handle({
      method: req.method === 'HEAD' ? 'GET' : req.method,
      path: req.path.slice(1), body: req.body, ip: req.ip,
      adminToken: req.get('X-Auth-Token'), itemToken: req.get('X-Item-Token')
    }).then(data => res.json(data)).catch(next);
  });
  app.use((req, res) => res.status(404).sendFile(path.join(__dirname, '404.html')));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const { status, body } = apiError(err, req.method);
    res.status(status).json(body);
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
