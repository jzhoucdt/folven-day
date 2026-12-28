# 行板 · Folven Day

<p align="center">
  <img src="docs/assets/hero-banner.png" alt="行板 · Folven Day" width="100%">
</p>

<p align="center">
  <strong>0 登录、0 部署，本地模式下双击就能用的日程工作台。</strong><br>
  数据默认留在你自己的设备上，随时可以导出。<br>
  接上 MCP，Claude、Cursor 或 ChatGPT 就能替你排日程、改任务、开专注计时。
</p>

<p align="center">
  <a href="https://github.com/jzhoucdt/folven-day/stargazers"><img src="https://img.shields.io/github/stars/jzhoucdt/folven-day?style=flat-square&amp;logo=github&amp;color=18181B" alt="GitHub 星标"></a>
  <a href="https://github.com/jzhoucdt/folven-day/releases/latest"><img src="https://img.shields.io/github/v/release/jzhoucdt/folven-day?style=flat-square&amp;color=18181B" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-3F3F46?style=flat-square" alt="AGPL-3.0-only 许可证"></a>
  <a href="#原生-mcp-工具"><img src="https://img.shields.io/badge/MCP-42%20tools-48665D?style=flat-square" alt="42 个原生 MCP 工具"></a>
  <a href="#下载与快速开始"><img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Android%20%7C%20Web-3F3F46?style=flat-square" alt="支持 Windows、Android 与 Web"></a>
</p>

<p align="center">
  <strong><a href="#下载与快速开始">下载</a></strong> · <a href="#界面展示">界面</a> · <a href="#本地优先与多端同步">同步</a> · <a href="#原生-mcp-工具">MCP</a> · <a href="#docker-自托管">自托管</a> · <a href="https://github.com/jzhoucdt/folven-canvas">同门：素幅</a> · <a href="./README.md">English</a>
</p>

