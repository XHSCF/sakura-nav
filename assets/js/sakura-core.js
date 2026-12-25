(function (root, factory) {
  "use strict";

  const api = Object.freeze(factory());
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SAKURA_CORE = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function normalize(value) {
    return String(value || "").toLocaleLowerCase("zh-CN").trim().replace(/\s+/g, " ");
  }

  function queryTerms(value) {
    return normalize(value).split(" ").filter(Boolean);
  }

  function normalizeThemeMode(value) {
    return value === "light" || value === "dark" ? value : "auto";
  }

  function resolveTheme(mode, systemDark) {
    const validMode = normalizeThemeMode(mode);
    return validMode === "auto" ? (systemDark ? "dark" : "light") : validMode;
  }

  function nextThemeMode(mode) {
    const validMode = normalizeThemeMode(mode);
    if (validMode === "auto") return "light";
    return validMode === "light" ? "dark" : "auto";
  }

  const colorThemes = Object.freeze([
    Object.freeze({ id: "default", name: "默认", color: "#007AFF" }),
    Object.freeze({ id: "miku", name: "初音绿", color: "#39C5BB" }),
    Object.freeze({ id: "purple", name: "星芋紫", color: "#8875E8" }),
    Object.freeze({ id: "ocean", name: "海洋蓝", color: "#00A6D6" }),
    Object.freeze({ id: "apple", name: "苹果绿", color: "#34C759" }),
    Object.freeze({ id: "sakura", name: "樱花粉", color: "#F080A5" }),
    Object.freeze({ id: "amber", name: "琥珀橙", color: "#F5A524" }),
    Object.freeze({ id: "black-gold", name: "香槟金", color: "#C6A15B" }),
    Object.freeze({ id: "teal", name: "翡翠绿", color: "#168F78" }),
    Object.freeze({ id: "coral", name: "珊瑚红", color: "#FF6B6B" })
  ]);

  function normalizeColorTheme(value) {
    return colorThemes.some((theme) => theme.id === value) ? value : "default";
  }

  function cleanRecentVisits(value, validIds, limit) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const cleaned = [];
    value.forEach((entry) => {
      if (!entry || typeof entry.id !== "string" || !validIds.has(entry.id) || seen.has(entry.id)) return;
      const visitedAt = Number(entry.visitedAt);
      cleaned.push({ id: entry.id, visitedAt: Number.isFinite(visitedAt) ? visitedAt : 0 });
      seen.add(entry.id);
    });
    return cleaned.slice(0, Number.isInteger(limit) && limit > 0 ? limit : 12);
  }

  function siteActions(site) {
    const dualLabel = typeof site?.urlLabel === "string" && site.urlLabel.trim();
    const label = dualLabel || site?.singleLabel?.trim();
    const primary = site?.copyText
      ? { label: label || "点击复制", copyText: site.copyText }
      : { label: label || "点击进入", url: site?.url };
    if (!primary.copyText && (typeof primary.url !== "string" || !primary.url.trim())) return [];
    if (!dualLabel) return [primary];
    const secondary = site.secondaryCopyText
      ? { label: site.secondaryUrlLabel || "点击复制", copyText: site.secondaryCopyText }
      : site.secondaryUrl?.trim() && site.secondaryUrlLabel?.trim()
        ? { label: site.secondaryUrlLabel, url: site.secondaryUrl }
        : { label: "暂无", url: "./404.html" };
    return [primary, secondary];
  }

  function hasDualLinks(site) {
    return siteActions(site).length === 2;
  }

  // Match the original copy exactly so an editor's next update always wins.
  const shortDescriptions = new Map([
    ["通往知识和文化的门户，每个人都可以使用。", "电子书与小说资源。"],
    ["经过修改的 Twitter 应用，恢复了品牌形象，并进行了 BHTwitter 和其他提升用户体验的改进。", "经典外观与 BHTwitter 增强。"],
    ["提供全球各地区 Apple、Google Play 等礼品卡购买及游戏充值服务。", "多区礼品卡与游戏充值。"],
    ["基于真实开放数据的地址生成，覆盖多个国家和地区、IP 附近生成、地图预览等。", "多国地址生成与地图预览。"]
  ]);

  function shortDescription(text) {
    return shortDescriptions.get(text) || text;
  }

  const categoryAliases = new Map([
    ["movies", ["电影", "电视剧", "追剧", "影院", "视频"]],
    ["anime", ["动画", "追番"]],
    ["ios", ["苹果", "iphone", "ipad"]],
    ["android", ["android", "安卓软件"]],
    ["software", ["电脑", "windows", "win"]]
  ]);

  function searchEntry(site, categoryName) {
    const privateTypeNames = { app: "已购应用", website: "私人网站", resource: "备用资源", other: "未分类" };
    const appStoreRegionNames = { cn: "国区", us: "美区" };
    const searchable = normalize([
      site.name,
      site.description,
      shortDescriptions.get(site.description),
      site.url,
      site.urlLabel,
      site.singleLabel,
      site.secondaryUrl,
      site.secondaryUrlLabel,
      ...siteActions(site).flatMap((action) => [action.label, action.url]),
      categoryName || privateTypeNames[site.privateType],
      site.privateType,
      ...(site.privateType === "app" ? [site.appStoreRegion, appStoreRegionNames[site.appStoreRegion]] : []),
      ...(Array.isArray(site.keywords) ? site.keywords : [])
    ].join(" "));
    return {
      searchable,
      name: normalize(site.name),
      keywords: (Array.isArray(site.keywords) ? site.keywords : []).map(normalize),
      aliases: categoryAliases.get(site.category) || []
    };
  }

  function searchScore(entry, terms) {
    let score = 0;
    for (const term of terms) {
      if (entry.name === term) score += 10;
      else if (entry.name.startsWith(term)) score += 6;
      else if (entry.name.includes(term)) score += 4;
      else if (entry.keywords.includes(term)) score += 3;
      else if (entry.searchable.includes(term)) score += 2;
      else if (entry.aliases.includes(term)) score += 1;
      else return -1;
    }
    return score;
  }

  function siteMatchesTerms(site, categoryName, terms) {
    return searchScore(searchEntry(site, categoryName), terms) >= 0;
  }

  function highlightSegments(value, terms) {
    const text = String(value || "");
    const needles = Array.from(new Set(
      (Array.isArray(terms) ? terms : [])
        .map((term) => normalize(term))
        .filter(Boolean)
    )).sort((left, right) => right.length - left.length);
    if (!text || !needles.length) return [{ text, match: false }];

    const searchable = text.toLocaleLowerCase("zh-CN");
    const segments = [];
    let cursor = 0;
    while (cursor < text.length) {
      let matchIndex = -1;
      let matchTerm = "";
      needles.forEach((term) => {
        const index = searchable.indexOf(term, cursor);
        if (index >= 0 && (matchIndex < 0 || index < matchIndex || (index === matchIndex && term.length > matchTerm.length))) {
          matchIndex = index;
          matchTerm = term;
        }
      });
      if (matchIndex < 0) {
        segments.push({ text: text.slice(cursor), match: false });
        break;
      }
      if (matchIndex > cursor) segments.push({ text: text.slice(cursor, matchIndex), match: false });
      segments.push({ text: text.slice(matchIndex, matchIndex + matchTerm.length), match: true });
      cursor = matchIndex + matchTerm.length;
    }
    return segments;
  }

  function isNewSite(addedAt, today, days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(addedAt || ""))) return false;
    const timestamp = Date.parse(`${addedAt}T00:00:00Z`);
    const current = today instanceof Date ? today.getTime() : Number(today);
    const windowDays = Number.isInteger(days) && days >= 0 ? days : 14;
    if (!Number.isFinite(timestamp) || !Number.isFinite(current)) return false;
    const age = Math.floor((current - timestamp) / 86400000);
    return age >= 0 && age < windowDays;
  }

  function homeGreeting(date) {
    const month = date.getMonth() + 1;
    const day = date.getDate();
    if (month === 1 && day === 1) return ["star", "新年快乐，愿新的一年万事顺意"];
    if (month === 12 && day === 25) return ["gift", "圣诞快乐，愿美好如期而至"];

    // Use the device's calendar day even when its time zone differs from China's.
    try {
      const calendar = new Intl.DateTimeFormat("en-u-ca-chinese", {
        month: "numeric", day: "numeric", timeZone: "UTC"
      });
      if (calendar.resolvedOptions().calendar === "chinese") {
        const parts = calendar.formatToParts(Date.UTC(date.getFullYear(), month - 1, day, 12));
        const lunarMonth = parts.find(part => part.type === "month").value;
        const lunarDay = parts.find(part => part.type === "day").value;
        if (lunarMonth === "1" && lunarDay === "1") return ["gift", "新春快乐，愿你岁岁平安"];
        if (lunarMonth === "8" && lunarDay === "15") return ["moon", "中秋快乐，愿你月圆人团圆"];
      }
    } catch (_) {
      // Older browsers may lack Chinese calendar support.
    }

    const hour = date.getHours();
    if (hour < 6) return ["moon", "夜深了，早点休息吧"];
    if (hour < 9) return ["cloud-sun", "早上好，开启新的一天"];
    if (hour < 12) return ["sun", "上午好，愿你今天一切顺利"];
    if (hour < 14) return ["mug-hot", "中午好，记得按时吃饭"];
    if (hour < 18) return ["coffee", "下午好，忙里偷个闲吧"];
    if (hour < 22) return ["star", "晚上好，享受属于自己的时光"];
    return ["moon", "夜深了，今天也辛苦了"];
  }

  function latestAddedDate(sites) {
    return (Array.isArray(sites) ? sites : []).reduce((latest, site) => {
      const value = String(site?.addedAt || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return latest;
      const timestamp = Date.parse(`${value}T00:00:00Z`);
      if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return latest;
      return !latest || value > latest ? value : latest;
    }, "");
  }

  return {
    normalize,
    queryTerms,
    normalizeThemeMode,
    resolveTheme,
    nextThemeMode,
    colorThemes,
    normalizeColorTheme,
    cleanRecentVisits,
    siteActions,
    hasDualLinks,
    shortDescription,
    searchEntry,
    searchScore,
    siteMatchesTerms,
    highlightSegments,
    isNewSite,
    homeGreeting,
    latestAddedDate
  };
});
