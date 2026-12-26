const SESSION_COOKIE = "sakura_admin_session";
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const LOGIN_MAX_ATTEMPTS = 5;
const HIDDEN_UNLOCK_MAX_ATTEMPTS = 5;
const MAX_JSON_BYTES = 256 * 1024;
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ICON_PATTERN = /^fa-[a-z0-9-]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SITE_STATUSES = new Set(["draft", "published"]);
const MAINTENANCE_STATUSES = new Set(["normal", "review", "unavailable"]);
const ANALYTICS_RANGES = new Set([1, 7, 30, 90]);
const ANALYTICS_RETENTION_DAYS = 90;
const CLICK_ANALYTICS_RETENTION_DAYS = 90;
const AUDIT_RETENTION_DAYS = 180;
const CONTENT_REVISION_HEADER = "X-Sakura-Revision";
const DATABASE_SCHEMA_VERSION = 15;
const MIB = 1024 * 1024;
const CARD_BYTE_LIMIT = 8 * MIB;
const BACKUP_BYTE_LIMIT = 10 * MIB;
const COPY_TEXT_LIMIT = 10000;
const MAX_SITE_COUNT = 500;
const MAX_CATEGORY_COUNT = 50;
const MAX_BATCH_SITE_COUNT = 50;
const CONTENT_VERSION_LIMIT = 20;
const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{16,96}$/;
const DEFAULT_PUBLIC_VISIT_LIMIT_PER_MINUTE = 240;
const DEFAULT_PUBLIC_CLICK_LIMIT_PER_MINUTE = 600;
const PRIVATE_TYPE_DISPLAY_DEFAULTS = Object.freeze([
  Object.freeze({ id: "all", name: "全部", icon: "fa-layer-group" }),
  Object.freeze({ id: "app", name: "已购应用", icon: "fa-mobile-alt" }),
  Object.freeze({ id: "website", name: "私人网站", icon: "fa-globe" }),
  Object.freeze({ id: "resource", name: "备用资源", icon: "fa-archive" }),
  Object.freeze({ id: "other", name: "未分类", icon: "fa-tags" })
]);
const encoder = new TextEncoder();

function apiHeaders(extra = {}) {
  return {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    ...extra
  };
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: apiHeaders(extraHeaders) });
}

function errorResponse(message, status = 400, code = "BAD_REQUEST") {
  return json({ ok: false, error: message, code }, status);
}

function noContent() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

function cleanText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

const HASH_ROUNDS = 100000;

async function hashEntry(secret, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(cleanText(secret)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", iterations: HASH_ROUNDS, salt }, key, 256);
  return ["pbkdf2-sha256", HASH_ROUNDS, bytesToBase64Url(salt), bytesToBase64Url(new Uint8Array(bits))].join("$");
}

async function matchesEntry(secret, stored) {
  const match = /^pbkdf2-sha256\$100000\$([\w-]{22})\$[\w-]{43}$/.exec(stored);
  return Boolean(match) && secureEqual(await hashEntry(secret, base64UrlToBytes(match[1])), stored);
}

// Legacy inputs are at most 64 characters. Never treat an encoded hash as a login.
async function credentialCollections(env) {
  const rows = await listHiddenCollections(env, { includePassphrase: true });
  const legacy = rows.filter(row => row.passphrase && row.passphrase.length <= 64);
  if (!legacy.length) return rows;
  const updates = await Promise.all(legacy.map(async row =>
    env.DB.prepare("UPDATE hidden_collections SET passphrase=? WHERE id=? AND passphrase=?")
      .bind(await hashEntry(row.passphrase), row.id, row.passphrase)));
  updates.push(env.DB.prepare("DELETE FROM settings WHERE key='hidden_passphrase'"));
  await env.DB.batch(updates);
  return listHiddenCollections(env, { includePassphrase: true });
}

async function usesInitialPassphrase(collection) {
  return matchesEntry(collection.id === "private-collection" ? "321" : "123", collection.passphrase);
}

// Check the destination credentials, never flags or passwords supplied by a backup.
async function requireCollectionPasswords(env, sites, { restoring = false } = {}) {
  const scopes = new Set(sites.filter(site => site.isHidden && (restoring || site.status === "published"))
    .map(site => site.hiddenCollectionId));
  if (!scopes.size) return;
  const collections = await credentialCollections(env);
  for (const id of scopes) {
    const collection = collections.find(item => item.id === id);
    if (!collection?.passphrase || await usesInitialPassphrase(collection)) {
      throw new ApiError("请先在「设置与备份」为「" + (collection?.name || id) + "」设置独立密码，再发布或恢复该板块的卡片。", 409, "COLLECTION_PASSWORD_REQUIRED");
    }
  }
}

function restoreCollection(env, collection) {
  return env.DB.prepare("INSERT INTO hidden_collections(id, name, icon, eyebrow, passphrase, welcome, enabled, sort_order, private_type_config_json) VALUES (?, ?, ?, ?, '', ?, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, icon=excluded.icon, eyebrow=excluded.eyebrow, welcome=excluded.welcome, enabled=CASE WHEN hidden_collections.passphrase<>'' THEN ? ELSE 0 END, sort_order=excluded.sort_order, private_type_config_json=excluded.private_type_config_json, updated_at=CURRENT_TIMESTAMP")
    .bind(collection.id, collection.name, collection.icon, collection.eyebrow, collection.welcome, collection.sortOrder, JSON.stringify(collectionTypes(collection)), collection.enabled ? 1 : 0);
}

function bytesToBase64Url(bytes) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function sha256Bytes(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(String(value))));
}

export async function sha256Hex(value) {
  const bytes = await sha256Bytes(value);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function secureEqual(left, right) {
  const [leftHash, rightHash] = await Promise.all([sha256Bytes(left), sha256Bytes(right)]);
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(leftHash, rightHash);
  }
  let difference = 0;
  for (let index = 0; index < leftHash.length; index += 1) difference |= leftHash[index] ^ rightHash[index];
  return difference === 0;
}

async function readJson(request, maximumBytes = MAX_JSON_BYTES) {
  const tooLarge = () => new ApiError(maximumBytes === BACKUP_BYTE_LIMIT
    ? `提交内容不能超过 ${maximumBytes / MIB} MiB。` : "提交内容过大。", 413, "PAYLOAD_TOO_LARGE");
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > maximumBytes) throw tooLarge();
  const text = await request.text();
  if (encoder.encode(text).byteLength > maximumBytes) throw tooLarge();
  try {
    return text ? JSON.parse(text) : {};
  } catch (_) {
    throw new ApiError("提交内容不是有效的 JSON。", 400, "INVALID_JSON");
  }
}

