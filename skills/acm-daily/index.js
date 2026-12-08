// ACM 每日一题 · LLM 工具（模型决定何时调用）
//
// 设计取舍与文档示例不同，说明一下：
//   1. 令牌/群范围**走设置页**（secret 字段脱敏存储），环境变量只作兜底 ——
//      在 Electron 里给整个进程配环境变量对普通用户太不友好。
//   2. HTTP 逻辑放在同目录 daily-api.js，另一边 plugins/acm-daily 的确定性指令
//      复用同一份，避免"工具能查、指令查不了"或两处行为不一致。

import {
  fetchDaily, describeDaily, parseGroupList, checkScope, isValidDay
} from './daily-api.js';

let cfg = () => ({});
let httpFetch = null;

/** 令牌：环境变量优先（便于密钥管理器注入），否则用设置页里的（secret 字段）。 */
function resolveToken(c) {
  return String(process.env.ACM_DAILY_BOT_TOKEN || c.token || '').trim();
}

/** 群范围：环境变量与设置页**合并**，任一处配了就以配置为准收窄。 */
function resolveGroups(c) {
  return [...new Set([
    ...parseGroupList(process.env.ACM_DAILY_ALLOWED_GROUPS),
    ...parseGroupList(c.allowedGroups)
  ])];
}

export function setup(api) {
  cfg = api.config;
  httpFetch = typeof api.fetch === 'function' ? (...args) => api.fetch(...args) : null;

  api.registerTool({
    id: 'daily_problem',
    name: '查询 ACM 每日一题',
    description: '用户询问 DLU ACM Studio 的每日一题、某天的题目或题解时使用。不传 day 查北京时间今天；传 YYYY-MM-DD 查指定日期。回复以工具结果为准，不要自己编题名或拼题解链接。',
    category: 'knowledge',
    icon: '📅',
    parameters: {
      type: 'object',
      properties: {
        day: {
          type: 'string',
          description: '指定日期，格式 YYYY-MM-DD（例如 2026-11-20）。查询今天时省略。'
        }
      }
    },
    async execute(ctx, args = {}) {
      const c = cfg() || {};

      if (!httpFetch) {
        return { content: '未启用网络权限（web_fetch），无法查询 ACM 每日一题。', isError: true };
      }

      const scope = checkScope({ kind: ctx?.kind, chatId: ctx?.chatId }, resolveGroups(c));
      if (!scope.ok) return { content: scope.message, isError: true };

      const day = String(args?.day ?? '').trim();
      if (day && !isValidDay(day)) {
        return { content: '日期格式不对，请用 YYYY-MM-DD（例如 2026-11-20）。', isError: true };
      }

      const result = await fetchDaily({
        fetchImpl: httpFetch,
        apiRoot: c.apiRoot,
        token: resolveToken(c),
        day,
        timeoutMs: c.timeoutMs
      });

      if (!result.ok) return { content: result.message, isError: true };
      return { content: describeDaily(result.data) };
    }
  });
}

export function available() {
  return true;
}