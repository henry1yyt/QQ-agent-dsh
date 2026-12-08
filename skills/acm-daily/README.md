# ACM 每日一题 · 接入说明

对接 DLU ACM Studio 的只读接口，提供两种用法：

| 用法 | 谁触发 | 适合什么场景 |
|---|---|---|
| **工具** `daily_problem` | 模型自己判断 | 群友用自然语言问"今天每日一题是啥""前天那题叫啥" |
| **指令** `/每日一题`、`/题解` | 用户显式发指令 | 要确定性、不走模型、立即回结果 |

两者共用同一份 HTTP 与排版逻辑（本目录 `skills/acm-daily/daily-api.js`），所以提示文案、状态码处理、链接规范完全一致。

## 目录

```
skills/acm-daily/
  skill.json                 清单（工具声明 + 配置项）
  index.js                   模型工具（registerTool）
  daily-api.js               共享实现：请求 / 状态码 / 排版（无副作用，可单测）
  tests/daily-api.test.mjs   35 条单测（全 mock，不打网络）
plugins/acm-daily/
  plugin.json                指令声明（commands[]）+ 同一套配置项
  index.js                   /每日一题、/题解 的实现（复用 daily-api.js）
```

## 安装与启用

1. 两个目录已经就位（`skills/acm-daily`、`plugins/acm-daily`），启动时会自动被扫到。
2. 启用 **ACM 每日一题**（`skills` 里的那个）→ 模型可以调用工具。
3. 想用 `/每日一题` 指令 → 再启用 **ACM 每日一题 · 指令**（`plugins` 里的那个）。
   它声明了 `requires: ["command.dispatch"]`，所以**必须同时启用「指令前置」**，否则插件页会显示「依赖未就绪」。
4. 两个都要在设置页填令牌（或配环境变量）。

## 配置

两处插件各自有一份同名配置（工具用 `skills/acm-daily` 的，指令用 `plugins/acm-daily` 的）——**两边都要填**，因为它们分属不同的配置命名空间。

| 设置项 | 说明 |
|---|---|
| 接口根地址 `apiRoot` | 默认 `https://acmstudio.xyz/api/v1/bot/daily-problems/`。本地联调改成 `http://127.0.0.1:端口/api/v1/bot/daily-problems/` |
| 机器人令牌 `token` | 服务端签发的 `dlu_daily_...`，**secret 字段**（界面显示掩码） |
| 允许查询的群 `allowedGroups` | 英文逗号分隔群号；**留空 = 不限制**（交给「指令前置」的群白名单管） |
| 请求超时 `timeoutMs` | 默认 6000，范围 1000~30000 |

### 环境变量（可选，优先级更高）

| 变量 | 作用 |
|---|---|
| `ACM_DAILY_BOT_TOKEN` | 令牌；设了就用它，忽略设置页里的 |
| `ACM_DAILY_ALLOWED_GROUPS` | 群号列表；与设置页里的**合并** |

生成令牌与摘要（服务端要的是 SHA256 摘要，不是原文）：

```powershell
$env:ACM_DAILY_BOT_TOKEN = node -e "process.stdout.write('dlu_daily_' + require('node:crypto').randomBytes(32).toString('base64url'))"
node -e "console.log('ACM_DAILY_BOT_TOKEN_SHA256=' + require('node:crypto').createHash('sha256').update(process.env.ACM_DAILY_BOT_TOKEN).digest('hex'))"
```

## 行为约定（严格对齐接口文档）

| 情况 | 机器人怎么回 |
|---|---|
| `200` + `data: null` | "这一天暂无已发布的每日一题。"（**不是错误**） |
| `solution_state: available` | 直接给服务端的 `solution_url`，**绝不自己拼链接** |
| `solution_state: locked` | 只说"题解将于北京时间 YYYY-MM-DD HH:mm 开放" |
| `solution_state: pending` | "管理员尚未补录题解。" |
| `problem_url` 为 `null` | 退回 `detail_url`（只有文字题面的情况） |
| `401` / `404` | "接口尚未接通（令牌或服务器配置问题），请联系管理员。" |
| `422` | "这个日期无效" |
| 超时 / `5xx` | "ACM 网站暂时不可用，请稍后再试。" |
| 日期格式不对 | 本地直接拦下，不浪费一次请求 |

日期只认 `YYYY-MM-DD`，且会验证真实存在（`2026-02-30` 会被拒）。两条接口都不接受查询参数，实现里也没有拼任何 query string。

## 调用示例

**自然语言（工具）**

```
@机器人 今天的每日一题
@机器人 2026-11-20 的题解在哪
```

**指令**

```
/每日一题
/每日一题 2026-11-20
/题解 2026-11-20
```

两条指令都开了**严格参数格式**（由「指令前置」执行）：写成 `/每日一题 明天` 会直接回一句用法，不会带着垃圾参数往下跑。

## 测试

```bash
node skills/acm-daily/tests/daily-api.test.mjs
```

覆盖：URL 拼接、日期校验（含 2026-02-30）、北京时间格式化、群范围、全部状态码分支、四种 `solution_state`、`problem_url` 为 null 的退化、超时/网络异常/非 JSON、`/题解` 的排版差异。

## 常见问题

| 现象 | 原因 |
|---|---|
| 工具不出现 / `未声明 web_fetch 权限` | 清单里 `permissions` 必须是 `["web_fetch"]`（已在） |
| `/每日一题` 没反应 | 「指令前置」没启用，或它的**群白名单**没包含这个群 |
| 回"没配置令牌" | 设置页没填，且环境变量也没有 |
| 回"接口尚未接通" | 服务端 `ACM_DAILY_BOT_TOKEN_SHA256` 没配，或令牌轮换后机器人没更新 |
| 题解链接 404 | 不要自己拼链接；`available` 时必须用返回的 `solution_url` |