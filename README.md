# Connect Device Server

让 ChatGPT 通过 MCP 连接你授权的电脑。你在 Web 管理台配对设备、选择权限，电脑客户端主动连接自托管服务。你可以随时撤销授权。

> **当前阶段 · 基线实现**　仓库已有契约校验、Java/Spring Boot 工程、Flyway 数据库迁移、后端基线与前端工程骨架。账号、设备、MCP/OAuth 路由、前端页面、客户端安装包和 Compose 编排尚未实现。

[产品范围](docs/PRODUCT.md) · [开发手册](docs/DEVELOPMENT.md) · [接口契约](docs/contracts/README.md) · [部署设计](docs/DEPLOYMENT.md) · [验收清单](docs/TESTING.md) · [客户端设计](docs/CLIENT.md) · [公开运营与发布](docs/PUBLIC_SERVICE.md) · [威胁模型](docs/THREAT-MODEL.md)

## 从一次提问看连接流程

> “帮我看看书房电脑还剩多少可用内存。”

1. 在 Web 管理台注册并登录，生成一次性配对码。在电脑客户端核对服务地址并输入配对码。
2. 客户端建立出站加密连接。管理台显示“书房电脑”在线，电脑无需对公网开放入站端口。
3. 在 ChatGPT 添加自己的 MCP 服务，登录后只勾选这台电脑和查看状态的权限。
4. ChatGPT 用 `list_devices` 确认目标，再用 `get_device_status` 查询实时数据。电脑离线时返回离线提示，服务端不会用旧数据冒充实时结果。

```mermaid
flowchart LR
    User["设备所有者"] --> Web["React 管理台"]
    Web -->|HTTPS| Server["Connect Device Server"]
    ChatGPT["ChatGPT"] -->|MCP / HTTPS| Server
    Agent["电脑客户端"] -->|主动建立 WSS| Server
    Server -->|通过已有连接下发请求| Agent
    Server --> DB[("账号、设备、授权、审计")]
```

每次调用都受账号归属、OAuth 授权和客户端本地权限约束。基础方案只查询设备状态。可选的文本共享需要额外授权，默认关闭。服务端会处理转发中的结果，接入前请阅读[数据边界](SECURITY.md)。

## 现在可以做什么

| 我负责 | 从这里开始 | 可交付的结果 |
| --- | --- | --- |
| 产品与交互 | [场景与验收条件](docs/PRODUCT.md) | 评审注册、配对、授权和撤销流程 |
| React 前端 | [OpenAPI 3.1](docs/contracts/openapi.yaml) | 导入 API 工具，用示例模拟登录、设备列表和错误状态 |
| 后端 | [架构与数据模型](docs/ARCHITECTURE.md) · [开发手册](docs/DEVELOPMENT.md) | 拆分模块，确定数据约束和事务边界 |
| 客户端 | [设备协议](docs/contracts/device.md) · [JSON Schema](docs/contracts/device.schema.json) | 用[消息样例](docs/contracts/examples/device.json)验证编解码 |
| MCP 集成 | [授权流程](docs/contracts/oauth.md) · [工具契约](docs/contracts/mcp.md) | 对照[工具清单](docs/contracts/mcp-tools.json)核对输入、输出和权限 |
| 维护与发布 | [Compose 部署设计](docs/DEPLOYMENT.md) · [安全约定](SECURITY.md) | 评审环境配置、恢复流程和发布条件 |

## 参与开发

```sh
git clone https://github.com/sumce/connect-device-server.git
cd connect-device-server
```

按[开发手册](docs/DEVELOPMENT.md)校验契约。接口变更请一并更新示例、兼容性说明和验收场景。公开讨论请使用虚构的设备和账号信息。

**已确认**　React 管理台、用户注册与登录、面向公众开放注册、通过 MCP 连接 ChatGPT 和 Windows、Linux、macOS 客户端、Docker Compose 部署。计划使用 `https://connect-device.apps.aosa.me` 作为官方托管入口；自托管仍可配置自己的域名。

**已确认实施基线**　维护者已确认后端使用 Java：[ADR-002](docs/adr/0002-backend-java.md)（取代 [ADR-001](docs/adr/0001-stack.md) 的 Node/TS 选型）。采用 Java 25、Spring Boot 4.2.0、Spring Security 7.2.0、Maven、PostgreSQL 17.12 与 Flyway；MCP 由 Spring AI MCP 接入，OAuth 互操作与容量待验证。

