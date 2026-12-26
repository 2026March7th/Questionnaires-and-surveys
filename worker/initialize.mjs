import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import auth from '../auth.js';

// 只生成新安装所需的本地文件。已初始化的库请在管理面板中改密。
const target = new URL('./.initial-admin/', import.meta.url);
const password = randomBytes(24).toString('base64url');
const hash = await auth.hashPassword(password, 8);
try {
  await mkdir(target, { mode: 0o700 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  throw new Error('初始化目录已存在，已停止以防覆盖。');
}
const options = { mode: 0o600, flag: 'wx' };
await writeFile(new URL('password.txt', target), password + '\n', options);
await writeFile(new URL('secrets.json', target), JSON.stringify({ INITIAL_ADMIN_HASH: hash }), options);
console.log('初始密码及部署密钥文件已写入 ' + fileURLToPath(target) + '，请妥善保存。');
