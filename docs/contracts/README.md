# 接口契约 v1 · 评审稿

[项目首页](../../README.md) · [开发手册](../DEVELOPMENT.md) · [测试清单](../TESTING.md)

这些文件定义各端共同评审的目标行为，尚未对应线上版本。示例域名、令牌和账号均为虚构值。

| 接口边界 | 数据格式 | 行为与样例 |
| --- | --- | --- |
| React、客户端配对 → 服务端 | [OpenAPI 3.1.1](openapi.yaml) | 本页及 OpenAPI 内嵌请求和响应 |
| 客户端 ↔ 服务端 | [JSON Schema 2020-12](device.schema.json) | [连接生命周期](device.md) · [正例](examples/device.json) · [反例](examples/device.invalid.json) |
| ChatGPT ↔ 授权服务器 | OAuth 授权码、PKCE S256 | [授权契约](oauth.md) |
| ChatGPT ↔ MCP 资源服务器 | [tools/list 结果](mcp-tools.json) | [工具调用](mcp.md) · [请求与响应对](examples/mcp.json) |

字段名、类型、必填项和枚举以机器契约为准。调用顺序、授权检查、事务和超时以对应协议文档为准。冲突应在同一变更中修正，不能靠其中一端自行猜测。

## Web API 约定

- 路径区分大小写。时间使用带 `Z` 的 RFC 3339 UTC 时间戳，ID 为 UUID 字符串。请求正文采用 UTF-8 JSON。空成功响应使用 `204`，不要解析响应体。
- 公开请求见 OpenAPI 的 `security: []`。其他 Web 请求使用服务端会话 Cookie。登录后更换会话 ID。`GET /api/v1/me` 用于恢复页面登录态，`401` 转登录页。
- 浏览器所有写操作包含 `Origin` 和 `X-Connect-Device: 1`。服务端严格比对 `PUBLIC_URL` 的源，拒绝缺失或不匹配的源以及跨站预检。生产环境同源提供页面和 API。
- 原生客户端兑换配对码使用独立公开端点，凭一次性码校验，拒绝浏览器 Cookie。此例外只适用于 `POST /api/v1/pairings/redeem`。OAuth 和 MCP 走各自协议。
- 账号、授权、令牌、配对和设备响应设置 `Cache-Control: no-store`。请求不接收客户端自报的所有者 ID。
- 变更请求按当前状态执行。重复退出或取消配对仍返回 `204`。删除已不存在的资源返回 `404`。对其他账号的资源也返回 `404`。
- 系统每账号至多绑定 100 台设备。列表返回 `items`。审计按 `(at, id)` 降序，游标绑定账号和上一页末项。`nextCursor=null` 表示最后一页，默认 20 项，最多 100 项。

## 首次联调

以下是报文示意。先在 OpenAPI 查看 `register` 与 `login` 的示例，完成注册并保存仅返回一次的恢复码。登录后由浏览器保存 HttpOnly Cookie。后续管理请求使用该 Cookie，设备兑换使用独立 HTTP 客户端。

```http
POST /api/v1/pairings HTTP/1.1
Host: connect.example.com
Origin: https://connect.example.com
X-Connect-Device: 1
Cookie: __Host-cd_session=<web-session>
Content-Length: 0
```

```json
{
  "code": "K7TVM2QN6R",
  "expiresAt": "2026-12-14T08:05:00Z"
}
```

客户端先展示即将连接的域名和要发送的设备信息，由本机用户确认。兑换成功后将返回的 `deviceToken` 存入系统凭据存储，按[设备协议](device.md)连接。

```http
POST /api/v1/pairings/redeem HTTP/1.1
Host: connect.example.com
Content-Type: application/json

{"code":"K7TVM2QN6R","name":"书房电脑","platform":"windows"}
```

## 错误与重试

通用错误体仅用于 Web 和配对 API。前端按 `code` 分支，`message` 用于展示，`requestId` 用于定位一次请求。就绪探针的 `503` 单独返回 `{"status":"down"}`。

```json
{
  "code": "PAIRING_INVALID",
  "message": "配对码无效或已过期，请重新生成。",
  "requestId": "40000000-0000-4000-8000-000000000001"
}
```

| HTTP | code | 调用方动作 |
| --- | --- | --- |
| 400 | `INVALID_INPUT`、`PAIRING_INVALID`、`RECOVERY_INVALID` | 修正输入或重新开始一次性流程 |
| 401 | `INVALID_CREDENTIALS`、`SESSION_REQUIRED` | 核对登录信息或重新登录 |
| 403 | `ORIGIN_REJECTED`、`REGISTRATION_CLOSED` | 检查同源配置或注册策略 |
| 404 | `NOT_FOUND` | 刷新列表，停止访问该 ID |
| 409 | `NAME_TAKEN`、`LIMIT_REACHED` | 更换用户名或释放设备名额 |
| 410 | `CONSENT_EXPIRED` | 从 ChatGPT 重新发起授权 |
| 429 | `RATE_LIMITED` | 按 `Retry-After` 给出的秒数等待 |
| 500、503 | `INTERNAL_ERROR`、`UNAVAILABLE` | 保留追踪 ID。读操作可退避重试，变更操作先查状态 |

## 版本约定

草案号 `1.0.0-draft.1` 允许评审期间联动调整。正式 v1 后，删除字段、改变语义、要求新必填参数、改变鉴权要求或扩展封闭枚举都要评估兼容性。当前对象严格拒绝未知字段，新增字段也要协调读写端。破坏性变化使用新版 REST 路径、设备握手版本或新工具名，并给出旧版迁移期限。MCP 的协议日期与本项目接口版本分别管理。

## 公开运营契约边界

[公开运营设计](../PUBLIC_SERVICE.md)中的账号注销、暂停、设备凭据轮换、管理员权限和可配置配额属于后续契约扩展。当前 OpenAPI 与设备 Schema 保持原 v1 草案范围，不能把规划中的功能当作现有接口。公开前应更新机器契约、正反例、错误码和验收矩阵，并明确旧客户端的兼容性。
