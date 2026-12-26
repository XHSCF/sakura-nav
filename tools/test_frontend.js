"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../assets/js/sakura-core.js");

test("single actions fall back safely and search indexes labels without copy payloads", () => {
  assert.deepEqual(core.siteActions({ url: 42 }), []);
  assert.deepEqual(core.siteActions({ url: "/", urlLabel: "  " }), [{ label: "点击进入", url: "/" }]);
  const entry = core.searchEntry({ name: "示例", singleLabel: "复制规则", copyText: "payload-only" }, "工具");
  assert.ok(entry.searchable.includes("复制规则"));
  assert.ok(!entry.searchable.includes("payload-only"));
});

test("copy actions preserve whitespace, custom single labels and both button orders", () => {
  const text = "  第一行\n<配置> & 'x'  ";
  const url = "https://example.test/";
  assert.deepEqual(core.siteActions({ copyText: text }), [{ label: "点击复制", copyText: text }]);
  assert.deepEqual(core.siteActions({ url, singleLabel: "官网" }), [{ label: "官网", url }]);
  for (const first of [{ url }, { copyText: text }]) {
    for (const second of [{ secondaryUrl: url + "2" }, { secondaryCopyText: text }]) {
      const actions = core.siteActions({ ...first, ...second, urlLabel: "甲", secondaryUrlLabel: "乙" });
      assert.deepEqual(actions[0], { label: "甲", ...first });
      assert.equal(actions[1].label, "乙");
      assert.equal(actions[1].copyText, second.secondaryCopyText);
      assert.equal(actions[1].url, second.secondaryUrl);
    }
  }
});

const repositoryRoot = path.resolve(__dirname, "..");

test("public search ranks literal names above keywords and category aliases", () => {
  const score = (name, keywords = []) => core.searchScore(
    core.searchEntry({ name, category: "software", keywords }, "PC专区"), ["电脑"]);
  assert.ok(score("电脑") > score("电脑工具"));
  assert.ok(score("电脑工具") > score("应用", ["电脑"]));
  assert.ok(score("应用", ["电脑"]) > score("应用"));
  assert.ok(score("应用") > 0);
  const entry = core.searchEntry({ name: "示例", category: "ios" }, "iOS专区");
  assert.ok(core.searchScore(entry, core.queryTerms("iPhone 示例")) > 0);
  assert.equal(core.searchScore(entry, core.queryTerms("iPhone 电脑")), -1);
  assert.equal(core.searchScore(entry, ["iph"]), -1);
  assert.equal(core.searchScore(entry, []), 0);
});

test("short copy keeps original text searchable and respects future edits", () => {
  const description = "提供全球各地区 Apple、Google Play 等礼品卡购买及游戏充值服务。";
  const entry = core.searchEntry({ name: "SEAGM", description }, "iOS专区");
  assert.ok(core.searchScore(entry, ["google", "多区"]) > 0);
  assert.ok(core.shortDescription(description).length < description.length);
  assert.equal(core.shortDescription("新文案"), "新文案");
});

test("public pages use the current brand without exposing repository details", () => {
  const publicPages = ["index.html", "about/index.html", "404.html"];

  publicPages.forEach((relativePath) => {
    const source = fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8");
    assert.match(source, /SAKURA导航/);
    assert.doesNotMatch(source, /SAKURA手记/);
    assert.doesNotMatch(source, /github\.com\/XHSCF\/sakura-nav|GitHub 仓库|Cloudflare 自动部署/);
    assert.doesNotMatch(source, /assets\/images\/og-sakura\.png/);
    assert.match(source, /<meta name="twitter:card" content="summary">/);
    assert.match(source, /<meta name="theme-color" content="#f7f8fa">/);
    assert.match(source, /<meta (?:property="og:image"|name="twitter:image") content="https:\/\/skrto\.top\/assets\/images\/icons\/pwa-512\.png">/);
    assert.match(source, /data-color-theme-control/);
    assert.match(source, /data-color-theme-toggle/);
    assert.match(source, /data-color-theme-panel/);
  });

  const manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.name, "SAKURA导航");
  assert.equal(manifest.short_name, "SAKURA导航");
  assert.equal(manifest.background_color, "#f7f8fa");
  assert.equal(manifest.theme_color, "#f7f8fa");
});

test("theme mode follows the expected three-state cycle", () => {
  assert.equal(core.normalizeThemeMode(null), "auto");
  assert.equal(core.resolveTheme("auto", false), "light");
  assert.equal(core.resolveTheme("auto", true), "dark");
  assert.equal(core.nextThemeMode("auto"), "light");
  assert.equal(core.nextThemeMode("light"), "dark");
  assert.equal(core.nextThemeMode("dark"), "auto");
});

test("home greetings change at local hour boundaries", () => {
  const greetings = ["夜深了，早点", "早上好", "上午好", "中午好", "下午好", "晚上好", "夜深了，今天"];
  const hours = [0, 6, 9, 12, 14, 18, 22];
  hours.forEach((hour, index) => {
    const date = new Date(2026, 5, 10, hour);
    assert.ok(core.homeGreeting(date)[1].startsWith(greetings[index]));
    date.setMinutes(-1);
    assert.ok(core.homeGreeting(date)[1].startsWith(greetings.at(index - 1)));
  });
});

test("holiday greetings override the time of day only on the holiday", () => {
  for (const [month, day, greeting] of [
    [1, 1, "新年快乐"], [2, 17, "新春快乐"], [9, 25, "中秋快乐"], [12, 25, "圣诞快乐"]
  ]) {
    const date = new Date(2026, month - 1, day, 23, 59);
    assert.ok(core.homeGreeting(date)[1].startsWith(greeting));
    date.setMinutes(60);
    assert.equal(core.homeGreeting(date)[1], "夜深了，早点休息吧");
  }
});

test("color themes include every requested palette and default to Apple blue", () => {
  assert.deepEqual(
    core.colorThemes.map((theme) => [theme.id, theme.name, theme.color]),
    [
      ["default", "默认", "#007AFF"],
      ["miku", "初音绿", "#39C5BB"],
      ["purple", "星芋紫", "#8875E8"],
      ["ocean", "海洋蓝", "#00A6D6"],
      ["apple", "苹果绿", "#34C759"],
      ["sakura", "樱花粉", "#F080A5"],
      ["amber", "琥珀橙", "#F5A524"],
      ["black-gold", "香槟金", "#C6A15B"],
      ["teal", "翡翠绿", "#168F78"],
      ["coral", "珊瑚红", "#FF6B6B"]
    ]
  );
  assert.equal(core.normalizeColorTheme(null), "default");
  assert.equal(core.normalizeColorTheme("unknown"), "default");
  assert.equal(core.normalizeColorTheme("purple"), "purple");
});

test("theme initialization applies saved and system preferences before paint", () => {
  const source = fs.readFileSync(path.join(repositoryRoot, "assets/js/theme-init.js"), "utf8");
  function initialize(savedMode, savedColorTheme, systemDark) {
    const dataset = {};
    vm.runInNewContext(source, {
      document: { documentElement: { dataset } },
      window: {
        localStorage: {
          getItem: (key) => key === "sakura-theme" ? savedMode : savedColorTheme
        },
        matchMedia: () => ({ matches: systemDark })
      }
    });
    return dataset;
  }

  for (const { id } of core.colorThemes) {
    assert.equal(initialize("dark", id, false).colorTheme, id);
  }
  assert.deepEqual(initialize(null, null, true), { themeMode: "auto", theme: "dark", colorTheme: "default" });
  assert.deepEqual(initialize("light", "purple", true), { themeMode: "light", theme: "light", colorTheme: "purple" });
  assert.deepEqual(initialize("dark", "invalid", false), { themeMode: "dark", theme: "dark", colorTheme: "default" });
});

test("application guard waits for navigation data before revealing an initialization fallback", async () => {
  const source = fs.readFileSync(path.join(repositoryRoot, "assets/js/app-guard.js"), "utf8");
  async function fallbackHidden(appReady) {
    const fallback = { hidden: true };
    let onLoad;
    const documentElement = { dataset: appReady ? { appReady: "true" } : {} };
    vm.runInNewContext(source, {
      document: {
        documentElement,
        querySelectorAll: () => [fallback]
      },
      window: {
        SAKURA_DATA_READY: Promise.resolve(),
        addEventListener: (_event, callback) => { onLoad = callback; },
        requestAnimationFrame: (callback) => callback()
      }
    });
    onLoad();
    await new Promise((resolve) => setImmediate(resolve));
    return fallback.hidden;
  }

  assert.equal(await fallbackHidden(true), true);
  assert.equal(await fallbackHidden(false), false);
});

