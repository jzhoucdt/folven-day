<p align="center">
  <img src="docs/assets/hero-banner.png" alt="行板 · Folven Day" width="100%">
</p>

<p align="center">
  <strong>把日历、待办、专注与习惯放进同一个本地优先工作台。</strong><br>
  0 登录、0 部署，下载双击即用；需要跨设备时随时开启同步。
</p>

<p align="center">
  <a href="https://github.com/jzhoucdt/folven-day/stargazers"><img src="https://img.shields.io/github/stars/jzhoucdt/folven-day?style=flat-square&amp;logo=github&amp;color=18181B" alt="GitHub 星标"></a>
  <a href="https://github.com/jzhoucdt/folven-day/releases/latest"><img src="https://img.shields.io/github/v/release/jzhoucdt/folven-day?style=flat-square&amp;color=18181B" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-3F3F46?style=flat-square" alt="AGPL-3.0 许可证"></a>
  <a href="#ai-智能体与-42-个原生-mcp-工具"><img src="https://img.shields.io/badge/MCP-42%20tools-48665D?style=flat-square" alt="42 个原生 MCP 工具"></a>
  <a href="#下载与快速开始"><img src="https://img.shields.io/badge/Windows%20%7C%20Android%20%7C%20Web-ready-545F57?style=flat-square" alt="支持 Windows、Android 与 Web"></a>
</p>

<p align="center">
  <strong><a href="#下载与快速开始">下载安装</a></strong> · <a href="#界面展示">界面展示</a> · <a href="#0-登录--本地优先--多端同步">本地优先架构</a> · <a href="#ai-智能体与-42-个原生-mcp-工具">42 个 MCP 工具</a> · <a href="#可选自托管与升级保护">自托管部署</a> · <a href="./README.md">English</a>
</p>

## 界面展示

<p align="center">
  <img src="docs/assets/showcase-light-dark.png" alt="行板 · 白瓷亮色与黑曜暗色对比" width="100%"><br>
  <sub>白瓷亮色 × 黑曜暗色 — 经校准的矿物色周视图日历。下方截图会自动跟随 GitHub 主题。</sub>
</p>

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-calendar-week-dark.png">
        <img src="docs/assets/screenshot-calendar-week-light.png" alt="行板周视图" width="100%">
      </picture>
      <sub><b>日历周视图</b></sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-tasks-dark.png">
        <img src="docs/assets/screenshot-tasks-light.png" alt="任务" width="100%">
      </picture>
      <sub><b>任务</b></sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-habits-dark.png">
        <img src="docs/assets/screenshot-habits-light.png" alt="习惯" width="100%">
      </picture>
      <sub><b>习惯</b></sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-focus-dark.png">
        <img src="docs/assets/screenshot-focus-light.png" alt="专注" width="100%">
      </picture>
      <sub><b>专注</b></sub>
    </td>
  </tr>
</table>

### 移动端工作台

<p align="center">
  <a href="docs/assets/screenshot-mobile-tasks-light.png"><img src="docs/assets/screenshot-mobile-tasks-light.png" alt="移动端任务" width="24%"></a>
  <a href="docs/assets/screenshot-mobile-calendar-light.png"><img src="docs/assets/screenshot-mobile-calendar-light.png" alt="移动端日历" width="24%"></a>
  <a href="docs/assets/screenshot-mobile-focus-light.png"><img src="docs/assets/screenshot-mobile-focus-light.png" alt="移动端专注计时" width="24%"></a>
  <a href="docs/assets/screenshot-mobile-habits-light.png"><img src="docs/assets/screenshot-mobile-habits-light.png" alt="移动端习惯打卡" width="24%"></a>
</p>

<details>
<summary>更多全屏截图（月历 · 筛选器 · 统计 · 外观设置）</summary>

- 月历（[亮色](docs/assets/screenshot-calendar-month-light.png) · [暗色](docs/assets/screenshot-calendar-month-dark.png)）
- 筛选器（[亮色](docs/assets/screenshot-filters-light.png) · [暗色](docs/assets/screenshot-filters-dark.png)）
- 统计（[亮色](docs/assets/screenshot-stats-light.png) · [暗色](docs/assets/screenshot-stats-dark.png)）
- 外观设置（[亮色](docs/assets/screenshot-settings-appearance-light.png) · [暗色](docs/assets/screenshot-settings-appearance-dark.png)）

</details>

## 0 登录 · 本地优先 · 多端同步

<p align="center">
  <img src="docs/assets/card-architecture.png" alt="0 登录、本地优先、自托管 Docker 与织野云多端同步架构" width="100%">
</p>

