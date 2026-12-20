<p align="center">
  <img src="docs/assets/hero-banner.png" alt="行板 · Folven Day" width="100%">
</p>

<p align="center">
  <strong>把日历、待办、专注与习惯放进同一个本地优先工作台。</strong><br>
  0 登录、0 部署，下载双击即用；需要跨设备时随时开启自托管或云同步。
</p>

<p align="center">
  <a href="https://github.com/jzhoucdt/folven-day/stargazers"><img src="https://img.shields.io/github/stars/jzhoucdt/folven-day?style=flat-square&amp;logo=github&amp;color=18181B" alt="GitHub 星标"></a>
  <a href="https://github.com/jzhoucdt/folven-day/releases/latest"><img src="https://img.shields.io/github/v/release/jzhoucdt/folven-day?style=flat-square&amp;color=18181B" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-3F3F46?style=flat-square" alt="AGPL-3.0 许可证"></a>
  <a href="#ai-智能体与-42-个原生-mcp-工具"><img src="https://img.shields.io/badge/MCP-42%20tools-48665D?style=flat-square" alt="42 个原生 MCP 工具"></a>
  <a href="#下载与快速开始"><img src="https://img.shields.io/badge/Windows%20%7C%20Android%20%7C%20Web-ready-545F57?style=flat-square" alt="支持 Windows、Android 与 Web"></a>
</p>

<p align="center">
  <strong><a href="#下载与快速开始">下载安装</a></strong> · <a href="#界面展示">界面展示</a> · <a href="#0-登录--本地优先--多端同步">多端同步</a> · <a href="#ai-智能体与-42-个原生-mcp-工具">42 个 MCP 工具</a> · <a href="#docker-自托管部署">自托管部署</a> · <a href="./README.md">English</a>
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

<table>
  <tr>
    <td width="25%" align="center"><a href="docs/assets/screenshot-mobile-tasks-light.png"><img src="docs/assets/screenshot-mobile-tasks-light.png" alt="移动端任务" width="100%"></a><br><sub><b>任务</b></sub></td>
    <td width="25%" align="center"><a href="docs/assets/screenshot-mobile-calendar-light.png"><img src="docs/assets/screenshot-mobile-calendar-light.png" alt="移动端日历" width="100%"></a><br><sub><b>日历</b></sub></td>
    <td width="25%" align="center"><a href="docs/assets/screenshot-mobile-focus-light.png"><img src="docs/assets/screenshot-mobile-focus-light.png" alt="移动端专注计时" width="100%"></a><br><sub><b>专注</b></sub></td>
    <td width="25%" align="center"><a href="docs/assets/screenshot-mobile-habits-light.png"><img src="docs/assets/screenshot-mobile-habits-light.png" alt="移动端习惯打卡" width="100%"></a><br><sub><b>习惯</b></sub></td>
  </tr>
</table>

<details>
<summary>更多全屏截图（月历 · 筛选器 · 统计 · 外观设置）</summary>

- 月历（[亮色](docs/assets/screenshot-calendar-month-light.png) · [暗色](docs/assets/screenshot-calendar-month-dark.png)）
- 筛选器（[亮色](docs/assets/screenshot-filters-light.png) · [暗色](docs/assets/screenshot-filters-dark.png)）
- 统计（[亮色](docs/assets/screenshot-stats-light.png) · [暗色](docs/assets/screenshot-stats-dark.png)）
- 外观设置（[亮色](docs/assets/screenshot-settings-appearance-light.png) · [暗色](docs/assets/screenshot-settings-appearance-dark.png)）

</details>

## 0 登录 · 本地优先 · 多端同步

<p align="center">
  <img src="docs/assets/card-architecture.png" alt="0 登录、本地优先、自托管 Docker 与织野云多端同步" width="100%">
</p>

| 模式 | 适合场景 |
| --- | --- |
| **本机离线** | 下载双击即用，无需账号与部署；所有日程、待办与专注记录默认保存在本地，支持 JSON / CSV 随时导出。 |
| **自托管 Docker** | 一条命令部署到自己的服务器，数据、多端同步与 MCP 端点完全归你掌控。 |
| **织野云（Folven Cloud）** | 无需自行维护服务器，在 Windows、Android 与 Web 之间实时同步。 |

