(function () {
  "use strict";
  const lang = window.SakuraLanguage;
  const { t, bind } = lang;

  const core = window.SAKURA_CORE;
  if (!core) return;

  const root = document.documentElement;
  const themeKey = "sakura-theme";
  const colorThemeKey = "sakura-color-theme";
  const recentVisitsKey = "sakura-recent-visits";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const systemDarkMode = window.matchMedia("(prefers-color-scheme: dark)");

  function readTextStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function writeTextStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (_) {
      return false;
    }
  }

  function removeTextStorage(key) {
    try {
      window.localStorage.removeItem(key);
      return true;
    } catch (_) {
      return false;
    }
  }

  function readJsonStorage(key, fallback) {
    const raw = readTextStorage(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function writeJsonStorage(key, value) {
    return writeTextStorage(key, JSON.stringify(value));
  }

  function preferredThemeMode() {
    return core.normalizeThemeMode(readTextStorage(themeKey));
  }

  function preferredColorTheme() {
    return core.normalizeColorTheme(readTextStorage(colorThemeKey));
  }

  function applyColorTheme(themeId, persist) {
    const validThemeId = core.normalizeColorTheme(themeId);
    const selectedTheme = core.colorThemes.find((theme) => theme.id === validThemeId);
    root.dataset.colorTheme = validThemeId;

    if (persist) {
      if (validThemeId === "default") removeTextStorage(colorThemeKey);
      else writeTextStorage(colorThemeKey, validThemeId);
    }

    document.querySelectorAll("[data-color-theme-toggle]").forEach((button) => {
      bind(button, () => t("当前配色：{0}；点击选择其他配色", t(selectedTheme.name)), "aria-label");
      bind(button, () => t("配色：{0}", t(selectedTheme.name)), "title");
    });

    document.querySelectorAll("[data-color-theme-option]").forEach((button) => {
      const selected = button.dataset.colorThemeOption === validThemeId;
      button.classList.toggle("is-active", selected);
      button.setAttribute("aria-checked", String(selected));
      const check = button.querySelector("i");
      if (check) check.hidden = !selected;
    });
  }

  function applyTheme(mode, persist) {
    const validMode = core.normalizeThemeMode(mode);
    const theme = core.resolveTheme(validMode, systemDarkMode.matches);
    root.dataset.theme = theme;
    root.dataset.themeMode = validMode;
    if (persist) {
      if (validMode === "auto") removeTextStorage(themeKey);
      else writeTextStorage(themeKey, validMode);
    }

    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      const modes = {
        auto: { current: "跟随系统", next: "浅色模式", icon: "fas fa-adjust" },
        light: { current: "浅色模式", next: "深色模式", icon: "fas fa-sun" },
        dark: { current: "深色模式", next: "跟随系统", icon: "fas fa-moon" }
      };
      const state = modes[validMode];
      bind(button, () => t("当前主题：{0}；点击切换到{1}", t(state.current), t(state.next)), "aria-label");
      bind(button, () => t("主题：{0}", t(state.current)), "title");
      const icon = button.querySelector("i");
      if (icon) icon.className = state.icon;
    });

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = theme === "dark" ? "#0d0f14" : "#f7f8fa";
  }

  function setupGlobalUI() {
    applyTheme(preferredThemeMode(), false);
    applyColorTheme(preferredColorTheme(), false);

    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        applyTheme(core.nextThemeMode(root.dataset.themeMode), true);
      });
    });

    const syncSystemTheme = () => {
      if (root.dataset.themeMode === "auto") applyTheme("auto", false);
    };
    if (systemDarkMode.addEventListener) systemDarkMode.addEventListener("change", syncSystemTheme);
    else systemDarkMode.addListener?.(syncSystemTheme);

    document.querySelectorAll("[data-color-theme-control]").forEach((control) => {
      const toggle = control.querySelector("[data-color-theme-toggle]");
      const panel = control.querySelector("[data-color-theme-panel]");
      if (!toggle || !panel) return;

      const options = core.colorThemes.map((theme) => {
        const button = document.createElement("button");
        button.className = "color-theme-option";
        button.type = "button";
        button.dataset.colorThemeOption = theme.id;
        button.setAttribute("role", "radio");
        button.setAttribute("aria-checked", "false");
        button.innerHTML = `<span class="color-theme-swatch" style="--swatch: ${theme.color}" aria-hidden="true"></span><span>${theme.name}</span><i class="fas fa-check" aria-hidden="true" hidden></i>`;
        bind(button.children[1], theme.name);
        button.addEventListener("click", () => {
          applyColorTheme(theme.id, true);
          closeColorThemePanel();
          toggle.focus({ preventScroll: true });
        });
        return button;
      });
      panel.replaceChildren(...options);
      applyColorTheme(root.dataset.colorTheme, false);

      function closeColorThemePanel() {
        panel.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
      }

      toggle.addEventListener("click", () => {
        const open = panel.hidden;
        panel.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        if (open) panel.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
      });

      panel.addEventListener("keydown", (event) => {
        if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const buttons = Array.from(panel.querySelectorAll("[data-color-theme-option]"));
        const currentIndex = Math.max(0, buttons.indexOf(document.activeElement));
        let nextIndex = currentIndex;
        if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = buttons.length - 1;
        else if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (currentIndex + 1) % buttons.length;
        else nextIndex = (currentIndex - 1 + buttons.length) % buttons.length;
        event.preventDefault();
        const nextButton = buttons[nextIndex];
        nextButton.focus({ preventScroll: true });
        applyColorTheme(nextButton.dataset.colorThemeOption, true);
      });

      document.addEventListener("click", (event) => {
        if (!control.contains(event.target)) closeColorThemePanel();
      });

      control.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || panel.hidden) return;
        closeColorThemePanel();
        toggle.focus({ preventScroll: true });
      });
    });

    const menuButton = document.querySelector("[data-menu-toggle]");
    const nav = document.querySelector("[data-site-nav]");

    function closeMenu() {
      if (!menuButton || !nav) return;
      nav.classList.remove("is-open");
      menuButton.setAttribute("aria-expanded", "false");
      bind(menuButton, "打开导航菜单", "aria-label");
      document.body.classList.remove("menu-open");
    }

    if (menuButton && nav) {
      menuButton.addEventListener("click", () => {
        const open = !nav.classList.contains("is-open");
        nav.classList.toggle("is-open", open);
        menuButton.setAttribute("aria-expanded", String(open));
        bind(menuButton, open ? "关闭导航菜单" : "打开导航菜单", "aria-label");
        document.body.classList.toggle("menu-open", open);
      });

      nav.addEventListener("click", (event) => {
        if (event.target.closest(".nav-link")) closeMenu();
      });

      document.addEventListener("click", (event) => {
        if (!nav.contains(event.target) && !menuButton.contains(event.target)) closeMenu();
      });

      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeMenu();
      });

      window.addEventListener("resize", () => {
        if (window.innerWidth > 768) closeMenu();
      });
    }

    const backToTop = document.querySelector("[data-back-to-top]");
    if (backToTop) {
      let backToTopFrame = 0;
      const updateBackToTop = () => {
        backToTopFrame = 0;
        const pageHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0);
        const scrollableHeight = Math.max(pageHeight - window.innerHeight, 0);
        const progress = scrollableHeight > 0
          ? Math.min(1, Math.max(0, window.scrollY / scrollableHeight))
          : 0;
        backToTop.style.setProperty("--scroll-progress", `${progress * 360}deg`);
        backToTop.classList.toggle("is-visible", scrollableHeight > 0 && window.scrollY > 520);
      };
      const scheduleBackToTopUpdate = () => {
        if (backToTopFrame) return;
        backToTopFrame = window.requestAnimationFrame(updateBackToTop);
      };
      window.addEventListener("scroll", scheduleBackToTopUpdate, { passive: true });
      window.addEventListener("resize", scheduleBackToTopUpdate);
      window.addEventListener("load", scheduleBackToTopUpdate, { once: true });
      updateBackToTop();
      backToTop.addEventListener("click", () => {
        window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
      });
    }

    document.querySelectorAll("[data-current-year]").forEach((node) => {
      node.textContent = String(new Date().getFullYear());
    });

    const today = new Date();
    const startDay = Date.UTC(2026, 6, 12);
    const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const elapsed = Math.floor((todayDay - startDay) / 86400000) + 1;
    const runtimeDays = Number.isFinite(elapsed) ? Math.max(1, elapsed) : 1;
    document.querySelectorAll("[data-runtime-days]").forEach((node) => {
      bind(node, () => t("已运行 {0} 天", runtimeDays));
    });

    const latestDate = core.latestAddedDate(window.SAKURA_DATA?.sites);
    document.querySelectorAll("[data-data-updated]").forEach((item) => {
      if (!latestDate) {
        item.hidden = true;
        return;
      }
      const [, year, month, day] = latestDate.match(/^(\d{4})-(\d{2})-(\d{2})$/) || [];
      const value = item.querySelector("[data-data-updated-value]");
      if (value) bind(value, () => t("数据更新于 {0}年{1}月{2}日", year, Number(month), Number(day), new Date(year, month - 1, day).toLocaleDateString(lang.locale, { dateStyle: "medium" })));
      item.hidden = false;
    });
  }

  async function setupHome() {
    const gridRoot = document.querySelector("[data-site-groups]");
    if (!gridRoot) return true;
    const data = window.SAKURA_DATA;
    if (!data) return false;

    const search = document.querySelector("[data-site-search]");
    const searchForm = document.querySelector("[data-search-form]");
    const clear = document.querySelector("[data-search-clear]");
    const result = document.querySelector("[data-search-result]");
    const categorySummary = result?.closest(".category-summary");
    const empty = document.querySelector("[data-empty-state]");
    const emptyTitle = document.querySelector("[data-empty-title]");
    const emptyMessage = document.querySelector("[data-empty-message]");
    const resetFilters = document.querySelector("[data-reset-filters]");
    const categoryBar = document.querySelector("[data-category-bar]");
    const categoryShell = categoryBar?.closest(".category-shell");
    const clearRecent = document.querySelector("[data-clear-recent]");
    const returnHome = document.querySelector("[data-return-home]");
    const contentUtilities = document.querySelector(".content-utilities");
    const shortcut = searchForm?.querySelector(".search-shortcut");
    const siteHeader = document.querySelector(".site-header");
    const homeNavLink = document.querySelector("[data-home-nav]");
    const historyNavLink = document.querySelector("[data-history-nav]");
    const accessNotice = document.querySelector("[data-access-notice]");
    const siteAnnouncement = document.querySelector("[data-site-announcement]");
    const siteAnnouncementText = document.querySelector("[data-site-announcement-text]");
    const utilityStatus = document.querySelector("[data-utility-status]");
    let hiddenConfig = null;
    const hiddenPanel = document.querySelector("[data-hidden-section]");
    const hiddenSitesRoot = document.querySelector("[data-hidden-section-sites]");
    const hiddenEmpty = document.querySelector("[data-hidden-section-empty]");
    const hiddenExit = document.querySelector("[data-hidden-section-exit]");
    const hiddenName = document.querySelector("[data-hidden-section-name]");
    const hiddenWelcome = document.querySelector("[data-hidden-section-welcome]");
    const hiddenCount = document.querySelector("[data-hidden-section-count]");
    const hiddenEyebrow = document.querySelector("[data-hidden-section-eyebrow]");
    const hiddenTitleIcon = document.querySelector("[data-hidden-section-title-icon]");
    const hiddenExitLabel = document.querySelector("[data-hidden-section-exit-label]");
    const hiddenEmptyTitle = document.querySelector("[data-hidden-section-empty-title]");
    const hiddenEmptyMessage = document.querySelector("[data-hidden-section-empty-message]");
    const hiddenNotice = document.querySelector("[data-hidden-section-notice]");
    const resourceSearch = document.querySelector("[data-resource-search]");
    const resourceClear = document.querySelector("[data-resource-clear]");
    const resourceShortcut = document.querySelector("[data-resource-shortcut]");
    const privateTools = document.querySelector("[data-private-collection-tools]");
    const privateTypeFilter = document.querySelector("[data-private-type-filter]");
    const privateResultSummary = document.querySelector("[data-private-result-summary]");
    const usedCategories = new Set(data.sites.map(site => site.category));
    const visibleCategories = data.categories.filter(category => usedCategories.has(category.id));
    const categoryMap = new Map(visibleCategories.map((category) => [category.id, category]));
    const categoryAliases = new Map([["ppt", "software"]]);
    const siteMap = new Map(data.sites.map((site) => [site.id, site]));
    const validIds = new Set(siteMap.keys());
    const state = { terms: [], category: "all", view: "all", hidden: false, privateType: "all" };
    const defaultPrivateTypes = [
      { id: "all", name: "全部", icon: "fa-layer-group" },
      { id: "app", name: "已购应用", icon: "fa-mobile-alt" },
      { id: "website", name: "私人网站", icon: "fa-globe" },
      { id: "resource", name: "备用资源", icon: "fa-archive" },
      { id: "other", name: "未分类", icon: "fa-tags" }
    ];
    const appStoreRegionNames = { cn: "国区", us: "美区" };
    let scrollRequestToken = 0;
    let hiddenTransitionToken = 0;
    let normalScrollY = 0;
    let segmentedIndicatorFrame = 0;
    let selectedCardIndex = -1;
    let utilityResetTimer = 0;
    const entryDialog = document.querySelector("[data-entry-dialog]");
    const entryInput = entryDialog.querySelector("input");
    const entryStatus = entryDialog.querySelector("[role=status]");
    let pendingUnlock = null;
    let rejectedInput = false;
    let contentRevealObserver = null;
    let pressedCardBody = null;
    const revealedContentKeys = new Set();
    const now = new Date();
    const currentDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const normalSearchPlaceholder = "搜索网站、描述或分类…";
    const descriptionTooltip = document.createElement("div");
    descriptionTooltip.className = "site-description-tooltip";
    descriptionTooltip.hidden = true;
    descriptionTooltip.setAttribute("aria-hidden", "true");
    document.body.appendChild(descriptionTooltip);
    let tooltipAnchor = null;
    let tooltipTimer = 0;
    let descriptionFrame = 0;
    empty?.setAttribute("data-result-scroll-target", "empty");
    if (siteAnnouncement && siteAnnouncementText && data.announcement?.text) {
      siteAnnouncementText.textContent = data.announcement.text;
      siteAnnouncement.hidden = false;
    }

    const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent;
    for (const hint of [shortcut, resourceShortcut]) {
      if (hint) hint.textContent = /Mac|iPhone|iPad|iPod/i.test(platform) ? "⌘ K" : "Ctrl K";
    }

    function restoreUrlState() {
      const params = new URLSearchParams(window.location.search);
      const requestedQuery = params.get("q") || "";
      const query = requestedQuery;
      const requestedCategory = params.get("category") || "all";
      const category = categoryAliases.get(requestedCategory) || requestedCategory;
      const view = params.get("view") || "all";
      if (search) search.value = query;
      state.terms = core.queryTerms(query);
      state.category = category === "all" || categoryMap.has(category) ? category : "all";
      state.view = view === "history" ? "history" : "all";
    }

    function updateUrlState(historyMode = "replace") {
      const url = new URL(window.location.href);
      url.searchParams.delete("q");
      if (state.category !== "all") url.searchParams.set("category", state.category);
      else url.searchParams.delete("category");
      if (state.view !== "all") url.searchParams.set("view", state.view);
      else url.searchParams.delete("view");
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      if (historyMode === "push") window.history.pushState(window.history.state, "", nextUrl);
      else window.history.replaceState(window.history.state, "", nextUrl);
    }

    restoreUrlState();

    function updateViewNavigation() {
      const historyActive = state.view === "history";
      if (homeNavLink) {
        if (historyActive) homeNavLink.removeAttribute("aria-current");
        else homeNavLink.setAttribute("aria-current", "page");
      }
      if (historyNavLink) {
        if (historyActive) historyNavLink.setAttribute("aria-current", "page");
        else historyNavLink.removeAttribute("aria-current");
      }
    }

    let recentVisits = core.cleanRecentVisits(readJsonStorage(recentVisitsKey, []), validIds, 12);
    writeJsonStorage(recentVisitsKey, recentVisits);

    function ensureSegmentedIndicator(container) {
      if (!container) return null;
      const viewport = document.createElement("span");
      viewport.className = "indicator-viewport";
      viewport.setAttribute("aria-hidden", "true");
      const indicator = document.createElement("span");
      indicator.className = "segmented-indicator";
      indicator.dataset.segmentedIndicator = "";
      viewport.appendChild(indicator);
      container.parentElement.prepend(viewport);
      // Native scrolling must not animate with the selection transition.
      const syncScroll = () => indicator.style.left = `${-container.scrollLeft}px`;
      container.addEventListener("scroll", syncScroll, { passive: true });
      syncScroll();
      return indicator;
    }

    let privateChipObserver;
    const categoryIndicator = ensureSegmentedIndicator(categoryBar);
    const privateTypeIndicator = ensureSegmentedIndicator(privateTypeFilter);

    function updateSegmentedIndicator(container, indicator, animate = false) {
      if (!container || !indicator) return;
      const active = container.querySelector(".filter-chip.is-active");
      if (!active) {
        container.parentElement.classList.remove("has-segmented-indicator");
        return;
      }

      const shouldAnimate = animate && !reducedMotion && container.parentElement.classList.contains("has-segmented-indicator");
      indicator.classList.toggle("is-snapping", !shouldAnimate);
      const viewport = indicator.parentElement.getBoundingClientRect();
      const chip = active.getBoundingClientRect();
      const left = chip.left - viewport.left + container.scrollLeft;
      const start = active.matches(":first-of-type") ? 0 : left + 1;
      const edge = container.getBoundingClientRect().left - viewport.left;
      const end = left + chip.width + (active.matches(":last-of-type") ? edge : -1);
      indicator.style.left = `${-container.scrollLeft}px`;
      indicator.style.setProperty("--segmented-indicator-x", `${start}px`);
      indicator.style.setProperty("--segmented-indicator-width", `${Math.max(0, end - start)}px`);
      container.parentElement.classList.add("has-segmented-indicator");
      if (!shouldAnimate) {
        void indicator.offsetWidth;
        indicator.classList.remove("is-snapping");
      }
    }

    function scheduleSegmentedIndicators() {
      window.cancelAnimationFrame(segmentedIndicatorFrame);
      segmentedIndicatorFrame = window.requestAnimationFrame(() => {
        updateSegmentedIndicator(categoryBar, categoryIndicator);
        updateSegmentedIndicator(privateTypeFilter, privateTypeIndicator);
      });
    }

    function createButton(label, value, type, count, iconClass = "") {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "filter-chip";
      if (iconClass) {
        const buttonIcon = document.createElement("i");
        buttonIcon.className = `fas ${iconClass}`;
        buttonIcon.setAttribute("aria-hidden", "true");
        button.appendChild(buttonIcon);
      }
      const buttonLabel = document.createElement("span");
      buttonLabel.textContent = label;
      button.appendChild(buttonLabel);
      if (Number.isInteger(count)) {
        const countLabel = document.createElement("span");
        countLabel.className = "filter-chip-count";
        countLabel.textContent = String(count);
        const countDescription = document.createElement("span");
        countDescription.className = "sr-only";
        bind(countDescription, () => " " + (lang.locale === "en" && count === 1 ? "site" : t("个网站")));
        countLabel.appendChild(countDescription);
        button.appendChild(countLabel);
      }
      button.dataset[type] = value;
      button.setAttribute("aria-pressed", String(value === "all"));
      return button;
    }

    function updatePressed(container, key, activeValue, animate) {
      if (!container) return;
      const attributeKey = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      container.querySelectorAll(`[data-${attributeKey}]`).forEach((button) => {
        const active = button.dataset[key] === activeValue;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      const indicator = container === privateTypeFilter ? privateTypeIndicator : categoryIndicator;
      updateSegmentedIndicator(container, indicator, Boolean(animate));
    }

    function privateTypeDefinitions() {
      const world = hiddenConfig?.id === "new-world";
      const configured = world ? hiddenConfig.resourceTypes : hiddenConfig?.privateTypes;
      const fallback = world ? [defaultPrivateTypes[0], { id: "resource", name: "资源", icon: "fa-folder-open" }] : defaultPrivateTypes;
      const used = new Set((hiddenConfig?.sites || []).map(hiddenCategory));
      return (configured || fallback).filter(item => item.id === "all" || used.has(item.id));
    }

    function hiddenCategory(site) {
      return hiddenConfig?.id === "new-world" ? site.hiddenCategoryId || "resource" : site.privateType || "other";
    }

    function trackVisit(siteId) {
      recentVisits = [
        { id: siteId, visitedAt: Date.now() },
        ...recentVisits.filter((entry) => entry.id !== siteId)
      ].slice(0, 12);
      writeJsonStorage(recentVisitsKey, recentVisits);
    }

    function reportSiteClick(siteId) {
      fetch("./api/public/click", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId })
      }).catch(() => {});
    }

    function matchesView(site) {
      if (state.view === "history") return recentVisits.some((entry) => entry.id === site.id);
      return true;
    }

    const searchIndex = new Map();
    function filteredSites() {
      const scores = new Map();
      const sites = data.sites.filter((site) => {
        if (state.category !== "all" && site.category !== state.category) return false;
        if (!matchesView(site)) return false;
        if (!state.terms.length) return true;
        if (!searchIndex.has(site)) {
          searchIndex.set(site, core.searchEntry(site, categoryMap.get(site.category)?.name || ""));
        }
        const score = core.searchScore(searchIndex.get(site), state.terms);
        scores.set(site, score);
        return score >= 0;
      });

      if (state.view === "history") {
        const order = new Map(recentVisits.map((entry, index) => [entry.id, index]));
        sites.sort((a, b) => order.get(a.id) - order.get(b.id));
      } else if (state.terms.length) {
        sites.sort((a, b) => scores.get(b) - scores.get(a));
      }
      return sites;
    }

    function appendHighlightedText(node, value) {
      core.highlightSegments(value, state.terms).forEach((segment) => {
        if (!segment.match) {
          node.appendChild(document.createTextNode(segment.text));
          return;
        }
        const mark = document.createElement("mark");
        mark.className = "search-mark";
        mark.textContent = segment.text;
        node.appendChild(mark);
      });
    }

    function markContentReveal(element, key, delay = 0) {
      element.classList.add("content-reveal");
      element.dataset.contentRevealKey = key;
      element.style.setProperty("--content-reveal-delay", `${delay}ms`);
      if (reducedMotion || revealedContentKeys.has(key)) {
        element.classList.add("is-content-revealed");
      }
    }

    function revealContentTarget(target, immediate = false) {
      if (!target.isConnected) return;
      revealedContentKeys.add(target.dataset.contentRevealKey);
      if (immediate) target.classList.add("is-content-reveal-immediate");
      target.classList.add("is-content-revealed");
      if (immediate) {
        window.requestAnimationFrame(() => target.classList.remove("is-content-reveal-immediate"));
      }
    }

    // Allow one row for the reveal offset and mobile browser toolbar changes.
    const revealAhead = 160;

    function isContentTargetInitiallyVisible(target) {
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      return rect.bottom > 0 && rect.top < window.innerHeight + revealAhead;
    }

    function refreshContentReveals() {
      contentRevealObserver?.disconnect();
      contentRevealObserver = null;
      const targets = Array.from(document.querySelectorAll(".content-reveal:not(.is-content-revealed)"));
      if (!targets.length) return;
      if (reducedMotion || typeof window.IntersectionObserver !== "function") {
        targets.forEach((target) => revealContentTarget(target, true));
        return;
      }

      const initiallyVisibleTargets = targets.filter(isContentTargetInitiallyVisible);
      initiallyVisibleTargets.forEach((target) => revealContentTarget(target, true));
      const observedTargets = targets.filter((target) => !target.classList.contains("is-content-revealed"));
      if (!observedTargets.length) return;

      contentRevealObserver = new IntersectionObserver((entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const target = entry.target;
          observer.unobserve(target);
          window.requestAnimationFrame(() => revealContentTarget(target));
        });
      }, { rootMargin: `0px 0px ${revealAhead}px 0px` });
      observedTargets.forEach((target) => contentRevealObserver.observe(target));
    }

    function hasFullDescription(description) {
      return description.clientHeight > 0 && (description.hasAttribute("data-full-text") || description.scrollHeight > description.clientHeight ||
        description.scrollWidth > description.clientWidth);
    }

    function refreshDescriptionTriggers() {
      if (descriptionFrame) return;
      descriptionFrame = window.requestAnimationFrame(() => {
        descriptionFrame = 0;
        const cardsRoot = state.hidden ? hiddenSitesRoot : gridRoot;
        if (!cardsRoot) return;
        const descriptions = Array.from(cardsRoot.querySelectorAll(".site-card-description"));
        const triggers = descriptions.map(hasFullDescription);
        descriptions.forEach((description, index) => {
          if (triggers[index]) description.tabIndex = 0;
          else description.removeAttribute("tabindex");
        });
      });
    }

    function closeDescriptionTooltip() {
      window.clearTimeout(tooltipTimer);
      tooltipTimer = 0;
      tooltipAnchor = null;
      descriptionTooltip.hidden = true;
      descriptionTooltip.textContent = "";
    }

    function positionDescriptionTooltip() {
      const rect = tooltipAnchor.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const inset = 8;
      const topEdge = Math.max(inset, siteHeader?.getBoundingClientRect().bottom || 0,
        state.hidden ? 0 : categoryShell?.getBoundingClientRect().bottom || 0);
      if (rect.bottom <= topEdge || rect.top >= height || !hasFullDescription(tooltipAnchor)) {
        closeDescriptionTooltip();
        return;
      }
      const tooltipWidth = descriptionTooltip.offsetWidth;
      const tooltipHeight = descriptionTooltip.offsetHeight;
      const below = rect.bottom + 4;
      const above = rect.top - tooltipHeight - 4;
      const top = below + tooltipHeight <= height - inset || above < topEdge ? below : above;
      descriptionTooltip.style.left = `${Math.max(inset, Math.min(rect.left, width - tooltipWidth - inset))}px`;
      descriptionTooltip.style.top = `${Math.max(topEdge, Math.min(top, height - tooltipHeight - inset))}px`;
    }

    function showDescriptionTooltip(description) {
      closeDescriptionTooltip();
      if (!description.isConnected || !hasFullDescription(description)) return;
      tooltipAnchor = description;
      descriptionTooltip.textContent = description.dataset.fullText || description.textContent;
      descriptionTooltip.hidden = false;
      positionDescriptionTooltip();
    }

    function bindDescriptionTooltip(description) {
      description.addEventListener("pointerenter", (event) => {
        if (event.pointerType !== "mouse" || !hasFullDescription(description)) return;
        if (tooltipAnchor === description) {
          window.clearTimeout(tooltipTimer);
          tooltipTimer = 0;
          return;
        }
        closeDescriptionTooltip();
        tooltipTimer = window.setTimeout(() => showDescriptionTooltip(description), 450);
      });
      description.addEventListener("pointerleave", (event) => {
        if (event.pointerType !== "mouse") return;
        if (tooltipAnchor === description) {
          tooltipTimer = window.setTimeout(closeDescriptionTooltip, 150);
        } else if (!tooltipAnchor) {
          closeDescriptionTooltip();
        }
      });
      description.addEventListener("focus", () => {
        if (description.matches(":focus-visible")) showDescriptionTooltip(description);
      });
      description.addEventListener("blur", () => {
        if (tooltipAnchor === description) closeDescriptionTooltip();
      });
      description.addEventListener("click", () => {
        if (tooltipAnchor === description) closeDescriptionTooltip();
        else showDescriptionTooltip(description);
      });
    }

    function createSiteCard(site, options = {}) {
      const hiddenCard = options.hidden === true;
      const cardActions = core.siteActions(site);
      const hasCardActions = cardActions.length > 0;
      const dualLinkCard = cardActions.length === 2;
      const article = document.createElement("article");
      article.className = "site-card";
      article.dataset.siteId = site.id;
      article.classList.toggle("has-card-actions", hasCardActions);
      article.classList.toggle("has-single-action", cardActions.length === 1);
      article.classList.toggle("has-dual-links", dualLinkCard);
      article.classList.toggle("is-under-review", site.maintenanceStatus === "review");
      article.classList.toggle("is-unavailable", site.maintenanceStatus === "unavailable");
      markContentReveal(
        article,
        `card:${hiddenCard ? "hidden" : "normal"}:${site.id}`,
        Math.min(Number(options.revealIndex) || 0, 2) * 50
      );

      const cardBody = document.createElement("div");
      cardBody.className = "site-card-link";

      const siteCategory = options.category || categoryMap.get(site.category);
      const iconBox = document.createElement("span");
      iconBox.className = "site-icon";
      iconBox.setAttribute("aria-hidden", "true");
      const icon = document.createElement("i");
      icon.className = `fas ${siteCategory?.icon || "fa-link"}`;
      iconBox.appendChild(icon);

      const copy = document.createElement("div");
      copy.className = "site-card-copy";
      const titleRow = document.createElement("div");
      titleRow.className = "site-card-title-row";
      const title = document.createElement("strong");
      title.className = "site-card-title";
      appendHighlightedText(title, site.name);
      const description = document.createElement("p");
      description.className = "site-card-description";
      const summary = hiddenCard ? site.description : core.shortDescription(site.description);
      const showMatch = summary !== site.description && state.terms.some((term) =>
        core.normalize(site.description).includes(term) && !core.normalize(summary).includes(term));
      if (!showMatch && summary !== site.description) {
        description.dataset.fullText = site.description;
        description.setAttribute("aria-label", site.description);
        description.setAttribute("role", "button");
        description.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          description.click();
        });
      }
      appendHighlightedText(description, showMatch ? site.description : summary);
      bindDescriptionTooltip(description);
      const meta = document.createElement("span");
      meta.className = "site-card-meta";
      if (!hiddenCard) {
        const category = document.createElement("span");
        category.className = "site-card-category";
        category.textContent = siteCategory?.name || site.category;
        meta.appendChild(category);
      } else if (options.privateCollection === true) {
        const metadata = site.privateType === "app"
          ? [appStoreRegionNames[site.appStoreRegion] || "地区未设置"]
          : [];
        metadata.forEach((label) => {
          const badge = document.createElement("span");
          badge.className = "site-card-private-meta";
          bind(badge, label);
          meta.appendChild(badge);
        });
      }
      let newBadge = null;
      if (!hiddenCard && core.isNewSite(site.addedAt, currentDay, 14)) {
        newBadge = document.createElement("span");
        newBadge.className = "site-card-new";
        newBadge.textContent = "NEW";
        bind(newBadge, "最近收录", "aria-label");
      }
      if (site.maintenanceStatus === "review" || site.maintenanceStatus === "unavailable") {
        const maintenanceBadge = document.createElement("span");
        maintenanceBadge.className = `site-card-maintenance is-${site.maintenanceStatus}`;
        bind(maintenanceBadge, site.maintenanceStatus === "review" ? "待复查" : "临时失效");
        meta.appendChild(maintenanceBadge);
      }
      titleRow.appendChild(title);
      if (newBadge) titleRow.appendChild(newBadge);
      copy.append(titleRow, description);
      if (meta.childElementCount) copy.appendChild(meta);
      cardBody.append(iconBox, copy);
      if (hasCardActions) {
        const actions = document.createElement("div");
        actions.className = "site-card-actions";
        cardActions.forEach((action, index) => {
          const actionLink = document.createElement(site.maintenanceStatus === "unavailable" ? "span" : action.copyText ? "button" : "a");
          actionLink.className = "site-card-action";
          const label = document.createElement("span");
          const automatic = site.autoLabels === "both" || site.autoLabels === (index ? "secondary" : "primary");
          const custom = !automatic && (index ? site.secondaryUrlLabel : site.urlLabel || site.singleLabel);
          const actionText = () => custom ? action.label : t(action.label);
          bind(label, actionText);
          const icon = document.createElement("i");
          icon.className = action.copyText ? "fas fa-copy" : "fas fa-external-link-alt";
          icon.setAttribute("aria-hidden", "true");
          actionLink.append(icon, label);
          bind(actionLink, actionText, "title");
          if (site.maintenanceStatus === "unavailable") {
            actionLink.classList.add("is-disabled");
            actionLink.setAttribute("aria-disabled", "true");
            bind(actionLink, "该链接当前临时失效", "title");
          } else if (action.copyText) {
            actionLink.type = "button";
            actionLink.setAttribute("aria-live", "polite");
            let feedback;
            actionLink.addEventListener("click", async () => {
              clearTimeout(feedback);
              bind(label, actionText);
              try {
                await navigator.clipboard.writeText(action.copyText);
              } catch {
                // A clipboard permission prompt may outlive the card or the unlocked session.
                if (!actionLink.isConnected || document.querySelector(".manual-copy[open]")) return;
                // A prompt is single-line and would strip line breaks from configuration files.
                const dialog = document.createElement("dialog");
                dialog.className = "manual-copy";
                bind(dialog, "手动复制", "aria-label");
                const text = document.createElement("textarea");
                text.readOnly = true;
                text.value = action.copyText;
                bind(text, "待复制文本", "aria-label");
                const close = document.createElement("button");
                close.type = "button";
                bind(close, "关闭");
                close.addEventListener("click", () => dialog.close());
                dialog.addEventListener("close", () => dialog.remove(), { once: true });
                dialog.append(t("浏览器未允许自动复制，请手动复制。"), text, close);
                // Removing the private card on lock also removes its manual copy dialog.
                article.append(dialog);
                dialog.showModal();
                text.select();
                return;
              }
              bind(label, "已复制 ✓");
              feedback = setTimeout(() => { bind(label, actionText); }, 1500);
              if (!hiddenCard) { trackVisit(site.id); reportSiteClick(site.id); }
            });
          } else {
            actionLink.href = action.url;
            actionLink.target = "_blank";
            actionLink.rel = "noopener noreferrer";
            bind(actionLink, () => t("通过{0}打开 {1}", actionText(), site.name), "aria-label");
            if (!hiddenCard) actionLink.addEventListener("click", () => { trackVisit(site.id); reportSiteClick(site.id); });
          }
          actions.appendChild(actionLink);
        });
        cardBody.appendChild(actions);
      }
      article.appendChild(cardBody);
      return article;
    }

    function resetKeyboardSelection() {
      selectedCardIndex = -1;
      document.querySelectorAll(".site-card.is-keyboard-selected").forEach((card) => {
        card.classList.remove("is-keyboard-selected");
      });
    }

    function activeCardRoot() {
      return state.hidden ? hiddenSitesRoot : gridRoot;
    }

    function moveKeyboardSelection(direction) {
      const cards = Array.from(activeCardRoot()?.querySelectorAll(".site-card") || []);
      if (!cards.length) return;
      cards.forEach((card) => card.classList.remove("is-keyboard-selected"));
      selectedCardIndex = selectedCardIndex < 0
        ? (direction > 0 ? 0 : cards.length - 1)
        : (selectedCardIndex + direction + cards.length) % cards.length;
      const card = cards[selectedCardIndex];
      card.classList.add("is-keyboard-selected");
      card.scrollIntoView({ block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
      const siteName = card.querySelector(".site-card-title")?.textContent?.trim();
      if (siteName) {
        announceUtility(t("已选择 {0}，按 Enter 选择操作按钮", siteName));
      }
    }

    function openKeyboardSelection() {
      const cards = Array.from(activeCardRoot()?.querySelectorAll(".site-card") || []);
      const card = cards[selectedCardIndex];
      const firstAction = card?.querySelector(".site-card-action:not(.is-disabled)");
      if (firstAction) {
        firstAction.focus();
        announceUtility(t("已聚焦 {0} 按钮，按 Enter {1}", firstAction.textContent, t(firstAction.matches("button") ? "复制" : "打开")));
      } else if (card) {
        announceUtility(t("这张卡片当前临时失效，暂时无法打开"));
      }
    }

    function createGroup(category, sites) {
      const section = document.createElement("section");
      section.className = "site-group";
      section.id = `category-${category.id}`;
      const heading = document.createElement("h3");
      heading.className = "group-heading";
      heading.dataset.resultScrollTarget = category.id;
      markContentReveal(heading, `heading:${category.id}`);
      const icon = document.createElement("i");
      icon.className = `fas ${category.icon}`;
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.textContent = category.name;
      const count = document.createElement("span");
      count.className = "group-count";
      count.textContent = String(sites.length);
      const grid = document.createElement("div");
      grid.className = "site-grid";
      sites.forEach((site, index) => grid.appendChild(createSiteCard(site, { revealIndex: index })));
      heading.append(icon, label, count);
      section.append(heading, grid);
      return section;
    }

    function createPrivateTypeGroup(type, sites) {
      const section = document.createElement("section");
      section.className = "site-group private-type-group";
      section.id = `private-type-${type.id}`;
      const heading = document.createElement("h3");
      heading.className = "group-heading";
      heading.dataset.resultScrollTarget = `private-${type.id}`;
      markContentReveal(heading, `private-heading:${type.id}`);
      const icon = document.createElement("i");
      icon.className = `fas ${type.icon}`;
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.textContent = type.name;
      const count = document.createElement("span");
      count.className = "group-count";
      count.textContent = String(sites.length);
      const grid = document.createElement("div");
      grid.className = "site-grid";
      sites.forEach((site, index) => {
        grid.appendChild(createSiteCard(site, {
          hidden: true,
          privateCollection: true,
          category: type,
          revealIndex: index
        }));
      });
      heading.append(icon, label, count);
      section.append(heading, grid);
      return section;
    }

    function updateEmptyState(siteCount) {
      if (!empty) return;
      empty.classList.toggle("is-visible", siteCount === 0);
      if (siteCount !== 0) return;
      if (state.view === "history" && !state.terms.length && state.category === "all") {
        if (emptyTitle) bind(emptyTitle, "还没有最近访问记录");
        if (emptyMessage) bind(emptyMessage, "打开一个网站后，它会安全地保存在当前浏览器中。");
      } else {
        if (emptyTitle) bind(emptyTitle, "没有找到匹配的网站");
        if (emptyMessage) bind(emptyMessage, "试试更短的关键词，或切换到“全部”分类。");
      }
    }

    function render() {
      closeDescriptionTooltip();
      scrollRequestToken += 1;
      resetKeyboardSelection();
      updateViewNavigation();
      const sites = filteredSites();
      const fragment = document.createDocumentFragment();
      gridRoot.replaceChildren();
      gridRoot.classList.toggle("hide-card-categories", state.view === "all" && !state.terms.length);

      if (state.view === "history" && sites.length) {
        fragment.appendChild(createGroup({ id: "history", name: "最近访问", icon: "fa-history" }, sites));
      } else {
        const groups = new Map();
        for (const site of sites) {
          if (!groups.has(site.category)) groups.set(site.category, []);
          groups.get(site.category).push(site);
        }
        const ids = state.terms.length ? groups.keys() : categoryMap.keys();
        for (const id of ids) {
          if (groups.has(id) && categoryMap.has(id)) fragment.appendChild(createGroup(categoryMap.get(id), groups.get(id)));
        }
      }

      gridRoot.appendChild(fragment);
      refreshDescriptionTriggers();
      refreshContentReveals();
      updateEmptyState(sites.length);
      const showHistoryControls = state.view === "history";
      if (returnHome) returnHome.hidden = !showHistoryControls;
      if (clearRecent) clearRecent.hidden = !showHistoryControls || recentVisits.length === 0;
      syncContentUtilities();
      if (result) {
        const matchedCategories = new Set(sites.map((site) => site.category)).size;
        if (state.terms.length || state.category !== "all" || state.view !== "all") {
          const count = document.createElement("strong");
          count.textContent = sites.length;
          const total = data.sites.length;
          result.replaceChildren(bind(document.createTextNode(""), () => t("找到") + " "), count,
            bind(document.createTextNode(""), () => t(" / {0} 个站点 · 涉及 {1} 个板块", total, matchedCategories)));
        } else {
          result.replaceChildren(bind(document.createTextNode(""), () => t("{0} 个站点 · {1} 个分类", data.sites.length, visibleCategories.length)));
        }
      }
    }

    function renderHiddenSection(animatePrivateType = false) {
      if (!hiddenConfig || !hiddenSitesRoot) return;
      closeDescriptionTooltip();
      const allSites = Array.isArray(hiddenConfig.sites) ? hiddenConfig.sites : [];
      const isPrivate = hiddenConfig.id === "private-collection";
      const privateTypes = privateTypeDefinitions();
      if (!privateTypes.some(type => type.id === state.privateType)) state.privateType = "all";
      const terms = core.queryTerms(resourceSearch.value);
      const sites = allSites.filter(site => {
        const id = hiddenCategory(site);
        if (state.privateType !== "all" && id !== state.privateType) return false;
        return !terms.length || core.siteMatchesTerms(site, privateTypes.find(c => c.id === id)?.name || "", terms);
      });
      const groupPrivateSites = isPrivate && state.privateType === "all";
      const fragment = document.createDocumentFragment();
      if (groupPrivateSites) {
        privateTypes.filter((type) => type.id !== "all").forEach((type) => {
          const typeSites = sites.filter((site) => hiddenCategory(site) === type.id);
          if (typeSites.length) fragment.appendChild(createPrivateTypeGroup(type, typeSites));
        });
      } else {
        sites.forEach((site, index) => {
          const category = privateTypes.find(type => type.id === hiddenCategory(site)) || hiddenConfig;
          fragment.appendChild(createSiteCard(site, { hidden: true, privateCollection: isPrivate, category, revealIndex: index }));
        });
      }
      hiddenSitesRoot.classList.toggle("is-grouped-private", groupPrivateSites);
      hiddenSitesRoot.replaceChildren(fragment);
      refreshDescriptionTriggers();
      refreshContentReveals();
      if (hiddenEmpty) hiddenEmpty.hidden = sites.length > 0;
      if (hiddenCount) hiddenCount.textContent = String(allSites.length);
      if (hiddenName) hiddenName.textContent = hiddenConfig.name;
      if (hiddenWelcome) hiddenWelcome.textContent = hiddenConfig.welcome;
      if (hiddenEyebrow) hiddenEyebrow.textContent = hiddenConfig.eyebrow || "SECRET COLLECTION";
      if (hiddenExitLabel) {
        const name = hiddenConfig.name;
        bind(hiddenExitLabel, () => t("退出{0}", name));
      }
      if (hiddenNotice) hiddenNotice.hidden = isPrivate;
      const emptyType = allSites.length > 0;
      if (hiddenEmptyTitle) bind(hiddenEmptyTitle, emptyType
        ? "没有匹配的卡片"
        : isPrivate ? "暂时还没有个人收藏" : "暂时还没有隐藏资源");
      if (hiddenEmptyMessage) bind(hiddenEmptyMessage, emptyType
        ? "请尝试其他关键词或分类。"
        : isPrivate ? "添加的收藏会在这里显示。" : "添加的资源会在这里显示。");
      if (privateTools) {
        privateTools.hidden = false;
        privateTools.setAttribute("aria-hidden", "false");
        resourceClear.classList.toggle("is-visible", Boolean(resourceSearch.value));
        resourceShortcut.hidden = Boolean(resourceSearch.value);
      }
      if (privateTypeFilter) {
        const typeCounts = privateTypes.map((type) => type.id === "all" ? allSites.length : allSites.filter((site) => hiddenCategory(site) === type.id).length);
        const filterSignature = JSON.stringify(privateTypes.map((type, index) => [type.id, type.name, type.icon, typeCounts[index]]));
        const shouldRebuildFilter = privateTypeFilter.dataset.privateTypeSignature !== filterSignature;
        if (shouldRebuildFilter) {
          const buttons = privateTypes.map((type, index) => {
            const button = createButton(type.name, type.id, "privateType", typeCounts[index], type.icon);
            return button;
          });
          privateChipObserver?.disconnect();
          privateTypeFilter.replaceChildren(...buttons);
          buttons.forEach(button => privateChipObserver?.observe(button));
          privateTypeFilter.dataset.privateTypeSignature = filterSignature;
          privateTypeFilter.scrollLeft = 0;
        }
        updatePressed(privateTypeFilter, "privateType", state.privateType, animatePrivateType && !shouldRebuildFilter);
      }
      if (privateResultSummary) bind(privateResultSummary, () => t("显示 {0} / {1} 项", sites.length, allSites.length));
      if (hiddenTitleIcon) hiddenTitleIcon.className = `fas ${hiddenConfig.icon || "fa-door-open"}`;
    }

    // Match the server's whitespace and length rules without persisting the input.
    function unlockCandidate(value) {
      const candidate = value.trim().replace(/\s+/g, " ");
      return candidate.length <= 64 ? candidate : "";
    }

    let dismissEntryNotice = null;
    function showEntryNotice({ notice, token }) {
      const controller = new AbortController();
      const decide = accept => fetch("./api/public/hidden/confirm", {
        method: "POST", credentials: "same-origin",
        signal: accept ? controller.signal : undefined, keepalive: !accept,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, accept })
      });
      const dismiss = window.SakuraEntryNotice.show(notice, async accept => {
        if (!accept) {
          controller.abort();
          window.clearTimeout(timer);
          dismissEntryNotice = null;
          decide(false).catch(() => {});
          return;
        }
        const response = await decide(true);
        const result = await response.json();
        if (controller.signal.aborted || !response.ok || result.data?.id !== "new-world" || !Array.isArray(result.data.sites)) {
          throw new Error("无法进入");
        }
        return () => {
          window.clearTimeout(timer);
          dismissEntryNotice = null;
          hiddenConfig = result.data;
          enterHiddenSection();
        };
      });
      dismissEntryNotice = dismiss;
      const timer = window.setTimeout(() => {
        dismiss();
        announceUtility(t("提示已过期，请重新输入密码"));
      }, 300000);
    }

    async function unlockHiddenSection(value) {
      const candidate = unlockCandidate(value);
      if (!entryDialog.open || state.hidden || pendingUnlock || rejectedInput) return;
      if (!candidate) {
        bind(entryStatus, "请输入 1 至 64 个字符的密码");
        return;
      }
      bind(entryStatus, "正在验证…");
      const controller = new AbortController();
      pendingUnlock = controller;
      try {
        const response = await fetch("./api/public/hidden", {
          method: "POST",
          credentials: "same-origin",
          signal: controller.signal,
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ passphrase: candidate })
        });
        const payload = await response.json();
        if (controller.signal.aborted || !entryDialog.open || entryInput.value !== value) return;
        if (response.status === 403) {
          bind(entryStatus, "密码不正确，请重试");
          rejectedInput = true;
          return;
        }
        if (response.status === 429) {
          bind(entryStatus, "尝试次数过多，请稍后再试");
          return;
        }
        if (response.ok && payload?.notice && payload.token) {
          closeEntryDialog();
          showEntryNotice(payload);
          return;
        }
        if (!response.ok || !Array.isArray(payload?.data?.sites)) {
          bind(entryStatus, "暂时无法验证，请稍后重试");
          return;
        }
        closeEntryDialog();
        hiddenConfig = payload.data;
        enterHiddenSection();
      } catch {
        if (!controller.signal.aborted) bind(entryStatus, "暂时无法验证，请稍后重试");
      } finally {
        if (pendingUnlock === controller) pendingUnlock = null;
      }
    }

    function cancelPendingHiddenUnlock() {
      pendingUnlock?.abort();
      pendingUnlock = null;
      rejectedInput = false;
    }

    function closeEntryDialog() {
      dismissEntryNotice?.();
      cancelPendingHiddenUnlock();
      entryInput.value = "";
      bind(entryStatus, "");
      if (entryDialog.open) entryDialog.close();
    }

    function openEntryDialog() {
      if (entryDialog.open || dismissEntryNotice) return;
      document.querySelector("[data-menu-toggle]")?.focus({ preventScroll: true });
      if (data.source === "snapshot") {
        announceUtility(t("当前使用备用列表，隐藏空间暂不可用，请刷新后重试"));
        return;
      }
      closeDescriptionTooltip();
      entryDialog.showModal();
      entryInput.focus();
    }

    document.querySelector("[data-entry-open]").addEventListener("click", () => {
      if (state.hidden) exitHiddenSection();
      openEntryDialog();
    });

    entryDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeEntryDialog();
    });
    let backdropPressed = false;
    entryDialog.addEventListener("pointerdown", (event) => {
      backdropPressed = event.target === entryDialog;
    });
    entryDialog.addEventListener("click", (event) => {
      if ((backdropPressed && event.target === entryDialog) || event.target.closest("[data-entry-close]")) {
        closeEntryDialog();
      }
      backdropPressed = false;
    });
    entryDialog.addEventListener("submit", (event) => {
      event.preventDefault();
      unlockHiddenSection(entryInput.value);
    });
    entryInput.addEventListener("input", () => {
      cancelPendingHiddenUnlock();
      bind(entryStatus, "");
    });

    const idleLimit = 15 * 60 * 1000;
    let idleDeadline = 0;
    let idleTimer;

    function checkHiddenIdle() {
      if (!state.hidden) return;
      const remaining = idleDeadline - Date.now();
      if (remaining <= 0) return exitHiddenSection();
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(checkHiddenIdle, remaining);
    }

    function recordHiddenActivity(event) {
      if (!state.hidden || !event.isTrusted || document.hidden) return;
      const now = Date.now();
      if (now >= idleDeadline) return exitHiddenSection();
      // The pending timer checks the updated deadline, even after tab suspension.
      idleDeadline = now + idleLimit;
    }

    for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchmove"]) {
      document.addEventListener(type, recordHiddenActivity, { capture: true, passive: true });
    }
    document.addEventListener("visibilitychange", checkHiddenIdle);
    window.addEventListener("pageshow", checkHiddenIdle);
    window.addEventListener("focus", checkHiddenIdle);

    function enterHiddenSection() {
      if (!hiddenConfig || !hiddenPanel || state.hidden) return;
      const isPrivate = hiddenConfig.id === "private-collection";
      resourceSearch.value = "";
      resourceSearch.disabled = false;
      bind(resourceSearch, isPrivate ? "搜索收藏、描述或分类…" : "搜索资源、描述或分类…", "placeholder");
      bind(resourceSearch, isPrivate ? "搜索私人收藏" : "搜索隐藏资源", "aria-label");
      normalScrollY = window.scrollY;
      state.hidden = true;
      idleDeadline = Date.now() + idleLimit;
      checkHiddenIdle();
      state.terms = [];
      state.privateType = "all";
      hiddenTransitionToken += 1;
      scrollRequestToken += 1;
      resetKeyboardSelection();
      if (search) {
        search.value = "";
        search.readOnly = true;
        const name = hiddenConfig.name;
        bind(search, () => t("已进入{0}", name), "placeholder");
      }
      clear?.classList.remove("is-visible");
      if (shortcut) shortcut.hidden = true;
      root.classList.add("is-hidden-world");
      hiddenPanel.hidden = false;
      renderHiddenSection();
      updateUrlState();

      const token = hiddenTransitionToken;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (!state.hidden || token !== hiddenTransitionToken) return;
          const offset = visibleStickyHeight(siteHeader) + 18;
          const top = window.scrollY + hiddenPanel.getBoundingClientRect().top - offset;
          window.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? "auto" : "smooth" });
        });
      });
    }

    function exitHiddenSection() {
      if (!state.hidden) return;
      leaveHiddenSectionForNavigation();
      updateUrlState();
      render();

      const token = hiddenTransitionToken;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (state.hidden || token !== hiddenTransitionToken) return;
          window.scrollTo({ top: Math.max(0, normalScrollY), behavior: reducedMotion ? "auto" : "smooth" });
        });
      });
    }

    // Defer filtering until the IME commits. Some browsers also send a final input event.
    function listenForSearch(input, apply) {
      let composing = false;
      const finish = () => {
        composing = false;
        apply();
      };
      input.addEventListener("compositionstart", () => { composing = true; });
      input.addEventListener("compositionend", finish);
      input.addEventListener("blur", () => { if (composing) finish(); });
      input.addEventListener("input", event => {
        if (!composing && !event.isComposing) apply();
      });
    }

    listenForSearch(resourceSearch, () => {
      if (state.hidden) renderHiddenSection();
    });

    function clearResourceSearch() {
      resourceSearch.value = "";
      renderHiddenSection();
      resourceSearch.focus();
    }
    resourceClear.addEventListener("click", clearResourceSearch);

    privateTypeFilter?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-private-type]");
      if (!button) return;
      state.privateType = privateTypeDefinitions().some((type) => type.id === button.dataset.privateType) ? button.dataset.privateType : "all";
      renderHiddenSection(true);
      centerCategoryButton(button, privateTypeFilter);
    });

    function visibleStickyHeight(element) {
      if (!element) return 0;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (style.display === "none" || style.visibility === "hidden" || rect.height <= 0) return 0;
      return style.position === "sticky" || style.position === "fixed" ? rect.height : 0;
    }

    function activeResultTarget() {
      if (state.view === "history" && contentUtilities) return contentUtilities;
      if (categorySummary) return categorySummary;
      if (accessNotice) return accessNotice;
      if (empty?.classList.contains("is-visible")) return empty;
      const headings = Array.from(gridRoot.querySelectorAll("[data-result-scroll-target]"));
      if (state.category !== "all") {
        return headings.find((heading) => heading.dataset.resultScrollTarget === state.category) || headings[0] || null;
      }
      return headings[0] || null;
    }

    function centerCategoryButton(button, container = categoryBar) {
      if (!container || !button || !window.matchMedia("(max-width: 768px), (hover: none) and (pointer: coarse)").matches) return;
      const maxScrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
      const targetLeft = button.offsetLeft - (container.clientWidth - button.offsetWidth) / 2;
      const nextLeft = Math.min(maxScrollLeft, Math.max(0, targetLeft));
      container.scrollTo({
        left: nextLeft,
        behavior: reducedMotion ? "auto" : "smooth"
      });
    }

    function scheduleResultScroll() {
      const token = ++scrollRequestToken;
      window.scrollTo({ top: window.scrollY, behavior: "auto" });
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (token !== scrollRequestToken) return;
          const target = activeResultTarget();
          if (!target) return;
          const visualGap = 10;
          const offset = visibleStickyHeight(siteHeader) + visibleStickyHeight(categoryShell) + visualGap;
          root.style.setProperty("--result-scroll-offset", `${offset}px`);
          const targetTop = window.scrollY + target.getBoundingClientRect().top - offset;
          window.scrollTo({
            top: Math.max(0, targetTop),
            behavior: reducedMotion ? "auto" : "smooth"
          });
        });
      });
    }

    function leaveHiddenSectionForNavigation() {
      closeEntryDialog();
      if (!state.hidden) return;
      closeDescriptionTooltip();
      clearPressedCardIcon();
      resetKeyboardSelection();
      window.clearTimeout(utilityResetTimer);
      if (utilityStatus) utilityStatus.textContent = "";
      contentRevealObserver?.disconnect();
      contentRevealObserver = null;
      for (const key of revealedContentKeys) {
        if (key.startsWith("card:hidden:") || key.startsWith("private-heading:")) revealedContentKeys.delete(key);
      }
      window.clearTimeout(idleTimer);
      idleDeadline = 0;
      state.hidden = false;
      state.terms = [];
      state.privateType = "all";
      hiddenTransitionToken += 1;
      root.classList.remove("is-hidden-world");
      if (hiddenPanel) hiddenPanel.hidden = true;
      hiddenSitesRoot?.replaceChildren();
      hiddenConfig = null;
      resourceSearch.disabled = true;
      resourceSearch.value = "";
      lang.raw(resourceSearch, "", "placeholder");
      resourceSearch.removeAttribute("placeholder");
      bind(resourceSearch, "搜索当前板块", "aria-label");
      resourceClear.classList.remove("is-visible");
      resourceShortcut.hidden = false;
      if (shortcut) shortcut.hidden = false;
      hiddenSitesRoot?.classList.remove("is-grouped-private");
      for (const node of [hiddenName, hiddenWelcome, hiddenEyebrow, hiddenCount, hiddenExitLabel,
        hiddenEmptyTitle, hiddenEmptyMessage, privateResultSummary]) {
        if (node) lang.raw(node, "");
      }
      if (hiddenTitleIcon) hiddenTitleIcon.className = "";
      if (hiddenEmpty) hiddenEmpty.hidden = true;
      if (privateTypeFilter) {
        privateChipObserver?.disconnect();
        privateTypeFilter.replaceChildren();
        delete privateTypeFilter.dataset.privateTypeSignature;
        privateTypeFilter.parentElement.classList.remove("has-segmented-indicator");
        privateTypeIndicator?.removeAttribute("style");
      }
      if (privateTools) {
        privateTools.hidden = true;
        privateTools.setAttribute("aria-hidden", "true");
      }
      if (hiddenNotice) hiddenNotice.hidden = false;
      if (search) {
        search.value = "";
        search.readOnly = false;
        bind(search, normalSearchPlaceholder, "placeholder");
      }
    }

    function navigateToPrimaryView(nextView, historyMode = "push") {
      const view = nextView === "history" ? "history" : "all";
      const routeChanged = state.hidden || state.view !== view || state.category !== "all" || state.terms.length > 0 || Boolean(search?.value.trim());
      leaveHiddenSectionForNavigation();
      state.view = view;
      state.category = "all";
      state.terms = [];
      if (search) search.value = "";
      clear?.classList.remove("is-visible");
      if (shortcut) shortcut.hidden = false;
      updatePressed(categoryBar, "category", state.category, true);
      updateUrlState(routeChanged ? historyMode : "replace");
      render();
      scheduleResultScroll();
    }

    function handlePrimaryNavigation(event, view) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateToPrimaryView(view);
    }

    function announceUtility(message) {
      if (!utilityStatus) return;
      utilityStatus.textContent = message;
      syncContentUtilities();
      window.clearTimeout(utilityResetTimer);
      utilityResetTimer = window.setTimeout(() => {
        utilityStatus.textContent = "";
        syncContentUtilities();
      }, 3200);
    }

    function syncContentUtilities() {
      if (!contentUtilities) return;
      const hasVisibleButton = [returnHome, clearRecent].some((button) => button && !button.hidden);
      contentUtilities.hidden = !hasVisibleButton && !utilityStatus?.textContent?.trim();
    }

    function clearPressedCardIcon() {
      pressedCardBody?.classList.remove("is-icon-pressed");
      pressedCardBody = null;
    }

    function pressCardIcon(event) {
      const cardBody = event.target.closest?.(".site-card-link");
      if (!cardBody) return;
      clearPressedCardIcon();
      pressedCardBody = cardBody;
      cardBody.classList.add("is-icon-pressed");
    }

    if (categoryBar) {
      categoryBar.appendChild(createButton(data.allCategory?.name || "全部站点", "all", "category", data.sites.length, data.allCategory?.icon !== "fa-layer-group" ? data.allCategory?.icon : undefined));
      visibleCategories.forEach((category) => {
        const count = data.sites.filter((site) => site.category === category.id).length;
        categoryBar.appendChild(createButton(category.name, category.id, "category", count));
      });
      categoryBar.addEventListener("click", (event) => {
        const button = event.target.closest("[data-category]");
        if (!button) return;
        state.category = button.dataset.category;
        updatePressed(categoryBar, "category", state.category, true);
        updateUrlState();
        render();
        centerCategoryButton(button);
        scheduleResultScroll();
      });
      window.addEventListener("resize", scheduleSegmentedIndicators);
      window.addEventListener("sakura-language", scheduleSegmentedIndicators);
      if (window.ResizeObserver) {
        const segmentedResizeObserver = new ResizeObserver(() => {
          scheduleSegmentedIndicators();
        });
        segmentedResizeObserver.observe(categoryBar);
        if (privateTypeFilter) segmentedResizeObserver.observe(privateTypeFilter);
        privateChipObserver = new ResizeObserver(scheduleSegmentedIndicators);
        // Text scaling can resize the chips without changing the track width.
        categoryBar.querySelectorAll(".filter-chip").forEach((chip) => segmentedResizeObserver.observe(chip));
      }
      document.fonts?.ready.then(() => {
        scheduleSegmentedIndicators();
      });
    }

    historyNavLink?.addEventListener("click", (event) => handlePrimaryNavigation(event, "history"));
    homeNavLink?.addEventListener("click", (event) => handlePrimaryNavigation(event, "all"));
    returnHome?.addEventListener("click", () => navigateToPrimaryView("all"));

    window.addEventListener("pagehide", () => {
      if (state.hidden) exitHiddenSection();
      else closeEntryDialog();
    });

    window.addEventListener("popstate", async () => {
      leaveHiddenSectionForNavigation();
      await restoreUrlState();
      clear?.classList.toggle("is-visible", Boolean(state.terms.length));
      if (shortcut) shortcut.hidden = Boolean(state.terms.length);
      updatePressed(categoryBar, "category", state.category);
      render();
      scheduleResultScroll();
    });

    clearRecent?.addEventListener("click", () => {
      recentVisits = [];
      writeJsonStorage(recentVisitsKey, recentVisits);
      render();
    });

    searchForm?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!search || state.hidden) return;
      if (selectedCardIndex >= 0) openKeyboardSelection();
    });
    document.addEventListener("pointerdown", pressCardIcon);
    document.addEventListener("pointerup", clearPressedCardIcon);
    document.addEventListener("pointercancel", clearPressedCardIcon);
    document.addEventListener("touchstart", pressCardIcon, { passive: true });
    document.addEventListener("touchend", clearPressedCardIcon, { passive: true });
    document.addEventListener("touchcancel", clearPressedCardIcon, { passive: true });
    window.addEventListener("blur", clearPressedCardIcon);
    window.addEventListener("blur", closeDescriptionTooltip);
    window.addEventListener("scroll", () => {
      if (tooltipAnchor) {
        if (document.activeElement === tooltipAnchor) positionDescriptionTooltip();
        else closeDescriptionTooltip();
      } else if (tooltipTimer) closeDescriptionTooltip();
    }, { passive: true });
    window.addEventListener("resize", () => {
      closeDescriptionTooltip();
      refreshDescriptionTriggers();
    });
    document.fonts?.ready.then(refreshDescriptionTriggers);
    descriptionTooltip.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "mouse") return;
      window.clearTimeout(tooltipTimer);
      tooltipTimer = 0;
    });
    descriptionTooltip.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse" && event.relatedTarget !== tooltipAnchor &&
          !tooltipAnchor?.contains(event.relatedTarget)) closeDescriptionTooltip();
    });
    document.addEventListener("pointerdown", (event) => {
      if (!tooltipAnchor?.contains(event.target) && !descriptionTooltip.contains(event.target)) {
        closeDescriptionTooltip();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (state.hidden || event.key !== "Escape" || (!tooltipAnchor && !tooltipTimer)) return;
      event.preventDefault();
      event.stopPropagation();
      closeDescriptionTooltip();
    }, true);
    hiddenExit?.addEventListener("click", exitHiddenSection);
    resetFilters?.addEventListener("click", () => {
      if (search) search.value = "";
      state.terms = [];
      state.category = "all";
      state.view = "all";
      clear?.classList.remove("is-visible");
      if (shortcut) shortcut.hidden = false;
      updatePressed(categoryBar, "category", state.category);
      updateUrlState();
      render();
      scheduleResultScroll();
    });

    if (search) {
      listenForSearch(search, () => {
        const value = search.value;
        if (state.hidden) return;
        state.terms = core.queryTerms(value);
        clear?.classList.toggle("is-visible", Boolean(value));
        if (shortcut) shortcut.hidden = Boolean(value);
        updateUrlState();
        render();
      });

      search.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          moveKeyboardSelection(event.key === "ArrowDown" ? 1 : -1);
        } else if (event.key === "Enter" && selectedCardIndex >= 0) {
          event.preventDefault();
          openKeyboardSelection();
        }
      });

      clear?.addEventListener("click", () => {
        if (state.hidden) {
          exitHiddenSection();
          return;
        }
        search.value = "";
        state.terms = [];
        clear.classList.remove("is-visible");
        if (shortcut) shortcut.hidden = false;
        updateUrlState();
        render();
        search.focus();
      });

      document.addEventListener("keydown", (event) => {
        if (event.isComposing || entryDialog.open || dismissEntryNotice || document.querySelector(".manual-copy[open]")) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          const target = state.hidden ? resourceSearch : search;
          target.focus();
          target.select();
        }
        if (event.key === "Escape" && state.hidden) {
          event.preventDefault();
          if (document.activeElement === resourceSearch && resourceSearch.value) {
            clearResourceSearch();
          } else exitHiddenSection();
        } else if (event.key === "Escape" && (document.activeElement === search || search.value)) {
          search.value = "";
          state.terms = [];
          clear?.classList.remove("is-visible");
          if (shortcut) shortcut.hidden = false;
          updateUrlState();
          render();
          search.blur();
        }
      });
    }

    updatePressed(categoryBar, "category", state.category);
    clear?.classList.toggle("is-visible", Boolean(state.terms.length));
    if (shortcut) shortcut.hidden = Boolean(state.terms.length);
    updateUrlState();
    render();
    if (window.location.hash === "#entry") {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      openEntryDialog();
    }
    return true;
  }

  function setupHomeClock() {
    const host = document.querySelector("[data-local-clock]");
    const greeting = document.querySelector("[data-greeting]");
    if (!host || !greeting) return;

    const clock = document.createElement("time");
    const dateLabel = document.createElement("span");
    const hourLabel = document.createElement("strong");
    clock.append(dateLabel, hourLabel);
    host.replaceChildren(clock);
    const pad = value => String(value).padStart(2, "0");
    let timer;
    let lastHour;

    function refresh() {
      clearTimeout(timer);
      if (document.hidden) return;
      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth() + 1;
      const day = now.getDate();
      const hour = pad(now.getHours());
      const stamp = `${year}-${pad(month)}-${pad(day)}T${hour}`;
      if (stamp !== lastHour) {
        const [icon, message] = core.homeGreeting(now);
        greeting.previousElementSibling.className = `fas fa-${icon}`;
        bind(greeting, message);
        bind(dateLabel, () => lang.locale === "en" ? now.toLocaleDateString("en", { weekday: "short", year: "numeric", month: "short", day: "numeric" }) :
          `${year}年${month}月${day}日　星期${"日一二三四五六"[now.getDay()]}`);
        lastHour = stamp;
      }
      hourLabel.textContent = `${hour}:${pad(now.getMinutes())}`;
      clock.dateTime = `${stamp}:${pad(now.getMinutes())}`;
      timer = setTimeout(refresh, 60000 - (now.getTime() % 60000));
    }

    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    setupHomeClock();
    await window.SAKURA_DATA_READY;
    setupGlobalUI();
    if (await setupHome()) {
      root.dataset.appReady = "true";
      document.querySelectorAll("[data-app-fallback]").forEach((node) => { node.hidden = true; });
    }
  });
})();
