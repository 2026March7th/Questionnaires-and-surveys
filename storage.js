const fs = require('node:fs');
const crypto = require('node:crypto');
const { record, validHash } = require('./items');

function openStore(file) {
  function read() {
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!record(data) || !(data.adminPassword === null || validHash(data.adminPassword))
      || typeof data.freshStart !== 'boolean' || !Array.isArray(data.items)
      || data.items.some(item => !record(item) || !Array.isArray(item.questions)
        || (item.results !== undefined && !Array.isArray(item.results)))
      || (data.revision !== undefined && !Number.isSafeInteger(data.revision))) {
      throw new Error('数据文件格式错误，请检查备份');
    }
    data.revision ??= 0;
    return data;
  }

  // 单进程中保持读取、检查和替换连续执行，异常时保留原文件。
  function write(data, { append } = {}) {
    if (append) (append.item.results ||= []).push(append.row);
    const tmp = file + '.' + crypto.randomUUID() + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx', flush: true });
      fs.renameSync(tmp, file);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }

  if (!fs.existsSync(file)) {
    write({ adminPassword: null, freshStart: false, items: [], revision: 0 });
  }
  const data = read();
  if (data.freshStart) {
    data.items = [];
    data.freshStart = false;
    data.revision++;
    write(data);
  }
  return { read, write };
}

module.exports = { openStore };