test("database loader accepts legitimate empty data without exposing hidden collections", async () => {
  const source = fs.readFileSync(path.join(repositoryRoot, "assets/js/data-loader.js"), "utf8");
  const bundled = {
    allCategory: { id: "all", name: "全部工具", icon: "fa-star" },
    categories: [{ id: "tools", name: "在线工具", icon: "fa-tools" }],
    sites: [{ id: "example", name: "示例", url: "https://example.com/", category: "tools" }],
    hiddenSection: { passphrase: "secret", sites: [{ id: "hidden", url: "https://hidden.example/" }] }
  };

  async function loadWith(fetch) {
    const window = {
      SAKURA_DATA: bundled,
      setTimeout,
      clearTimeout
    };
    vm.runInNewContext(source, { window, fetch, AbortController, Object, console: { info() {} } });
    return JSON.parse(JSON.stringify(await window.SAKURA_DATA_READY));
  }

  const remote = await loadWith(async () => new Response(JSON.stringify({
    data: {
      categories: [],
      sites: [],
      hiddenSection: { id: "new-world", name: "新世界", icon: "fa-door-open", welcome: "欢迎", unlockHash: "a".repeat(64) },
      announcement: { text: "临时公告" }
    }
  }), { status: 200, headers: { "Content-Type": "application/json" } }));
  assert.equal(remote.source, "database");
  assert.deepEqual(remote.categories, []);
  assert.deepEqual(remote.sites, []);
  assert.deepEqual(remote.announcement, { text: "临时公告" });
  assert.equal(Object.hasOwn(remote, "hiddenSection"), false);

  const fallback = await loadWith(async () => { throw new Error("database offline"); });
  assert.equal(fallback.source, "snapshot");
  assert.deepEqual(fallback.allCategory, bundled.allCategory);
  assert.equal(fallback.sites.length, 1);
  assert.equal(Object.hasOwn(fallback, "hiddenSection"), false);
  assert.equal(fallback.announcement, null);
  assert.match(source, /const timeout = 2000/);
});

test("multi-keyword search normalizes whitespace and matches all terms", () => {
  const site = {
    name: "qBittorrent",
    description: "开源、无广告的跨平台 BitTorrent 客户端。",
    url: "https://www.qbittorrent.org/",
    keywords: ["BT下载", "磁力链接"]
  };
  const terms = core.queryTerms("  开源   bt下载 ");
  assert.deepEqual(terms, ["开源", "bt下载"]);
  assert.equal(core.siteMatchesTerms(site, "PC专区", terms), true);
  assert.equal(core.siteMatchesTerms(site, "PC专区", ["开源", "字幕"]), false);
});

test("single-button and dual-button cards expose complete searchable actions", () => {
  const site = {
    name: "次元城动漫",
    description: "资源丰富的日漫追番软件，解锁会员免广告。",
    url: "https://pan.quark.cn/s/example",
    urlLabel: "夸克",
    secondaryUrl: "https://example.lanzouq.com/example",
    secondaryUrlLabel: "蓝奏云",
    keywords: ["日漫", "追番软件"]
  };

  assert.deepEqual(core.siteActions(site), [
    { label: "夸克", url: "https://pan.quark.cn/s/example" },
    { label: "蓝奏云", url: "https://example.lanzouq.com/example" }
  ]);
  assert.equal(core.hasDualLinks(site), true);
  const singleUrlSite = {
    name: "单链接示例",
    url: "https://example.com/download",
    urlLabel: "下载"
  };
  assert.deepEqual(core.siteActions(singleUrlSite), [
    { label: "下载", url: "https://example.com/download" },
    { label: "暂无", url: "./404.html" }
  ]);
  assert.equal(core.siteMatchesTerms(singleUrlSite, "安卓专区", ["暂无"]), true);
  const singleButtonSite = { name: "普通网站", url: "https://example.com/" };
  assert.deepEqual(core.siteActions(singleButtonSite), [
    { label: "点击进入", url: "https://example.com/" }
  ]);
  assert.equal(core.hasDualLinks(singleButtonSite), false);
  assert.equal(core.siteMatchesTerms(singleButtonSite, "在线工具", ["点击进入"]), true);
  assert.equal(core.siteMatchesTerms(site, "安卓专区", ["夸克"]), true);
  assert.equal(core.siteMatchesTerms(site, "安卓专区", ["lanzouq"]), true);
  assert.equal(core.siteMatchesTerms(site, "安卓专区", ["蓝奏云"]), true);
});

test("search highlighting returns safe text segments for matching terms", () => {
  assert.deepEqual(core.highlightSegments("M3U8 在线播放器", ["m3u8", "播放"]), [
    { text: "M3U8", match: true },
    { text: " 在线", match: false },
    { text: "播放", match: true },
    { text: "器", match: false }
  ]);
  assert.deepEqual(core.highlightSegments("<script>", ["script"]), [
    { text: "<", match: false },
    { text: "script", match: true },
    { text: ">", match: false }
  ]);
});

test("browser data and core scripts expose the expected globals", () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-core.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(repositoryRoot, "assets/js/sites-data.js"), "utf8"), context);
  assert.equal(typeof context.SAKURA_CORE.siteMatchesTerms, "function");
  const data = JSON.parse(JSON.stringify(context.window.SAKURA_DATA));
  assert.ok(Array.isArray(data.categories));
  assert.ok(Array.isArray(data.sites));
  assert.ok(data.categories.length > 0);
  assert.ok(data.sites.length > 0);
  assert.deepEqual(data.categories.find((category) => category.id === "software"), {
    id: "software",
    name: "PC专区",
    icon: "fa-desktop"
  });
  data.sites.forEach((site) => {
    assert.ok([1, 2].includes(core.siteActions(site).length));
  });

  assert.equal(Object.hasOwn(data, "hiddenSection"), false);
  assert.doesNotMatch(fs.readFileSync(path.join(repositoryRoot, "assets/js/sites-data.js"), "utf8"), /hiddenSection|passphrase/);
});

