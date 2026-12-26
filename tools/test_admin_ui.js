"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const adminCore = require(path.join(root, "admin", "admin-core.js"));

test("settings navigation follows section boundaries and the short last section", () => {
  const tops = [192, 510, 845];
  assert.equal(adminCore.activeSection(tops, 183, false), 0);
  assert.equal(adminCore.activeSection(tops, 510, false), 1);
  assert.equal(adminCore.activeSection(tops, 844, false), 1);
  assert.equal(adminCore.activeSection(tops, 615, true), 2);
});

test("two-column settings keep the selected card and default to the first card of a new row", () => {
  const tops = [-440, -440, 150, 150, 680, 680];
  assert.equal(adminCore.activeSection(tops, 160, false, 1), 2);
  assert.equal(adminCore.activeSection(tops, 160, false, 3), 3);
  assert.equal(adminCore.activeSection(tops, 160, true, 3), 4);
  assert.equal(adminCore.activeSection(tops, 160, true, 5), 5);
});

test("settings use the home glass track and leave its sticky wrapper transparent", () => {
  const home = fs.readFileSync(path.join(root, "assets/css/sakura.css"), "utf8");
  const css = fs.readFileSync(path.join(root, "admin/admin.css"), "utf8");
  for (const pattern of [/--track-height: \d+px/g, /--category-track-(?:bg|border|shadow): [^;]+;/g]) {
    assert.deepEqual(css.match(pattern), home.match(pattern));
  }
  assert.match(css, /\.category-track\s*\{[^}]*backdrop-filter: blur\(26px\) saturate\(115%\)/);
  assert.doesNotMatch(css, /\.settings-dock(?:\.is-pinned)?\s*\{[^}]*background/);
  assert.match(css, /\.settings-dock\s*\{[^}]*pointer-events: none/);
  assert.match(css, /\.settings-dock \.category-track\s*\{ pointer-events: auto/);
});

test("list tools precede their own panels and leave the surrounding gaps interactive", () => {
  const html = fs.readFileSync(path.join(root, "admin/index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "admin/admin.css"), "utf8");
  for (const [id, tools] of [["sites", "filter-toolbar"], ["categories", "category-tools"], ["analytics", "analytics-controls"]]) {
    const page = html.split(`data-panel="${id}"`)[1].split('data-panel="')[0];
    assert.ok(page.indexOf(tools) >= 0 && page.indexOf(tools) < page.indexOf('class="admin-panel'));
  }
  assert.match(css, /\.page-tools\s*\{[^}]*position: sticky;[^}]*justify-content: center;[^}]*pointer-events: none;/);
  assert.doesNotMatch(css, /\.(filter-toolbar|analytics-controls|category-tools)::before/);
});

test("category picker lists exactly the installed Font Awesome Solid classes", () => {
  const read = file => fs.readFileSync(path.join(root, file), "utf8");
  const font = read("assets/fontawesome-5.15.4/webfonts/fa-solid-900.svg");
  const css = read("assets/fontawesome-5.15.4/css/all.min.css");
  const glyphs = new Set(Array.from(font.matchAll(/unicode="&#x([0-9a-f]+);"/g), m => m[1]));
  const expected = Array.from(css.matchAll(/\.fa-([a-z0-9-]+):before\{content:"\\([0-9a-f]+)"\}/g))
    .filter(match => glyphs.has(match[2])).map(match => match[1]);
  assert.ok(expected.includes("film") && !expected.includes("github"));
  assert.deepEqual(JSON.parse(read("admin/solid-icons.json")), expected);
});

test("admin navigation and compact controls have unique targets", () => {
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const values = attr => Array.from(html.matchAll(new RegExp('\\s' + attr + '="([^"]+)"', 'g')), match => match[1]);
  const tabs = values("data-tab");
  assert.deepEqual(tabs, ["sites", "categories", "analytics", "history", "settings"]);
  assert.deepEqual(values("data-panel").sort(), tabs.slice().sort());
  const ids = values("id");
  const jumps = values("data-jump");
  assert.deepEqual(jumps, ["notice", "entry-notice", "world", "private", "backup", "system"]);
  for (const target of [...jumps, ...values("aria-controls")]) {
    assert.equal(ids.filter(id => id === target).length, 1, target);
  }
  assert.match(html, /aria-expanded="false" aria-controls="site-filters"/);
});

test("admin ID generation prefers a distinctive domain over weak alphabetic fragments", () => {
  assert.equal(adminCore.preferredSiteId("发现TV", "https://faxiantv.cc/"), "faxiantv");
  assert.equal(adminCore.preferredSiteId("A站", "https://www.acfun.cn/"), "acfun");
  assert.equal(adminCore.preferredSiteId("应用App", "https://useful-tool.example/"), "useful-tool");
});

test("admin ID generation keeps meaningful name IDs and numeric brands", () => {
  assert.equal(adminCore.preferredSiteId("Sign.LC", "https://www.sign.lc/"), "sign-lc");
  assert.equal(adminCore.preferredSiteId("91抖阴", "https://pan.baidu.com/example"), "91");
  assert.equal(adminCore.preferredSiteId("", "https://decrypt.34306.lol/"), "decrypt-34306");
});

test("card editor keeps clear sections and a single explicit scroll region", () => {
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "admin", "admin.css"), "utf8");
  assert.match(html, /class="form-section"/);
  assert.match(html, /class="wide-field radio-field" role="group"/);
  assert.doesNotMatch(html, /<fieldset class="wide-field radio-field"/);
  assert.match(css, /html\.has-open-dialog, body\.has-open-dialog/);
  assert.match(css, /\.admin-dialog, \.confirm-dialog[^}]*overflow: visible;/s);
  assert.match(css, /\.preview-copy strong \{[^}]*display: -webkit-box;[^}]*-webkit-line-clamp: 2;/s);
  assert.match(css, /@media \(max-width: 380px\)[\s\S]*?\.admin-card-preview \{ grid-template-columns: 48px minmax\(0, 1fr\) fit-content\(38%\); --preview-action-min: 70px;/);
});

