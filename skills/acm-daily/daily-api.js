// ACM 每日一题 · 共享逻辑（skills/acm-daily 与 plugins/acm-daily 共用）
//
// 这里只做三件事：拼请求 → 判状态码 → 把结果整理成给人看的文字。
// 刻意不 import 任何核心模块、不碰发送队列 —— 两边各自把 token / 群范围塞进来即可，
// 这样「模型决定调用的工具」和「/每日一题 这类确定性指令」不会各写一份 HTTP 逻辑。

export const DEFAULT_API_ROOT = 'https://acmstudio.xyz/api/v1/bot/daily-problems/';

/** 只认 YYYY-MM-DD（接口文档要求，且两条接口都不接受查询参数）。 */
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 根地址补结尾斜杠，避免拼出 .../daily-problems/today 变成 .../daily-problems today 之类。 */
export function normalizeApiRoot(raw) {
  const s = String(raw ?? '').trim() || DEFAULT_API_ROOT;
  return s.endsWith('/') ? s : `${s}/`;
}

/**
 * 日期合法性：先过格式，再验证真存在（2026-02-30 不能放过去）。
 * 空串表示"没指定"，由调用方决定是查今天还是报用法。
 */
export function isValidDay(day) {
  if (!DAY_RE.test(day)) return false;
  const [y, m, d] = day.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** 把 Unix 秒（服务端字段）转成北京时间 YYYY-MM-DD HH:mm。 */
export function formatBeijing(unixSeconds) {
  const n = Number(unixSeconds);
  if (!Number.isFinite(n) || n <= 0) return '';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(n * 1000));
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/** 逗号分隔的群号列表（设置项与环境变量共用这一套解析）。 */
export function parseGroupList(raw) {
  return String(raw ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^\d+$/.test(x));
}

/**
 * 请求一条每日一题。
 *
 * 返回统一结构，调用方只管看 ok / reason / message，不用再判断 HTTP 码：
 *   { ok: true,  data: null }             这一条确实没有已发布的题（HTTP 200 + data:null）
 *   { ok: true,  data: {...}, meta: {...} }
 *   { ok: false, reason, message }        reason 见下，message 是人话，可直接回给用户
 *
 * reason：no-token / bad-date / unauthorized / unavailable / timeout / network / bad-response
 */
export async function fetchDaily({ fetchImpl, apiRoot, token, day = '', timeoutMs = 6000 } = {}) {
  const tk = String(token ?? '').trim();
  if (!tk) {
    return { ok: false, reason: 'no-token', message: '还没配置 ACM 每日一题令牌，请联系管理员。' };
  }
  const target = String(day ?? '').trim();
  if (target && !isValidDay(target)) {
    return { ok: false, reason: 'bad-date', message: '日期格式不对，请用 YYYY-MM-DD（例如 2026-11-20）。' };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, reason: 'network', message: '当前没有可用的网络权限（需要在清单里声明 web_fetch）。' };
  }

  const url = normalizeApiRoot(apiRoot) + (target || 'today');
  const timeout = Math.max(1000, Math.min(30000, Number(timeoutMs) || 6000));

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tk}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
      redirect: 'error'          // 文档要求：不跟随跳转（防止被引到登录页拿到 HTML）
    });
  } catch (error) {
    const name = String(error?.name ?? '');
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { ok: false, reason: 'timeout', message: 'ACM 网站响应超时，请稍后再试。' };
    }
    return { ok: false, reason: 'network', message: 'ACM 网站暂时无法连接，请稍后再试。' };
  }

  // 状态码对照表来自接口文档：401/404 = 没接通，422 = 日期非法，5xx = 站点故障。
  if (response.status === 401 || response.status === 404) {
    return { ok: false, reason: 'unauthorized', message: 'ACM 查询接口尚未接通（令牌或服务器配置问题），请联系管理员。' };
  }
  if (response.status === 422) {
    return { ok: false, reason: 'bad-date', message: '这个日期无效，请核对后重试。' };
  }
  if (!response.ok) {
    return { ok: false, reason: 'unavailable', message: 'ACM 网站暂时不可用，请稍后再试。' };
  }

  let body;
  try {
    body = await response.json();
  } catch {
    return { ok: false, reason: 'bad-response', message: 'ACM 返回了无法解析的内容，请稍后再试。' };
  }

  // 文档：没有可见题目时 data 为 null（未来日期 / 停用 / 草稿 / 空白日都算）。
  const data = body?.data ?? null;
  if (data === null) return { ok: true, data: null, meta: body?.meta ?? null };
  if (typeof data !== 'object' || !data.day) {
    return { ok: false, reason: 'bad-response', message: 'ACM 返回的数据格式不符合预期，请稍后再试。' };
  }
  return { ok: true, data, meta: body?.meta ?? null };
}

/**
 * 把结果整理成人话。
 *
 * style='full'     → 题名 + 原题 + 题解状态（/每日一题、模型工具都用它）
 * style='solution' → 先讲题解状态，再补题名（/题解 用）
 */
export function describeDaily(data, { style = 'full' } = {}) {
  if (!data) return '这一天暂无已发布的每日一题。';

  const day = String(data.day ?? '').trim();
  const title = String(data.title ?? '').trim();
  const head = `${day} 每日一题${title ? ` · ${title}` : ''}`;

  // 原题链接可能为 null（只有文字题面时），退到 detail_url。
  const problemLine = data.problem_url
    ? `原题 ${data.problem_url}`
    : (data.detail_url ? `题目 ${data.detail_url}` : '');

  const state = String(data.solution_state ?? '').trim();
  let solutionLine;
  if (state === 'available' && data.solution_url) {
    // 文档明确：available 时用服务端给的 solution_url，别在机器人端按日期自己拼。
    solutionLine = `题解（登录后可查看） ${data.solution_url}`;
  } else if (state === 'locked') {
    const at = formatBeijing(data.solution_release_at);
    solutionLine = at ? `题解将于北京时间 ${at} 开放。` : '题解尚未开放。';
  } else if (state === 'pending') {
    solutionLine = '管理员尚未补录题解。';
  } else {
    solutionLine = '题解状态未知。';
  }

  if (style === 'solution') {
    return [head, solutionLine, problemLine].filter(Boolean).join('\n');
  }
  return [head, problemLine, solutionLine].filter(Boolean).join('\n');
}

/**
 * 群范围检查（设置项 / 环境变量里的群号列表）。
 * 列表为空 = 不限制（交给上层，例如指令前置的群白名单管）；非空则只允许这些群。
 */
export function checkScope({ kind, chatId }, allowedGroups) {
  const groups = Array.isArray(allowedGroups) ? allowedGroups : parseGroupList(allowedGroups);
  if (!groups.length) return { ok: true };
  if (String(kind) !== 'group') {
    return { ok: false, message: '这条查询只在指定的群里可用。' };
  }
  if (!groups.includes(String(chatId))) {
    return { ok: false, message: '本群没有开启 ACM 每日一题查询。' };
  }
  return { ok: true };
}