test("hidden collections unlock only through the server and clear client state on exit", () => {
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const loader = fs.readFileSync(path.join(repositoryRoot, "assets/js/data-loader.js"), "utf8");
  const publicHandlers = application.slice(application.indexOf('searchForm?.addEventListener("submit"'));
  assert.doesNotMatch(publicHandlers, /unlockHiddenSection|queueHiddenUnlock/);
  assert.match(application, /entryDialog\.addEventListener\("submit"[\s\S]*?unlockHiddenSection\(entryInput\.value\)/);
  assert.equal(application.match(/unlockHiddenSection\(/g).length, 2);
  assert.doesNotMatch(application, /queueHiddenUnlock|hiddenUnlockTimer/);
  for (const file of ["index.html", "about/index.html"]) {
    const html = fs.readFileSync(path.join(repositoryRoot, file), "utf8");
    if (html.includes("data-entry-dialog")) {
      assert.match(html, /<h2 id="entry-title">隐藏空间<\/h2>/);
      assert.match(html, /aria-label="密码" placeholder="请输入密码"/);
    }
    assert.match(html, /最近访问<\/a>[\s\S]*隐藏空间[\s\S]*关于<\/a>/);
  }
  assert.match(application, /fetch\("\.\/api\/public\/hidden", \{[\s\S]*body: JSON\.stringify\(\{ passphrase: candidate \}\)/);
  assert.match(application, /function leaveHiddenSectionForNavigation\(\)[\s\S]*?state\.privateType = "all";[\s\S]*?privateTools\.hidden = true;/);
  assert.match(application, /function cancelPendingHiddenUnlock\(\)[\s\S]*?pendingUnlock\?\.abort\(\);[\s\S]*?rejectedInput = false;/);
  assert.match(application, /function leaveHiddenSectionForNavigation\(\)[\s\S]*?closeEntryDialog\(\);[\s\S]*?if \(!state\.hidden\) return;/);
  assert.match(application, /function closeEntryDialog\(\)[\s\S]*?cancelPendingHiddenUnlock\(\);[\s\S]*?entryInput\.value = ""/);
  assert.match(application, /function exitHiddenSection\(\)[\s\S]*?leaveHiddenSectionForNavigation\(\);/);
  assert.match(application, /privateTypeFilter\.replaceChildren\(\);\s*delete privateTypeFilter\.dataset\.privateTypeSignature/);
  assert.match(application, /window\.addEventListener\("pagehide"/);
  assert.match(application, /url\.searchParams\.delete\("q"\)/);
  assert.match(application, /hiddenSitesRoot\?\.replaceChildren\(\);\s*hiddenConfig = null;/);
  assert.doesNotMatch(application, /unlockHash|crypto\.subtle\.digest/);
  assert.doesNotMatch(loader, /hiddenSection|hiddenCollections|passphrase|unlockHash/);
});

test("menu unlock requires an open dialog, ignores duplicates and cancels stale responses", async () => {
  const source = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const requests = [];
  const sandbox = {
    AbortController,
    bind(node, text) { node.textContent = text; },
    entryInput: { value: "example" },
    entryStatus: {},
    entryDialog: { open: false, close() { this.open = false; } },
    state: { hidden: false },
    fetch: (_, options) => new Promise(resolve => requests.push({ resolve, signal: options.signal })),
    enterHiddenSection() { sandbox.state.hidden = true; }
  };
  vm.runInNewContext(`
    let pendingUnlock = null, rejectedInput = false, hiddenConfig = null;
    ${source.slice(source.indexOf("function unlockCandidate("), source.indexOf("function openEntryDialog("))}
  `, sandbox);
  await sandbox.unlockHiddenSection("example");
  assert.equal(requests.length, 0);
  sandbox.entryDialog.open = true;
  const first = sandbox.unlockHiddenSection("example");
  await sandbox.unlockHiddenSection("example");
  assert.equal(requests.length, 1);
  requests[0].resolve({ status: 403, json: async () => ({}) });
  await first;
  await sandbox.unlockHiddenSection("example");
  assert.equal(requests.length, 1);

  sandbox.cancelPendingHiddenUnlock();
  const late = sandbox.unlockHiddenSection("example");
  sandbox.cancelPendingHiddenUnlock();
  assert.equal(requests[1].signal.aborted, true);
  const success = { ok: true, json: async () => ({ data: { sites: [] } }) };
  requests[1].resolve(success);
  await late;
  assert.equal(sandbox.state.hidden, false);
  const current = sandbox.unlockHiddenSection("example");
  requests[2].resolve(success);
  await current;
  assert.equal(sandbox.state.hidden, true);
  assert.equal(sandbox.entryInput.value, "");
  assert.equal(sandbox.entryDialog.open, false);
});

test("collection search matches managed names and app regions without indexing copy text", () => {
  const app = { name: "Demo", description: "示例", privateType: "app", appStoreRegion: "cn", copyText: "payload-only" };
  const matches = (query, site = app) => core.siteMatchesTerms(site, "自定分类", core.queryTerms(query));
  assert.ok(matches("  dEMo  示例 自定分类 国区 "));
  assert.ok(matches("美区", { ...app, appStoreRegion: "us" }));
  assert.ok(!matches("美区"));
  assert.ok(!matches("国区", { ...app, privateType: "resource" }));
  assert.ok(!matches("已购应用"));
  assert.ok(!matches("payload-only"));
});

test("unlocked collections share scoped search and retain managed filters and app badges", () => {
  const html = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  assert.match(html, /data-resource-search [^>]*autocomplete="off"[^>]*disabled>/);
  assert.match(html, /data-resource-clear/);
  assert.match(html, /class="category-bar private-type-filter" data-private-type-filter/);
  assert.match(html, /data-hidden-section-notice/);
  assert.match(html, /data-hidden-section-title-icon/);
  assert.doesNotMatch(html, /hidden-world-welcome-icon|data-hidden-section-icon/);
  assert.match(application, /core\.queryTerms\(resourceSearch\.value\)[\s\S]*const sites = allSites\.filter[\s\S]*const typeSites = sites\.filter/);
  assert.match(application, /resourceSearch\.disabled = true;\s*resourceSearch\.value = ""/);
  assert.match(application, /privateType:\s*"all"/);
  assert.match(application, /已购应用/);
  assert.match(application, /fa-layer-group[\s\S]*fa-mobile-alt[\s\S]*fa-globe[\s\S]*fa-archive[\s\S]*fa-tags/);
  assert.match(application, /hiddenNotice\.hidden = isPrivate/);
  assert.match(application, /privateTypes\.find\(type => type.id === hiddenCategory\(site\)\)[\s\S]*privateCollection: isPrivate/);
  assert.match(application, /const groupPrivateSites = isPrivate && state\.privateType === "all"/);
  assert.match(application, /privateTypes\.filter\(\(type\) => type\.id !== "all"\)[\s\S]*if \(typeSites\.length\) fragment\.appendChild\(createPrivateTypeGroup\(type, typeSites\)\)/);
  assert.match(application, /function createPrivateTypeGroup\(type, sites\)[\s\S]*privateCollection: true,[\s\S]*category: type/);
  assert.match(application, /hiddenSitesRoot\.classList\.toggle\("is-grouped-private", groupPrivateSites\)/);
  assert.match(application, /appStoreRegionNames\[site\.appStoreRegion\] \|\| "地区未设置"/);
  assert.match(application, /resourceSearch\.disabled = false;[\s\S]*"搜索私人收藏" : "搜索隐藏资源"/);
  assert.match(application, /listenForSearch\(resourceSearch,[\s\S]*if \(state\.hidden\) renderHiddenSection\(\)/);
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  assert.match(stylesheet, /\.private-collection-tools\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
  assert.match(stylesheet, /\.hidden-world-notice\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
  assert.match(stylesheet, /\.hidden-world-grid\.is-grouped-private\s*\{\s*display:\s*block;/);
  assert.match(stylesheet, /\.site-card-private-meta\s*\{[^}]*color:\s*var\(--primary-strong\);[^}]*background:\s*var\(--action-bg\);/s);
  assert.match(stylesheet, /\.hidden-world-welcome\s*\{[^}]*border:\s*1px solid var\(--card-border\);[^}]*background:\s*var\(--card-bg\);[^}]*box-shadow:\s*var\(--card-shadow\);/s);
  assert.doesNotMatch(stylesheet, /\.hidden-world-welcome-icon|\.hidden-world-welcome::after/);
  assert.doesNotMatch(stylesheet, /\.private-type-button/);
  assert.doesNotMatch(application, /privateStatus|lastVerifiedAt|状态未设置|确认于/);
  assert.match(application, /privateTypeFilter\.dataset\.privateTypeSignature/);
  assert.match(application, /key\.replace\(\/\[A-Z\]\/g,[\s\S]*data-\$\{attributeKey\}/);
  assert.match(application, /privateTypeFilter\?\.addEventListener\("click",[\s\S]*renderHiddenSection\(true\)/);
  assert.doesNotMatch(html, /data-private-status|data-private-verified/);
});

test("all normal and hidden cards render actions with the expected visit behavior", () => {
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");

  assert.match(application, /const cardActions = core\.siteActions\(site\)/);
  assert.match(application, /const cardBody = document\.createElement\("div"\)/);
  assert.doesNotMatch(application, /cardBody\.href\s*=/);
  assert.match(application, /article\.classList\.toggle\("has-single-action", cardActions\.length === 1\)/);
  assert.match(application, /if \(hasCardActions\) \{\s*const actions = document\.createElement\("div"\)/);
  assert.match(application, /if \(!hiddenCard\) actionLink\.addEventListener\("click", \(\) => \{ trackVisit\(site\.id\); reportSiteClick\(site\.id\); \}\)/);
  assert.match(application, /if \(!hiddenCard\) \{\s*const category = document\.createElement\("span"\)/);
  assert.match(application, /if \(meta\.childElementCount\) copy\.appendChild\(meta\)/);
  assert.match(application, /const titleRow = document\.createElement\("div"\);[\s\S]*titleRow\.className = "site-card-title-row"/);
  assert.match(application, /let newBadge = null;[\s\S]*newBadge\.textContent = "NEW";[\s\S]*titleRow\.appendChild\(title\);\s*if \(newBadge\) titleRow\.appendChild\(newBadge\);\s*copy\.append\(titleRow, description\)/);
  assert.doesNotMatch(application, /cardBody\.appendChild\(newBadge\)/);
  assert.doesNotMatch(application, /meta\.appendChild\(newBadge\)/);
  assert.match(stylesheet, /\.site-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\);[^}]*gap:\s*12px;/s);
  assert.match(stylesheet, /\.site-card-link\s*\{[^}]*min-height:\s*116px;[^}]*align-items:\s*center;[^}]*padding:\s*12px 16px;/s);
  assert.match(stylesheet, /\.site-card-link\s*\{[^}]*border:\s*1px solid var\(--card-border\);[^}]*background:\s*var\(--card-bg\);[^}]*box-shadow:\s*var\(--card-shadow\);/s);
  assert.doesNotMatch(stylesheet, /\.site-card-link\s*\{[^}]*transition:\s*background-color/s);
  assert.doesNotMatch(stylesheet, /\.site-card-link\s*\{[^}]*box-shadow:\s*0 1px 0/s);
  assert.match(stylesheet, /@media \(max-width: 719px\)\s*\{\s*\.site-grid \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(stylesheet, /@media \(max-width:\s*470px\)[\s\S]*?\.site-grid\s*\{[^}]*gap:\s*10px;[^}]*\}\s*\.site-card-link\s*\{[^}]*min-height:\s*104px;/);
  assert.match(stylesheet, /\.site-card-copy\s*\{[^}]*display:\s*flex;[^}]*flex:\s*1 1 0;[^}]*justify-content:\s*center;[^}]*flex-direction:\s*column;/s);
  assert.match(application, /cardBody\.append\(iconBox, copy\);[\s\S]*cardBody\.appendChild\(actions\);/);
  assert.match(stylesheet, /\.site-card-actions\s*\{[^}]*width:\s*max-content;[^}]*min-width:\s*92px;[^}]*max-width:\s*38%;[^}]*flex-direction:\s*column;[^}]*gap:\s*7px;/s);
  assert.match(stylesheet, /\.site-card-action\s*\{[^}]*overflow-wrap:\s*anywhere;/);
  assert.match(stylesheet, /\.site-card-action > span\s*\{[^}]*white-space:\s*normal;/);
  assert.match(stylesheet, /\.site-card-action\s*\{[^}]*min-height:\s*36px;[^}]*border-radius:\s*999px;[^}]*font-size:\s*12px;/s);
  assert.match(stylesheet, /\.site-card-title-row\s*\{[^}]*display:\s*flex;[^}]*min-width:\s*0;[^}]*align-items:\s*center;[^}]*flex-wrap:\s*wrap;[^}]*gap:\s*5px 8px;/s);
  assert.match(stylesheet, /\.site-card-new\s*\{[^}]*flex:\s*0 0 auto;[^}]*border:\s*0;[^}]*color:\s*var\(--primary-strong\);[^}]*background:\s*var\(--action-bg\);[^}]*box-shadow:\s*none;[^}]*font-size:\s*10px;/s);
  assert.doesNotMatch(stylesheet, /\.site-card-new\s*\{[^}]*position:\s*absolute/s);
  assert.match(stylesheet, /\.site-icon\s*\{[^}]*flex:\s*0 0 64px;[^}]*width:\s*64px;[^}]*height:\s*64px;[^}]*border:\s*0;[^}]*border-radius:\s*0;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.site-icon i\s*\{[^}]*font-size:\s*40px;/s);
  assert.match(stylesheet, /:root\[data-theme="dark"\] \.site-icon i\s*\{[^}]*font-size:\s*34px;[^}]*color:\s*color-mix\(in srgb, var\(--primary\) 78%, var\(--text\)\);/);
  assert.match(stylesheet, /:root\[data-theme="dark"\] \.site-card-description\s*\{[^}]*color:\s*#aeb1c1;/);
  assert.match(stylesheet, /\.site-card-title\s*\{[^}]*display:\s*-webkit-box;[^}]*font-size:\s*18px;[^}]*font-weight:\s*760;[^}]*-webkit-line-clamp:\s*2;/s);
  assert.match(stylesheet, /@media \(max-width:\s*1050px\)[\s\S]*?\.site-card-link\s*\{[^}]*min-height:\s*112px;/);
  assert.doesNotMatch(stylesheet, /\.site-card-description\s*\{[^}]*min-height:/);
  assert.match(stylesheet, /\.site-card-description\s*\{[^}]*color:\s*#626176;[^}]*font-size:\s*15px;[^}]*font-weight:\s*480;[^}]*-webkit-line-clamp:\s*2;/s);
  assert.match(stylesheet, /@media \(hover:\s*hover\) and \(pointer:\s*fine\)\s*\{[\s\S]*?\.site-card-link:hover \.site-icon\s*\{[^}]*translate3d\(0, -2px, 0\) rotate\(-4deg\) scale\(1\.07\);/);
  assert.match(stylesheet, /\.site-card-link\.is-icon-pressed \.site-icon,[\s\S]*?\.site-card-link:active \.site-icon\s*\{[^}]*translate3d\(0, -1px, 0\) rotate\(-4deg\) scale\(1\.07\);[^}]*transition-duration:\s*120ms;/s);
  assert.match(application, /function pressCardIcon\(event\)[\s\S]*event\.target\.closest\?\.\("\.site-card-link"\)[\s\S]*cardBody\.classList\.add\("is-icon-pressed"\)/);
  assert.match(application, /document\.addEventListener\("pointerdown", pressCardIcon\);[\s\S]*document\.addEventListener\("pointerup", clearPressedCardIcon\);[\s\S]*document\.addEventListener\("pointercancel", clearPressedCardIcon\);/);
  assert.match(application, /document\.addEventListener\("touchstart", pressCardIcon, \{ passive: true \}\);[\s\S]*document\.addEventListener\("touchend", clearPressedCardIcon, \{ passive: true \}\);[\s\S]*document\.addEventListener\("touchcancel", clearPressedCardIcon, \{ passive: true \}\);/);
  assert.match(stylesheet, /\.site-card-action\s*\{[^}]*border:\s*0;[^}]*color:\s*var\(--primary-strong\);[^}]*background:\s*var\(--action-bg\);[^}]*box-shadow:\s*none;/s);
  assert.doesNotMatch(stylesheet, /\.site-card-action\s*\{[^}]*box-shadow:[^}]*inset 0 [1-9]px 0/s);
  assert.match(stylesheet, /@media \(hover:\s*hover\) and \(pointer:\s*fine\)\s*\{[\s\S]*?\.site-card-action:hover\s*\{[^}]*background:\s*var\(--action-bg-hover\);[^}]*box-shadow:\s*none;[^}]*transform:\s*none;/s);
  assert.match(stylesheet, /\.site-card-action:active\s*\{[^}]*background:\s*var\(--action-bg-active\);[^}]*transform:\s*none;/s);
  assert.doesNotMatch(stylesheet, /\.site-card-action:hover\s*,\s*\.site-card-action:focus-visible/);
  assert.match(stylesheet, /@media \(hover: hover\) and \(pointer: fine\) and \(prefers-reduced-motion: no-preference\)\s*\{\s*\.site-card-link\s*\{[^}]*transition: transform 200ms ease, border-color 200ms ease;\s*\}\s*\.site-card:hover \.site-card-link\s*\{\s*transform: translateY\(-1px\);/);
  assert.doesNotMatch(stylesheet, /\.site-card-link:hover\s*\{[^}]*background:/s);
  assert.match(stylesheet, /\.site-card-link:active\s*\{[^}]*transform:\s*none;/s);
  assert.match(stylesheet, /@media \(max-width:\s*768px\)[\s\S]*?\.site-card-actions\s*\{[^}]*min-width:\s*88px;[\s\S]*?\.site-card-title\s*\{[^}]*font-size:\s*17px;[\s\S]*?\.site-card-description\s*\{[^}]*font-size:\s*14px;[\s\S]*?\.site-icon\s*\{[^}]*flex-basis:\s*60px;[^}]*width:\s*60px;[^}]*height:\s*60px;/);
  assert.match(stylesheet, /@media \(max-width:\s*470px\)[\s\S]*?\.site-card-link\s*\{[^}]*gap:\s*10px;[^}]*padding:\s*8px 12px;[\s\S]*?\.site-card-actions\s*\{[^}]*min-width:\s*76px;[\s\S]*?\.site-icon\s*\{[^}]*flex-basis:\s*52px;/);
  assert.match(stylesheet, /@media \(max-width:\s*350px\)[\s\S]*?\.site-card-actions\s*\{[^}]*min-width:\s*70px;[\s\S]*?\.site-icon\s*\{[^}]*flex-basis:\s*48px;/);
  assert.doesNotMatch(application, /sakura-favorites|favorite-button|favorite-order|scheduleFavoriteFocus|toggleFavorite|moveFavorite/);
  assert.doesNotMatch(stylesheet, /favorite-button|favorite-order|has-order-controls|--favorite-foreground/);
});