class ApiError extends Error {
  constructor(message, status = 400, code = "BAD_REQUEST") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function requireString(value, label, maximumLength) {
  const result = cleanText(value);
  if (!result) throw new ApiError(`请填写${label}。`);
  if (result.length > maximumLength) throw new ApiError(`${label}不能超过 ${maximumLength} 个字符。`);
  return result;
}

function optionalString(value, maximumLength) {
  const result = cleanText(value);
  if (!result) return null;
  if (result.length > maximumLength) throw new ApiError(`内容不能超过 ${maximumLength} 个字符。`);
  return result;
}

function validateId(value, label = "ID") {
  const id = requireString(value, label, 64).toLowerCase();
  if (!ID_PATTERN.test(id)) throw new ApiError(`${label}只能使用英文小写字母、数字和连字符。`);
  return id;
}

function validateUrl(value, label, optional = false) {
  const text = cleanText(value);
  if (!text && optional) return null;
  if (!text) throw new ApiError(`请填写${label}。`);
  if (text.length > 2048) throw new ApiError(`${label}过长。`);
  let parsed;
  try {
    parsed = new URL(text);
  } catch (_) {
    throw new ApiError(`${label}格式不正确。`);
  }
  if (!new Set(["http:", "https:"]).has(parsed.protocol)) throw new ApiError(`${label}必须以 http:// 或 https:// 开头。`);
  return text;
}

function validateDate(value, hidden) {
  const text = cleanText(value);
  if (hidden || !text) return null;
  const date = new Date(`${text}T00:00:00Z`);
  if (!DATE_PATTERN.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new ApiError("收录日期必须是有效的 YYYY-MM-DD 日期。");
  }
  return text;
}

function validateKeywords(value) {
  const source = Array.isArray(value) ? value : String(value ?? "").split(/[,，\n]/);
  const keywords = Array.from(new Set(source.map((item) => cleanText(item)).filter(Boolean)));
  if (keywords.length > 24) throw new ApiError("关键词最多填写 24 个。");
  if (keywords.some((keyword) => keyword.length > 40)) throw new ApiError("单个关键词不能超过 40 个字符。");
  return keywords;
}

function validateVisitPath(value) {
  const path = String(value ?? "").trim().split(/[?#]/, 1)[0];
  if (!path || path.length > 160 || !/^\/(?!\/)/.test(path) || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new ApiError("访问页面格式不正确。", 400, "INVALID_VISIT");
  }
  if (path === "/admin" || path.startsWith("/admin/") || path.startsWith("/api/")) {
    throw new ApiError("该页面不参与访问统计。", 400, "INVALID_VISIT");
  }
  return path;
}

function validateReferrerHost(value) {
  const text = cleanText(value).toLowerCase();
  if (!text) return null;
  if (text.length > 255) throw new ApiError("访问来源格式不正确。", 400, "INVALID_VISIT");
  try {
    const hostname = new URL(`https://${text}`).hostname.toLowerCase();
    if (!hostname || hostname.length > 255) throw new Error("invalid hostname");
    return hostname;
  } catch (_) {
    throw new ApiError("访问来源格式不正确。", 400, "INVALID_VISIT");
  }
}

export function validateVisitPayload(payload) {
  const visitorId = cleanText(payload?.visitorId);
  if (!VISITOR_ID_PATTERN.test(visitorId)) throw new ApiError("匿名访客编号格式不正确。", 400, "INVALID_VISIT");
  return {
    visitorId,
    path: validateVisitPath(payload?.path),
    referrerHost: validateReferrerHost(payload?.referrerHost)
  };
}

export function classifyClient(userAgent, mobileHint = "") {
  const agent = String(userAgent || "");
  const tablet = /iPad|Tablet|PlayBook|Silk|Kindle|Android(?!.*Mobile)/i.test(agent);
  const mobile = mobileHint === "?1" || /Mobi|iPhone|iPod|Android/i.test(agent);
  const deviceType = tablet ? "tablet" : mobile ? "mobile" : agent ? "desktop" : "other";

  let browser = "其他浏览器";
  if (/MicroMessenger/i.test(agent)) browser = "微信内置浏览器";
  else if (/EdgA|EdgiOS|Edg\//i.test(agent)) browser = "Microsoft Edge";
  else if (/OPR\/|Opera/i.test(agent)) browser = "Opera";
  else if (/SamsungBrowser/i.test(agent)) browser = "Samsung Internet";
  else if (/CriOS|Chrome\//i.test(agent)) browser = "Chrome";
  else if (/FxiOS|Firefox\//i.test(agent)) browser = "Firefox";
  else if (/Safari\//i.test(agent)) browser = "Safari";

  let operatingSystem = "其他系统";
  if (/iPad|iPhone|iPod/i.test(agent)) operatingSystem = "iOS / iPadOS";
  else if (/Android/i.test(agent)) operatingSystem = "Android";
  else if (/Windows NT/i.test(agent)) operatingSystem = "Windows";
  else if (/CrOS/i.test(agent)) operatingSystem = "ChromeOS";
  else if (/Mac OS X|Macintosh/i.test(agent)) operatingSystem = "macOS";
  else if (/Linux/i.test(agent)) operatingSystem = "Linux";

  return { deviceType, browser, operatingSystem };
}

function isLikelyBot(userAgent) {
  return !userAgent || /bot\b|crawler|spider|slurp|bingpreview|headlesschrome|lighthouse|pagespeed|facebookexternalhit|telegrambot|whatsapp/i.test(userAgent);
}

function geographyFromRequest(request) {
  const cf = request.cf || {};
  const country = cleanText(cf.country).toUpperCase();
  return {
    countryCode: /^[A-Z]{2}$/.test(country) ? country : null,
    region: optionalString(cf.region || cf.regionCode, 80),
    city: optionalString(cf.city, 80)
  };
}

async function recordVisit(request, env, visit) {
  const userAgent = request.headers.get("User-Agent") || "";
  if (isLikelyBot(userAgent)) return;
  const visitorHash = await sha256Hex(`sakura-anonymous-visitor|${visit.visitorId}`);
  const client = classifyClient(userAgent, request.headers.get("Sec-CH-UA-Mobile"));
  const geography = geographyFromRequest(request);
  const minuteBucket = new Date().toISOString().slice(0, 16);
  const configuredLimit = Number(env.PUBLIC_VISIT_LIMIT_PER_MINUTE);
  const visitLimit = Number.isInteger(configuredLimit) && configuredLimit >= 30 && configuredLimit <= 3000
    ? configuredLimit
    : DEFAULT_PUBLIC_VISIT_LIMIT_PER_MINUTE;
  await env.DB.prepare("INSERT OR IGNORE INTO visitor_events(visitor_hash, path, referrer_host, device_type, browser, operating_system, country_code, region, city, minute_bucket) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE COALESCE((SELECT value FROM settings WHERE key='analytics_enabled'), '1')='1' AND (SELECT COUNT(*) FROM visitor_events WHERE minute_bucket=?)<?")
    .bind(visitorHash, visit.path, visit.referrerHost, client.deviceType, client.browser, client.operatingSystem, geography.countryCode, geography.region, geography.city, minuteBucket, minuteBucket, visitLimit).run();
}

async function recordSiteClick(env, siteId) {
  const [site, enabled] = await Promise.all([
    env.DB.prepare("SELECT s.id FROM sites s JOIN categories c ON c.id=s.category_id WHERE s.id=? AND s.is_hidden=0 AND s.status='published' AND s.maintenance_status<>'unavailable' AND c.is_visible=1").bind(siteId).first(),
    env.DB.prepare("SELECT value FROM settings WHERE key='click_analytics_enabled'").first("value")
  ]);
  if (!site || enabled === "0") return;
  const now = new Date();
  const minuteBucket = now.toISOString().slice(0, 16);
  const beijingDay = new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const configuredLimit = Number(env.PUBLIC_CLICK_LIMIT_PER_MINUTE);
  const clickLimit = Number.isInteger(configuredLimit) && configuredLimit >= 60 && configuredLimit <= 3000
    ? configuredLimit
    : DEFAULT_PUBLIC_CLICK_LIMIT_PER_MINUTE;
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT OR REPLACE INTO site_click_guard(id, valid) VALUES (1, CASE WHEN COALESCE((SELECT clicks FROM site_click_minute WHERE minute_bucket=?), 0)<? THEN 1 ELSE 0 END)").bind(minuteBucket, clickLimit),
      env.DB.prepare("INSERT INTO site_click_minute(minute_bucket, clicks) VALUES (?, 1) ON CONFLICT(minute_bucket) DO UPDATE SET clicks=clicks+1").bind(minuteBucket),
      env.DB.prepare("INSERT INTO site_click_daily(site_id, day, clicks, updated_at) VALUES (?, ?, 1, CURRENT_TIMESTAMP) ON CONFLICT(site_id, day) DO UPDATE SET clicks=clicks+1, updated_at=CURRENT_TIMESTAMP").bind(siteId, beijingDay)
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/site_click_limit_must_match/i.test(message)) return;
    throw error;
  }
}

function sqliteTimestamp(value) {
  return new Date(value).toISOString().slice(0, 19).replace("T", " ");
}

export function analyticsStartTimestamp(days, now = Date.now()) {
  const shifted = new Date(now + 8 * 60 * 60 * 1000);
  const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - (days - 1)) - 8 * 60 * 60 * 1000;
  return sqliteTimestamp(start);
}

function analyticsRows(result) {
  return result?.results || [];
}

async function analyticsData(env, requestedDays) {
  const days = ANALYTICS_RANGES.has(Number(requestedDays)) ? Number(requestedDays) : 7;
  const start = analyticsStartTimestamp(days);
  const startDay = new Date(new Date(`${start.replace(" ", "T")}Z`).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const results = await env.DB.batch([
    env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('analytics_enabled', 'analytics_retention_days', 'click_analytics_enabled', 'click_analytics_retention_days')"),
    env.DB.prepare("SELECT COUNT(*) AS page_views, COUNT(DISTINCT visitor_hash) AS visitors, COUNT(DISTINCT path) AS pages, COUNT(DISTINCT CASE WHEN country_code IS NOT NULL THEN country_code END) AS countries FROM visitor_events WHERE occurred_at>=?").bind(start),
    env.DB.prepare("SELECT strftime('%Y-%m-%d', occurred_at, '+8 hours') AS day, COUNT(*) AS page_views, COUNT(DISTINCT visitor_hash) AS visitors FROM visitor_events WHERE occurred_at>=? GROUP BY day ORDER BY day").bind(start),
    env.DB.prepare("SELECT device_type AS label, COUNT(*) AS page_views FROM visitor_events WHERE occurred_at>=? GROUP BY device_type ORDER BY page_views DESC").bind(start),
    env.DB.prepare("SELECT browser AS label, COUNT(*) AS page_views FROM visitor_events WHERE occurred_at>=? GROUP BY browser ORDER BY page_views DESC LIMIT 8").bind(start),
    env.DB.prepare("SELECT operating_system AS label, COUNT(*) AS page_views FROM visitor_events WHERE occurred_at>=? GROUP BY operating_system ORDER BY page_views DESC LIMIT 8").bind(start),
    env.DB.prepare("SELECT path AS label, COUNT(*) AS page_views, COUNT(DISTINCT visitor_hash) AS visitors FROM visitor_events WHERE occurred_at>=? GROUP BY path ORDER BY page_views DESC LIMIT 12").bind(start),
    env.DB.prepare("SELECT COALESCE(referrer_host, '') AS label, COUNT(*) AS page_views FROM visitor_events WHERE occurred_at>=? GROUP BY referrer_host ORDER BY page_views DESC LIMIT 12").bind(start),
    env.DB.prepare("SELECT country_code, region, city, COUNT(*) AS page_views, COUNT(DISTINCT visitor_hash) AS visitors FROM visitor_events WHERE occurred_at>=? GROUP BY country_code, region, city ORDER BY page_views DESC LIMIT 50").bind(start),
    env.DB.prepare("SELECT id, path, referrer_host, device_type, browser, operating_system, country_code, region, city, occurred_at FROM visitor_events WHERE occurred_at>=? ORDER BY id DESC LIMIT 50").bind(start),
    env.DB.prepare("SELECT COALESCE(SUM(clicks), 0) AS clicks FROM site_click_daily WHERE day>=?").bind(startDay),
    env.DB.prepare("SELECT s.id AS site_id, s.name, COALESCE(SUM(c.clicks), 0) AS clicks FROM sites s LEFT JOIN site_click_daily c ON c.site_id=s.id AND c.day>=? WHERE s.is_hidden=0 AND s.status='published' GROUP BY s.id, s.name HAVING clicks>0 ORDER BY clicks DESC, s.name LIMIT 20").bind(startDay),
    env.DB.prepare("SELECT s.id AS site_id, s.name FROM sites s WHERE s.is_hidden=0 AND s.status='published' AND NOT EXISTS (SELECT 1 FROM site_click_daily c WHERE c.site_id=s.id AND c.day>=? AND c.clicks>0) ORDER BY s.sort_order, s.name LIMIT 20").bind(startDay)
  ]);
  const settings = Object.fromEntries(analyticsRows(results[0]).map((row) => [row.key, row.value]));
  return {
    days,
    enabled: settings.analytics_enabled !== "0",
    retentionDays: Number(settings.analytics_retention_days) || ANALYTICS_RETENTION_DAYS,
    summary: analyticsRows(results[1])[0] || { page_views: 0, visitors: 0, pages: 0, countries: 0 },
    daily: analyticsRows(results[2]),
    devices: analyticsRows(results[3]),
    browsers: analyticsRows(results[4]),
    operatingSystems: analyticsRows(results[5]),
    pages: analyticsRows(results[6]),
    sources: analyticsRows(results[7]),
    locations: analyticsRows(results[8]),
    recent: analyticsRows(results[9]),
    clickAnalytics: {
      enabled: settings.click_analytics_enabled !== "0",
      retentionDays: Number(settings.click_analytics_retention_days) || CLICK_ANALYTICS_RETENTION_DAYS,
      total: Number(analyticsRows(results[10])[0]?.clicks || 0),
      top: analyticsRows(results[11]),
      unvisited: analyticsRows(results[12])
    }
  };
}

async function deleteExpiredOperationalData(env) {
  const result = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('analytics_retention_days', 'audit_retention_days', 'click_analytics_retention_days', 'content_version_limit')").all();
  const settings = Object.fromEntries((result.results || []).map((row) => [row.key, row.value]));
  const configuredAnalytics = Number(settings.analytics_retention_days);
  const configuredAudit = Number(settings.audit_retention_days);
  const configuredClicks = Number(settings.click_analytics_retention_days);
  const configuredVersions = Number(settings.content_version_limit);
  const analyticsDays = Number.isInteger(configuredAnalytics) && configuredAnalytics >= 30 && configuredAnalytics <= 365
    ? configuredAnalytics
    : ANALYTICS_RETENTION_DAYS;
  const auditDays = Number.isInteger(configuredAudit) && configuredAudit >= 30 && configuredAudit <= 730
    ? configuredAudit
    : AUDIT_RETENTION_DAYS;
  const clickDays = Number.isInteger(configuredClicks) && configuredClicks >= 30 && configuredClicks <= 365
    ? configuredClicks
    : CLICK_ANALYTICS_RETENTION_DAYS;
  const versionLimit = Number.isInteger(configuredVersions) && configuredVersions >= 5 && configuredVersions <= 50
    ? configuredVersions
    : CONTENT_VERSION_LIMIT;
  const cleanupResults = await env.DB.batch([
    env.DB.prepare("DELETE FROM visitor_events WHERE occurred_at<?").bind(sqliteTimestamp(Date.now() - analyticsDays * 24 * 60 * 60 * 1000)),
    env.DB.prepare("DELETE FROM audit_logs WHERE created_at<?").bind(sqliteTimestamp(Date.now() - auditDays * 24 * 60 * 60 * 1000)),
    env.DB.prepare("DELETE FROM login_attempts WHERE window_started<?").bind(Math.floor(Date.now() / 1000) - LOGIN_WINDOW_SECONDS),
    env.DB.prepare("DELETE FROM site_click_daily WHERE day<?").bind(new Date(Date.now() + 8 * 60 * 60 * 1000 - clickDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)),
    env.DB.prepare("DELETE FROM site_click_minute WHERE minute_bucket<?").bind(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16)),
    env.DB.prepare("DELETE FROM content_versions WHERE id NOT IN (SELECT id FROM content_versions ORDER BY id DESC LIMIT ?)").bind(versionLimit)
  ]);
  const completedAt = new Date().toISOString();
  const summary = {
    visitorEvents: Number(cleanupResults[0]?.meta?.changes || 0),
    auditLogs: Number(cleanupResults[1]?.meta?.changes || 0),
    loginAttempts: Number(cleanupResults[2]?.meta?.changes || 0),
    siteClicks: Number(cleanupResults[3]?.meta?.changes || 0),
    clickMinutes: Number(cleanupResults[4]?.meta?.changes || 0),
    contentVersions: Number(cleanupResults[5]?.meta?.changes || 0)
  };
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings(key, value, updated_at) VALUES ('maintenance_last_run_at', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP").bind(completedAt),
    env.DB.prepare("INSERT INTO settings(key, value, updated_at) VALUES ('maintenance_last_result', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify(summary))
  ]);
  return { completedAt, ...summary };
}

export function validateCategoryPayload(payload) {
  const id = validateId(payload?.id, "分类 ID");
  const icon = requireString(payload?.icon, "分类图标", 64);
  if (!ICON_PATTERN.test(icon)) throw new ApiError("分类图标必须使用 fa-* 格式。");
  return {
    id,
    name: requireString(payload?.name, "分类名称", 30),
    icon,
    sortOrder: Number.isInteger(Number(payload?.sortOrder)) ? Number(payload.sortOrder) : 0,
    isVisible: payload?.isVisible !== false
  };
}

// Longer than the legacy 20-character label limit, so a label cannot forge metadata.
// Keep actual URLs in their indexed columns for existing duplicate checks.
const ACTION_TAG = "sakura:card-actions:v1:";
function copyValue(value, url) {
  if (value == null) return null;
  if (typeof value !== "string" || !value.trim() || value.length > COPY_TEXT_LIMIT || url) {
    throw new ApiError(`复制内容须为 1–${COPY_TEXT_LIMIT} 个字符，且不能同时填写链接。`);
  }
  return value;
}

export function validateSitePayload(payload, categoryIds = new Set(), hiddenCollectionIds = new Set(["new-world"]), { allowLegacyPrivateType = true } = {}) {
  const hidden = payload?.isHidden === true;
  if (payload?.isHidden != null && typeof payload.isHidden !== "boolean") throw new ApiError("卡片隐藏状态必须为布尔值。");
  if (!hidden && payload?.hiddenCollectionId != null) throw new ApiError("公开卡片不能指定隐藏板块。");
  const category = hidden ? null : validateId(payload?.category, "所属分类");
  if (!hidden && !categoryIds.has(category)) throw new ApiError("请选择有效的所属分类。");
  const hiddenCollectionId = hidden ? validateId(payload?.hiddenCollectionId || "new-world", "隐藏收藏 ID") : null;
  if (hidden && !hiddenCollectionIds.has(hiddenCollectionId)) throw new ApiError("请选择有效的隐藏收藏。");
  const definitions = hiddenCollectionIds instanceof Map ? hiddenCollectionIds.get(hiddenCollectionId) : null;
  const privateTypes = new Set(definitions || ["app", "website", "resource", "other"]);
  const hiddenCategoryId = hiddenCollectionId === "new-world" ? (payload.hiddenCategoryId ?? "resource") : null;
  if (hiddenCategoryId !== null && !(definitions || ["resource"]).includes(hiddenCategoryId)) throw new ApiError("请选择有效的资源分类。");
  if (hiddenCollectionId !== "new-world" && payload.hiddenCategoryId != null) throw new ApiError("资源分类与板块不匹配。");
  const privateType = hiddenCollectionId === "private-collection" ? (payload?.privateType || "other") : null;
  if (hiddenCollectionId === "private-collection" && !privateTypes.has(privateType)) throw new ApiError("请选择有效的私人类型。");
  if (hiddenCollectionId === "private-collection" && !allowLegacyPrivateType && !payload?.privateType) {
    throw new ApiError("新私人卡片必须选择所属分类。", 400, "LEGACY_PRIVATE_TYPE_NOT_ALLOWED");
  }
  if (hiddenCollectionId !== "private-collection" && payload?.privateType != null) throw new ApiError("只有私人收藏卡片可以设置私人类型。");
  const appStoreRegions = new Set(["cn", "us"]);
  const archivedRegion = hiddenCollectionId === "private-collection" && privateType !== "app" ? payload.archivedRegion ?? null : null;
  if (archivedRegion !== null && !appStoreRegions.has(archivedRegion)) throw new ApiError("原应用地区不正确。");
  const appStoreRegion = hiddenCollectionId === "private-collection" && privateType === "app" ? optionalString(payload?.appStoreRegion, 10) : null;
  if (appStoreRegion && !appStoreRegions.has(appStoreRegion)) throw new ApiError("App Store 地区只允许选择国区或美区。");
  if ((hiddenCollectionId !== "private-collection" || privateType !== "app") && payload?.appStoreRegion != null) throw new ApiError("只有私人收藏中的已购应用可以设置 App Store 地区。");
  const copyText = copyValue(payload?.copyText, payload?.url);
  const secondaryCopyText = copyValue(payload?.secondaryCopyText, payload?.secondaryUrl);
  const autoLabels = payload?.autoLabels;
  const singleLabel = optionalString(payload?.singleLabel, 20);
  const urlLabel = optionalString(payload?.urlLabel, 20);
  if (singleLabel && urlLabel) throw new ApiError("单按钮不能同时设置双按钮名称。");
  const secondaryUrl = validateUrl(payload?.secondaryUrl, "第二个按钮链接", true);
  const secondaryUrlLabel = optionalString(payload?.secondaryUrlLabel, 20);
  if (Boolean(secondaryUrl || secondaryCopyText) !== Boolean(secondaryUrlLabel)) {
    throw new ApiError("第二个按钮的名称和操作内容必须同时填写。");
  }
  if ((secondaryUrl || secondaryCopyText) && !urlLabel) throw new ApiError("双按钮卡片必须填写第一个按钮名称。");
  // Treat unmarked historical labels as literal, even if they match a default.
  if (autoLabels != null) {
    const sameKind = Boolean(copyText) === Boolean(secondaryCopyText);
    const primary = sameKind ? (copyText ? "复制一" : "入口一") : (copyText ? "点击复制" : "点击进入");
    const secondary = sameKind ? (secondaryCopyText ? "复制二" : "入口二") : (secondaryCopyText ? "点击复制" : "点击进入");
    if (!urlLabel || !["primary", "secondary", "both"].includes(autoLabels) ||
        (autoLabels !== "secondary" && urlLabel !== primary) ||
        (autoLabels !== "primary" && secondaryUrlLabel !== secondary)) {
      throw new ApiError("默认按钮名称与操作不匹配。");
    }
  }
  const url = copyText ? "" : validateUrl(payload?.url, "第一个按钮链接");
  if (secondaryUrl === url) throw new ApiError("两个按钮不能使用相同链接。");
  if (secondaryUrlLabel && secondaryUrlLabel === urlLabel) throw new ApiError("两个按钮不能使用相同名称。");
  const status = payload?.status ?? "published";
  if (!SITE_STATUSES.has(status)) throw new ApiError("发布状态不正确。");
  const maintenanceStatus = payload?.maintenanceStatus ?? "normal";
  if (!MAINTENANCE_STATUSES.has(maintenanceStatus)) throw new ApiError("维护状态不正确。");
  return {
    id: validateId(payload?.id, "卡片 ID"),
    name: requireString(payload?.name, "卡片名称", 60),
    description: requireString(payload?.description, "卡片描述", 100),
    category,
    isHidden: hidden,
    hiddenCollectionId,
    hiddenCategoryId,
    privateType,
    archivedRegion,
    appStoreRegion,
    url,
    urlLabel,
    ...(autoLabels ? { autoLabels } : {}),
    singleLabel,
    copyText,
    secondaryCopyText,
    secondaryUrl,
    secondaryUrlLabel,
    keywords: validateKeywords(payload?.keywords),
    addedAt: validateDate(payload?.addedAt, hidden),
    sortOrder: Number.isInteger(Number(payload?.sortOrder)) ? Number(payload.sortOrder) : 0,
    status,
    maintenanceStatus
  };
}

function siteScope(site) {
  return site.isHidden ? site.hiddenCollectionId || "new-world" : "public";
}

function siteCategory(site) {
  switch (siteScope(site)) {
    case "private-collection": return site.privateType;
    case "new-world": return site.hiddenCategoryId;
    case "public": return site.category;
    default: return null;
  }
}

function rowToSite(row) {
  let keywords = [];
  try { keywords = JSON.parse(row.keywords_json || "[]"); } catch (_) { keywords = []; }
  const site = {
    id: row.id,
    name: row.name,
    url: row.primary_url,
    description: row.description,
    keywords: Array.isArray(keywords) ? keywords : []
  };
  if (!row.is_hidden) site.category = row.category_id;
  else {
    site.hiddenCollectionId = row.hidden_collection_id || "new-world";
    if (site.hiddenCollectionId === "new-world") site.hiddenCategoryId = row.hidden_category_id || "resource";
    if (site.hiddenCollectionId === "private-collection") {
      site.privateType = row.hidden_category_id || row.private_type || "other";
      if (row.app_store_region) site[site.privateType === "app" ? "appStoreRegion" : "archivedRegion"] = row.app_store_region;
    }
  }
  if (row.primary_label?.startsWith(ACTION_TAG)) {
    const meta = JSON.parse(row.primary_label.slice(ACTION_TAG.length));
    for (const key of ["singleLabel", "urlLabel", "copyText", "secondaryCopyText", "secondaryUrlLabel", "autoLabels"]) {
      if (meta[key]) site[key] = meta[key];
    }
    if (site.copyText) delete site.url;
  } else if (row.primary_label) site.urlLabel = row.primary_label;
  if (row.secondary_url && row.secondary_label) {
    site.secondaryUrl = row.secondary_url;
    site.secondaryUrlLabel = row.secondary_label;
  }
  if (!row.is_hidden && row.added_at) site.addedAt = row.added_at;
  if (row.maintenance_status && row.maintenance_status !== "normal") site.maintenanceStatus = row.maintenance_status;
  return site;
}

async function listCategories(env, includeHidden = false) {
  const where = includeHidden ? "" : "WHERE is_visible = 1";
  const result = await env.DB.prepare(`SELECT id, name, icon, sort_order, is_visible FROM categories ${where} ORDER BY sort_order, rowid`).all();
  return (result.results || []).map((row) => ({
    id: row.id,
    name: row.name,
    icon: row.icon,
    sortOrder: row.sort_order,
    isVisible: Boolean(row.is_visible)
  }));
}

async function listSites(env, { admin = false, hidden = null, hiddenCollectionId = null } = {}) {
  const clauses = [];
  const values = [];
  if (!admin) clauses.push("s.status = 'published'");
  if (hidden !== null) {
    clauses.push("s.is_hidden = ?");
    values.push(hidden ? 1 : 0);
  }
  if (hiddenCollectionId !== null) {
    clauses.push("s.hidden_collection_id = ?");
    values.push(validateId(hiddenCollectionId, "隐藏收藏 ID"));
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const result = await env.DB.prepare(`SELECT s.* FROM sites s LEFT JOIN categories c ON c.id=s.category_id LEFT JOIN hidden_collections h ON h.id=s.hidden_collection_id ${where} ORDER BY s.is_hidden, COALESCE(c.sort_order, h.sort_order, 9999), s.sort_order, s.rowid`).bind(...values).all();
  return (result.results || []).map((row) => ({
    ...rowToSite(row),
    isHidden: Boolean(row.is_hidden),
    sortOrder: row.sort_order,
    status: row.status,
    maintenanceStatus: row.maintenance_status || "normal",
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
}

async function listHiddenCollections(env, { includePassphrase = false } = {}) {
  const result = await env.DB.prepare("SELECT id, name, icon, eyebrow, passphrase, welcome, enabled, sort_order, private_type_config_json, created_at, updated_at FROM hidden_collections ORDER BY sort_order, rowid").all();
  return (result.results || []).map((row) => {
    // Ignore the public plaintext seed from migrations 0002/0009. Never reset an existing hash.
    const seeded = row.id === "new-world" && row.passphrase === "开门";
    const collection = {
      id: row.id,
      name: row.name,
      icon: row.icon,
      eyebrow: row.eyebrow,
      welcome: row.welcome,
      enabled: !seeded && Boolean(row.enabled),
      sortOrder: Number(row.sort_order) || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
    collection[row.id === "private-collection" ? "privateTypes" : "resourceTypes"] = readTypes(row);
    if (includePassphrase) collection.passphrase = seeded ? "" : row.passphrase || "";
    return collection;
  });
}

function defaultPrivateTypeDisplays() {
  return PRIVATE_TYPE_DISPLAY_DEFAULTS.map((item) => ({ ...item }));
}

const publicAllDefault = { id: "all", name: "全部站点", icon: "fa-layer-group" };
const worldDefaults = [
  { id: "all", name: "全部", icon: "fa-layer-group" },
  { id: "resource", name: "资源", icon: "fa-folder-open" }
];

function publicAll(value = publicAllDefault) {
  const { name, icon } = validateCategoryPayload({ ...value, id: "all" });
  return { id: "all", name, icon };
}

function collectionTypes(collection) {
  return collection.id === "private-collection" ? collection.privateTypes : collection.resourceTypes;
}

function validateTypes(source, id) {
  const values = source ?? (id === "private-collection" ? defaultPrivateTypeDisplays() : worldDefaults);
  if (!Array.isArray(values) || values.length > MAX_CATEGORY_COUNT + 1 || values[0]?.id !== "all") {
    throw new ApiError(`分类列表必须以全部开头，最多包含 ${MAX_CATEGORY_COUNT} 个普通分类。`);
  }
  const types = values.map((item, index) => ({
    ...validateCategoryPayload(item), sortOrder: index, isVisible: !index || item.isVisible !== false
  }));
  if (new Set(types.map(item => item.id)).size !== types.length ||
      new Set(types.map(item => item.name.toLocaleLowerCase("zh-CN"))).size !== types.length) {
    throw new ApiError("同一板块不能使用重复名称或分类 ID。");
  }
  return types;
}

function readTypes(row) {
  const source = JSON.parse(row.private_type_config_json || "[]");
  return validateTypes(source.length ? source : undefined, row.id);
}

function validateHiddenCollectionPayload(payload, { allowEmptyPassphrase = false, fixedId = "" } = {}) {
  const id = validateId(fixedId || payload?.id, "隐藏收藏 ID");
  const icon = requireString(payload?.icon, "隐藏收藏图标", 64);
  if (!ICON_PATTERN.test(icon)) throw new ApiError("隐藏收藏图标必须使用 fa-* 格式。");
  const enabled = payload?.enabled === true;
  const passphrase = cleanText(payload?.passphrase);
  if (enabled && !passphrase && !allowEmptyPassphrase) throw new ApiError("启用隐藏收藏前请填写入口密码。");
  if (passphrase.length > 64) throw new ApiError("入口密码不能超过 64 个字符。");
  if (id !== "new-world" && payload?.resourceTypes != null) throw new ApiError("资源分类与板块不匹配。");
  const typeKey = id === "private-collection" ? "privateTypes" : "resourceTypes";
  if (id !== "private-collection" && payload?.privateTypes != null) {
    throw new ApiError("只有私人收藏可以设置私人分类栏。");
  }
  return {
    id,
    name: requireString(payload?.name, "隐藏收藏名称", 30),
    icon,
    eyebrow: requireString(payload?.eyebrow, "英文标题", 40).toUpperCase(),
    passphrase,
    welcome: requireString(payload?.welcome, "欢迎词", 80),
    [typeKey]: validateTypes(payload?.[typeKey], id),
    enabled,
    sortOrder: Number.isInteger(Number(payload?.sortOrder)) ? Number(payload.sortOrder) : 0
  };
}

function safeHiddenCollection(collection) {
  const { passphrase, hasPassphrase, usesDefaultPassphrase, createdAt, updatedAt, ...safe } = collection;
  return safe;
}

function publicHiddenCollection(collection) {
  const data = {
    id: collection.id,
    name: collection.name,
    icon: collection.icon,
    eyebrow: collection.eyebrow,
    welcome: collection.welcome
  };
  data[collection.id === "private-collection" ? "privateTypes" : "resourceTypes"] = collectionTypes(collection).filter(item => item.isVisible);
  return data;
}

async function readSettings(env) {
  const result = await env.DB.prepare("SELECT key, value FROM settings").all();
  return Object.fromEntries((result.results || []).map((row) => [row.key, row.value]));
}

function expectedContentRevision(request) {
  const value = request.headers.get(CONTENT_REVISION_HEADER);
  if (!/^\d+$/.test(value || "")) {
    throw new ApiError("后台版本已更新，请刷新页面后再保存。", 428, "CONTENT_REVISION_REQUIRED");
  }
  const revision = Number(value);
  if (!Number.isSafeInteger(revision)) throw new ApiError("内容版本号无效。", 400, "INVALID_CONTENT_REVISION");
  return revision;
}

function auditStatement(env, action, entityType, entityId, details = {}) {
  return env.DB.prepare("INSERT INTO audit_logs(action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?)")
    .bind(action, entityType, entityId, JSON.stringify(details));
}

function contentConflict() {
  return new ApiError("内容已在另一个标签页或设备中更新。当前修改仍保留，请重新打开后台数据后再保存。", 409, "CONTENT_CONFLICT");
}

const defaultEntryNotice = Object.freeze({
  enabled: true, title: "访问提示", text: "请确认是否继续访问此区域。",
  icon: "fa-info-circle", enter: "进入", exit: "退出"
});

// Check every locale, including ones the editor isn't currently using.
function sameLabel(a, b) {
  const key = value => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return key(a) === key(b);
}
function conflictingLabels(enter, exit) {
  return [["进入", "退出"], ["進入", "離開"], ["Enter", "Exit"]]
    .some(([yes, no]) => sameLabel(enter || yes, exit || no));
}

function validateEntryNotice(input, stored = false) {
  if (typeof input?.enabled !== "boolean") throw new ApiError("请指定进入提示开关。");
  const field = (key, limit, multiline = false) => {
    const value = input[key];
    if (typeof value !== "string" || value.length > limit || (!multiline && /[\r\n]/.test(value))) {
      throw new ApiError("进入提示格式不正确或超出字数限制。");
    }
    return value.trim();
  };
  const title = field("title", 30);
  const text = field("text", 1000, true);
  const icon = field("icon", 64);
  const enter = field("enter", 24);
  const exit = field("exit", 24);
  if (input.enabled && (!text || !title)) throw new ApiError("启用时请填写弹窗标题和提示内容。");
  if (!["none", "18+"].includes(icon) && !ICON_PATTERN.test(icon)) throw new ApiError("请选择有效的提示图标。");
  // Existing backups used only the literal Chinese defaults. The dialog resolves legacy collisions at display time.
  if (stored ? (enter || "进入") === (exit || "退出") : conflictingLabels(enter, exit)) {
    throw new ApiError("进入和退出按钮的文字不能相同。");
  }
  return { enabled: input.enabled, title, text, icon, enter, exit };
}

function entryNotice(settings) {
  return settings.entry_notice === undefined ? defaultEntryNotice : validateEntryNotice(JSON.parse(settings.entry_notice), true);
}

function noticeStatement(env, notice) {
  return env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES ('entry_notice',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify(notice));
}

async function saveNotice(request, env) {
  await requireAdmin(env, request, true);
  const notice = validateEntryNotice(await readJson(request, 16 * 1024));
  const revision = await runContentMutation(request, env, [
    noticeStatement(env, notice),
    auditStatement(env, "update", "entry-notice", "new-world", { enabled: notice.enabled })
  ], "更新进入提示");
  return json({ ok: true, revision });
}

function announcementForAdmin(settings) {
  return {
    text: settings.announcement_text || "",
    enabled: settings.announcement_enabled === "1",
    startsAt: settings.announcement_starts_at || "",
    endsAt: settings.announcement_ends_at || ""
  };
}

function validateAnnouncementPayload(payload) {
  const text = optionalString(payload?.text, 240) || "";
  const enabled = payload?.enabled === true;
  const parseTime = (value, label) => {
    const source = cleanText(value);
    if (!source) return "";
    const date = new Date(source);
    if (Number.isNaN(date.getTime())) throw new ApiError(`${label}格式不正确。`);
    return date.toISOString();
  };
  const startsAt = parseTime(payload?.startsAt, "公告开始时间");
  const endsAt = parseTime(payload?.endsAt, "公告结束时间");
  if (enabled && !text) throw new ApiError("启用公告前请填写公告内容。");
  if (startsAt && endsAt && new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
    throw new ApiError("公告结束时间必须晚于开始时间。");
  }
  return { text, enabled, startsAt, endsAt };
}

function activeAnnouncement(settings, now = Date.now()) {
  const announcement = announcementForAdmin(settings);
  if (!announcement.enabled || !announcement.text) return null;
  const startsAt = announcement.startsAt ? new Date(announcement.startsAt).getTime() : null;
  const endsAt = announcement.endsAt ? new Date(announcement.endsAt).getTime() : null;
  if ((startsAt !== null && (!Number.isFinite(startsAt) || now < startsAt))
    || (endsAt !== null && (!Number.isFinite(endsAt) || now >= endsAt))) return null;
  return { text: announcement.text };
}

async function contentSnapshot(env) {
  const [categories, sites, hiddenCollections, settings] = await Promise.all([
    listCategories(env, true),
    listSites(env, { admin: true }),
    listHiddenCollections(env),
    readSettings(env)
  ]);
  const revision = Number(settings.content_revision);
  return {
    revision,
    data: {
      version: 6,
      entryNotice: entryNotice(settings),
      allCategory: publicAll(JSON.parse(settings.public_all)),
      categories,
      sites: sites.map(({ createdAt, updatedAt, ...site }) => site),
      hiddenCollections: hiddenCollections.map(safeHiddenCollection),
      announcement: announcementForAdmin(settings)
    }
  };
}

// Group and ordering fields are bounded separately so moves never change the budget.
function cardBytes(sites) {
  return sites.reduce((total, site) => {
    const { createdAt, updatedAt, sortOrder, category, hiddenCategoryId, privateType, ...content } = site;
    return total + encoder.encode(JSON.stringify(content, (_, v) => v === null || v === "" ? undefined : v)).length;
  }, 0);
}

function chunksAvailable(env) {
  return env.DB.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='content_version_chunks'").first();
}

async function checkCapacity(env, sites) {
  const bytes = cardBytes(sites);
  if (bytes > CARD_BYTE_LIMIT) throw new ApiError(`卡片内容超过 ${CARD_BYTE_LIMIT / MIB} MiB，请精简复制文本后再试。`, 413, "CARD_CAPACITY");
  // Leave space for category metadata until the chunk table is installed.
  if (bytes > MIB && !await chunksAvailable(env)) {
    throw new ApiError("请先应用数据库迁移 0015。", 503, "DATABASE_MIGRATION_REQUIRED");
  }
}

async function versionStatements(env, revision, summary, data) {
  const raw = JSON.stringify(data);
  const bytes = encoder.encode(raw).length;
  const parts = [];
  if (bytes > 1500000) {
    // At most 3 UTF-8 bytes per UTF-16 unit. Never split a surrogate pair.
    for (let start = 0; start < raw.length;) {
      let end = Math.min(start + 450000, raw.length);
      const last = raw.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
      parts.push(raw.slice(start, end));
      start = end;
    }
  }
  const header = parts.length ? JSON.stringify({
    chunkCount: parts.length, bytes, checksum: await sha256Hex(raw), siteCount: data.sites.length, categoryCount: data.categories.length
  }) : raw;
  return [
    env.DB.prepare("INSERT INTO content_versions(revision, summary, snapshot_json) VALUES (?, ?, ?)")
      .bind(revision, requireString(summary, "版本说明", 120), header),
    ...parts.map((part, index) => env.DB.prepare("INSERT INTO content_version_chunks(revision, part, payload) VALUES (?, ?, ?)").bind(revision, index, part))
  ];
}

async function readVersion(env, row) {
  const damaged = () => new ApiError("历史版本内容已损坏，无法恢复。", 409, "INVALID_CONTENT_VERSION");
  let header;
  try { header = JSON.parse(row.snapshot_json); } catch { throw damaged(); }
  if (header?.chunkCount === undefined) return header;
  const { results } = await env.DB.prepare("SELECT part, payload FROM content_version_chunks WHERE revision=? ORDER BY part").bind(row.revision).all();
  if (results.length !== header.chunkCount || results.some((item, i) => item.part !== i)) throw damaged();
  const raw = results.map(item => item.payload).join("");
  if (encoder.encode(raw).length !== header.bytes || await sha256Hex(raw) !== header.checksum) throw damaged();
  try { return JSON.parse(raw); } catch { throw damaged(); }
}

async function runContentMutation(request, env, statements, summary = "内容更新", changes = []) {
  const expected = expectedContentRevision(request);
  const snapshot = await contentSnapshot(env);
  if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision !== expected) throw contentConflict();
  const guard = env.DB.prepare("INSERT OR REPLACE INTO content_revision_guard(id, valid) VALUES (1, COALESCE((SELECT CASE WHEN CAST(value AS INTEGER)=? THEN 1 ELSE 0 END FROM settings WHERE key='content_revision'), 0))")
    .bind(expected);
  if (changes.length) {
    const next = new Map(snapshot.data.sites.map(site => [site.id, site]));
    for (const site of changes) next.set(site.id, site);
    await checkCapacity(env, [...next.values()]);
  }
  const version = await versionStatements(env, expected, summary, snapshot.data);
  const trimVersions = env.DB.prepare(`DELETE FROM content_versions WHERE id NOT IN (SELECT id FROM content_versions ORDER BY id DESC LIMIT ${CONTENT_VERSION_LIMIT})`);
  const bump = env.DB.prepare("UPDATE settings SET value=CAST(value AS INTEGER)+1, updated_at=CURRENT_TIMESTAMP WHERE key='content_revision'");
  try {
    await env.DB.batch([guard, ...version, ...statements, bump, trimVersions]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such table: .*content_version_chunks/i.test(message)) throw new ApiError("请先应用数据库迁移 0015。", 503, "DATABASE_MIGRATION_REQUIRED");
    if (/content_revision_(?:must_match|guard)/i.test(message)) throw contentConflict();
    throw error;
  }
  return expected + 1;
}

// Strip internal fields only after all scope and visibility checks.
function publicSite({ isHidden, hiddenCollectionId, sortOrder, status, createdAt, updatedAt, archivedRegion, ...site }) {
  return site;
}

async function publicData(env) {
  const [categories, sites, settings] = await Promise.all([
    listCategories(env),
    listSites(env, { hidden: false }),
    readSettings(env)
  ]);
  const visibleIds = new Set(categories.map((category) => category.id));
  const usedIds = new Set(sites.map(site => site.category));
  return {
    allCategory: publicAll(JSON.parse(settings.public_all)),
    categories: categories.filter(c => usedIds.has(c.id)).map(({ sortOrder, isVisible, ...category }) => category),
    sites: sites.filter(site => visibleIds.has(siteCategory(site))).map(publicSite),
    announcement: activeAnnouncement(settings),
    source: "database"
  };
}

async function insertAudit(env, action, entityType, entityId, details = {}) {
  await auditStatement(env, action, entityType, entityId, details).run();
}

async function ensureSiteUnique(env, site, excludedId = "") {
  const urls = [site.url, site.secondaryUrl].filter(Boolean);
  const placeholders = urls.map(() => "?").join(", ");
  const urlClause = urls.length
    ? `(primary_url IN (${placeholders}) OR secondary_url IN (${placeholders}))`
    : "0";
  const row = await env.DB.prepare(`SELECT id, name FROM sites WHERE id<>? AND (id=? OR lower(name)=lower(?) OR ${urlClause}) LIMIT 1`)
    .bind(excludedId, site.id, site.name, ...urls, ...urls).first();
  if (row) throw new ApiError(`名称或链接与现有卡片“${row.name}”重复。`, 409, "DUPLICATE_SITE");
}

async function ensureCategoryUnique(env, category, excludedId = "") {
  checkPublicAll(publicAll(JSON.parse((await readSettings(env)).public_all)), [category]);
  const row = (await listCategories(env, true)).find(item => item.id !== excludedId &&
    (item.id === category.id || item.name.toLowerCase() === category.name.toLowerCase()));
  if (row) throw new ApiError(`已经存在同名分类“${row.name}”。`, 409, "DUPLICATE_CATEGORY");
}

function categoryIndex(collections) {
  return new Map(collections.map(item => [item.id, collectionTypes(item).slice(1).map(type => type.id)]));
}

// The legacy column accepts only four values. The new column owns membership.
function legacyType(id) {
  return !id || ["app", "website", "resource"].includes(id) ? id : "other";
}

function siteStatement(env, site, update = false, originalId = site.id) {
  const { singleLabel, urlLabel, copyText, secondaryCopyText, secondaryUrlLabel } = site;
  const label = site.autoLabels || singleLabel || copyText || secondaryCopyText
    ? ACTION_TAG + JSON.stringify({ autoLabels: site.autoLabels, singleLabel, urlLabel, copyText, secondaryCopyText, secondaryUrlLabel })
    : urlLabel;
  const values = [
    site.name, site.description, site.category, site.isHidden ? 1 : 0, site.hiddenCollectionId, site.isHidden ? siteCategory(site) : null, site.archivedRegion ? "app" : legacyType(site.privateType), site.appStoreRegion || site.archivedRegion, site.url, label,
    site.secondaryUrl, site.secondaryUrl ? site.secondaryUrlLabel : null, JSON.stringify(site.keywords), site.addedAt,
    site.sortOrder, site.status, site.maintenanceStatus
  ];
  if (update) {
    return env.DB.prepare("UPDATE sites SET name=?, description=?, category_id=?, is_hidden=?, hidden_collection_id=?, hidden_category_id=?, private_type=?, app_store_region=?, primary_url=?, primary_label=?, secondary_url=?, secondary_label=?, keywords_json=?, added_at=?, sort_order=?, status=?, maintenance_status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(...values, originalId);
  }
  return env.DB.prepare("INSERT INTO sites(id, name, description, category_id, is_hidden, hidden_collection_id, hidden_category_id, private_type, app_store_region, primary_url, primary_label, secondary_url, secondary_label, keywords_json, added_at, sort_order, status, maintenance_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(site.id, ...values);
}

function parseCookies(request) {
  return Object.fromEntries(String(request.headers.get("Cookie") || "").split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const index = part.indexOf("=");
    return index < 0 ? [part, ""] : [part.slice(0, index), part.slice(index + 1)];
  }));
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

async function createSessionToken(env, username) {
  const csrfBytes = new Uint8Array(24);
  crypto.getRandomValues(csrfBytes);
  const payload = bytesToBase64Url(encoder.encode(JSON.stringify({
    username,
    csrf: bytesToBase64Url(csrfBytes),
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_SECONDS
  })));
  const signature = bytesToBase64Url(await hmac(env.ADMIN_SESSION_SECRET, payload));
  return `${payload}.${signature}`;
}

async function verifySession(env, request) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token || !env.ADMIN_SESSION_SECRET) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  const expected = bytesToBase64Url(await hmac(env.ADMIN_SESSION_SECRET, payload));
  if (!(await secureEqual(signature, expected))) return null;
  try {
    const decoded = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload)));
    if (!decoded.username || !decoded.csrf || Number(decoded.expiresAt) <= Date.now() / 1000) return null;
    return decoded;
  } catch (_) {
    return null;
  }
}

function cookieHeader(request, token, maximumAge = SESSION_SECONDS) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maximumAge}${secure}`;
}

function requireSameOrigin(request, required = false) {
  const origin = request.headers.get("Origin");
  if (required && !origin) throw new ApiError("请求来源无效。", 403, "INVALID_ORIGIN");
  if (origin && origin !== new URL(request.url).origin) throw new ApiError("请求来源无效。", 403, "INVALID_ORIGIN");
}

async function requireAdmin(env, request, requireCsrf = false) {
  const session = await verifySession(env, request);
  if (!session) throw new ApiError("请先登录管理后台。", 401, "UNAUTHORIZED");
  if (requireCsrf) {
    requireSameOrigin(request);
    if (!(await secureEqual(request.headers.get("X-Sakura-CSRF") || "", session.csrf))) {
      throw new ApiError("页面验证已失效，请刷新后重试。", 403, "INVALID_CSRF");
    }
  }
  return session;
}

async function loginKey(request) {
  const address = request.headers.get("CF-Connecting-IP") || "local";
  return sha256Hex(`sakura-admin-login|${address}`);
}

// Reserve before hashing so parallel requests cannot bypass the limit.
async function reserveUnlock(env, key) {
  const now = Math.floor(Date.now() / 1000);
  const result = await env.DB.prepare(`INSERT INTO login_attempts(key, attempts, window_started) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET
      attempts=CASE WHEN window_started<=? THEN 1 ELSE attempts+1 END,
      window_started=CASE WHEN window_started<=? THEN excluded.window_started ELSE window_started END
    WHERE window_started<=? OR attempts<?`)
    .bind(key, now, now - LOGIN_WINDOW_SECONDS, now - LOGIN_WINDOW_SECONDS, now - LOGIN_WINDOW_SECONDS, HIDDEN_UNLOCK_MAX_ATTEMPTS).run();
  return result.meta.changes > 0;
}

async function checkLoginLimit(env, key, maximumAttempts = LOGIN_MAX_ATTEMPTS) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT attempts, window_started FROM login_attempts WHERE key=?").bind(key).first();
  return Boolean(row && now - Number(row.window_started) < LOGIN_WINDOW_SECONDS && Number(row.attempts) >= maximumAttempts);
}

async function recordLoginFailure(env, key) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("INSERT INTO login_attempts(key, attempts, window_started) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN ?-window_started>=? THEN 1 ELSE attempts+1 END, window_started=CASE WHEN ?-window_started>=? THEN ? ELSE window_started END")
    .bind(key, now, now, LOGIN_WINDOW_SECONDS, now, LOGIN_WINDOW_SECONDS, now).run();
}

function sessionInfo(session) {
  return { ok: true, user: session.username, csrf: session.csrf,
    remainingMs: Math.max(0, session.expiresAt * 1000 - Date.now()) };
}

async function handleLogin(request, env) {
  requireSameOrigin(request);
  if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD || !env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD.length < 12 || env.ADMIN_SESSION_SECRET.length < 32) {
    return errorResponse("后台密钥尚未配置，请先在 Cloudflare 中设置。", 503, "ADMIN_NOT_CONFIGURED");
  }
  const payload = await readJson(request, 4096);
  const username = cleanText(payload.username);
  const password = String(payload.password || "");
  const key = await loginKey(request);
  if (await checkLoginLimit(env, key)) return errorResponse("尝试次数过多，请 15 分钟后再试。", 429, "TOO_MANY_ATTEMPTS");
  const [validUsername, validPassword] = await Promise.all([
    secureEqual(username, env.ADMIN_USERNAME),
    secureEqual(password, env.ADMIN_PASSWORD)
  ]);
  if (!validUsername || !validPassword) {
    await recordLoginFailure(env, key);
    return errorResponse("账号或密码不正确。", 401, "INVALID_CREDENTIALS");
  }
  await env.DB.prepare("DELETE FROM login_attempts WHERE key=?").bind(key).run();
  const token = await createSessionToken(env, env.ADMIN_USERNAME);
  const session = await verifySession(env, new Request(request.url, { headers: { Cookie: `${SESSION_COOKIE}=${token}` } }));
  return json(sessionInfo(session), 200, { "Set-Cookie": cookieHeader(request, token) });
}

async function adminData(env) {
  const [categories, sites, hiddenCollections, settings, chunksReady, auditResult] = await Promise.all([
    listCategories(env, true),
    listSites(env, { admin: true }),
    credentialCollections(env),
    readSettings(env),
    chunksAvailable(env),
    env.DB.prepare("SELECT id, action, entity_type, entity_id, details_json, created_at FROM audit_logs ORDER BY id DESC LIMIT 100").all()
  ]);
  const revision = Number(settings.content_revision);
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new ApiError("数据库维护尚未完成，请先应用最新 migration。", 503, "DATABASE_MIGRATION_REQUIRED");
  }
  let maintenanceResult = null;
  try {
    const parsed = JSON.parse(settings.maintenance_last_result || "null");
    if (parsed && typeof parsed === "object") {
      maintenanceResult = {
        visitorEvents: Number(parsed.visitorEvents) || 0,
        auditLogs: Number(parsed.auditLogs) || 0,
        loginAttempts: Number(parsed.loginAttempts) || 0,
        siteClicks: Number(parsed.siteClicks) || 0,
        clickMinutes: Number(parsed.clickMinutes) || 0,
        contentVersions: Number(parsed.contentVersions) || 0
      };
    }
  } catch (_) {
    maintenanceResult = null;
  }
  const configuredAnalyticsRetention = Number(settings.analytics_retention_days);
  const configuredAuditRetention = Number(settings.audit_retention_days);
  return {
    categories,
    allCategory: publicAll(JSON.parse(settings.public_all)),
    sites,
    hiddenCollections: await Promise.all(hiddenCollections.map(async ({ passphrase, ...item }) => ({
      ...item,
      hasPassphrase: Boolean(passphrase),
      usesDefaultPassphrase: await usesInitialPassphrase({ id: item.id, passphrase })
    }))),
    entryNotice: entryNotice(settings),
    entryNoticeDefaults: defaultEntryNotice,
    announcement: announcementForAdmin(settings),
    revision,
    systemStatus: {
      schemaVersion: chunksReady ? DATABASE_SCHEMA_VERSION : 14,
      cardBytes: cardBytes(sites),
      cardByteLimit: CARD_BYTE_LIMIT,
      backupByteLimit: BACKUP_BYTE_LIMIT,
      contentRevision: revision,
      siteCount: sites.length,
      siteLimit: MAX_SITE_COUNT,
      batchSiteLimit: MAX_BATCH_SITE_COUNT,
      copyTextLimit: COPY_TEXT_LIMIT,
      categoryCount: categories.length,
      categoryLimit: MAX_CATEGORY_COUNT,
      analyticsRetentionDays: Number.isInteger(configuredAnalyticsRetention) ? configuredAnalyticsRetention : ANALYTICS_RETENTION_DAYS,
      clickAnalyticsRetentionDays: Number(settings.click_analytics_retention_days) || CLICK_ANALYTICS_RETENTION_DAYS,
      auditRetentionDays: Number.isInteger(configuredAuditRetention) ? configuredAuditRetention : AUDIT_RETENTION_DAYS,
      lastMaintenanceAt: settings.maintenance_last_run_at || null,
      lastMaintenanceResult: maintenanceResult
    },
    auditLogs: (auditResult.results || []).map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      details: (() => { try { return JSON.parse(row.details_json); } catch (_) { return {}; } })(),
      createdAt: row.created_at
    }))
  };
}

async function handleSiteMutation(request, env, pathname) {
  await requireAdmin(env, request, true);
  const match = pathname.match(/^\/api\/admin\/sites(?:\/([a-z0-9-]+))?$/);
  const routeId = match?.[1] || null;
  if (request.method === "POST" && !routeId) {
    const payload = await readJson(request);
    const count = Number(await env.DB.prepare("SELECT COUNT(*) AS count FROM sites").first("count"));
    if (count >= MAX_SITE_COUNT) throw new ApiError(`卡片数量已达到 ${MAX_SITE_COUNT} 张上限。`, 409, "SITE_LIMIT_REACHED");
    const [categories, hiddenCollections] = await Promise.all([listCategories(env, true), listHiddenCollections(env)]);
    const categoryIds = new Set(categories.map((category) => category.id));
    const hiddenCollectionIds = categoryIndex(hiddenCollections);
    const site = validateSitePayload(payload, categoryIds, hiddenCollectionIds, { allowLegacyPrivateType: false });
    await requireCollectionPasswords(env, [site]);
    await ensureSiteUnique(env, site);
    const revision = await runContentMutation(request, env, [
      siteStatement(env, site),
      auditStatement(env, "create", "site", site.id, { name: site.name })
    ], `添加卡片：${site.name}`, [site]);
    return json({ ok: true, site, revision }, 201);
  }
  if (request.method === "PUT" && routeId) {
    const existing = await env.DB.prepare("SELECT id FROM sites WHERE id=?").bind(routeId).first();
    if (!existing) throw new ApiError("没有找到这张卡片。", 404, "NOT_FOUND");
    const payload = { ...(await readJson(request)), id: routeId };
    const [categories, hiddenCollections] = await Promise.all([listCategories(env, true), listHiddenCollections(env)]);
    const categoryIds = new Set(categories.map((category) => category.id));
    const hiddenCollectionIds = categoryIndex(hiddenCollections);
    const site = validateSitePayload(payload, categoryIds, hiddenCollectionIds, { allowLegacyPrivateType: false });
    await requireCollectionPasswords(env, [site]);
    await ensureSiteUnique(env, site, routeId);
    const revision = await runContentMutation(request, env, [
      siteStatement(env, site, true, routeId),
      auditStatement(env, "update", "site", routeId, { name: site.name })
    ], `更新卡片：${site.name}`, [site]);
    return json({ ok: true, site, revision });
  }
  if (request.method === "DELETE" && routeId) {
    const existing = await env.DB.prepare("SELECT name FROM sites WHERE id=?").bind(routeId).first();
    if (!existing) throw new ApiError("没有找到这张卡片。", 404, "NOT_FOUND");
    const revision = await runContentMutation(request, env, [
      env.DB.prepare("DELETE FROM sites WHERE id=?").bind(routeId),
      auditStatement(env, "delete", "site", routeId, { name: existing.name })
    ], `删除卡片：${existing.name}`);
    return json({ ok: true, revision });
  }
  return errorResponse("不支持的卡片操作。", 405, "METHOD_NOT_ALLOWED");
}

async function handleBatchSiteCreate(request, env) {
  await requireAdmin(env, request, true);
  if (request.method !== "POST") return errorResponse("批量添加只支持 POST 请求。", 405, "METHOD_NOT_ALLOWED");
  const payload = await readJson(request, BACKUP_BYTE_LIMIT);
  if (!Array.isArray(payload?.sites) || !payload.sites.length) throw new ApiError("请至少提供一张卡片。", 400, "INVALID_BATCH");
  if (payload.sites.length > MAX_BATCH_SITE_COUNT) throw new ApiError(`每次最多批量添加 ${MAX_BATCH_SITE_COUNT} 张卡片。`, 400, "BATCH_LIMIT_REACHED");
  const [categories, hiddenCollections, existingSites] = await Promise.all([
    listCategories(env, true),
    listHiddenCollections(env),
    listSites(env, { admin: true })
  ]);
  if (existingSites.length + payload.sites.length > MAX_SITE_COUNT) {
    throw new ApiError(`添加后会超过 ${MAX_SITE_COUNT} 张卡片上限。`, 409, "SITE_LIMIT_REACHED");
  }
  const categoryIds = new Set(categories.map((category) => category.id));
  const hiddenCollectionIds = categoryIndex(hiddenCollections);
  const usedIds = new Set(existingSites.map((site) => site.id));
  const usedNames = new Set(existingSites.map((site) => site.name.toLocaleLowerCase("zh-CN")));
  const usedUrls = new Set(existingSites.flatMap((site) => [site.url, site.secondaryUrl].filter(Boolean)));
  const sites = payload.sites.map((item, index) => {
    let site;
    try {
      site = validateSitePayload({ ...item, sortOrder: Number.isInteger(Number(item?.sortOrder)) ? Number(item.sortOrder) : 9999 + index }, categoryIds, hiddenCollectionIds, { allowLegacyPrivateType: false });
    } catch (error) {
      if (error instanceof ApiError) throw new ApiError(`第 ${index + 1} 条：${error.message}`, error.status, error.code);
      throw error;
    }
    const nameKey = site.name.toLocaleLowerCase("zh-CN");
    if (usedIds.has(site.id)) throw new ApiError(`第 ${index + 1} 条：卡片 ID“${site.id}”已存在。`, 409, "DUPLICATE_SITE");
    if (usedNames.has(nameKey)) throw new ApiError(`第 ${index + 1} 条：卡片名称“${site.name}”已存在。`, 409, "DUPLICATE_SITE");
    const duplicateUrl = [site.url, site.secondaryUrl].filter(Boolean).find((url) => usedUrls.has(url));
    if (duplicateUrl) throw new ApiError(`第 ${index + 1} 条：链接“${duplicateUrl}”已存在。`, 409, "DUPLICATE_SITE");
    usedIds.add(site.id);
    usedNames.add(nameKey);
    [site.url, site.secondaryUrl].filter(Boolean).forEach((url) => usedUrls.add(url));
    return site;
  });
  await requireCollectionPasswords(env, sites);
  const revision = await runContentMutation(request, env, [
    ...sites.map((site) => siteStatement(env, site)),
    auditStatement(env, "batch-create", "site", "multiple", { count: sites.length, ids: sites.map((site) => site.id) })
  ], `批量添加 ${sites.length} 张卡片`, sites);
  return json({ ok: true, created: sites.length, sites, revision }, 201);
}

function checkCategoryCapacity(count) {
  if (count >= MAX_CATEGORY_COUNT) throw new ApiError(`每个板块最多包含 ${MAX_CATEGORY_COUNT} 个普通分类。`, 409, "CATEGORY_LIMIT_REACHED");
}

async function handleCategoryMutation(request, env, pathname) {
  await requireAdmin(env, request, true);
  const match = pathname.match(/^\/api\/admin\/categories(?:\/([a-z0-9-]+))?$/);
  const routeId = match?.[1] || null;
  if (request.method === "POST" && !routeId) {
    const category = validateCategoryPayload(await readJson(request));
    if (category.id === "ppt") throw new ApiError("此分类 ID 已保留。");
    const count = Number(await env.DB.prepare("SELECT COUNT(*) AS count FROM categories").first("count"));
    checkCategoryCapacity(count);
    await ensureCategoryUnique(env, category);
    const revision = await runContentMutation(request, env, [
      env.DB.prepare("INSERT INTO categories(id, name, icon, sort_order, is_visible) VALUES (?, ?, ?, ?, ?)")
        .bind(category.id, category.name, category.icon, category.sortOrder, category.isVisible ? 1 : 0),
      auditStatement(env, "create", "category", category.id, { name: category.name })
    ], `添加分类：${category.name}`);
    return json({ ok: true, category, revision }, 201);
  }
  if (request.method === "PUT" && routeId) {
    const existing = await env.DB.prepare("SELECT id FROM categories WHERE id=?").bind(routeId).first();
    if (!existing) throw new ApiError("没有找到这个分类。", 404, "NOT_FOUND");
    const category = validateCategoryPayload({ ...(await readJson(request)), id: routeId });
    await ensureCategoryUnique(env, category, routeId);
    const revision = await runContentMutation(request, env, [
      env.DB.prepare("UPDATE categories SET name=?, icon=?, sort_order=?, is_visible=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(category.name, category.icon, category.sortOrder, category.isVisible ? 1 : 0, routeId),
      auditStatement(env, "update", "category", routeId, { name: category.name })
    ], `更新分类：${category.name}`);
    return json({ ok: true, category, revision });
  }
  if (request.method === "DELETE" && routeId) {
    if (routeId === "all") throw new ApiError("不能删除全部入口。");
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM sites WHERE category_id=?").bind(routeId).first("count");
    if (Number(count) > 0) throw new ApiError("该分类中仍有卡片，请先移动或删除这些卡片。", 409, "CATEGORY_NOT_EMPTY");
    const existing = await env.DB.prepare("SELECT id FROM categories WHERE id=?").bind(routeId).first();
    if (!existing) throw new ApiError("没有找到这个分类。", 404, "NOT_FOUND");
    const revision = await runContentMutation(request, env, [
      env.DB.prepare("DELETE FROM categories WHERE id=?").bind(routeId),
      auditStatement(env, "delete", "category", routeId)
    ], `删除分类：${routeId}`);
    return json({ ok: true, revision });
  }
  return errorResponse("不支持的分类操作。", 405, "METHOD_NOT_ALLOWED");
}

function checkPublicAll(all, categories) {
  if (categories.some(c => c.id === "all" || c.name.toLowerCase() === all.name.toLowerCase())) {
    throw new ApiError("分类不能与全部入口重名或使用保留 ID。");
  }
}

function publicAllStatement(env, all, categories) {
  checkPublicAll(all, categories);
  return env.DB.prepare("UPDATE settings SET value=?, updated_at=CURRENT_TIMESTAMP WHERE key='public_all'").bind(JSON.stringify(all));
}

async function handleScopedCategory(request, env, scope, id) {
  await requireAdmin(env, request, true);
  const method = request.method;
  const body = method === "DELETE" ? {} : await readJson(request, 16384);
  const statements = [];
  let action = "update";
  if (scope === "public") {
    if (id !== "all" || method !== "PUT") throw new ApiError("只能修改全部入口。");
    statements.push(publicAllStatement(env, publicAll(body), await listCategories(env, true)));
  } else {
    const collection = (await listHiddenCollections(env)).find(item => item.id === scope);
    if (!collection) throw new ApiError("板块不存在。", 404);
    const types = collectionTypes(collection);
    const index = types.findIndex(item => item.id === id);
    if (id && index < 0) throw new ApiError("分类不存在。", 404, "NOT_FOUND");
    if (method === "POST" && !id) {
      checkCategoryCapacity(types.length - 1);
      action = "create";
      id = validateId(body?.id);
      types.push(body);
    } else if (method === "PATCH" && !id) {
      action = "reorder";
      const ids = body?.ids;
      const byId = new Map(types.slice(1).map(item => [item.id, item]));
      if (!Array.isArray(ids) || ids.length !== byId.size || new Set(ids).size !== ids.length || ids.some(key => !byId.has(key))) {
        throw new ApiError("请提交当前板块的完整分类顺序。");
      }
      types.splice(1, ids.length, ...ids.map(key => byId.get(key)));
    } else if (method === "DELETE" && index > 0) {
      const sites = await listSites(env, { admin: true, hiddenCollectionId: scope });
      if (sites.some(site => siteCategory(site) === id)) {
        throw new ApiError("该分类中仍有卡片，请先移动或删除。", 409, "CATEGORY_NOT_EMPTY");
      }
      action = "delete";
      types.splice(index, 1);
    } else if (method === "PUT" && index >= 0) {
      types[index] = { ...types[index], ...body, id };
    } else throw new ApiError("不允许此分类操作。");
    statements.push(env.DB.prepare("UPDATE hidden_collections SET private_type_config_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(JSON.stringify(validateTypes(types, scope)), scope));
  }
  statements.push(auditStatement(env, action, "category", id || "multiple", { scope, name: body.name }));
  const revision = await runContentMutation(request, env, statements, "更新分类：" + scope + " · " + (id || "排序"));
  return json({ ok: true, revision }, action === "create" ? 201 : 200);
}

async function handleMoveSites(request, env) {
  await requireAdmin(env, request, true);
  const { scope, ids, target } = await readJson(request, 65536) || {};
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_SITE_COUNT || new Set(ids).size !== ids.length) {
    throw new ApiError("请选择需要移动的卡片。");
  }
  const hidden = scope !== "public";
  const collection = hidden && (await listHiddenCollections(env)).find(item => item.id === scope);
  const categories = hidden ? (collection ? collectionTypes(collection) : []) : await listCategories(env, true);
  const destination = categories.find(c => c.id === target);
  if (!destination || target === "all") throw new ApiError("目标分类不存在。");
  const selected = new Set(ids);
  const sites = (await listSites(env, { admin: true })).filter(site => selected.has(site.id));
  if (sites.length !== ids.length || sites.some(site => siteScope(site) !== scope)) {
    throw new ApiError("只能移动同一板块内的卡片。");
  }
  const statements = [];
  // Chunk only the bind parameters. All updates share one revision, snapshot and transaction.
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const fields = !hidden ? "category_id=?" : scope === "new-world" ? "hidden_category_id=?"
      : "hidden_category_id=?, private_type=CASE WHEN app_store_region IS NOT NULL THEN 'app' ELSE ? END";
    const values = scope === "private-collection" ? [target, legacyType(target)] : [target];
    statements.push(env.DB.prepare("UPDATE sites SET " + fields + ", updated_at=CURRENT_TIMESTAMP WHERE id IN (" + chunk.map(() => "?").join(",") + ")").bind(...values, ...chunk));
  }
  statements.push(auditStatement(env, "move", "site", "multiple", { scope, target, name: destination.name, count: ids.length }));
  const revision = await runContentMutation(request, env, statements, "移动 " + ids.length + " 张卡片至 " + destination.name);
  return json({ ok: true, revision });
}

async function handleHiddenCollectionSettings(request, env, collectionId = "") {
  await requireAdmin(env, request, true);
  const payload = await readJson(request, 16 * 1024);
  const id = validateId(collectionId || payload?.id || "new-world", "隐藏收藏 ID");
  const rows = await credentialCollections(env);
  const existing = rows.find(item => item.id === id);
  if (!existing) throw new ApiError("没有找到这个隐藏收藏。", 404, "NOT_FOUND");
  const collection = validateHiddenCollectionPayload(payload, { fixedId: id, allowEmptyPassphrase: Boolean(existing.passphrase) });
  if (collection.name !== existing.name && rows.some(item => item.id !== id && item.name.toLocaleLowerCase("zh-CN") === collection.name.toLocaleLowerCase("zh-CN"))) {
    throw new ApiError("两个隐藏板块不能重名，请换一个名称。");
  }
  const key = id === "private-collection" ? "privateTypes" : "resourceTypes";
  if (payload[key] != null && JSON.stringify(collectionTypes(collection)) !== JSON.stringify(collectionTypes(existing))) {
    throw new ApiError("请在分类管理中修改分类。");
  }
  if (collection.passphrase) {
    if (["123", "321", "开门"].includes(collection.passphrase)) {
      throw new ApiError("请使用独立密码，不能使用公开的初始密码。");
    }
    for (const duplicate of rows) {
      if (duplicate.id !== id && await matchesEntry(collection.passphrase, duplicate.passphrase)) {
        throw new ApiError(`入口密码与“${duplicate.name}”重复，请使用不同密码。`, 409, "DUPLICATE_PASSPHRASE");
      }
    }
    collection.passphrase = await hashEntry(collection.passphrase);
  } else {
    collection.passphrase = existing.passphrase;
  }
  const revision = await runContentMutation(request, env, [
    env.DB.prepare("UPDATE hidden_collections SET name=?, icon=?, eyebrow=?, passphrase=?, welcome=?, enabled=?, sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(collection.name, collection.icon, collection.eyebrow, collection.passphrase, collection.welcome, collection.enabled ? 1 : 0, collection.sortOrder, id),
    auditStatement(env, "update", "hidden-collection", id, { name: collection.name, enabled: collection.enabled })
  ], `更新隐藏收藏：${collection.name}`);
  return json({ ok: true, revision });
}

function announcementStatements(env, announcement) {
  if (!announcement) return []; // v1 backups leave the current announcement intact.
  const values = {
    announcement_text: announcement.text,
    announcement_enabled: announcement.enabled ? "1" : "0",
    announcement_starts_at: announcement.startsAt,
    announcement_ends_at: announcement.endsAt
  };
  return Object.entries(values).map(([key, value]) => env.DB.prepare("INSERT INTO settings(key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP").bind(key, value));
}

async function handleAnnouncementSettings(request, env) {
  await requireAdmin(env, request, true);
  const announcement = validateAnnouncementPayload(await readJson(request, 16 * 1024));
  const revision = await runContentMutation(request, env, [
    ...announcementStatements(env, announcement),
    auditStatement(env, "update", "announcement", "current", { enabled: announcement.enabled, scheduled: Boolean(announcement.startsAt || announcement.endsAt) })
  ], announcement.enabled ? "更新并启用临时公告" : "更新并停用临时公告");
  return json({ ok: true, announcement, revision });
}

async function handleReorder(request, env) {
  await requireAdmin(env, request, true);
  const payload = await readJson(request, 64 * 1024);
  const entity = payload?.entity;
  const ids = Array.isArray(payload?.ids) ? payload.ids.map((id) => validateId(id)) : [];
  if (!new Set(["sites", "categories"]).has(entity) || !ids.length || ids.length > MAX_SITE_COUNT || new Set(ids).size !== ids.length) {
    throw new ApiError("排序内容不正确。 ");
  }
  const table = entity === "sites" ? "sites" : "categories";
  const { results } = await env.DB.prepare(entity === "sites"
    ? "SELECT id, is_hidden, category_id, hidden_collection_id, hidden_category_id FROM sites"
    : "SELECT id FROM categories").all();
  const selected = new Set(ids);
  const rows = results.filter(row => selected.has(row.id));
  if (rows.length !== ids.length) throw new ApiError("排序内容包含不存在的项目。", 404, "NOT_FOUND");
  if (entity === "sites") {
    const first = rows[0];
    const group = results.filter(row => row.is_hidden === first.is_hidden && (first.is_hidden
      ? row.hidden_collection_id === first.hidden_collection_id && row.hidden_category_id === first.hidden_category_id
      : row.category_id === first.category_id));
    if (group.length !== ids.length || group.some(row => !selected.has(row.id))) throw new ApiError("请在同一板块的同一分类内完整排序。");
  }
  const revision = await runContentMutation(request, env, [
    env.DB.prepare(`UPDATE ${table} SET sort_order=ordered.key, updated_at=CURRENT_TIMESTAMP
      FROM json_each(?) AS ordered WHERE ${table}.id=ordered.value`).bind(JSON.stringify(ids)),
    auditStatement(env, "reorder", entity === "sites" ? "site" : "category", "multiple", { count: ids.length })
  ], entity === "sites" ? `调整 ${ids.length} 张卡片排序` : `调整 ${ids.length} 个分类排序`);
  return json({ ok: true, revision });
}

function backupFromAdminData(data) {
  return {
    version: 8,
    entryNotice: data.entryNotice,
    allCategory: data.allCategory,
    exportedAt: new Date().toISOString(),
    categories: data.categories,
    sites: data.sites.map(({ createdAt, updatedAt, ...site }) => site),
    hiddenCollections: data.hiddenCollections.map(safeHiddenCollection),
    announcement: data.announcement
  };
}

function legacyHiddenCollections(hidden = {}) {
  return [
    {
      id: hidden.id || "new-world",
      name: hidden.name,
      icon: hidden.icon,
      eyebrow: "SECRET COLLECTION",
      welcome: hidden.welcome,
      enabled: hidden.enabled !== false,
      sortOrder: 0
    },
    {
      id: "private-collection",
      name: "私人收藏",
      icon: "fa-lock",
      eyebrow: "PRIVATE COLLECTION",
      passphrase: "",
      welcome: "欢迎回到你的私人收藏",
      privateTypes: defaultPrivateTypeDisplays(),
      enabled: false,
      sortOrder: 1
    }
  ];
}

function validateHiddenCollectionsPayload(source, invalid) {
  const supportedIds = new Set(["new-world", "private-collection"]);
  if (!Array.isArray(source) || source.length !== supportedIds.size || source.some(item => !supportedIds.has(item?.id))) {
    throw invalid("必须包含隐藏资源和私人收藏。");
  }
  if (new Set(source.map(item => item.id)).size !== source.length) throw invalid("包含重复隐藏收藏。");
  // Legacy names may coincide. Only IDs determine ownership, and credentials stay in D1.
  return source.map(item => validateHiddenCollectionPayload({ ...item, passphrase: "" }, { allowEmptyPassphrase: true }));
}

// Backups and revision snapshots use independent version numbers.
function validateReplacement(payload, snapshot) {
  const label = snapshot ? "历史版本" : "备份";
  const invalid = message => new ApiError(label + message, 400, "INVALID_BACKUP");
  const version = payload?.version;
  if (!Number.isInteger(version) || version < 1 || version > (snapshot ? 6 : 8)
      || !Array.isArray(payload.categories) || !Array.isArray(payload.sites)) {
    throw invalid("格式不正确。");
  }
  if (payload.categories.length > MAX_CATEGORY_COUNT || payload.sites.length > MAX_SITE_COUNT) {
    throw invalid(`最多支持 ${MAX_SITE_COUNT} 张卡片，每个板块最多 ${MAX_CATEGORY_COUNT} 个普通分类。`);
  }
  if (version >= (snapshot ? 5 : 7) && (!payload.allCategory || !Array.isArray(payload.hiddenCollections)
      || payload.hiddenCollections.some(c => !c || !Array.isArray(collectionTypes(c)))
      || payload.sites.some(site => site?.isHidden && !siteCategory(site)))) {
    throw invalid("缺少分类配置或卡片归属。");
  }
  const unique = (values, field) => {
    const set = new Set(values);
    if (set.size !== values.length) throw invalid(`中存在重复的${field}。`);
    return set;
  };
  const byName = item => item.name.toLocaleLowerCase("zh-CN");
  const categories = payload.categories.map(validateCategoryPayload);
  const categoryIds = unique(categories.map(c => c.id), "分类 ID");
  unique(categories.map(byName), "分类名称");
  const allCategory = publicAll(payload.allCategory);
  checkPublicAll(allCategory, categories);
  const source = version >= (snapshot ? 2 : 3) ? payload.hiddenCollections : legacyHiddenCollections(payload.hiddenSection || {});
  const hiddenCollections = validateHiddenCollectionsPayload(source, invalid);
  const hiddenIds = categoryIndex(hiddenCollections);
  const sites = payload.sites.map(site => validateSitePayload(site, categoryIds, hiddenIds));
  unique(sites.map(site => site.id), "卡片 ID");
  unique(sites.map(byName), "卡片名称");
  unique(sites.flatMap(site => [site.url, site.secondaryUrl].filter(Boolean)), "卡片链接");
  const announcement = snapshot || version >= 2 ? validateAnnouncementPayload(payload.announcement || {}) : null;
  const notice = version >= (snapshot ? 6 : 8) ? validateEntryNotice(payload.entryNotice, true) : null;
  return { categories, sites, hiddenCollections, announcement, allCategory, notice };
}

async function prepareReplacement(env, payload, { snapshot = false } = {}) {
  let data;
  try {
    data = validateReplacement(payload, snapshot);
  } catch (error) {
    if (snapshot && error instanceof ApiError) throw new ApiError(error.message, 409, "INVALID_CONTENT_VERSION");
    throw error;
  }
  await checkCapacity(env, data.sites);
  await requireCollectionPasswords(env, data.sites, { restoring: true });
  return data;
}

function replacementStatements(env, { categories, sites, hiddenCollections, announcement, allCategory, notice }) {
  return [
    env.DB.prepare("DELETE FROM sites"),
    env.DB.prepare("DELETE FROM categories"),
    publicAllStatement(env, allCategory, categories),
    ...hiddenCollections.map(collection => restoreCollection(env, collection)),
    ...categories.map(category => env.DB.prepare("INSERT INTO categories(id, name, icon, sort_order, is_visible) VALUES (?, ?, ?, ?, ?)")
      .bind(category.id, category.name, category.icon, category.sortOrder, category.isVisible ? 1 : 0)),
    ...sites.map(site => siteStatement(env, site)),
    ...(notice ? [noticeStatement(env, notice)] : []),
    ...announcementStatements(env, announcement)
  ];
}

async function handleImport(request, env, validateOnly = false) {
  await requireAdmin(env, request, true);
  const data = await prepareReplacement(env, await readJson(request, BACKUP_BYTE_LIMIT));
  if (validateOnly) return json({ ok: true });
  const counts = { categories: data.categories.length, sites: data.sites.length };
  const revision = await runContentMutation(request, env, [
    ...replacementStatements(env, data),
    auditStatement(env, "import", "backup", "all", counts)
  ], `导入备份：${counts.sites} 张卡片`);
  return json({ ok: true, ...counts, revision });
}

async function handleContentVersions(request, env, pathname) {
  const restoreMatch = pathname.match(/^\/api\/admin\/versions\/(\d+)\/restore$/);
  if (request.method === "GET" && pathname === "/api/admin/versions") {
    await requireAdmin(env, request);
    const result = await env.DB.prepare(`SELECT id, revision, summary, created_at AS createdAt,
      CASE WHEN json_valid(snapshot_json) THEN COALESCE(json_extract(snapshot_json,'$.siteCount'),json_array_length(snapshot_json,'$.sites'),0) ELSE 0 END AS siteCount,
      CASE WHEN json_valid(snapshot_json) THEN COALESCE(json_extract(snapshot_json,'$.categoryCount'),json_array_length(snapshot_json,'$.categories'),0) ELSE 0 END AS categoryCount
      FROM content_versions ORDER BY id DESC LIMIT ?`).bind(CONTENT_VERSION_LIMIT).all();
    const versions = result.results || [];
    return json({ ok: true, data: { versions, limit: CONTENT_VERSION_LIMIT } });
  }
  if (request.method === "POST" && restoreMatch) {
    await requireAdmin(env, request, true);
    const versionId = Number(restoreMatch[1]);
    const row = await env.DB.prepare("SELECT id, revision, summary, snapshot_json FROM content_versions WHERE id=?").bind(versionId).first();
    if (!row) throw new ApiError("没有找到这个历史版本。", 404, "NOT_FOUND");
    const restored = await prepareReplacement(env, await readVersion(env, row), { snapshot: true });
    const statements = [
      ...replacementStatements(env, restored),
      auditStatement(env, "restore", "content-version", String(versionId), { sourceRevision: row.revision, summary: row.summary })
    ];
    const revision = await runContentMutation(request, env, statements, `恢复历史版本：修订 ${row.revision}`);
    return json({ ok: true, restoredVersion: versionId, revision });
  }
  return errorResponse("不支持的历史版本操作。", 405, "METHOD_NOT_ALLOWED");
}

async function hiddenResponse(env, collection, revision) {
  const sites = await listSites(env, { hidden: true, hiddenCollectionId: collection.id });
  const current = await env.DB.prepare("SELECT value FROM settings WHERE key='content_revision'").first("value");
  if (String(revision) !== current) return errorResponse("内容已更新，请重新输入密码。", 403, "ENTRY_EXPIRED");
  const data = publicHiddenCollection(collection);
  const types = collectionTypes(data);
  const visible = new Set(types.slice(1).map(item => item.id));
  const cards = sites.filter(site => visible.has(siteCategory(site)));
  const used = new Set(cards.map(siteCategory));
  data[collection.id === "private-collection" ? "privateTypes" : "resourceTypes"] = types.filter(item => item.id === "all" || used.has(item.id));
  return json({ ok: true, data: { ...data, sites: cards.map(publicSite) } });
}

async function noticeKey(request, token) {
  const address = request.headers.get("CF-Connecting-IP") || "local";
  return "entry:" + await sha256Hex(address + "|" + token);
}

async function finishEntry(request, env) {
  requireSameOrigin(request, true);
  const body = await readJson(request, 1024);
  if (typeof body?.token !== "string" || !/^[\w-]{43}$/.test(body.token) || typeof body.accept !== "boolean") {
    throw new ApiError("进入请求无效。");
  }
  const key = await noticeKey(request, body.token);
  const expired = () => errorResponse("提示已过期，请重新输入密码。", 403, "ENTRY_EXPIRED");
  // Atomic consumption also invalidates concurrent requests and explicit cancellation.
  const grant = await env.DB.prepare("DELETE FROM login_attempts WHERE key=? RETURNING attempts AS revision, window_started").bind(key).first();
  if (!body.accept) return json({ ok: true });
  if (!grant || Math.floor(Date.now() / 1000) - grant.window_started >= 300) return expired();
  const collection = (await listHiddenCollections(env)).find(item => item.id === "new-world" && item.enabled);
  if (!collection) return expired();
  return hiddenResponse(env, collection, grant.revision);
}

async function handlePublic(request, env, pathname, ctx) {
  if (request.method === "GET" && pathname === "/api/public/data") return json({ ok: true, data: await publicData(env) });
  if (request.method === "POST" && pathname === "/api/public/click") {
    requireSameOrigin(request, true);
    const payload = await readJson(request, 2048);
    const siteId = validateId(payload?.siteId, "卡片 ID");
    const task = recordSiteClick(env, siteId).catch((error) => {
      console.error(JSON.stringify({ message: "site click write failed", error: error instanceof Error ? error.message : String(error) }));
    });
    if (typeof ctx?.waitUntil === "function") ctx.waitUntil(task);
    else await task;
    return noContent();
  }
  if (request.method === "POST" && pathname === "/api/public/visit") {
    requireSameOrigin(request, true);
    const visit = validateVisitPayload(await readJson(request, 4096));
    const task = recordVisit(request, env, visit);
    if (typeof ctx?.waitUntil === "function") {
      ctx.waitUntil(task.catch((error) => {
        console.error(JSON.stringify({ message: "anonymous visit write failed", error: error instanceof Error ? error.message : String(error) }));
      }));
      return noContent();
    }
    await task;
    return noContent();
  }
  if (request.method === "POST" && pathname === "/api/public/hidden/confirm") return finishEntry(request, env);
  if (request.method === "POST" && pathname === "/api/public/hidden") {
    requireSameOrigin(request, true);
    const address = request.headers.get("CF-Connecting-IP") || "local";
    const unlockKey = await sha256Hex(`sakura-hidden-unlock|${address}`);
    if (!(await reserveUnlock(env, unlockKey))) return errorResponse("尝试次数过多，请 15 分钟后再试。", 429, "TOO_MANY_ATTEMPTS");
    const payload = await readJson(request, 2048);
    const passphrase = cleanText(payload?.passphrase);
    if (!passphrase || passphrase.length > 64) {
      return errorResponse("入口密码不正确。", 403, "INVALID_PASSPHRASE");
    }
    // Bind the result to the configuration in effect before password verification.
    const settings = await readSettings(env);
    const collections = (await credentialCollections(env)).filter((collection) => collection.enabled && collection.passphrase);
    const comparisons = await Promise.all(collections.map((collection) => matchesEntry(passphrase, collection.passphrase)));
    const collection = collections[comparisons.findIndex(Boolean)];
    if (!collection) {
      return errorResponse("入口密码不正确。", 403, "INVALID_PASSPHRASE");
    }
    await env.DB.prepare("DELETE FROM login_attempts WHERE key=?").bind(unlockKey).run();
    if (collection.id === "new-world") {
      const notice = entryNotice(settings);
      if (notice.enabled) {
        const token = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
        const key = await noticeKey(request, token);
        // Reuse expiring login state. No bearer token, decision or card data is persisted.
        await env.DB.prepare("INSERT INTO login_attempts(key, attempts, window_started) VALUES (?, ?, ?)")
          .bind(key, Number(settings.content_revision), Math.floor(Date.now() / 1000)).run();
        return json({ ok: true, notice, token });
      }
    }
    return hiddenResponse(env, collection, Number(settings.content_revision));
  }
  return errorResponse("接口不存在。", 404, "NOT_FOUND");
}

async function handleAnalyticsSettings(request, env) {
  await requireAdmin(env, request, true);
  const payload = await readJson(request, 4096);
  if (typeof payload?.enabled !== "boolean") throw new ApiError("统计开关状态不正确。", 400, "INVALID_ANALYTICS_SETTINGS");
  await env.DB.prepare("INSERT INTO settings(key, value, updated_at) VALUES ('analytics_enabled', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP")
    .bind(payload.enabled ? "1" : "0").run();
  await insertAudit(env, "update", "analytics", "tracking", { enabled: payload.enabled });
  return json({ ok: true, enabled: payload.enabled });
}

async function clearAnalytics(request, env) {
  await requireAdmin(env, request, true);
  const result = await env.DB.prepare("DELETE FROM visitor_events").run();
  await insertAudit(env, "clear", "analytics", "visitor-events", { count: Number(result.meta?.changes || 0) });
  return json({ ok: true, deleted: Number(result.meta?.changes || 0) });
}

async function handleClickAnalyticsSettings(request, env) {
  await requireAdmin(env, request, true);
  const payload = await readJson(request, 4096);
  if (typeof payload?.enabled !== "boolean") throw new ApiError("点击统计开关状态不正确。", 400, "INVALID_ANALYTICS_SETTINGS");
  await env.DB.prepare("INSERT INTO settings(key, value, updated_at) VALUES ('click_analytics_enabled', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP")
    .bind(payload.enabled ? "1" : "0").run();
  await insertAudit(env, "update", "analytics", "site-clicks", { enabled: payload.enabled });
  return json({ ok: true, enabled: payload.enabled });
}

async function clearClickAnalytics(request, env) {
  await requireAdmin(env, request, true);
  const result = await env.DB.prepare("DELETE FROM site_click_daily").run();
  await env.DB.prepare("DELETE FROM site_click_minute").run();
  await insertAudit(env, "clear", "analytics", "site-clicks", { count: Number(result.meta?.changes || 0) });
  return json({ ok: true, deleted: Number(result.meta?.changes || 0) });
}

async function handleAdmin(request, env, pathname) {
  if (request.method === "POST" && pathname === "/api/admin/login") return handleLogin(request, env);
  if (request.method === "POST" && pathname === "/api/admin/logout") {
    await requireAdmin(env, request, true);
    return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(request, "", 0) });
  }
  if (request.method === "GET" && pathname === "/api/admin/session") {
    const session = await requireAdmin(env, request);
    return json(sessionInfo(session));
  }
  if (request.method === "GET" && pathname === "/api/admin/data") {
    await requireAdmin(env, request);
    return json({ ok: true, data: await adminData(env) });
  }
  if (request.method === "GET" && pathname === "/api/admin/analytics") {
    await requireAdmin(env, request);
    return json({ ok: true, data: await analyticsData(env, new URL(request.url).searchParams.get("days")) });
  }
  if (request.method === "PUT" && pathname === "/api/admin/analytics/settings") return handleAnalyticsSettings(request, env);
  if (request.method === "DELETE" && pathname === "/api/admin/analytics") return clearAnalytics(request, env);
  if (request.method === "PUT" && pathname === "/api/admin/click-analytics/settings") return handleClickAnalyticsSettings(request, env);
  if (request.method === "DELETE" && pathname === "/api/admin/click-analytics") return clearClickAnalytics(request, env);
  if (request.method === "GET" && pathname === "/api/admin/export") {
    await requireAdmin(env, request);
    const backup = backupFromAdminData(await adminData(env));
    return json(backup, 200, { "Content-Disposition": `attachment; filename="sakura-nav-backup-${new Date().toISOString().slice(0, 10)}.json"` });
  }
  if (request.method === "POST" && pathname === "/api/admin/import/validate") return handleImport(request, env, true);
  if (request.method === "POST" && pathname === "/api/admin/import") return handleImport(request, env);
  if (request.method === "POST" && pathname === "/api/admin/reorder") return handleReorder(request, env);
  if (request.method === "PUT" && pathname === "/api/admin/hidden-settings") return handleHiddenCollectionSettings(request, env, "new-world");
  const privateTypeMatch = pathname.match(/^\/api\/admin\/private-types\/([a-z0-9-]+)$/);
  if (request.method === "PUT" && privateTypeMatch) return handleScopedCategory(request, env, "private-collection", privateTypeMatch[1]);
  const scoped = pathname.match(/^\/api\/admin\/scoped-categories\/(public|new-world|private-collection)(?:\/([a-z0-9-]+))?$/);
  if (scoped) return handleScopedCategory(request, env, scoped[1], scoped[2]);
  if (pathname === "/api/admin/sites/move" && request.method === "POST") return handleMoveSites(request, env);
  const hiddenCollectionMatch = pathname.match(/^\/api\/admin\/hidden-collections\/([a-z0-9-]+)$/);
  if (request.method === "PUT" && hiddenCollectionMatch) return handleHiddenCollectionSettings(request, env, hiddenCollectionMatch[1]);
  if (request.method === "PUT" && pathname === "/api/admin/entry-notice") return saveNotice(request, env);
  if (request.method === "PUT" && pathname === "/api/admin/announcement") return handleAnnouncementSettings(request, env);
  if (pathname === "/api/admin/sites/batch") return handleBatchSiteCreate(request, env);
  if (pathname === "/api/admin/versions" || /^\/api\/admin\/versions\/\d+\/restore$/.test(pathname)) return handleContentVersions(request, env, pathname);
  if (/^\/api\/admin\/sites(?:\/[a-z0-9-]+)?$/.test(pathname)) return handleSiteMutation(request, env, pathname);
  if (/^\/api\/admin\/categories(?:\/[a-z0-9-]+)?$/.test(pathname)) return handleCategoryMutation(request, env, pathname);
  return errorResponse("接口不存在。", 404, "NOT_FOUND");
}

async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname === "/admin") return Response.redirect(`${url.origin}/admin/`, 308);
  if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
  if (!env.DB) return errorResponse("数据库尚未绑定。", 503, "DATABASE_NOT_CONFIGURED");
  if (url.pathname.startsWith("/api/public/")) return handlePublic(request, env, url.pathname, ctx);
  if (url.pathname.startsWith("/api/admin/")) return handleAdmin(request, env, url.pathname);
  return errorResponse("接口不存在。", 404, "NOT_FOUND");
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx);
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(error.message, error.status, error.code);
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ message: "request failed", error: message, path: new URL(request.url).pathname }));
      return errorResponse("服务器暂时无法处理请求。", 500, "INTERNAL_ERROR");
    }
  },
  async scheduled(_controller, env, ctx) {
    const task = Promise.all([
      deleteExpiredOperationalData(env),
      credentialCollections(env),
      env.DB.prepare("DELETE FROM settings WHERE key='hidden_passphrase'").run()
    ]).catch((error) => {
      console.error(JSON.stringify({ message: "operational data cleanup failed", error: error instanceof Error ? error.message : String(error) }));
    });
    if (typeof ctx?.waitUntil === "function") ctx.waitUntil(task);
    else await task;
  }
};