> **v1.0.0 正式版（GA）**已可作为主力日常使用。前往 [GitHub Releases](https://github.com/jzhoucdt/folven-day/releases/latest) 下载 Windows 安装包或签名版 Android APK —— 双击安装即可离线使用，无需登录。

## 界面展示

<p align="center">
  <img src="docs/assets/showcase-light-dark.png" alt="行板 · 白瓷亮色与黑曜暗色对比" width="100%"><br>
  <sub>白瓷亮色 × 黑曜暗色周视图日历。下方桌面截图会自动跟随 GitHub 主题。</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-calendar-week-dark.png">
        <img src="docs/assets/screenshot-calendar-week-light.png" alt="行板周视图" width="100%">
      </picture>
      <br><sub><b>日历周视图</b></sub>
    </td>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-tasks-dark.png">
        <img src="docs/assets/screenshot-tasks-light.png" alt="任务" width="100%">
      </picture>
      <br><sub><b>任务</b></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-habits-dark.png">
        <img src="docs/assets/screenshot-habits-light.png" alt="习惯" width="100%">
      </picture>
      <br><sub><b>习惯</b></sub>
    </td>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshot-focus-dark.png">
        <img src="docs/assets/screenshot-focus-light.png" alt="专注" width="100%">
      </picture>
      <br><sub><b>专注</b></sub>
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

## 为什么做行板

我们做行板，是因为安排自己的一天不该从注册账号开始，也不必依赖别人的云。行板默认在本机运行，等你需要跨设备时再开启同步。我们加了原生 MCP，因为让 AI 直接腾出周四下午，比收到一串通用建议更有用。v1.0.0 已经可以稳定地用来安排每一天。

## 本地优先与多端同步

<p align="center">
  <img src="docs/assets/card-architecture.png" alt="0 登录、本地优先、自托管 Docker 与织野云多端同步" width="100%">
</p>

**怎么选**

- **本机离线**。双击即用，覆盖完整日程、待办、专注与习惯功能，数据留在自己的设备上，随时可导出为 JSON 或 CSV；不包含多端云同步与 MCP 接入，需要时可随时切换至本机或服务器自托管后端，或织野云（Folven Cloud）。
- **自托管 Docker**。在 `.env` 中设置两个独立随机密钥，再运行 `docker compose up`。数据、同步和 MCP 端点都由你掌控。
- **织野云（Folven Cloud）**。不用自己维护服务器，就能在 Windows、Android 和 Web 之间同步。

## 原生 MCP 工具

<p align="center">
  <img src="docs/assets/card-mcp.png" alt="AI 智能体通过 42 个原生 MCP 工具读取日程、更新任务、开启专注并打卡" width="100%">
</p>

MCP 依赖服务端 `/mcp/` 端点运行，纯本机离线模式不可用；在本机或服务器自托管后端，或接入织野云（Folven Cloud）后即可开启。

> 把周四下午排成深度工作，把海报配色挪到周六。

通过 OAuth 2.1 或个人访问令牌连接后，AI 可以直接查空档、排日程、改任务、开专注并完成打卡 —— 不是给建议，是直接动手。

| 模块 | 能力 | 工具数 |
| --- | --- | ---: |
| `tasks` | 任务、批量操作、子任务与评论 | 16 |
| `calendar` | 日历周视图与日程分析 | 2 |
| `focus` | 专注时段与统计 | 5 |
| `habits` | 习惯、打卡与统计 | 7 |
| `projects` | 清单与标签 | 7 |
| `views` | 今日任务、逾期任务、执行汇总和视图偏好 | 5 |
| **合计** | | **42** |

只想给客户端用任务和日历工具，在地址末尾加上 `?modules=tasks,calendar` 即可。 [MCP 工具列表与配置指南](docs/mcp-setup.md)

（为兼容现有客户端，`daily_*` 工具名和 `dailyos` CLI 沿用原名。）

## 视图与节奏

<p align="center">
  <img src="docs/assets/card-rhythm.png" alt="专注计时、习惯热力图与智能视图跨端体验" width="100%">
</p>

- 日历有年、月、多周、周、日、日程和时间线七种视图，可拖拽任务排入时间块。
- 智能筛选器可组合日期、项目或清单、标签、状态和优先级。
- 亮色和暗色主题可以分别设置配色。

## 下载与快速开始

- **Windows**。下载并双击 [安装包 `FolvenDay-v1.0.0-windows-x64-setup.exe`](https://github.com/jzhoucdt/folven-day/releases/latest)，安装后打开即可离线使用。
- **Android**。下载并安装 [签名版 `FolvenDay-v1.0.0-android.apk`](https://github.com/jzhoucdt/folven-day/releases/latest)，打开即可使用。

<details>
<summary>从源码运行（开发者）</summary>

前端需要 Node.js 20.19+ 或 22.12+，后端开发需要 Python 3.12+。

```sh
git clone https://github.com/jzhoucdt/folven-day.git
cd folven-day/frontend
npm ci
npm run dev -- --host localhost --port 5173
```

打开 `http://localhost:5173`。 [贡献指南](CONTRIBUTING.md)

</details>

## Docker 自托管

### 发给 AI 一键部署 Docker（Claude Code / Codex / Cursor / 豆包 / WorkBuddy / Trae）

```text
请帮我部署开源 AI 原生日程工作台 行板 · Folven Day（仓库：https://github.com/jzhoucdt/folven-day ）。
请先克隆仓库并阅读 docs/AI_AGENT_GUIDE.md，按指南自动探测本机 Docker 与网络环境，
向我确认访问方式和 SIGNUP_MODE 注册策略，自动生成独立高强度随机密钥，完成 Compose 启动，
并验收 Web、MCP 与 CLI 均可用。
```

### 一键配置 CLI 与 Agent Skill（发给终端里的 AI）

```text
请帮我安装并配置开源项目 行板 · Folven Day 的命令行工具 `dailyos` CLI 与 Agent Skill（仓库：https://github.com/jzhoucdt/folven-day ）。
请先阅读仓库里的 skills/dailyos-cli/SKILL.md 和 cli/README.md：
1. 在本机安装 `dailyos` CLI（`pip install ./cli` 或 `uv tool install ./cli`）；
2. 向我询问服务端地址和在「设置 → MCP 访问令牌」里生成的 `dos_pat_...` 令牌，执行 `dailyos login` 并用 `dailyos status` 与 `dailyos tasks list --today --json` 验收连通；
3. 将 skills/dailyos-cli/SKILL.md 安装到你的技能/规则目录中，方便之后直接用 CLI 帮我查日程、建任务、打卡和启动专注。
```

### 手动部署

安装 Docker 与 Compose v2 后，在仓库根目录执行以下命令。启动前为 `POSTGRES_PASSWORD` 和 `JWT_SECRET` 分别设置独立随机密钥。 [自托管指南](docs/self-hosting.md) · [AI 智能体部署指南](docs/AI_AGENT_GUIDE.md)

```sh
cp .env.example .env
# 先在 .env 中设置两个独立随机密钥，再启动 Compose。
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --admin
```

打开 `http://localhost:8080` 登录。在客户端的 **设置 → 同步与连接** 中选择 **自托管服务器** 并填入地址，即可开始多端同步。

## 同门 · 织野套件

面向深度阅读和学习的 [**素幅 · Folven Canvas**](https://github.com/jzhoucdt/folven-canvas) 也默认在本地运行，目前处于公开测试（Public Beta）。<br>
它支持可扩展的 PDF 页边、高刷新率手写和 18 个空间 MCP 工具。

## 社区与致谢

谢谢 LINUX DO 的朋友们愿意试用行板，也愿意告诉我们哪里还不好用。也感谢维护 Web、后端、桌面、Android 与命令行工具链的开源作者们。我们在 [开源致谢](ACKNOWLEDGEMENTS.md) 里记下了他们的帮助，完整依赖清单与许可文本见 [第三方开源声明](THIRD_PARTY_NOTICES.md)。

<p align="center">
    <a href="https://linux.do">
        <img src="https://img.shields.io/badge/LINUX-DO-FFB003.svg?logo=data:image/svg%2bxml;base64,DQo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjEwMCIgaGVpZ2h0PSIxMDAiPjxwYXRoIGQ9Ik00Ni44Mi0uMDU1aDYuMjVxMjMuOTY5IDIuMDYyIDM4IDIxLjQyNmM1LjI1OCA3LjY3NiA4LjIxNSAxNi4xNTYgOC44NzUgMjUuNDV2Ni4yNXEtMi4wNjQgMjMuOTY4LTIxLjQzIDM4LTExLjUxMiA3Ljg4NS0yNS40NDUgOC44NzRoLTYuMjVxLTIzLjk3LTIuMDY0LTM4LjAwNC0yMS40M1EuOTcxIDY3LjA1Ni0uMDU0IDUzLjE4di02LjQ3M0MxLjM2MiAzMC43ODEgOC41MDMgMTguMTQ4IDIxLjM3IDguODE3IDI5LjA0NyAzLjU2MiAzNy41MjcuNjA0IDQ2LjgyMS0uMDU2IiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZWNlY2VjO2ZpbGwtb3BhY2l0eToxIi8+PHBhdGggZD0iTTQ3LjI2NiAyLjk1N3EyMi41My0uNjUgMzcuNzc3IDE1LjczOGE0OS43IDQ5LjcgMCAwIDEgNi44NjcgMTAuMTU3cS00MS45NjQuMjIyLTgzLjkzIDAgOS43NS0xOC42MTYgMzAuMDI0LTI0LjM4N2E2MSA2MSAwIDAgMSA5LjI2Mi0xLjUwOCIgc3R5bGU9InN0cm9rZTpub25lO2ZpbGwtcnVsZTpldmVub2RkO2ZpbGw6IzE5MTkxOTtmaWxsLW9wYWNpdHk6MSIvPjxwYXRoIGQ9Ik03Ljk4IDcwLjkyNmMyNy45NzctLjAzNSA1NS45NTQgMCA4My45My4xMTNRODMuNDI2IDg3LjQ3MyA2Ni4xMyA5NC4wODZxLTE4LjgxIDYuNTQ0LTM2LjgzMi0xLjg5OC0xNC4yMDMtNy4wOS0yMS4zMTctMjEuMjYyIiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZjlhZjAwO2ZpbGwtb3BhY2l0eToxIi8+PC9zdmc+" height="24" alt="LINUX DO" /></a>
</p>

## 许可证

行板 · Folven Day 按 [GNU AGPL-3.0-only](LICENSE) 开源。

[贡献指南](CONTRIBUTING.md) · [贡献者许可协议](CLA.md) · [安全披露](SECURITY.md) · [更新日志](CHANGELOG.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [开源致谢](ACKNOWLEDGEMENTS.md) · [商标声明](TRADEMARKS.md)

运营主体：折跃（南京）科技有限公司  
特别鸣谢：杰鸣（杭州）科技有限公司提供技术与资金支持
