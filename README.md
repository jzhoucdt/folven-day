<p align="center">
  <img src="docs/assets/en/hero-banner.png" alt="Folven Day" width="100%">
</p>

<p align="center">
  <b>Zero-Login · Zero-Deployment · Local-first planner for calendar, tasks, focus &amp; habits — built AI-native with 42 MCP tools (Windows / Android / Web)</b>
</p>

<p align="center">
  <a href="https://github.com/jzhoucdt/DailyOS/stargazers"><img src="https://img.shields.io/github/stars/jzhoucdt/DailyOS?style=flat-square&logo=github&color=18181B" alt="GitHub Stars"></a>
  <a href="https://github.com/jzhoucdt/DailyOS/releases/latest"><img src="https://img.shields.io/github/v/release/jzhoucdt/DailyOS?style=flat-square&color=18181B" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2E3440?style=flat-square" alt="License AGPL-3.0"></a>
  <a href="#download-and-quick-start"><img src="https://img.shields.io/badge/Local--First-0--Login-788DAB?style=flat-square" alt="Local-First, Zero-Login"></a>
  <a href="#ai-agents-and-mcp"><img src="https://img.shields.io/badge/MCP-42%20tools-6E9D9B?style=flat-square" alt="42 MCP tools"></a>
  <a href="#download-and-quick-start"><img src="https://img.shields.io/badge/Windows%20%7C%20Android%20%7C%20Web-ready-809987?style=flat-square" alt="Windows, Android and Web"></a>
</p>

<p align="center">
  <strong><a href="#download-and-quick-start">Download</a></strong> · <a href="#visual-showcase">Showcase</a> · <a href="#ai-agents-and-mcp">42 MCP Tools</a> · <a href="#optional-self-hosting-and-upgrade-safety">Self-Hosting</a> · <a href="./README_CN.md">简体中文</a>
</p>

## Visual Showcase

Images follow your GitHub light or dark theme.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-calendar-week-dark.png">
        <img src="docs/assets/en/screenshot-calendar-week-light.png" alt="Folven Day week calendar" width="100%">
      </picture>
      <sub><b>Week calendar</b></sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-tasks-dark.png">
        <img src="docs/assets/en/screenshot-tasks-light.png" alt="Tasks" width="100%">
      </picture>
      <sub><b>Tasks</b></sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-habits-dark.png">
        <img src="docs/assets/en/screenshot-habits-light.png" alt="Habits" width="100%">
      </picture>
      <sub><b>Habits</b></sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-focus-dark.png">
        <img src="docs/assets/en/screenshot-focus-light.png" alt="Focus" width="100%">
      </picture>
      <sub><b>Focus</b></sub>
    </td>
  </tr>
</table>

<details>
<summary>More screenshots</summary>

**Mobile**

<p align="center">
  <a href="docs/assets/en/screenshot-mobile-tasks-light.png"><img src="docs/assets/en/screenshot-mobile-tasks-light.png" alt="Mobile tasks" width="24%"></a>
  <a href="docs/assets/en/screenshot-mobile-calendar-light.png"><img src="docs/assets/en/screenshot-mobile-calendar-light.png" alt="Mobile calendar" width="24%"></a>
  <a href="docs/assets/en/screenshot-mobile-focus-light.png"><img src="docs/assets/en/screenshot-mobile-focus-light.png" alt="Mobile focus timer" width="24%"></a>
  <a href="docs/assets/en/screenshot-mobile-habits-light.png"><img src="docs/assets/en/screenshot-mobile-habits-light.png" alt="Mobile habit check-ins" width="24%"></a>
</p>

- Month calendar ([Light](docs/assets/en/screenshot-calendar-month-light.png) · [Dark](docs/assets/en/screenshot-calendar-month-dark.png))
- Filters ([Light](docs/assets/en/screenshot-filters-light.png) · [Dark](docs/assets/en/screenshot-filters-dark.png))
- Stats ([Light](docs/assets/en/screenshot-stats-light.png) · [Dark](docs/assets/en/screenshot-stats-dark.png))
- Appearance settings ([Light](docs/assets/en/screenshot-settings-appearance-light.png) · [Dark](docs/assets/en/screenshot-settings-appearance-dark.png))
- [Light Ceramic vs Obsidian Dark](docs/assets/en/showcase-light-dark.png)