| 亮点 | 说明 |
| --- | --- |
| **本机离线** | 打开应用即可直接规划日程，无需注册账号；每次 IndexedDB 结构升级前自动写入迁移前快照备份。 |
| **自托管 Docker** | 部署到自己掌控的服务器，数据库与附件完全归你所有，不强制绑定云服务。 |
| **织野云（Folven Cloud）** | 登录即可在 Windows、Android 与 Web 之间实时同步。 |
| **经校准的矿物色日历** | 支持年、月、多周、周、日、日程与时间线视图，可拖拽任务排入时间块。 |
| **向后兼容与升级保护** | 遵循 Expand → Migrate → Contract 演进与旧客户端契约回归测试，桌面更新内置 `min_server_version` 防断连门槛。 [兼容性契约](AGENTS.md) |

## 专注 × 习惯 × 视图

<p align="center">
  <img src="docs/assets/card-rhythm.png" alt="专注计时、习惯热力图与智能视图跨端体验" width="100%">
</p>

| 能力 | 体验 |
| --- | --- |
| **番茄钟与正计时** | 将专注时段与任务关联，自动汇总每日与周度投入时长。 |
| **习惯打卡与热力图** | 每日打卡追踪连续天数，在月度热力图与日志中回看节奏。 |
| **智能筛选器与自定义主题** | 按日期、清单、标签、状态与优先级自由组合筛选，亮色与暗色支持独立配色预设。 |

## AI 智能体与 42 个原生 MCP 工具

<p align="center">
  <img src="docs/assets/card-mcp.png" alt="AI 智能体通过 42 个原生 MCP 工具读取日程、更新任务、开启专注并打卡" width="100%">
</p>

服务端通过经过身份验证的 Streamable HTTP 端点 `/mcp/` 提供 42 个原生 `daily_*` 工具。支持 Claude、Cursor、Codex、ChatGPT 与 Gemini 等兼容 MCP 客户端，通过 OAuth 2.1 或个人访问令牌（PAT）认证。ChatGPT 等云端连接器需要公网可达的 HTTPS 地址。

如需使用 PAT，在**设置 → MCP 访问令牌**生成令牌，查询授予 `read` 权限，修改还需 `write` 权限。在 **Cursor** 的 `mcp.json` 中加入下方配置，将示例地址与令牌替换为你自己的值。

```json
{
  "mcpServers": {
    "folven-day": {
      "url": "https://folven-day.example.com/mcp/",
      "headers": { "Authorization": "Bearer YOUR_FOLVEN_DAY_PAT" }
    }
  }
}
```

在 **Windsurf** 的 `mcp_config.json` 中沿用上述配置，将 `url` 改为 `serverUrl`。在 **Claude Desktop** 中，将 HTTPS 地址添加为自定义连接器，再通过 OAuth 登录。

```mermaid
flowchart LR
  A["AI 智能体 / MCP 客户端"] -->|"Streamable HTTP，OAuth 2.1 或 PAT"| B["行板 · Folven Day /mcp/"]
  B --> C["同步 API"]
  C --> P[("PostgreSQL")]
  C <--> D["Web"]
  C <--> E["Windows（Tauri）"]
  C <--> F["Android"]
```

| 模块 | 能力 | 工具数 |
| --- | --- | ---: |
| `tasks` | 任务、批量操作、子任务与评论 | 16 |
| `calendar` | 日历周视图与日程分析 | 2 |
| `focus` | 专注时段与统计 | 5 |
| `habits` | 习惯、打卡与统计 | 7 |
| `projects` | 清单与标签 | 7 |
| `views` | 今日任务、逾期任务、执行汇总和视图偏好 | 5 |
| **合计** | | **42** |

在服务地址末尾加上 `?modules=tasks,calendar` 或 `?toolsets=tasks,calendar`，即可限定客户端能发现和调用的工具。若要使用 `daily_get_today`，请在列表中加上 `views`。 [完整工具列表与客户端配置](docs/mcp-setup.md) · [AI 智能体部署指南](docs/AI_AGENT_GUIDE.md)

## 下载与快速开始

