# 行板 · Folven Day

本指南适用于 **AGPL-3.0 Open-Source Edition** 的贡献者与 AI 编程智能体。提交聚焦于单一变更，说明行为变化与验证方式。公开文档、测试数据和截图仅使用公开仓库地址与示例数据。 [贡献指南](CONTRIBUTING.md) · [安全披露](SECURITY.md) · [许可证](LICENSE)

## v1.0+ 向后兼容工程铁律（Backward-Compatibility Contract）

1. **Expand → Migrate → Contract**。在用的 API 字段、JSON 键和数据库列禁止在单次发布中直接删除或重命名。先以兼容旧版本的默认值扩展，再跨版本迁移调用方和数据。完成弃用周期并确认旧依赖已迁移后，才可移除旧字段。
2. **能力协商与平滑降级（Capability Negotiation & Graceful Degradation）**。由客户端声明支持的可选能力或功能标志，服务端仅在协商成功后启用新行为。旧客户端缺少新标志或新字段时，必须沿用兼容默认值和原有流程。缺失本身不得导致 4xx、5xx 或工作流程中断。
3. **版本化本地迁移与迁移前备份**。每次 IndexedDB / Dexie schema 升级都必须使用显式递增的版本。转换本地数据前，自动将迁移前快照写入 `dailyos-safety-backups` 并确认落盘。备份失败时中止迁移，保留原始数据。
4. **自托管更新防失效门槛**。桌面发布清单 `latest.json` 支持可选字段 `min_server_version`。当 `syncMode === 'self-hosted'` 且清单提供该字段时，更新器必须从 `/api/v1/health`、`/api/v1/healthz` 或 `/api/v1/auth/config` 读取服务端报告的版本，并按语义版本比较。服务端版本低于门槛时，必须阻止自动重启并提示用户先升级服务端，避免中断同步。
5. **旧客户端契约回归测试（Golden Legacy-Client Contract Tests）**。`backend/tests/test_legacy_client_compat.py` 必须用模拟的 `v0.2.x` 客户端覆盖 `/api/v1/health`、`/api/v1/auth/config` 和 `/api/v1/sync/*`。每次发布前必须运行该套件，全部用例通过才可发布。

涉及 API、同步或持久化的变更，在 PR 中说明旧版本行为、迁移顺序和回归结果。MCP 契约变更需运行工具注册与授权测试，并同步更新公开工具列表。 [MCP 接入](docs/mcp-setup.md)

## 品牌命名统一：永久保留清单与 Expand → Migrate → Contract 节奏

历史 `DailyOS` 标识符分为三类处理，禁止在未经完整弃用周期的情况下直接重命名持久化或线协议契约：

### 永久保留清单（Permanent Preservation List — 严禁直接重命名）

以下标识符绑定到用户本地数据、跨端去重哈希、外部协议、应用签名或自托管部署默认值，**必须永久保持原名**：

- **安全备份 IndexedDB**：`dailyos-safety-backups`（`frontend/src/storage/safetyBackup.ts`），满足上文铁律第 3 条。
- **离线工作区 IndexedDB**：`DailyOSDB`、`DailyOSDB:demo`、`DailyOSDB:signed-out`、`DailyOSDB:<key>`（`frontend/src/storage/db.ts`），防止存量离线数据孤立。
- **习惯打卡确定性 UUID 前缀**：`dailyos:habit-checkin:{habit_id}:{checkin_date}`（`backend/app/services/sync_engine.py`、`frontend/src/utils/viewData.ts`），确保客户端与服务端生成一致的去重 UUID。
- **iCalendar 与 CalDAV 契约**：`X-DAILYOS-DUE`、`X-DAILYOS-END`、`X-DAILYOS-STATUS`、`X-DAILYOS-COMPLETED-AT`（`backend/app/services/ical_service.py`）以及 `urn:dailyos:caldav:*`（`backend/app/api/caldav/resources.py`）。
- **应用包标识与更新通道**：`io.dailyos.app`（`frontend/src-tauri/tauri.conf.json`、`frontend/capacitor.config.ts`）以及默认桌面更新源 `https://dl.jzhou.zj.cn/dailyos/latest.json`。
- **自托管 Docker 默认值**：`docker-compose.yml` 中的 `POSTGRES_DB=dailyos`、`POSTGRES_USER=dailyos` 与 `DAILYOS_*` 环境变量。
- **MCP OAuth 元数据对齐**：`backend/app/mcp_server/__init__.py` 中的 `SERVER_NAME` 与 `.github/workflows/ci.yml` 的 `.resource_name` 断言必须保持同步。

### Expand → Migrate → Contract 阶段计划

1. **Phase 1（Category A 安全内部标识，已完成）**：统一前端/后端/Tauri 包与 crate 元数据（`folven-day-frontend`、`folven-day-backend`、`folven_day_lib`、`folven-day-desktop`）、Vite 插件标记、Tauri 内部 IPC 事件（`folven-day://*`）、内存 DOM 事件（`folven-day:*`、`window.__folvenDayHandleBack`）、内部注释、CI 标签与桌面窗口标题。
2. **Phase 2（Expand + Migrate 双读与别名，当前阶段）**：
   - 前端 `localStorage` 统一通过 `frontend/src/lib/storageKeys.ts` 优先读取 `folven-day-*`，回退读取旧 `dailyos-*`，并在写入时迁移至新键（同时清理旧键，防止删除后旧值回魂）。
   - CLI 在 `cli/pyproject.toml` 同时暴露 `folven-day` 与 `dailyos` 两个 console script，指向同一入口。
3. **Phase 3（Contract 清理，延后至完整弃用周期后）**：须遵循铁律第 1 条，在至少一个完整大版本弃用周期并确认存量用户完成迁移后，才可移除旧 `dailyos-*` `localStorage` 回退读取或 `dailyos` CLI 别名；永久保留清单中的标识符不进入 Contract 阶段。

## AI Git 署名约束

严禁以 Claude 或任何 AI 身份作为 Git `Author` / `Committer` 提交代码。
严禁在 commit message 中附带 `Co-Authored-By: Claude ...` 或任何 AI 署名 trailer。
