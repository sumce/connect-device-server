# ADR-002：后端改用 Java / Spring Boot

状态：已批准（2026-12-14，维护者确认）；关联 #1、#13。取代 [ADR-001](0001-stack.md) 的后端与数据选型。

## 背景

维护者确认本项目后端使用 Java。仓库最初的架构提案为 Java 25 LTS + Spring Boot 4.x + Spring Security + Spring AI MCP + Maven + PostgreSQL + Flyway；#1 中记录的 Node/TS 方向及 #4 已合入的 Node 实现不再有效。本 ADR 固定新的实施基线；冻结契约 `docs/contracts/**` 与数据库逻辑模型不变。

## 决策

| 领域 | 选择 |
| --- | --- |
| 语言与运行时 | Java 25 LTS；`.java-version` 与 CI 使用 Temurin 25 |
| 框架 | Spring Boot 4.2.0（Spring Framework 7.1.0、Spring Security 7.2.0） |
| Web 与安全 | Spring Web MVC（`spring-boot-starter-webmvc`）、Spring Security（安全响应头，后续会话与 OAuth） |
| 数据访问 | PostgreSQL 17.12、JDBC / HikariCP；显式 SQL 与事务约束，不引入 ORM |
| 迁移 | Flyway 12.11.0；Maven 插件执行，应用启动不自动迁移，迁移账号与应用账号分离；保留 V1 手写回滚 SQL |
| 构建 | Maven Wrapper（Maven 3.10.2），可执行 jar；测试使用 JUnit 6 / Spring Boot Test |
| MCP | 按原提案使用 Spring AI MCP（`spring-ai-starter-mcp-server-webmvc`，Spring AI 2.x）；在 MCP 业务单接入并验证旧版与 2026-07-28 双协议 |
| OAuth | 按原提案评估 Spring Security 授权服务器组件；具体模块与版本在授权业务单确认 |

本单不引入未调用的 Spring AI 依赖；MCP 相关版本与互操作在 MCP 单固定并验证。OAuth 组件不在本单验证范围内。

## 保留与回退

- 保留：冻结契约、PostgreSQL 逻辑模型、`events` 审计语义、`PUBLIC_URL` / `DB_*` / 密钥文件等配置项、`/health/ready` 与 `Problem` 错误体约定。
- 回退：回退对应提交或使用 `git revert`；Node 基线保留在 Git 历史中，仅作历史参考。
- 数据库：V1 迁移与手写回滚 SQL 保留；Flyway Community 不提供自动 undo。

## 已核实与未验证

已核实（2026-12-14）：

- Spring Initializr 与 Maven Central 解析到 `spring-boot-starter-parent:4.2.0`；其依赖管理给出 Spring Framework 7.1.0、Spring Security 7.2.0、Flyway 12.11.0、JUnit 6.1.3、Jackson 3.1.8。
- 本地 Java 25.0.5.1，Maven 3.9.16 与 Maven Wrapper 3.10.2：`verify` 构建成功；测试 `15 run, 0 failures, 0 errors, 2 skipped`（本地无 PostgreSQL 时跳过真库测试）。
- Java 25 的 `InetAddress.ofLiteral` / `URI` 行为已用本地工具确认。
- CI（PR #14，合并提交 `292f3a6`）：`backend` job 在 Temurin 25.0.5.1、Maven Wrapper 3.10.2 与 `postgres:17.12-bookworm` 上运行 15 项测试，0 失败、0 错误、1 跳过（`SchemaAssertionTest` 在独立 migrations job 运行）；`ReadinessDatabaseIntegrationTest` 通过，覆盖真实数据库 200 → 503 → 恢复 200。
- `migrations` job：Flyway 首次应用 `V1 - initial schema`，第二次输出 `No migration necessary`；`SchemaAssertionTest` 1 项通过，覆盖 11 张表、必填列与级联删除。
- `contracts` job 通过，`docs/contracts/**` 零 diff。

待验证：

- Spring AI MCP 与 Spring Boot 4.2.0 组合、双协议互操作和容量。
- Spring Security 授权服务器组件与冻结 OAuth 契约的适配、并发与撤销语义。
- Compose 镜像、目标入口、真实 ChatGPT/设备互操作及安全审计。

## 影响

- [ADR-001](0001-stack.md) 与 Node 调研记录 0001、0002 保留为历史，不再作为当前实现依据。
- 文档中的 Node/TS、Express、pg / node-pg-migrate 等现役表述同步改为 Java / Spring Boot / Flyway。
