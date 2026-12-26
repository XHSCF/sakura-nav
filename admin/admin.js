(function () {
  "use strict";
  const lang = window.SakuraLanguage;
  const { t, bind } = lang;
  bind(document.querySelector("[data-logout] span"), () => lang.locale === "zh-CN" ? "退出" : t("登出"));

  const emptyData = () => ({ categories: [], sites: [], hiddenCollections: [], auditLogs: [], revision: 0 });
  let sessionEpoch = 0;
  let sessionDeadline = 0;
  let expiryTimer;
  let sessionChannel;
  try { sessionChannel = new BroadcastChannel("sakura-admin-session"); } catch (_) { /* Older browsers still check session expiry. */ }
  let sensitiveEditor = false;
  const state = {
    csrf: "",
    user: "",
    data: emptyData(),
    analytics: null,
    analyticsLoading: false,
    versions: [],
    versionsLoading: false,
    batchSites: [],
    editingSiteId: null,
    editingCategoryId: null,
    categoryScope: "public",
    idTouched: false,
    toastTimer: 0
  };

  const loginPage = document.querySelector("[data-login-page]");
  const sessionLoading = document.querySelector("[data-session-loading]");
  const app = document.querySelector("[data-admin-app]");
  const loginForm = document.querySelector("[data-login-form]");
  const loginError = document.querySelector("[data-login-error]");
  const siteDialog = document.querySelector("[data-site-dialog]");
  const siteForm = document.querySelector("[data-site-form]");
  const categoryDialog = document.querySelector("[data-category-dialog]");
  const categoryForm = document.querySelector("[data-category-form]");
  const batchDialog = document.querySelector("[data-batch-dialog]");
  const batchForm = document.querySelector("[data-batch-form]");
  const confirmDialog = document.querySelector("[data-confirm-dialog]");
  const hiddenSettingsForms = Array.from(document.querySelectorAll("[data-hidden-settings-form]"));
  const noticeForm = document.querySelector("[data-entry-notice-form]");
  const announcementForm = document.querySelector("[data-announcement-form]");
  const toast = document.querySelector("[data-toast]");
  const trackedForms = [siteForm, categoryForm, batchForm, ...hiddenSettingsForms, announcementForm, noticeForm].filter(Boolean);
  const settingsForms = [announcementForm, noticeForm, ...hiddenSettingsForms];
  let pendingSettings = null;
  const formBaselines = new WeakMap();
  const dialogClosePending = new WeakSet();
  let previewMeasureFrame = 0;

  const root = document.documentElement;
  const themeCore = window.SAKURA_CORE;
  const adminCore = window.SAKURA_ADMIN_CORE;
  const MIB = 1024 * 1024;
  // Defaults allow the previous Worker to serve the admin during rollout.
  function contentLimits() {
    return { siteLimit: 500, categoryLimit: 50, batchSiteLimit: 50, copyTextLimit: 10000,
      backupByteLimit: 10 * MIB, ...state.data.systemStatus };
  }
  const themeKey = "sakura-theme";
  const colorThemeKey = "sakura-color-theme";
  const sessionDraftKey = "sakura-admin-session-draft-v2";
  // Older drafts could include private cards or raw batch JSON.
  try { window.sessionStorage.removeItem("sakura-admin-session-draft-v1"); } catch (_) {}
  const sessionDraftMaximumAge = 24 * 60 * 60 * 1000;
  const adminRequestTimeout = 18000;
  const systemDarkMode = window.matchMedia("(prefers-color-scheme: dark)");
  let numberFormatter = new Intl.NumberFormat(lang.locale);
  let countryFormatter = null;
  function updateCountries() {
    try { countryFormatter = new Intl.DisplayNames([lang.locale], { type: "region" }); } catch (_) { countryFormatter = null; }
  }
  updateCountries();
  const defaultPrivateTypes = [
    { id: "all", name: "全部", icon: "fa-layer-group" },
    { id: "app", name: "已购应用", icon: "fa-mobile-alt" },
    { id: "website", name: "私人网站", icon: "fa-globe" },
    { id: "resource", name: "备用资源", icon: "fa-archive" },
    { id: "other", name: "未分类", icon: "fa-tags" }
  ];
  const appStoreRegionNames = { cn: "国区", us: "美区" };

  function createElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof text === "function") bind(node, text);
    else if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(className) {
    const node = createElement("i", `fas ${className || "fa-link"}`);
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  function readTextStorage(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }

  function writeTextStorage(key, value) {
    try { window.localStorage.setItem(key, value); } catch (_) { /* Theme still applies for this page. */ }
  }

  function removeTextStorage(key) {
    try { window.localStorage.removeItem(key); } catch (_) { /* Theme still applies for this page. */ }
  }

  function applyAdminTheme(mode, persist) {
    if (!themeCore) return;
    const validMode = themeCore.normalizeThemeMode(mode);
    const theme = themeCore.resolveTheme(validMode, systemDarkMode.matches);
    root.dataset.themeMode = validMode;
    root.dataset.theme = theme;
    if (persist) {
      if (validMode === "auto") removeTextStorage(themeKey);
      else writeTextStorage(themeKey, validMode);
    }

    const modes = {
      auto: { current: "跟随系统", next: "浅色模式", icon: "fas fa-adjust" },
      light: { current: "浅色模式", next: "深色模式", icon: "fas fa-sun" },
      dark: { current: "深色模式", next: "跟随系统", icon: "fas fa-moon" }
    };
    const current = modes[validMode];
    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      bind(button, () => t("当前主题：{0}；点击切换到{1}", t(current.current), t(current.next)), "aria-label");
      bind(button, () => t("主题：{0}", t(current.current)), "title");
      const buttonIcon = button.querySelector("i");
      if (buttonIcon) buttonIcon.className = current.icon;
    });
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = theme === "dark" ? "#0d0f14" : "#f7f8fa";
  }

  function applyAdminColorTheme(themeId, persist) {
    if (!themeCore) return;
    const validThemeId = themeCore.normalizeColorTheme(themeId);
    const selectedTheme = themeCore.colorThemes.find((theme) => theme.id === validThemeId);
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

  function setupAdminThemeControls() {
    if (!themeCore) return;
    applyAdminTheme(themeCore.normalizeThemeMode(readTextStorage(themeKey)), false);
    applyAdminColorTheme(themeCore.normalizeColorTheme(readTextStorage(colorThemeKey)), false);

    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      button.addEventListener("click", () => applyAdminTheme(themeCore.nextThemeMode(root.dataset.themeMode), true));
    });

    const syncSystemTheme = () => {
      if (root.dataset.themeMode === "auto") applyAdminTheme("auto", false);
    };
    if (systemDarkMode.addEventListener) systemDarkMode.addEventListener("change", syncSystemTheme);
    else systemDarkMode.addListener?.(syncSystemTheme);

    document.querySelectorAll("[data-color-theme-control]").forEach((control) => {
      const toggle = control.querySelector("[data-color-theme-toggle]");
      const panel = control.querySelector("[data-color-theme-panel]");
      if (!toggle || !panel) return;

      const options = themeCore.colorThemes.map((theme) => {
        const button = createElement("button", "color-theme-option");
        button.type = "button";
        button.dataset.colorThemeOption = theme.id;
        button.setAttribute("role", "radio");
        button.setAttribute("aria-checked", "false");
        const swatch = createElement("span", "color-theme-swatch");
        swatch.style.setProperty("--swatch", theme.color);
        swatch.setAttribute("aria-hidden", "true");
        const label = bind(createElement("span"), theme.name);
        const check = icon("fa-check");
        check.hidden = true;
        button.append(swatch, label, check);
        button.addEventListener("click", () => {
          applyAdminColorTheme(theme.id, true);
          closePanel();
          toggle.focus();
        });
        return button;
      });
      panel.replaceChildren(...options);
      applyAdminColorTheme(root.dataset.colorTheme, false);

      function closePanel() {
        panel.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
      }

      toggle.addEventListener("click", () => {
        const open = panel.hidden;
        panel.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        if (open) panel.querySelector('[aria-checked="true"]')?.focus();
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
        nextButton.focus();
        applyAdminColorTheme(nextButton.dataset.colorThemeOption, true);
      });

      document.addEventListener("click", (event) => {
        if (!control.contains(event.target)) closePanel();
      });
      control.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || panel.hidden) return;
        closePanel();
        toggle.focus();
      });
    });
  }

  function actionButton(iconName, label, handler, danger = false) {
    const button = createElement("button", `table-action${danger ? " danger-action" : ""}`);
    button.type = "button";
    bind(button, label, "title");
    bind(button, label, "aria-label");
    button.appendChild(icon(iconName));
    button.addEventListener("click", handler);
    return button;
  }

  function showToast(message, isError = false) {
    if (!state.csrf && isError) return;
    window.clearTimeout(state.toastTimer);
    // Native dialogs live above the page, including fixed-position alerts.
    const host = document.querySelector("dialog[open]") || document.body;
    if (toast.parentElement !== host) {
      host.appendChild(toast);
      if (host !== document.body) host.addEventListener("close", () => {
        if (toast.parentElement === host) {
          toast.hidden = true;
          document.body.appendChild(toast);
        }
      }, { once: true });
    }
    bind(toast, () => lang.message(message));
    toast.classList.toggle("is-error", isError);
    toast.hidden = false;
    state.toastTimer = window.setTimeout(() => { toast.hidden = true; }, 3600);
  }

  function setFormBusy(form, busy) {
    const button = form?.querySelector("button[type='submit']");
    if (!button) return;
    button.disabled = busy;
    button.setAttribute("aria-busy", String(busy));
  }

  function formSnapshot(form) {
    const values = [];
    Array.from(form.elements).forEach((field) => {
      if (!field.name || field.disabled || ["button", "submit"].includes(field.type)) return;
      if (["checkbox", "radio"].includes(field.type) && !field.checked) return;
      values.push([field.name, field.value]);
    });
    return JSON.stringify(values);
  }

  function isFormDirty(form) {
    return formBaselines.has(form) && formBaselines.get(form) !== formSnapshot(form);
  }

  function updateUnsavedIndicator(form) {
    const indicator = form.querySelector("[data-unsaved-indicator]");
    if (indicator) indicator.hidden = !isFormDirty(form);
  }

  function setFormBaseline(form) {
    formBaselines.set(form, formSnapshot(form));
    updateUnsavedIndicator(form);
  }

  function hasUnsavedChanges() {
    return trackedForms.some((form) => isFormDirty(form));
  }

  function formDraftValues(form, includePasswords = false) {
    const values = {};
    Array.from(form.elements).forEach((field) => {
      if (!field.name || ["button", "submit", "file"].includes(field.type) || (!includePasswords && field.type === "password")) return;
      if (field.type === "radio") {
        if (field.checked) values[field.name] = field.value;
        return;
      }
      values[field.name] = field.type === "checkbox" ? field.checked : field.value;
    });
    return values;
  }

  function applyFormDraft(form, values) {
    if (!form || !values || typeof values !== "object") return;
    if (form === siteForm && values.location) fillTypes(form.elements.privateType, values.location, values.privateType);
    Object.entries(values).forEach(([name, value]) => {
      const fields = Array.from(form.elements).filter((field) => field.name === name);
      fields.forEach((field) => {
        if (field.type === "radio") field.checked = field.value === value;
        else if (field.type === "checkbox") field.checked = Boolean(value);
        else field.value = String(value ?? "");
      });
    });
  }

  function clearSessionDraft() {
    try { window.sessionStorage.removeItem(sessionDraftKey); } catch (_) { /* The current page still keeps its form state. */ }
  }

  function captureSessionDraft() {
    clearSessionDraft();
    const draft = { version: 2, savedAt: Date.now() };
    if (siteDialog.open && !sensitiveEditor && siteForm.elements.location.value === "public" && isFormDirty(siteForm)) {
      draft.site = { editingId: state.editingSiteId, values: formDraftValues(siteForm) };
    }
    if (categoryDialog.open && state.categoryScope === "public" && isFormDirty(categoryForm)) {
      draft.category = { scope: "public", editingId: state.editingCategoryId, values: formDraftValues(categoryForm) };
    }
    if (isFormDirty(announcementForm)) draft.announcement = { values: formDraftValues(announcementForm) };
    if (!draft.site && !draft.category && !draft.announcement) return false;
    try {
      window.sessionStorage.setItem(sessionDraftKey, JSON.stringify(draft));
      return true;
    } catch (_) {
      return false;
    }
  }

  function readSessionDraft() {
    try {
      const draft = JSON.parse(window.sessionStorage.getItem(sessionDraftKey) || "null");
      if (!draft || draft.version !== 2 || !Number.isFinite(draft.savedAt) || Date.now() - draft.savedAt > sessionDraftMaximumAge) {
        clearSessionDraft();
        return null;
      }
      return draft;
    } catch (_) {
      clearSessionDraft();
      return null;
    }
  }

  function restoreSessionDraft() {
    const draft = readSessionDraft();
    if (!draft) return null;
    let restored = false;
    if (draft.announcement?.values) {
      applyFormDraft(announcementForm, draft.announcement.values);
      renderAnnouncementPreview();
      updateUnsavedIndicator(announcementForm);
      restored = true;
    }
    if (draft.site?.values?.location === "public") {
      const existing = draft.site.editingId ? state.data.sites.find((site) => site.id === draft.site.editingId) : null;
      if (existing?.isHidden) { clearSessionDraft(); return restored; }
      openSiteDialog(existing || null);
      if (draft.site.editingId && !existing) state.editingSiteId = null;
      applyFormDraft(siteForm, draft.site.values);
      updateSiteFormVisibility();
      updateCardPreview();
      updateUnsavedIndicator(siteForm);
      restored = true;
    } else if (draft.category?.values && draft.category.scope === "public") {
      setCategoryScope(draft.category.scope);
      selectTab("categories");
      const existing = draft.category.editingId ? editableCategory(draft.category.editingId) : null;
      openCategoryDialog(existing || null);
      if (draft.category.editingId && !existing) state.editingCategoryId = null;
      applyFormDraft(categoryForm, draft.category.values);
      previewCategoryIcon();
      updateUnsavedIndicator(categoryForm);
      restored = true;
    }
    clearSessionDraft();
    return restored;
  }

  function syncDialogScrollLock() {
    const hasOpenDialog = [siteDialog, batchDialog, categoryDialog, confirmDialog].some((dialog) => Boolean(dialog?.open));
    root.classList.toggle("has-open-dialog", hasOpenDialog);
    document.body.classList.toggle("has-open-dialog", hasOpenDialog);
  }

  async function requestDialogClose(dialog) {
    const form = dialog?.querySelector("form");
    if (!form || !isFormDirty(form)) {
      dialog?.close();
      return;
    }
    if (dialogClosePending.has(dialog)) return;
    dialogClosePending.add(dialog);
    const discard = await confirmAction("放弃未保存修改", "当前修改还没有保存，确定关闭吗？");
    dialogClosePending.delete(dialog);
    if (!discard) return;
    setFormBaseline(form);
    dialog.close();
  }

  async function api(path, options = {}) {
    const epoch = sessionEpoch;
    const method = options.method || "GET";
    const headers = { Accept: "application/json", ...(options.headers || {}) };
    if (method !== "GET" && method !== "HEAD" && state.csrf) headers["X-Sakura-CSRF"] = state.csrf;
    const contentMutation = method !== "GET" && method !== "HEAD" && (
      /^\/api\/admin\/(?:sites|categories|private-types|scoped-categories)(?:\/|$)/.test(path)
      || /^\/api\/admin\/hidden-collections\/[a-z0-9-]+$/.test(path)
      || /^\/api\/admin\/versions\/\d+\/restore$/.test(path)
      || new Set(["/api/admin/reorder", "/api/admin/hidden-settings", "/api/admin/announcement", "/api/admin/entry-notice", "/api/admin/import"]).has(path)
    );
    if (contentMutation && Number.isSafeInteger(state.data.revision)) {
      headers["X-Sakura-Revision"] = String(state.data.revision);
    }
    if (options.body && !(options.body instanceof FormData) && typeof options.body !== "string") {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(options.body);
    }
    const controller = new AbortController();
    const timeoutTimer = window.setTimeout(() => controller.abort(), adminRequestTimeout);
    try {
      const response = await fetch(path, { ...options, method, headers, credentials: "same-origin", signal: controller.signal });
      if (epoch !== sessionEpoch) throw new Error("登录状态已改变。");
      if (response.status === 401 && state.csrf && path !== "/api/admin/logout") {
        expireSession();
        throw Object.assign(new Error("登录已失效。"), { status: 401 });
      }
      const type = response.headers.get("Content-Type") || "";
      const payload = type.includes("application/json") ? await response.json() : null;
      if (epoch !== sessionEpoch) throw new Error("登录状态已改变。");
      if (!response.ok) {
        const error = new Error(payload?.error || t("请求失败（{0}）", response.status));
        error.code = payload?.code;
        error.status = response.status;
        throw error;
      }
      return { payload, response };
    } catch (error) {
      if (error?.name === "AbortError") {
        const timeoutError = new Error("后台响应超时，请检查网络后重试。");
        timeoutError.code = "REQUEST_TIMEOUT";
        throw timeoutError;
      }
      if (error instanceof TypeError) {
        const networkError = new Error("无法连接后台，请检查网络后重试。");
        networkError.code = "NETWORK_ERROR";
        throw networkError;
      }
      throw error;
    } finally {
      window.clearTimeout(timeoutTimer);
    }
  }

  function captureConflictDraft(type) {
    if (type === "site") return { type, editingId: state.editingSiteId, values: formDraftValues(siteForm, true) };
    if (type === "category") return { type, scope: state.categoryScope, editingId: state.editingCategoryId, values: formDraftValues(categoryForm, true) };
    if (type?.startsWith("settings:") || type === "notice" || type === "announcement") return { type };
    if (type === "batch") return { type, values: formDraftValues(batchForm, true) };
    return null;
  }

  function restoreConflictDraft(draft) {
    if (!draft) return false;
    if (draft.type === "site") {
      const existing = draft.editingId ? state.data.sites.find((site) => site.id === draft.editingId) : null;
      if (siteDialog.open) {
        setFormBaseline(siteForm);
        siteDialog.close();
      }
      openSiteDialog(existing || null);
      if (draft.editingId && !existing) state.editingSiteId = null;
      applyFormDraft(siteForm, draft.values);
      updateSiteFormVisibility();
      updateCardPreview();
      updateUnsavedIndicator(siteForm);
      return Boolean(draft.editingId && !existing);
    }
    if (draft.type === "category") {
      setCategoryScope(draft.scope);
      const existing = draft.editingId ? editableCategory(draft.editingId) : null;
      if (categoryDialog.open) {
        setFormBaseline(categoryForm);
        categoryDialog.close();
      }
      openCategoryDialog(existing || null);
      if (draft.editingId && !existing) state.editingCategoryId = null;
      applyFormDraft(categoryForm, draft.values);
      previewCategoryIcon();
      updateUnsavedIndicator(categoryForm);
      return Boolean(draft.editingId && !existing);
    }
    if (draft.type === "batch") {
      openBatchDialog();
      applyFormDraft(batchForm, draft.values);
      parseBatchInput();
      updateUnsavedIndicator(batchForm);
      return false;
    }
    return false;
  }

  async function handleContentConflict(error, draftType = null) {
    if (error?.code !== "CONTENT_CONFLICT") return false;
    const draft = captureConflictDraft(draftType);
    if (draft) {
      const reload = await confirmAction("检测到其他页面的更新", "当前输入不会丢失。是否重新加载数据库中的最新内容，再继续检查和保存？");
      if (!reload) {
        showToast("当前输入仍保留；重新保存前需要先加载最新内容。", true);
        return true;
      }
    }
    try {
      await loadData();
      // Settings are restored from the live form just before rendering, not the earlier conflict snapshot.
      const originalMissing = ["site", "category", "batch"].includes(draft?.type) && restoreConflictDraft(draft);
      showToast(originalMissing ? "最新内容已加载；原项目已被删除，当前输入已转为新增项目。" : draft ? "最新内容已加载，当前输入仍保留，请检查后重新保存。" : "内容已更新，请重新执行刚才的操作。", false);
    } catch (reloadError) {
      showToast(t("加载最新内容失败：{0}", reloadError.message), true);
    }
    return true;
  }

  const passwordToggle = loginForm.querySelector("[data-password-toggle]");
  function setPasswordVisible(visible) {
    loginForm.elements.password.type = visible ? "text" : "password";
    bind(passwordToggle, visible ? "隐藏密码" : "显示密码", "aria-label");
    passwordToggle.setAttribute("aria-pressed", String(visible));
    passwordToggle.querySelector("i").className = visible ? "fas fa-eye-slash" : "fas fa-eye";
  }
  passwordToggle.addEventListener("click", () => setPasswordVisible(loginForm.elements.password.type === "password"));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) setPasswordVisible(false);
  });

  function startSession(payload) {
    state.csrf = payload.csrf;
    state.user = payload.user;
    sessionDeadline = Number.isFinite(payload.remainingMs) ? Date.now() + payload.remainingMs : 0;
    checkExpiry();
  }

  function checkExpiry() {
    window.clearTimeout(expiryTimer);
    if (!sessionDeadline || !state.csrf) return;
    const remaining = sessionDeadline - Date.now();
    if (remaining <= 0) return expireSession();
    expiryTimer = window.setTimeout(checkExpiry, remaining);
  }

  document.addEventListener("visibilitychange", checkExpiry);
  window.addEventListener("focus", checkExpiry);
  sessionChannel?.addEventListener("message", event => {
    if (event.data !== "logout") return;
    clearSessionDraft();
    if (!state.csrf) return;
    showLogin("已在其他标签页退出后台。");
  });

  function expireSession() {
    const preserved = captureSessionDraft();
    showLogin(preserved
      ? "登录已失效。重新登录后会恢复公开草稿，隐藏内容和批量输入已清除。"
      : "登录已失效，请重新登录。隐藏内容和批量输入已清除。");
  }

  function clearAdminSession() {
    // Ignore late replies from the previous session, including exports.
    sessionEpoch += 1;
    if (pendingSettings) finishSettingsSave(pendingSettings);
    sessionDeadline = 0;
    window.clearTimeout(expiryTimer);
    document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close(""));
    syncDialogScrollLock();
    window.clearTimeout(state.toastTimer);
    toast.hidden = true;
    lang.raw(toast, "");
    Object.assign(state, {
      csrf: "", user: "", data: emptyData(), analytics: null, versions: [], batchSites: [],
      editingSiteId: null, editingCategoryId: null, categoryScope: "public", idTouched: false
    });
    sensitiveEditor = false;
    trackedForms.forEach(form => {
      form.reset();
      formBaselines.delete(form);
      updateUnsavedIndicator(form);
    });
    document.querySelector("[data-site-search]").value = "";
    document.querySelectorAll("#site-filters select").forEach(field => field.value = "all");
    iconSearch.value = "";
    iconGrid.replaceChildren();
    document.querySelector("[data-publish-warning]").hidden = true;
    document.querySelectorAll([
      "[data-current-user]", "[data-batch-preview]", "[data-batch-summary]", "[data-confirm-title]",
      "[data-confirm-message]", "[data-trend-detail]", "[data-analytics-trend]", "[data-analytics-recent]",
      "[data-analytics-locations]", ".analytics-breakdown", "[data-analytics-error-message]", "[data-icon-count]"
    ].join(",")).forEach(node => lang.raw(node, ""));
    document.querySelector("[data-analytics-content]").hidden = true;
    document.querySelectorAll(".analytics-metric strong").forEach(node => node.textContent = "0");
    renderAll();
    renderVersions();
    updateCardPreview();
    previewCategoryIcon();
    selectTab("sites");
  }

  function showLogin(message = "") {
    if (state.csrf || state.user) clearAdminSession();
    loginForm.elements.password.value = "";
    sessionLoading.hidden = true;
    app.hidden = true;
    loginPage.hidden = false;
    loginError.hidden = !message;
    bind(loginError, () => lang.message(message));
    setPasswordVisible(false);
    if (window.matchMedia("(pointer: fine)").matches) loginForm.elements.username.focus({ preventScroll: true });
  }

  function showApp() {
    sessionLoading.hidden = true;
    loginPage.hidden = true;
    app.hidden = false;
    positionSelection();
    document.querySelector("[data-current-user]").textContent = state.user;
  }

  function categoryById(id) {
    return state.data.categories.find((category) => category.id === id);
  }

  function hiddenCollectionById(id) {
    return state.data.hiddenCollections.find((collection) => collection.id === id);
  }

  function collectionName(id) {
    return hiddenCollectionById(id)?.name || (id === "private-collection" ? "私人收藏" : "新世界");
  }

  function privateTypeDefinitions() {
    return hiddenCollectionById("private-collection")?.privateTypes || defaultPrivateTypes;
  }

  function categoriesFor(scope) {
    if (scope === "private-collection") return privateTypeDefinitions();
    if (scope === "new-world") return hiddenCollectionById(scope)?.resourceTypes || [];
    return [state.data.allCategory || { id: "all", name: "全部站点", icon: "fa-layer-group" }, ...state.data.categories];
  }

  function siteScope(site) {
    return site.isHidden ? site.hiddenCollectionId || "new-world" : "public";
  }

  function siteCategory(site) {
    switch (siteScope(site)) {
      case "private-collection": return site.privateType;
      case "new-world": return site.hiddenCategoryId ?? "resource";
      case "public": return site.category;
      default: return null;
    }
  }

  function localizedOption(value, label) {
    return bind(new Option("", value), label);
  }

  function fillTypes(select, scope, selected, filter = false) {
    const options = categoriesFor(scope).filter(c => filter || c.id !== "all");
    select.replaceChildren(...options.map(c => c.id === "all" ? localizedOption("all", "全部分类") : new Option(c.name, c.id)));
    select.dataset.scope = scope;
    if (options.some(c => c.id === selected)) select.value = selected;
    if (!filter) bind(document.querySelector("[data-type-help]"), options.length ? "" : "请先在分类管理中添加分类。");
  }

  function siteCategoryName(site) {
    const scope = siteScope(site);
    const id = siteCategory(site) || (scope === "new-world" ? "resource" : "other");
    return categoriesFor(scope).find(c => c.id === id)?.name || t("未分类");
  }

  function categoryLabel(site) {
    return site.isHidden ? hiddenCollectionById(siteScope(site))?.name || t("隐藏收藏") : categoryById(site.category)?.name || site.category || t("未分类");
  }

  function categoryIcon(site) {
    if (site.isHidden) return categoriesFor(siteScope(site)).find(c => c.id === siteCategory(site))?.icon || "fa-tags";
    return categoryById(site.category)?.icon || "fa-link";
  }

  function renderStats() {
    const publicSites = state.data.sites.filter((site) => !site.isHidden);
    const hiddenSites = state.data.sites.filter((site) => site.isHidden);
    document.querySelector("[data-stat-public]").textContent = String(publicSites.length);
    document.querySelector("[data-stat-hidden]").textContent = String(hiddenSites.length);
    document.querySelector("[data-stat-categories]").textContent = String(["public", "new-world", "private-collection"].reduce((sum, scope) => sum + categoriesFor(scope).filter(c => c.id !== "all").length, 0));
    document.querySelector("[data-stat-drafts]").textContent = String(state.data.sites.filter((site) => site.status === "draft").length);
  }

  function refreshCategoryControls() {
    const filter = document.querySelector("[data-site-category-filter]");
    const currentFilter = filter.value || "all";
    filter.replaceChildren(localizedOption("all", "全部分类"));
    state.data.categories.forEach((category) => filter.appendChild(new Option(category.name, category.id)));
    if (Array.from(filter.options).some((option) => option.value === currentFilter)) filter.value = currentFilter;

    const visibilityFilter = document.querySelector("[data-site-visibility-filter]");
    const currentVisibility = visibilityFilter.value || "all";
    visibilityFilter.replaceChildren(localizedOption("all", "全部位置"), localizedOption("public", "仅普通分类"));
    state.data.hiddenCollections.forEach(collection => visibilityFilter.appendChild(localizedOption(collection.id, () => t("仅{0}", collection.name))));
    if (Array.from(visibilityFilter.options).some((option) => option.value === currentVisibility)) visibilityFilter.value = currentVisibility;

    const privateFilter = document.querySelector("[data-site-private-type-filter]");
    fillTypes(privateFilter, visibilityFilter.value, privateFilter.value, true);
    fillTypes(siteForm.elements.privateType, siteForm.elements.location.value, siteForm.elements.privateType.value);
    Array.from(siteForm.elements.location).forEach((control) => {
      if (control.value === "public") return;
      const label = control.closest("label")?.querySelector("span");
      if (label) label.textContent = hiddenCollectionById(control.value)?.name || "隐藏收藏";
    });

    const select = siteForm.elements.category;
    const currentValue = select.value;
    select.replaceChildren(...state.data.categories.map((category) => new Option(category.name, category.id)));
    if (Array.from(select.options).some((option) => option.value === currentValue)) select.value = currentValue;
  }

  function filteredSites() {
    const query = document.querySelector("[data-site-search]").value.trim().toLocaleLowerCase("zh-CN");
    const category = document.querySelector("[data-site-category-filter]").value;
    const visibility = document.querySelector("[data-site-visibility-filter]").value;
    const status = document.querySelector("[data-site-status-filter]").value;
    const maintenance = document.querySelector("[data-site-maintenance-filter]").value;
    const privateType = document.querySelector("[data-site-private-type-filter]").value;
    const appStoreRegion = document.querySelector("[data-site-region-filter]").value;
    return state.data.sites.filter((site) => {
      const searchable = [site.id, site.name, site.description, site.url, site.singleLabel, site.urlLabel, site.secondaryUrl, site.secondaryUrlLabel, siteCategory(site), siteCategoryName(site), site.appStoreRegion, appStoreRegionNames[site.appStoreRegion], ...(site.keywords || [])].join(" ").toLocaleLowerCase("zh-CN");
      return (!query || searchable.includes(query))
        && (category === "all" || site.category === category)
        && (visibility === "all" || siteScope(site) === visibility)
        && (privateType === "all" || siteCategory(site) === privateType)
        && (appStoreRegion === "all" || (appStoreRegion === "unset" ? site.privateType === "app" && !site.appStoreRegion : site.appStoreRegion === appStoreRegion))
        && (status === "all" || site.status === status)
        && (maintenance === "all" || (site.maintenanceStatus || "normal") === maintenance);
    });
  }

  function syncSiteFilters() {
    const position = document.querySelector("[data-site-visibility-filter]").value;
    const category = document.querySelector("[data-site-category-filter]");
    const type = document.querySelector("[data-site-private-type-filter]");
    const region = document.querySelector("[data-site-region-filter]");
    category.disabled = position !== "all" && position !== "public";
    if (category.disabled) category.value = "all";
    if (type.dataset.scope !== position) fillTypes(type, position, "all", true);
    type.hidden = !category.disabled;
    category.hidden = category.disabled;
    region.hidden = position !== "private-collection";
    if (type.hidden) type.value = "all";
    region.disabled = !["all", "app"].includes(type.value);
    if (region.disabled || region.hidden) region.value = "all";
  }

  const selectResults = document.querySelector("[data-select-results]");
  const moveTarget = document.querySelector("[data-move-target]");
  const moveSelected = document.querySelector("[data-move-selected]");
  const selectedIds = new Set();
  const selectionActions = document.querySelector(".selection-actions");
  const siteSearch = document.querySelector("[data-site-search]");
  const clearSearch = document.querySelector("[data-clear-search]");
  function selectedSites() {
    return state.data.sites.filter(site => selectedIds.has(site.id));
  }

  function updateSelection() {
    const sites = selectedSites();
    const scope = sites.length ? siteScope(sites[0]) : null;
    let total = 0;
    let visible = 0;
    for (const box of document.querySelectorAll("[data-select-site]")) {
      box.checked = selectedIds.has(box.value);
      box.disabled = Boolean(scope && box.dataset.siteScope !== scope);
      if (!box.disabled) total++;
      if (box.checked) visible++;
    }
    selectResults.disabled = !total;
    selectResults.checked = total > 0 && visible === total;
    selectResults.indeterminate = visible > 0 && visible < total;
    const options = scope ? categoriesFor(scope).slice(1)
      .filter(c => sites.some(site => siteCategory(site) !== c.id)) : [];
    const previous = moveTarget.value;
    moveTarget.replaceChildren(localizedOption("", "选择目标分类"), ...options.map(c => new Option(c.name, c.id)));
    if (options.some(c => c.id === previous)) moveTarget.value = previous;
    moveTarget.hidden = moveSelected.hidden = !options.length;
    moveSelected.disabled = !moveTarget.value;
    const outside = sites.length - visible;
    const label = scope === "public" ? "" : scope ? collectionName(scope) : "";
    const count = sites.length;
    bind(document.querySelector("[data-selection-summary]"), () => count ?
      t("{0}已选 {1} 张", label || t("公开"), count) + (outside ? t("，其中 {0} 张不在当前结果中", outside) : "") +
        (options.length ? "" : t("，暂无其他分类")) : "");
    selectionActions.hidden = !sites.length;
    root.classList.toggle("has-selection", sites.length > 0);
    scheduleMobileLayout();
  }

  function clearSelection() {
    selectedIds.clear();
    updateSelection();
  }
  document.querySelector("[data-clear-selection]").addEventListener("click", clearSelection);
  selectResults.addEventListener("change", () => {
    const boxes = Array.from(document.querySelectorAll("[data-select-site]:enabled"));
    if (selectResults.checked && new Set(boxes.map(box => box.dataset.siteScope)).size > 1) {
      selectResults.checked = false;
      if (filterToggle.offsetWidth) filterToggle.setAttribute("aria-expanded", "true");
      showToast("请先筛选一个板块，或勾选一张卡片，再全选同板块的结果。", true);
      return;
    }
    for (const box of boxes) {
      if (selectResults.checked) selectedIds.add(box.value);
      else selectedIds.delete(box.value);
    }
    updateSelection();
  });
  moveTarget.addEventListener("change", () => moveSelected.disabled = !moveTarget.value);
  moveSelected.addEventListener("click", async () => {
    const target = moveTarget.value;
    const sites = selectedSites().filter(site => siteCategory(site) !== target);
    if (!sites.length || !target) return;
    const scope = siteScope(sites[0]);
    const visibleIds = new Set(filteredSites().map(site => site.id));
    const outside = sites.filter(site => !visibleIds.has(site.id)).length;
    const warning = outside ? t("其中 {0} 张不在当前结果中。", outside) : "";
    if (!(await confirmAction("移动卡片", t("{0}确定将 {1} 张卡片移到「{2}」？", warning, sites.length, moveTarget.selectedOptions[0].text)))) return;
    try {
      await api("/api/admin/sites/move", { method: "POST", body: { scope, target, ids: sites.map(site => site.id) } });
      await loadData();
      showToast(t("已移动 {0} 张卡片。", sites.length));
    } catch (error) { if (!(await handleContentConflict(error))) showToast(error.message, true); }
  });

  function renderSites() {
    syncSiteFilters();
    const sites = filteredSites();
    clearSearch.hidden = !siteSearch.value;
    const activeFilters = document.querySelectorAll('#site-filters select:not([hidden])');
    const count = Array.from(activeFilters).filter(control => control.value !== "all").length;
    bind(document.querySelector(".filter-toggle span"), () => count ? t("筛选 · {0}", count) : t("筛选"));
    filterToggle.classList.toggle("has-filters", count > 0);
    document.querySelector("[data-reset-filters]").hidden = !count;
    activeFilters.forEach(field => {
      field.classList.toggle("has-filters", field.value !== "all");
      field.title = field.selectedOptions[0]?.text || "";
    });
    const body = document.querySelector("[data-sites-table]");
    const empty = document.querySelector("[data-sites-empty]");
    body.replaceChildren();
    bind(document.querySelector("[data-site-result-count]"), () => t("{0} 张卡片", sites.length));
    empty.hidden = sites.length > 0;
    sites.forEach((site) => {
      const row = document.createElement("tr");
      const siteCell = document.createElement("td");
      const siteWrap = createElement("div", "site-cell");
      const iconWrap = createElement("span", "site-cell-icon");
      iconWrap.appendChild(icon(categoryIcon(site)));
      const copy = createElement("div", "site-cell-copy");
      copy.append(createElement("strong", "", site.name), createElement("span", "", () => `${site.id} · ${site.copyText ? t("复制文本") : site.url}`));
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = site.id;
      checkbox.dataset.selectSite = "";
      bind(checkbox, () => t("选择 {0}", site.name), "aria-label");
      checkbox.dataset.siteScope = siteScope(site);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selectedIds.add(site.id);
        else selectedIds.delete(site.id);
        updateSelection();
      });
      const hitArea = createElement("label", "site-select");
      hitArea.append(checkbox);
      siteWrap.append(hitArea, iconWrap, copy);
      siteCell.appendChild(siteWrap);

      const categoryCell = document.createElement("td");
      categoryCell.dataset.label = "分类";
      bind(categoryCell, "分类", "data-local-label");
      categoryCell.appendChild(createElement("span", "table-badge", () => categoryLabel(site)));

      const typeCell = document.createElement("td");
      typeCell.dataset.label = "类型";
      bind(typeCell, "类型", "data-local-label");
      const typeLabel = () => (site.isHidden ? siteCategoryName(site) + " · " : "") + t(site.urlLabel ? "双按钮" : "单按钮");
      typeCell.appendChild(createElement("span", "table-badge", typeLabel));

      const statusCell = document.createElement("td");
      statusCell.dataset.label = "状态";
      bind(statusCell, "状态", "data-local-label");
      statusCell.appendChild(createElement("span", `table-badge ${site.status === "draft" ? "is-draft" : "is-published"}`, () => t(site.status === "draft" ? "草稿" : "已发布")));
      if ((site.maintenanceStatus || "normal") !== "normal") {
        statusCell.appendChild(createElement("span", `table-badge maintenance-badge is-${site.maintenanceStatus}`, () => t(site.maintenanceStatus === "review" ? "待复查" : "临时失效")));
      }
      if (site.hiddenCollectionId === "private-collection") {
        if (site.privateType === "app") statusCell.appendChild(createElement("span", "table-badge private-metadata-badge", () => t(appStoreRegionNames[site.appStoreRegion] || "地区未设置")));
      }

      const actionCell = document.createElement("td");
      const actions = createElement("div", "row-actions");
      actions.append(
        actionButton("fa-arrow-up", "向前移动", () => moveSite(site, -1)),
        actionButton("fa-arrow-down", "向后移动", () => moveSite(site, 1)),
        actionButton("fa-copy", "复制卡片", () => openSiteDialog(site, true)),
        actionButton("fa-edit", "编辑卡片", () => openSiteDialog(site)),
        actionButton("fa-trash-alt", "删除卡片", () => deleteSite(site), true)
      );
      actionCell.appendChild(actions);
      row.append(siteCell, categoryCell, typeCell, statusCell, actionCell);
      body.appendChild(row);
    });
    updateSelection();
  }

  const scopeControl = document.querySelector("[data-category-scope]");
  function setCategoryScope(scope) {
    state.categoryScope = ["private", "world"].includes(scope) ? scope : "public";
    revealResults(scopeControl.parentElement);
    renderCategories();
  }

  scopeControl.querySelectorAll("button").forEach(button => {
    button.addEventListener("click", () => setCategoryScope(button.dataset.scope));
  });

  function categoryScopeId(scope = state.categoryScope) {
    return scope === "private" ? "private-collection" : scope === "world" ? "new-world" : "public";
  }

  function editableCategory(id) {
    return categoriesFor(categoryScopeId()).find(item => item.id === id);
  }

  function showCategorySites(scope, id) {
    document.querySelector("[data-site-search]").value = "";
    document.querySelectorAll("#site-filters select").forEach(field => field.value = "all");
    document.querySelector("[data-site-visibility-filter]").value = scope;
    syncSiteFilters();
    document.querySelector(scope === "public" ? "[data-site-category-filter]" : "[data-site-private-type-filter]").value = id;
    renderSites();
    selectTab("sites");
  }

  function renderCategories() {
    const scope = categoryScopeId();
    scopeControl.dataset.categoryScope = state.categoryScope;
    scopeControl.querySelectorAll("button").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.scope === state.categoryScope));
      const id = categoryScopeId(button.dataset.scope);
      const label = button.querySelector("[data-scope-name]");
      if (label) {
        label.textContent = collectionName(id);
        button.title = label.textContent;
        button.querySelector("i").replaceWith(icon(hiddenCollectionById(id)?.icon || (id === "new-world" ? "fa-door-open" : "fa-lock")));
      }
      button.querySelector("[data-scope-count]").textContent = categoriesFor(id).filter(c => c.id !== "all").length;
    });
    bind(document.querySelector("[data-category-help]"), "点击数量查看卡片（含草稿）。前台自动隐藏空分类，删除前请先移走全部卡片。");
    const list = document.querySelector("[data-category-list]");
    list.replaceChildren();
    const rows = categoriesFor(scope);
    rows.forEach((category, index) => {
      const item = createElement("article", "category-admin-item");
      const iconWrap = createElement("span", "category-admin-icon");
      iconWrap.appendChild(icon(category.icon));
      const copy = createElement("div", "category-admin-copy");
      const system = category.id === "all";
      const hidden = !system && !category.isVisible;
      copy.append(createElement("strong", "", category.name),
        createElement("span", "", () => (system ? t("系统入口") : category.id) + " · " + category.icon + (hidden ? " " + t("· 已隐藏") : "")));
      const total = state.data.sites.filter(site => siteScope(site) === scope && (system || siteCategory(site) === category.id)).length;
      const count = createElement("button", "category-count", () => t("{0} 张卡片", total));
      count.type = "button";
      bind(count, "在卡片管理中查看", "title");
      count.addEventListener("click", () => showCategorySites(scope, category.id));
      const actions = createElement("div", "row-actions");
      if (!system) {
        const up = actionButton("fa-arrow-up", "向前移动", () => moveCategory(category, -1));
        const down = actionButton("fa-arrow-down", "向后移动", () => moveCategory(category, 1));
        up.disabled = index === 1;
        down.disabled = index === rows.length - 1;
        actions.append(up, down);
      }
      actions.append(actionButton("fa-edit", () => t("编辑分类：{0}", category.name), () => openCategoryDialog(category)));
      if (!system) {
        const remove = actionButton("fa-trash-alt", "删除分类", () => deleteCategory(category), true);
        remove.disabled = total > 0;
        if (total) bind(remove, "请先移动或删除该分类下的全部卡片", "title");
        actions.append(remove);
      }
      item.append(iconWrap, copy, count, actions);
      list.appendChild(item);
    });
  }

  function auditDescription(log) {
    const actions = { create: "新增", "batch-create": "批量新增", update: "修改", delete: "删除", clear: "清空", import: "导入", restore: "恢复", seed: "初始化" };
    const types = { "private-type": collectionName("private-collection") + " " + t("分类"), "hidden-collection": "隐藏收藏", "click-analytics": "点击统计", site: "卡片", category: "分类", settings: "设置", announcement: "公告", "entry-notice": "进入提示", analytics: "访问统计", backup: "备份", navigation: "导航数据", "content-version": "历史版本" };
    if (log.action === "move") return t("移动 {0} 张卡片至「{1}」", log.details?.count, log.details?.name || log.details?.target);
    if (log.action === "reorder") return t("调整{0}顺序", t(types[log.entityType] || "内容"));
    const name = log.details?.name ? `“${log.details.name}”` : log.entityId;
    return t(actions[log.action] || log.action) + (lang.locale === "en" ? " " : "") + t(types[log.entityType] || log.entityType) + " " + name;
  }

  function renderAudit() {
    const list = document.querySelector("[data-audit-list]");
    const empty = document.querySelector("[data-audit-empty]");
    list.replaceChildren();
    empty.hidden = state.data.auditLogs.length > 0;
    state.data.auditLogs.forEach((log) => {
      const item = createElement("article", "audit-item");
      item.dataset.action = log.action;
      const iconWrap = createElement("span", "audit-icon");
      iconWrap.appendChild(icon(log.action === "reorder" ? "fa-sort" : log.action === "restore" ? "fa-undo-alt" : log.action === "delete" ? "fa-trash-alt" : log.action === "create" ? "fa-plus" : log.action === "import" ? "fa-upload" : "fa-edit"));
      const copy = createElement("div", "audit-copy");
      copy.appendChild(createElement("strong", "", () => auditDescription(log)));
      if (log.action === "reorder") {
        if (log.details?.count) copy.appendChild(createElement("span", "", () => t("共 {0} 项", formattedNumber(log.details.count))));
      } else {
        copy.appendChild(createElement("span", "", `${log.entityType} · ${log.entityId}`));
      }
      const time = createElement("time", "audit-time", () => formatDateTime(log.createdAt));
      item.append(iconWrap, copy, time);
      list.appendChild(item);
    });
  }

  function renderVersions() {
    const list = document.querySelector("[data-version-list]");
    const empty = document.querySelector("[data-version-empty]");
    list.replaceChildren();
    empty.hidden = state.versions.length > 0;
    state.versions.forEach((version) => {
      const item = createElement("article", "version-item");
      const iconWrap = createElement("span", "version-icon");
      iconWrap.appendChild(icon("fa-code-branch"));
      const copy = createElement("div", "version-copy");
      copy.append(
        createElement("strong", "", () => lang.message(version.summary) || t("修订 {0}", version.revision)),
        createElement("span", "", () => t("修订 #{0} · {1} 张卡片 · {2} 个分类", formattedNumber(version.revision), formattedNumber(version.siteCount), formattedNumber(version.categoryCount))),
        createElement("time", "audit-time", () => formatDateTime(version.createdAt))
      );
      const restore = createElement("button", "secondary-button version-restore-button");
      restore.type = "button";
      restore.append(icon("fa-undo-alt"), createElement("span", "", () => t("恢复此版本")));
      restore.addEventListener("click", () => restoreVersion(version));
      item.append(iconWrap, copy, restore);
      list.appendChild(item);
    });
  }

  async function loadVersions() {
    if (state.versionsLoading) return;
    state.versionsLoading = true;
    const refresh = document.querySelector("[data-versions-refresh]");
    refresh.disabled = true;
    try {
      const { payload } = await api("/api/admin/versions");
      state.versions = payload.data?.versions || [];
      renderVersions();
    } catch (error) {
      showToast(error.message, true);
    } finally {
      state.versionsLoading = false;
      refresh.disabled = false;
    }
  }

  async function restoreVersion(version) {
    if (!(await confirmAction("恢复历史版本", t("确定恢复“{0}”吗？当前内容会先自动保存为一个新历史版本，入口密码不会被历史版本改变。", lang.message(version.summary))))) return;
    try {
      await api(`/api/admin/versions/${version.id}/restore`, { method: "POST", body: {} });
      await Promise.all([loadData(), loadVersions()]);
      showToast(t("已恢复修订 #{0} 的内容。", version.revision));
    } catch (error) { if (!(await handleContentConflict(error))) showToast(error.message, true); }
  }

  function formattedNumber(value) {
    return numberFormatter.format(Number(value) || 0);
  }

  function countryName(code) {
    const normalized = String(code || "").toUpperCase();
    if (!normalized) return t("未知国家或地区");
    try { return countryFormatter?.of(normalized) || normalized; } catch (_) { return normalized; }
  }

  function pageLabel(path) {
    const labels = { "/": "首页", "/index.html": "首页", "/about": "关于", "/about/": "关于" };
    return t(labels[path] || path || "未知页面");
  }

  function deviceLabel(type) {
    return { mobile: t("手机"), tablet: t("平板"), desktop: t("电脑"), other: t("其他设备") }[type] || t("其他设备");
  }

  function locationText(row) {
    const details = [row.region, row.city].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index);
    return details.length ? `${countryName(row.country_code)} · ${details.join(" · ")}` : countryName(row.country_code);
  }

  function renderBreakdown(selector, rows, labelForRow = (row) => row.label || t("未知")) {
    const container = document.querySelector(selector);
    container.replaceChildren();
    const values = (rows || []).slice(0, 12);
    if (!values.length) {
      container.appendChild(createElement("div", "analytics-empty-copy", () => t("当前范围暂无数据")));
      return;
    }
    const maximum = Math.max(...values.map((row) => Number(row.page_views) || 0), 1);
    values.forEach((row) => {
      const count = Number(row.page_views) || 0;
      const item = createElement("div", "analytics-breakdown-row");
      const label = createElement("span", "analytics-breakdown-label", () => labelForRow(row));
      bind(label, () => labelForRow(row), "title");
      const track = createElement("span", "analytics-breakdown-track");
      const fill = createElement("span", "analytics-breakdown-fill");
      fill.style.width = `${Math.max(2, count / maximum * 100)}%`;
      track.appendChild(fill);
      item.append(label, track, createElement("span", "analytics-breakdown-value", formattedNumber(count)));
      container.appendChild(item);
    });
  }

  function analyticsDateKeys(days) {
    const current = new Date(Date.now() + 8 * 60 * 60 * 1000);
    return Array.from({ length: days }, (_, index) => {
      const date = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate() - (days - 1 - index)));
      return date.toISOString().slice(0, 10);
    });
  }

  function updateTrackingSummary() {
    const paused = [];
    if (!document.querySelector("[data-analytics-enabled]").checked) paused.push("访问");
    if (!document.querySelector("[data-click-analytics-enabled]").checked) paused.push("点击");
    bind(document.querySelector("[data-tracking-summary]"), () => paused.length ? t("{0}已暂停", paused.map(item => t(item)).join(lang.locale === "en" ? ", " : "、")) : t("统计中"));
  }

  function containerScrollToLatestDay() {
    const chart = document.querySelector(".analytics-trend-scroll");
    chart.scrollLeft = chart.scrollWidth;
  }

  function renderAnalyticsTrend(data) {
    const container = document.querySelector("[data-analytics-trend]");
    container.replaceChildren();
    const values = new Map((data.daily || []).map((row) => [row.day, row]));
    const days = analyticsDateKeys(data.days || 7).map((day) => ({ day, ...(values.get(day) || { page_views: 0, visitors: 0 }) }));
    const detail = document.querySelector("[data-trend-detail]");
    lang.raw(detail, "");
    const maximum = Math.max(...days.map((row) => Number(row.page_views) || 0), 1);
    const labelStep = days.length <= 7 ? 1 : days.length <= 30 ? 5 : 15;
    container.style.minWidth = days.length > 30 ? `${days.length * 16}px` : "100%";
    days.forEach((row, index) => {
      const pageViews = Number(row.page_views) || 0;
      const visitors = Number(row.visitors) || 0;
      const column = createElement("button", "analytics-trend-column");
      column.type = "button";
      const trendLabel = () => t("{0}：{1} 次访问，{2} 位访客", row.day, formattedNumber(pageViews), formattedNumber(visitors));
      bind(column, trendLabel, "title");
      bind(column, trendLabel, "aria-label");
      column.tabIndex = index === days.length - 1 ? 0 : -1;
      const highlight = () => {
        const previous = container.querySelector(".is-current");
        if (previous) {
          previous.classList.remove("is-current");
          previous.tabIndex = -1;
        }
        column.tabIndex = 0;
        column.classList.add("is-current");
        bind(detail, trendLabel);
      };
      if (index === days.length - 1) highlight();
      column.addEventListener("click", highlight);
      column.addEventListener("focus", highlight);
      column.addEventListener("keydown", event => {
        if (event.key === "ArrowLeft") column.previousElementSibling?.focus();
        if (event.key === "ArrowRight") column.nextElementSibling?.focus();
      });
      const wrap = createElement("div", "analytics-trend-bar-wrap");
      const bar = createElement("span", "analytics-trend-bar");
      bar.style.height = `${Math.max(2, pageViews / maximum * 100)}%`;
      wrap.appendChild(bar);
      const showLabel = index === 0 || index === days.length - 1 || (index % labelStep === 0 && index < days.length - 2);
      column.append(wrap, createElement("span", "analytics-trend-label", showLabel ? row.day.slice(5) : ""));
      container.appendChild(column);
    });
  }

  function renderAnalyticsLocations(rows) {
    const container = document.querySelector("[data-analytics-locations]");
    container.replaceChildren();
    if (!rows?.length) {
      container.appendChild(createElement("div", "analytics-empty-copy", () => t("当前范围暂无位置数据")));
      return;
    }
    rows.forEach((row) => {
      const item = createElement("div", "analytics-location-row");
      const copy = createElement("div", "analytics-location-copy");
      copy.append(createElement("strong", "", () => locationText(row)), createElement("span", "", () => t("{0} 位匿名访客", formattedNumber(row.visitors))));
      item.append(copy, createElement("span", "analytics-location-count", () => t("{0} 次", formattedNumber(row.page_views))));
      container.appendChild(item);
    });
  }

  function renderAnalyticsRecent(rows) {
    const body = document.querySelector("[data-analytics-recent]");
    const empty = document.querySelector("[data-analytics-recent-empty]");
    body.replaceChildren();
    empty.hidden = Boolean(rows?.length);
    (rows || []).forEach((row) => {
      const tableRow = document.createElement("tr");
      const timeCell = document.createElement("td");
      timeCell.dataset.label = "访问";
      bind(timeCell, "访问", "data-local-label");
      const visitCopy = createElement("div", "analytics-visit-copy");
      visitCopy.append(createElement("strong", "", () => pageLabel(row.path)), createElement("span", "", () => formatDateTime(row.occurred_at)));
      timeCell.appendChild(visitCopy);
      const locationCell = createElement("td", "", () => locationText(row));
      locationCell.dataset.label = "地区";
      bind(locationCell, "地区", "data-local-label");
      const deviceCell = createElement("td", "", () => `${deviceLabel(row.device_type)} · ${row.browser} · ${row.operating_system}`);
      deviceCell.dataset.label = "设备";
      bind(deviceCell, "设备", "data-local-label");
      const sourceCell = createElement("td", "", () => row.referrer_host || t("直接访问"));
      sourceCell.dataset.label = "来源";
      bind(sourceCell, "来源", "data-local-label");
      tableRow.append(timeCell, locationCell, deviceCell, sourceCell);
      body.appendChild(tableRow);
    });
  }

  function renderAnalytics() {
    const data = state.analytics;
    if (!data) return;
    const summary = data.summary || {};
    document.querySelector("[data-analytics-page-views]").textContent = formattedNumber(summary.page_views);
    document.querySelector("[data-analytics-visitors]").textContent = formattedNumber(summary.visitors);
    document.querySelector("[data-analytics-pages]").textContent = formattedNumber(summary.pages);
    document.querySelector("[data-analytics-countries]").textContent = formattedNumber(summary.countries);
    const enabled = document.querySelector("[data-analytics-enabled]");
    enabled.checked = data.enabled !== false;
    bind(document.querySelector("[data-analytics-status-text]"), data.enabled === false ? "匿名统计已暂停" : "匿名统计已启用");
    const clickData = data.clickAnalytics || {};
    document.querySelector("[data-click-total]").textContent = formattedNumber(clickData.total);
    bind(document.querySelector(".click-total").lastChild, () => " " + (lang.locale === "en" && Number(clickData.total) === 1 ? "click" : t("次点击")));
    document.querySelector("[data-click-analytics-enabled]").checked = clickData.enabled !== false;
    bind(document.querySelector("[data-click-analytics-status]"), clickData.enabled === false ? "卡片点击统计已暂停" : "卡片点击统计已启用");
    updateTrackingSummary();
    renderAnalyticsTrend(data);
    requestAnimationFrame(containerScrollToLatestDay);
    renderBreakdown("[data-analytics-devices]", data.devices, (row) => deviceLabel(row.label));
    renderBreakdown("[data-analytics-browsers]", data.browsers);
    renderBreakdown("[data-analytics-systems]", data.operatingSystems);
    renderBreakdown("[data-analytics-pages-list]", data.pages, (row) => pageLabel(row.label));
    renderBreakdown("[data-analytics-sources]", data.sources, (row) => row.label || t("直接访问"));
    renderBreakdown("[data-click-top]", (clickData.top || []).map((row) => ({ ...row, page_views: row.clicks })), (row) => row.name || row.site_id);
    renderBreakdown("[data-click-unvisited]", (clickData.unvisited || []).map((row) => ({ ...row, page_views: 0 })), (row) => row.name || row.site_id);
    renderAnalyticsLocations(data.locations);
    renderAnalyticsRecent(data.recent);
    document.querySelector("[data-analytics-loading]").hidden = true;
    document.querySelector("[data-analytics-error]").hidden = true;
    document.querySelector("[data-analytics-content]").hidden = false;
  }

  async function loadAnalytics() {
    if (state.analyticsLoading) return;
    state.analyticsLoading = true;
    const refresh = document.querySelector("[data-analytics-refresh]");
    refresh.disabled = true;
    document.querySelector("[data-analytics-error]").hidden = true;
    if (!state.analytics) document.querySelector("[data-analytics-loading]").hidden = false;
    try {
      const days = Number(document.querySelector("[data-analytics-range]").value) || 7;
      const { payload } = await api(`/api/admin/analytics?days=${days}`);
      state.analytics = payload.data;
      renderAnalytics();
    } catch (error) {
      document.querySelector("[data-analytics-loading]").hidden = true;
      document.querySelector("[data-analytics-content]").hidden = true;
      document.querySelector("[data-analytics-error]").hidden = false;
      bind(document.querySelector("[data-analytics-error-message]"), () => lang.message(error.message));
    } finally {
      state.analyticsLoading = false;
      refresh.disabled = false;
    }
  }

  async function saveAnalyticsEnabled(event) {
    const control = event.currentTarget;
    const enabled = control.checked;
    control.disabled = true;
    try {
      await api("/api/admin/analytics/settings", { method: "PUT", body: { enabled } });
      if (state.analytics) state.analytics.enabled = enabled;
      bind(document.querySelector("[data-analytics-status-text]"), enabled ? "匿名统计已启用" : "匿名统计已暂停");
      updateTrackingSummary();
      showToast(enabled ? "已开始记录新的匿名访问。" : "已暂停记录新的匿名访问。");
      await loadData();
    } catch (error) {
      control.checked = !enabled;
      showToast(error.message, true);
    } finally {
      control.disabled = false;
    }
  }

  async function clearAnalytics() {
    if (!(await confirmAction("清空访问记录", "这会永久删除全部匿名访问统计，且无法恢复。确定继续吗？"))) return;
    const button = document.querySelector("[data-analytics-clear]");
    button.disabled = true;
    try {
      const { payload } = await api("/api/admin/analytics", { method: "DELETE" });
      state.analytics = null;
      showToast(t("已清空 {0} 条访问记录。", formattedNumber(payload.deleted)));
      await Promise.all([loadAnalytics(), loadData()]);
    } catch (error) {
      showToast(error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  async function saveClickAnalyticsEnabled(event) {
    const control = event.currentTarget;
    const enabled = control.checked;
    control.disabled = true;
    try {
      await api("/api/admin/click-analytics/settings", { method: "PUT", body: { enabled } });
      if (state.analytics?.clickAnalytics) state.analytics.clickAnalytics.enabled = enabled;
      bind(document.querySelector("[data-click-analytics-status]"), enabled ? "卡片点击统计已启用" : "卡片点击统计已暂停");
      updateTrackingSummary();
      showToast(enabled ? "已开始记录新的卡片点击。" : "已暂停记录新的卡片点击。");
      await loadData();
    } catch (error) {
      control.checked = !enabled;
      showToast(error.message, true);
    } finally {
      control.disabled = false;
    }
  }

  async function clearClickAnalytics() {
    if (!(await confirmAction("清空点击统计", "这会永久删除全部卡片点击次数，且不会影响页面访问统计。确定继续吗？"))) return;
    const button = document.querySelector("[data-click-analytics-clear]");
    button.disabled = true;
    try {
      const { payload } = await api("/api/admin/click-analytics", { method: "DELETE" });
      state.analytics = null;
      showToast(t("已清空 {0} 条卡片日期统计。", formattedNumber(payload.deleted)));
      await Promise.all([loadAnalytics(), loadData()]);
    } catch (error) {
      showToast(error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  function renderSettings() {
    hiddenSettingsForms.forEach((form) => {
      const settings = hiddenCollectionById(form.dataset.collectionId) || {};
      const name = collectionName(form.dataset.collectionId);
      bind(form.querySelector("[data-collection-heading]"), () => t("{0}设置", name));
      bind(form.querySelector("[data-collection-save]"), () => t("保存{0}设置", name));
      const jump = document.querySelector(`[data-jump="${form.id}"]`);
      jump.textContent = name;
      jump.title = name;
      form.elements.name.value = settings.name || "";
      form.elements.icon.value = settings.icon || (form.dataset.collectionId === "private-collection" ? "fa-lock" : "fa-door-open");
      form.elements.eyebrow.value = settings.eyebrow || (form.dataset.collectionId === "private-collection" ? "PRIVATE COLLECTION" : "SECRET COLLECTION");
      form.elements.passphrase.value = form.elements.passphraseConfirm.value = "";
      const initialCode = form.dataset.collectionId === "private-collection" ? "321" : "123";
      bind(form.elements.passphrase, settings.hasPassphrase
        ? "留空保留原密码"
        : "无默认密码，请设置独立密码", "placeholder");
      bind(form.elements.passphraseConfirm, settings.hasPassphrase
        ? "修改时请再次输入新密码"
        : "请再次输入新密码", "placeholder");
      const status = form.querySelector("[data-passphrase-status]");
      if (settings.usesDefaultPassphrase) {
        bind(form.elements.passphrase, () => t("留空保留默认密码 {0}", initialCode), "placeholder");
        bind(status, () => t("默认密码 {0} 已公开。请先设置独立密码，再发布、导入或恢复本板块卡片。", initialCode));
      } else {
        bind(status, settings.hasPassphrase
          ? "已设置。请使用与另一板块不同的密码。"
          : "未设置。启用前请填写两次独立密码。");
      }
      form.elements.welcome.value = settings.welcome || "";
      form.elements.enabled.checked = settings.enabled === true;
      setFormBaseline(form);
    });

    const announcement = state.data.announcement || {};
    announcementForm.elements.text.value = announcement.text || "";
    announcementForm.elements.enabled.checked = announcement.enabled === true;
    announcementForm.elements.startsAt.value = dateTimeLocalValue(announcement.startsAt);
    announcementForm.elements.endsAt.value = dateTimeLocalValue(announcement.endsAt);
    renderAnnouncementPreview();
    setFormBaseline(announcementForm);
    applyFormDraft(noticeForm, state.data.entryNotice || { enabled: false, title: "", text: "", icon: "none", enter: "", exit: "" });
    const world = collectionName("new-world");
    bind(noticeForm.querySelector("[data-entry-help]"), () => t("仅在「{0}」密码验证通过后、显示卡片前弹出。", world));
    renderNoticeFields();
    setFormBaseline(noticeForm);

    renderSystemStatus();
  }

  function renderSystemStatus() {
    const system = state.data.systemStatus || {};
    const maintenance = system.lastMaintenanceResult;
    const maintenanceText = system.lastMaintenanceAt
      ? t("{0} · 清理访问 {1}、点击 {2}、记录 {3}、版本 {4}", formatDateTime(system.lastMaintenanceAt), formattedNumber(maintenance?.visitorEvents), formattedNumber(maintenance?.siteClicks), formattedNumber(maintenance?.auditLogs), formattedNumber(maintenance?.contentVersions))
      : t("尚未记录；系统每天北京时间 11:17 自动执行");
    document.querySelector("[data-system-database]").textContent = t("D1 数据库：已连接 · 数据结构 v{0}", system.schemaVersion || "?");
    document.querySelector("[data-system-revision]").textContent = t("内容修订：#{0}", formattedNumber(system.contentRevision));
    document.querySelector("[data-system-capacity]").textContent = t("内容容量：{0} / {1} 张卡片 · {2} / {3} 个公开分类", formattedNumber(system.siteCount), formattedNumber(system.siteLimit), formattedNumber(system.categoryCount), formattedNumber(system.categoryLimit));
    if (system.cardByteLimit) {
      const warning = system.cardBytes >= system.cardByteLimit * 0.8 ? t("（已使用至少 80%，请注意长文本容量）") : "";
      document.querySelector("[data-system-capacity]").textContent += " " + t("· 卡片内容") + " " + (system.cardBytes / MIB).toFixed(2) + " / " + system.cardByteLimit / MIB + " MiB" + warning + " " + t("· 备份导入上限") + " " + system.backupByteLimit / MIB + " MiB";
      if (system.schemaVersion < 15) document.querySelector("[data-system-database]").textContent += " " + t("· 请先完成 0015 迁移以支持大版本");
    }
    document.querySelector("[data-system-retention]").textContent = t("自动清理：访问 {0} 天 · 点击 {1} 天 · 修改记录 {2} 天", formattedNumber(system.analyticsRetentionDays), formattedNumber(system.clickAnalyticsRetentionDays), formattedNumber(system.auditRetentionDays));
    document.querySelector("[data-system-maintenance]").textContent = t("最近维护：{0}", maintenanceText);
  }

  function renderAll() {
    selectedIds.clear();
    moveTarget.value = "";
    renderStats();
    refreshCategoryControls();
    renderSites();
    renderCategories();
    renderSettings();
    renderAudit();
  }

  function formatDateTime(value) {
    if (!value) return "";
    const date = new Date(String(value).includes("T") ? value : `${value.replace(" ", "T")}Z`);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(lang.locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
  }

  function localDateValue(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function dateTimeLocalValue(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60 * 1000);
    return shifted.toISOString().slice(0, 16);
  }

  function dateTimeIsoValue(value) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  }

  async function loadData(saved = null) {
    const epoch = sessionEpoch;
    const { payload } = await api("/api/admin/data");
    if (epoch !== sessionEpoch || payload.data.revision < state.data.revision) return;
    // Capture only after the response arrives. No await between reading and restoring edits.
    const drafts = [];
    for (const form of settingsForms) {
      const submitted = saved?.form === form && !saved.discarded;
      if (!submitted && !isFormDirty(form)) continue;
      const current = formDraftValues(form, true);
      const values = submitted ? adminCore.changedFields(saved.values, current) : current;
      if (Object.keys(values).length) drafts.push([form, values]);
    }
    state.data = payload.data;
    const limits = contentLimits();
    for (const field of [siteForm.elements.copyText, siteForm.elements.secondaryCopyText]) field.maxLength = limits.copyTextLimit;
    const batchLimit = document.querySelector("[data-batch-limit]");
    if (batchLimit) batchLimit.textContent = limits.batchSiteLimit;
    renderAll();
    for (const [form, values] of drafts) {
      applyFormDraft(form, values);
      updateUnsavedIndicator(form);
    }
    if (drafts.length) {
      renderNoticeFields();
      renderAnnouncementPreview();
    }
  }

  const navigation = document.querySelector(".admin-sidebar");
  function positionSelection() {
    const selected = navigation.querySelector(".is-active");
    if (!selected?.offsetWidth) return;
    navigation.style.setProperty("--tab-x", selected.offsetLeft + "px");
    navigation.style.setProperty("--tab-y", selected.offsetTop + "px");
    navigation.style.setProperty("--tab-width", selected.offsetWidth + "px");
    navigation.style.setProperty("--tab-height", selected.offsetHeight + "px");
  }
  if ("ResizeObserver" in window) new ResizeObserver(positionSelection).observe(navigation);
  else window.addEventListener("resize", positionSelection);

  const filterToggle = document.querySelector(".filter-toggle");
  filterToggle.addEventListener("click", () => {
    filterToggle.setAttribute("aria-expanded", String(filterToggle.getAttribute("aria-expanded") !== "true"));
  });

  function closeFilters() {
    filterToggle.setAttribute("aria-expanded", "false");
  }
  document.addEventListener("pointerdown", event => {
    if (!event.target.closest("#site-filters, .filter-toggle")) closeFilters();
  });
  document.addEventListener("focusin", event => {
    if (!event.target.closest("#site-filters, .filter-toggle")) closeFilters();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && filterToggle.getAttribute("aria-expanded") === "true") {
      closeFilters();
      filterToggle.focus({ preventScroll: true });
    }
  });
  window.matchMedia("(max-width: 1120px)").addEventListener("change", closeFilters);

  const mobile = window.matchMedia("(max-width: 980px)");
  const motion = () => matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  const jumps = document.querySelector(".settings-jumps");
  const settingsGrid = jumps.closest(".settings-grid");
  const indicator = settingsGrid.querySelector(".segmented-indicator");
  const jumpButtons = Array.from(jumps.querySelectorAll("[data-jump]"));
  const sections = jumpButtons.map(button => document.getElementById(button.dataset.jump));
  const header = document.querySelector(".admin-header");
  const backTop = document.querySelector(".back-to-top");
  const toolbar = document.querySelector(".filter-toolbar");
  const viewport = window.visualViewport;
  let frame = 0;
  let pinnedTarget = null;
  let activeJump = null;

  function revealResults(bar) {
    if (!bar.offsetHeight) return;
    const page = bar.closest("[data-panel]");
    const offset = header.offsetHeight + (mobile.matches ? navigation.offsetHeight : 0);
    const delta = page.getBoundingClientRect().top - offset;
    if (delta < 0) window.scrollBy({ top: delta, behavior: "instant" });
  }
  function refreshResults() {
    renderSites();
    revealResults(toolbar);
  }
  clearSearch.addEventListener("click", () => {
    siteSearch.value = "";
    refreshResults();
    siteSearch.focus({ preventScroll: true });
  });
  document.querySelector("[data-reset-filters]").addEventListener("click", () => {
    document.querySelectorAll("#site-filters select").forEach(field => field.value = "all");
    selectedIds.clear();
    closeFilters();
    if (filterToggle.offsetWidth) filterToggle.focus({ preventScroll: true });
    refreshResults();
  });

  function positionJump(animate = false) {
    if (!activeJump?.offsetWidth) return;
    const chip = activeJump.getBoundingClientRect();
    const viewport = indicator.parentElement.getBoundingClientRect();
    const left = chip.left - viewport.left + jumps.scrollLeft;
    const start = activeJump === jumpButtons[0] ? 0 : left + 1;
    const edge = jumps.getBoundingClientRect().left - viewport.left;
    const end = left + chip.width + (activeJump === jumpButtons[jumpButtons.length - 1] ? edge : -1);
    indicator.classList.toggle("is-snapping", !animate);
    indicator.style.left = -jumps.scrollLeft + "px";
    indicator.style.setProperty("--segmented-indicator-x", start + "px");
    indicator.style.setProperty("--segmented-indicator-width", (end - start) + "px");
    if (!animate) {
      void indicator.offsetWidth;
      indicator.classList.remove("is-snapping");
    }
    const target = activeJump.offsetLeft + (activeJump.offsetWidth - jumps.clientWidth) / 2;
    jumps.scrollTo({ left: target, behavior: animate ? motion() : "instant" });
  }
  jumps.addEventListener("scroll", () => {
    indicator.style.left = -jumps.scrollLeft + "px";
  }, { passive: true });

  function highlightJump(button, recenter = false) {
    if (!recenter && activeJump === button) return;
    const animate = Boolean(activeJump);
    activeJump?.removeAttribute("aria-current");
    activeJump?.classList.remove("is-active");
    activeJump = button;
    button.setAttribute("aria-current", "location");
    button.classList.add("is-active");
    positionJump(animate);
    settingsGrid.classList.add("has-segmented-indicator");
  }

  function scheduleMobileLayout() {
    if (!frame) frame = requestAnimationFrame(updateMobileLayout);
  }

  function updateMobileLayout() {
    frame = 0;
    const top = header.offsetHeight + (mobile.matches ? navigation.offsetHeight : 0);
    root.style.setProperty("--admin-nav", top + "px");
    updateSettingsNavigation();
    const editing = document.activeElement?.matches("input:not([type=checkbox],[type=radio]), textarea");
    const distance = Math.max(root.scrollHeight, document.body.scrollHeight) - innerHeight;
    const progress = distance > 0 ? Math.min(1, Math.max(0, scrollY / distance)) : 0;
    backTop.style.setProperty("--scroll-progress", progress * 360 + "deg");
    backTop.classList.toggle("is-visible", distance > 0 && scrollY > 520 && navigation.offsetHeight > 0 &&
      !editing && selectionActions.hidden && !document.querySelector("dialog[open]"));
    if (!mobile.matches) {
      root.classList.remove("keyboard-open");
      return;
    }
    const height = viewport?.height || innerHeight;
    const keyboard = editing && (innerHeight - height > 100 || height < 480);
    root.classList.toggle("keyboard-open", Boolean(keyboard));
    root.style.setProperty("--admin-head", header.offsetHeight + "px");
    root.style.setProperty("--admin-view", height + "px");
    root.style.setProperty("--admin-offset", (viewport?.offsetTop || 0) + "px");
    root.style.setProperty("--selection-height", selectionActions.offsetHeight + "px");
  }

  function updateSettingsNavigation() {
    if (jumps.offsetHeight) {
      settingsGrid.style.setProperty("--jump-height", jumps.parentElement.offsetHeight + "px");
      const anchor = jumps.parentElement.getBoundingClientRect().bottom + 12;
      const atEnd = scrollY + innerHeight >= root.scrollHeight - 2;
      const tops = sections.map(section => section.getBoundingClientRect().top);
      const index = adminCore.activeSection(tops, anchor, atEnd, jumpButtons.indexOf(activeJump));
      highlightJump(pinnedTarget || jumpButtons[index]);
    } else {
      activeJump?.removeAttribute("aria-current");
      activeJump?.classList.remove("is-active");
      settingsGrid.classList.remove("has-segmented-indicator");
      activeJump = pinnedTarget = null;
    }
  }

  function followScroll() { pinnedTarget = null; }
  settingsGrid.addEventListener("focusin", event => {
    const index = sections.indexOf(event.target.closest(".settings-card"));
    if (index >= 0 && !mobile.matches) highlightJump(jumpButtons[index]);
  });
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    window.addEventListener(event, followScroll, { passive: true });
  }
  window.addEventListener("scroll", scheduleMobileLayout, { passive: true });
  window.addEventListener("resize", adjustEditor);
  viewport?.addEventListener("scroll", scheduleMobileLayout);
  function keepFieldInView() {
    const field = document.activeElement;
    if (!mobile.matches || !field?.matches("input, textarea, select")) return;
    const scroller = field.closest(".dialog-scroll");
    const rect = field.getBoundingClientRect();
    if (scroller) {
      const area = scroller.getBoundingClientRect();
      if (rect.top < area.top || rect.height > area.height) scroller.scrollTop += rect.top - area.top - 8;
      else if (rect.bottom > area.bottom) scroller.scrollTop += rect.bottom - area.bottom + 8;
    } else if (field.closest(".settings-card")) {
      const top = jumps.parentElement.getBoundingClientRect().bottom + 10;
      const bottom = (viewport?.height || innerHeight) + (viewport?.offsetTop || 0) - 10;
      if (rect.top < top) window.scrollBy(0, rect.top - top);
      else if (rect.bottom > bottom) window.scrollBy(0, Math.min(rect.top - top, rect.bottom - bottom));
    }
  }
  function adjustEditor() {
    scheduleMobileLayout();
    requestAnimationFrame(keepFieldInView);
  }
  viewport?.addEventListener("resize", adjustEditor);
  document.addEventListener("focusin", adjustEditor);
  for (const event of ["focusout", "close"]) document.addEventListener(event, scheduleMobileLayout, true);
  if ("ResizeObserver" in window) {
    const editorObserver = new ResizeObserver(() => {
      if (document.activeElement?.closest(".dialog-scroll")) keepFieldInView();
    });
    document.querySelectorAll(".dialog-scroll").forEach(node => editorObserver.observe(node));
    const jumpObserver = new ResizeObserver(() => positionJump());
    for (const node of [jumps, ...jumpButtons]) jumpObserver.observe(node);
    const mobileObserver = new ResizeObserver(scheduleMobileLayout);
    for (const node of [header, navigation, jumps, selectionActions, document.body]) mobileObserver.observe(node);
  }
  backTop.addEventListener("click", () => {
    followScroll();
    window.scrollTo({ top: 0, behavior: motion() });
  });
  jumpButtons.forEach(button => button.addEventListener("click", () => {
    pinnedTarget = button;
    highlightJump(button, true);
    const section = document.getElementById(button.dataset.jump);
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start", behavior: motion() });
  }));

  async function selectTab(tabId) {
    const currentTab = document.querySelector("[data-tab].is-active")?.dataset.tab;
    if (currentTab === "settings" && tabId !== "settings" && (hiddenSettingsForms.some((form) => isFormDirty(form)) || isFormDirty(announcementForm) || isFormDirty(noticeForm))) {
      if (!(await confirmAction("放弃未保存修改", "设置页面还有内容没有保存，确定离开吗？"))) return;
      if (pendingSettings) pendingSettings.discarded = true;
      renderSettings();
    }
    navigation.querySelectorAll("[data-tab]").forEach(button => {
      const active = button.dataset.tab === tabId;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    positionSelection();
    if (currentTab !== tabId) {
      followScroll();
      clearSelection();
      filterToggle.setAttribute("aria-expanded", "false");
      window.scrollTo(0, 0);
    }
    scheduleMobileLayout();
    document.querySelectorAll("[data-panel]").forEach((panel) => { panel.hidden = panel.dataset.panel !== tabId; });
    document.querySelector("[data-add-site]").hidden = tabId !== "sites";
    document.querySelector("[data-batch-add]").hidden = tabId !== "sites";
    document.querySelector("[data-content-stats]").hidden = tabId !== "sites";
    const copy = {
      sites: ["SAKURA 控制台", "内容管理", "管理站点、收藏和草稿，发布后首页自动更新。"],
      analytics: ["匿名访问数据", "访问统计", "查看访问趋势、设备、来源、地区与卡片点击。"],
      categories: ["分类结构", "分类管理", () => t("管理公开分类、{0}和{1}的分类栏。", collectionName("new-world"), collectionName("private-collection"))],
      settings: ["数据与安全", "设置与备份", "管理临时公告、进入提示和隐藏板块，备份数据并查看系统状态。"],
      history: ["版本与审计", "修改记录", "查看、恢复历史内容版本和最近的后台操作。"]
    }[tabId] || ["SAKURA 控制台", "内容管理", "管理网站内容。"];
    bind(document.querySelector("[data-dashboard-eyebrow]"), copy[0]);
    bind(document.querySelector("[data-dashboard-title]"), copy[1]);
    bind(document.querySelector("[data-dashboard-description]"), copy[2]);
    if (tabId === "analytics") await loadAnalytics();
    if (tabId === "history") await loadVersions();
  }

  function nextUniqueId(base, ignoredId = null) {
    const seed = base || "site";
    let id = seed;
    let suffix = 2;
    const used = new Set(state.data.sites.filter((site) => site.id !== ignoredId).map((site) => site.id));
    while (used.has(id)) { id = `${seed}-${suffix}`; suffix += 1; }
    return id;
  }

  function showEditor(dialog, field) {
    // Keep touch keyboards closed until the user chooses a field, even on wide tablets.
    dialog.showModal();
    if (!mobile.matches && window.matchMedia("(pointer: fine)").matches) {
      field.focus({ preventScroll: true });
    }
  }

  function openSiteDialog(site = null, duplicate = false) {
    siteForm.reset();
    state.editingSiteId = site && !duplicate ? site.id : null;
    state.idTouched = Boolean(site && !duplicate);
    bind(document.querySelector("[data-site-dialog-title]"), duplicate ? "复制卡片" : site ? "编辑卡片" : "添加卡片");
    const fields = siteForm.elements;
    fields.id.disabled = Boolean(site && !duplicate);
    const idHelp = siteForm.querySelector("[data-id-help]");
    if (idHelp) bind(idHelp, site && !duplicate ? "卡片 ID 创建后保持不变，不能修改。" : "根据名称或网址自动生成，可在保存前修改。");
    fields.status.value = site?.status || "published";
    fields.maintenanceStatus.value = site?.maintenanceStatus || "normal";
    const position = document.querySelector("[data-site-visibility-filter]").value;
    fields.location.value = site ? siteScope(site) : position === "all" ? "public" : position;
    sensitiveEditor = fields.location.value !== "public";
    const currentType = document.querySelector("[data-site-private-type-filter]").value;
    fillTypes(fields.privateType, fields.location.value, site ? siteCategory(site) : currentType);
    fields.appStoreRegion.value = site?.appStoreRegion || site?.archivedRegion || "";
    fields.cardType.value = site?.urlLabel ? "dual" : "single";
    fields.addedAt.value = site?.addedAt || localDateValue();
    if (site) {
      fields.name.value = duplicate ? t("{0} 副本", site.name) : site.name;
      fields.id.value = duplicate ? nextUniqueId(`${site.id}-copy`) : site.id;
      fields.description.value = site.description;
      fields.category.value = site.category || state.data.categories[0]?.id || "";
      fields.url.value = site.url || "";
      fields.primaryKind.value = site.copyText ? "copy" : "link";
      fields.secondaryKind.value = site.secondaryCopyText ? "copy" : "link";
      fields.copyText.value = site.copyText || "";
      fields.secondaryCopyText.value = site.secondaryCopyText || "";
      fields.urlLabel.value = ["primary", "both"].includes(site.autoLabels) ? "" : site.urlLabel || site.singleLabel || "";
      fields.secondaryUrl.value = site.secondaryUrl || "";
      fields.secondaryUrlLabel.value = ["secondary", "both"].includes(site.autoLabels) ? "" : site.secondaryUrlLabel || "";
      fields.keywords.value = (site.keywords || []).join(", ");
    } else {
      const selected = document.querySelector("[data-site-category-filter]").value;
      fields.category.value = selected === "all" ? state.data.categories[0]?.id || "" : selected;
    }
    updateSiteFormVisibility();
    siteForm.querySelector(".dialog-scroll").scrollTop = 0;
    showEditor(siteDialog, fields.name);
    syncDialogScrollLock();
    setFormBaseline(siteForm);
    updateCardPreview();
  }

  function buttonConfigs(fields) {
    const dual = fields.cardType.value === "dual";
    const kinds = [fields.primaryKind, fields.secondaryKind];
    return kinds.map((kind, i) => {
      const copy = kind.value === "copy";
      const name = i ? fields.secondaryUrlLabel : fields.urlLabel;
      const url = i ? fields.secondaryUrl : fields.url;
      const text = i ? fields.secondaryCopyText : fields.copyText;
      let fallback = copy ? "点击复制" : "点击进入";
      if (dual && kinds[0].value === kinds[1].value) fallback = (copy ? "复制" : "入口") + (i ? "二" : "一");
      return { copy, name, url, text, fallback, label: name.value.trim() || fallback };
    });
  }

  function updateSiteFormVisibility() {
    const fields = siteForm.elements;
    const hidden = fields.location.value !== "public";
    const dual = fields.cardType.value === "dual";
    if (hidden) sensitiveEditor = true;
    const privateCollection = fields.location.value === "private-collection";
    const target = hidden && hiddenCollectionById(fields.location.value);
    const warning = siteForm.querySelector("[data-publish-warning]");
    warning.hidden = !target || fields.status.value === "draft" || (target.hasPassphrase && !target.usesDefaultPassphrase);
    document.querySelector("[data-category-field]").hidden = hidden;
    document.querySelector("[data-added-field]").hidden = hidden;
    if (fields.privateType.dataset.scope !== fields.location.value) fillTypes(fields.privateType, fields.location.value);
    document.querySelector("[data-private-type-field]").hidden = !hidden;
    document.querySelector("[data-private-region-field]").hidden = !privateCollection || fields.privateType.value !== "app";
    document.querySelector("[data-dual-fields]").hidden = !dual;
    fields.category.required = !hidden;
    fields.privateType.required = hidden;
    const configs = buttonConfigs(fields);
    configs.forEach(({ copy, url, text, name, fallback }, i) => {
      const active = !i || dual;
      url.closest("label").hidden = copy;
      text.closest("label").hidden = !copy;
      url.disabled = !active || copy;
      text.disabled = !active || !copy;
      url.required = !i && !copy;
      text.required = active && copy;
      bind(name, fallback, "placeholder");
      text.setCustomValidity(active && copy && !text.value.trim() ? t("请输入复制内容") : "");
    });
    siteForm.querySelector("[data-copy-warning]").hidden = !configs.some((item, i) => item.copy && (!i || dual));
  }

  function updateCardPreview() {
    const fields = siteForm.elements;
    const preview = document.querySelector("[data-card-preview]");
    const hidden = fields.location.value !== "public";
    const hiddenCollection = hidden ? hiddenCollectionById(fields.location.value) : null;
    const category = hidden ? categoriesFor(fields.location.value).find(c => c.id === fields.privateType.value) : categoryById(fields.category.value);
    document.querySelector("[data-preview-icon]").className = `fas ${category?.icon || "fa-link"}`;
    document.querySelector("[data-preview-name]").textContent = fields.name.value.trim() || t("卡片名称");
    document.querySelector("[data-preview-description]").textContent = fields.description.value.trim() || t("卡片描述会显示在这里。");
    const privateDetails = fields.location.value === "private-collection"
      ? [fields.privateType.value === "app" ? appStoreRegionNames[fields.appStoreRegion.value] || t("地区未设置") : null].filter(Boolean)
      : [];
    document.querySelector("[data-preview-category]").textContent = hidden ? [hiddenCollection?.name || t("隐藏收藏"), category?.name, ...privateDetails].join(" · ") : category?.name || t("所属分类");
    document.querySelector("[data-description-count]").textContent = String(fields.description.value.length);
    preview?.classList.toggle("is-unavailable", fields.maintenanceStatus.value === "unavailable");
    const actions = document.querySelector("[data-preview-actions]");
    actions.replaceChildren();
    buttonConfigs(fields).forEach(({ copy, label, url, name }, i) => {
      if (i && fields.cardType.value !== "dual") return;
      const action = createElement("span", "", i && !copy && !url.value.trim() ? t("暂无") : name.value.trim() || t(label));
      const icon = createElement("i", copy ? "fas fa-copy" : "fas fa-external-link-alt");
      icon.setAttribute("aria-hidden", "true");
      action.prepend(icon);
      actions.appendChild(action);
    });
    schedulePreviewFitCheck();
  }

  function schedulePreviewFitCheck() {
    window.cancelAnimationFrame(previewMeasureFrame);
    previewMeasureFrame = window.requestAnimationFrame(() => {
      const preview = document.querySelector("[data-card-preview]");
      const name = document.querySelector("[data-preview-name]");
      const description = document.querySelector("[data-preview-description]");
      const status = document.querySelector("[data-preview-fit-status]");
      if (!siteDialog.open || !preview || !name || !description || !status) return;
      const fields = siteForm.elements;
      const nameClipped = Boolean(fields.name.value.trim()) && (name.scrollWidth > name.clientWidth + 1 || name.scrollHeight > name.clientHeight + 1);
      const descriptionClipped = Boolean(fields.description.value.trim()) && description.scrollHeight > description.clientHeight + 1;
      const message = nameClipped && descriptionClipped ? "名称和描述可能被截断" : nameClipped ? "名称可能被截断" : descriptionClipped ? "描述可能被截断" : "预计完整显示";
      bind(status, message);
      status.classList.toggle("is-warning", nameClipped || descriptionClipped);
      preview.classList.toggle("has-overflow-warning", nameClipped || descriptionClipped);
    });
  }

  function sitePayloadFromForm() {
    const fields = siteForm.elements;
    const dual = fields.cardType.value === "dual";
    const hidden = fields.location.value !== "public";
    const [first, second] = buttonConfigs(fields);
    const secondaryUrl = dual && !second.copy ? second.url.value.trim() : "";
    const secondaryCopyText = dual && second.copy ? second.text.value : null;
    const autoFirst = dual && !first.name.value.trim();
    const autoSecond = (secondaryUrl || secondaryCopyText) && !second.name.value.trim();
    const autoLabels = autoFirst ? (autoSecond ? "both" : "primary") : autoSecond ? "secondary" : null;
    return {
      id: state.editingSiteId || fields.id.value,
      name: fields.name.value,
      description: fields.description.value,
      category: hidden ? null : fields.category.value,
      isHidden: hidden,
      hiddenCollectionId: hidden ? fields.location.value : null,
      hiddenCategoryId: fields.location.value === "new-world" ? fields.privateType.value : null,
      archivedRegion: fields.location.value === "private-collection" && fields.privateType.value !== "app" ? fields.appStoreRegion.value || null : null,
      privateType: fields.location.value === "private-collection" ? fields.privateType.value : null,
      appStoreRegion: fields.location.value === "private-collection" && fields.privateType.value === "app" ? fields.appStoreRegion.value || null : null,
      url: first.copy ? null : first.url.value,
      copyText: first.copy ? first.text.value : null,
      singleLabel: dual ? null : first.name.value.trim() || null,
      ...(autoLabels ? { autoLabels } : {}),
      urlLabel: dual ? first.label : null,
      secondaryUrl: secondaryUrl || null,
      secondaryCopyText,
      secondaryUrlLabel: secondaryUrl || secondaryCopyText ? second.label : null,
      keywords: fields.keywords.value.split(/[,，\n]/).map((value) => value.trim()).filter(Boolean),
      addedAt: hidden ? null : fields.addedAt.value,
      sortOrder: state.editingSiteId ? state.data.sites.find((site) => site.id === state.editingSiteId)?.sortOrder || 0 : 9999,
      status: fields.status.value,
      maintenanceStatus: fields.maintenanceStatus.value
    };
  }

  async function saveSite(event) {
    event.preventDefault();
    const { siteLimit } = contentLimits();
    if (!state.editingSiteId && state.data.sites.length >= siteLimit) return showToast(t("卡片数量已达到 {0} 张上限。", siteLimit), true);
    const payload = sitePayloadFromForm();
    setFormBusy(siteForm, true);
    try {
      await api(state.editingSiteId ? `/api/admin/sites/${encodeURIComponent(state.editingSiteId)}` : "/api/admin/sites", { method: state.editingSiteId ? "PUT" : "POST", body: payload });
      setFormBaseline(siteForm);
      siteDialog.close();
      await loadData();
      showToast(state.editingSiteId ? "卡片已保存。" : "卡片已添加。 ");
    } catch (error) {
      if (!(await handleContentConflict(error, "site"))) showToast(error.message, true);
    } finally {
      setFormBusy(siteForm, false);
    }
  }

  async function deleteSite(site) {
    if (!(await confirmAction("删除卡片", t("确定删除“{0}”吗？删除后可以通过之前导出的备份恢复。", site.name)))) return;
    try {
      await api(`/api/admin/sites/${encodeURIComponent(site.id)}`, { method: "DELETE" });
      await loadData();
      showToast("卡片已删除。 ");
    } catch (error) { if (!(await handleContentConflict(error))) showToast(error.message, true); }
  }

  async function moveSite(site, direction) {
    const group = state.data.sites.filter(item => siteScope(item) === siteScope(site) && siteCategory(item) === siteCategory(site))
      .sort((left, right) => left.sortOrder - right.sortOrder);
    const index = group.findIndex((item) => item.id === site.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= group.length) return;
    [group[index], group[target]] = [group[target], group[index]];
    try {
      await api("/api/admin/reorder", { method: "POST", body: { entity: "sites", ids: group.map((item) => item.id) } });
      await loadData();
    } catch (error) { if (!(await handleContentConflict(error))) showToast(error.message, true); }
  }

  function openBatchDialog() {
    batchForm.reset();
    state.batchSites = [];
    bind(document.querySelector("[data-batch-summary]"), "尚未解析");
    document.querySelector("[data-batch-submit]").disabled = true;
    const preview = document.querySelector("[data-batch-preview]");
    preview.replaceChildren();
    const empty = createElement("div", "panel-empty compact-empty");
    empty.append(icon("fa-layer-group"), createElement("strong", "", () => t("等待解析卡片数据")));
    preview.appendChild(empty);
    showEditor(batchDialog, batchForm.elements.json);
    syncDialogScrollLock();
    setFormBaseline(batchForm);
  }

  function parseBatchInput() {
    let rows;
    try { rows = JSON.parse(batchForm.elements.json.value); } catch (_) {
      state.batchSites = [];
      bind(document.querySelector("[data-batch-summary]"), "JSON 格式不正确");
      document.querySelector("[data-batch-submit]").disabled = true;
      showToast("批量数据不是有效的 JSON。", true);
      return false;
    }
    try {
      if (!Array.isArray(rows) || !rows.length) throw new Error("请提供至少一张卡片组成的 JSON 数组。");
      const { siteLimit, batchSiteLimit, copyTextLimit } = contentLimits();
      if (rows.length > batchSiteLimit) throw new Error(t("每次最多批量添加 {0} 张卡片。", batchSiteLimit));
      if (state.data.sites.length + rows.length > siteLimit) throw new Error(t("添加后会超过 {0} 张卡片上限。", siteLimit));
      const categoryIds = new Set(state.data.categories.map((category) => category.id));
      const knownIds = new Set(state.data.sites.map((site) => site.id));
      const knownNames = new Set(state.data.sites.map((site) => site.name.toLocaleLowerCase("zh-CN")));
      const knownUrls = new Set(state.data.sites.flatMap((site) => [site.url, site.secondaryUrl].filter(Boolean)));
      rows.forEach((row, index) => {
        const number = index + 1;
        if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(t("第 {0} 条", number) + " " + t("必须是卡片对象。"));
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(row.id || ""))) throw new Error(t("第 {0} 条", number) + " " + t("卡片 ID 不正确。"));
        if (!String(row.name || "").trim() || !String(row.description || "").trim()) throw new Error(t("第 {0} 条", number) + " " + t("缺少名称或描述。"));
        if (row.isHidden != null && typeof row.isHidden !== "boolean") throw new Error(t("第 {0} 条", number) + " " + t("卡片隐藏状态必须为布尔值。"));
        if (!row.isHidden && row.hiddenCollectionId != null) throw new Error(t("第 {0} 条", number) + " " + t("公开卡片不能指定隐藏板块。"));
        if (siteScope(row) !== "new-world" && row.hiddenCategoryId != null) throw new Error(t("第 {0} 条", number) + " " + t("资源分类与板块不匹配。"));
        if (!row.isHidden && !categoryIds.has(row.category)) throw new Error(t("第 {0} 条", number) + " " + t("所属分类不存在。"));
        if (row.isHidden && !hiddenCollectionById(siteScope(row))) throw new Error(t("第 {0} 条", number) + " " + t("隐藏收藏不存在。"));
        if (row.isHidden) {
          const scope = siteScope(row);
          const key = siteCategory(row);
          if (!categoriesFor(scope).some(c => c.id !== "all" && c.id === key)) throw new Error(t("第 {0} 条", number) + " " + t("所属分类不存在。"));
        }
        if (row.hiddenCollectionId !== "private-collection" && row.privateType != null) throw new Error(t("第 {0} 条", number) + " " + t("只有「{0}」可设置私人类型。", collectionName("private-collection")));
        if (row.hiddenCollectionId !== "private-collection" && row.appStoreRegion != null) throw new Error(t("第 {0} 条", number) + " " + t("只有「{0}」应用可设置 App Store 地区。", collectionName("private-collection")));
        if (row.appStoreRegion != null && (row.privateType !== "app" || !new Set(["cn", "us"]).has(row.appStoreRegion))) throw new Error(t("第 {0} 条", number) + " " + t("App Store 地区不正确。"));
        for (const [url, text] of [[row.url, row.copyText], [row.secondaryUrl, row.secondaryCopyText]]) {
          if (text != null && (url || typeof text !== "string" || !text.trim() || text.length > copyTextLimit)) {
            throw new Error(t("第 {0} 条", number) + " " + t("复制内容须为 1–{0} 个字符，且不能同时填写链接。", copyTextLimit));
          }
        }
        if (!row.url && !row.copyText) throw new Error(t("第 {0} 条", number) + " " + t("缺少第一个按钮的链接或复制内容。"));
        if (row.singleLabel && row.urlLabel) throw new Error(t("第 {0} 条", number) + " " + t("不能同时填写单按钮和双按钮名称。"));
        const urls = [row.url, row.secondaryUrl].filter(Boolean);
        urls.forEach((value) => {
          let parsed;
          try { parsed = new URL(value); } catch (_) { throw new Error(t("第 {0} 条", number) + " " + t("链接格式不正确。")); }
          if (!new Set(["http:", "https:"]).has(parsed.protocol)) throw new Error(t("第 {0} 条", number) + " " + t("链接必须使用 HTTP(S)。"));
        });
        if (Boolean(row.secondaryUrl || row.secondaryCopyText) !== Boolean(row.secondaryUrlLabel) || (row.secondaryUrlLabel && !row.urlLabel)) throw new Error(t("第 {0} 条", number) + " " + t("设置第二个按钮时请填写两个按钮名称及对应的链接或复制内容。"));
        const nameKey = String(row.name).trim().toLocaleLowerCase("zh-CN");
        if (knownIds.has(row.id) || knownNames.has(nameKey)) throw new Error(t("第 {0} 条", number) + " " + t("ID 或名称与现有卡片重复。"));
        if (urls.some((url) => knownUrls.has(url))) throw new Error(t("第 {0} 条", number) + " " + t("链接与现有卡片重复。"));
        knownIds.add(row.id);
        knownNames.add(nameKey);
        urls.forEach((url) => knownUrls.add(url));
      });
    } catch (error) {
      state.batchSites = [];
      bind(document.querySelector("[data-batch-summary]"), () => lang.message(error.message));
      document.querySelector("[data-batch-submit]").disabled = true;
      showToast(error.message, true);
      return false;
    }
    state.batchSites = rows;
    bind(document.querySelector("[data-batch-summary]"), () => t("已解析 {0} 张卡片", rows.length));
    document.querySelector("[data-batch-submit]").disabled = false;
    const preview = document.querySelector("[data-batch-preview]");
    const tableWrap = createElement("div", "table-wrap");
    const table = createElement("table", "data-table batch-preview-table");
    const head = document.createElement("thead");
    const headings = document.createElement("tr");
    for (const key of ["卡片", "位置 / 分类", "按钮", "状态"]) headings.append(bind(document.createElement("th"), key));
    head.append(headings);
    const body = document.createElement("tbody");
    rows.forEach((site) => {
      const row = document.createElement("tr");
      const card = document.createElement("td");
      const copy = createElement("div", "site-cell-copy");
      copy.append(createElement("strong", "", site.name), createElement("span", "", site.id));
      card.appendChild(copy);
      const privateDetails = () => site.isHidden ? [siteCategoryName(site), site.privateType === "app" ? appStoreRegionNames[site.appStoreRegion] || t("地区未设置") : null].filter(Boolean) : [];
      const categoryText = () => site.isHidden ? [hiddenCollectionById(siteScope(site))?.name || t("隐藏收藏"), ...privateDetails()].join(" · ") : categoryById(site.category)?.name || site.category;
      const category = createElement("td", "", categoryText);
      category.dataset.label = "位置";
      bind(category, "位置", "data-local-label");
      const buttons = createElement("td", "", () => t(site.urlLabel ? "双按钮" : "单按钮"));
      buttons.dataset.label = "按钮";
      bind(buttons, "按钮", "data-local-label");
      const status = createElement("td", "", () => t(site.status === "draft" ? "草稿" : "发布") + " · " + t({ review: "待复查", unavailable: "临时失效" }[site.maintenanceStatus] || "正常"));
      status.dataset.label = "状态";
      bind(status, "状态", "data-local-label");
      row.append(card, category, buttons, status);
      body.appendChild(row);
    });
    table.append(head, body);
    tableWrap.appendChild(table);
    preview.replaceChildren(tableWrap);
    return true;
  }

  async function saveBatchSites(event) {
    event.preventDefault();
    if (!parseBatchInput()) return;
    setFormBusy(batchForm, true);
    try {
      const { payload } = await api("/api/admin/sites/batch", { method: "POST", body: { sites: state.batchSites } });
      setFormBaseline(batchForm);
      batchDialog.close();
      await loadData();
      showToast(t("已批量添加 {0} 张卡片。", payload.created));
    } catch (error) { if (!(await handleContentConflict(error, "batch"))) showToast(error.message, true); }
    finally { setFormBusy(batchForm, false); }
  }

  function nextCategoryId(base) {
    const seed = (base || "category").slice(0, 55).replace(/-+$/, "") || "category";
    const used = new Set([...categoriesFor(categoryScopeId()).map(c => c.id), "ppt", "app", "all", ...state.data.sites.map(site => site.id)]);
    let id = seed;
    let suffix = 2;
    while (used.has(id)) { id = `${seed}-${suffix}`; suffix += 1; }
    return id;
  }

  const iconDialog = document.querySelector("[data-icon-dialog]");
  const iconGrid = iconDialog.querySelector("[data-icon-grid]");
  const iconSearch = iconDialog.querySelector("[data-icon-search]");
  const iconCount = iconDialog.querySelector("[data-icon-count]");
  const iconKeywords = {
    link: "链接网址导航", globe: "网站论坛网络地球", film: "电影影视视频", "play-circle": "播放动漫番剧影视",
    "cloud-download-alt": "云下载资源网盘", "folder-open": "文件夹资源", "mobile-alt": "手机苹果应用ios", robot: "安卓机器人android",
    desktop: "电脑桌面软件pc", tools: "工具维修", gamepad: "游戏手柄", star: "星星收藏",
    heart: "喜欢爱心收藏", lock: "私人密码锁", archive: "备用资源归档", tags: "标签分类",
    "layer-group": "全部分类图层", "door-open": "入口隐藏空间", book: "图书阅读小说", music: "音乐歌曲",
    image: "图片照片壁纸", code: "代码编程开发", comments: "聊天社区论坛", "shopping-cart": "购物商城",
    download: "下载资源", cloud: "云网盘", video: "视频影视录像", "headphones": "耳机音乐",
    "map-marker-alt": "地图定位", shield: "盾牌安全", "shield-alt": "盾牌安全", key: "密码钥匙",
    home: "主页首页房子", bookmark: "书签收藏", search: "搜索放大镜", palette: "调色板主题设计",
    camera: "相机摄影", "graduation-cap": "教育学习", newspaper: "新闻资讯", "file-pdf": "文件文档",
    "paper-plane": "飞机消息电报", envelope: "邮件信箱", "user-friends": "用户好友", "box-open": "开箱资源"
  };
  let iconNames;
  let iconTarget = categoryForm.elements.icon;
  function renderIconChoices(limit = 60) {
    if (!iconNames) return;
    const query = iconSearch.value.trim().toLowerCase().replace(/^fa-/, "");
    const selected = iconTarget.value.trim();
    const matches = iconNames.filter(name => name.includes(query) || iconKeywords[name]?.includes(query));
    if (iconTarget === noticeForm.elements.icon) {
      if ("none 无图标".includes(query)) matches.unshift("none");
      if ("18+ 年龄".includes(query)) matches.unshift("18+");
    }
    const first = query || selected.slice(3);
    if (matches.includes(first)) matches.unshift(...matches.splice(matches.indexOf(first), 1));
    bind(iconCount, () => query ? (matches.length ? t("找到 {0} 个图标", matches.length) : t("没有匹配的图标，试试英文名称或其他关键词。")) : t("常用优先 · 共 {0} 个图标", matches.length));
    const nodes = matches.slice(0, limit).map(name => {
      const special = name === "none" || name === "18+";
      const code = special ? name : "fa-" + name;
      const button = createElement("button", "icon-choice");
      button.type = "button";
      button.title = code;
      button.setAttribute("aria-label", code);
      button.setAttribute("aria-pressed", String(code === selected));
      if (special) bind(button, name === "none" ? "无图标" : name);
      else button.append(icon(code), createElement("span", "", name));
      button.addEventListener("click", () => {
        iconTarget.value = code;
        iconTarget.dispatchEvent(new Event("input", { bubbles: true }));
        iconDialog.close();
      });
      return button;
    });
    if (matches.length > limit) {
      const more = createElement("button", "secondary-button", () => t("显示更多"));
      more.type = "button";
      more.addEventListener("click", () => {
        renderIconChoices(limit + 60);
        iconGrid.children[limit].focus();
      });
      nodes.push(more);
    }
    iconGrid.replaceChildren(...nodes);
  }
  iconSearch.addEventListener("input", () => {
    renderIconChoices();
    iconGrid.scrollTop = 0;
  });
  async function openIconLibrary(field) {
    iconTarget = field;
    bind(document.getElementById("icon-title"), field === noticeForm.elements.icon ? "选择提示图标" : "选择分类图标");
    iconSearch.value = "";
    iconDialog.showModal();
    iconGrid.scrollTop = 0;
    if (!iconNames) {
      bind(iconCount, "正在加载图标…");
      try {
        const response = await fetch("./solid-icons.json");
        if (!response.ok) throw new Error();
        const names = await response.json();
        const common = Object.keys(iconKeywords).filter(name => names.includes(name));
        iconNames = [...new Set([...common, ...names])];
      } catch {
        bind(iconCount, "图标库加载失败，请关闭后重试，或手动输入代码。");
        return;
      }
    }
    renderIconChoices();
  }
  categoryForm.querySelector("[data-open-icons]").addEventListener("click", () => openIconLibrary(categoryForm.elements.icon));
  noticeForm.querySelector("[data-notice-icon]").addEventListener("click", () => openIconLibrary(noticeForm.elements.icon));
  iconDialog.querySelector("[data-close-icons]").addEventListener("click", () => iconDialog.close());
  iconDialog.addEventListener("click", event => {
    if (event.target === iconDialog) iconDialog.close();
  });
  categoryDialog.addEventListener("close", () => iconDialog.close());

  function previewCategoryIcon() {
    const value = categoryForm.elements.icon.value.trim();
    const preview = categoryForm.querySelector("[data-icon-preview]");
    const glyph = icon(/^fa-[a-z0-9-]+$/.test(value) ? value : "fa-question");
    preview.replaceChildren(glyph);
    if (getComputedStyle(glyph, "::before").content === "none") preview.replaceChildren(icon("fa-question"));
  }
  categoryForm.elements.icon.addEventListener("input", previewCategoryIcon);

  function openCategoryDialog(category = null) {
    const system = category?.id === "all";
    categoryForm.reset();
    state.editingCategoryId = category?.id || null;
    bind(document.querySelector("[data-category-dialog-title]"), system ? "编辑全部入口" : category ? "编辑分类" : "添加分类");
    const fields = categoryForm.elements;
    fields.id.closest("label").hidden = system;
    fields.isVisible.closest("label").hidden = system;
    fields.isVisible.disabled = system;
    fields.id.readOnly = true;
    if (category) {
      fields.id.value = category.id;
      fields.name.value = category.name;
      fields.icon.value = category.icon;
      fields.isVisible.checked = category.isVisible !== false;
    } else {
      fields.icon.value = "fa-link";
      fields.isVisible.checked = true;
    }
    categoryForm.querySelector(".dialog-scroll").scrollTop = 0;
    showEditor(categoryDialog, fields.name);
    previewCategoryIcon();
    syncDialogScrollLock();
    setFormBaseline(categoryForm);
  }

  function categoryEndpoint(id) {
    const scope = categoryScopeId();
    const base = scope === "public" && id !== "all" ? "/api/admin/categories" : "/api/admin/scoped-categories/" + scope;
    return id ? base + "/" + encodeURIComponent(id) : base;
  }

  async function saveCategory(event) {
    event.preventDefault();
    const { categoryLimit } = contentLimits();
    if (!state.editingCategoryId && categoriesFor(categoryScopeId()).length - 1 >= categoryLimit) {
      return showToast(t("每个板块最多包含 {0} 个普通分类。", categoryLimit), true);
    }
    const fields = categoryForm.elements;
    const payload = {
      id: state.editingCategoryId || fields.id.value,
      name: fields.name.value,
      icon: fields.icon.value,
      isVisible: fields.isVisible.checked,
      sortOrder: state.editingCategoryId ? editableCategory(state.editingCategoryId)?.sortOrder || 0 : 9999
    };
    setFormBusy(categoryForm, true);
    try {
      await api(categoryEndpoint(state.editingCategoryId), { method: state.editingCategoryId ? "PUT" : "POST", body: payload });
      setFormBaseline(categoryForm);
      categoryDialog.close();
      await loadData();
      showToast(state.editingCategoryId ? "分类已保存。" : "分类已添加。 ");
    } catch (error) { if (!(await handleContentConflict(error, "category"))) showToast(error.message, true); }
    finally { setFormBusy(categoryForm, false); }
  }

  async function deleteCategory(category) {
    const count = state.data.sites.filter((site) => siteScope(site) === categoryScopeId() && siteCategory(site) === category.id).length;
    if (count) {
      showToast(t("“{0}”中还有 {1} 张卡片，请先移动或删除。", category.name, count), true);
      return;
    }
    if (!(await confirmAction("删除分类", t("确定删除空分类“{0}”吗？", category.name)))) return;
    try {
      await api(categoryEndpoint(category.id), { method: "DELETE" });
      await loadData();
      showToast("分类已删除。 ");
    } catch (error) { if (!(await handleContentConflict(error))) showToast(error.message, true); }
  }

  async function moveCategory(category, direction) {
    const categories = categoriesFor(categoryScopeId()).slice(1);
    const index = categories.findIndex((item) => item.id === category.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= categories.length) return;
    [categories[index], categories[target]] = [categories[target], categories[index]];
    try {
      const ids = categories.map(item => item.id);
      if (state.categoryScope === "public") await api("/api/admin/reorder", { method: "POST", body: { entity: "categories", ids } });
      else await api(categoryEndpoint(), { method: "PATCH", body: { ids } });
      await loadData();
    } catch (error) { if (!(await handleContentConflict(error))) showToast(error.message, true); }
  }

  function confirmAction(title, message) {
    if (confirmDialog.open) return Promise.resolve(false);
    bind(document.querySelector("[data-confirm-title]"), title);
    bind(document.querySelector("[data-confirm-message]"), () => lang.message(message));
    confirmDialog.returnValue = "";
    confirmDialog.showModal();
    syncDialogScrollLock();
    return new Promise((resolve) => {
      confirmDialog.addEventListener("close", () => resolve(confirmDialog.returnValue === "confirm"), { once: true });
    });
  }

  async function saveHiddenSettings(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const collectionId = form.dataset.collectionId;
    const existing = hiddenCollectionById(collectionId);
    const next = form.elements.passphrase.value;
    if (next !== form.elements.passphraseConfirm.value) return showToast("两次输入的新密码不一致。", true);
    if (!next.trim() && (next || (form.elements.enabled.checked && !existing?.hasPassphrase))) {
      return showToast("请填写有效密码。", true);
    }
    const save = beginSettingsSave(form);
    if (!save) return;
    try {
      await api(`/api/admin/hidden-collections/${encodeURIComponent(collectionId)}`, { method: "PUT", body: {
        id: collectionId,
        name: form.elements.name.value,
        icon: form.elements.icon.value,
        eyebrow: form.elements.eyebrow.value,
        passphrase: form.elements.passphrase.value,
        welcome: form.elements.welcome.value,
        enabled: form.elements.enabled.checked,
        sortOrder: existing?.sortOrder || 0
      } });
      if (pendingSettings !== save) return;
      if (form.elements.passphrase.value === save.values.passphrase &&
          form.elements.passphraseConfirm.value === save.values.passphraseConfirm) {
        form.elements.passphrase.value = form.elements.passphraseConfirm.value = "";
        save.values.passphrase = save.values.passphraseConfirm = "";
      }
      await loadData(save);
      showToast(t("{0}设置已保存。", collectionName(collectionId)));
    } catch (error) { if (!(await handleContentConflict(error, `settings:${collectionId}`))) showToast(error.message, true); }
    finally { finishSettingsSave(save); }
  }

  // The forms share a content revision. Serialize writes, but allow editing while a save is pending.
  function beginSettingsSave(form) {
    if (pendingSettings) return null;
    pendingSettings = { form, values: formDraftValues(form, true) };
    for (const item of settingsForms) item.querySelector('button[type="submit"]').disabled = true;
    setFormBusy(form, true);
    document.querySelector("[data-import]").disabled = true;
    return pendingSettings;
  }

  function finishSettingsSave(save) {
    if (pendingSettings !== save) return;
    pendingSettings = null;
    save.values = {};
    setFormBusy(save.form, false);
    for (const item of settingsForms) item.querySelector('button[type="submit"]').disabled = false;
    document.querySelector("[data-import]").disabled = false;
  }

  function renderNoticeFields() {
    const { icon: field, text } = noticeForm.elements;
    const code = field.value;
    noticeForm.querySelector("[data-notice-count]").textContent = String(text.value.length);
    noticeForm.querySelector("[data-notice-icon]").replaceChildren(
      code === "none" ? t("无图标") : code === "18+" ? code : icon(code)
    );
  }

  function noticeValues(preview = false) {
    const values = formDraftValues(noticeForm);
    for (const key of ["title", "text", "enter", "exit"]) values[key] = values[key].trim();
    if ((preview || values.enabled) && (!values.title || !values.text)) {
      showToast("请填写弹窗标题和提示内容。", true);
      return null;
    }
    if (window.SakuraEntryNotice.conflictingLabels(values.enter, values.exit)) {
      showToast("进入和退出按钮的文字不能相同。", true);
      return null;
    }
    return values;
  }

  noticeForm.addEventListener("input", renderNoticeFields);
  noticeForm.querySelector("[data-notice-preview]").addEventListener("click", () => {
    const values = noticeValues(true);
    if (values) window.SakuraEntryNotice.show(values);
  });
  noticeForm.querySelector("[data-notice-reset]").addEventListener("click", async () => {
    if (!(await confirmAction("恢复默认提示", "替换当前文案和图标，保留启用状态。保存后生效。"))) return;
    applyFormDraft(noticeForm, { ...state.data.entryNoticeDefaults, enabled: noticeForm.elements.enabled.checked });
    renderNoticeFields();
    updateUnsavedIndicator(noticeForm);
  });
  noticeForm.addEventListener("submit", async event => {
    event.preventDefault();
    const values = noticeValues();
    if (!values) return;
    if (state.data.entryNotice.enabled && !values.enabled &&
        !(await confirmAction("关闭进入提示", "关闭后，密码验证通过将直接显示该板块内容。确定关闭吗？"))) return;
    const save = beginSettingsSave(noticeForm);
    if (!save) return;
    try {
      await api("/api/admin/entry-notice", { method: "PUT", body: values });
      await loadData(save);
      showToast(values.enabled ? "进入提示已保存并启用。" : "进入提示已保存，当前未启用。");
    } catch (error) {
      if (!(await handleContentConflict(error, "notice"))) showToast(error.message, true);
    } finally { finishSettingsSave(save); }
  });

  function renderAnnouncementPreview() {
    const text = announcementForm.elements.text.value.trim();
    document.querySelector("[data-announcement-count]").textContent = String(announcementForm.elements.text.value.length);
    const preview = document.querySelector("[data-announcement-preview]");
    const label = preview.querySelector("span");
    if (text) lang.raw(label, text);
    else bind(label, "公告预览会显示在这里。");
    preview.classList.toggle("is-empty", !text);
  }

  async function saveAnnouncement(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const startsAt = dateTimeIsoValue(form.elements.startsAt.value);
    const endsAt = dateTimeIsoValue(form.elements.endsAt.value);
    if (form.elements.startsAt.value && !startsAt) { showToast("公告开始时间不正确。", true); return; }
    if (form.elements.endsAt.value && !endsAt) { showToast("公告结束时间不正确。", true); return; }
    const save = beginSettingsSave(form);
    if (!save) return;
    try {
      await api("/api/admin/announcement", { method: "PUT", body: {
        text: form.elements.text.value,
        enabled: form.elements.enabled.checked,
        startsAt,
        endsAt
      } });
      await loadData(save);
      showToast(save.values.enabled ? "临时公告已保存并启用。" : "临时公告已保存，当前未启用。");
    } catch (error) { if (!(await handleContentConflict(error, "announcement"))) showToast(error.message, true); }
    finally { finishSettingsSave(save); }
  }

  async function exportBackup(successMessage = "备份已导出。 ") {
    const epoch = sessionEpoch;
    try {
      const response = await fetch("/api/admin/export", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (epoch !== sessionEpoch) return false;
      if (response.status === 401) { expireSession(); return false; }
      if (!response.ok) throw new Error("导出备份失败。 ");
      const blob = await response.blob();
      if (epoch !== sessionEpoch) return false;
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `sakura-nav-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      link.hidden = true;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      showToast(successMessage);
      return true;
    } catch (error) {
      showToast(error.message, true);
      return false;
    }
  }

  async function importBackup(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const epoch = sessionEpoch;
    const maxBytes = contentLimits().backupByteLimit;
    if (file.size > maxBytes) { showToast(t("备份文件不能超过") + " " + maxBytes / MIB + " MiB", true); return; }
    let backup;
    try { backup = JSON.parse(await file.text()); } catch (_) { showToast("选择的文件不是有效 JSON。", true); return; }
    if (epoch !== sessionEpoch) return;
    try {
      await api("/api/admin/import/validate", { method: "POST", body: backup });
    } catch (error) { showToast(error.message, true); return; }
    if (!(await confirmAction("导入备份", "系统会先下载当前数据备份，再替换全部分类、卡片、隐藏板块设置以及备份中的临时公告和进入提示。保留当前密码，忽略旧备份中的密码。确定继续吗？"))) return;
    if (!(await exportBackup("导入前的当前数据已自动备份。"))) {
      showToast("当前数据未能备份，已取消导入。", true);
      return;
    }
    try {
      const { payload } = await api("/api/admin/import", { method: "POST", body: backup });
      await loadData();
      showToast(t("已导入 {0} 个分类和 {1} 张卡片。", payload.categories, payload.sites));
    } catch (error) { if (!(await handleContentConflict(error))) showToast(error.message, true); }
  }

  loginForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginError.hidden = true;
    const button = loginForm.querySelector("button[type='submit']");
    if (button.disabled) return;
    setPasswordVisible(false);
    passwordToggle.disabled = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    bind(button.querySelector("span"), "登录中…");
    try {
      const { payload } = await api("/api/admin/login", { method: "POST", body: {
        username: loginForm.elements.username.value,
        password: loginForm.elements.password.value
      } });
      startSession(payload);
      if (!state.csrf) return;
      loginForm.elements.password.value = "";
      await loadData();
      showApp();
      const restored = restoreSessionDraft();
      if (restored) showToast("公开草稿已恢复，请确认后继续保存。");
    } catch (error) {
      showLogin(error.message);
    } finally {
      passwordToggle.disabled = false;
      button.removeAttribute("aria-busy");
      bind(button.querySelector("span"), "登录");
      button.disabled = false;
    }
  });

  document.querySelector("[data-logout]")?.addEventListener("click", async () => {
    if (hasUnsavedChanges() && !(await confirmAction("放弃未保存修改", "退出后台会丢失尚未保存的修改，确定退出吗？"))) return;
    const csrf = state.csrf;
    clearSessionDraft();
    clearAdminSession();
    app.hidden = true;
    sessionLoading.hidden = false;
    sessionChannel?.postMessage("logout");
    let logoutFailed = false;
    try {
      await api("/api/admin/logout", { method: "POST", headers: { "X-Sakura-CSRF": csrf } });
    } catch (error) {
      logoutFailed = error.status !== 401;
    }
    showLogin(logoutFailed ? "未能确认退出，请检查网络并刷新页面确认登录状态。" : "");
    if (!logoutFailed) showToast("已安全退出后台。");
  });
  setupAdminThemeControls();
  window.addEventListener("sakura-locale-ready", () => {
    updateCountries();
    numberFormatter = new Intl.NumberFormat(lang.locale);
  });
  window.addEventListener("sakura-language", () => {
    for (const field of document.querySelectorAll("#site-filters select")) field.title = field.selectedOptions[0]?.text || "";
    if (state.csrf) {
      renderSystemStatus();
      updateCardPreview();
      renderNoticeFields();
      for (const field of [siteForm.elements.copyText, siteForm.elements.secondaryCopyText]) {
        if (field.validity.customError) field.setCustomValidity(t("请输入复制内容"));
      }
    }
    positionSelection();
    positionJump();
    scheduleMobileLayout();
  });

  document.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => selectTab(button.dataset.tab)));
  document.querySelector("[data-add-site]")?.addEventListener("click", () => openSiteDialog());
  document.querySelector("[data-batch-add]")?.addEventListener("click", openBatchDialog);
  document.querySelector("[data-add-category]")?.addEventListener("click", () => openCategoryDialog());
  document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => requestDialogClose(button.closest("dialog"))));
  ["data-site-search", "data-site-category-filter", "data-site-visibility-filter", "data-site-private-type-filter", "data-site-region-filter", "data-site-status-filter", "data-site-maintenance-filter"].forEach((attribute) => {
    const control = document.querySelector(`[${attribute}]`);
    control?.addEventListener(control.matches("input") ? "input" : "change", () => {
      if (control.hasAttribute("data-site-visibility-filter")) selectedIds.clear();
      if (control.matches("select") && filterToggle.offsetWidth) {
        closeFilters();
        filterToggle.focus({ preventScroll: true });
      }
      refreshResults();
    });
  });
  siteForm?.addEventListener("submit", saveSite);
  batchForm?.addEventListener("submit", saveBatchSites);
  document.querySelector("[data-batch-parse]")?.addEventListener("click", parseBatchInput);
  categoryForm?.addEventListener("submit", saveCategory);
  hiddenSettingsForms.forEach((form) => {
    form.addEventListener("submit", saveHiddenSettings);
  });
  announcementForm?.addEventListener("submit", saveAnnouncement);
  announcementForm?.addEventListener("input", renderAnnouncementPreview);
  document.querySelector("[data-export]")?.addEventListener("click", () => exportBackup());
  document.querySelector("[data-import]")?.addEventListener("change", importBackup);
  document.querySelector("[data-analytics-range]")?.addEventListener("change", loadAnalytics);
  document.querySelector("[data-analytics-refresh]")?.addEventListener("click", loadAnalytics);
  document.querySelector("[data-analytics-enabled]")?.addEventListener("change", saveAnalyticsEnabled);
  document.querySelector("[data-analytics-clear]")?.addEventListener("click", clearAnalytics);
  document.querySelector("[data-click-analytics-enabled]")?.addEventListener("change", saveClickAnalyticsEnabled);
  document.querySelector("[data-click-analytics-clear]")?.addEventListener("click", clearClickAnalytics);
  document.querySelector("[data-versions-refresh]")?.addEventListener("click", loadVersions);

  siteForm?.addEventListener("input", (event) => {
    const fields = siteForm.elements;
    if (event.target === fields.id) {
      state.idTouched = true;
      const idHelp = siteForm.querySelector("[data-id-help]");
      if (idHelp) bind(idHelp, "已手动修改，创建后将保持不变。");
    }
    if (!state.editingSiteId && !state.idTouched && (event.target === fields.name || event.target === fields.url || event.target === fields.primaryKind)) {
      const generated = adminCore?.preferredSiteId(fields.name.value, fields.primaryKind.value === "copy" ? "" : fields.url.value) || (fields.primaryKind.value === "copy" ? "copy" : "");
      fields.id.value = nextUniqueId(generated);
      const idHelp = siteForm.querySelector("[data-id-help]");
      if (idHelp) bind(idHelp, generated ? "已自动生成，可在保存前修改；创建后保持不变。" : "填写名称和网址后将自动生成。");
    }
    if ([...fields.cardType, ...siteForm.elements.location].includes(event.target)) updateSiteFormVisibility();
    if (event.target === fields.copyText || event.target === fields.secondaryCopyText) event.target.setCustomValidity(event.target.value.trim() ? "" : t("请输入复制内容"));
    updateCardPreview();
  });
  siteForm?.addEventListener("change", () => { updateSiteFormVisibility(); updateCardPreview(); });
  categoryForm?.elements.name.addEventListener("input", () => {
    if (state.editingCategoryId) return;
    categoryForm.elements.id.value = nextCategoryId(adminCore?.slugify(categoryForm.elements.name.value) || "");
  });

  trackedForms.forEach((form) => {
    ["input", "change"].forEach((eventName) => form.addEventListener(eventName, () => updateUnsavedIndicator(form)));
  });

  [siteDialog, batchDialog, categoryDialog].forEach((dialog) => dialog?.addEventListener("click", (event) => {
    if (event.target === dialog) requestDialogClose(dialog);
  }));
  [siteDialog, batchDialog, categoryDialog].forEach((dialog) => dialog?.addEventListener("cancel", (event) => {
    event.preventDefault();
    requestDialogClose(dialog);
  }));
  [siteDialog, batchDialog, categoryDialog, confirmDialog].forEach((dialog) => dialog?.addEventListener("close", syncDialogScrollLock));
  window.addEventListener("resize", schedulePreviewFitCheck);
  window.addEventListener("pagehide", () => {
    if (state.csrf) {
      clearAdminSession();
      app.hidden = true;
      sessionLoading.hidden = false;
    }
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) window.location.reload();
  });
  window.addEventListener("beforeunload", (event) => {
    if (!hasUnsavedChanges()) return;
    event.preventDefault();
    event.returnValue = "";
  });

  (async () => {
    try {
      const { payload } = await api("/api/admin/session");
      startSession(payload);
      if (!state.csrf) return;
      await loadData();
      showApp();
      const restored = restoreSessionDraft();
      if (restored) showToast("公开草稿已恢复，请确认后继续保存。");
    } catch (error) {
      const visibleInitializationErrors = new Set(["ADMIN_NOT_CONFIGURED", "REQUEST_TIMEOUT", "NETWORK_ERROR"]);
      if (loginPage.hidden) showLogin(visibleInitializationErrors.has(error.code) ? error.message : "");
    }
  })();
})();
