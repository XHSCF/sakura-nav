# SAKURA 管理后台部署说明

## 日常维护与恢复检查

已在 0015 的站点本轮只需部署代码，刷新管理后台即可。无需重复执行建表语句。

- 在「设置与备份」查看数据结构版本和内容容量。全站最多 500 张卡片，包含草稿和隐藏卡片。单次批量添加最多 50 张，每个复制按钮最多 10000 个 UTF-16 代码单元，部分表情会占两个单位。
- 批量添加时，隐藏状态请使用 JSON 布尔值 `true` 或 `false`。公开卡片不要填写隐藏板块 ID。分类 ID 只在所属板块内生效。
- 内容备份支持 v1 至 v8，历史快照支持 v1 至 v6。备份 v8 和历史快照 v6 包含进入提示，旧版本恢复时保留当前进入提示。两者独立编号，与数据库结构版本无关。导入 v1 备份时保留现有公告。恢复前会检查分类归属、重复数据、容量和目标板块密码，校验失败时不会替换内容。
- 验收时可以在「修改记录」查看历史版本列表。请在本地测试库验证恢复流程，避免覆盖线上内容。

## 从 0014 升级到 0015

已完成 0014 的站点可在部署前打开 Cloudflare D1 的 sakura-nav-db 控制台。先执行 /bookmark 并保存返回值。再一次粘贴执行下面整段 SQL。已通过自动迁移升级的站点跳过此步骤。

```sql
CREATE TABLE IF NOT EXISTS content_version_chunks (
  revision INTEGER NOT NULL REFERENCES content_versions(revision) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (revision, part)
);
INSERT OR IGNORE INTO d1_migrations(name)
SELECT '0015_content_version_chunks.sql'
WHERE EXISTS (SELECT 1 FROM d1_migrations WHERE name='0014_collection_categories.sql');
```

单独执行以下查询，返回 1 后再推送代码。

```sql
SELECT COUNT(*) AS ready FROM d1_migrations WHERE name='0015_content_version_chunks.sql'
AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='content_version_chunks');
```

后台保留最近 20 个历史版本，大版本分块存储。卡片内容按 UTF-8 计量，达到 8 MiB 时请先精简长文本。备份文件最大 10 MiB。恢复旧版重名收藏时按固定 ID 区分，保留原名，之后可单独改名。

管理后台使用 Cloudflare Worker、D1 数据库和 Workers Secrets，不需要购买传统服务器。生产环境中的真实账号、密码和会话密钥不得写入仓库。

## 从 0013 升级分类管理

先暂停后台编辑，在仓库根目录运行下方命令。核对待执行列表包含 `0014_collection_categories.sql`，已有数据库会先自动备份。按提示输入 `APPLY`，确认没有待执行迁移后再推送代码。Git 推送本身不会升级 D1。

```powershell
powershell -ExecutionPolicy Bypass -File tools\maintain_d1.ps1 -Action Migrate
```

0014 为隐藏资源创建「资源」，保留私人收藏的分类配置、卡片归属与现有密码。升级后刷新旧后台标签页。v7 备份包含各板块分类、排序、显示状态和卡片归属。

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
- 分类管理提供公开分类、隐藏资源、私人收藏三个页签，每个板块最多添加 50 个分类。分类名在板块内唯一，ID 自动生成。全部入口固定首位，可改名和换图标，不参与计数。
- 点击卡片数量打开相应卡片列表。可全选筛选结果，确认后批量移动至同板块的其他分类。删除前需移走全部卡片，包括草稿和停用卡片。隐藏分类会同时隐藏其中的卡片。空分类仅在后台显示。
- 在「设置与备份」→「进入提示」编辑新世界的弹窗。默认开启并使用简体中文通用提示，可自行输入繁体文字。点击标题右侧图标可选 18+、无图标或图标库中的图标。只有 18+ 徽标使用暖红色。正文用空行分段，单独一行的「【免責聲明】」会显示为带分隔线的小标题。按钮留空分别显示“进入”和“退出”。预览和恢复默认都不会自动保存，恢复默认保留当前开关。
- 新世界密码验证通过后才返回提示。确认前不下发分类或卡片。一次性凭证绑定请求 IP 和内容修订号，5 分钟后过期。退出、关闭、按 Esc 或点击遮罩都会取消。关闭提示后密码验证通过即进入。私人收藏不受影响。弹窗仅作提示，不核验年龄，也不记录访客的选择。已完成 0015 的数据库无需新增迁移。
- 隐藏收藏：分别管理新世界和私人收藏的名称、图标、英文标题、独立密码、欢迎词和启用状态
- 批量添加 JSON 时，普通卡片用 `category`。隐藏卡片设 `isHidden: true`，隐藏资源用 `hiddenCollectionId: "new-world"` 和 `hiddenCategoryId`，私人收藏用 `hiddenCollectionId: "private-collection"` 和 `privateType`。分类值填对应页签中的 ID。
- 私人元数据：已购应用可选择“国区 / 美区”，未填写时前台显示“地区未设置”；历史数据库列 `private_status` 与 `last_verified_at` 仅保留兼容，前后台不再读取、写入或展示
- 隐藏资源和私人收藏各自支持分类筛选与本地搜索。私人收藏还可搜索「国区」「美区」。退出后清空隐藏搜索词。应用分类改名不改变地区功能，移出后保留原地区，移回后重新显示。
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
- 全新数据库一次应用全部迁移后，两个隐藏板块默认启用。初始密码公开，可在「设置与备份」查看。请为两个板块分别设置独立密码。未设置或仍用初始密码的板块允许保存草稿，但不能发布卡片。导入备份和恢复历史版本时，只要包含该板块的卡片（包括草稿），整次操作就会暂停，设置密码后可重试。留空保存保留当前密码。导入 v1 至 v8 备份和恢复历史版本均保留目标库密码。
- 0013 只匹配一小时内刚写入、没有后续操作记录且两个板块均保持原始状态的种子库。已有自定义密码不会被覆盖。若分批初始化未触发默认设置，直接在后台设置密码并启用即可。
- 上线后首次读取后台数据、验证入口或执行定时维护时，Worker 自动将已有密码分别转成带随机盐的 PBKDF2-SHA256 哈希，保留原有输入规则和卡片。无需手动运行 SQL。转换后不要直接回退至仅支持明文的旧 Worker。
- 登录失效后，未保存的隐藏卡片、隐藏分类、板块设置和批量 JSON 会清除。只有始终在公开板块编辑的卡片、公开分类和公告可在原标签页重新登录后恢复，最长保留 24 小时。主动退出会清除草稿。支持 BroadcastChannel 的浏览器会同时退出同源后台标签页。
- 后台提示默认密码，设置自定义密码后不显示密码内容。留空保存不会改动密码，修改时填写两次新密码。同一 IP 在 15 分钟窗口内共可失败 5 次，成功后重置，后台登录独立计数。前台连续空闲 15 分钟自动退出，后台时间也计入。

## 验证

```bash
node --test tools/test_worker.js
python tools/validate_admin.py
python tools/validate_migrations.py
python tools/validate_site.py
```

部署前还应执行 `npx wrangler@latest deploy --dry-run`。完成远程 D1 和 Secret 配置后，再登录 `/admin/` 验证添加草稿、预览、发布、删除与备份恢复流程。
