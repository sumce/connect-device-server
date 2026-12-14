# 开发手册

[首页](../README.md) · [范围](PRODUCT.md) · [架构](ARCHITECTURE.md) · [契约](contracts/README.md) · [验收](TESTING.md)

当前已有契约校验、Flyway 数据库迁移、Java/Spring Boot 后端基线和 React 前端工程骨架；账号、设备、MCP 与 OAuth 路由、前端页面仍待实现，也尚无 Compose 项目。以下命令均在仓库根目录执行。

## 1. 首次检出与检查

契约校验与前端使用 Node.js 24（`.node-version`）与 npm；后端使用 Java 25（`.java-version`）与 Maven Wrapper（`backend/mvnw`，Windows 为 `backend\mvnw.cmd`）。首次下载依赖需要联网。

```sh
git clone https://github.com/sumce/connect-device-server.git
cd connect-device-server
npx --yes @redocly/cli@2.91.0 lint docs/contracts/openapi.yaml --extends minimal
```

预期 OpenAPI 校验通过。使用 `--extends recommended` 会提醒填写许可证，本项目尚未选择许可证。可将 [openapi.yaml](contracts/openapi.yaml) 导入支持 OpenAPI 3.1 的本地工具，按 `operationId` 找到请求样例、HTTP 状态和响应模型。

### 复现设备与 MCP 契约测试

在仓库外新建一个临时目录。把下列内容保存为该目录的 `check.cjs`。在**仓库根目录**运行后面的命令，脚本只读取契约和样例，无需启动服务器。若更新了契约，同时维护正反例和预期数量。

```js
const fs = require('node:fs')
const assert = require('node:assert/strict')
const Ajv = require('ajv/dist/2020')
const ajv = new Ajv({ allErrors: true })
require('ajv-formats')(ajv)
const read = path => JSON.parse(fs.readFileSync('docs/contracts/' + path, 'utf8'))
const frame = ajv.compile(read('device.schema.json'))
const valid = read('examples/device.json')
const invalid = read('examples/device.invalid.json')
for (const item of valid) assert(frame(item), ajv.errorsText(frame.errors))
for (const item of invalid) assert.equal(frame(item), false)
const { tools } = read('mcp-tools.json')
const pairs = read('examples/mcp.json')
assert.equal(new Set(tools.map(t => t.name)).size, tools.length)
assert.deepEqual(pairs.map(p => p.request.params.name), tools.map(t => t.name))
for (const { request, response } of pairs) {
  const tool = tools.find(t => t.name === request.params.name)
  const output = response.result.structuredContent
  assert.equal(request.id, response.id)
  assert(ajv.validate(tool.inputSchema, request.params.arguments), ajv.errorsText())
  assert(ajv.validate(tool.outputSchema, output), ajv.errorsText())
  assert.deepEqual(JSON.parse(response.result.content[0].text), output)
  if (tool.name === 'list_devices') continue
  const job = valid.find(f => f.type === 'request' && f.tool === tool.name)
  const { deviceId, ...args } = request.params.arguments
  assert.equal(deviceId, pairs[0].response.result.structuredContent.devices[0].id)
  assert.deepEqual(job.arguments, args)
  assert.deepEqual(valid.find(f => f.type === 'result' && f.requestId === job.requestId).result, output)
}
console.log('OK', valid.length, 'valid,', invalid.length, 'invalid,', pairs.length, 'tools')
```

Linux 或 macOS 示例，假定脚本已保存在 `$HOME/connect-check/check.cjs`。

```sh
npm install --prefix "$HOME/connect-check" --ignore-scripts --no-audit --no-fund ajv@8.20.0 ajv-formats@3.0.1
node "$HOME/connect-check/check.cjs"
```

Windows PowerShell 示例，假定脚本已保存在用户主目录下的 `connect-check` 文件夹中。

```powershell
npm.cmd install --prefix "$HOME\connect-check" --ignore-scripts --no-audit --no-fund ajv@8.20.0 ajv-formats@3.0.1
node "$HOME\connect-check\check.cjs"
```

本版预期输出为 `OK 12 valid, 7 invalid, 4 tools`。验证器逐帧检查格式，并将成功调用中的设备参数、设备结果与 MCP 输出逐个对照。消息时序、身份与超时仍需[集成测试](TESTING.md)。

