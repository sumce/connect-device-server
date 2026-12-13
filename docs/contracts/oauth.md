# ChatGPT 授权契约

[接口目录](README.md) · [MCP 工具](mcp.md) · [账号与权限边界](../../SECURITY.md)

**提案**　首版让同一部署承担 OAuth 授权服务器和 MCP 资源服务器。采用预注册客户端、授权码、PKCE S256 和显式同意。暂不提供动态注册。与真实 ChatGPT 工作区的兼容性需在联调时验证。依据为 [OpenAI 授权指南](https://developers.openai.com/plugins/build/auth/) 和 [MCP 授权规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)。

## 1. 发现与配置

示例源为 `https://connect.example.com`。实际部署全部由 `PUBLIC_URL` 推导，不使用传入的 Host 拼接回调地址。预注册时在服务端和 ChatGPT 配置同一客户端 ID、密钥及认证方式。仅允许管理界面显示的完整回调地址，逐字匹配，禁止通配符。

未携带有效 OAuth 令牌访问 `POST /mcp` 时返回以下挑战。令牌失效时再加 `error="invalid_token"`。

```http
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer resource_metadata="https://connect.example.com/.well-known/oauth-protected-resource/mcp", scope="devices:read"
Cache-Control: no-store
```

`GET /.well-known/oauth-protected-resource/mcp` 返回受保护资源元数据。也在 `/.well-known/oauth-protected-resource` 提供同一文档。以下示例展示启用文件扩展的部署，关闭时两个发现文档都移除 `files:read`。

```json
{
  "resource": "https://connect.example.com/mcp",
  "authorization_servers": ["https://connect.example.com"],
  "scopes_supported": ["devices:read", "files:read"]
}
```

`GET /.well-known/oauth-authorization-server` 返回授权服务器元数据。

```json
{
  "issuer": "https://connect.example.com",
  "authorization_endpoint": "https://connect.example.com/oauth2/authorize",
  "token_endpoint": "https://connect.example.com/oauth2/token",
  "revocation_endpoint": "https://connect.example.com/oauth2/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "token_endpoint_auth_methods_supported": ["client_secret_post"],
  "revocation_endpoint_auth_methods_supported": ["client_secret_post"],
  "code_challenge_methods_supported": ["S256"],
  "authorization_response_iss_parameter_supported": true,
  "scopes_supported": ["devices:read", "files:read"]
}
```

## 2. 从授权到调用

```mermaid
sequenceDiagram
    participant G as ChatGPT
    participant B as 用户浏览器
    participant A as 授权服务器
    participant M as MCP 服务
    G->>M: POST /mcp
    M-->>G: 401 和资源元数据地址
    G->>A: 读取授权服务器元数据
    G->>B: 打开授权请求
    B->>A: GET /oauth2/authorize
    A-->>B: 登录并展示设备与权限
    B->>A: 提交一次性同意或拒绝
    A-->>B: 返回已校验的回调地址
    alt 用户同意
        B->>G: 携带 code、state、iss 返回
        G->>A: POST /oauth2/token + code_verifier
        A-->>G: access_token 与 refresh_token
        G->>M: Authorization Bearer + tools/call
    else 用户拒绝
        B->>G: 携带 error、state、iss 返回并结束流程
    end
```

1. `GET /oauth2/authorize` 接收 `response_type=code`、`client_id`、`redirect_uri`、`state`、`resource`、`code_challenge`、`code_challenge_method=S256` 以及空格分隔的 `scope`。省略权限仅请求 `devices:read`。`resource` 必须精确等于公开 MCP URL。
2. 先验证客户端和回调。失败时直接返回本地 `400`，不能重定向。其他可重定向错误向已注册回调传递 `error`、原 `state` 和 `iss`。`iss` 必须与发现文档完全一致，包括尾部斜线。
3. 授权事务有效期 5 分钟，绑定发起浏览器并在登录时安全迁移到新会话。React 使用 [getConsent、listDevices 和 decideConsent](openapi.yaml)。只允许选择本人设备和请求范围的子集。允许时至少一台设备且包含 `devices:read`。拒绝返回 `access_denied`，不创建授权。
4. 服务端一次性消费事务，构造 `redirectTo`。同意后回调带 `code`、原 `state` 和 `iss`。授权码有效期 60 秒，绑定账号、设备集合、权限、客户端、回调、资源与 PKCE 挑战。回调页由 OAuth 客户端验证 `state` 和 `iss`。
5. `POST /oauth2/token` 采用 `application/x-www-form-urlencoded`。客户端提交 `client_id`、`client_secret`、`grant_type=authorization_code`、`code`、`redirect_uri`、`resource` 和 `code_verifier`。原子校验并消费授权码，失败拒绝签发。令牌响应包含 `token_type=Bearer`、`access_token`、`expires_in=900`、`refresh_token` 和实际 `scope`，设置 `Cache-Control: no-store`。
6. 刷新使用同一路径，提交客户端凭据、`grant_type=refresh_token`、`refresh_token` 及相同 `resource`。可缩减权限但不能扩大权限或设备集合。刷新令牌每次轮换，旧值复用使同一授权失效。整个授权有效期 30 天，刷新不延长最终期限。
7. `POST /oauth2/revoke` 接收表单客户端凭据与 `token`。成功或未知令牌均返回 `200`，客户端认证失败则拒绝。撤销任一关联令牌或在 Web 删除授权时，一并失效该授权下的访问和刷新令牌。

## 3. 每次调用的检查顺序

先验证访问令牌的签发方、资源、有效期和授权状态，再检查作用域、设备归属及本机能力。返回数据前重新检查授权和绑定仍有效。Web 会话、设备令牌和 OAuth 令牌不能混用。

| 场景 | 处理 |
| --- | --- |
| 令牌缺失、过期、已撤销或目标资源不符 | HTTP `401` 与资源发现挑战 |
| 缺少已启用工具要求的权限 | HTTP `403`，Bearer 挑战含 `error="insufficient_scope"`、资源发现地址和该工具所需完整 scope |
| 授权范围外或不存在的设备 | 统一的 `DEVICE_NOT_FOUND` 工具错误，不暴露归属 |
| 用户解绑设备 | 在所有授权中移除此 ID，空集合撤销整项授权。已签令牌也要查询最新关联 |
| 改密、恢复账号 | 使旧会话、待授权事务、未用授权码、配对码和 OAuth 授权失效，要求重新登录授权 |

OAuth 标准端点返回 OAuth 错误格式。令牌端点按原因区分 `invalid_client`、`invalid_grant`、`invalid_target` 和 `invalid_scope`。避免在错误描述中输出凭据或授权码。
