// ACM 每日一题 · 适配层单测（不打网络，全部 mock fetch）
//
// 跑法（仓库根目录）：node skills/acm-daily/tests/daily-api.test.mjs
//
// 为什么值得单测：这份逻辑要同时喂给「模型工具」和「/每日一题 指令」，
// 状态码语义（401/404/422/5xx/data:null）稍有偏差，用户看到的就是
// "题解链接打不开"或"明明有题却说没有"，靠手点很难覆盖全。

import {
  normalizeApiRoot, isValidDay, formatBeijing, parseGroupList,
  fetchDaily, describeDaily, checkScope
} from '../daily-api.js';

const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || !extra ? '' : ` —— ${extra}`}`);
};

// ── 纯函数 ───────────────────────────────────────────────────────────────
check('根地址补斜杠', normalizeApiRoot('https://x/api/v1/bot/daily-problems') === 'https://x/api/v1/bot/daily-problems/');
check('根地址已带斜杠不重复补', normalizeApiRoot('https://x/a/') === 'https://x/a/');
check('空根地址回退默认', normalizeApiRoot('').includes('acmstudio.xyz'));
check('合法日期通过', isValidDay('2026-11-20'));
check('不存在的日期被拒（2026-02-30）', !isValidDay('2026-02-30'));
check('格式不对被拒（2026-1-1）', !isValidDay('2026-1-1'));
check('格式不对被拒（带时间）', !isValidDay('2026-11-20 10:00'));
check('北京时间格式化', /^2026-11-2\d \d{2}:\d{2}$/.test(formatBeijing(1795204800)), formatBeijing(1795204800));
check('群号列表解析（含脏数据）', JSON.stringify(parseGroupList(' 111 , abc,222, 333')) === '["111","222","333"]');

// ── fetchDaily：状态码语义 ────────────────────────────────────────────────
const resp = (status, body) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body
});
const OK_DATA = {
  data: {
    day: '2026-11-20',
    title: '【深基12.例1】部分背包问题',
    problem_url: 'https://www.luogu.com.cn/problem/P2240',
    detail_url: 'https://acmstudio.xyz/workspace/daily?day=2026-11-20',
    solution_state: 'available',
    solution_release_at: 1795204800,
    solution_url: 'https://acmstudio.xyz/workspace/daily?day=2026-11-20&view=solution'
  },
  error: null,
  meta: { today: '2026-11-25', server_time: 1795579200, timezone: 'Asia/Shanghai' }
};

async function withFetch(impl, args = {}) {
  return fetchDaily({ fetchImpl: impl, apiRoot: 'https://x/api/', token: 't', ...args });
}

{
  let seenUrl = '';
  let seenInit = null;
  const r = await withFetch(async (url, init) => { seenUrl = url; seenInit = init; return resp(200, OK_DATA); });
  check('正常返回：ok + data', r.ok === true && r.data?.day === '2026-11-20');
  check('请求的是 /today（没传 day）', seenUrl === 'https://x/api/today', seenUrl);
  check('带上 Bearer 令牌', seenInit?.headers?.Authorization === 'Bearer t', JSON.stringify(seenInit?.headers));
  check('不跟随重定向', seenInit?.redirect === 'error');
}
{
  let seenUrl = '';
  await withFetch(async (url) => { seenUrl = url; return resp(200, OK_DATA); }, { day: '2026-11-20' });
  check('指定日期请求 /2026-11-20', seenUrl === 'https://x/api/2026-11-20', seenUrl);
}
{
  const r = await withFetch(async () => resp(200, { data: null, error: null, meta: {} }));
  check('data:null → ok 且 data 为 null（不是错误）', r.ok === true && r.data === null);
}
{
  const r = await withFetch(async () => resp(401, {}));
  check('401 → 接口未接通', r.ok === false && r.reason === 'unauthorized');
}
{
  const r = await withFetch(async () => resp(404, {}));
  check('404 → 接口未接通（同一类提示）', r.ok === false && r.reason === 'unauthorized');
}
{
  const r = await withFetch(async () => resp(422, {}));
  check('422 → 日期无效', r.ok === false && r.reason === 'bad-date');
}
{
  const r = await withFetch(async () => resp(500, {}));
  check('500 → 站点不可用', r.ok === false && r.reason === 'unavailable');
}
{
  const r = await withFetch(async () => { const e = new Error('timeout'); e.name = 'TimeoutError'; throw e; });
  check('超时 → timeout', r.ok === false && r.reason === 'timeout');
}
{
  const r = await withFetch(async () => { throw new Error('ECONNREFUSED'); });
  check('网络错误 → network', r.ok === false && r.reason === 'network');
}
{
  const r = await withFetch(async () => ({ status: 200, ok: true, json: async () => { throw new Error('not json'); } }));
  check('返回非 JSON → bad-response', r.ok === false && r.reason === 'bad-response');
}
{
  const r = await fetchDaily({ fetchImpl: async () => resp(200, OK_DATA), apiRoot: 'https://x/', token: '' });
  check('没配令牌 → no-token（不发请求）', r.ok === false && r.reason === 'no-token');
}
{
  let called = false;
  const r = await fetchDaily({ fetchImpl: async () => { called = true; return resp(200, OK_DATA); }, apiRoot: 'https://x/', token: 't', day: '2026-2-1' });
  check('日期非法 → 本地就拦下，不浪费一次请求', r.ok === false && r.reason === 'bad-date' && called === false);
}
{
  const r = await fetchDaily({ fetchImpl: null, apiRoot: 'https://x/', token: 't' });
  check('没有 fetch 权限 → network 提示', r.ok === false && r.reason === 'network');
}

// ── 排版 ─────────────────────────────────────────────────────────────────
{
  const text = describeDaily(OK_DATA.data);
  check('available：给出题名/原题/题解链接', text.includes('部分背包问题')
    && text.includes('https://www.luogu.com.cn/problem/P2240')
    && text.includes('view=solution'), text);
}
{
  const text = describeDaily({ ...OK_DATA.data, solution_state: 'locked', solution_url: null });
  check('locked：说明北京时间开放时刻、不给链接', text.includes('北京时间') && !text.includes('view=solution'), text);
}
{
  const text = describeDaily({ ...OK_DATA.data, solution_state: 'pending', solution_url: null });
  check('pending：说明管理员尚未补录', text.includes('尚未补录'), text);
}
{
  const text = describeDaily({ ...OK_DATA.data, problem_url: null });
  check('problem_url 为 null 时退到 detail_url', text.includes('acmstudio.xyz/workspace/daily') && !text.includes('luogu'), text);
}
{
  const text = describeDaily(null);
  check('data 为 null：回"暂无已发布"', text.includes('暂无'), text);
}
{
  const text = describeDaily(OK_DATA.data, { style: 'solution' });
  const firstLine = text.split('\n')[0];
  check('/题解 风格：题解在前', text.includes('题解') && firstLine.includes('每日一题'), firstLine);
}

// ── 群范围 ───────────────────────────────────────────────────────────────
check('群范围为空 → 放行（交给上层策略）', checkScope({ kind: 'group', chatId: '1' }, '').ok === true);
check('群在白名单 → 放行', checkScope({ kind: 'group', chatId: '111' }, '111,222').ok === true);
check('群不在白名单 → 拒绝', checkScope({ kind: 'group', chatId: '999' }, '111,222').ok === false);
check('私聊且配了群范围 → 拒绝', checkScope({ kind: 'private', chatId: '111' }, '111').ok === false);

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exit(failed ? 1 : 0);