**待评审**　设备协议细节、容量与可选共享能力。仓库暂未添加许可证。

## 如何本地校验

契约校验与前端使用 `.node-version` 固定的 Node.js 24.24.0（随附 npm 11.21.3）；后端使用 `.java-version` 的 Java 25 与 Maven Wrapper。在仓库根目录的 Bash（Windows 可使用 WSL）执行与 CI 相同的命令。首次安装需要联网；当前已有契约校验、Flyway 数据库迁移、后端基线及前端骨架的构建和测试，业务路由与页面尚未实现。

```sh
node --version
npm --version
node -e "require('node:assert/strict').equal(process.version, 'v24.24.0')"
node -e "require('node:assert/strict').equal(process.argv[1], '11.21.3')" "$(npm --version)"
npm ci --ignore-scripts --no-fund
npm run check:syntax
npm run validate:contracts
npx --yes @redocly/cli@2.91.0 lint docs/contracts/openapi.yaml --extends minimal
npm run test:contracts:negative
npm audit --audit-level=high
./backend/mvnw -B -ntp -f backend/pom.xml test
npm --workspace @connect-device-server/frontend run build
npm --workspace @connect-device-server/frontend test
npm --workspace @connect-device-server/frontend run lint
```

契约校验应精确输出 `OK 12 valid, 7 invalid, 4 tools`；OpenAPI lint 应退出 0；负向验证在系统临时目录复制契约，故意删除一条正例的必填字段，断言校验进程非零退出并清理副本，不修改仓库样例。根锁文件 `package-lock.json` 已随仓库提交并锁定前端依赖，本节与 CI 均使用 `npm ci`；修改前端或契约工具依赖时必须同时提交锁文件变更，否则 CI 会失败。Java 依赖由 `backend/pom.xml` 与 Spring Boot BOM 管理。

### 后端基线启动

当前后端只提供配置校验、统一 `Problem` 错误体、同源写操作校验、安全响应头与 `/health/ready`，尚无账号、设备、MCP 或 OAuth 路由。启动需要 Java 25、可访问的 PostgreSQL 与三个密钥文件（`DB_PASSWORD_FILE`、`OAUTH_CLIENT_SECRET_FILE`、`PAIRING_HMAC_KEY_FILE`）；完整变量、默认值和真库集成测试见[开发手册](docs/DEVELOPMENT.md)。示例：

```sh
export PUBLIC_URL=http://localhost:3000
export DB_HOST=localhost
export DB_USER=connect
export DB_PASSWORD_FILE=/absolute/path/to/db_password
export OAUTH_CLIENT_SECRET_FILE=/absolute/path/to/oauth_client_secret
export PAIRING_HMAC_KEY_FILE=/absolute/path/to/pairing_hmac_key
export FLYWAY_URL=jdbc:postgresql://localhost:5432/connect
export FLYWAY_USER=connect
export FLYWAY_PASSWORD=change-me
./backend/mvnw -B -ntp -f backend/pom.xml flyway:migrate
./backend/mvnw -B -ntp -f backend/pom.xml -DskipTests package
java -jar backend/target/connect-device-server-0.0.0-SNAPSHOT.jar
curl -i http://localhost:3000/health/ready
```

服务监听 3000 端口；配置缺失或非法时拒绝启动并输出原因。`/health/ready` 只接受回环或私网来源；配置 `TRUST_PROXY_HOPS` 后，经可信代理转发的公网客户端返回 403，公网入口仍须由反向代理拒绝该路径。应用启动不自动迁移；迁移使用独立的 `FLYWAY_URL`、`FLYWAY_USER`、`FLYWAY_PASSWORD`，应用连接从 `DB_*` 与密钥文件读取。

## 官方托管与自托管

计划中的官方入口：https://connect-device.apps.aosa.me 。MCP 接入为 `/mcp`，设备通道为 `/ws/v1/device`。这些 URL 是部署目标，不代表已上线或通过 ChatGPT 审核。自托管通过 PUBLIC_URL 配置自己的 HTTPS 源，不依赖官方托管服务。

先交付两项只读工具，再完成真实客户端、公开运营验收和可选文件共享。公开注册与 ChatGPT 插件公开发布是两个独立里程碑。当前没有可运行镜像、安装包或已发布插件。