test("maintenance states, private click counting and temporary announcements are progressively rendered", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  assert.match(homepage, /data-site-announcement[^>]*hidden>[\s\S]*data-site-announcement-text/);
  assert.match(application, /data\.announcement\?\.text[\s\S]*siteAnnouncement\.hidden = false/);
  assert.match(application, /function reportSiteClick\(siteId\)[\s\S]*"\.\/api\/public\/click"[\s\S]*keepalive: true[\s\S]*JSON\.stringify\(\{ siteId \}\)/);
  assert.doesNotMatch(application, /reportSiteClick\([^)]*,/);
  assert.match(application, /site\.maintenanceStatus === "review" \? "待复查" : "临时失效"/);
  assert.match(application, /document\.createElement\(site\.maintenanceStatus === "unavailable" \? "span" : action\.copyText \? "button" : "a"\)/);
  assert.match(application, /actionLink\.setAttribute\("aria-disabled", "true"\)/);
  assert.match(stylesheet, /\.site-announcement\s*\{[^}]*width:\s*fit-content;[^}]*max-width:\s*min\(100%, 920px\);/s);
  assert.match(stylesheet, /\.site-card-action\.is-disabled,[\s\S]*cursor:\s*not-allowed;/);
  assert.match(stylesheet, /\.site-card-maintenance\.is-review[\s\S]*\.site-card-maintenance\.is-unavailable/);
});