## 专注 × 习惯 × 视图

<p align="center">
  <img src="docs/assets/card-rhythm.png" alt="专注计时、习惯热力图与智能视图跨端体验" width="100%">
</p>

| 能力 | 体验 |
| --- | --- |
| **经校准的矿物色日历** | 年、月、多周、周、日、日程与时间线视图，可拖拽任务直接排入时间块。 |
| **番茄钟与正计时** | 将专注时段与具体任务关联，自动汇总每日与周度投入时长。 |
| **习惯打卡与热力图** | 每日一键打卡并追踪连续天数，在月度热力图中回看长期节奏。 |
| **智能筛选器与自定义主题** | 按日期、清单、标签、状态与优先级组合筛选，亮色与暗色支持独立配色预设。 |

## AI 智能体与 42 个原生 MCP 工具

<p align="center">
  <img src="docs/assets/card-mcp.png" alt="AI 智能体通过 42 个原生 MCP 工具读取日程、更新任务、开启专注并打卡" width="100%">
</p>

对 Claude、Cursor、Codex、ChatGPT 或 Gemini 说一句「把周四下午排成深度工作，把海报配色挪到周六」，它会通过经过身份验证的 Streamable HTTP 端点 `/mcp/`（支持 OAuth 2.1 与个人访问令牌）直接读取空档、调整任务、开启专注并完成打卡。

| 模块 | 能力 | 工具数 |
| --- | --- | ---: |
| `tasks` | 任务、批量操作、子任务与评论 | 16 |
| `calendar` | 日历周视图与日程分析 | 2 |
| `focus` | 专注时段与统计 | 5 |
| `habits` | 习惯、打卡与统计 | 7 |
| `projects` | 清单与标签 | 7 |
| `views` | 今日任务、逾期任务、执行汇总和视图偏好 | 5 |
| **合计** | | **42** |

支持在地址末尾附加 `?modules=tasks,calendar` 按需限定客户端可见工具。 [完整 MCP 工具列表与客户端配置 →](docs/mcp-setup.md)

## 下载与快速开始

