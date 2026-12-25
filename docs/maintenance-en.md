# Maintenance and local preview

[Project overview](../README-en.md) · [简体中文](maintenance.md)

## Updating links

Publish changes to sites, categories and their order in the dashboard. D1 holds the live list. If a new site is missing, check its publication status and category visibility, then clear the search and filters.

The homepage requests `/api/public/data` first. If it times out, fails or returns incomplete data, the homepage uses the [public snapshot](../assets/js/sites-data.js).

Run `python tools/sync_snapshot.py` from the repository root to check for differences. To refresh the local snapshot, run `python tools/sync_snapshot.py --write` and review `git diff -- assets/js/sites-data.js`. This writes only to the local file. The next deployment publishes it.

Use the dashboard JSON export for content backups. The public snapshot excludes private collections. Before a database upgrade, follow the [D1 recovery guide](D1-MAINTENANCE.md) to create a full SQL backup. Keep both kinds of backups out of Git.

## Preview and validation

Use the [local demo](../README-en.md#local-demo) to try the two collections. The static preview and Wrangler do not enable demo codes.

Run `python -m http.server 8000 --bind 127.0.0.1` from the repository root and open `http://127.0.0.1:8000/`. This static preview uses the bundled snapshot. For the dashboard and API, use the local Wrangler instructions in [Admin setup](admin-setup.md).

Check the site, frontend and working changes before committing.

```sh
python tools/validate_site.py
node --test tools/test_frontend.js
git diff --check
```

For dashboard, Worker or database changes, also run the following checks.

```sh
node --test tools/test_admin_ui.js tools/test_worker.js
python tools/validate_admin.py
python tools/validate_migrations.py
```

[Site validation](../.github/workflows/site-validation.yml) runs automatically. To check external links, manually run **Navigation link health report → Run workflow** in [GitHub Actions](../.github/workflows/link-health.yml) or run `python tools/check_links.py --output link-health-report.md`. The report skips dual-button cards and leaves all links untouched. Review timeouts, challenges and 403 responses manually.

## Deployment

1. For a new installation, configure D1, static assets and secrets using [Admin setup](admin-setup.md). Skip initialization on an existing database.
2. Back up D1 and apply compatible pending migrations before deploying code that needs them. A Git deployment does not migrate D1.
3. After pushing to `main`, check the production commit and build logs under **Workers & Pages → project → Deployments** in Cloudflare. Routine deployments require no DNS changes.
4. If the site looks outdated, verify the deployed commit and reload. If only the list is stale, check whether the public API responded successfully or the snapshot was used.

## Reference

| Files | Purpose |
| --- | --- |
| [Homepage](../index.html), [CSS](../assets/css/sakura.css) | Layout, themes and responsive styles |
| [Core](../assets/js/sakura-core.js), [UI](../assets/js/sakura-app.js) | Search, categories, appearance and recent visits |
| [Loader](../assets/js/data-loader.js), [analytics](../assets/js/analytics.js) | Snapshot fallback and anonymous page visits |
| [Dashboard](../admin/), [Worker](../worker/index.mjs), [configuration](../wrangler.jsonc) | Content management, API and deployment bindings |
| [Migrations](../migrations/), [tools](../tools/) | Schema changes, validation and snapshot updates |

- Keep each site’s `id` unique and stable for recent visits. The optional `addedAt` date in `YYYY-MM-DD` format controls the 14-day `NEW` badge and the footer update date.
- Use either `url` or `copyText` for the first action. Set `singleLabel` for a custom single button. For two buttons, set `urlLabel` for the first and pair `secondaryUrlLabel` with either `secondaryUrl` or `secondaryCopyText` for the second. An empty second action shows “暂无” and opens the local 404 page. Public copy text is visible to visitors. Keep private information out of it.
- Cards inherit local [Font Awesome icons](../assets/fontawesome-5.15.4/LICENSE.txt) from their categories. Omit per-site `icon` fields. Export favicons, home screen and sharing images from the [master PNG](../sakura-icon.png).
- The browser stores appearance and history under `sakura-theme`, `sakura-color-theme` and `sakura-recent-visits`. Searches and filters run locally. Shared URLs may include the query.
- [Static headers](../_headers) require revalidation of pages, scripts and styles. The manifest is cached for one hour, images for seven days and icon fonts for 30 days. No service worker is registered.
- Refresh [screenshots](screenshots/) in a clean browser session using a 1440 × 900 dark desktop viewport and a 390 × 844 light mobile viewport. Keep personal history out of both images.
