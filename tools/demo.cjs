// Standalone loopback demo. Only public assets and fictional cards are served.
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

const examples = new Map([
  ["123", {
    id: "new-world", name: "新世界", icon: "fa-door-open", eyebrow: "DEMO",
    welcome: "本地演示 · 新世界",
    sites: [{ id: "demo-world", name: "示例网站", description: "仅供演示的公开链接。", url: "https://example.com/" }]
  }],
  ["321", {
    id: "private-collection", name: "私人收藏", icon: "fa-lock", eyebrow: "DEMO",
    welcome: "本地演示 · 私人收藏",
    sites: [{ id: "demo-private", name: "示例收藏", description: "仅供演示的收藏卡片。", privateType: "other", url: "https://example.org/" }]
  }]
]);
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
  ".webmanifest": "application/manifest+json"
};

function createDemoServer() {
  return http.createServer(async (req, res) => {
    const send = (status, body = "", type = "application/json") => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(body);
    };
    const host = "127.0.0.1:" + req.socket.localPort;
    if (req.headers.host !== host) return send(403);
    const route = req.url.split("?")[0];
    if (route === "/api/public/hidden" && req.method === "POST") {
      if (req.headers.origin !== "http://" + host) return send(403);
      try {
        let body = "";
        req.setEncoding("utf8");
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 2048) return send(413);
        }
        const data = examples.get(JSON.parse(body)?.passphrase);
        return data ? send(200, JSON.stringify({ ok: true, data })) : send(403, '{"ok":false}');
      } catch {
        return send(400, '{"ok":false}');
      }
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(404);
    if (route === "/api/public/data") {
      return send(200, JSON.stringify({ ok: true, data: {
        categories: [{ id: "demo", name: "本地演示", icon: "fa-link" }],
        sites: [{ id: "demo-public", category: "demo", name: "公开示例", description: "通过右上角菜单体验芝麻开门。", url: "https://example.net/" }]
      } }));
    }
    const file = route === "/" || route === "/about/" ? route + "index.html" : route;
    const type = types[path.extname(file)];
    if (!type || !/^\/(?:index\.html|about\/index\.html|404\.html|manifest\.webmanifest|assets\/[\w./-]+)$/.test(file)
        || file.includes("..")) return send(404);
    try {
      const content = await fs.readFile(path.join(__dirname, "..", file));
      return send(200, content, type);
    } catch {
      return send(404);
    }
  });
}

module.exports = { createDemoServer };
if (require.main === module) {
  createDemoServer().listen(8000, "127.0.0.1", () => {
    console.log("本地演示 http://127.0.0.1:8000/  →  芝麻开门（新世界 123，私人收藏 321）");
  });
}
