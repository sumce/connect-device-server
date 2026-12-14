# 研究记录 0002：oidc-provider 9.16.1 能力核实

> **历史记录**：本研究基于 Node/TS 路线；[ADR-002](../adr/0002-backend-java.md) 已将后端改为 Java / Spring Boot。本页的 `oidc-provider` 结论不再作为当前实施依据；OAuth 组件由 Spring Security 授权服务器方案在授权业务单另行验证。

关联 [ADR-001](../adr/0001-stack.md) §3、Issue #10、Issue #3。

- 研究日期：2026-12-14
- 研究对象：`oidc-provider@9.16.1`
- 研究来源：外部联网查证（官方文档 + v9.16.1 标签源码），由本仓库独立复核关键断言
- 状态：设计可行性已核实；**事务与并发行为仍为 UNVERIFIED**

## 结论

1. 自定义 Adapter 受支持，方法集为 `upsert` / `find` / `findByUid` / `findByUserCode` / `destroy` / `consume` / `revokeByGrantId`。
2. 「只存摘要」需要自己实现：`opaque` 格式把 token 的 `jti` 当作 token 值，payload 里也含 `jti`。只对主键做摘要而不剔除 payload 中的 `jti`，明文仍会落库。
3. **授权码兑换没有原生事务边界**：SDK 依次调用 `findGrantSource` → `validateGrant` → `checkPKCE` → `consumeGrantSource` → `issueTokens`，每步各自读写 Adapter。需要请求级事务（如 `AsyncLocalStorage`）让 Adapter 共用同一连接。
4. **`consume` 的返回值不被 SDK 检查**。必须用条件更新实现一次性消费，且**失败时必须抛错**，不能返回 `false`。
5. 刷新令牌轮换与复用撤销原生支持（`rotateRefreshToken`、`revokeGrantPolicy`），但并发刷新仍需数据库行锁/条件更新兜底；已过期或查不到的旧令牌不必然进入复用撤销分支，若契约要求「授权存续期内任何历史令牌复用都撤销」，需保留历史摘要并自行检测。
6. **已核实的关键行为**：刷新时签发的新 refresh token 沿用**旧 token 的 scope**，而 access token 取本次请求的 scope。因此「权限只能缩减」不能依赖库，必须在业务 Grant 记录里维护 current scope 并原子更新。
7. 预注册、禁用动态注册、精确 `redirect_uri` 均有配置项；但 S256 PKCE 下 token 请求仍可能省略 `redirect_uri`，需在入口另行检查（本轮未复核）。
8. 默认 OIDC 能力会污染冻结契约：`/me`、`/session/end`、`/request`(PAR)、`/interaction/:uid`、`/jwks`、`/.well-known/openid-configuration`。其中 `end_session: '/session/end'` 确实存在于 `defaults.js`。

## 本仓库独立复核（安装 9.16.1 后读产物源码）

| 断言 | 复核方式 | 结果 |
| --- | --- | --- |
| 配置项存在 | `grep defaults.js` | `allowOmittingSingleRegisteredRedirectUri`、`rotateRefreshToken`、`revokeGrantPolicy`、`issueRefreshToken`、`clientAuthMethods` 全部命中 |
| Adapter 方法集 | `grep memory_adapter.js` | 7 个方法与上表完全一致 |
| **新 refresh token 的 scope** | 读 `actions/grants/refresh_token.js` | 行 127 access token 用请求 scope；**行 156 `scope: refreshToken.scope` 沿用旧 scope** |
| `/session/end` 路由 | `grep lib/**/*.js` | `helpers/defaults.js:3170 end_session: '/session/end'` |
| `/session/end/confirm` 路由 | `grep -r 'end/confirm' lib` | 9.16.1 产物中无匹配；默认路由只有 `/session/end` |

## 未复核

- PostgreSQL 事务与 Provider 的并发/回滚/提交失败行为。
- S256 下省略 `redirect_uri` 的实际行为。
- 真实 ChatGPT 工作区的授权与刷新联调。

## 对 #10 与 #3 的实现约束

| 项 | 做法 |
| --- | --- |
| 存储 | Adapter 对 token 查找键做摘要，并从 payload 剔除原始 `jti` |
| 事务 | token 端点外层建请求级事务；`consume` 用条件更新，失败抛错；HTTP 成功响应在提交之后 |
| 轮换 | `rotateRefreshToken: true`；保留历史摘要用于复用检测；复用时撤销整个 grant 且**必须提交** |
| scope | `grants` 表存 `current_scope` 与绝对 `expires_at`；刷新时原子收窄，禁止扩张 |
| 路由 | 关闭 userinfo / rpInitiatedLogout / PAR / devInteractions；自有 discovery 文档，不透传 SDK 默认响应 |
| 同意 | 用 `interactions.url` 接入项目自己的 React 同意流程，不用 SDK 开发页面 |