### 后端基线构建、测试与启动

后端位于 `backend/`（Java 25 / Spring Boot 4.2.0 / Maven Wrapper）。构建与 Web 测试不需要数据库；提供 `TEST_DB_*` 时还会运行真实 PostgreSQL 的中断/恢复集成测试，否则跳过该测试：

```sh
./backend/mvnw -B -ntp -f backend/pom.xml test
```

真库集成测试默认使用 `127.0.0.1:5432` 上的 `connect/connect/connect`，可用 `TEST_DB_HOST`、`TEST_DB_PORT`、`TEST_DB_NAME`、`TEST_DB_USER`、`TEST_DB_PASSWORD` 覆盖。测试覆盖真实数据库就绪、连接中断后的 503 与恢复后的 200。

Flyway 迁移使用独立凭据，应用启动不自动迁移：

```sh
export FLYWAY_URL=jdbc:postgresql://localhost:5432/connect
export FLYWAY_USER=connect
export FLYWAY_PASSWORD=change-me
./backend/mvnw -B -ntp -f backend/pom.xml flyway:migrate
```

启动要求以下环境变量：

- 必填：`PUBLIC_URL`（公网必须为 HTTPS 源；`localhost` 允许 HTTP；不得含路径、查询或片段）、`DB_PASSWORD_FILE`、`OAUTH_CLIENT_SECRET_FILE`、`PAIRING_HMAC_KEY_FILE`。密钥文件内容不得为空，也不得提交到仓库。
- 默认值：`REGISTRATION=first`、`TRUST_PROXY_HOPS=0`、`AUDIT_RETENTION_DAYS=30`、`DB_HOST=db`、`DB_PORT=5432`、`DB_NAME=connect`、`DB_USER=connect_app`、`DB_POOL_MAX=10`。

配置在启动时校验，缺失或非法会以非零状态退出并输出可读原因。应用连接使用 `DB_*` 与密钥文件；执行 Flyway 迁移后再构建并启动：

```sh
./backend/mvnw -B -ntp -f backend/pom.xml -DskipTests package
java -jar backend/target/connect-device-server-0.0.0-SNAPSHOT.jar
```

服务监听 3000 端口，就绪检查为 `GET /health/ready`。`/health/ready` 只接受回环或私网来源；配置 `TRUST_PROXY_HOPS` 后，经可信代理转发的公网客户端返回 403，公网入口仍须由反向代理拒绝该路径。浏览器写请求除文档列出的协议端点外必须带匹配 `PUBLIC_URL` 的 `Origin` 与 `X-Connect-Device: 1`。

### 前端工程

前端位于 `frontend/`（React 19.3.1、TypeScript 7.0.2、Vite 8.4.3、React Router 7.18.7），当前只有占位壳与 smoke test，页面待实现。构建、测试和 lint 在仓库根目录运行：

```sh
npm ci --ignore-scripts --no-fund
npm --workspace @connect-device-server/frontend run build
npm --workspace @connect-device-server/frontend test
npm --workspace @connect-device-server/frontend run lint
```

依赖版本固定在 `frontend/package.json` 并由根 `package-lock.json` 锁定；组件库与状态管理工具尚未选定。页面开发只修改 `frontend/**`；新增依赖需同时提交锁文件变更。

## 2. 如何并行开发

| 工作方向 | 首先使用 | 实现约束 |
| --- | --- | --- |
| React 管理台 | `getConfig`、`getMe`、`login`、`listDevices` 示例 | 用模拟响应实现未登录、空列表、在线、离线、加载失败五种状态。让浏览器持有 Cookie |
| 账号和设备 API | [Web 契约](contracts/README.md) | 显式划分公开与登录路由，服务层从会话取用户 ID。用两个不同所有者的样例验证隔离 |
| 电脑客户端 | [设备协议与样例](contracts/device.md) | 先做握手和状态返回，按真实网络模拟断线、延迟和换线。只执行已识别的工具 |
| MCP 适配 | [工具清单](contracts/mcp-tools.json) | 用固定设备结果分别测试正常、离线和授权撤销。确认协议错误、工具错误与 HTTP 错误分层 |
| 发布工程 | [部署手册](DEPLOYMENT.md) | 在干净环境构建、校验健康探针、确认存储持久化、演练恢复 |