test("navigation controls use lightweight Liquid Glass with accessible fallbacks", () => {
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");

  assert.match(stylesheet, /:root\s*\{[^}]*--glass-bg:\s*rgba\(255, 255, 255, 0\.58\);[^}]*--glass-border:[^}]*--glass-shadow:/s);
  assert.match(stylesheet, /:root\[data-theme="dark"\]\s*\{[^}]*--glass-bg:\s*rgba\(33, 36, 49, 0\.6\);[^}]*--glass-border:[^}]*--glass-shadow:/s);
  assert.match(stylesheet, /:root\s*\{[^}]*--layer-border:\s*rgba\(37, 35, 56, 0\.14\);[^}]*--card-bg:\s*#fdfdff;[^}]*--card-border:\s*rgba\(37, 35, 56, 0\.075\);[^}]*--card-shadow:\s*0 3px 12px rgba\(37, 35, 56, 0\.035\);[^}]*--control-bg:/s);
  assert.match(stylesheet, /:root\[data-theme="dark"\]\s*\{[^}]*--card-bg:\s*#16181f;[^}]*--card-border:\s*rgba\(255, 255, 255, 0\.09\);[^}]*--card-shadow:\s*none;/s);
  assert.match(stylesheet, /:root\s*\{[^}]*--header-bg:\s*rgba\(247, 248, 250, 0\.97\);[^}]*--category-track-bg:\s*rgba\(255, 255, 255, 0\.76\);[^}]*--category-track-bg-fallback:\s*#ffffff;[^}]*--category-track-border:\s*rgba\(37, 35, 56, 0\.075\);[^}]*--category-track-shadow:[^}]*--category-selected-bg:\s*color-mix\(in srgb, var\(--primary\) 10%, var\(--surface-solid\)\);/s);
  assert.match(stylesheet, /:root\[data-theme="dark"\]\s*\{[^}]*--header-bg:\s*rgba\(15, 16, 21, 0\.97\);[^}]*--category-track-bg:\s*rgba\(22, 24, 31, 0\.80\);[^}]*--category-track-bg-fallback:\s*#1c1c1e;[^}]*--category-track-border:\s*rgba\(255, 255, 255, 0\.09\);[^}]*--category-selected-bg:\s*color-mix\(in srgb, var\(--primary\) 18%, var\(--card-bg\)\);/s);
  assert.match(stylesheet, /\.site-header\s*\{[^}]*border-bottom:\s*1px solid var\(--layer-border\);/);
  assert.doesNotMatch(stylesheet, /\.site-header\s*\{[^}]*backdrop-filter:/);
  assert.match(stylesheet, /\.site-header::before\s*\{[^}]*backdrop-filter:\s*blur\(20px\) saturate\(155%\);/);
  assert.match(stylesheet, /\.color-theme-panel,\s*\.site-nav\s*\{[^}]*background:\s*var\(--popup-bg\);[^}]*backdrop-filter:\s*blur\(24px\) saturate\(120%\);/);
  for (const item of ["nav-link", "color-theme-option"]) {
    assert.match(stylesheet, new RegExp(`\\.${item}\\s*\\{[^}]*background:\\s*transparent;`));
  }
  assert.match(stylesheet, /\.icon-button\s*\{[^}]*border:\s*1px solid var\(--layer-border\);[^}]*background:\s*var\(--glass-control-bg\);[^}]*box-shadow:\s*none;[^}]*backdrop-filter:\s*blur\(16px\) saturate\(120%\);/s);
  assert.match(stylesheet, /\.icon-button:hover\s*\{[^}]*background:\s*var\(--glass-control-bg-hover\);[^}]*box-shadow:\s*none;[^}]*transform:\s*none;/s);
  assert.match(stylesheet, /\.category-track\s*\{[^}]*border:\s*1px solid var\(--category-track-border\);[^}]*background:\s*var\(--category-track-bg\);[^}]*box-shadow:\s*var\(--category-track-shadow\);[^}]*backdrop-filter:\s*blur\(26px\) saturate\(115%\);/s);
  assert.match(stylesheet, /@media \(max-width:\s*768px\)[\s\S]*?\.site-nav,\s*\.color-theme-panel\s*\{[^}]*backdrop-filter:\s*blur\(18px\) saturate\(105%\);/);
  assert.match(stylesheet, /@supports not \(\(backdrop-filter:\s*blur\(1px\)\) or \(-webkit-backdrop-filter:\s*blur\(1px\)\)\)[\s\S]*?background:\s*var\(--glass-bg-fallback\);/);
  assert.match(stylesheet, /@media \(prefers-reduced-transparency:\s*reduce\)[\s\S]*?\.category-track\s*\{[^}]*background:\s*var\(--category-track-bg-fallback\);[^}]*backdrop-filter:\s*none;/);
});

test("public styles keep a complete Android baseline without modern color mixing", () => {
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  const fallbackStart = stylesheet.indexOf("@supports not (color: color-mix(in srgb, #000 50%, #fff))");
  const reducedTransparencyStart = stylesheet.indexOf("@media (prefers-reduced-transparency: reduce)", fallbackStart);
  const fallback = stylesheet.slice(fallbackStart, reducedTransparencyStart);

  assert.match(stylesheet, /html\s*\{[^}]*-webkit-text-size-adjust:\s*100%;[^}]*text-size-adjust:\s*100%;/s);
  assert.match(stylesheet, /:root\s*\{[^}]*--muted:\s*#6d697d;[^}]*--primary:\s*#007aff;[^}]*--primary-strong:\s*#0066cc;/s);
  assert.notEqual(fallbackStart, -1);
  assert.notEqual(reducedTransparencyStart, -1);
  assert.match(fallback, /body\s*\{[^}]*background:\s*var\(--bg\);/s);
  const themes = [...stylesheet.matchAll(/(:root[^\n{]*) \{[^}]*?--primary: #(\w{6});/g)];
  assert.equal(themes.length, 20);
  for (const [, selector, hex] of themes) {
    const dark = selector.includes('data-theme="dark"');
    const base = Buffer.from(dark ? "16181f" : "ffffff", "hex");
    const mix = weight => Buffer.from(hex, "hex").map((channel, i) =>
      Math.round((channel * weight + base[i] * (100 - weight)) / 100)).toString("hex");
    const start = fallback.indexOf(selector + " {");
    assert.notEqual(start, -1);
    const rule = fallback.slice(start, fallback.indexOf("}", start));
    const weights = dark ? [16, 23, 30, 18] : [12, 18, 24, 10];
    ["action-bg", "action-bg-hover", "action-bg-active", "category-selected-bg"].forEach((key, i) => {
      assert.ok(rule.includes("--" + key + ": #" + mix(weights[i]) + ";"), selector + " " + key);
    });
  }
  assert.doesNotMatch(fallback, /\.segmented-indicator|\.site-header::before|\.category-bar\s*\{/);
  assert.match(fallback, /\.access-notice\s*\{[^}]*border-color:\s*var\(--notice-border\);[^}]*background:\s*var\(--notice-bg\);[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.site-card-action\s*\{[^}]*background:\s*var\(--action-bg\);/s);
  assert.doesNotMatch(fallback, /\.site-card-action\s*\{/);
  assert.match(fallback, /\.site-card-link\s*\{[^}]*border-color:\s*var\(--card-border\);[^}]*background:\s*var\(--card-bg\);[^}]*box-shadow:\s*var\(--card-shadow\);/s);
  assert.match(fallback, /\.category-bar \.filter-chip\s*\{ color: var\(--text\);/);
  assert.match(fallback, /--category-icon-bg:\s*var\(--surface-soft\);[^}]*--category-icon-border:\s*var\(--layer-border\);/s);
});

test("content cards reveal once on scroll with accessible motion fallbacks", () => {
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");

  assert.match(application, /const revealedContentKeys = new Set\(\);/);
  assert.match(application, /function markContentReveal\(element, key, delay = 0\)/);
  assert.match(application, /function refreshContentReveals\(\)[\s\S]*contentRevealObserver\?\.disconnect\(\);/);
  assert.match(application, /typeof window\.IntersectionObserver !== "function"/);
  assert.match(application, /const revealAhead = [1-9]\d*;/);
  assert.match(application, /function isContentTargetInitiallyVisible\(target\)[\s\S]*target\.getBoundingClientRect\(\)[\s\S]*rect\.bottom > 0 && rect\.top < window\.innerHeight \+ revealAhead/);
  assert.match(application, /function revealContentTarget\(target, immediate = false\)[\s\S]*is-content-reveal-immediate[\s\S]*requestAnimationFrame/);
  assert.match(application, /const initiallyVisibleTargets = targets\.filter\(isContentTargetInitiallyVisible\);[\s\S]*revealContentTarget\(target, true\)/);
  assert.match(application, /new IntersectionObserver\([\s\S]*observer\.unobserve\(target\);[\s\S]*revealContentTarget\(target\)/);
  assert.ok(application.includes('rootMargin: `0px 0px ${revealAhead}px 0px`'));
  assert.match(application, /`card:\$\{hiddenCard \? "hidden" : "normal"\}:\$\{site\.id\}`/);
  assert.match(application, /markContentReveal\(heading, `heading:\$\{category\.id\}`\)/);
  assert.match(stylesheet, /\.content-reveal\s*\{[^}]*opacity:\s*0;[^}]*transform:\s*translate3d\(0, 16px, 0\);[^}]*620ms cubic-bezier\(0\.22, 1, 0\.36, 1\)/s);
  assert.match(stylesheet, /\.content-reveal\.is-content-revealed\s*\{[^}]*opacity:\s*1;[^}]*transform:\s*none;/s);
  assert.match(stylesheet, /\.content-reveal\.is-content-reveal-immediate\s*\{[^}]*transition:\s*none;/s);
  assert.match(stylesheet, /@media \(min-width: 769px\) and \(hover: hover\) and \(pointer: fine\)[\s\S]*?\.content-reveal\s*\{[^}]*filter:\s*blur\(1\.5px\);/);
  assert.match(stylesheet, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.content-reveal,[\s\S]*?opacity:\s*1;[\s\S]*?transition:\s*none;/);
  assert.doesNotMatch(stylesheet, /site-card-enter|\.site-card:nth-child\([^)]*\)[^{]*\{[^}]*animation-delay/s);
});

test("cards and square controls use responsive Apple-style continuous corners", () => {
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");

  assert.match(stylesheet, /:root\s*\{[^}]*--apple-corner-card:\s*24px;[^}]*--apple-corner-panel:\s*24px;[^}]*--apple-corner-control:\s*14px;[^}]*--apple-corner-icon:\s*18px;/s);
  assert.match(stylesheet, /\.site-card-link\s*\{[^}]*border-radius:\s*var\(--apple-corner-card\);/s);
  assert.match(stylesheet, /\.icon-button\s*\{[^}]*border-radius:\s*var\(--apple-corner-control\);/s);
  assert.match(stylesheet, /@media \(max-width:\s*768px\)\s*\{[\s\S]*?:root\s*\{[^}]*--apple-corner-card:\s*22px;[^}]*--apple-corner-panel:\s*22px;[^}]*--apple-corner-control:\s*13px;[^}]*--apple-corner-icon:\s*17px;/);
  assert.match(stylesheet, /@supports \(corner-shape:\s*squircle\)\s*\{[\s\S]*?\.icon-button:not\(\.back-to-top\),[\s\S]*?\.site-card-link,[\s\S]*?\.prose-card,[\s\S]*?\.button\s*\{\s*corner-shape:\s*squircle;/);
  assert.doesNotMatch(stylesheet.match(/@supports \(corner-shape:\s*squircle\)[\s\S]*?\n\}/)?.[0] || "", /\.site-icon/);
  assert.match(stylesheet, /\.site-card-action\s*\{[^}]*border-radius:\s*999px;/s);
  assert.match(stylesheet, /\.category-bar\s*\{[^}]*border-radius:\s*999px;/s);
});