</details>

## Core philosophy and highlights

| Highlight | What you can do |
| --- | --- |
| **Local-first, zero-login** | Open the app and create your first task offline on your device, without creating an account or deploying a server. |
| **Calibrated Mineral Calendar** | Switch between year, month, multi-week, week, day, agenda and timeline views. Drag and drop to time-block your day. |
| **Tasks, focus, habits and filters** | Organize tasks with projects, tags, priorities and subtasks. Track focus with a Pomodoro timer or stopwatch, check in on habits, and combine filters by date, priority, status, project and tag. |
| **Three sync modes** | Keep your workspace local, sync against your own server, or sign in to Folven Cloud for cross-device sync. |
| **42 native MCP tools** | Connect compatible Claude, Cursor, Codex and ChatGPT clients to `daily_*` tools through your self-hosted server or Folven Cloud. |
| **Backward compatibility** | Staged API evolution, pre-migration safety backups for local IndexedDB upgrades, golden legacy-client regression tests, and a `min_server_version` update gate for self-hosted users. [Compatibility contract](AGENTS.md) |

## Download and Quick Start

Download the latest release. [GitHub Releases](https://github.com/jzhoucdt/DailyOS/releases)

- **Windows desktop.** Double-click the single NSIS `.exe` installer (`FolvenDay-v1.0.0-windows-x64-setup.exe`). The `currentUser` install mode lets upgrades run without a UAC prompt. Updates pre-download silently in the background and apply with a one-click restart, subject to the self-hosted `min_server_version` gate.
- **Android.** Install the single signed release APK (`FolvenDay-v1.0.0-android.apk`) and open the app straight into local mode.
- **Optional self-hosting.** Run the Docker Compose stack on infrastructure you control. Keep ownership of your database and uploads without a cloud account. [Compose file](docker-compose.yml)

### Local development

Use Node.js 20.19+ (20.x) or 22.12+. Clone the repository and start Vite for the local web workspace.

```sh
git clone https://github.com/jzhoucdt/DailyOS.git
cd DailyOS/frontend
npm ci
npm run dev -- --host localhost --port 5173 --strictPort
```

Open `http://localhost:5173`. The backend development and test setup requires Python 3.12+. [Contributing guide](CONTRIBUTING.md)

## AI Agents and MCP

The authenticated Streamable HTTP endpoint at `/mcp/` exposes 42 native `daily_*` tools. Connect Claude, Cursor, Codex or ChatGPT through an MCP-capable client using OAuth 2.1 or a personal access token (PAT) where supported. Cloud-hosted connectors such as ChatGPT need a publicly reachable HTTPS endpoint.

In **Cursor**, add this entry to `mcp.json` and use your server's URL. Create a PAT in **Settings → MCP access tokens**, grant `read` for queries, and add `write` to allow changes. Replace `YOUR_DAILYOS_PAT` in your local configuration.

```json
{
  "mcpServers": {
    "dailyos": {
      "url": "https://dailyos.example.com/mcp/",
      "headers": { "Authorization": "Bearer YOUR_DAILYOS_PAT" }
    }
  }
}
```

In **Windsurf**, use the same entry in `mcp_config.json` with `serverUrl` in place of `url`. In **Claude Desktop**, add the HTTPS URL as a custom connector and sign in via OAuth.

```mermaid
flowchart LR
  A["AI agent / MCP client"] -->|"Streamable HTTP with OAuth 2.1 or PAT"| B["行板 · Folven Day /mcp/"]
  B --> C["Sync API"]
  C --> P[("PostgreSQL")]
  C <--> D["Web"]
  C <--> E["Windows (Tauri)"]
  C <--> F["Android"]
```

| Module | Capabilities | Tools |
| --- | --- | ---: |
| `tasks` | Tasks, batch operations, subtasks and comments | 16 |
| `calendar` | Week view and schedule analysis | 2 |
| `focus` | Focus sessions and statistics | 5 |
| `habits` | Habits, check-ins and statistics | 7 |
| `projects` | Projects and tags | 7 |
| `views` | Today, overdue tasks, execution summary and view preferences | 5 |
| **Total** | | **42** |

Append `?modules=tasks,calendar` or `?toolsets=tasks,calendar` to limit the tools clients can discover and call. Include `views` to use `daily_get_today`. [Full tool list and MCP setup](docs/mcp-setup.md) · [AI agent guide](docs/AI_AGENT_GUIDE.md)

## Optional Self-Hosting and Upgrade Safety

Install Docker with Compose v2. In the repository root, copy `.env.example` to `.env` and set `POSTGRES_PASSWORD` and `JWT_SECRET` to two independently generated secrets before starting the stack. [Self-hosting guide](docs/self-hosting.md)

```sh
cp .env.example .env
# Set the two secrets in .env before starting Compose.
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --admin
```

Set the administrator password when prompted, then open `http://localhost:8080` and sign in. To sync from the app, select **Self-Hosted** in **Settings** and enter your server URL.

When `latest.json` declares `min_server_version`, the Windows updater checks the connected self-hosted server through `/api/v1/health`, `/api/v1/healthz`, or `/api/v1/auth/config` and compares its semantic version against the minimum. If the server is below the minimum, the updater blocks the restart and prompts you to upgrade the server first to keep sync working.

<details>
<summary>One-click deployment prompt for an AI coding agent</summary>

```text
Deploy 行板 · Folven Day from https://github.com/jzhoucdt/DailyOS.
Clone the repository, read docs/AI_AGENT_GUIDE.md, and check my Docker and network setup.
Confirm where I want to access the app from and which SIGNUP_MODE to use. Generate separate
secrets on the deployment host, start the Compose stack, and verify Web, MCP and CLI access.
```

</details>

## Community

Thanks to the LINUX DO community for trying the app and sharing feedback.

<p align="center">
    <a href="https://linux.do" alt="LINUX DO">
        <img src="https://img.shields.io/badge/LINUX-DO-FFB003.svg?logo=data:image/svg%2bxml;base64,DQo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjEwMCIgaGVpZ2h0PSIxMDAiPjxwYXRoIGQ9Ik00Ni44Mi0uMDU1aDYuMjVxMjMuOTY5IDIuMDYyIDM4IDIxLjQyNmM1LjI1OCA3LjY3NiA4LjIxNSAxNi4xNTYgOC44NzUgMjUuNDV2Ni4yNXEtMi4wNjQgMjMuOTY4LTIxLjQzIDM4LTExLjUxMiA3Ljg4NS0yNS40NDUgOC44NzRoLTYuMjVxLTIzLjk3LTIuMDY0LTM4LjAwNC0yMS40M1EuOTcxIDY3LjA1Ni0uMDU0IDUzLjE4di02LjQ3M0MxLjM2MiAzMC43ODEgOC41MDMgMTguMTQ4IDIxLjM3IDguODE3IDI5LjA0NyAzLjU2MiAzNy41MjcuNjA0IDQ2LjgyMS0uMDU2IiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZWNlY2VjO2ZpbGwtb3BhY2l0eToxIi8+PHBhdGggZD0iTTQ3LjI2NiAyLjk1N3EyMi41My0uNjUgMzcuNzc3IDE1LjczOGE0OS43IDQ5LjcgMCAwIDEgNi44NjcgMTAuMTU3cS00MS45NjQuMjIyLTgzLjkzIDAgOS43NS0xOC42MTYgMzAuMDI0LTI0LjM4N2E2MSA2MSAwIDAgMSA5LjI2Mi0xLjUwOCIgc3R5bGU9InN0cm9rZTpub25lO2ZpbGwtcnVsZTpldmVub2RkO2ZpbGw6IzE5MTkxOTtmaWxsLW9wYWNpdHk6MSIvPjxwYXRoIGQ9Ik03Ljk4IDcwLjkyNmMyNy45NzctLjAzNSA1NS45NTQgMCA4My45My4xMTNRODMuNDI2IDg3LjQ3MyA2Ni4xMyA5NC4wODZxLTE4LjgxIDYuNTQ0LTM2LjgzMi0xLjg5OC0xNC4yMDMtNy4wOS0yMS4zMTctMjEuMjYyIiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZjlhZjAwO2ZpbGwtb3BhY2l0eToxIi8+PC9zdmc+" /></a>
</p>

## License

行板 · Folven Day is open source under [GNU AGPL-3.0](LICENSE).

[Repository](https://github.com/jzhoucdt/DailyOS) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
