# 行板 · Folven Day · v1.0.0

**0 登录 · 0 部署 · 下载双击即用（本地优先）**

打开应用即可在本机离线安排日程。需要同步或接入 **42 个原生 `daily_*` MCP 工具**时，可选择**自托管或 Folven Cloud**。

[English](README.md) | **简体中文**

[![License AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE) [![Release](https://img.shields.io/github/v/release/jzhoucdt/DailyOS)](https://github.com/jzhoucdt/DailyOS/releases)

## 理念与功能

- **从第一天就本地优先。** 打开应用即可创建第一条任务，无需注册账号或部署服务。
- **经校准的矿物色日历。** 支持年、月、多周、周、日、日程和时间线视图，可拖拽任务安排时间块。
- **任务、专注、习惯与筛选器。** 用清单、标签、优先级和子任务整理待办，用番茄钟或正计时记录专注，随手打卡。按日期、优先级、状态、清单和标签组合筛选。
- **三种同步模式。** 可将数据保留在本机，也可接入自托管服务或登录 Folven Cloud 跨设备同步。
- **面向 AI 智能体的 MCP。** 兼容的 Claude、Cursor、Codex 和 ChatGPT 客户端可接入 42 个原生 `daily_*` 工具。
- **向后兼容。** 分阶段演进 API、本地 IndexedDB 迁移前自动快照备份、旧客户端契约回归测试，并为桌面更新内置 `min_server_version` 防断连门槛。 [兼容性契约](AGENTS.md)

## 界面展示

| 日历 · 亮色 | 日历 · 暗色 |
| --- | --- |
| ![亮色日历](docs/screenshots/calendar-light.png) | ![暗色日历](docs/screenshots/calendar-dark.png) |

![欢迎页中的本地使用入口](docs/screenshots/today-local.png)

## 下载与快速开始

在 [GitHub Releases](https://github.com/jzhoucdt/DailyOS/releases) 下载最新版本：

- **Windows 桌面端。** 双击单个 NSIS `.exe` 安装包（`FolvenDay-v1.0.0-windows-x64-setup.exe`）。采用 `currentUser` 按当前用户安装，升级无需 UAC 弹窗；更新器在后台静默预下载，就绪后支持一键重启更新，并通过 `min_server_version` 保护自托管用户的同步。
- **Android。** 安装单个签名发布包（`FolvenDay-v1.0.0-android.apk`），打开应用即可直接进入本地模式。
- **可选自托管。** 使用 Docker Compose 部署到自己管理的设备，数据库和上传文件完全归你掌控，不强制绑定云服务。 [Compose 配置](docker-compose.yml)

### 本地开发

安装 Node.js 20.19+（20.x）或 22.12+。克隆仓库，启动 Vite 即可开发本地 Web 工作区。

```sh
git clone https://github.com/jzhoucdt/DailyOS.git
cd DailyOS/frontend
npm ci
npm run dev -- --host localhost --port 5173 --strictPort
```

打开 `http://localhost:5173`。后端开发与测试需要 Python 3.12+。 [贡献指南](CONTRIBUTING.md)

## AI 智能体与 MCP

服务端通过经过身份验证的 Streamable HTTP 端点 `/mcp/` 提供 42 个原生 `daily_*` 工具，覆盖任务、日历、清单、视图偏好、专注和习惯。使用支持 MCP 的 Claude、Cursor、Codex 或 ChatGPT 客户端连接，通过 OAuth 2.1 或客户端支持的个人访问令牌认证。ChatGPT 等云端连接器需要公网可达的 HTTPS 地址。 [MCP 接入](docs/mcp-setup.md) · [AI 智能体指南](docs/AI_AGENT_GUIDE.md)

## 自托管与升级保护

在仓库根目录将 `.env.example` 复制为 `.env`，为 `POSTGRES_PASSWORD` 和 `JWT_SECRET` 分别生成独立的随机密钥。启动服务后创建第一个管理员账号。

```sh
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --admin
```

打开 `http://localhost:8080` 登录。在应用设置中选择自托管并填写服务端地址，即可配置同步。 [自托管指南](docs/self-hosting.md)

当 `latest.json` 声明 `min_server_version` 时，Windows 更新器在重启更新前会自动核对已连接的自托管服务端版本（`/api/v1/health`、`/api/v1/healthz` 或 `/api/v1/auth/config`）。若服务端版本低于门槛，更新器将阻止自动重启并提示先升级服务端，避免同步中断。

## 社区致谢

感谢 LINUX DO 社区的试用与反馈。

<p align="center">
    <a href="https://linux.do" alt="LINUX DO">
        <img src="https://img.shields.io/badge/LINUX-DO-FFB003.svg?logo=data:image/svg%2bxml;base64,DQo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjEwMCIgaGVpZ2h0PSIxMDAiPjxwYXRoIGQ9Ik00Ni44Mi0uMDU1aDYuMjVxMjMuOTY5IDIuMDYyIDM4IDIxLjQyNmM1LjI1OCA3LjY3NiA4LjIxNSAxNi4xNTYgOC44NzUgMjUuNDV2Ni4yNXEtMi4wNjQgMjMuOTY4LTIxLjQzIDM4LTExLjUxMiA3Ljg4NS0yNS40NDUgOC44NzRoLTYuMjVxLTIzLjk3LTIuMDY0LTM4LjAwNC0yMS40M1EuOTcxIDY3LjA1Ni0uMDU0IDUzLjE4di02LjQ3M0MxLjM2MiAzMC43ODEgOC41MDMgMTguMTQ4IDIxLjM3IDguODE3IDI5LjA0NyAzLjU2MiAzNy41MjcuNjA0IDQ2LjgyMS0uMDU2IiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZWNlY2VjO2ZpbGwtb3BhY2l0eToxIi8+PHBhdGggZD0iTTQ3LjI2NiAyLjk1N3EyMi41My0uNjUgMzcuNzc3IDE1LjczOGE0OS43IDQ5LjcgMCAwIDEgNi44NjcgMTAuMTU3cS00MS45NjQuMjIyLTgzLjkzIDAgOS43NS0xOC42MTYgMzAuMDI0LTI0LjM4N2E2MSA2MSAwIDAgMSA5LjI2Mi0xLjUwOCIgc3R5bGU9InN0cm9rZTpub25lO2ZpbGwtcnVsZTpldmVub2RkO2ZpbGw6IzE5MTkxOTtmaWxsLW9wYWNpdHk6MSIvPjxwYXRoIGQ9Ik03Ljk4IDcwLjkyNmMyNy45NzctLjAzNSA1NS45NTQgMCA4My45My4xMTNRODMuNDI2IDg3LjQ3MyA2Ni4xMyA5NC4wODZxLTE4LjgxIDYuNTQ0LTM2LjgzMi0xLjg5OC0xNC4yMDMtNy4wOS0yMS4zMTctMjEuMjYyIiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZjlhZjAwO2ZpbGwtb3BhY2l0eToxIi8+PC9zdmc+" /></a>
</p>

## 许可证

行板 · Folven Day 按 [GNU AGPL-3.0](LICENSE) 开源。

[项目仓库](https://github.com/jzhoucdt/DailyOS) · [参与贡献](CONTRIBUTING.md) · [安全披露](SECURITY.md) · [更新日志](CHANGELOG.md) · [第三方开源声明](THIRD_PARTY_NOTICES.md)