test("private collection admin keeps type and region controls without retired metadata", () => {
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "admin", "admin.css"), "utf8");
  const application = fs.readFileSync(path.join(root, "admin", "admin.js"), "utf8");

  assert.match(html, /data-site-private-type-filter/);
  assert.match(html, /data-site-region-filter/);
  assert.match(html, /data-panel="categories"[^]*data-category-scope="public"[^]*data-scope="private"[^]*data-category-list/);
  assert.doesNotMatch(html, /data-private-type-settings|privateTypeName_|privateTypeIcon_/);
  assert.ok(application.includes("/api/admin/scoped-categories/"));
  assert.doesNotMatch(html, /data-site-private-status-filter|data-private-status-field|data-private-verified-field|name="privateStatus"|name="lastVerifiedAt"/);
  assert.doesNotMatch(application, /privateStatus|lastVerifiedAt|privateStatusNames/);
  assert.match(css, /\.settings-grid\s*\{[^}]*align-items:\s*start;/s);
  assert.match(css, /\.collection-settings-card\s*\{[^}]*align-self:\s*start;/s);
  assert.match(css, /category-scope.*private.*translateX\(200%\)/);
  assert.match(application, /fields\.isVisible\.disabled = system/);
});

test("admin analytics UI exposes responsive privacy, location and history views", () => {
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "admin", "admin.css"), "utf8");
  const application = fs.readFileSync(path.join(root, "admin", "admin.js"), "utf8");
  ["data-tab=\"analytics\"", "data-analytics-enabled", "data-analytics-locations", "data-analytics-recent"].forEach((token) => assert.ok(html.includes(token)));
  assert.ok(html.indexOf('data-tab="categories"') < html.indexOf('data-tab="analytics"'));
  assert.ok(html.indexOf('data-tab="analytics"') < html.indexOf('data-tab="settings"'));
  assert.match(application, /function loadAnalytics\(/);
  assert.match(application, /function locationText\(/);
  assert.match(application, /\/api\/admin\/analytics/);
  assert.match(css, /\.analytics-dashboard-grid/);
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*\.analytics-dashboard-grid \{ grid-template-columns: 1fr;/);
  assert.match(css, /\.analytics-range-control::after\s*\{[^}]*content:\s*"\\f078";/s);
  assert.match(css, /\.analytics-range-control select\s*\{[^}]*appearance:\s*none;/s);
});

