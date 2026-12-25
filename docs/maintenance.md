# 日常维护与本地预览

[返回项目说明](../README.md) · [English](maintenance-en.md)

## 更新网址

日常增删网站、调整分类或排序，在管理后台保存并发布即可。正式数据保存在 D1，无需为每次内容更新推送代码。如果前台找不到刚加的网站，先检查卡片是否已发布、分类是否可见，再清除搜索和分类筛选。

**同步备用列表**　首页会先请求 `/api/public/data`。请求失败、超时或返回的数据不完整时，会读取 [公开快照](../assets/js/sites-data.js)。在仓库根目录运行以下命令检查差异。

```sh
python tools/sync_snapshot.py
```

需要更新时运行 `python tools/sync_snapshot.py --write`，再用 `git diff -- assets/js/sites-data.js` 复核公开内容。这个操作只更新本地快照，不会回写数据库。快照随下一次代码部署生效。

**备份**　在「设置与备份」中导出 JSON 可保存内容。公开快照不含私人收藏。升级数据库前，按 [D1 维护与恢复](D1-MAINTENANCE.md) 导出完整 SQL。两种备份都应保存在仓库之外或被忽略的备份目录中。

## 本地预览与检查

体验两个隐藏板块请使用 [本地演示](../README.md#本地演示)。普通静态预览和 Wrangler 不启用演示口令。

在仓库根目录运行 `python -m http.server 8000 --bind 127.0.0.1`，打开 `http://127.0.0.1:8000/`。静态预览使用公开快照。调试后台和数据库请按 [后台部署说明](admin-setup.md) 的本地开发步骤启动 Wrangler。

提交前检查站点、前端和文件差异。

```sh
python tools/validate_site.py
node --test tools/test_frontend.js
git diff --check
```

改动后台、Worker 或数据库时补充运行以下检查。

```sh
node --test tools/test_admin_ui.js tools/test_worker.js
python tools/validate_admin.py
python tools/validate_migrations.py
```

[自动验证](../.github/workflows/site-validation.yml) 与 [外链检查](../.github/workflows/link-health.yml) 分开运行。外链检查需在 GitHub Actions 中手动选择 **Navigation link health report → Run workflow**，或在本地运行 `python tools/check_links.py --output link-health-report.md`。检查跳过双按钮卡片。遇到 403、超时或验证页面时先人工确认，报告不会修改链接。

## 发布与排查

1. 首次部署按 [后台部署说明](admin-setup.md) 配置 D1、静态资源和密钥。已有站点不要重复初始化。
2. 涉及新数据库结构时，先备份并应用兼容的增量迁移。Git 自动部署不会升级 D1。
3. 推送到 `main` 后，在 Cloudflare 控制台的 **Workers & Pages → 项目 → Deployments** 核对生产版本和构建日志。普通发布无需更改 DNS。
4. 若页面仍旧，先核对部署对应的提交，再刷新页面。若只有列表过时，检查公开接口是否成功返回，页面可能正在使用快照。

## 代码与数据速查

| 位置 | 用途 |
| --- | --- |
| [首页](../index.html)、[样式](../assets/css/sakura.css) | 页面布局、主题和响应式显示 |
| [核心逻辑](../assets/js/sakura-core.js)、[界面交互](../assets/js/sakura-app.js) | 搜索、分类、配色和最近访问 |
| [数据加载](../assets/js/data-loader.js)、[访问统计](../assets/js/analytics.js) | 公开接口回退和匿名访问上报 |
| [管理后台](../admin/)、[Worker](../worker/index.mjs)、[配置](../wrangler.jsonc) | 内容管理、接口和部署绑定 |
| [数据库迁移](../migrations/)、[维护工具](../tools/) | 结构升级、验证和快照同步 |

- 卡片的 `id` 必须唯一且稳定，最近访问靠它关联网站。`addedAt` 使用 `YYYY-MM-DD`，用于 14 天内的 `NEW` 标记和页脚更新日期。
- 第一个按钮使用 `url` 跳转或 `copyText` 复制。单按钮可用 `singleLabel` 改名。双按钮用 `urlLabel` 命名第一项，第二项使用 `secondaryUrlLabel` 和 `secondaryUrl` 或 `secondaryCopyText`。未配置第二项时显示「暂无」，指向站内 404 页面。公开卡片的复制内容会随公开数据传给访客，请勿填写私人信息。
- 卡片继承分类的本地 [Font Awesome 图标](../assets/fontawesome-5.15.4/LICENSE.txt)，无需单独的 `icon` 字段。站点图标从 [透明母版](../sakura-icon.png) 导出，替换时同步更新 favicon、主屏和分享图片。
- 浏览器分别以 `sakura-theme`、`sakura-color-theme` 和 `sakura-recent-visits` 保存明暗模式、配色和最近访问。搜索和筛选在本地执行，分享带参数的地址会带上查询条件。
- [静态响应规则](../_headers) 让页面、脚本和样式在使用前重新验证。主屏配置缓存 1 小时，图片 7 天，图标字体 30 天。网站没有注册 Service Worker。
- 预览图保存在 [screenshots](screenshots/)。更新时使用空白浏览器会话，分别截取 1440 × 900 深色桌面首页和 390 × 844 浅色手机首页，避免展示个人记录。
