# 架构、数据模型与选型记录

[首页](../README.md) · [开发手册](DEVELOPMENT.md) · [契约索引](contracts/README.md)

## 选型状态

| 领域 | 状态 | 选择与理由 |
| --- | --- | --- |
| 管理界面 | 已确认 | React。TypeScript、Vite、组件库和状态管理工具另选 |
| 运行环境 | 已确认 | Docker Compose。部署者应能在同一台主机上启动所有必要依赖 |
| 后端 | 提案 | Java 25 LTS、Spring Boot 4.x、Spring Security、Spring AI MCP、Maven。优先验证 OAuth 与 MCP 兼容性、容器内存和冷启动 |
| 数据 | 提案 | PostgreSQL 保存关系与审计，Flyway 管迁移。持久层框架待选 |
| 设备通道 | 提案 | 每台电脑主动建立一条 WSS 连接，服务端根据设备 ID 路由请求 |
| 拓扑 | 提案 | 单实例模块化单体。第一版无需外部消息队列或 Redis，后续按容量测试决定 |

若采用 Java，先用 [Java LTS 路线图](https://www.oracle.com/java/technologies/java-se-support-roadmap.html)、[Spring Boot 要求](https://docs.spring.io/spring-boot/system-requirements.html)和 [Spring AI 兼容说明](https://docs.spring.io/spring-ai/reference/getting-started.html)选定可组合的版本，锁定后再建立工程。优先验证 [MCP Server Starter](https://docs.spring.io/spring-ai/reference/api/mcp/mcp-server-boot-starter-docs.html) 的无状态 HTTP 模式，并显式加入安全过滤链。[Spring Security 授权服务器](https://docs.spring.io/spring-security/reference/servlet/oauth2/authorization-server/core-model-components.html)承担客户端与授权管理，仍需实现本项目的设备选择及资源绑定规则。

## 请求如何到达一台电脑

```mermaid
sequenceDiagram
    participant C as ChatGPT
    participant M as MCP 适配层
    participant P as 授权与设备服务
    participant W as 设备网关
    participant D as 电脑客户端
    C->>M: tools/call + deviceId
    M->>P: 校验令牌、作用域、设备归属和授权
    P-->>M: 允许访问指定设备
    M->>W: 根据设备 ID 定位当前连接
    W->>D: request + requestId
    D->>D: 检查本机允许的能力
    D-->>W: result 或 error
    W-->>M: 匹配请求并校验结构
    M->>P: 再次检查授权仍然有效
    M-->>C: 返回结构化结果或明确的错误
```

账号模块提供主体身份，授权模块判定可用能力，设备模块维护绑定关系。网关只管理活动连接及在途请求。MCP 层翻译协议和错误。审计模块按请求 ID 串联结果，不保存正文。`list_devices` 只查询授权范围内的设备与在线状态，不触发网关下发。

## 逻辑数据模型

以下是数据库无关的约束。生产表结构由选型后的迁移文件维护。所有时间按 UTC 记录，ID 不以业务名称或用户名代替。

| 记录 | 主键与重要字段 | 一致性要求 |
| --- | --- | --- |
| users | id、username、normalized_name、password_hash、recovery_hash | normalized_name 唯一。改密或恢复时轮换恢复码 |
| sessions | id、owner_id、token_hash、expires_at | Cookie 与可展示会话 ID 分离。过期或撤销立即失效 |
| pairings | owner_id、code_hash、expires_at | 每用户最多一项，码摘要全局唯一，消费和设备创建同一事务 |
| devices | id、owner_id、name、platform、token_hash、last_seen_at | 凭据摘要唯一，名称允许重复。在线状态来自网关 |
| oauth_clients | client_id、secret_hash、redirect_uri | 仅预注册客户端，回调地址精确匹配 |
| oauth_flows | id、browser_binding、owner_id、client_id、params、expires_at | 有效 5 分钟。授权确认与登录会话绑定，只消费一次 |
| oauth_codes | code_hash、grant_id、challenge、redirect_uri、expires_at | 短期单次使用，所属授权绑定客户端和资源 |
| grants | id、owner_id、client_id、resource、scopes、expires_at、revoked_at | 授权码兑换后激活，撤销后不能再刷新 |
| grant_devices | grant_id、device_id、owner_id | 组合唯一，两端必须属于同一账号，移除最后一个关联时撤销授权 |
| oauth_tokens | token_hash、kind、grant_id、expires_at、used_at | 区分访问和刷新令牌。保留已轮换刷新摘要至授权到期以识别复用 |
| events | id、owner_id、request_id、device_id、action、outcome、at | 以 owner_id、at、id 建分页索引，解绑后仍可保留历史设备 ID |

## 并发与故障

- **注册。** `first` 模式需序列化首次注册检查与创建操作，避免两个并发请求都成为首个账号。用户名冲突由数据库唯一约束裁决。
- **配对。** 按所有者串行检查设备上限，原子消费尚未过期的码。提交后才把设备凭据交给客户端。事务回滚不能消耗有效码。
- **路由。** 在内存中以 `deviceId → connectionId` 记录活动连接。待处理请求以 `(connectionId, requestId)` 关联工具、授权和截止时间。服务重启后所有连接重新握手，期间设备离线。
- **撤销。** 先在数据库提交权限变更，再取消相关待处理任务。结果交付前重新查询权限。解绑还要关闭对应连接。不能持有数据库事务等待设备返回。
- **不可用。** 数据库不可访问时，不签发令牌或下发任务。就绪探针报告不可用。恢复后依靠持久绑定与客户端重连恢复服务。

## 何时考虑多实例

单实例内存中的连接表无法跨容器共享。直接增加副本可能造成设备在线但请求路由失败。需要扩容时先测量并发连接数、请求延迟、在途任务数和重连峰值，再设计节点租约、跨节点投递、撤销广播和去重。只有完成跨节点断线与故障转移测试后才调整部署拓扑。

## 公开托管架构补充

沿用模块化单体、同源 React 与 PostgreSQL，不因公开注册直接引入 Redis 或微服务。用户与设备授权采用默认拒绝；数据库约束以 owner_id 及复合外键/唯一键保证跨租户关联一致，服务端仍逐次验证主体。禁止以设备 ID 或连接 ID 作为授权凭据。

公开运营需新增账号状态（active、suspended、deletion_pending）、独立运营角色、凭据轮换记录、删除流程与限流状态；这些是待设计的增量模型，不是当前表结构。暂停账号应使全部会话、授权、配对和设备连接失效，恢复不能自动恢复旧凭据。账号状态变更和凭据撤销需与连接注册协调，防止新连接在解绑事务之后重新被标为在线。

所有入口分别设置请求体、连接、并发、等待队列与响应大小上限；公平分配每用户额度，拒绝时不建立无界队列。设备状态校验除 Schema 外还需检查可用内存不超过总内存、在线/共享状态一致性、结果与设备平台一致性。不能仅依赖 JSON Schema 表达跨字段约束。

### 技术基线的确定

Java 25、Spring Boot 4.x、Spring Security、PostgreSQL、Flyway、Maven 仍是后端提案。先用 Spring BOM、Maven Wrapper 锁定可共同工作的确切版本，验证 Spring AI 与底层 MCP Java SDK 的双协议能力；若 Spring AI 尚不能满足目标，优先评估官方 Java SDK 的适配方式，而不是自行实现协议。参考 [MCP Java SDK](https://java.sdk.modelcontextprotocol.io/2.2.0/overview/)；该 SDK 的支持不代表所选 Spring 集成已经验证。锁版本、最小互操作原型和容量测试结果必须进入仓库。