test("admin layout keeps Apple-style alignment across desktop, tablet and phone", () => {
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "admin", "admin.css"), "utf8");
  const settings = html.slice(html.indexOf('data-panel="settings"'), html.indexOf('data-panel="history"'));
  const targets = Array.from(settings.matchAll(/data-jump="([^"]+)"/g), match => match[1]);
  const cards = Array.from(settings.matchAll(/<(?:form|section)\b[^>]*\sid="([^"]+)"/g), match => match[1]);
  assert.deepEqual(cards, targets);
  assert.doesNotMatch(settings, /settings-column|更改入口信息和解锁密码|新世界设置|私人收藏设置/);
  assert.equal(settings.match(/data-collection-heading/g).length, 2);
  assert.equal(settings.match(/data-collection-save/g).length, 2);
  assert.match(settings, /数据备份<\/h2>.*进入提示/);
  assert.match(css, /\.admin-layout\s*\{[^}]*align-content:\s*start;/s);
  assert.match(css, /\.settings-grid\s*\{[^}]*grid-template-columns: repeat\(2,/);
  assert.match(css, /\.result-count\s*\{[^}]*white-space:\s*nowrap;/s);
  assert.match(css, /\.switch-control:not\(\[hidden\]\)\s*\{[^}]*white-space:\s*nowrap;/s);
  assert.match(css, /\.switch-control input\s*\{[^}]*width:\s*42px !important;[^}]*appearance:\s*none;/s);
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*?\.admin-panel\.settings-grid\s*\{[^}]*padding:\s*0;[^}]*border:\s*0;/s);
  assert.match(css, /\.dashboard-actions \.secondary-button\s*\{[^}]*color:\s*var\(--primary-strong\);[^}]*background:\s*color-mix\(in srgb, var\(--primary\) 14%, var\(--surface-solid\)\);/s);
  assert.match(css, /\.dashboard-actions\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/s);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*?\.dashboard-heading\s*\{[^}]*flex-direction:\s*column;[\s\S]*?\.dashboard-actions > \*\s*\{[^}]*min-width:\s*0;[^}]*min-height:\s*40px;[^}]*flex:\s*1 1 0;/s);
  assert.match(html, /<table class="data-table site-table">/);
  assert.match(css, /@media \(min-width: 681px\)[\s\S]*?\.site-table\s*\{[^}]*table-layout:\s*fixed;/s);
  assert.match(css, /@media \(min-width: 681px\)[\s\S]*?\.site-table th:nth-child\(n\+2\), \.site-table td:nth-child\(n\+2\)\s*\{[^}]*text-align:\s*center;/s);
  assert.match(css, /\.site-table td\[data-label="状态"\] \.table-badge \+ \.table-badge\s*\{[^}]*margin-left:\s*8px;/s);
  assert.match(css, /:root\s*\{[^}]*--radius-sm:\s*14px;[^}]*--radius-md:\s*18px;[^}]*--radius-lg:\s*22px;/s);
});

