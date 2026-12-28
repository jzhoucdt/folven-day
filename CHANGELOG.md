# Changelog

## v1.0.3 (2026-12-28)

- Desktop OIDC now opens the system browser and uses a loopback callback with PKCE S256, keeping the frameless title bar and window controls intact. 桌面端 OIDC 改用系统浏览器，通过本地回环回调与 PKCE S256 完成登录，保留无边框标题栏和窗口控件。
- The official cloud sign-in card offers Folven ID as the primary sign-in option. `AUTH_MODE=oidc` disables local password and SMS sign-in. 官方云登录卡片以织野账号为主要登录入口，`AUTH_MODE=oidc` 关闭本地密码与短信登录。

## v1.0.2 (2026-12-28)

### Tasks & Recurring Schedules / 待办与重复规则
- **Yearly Recurrence & Natural Language**：日期面板新增公历「每年」选项，自然语言解析支持「每年 / 每月N号 / 每年M月N号 / 每年M月」与小月自动夹紧，并优化重复摘要展示。Added Gregorian yearly recurrence in the date picker, natural-language monthly/yearly parsing with short-month clamping, and clearer recurrence summaries.
- **Offline Atomic Renewal**：离线与纯本机模式完成重复待办时自动原子续期，通过确定性 UUIDv5 防重，恢复联网同步零重复。Completed recurring tasks now renew atomically offline using deterministic UUIDv5 IDs so reconnecting never creates duplicates.
- **Task Pinning**：新增待办置顶（数据库迁移 `0014_add_task_is_pinned`，默认 `false` 保持 `v1.0+` 向后兼容），全链路打通任务列表、日历视图、专注选择器、桌面小组件、备份、CalDAV 与 MCP。Added task pinning across lists, calendar views, focus picker, desktop widget, backups, CalDAV, and MCP (Alembic `0014`, backward-compatible default `false`).

### Desktop & Android Experience / 桌面与移动端体验
- **Desktop Reminder Popups & Quiet Updates**：修复桌面提醒弹窗与小组件按钮点击事件监听，接通 5 / 15 / 60 分钟稍后提醒；Windows 自动更新切为无向导静默重启安装（`installMode: quiet`），并自动从 `package.json` 派生版本号。Fixed desktop reminder and widget event listeners with working 5 / 15 / 60 min snooze; switched Windows auto-updates to quiet restart installs and single-source versioning.
- **Android Cloud & Branding Fix**：修复 Android 官方云端默认地址回落至实网端点，并将应用名称与提醒文案统一为「行板 / Folven Day」（保持 `io.dailyos.app` 包名与本地工作区不变）。Fixed Android's default official cloud origin and localized app name and notifications to Folven Day / 行板 while preserving `io.dailyos.app` and local data.
- **UI Resilience & Accessibility**：新增分级错误边界与外置零内联启动恢复脚本，优化 WCAG 2.2 AA 语义对比度，并加固旧版 Android WebView / Safari 兼容与 CSS 回退校验。Added tiered error boundaries with an external zero-inline boot recovery hook, WCAG 2.2 AA contrast fixes, and legacy WebView/CSS safeguards.

### Sync, Network & Backend Reliability / 同步、弱网与后端可靠性
- **Captive-Portal & Weak-Network Guard**：识别校园网/酒店 Wi-Fi `200 text/html` 认证劫持、屏蔽 502/503/504 HTML 与截断 JSON，弱网下给出清晰本地保存提示且绝不误踢登出。Added captive-portal and malformed-response guards with clear local-save messaging and zero accidental sign-outs.
- **Incremental Startup Sync & Server Performance**：启动改为增量续传并合并 IndexedDB 批量事务（登出/切服自动重置游标）；后端同步实体批量预取、WebSocket 握手 I/O 移出全局锁，新增迁移 `0012`（清理历史密码哈希）与 `0013`（`sort_order` 升为 `BIGINT`）。Switched startup to incremental sync with batched IndexedDB commits, optimized backend entity prefetching and WebSocket locking, and added migrations `0012` (scrub historical password hashes) and `0013` (`BIGINT sort_order`).

### MCP & Ecosystem / MCP 与开源工程
- **Explicit MCP Tool Annotations**：为全部 42 个 `daily_*` MCP 工具补齐显式 `ToolAnnotations`（`readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`）与注册表/ASGI 回归测试。Added explicit `ToolAnnotations` across all 42 `daily_*` MCP tools with registry and JSON-RPC contract tests.
- **Shared Packages & Governance**：接入 `@folven/tokens`、`@folven/desktop-updater`、`@folven/guard` 与 `@folven/auth` `v0.1.0`，新增双语 `TRADEMARKS.md` 与 `CLA.md`，并将向后兼容契约迁入 `CONTRIBUTING.md`。Adopted shared `@folven/*` v0.1.0 packages, added bilingual `TRADEMARKS.md` and `CLA.md`, and consolidated the compatibility contract into `CONTRIBUTING.md`.

## v1.0.1 (2026-12-22)

- Fixed Windows frameless window dragging and double-click maximize for both mouse and pen/stylus input using WebView2 native `app-region: drag`.
- Restored sidebar header button hit-testing above the drag strip and isolated auth/captcha dialogs with `app-region: no-drag`.
- Bumped Windows desktop and Android (`versionCode 27`) clients to `1.0.1`.

## v1.0.0 (2026-12-21)

