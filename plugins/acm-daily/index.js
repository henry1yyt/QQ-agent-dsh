// ACM 每日一题 · 确定性指令（不走模型，/每日一题 立即命中）
//
// 为什么还要这个插件：LLM 工具是"模型觉得该问才问"，用户明确发 `/每日一题` 时
// 不该等模型判断、也不该被闲聊打断。这里借「指令前置」的 commands[] 声明提供两条指令：
//   /每日一题 [YYYY-MM-DD]   —— 查今天或指定日期
//   /题解 [YYYY-MM-DD]       —— 先讲题解状态，再补题名
//
// 依赖：command-gateway（指令前置）。没装前置时插件页会显示「依赖未就绪」，
// 不会静默失效 —— 顺便避开"用户以为装了就有用"的坑。
//
// HTTP 逻辑复用 ../skills/acm-daily/daily-api.js：两个入口同一份实现，
// 不会出现"工具能查、指令查不了"或报错文案不一致。

import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

// 插件目录 → 仓库根 → skills/acm-daily/daily-api.js
// 用 fileURLToPath 而不是 url.pathname：Windows 上后者会留下 /D:/ 这种怪路径。
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAILY_API = path.resolve(HERE, '..', '..', 'skills', 'acm-daily', 'daily-api.js');

let cfg = () => ({});
let httpFetch = null;
let daily = null;      // 懒加载 daily-api.js（插件加载阶段不做磁盘 IO）

async function loadDaily() {
  if (daily) return daily;
  daily = await import(pathToFileURL(DAILY_API).href);
  return daily;
}

function resolveToken(c) {
  return String(process.env.ACM_DAILY_BOT_TOKEN || c.token || '').trim();
}

function resolveGroups(c) {
  const lib = daily;
  const parse = lib?.parseGroupList || ((raw) => String(raw ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x)));
  return [...new Set([
    ...parse(process.env.ACM_DAILY_ALLOWED_GROUPS),
    ...parse(c.allowedGroups)
  ])];
}

/** 两条指令共用的查询 + 排版；style 决定先讲题名还是先讲题解。 */
async function query({ args, chat, style }) {
  const c = cfg() || {};
  const lib = await loadDaily();

  if (!httpFetch) return { ok: false, error: '当前没有可用的网络权限，没法查 ACM。' };

  const scope = lib.checkScope({ kind: chat?.kind, chatId: chat?.chatId }, resolveGroups(c));
  if (!scope.ok) return { ok: false, error: scope.message };

  const day = String(args ?? '').trim();
  // 允许 `1` 这种简写吗？不允许 —— 文档只认 YYYY-MM-DD，猜日期容易错到别的月份。
  if (day && !lib.isValidDay(day)) {
    return { text: '用法：/每日一题 [YYYY-MM-DD]（例如 /每日一题 2026-11-20，不写就是今天）' };
  }

  const result = await lib.fetchDaily({
    fetchImpl: httpFetch,
    apiRoot: c.apiRoot,
    token: resolveToken(c),
    day,
    timeoutMs: c.timeoutMs
  });
  if (!result.ok) return { ok: false, error: result.message };
  return { text: lib.describeDaily(result.data, { style }) };
}

export function setup(skillApi) {
  cfg = skillApi.config;
  httpFetch = typeof skillApi.fetch === 'function' ? (...a) => skillApi.fetch(...a) : null;
}

export const providers = {
  'command.acm-daily.today': async ({ args, chat }) => query({ args, chat, style: 'full' }),
  'command.acm-daily.solution': async ({ args, chat }) => query({ args, chat, style: 'solution' })
};

export function available() {
  return true;
}