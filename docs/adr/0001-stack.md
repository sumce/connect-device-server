# ADR-001：Node.js / TypeScript 实施基线

> **已被取代**：维护者于 2026-12-14 确认后端改用 Java / Spring Boot；当前实施基线见 [ADR-002](0002-backend-java.md)。本文件仅作为历史决策记录保留。

状态：已批准（2026-12-14，PR #5）；关联 #1。依据维护者评论 [7680273156](https://github.com/sumce/connect-device-server/issues/1#issuecomment-7680273156)。

## 1. 唯一推荐：语言、框架和 MCP

采用 Node.js 24.24.0 LTS（维护期至 2028-04-30）、TypeScript 5.9.3（strict、ESM / NodeNext）、Express 5.3.0，React 同源静态页面，单实例模块化单体。选择已发布版本作为原型基准，不宣称为永远最新；#2 检查安全更新并记录任何版本调整。统一 JS 工具链便于连接器执行者阅读和修改文本、通过 CI 反馈，不需要两套构建生态。性能优势属于推断而非实测。

MCP 使用官方 TypeScript SDK v2 的 @modelcontextprotocol/server 2.5.0、对应 @modelcontextprotocol/client 2.5.0 用于测试；由 SDK 处理 JSON-RPC 与 Streamable HTTP，不自行编写协议栈。HTTP 入口已核实（[研究记录 0001](../research/0001-mcp-sdk.md)）：2.5.0 根导出包含 `createMcpHandler`，配合 `legacy: 'stateless'` 在同一 `/mcp` 上承载 2025-era 与 2026-07-28 两代协议；HTTP handler 可复用，但 `McpServer` 实例必须每请求新建。跨字段约束无法用标准 JSON Schema 表达，须在应用层独立校验；`GET 405`、通知 `202` 与错误分层由 SDK 提供。真实双协议互操作仍为 UNVERIFIED，须以 Inspector 与真实 ChatGPT 工作区验证。应用层在 SDK 前检查 Origin/Host、请求大小、HTTP OAuth 挑战。只公开基础两个工具；扩展开关关闭时不能列出或调用文件工具。原始 Schema 只读，Ajv 验证输入和输出；SDK 若无法原样表示封闭 Schema，使用其低层注册能力和独立校验，不能更改契约。

WSS 采用 ws 8.x，绑定设备身份和 connectionId，限制帧/队列/并发，异步等待与超时；认证、授权、审计均为明确的应用模块。#2 对非框架依赖选择经过安全检查的确切 patch 并锁定，不安装没有实际调用的库。本单没有安装任何依赖。

