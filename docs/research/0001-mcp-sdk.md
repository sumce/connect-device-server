# 研究记录 0001：MCP TypeScript SDK v2 能力核实

> **历史记录**：本研究基于 Node/TS 路线；[ADR-002](../adr/0002-backend-java.md) 已将后端改为 Java / Spring Boot。本页不再作为当前实施依据，MCP 组件改由 Spring AI MCP 方案另行验证。

关联 [ADR-001](../adr/0001-stack.md) §1、Issue #11。

- 研究日期：2026-12-14
- 研究对象：`@modelcontextprotocol/server@2.5.0`、`@modelcontextprotocol/node`
- 研究来源：外部联网查证（官方 release、API 文档、发布提交源码），由本仓库独立复核关键断言
- 状态：文档级与产物级均已核实；**真实互操作仍为 UNVERIFIED**

## 结论

1. `createMcpHandler` 是 2.5.0 根导出的正式 API，不是内部函数，也不需深层路径导入。
2. 同一 `/mcp` 端点可同时服务两代协议：`legacy` = 2025-era（≤ 2025-11-25，`initialize` 握手），`modern` = 2026-07-28（逐请求信封）。SDK 内部用 `classifyInboundRequest` / `isLegacyRequest` 分流，应用不需要写两套 handler。
3. `createMcpHandler` 的 `legacy` 选项：省略即 `'stateless'`（默认，每请求新建实例）；`'reject'` 只服务现代协议（legacy 请求返回 unsupported-protocol-version）。
4. **handler 可复用，`McpServer` 实例必须每请求新建**。2.3.0 起同一实例并发连接会报 `ALREADY_CONNECTED`。
5. 封闭对象可用 `z.strictObject()` 或 `fromJsonSchema()` + `additionalProperties: false` 表达。
6. 跨字段约束（如 `freeMemoryMiB ≤ totalMemoryMiB`）**标准 JSON Schema 无法表达**；Zod `.refine()` 可运行时校验，但不会被完整转换为对外发布的 JSON Schema；Ajv `$data` 是非可移植扩展，不得作为公共契约。必须在应用层校验。
7. `GET` → `405 Method Not Allowed`（`Allow: POST`）、被接受的通知 → `202`，均由 SDK 内置。
8. 错误分层：HTTP（405/202/415/400）→ JSON-RPC（`-32601` / `-32602`）→ 工具 `isError`。高层 `McpServer` 会把工具回调抛出的普通异常与输出校验失败转为 `isError: true`。

## 本仓库独立复核（npm 产物，非源码）

```sh
npm install --ignore-scripts @modelcontextprotocol/server@2.5.0 @modelcontextprotocol/node
node --input-type=module -e "import * as s from '@modelcontextprotocol/server'; console.log(Object.keys(s).length, typeof s.createMcpHandler)"
```

实测结果：

- 根导出 **92 个**，含 `createMcpHandler`(function)、`McpServer`、`Server`、`fromJsonSchema`、`isLegacyRequest`、`classifyInboundRequest`、`legacyStatelessFallback`、`WebStandardStreamableHTTPServerTransport`、`PerRequestHTTPServerTransport`、`requireScopes`、`requireBearerAuth`、`DEFAULT_MAX_REQUEST_BODY_SIZE`。
- `@modelcontextprotocol/node` 导出 `toNodeHandler`、`NodeStreamableHTTPServerTransport`、`toWebRequest`、Host/Origin 校验。
- `LATEST_PROTOCOL_VERSION = 2025-11-25`；`SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25","2025-06-18","2025-03-26","2024-11-05","2024-10-07"]` —— 这是 **legacy 时代**的支持上限，不代表不支持 2026-07-28。
- 类型定义 `ProtocolEra = 'legacy' | 'modern'`，注释明确 `modern` 对应 `2026-07-28 (per-request envelope)`。

## 未复核

- 真实 ChatGPT 工作区与 MCP Inspector 的双协议互操作。
- `ALREADY_CONNECTED` 的实际触发条件与并发行为。
- SDK 对封闭 Schema 的对外发布是否与 `docs/contracts/mcp-tools.json` 逐字一致。

## 对 #11 的实现约束

| 项 | 做法 |
| --- | --- |
| 入口 | 单一 `/mcp`，`createMcpHandler(factory, { legacy: 'stateless' })` |
| 实例 | factory 每请求 `new McpServer(...)`；工具业务逻辑可共享 |
| 导入 | `McpServer`/`createMcpHandler` ← `@modelcontextprotocol/server`；`toNodeHandler` ← `@modelcontextprotocol/node`；`AjvJsonSchemaValidator` ← `@modelcontextprotocol/server/validators/ajv` |
| 协议 | 不自行实现协商、JSON-RPC、transport；使用 `isLegacyRequest` 做观测，不重新实现判定 |
| Schema | 输入输出优先 `fromJsonSchema()`（契约唯一来源）；跨字段用应用层断言 |
| 错误 | 传输/协议/工具三层分开，禁止把业务失败做成 HTTP 500 |
