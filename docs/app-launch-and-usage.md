# Balance launch and feature usage

The 23 December 2026 release tests whether painting the opening screen before external dependencies and sharing repeated requests shortens the wait for an authenticated dashboard. The variant is `fast_start_v1`. Review the first week of production measurements on 30 December 2026.

Open **Admin → App Stats** and choose Day, Week or Month. The primary measure is median navigation-to-dismissal time. Check P90, first contentful paint, sample counts, recovery events and the share of starts that reach the dashboard. Compare equivalent builds and browsers where available. Watch for login retries, workout and meal logging errors, missing checklist updates and failed offline reopens. A faster opening screen alone does not establish a faster dashboard.

## Reading the numbers

- `telemetry_ready` counts tracked starts. Login and page views remain a separate report.
- `app_ready` measures `ready_ms` when the loading screen is removed, including any quiz score hold. `paint_ms` is the browser's first contentful paint when available. Missing timings are excluded. Builds before this release have no equivalent measurement. Foreground samples from successful launches cannot measure abandonments or crashes before identification.
- A visible app view produces `app_tab_opened`. A recognised overlay produces `app_surface_opened`. The observer coalesces rapid mutations over 80 ms. A blocked navigation request does not count as a visit.
- `ui_action` counts recorded control taps, with a 500 ms duplicate filter for the same control and screen. A tap is not a confirmed save. The report groups known actions and includes other taps in recognised feature totals. Unique people count once per feature per range. The same person can appear in several features.
- The report uses the existing first-party activity table and member access policies. The admin function returns totals for fixed labels only. Guest and admin previews are skipped. No message text, personal field values, files or individual timelines are needed. Older clients, offline sessions and disabled tracking can leave gaps.
- Register new screens and actions in `js/dashboard/pbb-app-telemetry.js` and the labels in the next migration for `balance_app_insights`. Run `node --test tests/launch-and-usage.test.js tests/telemetry-privacy.test.js tests/admin-app-insights.test.js` and regenerate `offline-shell.js` with `node scripts/build-offline-shell.cjs` after changing asset versions.

## Controlled checks

Five paired runs per loading path in Chromium, with a simulated member and local assets, used 40 ms per resource request and simulated 70 ms data reads. No real member accounts were used in the browser fixtures. The baseline was `bffd6d926`. The iOS path exercised the staged loader through user-agent selection in Chromium, without a physical iPhone or Safari engine.

| Median time | Before | After |
| --- | ---: | ---: |
| Android path, first content | 328 ms | 52 ms |
| Android path, loader dismissed | 3,857 ms | 1,743 ms |
| iOS path, first content | 116 ms | 52 ms |
| iOS path, loader dismissed | 1,577 ms | 1,384 ms |

The Android fixture reproduced the missing native permission method on the baseline. After the change normal Home initialisation and the simulated push registration completed on all five runs. These measurements exclude real authentication, device rendering differences and production network variability.
