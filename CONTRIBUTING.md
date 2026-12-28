# Contributing to DailyOS

## Development setup

Use Python 3.12 or later and Node 20.19+ (20.x) or 22.12+. From the repository root, set up the backend and run its tests in a virtual environment.

```sh
cd backend
python -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[dev]'
python -m pytest
```

On PowerShell, activate with `.\.venv\Scripts\Activate.ps1`. In another terminal, run the frontend checks from the repository root.

```sh
cd frontend
npm ci
npm run lint
npm test
npm run build
```

Use the Compose stack for integrated testing and the demo seed for sample workspace data. [Self-hosting and demo setup](docs/self-hosting.md)

## Backward-Compatibility Contract (v1.0+)

1. **Expand → Migrate → Contract.** Do not delete or rename active API fields, JSON keys, or database columns in a single release. Extend first with backward-compatible defaults, migrate callers and data across versions, and remove deprecated fields only after the deprecation cycle completes and older dependencies have migrated.
2. **Capability Negotiation & Graceful Degradation.** Clients declare supported optional capabilities or feature flags, and the server enables new behavior only after negotiation succeeds. When older clients omit new flags or fields, the server must fall back to compatible defaults and existing flows; missing fields or flags must never cause 4xx/5xx errors or interrupt workflows.
3. **Versioned Local Migrations & Pre-Migration Backups.** Every IndexedDB / Dexie schema upgrade must use an explicitly incremented version. Before transforming local data, write a pre-migration snapshot to `dailyos-safety-backups` and verify it is persisted. If the backup fails, abort the migration and preserve the original data.
4. **Self-Hosted Update Compatibility Gate.** The desktop release manifest `latest.json` supports an optional `min_server_version` field. When `syncMode === 'self-hosted'` and the manifest provides this field, the updater must read the server's reported version from `/api/v1/health`, `/api/v1/healthz`, or `/api/v1/auth/config` and compare semantic versions. If the server version is below the threshold, block automatic restart and prompt the user to upgrade the server first so sync is not disrupted.
5. **Golden Legacy-Client Contract Tests.** `backend/tests/test_legacy_client_compat.py` must cover `/api/v1/health`, `/api/v1/auth/config`, and `/api/v1/sync/*` using simulated `v0.2.x` clients. Run this suite before every release; all test cases must pass before publishing.

## Pull requests

- Describe the behavior change and how you tested it. Link a related issue when available.
- Keep changes focused. Add regression coverage when behavior changes and include screenshots for visible changes using demo data.
- For changes affecting APIs, sync, or persistence, document legacy-client behavior, migration order, and regression test results in the PR description.
- For MCP contract changes, run the registry and authorization tests and update the public tool list. [MCP setup](docs/mcp-setup.md)
- For suspected security issues, follow the private disclosure process. [Security policy](SECURITY.md)

## Contributor License Agreement (CLA)

All contributors are required to sign the [Contributor License Agreement (CLA)](CLA.md) before their first Pull Request can be merged. You retain copyright to your original contributions while granting **Zheyue (Nanjing) Technology Co., Ltd.** (折跃（南京）科技有限公司) the license rights needed to maintain and distribute the project.

When you open your first Pull Request, the **CLA Assistant** bot will leave a comment guiding you to sign electronically by replying:

```text
I have read the CLA Document and I hereby sign the CLA
```

Folven Day (DailyOS) is licensed under GNU AGPL-3.0. Include only code and assets that you have the right to contribute. [License](LICENSE) · [CLA](CLA.md)
