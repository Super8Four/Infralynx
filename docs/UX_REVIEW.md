# Infralynx interface review

The ARM64 browser reports cover dark mode at 1440 × 900 and 390 × 844. The verifier checks page overflow, logo loading, app branding, uncaught errors and selected button colors. It does not measure every control or test screen readers.

| Build                                      | Browser results | What changed                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------ | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [003](evidence/test-003-arm64/summary.txt) | 14/16 passed    | The mobile Device Types page overflowed by 161 px and Sites by 86 px. Three dashboard counts were still loading in the desktop capture.                                                                                                                                                                                                                         |
| [004](evidence/test-004-arm64/summary.txt) | 18/18 passed    | [Device Types](evidence/test-004-arm64/mobile-dark-device-types-target.png) and [Sites](evidence/test-004-arm64/mobile-dark-sites-target.png) fit the page. Both layouts passed the [offline library preview](evidence/test-004-arm64/mobile-dark-library-target.png). All [desktop counters](evidence/test-004-arm64/desktop-dark-home-target.png) had loaded. |
| [005](evidence/test-005-arm64/summary.txt) | 19/19 passed    | The library preview and time zone filter passed on both layouts. The desktop test saved a time zone, selected a [branch](evidence/test-005-arm64/desktop-dark-branches-target.png) and returned to main.                                                                                                                                                        |

Both later builds recorded zero page overflow and zero uncaught errors. Their sampled button contrast was at least 6.33:1. The mobile Home footer changed from `#6b7280` to `#acbfd0` on `#131d27`, improving measured contrast from 3.52:1 to 9.02:1. Captured app labels consistently use Infralynx. Preserve upstream attribution in notices and source comments.

The [separate build 005 API comparison](evidence/test-005-arm64/api.json) matched 16 of 18 cases. The status and authenticated responses differed. Both cleanup operations succeeded.

## Follow-up changes after build 005

- The [mobile settings actions](evidence/test-005-arm64/mobile-dark-settings-target.png) covered the first inventory switch. Settings now have separate pages, and settings and edit actions follow the form fields in normal document flow.
- The [API explorer](evidence/test-005-arm64/desktop-dark-explorer-target.png) listed 1,548 operations before the details pane. **Skip to details** now moves focus directly to the selected operation.
- The dark control border changed from `#35495c` to `#839bb1`. Against `#1d2c39` the calculated contrast rises from 1.54:1 to 4.95:1. Checked controls use a lighter crimson border.
- Inventory and branch timestamps now follow the saved time zone and date format. Calendar dates retain their original day.

## Alpha.7

All [42 checks](evidence/alpha-7-arm64/summary.txt) passed across the two viewports. This includes same-tab navigation through Dashboard and README, the address map, catalog preview, the timezone picker, branch graph and private range forms. Inspect the [desktop registry settings](evidence/alpha-7-arm64/desktop-dark-settings-registries-target.png) and [mobile aggregate form](evidence/alpha-7-arm64/mobile-dark-aggregate-preset-target.png). No presets were submitted by the browser tests. Keyboard focus at increased zoom, light mode and screen reader announcements still need dedicated review.
