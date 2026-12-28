# Third-Party Notices / 第三方开源声明

This document lists the direct dependencies, selected runtime extras and assets used by 行板 · Folven Day across the backend, web frontend, Windows desktop client, Android client and `dailyos-cli`.

## Project License Notice / 项目许可证说明

Folven Day is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0-only)**. See [LICENSE](LICENSE), including §13 on offering corresponding source to users who interact with a modified version over a network.

Versions marked `locked` come from the npm or Cargo lockfile for the direct dependency. Python versions are manifest constraints; Android versions are Gradle declarations or defaults.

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

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `fastapi` | Runtime — HTTP API / ASGI framework | `>=0.115,<1` | MIT | [github.com/fastapi/fastapi](https://github.com/fastapi/fastapi) |
| `starlette` | Runtime — ASGI toolkit and multipart parsing (© 2018 Encode OSS Ltd) | `>=0.40,<1` | BSD-3-Clause | [github.com/Kludex/starlette](https://github.com/Kludex/starlette) |
| `uvicorn[standard]` | Runtime — ASGI server | `>=0.34,<1` | BSD-3-Clause | [github.com/Kludex/uvicorn](https://github.com/Kludex/uvicorn) |
| `sqlalchemy[asyncio]` | Runtime — ORM and async database toolkit | `>=2.0,<3` | MIT | [github.com/sqlalchemy/sqlalchemy](https://github.com/sqlalchemy/sqlalchemy) |
| `asyncpg` | Runtime — async PostgreSQL driver | `>=0.29,<1` | Apache-2.0 | [github.com/MagicStack/asyncpg](https://github.com/MagicStack/asyncpg) |
| `alembic` | Runtime — database schema migrations | `>=1.16,<2` | MIT | [github.com/sqlalchemy/alembic](https://github.com/sqlalchemy/alembic/) |
| `pydantic` | Runtime — data validation and serialization models | `>=2.9,<3` | MIT | [github.com/pydantic/pydantic](https://github.com/pydantic/pydantic) |
| `pydantic-settings` | Runtime — environment and config file loading | `>=2.7,<3` | MIT | [github.com/pydantic/pydantic-settings](https://github.com/pydantic/pydantic-settings) |
| `pyjwt[crypto]` | Runtime — JWT encoding and decoding for authentication | `>=2.9,<3` | MIT | [github.com/jpadilla/pyjwt](https://github.com/jpadilla/pyjwt) |
| `cryptography` | Runtime (extra) — cryptographic primitives for JWT verification | via `pyjwt[crypto]` (not directly pinned) | Apache-2.0 OR BSD-3-Clause | [github.com/pyca/cryptography](https://github.com/pyca/cryptography) |
| `icalendar` | Runtime — iCalendar parsing and serialization | `>=6,<7` | BSD-2-Clause | [github.com/PyCalendar/icalendar](https://github.com/PyCalendar/icalendar) |
| `httpx` | Runtime — HTTP client for outbound requests | `>=0.27,<1` | BSD-3-Clause | [github.com/encode/httpx](https://github.com/encode/httpx) |
| `mcp` | Runtime — Model Context Protocol server SDK | `>=1.15,<2` | MIT | [github.com/modelcontextprotocol/python-sdk](https://github.com/modelcontextprotocol/python-sdk) |
| `python-multipart` | Runtime — `multipart/form-data` request parsing | `>=0.0.22,<1` | Apache-2.0 | [github.com/Kludex/python-multipart](https://github.com/Kludex/python-multipart) |
| `pillow` | Runtime — avatar image processing | `>=10,<13` | MIT-CMU | [github.com/python-pillow/Pillow](https://github.com/python-pillow/Pillow) |
| `pillow-avif-plugin` | Runtime — AVIF support for Pillow | `>=1.4,<2` | BSD-2-Clause (see note) | [github.com/fdintino/pillow-avif-plugin](https://github.com/fdintino/pillow-avif-plugin) |
| `lunar-python` | Runtime — Chinese lunar calendar conversion | `>=1.3,<2` | MIT | [github.com/6tail/lunar-python](https://github.com/6tail/lunar-python) |
| `chinesecalendar` | Runtime — Chinese holiday and workday calendar data | `>=1.10,<2` | MIT | [github.com/liriansu-opus/chinese-calendar](https://github.com/liriansu-opus/chinese-calendar) |
| `aiosqlite` | Runtime — async SQLite database driver | `>=0.20,<1` | MIT | [github.com/omnilib/aiosqlite](https://github.com/omnilib/aiosqlite) |
| `tzdata` | Runtime — IANA time zone database (direct on Windows) | `>=2024.1; platform_system == "Windows"` | Apache-2.0 | [github.com/python/tzdata](https://github.com/python/tzdata) |
| `pytest` | Dev (optional) — test runner | `>=8,<10` | MIT | [github.com/pytest-dev/pytest](https://github.com/pytest-dev/pytest) |
| `pytest-asyncio` | Dev (optional) — async test support | `>=0.24,<2` | Apache-2.0 | [github.com/pytest-dev/pytest-asyncio](https://github.com/pytest-dev/pytest-asyncio) |
| `setuptools` | Build backend (PEP 517) | `>=77` | MIT | [github.com/pypa/setuptools](https://github.com/pypa/setuptools) |

**Image libraries.** PIL © 1997–2011 Secret Labs AB and © 1995–2011 Fredrik Lundh and contributors; Pillow © 2010 Jeffrey 'Alex' Clark and contributors. For `pillow-avif-plugin` 1.6.0, the [package metadata](https://pypi.org/project/pillow-avif-plugin/1.6.0/) says MIT, but the wheel and [upstream LICENSE](https://github.com/fdintino/pillow-avif-plugin/blob/v1.6.0/LICENSE) contain BSD-2-Clause terms (© 2021 Frankie Dintino). Retain the applicable wheel notices, including those for bundled codecs such as libavif.

### 2. CLI / 命令行工具 (`cli/pyproject.toml`, package `dailyos-cli`)

Python ≥ 3.11. `dailyos-cli` is packaged under `cli/` and installed independently of the server.

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `httpx` | Runtime — HTTP client for the Folven Day API | `>=0.27` | BSD-3-Clause | [github.com/encode/httpx](https://github.com/encode/httpx) |
| `pytest` | Dev (optional) — test runner | `>=8.0` | MIT | [github.com/pytest-dev/pytest](https://github.com/pytest-dev/pytest) |
| `setuptools` | Build backend (PEP 517) | `>=77` | MIT | [github.com/pypa/setuptools](https://github.com/pypa/setuptools) |

### 3. Web Frontend / Web 前端 (`frontend/package.json`)

The manifest separates runtime `dependencies` from build and test `devDependencies`. The web, Tauri and Capacitor builds use different subsets of these packages.

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `@capacitor/android` | Runtime — Android platform package for the Capacitor shell | `6.2.4` (locked 6.2.4) | MIT | [capacitorjs.com](https://capacitorjs.com) |
| `@capacitor/core` | Runtime — Capacitor runtime bridge | `6.2.4` (locked 6.2.4) | MIT | [capacitorjs.com](https://capacitorjs.com) |
| `dexie` | Runtime — IndexedDB wrapper for local storage | `^4.2.1` (locked 4.4.7) | Apache-2.0 | [dexie.org](https://dexie.org) |
| `lucide-react` | Runtime — icon set | `^0.546.0` (locked 0.546.0) | ISC (Feather portions: MIT) | [lucide.dev](https://lucide.dev) |
| `motion` | Runtime — animation library | `^12.23.24` (locked 12.43.0) | MIT | [github.com/motiondivision/motion](https://github.com/motiondivision/motion) |
| `react` | Runtime — UI framework | `^19.2.0` (locked 19.3.1) | MIT | [react.dev](https://react.dev/) |
| `react-dom` | Runtime — DOM renderer for React | `^19.2.0` (locked 19.3.1) | MIT | [react.dev](https://react.dev/) |
| `zustand` | Runtime — client state management | `^5.0.8` (locked 5.1.0) | MIT | [github.com/pmndrs/zustand](https://github.com/pmndrs/zustand) |
| `@capacitor/cli` | Dev (build) — Capacitor command-line tooling | `6.2.4` (locked 6.2.4) | MIT | [capacitorjs.com](https://capacitorjs.com) |
| `@csstools/postcss-cascade-layers` | Dev (build) — PostCSS cascade-layer polyfill | `^6.0.2` (locked 6.0.2) | MIT-0 | [github.com/csstools/postcss-plugins](https://github.com/csstools/postcss-plugins/tree/main/plugins/postcss-cascade-layers#readme) |
| `@tailwindcss/vite` | Dev (build) — Tailwind CSS Vite integration | `^4.3.3` (locked 4.3.5) | MIT | [tailwindcss.com](https://tailwindcss.com) |
| `@testing-library/react` | Dev (test) — React component testing utilities | `^16.3.3` (locked 16.3.3) | MIT | [github.com/testing-library/react-testing-library](https://github.com/testing-library/react-testing-library#readme) |
| `@types/node` | Dev (build) — Node.js type definitions | `^22.14.0` (locked 22.20.7) | MIT | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) |
| `@types/react` | Dev (build) — React type definitions | `^19.2.0` (locked 19.3.3) | MIT | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react) |
| `@types/react-dom` | Dev (build) — React DOM type definitions | `^19.2.0` (locked 19.3.0) | MIT | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react-dom) |
| `@vitejs/plugin-react` | Dev (build) — React plugin for Vite | `^6.3.0` (locked 6.3.0) | MIT | [github.com/vitejs/vite-plugin-react](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react#readme) |
| `fake-indexeddb` | Dev (test) — IndexedDB implementation for tests | `^6.2.4` (locked 6.2.8) | Apache-2.0 | [github.com/dumbmatter/fakeIndexedDB](https://github.com/dumbmatter/fakeIndexedDB) |
| `jsdom` | Dev (test) — DOM environment for tests | `^28.1.0` (locked 28.1.0) | MIT | [github.com/jsdom/jsdom](https://github.com/jsdom/jsdom) |
| `postcss` | Dev (build) — CSS transformation pipeline | `^8.5.34` (locked 8.5.34) | MIT | [postcss.org](https://postcss.org/) |
| `tailwindcss` | Dev (build) — utility-first CSS framework | `^4.3.3` (locked 4.3.5) | MIT | [tailwindcss.com](https://tailwindcss.com) |
| `typescript` | Dev (build) — TypeScript compiler | `~6.0.3` (locked 6.0.3) | Apache-2.0 | [typescriptlang.org](https://www.typescriptlang.org/) |
| `vite` | Dev (build) — build tool and dev server | `^8.4.0` (locked 8.4.0) | MIT | [vite.dev](https://vite.dev) |
| `vitest` | Dev (test) — unit test framework | `^4.1.0` (locked 4.1.12) | MIT | [vitest.dev](https://vitest.dev) |

### 4. Desktop Client — Tauri / Rust & JS / 桌面客户端

#### 4.1 Tauri JS / CLI layer (`frontend/src-tauri/package.json`)

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `@tauri-apps/api` | Runtime — window and event APIs (© 2017–present Tauri Apps Contributors) | `2.13.0` (locked 2.13.0) | Apache-2.0 OR MIT | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `@tauri-apps/plugin-http` | Runtime — JS bindings for the Tauri HTTP plugin | `2.9.0` (locked 2.9.0) | MIT OR Apache-2.0 | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `@tauri-apps/cli` | Dev (build) — Tauri build and packaging CLI | `2.13.0` (locked 2.13.0) | Apache-2.0 OR MIT | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri#readme) |

#### 4.2 Rust crates (`frontend/src-tauri/Cargo.toml`, Edition 2021)

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `serde` | Runtime — serialization framework | `1` (locked 1.0.229) | MIT OR Apache-2.0 | [github.com/serde-rs/serde](https://github.com/serde-rs/serde) |
| `serde_json` | Runtime — JSON serialization | `1` (locked 1.0.154) | MIT OR Apache-2.0 | [github.com/serde-rs/json](https://github.com/serde-rs/json) |
| `tauri` | Runtime — desktop application framework and shell | `2` (locked 2.12.7) | Apache-2.0 OR MIT | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `tauri-plugin-autostart` | Runtime — launch-at-login integration | `2` (locked 2.7.0) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-http` | Runtime — native HTTP client bridge | `2` (locked 2.9.0) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-notification` | Runtime — native desktop notifications | `2` (locked 2.8.1) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-updater` | Runtime — in-app update mechanism | `2.14` (locked 2.14.1) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `reqwest` | Runtime — HTTP client | `0.12` (locked 0.12.28) | MIT OR Apache-2.0 | [github.com/seanmonstar/reqwest](https://github.com/seanmonstar/reqwest) |
| `url` | Runtime — URL parsing and manipulation | `2` (locked 2.5.9) | MIT OR Apache-2.0 | [github.com/servo/rust-url](https://github.com/servo/rust-url) |
| `tauri-build` | Build dependency — generates build-time context and resources | `2` (locked 2.7.6) | Apache-2.0 OR MIT | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `tauri-plugin-single-instance` | Runtime (target `cfg(windows)`) — single-instance handling (© 2017–present The Tauri Programme in the Commons Conservancy) | `2` (locked 2.4.5) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `windows-sys` | Runtime (target `cfg(windows)`) — Win32 API bindings | `0.60` (locked 0.60.2) | MIT OR Apache-2.0 | [github.com/microsoft/windows-rs](https://github.com/microsoft/windows-rs) |

### 5. Mobile Client — Android / Gradle / 移动客户端 (`frontend/android/build.gradle`, `frontend/android/app/build.gradle`, `frontend/android/capacitor-cordova-android-plugins/build.gradle`)

The app depends on `:capacitor-android`. Gradle also includes the generated `:capacitor-cordova-android-plugins` module in settings, but the app does not directly depend on it. Its defaults below are not additional APK version pins. `testImplementation` entries are for local JVM tests only.

| Component | Scope / Purpose | Version | License / Status | Homepage / Repository |
|---|---|---|---|---|
| `com.android.application` / `com.android.library` (`com.android.tools.build:gradle`) | Build — Android Gradle Plugin | `8.7.3` (app); `8.2.1` (generated module classpath) | Apache-2.0 | [developer.android.com/build](https://developer.android.com/build) |
| `org.jetbrains.kotlin.android` | Gradle Plugin — Kotlin Android compiler plugin | `2.0.21` | Apache-2.0 | [github.com/JetBrains/kotlin](https://github.com/JetBrains/kotlin) |
| Gradle / Gradle Wrapper | Build Tool — build automation and dependency resolution | `8.9` | Apache-2.0 | [gradle.org](https://gradle.org) |
| `:capacitor-android` (`@capacitor/android`) | implementation — native Capacitor runtime for the WebView shell | `6.2.4` | MIT | [github.com/ionic-team/capacitor](https://github.com/ionic-team/capacitor) |
| `androidx.appcompat:appcompat` | implementation — backward-compatible Android UI components | `1.7.0` (app); `1.6.1` (generated module default) | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/appcompat](https://developer.android.com/jetpack/androidx/releases/appcompat) |
| `androidx.activity:activity` | implementation — activity and result API support | `1.9.3` | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/activity](https://developer.android.com/jetpack/androidx/releases/activity) |
| `androidx.core:core-ktx` | implementation — Kotlin extensions for Android core APIs | `1.15.0` | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/core](https://developer.android.com/jetpack/androidx/releases/core) |
| `androidx.work:work-runtime-ktx` | implementation — WorkManager background task scheduling | `2.10.0` | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/work](https://developer.android.com/jetpack/androidx/releases/work) |
| `org.apache.cordova:framework` | implementation — Cordova Android compatibility layer (generated module and Capacitor Android) | `10.1.1` (default) | Apache-2.0 | [github.com/apache/cordova-android](https://github.com/apache/cordova-android) |
| `com.squareup.okhttp3:okhttp` | implementation — HTTP client for native networking | `4.12.0` | Apache-2.0 | [github.com/square/okhttp](https://github.com/square/okhttp) |
| `junit:junit` | testImplementation (test-only, not distributed in APK) — unit test framework | `4.13.2` | EPL-1.0 | [github.com/junit-team/junit4](https://github.com/junit-team/junit4) |
| `org.json:json` | testImplementation (test-only, not distributed in APK) — JSON parsing in unit tests | `20240303` | Public Domain | [github.com/stleary/JSON-java](https://github.com/stleary/JSON-java) |

Apache Cordova © 2015–2020 The Apache Software Foundation. This product includes software developed at The Apache Software Foundation (see the [Cordova NOTICE](https://github.com/apache/cordova-android/blob/10.1.1/NOTICE)).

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

**Upstream licenses.** Folven Day’s AGPL-3.0-only license does not replace third-party licenses. When redistributing a build, retain the applicable copyright, license and NOTICE files for its components, including bundled libraries.

<details>
<summary>pillow-avif-plugin — BSD-2-Clause</summary>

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
<summary>Lucide — ISC</summary>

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
<summary>Feather, frontend packages and Folven libraries — MIT</summary>

- Feather portions of Lucide — Copyright (c) 2013-2023 Cole Bemis
- Capacitor (Android, Core and CLI) — Copyright (c) 2017-present Drifty Co.
- Motion — Copyright (c) 2024 [Motion](https://motion.dev) B.V.
- React and React DOM — Copyright (c) Meta Platforms, Inc. and affiliates.
- Zustand — Copyright (c) 2019 Paul Henschel
- Folven Auth — Copyright (c) 2026 jzhoucdt
- Folven design tokens — Copyright (c) 2026 Zheyue (Nanjing) Technology Co., Ltd.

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

**Dependency records.** The following lockfiles include transitive dependencies:

- `frontend/package-lock.json` — web frontend
- `frontend/src-tauri/package-lock.json` — Tauri JS/CLI
- `frontend/src-tauri/Cargo.lock` — Rust crates, including platform-specific dependencies

Python and Android dependencies are not locked here. For a release inventory, check the resolved build dependencies and the contents of each distributed artifact.

**Reporting compliance or attribution issues.** Corrections, missing attributions, or license-compliance questions are welcome via [GitHub Issues](https://github.com/jzhoucdt/folven-day/issues) on the repository, or through the process described in [SECURITY.md](SECURITY.md) when the matter is sensitive. Please include the component name, the affected manifest or lockfile, and the license concern.

**Trademarks and third-party marks.** Product names, logos, and brand references remain the trademarks or registered trademarks of their respective owners and are used only to identify the components described here. No trademark license is granted by this document.