建议每个开发者使用隔离的测试账号与本机模拟设备。示例域名没有运行服务，请勿向其发送请求。模拟服务只能使用虚构数据，签入变更前检查暂存内容。

## 3. 实现顺序与完成信号

1. **项目基线**　记录后端、数据库、依赖管理和构建版本的决策，加入可重复构建、数据库迁移和就绪检查。将首次启动命令补到首页。
2. **账号**　注册、登录、退出、恢复和会话管理通过 U01、U02。至少两个用户可同时登录。
3. **设备**　配对码原子兑换、客户端握手、设备列表和解绑通过 D01、D02。在没有 ChatGPT 时即可验证。
4. **授权与调用**　接通发现、授权、同意页、令牌撤销和两项基础工具。通过 A01、A02、M01、L01 后再接真实 ChatGPT。
5. **自托管发布**　通过 O01 的全新部署与恢复演练。提供实际镜像标签、配置示例和升级步骤。
6. **可选扩展**　F01 仅在决定发布文件共享时实施。关闭开关时同样需验证工具不可调用。

## 4. 仓库组织建议

当前根目录有 README、安全说明、`docs/`、Java/Maven 后端与 npm 契约工具工作区。以下为 [ADR-002](adr/0002-backend-java.md) 已批准的目标布局。

```text
backend/            Java 25 / Spring Boot 4.2.0（Maven），src/main/java 按模块划分
backend/src/main/resources/db/migration/ Flyway 版本化 SQL 迁移
frontend/           React 页面、API 适配层、组件和测试
scripts/            契约校验与可复现验证脚本
package.json        npm（契约校验与前端工作区）
package-lock.json   根目录唯一 npm 锁文件
.github/workflows/  CI 构建、测试与契约门禁
deploy/             反向代理和运维配置示例
docs/contracts/     冻结接口格式、协议说明和跨端样例
compose.yaml        自托管入口
```

桌面客户端可独立维护，并固定引用服务端仓库的契约提交。#2 固定 Node 与 npm 版本（契约工具与前端）及根 package-lock.json；后端使用 Java 25、Maven Wrapper 与 Spring Boot BOM。框架升级必须重新跑授权和协议互操作测试。契约、Flyway 迁移与后端基线的验证命令已由 CI 执行；MCP/OAuth 互操作仍为 UNVERIFIED。

## 5. 提交变更

以新增一个状态字段为例，先确定单位和缺失语义，再检查设备结果 Schema、工具输出 Schema、正反例、展示逻辑和测试矩阵。当前为严格对象模型，直接新增字段会使旧客户端拒绝消息。

- 每个变更说明关联场景编号、影响的调用方、版本与回退方式。涉及数据库时附迁移前后约束和恢复策略。
- 先在分支跑本页校验，再执行受影响模块的测试。提交前执行 `git diff --cached --check` 和 `git diff --cached --stat`。
- 合并请求写清已验证项、未验证项和复现步骤。不要上传真实配置、授权回调参数、电脑名称、凭据或未脱敏的截图。
- 评审重点为跨账号隔离、重复请求、超时、断线恢复、权限撤销与文档同步。安全问题按[安全说明](../SECURITY.md)处理。

## 6. 自动化与公开发布工程

静态契约校验脚本位于 `scripts/contracts/`，锁文件已提交；GitHub Actions 在 push 和 pull_request 时运行 OpenAPI lint、Schema 正反例、MCP 与设备样例交叉校验、依赖审计、Flyway 真库迁移校验（首次与重复执行幂等）、schema 断言、Java/Maven 后端构建/单元测试/真库集成测试，以及前端 build/test/lint。前端页面、秘密扫描与 MCP/OAuth 互操作原型仍待实现。

框架与构建版本已固定；MCP 双协议和 OAuth 最小互操作原型仍须在正式接入前完成。设备客户端可独立仓库维护，但发布时必须固定契约 SHA，并以[客户端矩阵](CLIENT.md)记录实际测试结果。公开运营所需的增量契约先评审再编码。尚未决定许可证，不默认套用任何开源许可证。