文档依据（非运行证据）：[Node 生命周期](https://github.com/nodejs/Release)、[Node 24.24.0](https://nodejs.org/en/blog/release/v24.24.0)、[Express 版本](https://www.npmjs.com/package/express?activeTab=versions)、[TypeScript 5.9.3](https://github.com/microsoft/TypeScript/releases/tag/v5.9.3)、[MCP v2 包](https://www.npmjs.com/package/@modelcontextprotocol/server)、[双版本指南](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28)。SDK 文档给出的能力并非本服务的测试结果。

## 2. 数据库、迁移和事务

保留关系数据库 PostgreSQL，固定初始版本 17.12（[发布说明](https://www.postgresql.org/docs/release/17.12/)，17 系列有成熟维护窗口）。用 pg 8.x 的 Pool 和 node-pg-migrate 9.x（初始候选 9.0.1；评审提供的 peerDependencies 为 pg >=4.3.0 <9.0.0，与 pg 8.x 兼容，U1 尚待实际核验）管理前向迁移，#2 锁定经检查的精确版本，#3 写首版迁移。采用参数化 SQL、显式事务、约束及索引，不引入 ORM，避免隐藏锁和 SQL 语义。UTC timestamptz、UUID、owner_id 复合外键/唯一约束；sessions 可展示 ID 与摘要分离、oauth_codes 与 oauth_tokens 分离、events.request_id 非空；全局唯一及级联约束按逻辑模型与机器契约实现。

初始 pool max=10（UNVERIFIED 容量假设），使用有限等待与连接/查询超时；事务必须在同一个 checked-out client 内执行，finally 释放；不跨设备网络请求持有事务。常规 READ COMMITTED：用户行锁串行配对及设备上限；注册 first 模式用事务级 advisory lock；码消费用带有效期/未消费谓词的条件更新或 DELETE RETURNING；令牌轮换锁 grant 行并原子消费旧摘要、插入新摘要，复用时撤销并提交后才返回错误；授权撤销与关联变更原子化。统一锁顺序，死锁/序列化失败有限重试（仅可重放的事务）。所有网络返回在提交之后；返回设备结果前再查权限。迁移账号独立于运行账号，迁移锁避免并行执行，不能让两个不同迁移框架同时管理生产库。

不采用 SQLite：单进程低运维开销是优势，但高并发刷新、配对、公开注册及写审计的锁竞争与备份/恢复路径需额外证明；PostgreSQL 已与既有模型、部署设计一致。旧 Node/Express/SQLite 实现被删除的原因是契约不匹配，不是语言本身不可用；不得恢复其旧路由、Cookie、Problem 或 Event 语义。

## 3. OAuth 与资源服务器

唯一推荐 OAuth 授权服务器使用成熟 oidc-provider 9.16.1（[发行记录](https://oidc-provider.dev/changelog/)），关闭动态注册、非 MVP grant、默认开发交互及不需要的公开能力；应用提供严格预注册、会话/同意 UI、设备集合绑定及持久 adapter，路由及元数据保持 oauth.md 原文。库负责标准授权码、S256 PKCE、客户端验证、资源指标及标准错误；应用确保 client_secret_post、精确 redirect_uri、resource、iss、state、60 秒授权码、900 秒 access token、30 天绝对 grant 到期、每次刷新轮换及复用整 grant 撤销。资源服务器使用应用级 opaque bearer 摘要查询中间件（不是自行实现 MCP），以数据库当前授权为准，不缓存允许结果、不使用不可即时撤销的 JWT 替代。缺凭据/错误 scope 返回契约的 401/403 挑战；只有在明确启用工具级模式才允许匿名静态发现，执行工具始终认证。

已核实的行为（[研究记录 0002](../research/0002-oidc-provider.md)）：授权码兑换没有原生事务边界，`consume` 的返回值不被 SDK 检查，必须用条件更新并对失败抛错；刷新轮换出的新 refresh token 沿用旧 token 的 scope，而 access token 取本次请求 scope，因此「权限只能缩减」必须由业务 Grant 记录维护 current scope 并在刷新事务中原子更新，不能依赖库；默认端点（`/me`、`/session/end`、`/request`、`/interaction/:uid`、`/jwks`）会在默认实现里出现，须显式关闭并自备 discovery 文档。

关键风险（UNVERIFIED）：provider 默认的 OIDC session、交互重定向、adapter token 存储、consume/轮换在并发下的事务边界仍可能在真实数据库上不满足本项目的一次性 React consent、只存摘要、原子消费/复用撤销及固定授权期限；不能直接启用默认内存 adapter、接受明文 token 持久化、让 OIDC 默认 scope/额外字段改变冻结接口。原型须验证并发刷新、重放和撤销的回滚与提交行为；仅靠库的合规声明不能证明。若公开扩展点无法在一个数据库事务内实现要求，停止实现并提交具体失败证据给维护者。备选为有独立安全评审的精简 OAuth 授权码适配实现（仍利用成熟密码学与协议校验工具），或退回 Java/Spring Authorization Server 并重审架构；不通过替换契约、弱化验证或自行决定换栈规避。

密码 Argon2id（优先 Node crypto 异步实现，检查所选版本 API/稳定性），每密码独立盐、存参数；以 OWASP 最低建议为测试起点，不采用快速哈希代替密码哈希。限制同时哈希请求和内存开销。高熵随机 token 只存摘要，配对码独立 HMAC 密钥，定时安全比较；所有凭据类型隔离，日志/代理不记录敏感头、正文或回调。安全与 OAuth 真实互操作均 UNVERIFIED。

## 4. 构建、运行与验证

单根 npm workspaces + package-lock.json；固定 Node 版本（.node-version）、npm 精确版本（#2 以所选 Node 随附 npm --version 为基准写入 packageManager 和 CI），直接依赖 exact、npm ci；TypeScript 编译而非生产动态转译，node:test + 原生 fetch/SDK 做单元及集成测试。前端 React/Vite 仍按独立选型固定。多阶段 Debian slim 镜像 node:24.24.0-bookworm-slim，生产只含编译产物、静态前端、生产依赖；非 root，固定平台与 manifest digest，不把 devDependencies、数据库或秘密放进应用镜像。迁移 CLI 在 migrate 镜像中实际调用。PostgreSQL 镜像 postgres:17.12-bookworm（标签与架构可用性待检查）。

没有已实现的构建文件、镜像、CI 或可运行服务。本次不报告任何编译、耗时、内存或镜像体积实测；如下命令为 #2/#3 及互操作原型建立后执行的验证合同，脚本名为约定，不声称现在存在。所有 CI 输出应脱敏；成功以退出码、断言和报告为准，而非复制预期文本。

### U1 — 版本、构建与 CI 反馈（UNVERIFIED）

在干净 checkout（同一架构、runner 和依赖缓存策略）运行：

```sh
node --version
npm --version
npm view express@5.3.0 version
npm view typescript@5.9.3 version
npm view @modelcontextprotocol/server@2.5.0 version engines peerDependencies exports
npm view @modelcontextprotocol/client@2.5.0 version engines
npm view oidc-provider@9.16.1 version engines
npm view pg@8 version
npm view node-pg-migrate@9.0.1 version engines peerDependencies
npm ci
node --input-type=module -e 'import * as sdk from "@modelcontextprotocol/server"; console.log(Object.keys(sdk).sort()); console.log("createMcpHandler:", typeof sdk.createMcpHandler)'
npm run build
npm test
npm run validate:contracts
npx --yes @redocly/cli@2.91.0 lint docs/contracts/openapi.yaml --extends minimal
npm audit --omit=dev
```

期望：版本与锁文件一致，node-pg-migrate 9.0.1 的 pg peer 范围包含所锁 pg 8.x；MCP 真实 import 在声明 SDK 依赖的 workspace 中执行（必要时切换至 backend/），输出实际导出及候选 API 类型。只有实际导出和类型声明支持所选 HTTP 入口，且最小无状态原型通过 U2 双协议测试，才可采用该入口；若 createMcpHandler 不存在，不宣称支持，改用经过同样验证的官方入口，若无符合契约的入口则提交维护者裁决。无编译错误、测试全绿，契约校验精确输出 OK 12 valid, 7 invalid, 4 tools；Redocly 退出 0；无未处置高危/严重漏洞。CI 另用临时副本破坏一个正例、确认校验退出非零，不提交改坏样例。记录冷缓存和热缓存各 5 次 npm ci/build/test 的 /usr/bin/time -v 输出和 GitHub Actions job duration；对 Java 比较组使用同一 runner、同等功能的 Maven Wrapper clean verify（冷缓存/热缓存分别测），记录中位数与范围，不能先声称 Node 更快。

### U2 — 数据库、OAuth、MCP 与安全（UNVERIFIED）

```sh
docker compose config --quiet
docker compose up -d --wait
npm run test:integration
npm run test:interop
```

#2 约定脚本接口，后续实现补充测试。期望：空库迁移成功、重复迁移无变更；双账号隔离、首次注册/配对并发仅一个获胜；原子码消费，刷新复用撤销整 grant，错误 resource/PKCE/回调/客户端均拒绝；数据库无明文凭据；改密/恢复后旧会话及授权失败；撤销后在途设备结果不交付；数据库故障 fail closed；分别通过两版 MCP 生命周期、工具列表、Schema、HTTP 挑战、工具级挑战（若启用）、错误分层和权限测试；模拟设备离线、超时、换线与共享关闭。密码哈希参数及限并发需经安全评审与目标容器测试。CI 报告必须明确各断言通过，不是仅容器启动。另用 Inspector 及真实 ChatGPT 工作区完成 A01/A02/M01/L01；未通过前不得声明兼容。

## 5. 初始资源预算、镜像体积和启动顺序

这是设计预算，不是测得的用量。单实例应用容器暂设 512 MiB 上限，其中 V8 old-space 上限 256 MiB，其余留给 Buffer、TLS/WSS、线程池、Argon2 与 native allocations；数据库 512 MiB，shared_buffers 初始 128 MiB、连接池 10，另预留宿主/代理 512 MiB，建议测试起点总 1.5 GiB（不含镜像磁盘空间）。目标：应用与数据库各在 512 MiB 上限内无 OOM，逐级增加至公开托管设计的 1000 活动连接、200 在途请求，超过容量明确拒绝；未达标不得开放注册。先测真实负载再调整预算，不承诺 1.5 GiB 足以生产运行。冷启动暂定工程验收目标：镜像已拉取、空测试库首次部署到 ready 不超过 60 秒；已有库应用重启到 ready 不超过 15 秒。均 UNVERIFIED，不是 SLA。记录 DB 镜像本地大小和 registry 压缩层体积（不同口径）、应用镜像同口径；不虚报 MB 数字。

db 健康检查 pg_isready → migrate 一次性服务成功 → app 启动 → /health/ready 实际数据库查询成功。数据库只在内部网络，持久卷与 secrets 独立，禁止将删除生产卷作为回退。连接池有限、超时明确、数据库故障就绪 503 并停止签发/下发。

### U3 — 容量、镜像体积、冷启动（UNVERIFIED）

在专用隔离测试项目，后续 Compose 实现具有 db、migrate、app 服务，固定 image digest 和 runner 规格后执行（不要在生产执行）：

```sh
docker compose -p cds-adr build --pull
docker compose -p cds-adr pull db
docker image inspect postgres:17.12-bookworm --format '{{.Size}}'
docker buildx imagetools inspect --raw postgres:17.12-bookworm
docker compose -p cds-adr images
/usr/bin/time -p docker compose -p cds-adr up -d --wait
docker compose -p cds-adr ps
docker stats --no-stream $(docker compose -p cds-adr ps -q)
docker compose -p cds-adr exec -T db pg_isready
/usr/bin/time -p sh -c 'docker compose -p cds-adr restart app && docker compose -p cds-adr up -d --wait'
npm run test:load
docker stats --no-stream $(docker compose -p cds-adr ps -q)
```

采样间隔 1 秒，在空闲、逐级负载、集中重连与哈希并发下记录 cgroup memory.current / memory.peak、CPU、应用 RSS、连接数、请求延迟、错误率及 OOM 状态（docker inspect）；记录每轮启动时间、镜像 Size 字节和所测平台 manifest 的压缩 layers[].size 总和。每种冷/热启动至少 5 轮，空库轮使用独立新测试卷，不触碰生产卷。CI 期望 ready 返回 200，数据库未就绪时 503；上述预算/目标达成，超限可控、无 OOM，结果附原始脱敏报告；失败报告实际数据，不将缺失采样当作零。CI 虚拟机数据不代表目标自托管硬件。

## 6. 替代方案、差异及同步范围

- Java 25 LTS / Spring Boot 4.x / Spring Security / Spring AI / Maven / PostgreSQL / Flyway：成熟 JVM 与 OAuth 安全生态、强类型、事务管理是优点；Java 官方 SDK 也有双版本能力（[参考](https://java.sdk.modelcontextprotocol.io/2.2.0/overview/)），但需另验证 Spring AI 与 Boot 4 的版本组合及无状态 HTTP。相比 Node/TS 的统一前后端工具链，额外的 JDK、Maven、BOM 和封装层增加维护与 CI 诊断路径。两栈均能由连接器提交文本并通过 CI 构建；Node 并非唯一可用。CI 时长/内存/冷启动未实测（U1/U3）；不能据此断言 JVM 不达标。否决理由为维护者明确方向、工具链统一与直接使用官方 TS 双版本 SDK，非虚构性能差距。
- Node/TS + SQLite：否决理由见 §2。保留 PostgreSQL 不代表保留原 Java/Flyway 实施。
- Node/TS + 自写 MCP / 完全手写 OAuth 或默认 JWT：否决理由是重复协议、授权和安全边界实现，增加审计与互操作风险；JWT 不天然满足立即撤销。oidc-provider 适配风险见 §3，若验证失败由维护者裁决，不承诺库必然可行。
- 多实例、Redis、外部授权服务：当前无容量证据或额外运维批准；跨节点 WSS 路由、撤销广播、外部同意页/资源绑定需另议，首版不引入。

与旧提案逐项差异：Java→Node/TS，Spring Boot→Express，Spring AI→官方 TS SDK，Spring Security→oidc-provider + 资源授权服务，Maven/BOM→npm workspaces + lockfile，Flyway→node-pg-migrate；保留 PostgreSQL、React、Compose、单体拓扑和原关系/事务约束。协议、路由、Cookie、Problem、审计 Event、改密/恢复语义均不变。

同步清单：README 已决定方向/待评审、ARCHITECTURE 选型表及技术基线、DEVELOPMENT §4、DEPLOYMENT PostgreSQL/DB_* 与启动顺序、CLIENT 服务器选型交叉引用、PRODUCT 后端存储表。其他设备协议、拓扑、文件扩展及公开运营提案并非本单批准范围；冻结 docs/contracts/** 中的协议提案原样保留。用 git grep -nE '提案|待评审|Java|Spring|Flyway|Maven' 检查全部文档，旧技术仅允许作为 ADR 中被否历史或冻结协议参考；未批准的状态须保留。用 git diff --name-only main...HEAD -- docs/contracts/ 确认无输出。

## 7. 连接器-only 执行者、回退及批准

连接器能提交分支、读取 PR、CI 运行状态/日志与工件；#2 配置 push/PR 门禁、锁文件生成与审查流程后，构建、单测、契约校验、数据库和模拟互操作可通过 CI 完成。若连接器无法生成可靠 lockfile，维护者在干净环境执行 npm install --package-lock-only，审阅并提交真实锁文件，或使用经维护者批准的 CI 生成工件再提交；禁止手编假锁或绕过 npm ci。没有 CI 前这些项目均 UNVERIFIED；本单不创建 workflow。真实 ChatGPT OAuth 回调、实际 Windows/Linux/macOS 设备、目标部署 TLS/反代、目标主机容量、备份恢复及安全审核需维护者在有相应授权和环境时执行，不在公开 CI 暴露真实凭据。保存脱敏命令、退出码、输出和对应 commit SHA。

若 SDK 双版本或 OAuth adapter 原子语义无法满足冻结契约、安全审查失败，或实测预算无法在合理调优后达成，暂停相关实现并提出证据与两个候选方案供维护者决定。ADR 未合并时关闭 PR 即可回退；合并后使用 git revert 对应提交（不改历史），后续若已有迁移需独立备份/恢复方案，不能简单回退镜像或删除持久卷。维护者已于 2026-12-14 批准 ADR（PR #5），#1 已关闭；#2、#3、#4 按里程碑与依赖继续推进。

本次仅以公开文档与仓库内容做静态评估；U1、U2、U3 三组实测未完成。冻结契约影响：无。
