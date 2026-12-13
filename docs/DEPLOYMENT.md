# Docker Compose 部署与运维设计

[首页](../README.md) · [架构决策](ARCHITECTURE.md) · [安全说明](../SECURITY.md) · [发布验收](TESTING.md)

> **当前没有可启动的 Compose 项目。** 本页定义目标配置和发布时要验证的操作。`compose.yaml`、镜像、迁移及反向代理配置均待实现。数据库部分以 PostgreSQL 提案为例。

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

这些名称尚未绑定实际程序。下表的安全配置是发布验收目标。真实值由部署者提供，不能提交到仓库。

| 名称 | 示例或默认建议 | 约束 |
| --- | --- | --- |
| `PUBLIC_URL` | `https://connect.example.com` | 必填。仅包含 HTTPS 源，无路径、查询或片段 |
| `REGISTRATION` | `first` | `first` 仅首次注册，`open` 允许新用户，`closed` 关闭注册。首次启动先限制入口访问 |
| `FILE_SHARING_ENABLED` | `false` | 关闭后不发布文件工具，不签发文件权限，拒绝旧令牌发起的文件调用 |
| `OAUTH_CLIENT_ID` | 由维护者预注册 | 与 ChatGPT 配置一致 |
| `OAUTH_CLIENT_SECRET_FILE` | `/run/secrets/oauth_client_secret` | 仅授权服务可读，生产环境无默认密钥 |
| `OAUTH_REDIRECT_URI` | 从 ChatGPT 管理界面复制 | 精确匹配回调，每个环境单独配置 |
| `PAIRING_HMAC_KEY_FILE` | `/run/secrets/pairing_hmac_key` | 配对码摘要专用随机密钥，独立保管。轮换时作废所有活动配对码 |
| `DB_HOST`、`DB_NAME`、`DB_USER` | `db`、`connect`、`connect_app` | 内部服务名、独立数据库和应用账号 |
| `DB_PASSWORD_FILE` | `/run/secrets/db_password` | 由应用读取，数据库容器按所用镜像要求单独配置 |
| `AUDIT_RETENTION_DAYS` | `30` | 到期清理操作记录，备份另设保留期 |

建议通过 [Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/) 按服务挂载密钥文件，并验证非特权运行用户可读。数据库应配置健康检查，应用等待数据库就绪后执行迁移，成功后才报告可用。参见 [Docker 的启动顺序说明](https://docs.docker.com/compose/how-tos/startup-order/)。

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
