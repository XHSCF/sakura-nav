# SAKURA 管理后台部署说明

管理后台使用 Cloudflare Worker、D1 数据库和 Workers Secrets，不需要购买传统服务器。生产环境中的真实账号、密码和会话密钥不得写入仓库。

## 部署前准备

需要在 Cloudflare 项目中提供以下资源：

- D1 数据库绑定：`DB`
- 静态资源绑定：`ASSETS`（由 `wrangler.jsonc` 配置）
- Secret：`ADMIN_USERNAME`
- Secret：`ADMIN_PASSWORD`
- Secret：`ADMIN_SESSION_SECRET`

`ADMIN_PASSWORD` 至少使用 12 个字符；`ADMIN_SESSION_SECRET` 应使用至少 32 个随机字符，且不要与管理员密码相同。

## 首次部署

在仓库目录运行当前最新版 Wrangler。不要把账号、密码或会话密钥直接写在命令参数、配置文件或 Git 提交中。

```bash
npx wrangler@latest d1 create sakura-nav-db
powershell -ExecutionPolicy Bypass -File tools\maintain_d1.ps1 -Action Migrate
npx wrangler@latest secret put ADMIN_USERNAME
npx wrangler@latest secret put ADMIN_PASSWORD
npx wrangler@latest secret put ADMIN_SESSION_SECRET
npx wrangler@latest deploy
```

如果 `d1 create` 返回数据库 ID，而当前 Wrangler 没有自动把资源写回配置，请将该 ID 填入 `wrangler.jsonc` 对应 D1 项的 `database_id`，再应用 migration。不要填写其他账号的数据库 ID。

通过 Cloudflare Git 集成部署时，也可以在 Cloudflare Dashboard 中创建 D1 数据库并将其绑定为 `DB`，然后在 Worker 的 Variables and Secrets 页面设置三个 Secret。D1 migration 仍必须在首次启用后台前应用一次。

以后仓库新增 migration 时，Git 自动部署不会代替数据库升级。先使用仓库内的安全维护脚本检查远程状态、自动备份并只应用尚未执行的新 migration：

```powershell
powershell -ExecutionPolicy Bypass -File tools\maintain_d1.ps1 -Action Migrate
```

完整的状态检查、备份与恢复说明见 [`D1-MAINTENANCE.md`](D1-MAINTENANCE.md)。

## 本地开发

复制 `.dev.vars.example` 为 `.dev.vars`，仅在未被 Git 跟踪的 `.dev.vars` 中填写本地测试值：

```bash
npx wrangler@latest d1 migrations apply sakura-nav-db --local
npx wrangler@latest dev
```

本地后台地址通常为 `http://localhost:8787/admin/`。`.dev.vars` 已被 `.gitignore` 排除，任何真实密钥都不得提交。

## 后台功能

- `/admin/`：管理员登录与内容管理
- 卡片：新增、编辑、复制、删除、排序、搜索、分类筛选、草稿和发布
- 卡片类型：单按钮、双按钮、普通分类、新世界和私人收藏
- 分类管理：「公开分类」可新增、编辑、显示或隐藏、排序和删除空分类。「私人收藏」可查看卡片数量、编辑五个固定分类的名称和图标，分类顺序与卡片归属保持不变。
- 隐藏收藏：分别管理新世界和私人收藏的名称、图标、英文标题、独立密码、欢迎词和启用状态
- 私人类型：新卡片可选“已购应用 / 私人网站 / 备用资源”；旧卡片缺少类型时继续显示为“未分类”
- 私人元数据：已购应用可选择“国区 / 美区”，未填写时前台显示“地区未设置”；历史数据库列 `private_status` 与 `last_verified_at` 仅保留兼容，前后台不再读取、写入或展示
- 私人筛选：后台可按私人类型和 App Store 地区筛选；前台私人收藏只提供类型分类栏，不提供独立搜索框，新世界不显示这些控件
- 备份：导出或导入内容 JSON，导入前自动下载当前内容。完整数据库备份请使用 [D1 维护工具](D1-MAINTENANCE.md)
- 修改记录：页面显示最近 100 条，数据库默认保留 180 天
- 访问统计：按今天、近 7 天、近 30 天或近 90 天查看匿名访客、访问次数、页面、来源、设备、浏览器、系统，以及 Cloudflare 提供的国家、省/州和城市
- 统计控制：可以暂停记录或二次确认后清空访问记录。定时清理范围和保留期限见 [D1 维护与恢复](D1-MAINTENANCE.md)
- 并发保护：多个标签页或设备同时编辑时，旧版本保存会被拒绝并保留当前表单，避免覆盖新数据

访问统计不会保存原始 IP、完整 User-Agent、经纬度、搜索内容或隐藏收藏密码，也不会混入站内跳转来源和常见机器人。前台仅保存一个随机匿名编号，Worker 入库前会将其哈希；启用 Global Privacy Control 或 Do Not Track 的浏览器不会上报访问。访问统计不包含在内容 JSON 备份中，清空后无法从内容备份恢复。

## 数据与回退

- 生产前台优先读取 `/api/public/data` 中的 D1 数据。
- API、数据库或网络暂时不可用时，前台自动使用 `assets/js/sites-data.js` 的随仓库快照，避免公开页面变空。
- `migrations/0002_seed_navigation_data.sql` 是已锁定的首次初始化历史，不得再从公开快照重新生成或覆盖。
- migration 一旦应用到生产环境就不得改写；以后的结构变化应新增 migration，生产内容优先通过后台修改。
- 后台导出的 JSON 是生产数据备份，应妥善保管。备份含隐藏卡片和链接，不应公开上传。v6 起不导出密码或哈希，旧文件可能含明文密码。
- 全新数据库一次应用全部迁移后，两个隐藏板块默认启用。初始密码公开，可在「设置与备份」查看。添加私人卡片或导入备份前，请先改成两个不同的私密密码。留空保存保留当前密码。导入 v1 至 v6 备份和恢复历史版本均保留目标库密码。
- 0013 只匹配一小时内刚写入、没有后续操作记录且两个板块均保持原始状态的种子库。已有自定义密码不会被覆盖。若分批初始化未触发默认设置，直接在后台设置密码并启用即可。
- 上线后首次读取后台数据、验证入口或执行定时维护时，Worker 自动将已有密码分别转成带随机盐的 PBKDF2-SHA256 哈希，保留原有输入规则和卡片。无需手动运行 SQL。转换后不要直接回退至仅支持明文的旧 Worker。
- 后台提示默认密码，设置自定义密码后不显示密码内容。留空保存不会改动密码，修改时填写两次新密码。同一 IP 在 15 分钟窗口内共可失败 5 次，成功后重置，后台登录独立计数。前台连续空闲 15 分钟自动退出，后台时间也计入。

## 验证

```bash
node --test tools/test_worker.js
python tools/validate_admin.py
python tools/validate_migrations.py
python tools/validate_site.py
```

部署前还应执行 `npx wrangler@latest deploy --dry-run`。完成远程 D1 和 Secret 配置后，再登录 `/admin/` 验证添加草稿、预览、发布、删除与备份恢复流程。
