const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

// 内存中的会话令牌
const sessions = new Map();
const TOKEN_EXPIRY = 24 * 60 * 60 * 1000;

app.use(express.json({ limit: '10mb' }));
app.use(express.static(__dirname));

// ============ 数据读写 ============
function readData() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      const defaultData = { adminPassword: null, freshStart: false, items: [] };
      fs.writeFileSync(DATA_FILE, JSON.stringify(defaultData, null, 2));
      return defaultData;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    return { adminPassword: null, freshStart: false, items: [] };
  }
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function hashPassword(pw) {
  return crypto.createHash('sha256').update(pw + 'survey_salt_2026').digest('hex');
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

// 启动时处理 freshStart
function handleFreshStart() {
  const data = readData();
  if (data.freshStart) {
    data.items = [];
    data.freshStart = false;
    writeData(data);
  }
}

// ============ 认证中间件 ============
function requireAuth(req, res, next) {
  const token = req.headers['x-auth-token'];
  if (!token || !sessions.has(token)) {
    return res.status(401).json({ error: '未授权' });
  }
  const session = sessions.get(token);
  if (Date.now() - session.created > TOKEN_EXPIRY) {
    sessions.delete(token);
    return res.status(401).json({ error: '会话已过期' });
  }
  next();
}

// ============ 管理员 API ============

// 登录
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  if (!password) return res.status(400).json({ error: '密码不能为空' });

  const data = readData();
  if (!data.adminPassword) {
    return res.status(400).json({ error: '尚未设置密码', needSetup: true });
  }

  const hash = hashPassword(password);
  if (hash !== data.adminPassword) {
    return res.status(401).json({ error: '密码错误' });
  }

  const token = generateToken();
  sessions.set(token, { created: Date.now() });
  res.json({ success: true, token });
});

// 设置密码（首次）
app.post('/api/admin/setup', (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 4) {
    return res.status(400).json({ error: '密码至少4位' });
  }

  const data = readData();
  if (data.adminPassword) {
    return res.status(400).json({ error: '密码已设置' });
  }

  data.adminPassword = hashPassword(password);
  writeData(data);

  const token = generateToken();
  sessions.set(token, { created: Date.now() });
  res.json({ success: true, token });
});

// 验证密码（用于二次验证）
app.post('/api/admin/verify', requireAuth, (req, res) => {
  const { password } = req.body;
  const data = readData();
  const hash = hashPassword(password);
  if (hash !== data.adminPassword) {
    return res.status(401).json({ error: '密码错误' });
  }
  res.json({ success: true });
});

// 修改密码
app.post('/api/admin/change-password', requireAuth, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  const data = readData();
  const oldHash = hashPassword(oldPassword);
  if (oldHash !== data.adminPassword) {
    return res.status(401).json({ error: '旧密码错误' });
  }
  if (!newPassword || newPassword.length < 4) {
    return res.status(400).json({ error: '新密码至少4位' });
  }
  data.adminPassword = hashPassword(newPassword);
  writeData(data);
  res.json({ success: true });
});

// 获取全部数据
app.get('/api/admin/data', requireAuth, (req, res) => {
  const data = readData();
  res.json(data);
});

// 保存全部数据
app.post('/api/admin/save', requireAuth, (req, res) => {
  const { data: newData } = req.body;
  if (!newData || typeof newData !== 'object') {
    return res.status(400).json({ error: '数据格式错误' });
  }
  const current = readData();
  current.adminPassword = current.adminPassword;
  current.freshStart = typeof newData.freshStart === 'boolean' ? newData.freshStart : current.freshStart;
  current.items = Array.isArray(newData.items) ? newData.items : current.items;
  writeData(current);
  res.json({ success: true });
});

// 登出
app.post('/api/admin/logout', (req, res) => {
  const token = req.headers['x-auth-token'];
  if (token) sessions.delete(token);
  res.json({ success: true });
});

// ============ 客户端公开 API ============

// 获取所有项目（仅返回公开信息，不含密码哈希）
app.get('/api/items', (req, res) => {
  const data = readData();
  const items = (data.items || []).map(item => {
    const { password, ...rest } = item;
    return { ...rest, hasPassword: !!password };
  });
  res.json({ items });
});

// 获取单个项目（含密码哈希，用于客户端验证）
app.get('/api/item/:id', (req, res) => {
  const data = readData();
  const item = (data.items || []).find(i => i.id === req.params.id);
  if (!item) return res.status(404).json({ error: '项目不存在' });
  res.json(item);
});

// 提交结果
app.post('/api/submit/:id', (req, res) => {
  const { result } = req.body;
  if (!result) return res.status(400).json({ error: '数据不能为空' });

  const data = readData();
  const idx = (data.items || []).findIndex(i => i.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: '项目不存在' });

  if (!data.items[idx].results) data.items[idx].results = [];
  data.items[idx].results.push(result);
  writeData(data);
  res.json({ success: true });
});

// ============ 启动 ============
handleFreshStart();

app.listen(PORT, () => {
  console.log(`服务器运行在 http://localhost:${PORT}`);
  console.log(`管理面板: http://localhost:${PORT}/admin`);
  console.log(`客户端: http://localhost:${PORT}`);
});