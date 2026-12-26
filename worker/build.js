import { build } from 'esbuild';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import manifest from '../public-files.js';

const dir = fileURLToPath(new URL('.', import.meta.url));
const files = manifest.staticFiles;
const content = Object.fromEntries([...new Set(Object.values(files))].map(file =>
  [file, readFileSync(resolve(dir, '..', file), 'utf8').replace(/\r\n/g, '\n')]));
files['/qr.js'] = 'qr.js';
content['qr.js'] = readFileSync(createRequire(import.meta.url).resolve('qrcode-generator'), 'utf8').replace(/\r\n/g, '\n');
mkdirSync(resolve(dir, 'dist'), { recursive: true });
await build({
  absWorkingDir: dir, entryPoints: ['entry.js'], outfile: 'dist/worker.mjs', format: 'esm',
  platform: 'neutral', target: 'es2022', bundle: true, charset: 'utf8',
  external: ['cloudflare:workers'],
  plugins: [{
    name: 'frontend',
    setup(ctx) {
      // 将共享 CommonJS 代码引用的内置模块转成 Workers 可静态解析的导入。
      ctx.onResolve({ filter: /^node:/ }, args => args.kind === 'require-call'
        ? { path: args.path, namespace: 'builtin' } : { path: args.path, external: true });
      ctx.onLoad({ filter: /.*/, namespace: 'builtin' }, args => ({
        contents: 'export * from ' + JSON.stringify(args.path)
      }));
      ctx.onResolve({ filter: /^virtual:frontend$/ }, () => ({ path: 'frontend', namespace: 'static' }));
      ctx.onLoad({ filter: /.*/, namespace: 'static' }, () => ({
        contents: 'export const files=' + JSON.stringify(files) + ';export const content=' + JSON.stringify(content) + ';'
      }));
    }
  }]
});
