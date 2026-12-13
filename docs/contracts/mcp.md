# MCP 工具与调用契约

[接口目录](README.md) · [授权流程](oauth.md) · [完整工具定义](mcp-tools.json) · [成功报文](examples/mcp.json)

## 传输约定

草案以 [MCP 2025-11-25 Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 为联调基线。协议日期在 `initialize` 协商，实际支持版本以最终 SDK 和互操作测试为准。

- 单一端点 `https://connect.example.com/mcp`。每条 JSON-RPC 消息各发一次 POST，指定 `Content-Type: application/json`、`Accept: application/json, text/event-stream` 与 OAuth Bearer 令牌。存在 Origin 时校验允许列表。
- 客户端 `initialize` 后发送 `notifications/initialized`，后续请求携带协商的 `MCP-Protocol-Version`。服务端声明 `tools` 能力，基础版不保留 MCP 会话，不签发 `Mcp-Session-Id`。
- 服务端对请求返回 JSON，对接受的通知返回空 `202`。首版不提供服务器主动事件流，GET 返回 `405` 和 `Allow: POST`。
- 客户端先调用 `tools/list` 再 `tools/call`。`mcp-tools.json` 是完整扩展启用时的 `result` 对象。基础版只发布前两个工具。每个工具在 `_meta.securitySchemes` 标明所需 OAuth 权限，服务端逐次独立校验。

## 四个工具

| 名称 | arguments | 权限 | 结果 |
| --- | --- | --- | --- |
| `list_devices` | 空对象 | `devices:read` | 仅列出当前授权内仍属于本人的设备，含离线设备 |
| `get_device_status` | `deviceId` | `devices:read` | 实时平台、架构、逻辑核心数、总内存、可用内存和开机秒数 |
| `list_shared_files` | `deviceId` | `devices:read files:read` | 最多 50 个共享项的 ID、展示名和字节数 |
| `read_shared_file` | `deviceId`、`fileId` | `devices:read files:read` | 单个已共享 UTF-8 文本的 `text` |

设备 ID 从 `list_devices` 取得。重名时请用户根据平台或 ID 确认。不得从设备名推测 ID，也不得在请求失败时自动切换到其他设备。内存单位 MiB，向下取整。可用内存不得大于总内存。`fileSharing` 对 MCP 调用方表示当前设备在线、本机允许、扩展启用且授权具有文件权限。

### 一次成功调用

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "get_device_status",
    "arguments": {"deviceId": "10000000-0000-4000-8000-000000000001"}
  }
}
```

服务端删除路由字段 `deviceId`，生成独立 `requestId`，向对应的[设备连接](device.md)发送请求。验证设备结果与工具的 `outputSchema` 后，按 [MCP 工具规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) 同时提供结构化数据及其 JSON 文本。完整结果见[第二组样例](examples/mcp.json)。

### 失败分层

无效身份和权限使用 [OAuth HTTP 状态码](oauth.md)。不存在的 JSON-RPC 方法使用 `-32601`，未知工具或错误的调用结构使用 `-32602`。合法工具的业务失败返回 `isError: true`。错误文本以稳定错误码开头，不伪造成功输出。

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "isError": true,
    "content": [{"type": "text", "text": "DEVICE_OFFLINE 设备离线，请在电脑上打开客户端后重试。"}]
  }
}
```

| 条件或设备错误码 | 工具结果码 | 调用方处理 |
| --- | --- | --- |
| 不存在、未获该设备授权 | `DEVICE_NOT_FOUND` | 刷新授权设备列表 |
| 未就绪、连接关闭或替换 | `DEVICE_OFFLINE` | 检查客户端连接 |
| 并发达到上限 | `DEVICE_BUSY` | 稍后重试 |
| 超过 10 秒 | `DEVICE_TIMEOUT` | 结束本次调用，提示检查网络 |
| `NOT_SHARED` | `NOT_SHARED` | 共享已取消或 ID 无效，重新列出共享项 |
| `LOCAL_DENIED` | `LOCAL_DENIED` | 提示本机用户检查权限，停止重试 |
| `UNAVAILABLE`、`UNSUPPORTED` | 同设备错误码 | 提示暂不可用或需升级客户端 |
| `TOO_LARGE` | `TOO_LARGE` | 提示选择更小的文本，不截断 |
| 设备结果不符合约定 | `INVALID_DEVICE_RESULT` | 丢弃原始结果，记录追踪 ID |

## 文件扩展的边界

本机只接受用户逐项选择的普通 `.md` 和 `.txt` 文件。每项最多 32 KiB，即 32,768 个 UTF-8 字节。客户端与网关均校验字节上限，JSON Schema 的字符数限制只是补充。本机将 `fileId` 映射到已批准文件，每次读取复核文件身份、类型和共享状态。文件被替换、变成链接或取消共享时使旧 ID 失效。重新共享生成新 ID。

输入不接受路径、URL 或通配符。文件名和正文只作为数据传递，不能指挥工具继续访问其他资源。服务端不存储正文或在日志中记录文件名。授权页须说明内容将传给 ChatGPT，撤销仅能阻止后续访问。

## 真实 ChatGPT 联调条件

按照 [OpenAI 接入与测试指南](https://developers.openai.com/plugins/deploy/connect-chatgpt/)，先使用 MCP Inspector 验证发现和调用，再在允许添加自定义 MCP 的工作区配置连接。此部署方案使用公网 HTTPS `/mcp`，在 ChatGPT 选择 OAuth 和预注册客户端，核对回调地址后进行授权。更新工具元数据后刷新连接并在新会话测试。公开 HTTPS 与官方支持的私有隧道是不同接入方式，本草案只覆盖前者。