test("page background uses solid neutral colors without ambient gradients", () => {
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  const bodyBlock = stylesheet.match(/\nbody\s*\{([\s\S]*?)\n\}/)?.[1] || "";

  assert.match(stylesheet, /:root\s*\{[^}]*--bg:\s*#f7f8fa;/s);
  assert.match(stylesheet, /:root\[data-theme="dark"\]\s*\{[^}]*--bg:\s*#0d0f14;/s);
  assert.match(stylesheet, /html\s*\{[^}]*background:\s*var\(--bg\);/s);
  assert.match(bodyBlock, /background:\s*var\(--bg\);/s);
  assert.doesNotMatch(stylesheet, /--page-ambient-|\.admin-atmosphere/);
  assert.doesNotMatch(bodyBlock, /gradient\(/);
});

test("segmented controls use one sliding indicator without bounce", () => {
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");

  assert.doesNotMatch(stylesheet, /\.hero::before\s*\{/);
  assert.match(stylesheet, /\.category-track\s*\{[^}]*background:\s*var\(--category-track-bg\);[^}]*box-shadow:\s*var\(--category-track-shadow\);/s);
  assert.doesNotMatch(stylesheet, /\.category-track\s*\{[^}]*0 8px 24px/s);
  assert.match(stylesheet, /\.filter-chip-count,\s*\.group-count\s*\{[^}]*height:\s*22px;[^}]*font-variant-numeric:\s*tabular-nums;/s);
  assert.doesNotMatch(stylesheet, /\.filter-chip-count\s*\{[^}]*(?:background|border|padding):/);
  assert.match(stylesheet, /\.category-bar \.filter-chip,[^{]*\{\s*-webkit-tap-highlight-color: transparent;/);
  assert.match(stylesheet, /\.category-bar \.filter-chip:active\s*\{\s*color: var\(--primary-strong\);\s*\}/);
  assert.match(stylesheet, /@media \(hover: hover\) and \(pointer: fine\)[\s\S]*\.category-bar \.filter-chip::before\s*\{[^}]*inset: calc\(var\(--track-edge\) - 2px \+ var\(--hit-extension\)\) 0;/);
  assert.match(stylesheet, /\.filter-chip:not\(\.is-active\):hover::before\s*\{\s*background:/);
  assert.match(stylesheet, /\.category-bar \.filter-chip:focus-visible\s*\{[^}]*outline-offset:\s*-2px;/);
  assert.match(stylesheet, /\.search-result strong\s*\{[^}]*color:\s*var\(--primary-strong\);/);
  assert.match(stylesheet, /\.filter-chip-count\s*\{[^}]*margin-left:\s*6px;/s);
  assert.match(stylesheet, /\.group-count\s*\{[^}]*min-width:\s*24px;[^}]*margin-left:\s*-4px;/s);
  assert.match(stylesheet, /\.category-bar \.filter-chip\s*\{[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.segmented-indicator\s*\{[^}]*width:\s*var\(--segmented-indicator-width, 0px\);[^}]*transform:\s*translate3d\(var\(--segmented-indicator-x, 0px\), 0, 0\);[^}]*width 240ms[^}]*transform 240ms/s);
  assert.match(stylesheet, /\.segmented-indicator\s*\{[^}]*border:\s*1px solid var\(--category-selected-border\);[^}]*background:\s*var\(--category-selected-bg\);[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.category-bar \.filter-chip\.is-active,[\s\S]*?\.category-bar \.filter-chip\[aria-pressed="true"\]\s*\{[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.site-card-action\s*\{[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.site-card-action:focus-visible\s*\{[^}]*box-shadow:\s*none;[^}]*outline:\s*3px solid color-mix\(in srgb, var\(--primary\) 24%, transparent\);/s);
  assert.match(application, /viewport\.appendChild\(indicator\)[\s\S]*container\.parentElement\.prepend\(viewport\)/);
  assert.match(application, /categoryBar\.querySelectorAll\("\.filter-chip"\).*segmentedResizeObserver\.observe\(chip\)/);
  assert.match(application, /container\.addEventListener\("scroll", syncScroll, \{ passive: true \}\)/);
  assert.match(application, /const shouldAnimate = animate && !reducedMotion/);
  assert.doesNotMatch(stylesheet, /is-bouncing|segmented-control-bounce/);
  assert.doesNotMatch(application, /is-bouncing|animationend/);
});

test("homepage moves recent visits into navigation and removes obsolete views", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const aboutPage = fs.readFileSync(path.join(repositoryRoot, "about/index.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const siteData = fs.readFileSync(path.join(repositoryRoot, "assets/js/sites-data.js"), "utf8");

  assert.match(homepage, /href="\.\/\?view=history" data-history-nav[^>]*>[\s\S]*?最近访问<\/a>/);
  assert.match(aboutPage, /href="\.\.\/\?view=history"[^>]*>[\s\S]*?最近访问<\/a>/);
  assert.match(homepage, /data-return-home hidden>[\s\S]*?返回首页<\/span>/);
  assert.match(homepage, /data-clear-recent hidden>[\s\S]*?清空最近访问<\/span>/);
  assert.doesNotMatch(homepage, /data-view-switcher|data-view=|>\s*全部站点\s*<|>\s*最近收录\s*</);
  assert.doesNotMatch(stylesheet, /view-switcher|site-card-date/);
  assert.match(application, /state\.view = view === "history" \? "history" : "all";/);
  assert.match(application, /function updateViewNavigation\(\)[\s\S]*historyNavLink\.setAttribute\("aria-current", "page"\)/);
  assert.match(application, /function navigateToPrimaryView\(nextView, historyMode = "push"\)[\s\S]*updateUrlState\(routeChanged \? historyMode : "replace"\);[\s\S]*scheduleResultScroll\(\);/);
  assert.match(application, /historyNavLink\?\.addEventListener\("click",[\s\S]*handlePrimaryNavigation\(event, "history"\)/);
  assert.match(application, /returnHome\?\.addEventListener\("click", \(\) => navigateToPrimaryView\("all"\)\)/);
  assert.match(application, /window\.history\.pushState\([\s\S]*window\.addEventListener\("popstate"/);
  assert.match(stylesheet, /\.utility-button\[hidden\]\s*\{[^}]*display:\s*none;/s);
  assert.match(application, /state\.view === "history" && sites\.length[\s\S]*name: "最近访问"/);
  assert.doesNotMatch(application, /viewSwitcher|viewIndicator|validViews|state\.view === "recent"|formatAddedDate|site-card-date/);
  assert.doesNotMatch(siteData, /\b(?:featured|popular)\s*:/);
});

test("search and categories use a compact Telegram-style hierarchy", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const searchIndex = homepage.indexOf("data-search-form");
  const categoryIndex = homepage.indexOf("data-category-bar");
  const summaryIndex = homepage.indexOf("data-search-result");

  assert.ok(searchIndex !== -1 && categoryIndex > searchIndex && summaryIndex > categoryIndex);
  assert.doesNotMatch(homepage, /search-meta|支持名称、描述、分类、缩写与多关键词搜索/);
  assert.match(homepage, /class="container category-summary"[\s\S]*data-search-result/);
  assert.match(homepage, /<h2 id="collection-title">网站分类<\/h2>/);
  assert.match(stylesheet, /\.search-wrap\s*\{[^}]*max-width:\s*1040px;/s);
  assert.match(stylesheet, /:root\s*\{[^}]*--search-bg:\s*#fcfcff;[^}]*--category-track-bg:\s*rgba\(255, 255, 255, 0\.76\);[^}]*--category-track-bg-fallback:\s*#ffffff;[^}]*--category-selected-bg:\s*color-mix\(in srgb, var\(--primary\) 10%, var\(--surface-solid\)\);[^}]*--notice-bg:\s*#f2f3f8;[^}]*--control-surface-shadow:\s*0 3px 14px rgba\(45, 38, 77, 0\.04\);/s);
  assert.match(stylesheet, /:root\[data-theme="dark"\]\s*\{[^}]*--search-bg:\s*#191b24;[^}]*--category-track-bg:\s*rgba\(22, 24, 31, 0\.80\);[^}]*--category-track-bg-fallback:\s*#1c1c1e;[^}]*--category-selected-bg:\s*color-mix\(in srgb, var\(--primary\) 18%, var\(--card-bg\)\);[^}]*--notice-bg:\s*var\(--card-bg\);[^}]*--control-surface-shadow:\s*none;/s);
  assert.match(stylesheet, /@media not all and \(prefers-reduced-transparency: reduce\)\s*\{\s*\.search-input\s*\{[^}]*--search-blur: 18px;[^}]*background: var\(--search-glass\);[^}]*-webkit-backdrop-filter: blur\(var\(--search-blur\)\);[^}]*backdrop-filter: blur\(var\(--search-blur\)\);/);
  assert.match(stylesheet, /@media \(max-width: 768px\)\s*\{\s*\.search-input\s*\{\s*--search-blur: 12px;/);
  assert.match(stylesheet, /\.search-input:focus\s*\{[^}]*background: var\(--search-glass-focus\);/);
  assert.match(stylesheet, /\.search-input:focus\s*\{[^}]*border-color: color-mix\(in srgb, var\(--primary\)/);
  assert.match(stylesheet, /\.search-input\s*\{[^}]*height:\s*54px;[^}]*border:\s*1px solid var\(--line\);[^}]*background:\s*var\(--search-bg\);[^}]*box-shadow:\s*var\(--control-surface-shadow\);/s);
  assert.match(stylesheet, /@media \(max-width:\s*768px\)[\s\S]*?\.search-input\s*\{[^}]*height:\s*46px;[^}]*font-size:\s*16px;/);
  assert.match(stylesheet, /@media \(min-width: 768px\) and \(max-width: 1199px\)\s*\{\s*\.search-input \{ height: 50px; \}\s*\.category-track \{ --track-height: 38px;/);
  assert.match(stylesheet, /@media \(max-width: 768px\)[\s\S]*?\.category-track\s*\{[^}]*--track-height: 36px;/);
  assert.match(stylesheet, /\.category-bar \.filter-chip\s*\{[^}]*min-height: calc\(var\(--track-height\) - 2px \+ 2 \* var\(--hit-extension\)\);/);
  assert.match(stylesheet, /\.category-slider\s*\{[^}]*width:\s*min\(100%, 1040px\);/s);
  assert.equal((homepage.match(/class="category-track">\s*<div class="category-bar/g) || []).length, 2);
  assert.match(stylesheet, /\.category-track\s*\{[^}]*--track-height: 42px;[^}]*--track-edge: 3px;[^}]*padding-inline: calc\(var\(--track-edge\) - 1px\);/s);
  assert.match(stylesheet, /--track-height: 36px;/);
  assert.equal(stylesheet.match(/--track-edge:/g).length, 1);
  assert.match(stylesheet, /\.category-bar\s*\{[^}]*overflow-x: auto;[^}]*overflow-y: hidden;/);
  assert.match(stylesheet, /@media \(pointer: coarse\)[\s\S]*?--hit-extension: calc\(\(46px - var\(--track-height\)\) \/ 2\);/);
  assert.match(application, /privateChipObserver\?\.observe\(button\)/);
  assert.match(stylesheet, /\.category-bar \.filter-chip\s*\{[^}]*font-size:\s*14px;[^}]*font-weight:\s*600;/s);
  assert.match(stylesheet, /\.category-bar \.filter-chip-count\s*\{[^}]*font-size:\s*12px;/s);
  assert.match(stylesheet, /@media \(min-width:\s*1024px\)\s*\{\s*\.category-bar \.filter-chip\s*\{[^}]*flex:\s*1 1 0;[^}]*min-width:\s*max-content;[^}]*padding-inline:\s*6px;/s);
  assert.match(stylesheet, /\.indicator-viewport\s*\{[^}]*inset: calc\(var\(--track-edge\) - 1px\);[^}]*overflow: hidden;/);
  assert.match(application, /active\.matches\(":first-of-type"\) \? 0 : left \+ 1[\s\S]*active\.matches\(":last-of-type"\) \? edge : -1/);
  assert.match(stylesheet, /\.category-summary\s*\{[^}]*margin:\s*8px auto 12px;[^}]*text-align:\s*center;/s);
  assert.match(application, /const categorySummary = result\?\.closest\("\.category-summary"\);/);
  assert.match(application, /function activeResultTarget\(\)\s*\{[\s\S]*?if \(state\.view === "history" && contentUtilities\) return contentUtilities;[\s\S]*?if \(categorySummary\) return categorySummary;[\s\S]*?if \(accessNotice\) return accessNotice;/s);
  assert.match(application, /const visualGap = 10;[\s\S]*?visibleStickyHeight\(siteHeader\) \+ visibleStickyHeight\(categoryShell\) \+ visualGap;/s);
  assert.match(application, /createButton\(data\.allCategory\?\.name \|\| "全部站点",\s*"all",\s*"category",\s*data\.sites\.length,/);
  assert.match(application, /createButton\(category\.name,\s*category\.id,\s*"category",\s*count\)/);
  assert.match(application, /countDescription\.className = "sr-only";[\s\S]*bind\(countDescription, .*t\("个网站"\)\)\);[\s\S]*countLabel\.appendChild\(countDescription\)/);
  assert.doesNotMatch(application, /setAttribute\("aria-label", `\$\{label\}，\$\{count\} 个网站`\)/);
  assert.doesNotMatch(homepage, /data-category-scroll|category-scroll-button/);
  assert.doesNotMatch(stylesheet, /category-scroll-button/);
  assert.doesNotMatch(application, /categoryScroll|scrollCategories|updateCategoryScrollControls|scheduleCategoryScrollControls/);
});

test("hidden collection transitions do not force focus and obsolete view copying is removed", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");

  assert.doesNotMatch(homepage, /data-copy-view|复制当前板块链接/);
  assert.doesNotMatch(application, /copyCurrentView|fallbackCopyText|copyViewLabel|当前板块链接已复制/);
  assert.doesNotMatch(stylesheet, /copy-fallback-input/);
  assert.match(homepage, /class="content-utilities"[^>]*hidden/);
  assert.match(application, /function syncContentUtilities\(\)[\s\S]*contentUtilities\.hidden = !hasVisibleButton/);
  assert.match(stylesheet, /\.content-utilities\[hidden\]\s*\{\s*display:\s*none;/);
  assert.doesNotMatch(application, /hiddenExit\?\.focus\(\{\s*preventScroll/);
  assert.doesNotMatch(application, /querySelector\(`\[data-category="\$\{state\.category\}"\]`\)\?\.focus/);
  assert.match(stylesheet, /\.hidden-world-title \.group-count\s*\{[^}]*width:\s*28px;[^}]*height:\s*28px;[^}]*border-radius:\s*50%;/s);
});

test("the public access notice stays compact and responds to available width", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");

  assert.match(homepage, /class="access-notice access-notice--compact"[^>]*data-access-notice>[\s\S]*?class="fas fa-info-circle access-notice-icon"[\s\S]*?class="access-notice-copy"[\s\S]*?class="access-notice-item">部分站点可能受网络环境或失效影响，可尝试使用代理访问；本站仅提供导航，请勿轻信第三方广告，<span class="notice-ending">并自行判断内容风险。<\/span><\/span>/);
  assert.equal((homepage.match(/access-notice-icon/g) || []).length, 1);
  assert.equal((homepage.match(/access-notice-item/g) || []).length, 1);
  assert.match(stylesheet, /\.access-notice\s*\{[^}]*border:\s*1px solid var\(--notice-border\);[^}]*background:\s*var\(--notice-bg\);[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.access-notice i\s*\{[^}]*color:\s*var\(--primary\);/s);
  assert.match(stylesheet, /\.category-summary\s*\{[^}]*margin:\s*8px auto 12px;/s);
  assert.match(stylesheet, /\.access-notice--compact\s*\{[^}]*width:\s*fit-content;[^}]*max-width:\s*min\(100%, 920px\);[^}]*margin-bottom:\s*8px;[^}]*padding:\s*9px 14px;[^}]*font-size:\s*13px;/s);
  assert.match(stylesheet, /\.access-notice--compact \.access-notice-copy\s*\{[^}]*flex:\s*0 1 auto;[^}]*gap:\s*0;/s);
  assert.match(stylesheet, /\.content-utilities\s*\{[^}]*margin:\s*0 auto 18px;/s);
  assert.match(stylesheet, /@media \(min-width:\s*769px\)[\s\S]*?\.access-notice--compact \.access-notice-copy\s*\{[^}]*flex-flow:\s*row wrap;[^}]*gap:\s*0;/s);
  assert.doesNotMatch(stylesheet, /\.access-notice--compact \.access-notice-item\s*\{[^}]*white-space:\s*nowrap;/s);
  assert.match(stylesheet, /@media \(max-width:\s*768px\)[\s\S]*?\.content-section \.access-notice\s*\{[^}]*font-size:\s*12px;[^}]*line-height:\s*1\.55;/s);
});

