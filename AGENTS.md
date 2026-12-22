# 行板 · Folven Day

本指南适用于 **AGPL-3.0 Open-Source Edition** 的贡献者与 AI 编程智能体。提交聚焦于单一变更，说明行为变化与验证方式。公开文档、测试数据和截图仅使用公开仓库地址与示例数据。 [贡献指南](CONTRIBUTING.md) · [安全披露](SECURITY.md) · [许可证](LICENSE)

## v1.0+ 向后兼容工程铁律（Backward-Compatibility Contract）

1. **Expand → Migrate → Contract**。在用的 API 字段、JSON 键和数据库列禁止在单次发布中直接删除或重命名。先以兼容旧版本的默认值扩展，再跨版本迁移调用方和数据。完成弃用周期并确认旧依赖已迁移后，才可移除旧字段。
2. **能力协商与平滑降级（Capability Negotiation & Graceful Degradation）**。由客户端声明支持的可选能力或功能标志，服务端仅在协商成功后启用新行为。旧客户端缺少新标志或新字段时，必须沿用兼容默认值和原有流程。缺失本身不得导致 4xx、5xx 或工作流程中断。
3. **版本化本地迁移与迁移前备份**。每次 IndexedDB / Dexie schema 升级都必须使用显式递增的版本。转换本地数据前，自动将迁移前快照写入 `dailyos-safety-backups` 并确认落盘。备份失败时中止迁移，保留原始数据。
4. **自托管更新防失效门槛**。桌面发布清单 `latest.json` 支持可选字段 `min_server_version`。当 `syncMode === 'self-hosted'` 且清单提供该字段时，更新器必须从 `/api/v1/health`、`/api/v1/healthz` 或 `/api/v1/auth/config` 读取服务端报告的版本，并按语义版本比较。服务端版本低于门槛时，必须阻止自动重启并提示用户先升级服务端，避免中断同步。
5. **旧客户端契约回归测试（Golden Legacy-Client Contract Tests）**。`backend/tests/test_legacy_client_compat.py` 必须用模拟的 `v0.2.x` 客户端覆盖 `/api/v1/health`、`/api/v1/auth/config` 和 `/api/v1/sync/*`。每次发布前必须运行该套件，全部用例通过才可发布。

涉及 API、同步或持久化的变更，在 PR 中说明旧版本行为、迁移顺序和回归结果。MCP 契约变更需运行工具注册与授权测试，并同步更新公开工具列表。 [MCP 接入](docs/mcp-setup.md)

## AI Git 署名约束

严禁以 Claude 或任何 AI 身份作为 Git `Author` / `Committer` 提交代码。
严禁在 commit message 中附带 `Co-Authored-By: Claude ...` 或任何 AI 署名 trailer。
