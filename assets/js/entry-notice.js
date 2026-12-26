(() => {
  "use strict";
  // Check every locale, including ones the editor isn't currently using.
  function sameLabel(a, b) {
    const key = value => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    return key(a) === key(b);
  }
  function conflictingLabels(enter, exit) {
    return [["进入", "退出"], ["進入", "離開"], ["Enter", "Exit"]]
      .some(([yes, no]) => sameLabel(enter || yes, exit || no));
  }

  // Keep single line breaks and interpret only standalone bracketed headings.
  function noticeBlocks(text) {
    const blocks = [];
    let paragraph = [];
    function flush() {
      if (paragraph.length) blocks.push({ tag: "p", text: paragraph.join("\n") });
      paragraph = [];
    }
    for (const line of text.split(/\r\n?|\n/)) {
      const heading = /^【([^【】]+)】$/.exec(line.trim());
      if (heading && heading[1].trim()) {
        flush();
        blocks.push({ tag: "h3", text: heading[1].trim() });
      } else if (!line.trim()) flush();
      else paragraph.push(line);
    }
    flush();
    return blocks;
  }

  // Preview and live access use the same DOM. Only the caller handles authorization.
  function show(notice, onDecision = () => {}) {
    const { t, bind } = window.SakuraLanguage;
    const dialog = document.createElement("dialog");
    dialog.className = "entry-notice";
    dialog.setAttribute("aria-labelledby", "entry-notice-title");
    dialog.setAttribute("aria-describedby", "entry-notice-body");
    const append = (parent, tag, cls, text = "") => {
      const node = document.createElement(tag);
      node.className = cls;
      node.textContent = text;
      parent.append(node);
      return node;
    };
    const panel = append(dialog, "div", "entry-notice-panel");
    const header = append(panel, "div", "entry-notice-header");
    const close = append(header, "button", "entry-notice-close", "×");
    bind(close, "关闭", "aria-label");
    if (notice.icon !== "none") {
      const emblem = append(header, "div", "entry-notice-icon");
      emblem.setAttribute("aria-hidden", "true");
      if (notice.icon === "18+") {
        emblem.classList.add("entry-notice-age");
        emblem.textContent = notice.icon;
      } else if (/^fa-[a-z0-9-]+$/.test(notice.icon)) append(emblem, "i", "fas " + notice.icon);
    }
    append(header, "h2", "", notice.title).id = "entry-notice-title";
    const scroll = append(panel, "div", "entry-notice-scroll initial-focus");
    scroll.tabIndex = 0;
    scroll.autofocus = true;
    scroll.addEventListener("blur", () => scroll.classList.remove("initial-focus"), { once: true });
    const body = append(scroll, "div", "entry-notice-body");
    body.id = "entry-notice-body";
    for (const block of noticeBlocks(notice.text)) append(body, block.tag, "", block.text);
    if (notice.text.length <= 20) body.classList.add("entry-notice-short");
    const actions = append(panel, "div", "entry-notice-actions");
    const hint = append(actions, "div", "entry-notice-more");
    hint.setAttribute("aria-hidden", "true");
    function updateHint() {
      hint.hidden = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1;
    }
    const observer = new ResizeObserver(updateHint);
    scroll.addEventListener("scroll", updateHint, { passive: true });
    const accept = append(actions, "button", "entry-notice-accept", notice.enter || "进入");
    const exit = append(actions, "button", "entry-notice-exit", notice.exit || "退出");
    // Older settings can predate the cross-language check. Keep both actions distinct.
    const collision = () => sameLabel(notice.enter || t("进入"), notice.exit || t("退出"));
    bind(accept, () => collision() ? t("进入") : notice.enter || t("进入"));
    bind(exit, () => collision() ? t("退出") : notice.exit || t("退出"));
    const status = append(actions, "small", "");
    status.setAttribute("role", "status");
    let finished = false;
    let outside = false;
    function removeDialog() {
      observer.disconnect();
      document.documentElement.classList.remove("entry-notice-open");
      dialog.close();
      dialog.remove();
    }
    function dismiss() {
      if (finished) return;
      finished = true;
      removeDialog();
      onDecision(false);
    }
    close.onclick = exit.onclick = dismiss;
    dialog.oncancel = event => { event.preventDefault(); dismiss(); };
    dialog.onclose = dismiss;
    dialog.onkeydown = event => {
      if (event.key === "Tab") scroll.classList.remove("initial-focus");
      if (event.key === "Enter" && event.repeat) event.preventDefault();
    };
    dialog.onpointerdown = event => { outside = event.target === dialog; };
    dialog.onclick = event => { if (outside && event.target === dialog) dismiss(); };
    accept.onclick = async () => {
      if (finished || accept.disabled) return;
      accept.disabled = true;
      bind(status, "正在进入…");
      try {
        const next = await onDecision(true);
        if (finished) return;
        finished = true;
        removeDialog();
        next?.();
      } catch {
        if (!finished) bind(status, "暂时无法进入，请退出后重新输入密码。");
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    document.documentElement.classList.add("entry-notice-open");
    scroll.focus({ preventScroll: true });
    observer.observe(scroll);
    observer.observe(body);
    updateHint();
    return dismiss;
  }
  window.SakuraEntryNotice = Object.freeze({ show, conflictingLabels });
})();
