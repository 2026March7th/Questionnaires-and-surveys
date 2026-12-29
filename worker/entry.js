import { DurableObject } from 'cloudflare:workers';
import api from '../api.js';
import rules from '../items.js';
import { openSqlStore } from './sql-store.js';
import { files, content } from 'virtual:frontend';

const { createApi, apiError } = api;
const { ApiError } = rules;
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin'
};
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', txt: 'text/plain', svg: 'image/svg+xml' };

// 一个后台管理的整套问卷共用一个配置版本和备份事务。每套独立安装使用自己的持久对象。
export class SurveyWorkspace extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.handle = createApi(openSqlStore(ctx.storage, env.INITIAL_ADMIN_HASH));
  }
  async dispatch(input) {
    let result;
    try {
      result = { status: 200, body: await this.handle(input) };
    } catch (err) {
      result = apiError(err, input.method);
    }
    // RPC 无法传递没有原型的答题字典和存储层的惰性字段。
    return { status: result.status, json: JSON.stringify(result.body) };
  }
}

async function readBody(request) {
  const limit = 10 * 1024 * 1024;
  if (Number(request.headers.get('content-length')) > limit) throw new ApiError(413, 'TOO_LARGE', '请求过大');
  if (!request.body) return {};
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new ApiError(415, 'INVALID_REQUEST', '请使用 JSON 格式');
  }
  const reader = request.body.getReader();
  let size = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'TOO_LARGE', '请求过大');
    }
    chunks.push(value);
  }
  if (!size) return {};
  try {
    return await new Response(new Blob(chunks)).json();
  } catch {
    throw new ApiError(400, 'INVALID_REQUEST', 'JSON 格式错误');
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.href, 308);
    }
    const path = url.pathname;
    const method = request.method;
    if (!path.startsWith('/api/') && path !== '/api') {
      const file = Object.hasOwn(files, path) ? files[path] : null;
      const allowed = method === 'GET' || method === 'HEAD';
      const name = allowed && file || '404.html';
      return new Response(method === 'HEAD' ? null : content[name], {
        status: !allowed ? 405 : file ? 200 : 404,
        headers: { ...headers, 'Content-Type': types[name.split('.').pop()] + '; charset=utf-8',
          'Cache-Control': 'no-cache' }
      });
    }
    let result;
    try {
      const input = {
        method: method === 'HEAD' ? 'GET' : method,
        path: path.slice(5), body: method === 'POST' ? await readBody(request) : undefined,
        ip: request.headers.get('CF-Connecting-IP') || 'unknown',
        adminToken: request.headers.get('X-Auth-Token'), itemToken: request.headers.get('X-Item-Token')
      };
      const workspace = env.SURVEYS.getByName(env.WORKSPACE);
      result = await workspace.dispatch(input);
    } catch (err) {
      result = apiError(err, method);
    }
    return new Response(method === 'HEAD' ? null : result.json ?? JSON.stringify(result.body), {
      status: result.status,
      headers: { ...headers, 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
};
