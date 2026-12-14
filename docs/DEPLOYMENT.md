# Docker Compose 部署与运维设计

[首页](../README.md) · [架构决策](ARCHITECTURE.md) · [安全说明](../SECURITY.md) · [发布验收](TESTING.md)

> **当前没有可启动的 Compose 项目。** 本页定义目标配置和发布时要验证的操作。`compose.yaml`、镜像及反向代理配置均待实现；首次数据库迁移已建立（#3），由 Flyway 管理。数据库采用 [ADR-002](adr/0002-backend-java.md) 确认的 PostgreSQL 17.12、JDBC / HikariCP 与 Flyway。应用使用 Java 25 / Spring Boot 4.2.0，镜像待实现（计划使用 Temurin 25 Debian 镜像），数据库使用 PostgreSQL 17.12 Debian 镜像；交付时固定镜像摘要。

## 拓扑与入口

建议部署为一个应用实例和一个数据库实例，React 构建产物由应用或同源反向代理提供。TLS 在可信入口终止。数据库只在内部网络可见，使用独立持久卷。用户电脑运行独立客户端，宿主机无需向应用容器挂载个人文件。

| 路径 | 上游 | 代理要求 |
| --- | --- | --- |
| `/` 与前端路由 | React 静态资源 | 深链接返回入口页。不要把下列接口的 404 改写成 HTML |
| `/api/v1/*` | 应用 | 保留 Origin 和 Cookie，敏感响应禁止缓存 |
| `/.well-known/*`、`/oauth2/*` | 应用 | 保留路径、查询参数和跳转，日志不记录查询串和请求体 |
| `/mcp` | 应用 | 保留认证与 MCP 请求头、响应状态、`WWW-Authenticate` 和 Content-Type。超时大于设备请求期限 |
| `/ws/v1/device` | 应用 | 允许 WebSocket 升级和 Authorization，空闲超时建议至少 75 秒 |
| `/health/ready` | 应用 | 仅内部探针使用，公网入口返回 403。禁止输出数据库连接串、版本和凭据 |

同源服务只信任明确配置的反向代理。公网只开放 HTTPS 入口。代理发送正确的外部主机和协议信息，应用以配置的公开源生成发现文档和 WSS 地址。

## 建议的配置项

下表的安全配置是发布验收目标。`PUBLIC_URL`、`REGISTRATION`、`TRUST_PROXY_HOPS`、`AUDIT_RETENTION_DAYS`、`DB_*`、`OAUTH_CLIENT_SECRET_FILE` 与 `PAIRING_HMAC_KEY_FILE` 已由后端配置加载校验，但其对应行为（注册、审计清理、OAuth 等）仍由后续业务单实现；`OAUTH_CLIENT_ID`、`OAUTH_REDIRECT_URI` 与 `FILE_SHARING_ENABLED` 待接入。真实值由部署者提供，不能提交到仓库。

| 名称 | 示例或默认建议 | 约束 |
| --- | --- | --- |
| `PUBLIC_URL` | `https://connect.example.com` | 必填。公网仅包含 HTTPS 源（`localhost` 允许 HTTP），无路径、查询或片段 |
| `TRUST_PROXY_HOPS` | `0` | 可信反向代理跳数，非负整数；仅在实际由代理覆盖转发头时调大，影响来源 IP 与就绪探针的公网/内网判定 |
| `REGISTRATION` | `first` | `first` 仅首次注册，`open` 允许新用户，`closed` 关闭注册。首次启动先限制入口访问 |
| `FILE_SHARING_ENABLED` | `false` | 关闭后不发布文件工具，不签发文件权限，拒绝旧令牌发起的文件调用 |
| `OAUTH_CLIENT_ID` | 由维护者预注册 | 与 ChatGPT 配置一致 |
| `OAUTH_CLIENT_SECRET_FILE` | `/run/secrets/oauth_client_secret` | 仅授权服务可读，生产环境无默认密钥 |
| `OAUTH_REDIRECT_URI` | 从 ChatGPT 管理界面复制 | 精确匹配回调，每个环境单独配置 |
| `PAIRING_HMAC_KEY_FILE` | `/run/secrets/pairing_hmac_key` | 配对码摘要专用随机密钥，独立保管。轮换时作废所有活动配对码 |
| `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER` | `db`、`5432`、`connect`、`connect_app` | JDBC / HikariCP 连接池使用结构化配置；端口须为有效整数，数据库仅内部可见 |
| `DB_PASSWORD_FILE` | `/run/secrets/db_password` | Java 应用从文件读取，不在 URL、命令行或日志中暴露密码；数据库容器使用独立初始化凭据 |
| `DB_POOL_MAX` | `10` | ADR 初始连接池上限建议，正整数；配置已加载，容量假设待压测 |
| `AUDIT_RETENTION_DAYS` | `30` | 到期清理操作记录，备份另设保留期；配置已加载，清理任务待实现 |

