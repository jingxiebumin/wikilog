# Wikilog

Wikilog 是基于 Next.js App Router、TypeScript 和 PostgreSQL 的个人技术博客。匿名访客可以浏览文章、搜索、分类、标签和知识图谱。代码还包含读者账号、收藏、个人中心、管理员工作区、Markdown 文章编辑与结构化存储、手工 Wiki 维护和管理员问答。

账号入口由 `DATABASE_URL` 和 `AUTH_ENABLED=true` 控制。管理员问答另受部署、数据库和 DeepSeek 数据政策配置控制。Wiki AI 生成保持关闭。生产启用与验收记录见 [`docs/deployment.md`](docs/deployment.md) 和 [`docs/qa-acceptance.md`](docs/qa-acceptance.md)。

## 本地运行

需要 Node.js 20.9+ 和 Docker Compose。

### 使用内置内容预览

确保 `DATABASE_URL` 未设置，然后运行：

```powershell
npm install
npm run dev
```

没有配置 `DATABASE_URL` 时，公开页面使用 `lib/content.ts` 中的 fixture。默认登录与注册入口不会开放。

### 使用本地 PostgreSQL

```powershell
npm install
Copy-Item .env.example .env.local
npm run db:setup
npm run dev
```

打开 `http://127.0.0.1:3100`。Docker PostgreSQL 默认绑定到 `127.0.0.1:16432`，不会监听局域网接口。

`db:setup` 只启动 PostgreSQL 并应用 SQL 迁移，不写入示例分类、标签、文章或 Wiki 页面。新数据库在公开页面显示空态。仓库没有 `db:seed` 命令。不要把本地 `.env.local` 或数据库卷用于真实线上数据。

常用命令：

```powershell
npm run db:start
npm run db:migrate
npm run db:stop
npm run admin:init
```

`admin:init` 需要通过本地环境变量设置一次性管理员邮箱、昵称和密码。初始化后按本地测试需求将 `AUTH_ENABLED` 设为 `true`。不要把实际凭据提交到仓库。

## 当前功能

- 公开页面提供首页分类 Tab、文章列表渐进加载、文章详情与目录、分类、标签、搜索、关于页面和知识图谱。
- 文章由管理员在 Markdown 双栏编辑器中维护，支持实时预览与本地自动保存，提交时转换为受控结构化 JSON。上架和下架文章均可编辑；新建提交默认下架，须单独上架。正文图片使用本站上传接口和文件目录。
- 读者账号代码支持注册、登录、资料与密码维护、私有头像和个人收藏。匿名用户、reader 与 admin 的授权由服务端执行。
- 管理员工作区支持读者账号、文章、分类与标签、手工 Wiki、系统设置和 AI 问答配置。
- 管理员问答代码支持 DeepSeek 流式回答、文章与 Wiki 检索、来源校验、会话历史及成功回答配额。是否运行取决于单独配置与验收状态。

评论、读者投稿、邮件验证和邮件找回不属于当前范围。读者自助删除账号和 Wiki AI 生成保持关闭。

## 数据模型

- `users` 保存邮箱、昵称、密码哈希、角色和账号状态。公开注册只创建 reader，管理员通过受控初始化创建。
- `articles` 保存稳定数字字符串 ID、上下架和删除状态。`article_versions` 保存当前文章结构化正文、纯文本投影和内部版本信息。文章编辑直接更新当前内容，不提供面向管理员的正文版本发布流程。
- `categories` 和 `tags` 保存受控分类与标签。`favorites` 按用户和稳定文章 ID 保存收藏。
- Wiki 页面、草稿、来源与关系保存在 PostgreSQL。公开图谱只显示有效的已发布页面。
- 问答会话、消息、引用、配额和设置保存在 PostgreSQL。DeepSeek API Key 只由服务器环境持有。

数据库 schema 和向前兼容变更位于 `db/migrations/`。迁移只创建或更新结构，不自动填充示例内容。

## 检查

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

生产 Web 部署和匿名页面已有线上记录。登录后的 reader/admin 分角色验收以及管理员问答真实模型验收仍需按各自门槛完成。当前部署状态以 [`docs/deployment.md`](docs/deployment.md) 的最新记录为准。
