# Connect Device Server

让 ChatGPT 通过 MCP 连接你授权的电脑。你在 Web 管理台配对设备、选择权限，电脑客户端主动连接自托管服务。你可以随时撤销授权。

> **当前阶段 · 设计评审**　仓库首版提供开发手册、接口契约和联调样例。应用、客户端安装包和 Compose 编排尚未发布。当前可离线校验契约，尚不能启动服务或连接真实电脑。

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

**已确认实施基线**　维护者已指定 Node.js / TypeScript。推荐 Express、PostgreSQL、npm 与官方 MCP TypeScript SDK，详见 [ADR-001](docs/adr/0001-stack.md)。具体版本与互操作尚未验证；#2 起按 ADR-001 推进，U1–U3 的验证结果须回写 ADR。

**待评审**　设备协议细节、容量与可选共享能力。仓库暂未添加许可证。

## 官方托管与自托管

计划中的官方入口：https://connect-device.apps.aosa.me 。MCP 接入为 `/mcp`，设备通道为 `/ws/v1/device`。这些 URL 是部署目标，不代表已上线或通过 ChatGPT 审核。自托管通过 PUBLIC_URL 配置自己的 HTTPS 源，不依赖官方托管服务。

先交付两项只读工具，再完成真实客户端、公开运营验收和可选文件共享。公开注册与 ChatGPT 插件公开发布是两个独立里程碑。当前没有可运行镜像、安装包或已发布插件。
