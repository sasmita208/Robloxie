# Robloxie Frontend QA Agent

This Playwright harness tests only the local Vite frontend at http://127.0.0.1:4173. It never accepts a configurable remote base URL. Playwright creates a fresh browser context for each test; test account email addresses use the reserved .test suffix and are generated randomly. A one-time init script clears only that isolated context's robloxie.* localStorage before the app first loads, then preserves it for refresh and login-persistence checks. No real accounts, production data, or existing browser profile are used.

The Vite dev server starts automatically when the suite runs. Chromium is the only configured browser. Tests use role, label and accessible-name locators where the app exposes them; a few checks use stable input names and component classes where no accessible selector exists.

## Commands

- All browser suites: npm run test:e2e
- Individual suites: npm run test:e2e:auth, npm run test:e2e:dashboard, npm run test:e2e:exchange, npm run test:e2e:restrictions, npm run test:e2e:assignments, npm run test:e2e:redraw, npm run test:e2e:redraw-requests, npm run test:e2e:recovery, npm run test:e2e:draw-history, npm run test:e2e:notifications, npm run test:e2e:wishlist, npm run test:e2e:visual, npm run test:e2e:privacy
- Rerun browser suites and generate/update Markdown: npm run qa:report
- Node unit suites: npm run test:auth, npm run test:exchanges, npm run test:wishlists, npm run test:restrictions, npm run test:redraw-requests, npm run test:recovery, npm run test:notifications
- Static checks: npm run lint, npm run build

Failure screenshots, Playwright traces, videos, browser diagnostics, and the generated Markdown report are written under test-results/, which is ignored by Git. The fixture records browser console errors, uncaught page errors, and failed requests for every test. The reporter separates test failures, runtime/network signals, skipped tests and passes; it assigns IDs to reported issues and marks generated severity as a triage default.

## Implemented coverage

- Authentication: signup confirmation validation, successful registration, bad password, unknown account, required fields, logout, refresh persistence and account switching.
- Dashboard: empty/populated states, holiday tip, create/join actions and profile navigation.
- Exchange: create, manual invite-code join, unknown/duplicate codes, participant leave, non-member direct access, owner access and organiser controls.
- Restrictions: private participant requests, duplicate/self validation, requester cancellation, organiser approval/rejection, directional and bidirectional rules, manual restrictions, finalisation gating and permission checks.
- Assignments: authenticated member-specific recipient reveal, avatar display, organizer own-match-only behavior, pre-draw and invalidated states, and post-departure assignment clearing.
- General redraw: organiser-only action, confirmation cancellation, fresh matching, private per-member assignment notices and draw-history privacy; dropout recovery remains a separate flow.
- Private redraw requests: requester-only views, optional reasons, duplicate prevention, cancellation, organiser review, private status notifications, and approval without automatic draw execution.
- Dropout recovery: immediate assignment invalidation, private replacement candidate summary, candidate discard, finalised-restriction validation, explicit organiser approval and private assignment release.
- Draw history: metadata-only timeline for completed draws, draw invalidation and recovery-candidate lifecycle; participant departures remain in Exchange Activity. Verifies empty state, chronological ordering, member visibility and privacy.
- Notifications: user-scoped notification lists, unread badges, read-state persistence, mark-all-as-read, date grouping, and safe exchange navigation.
- Wishlist: add/edit/delete, budget errors for create/edit, currency-aware alert layout, price stepper and decimal input, completion, refresh persistence, read-only member lists, independent expansion, leave/rejoin isolation, edit-form focus/scroll and textarea auto-sizing.
- Visual smoke checks: desktop 1440×900, tablet 768×1024 and mobile 390×844 screenshots, plus horizontal overflow checks and oversized invitation-control checks on dashboard and exchange pages.
- Privacy: two independently authenticated accounts, profile separation, wishlist read-only permissions, membership access after leaving, and clean data after rejoining.

## Current limitations

This is demo frontend QA. It does not test backend APIs, production authentication, external services or production data. The current report covers Chromium only. Visual checks capture screenshots and detect horizontal document overflow; they are not pixel-diff tests and do not automatically detect every clipping or overlap issue. Profile image upload/avatar selection, ownership transfer and disband confirmation are not covered by these browser suites. Draw mappings and mock notifications remain in localStorage, so browser-side privacy filtering is not cryptographic or production security; a backend must enforce assignment secrecy.
