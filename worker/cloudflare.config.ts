import { bindings, defineConfig, exports } from 'cf/config';

// 独立安装时选择账户内唯一的名称。自定义域名、路由及密钥都不写入源码。
const name = 'survey-workspace';

export default defineConfig({
  worker: {
    name,
    entrypoint: './dist/worker.mjs',
    compatibilityDate: '2026-12-17',
    compatibilityFlags: ['nodejs_compat'],
    workersDev: false,
    previewUrls: false,
    env: {
      WORKSPACE: bindings.text('primary'),
      INITIAL_ADMIN_HASH: bindings.secret(),
      SURVEYS: bindings.durableObject({ worker: name, exportName: 'SurveyWorkspace' })
    },
    exports: {
      SurveyWorkspace: exports.durableObject({ storage: 'sqlite' })
    }
  }
});