test("public pages share a compact non-repeating footer", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const aboutPage = fs.readFileSync(path.join(repositoryRoot, "about/index.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(repositoryRoot, "assets/css/sakura.css"), "utf8");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");

  [homepage, aboutPage].forEach((page) => {
    assert.match(page, /<footer class="site-footer">[\s\S]*?个人维护的轻量导航，无广告、无第三方统计。[\s\S]*?data-runtime-days>[\s\S]*?data-data-updated[\s\S]*?data-current-year/);
    assert.doesNotMatch(page, /footer-project-links|>skrto\.top<|>www\.skrto\.top<|纯静态 · 无广告 · 无第三方统计脚本/);
  });
  assert.ok(application.includes('bind(node, () => t("已运行 {0} 天", runtimeDays)'));
  assert.ok(application.includes('bind(value, () => t("数据更新于 {0}年{1}月{2}日", year, Number(month), Number(day)'));
  assert.match(stylesheet, /\.footer-compact\s*\{[^}]*max-width:\s*760px;/s);
  assert.match(stylesheet, /\.site-runtime\s*\{[^}]*min-height:\s*30px;[^}]*padding:\s*6px 10px;[^}]*border-radius:\s*999px;/s);
  assert.match(stylesheet, /\.footer-bottom\s*\{[^}]*width:\s*min\(100%, 640px\);[^}]*margin-top:\s*14px;[^}]*padding-top:\s*12px;/s);
  assert.match(stylesheet, /\.back-to-top\s*\{[^}]*--scroll-progress:\s*0deg;[^}]*--back-to-top-progress:\s*var\(--primary\);[^}]*width:\s*44px;[^}]*height:\s*44px;[^}]*padding:\s*0;[^}]*overflow:\s*visible;[^}]*border-radius:\s*50%;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s);
  assert.match(stylesheet, /\.back-to-top::before\s*\{[^}]*inset:\s*0;[^}]*border:\s*2px solid var\(--progress-track\);[^}]*border-radius:\s*50%;[^}]*background:\s*transparent;/s);
  assert.match(stylesheet, /@supports \(\(-webkit-mask:[^}]*\.back-to-top::before\s*\{[^}]*padding:\s*2px;[^}]*border:\s*0;[^}]*conic-gradient\(from -90deg, var\(--back-to-top-progress\) var\(--scroll-progress\), var\(--progress-track\) 0\);[^}]*-webkit-mask-composite:\s*xor;[^}]*mask-composite:\s*exclude;/s);
  assert.doesNotMatch(stylesheet, /\.back-to-top:hover::before\s*\{[^}]*background:/s);
  assert.match(application, /const scrollableHeight = Math\.max\(pageHeight - window\.innerHeight, 0\);[\s\S]*backToTop\.style\.setProperty\("--scroll-progress", `\$\{progress \* 360\}deg`\);[\s\S]*scrollableHeight > 0 && window\.scrollY > 520/);
  assert.match(application, /const scheduleBackToTopUpdate = \(\) => \{[\s\S]*window\.requestAnimationFrame\(updateBackToTop\);/);
  assert.match(application, /window\.addEventListener\("scroll", scheduleBackToTopUpdate, \{ passive: true \}\);/);
});

