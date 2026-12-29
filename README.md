# 问卷调查与投票系统

支持问卷、投票、限时收集和答卷分析。可使用 Node.js 与本地 `data.json`，也可使用 Cloudflare Workers 与 SQLite Durable Object。两种运行环境使用同一套校验和页面，各自独立保存数据。

[在线入口](https://wjw.march7th.work/) · [下载最新正式版](https://github.com/2026March7th/Questionnaires-and-surveys/releases/latest) · [Worker 部署说明](worker/README.md) · [2.2.1 修复与复测](VERIFY-2.2.1.md) · [2.2.0 修复与性能实测](VERIFY-2.2.md) · [2.1.0 验收记录](VERIFY.md)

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

- **项目目录**和管理列表每页显示 20 项，搜索和筛选覆盖全部项目。目录切换语言保留搜索词、筛选和页码。找不到项目时可一键清除搜索和筛选。编辑成功后会自动显示对应项目，并保留仍适用的搜索和筛选条件。
- **问卷**支持单选、多选、多行填空、必答、分步作答和返回修改。选填单选再次点击可取消。选项名为“其他”“其它”或“Other”时显示补充输入框。
- **暂存进度**默认关闭。勾选后将答案、用户名和步骤暂存在当前标签页，项目密码不会写进暂存记录。取消勾选或提交成功会清除暂存。重新打开时，超过 24 小时或版本已变的暂存不会恢复。请勿在共用设备上暂存敏感内容。
- **编辑与分享**支持整列粘贴选项、复制和排序题目、撤销最近一次删除、保存前试填。已收回答卷的项目如需改写题干或原有选项，请复制为草稿后修改。未添加的批量选项会随题目移动，保存前需添加或清空。非草稿可复制链接或下载浏览器本地生成的二维码，密码需另行告知参与者。
- **投票**支持单选、多选、每项最多可选票数，以及分别设置提交前和提交后能否查看汇总。每项至少填写两名候选人，最多票数设为 0 表示不限。百分比按选择该候选人的答卷数除以全部投票答卷数计算。
- **项目**支持访问密码、用户名必填、同一用户名禁止重复提交和 IP 限额。用户名比较忽略首尾空白和大小写。项目的 8 位短 ID 可用于搜索。
- **管理后台**支持创建、编辑、删除、查看答卷、清空、改密、导出和导入。可切换简体中文、繁體中文和 English。从项目卡片或下拉列表查看答卷时都会刷新。手动刷新同一项目时保留搜索框的光标和选区，收起逐题统计可减少搜索开销。
- **数据保护**。普通编辑保留最新答卷，已有答卷时不能删除原题、切换原题型或改写已有选项。导入、删除、清空、更改全新启动设置都需验证管理员密码并确认。全新启动仅在下次启动时执行一次，保留管理员密码。
- **收集管理**支持草稿、收集中、暂停、起止时间和总份数上限。起止时间按浏览器当地时间填写，开始时刻可提交，达到截止时刻或上限后停止接收。草稿只在后台显示。复制为草稿时保留题目、密码和限额，重新分配 ID，清除日期和答卷。
- **答卷分析**支持按编号、用户名或答案筛选，统计和 CSV 导出覆盖筛选后的所有页。逐题百分比按该题实际作答人数计算，多选合计可能超过 100%。清空始终作用于整个项目，操作前请下载备份。确认清空时如果目标项目新增了答卷，系统会中止操作，请核对最新份数后再决定。
- **备份与恢复**支持下载或粘贴 JSON 文件内容，导入前展示替换范围，验证密码并再次确认。备份包含项目密码摘要和答卷，请妥善保管。导入会替换全部项目和答卷，保留管理员密码及启动设置。完整迁移 Node 实例时请停服并单独备份 `data.json`，以保留管理员凭据和 IP 计数密钥。换实例只导入项目时，原 IP 限额不能跨密钥累计。

## 从 2.0.x、2.1.x 或 2.2.0 升级

停服并在站点目录外备份 `data.json`。检查旧库的 `freshStart` 是否已启用，启用时下次启动会清空项目。将新版代码和页面一起更新，保留原数据文件，运行 `npm ci` 和 `npm start`。如使用反向代理缓存，请同时更新 HTML、CSS 和 JavaScript。独立托管前端时请确保 `/ui.css` 和 `/form.css` 可通过同源地址读取。

旧版 SHA-256 管理员密码可继续登录，首次成功登录后自动转为带随机盐的 scrypt。旧项目密码仍可用，新设或修改的密码使用 scrypt。旧答卷的浏览器指纹无法换算成 IP，历史答卷保留，IP 限额从新版提交开始计算。若旧版曾通过公网提供服务，建议更换管理员和项目密码，并检查旧数据的访问范围。

## API

请求体使用 JSON，失败时返回非 2xx 状态和 `error`，通常还包含 `code`。管理会话和项目授权有效期为 24 小时。Node 服务重启时失效，Worker 实例回收后仍按原截止时间生效。

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/version` | 查询版本号与运行环境 |
| POST | `/api/admin/preview-import` | 预检 `{ items }`，返回新旧项目数、答卷数与当前版本，不写入 |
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
npm run bench:browser
```

性能脚本在本地构造 500 个项目、3,000 份答卷和 500 个投票选项，检查实际渲染数、属性写入次数和脚本加载时机。计时用于同设备对比，不设置跨设备的绝对耗时阈值。

本地接口和浏览器回归使用独立临时数据。Worker 测试见 [部署说明](worker/README.md)。两种运行环境共用 `api.js`、`auth.js`、`admin.js` 和 `items.js`。二维码由 [qrcode-generator](https://www.npmjs.com/package/qrcode-generator) 在本地生成，解码验证仅在浏览器测试中使用 jsQR。