从最新版本页面下载 Windows 安装包或 Android 发布包。 [GitHub Releases](https://github.com/jzhoucdt/folven-day/releases/latest)

- **Windows 桌面端。** 双击单个 NSIS `.exe` 安装包（`FolvenDay-v1.0.0-windows-x64-setup.exe`）。采用 `currentUser` 按当前用户安装，升级无需 UAC 弹窗。更新器在后台静默预下载，就绪后支持一键重启更新，并通过 `min_server_version` 保护自托管用户的同步。
- **Android。** 安装单个签名发布包（`FolvenDay-v1.0.0-android.apk`），打开应用即可直接进入本地模式。
- **可选自托管。** 使用 Docker Compose 部署到自己掌控的设备，数据与文件完全由你管理。 [Compose 配置](docker-compose.yml)

### 本地开发

安装 Node.js 20.19+（20.x）或 22.12+，启动 Vite 即可运行本地 Web 工作台。

```sh
git clone https://github.com/jzhoucdt/folven-day.git
cd folven-day/frontend
npm ci
npm run dev -- --host localhost --port 5173 --strictPort
```

打开 `http://localhost:5173`。后端开发与测试需要 Python 3.12+。 [贡献指南](CONTRIBUTING.md)

## 可选自托管与升级保护

安装 Docker 和 Compose v2。在仓库根目录将 `.env.example` 复制为 `.env`，为 `POSTGRES_PASSWORD` 和 `JWT_SECRET` 分别生成独立的随机密钥并写入 `.env`，再启动服务并创建第一个管理员账号。 [自托管指南](docs/self-hosting.md)

```sh
cp .env.example .env
# 先在 .env 中设置两个密钥，再启动 Compose。
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --admin
```

按提示设置管理员密码后，打开 `http://localhost:8080` 登录。在应用设置中选择**自托管**并填写服务端地址，即可配置同步。

当 `latest.json` 声明 `min_server_version` 时，Windows 更新器通过 `/api/v1/health`、`/api/v1/healthz` 或 `/api/v1/auth/config` 读取已连接的自托管服务端版本，并按语义版本比较。若服务端版本低于门槛，更新器将阻止重启更新并提示先升级服务端，避免同步中断。

<details>
<summary>发给 AI 编程智能体的一键部署提示词</summary>

```text
请从 https://github.com/jzhoucdt/folven-day 部署行板 · Folven Day。
克隆仓库，阅读 docs/AI_AGENT_GUIDE.md，并检查 Docker 和网络环境。
与我确认访问方式和 SIGNUP_MODE 注册策略，在部署主机上分别生成随机密钥，启动 Compose，
再验证 Web、MCP 和 CLI 均可用。
```

</details>

## 社区致谢

感谢 LINUX DO 社区的试用与反馈。

<p align="center">
    <a href="https://linux.do" alt="LINUX DO">
        <img src="https://img.shields.io/badge/LINUX-DO-FFB003.svg?logo=data:image/svg%2bxml;base64,DQo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjEwMCIgaGVpZ2h0PSIxMDAiPjxwYXRoIGQ9Ik00Ni44Mi0uMDU1aDYuMjVxMjMuOTY5IDIuMDYyIDM4IDIxLjQyNmM1LjI1OCA3LjY3NiA4LjIxNSAxNi4xNTYgOC44NzUgMjUuNDV2Ni4yNXEtMi4wNjQgMjMuOTY4LTIxLjQzIDM4LTExLjUxMiA3Ljg4NS0yNS40NDUgOC44NzRoLTYuMjVxLTIzLjk3LTIuMDY0LTM4LjAwNC0yMS40M1EuOTcxIDY3LjA1Ni0uMDU0IDUzLjE4di02LjQ3M0MxLjM2MiAzMC43ODEgOC41MDMgMTguMTQ4IDIxLjM3IDguODE3IDI5LjA0NyAzLjU2MiAzNy41MjcuNjA0IDQ2LjgyMS0uMDU2IiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZWNlY2VjO2ZpbGwtb3BhY2l0eToxIi8+PHBhdGggZD0iTTQ3LjI2NiAyLjk1N3EyMi41My0uNjUgMzcuNzc3IDE1LjczOGE0OS43IDQ5LjcgMCAwIDEgNi44NjcgMTAuMTU3cS00MS45NjQuMjIyLTgzLjkzIDAgOS43NS0xOC42MTYgMzAuMDI0LTI0LjM4N2E2MSA2MSAwIDAgMSA5LjI2Mi0xLjUwOCIgc3R5bGU9InN0cm9rZTpub25lO2ZpbGwtcnVsZTpldmVub2RkO2ZpbGw6IzE5MTkxOTtmaWxsLW9wYWNpdHk6MSIvPjxwYXRoIGQ9Ik03Ljk4IDcwLjkyNmMyNy45NzctLjAzNSA1NS45NTQgMCA4My45My4xMTNRODMuNDI2IDg3LjQ3MyA2Ni4xMyA5NC4wODZxLTE4LjgxIDYuNTQ0LTM2LjgzMi0xLjg5OC0xNC4yMDMtNy4wOS0yMS4zMTctMjEuMjYyIiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZjlhZjAwO2ZpbGwtb3BhY2l0eToxIi8+PC9zdmc+" /></a>
</p>

## 许可证

行板 · Folven Day 按 [GNU AGPL-3.0](LICENSE) 开源。

[代码仓库](https://github.com/jzhoucdt/folven-day) · [贡献指南](CONTRIBUTING.md) · [安全披露](SECURITY.md) · [更新日志](CHANGELOG.md) · [第三方声明](THIRD_PARTY_NOTICES.md)
