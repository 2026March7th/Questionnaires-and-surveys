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
  const sessions = store.sessions || new Map();
  const failures = store.failures || new Map();
  const adminHash = () => store.read().adminPassword;
  const digest = key => crypto.createHash('sha256').update(key).digest('hex');

  function issue(scope, password) {
    const key = token();
    sessions.set(digest(key), { scope, password, expires: Date.now() + day });
    return key;
  }

  function get(key, scope) {
    if (!key) return;
    const session = sessions.get(digest(key));
    if (session && session.scope === scope && session.expires > Date.now()) return session;
  }

  function admin(req) {
    const session = get(req.adminToken, 'admin');
    if (!session || session.password !== adminHash()) {
      throw new ApiError(401, 'UNAUTHORIZED', '请重新登录');
    }
    return session;
  }

  function accessible(req, item) {
    return !item.password || get(req.itemToken, 'item/' + item.id)?.password === item.password;
  }

  async function verify(req, password, hash, scope = 'admin') {
    const key = digest(req.ip + '/' + scope);
    let limit = failures.get(key);
    if (!limit || limit.expires <= Date.now()) limit = { count: 0, expires: Date.now() + 60000 };
    if (limit.count >= 10) throw new ApiError(429, 'RATE_LIMIT', '尝试次数过多，请稍后再试');
    limit.count++;
    failures.set(key, limit);
    if (!await matches(password, hash)) {
      throw new ApiError(401, 'WRONG_PASSWORD', '密码错误');
    }
    failures.delete(key);
  }

  function consumeConfirmation(req) {
    const session = admin(req);
    if (!session.confirmation || session.confirmation.expires <= Date.now() ||
      req.body.verification !== session.confirmation.key) {
      throw new ApiError(403, 'VERIFY_REQUIRED', '请先验证管理员密码');
    }
    delete session.confirmation;
    sessions.set(digest(req.adminToken), session);
  }

  const endpoints = {
    'GET admin/status': () => ({ needSetup: !adminHash() }),

    'POST admin/setup': async req => {
      if (adminHash()) throw new ApiError(409, 'ALREADY_SETUP', '密码已设置');
      const hash = await hashPassword(req.body.password, 4);
      const data = store.read();
      if (data.adminPassword) throw new ApiError(409, 'ALREADY_SETUP', '密码已设置');
      data.adminPassword = hash;
      store.write(data);
      return { success: true, token: issue('admin', hash) };
    },

    'POST admin/login': async req => {
      const hash = adminHash();
      if (!hash) throw new ApiError(400, 'NEED_SETUP', '尚未设置密码');
      await verify(req, req.body.password, hash);
      const upgraded = hash.startsWith('scrypt:') ? hash : await hashPassword(req.body.password);
      const data = store.read();
      check(data.adminPassword === hash, '密码已更改，请重新登录');
      if (upgraded !== hash) {
        data.adminPassword = upgraded;
        store.write(data);
      }
      return { success: true, token: issue('admin', upgraded) };
    },

    'POST admin/verify': async req => {
      await verify(req, req.body.password, admin(req).password);
      const session = admin(req);
      session.confirmation = { key: token(), expires: Date.now() + 5 * 60000 };
      sessions.set(digest(req.adminToken), session);
      return { success: true, verification: session.confirmation.key };
    },

    'POST admin/change-password': async req => {
      const session = admin(req);
      await verify(req, req.body.oldPassword, session.password);
      const hash = await hashPassword(req.body.newPassword, 4);
      check(admin(req).password === session.password);
      const data = store.read();
      data.adminPassword = hash;
      store.write(data);
      for (const [key, active] of sessions) {
        if (active.scope === 'admin') sessions.delete(key);
      }
      return { success: true, token: issue('admin', hash) };
    },

    'POST admin/logout': req => {
      if (req.adminToken) sessions.delete(digest(req.adminToken));
      return { success: true };
    }
  };

  let nextSweep = 0;
  function sweep() {
    const now = Date.now();
    if (now >= nextSweep) {
      for (const map of [sessions, failures]) {
        if (map.removeExpired) map.removeExpired(now);
        else for (const [key, value] of map) if (value.expires <= now) map.delete(key);
      }
      nextSweep = now + 60000;
    }
  }

  return { admin, accessible, issue, verify, consumeConfirmation, endpoints, sweep };
}

module.exports = { createAuth, hashPassword };
