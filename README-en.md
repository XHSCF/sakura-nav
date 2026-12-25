# SAKURA Navigation

I use this site to keep my bookmarks in one place. I can save a streaming site, a download page or a useful tool on my computer and find it again on my phone or in another browser by opening the same address.

[Visit skrto.top](https://skrto.top/) · [简体中文](README.md)

## Using the site

- **Find a site.** Browse by category or search names, descriptions, URLs and keywords. Try “追剧” to find streaming sites.
- **Revisit a link.** Open the top-right menu and choose “最近访问”. Each browser keeps its own list of the last 12 distinct sites you opened.
- **Change the appearance.** Pick an accent color from the palette. Light and dark modes can follow the system or be set manually.
- **Open a hidden collection.** Choose “芝麻开门” in the top-right menu. A fresh deployment has no default passphrases. In the admin dashboard, open “设置与备份” (Settings and backup), set different passphrases for New World and Private Collection, and enable each collection. You can change them there later. Leave the passphrase fields blank to keep the current passphrase.

## Local demo

Run `node tools/demo.cjs` from the repository root and open the [local demo](http://127.0.0.1:8000/). Choose “芝麻开门” and enter `123` for New World or `321` for Private Collection. **These codes are for the local demo only** and open sample cards. Press Ctrl+C to stop.

## Homepage preview

![Desktop homepage in dark mode with search, categories and site cards](docs/screenshots/desktop-dark.png)

<details>
<summary>View the mobile homepage in light mode</summary>

<img src="docs/screenshots/mobile-light.jpg" width="390" alt="Mobile homepage in light mode with scrollable categories and a single column of cards">

</details>

These screenshots show the live homepage. The listings and site counts may change.

## Data and privacy

The site links to content hosted elsewhere. It has no ads or third-party analytics scripts. It collects anonymous page visits and public link click counts. Recent visits and appearance preferences stay in the current browser.

## Maintenance

The frontend uses plain HTML, CSS and JavaScript. The admin dashboard publishes categories and links to Cloudflare D1. The homepage fetches them through Cloudflare Workers and falls back to the bundled public snapshot if the API is unavailable.

[Local preview and maintenance](docs/maintenance-en.md) · [Admin setup (Chinese)](docs/admin-setup.md) · [Database backup and recovery (Chinese)](docs/D1-MAINTENANCE.md)
