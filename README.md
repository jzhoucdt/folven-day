<p align="center">
  <img src="docs/assets/en/hero-banner.png" alt="Folven Day" width="100%">
</p>

<p align="center">
  <strong>Your calendar, tasks, focus, and habits in one local-first workspace.</strong><br>
  Start offline without an account. Sync across devices when you’re ready.
</p>

<p align="center">
  <a href="https://github.com/jzhoucdt/folven-day/stargazers"><img src="https://img.shields.io/github/stars/jzhoucdt/folven-day?style=flat-square&amp;logo=github&amp;color=18181B" alt="GitHub stars"></a>
  <a href="https://github.com/jzhoucdt/folven-day/releases/latest"><img src="https://img.shields.io/github/v/release/jzhoucdt/folven-day?style=flat-square&amp;color=18181B" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-3F3F46?style=flat-square" alt="AGPL-3.0 license"></a>
  <a href="#ai-agents-and-42-native-mcp-tools"><img src="https://img.shields.io/badge/MCP-42%20tools-48665D?style=flat-square" alt="42 native MCP tools"></a>
  <a href="#download-and-quick-start"><img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Android%20%7C%20Web-545F57?style=flat-square" alt="Windows, Android, and Web"></a>
</p>

<p align="center">
  <strong><a href="#download-and-quick-start">Download</a></strong> · <a href="#visual-showcase">Showcase</a> · <a href="#ai-agents-and-42-native-mcp-tools">MCP Tools</a> · <a href="#optional-self-hosting-and-upgrade-safety">Self-Hosting</a> · <a href="./README_CN.md">简体中文</a>
</p>

## Visual Showcase

<p align="center">
  <img src="docs/assets/en/showcase-light-dark.png" alt="Folven Day in Pure White Ceramic and Obsidian" width="100%"><br>
  <sub>Pure White Ceramic and Obsidian side by side. The gallery below follows your GitHub theme.</sub>
</p>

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

### Mobile Workspace

<p align="center">
  <a href="docs/assets/en/screenshot-mobile-tasks-light.png"><img src="docs/assets/en/screenshot-mobile-tasks-light.png" alt="Mobile tasks" width="24%"></a>
  <a href="docs/assets/en/screenshot-mobile-calendar-light.png"><img src="docs/assets/en/screenshot-mobile-calendar-light.png" alt="Mobile calendar" width="24%"></a>
  <a href="docs/assets/en/screenshot-mobile-focus-light.png"><img src="docs/assets/en/screenshot-mobile-focus-light.png" alt="Mobile focus timer" width="24%"></a>
  <a href="docs/assets/en/screenshot-mobile-habits-light.png"><img src="docs/assets/en/screenshot-mobile-habits-light.png" alt="Mobile habit check-ins" width="24%"></a>
</p>

<details>
<summary>More desktop screenshots (Month · Filters · Stats · Appearance)</summary>

- Month calendar ([Light](docs/assets/en/screenshot-calendar-month-light.png) · [Dark](docs/assets/en/screenshot-calendar-month-dark.png))
- Filters ([Light](docs/assets/en/screenshot-filters-light.png) · [Dark](docs/assets/en/screenshot-filters-dark.png))
- Stats ([Light](docs/assets/en/screenshot-stats-light.png) · [Dark](docs/assets/en/screenshot-stats-dark.png))
- Appearance settings ([Light](docs/assets/en/screenshot-settings-appearance-light.png) · [Dark](docs/assets/en/screenshot-settings-appearance-dark.png))

</details>

## Zero-Login · Local-First · Sync Anywhere

<p align="center">
  <img src="docs/assets/en/card-architecture.png" alt="Local-first architecture with offline, self-hosted Docker, and Folven Cloud modes" width="100%">
</p>

| Highlight | How it works |
| --- | --- |
| **Local Offline** | Open the app and plan offline. The workspace stays on your device and automatically snapshots IndexedDB before data migrations. |
| **Self-Hosted Docker** | Sync across devices using your own server, with your database and uploads under your control. |
| **Folven Cloud** | Sign in to sync in real time across Windows, Android, and Web. |
| **Calibrated mineral calendar** | Drag tasks into time blocks and switch between year, month, multi-week, week, day, agenda, and timeline views. |
| **Backward compatibility** | Staged API changes and legacy-client contract tests protect older clients. The optional `min_server_version` gate protects self-hosted sync during desktop updates. [Compatibility contract](AGENTS.md) |

## Focus × Habits × Views

<p align="center">
  <img src="docs/assets/en/card-rhythm.png" alt="Focus timer, habit heatmap, and smart views across desktop and mobile" width="100%">
</p>

| Feature | What you can do |
| --- | --- |
| **Pomodoro and stopwatch** | Tie focus sessions to tasks and review daily and weekly time totals. |
| **Habit check-ins and streaks** | Track consecutive days and review consistency in the monthly heatmap. |
| **Smart filters and themes** | Combine date, project, tag, status, and priority filters. Set independent palettes for light and dark mode. |

## AI Agents and 42 Native MCP Tools

<p align="center">
  <img src="docs/assets/en/card-mcp.png" alt="An MCP agent checking the calendar, updating tasks, starting focus, and checking in on a habit" width="100%">
</p>

The authenticated Streamable HTTP endpoint at `/mcp/` exposes 42 native `daily_*` tools. Connect Claude, Cursor, Codex or ChatGPT through an MCP-capable client using OAuth 2.1 or a personal access token (PAT) where supported. Cloud-hosted connectors such as ChatGPT need a publicly reachable HTTPS endpoint.

For a PAT, open **Settings → MCP access tokens** in Folven Day. Grant `read` for queries and add `write` for changes. In **Cursor**, add this entry to `mcp.json` and replace the example URL and token with your own.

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

In **Windsurf**, use the same entry in `mcp_config.json` with `serverUrl` in place of `url`. In **Claude Desktop**, add the HTTPS URL as a custom connector and sign in via OAuth.

```mermaid
flowchart LR
  A["AI agent / MCP client"] -->|"Streamable HTTP with OAuth 2.1 or PAT"| B["Folven Day /mcp/"]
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

## Download and Quick Start

Get the Windows installer or Android APK from the latest release. [GitHub Releases](https://github.com/jzhoucdt/folven-day/releases/latest)

- **Windows.** Double-click `FolvenDay-v1.0.0-windows-x64-setup.exe`. The NSIS installer runs in `currentUser` mode, so updates apply without a UAC prompt. Updates download silently in the background and apply with a one-click restart, subject to the self-hosted `min_server_version` gate.
- **Android.** Install the signed `FolvenDay-v1.0.0-android.apk` and open the app to start in local mode.
- **Optional self-hosting.** Run the Docker Compose stack on your own infrastructure. [Compose file](docker-compose.yml)

### Local development

Use Node.js 20.19+ (20.x) or 22.12+ to start the local web workspace.

```sh
git clone https://github.com/jzhoucdt/folven-day.git
cd folven-day/frontend
npm ci
npm run dev -- --host localhost --port 5173 --strictPort
```

Open `http://localhost:5173`. Backend development and tests require Python 3.12+. [Contributing guide](CONTRIBUTING.md)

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
Deploy Folven Day from https://github.com/jzhoucdt/folven-day.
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

Folven Day is open source under [GNU AGPL-3.0](LICENSE).

[Repository](https://github.com/jzhoucdt/folven-day) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