test("fifth-round admin UI exposes history restore, maintenance, batch, clicks and announcements", () => {
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "admin", "admin.css"), "utf8");
  const application = fs.readFileSync(path.join(root, "admin", "admin.js"), "utf8");
  [
    "data-batch-add", "data-batch-dialog", "data-site-maintenance-filter", "name=\"maintenanceStatus\"",
    "data-click-analytics-enabled", "data-click-top", "data-click-unvisited", "data-announcement-form",
    "data-announcement-preview", "data-version-list", "data-versions-refresh"
  ].forEach((token) => assert.ok(html.includes(token), token));
  assert.match(application, /function parseBatchInput\(/);
  assert.match(application, /api\("\/api\/admin\/sites\/batch"/);
  assert.match(application, /\[siteDialog, batchDialog, categoryDialog, confirmDialog\]\.some/);
  assert.match(application, /function saveAnnouncement\(/);
  assert.match(application, /api\("\/api\/admin\/announcement"/);
  assert.match(application, /function restoreVersion\(/);
  assert.match(application, /\/api\/admin\/versions\/\$\{version\.id\}\/restore/);
  assert.match(application, /\/api\/admin\/click-analytics/);
  assert.match(css, /\.version-item\s*\{[^}]*grid-template-columns:/s);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*?\.version-item\s*\{[^}]*grid-template-columns:/s);
  assert.match(css, /\.batch-preview-table\s*\{[^}]*min-width:\s*620px;/s);
  assert.match(css, /\.announcement-preview\s*\{[^}]*background:/s);
});

test("expired admin sessions preserve non-sensitive unsaved form drafts in the current tab", () => {
  const application = fs.readFileSync(path.join(root, "admin", "admin.js"), "utf8");
  assert.match(application, /const sessionDraftKey = "sakura-admin-session-draft-v2"/);
  assert.match(application, /function captureSessionDraft\(/);
  assert.match(application, /function restoreSessionDraft\(/);
  assert.match(application, /window\.sessionStorage\.setItem\(sessionDraftKey/);
  assert.match(application, /window\.sessionStorage\.removeItem\(sessionDraftKey/);
  assert.match(application, /function formDraftValues\(form, includePasswords = false\)[\s\S]*?\(!includePasswords && field\.type === "password"\)/);
  assert.match(application, /draft\.site = \{ editingId: state\.editingSiteId, values: formDraftValues\(siteForm\) \}/);
  assert.match(application, /response\.status === 401.*expireSession\(\)/);
  const capture = application.slice(application.indexOf("function captureSessionDraft"), application.indexOf("function readSessionDraft"));
  assert.doesNotMatch(capture, /batchForm|hiddenSettingsForms|draft\.hiddenCollections/);
  assert.match(capture, /!sensitiveEditor && siteForm\.elements\.location\.value === "public"/);
  assert.match(capture, /state\.categoryScope === "public"/);
  assert.match(application, /sessionStorage\.removeItem\("sakura-admin-session-draft-v1"\)/);
  assert.match(application, /await loadData\(\);\s*showApp\(\);\s*const restored = restoreSessionDraft\(\);/);
  assert.match(application, /function clearAdminSession\(\)[\s\S]*?dialog\[open\][\s\S]*?data: emptyData\(\)[\s\S]*?form\.reset\(\)/);
  assert.match(application, /epoch !== sessionEpoch/);
  assert.match(application, /categoriesFor\(scope\)\.some[\s\S]*所属分类不存在/);
});

test("admin API requests time out with clear network recovery messages", () => {
  const application = fs.readFileSync(path.join(root, "admin", "admin.js"), "utf8");
  assert.match(application, /const adminRequestTimeout = 18000/);
  assert.match(application, /const controller = new AbortController\(\);[\s\S]*window\.setTimeout\(\(\) => controller\.abort\(\), adminRequestTimeout\)/);
  assert.match(application, /fetch\(path, \{[\s\S]*signal: controller\.signal[\s\S]*\}\)/);
  assert.match(application, /error\?\.name === "AbortError"[\s\S]*后台响应超时，请检查网络后重试。[\s\S]*REQUEST_TIMEOUT/);
  assert.match(application, /error instanceof TypeError[\s\S]*无法连接后台，请检查网络后重试。[\s\S]*NETWORK_ERROR/);
  assert.match(application, /finally \{\s*window\.clearTimeout\(timeoutTimer\);\s*\}/);
  assert.match(application, /visibleInitializationErrors = new Set\(\["ADMIN_NOT_CONFIGURED", "REQUEST_TIMEOUT", "NETWORK_ERROR"\]\)/);
});

test("admin content writes carry a revision and import first downloads a current backup", () => {
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const application = fs.readFileSync(path.join(root, "admin", "admin.js"), "utf8");
  assert.match(application, /headers\["X-Sakura-Revision"\] = String\(state\.data\.revision\)/);
  assert.match(application, /confirmAction\("导入备份"[\s\S]*?await exportBackup\("导入前的当前数据已自动备份。"\)[\s\S]*?api\("\/api\/admin\/import"/);
  assert.match(application, /return false;[\s\S]*?async function importBackup/);
  assert.match(application, /function captureConflictDraft\(/);
  assert.match(application, /function restoreConflictDraft\(/);
  assert.match(application, /async function handleContentConflict\(/);
  assert.match(application, /最新内容已加载，当前输入仍保留/);
  assert.match(html, /暂时下架（保存为草稿）/);
  assert.match(html, /data-system-database/);
  assert.match(html, /data-system-maintenance/);
});

test("admin styles remain usable without color-mix or backdrop-filter", () => {
  const css = fs.readFileSync(path.join(root, "admin", "admin.css"), "utf8");
  const fallbackStart = css.indexOf("@supports not (color: color-mix(in srgb, #000 50%, #fff))");
  const fallback = css.slice(fallbackStart);

  assert.match(css, /html\s*\{[^}]*-webkit-text-size-adjust:\s*100%;[^}]*text-size-adjust:\s*100%;/s);
  assert.match(css, /:root\s*\{[^}]*--primary:\s*#007aff;[^}]*--primary-strong:\s*#0066cc;[^}]*--accent-foreground:\s*#003b73;/s);
  assert.match(css, /:root\s*\{[^}]*--bg:\s*#f7f8fa;/s);
  assert.match(css, /:root\[data-theme="dark"\]\s*\{[^}]*--bg:\s*#0d0f14;/s);
  assert.match(css, /\.color-theme-panel\s*\{[^}]*background:\s*var\(--popup-bg\);[^}]*backdrop-filter:\s*blur\(24px\) saturate\(120%\);/s);
  assert.doesNotMatch(css, /\.admin-atmosphere|radial-gradient\(circle at 12% 8%/);
  assert.match(css, /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)[\s\S]*?background:\s*var\(--surface-solid\);/);
  assert.notEqual(fallbackStart, -1);
  assert.match(fallback, /\.admin-header,[\s\S]*?\.color-theme-panel\s*\{[^}]*background:\s*var\(--surface-solid\);/s);
  assert.match(css, /\.primary-button, \.secondary-button, \.danger-button, \.table-action, \.icon-close\s*\{[^}]*border:\s*0;[^}]*box-shadow:\s*none;[^}]*transform:\s*none;/s);
  assert.match(fallback, /\.primary-button\s*\{[^}]*color:\s*var\(--primary-strong\);[^}]*background:\s*rgba\(var\(--primary-rgb\), \.14\);[^}]*box-shadow:\s*none;/s);
  const palettes = [...css.matchAll(/--primary: #(\w{6});[^}]*?--primary-rgb: ([\d, ]+);/g)];
  assert.equal(palettes.length, 20);
  for (const [, hex, rgb] of palettes) assert.equal(Buffer.from(hex, "hex").join(", "), rgb);
  assert.match(fallback, /\.login-form \.primary-button:hover \{ background: rgba\(var\(--primary-rgb\), \.28\)/);
  assert.match(css, /html\.has-open-dialog, body\.has-open-dialog \{ overflow: hidden/);
  assert.doesNotMatch(css, /\.primary-button\s*\{[^}]*linear-gradient|\.primary-button\s*\{[^}]*0 0 12px|(?:primary-button|secondary-button|danger-button|table-action):hover[^}]*translateY/s);
  assert.match(fallback, /\.analytics-trend-bar,[\s\S]*?\.analytics-breakdown-fill\s*\{[^}]*background:\s*var\(--primary\);/s);
  assert.match(fallback, /button:focus-visible,[\s\S]*?a:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--primary\);/s);
});

test("admin login card uses a compact neutral panel and flat theme controls", () => {
  const css = fs.readFileSync(path.join(root, "admin", "admin.css"), "utf8");
  const application = fs.readFileSync(path.join(root, "admin", "admin.js"), "utf8");
  assert.match(css, /\.login-card\s*\{[^}]*width:\s*min\(420px, 100%\);[^}]*padding:\s*30px;[^}]*background:\s*var\(--login-surface\);[^}]*box-shadow:\s*var\(--login-shadow\);/s);
  assert.match(css, /\.login-form \.primary-button\s*\{[^}]*border:\s*0;[^}]*background:\s*color-mix\(in srgb, var\(--primary\) 22%, var\(--login-surface\)\);[^}]*box-shadow:\s*none;[^}]*transform:\s*none;/s);
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*?\.login-page\s*\{[^}]*padding:\s*16px;[\s\S]*?\.login-card\s*\{[^}]*padding:\s*24px 20px;/s);
  const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
  const login = html.match(/<main class="login-page"[\s\S]*?<\/main>/)[0];
  assert.doesNotMatch(login, /隐藏收藏|数据备份/);
  assert.match(login, /id="login-password"[^>]*type="password"[^>]*autocomplete="current-password"/);
  assert.match(login, /type="button" data-password-toggle[^>]*aria-controls="login-password"/);
  assert.match(application, /setPasswordVisible\(false\);\s*passwordToggle.disabled = true/);
  assert.match(application, /if \(!logoutFailed\) showToast\("已安全退出后台。"\)/);
});

test("edits made during settings writes survive without reapplying submitted credentials", () => {
  const before = { name: "旧", enabled: true, passphrase: "a", passphraseConfirm: "a" };
  assert.deepEqual(adminCore.changedFields(before, before), {});
  assert.deepEqual(adminCore.changedFields(before, { ...before, name: "", enabled: false }), { name: "", enabled: false });
  assert.deepEqual(adminCore.changedFields(before, { ...before, passphrase: "b" }), { passphrase: "b", passphraseConfirm: "a" });
});

test("a delayed data refresh preserves late edits and ignores responses after logout", async () => {
  const source = fs.readFileSync(path.join(root, "admin/admin.js"), "utf8");
  const fn = source.slice(source.indexOf("async function loadData("), source.indexOf("  const navigation ="));
  const saved = { text: "submitted" }, other = { text: "" };
  let resolve;
  const context = {
    adminCore, sessionEpoch: 1, state: { data: { revision: 1 } },
    settingsForms: [saved, other], isFormDirty: form => Boolean(form.text),
    formDraftValues: form => ({ ...form }), applyFormDraft: Object.assign,
    api: () => new Promise(done => { resolve = done; }),
    contentLimits: () => ({}), siteForm: { elements: { copyText: {}, secondaryCopyText: {} } },
    document: { querySelector: () => null },
    renderAll() { saved.text = "submitted"; other.text = ""; },
    updateUnsavedIndicator() {}, renderNoticeFields() {}, renderAnnouncementPreview() {}
  };
  const load = require("node:vm").runInNewContext(fn + "\nloadData", context);
  const pending = load({ form: saved, values: { ...saved } });
  saved.text = "later";
  other.text = "new draft";
  resolve({ payload: { data: { revision: 2 } } });
  await pending;
  assert.equal(saved.text, "later");
  assert.equal(other.text, "new draft");
  const stale = load();
  context.sessionEpoch++;
  resolve({ payload: { data: { revision: 3 } } });
  await stale;
  assert.equal(context.state.data.revision, 2);
});

test("only login and dashboard have language pickers; editors start on a named heading", () => {
  const html = fs.readFileSync(path.join(root, "admin/index.html"), "utf8");
  assert.equal(html.match(/class="language-picker\b/g).length, 2);
  for (const kind of ["site", "batch", "category"]) {
    const editor = html.match(new RegExp("<dialog[^>]*data-" + kind + "-dialog\\b[\\s\\S]*?</dialog>"))[0];
    assert.doesNotMatch(editor, /language-picker/);
    assert.ok(editor.includes('aria-labelledby="' + kind + '-editor-title"'));
    assert.match(editor, /<h2 [^>]*tabindex="-1" autofocus/);
  }
});
