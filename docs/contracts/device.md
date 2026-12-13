# 电脑客户端连接契约

[接口目录](README.md) · [帧结构](device.schema.json) · [完整会话样例](examples/device.json) · [无效消息](examples/device.invalid.json)

客户端仅主动向用户确认的服务建立连接。下列行为是 v1 提案。样例文件是按顺序排列的消息数组，线上每条消息独立发送。

## 1. 配对与解绑

1. 用户在 Web 调用 `POST /api/v1/pairings`。服务端从 `A-HJ-NP-Z2-9` 字符集合均匀生成 10 位码，保存摘要，有效期 300 秒。每次重新生成同时作废旧码。
2. 用户在客户端核对 HTTPS 源，输入配对码并确认设备名、平台。客户端向同一源调用 `POST /api/v1/pairings/redeem`，不得跟随跨源重定向。
3. 服务端在同一事务内检查码时效、设备上限、消费配对码并创建设备记录。并发兑换只能有一次 `201`。错误、过期和已消费的码统一返回 `400 PAIRING_INVALID`。
4. 客户端校验 `websocketUrl` 与配对站点主机及端口一致，协议为 `wss`，路径为 `/ws/v1/device`。`deviceToken` 只在兑换成功时返回一次。保存失败或响应丢失时，由用户在 Web 删除残留设备后重新配对。
5. 解绑立即撤销设备令牌、关闭连接、结束待处理请求并移除授权关联。重新配对分配新 ID，不能继承旧授权。仅暂停客户端则保留绑定。

## 2. 握手与在线判定

```http
GET /ws/v1/device HTTP/1.1
Host: connect.example.com
Authorization: Bearer <device-token>
Connection: Upgrade
Upgrade: websocket
Sec-WebSocket-Version: 13
Sec-WebSocket-Key: <generated-by-websocket-library>
```

升级前校验设备令牌。无效时返回 HTTP `401`。此入口仅供原生客户端使用，拒绝浏览器会话与带浏览器 Origin 的请求。不要将令牌放入 URL、子协议名称或日志。

| 阶段 | 发送方 | 消息与约束 |
| --- | --- | --- |
| 建连 | 客户端 | 升级后 5 秒内发送一次 `hello`，声明协议版本、客户端版本和本机是否启用共享 |
| 就绪 | 服务端 | 验证后分配 `connectionId` 并返回 `ready`，此时设备才在线 |
| 保活 | 服务端 | 每 25 秒发送 WebSocket Ping 控制帧，10 秒未收到对应 Pong 则关闭连接 |
| 换线 | 服务端 | 同设备新连接就绪后替换旧连接，旧连接未完成请求立即失败，旧连接关闭事件不能清除新连接 |
| 断线 | 双方 | `lastSeenAt` 取最后一次有效活动时间，从未就绪时为 `null`。重新连接重新握手 |

`fileSharing` 表示当前连接允许文件能力，变更后重新握手。本机关闭共享时先停止读取、取消待处理读取请求，再重连。离线设备对外显示 `fileSharing=false`。

## 3. 下发与返回

```json
{
  "type": "request",
  "requestId": "40000000-0000-4000-8000-000000000001",
  "tool": "get_device_status",
  "arguments": {},
  "timeoutMs": 10000
}
```

```json
{
  "type": "result",
  "requestId": "40000000-0000-4000-8000-000000000001",
  "tool": "get_device_status",
  "result": {
    "platform": "windows",
    "arch": "x64",
    "logicalCpus": 8,
    "totalMemoryMiB": 16384,
    "freeMemoryMiB": 6144,
    "uptimeSeconds": 7200
  }
}
```

- 只接收 UTF-8 文本消息。重组后每条最多 256 KiB。二进制用 `1003` 关闭，格式错误用 `1007`，超限用 `1009`。首次握手之外的消息必须符合当前状态及 [Schema](device.schema.json)。
- 由服务端生成唯一 `requestId`。MCP 参数中的 `deviceId` 仅用于路由，下发前移除。`list_devices` 由服务端查询，永远不会发送到电脑。
- 每条连接最多 8 个并发请求。服务端从开始派发时计时，至多 10 秒。客户端按 `timeoutMs` 控制本地任务。服务端发送 `cancel` 后，客户端应尽快停止对应任务，无需回复。
- 客户端每次只返回一个 `result` 或 `error`。网关核对连接、请求 ID 和工具名。乱序完成允许，重复、迟到、跨连接和已取消的响应一律丢弃，不能交付给下一次请求。
- 客户端错误码包括 `NOT_SHARED`、`LOCAL_DENIED`、`UNAVAILABLE`、`TOO_LARGE`、`UNSUPPORTED`。含义与用户提示见 [MCP 错误映射](mcp.md)。禁止返回本地绝对路径或堆栈。

## 4. 断开与恢复

| 事件 | 客户端动作 |
| --- | --- |
| 用户暂停或正常退出 `1000` | 停止重连，等待用户恢复 |
| 网络中断或服务重启 `1012` | 以 1、2、4、8、16、30 秒为上限，随机等待后重试，稳定运行 60 秒后重置 |
| `4001` 设备令牌撤销或升级前 `401` | 停止重试，清除失效凭据，提示重新配对 |
| `4002` 协议不兼容、握手超时或顺序错误 | 停止自动重试，展示版本和诊断信息 |
| `4003` 新连接已替换本连接 | 停止当前实例重连，避免多实例互相抢占 |

连接中断时不缓存待发任务，不在重连后重放。协议控制帧遵循 [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455)。

## 5. 跨平台实现及后续凭据维护

客户端支持范围、凭据存储、系统状态采集、发布签名及更新约束见[客户端设计](../CLIENT.md)。Linux 无桌面环境必须提供清晰的安全存储策略，不静默降级到可被其他用户读取的明文文件。状态采集使用可用物理内存口径，并对本机不可用值返回 UNAVAILABLE，不构造假数据。

现有 v1 设备协议不包含凭据轮换消息，也不允许远程执行通用命令。独立轮换 API 是公开运营扩展，须定义一次性签发、旧连接关闭、并发握手拒绝、响应丢失恢复和权限影响后再更新契约；当前使用解绑后重新配对。
