# SAKURA导航

这是我的个人网址收藏站，收录了我常看的影视和动漫网站、常用的下载资源和实用工具。换了设备或浏览器，打开这个页面就能找到它们。

[访问 skrto.top](https://skrto.top/) · [English](README-en.md)

## 怎么用

- **找网站**　按分类浏览，或按名称、描述、网址和关键词搜索。比如搜“追剧”可以找到影视类网站。
- **找回刚打开的网站**　在右上角菜单里选择「最近访问」。每个浏览器各自保留最近打开的 12 个不同网站。
- **调整外观**　用调色板换配色。明暗模式可以跟随系统，也可以手动切换。

## 首页预览

![电脑端深色首页，展示搜索框、分类栏和网站卡片](docs/screenshots/desktop-dark.png)

<details>
<summary>查看手机端浅色首页</summary>

<img src="docs/screenshots/mobile-light.jpg" width="390" alt="手机端浅色首页，分类栏可横向滑动，卡片单列排列">

</details>

截图取自线上首页，收录内容和站点数量可能随时更新。

## 数据与隐私

本站只收录链接，内容由目标网站提供。站内没有广告或第三方统计脚本。本站自行统计匿名访问量和公开卡片点击次数，最近访问列表及外观偏好保存在当前浏览器。

## 维护

前台使用原生 HTML、CSS 和 JavaScript。通过管理后台发布的分类和卡片保存在 Cloudflare D1，首页通过 Workers 读取。接口不可用时，首页会显示随网站发布的公开列表快照。

[日常维护与本地预览](docs/maintenance.md) · [后台部署](docs/admin-setup.md) · [数据库备份与恢复](docs/D1-MAINTENANCE.md)
