// Source strings are the fallback. Bind only static markup and explicit UI messages.
// Weak keys let removed cards, dialogs and private text be collected normally.
(() => {
  "use strict";
  const key = "sakura-language";
  const locales = new Map([["zh-CN", "简体中文"], ["zh-TW", "繁體中文"], ["en", "English"]]);
  const messages = new Map();
  const bindings = new WeakMap();
  const root = document.documentElement;
  let locale = "zh-CN";
  function preference() {
    try { return localStorage.getItem(key); } catch { return locale; }
  }
  const saved = preference();
  if (locales.has(saved)) locale = saved;
  if (locale !== "zh-CN") root.classList.add("language-loading");

  function t(source, ...args) {
    const pair = messages.get(source);
    let pattern = (locale === "zh-CN" ? source : pair?.[locale === "en" ? 1 : 0]) || source;
    if (!args.length) return pattern;
    if (locale === "en") {
      pattern = pattern.replace(/\{(\d+)\} ((?:anonymous |public )?)(cards|categories|sites|days|visitors|views|items|sections|icons|clicks|visits|versions|logs|characters)\b/g,
        (match, i, qualifier, noun) => Number(args[i]) === 1 ? "{" + i + "} " + qualifier + (noun === "categories" ? "category" : noun.slice(0, -1)) : match);
    }
    return pattern.replace(/\{(\d+)\}/g, (match, index) => args[index] ?? match);
  }

  // Match server-generated messages only. Never translate user-provided arguments.
  function message(value) {
    if (!value || locale === "zh-CN") return value;
    const source = value.trim();
    if (messages.has(source)) return t(source);
    const summary = /^(添加卡片|更新卡片|删除卡片|添加分类|更新分类|删除分类|更新隐藏收藏)：(.+)$/.exec(source);
    if (summary) return t(summary[1]) + (locale === "en" ? ": " : "：") + summary[2];
    for (const [key, regex] of templates) {
      const match = regex.exec(source);
      if (match) {
        const args = match.slice(1);
        if (/^\{0\}(不能|只能|过长|格式|必须)|^请填写/.test(key)) args[0] = t(args[0]);
        return t(key, ...args);
      }
    }
    return value;
  }
  const templates = [];
  function add(pack) {
    for (const [source, pair] of Object.entries(pack)) {
      messages.set(source, pair);
      if (!source.includes("{0}") || !/[。]|^批量添加 |^移动 |^调整 |^导入备份：|^恢复历史版本：/.test(source)) continue;
      const pattern = source.split(/\{\d+\}/).map(part => part.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, "\\$&")).join("(.+?)");
      templates.push([source, new RegExp("^" + pattern + "$")]);
    }
  }

  function apply(node, attr, render) {
    const value = typeof render === "function" ? render() : t(render);
    if (attr) {
      if (node.getAttribute(attr) !== value) node.setAttribute(attr, value);
    } else if (node.textContent !== value) node.textContent = value;
  }
  function bind(node, render, attr = "") {
    if (!bindings.has(node)) bindings.set(node, new Map());
    bindings.get(node).set(attr, render);
    apply(node, attr, render);
    return node;
  }
  function raw(node, value, attr = "") {
    bindings.get(node)?.delete(attr);
    if (attr) node.setAttribute(attr, value);
    else node.textContent = value;
  }
  function translateTree(initial) {
    const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!initial) {
        bindings.get(node)?.forEach((render, attr) => apply(node, attr, render));
        continue;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.parentElement.matches("script, style, noscript, textarea")) continue;
        const original = node.data;
        const source = original.trim();
        if (messages.has(source)) bind(node, () => original.replace(source, () => t(source)));
      } else {
        for (const attr of ["title", "aria-label", "placeholder", "alt"]) {
          const source = node.getAttribute(attr);
          if (messages.has(source)) bind(node, source, attr);
        }
      }
    }
  }
  function change(next, persist = true) {
    if (!locales.has(next)) return;
    if (persist) {
      try { localStorage.setItem(key, next); } catch { /* Page-local preference. */ }
    }
    if (locale === next || !messages.has("语言")) return;
    const y = window.scrollY;
    locale = next;
    root.lang = locale;
    window.dispatchEvent(new Event("sakura-locale-ready"));
    translateTree(false);
    window.dispatchEvent(new Event("sakura-language"));
    window.scrollTo({ top: y, behavior: "instant" });
  }
  function picker(target, index) {
    const button = document.createElement("button");
    const panel = document.createElement("div");
    const header = target.closest(".header-actions");
    button.type = "button";
    button.className = header ? (header.closest(".admin-header") ? "secondary-button admin-icon-button" : "icon-button") : "language-trigger";
    const globe = document.createElement("i");
    globe.className = "fas fa-globe";
    globe.setAttribute("aria-hidden", "true");
    button.append(globe);
    panel.id = "languages-" + index;
    panel.className = "language-panel";
    panel.hidden = true;
    panel.setAttribute("role", "group");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", panel.id);
    button.dataset.languageToggle = "";
    bind(panel, "语言", "aria-label");
    for (const attr of ["aria-label", "title"]) bind(button, () => t("语言") + " · " + locales.get(locale), attr);
    function close(focus) {
      panel.hidden = true;
      button.setAttribute("aria-expanded", "false");
      if (focus) button.focus({ preventScroll: true });
    }
    for (const [code, name] of locales) {
      const option = document.createElement("button");
      option.type = "button";
      option.lang = code;
      option.dataset.locale = code;
      option.textContent = name;
      bind(option, () => String(locale === code), "aria-pressed");
      option.addEventListener("click", () => { close(true); change(code); });
      panel.append(option);
    }
    target.append(button, panel);
    button.addEventListener("click", () => {
      if (!panel.hidden) return close(false);
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      const bounds = button.getBoundingClientRect();
      panel.style.right = Math.min(0, bounds.right - panel.offsetWidth - 12) + "px";
      panel.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    });
    target.addEventListener("keydown", event => {
      if (panel.hidden) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const list = [...panel.children];
        const i = list.indexOf(document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? list.length - 1 :
          (i + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
        list[next].focus();
      }
    });
    document.addEventListener("click", event => { if (!target.contains(event.target)) close(false); });
    document.addEventListener("focusin", event => { if (!target.contains(event.target)) close(false); });
  }
  function init() {
    try {
      if (!messages.has("语言") || !messages.has(document.title)) {
        root.lang = locale = "zh-CN";
        return;
      }
      root.lang = locale;
      translateTree(true);
      document.querySelectorAll(".language-picker").forEach(picker);
      window.addEventListener("storage", event => {
        if (event.key === key) change(event.newValue || "zh-CN", false);
      });
      window.addEventListener("pageshow", event => {
        if (event.persisted) change(preference() || locale, false);
      });
    } finally { root.classList.remove("language-loading"); }
  }
  window.SakuraLanguage = {
    t, bind, raw, change, init, get locale() { return locale; },
    add, message
  };
})();