- Launched 0-login local-first mode with a strip-free Pure White Ceramic and Obsidian UI and a frameless Windows titlebar.
- Added silent desktop updates with a self-hosted `min_server_version` gate that prevents automatic restart when the server is too old.
- Shipped 42 native MCP tools, fixed OAuth scope handling, and added password management.
- Added canonical origin migration for managed cloud and billing safeguards.
- Adopted the Backward-Compatibility Contract for phased changes, capability negotiation, migration backups, and legacy-client regression tests.

## v0.2.8 (2026-12-18)

- Fixed TickTick CSV import compatibility and added a TickTick CSV import option in Settings.
- Standardized font sizes and alignment across all three rows in the task detail drawer.
- Fixed pen and stylus taps on calendar timeline tasks on Windows.

## v0.2.7 (2026-12-18)

- Aligned Date and Time in task details, showed same-day dates only once, and let users add a block from the Time row.
- Added unsynced-change warnings at sign-out and cleared local data when a session is revoked.
- Enforced single-use OAuth codes, validated avatar uploads, and added safeguards for sign-in and attachment sync.
- Added a TickTick CSV import API and restricted updates to trusted download links.
- Included database migrations `0010` and `0011` for self-hosted upgrades.

## v0.2.6 (2026-12-18)

- Fixed Windows pen interactions on the calendar timeline, including taps, drags, and pointer-leave cleanup.
- Prevented pass-through clicks from dismissing newly opened sheets and menus; added 17 unit tests.

## v0.2.5 (2026-12-18)

- Fixed mobile bottom-sheet ghost clicks and scroll/pull gesture conflicts, and removed the calendar timeline tap/hold dead zone.
- Clarified due dates versus scheduled time blocks in task details.
- Expanded the MCP server from 38 to 42 `daily_*` tools by adding habit updates and subtask creation, editing, and deletion.
- Added MCP module filtering, inlined batch task schemas, and unified time zone and active hours preferences.

## v0.2.4 (2026-12-14)

- Kept isolated calendar events full-width by calculating overlap lane caps per cluster.
- Fixed strict TypeScript narrowing in LAN host detection.

## v0.2.3 (2026-12-14)

- Enabled Android LAN HTTP and mixed-content connections while preserving the existing WebView scheme and local data.
- Defaulted addresses without a scheme to HTTP for private hosts and HTTPS for public domains.

## v0.2.2 (2026-12-09)

- Added iCalendar import, export, and read-only feed subscriptions, plus two-way CalDAV sync.
- Added OpenID Connect sign-in with PKCE and account linking.
- Fixed Windows reminder cards so each can be dismissed independently and the window hides after actions.

## v0.2.1 (2026-12-07)

- Added Pomodoro completion alerts and break presets. Stopwatch sessions now save without a break prompt.
- Showed completed sessions and live progress on the focus timeline without resetting the scroll position.
- Fixed lost focus notes and end times after sleep, tightened API validation, and added third-party license notices.

## v0.2.0 (2026-12-04)

- Added first-run web administrator setup, configurable registration and invite codes, and scheduled system announcements.
- Improved compatibility with Chrome 88 and Android 11 WebView.
- Documented three AI integrations: 38 `daily_*` MCP tools, the `dailyos` CLI, and the interactive REST API reference.

## v0.1.15 (2026-12-04)

- Fixed blank screens on Android 11 and older WebViews with Chrome 83 build targets and runtime polyfills.
- Added a bilingual WebView upgrade prompt when the app cannot start.

## v0.1.14 (2026-12-03)

- Fixed clicks on abandoned calendar blocks so they open task details without also opening the time-block creation dialog.
- Added regression tests for pointer and click interactions on abandoned blocks.

## v0.1.13 (2026-12-03)

- Kept abandoned tasks visible and clickable alongside overlapping active blocks in the calendar.
- Clarified how abandoning and deleting tasks affect history and statistics in the MCP, CLI, and agent skill documentation.
- Fixed Linux CI and Docker smoke builds, including the missing theme bootstrap file.

## v0.1.12 (2026-12-03)

- Added an interactive demo with separate English and Chinese entry points.
- Fixed mobile navigation and hid the desktop task details column when no task is selected.
- Changed the Android signing certificate. Sync or back up data before uninstalling v0.1.11 to install this APK.

## v0.1.11 (2026-12-03)

- Added bilingual English/Chinese UI across web, Windows, and Android, with server-synced language preferences.
- Improved device-session naming, deduplication, and revocation controls; refreshed English README screenshots.

## v0.1.10 (2026-12-02)

- Added the `dailyos` CLI, an agent skill, and an AI deployment guide.
- Added server-first update reminders and exposed the server version in the health and authentication APIs.
- Mirrored releases to Gitee and added Gitee fallback for app and CLI update checks.

## v0.1.9 (2026-12-02)

- Added four responsive layouts, smoother drawer transitions, and cloud theme sync.
- Anchored reminders to `start_at` and added profile sign-out and the `ALLOW_SIGNUP` registration toggle.
- Hardened Docker Compose deployment and added an AI Agent Guide for a workspace with 38 `daily_*` MCP tools.

## v0.1.8

Initial open-source release of DailyOS under GNU AGPL-3.0.

- Self-hosted tasks, calendar, projects, tags, habits, focus sessions, and saved filters.
- Web, Windows, and Android clients with a shared sync API.
- Docker Compose deployment with PostgreSQL and password login.
- 38 `daily_*` MCP tools with OAuth 2.1 and personal access token authentication.
