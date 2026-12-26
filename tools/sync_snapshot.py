"""Compare the public backup with the published feed. Never writes to D1."""
import argparse
import json
import re
import subprocess
from pathlib import Path

TARGET = Path(__file__).resolve().parents[1] / "assets/js/sites-data.js"
FEED = "https://skrto.top/api/public/data"
CATEGORY = ("id", "name", "icon")
SITE = ("id", "name", "url", "copyText", "singleLabel", "urlLabel", "secondaryUrl", "secondaryCopyText", "secondaryUrlLabel", "autoLabels",
        "description", "category", "keywords", "addedAt", "maintenanceStatus")


def serialize(rows, fields, required):
    seen = set()
    lines = []
    if not isinstance(rows, list) or not rows:
        raise ValueError("拒绝空列表")
    for row in rows:
        if not isinstance(row, dict) or row.keys() - set(fields) or not required <= row.keys():
            raise ValueError("公开数据字段异常")
        if not all(isinstance(v, str) and v.strip() for k, v in row.items() if k != "keywords"):
            raise ValueError("字段必须为非空字符串")
        if not re.fullmatch(r"[a-z0-9-]+", row["id"]) or row["id"] in seen:
            raise ValueError("编号异常或重复")
        seen.add(row["id"])
        parts = []
        for key in fields:
            if key not in row or (key == "maintenanceStatus" and row[key] == "normal"):
                continue
            # The backup requires a keyword. The name is already searchable online.
            raw = [row["name"]] if key == "keywords" and row[key] == [] else row[key]
            value = json.dumps(raw, ensure_ascii=False).replace("<", "\\u003c")
            if key in ("copyText", "secondaryCopyText", "singleLabel", "urlLabel", "secondaryUrlLabel"):
                # Prevent snippets from being parsed as extra properties by snapshot tools.
                value = value.replace("{", "\\u007b").replace("}", "\\u007d").replace(":", "\\u003a")
            parts.append(f"{key}: {value}")
        lines.append("    { " + ", ".join(parts) + " }")
    return ",\n".join(lines), seen


def snapshot(payload):
    if payload.get("ok") is not True:
        raise ValueError("公开接口返回失败")
    data = payload["data"]
    entry = data["allCategory"]
    serialize([entry], CATEGORY, set(CATEGORY))
    if entry["id"] != "all" or not re.fullmatch(r"fa-[a-z0-9-]+", entry["icon"]):
        raise ValueError("全部站点配置异常")
    all_category = json.dumps(entry, ensure_ascii=False).replace("<", "\\u003c")
    categories, ids = serialize(data["categories"], CATEGORY, set(CATEGORY))
    sites, _ = serialize(data["sites"], SITE, {"id", "name", "description", "category", "keywords"})
    for site in data["sites"]:
        if ("url" in site) == ("copyText" in site) or ("secondaryUrl" in site and "secondaryCopyText" in site):
            raise ValueError("每个按钮仅允许一种行为")
        secondary = "secondaryUrl" in site or "secondaryCopyText" in site
        if secondary != ("secondaryUrlLabel" in site) or (secondary and "urlLabel" not in site):
            raise ValueError("双按钮名称或操作内容不完整")
        if "autoLabels" in site and (site["autoLabels"] not in ("primary", "secondary", "both")
                                     or "urlLabel" not in site or (not secondary and site["autoLabels"] != "primary")):
            raise ValueError("默认按钮标记异常")
        if "singleLabel" in site and "urlLabel" in site:
            raise ValueError("单按钮与双按钮名称不能同时填写")
        if any(len(site.get(key, "")) > 10000 for key in ("copyText", "secondaryCopyText")):
            raise ValueError("复制文本过长")
        words = site["keywords"]
        if site["category"] not in ids or not isinstance(words, list) or not all(
                isinstance(word, str) and word.strip() for word in words):
            raise ValueError("分类或关键词异常")
        for key in ("url", "secondaryUrl"):
            if key in site and not re.fullmatch(r"https?://[^\s]+", site[key]):
                raise ValueError("链接格式异常")
    return ("window.SAKURA_DATA = Object.freeze({\n  allCategory: " + all_category + ",\n  categories: [\n" + categories
            + "\n  ],\n  sites: [\n" + sites + "\n  ]\n});\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="更新本地公开快照")
    args = parser.parse_args()
    payload = json.loads(subprocess.check_output(
        ["curl", "-q", "-fsS", "--max-time", "15", FEED], timeout=20))
    content = snapshot(payload)
    if content == TARGET.read_text(encoding="utf-8"):
        print("公开快照一致")
    elif args.write:
        TARGET.write_text(content, encoding="utf-8")
    else:
        raise SystemExit("公开快照有变化，请使用 --write 更新后检查 git diff")


if __name__ == "__main__":
    main()
