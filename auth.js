const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { ApiError, check } = require('./items');

const scrypt = promisify(crypto.scrypt);
const token = () => crypto.randomBytes(32).toString('hex');
const day = 24 * 60 * 60 * 1000;

async function hashPassword(password, minLength = 1) {
  check(typeof password === 'string' && password.trim() && password.length >= minLength && password.length <= 1024,
    '密码长度不符合要求', 'BAD_PASSWORD');
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 32);
  return 'scrypt:' + salt + ':' + key.toString('hex');
}

async function matches(password, hash) {
  if (!hash || typeof password !== 'string' || !password || password.length > 1024) return false;
  if (hash.startsWith('scrypt:')) {
    const [, salt, expected] = hash.split(':');
    return crypto.timingSafeEqual(await scrypt(password, salt, 32), Buffer.from(expected, 'hex'));
  }
  // 兼容 2.0 的管理员和项目密码。
  const old = crypto.createHash('sha256').update(password + 'survey_salt_2026').digest('hex');
  return old === hash;
}

function createAuth(store) {
  const sessions = new Map();
  const failures = new Map();

  function issue(scope, password) {
    const key = token();
    sessions.set(key, { scope, password, expires: Date.now() + day });
    return key;
  }

  function get(key, scope) {
    const session = sessions.get(key);
    if (session && session.scope === scope && session.expires > Date.now()) return session;
  }

  function admin(req, res, next) {
    const session = get(req.get('X-Auth-Token'), 'admin');
    if (!session || session.password !== store.read().adminPassword) {
      throw new ApiError(401, 'UNAUTHORIZED', '请重新登录');
    }
    req.session = session;
    next();
  }

  function accessible(req, item) {
    return !item.password || get(req.get('X-Item-Token'), 'item/' + item.id)?.password === item.password;
  }

  async function verify(req, password, hash, scope = 'admin') {
    const key = req.ip + '/' + scope;
    let limit = failures.get(key);
    if (!limit || limit.expires <= Date.now()) {
      limit = { count: 0, expires: Date.now() + 60000 };
      failures.set(key, limit);
    }
    if (limit.count >= 10) throw new ApiError(429, 'RATE_LIMIT', '尝试次数过多，请稍后再试');
    limit.count++;
    if (!await matches(password, hash)) {
      throw new ApiError(401, 'WRONG_PASSWORD', '密码错误');
    }
    failures.delete(key);
  }

  function register(app, route) {
    app.get('/api/admin/status', (req, res) => res.json({ needSetup: !store.read().adminPassword }));

    app.post('/api/admin/setup', route(async (req, res) => {
      if (store.read().adminPassword) throw new ApiError(409, 'ALREADY_SETUP', '密码已设置');
      const hash = await hashPassword(req.body.password, 4);
      const data = store.read();
      if (data.adminPassword) throw new ApiError(409, 'ALREADY_SETUP', '密码已设置');
      data.adminPassword = hash;
      store.write(data);
      res.json({ success: true, token: issue('admin', hash) });
    }));

    app.post('/api/admin/login', route(async (req, res) => {
      const hash = store.read().adminPassword;
      if (!hash) return res.status(400).json({ error: '尚未设置密码', needSetup: true });
      await verify(req, req.body.password, hash);
      const upgraded = hash.startsWith('scrypt:') ? hash : await hashPassword(req.body.password);
      const data = store.read();
      check(data.adminPassword === hash, '密码已更改，请重新登录');
      if (upgraded !== hash) {
        data.adminPassword = upgraded;
        store.write(data);
      }
      res.json({ success: true, token: issue('admin', upgraded) });
    }));

    app.post('/api/admin/verify', admin, route(async (req, res) => {
      await verify(req, req.body.password, req.session.password);
      req.session.confirmation = { key: token(), expires: Date.now() + 5 * 60000 };
      res.json({ success: true, verification: req.session.confirmation.key });
    }));

    app.post('/api/admin/change-password', admin, route(async (req, res) => {
      await verify(req, req.body.oldPassword, req.session.password);
      const hash = await hashPassword(req.body.newPassword, 4);
      const data = store.read();
      check(get(req.get('X-Auth-Token'), 'admin') === req.session && data.adminPassword === req.session.password);
      data.adminPassword = hash;
      store.write(data);
      for (const [key, session] of sessions) {
        if (session.scope === 'admin') sessions.delete(key);
      }
      res.json({ success: true, token: issue('admin', hash) });
    }));

    app.post('/api/admin/logout', (req, res) => {
      sessions.delete(req.get('X-Auth-Token'));
      res.json({ success: true });
    });
  }

  // 惰性清理，避免测试或进程退出时仍持有定时器。
  let nextSweep = 0;
  function sweep(req, res, next) {
    const now = Date.now();
    if (now >= nextSweep) {
      for (const map of [sessions, failures]) {
        for (const [key, value] of map) if (value.expires <= now) map.delete(key);
      }
      nextSweep = now + 60000;
    }
    next();
  }

  return { admin, accessible, issue, verify, register, sweep };
}

module.exports = { createAuth, hashPassword };
