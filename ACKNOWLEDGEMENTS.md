# 致谢 · Acknowledgements

在地铁里记下一件待办，断了网也能勾掉它。翻到下个月，日历上能分清哪天放假、哪个周六要上班。这些小事，行板都借了许多人的力。

这份**人情账**记的是谁帮了我们、帮在了哪里。法务所需的完整直接依赖清单、版本、版权声明与许可文本，请见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。

## 一、界面与状态

| 项目 | 作者 / 维护者 | 在行板中的作用 | 许可证 | 仓库 |
|---|---|---|---|---|
| React、React DOM | React 团队与贡献者 | 渲染日历、待办和习惯视图 | MIT | [react/react](https://github.com/react/react) |
| Tailwind CSS | Tailwind Labs | 通过 Vite 生成界面样式 | MIT | [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss) |
| Lucide React | Lucide Contributors、Cole Bemis（Feather） | 日历、提醒和操作按钮的图标 | ISC；Feather 部分为 MIT | [lucide-icons/lucide](https://github.com/lucide-icons/lucide) |
| Zustand | Paul Henschel 与贡献者 | 管理语言、主题等界面状态 | MIT | [pmndrs/zustand](https://github.com/pmndrs/zustand) |
| Motion | Motion 团队 | 日历切换、任务抽屉和提醒卡片的动效 | MIT | [motiondivision/motion](https://github.com/motiondivision/motion) |

**为什么是它们**：同一套组件能在电脑和手机上用。打开任务详情时，也能照顾到在系统里选择了「减少动态效果」的人。

## 二、本地存储与离线

| 项目 | 作者 / 维护者 | 在行板中的作用 | 许可证 | 仓库 |
|---|---|---|---|---|
| Dexie.js | David Fahlander 与贡献者 | 读写 IndexedDB，管理本地工作区和迁移前备份 | Apache-2.0 | [dexie/Dexie.js](https://github.com/dexie/Dexie.js) |
| fake-indexeddb | fake-indexeddb 贡献者 | 在测试中模拟本地数据库，验证备份与同步 | Apache-2.0 | [dumbmatter/fakeIndexedDB](https://github.com/dumbmatter/fakeIndexedDB) |

**为什么是它们**：断网时的那次打卡要能存下来，升级后也要读得出来。我们可以在测试里反复演练这些读写，不碰你的数据。

## 三、构建、测试与 Windows 桌面端

| 项目 | 作者 / 维护者 | 在行板中的作用 | 许可证 | 仓库 |
|---|---|---|---|---|
| TypeScript | Microsoft 与贡献者 | 检查前端类型 | Apache-2.0 | [microsoft/TypeScript](https://github.com/microsoft/TypeScript) |
| Vite | Vite 团队 | 启动开发服务器，构建前端资源 | MIT | [vitejs/vite](https://github.com/vitejs/vite) |
| Vitest | Vitest 团队 | 运行前端回归测试 | MIT | [vitest-dev/vitest](https://github.com/vitest-dev/vitest) |
| Tauri 2 | Tauri Apps Contributors | 用 Rust 桌面壳承载前端，接入窗口和托盘 | Apache-2.0 OR MIT | [tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| Tauri 插件 | Tauri 插件贡献者 | 系统通知、自动启动、单实例、HTTP 和更新 | Apache-2.0 OR MIT | [tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |

**为什么是它们**：日历逻辑只写一份，构建前可以反复测试；到了桌面上，提醒还能走 Windows 的系统通知。

## 四、Android 移动端

| 项目 | 作者 / 维护者 | 在行板中的作用 | 许可证 | 仓库 |
|---|---|---|---|---|
| Capacitor 6.2.4 | Ionic 团队 | 用 WebView 承载界面，连接原生功能，提供构建命令 | MIT | [ionic-team/capacitor](https://github.com/ionic-team/capacitor) |
| AndroidX WorkManager | AndroidX 贡献者 | 调度待发送变更的后台同步 | Apache-2.0 | [AndroidX/work](https://android.googlesource.com/platform/frameworks/support/+/androidx-main/work/) |
| OkHttp | Square 与贡献者 | 发送原生同步请求、下载更新 | Apache-2.0 | [square/okhttp](https://github.com/square/okhttp) |
| Apache Cordova Android | Apache Cordova 社区 | Capacitor 的插件兼容层，框架默认版本 10.1.1 | Apache-2.0 | [apache/cordova-android](https://github.com/apache/cordova-android) |

**为什么是它们**：启用同步后，即使切到别的应用，后台任务也能在条件允许时发送积压的改动。应用直接接入的是 Capacitor，不直接依赖生成的 Cordova 插件模块。

## 五、后端、数据库与日历

| 项目 | 作者 / 维护者 | 在行板中的作用 | 许可证 | 仓库 |
|---|---|---|---|---|
| FastAPI | Sebastián Ramírez 与贡献者 | 提供日程、任务和同步 API | MIT | [fastapi/fastapi](https://github.com/fastapi/fastapi) |
| Starlette | Tom Christie 与贡献者 | 处理 ASGI 请求和表单 | BSD-3-Clause | [Kludex/starlette](https://github.com/Kludex/starlette) |
| Pydantic | Samuel Colvin 与贡献者 | 校验请求数据、序列化响应 | MIT | [pydantic/pydantic](https://github.com/pydantic/pydantic) |
| SQLAlchemy、Alembic | Mike Bayer 与贡献者 | 异步读写数据库，按版本迁移表结构 | MIT | [SQLAlchemy](https://github.com/sqlalchemy/sqlalchemy) · [Alembic](https://github.com/sqlalchemy/alembic/) |
| PostgreSQL 16 | PostgreSQL Global Development Group | 保存自托管 Compose 部署的服务端数据 | PostgreSQL License | [源码镜像](https://github.com/postgres/postgres) |
| asyncpg | MagicStack 与贡献者 | 异步连接 PostgreSQL | Apache-2.0 | [MagicStack/asyncpg](https://github.com/MagicStack/asyncpg) |
| SQLite | SQLite 开发团队 | 为后端测试提供文件或内存数据库 | [公有领域](https://www.sqlite.org/copyright.html) | [SQLite 源码](https://sqlite.org/src/) |
| aiosqlite | Amethyst Reese 与贡献者 | 从异步后端访问 SQLite | MIT | [omnilib/aiosqlite](https://github.com/omnilib/aiosqlite) |
| icalendar | icalendar 贡献者 | 解析和生成 iCalendar 日程与待办 | BSD-2-Clause | [PyCalendar/icalendar](https://github.com/PyCalendar/icalendar) |
| lunar-python | 6tail | 换算公历与农历日期 | MIT | [6tail/lunar-python](https://github.com/6tail/lunar-python) |
| chinesecalendar | Lirian Su 与贡献者 | 区分中国法定节假日和调休工作日 | MIT | [liriansu-opus/chinese-calendar](https://github.com/liriansu-opus/chinese-calendar) |
| Pillow | Jeffrey 'Alex' Clark 与贡献者 | 处理上传的头像 | MIT-CMU | [python-pillow/Pillow](https://github.com/python-pillow/Pillow) |
| pillow-avif-plugin | Frankie Dintino | 让 Pillow 读取 AVIF 头像 | BSD-2-Clause | [fdintino/pillow-avif-plugin](https://github.com/fdintino/pillow-avif-plugin) |

`pillow-avif-plugin` 1.6.0 的 PyPI 元数据标为 MIT，但 wheel 和上游 LICENSE 均为 BSD-2-Clause。分发时还要保留随包编解码器的适用声明。

**为什么是它们**：自托管的人要能带着旧数据升级，换日历的人要能带走日程。至于「这个周六到底上不上班」，还得谢谢每年更新调休安排的人。

## 六、MCP 与命令行

| 项目 | 作者 / 维护者 | 在行板中的作用 | 许可证 | 仓库 |
|---|---|---|---|---|
| MCP Python SDK（`mcp`） | Anthropic, PBC. 与 SDK 贡献者 | 在后端注册工具，提供 `/mcp/` 端点 | MIT | [modelcontextprotocol/python-sdk](https://github.com/modelcontextprotocol/python-sdk) |
| HTTPX | Tom Christie 与贡献者 | 供后端发出请求，也供 `dailyos-cli` 调用 MCP 工具 | BSD-3-Clause | [encode/httpx](https://github.com/encode/httpx) |

**为什么是它们**：终端和其他 MCP 客户端可以调用同一套工具。CLI 只需安装 HTTPX 这一项直接运行依赖，不用把整个服务端装一遍。

---

## 为什么避开闭源日历和绑定云服务的 SDK

| 我们避开的做法 | 给使用者留下的选择 |
|---|---|
| 把日程锁在专有日历格式里 | 通过 iCalendar 与其他日历交换日程 |
| 用指定厂商的云账号换取同步能力 | 只在本机使用，或连接自己部署的服务端 |

我们给自己定了四条规矩：

1. **本地优先**：看日历、记任务、给习惯打卡都不必登录。多端同步由你开启。
2. **数据能带走**：保留导出途径，让存储实现和同步协议都能替换。
3. **许可相容**：选用允许修改、再分发且与行板 AGPL-3.0 发行方式兼容的开源依赖。
4. **不强制追踪或遥测**：不把交出使用记录或绑定某家厂商作为使用条件。

## 新增依赖时的动作清单

1. 核对具体版本、上游 LICENSE 和随包资源，按实际分发方式检查与 AGPL-3.0 的兼容性。
2. 逐端核对清单与锁文件，别漏掉桌面 Rust、Android Gradle、后端和独立 CLI 的依赖。
3. 更新 `ACKNOWLEDGEMENTS.md` 中的主要项目与用途，在 `THIRD_PARTY_NOTICES.md` 登记直接依赖、版本、版权与许可文本。
4. 检查 Apache-2.0 组件是否附带 NOTICE，随发行物保留适用声明。
5. 在 PR 里说明为什么需要它、现有依赖为何不够用，以及它对离线和自托管的影响。

## 谢谢你们

谢谢 David Fahlander 和 Dexie 的贡献者，让我们能把一次打卡好好存在本机。谢谢 6tail、Lirian Su 和一起维护历法数据的朋友，让行板的日历更贴近大家真正过的日子。

也谢谢 LINUX DO 的朋友们。愿意试用已经是帮忙，愿意再回来告诉我们哪一步不好用，就更难得了。

如果我们漏写了谁，或把名字、归属、许可写错了，欢迎[开一个 Issue](https://github.com/jzhoucdt/folven-day/issues) 提醒我们。
