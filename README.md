# 行板 · Folven Day · v1.0.0

**Zero-Login · Zero-Deployment · Double-Click & Start (Local-First)**

Start planning offline on your device. Connect to optional **Self-Hosting or Folven Cloud** for sync and access to **42 native `daily_*` MCP tools**.

**English** | [简体中文](README_CN.md)

[![License AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE) [![Release](https://img.shields.io/github/v/release/jzhoucdt/DailyOS)](https://github.com/jzhoucdt/DailyOS/releases)

## Core philosophy and highlights

- **Local-first from day one.** Open the app and create your first task without an account or a server.
- **Calibrated Mineral Calendar.** Switch between year, month, multi-week, week, day, agenda and timeline views. Drag and drop to time-block your day.
- **Tasks, focus, habits and filters.** Organize tasks with projects, tags, priorities and subtasks. Track focus with a Pomodoro timer or stopwatch, check in on habits, and combine filters by date, priority, status, project and tag.
- **Three sync modes.** Keep your workspace local, sync against your own server, or sign in to Folven Cloud.
- **MCP for AI agents.** Use 42 native `daily_*` tools with compatible Claude, Cursor, Codex and ChatGPT clients.
- **Backward compatibility.** Staged API evolution, pre-migration safety backups for local IndexedDB upgrades, golden legacy-client regression tests, and a `min_server_version` anti-brick gate for desktop updates. [Compatibility contract](AGENTS.md)

## Visual showcase

| Calendar · Light | Calendar · Dark |
| --- | --- |
| ![Calendar in light mode](docs/screenshots/calendar-light.png) | ![Calendar in dark mode](docs/screenshots/calendar-dark.png) |

![Welcome screen with the local workspace option](docs/screenshots/today-local.png)

## Download and quick start

Download the latest release from [GitHub Releases](https://github.com/jzhoucdt/DailyOS/releases):

- **Windows desktop.** Double-click the single NSIS `.exe` installer (`FolvenDay-v1.0.0-windows-x64-setup.exe`). `currentUser` installation upgrades silently without UAC prompts; updates pre-download in the background and apply in one click on restart, guarded by the self-hosted `min_server_version` gate.
- **Android.** Install the single signed release APK (`FolvenDay-v1.0.0-android.apk`) and open the app straight into local mode.
- **Optional self-hosting.** Run the Docker Compose stack on infrastructure you control, with full ownership of your data and zero forced cloud lock-in. [Compose file](docker-compose.yml)

### Local development

Use Node.js 20.19+ (20.x) or 22.12+. Clone the repository and start Vite for the local web workspace.

```sh
git clone https://github.com/jzhoucdt/DailyOS.git
cd DailyOS/frontend
npm ci
npm run dev -- --host localhost --port 5173 --strictPort
```

Open `http://localhost:5173`. The backend development and test setup requires Python 3.12+. [Contributing guide](CONTRIBUTING.md)

## AI agents and MCP

An authenticated Streamable HTTP endpoint at `/mcp/` exposes 42 native `daily_*` tools for tasks, calendars, projects, view preferences, focus and habits. Connect Claude, Cursor, Codex or ChatGPT through an MCP-capable client using OAuth 2.1 or a personal access token where supported. Cloud-hosted connectors such as ChatGPT need a publicly reachable HTTPS endpoint. [MCP setup](docs/mcp-setup.md) · [AI agent guide](docs/AI_AGENT_GUIDE.md)

## Self-hosting and upgrade safety

From the repository root, copy `.env.example` to `.env` and set `POSTGRES_PASSWORD` and `JWT_SECRET` to two independently generated secrets. Start the stack and create the first administrator.

```sh
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --admin
```

Open `http://localhost:8080` to sign in. To sync from the app, select Self-Hosted in Settings and enter your server URL. [Self-hosting guide](docs/self-hosting.md)

When `latest.json` declares `min_server_version`, the Windows updater checks your connected self-hosted server version (`/api/v1/health`, `/api/v1/healthz`, or `/api/v1/auth/config`) before applying an update. If your server is older than required, automatic restart is blocked with a prompt to upgrade the server first so sync is never disrupted.

## Community

Thanks to the LINUX DO community for trying the app and sharing feedback.

<p align="center">
    <a href="https://linux.do" alt="LINUX DO">
        <img src="https://img.shields.io/badge/LINUX-DO-FFB003.svg?logo=data:image/svg%2bxml;base64,DQo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjEwMCIgaGVpZ2h0PSIxMDAiPjxwYXRoIGQ9Ik00Ni44Mi0uMDU1aDYuMjVxMjMuOTY5IDIuMDYyIDM4IDIxLjQyNmM1LjI1OCA3LjY3NiA4LjIxNSAxNi4xNTYgOC44NzUgMjUuNDV2Ni4yNXEtMi4wNjQgMjMuOTY4LTIxLjQzIDM4LTExLjUxMiA3Ljg4NS0yNS40NDUgOC44NzRoLTYuMjVxLTIzLjk3LTIuMDY0LTM4LjAwNC0yMS40M1EuOTcxIDY3LjA1Ni0uMDU0IDUzLjE4di02LjQ3M0MxLjM2MiAzMC43ODEgOC41MDMgMTguMTQ4IDIxLjM3IDguODE3IDI5LjA0NyAzLjU2MiAzNy41MjcuNjA0IDQ2LjgyMS0uMDU2IiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZWNlY2VjO2ZpbGwtb3BhY2l0eToxIi8+PHBhdGggZD0iTTQ3LjI2NiAyLjk1N3EyMi41My0uNjUgMzcuNzc3IDE1LjczOGE0OS43IDQ5LjcgMCAwIDEgNi44NjcgMTAuMTU3cS00MS45NjQuMjIyLTgzLjkzIDAgOS43NS0xOC42MTYgMzAuMDI0LTI0LjM4N2E2MSA2MSAwIDAgMSA5LjI2Mi0xLjUwOCIgc3R5bGU9InN0cm9rZTpub25lO2ZpbGwtcnVsZTpldmVub2RkO2ZpbGw6IzE5MTkxOTtmaWxsLW9wYWNpdHk6MSIvPjxwYXRoIGQ9Ik03Ljk4IDcwLjkyNmMyNy45NzctLjAzNSA1NS45NTQgMCA4My45My4xMTNRODMuNDI2IDg3LjQ3MyA2Ni4xMyA5NC4wODZxLTE4LjgxIDYuNTQ0LTM2LjgzMi0xLjg5OC0xNC4yMDMtNy4wOS0yMS4zMTctMjEuMjYyIiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZjlhZjAwO2ZpbGwtb3BhY2l0eToxIi8+PC9zdmc+" /></a>
</p>

## License

行板 · Folven Day is open source under [GNU AGPL-3.0](LICENSE).

[Repository](https://github.com/jzhoucdt/DailyOS) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
