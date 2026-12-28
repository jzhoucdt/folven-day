# Folven Day

<p align="center">
  <img src="docs/assets/en/hero-banner.png" alt="Folven Day" width="100%">
</p>

<p align="center">
  <strong>A local-first workspace for your calendar, tasks, focus, and habits, ready from a double-click. No account or server required.</strong><br>
  Your data stays on your device by default, and you can export it anytime.<br>
  Connect MCP to let Claude, Cursor, or ChatGPT schedule your week, move tasks, and start your timer.
</p>

<p align="center">
  <a href="https://github.com/jzhoucdt/folven-day/stargazers"><img src="https://img.shields.io/github/stars/jzhoucdt/folven-day?style=flat-square&amp;logo=github&amp;color=18181B" alt="GitHub stars"></a>
  <a href="https://github.com/jzhoucdt/folven-day/releases/latest"><img src="https://img.shields.io/github/v/release/jzhoucdt/folven-day?style=flat-square&amp;color=18181B" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-3F3F46?style=flat-square" alt="AGPL-3.0-only license"></a>
  <a href="#native-mcp-tools"><img src="https://img.shields.io/badge/MCP-42%20tools-48665D?style=flat-square" alt="42 native MCP tools"></a>
  <a href="#download-and-quick-start"><img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Android%20%7C%20Web-3F3F46?style=flat-square" alt="Windows, Android, and Web"></a>
</p>

<p align="center">
  <strong><a href="#download-and-quick-start">Download</a></strong> · <a href="#visual-showcase">Showcase</a> · <a href="#local-first-and-sync">Sync</a> · <a href="#native-mcp-tools">MCP</a> · <a href="#self-host-with-docker">Self-Hosting</a> · <a href="https://github.com/jzhoucdt/folven-canvas">Sister app: Canvas</a> · <a href="./README_CN.md">简体中文</a>
</p>

