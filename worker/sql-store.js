import { randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import rules from '../items.js';

const { ApiError, validHash } = rules;

// 会话和失败次数也要持久化。实例被回收后，令牌、确认有效期和频率限制保持不变。
function expiringMap(sql, scope) {
  return {
    get(key) {
      const [row] = sql.exec('SELECT data FROM transient WHERE bucket=? AND key=?', scope, key).toArray();
      return row && JSON.parse(row.data);
    },
    set(key, value) {
      sql.exec('INSERT OR REPLACE INTO transient(bucket,key,expires,data) VALUES(?,?,?,?)',
        scope, key, value.expires, JSON.stringify(value));
    },
    delete(key) {
      sql.exec('DELETE FROM transient WHERE bucket=? AND key=?', scope, key);
    },
    removeExpired(now) {
      sql.exec('DELETE FROM transient WHERE bucket=? AND expires<=?', scope, now);
    },
    *[Symbol.iterator]() {
      const entries = sql.exec('SELECT key,data FROM transient WHERE bucket=?', scope).toArray();
      for (const { key, data } of entries) yield [key, JSON.parse(data)];
    }
  };
}

function storedJson(value) {
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded) > 1900000) {
    throw new ApiError(413, 'TOO_LARGE', '单份答卷或项目设置过大');
  }
  return encoded;
}

export function openSqlStore(storage, initialHash) {
  const sql = storage.sql;
  const saveSettings = meta => sql.exec('INSERT OR REPLACE INTO settings(id,data) VALUES(1,?)', storedJson(meta));
  const insert = (id, row) => sql.exec('INSERT INTO responses(item,data,user_key) VALUES (?,?,?)',
    id, storedJson(row), row.username?.trim().toLowerCase() ?? null);

  storage.transactionSync(() => {
    sql.exec('CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS responses(seq INTEGER PRIMARY KEY, item TEXT NOT NULL, data TEXT NOT NULL, user_key TEXT)');
    // 兼容早期表。与 Node 端使用相同的 Unicode 小写转换。
    if (!sql.exec('PRAGMA table_info(responses)').toArray().some(col => col.name === 'user_key')) {
      sql.exec('ALTER TABLE responses ADD COLUMN user_key TEXT');
      const existing = sql.exec("SELECT seq, json_extract(data,'$.username') AS username FROM responses WHERE json_type(data,'$.username')='text'");
      for (const { seq, username } of existing.toArray()) {
        sql.exec('UPDATE responses SET user_key=? WHERE seq=?', username.trim().toLowerCase(), seq);
      }
    }
    sql.exec('CREATE INDEX IF NOT EXISTS response_order ON responses(item,seq)');
    sql.exec("CREATE INDEX IF NOT EXISTS by_request ON responses(item,json_extract(data,'$.requestId'))");
    sql.exec("CREATE INDEX IF NOT EXISTS by_ip ON responses(item,json_extract(data,'$.ipHash'))");
    sql.exec('CREATE INDEX IF NOT EXISTS by_username ON responses(item,user_key)');
    sql.exec('CREATE TABLE IF NOT EXISTS transient(bucket TEXT, key TEXT, expires INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(bucket,key))');
    sql.exec('CREATE INDEX IF NOT EXISTS expire ON transient(bucket,expires)');
    if (!sql.exec('SELECT id FROM settings WHERE id=1').toArray().length) {
      if (!validHash(initialHash) || !initialHash.startsWith('scrypt:')) {
        throw new Error('Missing initial admin hash');
      }
      saveSettings({ adminPassword: initialHash, revision: 0, freshStart: false,
        items: [], ipKey: randomBytes(32).toString('hex') });
    }
  });

  function responseIndex(id) {
    return {
      count: () => sql.exec('SELECT count(*) AS n FROM responses WHERE item=?', id).one().n,
      ipCount: ip => sql.exec("SELECT count(*) AS n FROM responses WHERE item=? AND json_extract(data,'$.ipHash')=?", id, ip).one().n,
      hasUser: name => sql.exec('SELECT 1 FROM responses WHERE item=? AND user_key=? LIMIT 1', id, name).toArray().length > 0,
      byRequest(key) {
        const [row] = sql.exec("SELECT data FROM responses WHERE item=? AND json_extract(data,'$.requestId')=? LIMIT 1", id, key).toArray();
        return row && JSON.parse(row.data);
      },
      *rows() {
        for (const row of sql.exec('SELECT data FROM responses WHERE item=? ORDER BY seq', id)) yield JSON.parse(row.data);
      }
    };
  }

  function read() {
    const data = JSON.parse(sql.exec('SELECT data FROM settings WHERE id=1').one().data);
    for (const item of data.items) {
      // 获取目录或密码时不用加载全部答卷。
      let rows;
      Object.defineProperty(item, 'responseIndex', { value: responseIndex(item.id) });
      Object.defineProperty(item, 'results', {
        enumerable: true,
        get() {
          return rows ??= Array.from(item.responseIndex.rows());
        },
        set(value) { rows = value; }
      });
    }
    return data;
  }

  function write(data, { append, deleting, importing, clearId } = {}) {
    if (append) {
      insert(append.item.id, append.row);
      return;
    }
    storage.transactionSync(() => {
      if (importing) {
        sql.exec('DELETE FROM responses');
        for (const item of data.items) {
          for (const row of item.results) insert(item.id, row);
        }
      } else if (deleting) {
        const remaining = new Set(data.items.map(i => i.id));
        for (const { item } of sql.exec('SELECT DISTINCT item FROM responses').toArray()) {
          if (!remaining.has(item)) sql.exec('DELETE FROM responses WHERE item=?', item);
        }
      }
      if (clearId) sql.exec('DELETE FROM responses WHERE item=?', clearId);
      const items = data.items.map(item => {
        const fields = {};
        for (const key of Object.keys(item)) if (key !== 'results') fields[key] = item[key];
        return fields;
      });
      saveSettings({ ...data, items });
    });
  }

  return { read, write, runtime: 'worker',
    sessions: expiringMap(sql, 'sessions'), failures: expiringMap(sql, 'failures') };
}