从最新版本页面直接下载 Windows 安装包或 Android 安装包。 [GitHub Releases](https://github.com/jzhoucdt/folven-day/releases/latest)

- **Windows 桌面端**：双击 `FolvenDay-v1.0.0-windows-x64-setup.exe` 安装即用，默认本地离线启动。
- **Android**：安装签名版 `FolvenDay-v1.0.0-android.apk`，打开即可直接开始规划日程。
- **本地 Web 开发**（需要 Node.js 20.19+ 或 22.12+，后端开发需要 Python 3.12+）：

```sh
git clone https://github.com/jzhoucdt/folven-day.git
cd folven-day/frontend
npm ci
npm run dev -- --host localhost --port 5173 --strictPort
```

打开 `http://localhost:5173`。 [贡献指南](CONTRIBUTING.md)

## Docker 自托管部署

### 发给 AI 一键部署 Docker（Claude Code / Codex / Cursor / 豆包 / WorkBuddy / Trae）

```text
请帮我部署开源 AI 原生日程工作台 行板 · Folven Day（仓库：https://github.com/jzhoucdt/folven-day ）。
请先克隆仓库并阅读 docs/AI_AGENT_GUIDE.md，按指南自动探测本机 Docker 与网络环境，
向我确认访问方式和 SIGNUP_MODE 注册策略，自动生成独立高强度随机密钥，完成 Compose 启动，
并验收 Web、MCP 与 CLI 均可用。
```

### 一键配置 CLI 与 Agent Skill（发给本地终端 AI）

```text
请帮我安装并配置开源项目 行板 · Folven Day 的命令行工具 `dailyos` CLI 与 Agent Skill（仓库：https://github.com/jzhoucdt/folven-day ）。
请先阅读仓库里的 skills/dailyos-cli/SKILL.md 和 cli/README.md：
1. 在本机安装 `dailyos` CLI（`pip install ./cli` 或 `uv tool install ./cli`）；
2. 向我询问服务端地址和在「设置 → MCP 访问令牌」里生成的 `dos_pat_...` 令牌，执行 `dailyos login` 并用 `dailyos status` 与 `dailyos tasks list --today --json` 验收连通；
3. 将 skills/dailyos-cli/SKILL.md 安装到你的技能/规则目录中，方便之后直接用 CLI 帮我查日程、建任务、打卡和启动专注。
```

### 手动部署

安装 Docker 与 Compose v2，在仓库根目录复制 `.env.example` 为 `.env`，为 `POSTGRES_PASSWORD` 和 `JWT_SECRET` 分别填入独立随机密钥后启动。 [自托管指南](docs/self-hosting.md) · [AI 智能体部署指南](docs/AI_AGENT_GUIDE.md)

```sh
cp .env.example .env
# 先在 .env 中设置两个独立随机密钥，再启动 Compose。
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --admin
```

打开 `http://localhost:8080` 登录；在客户端**设置 → 同步与连接**中选择**自托管服务器**并填入地址，即可开始三端同步。

## 社区致谢

感谢 LINUX DO 社区的试用与反馈。

<p align="center">
    <a href="https://linux.do" alt="LINUX DO">
        <img src="https://img.shields.io/badge/LINUX-DO-FFB003.svg?logo=data:image/svg%2bxml;base64,DQo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjEwMCIgaGVpZ2h0PSIxMDAiPjxwYXRoIGQ9Ik00Ni44Mi0uMDU1aDYuMjVxMjMuOTY5IDIuMDYyIDM4IDIxLjQyNmM1LjI1OCA3LjY3NiA4LjIxNSAxNi4xNTYgOC44NzUgMjUuNDV2Ni4yNXEtMi4wNjQgMjMuOTY4LTIxLjQzIDM4LTExLjUxMiA3Ljg4NS0yNS40NDUgOC44NzRoLTYuMjVxLTIzLjk3LTIuMDY0LTM4LjAwNC0yMS40M1EuOTcxIDY3LjA1Ni0uMDU0IDUzLjE4di02LjQ3M0MxLjM2MiAzMC43ODEgOC41MDMgMTguMTQ4IDIxLjM3IDguODE3IDI5LjA0NyAzLjU2MiAzNy41MjcuNjA0IDQ2LjgyMS0uMDU2IiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZWNlY2VjO2ZpbGwtb3BhY2l0eToxIi8+PHBhdGggZD0iTTQ3LjI2NiAyLjk1N3EyMi41My0uNjUgMzcuNzc3IDE1LjczOGE0OS43IDQ5LjcgMCAwIDEgNi44NjcgMTAuMTU3cS00MS45NjQuMjIyLTgzLjkzIDAgOS43NS0xOC42MTYgMzAuMDI0LTI0LjM4N2E2MSA2MSAwIDAgMSA5LjI2Mi0xLjUwOCIgc3R5bGU9InN0cm9rZTpub25lO2ZpbGwtcnVsZTpldmVub2RkO2ZpbGw6IzE5MTkxOTtmaWxsLW9wYWNpdHk6MSIvPjxwYXRoIGQ9Ik03Ljk4IDcwLjkyNmMyNy45NzctLjAzNSA1NS45NTQgMCA4My45My4xMTNRODMuNDI2IDg3LjQ3MyA2Ni4xMyA5NC4wODZxLTE4LjgxIDYuNTQ0LTM2LjgzMi0xLjg5OC0xNC4yMDMtNy4wOS0yMS4zMTctMjEuMjYyIiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZjlhZjAwO2ZpbGwtb3BhY2l0eToxIi8+PC9zdmc+" height="24" alt="LINUX DO" /></a>
</p>

## 许可证

行板 · Folven Day 按 [GNU AGPL-3.0](LICENSE) 开源。

[代码仓库](https://github.com/jzhoucdt/folven-day) · [贡献指南](CONTRIBUTING.md) · [安全披露](SECURITY.md) · [更新日志](CHANGELOG.md) · [第三方声明](THIRD_PARTY_NOTICES.md)