建议通过 [Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/) 按服务挂载密钥文件，并验证非特权运行用户可读。数据库配置 pg_isready 健康检查；Compose 等待 db healthy 后运行一次性 Flyway 迁移服务，迁移成功（service_completed_successfully）才启动非特权 app。迁移账号与应用账号分离，迁移失败时应用不得就绪。迁移使用独立的 `FLYWAY_URL`、`FLYWAY_USER`、`FLYWAY_PASSWORD`，应用启动不自动迁移，也不注入迁移凭据。应用就绪探针还须实际执行数据库查询。初始应用/数据库内存上限建议各 512 MiB（UNVERIFIED），镜像大小及启动耗时未测，测量方法见 ADR。参见 [Docker 的启动顺序说明](https://docs.docker.com/compose/how-tos/startup-order/)。

## 首次上线演练

以下命令仅用于将来已提供 Compose 文件、配置及镜像的发布版本。执行前检查所选版本的发行说明，固定镜像版本并保存部署配置。

```sh
docker compose version
docker compose config --quiet
docker compose up -d --wait
docker compose ps
```

[Compose 启动命令](https://docs.docker.com/reference/cli/docker/compose/up/) 返回成功后，还要独立完成应用验收。

1. 检查内部就绪探针返回 `200` 和 `{"status":"up"}`，数据库端口未发布到宿主机公网。
2. 在受限入口完成首个用户注册，离线保存恢复码。核对注册策略后再开放入口，避免陌生人抢先注册。
3. 核对 `/.well-known/oauth-protected-resource/mcp` 的 `resource` 和授权服务器的 `issuer`。无凭据请求应收到带发现地址的挑战。
4. 用测试设备和测试账号执行配对、查询、撤销、解绑，再重启应用验证数据和授权状态。完成[真实 ChatGPT 验收](TESTING.md)后再对外宣称可用。

## 升级、回退与恢复

| 阶段 | 操作 | 通过条件 |
| --- | --- | --- |
| 备份 | 保存数据一致性备份、迁移版本、镜像摘要和脱敏配置。密钥单独受控保存 | 在隔离环境可还原，恢复耗时与时间点有记录 |
| 升级 | 在备份副本上测试迁移和新旧应用兼容性，通知在线客户端将重连，再切换应用 | 探针、登录、配对、撤销及审计均正常 |
| 回退 | 仅在旧版本兼容当前数据结构时回退镜像。否则停止写入，在新的隔离卷恢复备份并核对增量差异 | 明确回退期间可能损失的数据，保留原卷直至核验完成 |
| 灾难恢复 | 隔离外部访问。恢复后使旧会话、恢复码、配对码、授权码、设备凭据及 OAuth 授权失效，再通过可信流程重新签发 | 已撤销的访问不会因旧快照复活。重新登录、恢复码补发与设备重新配对均通过 |

正式发布前需实现并记录凭据批量失效和恢复码补发流程。当前没有对应运维命令。不要把删除持久卷当作重启步骤。

## 现象与检查点

- **页面可打开，登录报 403**　比较浏览器 Origin、外部协议、域名和 `PUBLIC_URL`，确认写请求头未被代理移除。
- **配对成功但设备一直离线**　核对 WSS 目标、升级响应、首条 `hello` 和 `ready`。固定间隔掉线时检查代理空闲超时与心跳。
- **ChatGPT 无法发现授权服务**　从外部网络检查 HTTPS 证书、发现文档内容类型、资源路径、回调和响应挑战。避免将前端 HTML 返回给发现接口。
- **状态查询被拒绝**　按审计追踪 ID 核对授权有效期、选择的设备和本机能力。排障时不要收集原始令牌、消息正文或完整回调 URL。

## 官方托管环境规划

目标域名为 `connect-device.apps.aosa.me`，自托管示例继续使用 connect.example.com。不要硬编码域名。官方托管的配置示意（仅在全部公开发布门槛通过后开放注册）：

```dotenv
PUBLIC_URL=https://connect-device.apps.aosa.me
REGISTRATION=closed
FILE_SHARING_ENABLED=false
AUDIT_RETENTION_DAYS=30
```

受限入口完成初始化和测试，满足 [公开运营发布条件](PUBLIC_SERVICE.md) 后才将 REGISTRATION 改为 open。

| 服务 | 计划 URL |
| --- | --- |
| 官网 | https://connect-device.apps.aosa.me/ |
| Web API | https://connect-device.apps.aosa.me/api/v1 |
| MCP | https://connect-device.apps.aosa.me/mcp |
| 设备网关 | wss://connect-device.apps.aosa.me/ws/v1/device |
| OAuth | https://connect-device.apps.aosa.me/oauth2/authorize |
| 资源发现 | https://connect-device.apps.aosa.me/.well-known/oauth-protected-resource/mcp |

DNS 指向受控入口；TLS 证书必须实际覆盖完整多级主机名，*.aosa.me 不覆盖 connect-device.apps.aosa.me。若使用 Cloudflare，核对边缘与源站证书、严格 TLS 模式、WebSocket 支持和 OAuth/MCP 不缓存规则；不得仅验证浏览器首页。域名尚未验证或配置。

### 公网容量与配额（初始建议，待压测）

| 配额 | 建议起点 |
| --- | ---: |
| 官方托管每账号设备 | 10（不突破当前契约上限 100） |
| 全局活动连接 | 1000 |
| 每账号在途设备请求 | 16 |
| 全局在途设备请求 | 200 |
| 每账号工具调用速率 | 60 次/分钟 |
| 每设备并发及超时 | 沿用 8、10 秒 |

配置项名称及 429/Retry-After、MCP 限额错误映射须在实现前确定，不能视为现有环境变量。压力测试须覆盖集中重连、注册/恢复洪泛、慢连接、超大请求、数据库故障和公平性。资源不足时拒绝新任务，不无限排队。
