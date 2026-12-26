// Runs before the deferred applications. Keep the Chinese UI usable without the language bundle.
if (window.SakuraLanguage) {
  window.SakuraLanguage.init();
} else {
  const raw = (node, value, attr) => {
    if (attr) node.setAttribute(attr, value);
    else node.textContent = value;
    return node;
  };
  window.SakuraLanguage = {
    locale: "zh-CN",
    message: value => value,
    t: (source, ...args) => source.replace(/\{(\d+)\}/g, (match, index) => args[index] ?? match),
    bind: (node, render, attr) => raw(node, typeof render === "function" ? render() : render, attr),
    raw
  };
}
