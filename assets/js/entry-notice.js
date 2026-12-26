(() => {
  "use strict";
  // Preview and live access use the same DOM. Only the caller handles authorization.
  function show(notice, onDecision = () => {}) {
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
    const close = append(panel, "button", "entry-notice-close", "×");
    close.setAttribute("aria-label", "关闭");
    const scroll = append(panel, "div", "entry-notice-scroll");
    scroll.tabIndex = 0;
    if (notice.icon !== "none") {
      const emblem = append(scroll, "div", "entry-notice-icon");
      emblem.setAttribute("aria-hidden", "true");
      if (notice.icon === "18+") emblem.textContent = notice.icon;
      else if (/^fa-[a-z0-9-]+$/.test(notice.icon)) append(emblem, "i", "fas " + notice.icon);
    }
    append(scroll, "h2", "", notice.title).id = "entry-notice-title";
    append(scroll, "p", notice.text.length <= 20 ? "entry-notice-short" : "", notice.text).id = "entry-notice-body";
    const actions = append(panel, "div", "entry-notice-actions");
    const accept = append(actions, "button", "entry-notice-accept", notice.enter || "进入");
    const exit = append(actions, "button", "entry-notice-exit", notice.exit || "退出");
    const status = append(actions, "small", "");
    status.setAttribute("role", "status");
    let finished = false;
    let outside = false;
    function removeDialog() {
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
      if (event.key === "Enter" && event.repeat) event.preventDefault();
    };
    dialog.onpointerdown = event => { outside = event.target === dialog; };
    dialog.onclick = event => { if (outside && event.target === dialog) dismiss(); };
    accept.onclick = async () => {
      if (finished || accept.disabled) return;
      accept.disabled = true;
      status.textContent = "正在进入…";
      try {
        const next = await onDecision(true);
        if (finished) return;
        finished = true;
        removeDialog();
        next?.();
      } catch {
        if (!finished) status.textContent = "暂时无法进入，请退出后重新输入密码。";
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    document.documentElement.classList.add("entry-notice-open");
    scroll.focus({ preventScroll: true });
    return dismiss;
  }
  window.SakuraEntryNotice = Object.freeze({ show });
})();