test("restoring all sites does not focus the search input", () => {
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8").replace(/\r\n?/g, "\n");
  const handlerStart = application.indexOf('resetFilters?.addEventListener("click"');
  const handlerEnd = application.indexOf("\n\n    if (search) {", handlerStart);
  const resetHandler = application.slice(handlerStart, handlerEnd);

  assert.notEqual(handlerStart, -1);
  assert.notEqual(handlerEnd, -1);
  assert.match(resetHandler, /render\(\);\s*scheduleResultScroll\(\);/);
  assert.doesNotMatch(resetHandler, /search\?*\.focus\(/);
});

test("keyboard selection focuses card actions without opening the card", () => {
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");

  assert.ok(application.includes('announceUtility(t("已选择 {0}，按 Enter 选择操作按钮", siteName))'));
  assert.match(application, /const firstAction = card\?\.querySelector\("\.site-card-action:not\(\.is-disabled\)"\)/);
  assert.match(application, /firstAction\.focus\(\)/);
  assert.doesNotMatch(application, /card\?\.querySelector\("\.site-card-link"\)\?\.click\(\)/);
});

test("the configured Android dual-link card renders only its two action links", () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(repositoryRoot, "assets/js/sites-data.js"), "utf8"), context);
  const data = JSON.parse(JSON.stringify(context.window.SAKURA_DATA));
  const site = data.sites.find((entry) => entry.id === "ciyuancheng-anime");
  const application = fs.readFileSync(path.join(repositoryRoot, "assets/js/sakura-app.js"), "utf8");

  assert.deepEqual(site, {
    id: "ciyuancheng-anime",
    name: "次元城动漫",
    url: "https://pan.quark.cn/s/a7d060249bb7",
    urlLabel: "夸克网盘",
    secondaryUrl: "https://qiuyw.lanzouq.com/isrrM3spg3lc",
    secondaryUrlLabel: "蓝奏云",
    description: "日漫追番软件，解锁会员免广告。",
    category: "android",
    keywords: ["次元城动漫", "次元城", "日漫", "追番软件", "安卓软件", "夸克", "蓝奏云"],
    addedAt: "2026-07-19"
  });
  assert.match(application, /const cardBody = document\.createElement\("div"\)/);
  assert.match(application, /cardActions\.forEach\(\(action, index\) =>/);
  assert.match(application, /actionLink\.addEventListener\("click", \(\) => \{ trackVisit\(site\.id\); reportSiteClick\(site\.id\); \}\)/);

  const healthCheck = fs.readFileSync(path.join(repositoryRoot, "tools/check_links.py"), "utf8");
  assert.match(healthCheck, /if re\.search\(r'\\burlLabel\\s\*:', block\):\s+continue/);
});

test("recent visits discard stale and duplicate entries and enforce the limit", () => {
  const validIds = new Set(["one", "two", "three"]);
  const visits = core.cleanRecentVisits([
    { id: "one", visitedAt: 20 },
    { id: "missing", visitedAt: 10 },
    { id: "one", visitedAt: 5 },
    { id: "two", visitedAt: "invalid" },
    { id: "three", visitedAt: 1 }
  ], validIds, 2);
  assert.deepEqual(visits, [
    { id: "one", visitedAt: 20 },
    { id: "two", visitedAt: 0 }
  ]);
});

test("new-site dates respect their boundaries", () => {
  const today = Date.parse("2026-07-14T12:00:00Z");
  assert.equal(core.isNewSite("2026-07-14", today, 14), true);
  assert.equal(core.isNewSite("2026-07-01", today, 14), true);
  assert.equal(core.isNewSite("2026-06-30", today, 14), false);
  assert.equal(core.isNewSite("2026-07-15", today, 14), false);
});

test("latest collection date ignores missing and invalid values", () => {
  assert.equal(core.latestAddedDate([
    { addedAt: "2026-07-12" },
    { addedAt: "2026-07-14" },
    { addedAt: "2026-02-30" },
    {},
    { addedAt: "not-a-date" }
  ]), "2026-07-14");
  assert.equal(core.latestAddedDate(null), "");
});

test("entry notice preserves plain text and styles only standalone bracketed headings", () => {
  const source = fs.readFileSync(path.join(__dirname, "../assets/js/entry-notice.js"), "utf8");
  const blocks = vm.runInNewContext(source.slice(source.indexOf("function noticeBlocks"), source.indexOf("function show(")) + "noticeBlocks");
  const text = "第一行\r\n第二行\r\n\r\n   \n【免責聲明】\n\n說明【示例】\n【<img>】\n【】";
  assert.deepEqual(Array.from(blocks(text), ({ tag, text }) => [tag, text]), [
    ["p", "第一行\n第二行"], ["h3", "免責聲明"], ["p", "說明【示例】"], ["h3", "<img>"], ["p", "【】"]
  ]);
});
