# Third-Party Notices / 第三方开源声明

This document lists the direct dependencies, selected runtime extras, statically linked or bundled transitive runtime libraries, and assets used by 行板 · Folven Day across the backend, web frontend, Windows desktop client, Android client and `dailyos-cli`.

## Project License Notice / 项目许可证说明

Folven Day is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [LICENSE](LICENSE), including §13 on offering corresponding source to users who interact with a modified version over a network.

Versions marked `locked` come from the npm or Cargo lockfile for the dependency. Python versions are manifest constraints; Android versions are Gradle declarations, defaults, or bundled runtime versions.

Repository: [github.com/jzhoucdt/folven-day](https://github.com/jzhoucdt/folven-day)

## Core Open-Source Architecture Overview / 核心开源架构概览

| Layer / 层级 | Core Open-Source Components / 核心开源组件 | Function / 功能 |
|---|---|---|
| Backend / 后端服务 | Python 3.12, FastAPI, SQLAlchemy (asyncio), Alembic, MCP Python SDK, PostgreSQL | HTTP API, persistence layer, schema migrations, MCP server endpoint |
| Web Frontend / Web 前端 | React 19, TypeScript, Vite, Tailwind CSS, Zustand, Dexie | User interface, client state management, local IndexedDB storage |
| Windows Desktop / Windows 桌面端 | Tauri 2, Rust | Native desktop shell hosting the web frontend, with OS integration plugins |
| Android Mobile / Android 移动端 | Capacitor 6, Kotlin, AndroidX, WorkManager, OkHttp | WebView shell, native background work scheduling, native HTTP stack |
| CLI / 命令行工具 | dailyos-cli, Python, HTTPX | Terminal client for the Folven Day API, packaged as `dailyos-cli` |
| Container & Runtime / 容器与运行时 | Docker, PostgreSQL 16, Python 3.12, Node.js 22, NGINX 1.28 | Service deployment, image builds, static asset serving and reverse proxy |

## Third-Party Open-Source Dependencies / 第三方开源依赖明细

### 1. Backend / 后端服务 (`backend/pyproject.toml`)

Python ≥ 3.12. `backend/requirements.txt` installs `-e .[dev]` for development. The backend image installs the project without the optional `dev` group.

| Component | Scope / Purpose | Version | SPDX License | Copyright | Homepage / Repository |
|---|---|---|---|---|---|
| `fastapi` | Runtime — HTTP API / ASGI framework | `>=0.115,<1` | MIT | © 2018 Sebastián Ramírez | [github.com/fastapi/fastapi](https://github.com/fastapi/fastapi) |
| `starlette` | Runtime — ASGI toolkit and multipart parsing | `>=0.40,<1` | BSD-3-Clause | © 2018 Encode OSS Ltd | [github.com/Kludex/starlette](https://github.com/Kludex/starlette) |
| `uvicorn[standard]` | Runtime — ASGI server | `>=0.34,<1` | BSD-3-Clause | © 2017–present Encode OSS Ltd | [github.com/Kludex/uvicorn](https://github.com/Kludex/uvicorn) |
| `sqlalchemy[asyncio]` | Runtime — ORM and async database toolkit | `>=2.0,<3` | MIT | © 2005–2026 SQLAlchemy authors and contributors | [github.com/sqlalchemy/sqlalchemy](https://github.com/sqlalchemy/sqlalchemy) |
| `asyncpg` | Runtime — async PostgreSQL driver | `>=0.29,<1` | Apache-2.0 | © 2016–present the asyncpg authors and contributors | [github.com/MagicStack/asyncpg](https://github.com/MagicStack/asyncpg) |
| `alembic` | Runtime — database schema migrations | `>=1.16,<2` | MIT | © 2009–2026 Michael Bayer | [github.com/sqlalchemy/alembic](https://github.com/sqlalchemy/alembic/) |
| `pydantic` | Runtime — data validation and serialization models | `>=2.9,<3` | MIT | © 2017–present Pydantic Services Inc. and individual contributors | [github.com/pydantic/pydantic](https://github.com/pydantic/pydantic) |
| `pydantic-settings` | Runtime — environment and config file loading | `>=2.7,<3` | MIT | © 2022 Samuel Colvin and other contributors | [github.com/pydantic/pydantic-settings](https://github.com/pydantic/pydantic-settings) |
| `pyjwt[crypto]` | Runtime — JWT encoding and decoding for authentication | `>=2.9,<3` | MIT | © 2015–2022 José Padilla | [github.com/jpadilla/pyjwt](https://github.com/jpadilla/pyjwt) |
| `cryptography` | Runtime (extra) — cryptographic primitives for JWT verification | via `pyjwt[crypto]` (not directly pinned) | Apache-2.0 OR BSD-3-Clause | © Individual contributors (PyCA) | [github.com/pyca/cryptography](https://github.com/pyca/cryptography) |
| `icalendar` | Runtime — iCalendar parsing and serialization | `>=6,<7` | BSD-2-Clause | © 2012–2013 Plone Foundation and contributors | [github.com/PyCalendar/icalendar](https://github.com/PyCalendar/icalendar) |
| `httpx` | Runtime — HTTP client for outbound requests | `>=0.27,<1` | BSD-3-Clause | © 2019 Encode OSS Ltd | [github.com/encode/httpx](https://github.com/encode/httpx) |
| `mcp` | Runtime — Model Context Protocol server SDK | `>=1.15,<2` | MIT | © 2024 Anthropic, PBC | [github.com/modelcontextprotocol/python-sdk](https://github.com/modelcontextprotocol/python-sdk) |
| `python-multipart` | Runtime — `multipart/form-data` request parsing | `>=0.0.22,<1` | Apache-2.0 | © 2012 Andrew Dunham and contributors | [github.com/Kludex/python-multipart](https://github.com/Kludex/python-multipart) |
| `pillow` | Runtime — avatar image processing | `>=10,<13` | MIT-CMU | © 1997–2011 Secret Labs AB; © 1995–2011 Fredrik Lundh and contributors; © 2010 Jeffrey 'Alex' Clark and contributors | [github.com/python-pillow/Pillow](https://github.com/python-pillow/Pillow) |
| `pillow-avif-plugin` | Runtime — AVIF support for Pillow | `>=1.4,<2` | BSD-2-Clause (see note) | © 2021 Frankie Dintino | [github.com/fdintino/pillow-avif-plugin](https://github.com/fdintino/pillow-avif-plugin) |
| `lunar-python` | Runtime — Chinese lunar calendar conversion | `>=1.3,<2` | MIT | © 2020 6tail | [github.com/6tail/lunar-python](https://github.com/6tail/lunar-python) |
| `chinesecalendar` | Runtime — Chinese holiday and workday calendar data | `>=1.10,<2` | MIT | © 2017 Lirian Su | [github.com/liriansu-opus/chinese-calendar](https://github.com/liriansu-opus/chinese-calendar) |
| `aiosqlite` | Runtime — async SQLite database driver | `>=0.20,<1` | MIT | © 2022 Amethyst Reese | [github.com/omnilib/aiosqlite](https://github.com/omnilib/aiosqlite) |
| `tzdata` | Runtime — IANA time zone database (direct on Windows) | `>=2024.1; platform_system == "Windows"` | Apache-2.0 | © 2020 Paul Ganssle (Google); © 2026 Stan Ulbrych | [github.com/python/tzdata](https://github.com/python/tzdata) |
| `pytest` | Dev (optional) — test runner | `>=8,<10` | MIT | © 2004 Holger Krekel and others | [github.com/pytest-dev/pytest](https://github.com/pytest-dev/pytest) |
| `pytest-asyncio` | Dev (optional) — async test support | `>=0.24,<2` | Apache-2.0 | © pytest-asyncio contributors | [github.com/pytest-dev/pytest-asyncio](https://github.com/pytest-dev/pytest-asyncio) |
| `setuptools` | Build backend (PEP 517) | `>=69` | MIT | © Jason R. Coombs and Setuptools contributors | [github.com/pypa/setuptools](https://github.com/pypa/setuptools) |

**Image libraries.** PIL © 1997–2011 Secret Labs AB and © 1995–2011 Fredrik Lundh and contributors; Pillow © 2010 Jeffrey 'Alex' Clark and contributors. For `pillow-avif-plugin` 1.6.0, the [package metadata](https://pypi.org/project/pillow-avif-plugin/1.6.0/) says MIT, but the wheel and [upstream LICENSE](https://github.com/fdintino/pillow-avif-plugin/blob/v1.6.0/LICENSE) contain BSD-2-Clause terms (© 2021 Frankie Dintino). Retain the applicable wheel notices, including those for bundled codecs such as libavif.

### 2. CLI / 命令行工具 (`cli/pyproject.toml`, package `dailyos-cli`)

Python ≥ 3.11. `dailyos-cli` is packaged under `cli/` and installed independently of the server.

| Component | Scope / Purpose | Version | SPDX License | Copyright | Homepage / Repository |
|---|---|---|---|---|---|
| `httpx` | Runtime — HTTP client for the Folven Day API | `>=0.27` | BSD-3-Clause | © 2019 Encode OSS Ltd | [github.com/encode/httpx](https://github.com/encode/httpx) |
| `pytest` | Dev (optional) — test runner | `>=8.0` | MIT | © 2004 Holger Krekel and others | [github.com/pytest-dev/pytest](https://github.com/pytest-dev/pytest) |
| `setuptools` | Build backend (PEP 517) | `>=77` | MIT | © Jason R. Coombs and Setuptools contributors | [github.com/pypa/setuptools](https://github.com/pypa/setuptools) |

### 3. Web Frontend / Web 前端 (`frontend/package.json`)

The manifest separates runtime `dependencies` from build and test `devDependencies`. The web, Tauri and Capacitor builds use different subsets of these packages.

| Component | Scope / Purpose | Version | SPDX License | Copyright | Homepage / Repository |
|---|---|---|---|---|---|
| `@capacitor/android` | Runtime — Android platform package for the Capacitor shell | `6.2.4` (locked 6.2.4) | MIT | © 2017–present Drifty Co. | [capacitorjs.com](https://capacitorjs.com) |
| `@capacitor/core` | Runtime — Capacitor runtime bridge | `6.2.4` (locked 6.2.4) | MIT | © 2017–present Drifty Co. | [capacitorjs.com](https://capacitorjs.com) |
| `@folven/auth` | Runtime — first-party authentication helpers | `0.1.0` (locked 0.1.0) | MIT | © 2026 jzhoucdt | [github.com/jzhoucdt/folven-auth](https://github.com/jzhoucdt/folven-auth) |
| `@folven/desktop-updater` | Runtime — first-party desktop updater helper | `0.1.0` (locked 0.1.0) | MIT | © 2026 Zheyue (Nanjing) Technology Co., Ltd. | [github.com/jzhoucdt/folven-kit](https://github.com/jzhoucdt/folven-kit) |
| `@folven/tokens` | Runtime — first-party design tokens CSS | `0.1.0` (locked 0.1.0) | MIT | © 2026 Zheyue (Nanjing) Technology Co., Ltd. | [github.com/jzhoucdt/folven-kit](https://github.com/jzhoucdt/folven-kit) |
| `@js-temporal/polyfill` | Runtime — TC39 Temporal API polyfill | `^0.5.1` (locked 0.5.1) | ISC | © 2017–2020 ECMA International | [github.com/js-temporal/temporal-polyfill](https://github.com/js-temporal/temporal-polyfill) |
| `dexie` | Runtime — IndexedDB wrapper for local storage | `^4.2.1` (locked 4.4.7) | Apache-2.0 | © 2014–2017 David Fahlander | [dexie.org](https://dexie.org) |
| `lucide-react` | Runtime — icon set | `^0.546.0` (locked 0.546.0) | ISC (Feather portions: MIT) | © 2025 Lucide Contributors; © 2013–2023 Cole Bemis (Feather) | [lucide.dev](https://lucide.dev) |
| `lunar-typescript` | Runtime — Chinese lunar calendar conversion | `^1.8.8` (locked 1.8.8) | MIT | © 2020 6tail | [github.com/6tail/lunar-typescript](https://github.com/6tail/lunar-typescript) |
| `motion` | Runtime — animation library | `^12.23.24` (locked 12.43.0) | MIT | © 2024 Motion B.V. | [github.com/motiondivision/motion](https://github.com/motiondivision/motion) |
| `react` | Runtime — UI framework | `^19.2.0` (locked 19.3.1) | MIT | © Meta Platforms, Inc. and affiliates | [react.dev](https://react.dev/) |
| `react-dom` | Runtime — DOM renderer for React | `^19.2.0` (locked 19.3.1) | MIT | © Meta Platforms, Inc. and affiliates | [react.dev](https://react.dev/) |
| `uuid` | Runtime — RFC 4122 / RFC 9562 UUID generation | `^13.0.2` (locked 13.0.2) | MIT | © 2010–2020 Robert Kieffer and other contributors | [github.com/uuidjs/uuid](https://github.com/uuidjs/uuid) |
| `zustand` | Runtime — client state management | `^5.0.8` (locked 5.1.0) | MIT | © 2019 Paul Henschel | [github.com/pmndrs/zustand](https://github.com/pmndrs/zustand) |
| `@capacitor/cli` | Dev (build) — Capacitor command-line tooling | `6.2.4` (locked 6.2.4) | MIT | © 2017–present Drifty Co. | [capacitorjs.com](https://capacitorjs.com) |
| `@csstools/postcss-cascade-layers` | Dev (build) — PostCSS cascade-layer polyfill | `^6.0.2` (locked 6.0.2) | MIT-0 | © CSSTools contributors | [github.com/csstools/postcss-plugins](https://github.com/csstools/postcss-plugins/tree/main/plugins/postcss-cascade-layers#readme) |
| `@tailwindcss/vite` | Dev (build) — Tailwind CSS Vite integration | `^4.3.3` (locked 4.3.5) | MIT | © Tailwind Labs, Inc. | [tailwindcss.com](https://tailwindcss.com) |
| `@testing-library/react` | Dev (test) — React component testing utilities | `^16.3.3` (locked 16.3.3) | MIT | © 2017–present Kent C. Dodds and contributors | [github.com/testing-library/react-testing-library](https://github.com/testing-library/react-testing-library#readme) |
| `@types/node` | Dev (build) — Node.js type definitions | `^22.14.0` (locked 22.20.7) | MIT | © DefinitelyTyped contributors | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) |
| `@types/react` | Dev (build) — React type definitions | `^19.2.0` (locked 19.3.3) | MIT | © DefinitelyTyped contributors | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react) |
| `@types/react-dom` | Dev (build) — React DOM type definitions | `^19.2.0` (locked 19.3.0) | MIT | © DefinitelyTyped contributors | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react-dom) |
| `@vitejs/plugin-react` | Dev (build) — React plugin for Vite | `^6.3.0` (locked 6.3.0) | MIT | © Vite contributors | [github.com/vitejs/vite-plugin-react](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react#readme) |
| `fake-indexeddb` | Dev (test) — IndexedDB implementation for tests | `^6.2.4` (locked 6.2.8) | Apache-2.0 | © Jeremy Scheff | [github.com/dumbmatter/fakeIndexedDB](https://github.com/dumbmatter/fakeIndexedDB) |
| `jsdom` | Dev (test) — DOM environment for tests | `^28.1.0` (locked 28.1.0) | MIT | © 2010 Elijah Insua and jsdom contributors | [github.com/jsdom/jsdom](https://github.com/jsdom/jsdom) |
| `postcss` | Dev (build) — CSS transformation pipeline | `^8.5.34` (locked 8.5.34) | MIT | © 2013 Andrey Sitnik | [postcss.org](https://postcss.org/) |
| `tailwindcss` | Dev (build) — utility-first CSS framework | `^4.3.3` (locked 4.3.5) | MIT | © Tailwind Labs, Inc. | [tailwindcss.com](https://tailwindcss.com) |
| `typescript` | Dev (build) — TypeScript compiler | `~6.0.3` (locked 6.0.3) | Apache-2.0 | © Microsoft Corporation | [typescriptlang.org](https://www.typescriptlang.org/) |
| `vite` | Dev (build) — build tool and dev server | `^8.4.0` (locked 8.4.0) | MIT | © 2019–present VoidZero Inc. and Vite contributors | [vite.dev](https://vite.dev) |
| `vitest` | Dev (test) — unit test framework | `^4.1.0` (locked 4.1.12) | MIT | © 2021–present Anthony Fu and Vitest contributors | [vitest.dev](https://vitest.dev) |

### 4. Desktop Client — Tauri / Rust & JS / 桌面客户端

#### 4.1 Tauri JS / CLI layer (`frontend/src-tauri/package.json`)

| Component | Scope / Purpose | Version | SPDX License | Copyright | Homepage / Repository |
|---|---|---|---|---|---|
| `@tauri-apps/api` | Runtime — window and event APIs | `2.13.0` (locked 2.13.0) | Apache-2.0 OR MIT | © 2017–present Tauri Apps Contributors | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `@tauri-apps/plugin-http` | Runtime — JS bindings for the Tauri HTTP plugin | `2.9.0` (locked 2.9.0) | MIT OR Apache-2.0 | © 2017–present Tauri Apps Contributors | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `@tauri-apps/cli` | Dev (build) — Tauri build and packaging CLI | `2.13.0` (locked 2.13.0) | Apache-2.0 OR MIT | © 2017–present Tauri Apps Contributors | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri#readme) |

#### 4.2 Rust crates (`frontend/src-tauri/Cargo.toml`, `frontend/src-tauri/Cargo.lock`, Edition 2021)

Includes direct runtime/build dependencies from `Cargo.toml` as well as statically linked transitive runtime crates from `Cargo.lock` that carry distinct license obligations (Apache-2.0-only, Apache-2.0 AND ISC, Unicode-3.0, and CDLA-Permissive-2.0).

| Component | Scope / Purpose | Version | SPDX License | Copyright | Homepage / Repository |
|---|---|---|---|---|---|
| `base64` | Runtime — Base64 encoding and decoding | `0.22` (locked 0.22.1) | MIT OR Apache-2.0 | © 2025 Alice Maz, Marshall Pierce | [github.com/marshallpierce/rust-base64](https://github.com/marshallpierce/rust-base64) |
| `getrandom` | Runtime — OS cryptographic random number generator interface | `0.2` (locked 0.2.17) | MIT OR Apache-2.0 | © 2018–2026 The rust-random Project Developers; © 2014 The Rust Project Developers | [github.com/rust-random/getrandom](https://github.com/rust-random/getrandom) |
| `serde` | Runtime — serialization framework | `1` (locked 1.0.229) | MIT OR Apache-2.0 | © 2014–present Serde Developers | [github.com/serde-rs/serde](https://github.com/serde-rs/serde) |
| `serde_json` | Runtime — JSON serialization | `1` (locked 1.0.154) | MIT OR Apache-2.0 | © 2014–present Serde Developers | [github.com/serde-rs/json](https://github.com/serde-rs/json) |
| `sha2` | Runtime — SHA-2 cryptographic hash functions | `0.10` (locked 0.10.9) | MIT OR Apache-2.0 | © 2016–2026 The RustCrypto Project Developers; © 2016 Artyom Pavlov; © 2009–2013 Mozilla Foundation; © 2006–2009 Graydon Hoare | [github.com/RustCrypto/hashes](https://github.com/RustCrypto/hashes) |
| `tauri` | Runtime — desktop application framework and shell | `2` (locked 2.12.7) | Apache-2.0 OR MIT | © 2017–present The Tauri Programme within The Commons Conservancy | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `tauri-plugin-autostart` | Runtime — launch-at-login integration | `2` (locked 2.7.0) | Apache-2.0 OR MIT | © 2017–present Tauri Apps Contributors | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-http` | Runtime — native HTTP client bridge | `2` (locked 2.9.0) | Apache-2.0 OR MIT | © 2017–present Tauri Apps Contributors | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-notification` | Runtime — native desktop notifications | `2` (locked 2.8.1) | Apache-2.0 OR MIT | © 2017–present Tauri Apps Contributors | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-updater` | Runtime — in-app update mechanism | `2.14` (locked 2.14.1) | Apache-2.0 OR MIT | © 2017–present Tauri Apps Contributors | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `reqwest` | Runtime — HTTP client | `0.12` (locked 0.12.28) | MIT OR Apache-2.0 | © 2016–2026 Sean McArthur | [github.com/seanmonstar/reqwest](https://github.com/seanmonstar/reqwest) |
| `url` | Runtime — URL parsing and manipulation | `2` (locked 2.5.9) | MIT OR Apache-2.0 | © 2013–2025 The rust-url developers | [github.com/servo/rust-url](https://github.com/servo/rust-url) |
| `tauri-build` | Build dependency — generates build-time context and resources | `2` (locked 2.7.6) | Apache-2.0 OR MIT | © 2017–present The Tauri Programme within The Commons Conservancy | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `tauri-plugin-single-instance` | Runtime (target `cfg(windows)`) — single-instance handling | `2` (locked 2.4.5) | Apache-2.0 OR MIT | © 2017–present The Tauri Programme in the Commons Conservancy | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `windows-sys` | Runtime (target `cfg(windows)`) — Win32 API bindings | `0.60` (locked 0.60.2) | MIT OR Apache-2.0 | © Microsoft Corporation | [github.com/microsoft/windows-rs](https://github.com/microsoft/windows-rs) |
| `tao` | Runtime (transitive, statically linked via `tauri`) — cross-platform windowing | `locked 0.37.3` | Apache-2.0 | © The Tauri Programme within The Commons Conservancy; The winit contributors | [github.com/tauri-apps/tao](https://github.com/tauri-apps/tao) |
| `ring` | Runtime (transitive, statically linked via `rustls`) — cryptographic primitives | `locked 0.17.14` | Apache-2.0 AND ISC | © 2015–2024 Brian Smith and contributors (includes BoringSSL / OpenSSL portions) | [github.com/briansmith/ring](https://github.com/briansmith/ring) |
| `icu_collections` (and companion `icu_locale_core`, `icu_normalizer`, `icu_normalizer_data`, `icu_properties`, `icu_properties_data`, `icu_provider`) | Runtime (transitive, statically linked via `idna` / `url`) — Unicode ICU4X data and normalization | `locked 2.4.0` | Unicode-3.0 | © 2020–2024 Unicode, Inc. | [github.com/unicode-org/icu4x](https://github.com/unicode-org/icu4x) |
| `webpki-roots` | Runtime (transitive, statically linked via `reqwest` / `rustls`) — Mozilla trusted root certificates (CCADB) | `locked 1.0.12` | CDLA-Permissive-2.0 | © 2015–2025 Joseph Birr-Pixton and rustls contributors (root certificate data via Mozilla / CCADB) | [github.com/rustls/webpki-roots](https://github.com/rustls/webpki-roots) |

### 5. Mobile Client — Android / Gradle / 移动客户端 (`frontend/android/build.gradle`, `frontend/android/app/build.gradle`, `frontend/android/capacitor-cordova-android-plugins/build.gradle`)

The app depends on `:capacitor-android`. Gradle also includes the generated `:capacitor-cordova-android-plugins` module in settings, but the app does not directly depend on it. Its defaults below are not additional APK version pins. `testImplementation` entries are for local JVM tests only.

| Component | Scope / Purpose | Version | SPDX License | Copyright | Homepage / Repository |
|---|---|---|---|---|---|
| `com.android.application` / `com.android.library` (`com.android.tools.build:gradle`) | Build — Android Gradle Plugin | `8.7.3` (app); `8.2.1` (generated module classpath) | Apache-2.0 | © The Android Open Source Project | [developer.android.com/build](https://developer.android.com/build) |
| `org.jetbrains.kotlin.android` | Gradle Plugin — Kotlin Android compiler plugin | `2.0.21` | Apache-2.0 | © 2010–2024 JetBrains s.r.o. and respective authors and developers | [github.com/JetBrains/kotlin](https://github.com/JetBrains/kotlin) |
| Gradle / Gradle Wrapper | Build Tool — build automation and dependency resolution | `8.9` | Apache-2.0 | © Gradle Inc. and contributors | [gradle.org](https://gradle.org) |
| `:capacitor-android` (`@capacitor/android`) | implementation — native Capacitor runtime for the WebView shell | `6.2.4` | MIT | © 2017–present Drifty Co. | [github.com/ionic-team/capacitor](https://github.com/ionic-team/capacitor) |
| `androidx.appcompat:appcompat` | implementation — backward-compatible Android UI components | `1.7.0` (app); `1.6.1` (generated module default) | Apache-2.0 | © The Android Open Source Project | [developer.android.com/jetpack/androidx/releases/appcompat](https://developer.android.com/jetpack/androidx/releases/appcompat) |
| `androidx.activity:activity` | implementation — activity and result API support | `1.9.3` | Apache-2.0 | © The Android Open Source Project | [developer.android.com/jetpack/androidx/releases/activity](https://developer.android.com/jetpack/androidx/releases/activity) |
| `androidx.core:core-ktx` | implementation — Kotlin extensions for Android core APIs | `1.15.0` | Apache-2.0 | © The Android Open Source Project | [developer.android.com/jetpack/androidx/releases/core](https://developer.android.com/jetpack/androidx/releases/core) |
| `androidx.webkit:webkit` | implementation — AndroidX WebView compatibility APIs | `1.12.1` | Apache-2.0 | © The Android Open Source Project | [developer.android.com/jetpack/androidx/releases/webkit](https://developer.android.com/jetpack/androidx/releases/webkit) |
| `androidx.browser:browser` | implementation — Chrome Custom Tabs and browser integration | `1.8.0` | Apache-2.0 | © The Android Open Source Project | [developer.android.com/jetpack/androidx/releases/browser](https://developer.android.com/jetpack/androidx/releases/browser) |
| `androidx.work:work-runtime-ktx` | implementation — WorkManager background task scheduling | `2.10.0` | Apache-2.0 | © The Android Open Source Project | [developer.android.com/jetpack/androidx/releases/work](https://developer.android.com/jetpack/androidx/releases/work) |
| `org.apache.cordova:framework` | implementation — Cordova Android compatibility layer (generated module and Capacitor Android) | `10.1.1` (default) | Apache-2.0 | © 2015–2020 The Apache Software Foundation | [github.com/apache/cordova-android](https://github.com/apache/cordova-android) |
| `com.squareup.okhttp3:okhttp` | implementation — HTTP client for native networking | `4.12.0` | Apache-2.0 | © 2019 Square, Inc. | [github.com/square/okhttp](https://github.com/square/okhttp) |
| `org.jetbrains.kotlin:kotlin-stdlib` | Runtime (bundled transitive via Kotlin Android plugin & AndroidX KTX) — Kotlin standard library | `2.0.21` (aligned with Kotlin plugin) | Apache-2.0 | © 2010–2024 JetBrains s.r.o. and respective authors and developers | [github.com/JetBrains/kotlin](https://github.com/JetBrains/kotlin) |
| `org.jetbrains.kotlinx:kotlinx-coroutines-*` (`kotlinx-coroutines-core`, `kotlinx-coroutines-android`) | Runtime (bundled transitive via `work-runtime-ktx`, imported directly by `OutboxSyncWorker.kt`) — Kotlin coroutines | transitive via `androidx.work:work-runtime-ktx:2.10.0` | Apache-2.0 | © 2016–2024 JetBrains s.r.o. and Kotlin Programming Language contributors | [github.com/Kotlin/kotlinx.coroutines](https://github.com/Kotlin/kotlinx.coroutines) |
| `com.squareup.okio:okio` | Runtime (bundled transitive via `okhttp:4.12.0`) — modern I/O library for JVM/Android | transitive via `com.squareup.okhttp3:okhttp:4.12.0` | Apache-2.0 | © 2013 Square, Inc. | [github.com/square/okio](https://github.com/square/okio) |
| `junit:junit` | testImplementation (test-only, not distributed in APK) — unit test framework | `4.13.2` | EPL-1.0 | © 2002–2021 JUnit Team | [github.com/junit-team/junit4](https://github.com/junit-team/junit4) |
| `org.json:json` | testImplementation (test-only, not distributed in APK) — JSON parsing in unit tests | `20240303` | Public Domain | © 2002 JSON.org (Public Domain) | [github.com/stleary/JSON-java](https://github.com/stleary/JSON-java) |

Upstream Apache-2.0 `NOTICE` attributions for Apache Cordova (`org.apache.cordova:framework` 10.1.1) and Kotlin (`org.jetbrains.kotlin:kotlin-stdlib` 2.0.21) are reproduced verbatim in the **Upstream Apache-2.0 NOTICE Files** section below.

### 6. Container Base Images & Runtime Infrastructure / 容器基础镜像与运行时 (`docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`)

| Component | Scope / Purpose | Version | License / Status | Homepage / Repository |
|---|---|---|---|---|
| `postgres:16-alpine` | Database service — PostgreSQL 16 on Alpine Linux | `16-alpine` | PostgreSQL (base image additionally under MIT and other OSS licenses) | [postgresql.org](https://www.postgresql.org/), [alpinelinux.org](https://alpinelinux.org/) |
| `python:3.12-slim` | Backend runtime image — Python 3.12 on Debian Slim | `3.12-slim` | PSF-2.0 (base image additionally under various OSI-approved licenses) | [python.org](https://www.python.org/), [debian.org](https://www.debian.org/) |
| `node:22-alpine` | Frontend build stage only — Node.js 22 on Alpine Linux | `22-alpine` | MIT (base image additionally under various OSS licenses) | [nodejs.org](https://nodejs.org/), [alpinelinux.org](https://alpinelinux.org/) |
| `nginx:1.28-alpine` | Static asset serving and reverse proxy — NGINX 1.28 on Alpine Linux | `1.28-alpine` | BSD-2-Clause (base image additionally under MIT and other OSS licenses) | [nginx.org](https://nginx.org/), [alpinelinux.org](https://alpinelinux.org/) |

### 7. Fonts, Icons & Design Assets / 字体、图标与设计资源

| Component | Scope / Purpose | Version | SPDX License | Source |
|---|---|---|---|---|
| `lucide-react` icons | Bundled UI icons, including portions derived from Feather | `0.546.0` | ISC (Lucide), MIT (Feather portions) | [Lucide license](https://github.com/lucide-icons/lucide/blob/0.546.0/LICENSE) |
| `@folven/auth` | Separately licensed first-party authentication helpers | `0.1.0` | MIT | [Folven Auth](https://github.com/jzhoucdt/folven-auth) |
| `@folven/tokens` | Separately licensed first-party CSS | `0.1.0` | MIT | [Folven Kit](https://github.com/jzhoucdt/folven-kit) |

**Fonts.** The [frontend styles](frontend/src/index.css) and design tokens name locally available fonts such as Inter, Noto Sans SC and JetBrains Mono. The frontend does not bundle font files or request Google Fonts.

**Optional external services / 可选外部服务.** Depending on the authentication configuration, the browser loads [Cloudflare Turnstile](frontend/src/features/auth/Turnstile.tsx) or [Aliyun CAPTCHA](frontend/src/features/auth/useAliyunCaptcha.ts) from the provider. The backend calls the [Aliyun SMS API](backend/app/services/aliyun_sms.py) directly. These services are not bundled SDKs or open-source license grants.

## License Compatibility & Attribution Notes / 许可证兼容性与致谢说明

**Upstream licenses.** Folven Day’s AGPL-3.0 license does not replace third-party licenses. When redistributing a build, retain the applicable copyright, license and NOTICE files for its components, including bundled libraries.

### Upstream Apache-2.0 NOTICE Files / 上游 Apache-2.0 NOTICE 声明

<details>
<summary>Apache Cordova (org.apache.cordova:framework 10.1.1) — Apache-2.0 NOTICE</summary>

```text
Apache Cordova
Copyright 2015-2020 The Apache Software Foundation

This product includes software developed at
The Apache Software Foundation (http://www.apache.org/).
```

</details>

<details>
<summary>Kotlin Standard Library (org.jetbrains.kotlin:kotlin-stdlib 2.0.21) — Apache-2.0 NOTICE</summary>

```text
   =========================================================================
   ==  NOTICE file corresponding to the section 4 d of                    ==
   ==  the Apache License, Version 2.0,                                   ==
   ==  in this case for the Kotlin Compiler distribution.                 ==
   =========================================================================

   Kotlin Compiler
   Copyright 2010-2024 JetBrains s.r.o and respective authors and developers
```

</details>

<details>
<summary>Dexie.js — Apache-2.0 NOTICE</summary>

```text
Dexie.js

Copyright (c) 2014-2017 David Fahlander

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

</details>

### Full License Texts / 完整许可证文本

<details>
<summary>Apache License 2.0 — Apache-2.0</summary>

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

</details>

<details>
<summary>pillow-avif-plugin (and BSD-2-Clause components) — BSD-2-Clause</summary>

```text
Copyright (c) 2021, Frankie Dintino. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

</details>

<details>
<summary>BSD 3-Clause License — BSD-3-Clause</summary>

```text
Copyright (c) <year> <owner>. 

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

</details>

<details>
<summary>Lucide (and ISC components) — ISC</summary>

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2023 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2025.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

</details>

<details>
<summary>Feather, frontend packages, backend/Rust MIT components and Folven libraries — MIT</summary>

- Feather portions of Lucide — Copyright (c) 2013-2023 Cole Bemis
- Capacitor (Android, Core and CLI) — Copyright (c) 2017-present Drifty Co.
- Motion — Copyright (c) 2024 [Motion](https://motion.dev) B.V.
- React and React DOM — Copyright (c) Meta Platforms, Inc. and affiliates.
- Zustand — Copyright (c) 2019 Paul Henschel
- Folven Auth — Copyright (c) 2026 jzhoucdt
- Folven design tokens & desktop updater — Copyright (c) 2026 Zheyue (Nanjing) Technology Co., Ltd.
- Additional MIT-licensed runtime components are credited with their respective copyright notices in Sections 1–5 above.

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>

<details>
<summary>Pillow / PIL — MIT-CMU</summary>

```text
The Python Imaging Library (PIL) is

    Copyright © 1997-2011 by Secret Labs AB
    Copyright © 1995-2011 by Fredrik Lundh and contributors

Pillow is the friendly PIL fork. It is

    Copyright © 2010 by Jeffrey 'Alex' Clark and contributors

Like PIL, Pillow is licensed under the open source MIT-CMU License:

By obtaining, using, and/or copying this software and/or its associated
documentation, you agree that you have read, understood, and will comply
with the following terms and conditions:

Permission to use, copy, modify and distribute this software and its
documentation for any purpose and without fee is hereby granted,
provided that the above copyright notice appears in all copies, and that
both that copyright notice and this permission notice appear in supporting
documentation, and that the name of Secret Labs AB or the author not be
used in advertising or publicity pertaining to distribution of the software
without specific, written prior permission.

SECRET LABS AB AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
SOFTWARE, INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS.
IN NO EVENT SHALL SECRET LABS AB OR THE AUTHOR BE LIABLE FOR ANY SPECIAL,
INDIRECT OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE
OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

</details>

<details>
<summary>Unicode License v3 (ICU4X / icu_* crates) — Unicode-3.0</summary>

```text
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2023 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```

</details>

<details>
<summary>Community Data License Agreement – Permissive – Version 2.0 (webpki-roots) — CDLA-Permissive-2.0</summary>

```text
Community Data License Agreement - Permissive - Version 2.0

This is the Community Data License Agreement - Permissive, Version 2.0 (the "agreement"). Data Provider(s) and Data Recipient(s) agree as follows:

1. Provision of the Data

1.1. A Data Recipient may use, modify, and share the Data made available by Data Provider(s) under this agreement if that Data Recipient follows the terms of this agreement.

1.2. This agreement does not impose any restriction on a Data Recipient's use, modification, or sharing of any portions of the Data that are in the public domain or that may be used, modified, or shared under any other legal exception or limitation.

2. Conditions for Sharing Data

2.1. A Data Recipient may share Data, with or without modifications, so long as the Data Recipient makes available the text of this agreement with the shared Data.

3. No Restrictions on Results

3.1. This agreement does not impose any restriction or obligations with respect to the use, modification, or sharing of Results.

4. No Warranty; Limitation of Liability

4.1. All Data Recipients receive the Data subject to the following terms:

THE DATA IS PROVIDED ON AN "AS IS" BASIS, WITHOUT REPRESENTATIONS, WARRANTIES OR CONDITIONS OF ANY KIND, EITHER EXPRESS OR IMPLIED INCLUDING, WITHOUT LIMITATION, ANY WARRANTIES OR CONDITIONS OF TITLE, NON-INFRINGEMENT, MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE.

NO DATA PROVIDER SHALL HAVE ANY LIABILITY FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING WITHOUT LIMITATION LOST PROFITS), HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE DATA OR RESULTS, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.

5. Definitions

5.1. "Data" means the material received by a Data Recipient under this agreement.

5.2. "Data Provider" means any person who is the source of Data provided under this agreement and in reliance on a Data Recipient's agreement to its terms.

5.3. "Data Recipient" means any person who receives Data directly or indirectly from a Data Provider and agrees to the terms of this agreement.

5.4. "Results" means any outcome obtained by computational analysis of Data, including for example machine learning models and models' insights.
```

</details>

**Dependency records.** The following lockfiles include transitive dependencies:

- `frontend/package-lock.json` — web frontend
- `frontend/src-tauri/package-lock.json` — Tauri JS/CLI
- `frontend/src-tauri/Cargo.lock` — Rust crates, including platform-specific dependencies

Python and Android dependencies are not locked here. For a release inventory, check the resolved build dependencies and the contents of each distributed artifact.

**Reporting compliance or attribution issues.** Corrections, missing attributions, or license-compliance questions are welcome via [GitHub Issues](https://github.com/jzhoucdt/folven-day/issues) on the repository, or through the process described in [SECURITY.md](SECURITY.md) when the matter is sensitive. Please include the component name, the affected manifest or lockfile, and the license concern.

**Trademarks and third-party marks.** Product names, logos, and brand references remain the trademarks or registered trademarks of their respective owners and are used only to identify the components described here. No trademark license is granted by this document.
