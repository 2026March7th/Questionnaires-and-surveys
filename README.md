# 问卷调查与投票系统(打包好的文件可以直接在Releases获取)

基于 Express 的轻量级问卷与投票系统，支持问卷创建、投票管理、结果统计，所有数据存储在服务端 JSON 文件中。

## 功能特性

- **问卷系统**：单选/多选/填空，分步作答，必答校验
- **投票系统**：单选/多选，最多票数限制，候选人数量验证
- **管理后台**：密码保护，Token 会话管理，项目 CRUD，结果查看，数据导入/导出
- **安全机制**：管理员密码 SHA-256 加盐哈希，项目密码门禁，IP 限制，禁止重复用户名
- **多语言**：简体中文 / 繁體中文 / English
- **8 位唯一 ID**：每个项目自动生成公开可见的短 ID
- **全新启动**：一键清除所有数据，保留管理员密码

## 快速开始

```bash
# 安装依赖
npm install

# 启动服务（默认端口 3000）
node server.js
```

访问地址：
- 客户端：`http://localhost:3000`
- 管理后台：`http://localhost:3000/admin`

首次访问管理后台需设置管理员密码。

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `3000` | 服务端口 |

## 项目结构

```
├── admin/index.html   # 管理面板
├── index.html         # 语言选择页
├── select.html        # 项目列表（客户端入口）
├── survey.html        # 问卷作答页
├── vote.html          # 投票页
├── 404.html           # 404 错误页
├── server.js          # Express 后端服务
├── package.json       # 依赖配置
└── data.json          # 数据文件（运行时自动创建）
```

## API 端点

### 管理员接口（需 Token 认证）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/admin/setup` | 首次设置密码 |
| POST | `/api/admin/login` | 登录获取 Token |
| POST | `/api/admin/logout` | 登出 |
| POST | `/api/admin/verify` | 二次密码验证 |
| POST | `/api/admin/change-password` | 修改密码 |
| GET | `/api/admin/data` | 获取全部数据 |
| POST | `/api/admin/save` | 保存全部数据 |

### 客户端接口（公开）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/items` | 获取项目列表 |
| GET | `/api/item/:id` | 获取单个项目 |
| POST | `/api/submit/:id` | 提交问卷/投票结果 |

## 技术栈

- Node.js + Express
- 纯 HTML/CSS/JS 前端（无框架依赖）
- JSON 文件存储
