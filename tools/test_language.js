const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function language(code, pack = "admin/lang-admin.js") {
  const context = vm.createContext({
    window: {},
    document: { documentElement: { classList: { add() {} } } },
    localStorage: { getItem() { if (code === null) throw Error("blocked"); return code; } }
  });
  for (const file of ["assets/js/language.js", "assets/js/lang-common.js", pack]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
  }
  return context.window.SakuraLanguage;
}

test("unsupported and unavailable preferences default to Simplified Chinese", () => {
  for (const code of ["invalid", undefined, null]) {
    const lang = language(code);
    assert.equal(lang.locale, "zh-CN");
    assert.equal(lang.t("板块名称"), "板块名称");
  }
});

test("only interface text is localized, even when names match system strings", () => {
  const lang = language("en");
  assert.equal(lang.t("板块名称"), "Section name");
  assert.equal(lang.t("{0}设置", "保存"), "保存 settings");
  assert.equal(lang.t("保存{0}设置", "退出 $& {1}"), "Save 退出 $& {1} settings");
  assert.equal(lang.message("更新卡片：保存"), "Updated card: 保存");
  assert.equal(lang.t("未收录词条"), "未收录词条");
  const field = { value: "保存" };
  lang.bind(field, "语言");
  assert.equal(field.textContent, "Language");
  lang.raw(field, "语言");
  assert.equal(field.textContent, "语言");
  assert.equal(field.value, "保存");
});

test("Traditional Chinese UI preserves the original section name", () => {
  const lang = language("zh-TW");
  assert.equal(lang.t("板块名称"), "區塊名稱");
  assert.equal(lang.t("{0}设置", "隐藏资源"), "隐藏资源設定");
});

test("English counts and public catalog isolation", () => {
  const { t } = language("en");
  assert.equal(t("{0} 张卡片", 0), "0 cards");
  assert.equal(t("{0} 张卡片", 1), "1 card");
  assert.equal(t("{0} 位匿名访客", 1), "1 anonymous visitor");
  const site = language("en", "assets/js/lang-site.js");
  assert.equal(site.t("语言"), "Language");
  assert.equal(site.t("板块名称"), "板块名称");
});

test("missing language bundle still supports Chinese rendering without a picker", () => {
  const context = vm.createContext({ window: {} });
  for (const file of ["assets/js/lang-common.js", "assets/js/lang-site.js", "admin/lang-admin.js", "assets/js/language-init.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
  }
  const { t, bind, raw, message, locale } = context.window.SakuraLanguage;
  const node = { setAttribute(key, value) { this[key] = value; } };
  assert.equal(locale, "zh-CN");
  assert.equal(bind(node, () => t("保存{0}设置", "$&退出")), node);
  assert.equal(node.textContent, "保存$&退出设置");
  bind(node, "搜索", "placeholder");
  assert.equal(node.placeholder, "搜索");
  raw(node, message("已保存"));
  assert.equal(node.textContent, "已保存");
});

test("entry notice checks all localized defaults without changing custom labels", () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../assets/js/entry-notice.js"), "utf8"), context);
  const { conflictingLabels } = context.window.SakuraEntryNotice;
  for (const code of ["zh-CN", "zh-TW", "en"]) {
    const { t } = language(code);
    assert.equal(conflictingLabels("", t("进入")), true);
    assert.equal(conflictingLabels(t("退出"), ""), true);
  }
  assert.equal(conflictingLabels("ＥＸＩＴ", ""), true);
  assert.equal(conflictingLabels("", ""), false);
  assert.equal(conflictingLabels("我已滿 18 歲", "立即離開"), false);
});
