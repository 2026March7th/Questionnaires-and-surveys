# 问卷调查与投票系统

基于 Express 和原生 HTML、CSS、JavaScript 的轻量问卷与投票系统，项目和答卷保存在服务器的 `data.json` 中。

[下载 main 分支完整源码](https://github.com/2026March7th/Questionnaires-and-surveys/archive/refs/heads/main.zip)。历史 Release 的附件不会随 main 更新。

## 快速开始

建议使用 Node.js 22 或 24，在解压后的项目目录运行以下命令。

```bash
npm ci
npm start
```

- 参与者访问 [问卷和投票入口](http://localhost:3000/)。
- 管理员访问 [管理后台](http://localhost:3000/admin)。第一次打开时设置管理员密码。请先在可信网络完成初始化，再对外开放服务。
- 默认端口为 `3000`，可通过环境变量 `PORT` 修改。
- 使用单个 Node 进程读写同一数据文件，确保项目目录可写。后台和参与者页面均依赖同源 API。对外部署时使用 HTTPS，将整个站点反向代理到 Node 服务，避免将项目目录设为公开文件目录。
- 默认按直连 IP 计算限额。只有通过可信反向代理访问时才设置 `TRUST_PROXY`，例如本机代理可用 `loopback`，也可以指定代理 IP 或 CIDR 列表。确保代理正确处理转发头，禁止客户端绕过代理直连。共享公网 IP 的参与者共用限额。

## 使用说明

- **问卷**支持单选、多选、填空、必答、分步作答和返回修改。选项名为“其他”“其它”或“Other”时显示补充输入框。
- **投票**支持单选、多选、每项最多可选票数，以及分别设置提交前和提交后能否查看汇总。每项至少填写两名候选人，最多票数设为 0 表示不限。百分比按选择该候选人的答卷数除以全部投票答卷数计算。
- **项目**支持访问密码、用户名必填、同一用户名禁止重复提交和 IP 限额。用户名比较忽略首尾空白和大小写。项目的 8 位短 ID 可用于搜索。
- **管理后台**支持创建、编辑、删除、查看答卷、清空、改密、导出和导入。可切换简体中文、繁體中文和 English。查看结果时会读取最新数据，也可点击“刷新”。
- **数据保护**。普通编辑保留最新答卷，已有答卷时不能删除原题、切换原题型或改写已有选项。导入、删除、清空、更改全新启动设置都需验证管理员密码并确认。全新启动仅在下次启动时执行一次，保留管理员密码。
- **备份**。导出内容包含项目配置、项目密码哈希和答卷，请妥善保管。导入会替换全部项目和答卷，保留当前管理员密码及启动设置。完整迁移时请停服并单独备份 `data.json`，以一并保留管理员凭据和 IP 计数密钥。

## 从 2.0.0 升级

停服并在站点目录外备份 `data.json`。检查旧库的 `freshStart` 是否已启用，启用时下次启动会清空项目。将新版代码和页面一起更新，保留原数据文件，运行 `npm ci` 和 `npm start`。如使用反向代理缓存，请刷新旧 HTML 和 JavaScript。

旧版 SHA-256 管理员密码可继续登录，首次成功登录后自动转为带随机盐的 scrypt。旧项目密码仍可用，新设或修改的密码使用 scrypt。旧答卷的浏览器指纹无法换算成 IP，历史答卷保留，IP 限额从新版提交开始计算。若旧版曾通过公网提供服务，建议更换管理员和项目密码，并检查旧数据的访问范围。

## API

请求体使用 JSON，失败时返回非 2xx 状态和 `error`，通常还包含 `code`。管理会话和项目授权有效期为 24 小时，服务重启时失效。

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/admin/status` | 查询是否首次初始化 |
| POST | `/api/admin/setup`、`/api/admin/login` | 提交 `password`，成功返回 `token` |
| GET | `/api/admin/data` | 读取管理快照，含 `items`、`freshStart`、`revision`、`resultCount` |
| POST | `/api/admin/verify` | 验证密码，返回 5 分钟内可用一次的 `verification` |
| POST | `/api/admin/save` | 保存设置，成功返回最新 `data` |
| POST | `/api/admin/change-password` | 提交 `oldPassword` 和 `newPassword`，返回新令牌，旧会话失效 |
| POST | `/api/admin/logout` | 注销当前会话 |
| GET | `/api/items` | 项目摘要和题目数量 |
| GET | `/api/item/:id` | 获取项目。需密码时先返回 `locked: true` 和摘要 |
| POST | `/api/item/:id/unlock` | 提交 `password`，返回项目和 `accessToken` |
| POST | `/api/submit/:id` | 提交 `{ version, result: { requestId, username, answers } }`，按设置返回投票汇总 `stats` |

后台除状态、登录和初始化外，请携带 `X-Auth-Token`。保存时发送 `{ data: { items, revision, resultCount } }`，使用最近读取的版本和答卷数。普通编辑忽略传入的答卷。设置项目密码时另传 `changePassword: { id, password }`，传 `null` 移除密码。清空使用 `operation: "clear"` 和 `clearId`，导入使用 `operation: "import"`。需要二次验证的操作在请求顶层附上 `verification`。数据冲突时返回 409，请重新加载并核对修改。

受密码保护的项目在读取和提交时使用 `X-Item-Token`。答案按题目 ID 组织，单选使用从 0 开始的下标，多选使用下标数组，填空使用字符串，附加文字用 `{ value, other }`。重复发送同一份答卷时复用同一个 32 位十六进制 `requestId`，避免网络断线后重复记录。公开接口不返回个人答卷和密码哈希。

## 测试

```bash
npm test
```

可选的浏览器测试需要 Playwright 和 Chromium。也可把环境变量 `CHROME_PATH` 设为本机 Chrome 的可执行文件路径，跳过浏览器下载。

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:browser
```

两套测试都使用临时数据目录和本机随机端口，不读写实际答卷。服务入口为 `server.js`，数据读写、身份验证、后台保存和答卷规则分别位于 `storage.js`、`auth.js`、`admin.js` 和 `items.js`。管理页面为 `admin/index.html`，参与者表单逻辑由 `participant.js` 共用。