> **v1.0.0 GA** is ready as a daily driver. Download the Windows installer or signed Android APK from [GitHub Releases](https://github.com/jzhoucdt/folven-day/releases/latest) — install and start offline with zero login.

## Visual Showcase

<p align="center">
  <img src="docs/assets/en/showcase-light-dark.png" alt="Folven Day week calendar in Light Ceramic and Graphite Dark" width="100%"><br>
  <sub>The week calendar in Light Ceramic and Graphite Dark. The desktop gallery below follows your GitHub theme.</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-calendar-week-dark.png">
        <img src="docs/assets/en/screenshot-calendar-week-light.png" alt="Folven Day week calendar" width="100%">
      </picture>
      <br>
      <sub><b>Week calendar</b></sub>
    </td>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-tasks-dark.png">
        <img src="docs/assets/en/screenshot-tasks-light.png" alt="Tasks" width="100%">
      </picture>
      <br>
      <sub><b>Tasks</b></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-habits-dark.png">
        <img src="docs/assets/en/screenshot-habits-light.png" alt="Habits" width="100%">
      </picture>
      <br>
      <sub><b>Habits</b></sub>
    </td>
    <td width="50%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/screenshot-focus-dark.png">
        <img src="docs/assets/en/screenshot-focus-light.png" alt="Focus" width="100%">
      </picture>
      <br>
      <sub><b>Focus</b></sub>
    </td>
  </tr>
</table>

### Mobile Workspace

<table>
  <tr>
    <td width="25%" align="center"><a href="docs/assets/en/screenshot-mobile-tasks-light.png"><img src="docs/assets/en/screenshot-mobile-tasks-light.png" alt="Mobile tasks" width="100%"></a><br><sub><b>Tasks</b></sub></td>
    <td width="25%" align="center"><a href="docs/assets/en/screenshot-mobile-calendar-light.png"><img src="docs/assets/en/screenshot-mobile-calendar-light.png" alt="Mobile calendar" width="100%"></a><br><sub><b>Calendar</b></sub></td>
    <td width="25%" align="center"><a href="docs/assets/en/screenshot-mobile-focus-light.png"><img src="docs/assets/en/screenshot-mobile-focus-light.png" alt="Mobile focus timer" width="100%"></a><br><sub><b>Focus</b></sub></td>
    <td width="25%" align="center"><a href="docs/assets/en/screenshot-mobile-habits-light.png"><img src="docs/assets/en/screenshot-mobile-habits-light.png" alt="Mobile habit check-ins" width="100%"></a><br><sub><b>Habits</b></sub></td>
  </tr>
</table>

<details>
<summary>More desktop screenshots (Month · Filters · Stats · Appearance)</summary>

- Month calendar ([Light](docs/assets/en/screenshot-calendar-month-light.png) · [Dark](docs/assets/en/screenshot-calendar-month-dark.png))
- Filters ([Light](docs/assets/en/screenshot-filters-light.png) · [Dark](docs/assets/en/screenshot-filters-dark.png))
- Stats ([Light](docs/assets/en/screenshot-stats-light.png) · [Dark](docs/assets/en/screenshot-stats-dark.png))
- Appearance settings ([Light](docs/assets/en/screenshot-settings-appearance-light.png) · [Dark](docs/assets/en/screenshot-settings-appearance-dark.png))

</details>

## Why We Built Folven Day

We built Folven Day because planning your own day should work without creating an account or relying on someone else’s cloud. You can start on your own device and decide later if you want to sync. We added native MCP so an AI assistant can do something concrete, like clearing your Thursday afternoon for deep work. With v1.0.0, Folven Day is ready to use every day.

## Local-First and Sync

<p align="center">
  <img src="docs/assets/en/card-architecture.png" alt="Local-first architecture with offline, self-hosted Docker, and Folven Cloud modes" width="100%">
</p>

**How to choose**

- In **Local Offline** mode, double-click to use calendar, tasks, focus, and habits with data stored on your device and JSON or CSV export anytime. Multi-device cloud sync and MCP are not included; switch to a self-hosted backend (on your machine or a server) or Folven Cloud whenever you need them.
- To **self-host with Docker**, set two independent random secrets in `.env` and run `docker compose up` on your server. You control your data, sync, and MCP endpoint.
- With **Folven Cloud**, sync across Windows, Android, and Web without running a server.

## Native MCP Tools

<p align="center">
  <img src="docs/assets/en/card-mcp.png" alt="An MCP agent checking the calendar, updating tasks, starting focus, and checking in on a habit" width="100%">
</p>

MCP runs through the backend `/mcp/` endpoint and is not available in pure local-offline mode; enable it by running the self-hosted backend (locally or on a server) or connecting to Folven Cloud.

> Block Thursday afternoon for deep work and move the poster task to Saturday.

Once connected with OAuth 2.1 or a personal access token, your assistant finds open slots, moves tasks, starts your focus timer, and checks off habits. It doesn't suggest — it acts.

| Module | Capabilities | Tools |
| --- | --- | ---: |
| `tasks` | Tasks, batch operations, subtasks and comments | 16 |
| `calendar` | Week view and schedule analysis | 2 |
| `focus` | Focus sessions and statistics | 5 |
| `habits` | Habits, check-ins and statistics | 7 |
| `projects` | Projects and tags | 7 |
| `views` | Today, overdue tasks, execution summary and view preferences | 5 |
| **Total** | | **42** |

Add `?modules=tasks,calendar` to the MCP URL to show a client only the tasks and calendar tools. [Full MCP tool list and client setup](docs/mcp-setup.md)

(`daily_*` tool names and the `dailyos` CLI keep their original names for client compatibility.)

## Views and Rhythm

<p align="center">
  <img src="docs/assets/en/card-rhythm.png" alt="Focus timer, habit heatmap, and smart views across desktop and mobile" width="100%">
</p>

- Switch between year, month, multi-week, week, day, agenda, and timeline views. Drag a task onto the calendar to block out time for it.
- Build smart filters by combining date, project or list, tag, status, and priority.
- Customize your light and dark palettes independently.

## Download and Quick Start

- On **Windows**, double-click the installer and start in local offline mode. [`FolvenDay-v1.0.0-windows-x64-setup.exe`](https://github.com/jzhoucdt/folven-day/releases/latest)
- On **Android**, install and open the signed APK to start in your workspace. [`FolvenDay-v1.0.0-android.apk`](https://github.com/jzhoucdt/folven-day/releases/latest)

<details>
<summary>Run from source (developers)</summary>

Local web development requires Node.js 20.19+ or 22.12+. Backend development requires Python 3.12+.

```sh
git clone https://github.com/jzhoucdt/folven-day.git
cd folven-day/frontend
npm ci
npm run dev -- --host localhost --port 5173
```

Open `http://localhost:5173`. [Contributing guide](CONTRIBUTING.md)

</details>

## Self-Host with Docker

### 1-Click AI Deployment Prompt (Claude Code / Codex / Cursor / Doubao / WorkBuddy / Trae)

```text
Please deploy Folven Day (https://github.com/jzhoucdt/folven-day) for me.
Clone the repo, read docs/AI_AGENT_GUIDE.md first, auto-detect my Docker and network setup,
confirm my preferred access mode and SIGNUP_MODE policy, generate strong random secrets,
start the Compose stack, and verify Web, MCP, and CLI access.
```

### 1-Click CLI & Agent Skill Setup (Paste into your coding agent)

```text
Please install and configure the official `dailyos` CLI and Agent Skill for Folven Day (https://github.com/jzhoucdt/folven-day).
Read skills/dailyos-cli/SKILL.md and cli/README.md first:
1. Install the `dailyos` CLI locally (`pip install ./cli` or `uv tool install ./cli`);
2. Ask me for my server URL and `dos_pat_...` token (from Settings -> MCP access tokens), run `dailyos login`, and verify with `dailyos status` and `dailyos tasks list --today --json`;
3. Install skills/dailyos-cli/SKILL.md into your skills/rules directory so you can manage my tasks, calendar, habits, and focus sessions directly via CLI.
```

### Manual Setup

Install Docker with Compose v2. Run these commands from the repository root and use a different random secret for each of `POSTGRES_PASSWORD` and `JWT_SECRET`. [Self-hosting guide](docs/self-hosting.md) · [AI agent deployment guide](docs/AI_AGENT_GUIDE.md)

```sh
cp .env.example .env
# Set the two independent secrets in .env before starting Compose.
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --admin
```

Open `http://localhost:8080` to sign in. In any desktop or mobile client, select **Self-Hosted Server** under **Settings → Sync & Connections** to sync across devices.

## Also from Folven

Canvas brings the same local-first approach to deep reading and study, with expandable PDF margins, high-refresh handwriting, and 18 spatial MCP tools.<br>
Try the public beta of [**Folven Canvas**](https://github.com/jzhoucdt/folven-canvas).

## Community and Acknowledgements

Thank you to the LINUX DO community for trying Folven Day and taking the time to tell us how it fits into your day. And thank you to the open-source maintainers whose work across web, backend, desktop, Android, and CLI tooling makes this project possible — see [Acknowledgements](ACKNOWLEDGEMENTS.md) for how they helped and [Third-party notices](THIRD_PARTY_NOTICES.md) for the full list and license texts.

<p align="center">
    <a href="https://linux.do">
        <img src="https://img.shields.io/badge/LINUX-DO-FFB003.svg?logo=data:image/svg%2bxml;base64,DQo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgd2lkdGg9IjEwMCIgaGVpZ2h0PSIxMDAiPjxwYXRoIGQ9Ik00Ni44Mi0uMDU1aDYuMjVxMjMuOTY5IDIuMDYyIDM4IDIxLjQyNmM1LjI1OCA3LjY3NiA4LjIxNSAxNi4xNTYgOC44NzUgMjUuNDV2Ni4yNXEtMi4wNjQgMjMuOTY4LTIxLjQzIDM4LTExLjUxMiA3Ljg4NS0yNS40NDUgOC44NzRoLTYuMjVxLTIzLjk3LTIuMDY0LTM4LjAwNC0yMS40M1EuOTcxIDY3LjA1Ni0uMDU0IDUzLjE4di02LjQ3M0MxLjM2MiAzMC43ODEgOC41MDMgMTguMTQ4IDIxLjM3IDguODE3IDI5LjA0NyAzLjU2MiAzNy41MjcuNjA0IDQ2LjgyMS0uMDU2IiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZWNlY2VjO2ZpbGwtb3BhY2l0eToxIi8+PHBhdGggZD0iTTQ3LjI2NiAyLjk1N3EyMi41My0uNjUgMzcuNzc3IDE1LjczOGE0OS43IDQ5LjcgMCAwIDEgNi44NjcgMTAuMTU3cS00MS45NjQuMjIyLTgzLjkzIDAgOS43NS0xOC42MTYgMzAuMDI0LTI0LjM4N2E2MSA2MSAwIDAgMSA5LjI2Mi0xLjUwOCIgc3R5bGU9InN0cm9rZTpub25lO2ZpbGwtcnVsZTpldmVub2RkO2ZpbGw6IzE5MTkxOTtmaWxsLW9wYWNpdHk6MSIvPjxwYXRoIGQ9Ik03Ljk4IDcwLjkyNmMyNy45NzctLjAzNSA1NS45NTQgMCA4My45My4xMTNRODMuNDI2IDg3LjQ3MyA2Ni4xMyA5NC4wODZxLTE4LjgxIDYuNTQ0LTM2LjgzMi0xLjg5OC0xNC4yMDMtNy4wOS0yMS4zMTctMjEuMjYyIiBzdHlsZT0ic3Ryb2tlOm5vbmU7ZmlsbC1ydWxlOmV2ZW5vZGQ7ZmlsbDojZjlhZjAwO2ZpbGwtb3BhY2l0eToxIi8+PC9zdmc+" height="24" alt="LINUX DO" /></a>
</p>

## License

Folven Day is open source under [GNU AGPL-3.0-only](LICENSE).

[Contributing](CONTRIBUTING.md) · [CLA](CLA.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Acknowledgements](ACKNOWLEDGEMENTS.md) · [Trademarks](TRADEMARKS.md)

Project operator: 折跃（南京）科技有限公司 (Zheyue (Nanjing) Technology Co., Ltd.)  
Special thanks: 杰鸣（杭州）科技有限公司 for technical and financial support.
