# 独立部署问卷 Worker

本目录面向新安装。使用 Node.js 24，在项目根目录进入 `worker`，由本目录的锁文件安装工具。

```bash
cd worker
npm ci
npm test
npm run check
```

`npm test` 在临时目录内运行本地 Workers 和 SQLite 持久化测试。`npm run check` 执行构建和部署预演，不上传文件。
按主项目 README 安装 Playwright 与 Chromium 后，可在本目录执行 `npm run test:browser` 验证实际构建包的浏览器流程。测试请求只送到本地模拟器。

## 首次安装

1. 在 `cloudflare.config.ts` 更换 `name`，选择当前账号内未使用的名称。确认目标账号，使用本地 Cloudflare CLI 登录。
2. 运行 `npm run init-admin`，将生成的 `.initial-admin/password.txt` 安全保存。文件内是首次登录密码。部署只需同目录的 `secrets.json`，其中包含密码摘要。请勿公开、打包或提交这两个文件。
3. 执行下列命令，检查部署名称和绑定。默认关闭 workers.dev 及预览地址，部署后按需在目标账号接入自己的 HTTPS 域名。

```bash
npx cf login
npm run check
npm run deploy
```

4. 访问 `/api/version` 检查运行环境为 `worker`，访问 `/admin/` 登录并修改密码。后台数据保存在该 Worker 的 SQLite Durable Object 中。不要把纯静态目录直接暴露为网站。

## 更新与数据

- 先在管理面板下载 JSON 备份。保留原有 Worker 名称、`SURVEYS` 绑定、`SurveyWorkspace` 类名、`WORKSPACE` 值及初始化密钥。更换命名空间或工作区会读到不同数据。
- 初始化密码仅在首次建库时写入，之后在管理面板修改。再次生成密钥不会重置数据库里的密码。Worker 不支持“下次启动时清空”。
- `npm run build` 会把公共文件清单、共享业务代码和 Worker 入口打包到 `dist/worker.mjs`。域名和路由不包含在本模板内。接入已有线上服务时应先核对远端配置和发布流程。
- 适用于单管理员、小规模问卷。JSON 请求上限 10 MiB，单份答卷或所有项目设置序列化后各不得超过 1,900,000 字节。管理快照和备份会加载全部结果，请定期导出归档。
- [Cloudflare 项目配置](https://developers.cloudflare.com/cf/projects/cloudflare-config/) · [SQLite Durable Object 存储](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
