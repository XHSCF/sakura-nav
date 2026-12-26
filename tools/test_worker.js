"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const { DatabaseSync } = require("node:sqlite");

const root = path.resolve(__dirname, "..");
const workerPromise = import(pathToFileURL(path.join(root, "worker/index.mjs")));

class TestD1Statement {
  constructor(database, sql, values = []) {
    this.database = database;
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    assert.ok(values.length <= 100, "D1 binding limit");
    return new TestD1Statement(this.database, this.sql, values);
  }
  async all() { return { success: true, results: this.database.prepare(this.sql).all(...this.values) }; }
  async first(column) {
    const row = this.database.prepare(this.sql).get(...this.values) || null;
    return column && row ? row[column] : row;
  }
  async run() { return this.runSync(); }
  runSync() {
    if (/^\s*(?:SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(this.sql)) {
      return { success: true, results: this.database.prepare(this.sql).all(...this.values) };
    }
    const result = this.database.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

class TestD1Database {
  constructor(maxMigration = Infinity) {
    this.database = new DatabaseSync(":memory:");
    this.database.exec("PRAGMA foreign_keys = ON");
    for (const migration of fs.readdirSync(path.join(root, "migrations")).filter((name) => name.endsWith(".sql")).sort()) {
      if (parseInt(migration, 10) > maxMigration) break;
      this.database.exec(fs.readFileSync(path.join(root, "migrations", migration), "utf8"));
    }
  }

  prepare(sql) { return new TestD1Statement(this.database, sql); }
  async batch(statements) {
    assert.equal(arguments.length, 1, "D1 batch accepts only statements");
    this.database.exec("BEGIN");
    try {
      const results = statements.map((statement) => statement.runSync());
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

function request(pathname, { method = "GET", body, cookie, csrf, revision, userAgent, ip, cf, origin = "https://example.com" } = {}) {
  const headers = { Accept: "application/json" };
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers["X-Sakura-CSRF"] = csrf;
  if (revision !== undefined) headers["X-Sakura-Revision"] = String(revision);
  if (userAgent) headers["User-Agent"] = userAgent;
  if (ip) headers["CF-Connecting-IP"] = ip;
  const result = new Request(`https://example.com${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (cf) Object.defineProperty(result, "cf", { configurable: true, value: cf });
  return result;
}

test("worker validates public single-button and hidden dual-button cards", async () => {
  const { validateSitePayload } = await workerPromise;
  const categories = new Set(["tools"]);
  const single = validateSitePayload({
    id: "example-tool",
    name: "示例工具",
    description: "用于测试后台卡片。",
    category: "tools",
    url: "https://example.com/",
    keywords: ["示例", "工具"],
    addedAt: "2026-08-19",
    status: "published"
  }, categories);
  assert.equal(single.urlLabel, null);
  assert.equal(single.category, "tools");
  assert.equal(single.isHidden, false);

  const hidden = validateSitePayload({
    id: "hidden-download",
    name: "隐藏下载",
    description: "隐藏板块测试卡片。",
    isHidden: true,
    url: "https://example.com/one",
    urlLabel: "网盘一",
    secondaryUrl: "https://example.com/two",
    secondaryUrlLabel: "网盘二",
    keywords: "隐藏, 下载"
  }, categories);
  assert.equal(hidden.category, null);
  assert.equal(hidden.addedAt, null);
  assert.deepEqual(hidden.keywords, ["隐藏", "下载"]);
  const privateCard = validateSitePayload({ ...hidden, hiddenCategoryId: null, id: "private-card", hiddenCollectionId: "private-collection", privateType: "app", privateStatus: "unlocked", appStoreRegion: "us", lastVerifiedAt: "2026-08-26" }, categories, new Set(["new-world", "private-collection"]));
  assert.equal(privateCard.privateType, "app");
  assert.equal(privateCard.appStoreRegion, "us");
  assert.equal(privateCard.privateStatus, undefined);
  assert.equal(privateCard.lastVerifiedAt, undefined);
  assert.equal(validateSitePayload({ ...hidden, hiddenCategoryId: null, id: "private-other", hiddenCollectionId: "private-collection" }, categories, new Set(["new-world", "private-collection"])).privateType, "other");
  assert.throws(() => validateSitePayload({ ...hidden, hiddenCategoryId: null, id: "new-private-other", hiddenCollectionId: "private-collection" }, categories, new Set(["new-world", "private-collection"]), { allowLegacyPrivateType: false }), /新私人卡片必须选择/);
  assert.throws(() => validateSitePayload({ ...single, privateType: "website" }, categories), /只有私人收藏/);
  assert.throws(() => validateSitePayload({ ...hidden, hiddenCategoryId: null, id: "bad-new-world", privateType: "other" }, categories), /只有私人收藏/);
  assert.throws(() => validateSitePayload({ ...hidden, hiddenCategoryId: null, id: "bad-region", hiddenCollectionId: "private-collection", privateType: "website", appStoreRegion: "cn" }, categories, new Set(["new-world", "private-collection"])), /已购应用/);
});

test("worker rejects invalid IDs, categories and incomplete dual-button data", async () => {
  const { validateCategoryPayload, validateSitePayload } = await workerPromise;
  assert.throws(() => validateCategoryPayload({ id: "Bad ID", name: "错误", icon: "fa-link" }), /分类 ID/);
  assert.throws(() => validateCategoryPayload({ id: "valid", name: "错误", icon: "fab fa-apple" }), /fa-\*/);
  assert.throws(() => validateSitePayload({
    id: "bad-site", name: "错误", description: "错误卡片。", category: "missing", url: "https://example.com/"
  }, new Set(["tools"])), /有效的所属分类/);
  assert.throws(() => validateSitePayload({
    id: "bad-dual", name: "错误", description: "错误卡片。", category: "tools", url: "https://example.com/", urlLabel: "网盘一", secondaryUrl: "https://example.com/two"
  }, new Set(["tools"])), /同时填写/);
  assert.throws(() => validateSitePayload({
    id: "bad-date", name: "错误日期", description: "日期不存在。", category: "tools", url: "https://example.com/", addedAt: "2026-02-30"
  }, new Set(["tools"])), /有效的 YYYY-MM-DD/);
  assert.throws(() => validateSitePayload({
    id: "bad-status", name: "错误状态", description: "状态不可用。", category: "tools", url: "https://example.com/", status: "pending"
  }, new Set(["tools"])), /发布状态/);
});

test("worker secret comparison and operational hashes behave safely", async () => {
  const { secureEqual, sha256Hex } = await workerPromise;
  assert.equal(await secureEqual("same-value", "same-value"), true);
  assert.equal(await secureEqual("same-value", "different"), false);
  assert.match(await sha256Hex("开门"), /^[a-f0-9]{64}$/);
});

test("worker validates anonymous visit data and derives coarse client details", async () => {
  const { analyticsStartTimestamp, classifyClient, validateVisitPayload } = await workerPromise;
  assert.deepEqual(validateVisitPayload({ visitorId: "anonymous-visitor-1234", path: "/about/?from=test", referrerHost: "Search.Example" }), {
    visitorId: "anonymous-visitor-1234",
    path: "/about/",
    referrerHost: "search.example"
  });
  assert.throws(() => validateVisitPayload({ visitorId: "short", path: "/" }), /匿名访客编号/);
  assert.throws(() => validateVisitPayload({ visitorId: "anonymous-visitor-1234", path: "/admin/" }), /不参与访问统计/);
  assert.deepEqual(classifyClient("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"), {
    deviceType: "mobile", browser: "Safari", operatingSystem: "iOS / iPadOS"
  });
  assert.deepEqual(classifyClient("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36"), {
    deviceType: "desktop", browser: "Chrome", operatingSystem: "Windows"
  });
  assert.equal(analyticsStartTimestamp(1, Date.UTC(2026, 7, 23, 10, 30)), "2026-08-22 16:00:00");
  assert.equal(analyticsStartTimestamp(7, Date.UTC(2026, 7, 23, 10, 30)), "2026-08-16 16:00:00");
});

test("Cloudflare configuration binds static assets and D1 without hardcoded secrets", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8"));
  assert.equal(config.main, "worker/index.mjs");
  assert.equal(config.assets.binding, "ASSETS");
  assert.equal(config.d1_databases[0].binding, "DB");
  assert.ok(config.compatibility_flags.includes("nodejs_compat"));
  assert.ok(config.triggers.crons.length > 0);
  const worker = fs.readFileSync(path.join(root, "worker/index.mjs"), "utf8");
  assert.match(worker, /env\.ADMIN_USERNAME/);
  assert.match(worker, /env\.ADMIN_PASSWORD/);
  assert.match(worker, /env\.ADMIN_SESSION_SECRET/);
  assert.doesNotMatch(worker, /replace-with-a-strong-password/);
  const assetIgnore = fs.readFileSync(path.join(root, ".assetsignore"), "utf8");
  assert.match(assetIgnore, /^\.d1-backups\/$/m);
  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "site-validation.yml"), "utf8");
  assert.match(workflow, /python tools\/validate_migrations\.py/);
});

test("admin page is script-src self compatible and exposes required management flows", () => {
  const html = fs.readFileSync(path.join(root, "admin/index.html"), "utf8");
  const application = fs.readFileSync(path.join(root, "admin/admin.js"), "utf8");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  ["data-login-form", "data-add-site", "data-add-category", "data-hidden-settings-form", "data-export", "data-import", "data-analytics-content", "data-analytics-locations"].forEach((token) => assert.match(html, new RegExp(token)));
  assert.match(html, /data-session-loading/);
  assert.match(html, /class="login-page" data-login-page hidden/);
  ["/api/admin/login", "/api/admin/sites", "/api/admin/categories", "/api/admin/hidden-settings", "/api/admin/analytics", "/api/admin/export", "/api/admin/import"].forEach((endpoint) => assert.ok(application.includes(endpoint)));
  assert.match(html, /name="passphrase" type="password"/);
  ["卡片管理", "分类管理", "访问统计", "修改记录", "设置与备份", "查看前台", "退出后台"].forEach((label) => assert.ok(html.includes(`aria-label="${label}"`)));
  const sidebarOrder = Array.from(html.matchAll(/class="sidebar-tab[^"]*"[^>]*data-tab="([^"]+)"/g), (match) => match[1]);
  assert.deepEqual(sidebarOrder, ["sites", "categories", "analytics", "history", "settings"]);
  assert.match(application, /function localDateValue\(/);
  assert.match(application, /confirmDialog\.returnValue = ""/);
  ["data-unsaved-indicator", "data-preview-fit-status"].forEach((token) => assert.match(html, new RegExp(token)));
  assert.match(html, /class="date-control"><input name="addedAt" type="date">/);
  assert.match(html, /class="radio-options">/);
  assert.match(application, /sessionLoading\.hidden = true/);
  assert.match(application, /await loadData\(\);\s*showApp\(\);/);
  ["function formSnapshot(", "function requestDialogClose(", "function schedulePreviewFitCheck(", 'window.addEventListener("beforeunload"'].forEach((token) => assert.ok(application.includes(token)));
  assert.match(application, /headers\["X-Sakura-Revision"\]/);
  assert.match(application, /exportBackup\("导入前的当前数据已自动备份。"\)/);
});

test("frontend loads database data with a bundled snapshot fallback", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const loader = fs.readFileSync(path.join(root, "assets/js/data-loader.js"), "utf8");
  assert.ok(html.indexOf("sites-data.js") < html.indexOf("data-loader.js"));
  assert.ok(html.indexOf("data-loader.js") < html.indexOf("sakura-app.js"));
  assert.match(loader, /fetch\("\.\/api\/public\/data"/);
  assert.match(loader, /return fallback/);
  const analytics = fs.readFileSync(path.join(root, "assets", "js", "analytics.js"), "utf8");
  assert.ok(html.indexOf("sakura-app.js") < html.indexOf("analytics.js"));
  assert.match(analytics, /\/api\/public\/visit/);
  assert.match(analytics, /navigator\.globalPrivacyControl/);
  assert.doesNotMatch(analytics, /CF-Connecting-IP|User-Agent/);
});

test("loopback demo serves only exact fixture matches and public files", async (t) => {
  const server = require("./demo.cjs").createDemoServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const unlock = passphrase => fetch(origin + "/api/public/hidden", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ passphrase })
  });
  for (const [code, id, site] of [["123", "new-world", "demo-world"], ["321", "private-collection", "demo-private"]]) {
    const response = await unlock(code);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const { data } = await response.json();
    assert.equal(data.id, id);
    assert.deepEqual(data.sites.map(item => item.id), [site]);
    assert.ok(!("passphrase" in data));
  }
  for (const wrong of ["", "1234", "32", "12 3", 321]) assert.equal((await unlock(wrong)).status, 403);
  for (const file of ["/.dev.vars", "/tools/demo.cjs", "/worker/index.mjs", "/admin/"]) {
    assert.equal((await fetch(origin + file)).status, 404);
  }
  const publicData = await (await fetch(origin + "/api/public/data")).json();
  assert.deepEqual(publicData.data.sites.map(item => item.id), ["demo-public"]);
  assert.doesNotMatch(JSON.stringify(publicData), /demo-world|demo-private|passphrase|hiddenCollections/);
  const snapshot = await fetch(origin + "/assets/js/sites-data.js");
  assert.equal(snapshot.status, 200);
  assert.doesNotMatch(await snapshot.text(), /demo-world|demo-private|passphrase/);
});

async function confirmedUnlock(worker, env, response) {
  const payload = await response.json();
  if (!payload.notice) return payload;
  assert.equal(payload.data, undefined);
  const result = await worker.fetch(request("/api/public/hidden/confirm", {
    method: "POST", body: { token: payload.token, accept: true }
  }), env);
  assert.equal(result.status, 200);
  return result.json();
}

test("fresh database enables both initial passphrases and rejects the obsolete seed", async () => {
  const { default: worker } = await workerPromise;
  const DB = new TestD1Database();
  for (const [passphrase, id] of [["123", "new-world"], ["321", "private-collection"], ["开门", null]]) {
    const response = await worker.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase } }), { DB });
    assert.equal(response.status, id ? 200 : 403);
    const { data } = await confirmedUnlock(worker, { DB }, response);
    assert.equal(data?.id, id ?? undefined);
    assert.doesNotMatch(JSON.stringify(data || {}), /passphrase/i);
  }
});

test("initial access migration preserves existing credentials and disabled collections", () => {
  const sql = fs.readFileSync(path.join(root, "migrations/0013_initial_collection_access.sql"), "utf8");
  for (const change of [
    "UPDATE hidden_collections SET passphrase='custom-' || id",
    "UPDATE hidden_collections SET passphrase='custom' WHERE id='private-collection'",
    "UPDATE hidden_collections SET enabled=0 WHERE id='new-world'",
    "UPDATE audit_logs SET created_at='2020-01-01 00:00:00'"
  ]) {
    const db = new TestD1Database(12).database;
    db.exec(change);
    const read = () => db.prepare("SELECT * FROM hidden_collections ORDER BY id").all();
    const before = read();
    db.exec(sql);
    assert.deepEqual(read(), before);
    assert.equal(db.prepare("SELECT value FROM settings WHERE key='content_revision'").get().value, "6");
  }
});

test("worker login, CRUD, public data and hidden unlock work against migrated D1 data", async () => {
  const module = await workerPromise;
  const env = {
    DB: new TestD1Database(),
    ASSETS: { fetch: async () => new Response("asset") },
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "correct horse battery staple",
    ADMIN_SESSION_SECRET: "a-test-session-secret-that-is-longer-than-32-characters",
    PUBLIC_VISIT_LIMIT_PER_MINUTE: "30"
  };

  const loginResponse = await module.default.fetch(request("/api/admin/login", {
    method: "POST",
    body: { username: "admin", password: "correct horse battery staple" }
  }), env);
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  const cookie = loginResponse.headers.get("Set-Cookie").split(";", 1)[0];
  assert.match(cookie, /^sakura_admin_session=/);
  assert.match(login.csrf, /^[A-Za-z0-9_-]+$/);
  assert.ok(login.remainingMs > 0 && login.remainingMs <= 8 * 3600 * 1000);
  const session = await (await module.default.fetch(request("/api/admin/session", { cookie }), env)).json();
  assert.ok(session.remainingMs > 0 && session.remainingMs <= login.remainingMs);

  const dataResponse = await module.default.fetch(request("/api/admin/data", { cookie }), env);
  assert.equal(dataResponse.status, 200);
  const initialData = (await dataResponse.json()).data;
  assert.ok(initialData.categories.length > 0);
  assert.ok(initialData.sites.length > 0);
  assert.equal(initialData.revision, 8);
  assert.equal(initialData.systemStatus.schemaVersion, 15);
  assert.equal(initialData.systemStatus.batchSiteLimit, 50);
  assert.equal(initialData.systemStatus.copyTextLimit, 10000);
  assert.equal(initialData.systemStatus.backupByteLimit, 10 * 1024 * 1024);
  assert.equal(initialData.systemStatus.contentRevision, 8);
  assert.deepEqual(new Set(initialData.hiddenCollections.map((collection) => collection.id)), new Set(["new-world", "private-collection"]));
  assert.ok(initialData.hiddenCollections.every(item => item.enabled && item.hasPassphrase && item.usesDefaultPassphrase));
  assert.deepEqual(initialData.hiddenCollections.find((collection) => collection.id === "private-collection").privateTypes.map(({ id, name, icon }) => ({ id, name, icon })), [
    { id: "all", name: "全部", icon: "fa-layer-group" },
    { id: "app", name: "已购应用", icon: "fa-mobile-alt" },
    { id: "website", name: "私人网站", icon: "fa-globe" },
    { id: "resource", name: "备用资源", icon: "fa-archive" },
    { id: "other", name: "未分类", icon: "fa-tags" }
  ]);
  assert.equal(initialData.systemStatus.siteCount, initialData.sites.length);
  assert.equal(initialData.systemStatus.categoryCount, initialData.categories.length);
  assert.equal(initialData.systemStatus.siteLimit, 500);
  assert.equal(initialData.systemStatus.categoryLimit, 50);

  const initialPrivateCollection = initialData.hiddenCollections.find((collection) => collection.id === "private-collection");
  const invalidPrivateTypeCases = [
    {
      body: { ...initialPrivateCollection, privateTypes: initialPrivateCollection.privateTypes.slice(0, -1) },
      error: /分类管理/
    },
    {
      body: { ...initialPrivateCollection, privateTypes: initialPrivateCollection.privateTypes.map((item, index) => index === 0 ? { ...item, id: "changed" } : item) },
      error: /必须以全部开头/
    },
    {
      body: { ...initialPrivateCollection, privateTypes: initialPrivateCollection.privateTypes.map((item, index) => index === 1 ? { ...item, name: "全部" } : item) },
      error: /不能使用重复名称/
    },
    {
      body: { ...initialPrivateCollection, privateTypes: initialPrivateCollection.privateTypes.map((item, index) => index === 1 ? { ...item, icon: "fab fa-apple" } : item) },
      error: /fa-\*/
    }
  ];
  for (const invalidCase of invalidPrivateTypeCases) {
    const response = await module.default.fetch(request("/api/admin/hidden-collections/private-collection", {
      method: "PUT", body: invalidCase.body, cookie, csrf: login.csrf, revision: initialData.revision
    }), env);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, invalidCase.error);
  }
  const invalidNewWorldPrivateTypes = await module.default.fetch(request("/api/admin/hidden-collections/new-world", {
    method: "PUT",
    body: { ...initialData.hiddenCollections.find((collection) => collection.id === "new-world"), privateTypes: [] },
    cookie,
    csrf: login.csrf,
    revision: initialData.revision
  }), env);
  assert.equal(invalidNewWorldPrivateTypes.status, 400);
  assert.match((await invalidNewWorldPrivateTypes.json()).error, /只有私人收藏/);

  const duplicateCategoryBackup = {
    version: 3,
    categories: initialData.categories.map((category, index) => ({
      ...category,
      name: index === 1 ? initialData.categories[0].name : category.name
    })),
    sites: initialData.sites,
    hiddenCollections: initialData.hiddenCollections,
    announcement: initialData.announcement
  };
  const duplicateCategoryResponse = await module.default.fetch(request("/api/admin/import", {
    method: "POST", body: duplicateCategoryBackup, cookie, csrf: login.csrf
  }), env);
  assert.equal(duplicateCategoryResponse.status, 400);
  assert.match((await duplicateCategoryResponse.json()).error, /重复的分类名称/);

  const invalidHiddenIconResponse = await module.default.fetch(request("/api/admin/import", {
    method: "POST",
    body: {
      version: 3,
      categories: initialData.categories,
      sites: initialData.sites,
      hiddenCollections: initialData.hiddenCollections.map((collection) => collection.id === "new-world" ? { ...collection, icon: "fab fa-apple" } : collection),
      announcement: initialData.announcement
    },
    cookie,
    csrf: login.csrf
  }), env);
  assert.equal(invalidHiddenIconResponse.status, 400);
  assert.match((await invalidHiddenIconResponse.json()).error, /fa-\*/);

  const newSite = {
    id: "admin-test-site",
    name: "后台测试卡片",
    description: "验证后台添加和删除流程。",
    category: "tools",
    isHidden: false,
    url: "https://example.test/admin-card",
    keywords: ["后台", "测试"],
    addedAt: "2026-08-19",
    sortOrder: 999,
    status: "published"
  };
  const invalidSiteRouteResponse = await module.default.fetch(request("/api/admin/sites-extra", { method: "POST", body: newSite, cookie, csrf: login.csrf }), env);
  assert.equal(invalidSiteRouteResponse.status, 404);
  const invalidCategoryRouteResponse = await module.default.fetch(request("/api/admin/categories-extra", {
    method: "POST", body: { id: "invalid-route", name: "伪接口分类", icon: "fa-link" }, cookie, csrf: login.csrf
  }), env);
  assert.equal(invalidCategoryRouteResponse.status, 404);
  const createResponse = await module.default.fetch(request("/api/admin/sites", { method: "POST", body: newSite, cookie, csrf: login.csrf, revision: initialData.revision }), env);
  assert.equal(createResponse.status, 201);
  assert.equal((await createResponse.clone().json()).revision, initialData.revision + 1);

  const staleSite = { ...newSite, id: "stale-admin-site", name: "过期标签页卡片", url: "https://example.test/stale-card" };
  const staleResponse = await module.default.fetch(request("/api/admin/sites", {
    method: "POST", body: staleSite, cookie, csrf: login.csrf, revision: initialData.revision
  }), env);
  assert.equal(staleResponse.status, 409);
  assert.equal((await staleResponse.json()).code, "CONTENT_CONFLICT");

  const currentAdminData = (await (await module.default.fetch(request("/api/admin/data", { cookie }), env)).json()).data;
  assert.equal(currentAdminData.revision, initialData.revision + 1);
  assert.ok(!currentAdminData.sites.some((site) => site.id === staleSite.id));

  const missingRevisionResponse = await module.default.fetch(request("/api/admin/sites", {
    method: "POST",
    body: { ...newSite, id: "missing-revision-site", name: "缺少版本卡片", url: "https://example.test/missing-revision" },
    cookie,
    csrf: login.csrf
  }), env);
  assert.equal(missingRevisionResponse.status, 428);
  assert.equal((await missingRevisionResponse.json()).code, "CONTENT_REVISION_REQUIRED");

  const newWorld = currentAdminData.hiddenCollections.find((collection) => collection.id === "new-world");
  assert.equal(newWorld.usesDefaultPassphrase, true);
  for (const passphrase of ["123", "321", "开门"]) {
    const response = await module.default.fetch(request("/api/admin/hidden-collections/new-world", {
      method: "PUT", body: { ...newWorld, enabled: true, passphrase },
      cookie, csrf: login.csrf, revision: currentAdminData.revision
    }), env);
    assert.equal(response.status, 400);
  }
  const hiddenSettingsResponse = await module.default.fetch(request("/api/admin/hidden-collections/new-world", {
    method: "PUT",
    body: { ...newWorld, enabled: true, passphrase: "World-Test-Only" },
    cookie,
    csrf: login.csrf,
    revision: currentAdminData.revision
  }), env);
  assert.equal(hiddenSettingsResponse.status, 200);
  assert.equal((await hiddenSettingsResponse.json()).revision, initialData.revision + 2);

  const categoryIds = [...currentAdminData.categories].sort((left, right) => left.sortOrder - right.sortOrder).map((category) => category.id);
  const reorderResponse = await module.default.fetch(request("/api/admin/reorder", {
    method: "POST",
    body: { entity: "categories", ids: categoryIds },
    cookie,
    csrf: login.csrf,
    revision: initialData.revision + 2
  }), env);
  assert.equal(reorderResponse.status, 200);
  assert.equal((await reorderResponse.json()).revision, initialData.revision + 3);

  const exportedBackupResponse = await module.default.fetch(request("/api/admin/export", { cookie }), env);
  assert.equal(exportedBackupResponse.status, 200);
  const exportedBackup = await exportedBackupResponse.json();
  const importResponse = await module.default.fetch(request("/api/admin/import", {
    method: "POST", body: exportedBackup, cookie, csrf: login.csrf, revision: initialData.revision + 3
  }), env);
  assert.equal(importResponse.status, 200);
  assert.equal((await importResponse.json()).revision, initialData.revision + 4);

  const publicResponse = await module.default.fetch(request("/api/public/data"), env);
  assert.equal(publicResponse.status, 200);
  const publicData = (await publicResponse.json()).data;
  assert.ok(publicData.sites.some((site) => site.id === newSite.id));
  assert.equal(publicData.hiddenSection, undefined);
  assert.equal(publicData.hiddenCollections, undefined);

  const invalidUnlock = await module.default.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: "开 门" } }), env);
  assert.equal(invalidUnlock.status, 403);
  const validUnlock = await module.default.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: " World-Test-Only " } }), env);
  assert.equal(validUnlock.status, 200);
  assert.ok((await confirmedUnlock(module.default, env, validUnlock)).data.sites.length > 0);

  const firstVisit = {
    method: "POST",
    body: { visitorId: "anonymous-visitor-one", path: "/", referrerHost: "search.example" },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    cf: { country: "CN", region: "广东省", city: "深圳市" }
  };
  assert.equal((await module.default.fetch(request("/api/public/visit", firstVisit), env)).status, 204);
  assert.equal((await module.default.fetch(request("/api/public/visit", firstVisit), env)).status, 204);
  assert.equal((await module.default.fetch(request("/api/public/visit", {
    method: "POST",
    body: { visitorId: "anonymous-visitor-two", path: "/about/", referrerHost: "" },
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36",
    cf: { country: "US", region: "California", city: "San Francisco" }
  }), env)).status, 204);
  assert.equal((await module.default.fetch(request("/api/public/visit", {
    method: "POST",
    body: { visitorId: "anonymous-search-robot", path: "/", referrerHost: "search.example" },
    userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    cf: { country: "US", region: "California", city: "Mountain View" }
  }), env)).status, 204);
  const invalidVisit = await module.default.fetch(request("/api/public/visit", {
    method: "POST", body: { visitorId: "anonymous-visitor-three", path: "/admin/" }
  }), env);
  assert.equal(invalidVisit.status, 400);
  const missingOriginVisit = await module.default.fetch(request("/api/public/visit", {
    method: "POST", body: { visitorId: "anonymous-without-origin", path: "/" }, origin: null
  }), env);
  assert.equal(missingOriginVisit.status, 403);
  const missingOriginUnlock = await module.default.fetch(request("/api/public/hidden", {
    method: "POST", body: { passphrase: "World-Test-Only" }, origin: null
  }), env);
  assert.equal(missingOriginUnlock.status, 403);

  for (let index = 0; index < 35; index += 1) {
    const cappedVisit = await module.default.fetch(request("/api/public/visit", {
      method: "POST",
      body: { visitorId: `capped-anonymous-visitor-${String(index).padStart(2, "0")}`, path: "/" },
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36"
    }), env);
    assert.equal(cappedVisit.status, 204);
  }

  const analyticsResponse = await module.default.fetch(request("/api/admin/analytics?days=7", { cookie }), env);
  assert.equal(analyticsResponse.status, 200);
  const analytics = (await analyticsResponse.json()).data;
  assert.equal(Number(analytics.summary.page_views), 30);
  assert.equal(Number(analytics.summary.visitors), 30);
  assert.equal(Number(analytics.summary.countries), 2);
  assert.ok(analytics.locations.some((location) => location.country_code === "CN" && location.region === "广东省"));
  assert.deepEqual(new Set(analytics.devices.map((device) => device.label)), new Set(["mobile", "desktop"]));
  assert.equal(analytics.recent.some((visit) => Object.hasOwn(visit, "visitor_hash")), false);

  const disableAnalytics = await module.default.fetch(request("/api/admin/analytics/settings", {
    method: "PUT", body: { enabled: false }, cookie, csrf: login.csrf
  }), env);
  assert.equal(disableAnalytics.status, 200);
  assert.equal((await module.default.fetch(request("/api/public/visit", {
    method: "POST",
    body: { visitorId: "anonymous-visitor-four", path: "/" },
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36"
  }), env)).status, 204);
  const analyticsAfterDisable = (await (await module.default.fetch(request("/api/admin/analytics?days=7", { cookie }), env)).json()).data;
  assert.equal(analyticsAfterDisable.enabled, false);
  assert.equal(Number(analyticsAfterDisable.summary.page_views), 30);

  const clearAnalytics = await module.default.fetch(request("/api/admin/analytics", { method: "DELETE", cookie, csrf: login.csrf }), env);
  assert.equal(clearAnalytics.status, 200);
  assert.equal((await clearAnalytics.json()).deleted, 30);
  const analyticsAfterClear = (await (await module.default.fetch(request("/api/admin/analytics?days=7", { cookie }), env)).json()).data;
  assert.equal(Number(analyticsAfterClear.summary.page_views), 0);

  const deleteResponse = await module.default.fetch(request(`/api/admin/sites/${newSite.id}`, {
    method: "DELETE", cookie, csrf: login.csrf, revision: initialData.revision + 4
  }), env);
  assert.equal(deleteResponse.status, 200);
  const publicAfterDelete = (await (await module.default.fetch(request("/api/public/data"), env)).json()).data;
  assert.ok(!publicAfterDelete.sites.some((site) => site.id === newSite.id));

  const afterDelete = (await (await module.default.fetch(request("/api/admin/data", { cookie }), env)).json()).data;
  const privateCollection = afterDelete.hiddenCollections.find((collection) => collection.id === "private-collection");
  const enablePrivate = await module.default.fetch(request("/api/admin/hidden-collections/private-collection", {
    method: "PUT",
    body: {
      ...privateCollection,
      passphrase: "MyPrivate收藏",
      enabled: true
    },
    cookie,
    csrf: login.csrf,
    revision: afterDelete.revision
  }), env);
  assert.equal(enablePrivate.status, 200);
  const privateRevision = (await enablePrivate.json()).revision;
  const updateType = (id, name, icon, revision = privateRevision) => module.default.fetch(request("/api/admin/private-types/" + id, {
    method: "PUT", cookie, csrf: login.csrf, revision, body: { name, icon, enabled: false, passphrase: "ignored" }
  }), env);
  const readPrivate = () => env.DB.prepare("SELECT passphrase, enabled, name, icon, welcome, eyebrow FROM hidden_collections WHERE id='private-collection'").first();
  const beforeTypeUpdate = await readPrivate();
  assert.equal((await updateType("unknown", "新分类", "fa-link")).status, 404);
  assert.equal((await updateType("app", "全部", "fa-link")).status, 400);
  assert.equal((await updateType("app", "我的应用", "bad")).status, 400);
  const editedType = await updateType("app", "我的应用", "fa-shopping-bag");
  assert.equal(editedType.status, 200);
  const enabledRevision = (await editedType.json()).revision;
  assert.equal(enabledRevision, privateRevision + 1);
  assert.equal((await updateType("app", "过期修改", "fa-link")).status, 409);
  assert.deepEqual(await readPrivate(), beforeTypeUpdate);
  const privateSite = {
    id: "private-test-site",
    name: "私人测试卡片",
    description: "只允许私人收藏解锁后读取。",
    isHidden: true,
    hiddenCollectionId: "private-collection",
    privateType: "app",
    privateStatus: "unlocked",
    appStoreRegion: "us",
    lastVerifiedAt: "2026-08-26",
    url: "https://example.test/private",
    keywords: ["私人"],
    sortOrder: 0,
    status: "published"
  };
  const rejectedLegacyPrivate = await module.default.fetch(request("/api/admin/sites", {
    method: "POST",
    body: { ...privateSite, id: "private-legacy-site", name: "错误旧类型卡片", privateType: null, appStoreRegion: null, url: "https://example.test/private-legacy" },
    cookie,
    csrf: login.csrf,
    revision: enabledRevision
  }), env);
  assert.equal(rejectedLegacyPrivate.status, 400);
  assert.equal((await rejectedLegacyPrivate.json()).code, "LEGACY_PRIVATE_TYPE_NOT_ALLOWED");
  const createPrivate = await module.default.fetch(request("/api/admin/sites", {
    method: "POST", body: privateSite, cookie, csrf: login.csrf, revision: enabledRevision
  }), env);
  assert.equal(createPrivate.status, 201);
  assert.equal((await (await module.default.fetch(request("/api/public/data"), env)).json()).data.sites.some((site) => site.id === privateSite.id), false);
  const wrongCasePrivateUnlock = await module.default.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: "myprivate收藏" } }), env);
  assert.equal(wrongCasePrivateUnlock.status, 403);
  const privateUnlock = await module.default.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: "MyPrivate收藏" } }), env);
  assert.equal(privateUnlock.status, 200);
  const privatePayload = (await privateUnlock.json()).data;
  assert.equal(privatePayload.id, "private-collection");
  assert.equal(privatePayload.privateTypes.find((item) => item.id === "app").name, "我的应用");
  assert.equal(privatePayload.privateTypes.find((item) => item.id === "app").icon, "fa-shopping-bag");
  assert.deepEqual(privatePayload.sites.map((site) => site.id), [privateSite.id]);
  assert.equal(privatePayload.sites[0].privateType, "app");
  assert.equal(privatePayload.sites[0].appStoreRegion, "us");
  assert.equal(privatePayload.sites[0].privateStatus, undefined);
  assert.equal(privatePayload.sites[0].lastVerifiedAt, undefined);
  assert.equal(privatePayload.passphrase, undefined);
  assert.equal(privatePayload.enabled, undefined);
  assert.equal(privatePayload.sortOrder, undefined);
  const privateBackup = await module.default.fetch(request("/api/admin/export", { cookie }), env);
  assert.equal(privateBackup.status, 200);
  const privateBackupPayload = await privateBackup.json();
  assert.equal(privateBackupPayload.version, 8);
  assert.doesNotMatch(JSON.stringify(privateBackupPayload), /passphrase|pbkdf2-sha256|MyPrivate收藏/i);
  assert.equal(privateBackupPayload.hiddenCollections.find((collection) => collection.id === "private-collection").privateTypes.find((item) => item.id === "app").name, "我的应用");
  assert.deepEqual(
    (({ privateType, appStoreRegion, privateStatus, lastVerifiedAt }) => ({ privateType, appStoreRegion, privateStatus, lastVerifiedAt }))(privateBackupPayload.sites.find((site) => site.id === privateSite.id)),
    { privateType: "app", appStoreRegion: "us", privateStatus: undefined, lastVerifiedAt: undefined }
  );
  const newWorldUnlock = await module.default.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: "World-Test-Only" } }), env);
  assert.equal((await confirmedUnlock(module.default, env, newWorldUnlock)).data.sites.some((site) => site.id === privateSite.id), false);

  const latest = (await (await module.default.fetch(request("/api/admin/data", { cookie }), env)).json()).data;
  const duplicatePassphrase = await module.default.fetch(request("/api/admin/hidden-collections/private-collection", {
    method: "PUT",
    body: { ...latest.hiddenCollections.find((collection) => collection.id === "private-collection"), passphrase: "World-Test-Only", enabled: true },
    cookie,
    csrf: login.csrf,
    revision: latest.revision
  }), env);
  assert.equal(duplicatePassphrase.status, 409);
  assert.equal((await duplicatePassphrase.json()).code, "DUPLICATE_PASSPHRASE");

  assert.ok(latest.hiddenCollections.every(item => item.hasPassphrase && !item.usesDefaultPassphrase));
  for (const passphrase of ["123", "321"]) {
    const result = await module.default.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase } }), env);
    assert.equal(result.status, 403);
  }
  const credentials = async () => (await env.DB.prepare("SELECT id, passphrase FROM hidden_collections ORDER BY id").all()).results;
  const before = await credentials();
  assert.ok(before.every(row => row.passphrase.startsWith("pbkdf2-sha256$")));
  assert.doesNotMatch(JSON.stringify(latest), /MyPrivate收藏|pbkdf2-sha256/);
  const auth = { cookie, csrf: login.csrf };
  let revision = latest.revision;
  for (const collection of latest.hiddenCollections) {
    const blankSave = await module.default.fetch(request("/api/admin/hidden-collections/" + collection.id, {
      method: "PUT", ...auth, revision, body: { ...collection, passphrase: "" }
    }), env);
    assert.equal(blankSave.status, 200);
    revision = (await blankSave.json()).revision;
    assert.deepEqual(await credentials(), before);
  }
  assert.deepEqual(await credentials(), before);
  for (const version of [5, 6, 7]) {
    const backup = { ...privateBackupPayload, version };
    if (version === 5) backup.hiddenCollections = backup.hiddenCollections.map(item => ({ ...item, passphrase: "obsolete-" + item.id }));
    const result = await module.default.fetch(request("/api/admin/import", { method: "POST", body: backup, ...auth, revision }), env);
    assert.equal(result.status, 200);
    revision = (await result.json()).revision;
    assert.deepEqual(await credentials(), before);
  }
  const retained = await module.default.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: "MyPrivate收藏" } }), env);
  assert.ok((await retained.json()).data.sites.some(site => site.id === privateSite.id));

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const wrongUnlock = await module.default.fetch(request("/api/public/hidden", {
      method: "POST", body: { passphrase: `错误密码-${attempt}` }, ip: "203.0.113.8"
    }), env);
    assert.equal(wrongUnlock.status, 403);
  }
  const limitedUnlock = await module.default.fetch(request("/api/public/hidden", {
    method: "POST", body: { passphrase: "仍然错误" }, ip: "203.0.113.8"
  }), env);
  assert.equal(limitedUnlock.status, 429);
  assert.equal((await limitedUnlock.json()).code, "TOO_MANY_ATTEMPTS");
  const unlock = (ip, passphrase) => module.default.fetch(request("/api/public/hidden", { method: "POST", ip, body: { passphrase } }), env);
  assert.equal((await unlock("203.0.113.8", "World-Test-Only")).status, 429);
  assert.equal((await unlock("203.0.113.9", "World-Test-Only")).status, 200);
  await env.DB.prepare("UPDATE login_attempts SET window_started=window_started-901").run();
  assert.equal((await unlock("203.0.113.8", "World-Test-Only")).status, 200);
  const results = await Promise.all(Array.from({ length: 8 }, () => unlock("203.0.113.8", "wrong")));
  assert.equal(results.filter(r => r.status === 403).length, 5);
  assert.equal(results.filter(r => r.status === 429).length, 3);
});

test("fifth-round history, maintenance, batch, click analytics and announcement flows are atomic", async () => {
  const module = await workerPromise;
  const env = {
    DB: new TestD1Database(),
    ASSETS: { fetch: async () => new Response("asset") },
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "correct horse battery staple",
    ADMIN_SESSION_SECRET: "a-test-session-secret-that-is-longer-than-32-characters",
    PUBLIC_CLICK_LIMIT_PER_MINUTE: "60"
  };
  await env.DB.prepare("UPDATE hidden_collections SET passphrase=? WHERE id='new-world'").bind("existing-test-secret").run();
  const loginResponse = await module.default.fetch(request("/api/admin/login", {
    method: "POST", body: { username: "admin", password: "correct horse battery staple" }
  }), env);
  const login = await loginResponse.json();
  const cookie = loginResponse.headers.get("Set-Cookie").split(";", 1)[0];
  const initial = (await (await module.default.fetch(request("/api/admin/data", { cookie }), env)).json()).data;
  const storedCredential = async () => (await env.DB.prepare("SELECT passphrase FROM hidden_collections WHERE id='new-world'").first()).passphrase;
  const originalPassphrase = await storedCredential();
  assert.match(originalPassphrase, /^pbkdf2-sha256/);
  assert.equal(initial.hiddenCollections.find(item => item.id === "new-world").hasPassphrase, true);
  assert.ok(initial.hiddenCollections.every(item => !("passphrase" in item)));
  const batchSites = [
    {
      id: "batch-review", name: "批量待复查", description: "用于测试批量添加。", category: "tools",
      url: "https://example.test/batch-review", addedAt: "2026-08-25", status: "published", maintenanceStatus: "review"
    },
    {
      id: "batch-unavailable", name: "批量临时失效", description: "用于测试维护状态。", category: "tools",
      url: "https://example.test/batch-unavailable", addedAt: "2026-08-25", status: "published", maintenanceStatus: "unavailable"
    }
  ];
  const batchResponse = await module.default.fetch(request("/api/admin/sites/batch", {
    method: "POST", body: { sites: batchSites }, cookie, csrf: login.csrf, revision: initial.revision
  }), env);
  assert.equal(batchResponse.status, 201);
  assert.equal((await batchResponse.json()).created, 2);

  const duplicateBatch = await module.default.fetch(request("/api/admin/sites/batch", {
    method: "POST",
    body: { sites: [{ ...batchSites[0], id: "batch-third", name: "另一张卡片" }] },
    cookie,
    csrf: login.csrf,
    revision: initial.revision + 1
  }), env);
  assert.equal(duplicateBatch.status, 409);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS count FROM sites WHERE id='batch-third'").first("count"), 0);

  let publicData = (await (await module.default.fetch(request("/api/public/data"), env)).json()).data;
  assert.equal(publicData.sites.find((site) => site.id === "batch-review").maintenanceStatus, "review");
  assert.equal(publicData.sites.find((site) => site.id === "batch-unavailable").maintenanceStatus, "unavailable");
  assert.equal(publicData.announcement, null);

  assert.equal((await module.default.fetch(request("/api/public/click", { method: "POST", body: { siteId: "batch-review" } }), env)).status, 204);
  assert.equal((await module.default.fetch(request("/api/public/click", { method: "POST", body: { siteId: "batch-unavailable" } }), env)).status, 204);
  const analytics = (await (await module.default.fetch(request("/api/admin/analytics?days=7", { cookie }), env)).json()).data;
  assert.equal(analytics.clickAnalytics.total, 1);
  assert.equal(analytics.clickAnalytics.top[0].site_id, "batch-review");
  assert.equal(await env.DB.prepare("SELECT COALESCE(SUM(clicks), 0) AS clicks FROM site_click_daily WHERE site_id='batch-unavailable'").first("clicks"), 0);

  const announcementResponse = await module.default.fetch(request("/api/admin/announcement", {
    method: "PUT",
    body: { text: "今晚进行短时维护。", enabled: true, startsAt: "", endsAt: "" },
    cookie,
    csrf: login.csrf,
    revision: initial.revision + 1
  }), env);
  assert.equal(announcementResponse.status, 200);
  publicData = (await (await module.default.fetch(request("/api/public/data"), env)).json()).data;
  assert.deepEqual(publicData.announcement, { text: "今晚进行短时维护。" });

  const expiredAnnouncementResponse = await module.default.fetch(request("/api/admin/announcement", {
    method: "PUT",
    body: { text: "已经结束的公告。", enabled: true, startsAt: "2019-01-01T00:00:00.000Z", endsAt: "2020-01-01T00:00:00.000Z" },
    cookie,
    csrf: login.csrf,
    revision: initial.revision + 2
  }), env);
  assert.equal(expiredAnnouncementResponse.status, 200);
  publicData = (await (await module.default.fetch(request("/api/public/data"), env)).json()).data;
  assert.equal(publicData.announcement, null);

  const versionsResponse = await module.default.fetch(request("/api/admin/versions", { cookie }), env);
  assert.equal(versionsResponse.status, 200);
  const versions = (await versionsResponse.json()).data.versions;
  assert.ok(versions.some((version) => version.summary.includes("批量添加")));
  const originalVersion = versions.find((version) => Number(version.revision) === initial.revision);
  assert.ok(originalVersion);
  const storedSnapshots = await env.DB.prepare("SELECT snapshot_json FROM content_versions").all();
  assert.equal(storedSnapshots.results.some((row) => row.snapshot_json.includes(originalPassphrase)), false);

  const restoreResponse = await module.default.fetch(request(`/api/admin/versions/${originalVersion.id}/restore`, {
    method: "POST", body: {}, cookie, csrf: login.csrf, revision: initial.revision + 3
  }), env);
  assert.equal(restoreResponse.status, 200);
  const restoredAdmin = (await (await module.default.fetch(request("/api/admin/data", { cookie }), env)).json()).data;
  assert.equal(await storedCredential(), originalPassphrase);
  assert.ok(!restoredAdmin.sites.some((site) => site.id === "batch-review"));
  assert.equal(restoredAdmin.announcement.enabled, false);
});

test("two legacy credentials migrate independently without changing cards or revision", async () => {
  const { default: worker } = await workerPromise;
  const DB = new TestD1Database();
  await DB.prepare("UPDATE hidden_collections SET enabled=1, passphrase=id || '-sample'").run();
  const read = async sql => (await DB.prepare(sql).all()).results;
  const cards = await read("SELECT * FROM sites ORDER BY id");
  const revision = await read("SELECT value FROM settings WHERE key='content_revision'");
  await worker.scheduled({}, { DB }, {});
  const hashes = await read("SELECT id, passphrase FROM hidden_collections ORDER BY id");
  for (const passphrase of ["123", "321"]) {
    const response = await worker.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase } }), { DB });
    assert.equal(response.status, 403);
  }
  assert.equal(new Set(hashes.map(row => row.passphrase.split("$")[2])).size, 2);
  for (const row of hashes) {
    const response = await worker.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: row.id + "-sample" } }), { DB });
    assert.equal((await confirmedUnlock(worker, { DB }, response)).data.id, row.id);
  }
  assert.deepEqual(await read("SELECT * FROM sites ORDER BY id"), cards);
  assert.deepEqual(await read("SELECT value FROM settings WHERE key='content_revision'"), revision);
  assert.deepEqual(await read("SELECT key FROM settings WHERE key='hidden_passphrase'"), []);
  assert.deepEqual(await read("SELECT id, passphrase FROM hidden_collections ORDER BY id"), hashes);
});

test("scheduled maintenance removes expired operational rows without touching recent records", async () => {
  const module = await workerPromise;
  const env = { DB: new TestD1Database() };
  await env.DB.prepare("INSERT INTO visitor_events(visitor_hash, path, device_type, browser, operating_system, minute_bucket, occurred_at) VALUES (?, '/', 'desktop', 'Chrome', 'Windows', '2020-01-01T00:00', '2020-01-01 00:00:00')")
    .bind("a".repeat(64)).run();
  await env.DB.prepare("INSERT INTO audit_logs(action, entity_type, entity_id, details_json, created_at) VALUES ('update', 'site', 'expired', '{}', '2020-01-01 00:00:00')").run();
  await env.DB.prepare("INSERT INTO audit_logs(action, entity_type, entity_id, details_json) VALUES ('update', 'site', 'recent', '{}')").run();
  await env.DB.prepare("INSERT INTO login_attempts(key, attempts, window_started) VALUES ('expired-login', 5, 1)").run();

  await module.default.scheduled({}, env, {});

  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS count FROM visitor_events WHERE occurred_at='2020-01-01 00:00:00'").first("count"), 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE entity_id='expired'").first("count"), 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE entity_id='recent'").first("count"), 1);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS count FROM login_attempts WHERE key='expired-login'").first("count"), 0);
  assert.match(await env.DB.prepare("SELECT value FROM settings WHERE key='maintenance_last_run_at'").first("value"), /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(JSON.parse(await env.DB.prepare("SELECT value FROM settings WHERE key='maintenance_last_result'").first("value")), {
    visitorEvents: 1,
    auditLogs: 1,
    loginAttempts: 1,
    siteClicks: 0,
    clickMinutes: 0,
    contentVersions: 0
  });
});


test("copy and link actions round trip through D1 without a schema change", async () => {
  const module = await workerPromise;
  const env = {
    DB: new TestD1Database(),
    ASSETS: { fetch: async () => new Response("asset") },
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "correct horse battery staple",
    ADMIN_SESSION_SECRET: "a-test-session-secret-that-is-longer-than-32-characters",
    PUBLIC_CLICK_LIMIT_PER_MINUTE: "60"
  };
  const loginResponse = await module.default.fetch(request("/api/admin/login", {
    method: "POST", body: { username: "admin", password: "correct horse battery staple" }
  }), env);
  const login = await loginResponse.json();
  const cookie = loginResponse.headers.get("Set-Cookie").split(";", 1)[0];
  const initial = (await (await module.default.fetch(request("/api/admin/data", { cookie }), env)).json()).data;
  await env.DB.prepare("UPDATE hidden_collections SET passphrase=? WHERE id='new-world'").bind("copy-fixture-password").run();
  const base = { category: "tools", description: "测试按钮", addedAt: "2026-08-25" };
  const text = "  第一行\n<配置> & 'x'  ";
  const cases = [
    { copyText: text, singleLabel: "复制规则" },
    { url: "https://example.test/home", singleLabel: "官网" },
    { urlLabel: "甲", copyText: text, secondaryUrl: "https://example.test/two", secondaryUrlLabel: "乙" },
    { urlLabel: "甲", url: "https://example.test/one", secondaryCopyText: text, secondaryUrlLabel: "乙" },
    { urlLabel: "甲", copyText: text, secondaryCopyText: "第二份", secondaryUrlLabel: "乙" },
    { url: "https://example.test/a", urlLabel: "入口一", secondaryUrl: "https://example.test/b", secondaryUrlLabel: "入口二", autoLabels: "both" },
    { url: "https://example.test/c", urlLabel: "入口一", secondaryUrl: "https://example.test/d", secondaryUrlLabel: "入口二" },
    { url: "https://example.test/e", urlLabel: "官网", secondaryCopyText: text, secondaryUrlLabel: "点击复制", autoLabels: "secondary" },
    { copyText: text, urlLabel: "点击复制", secondaryUrl: "https://example.test/f", secondaryUrlLabel: "官网", autoLabels: "primary" }
  ];
  const sites = cases.map((item, i) => ({ ...base, id: "action-" + i, name: "按钮" + i, ...item }));
  assert.throws(() => module.validateSitePayload({ ...sites[1], autoLabels: "both" }, new Set(["tools"])));
  const response = await module.default.fetch(request("/api/admin/sites/batch", {
    method: "POST", body: { sites }, cookie, csrf: login.csrf, revision: initial.revision
  }), env);
  assert.equal(response.status, 201);
  const feed = await (await module.default.fetch(request("/api/public/data"), env)).json();
  for (const site of sites) {
    const stored = feed.data.sites.find(item => item.id === site.id);
    for (const field of ["url", "autoLabels", "singleLabel", "copyText", "urlLabel", "secondaryUrl", "secondaryCopyText", "secondaryUrlLabel"]) {
      assert.equal(stored[field], site[field]);
    }
  }
  const auth = { cookie, csrf: login.csrf };
  const backup = await (await module.default.fetch(request("/api/admin/export", { cookie }), env)).json();
  const revision = (await response.json()).revision;
  const deleted = await module.default.fetch(request("/api/admin/sites/action-0", {
    method: "DELETE", ...auth, revision
  }), env);
  assert.equal(deleted.status, 200);
  const imported = await module.default.fetch(request("/api/admin/import", {
    method: "POST", body: backup, ...auth, revision: revision + 1
  }), env);
  assert.equal(imported.status, 200);
  const afterImport = await (await module.default.fetch(request("/api/public/data"), env)).json();
  for (const { id } of sites) {
    assert.deepEqual(afterImport.data.sites.find(item => item.id === id), feed.data.sites.find(item => item.id === id));
  }
  for (const invalid of [{ copyText: " " }, { copyText: "x".repeat(10001) }, { copyText: text, url: "https://example.test/" }, { copyText: text, secondaryCopyText: text }]) {
    assert.throws(() => module.validateSitePayload({ ...sites[0], ...invalid }, new Set(["tools"])));
  }
});

test("scoped categories preserve membership, isolate unlocks and reject nonempty deletes", async () => {
  const { default: worker } = await workerPromise;
  const DB = new TestD1Database();
  const env = { DB, ADMIN_USERNAME: "demo", ADMIN_PASSWORD: "local-fixture", ADMIN_SESSION_SECRET: "session-secret-for-local-tests-only-000" };
  const login = await worker.fetch(request("/api/admin/login", {
    method: "POST", body: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }
  }), env);
  const cookie = login.headers.get("Set-Cookie").split(";")[0];
  const { csrf } = await login.json();
  const read = async path => (await worker.fetch(request("/api/admin/" + path, { cookie }), env)).json();
  const data = async () => (await read("data")).data;
  const initial = await data();
  let revision = initial.revision;
  const write = async (path, method, body, expected = 200) => {
    const res = await worker.fetch(request("/api/admin/" + path, { cookie, csrf, method, body, revision }), env);
    const result = await res.json();
    assert.equal(res.status, expected, path + " " + (result.error || ""));
    if (res.ok && path !== "import/validate") assert.equal(result.revision, ++revision);
  };
  const unlock = async passphrase => (await confirmedUnlock(worker, env, await worker.fetch(request("/api/public/hidden", {
    method: "POST", body: { passphrase }
  }), env))).data;
  for (const item of initial.hiddenCollections) {
    await write("hidden-collections/" + item.id, "PUT", { ...item, passphrase: "fixture-" + item.id });
  }
  const world = "scoped-categories/new-world";
  const personal = "scoped-categories/private-collection";
  const extra = { id: "extra", name: "自定义分类", icon: "fa-link" };
  const privateTypes = async () => (await data()).hiddenCollections.find(c => c.id === "private-collection").privateTypes;
  const worldIds = initial.sites.filter(s => s.hiddenCollectionId === "new-world").map(s => s.id);
  const publicSite = initial.sites.find(s => !s.isHidden);
  assert.ok(worldIds.length);
  await write(world, "POST", extra, 201);
  await write(personal, "POST", extra, 201);
  await write(personal, "POST", { ...extra, id: "second" }, 400);
  await write(personal + "/all", "DELETE", undefined, 400);
  await write(personal + "/resource", "DELETE");
  await write(personal + "/other", "DELETE");
  await write(personal, "PATCH", { ids: ["extra", "website", "app"] });
  assert.deepEqual((await privateTypes()).map(c => c.id), ["all", "extra", "website", "app"]);
  await write(world + "/resource", "DELETE", undefined, 409);
  const move = { scope: "new-world", ids: worldIds, target: "extra" };
  await write("sites/move", "POST", { ...move, ids: [...worldIds, publicSite.id] }, 400);
  await write("sites/move", "POST", { ...move, target: "all" }, 400);
  assert.deepEqual((await unlock("fixture-new-world")).resourceTypes.map(c => c.id), ["all", "resource"]);
  await write("sites/move", "POST", move);
  await write(world + "/resource", "DELETE");
  await write(world + "/extra", "PUT", { ...extra, isVisible: false });
  assert.equal((await unlock("fixture-new-world")).sites.length, 0);
  await write(world + "/extra", "PUT", { ...extra, name: "新名称", isVisible: true });
  const unlocked = await unlock("fixture-new-world");
  assert.equal(unlocked.resourceTypes[1].name, "新名称");
  assert.deepEqual(unlocked.sites.map(s => s.id), worldIds);
  for (const site of unlocked.sites) {
    assert.equal(site.hiddenCategoryId, "extra");
    for (const key of ["isHidden", "hiddenCollectionId", "archivedRegion", "status", "sortOrder", "createdAt", "updatedAt"]) {
      assert.equal(Object.hasOwn(site, key), false, key);
    }
  }
  assert.equal(unlocked.privateTypes, undefined);
  assert.equal((await unlock("fixture-private-collection")).resourceTypes, undefined);
  const card = { id: "test-ios", isHidden: true, hiddenCollectionId: "private-collection", privateType: "app",
    name: "地区测试", description: "测试", url: "https://example.test/test-ios", appStoreRegion: "us", status: "draft" };
  await write("sites/batch", "POST", { sites: [card, { ...card, id: "test-extra", name: "草稿", url: "https://example.test/draft", privateType: "extra", appStoreRegion: null }] }, 201);
  await write("reorder", "POST", { entity: "sites", ids: [card.id, "test-extra"] }, 400);
  await write(personal + "/extra", "DELETE", undefined, 409);
  await write("sites/move", "POST", { scope: "private-collection", ids: [card.id], target: "extra" });
  await write("scoped-categories/public/all", "PUT", { name: "所有站点", icon: "fa-star" });
  const backup = await read("export");
  await write("import/validate", "POST", backup);
  await write("import/validate", "POST", { ...backup, sites: [{ ...card, privateType: "removed" }] }, 400);
  await write("import", "POST", backup);
  assert.equal((await data()).allCategory.name, "所有站点");
  assert.deepEqual((await privateTypes()).map(c => c.id), ["all", "extra", "website", "app"]);
  await write("sites/move", "POST", { scope: "private-collection", ids: [card.id], target: "app" });
  assert.equal((await data()).sites.find(s => s.id === card.id).appStoreRegion, "us");
  const pub = await (await worker.fetch(request("/api/public/data"), env)).text();
  assert.doesNotMatch(pub, /自定义分类|新名称|resourceTypes|privateTypes|test-ios/);
  const legacy = { ...backup, version: 6, sites: initial.sites.map(({ hiddenCategoryId, ...site }) => site),
    hiddenCollections: initial.hiddenCollections.map(({ resourceTypes, ...c }) => c) };
  delete legacy.allCategory;
  await write("import", "POST", legacy);
  assert.equal((await unlock("fixture-new-world")).resourceTypes[1].id, "resource");
  const version = (await read("versions")).data.versions[0];
  await write("versions/" + version.id + "/restore", "POST", {});
  assert.equal((await unlock("fixture-new-world")).resourceTypes[1].id, "extra");
});

test("initial collection credentials protect publications, imports and restores independently", async () => {
  const { default: worker } = await workerPromise;
  const DB = new TestD1Database();
  const env = { DB, ADMIN_USERNAME: "demo", ADMIN_PASSWORD: "local-fixture", ADMIN_SESSION_SECRET: "session-secret-for-local-tests-only-000" };
  const login = await worker.fetch(request("/api/admin/login", {
    method: "POST", body: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }
  }), env);
  const cookie = login.headers.get("Set-Cookie").split(";")[0];
  const { csrf } = await login.json();
  const read = async path => (await worker.fetch(request("/api/admin/" + path, { cookie }), env)).json();
  const initial = (await read("data")).data;
  let revision = initial.revision;
  const write = async (path, body, expected, method = "POST") => {
    const response = await worker.fetch(request("/api/admin/" + path, { cookie, csrf, revision, method, body }), env);
    const result = await response.json();
    assert.equal(response.status, expected, path);
    if (expected === 409) {
      assert.equal(result.code, "COLLECTION_PASSWORD_REQUIRED");
      assert.equal((await read("data")).data.revision, revision);
    } else if (result.revision) assert.equal(result.revision, ++revision);
  };
  const card = { id: "protected-test", name: "测试卡片", description: "示例", isHidden: true,
    hiddenCollectionId: "private-collection", privateType: "app", url: "https://example.test/protected" };
  const draft = { ...card, status: "draft" };
  const world = { ...card, hiddenCollectionId: "new-world", hiddenCategoryId: "resource", privateType: null };
  await write("sites", world, 409);
  await write("sites", card, 409);
  await write("sites/batch", { sites: [{ id: "atomic-test", name: "普通示例", description: "示例",
    category: initial.categories[0].id, url: "https://example.test/atomic" }, card] }, 409);
  assert.ok(!(await read("data")).data.sites.some(site => site.id === "atomic-test"));
  await write("sites", draft, 201);
  await write("sites/" + card.id, card, 409, "PUT");
  const backup = await read("export");
  backup.sites = [draft];
  await write("import/validate", backup, 409);
  await write("import", backup, 409);
  const version = (await read("versions")).data.versions[0];
  await write("versions/" + version.id + "/restore", {}, 409);
  const personal = initial.hiddenCollections.find(c => c.id === card.hiddenCollectionId);
  await write("hidden-collections/" + personal.id, { ...personal, passphrase: "test-private-custom" }, 200, "PUT");
  await write("sites/" + card.id, card, 200, "PUT");
  await write("import/validate", backup, 200);
  await write("import", backup, 200);
  await write("sites", world, 409);
});

async function replacementFixture() {
  const { default: worker } = await workerPromise;
  const DB = new TestD1Database();
  const env = { DB, ADMIN_USERNAME: "demo", ADMIN_PASSWORD: "local-fixture", ADMIN_SESSION_SECRET: "session-secret-for-local-tests-only-000" };
  const login = await worker.fetch(request("/api/admin/login", {
    method: "POST", body: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }
  }), env);
  const cookie = login.headers.get("Set-Cookie").split(";")[0];
  const { csrf } = await login.json();
  const read = async path => (await worker.fetch(request("/api/admin/" + path, { cookie }), env)).json();
  const data = async () => (await read("data")).data;
  const initial = await data();
  let revision = initial.revision;
  const write = async (path, method, body, expected = 200) => {
    const res = await worker.fetch(request("/api/admin/" + path, { cookie, csrf, method, body, revision }), env);
    const result = await res.json();
    assert.equal(res.status, expected, path + " " + (result.error || ""));
    if (res.ok && path !== "import/validate") assert.equal(result.revision, ++revision);
  };
  return { DB, env, read, write, data, currentRevision: () => revision };
}

test("legacy import preserves announcements and invalid replacements leave data untouched", async () => {
  const { DB, read, write, data, currentRevision } = await replacementFixture();
  const original = await read("export");
  const world = original.hiddenCollections.find(item => item.id === "new-world");
  const legacy = { version: 1, categories: original.categories, sites: [], hiddenSection: world };
  await write("announcement", "PUT", { enabled: true, text: "保留旧公告" });
  await write("import", "POST", legacy);
  assert.equal((await data()).announcement.text, "保留旧公告");
  const current = await read("export");
  const card = { id: "conflict", name: "混合字段", category: current.categories[0].id,
    url: "https://example.test/conflict", description: "测试", addedAt: "2026-01-01" };
  for (const fields of [{ isHidden: "true" }, { hiddenCollectionId: "new-world" }, { hiddenCategoryId: "resource" }]) {
    await write("import/validate", "POST", { ...current, sites: [{ ...card, ...fields }] }, 400);
  }
  const broken = { ...current, version: 5, sites: [card, card] };
  const version = (await read("versions")).data.versions[0];
  DB.database.prepare("UPDATE content_versions SET snapshot_json=? WHERE id=?").run(JSON.stringify(broken), version.id);
  await write("versions/" + version.id + "/restore", "POST", {}, 409);
  assert.equal((await data()).revision, currentRevision());
  assert.deepEqual((await read("export")).sites, []);
});

test("large backups, bounded version chunks, legacy names and 500-card reorder", async () => {
  const { DB, read, write, data, currentRevision } = await replacementFixture();
  const backup = await read("export");
  const [a, b] = backup.hiddenCollections;
  await write("hidden-collections/" + b.id, "PUT", { ...b, name: a.name }, 400);
  b.name = a.name;
  const card = {
    category: backup.categories[0].id, description: "容量测试", keywords: ["测试"],
    addedAt: "2026-01-01", copyText: "🌸".repeat(4900), status: "draft"
  };
  backup.sites = Array.from({ length: 500 }, (_, i) => ({
    ...card, id: "capacity-" + i, name: "卡片" + i, sortOrder: i
  }));
  await write("import/validate", "POST", backup, 413);
  for (const item of backup.sites.slice(110)) item.copyText = "短文本";
  DB.database.exec("ALTER TABLE content_version_chunks RENAME TO pending_chunks");
  assert.equal((await data()).systemStatus.schemaVersion, 14);
  await write("import/validate", "POST", backup, 503);
  DB.database.exec("ALTER TABLE pending_chunks RENAME TO content_version_chunks");
  await write("import/validate", "POST", backup);
  await write("import", "POST", backup);
  const exported = await read("export");
  await write("import/validate", "POST", exported);
  const ids = exported.sites.map(site => site.id).reverse();
  await write("reorder", "POST", { entity: "sites", ids: ids.slice(1) }, 400);
  await write("reorder", "POST", { entity: "sites", ids });
  assert.deepEqual((await data()).sites.map(site => site.id), ids);
  const version = (await read("versions")).data.versions[0];
  assert.equal(version.siteCount, 500);
  const parts = DB.database.prepare("SELECT length(CAST(payload AS BLOB)) AS size FROM content_version_chunks WHERE revision=?").all(version.revision);
  assert.ok(parts.length > 1 && parts.every(part => part.size < 1500000));
  const restore = "versions/" + version.id + "/restore";
  await write(restore, "POST", {});
  const restored = await read("export");
  assert.deepEqual(restored.sites, exported.sites);
  assert.equal(restored.hiddenCollections[0].name, restored.hiddenCollections[1].name);
  DB.database.prepare("UPDATE content_version_chunks SET payload=replace(payload, 'capacity-0', 'capacity-x') WHERE revision=? AND part=0").run(version.revision);
  await write(restore, "POST", {}, 409);
  DB.database.prepare("DELETE FROM content_version_chunks WHERE revision=? AND part=0").run(version.revision);
  await write(restore, "POST", {}, 409);
  assert.equal((await data()).revision, currentRevision());
  DB.database.prepare("DELETE FROM content_versions WHERE revision=?").run(version.revision);
  assert.equal(DB.database.prepare("SELECT count(*) AS n FROM content_version_chunks WHERE revision=?").get(version.revision).n, 0);
});

test("entry notice withholds world data until one valid decision and never gates private cards", async () => {
  const { default: worker } = await workerPromise;
  const { env, DB, data, write } = await replacementFixture();
  const unlock = async (passphrase = "123") => (await worker.fetch(request("/api/public/hidden", {
    method: "POST", body: { passphrase }
  }), env)).json();
  const decide = (token, accept = true, ip) => worker.fetch(request("/api/public/hidden/confirm", {
    method: "POST", body: { token, accept }, ip
  }), env);
  const initial = await unlock();
  assert.deepEqual(Object.keys(initial).sort(), ["notice", "ok", "token"]);
  assert.equal(initial.notice.enabled, true);
  assert.equal(initial.notice.title, "访问提示");
  assert.equal((await unlock("321")).data.id, "private-collection");
  assert.equal((await unlock("wrong")).notice, undefined);
  assert.equal((await decide(initial.token, true, "192.0.2.8")).status, 403);
  const results = await Promise.all([decide(initial.token), decide(initial.token)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 403]);
  const cancelled = await unlock();
  assert.deepEqual(await (await decide(cancelled.token, false)).json(), { ok: true });
  assert.equal((await decide(cancelled.token)).status, 403);
  const expired = await unlock();
  await DB.prepare("UPDATE login_attempts SET window_started=window_started-300 WHERE key LIKE 'entry:%'").run();
  assert.equal((await decide(expired.token)).status, 403);
  const stale = await unlock();
  await write("entry-notice", "PUT", { ...initial.notice, enabled: false });
  assert.equal((await decide(stale.token)).status, 403);
  assert.equal((await unlock()).data.id, "new-world");
  assert.equal((await data()).entryNotice.enabled, false);
});

test("notice settings are validated, private, versioned and preserved on legacy imports", async () => {
  const { default: worker } = await workerPromise;
  const { env, read, data, write } = await replacementFixture();
  const defaults = (await data()).entryNoticeDefaults;
  const custom = { ...defaults, icon: "18+", title: "自訂確認", text: "第一行\n第二行", enter: "", exit: "" };
  for (const invalid of [{ text: " " }, { text: "x".repeat(1001) }, { title: "" }, { enter: "退出" }, { enter: "離開" }, { exit: "進入" }, { exit: "Enter" }, { enter: "exit" }, { exit: "x".repeat(25) }, { icon: "foo bar" }]) {
    await write("entry-notice", "PUT", { ...custom, ...invalid }, 400);
  }
  await write("entry-notice", "PUT", custom);
  assert.deepEqual((await read("export")).entryNotice, custom);
  assert.doesNotMatch(await (await worker.fetch(request("/api/public/data"), env)).text(), /自訂確認|entryNotice/);
  const challenge = await worker.fetch(request("/api/public/hidden", { method: "POST", body: { passphrase: "123" } }), env);
  assert.deepEqual((await challenge.json()).notice, custom);
  const backup = { ...await read("export"), sites: [] };
  await write("import", "POST", { ...backup, version: 7, entryNotice: undefined });
  assert.deepEqual((await data()).entryNotice, custom);
  await write("entry-notice", "PUT", defaults);
  const version = (await read("versions")).data.versions[0];
  await write("versions/" + version.id + "/restore", "POST", {});
  assert.deepEqual((await data()).entryNotice, custom);
  await write("entry-notice", "PUT", defaults);
  const legacy = { ...custom, exit: "Enter" };
  await write("import", "POST", { ...backup, entryNotice: legacy });
  assert.deepEqual((await data()).entryNotice, legacy);
  await write("entry-notice", "PUT", legacy, 400);
  await write("import", "POST", backup);
  assert.deepEqual((await data()).entryNotice, custom);
});
