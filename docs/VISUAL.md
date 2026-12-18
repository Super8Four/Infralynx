# Visual implementation and evidence

The browser uses the pinned Tabler and Bootstrap styles and licensed fonts. The owner requested an independent dark appearance, a lynx profile and lowercase wordmark, and removal of the edition label. The product no longer ships upstream brand images. See public/lynx.svg, public/palette.css and public/licenses/README.txt. Exact pixel matches to the old brand are intentionally absent.

Run `node tools/ui-metadata.ts` from the repository root after source acquisition to rebuild `client/meta.ts`. It extracts menu groups, singular names, route aliases and table defaults statically. Only server-exposed resources are shown. The browser does not depend on the checkout. Run `pnpm build` and `node --test tests/ui.test.ts` for offline DOM, form, parser and image comparison logic tests. These use isolated documents and request fixtures. They do not establish live rendering or server authorization behavior.

| Upstream | Infralynx |
|---|---|
| templates/base, templates/login.html, utilities/templates/navigation, project-static/src | src/ui.ts, client/app.ts, client/common.ts, client/mode.ts |
| extras/constants.py, templates/home.html | client/dashboard.ts |
| templates/generic/object_list.html, templates/inc/table_controls_htmx.html, templates/generic/object.html | client/inventory.ts |
| templates/generic/object_edit.html, object_delete.html, bulk_import.html | client/fields.ts, client/forms.ts, client/bulk.ts |
| netbox/navigation/menu.py, app api/urls.py and tables | tools/ui-metadata.ts and client/meta.ts |

## Use

Open Devices → Device Types → Import. Paste YAML from the library, or choose Upload File. Dry Run previews the transaction. Submit commits it. Module types, module bay types and rack types also accept library YAML. Select YAML (NetBox) for the native device type schema. The YAML limit is 2 MiB. Export on a type detail page downloads YAML. The list Export button exports filtered rows and visible columns as spreadsheet-safe CSV.

On each supported collection, Import also accepts CSV with a header or a JSON array of writable objects. A submission creates up to 1,000 objects and must fit the 4 MiB API request limit. CSV can use comma, semicolon, tab or pipe delimiters. Quote separators, line breaks and doubled quotes. Empty CSV cells are omitted. Use JSON for explicit nulls. For related objects use numeric IDs, explicit JSON lookups, names, device type models or tag slugs. Type-specific lookups differ across the original forms. Confirm the identifier before submission. CSV and JSON collection creation have no dry run.

## Compare screenshots

Run only in the isolated test namespace, with identical synthetic data and the secret-backed `ADMIN_PASSWORD` for both admin accounts. Use the locked development dependencies and Debian Chromium. No application, browser or database is needed on the workstation.

```sh
BASE_URL=http://reference:8000 TARGET_URL=http://infralynx:3000 \
  CHROMIUM_PATH=/usr/bin/chromium VISUAL_DIR=artifacts/visual node tools/visual.ts
```

The harness compares login, home, device type list, device type creation, device type import and site list. Each runs in light and dark mode at 1440×900 and 390×844 CSS pixels. It uses UTC and en-US, one device pixel per CSS pixel, reduced motion, loaded fonts and a fresh session per service and condition. It blocks off-origin requests. Browser host and server clocks remain visible, so footer differences count. Captures are full-page. All RGBA changes and unmatched areas count toward the difference. The tool writes both screenshots, difference images for mismatches and `report.json`, including load times, page errors and horizontal overflow. Keep these artifacts private. Exit 0 requires exact matches, exit 1 indicates differing pixels and exit 2 indicates an incomplete comparison. Check the run report for measured results.

## Known differences

- The shell and browser forms require JavaScript. Specialized pages, conditional server-rendered controls, localization, login integrations, notification menus and plugin UI are incomplete.
- The dashboard uses a responsive grid, browser-local widget visibility, bookmarks and table preferences. GridStack resizing, drag rearrangement, server preferences, news, custom widgets and change history are absent.
- Filter controls and related-object inputs use catalog metadata and native browser widgets. Complex arrays use JSON. File and image fields, CSV updates by ID, asynchronous imports and custom export templates are unsupported. CSV output protects text starting with formula characters with a leading apostrophe.
- Layout, interaction and accessibility parity remain unverified beyond recorded checks. Successful DOM tests or identical static assets do not prove screenshot parity.

## Current identity and browser checks

The [identity guide](BRAND.md) covers the stacked lynx, lowercase wordmark, compact header and tab icon. Both full variants use IPAM • DCIM • CONNECTED. Interface copy uses the bundled Inter family. SVG navigation symbols share a 24-unit grid. A saved user preference overrides the dark default. Gunmetal surfaces and Salty Dog blue navigation separate content from controls. Crimson marks the principal action and active selection.

In an extracted test bundle on the configured Pi, run `node deploy/browser.ts alpha-9-arm64 test-002-arm64 --run` after sudo authentication and with the named local verifier image imported. Use a new job tag for a new run. The check renders 27 screens at desktop and phone sizes, checks the selected logo and its aspect ratio, measures horizontal overflow, flags page errors and measures contrast on selected buttons. See [alpha.9 checks](evidence/alpha-9-arm64/summary.txt) and the [interface review](UX_REVIEW.md). The original comparison still reports the intentional branding differences.
