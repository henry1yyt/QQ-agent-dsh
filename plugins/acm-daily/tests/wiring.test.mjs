// ACM 每日一题 · 指令插件（plugins/acm-daily）的接线测试
//
// 跑法（仓库根目录）：node plugins/acm-daily/tests/wiring.test.mjs
//
// 只验"接线"不验业务：providers 的键是否与 plugin.json 的 capabilities/commands 对得上、
// 参数格式闸是否放行合法日期、缺令牌时回的是人话而不是抛错。
// 业务逻辑由 skills/acm-daily/tests/daily-api.test.mjs 覆盖。

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(HERE, '..');

// 插件会读 process.env 与 api.config()，这里给一份可控的假环境
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'acm-daily-cmd-'));
process.env.QQ_AGENT_DATA_DIR = TMP;
delete process.env.ACM_DAILY_BOT_TOKEN;
delete process.env.ACM_DAILY_ALLOWED_GROUPS;

const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.json'), 'utf8'));
const mod = await import('../index.js');

const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || !extra ? '' : ` —— ${extra}`}`);
};

// ── 清单与代码一致性 ─────────────────────────────────────────────────────
check('清单有 requires: command.dispatch', (manifest.requires || []).includes('command.dispatch'));

const cmdCaps = (manifest.commands || []).map((c) => c.capability);
const declaredCaps = manifest.capabilities || [];
check('每条指令的 capability 都在 capabilities[] 里',
  cmdCaps.every((c) => declaredCaps.includes(c)), JSON.stringify({ cmdCaps, declaredCaps }));

const providerKeys = Object.keys(mod.providers || {});
check('providers 恰好实现了声明的能力（不多不少）',
  cmdCaps.length === providerKeys.length && cmdCaps.every((c) => providerKeys.includes(c)),
  JSON.stringify({ cmdCaps, providerKeys }));

check('两条指令都开了严格参数格式',
  (manifest.commands || []).every((c) => c.args?.strict === true));
check('参数格式只认 YYYY-MM-DD 或空',
  (manifest.commands || []).every((c) => c.args?.pattern === '^(?:\\d{4}-\\d{2}-\\d{2})?$'));

// ── 运行期：没令牌 / 没 fetch 权限 ────────────────────────────────────────
let cfg = { apiRoot: 'https://acmstudio.xyz/api/v1/bot/daily-problems/', token: '', allowedGroups: '', timeoutMs: 6000 };
const api = {
  id: 'acm-daily-cmd',
  config: () => cfg,
  fetch: undefined          // 未声明 web_fetch 时的真实形态
};
mod.setup(api);

const chatGroup = { kind: 'group', chatId: '111', chatKey: 'group:111' };

{
  const r = await mod.providers['command.acm-daily.today']({ args: '', chat: chatGroup });
  check('没有 fetch 权限 → 回人话、不抛错',
    r && (r.error || r.text) && String(r.error || '').includes('网络'), JSON.stringify(r));
}

// 给上 fetch：用一个永远返回 200 的假实现，专门验"接线通了"
const OK = {
  data: {
    day: '2026-11-20',
    title: '部分背包问题',
    problem_url: 'https://www.luogu.com.cn/problem/P2240',
    detail_url: 'https://acmstudio.xyz/workspace/daily?day=2026-11-20',
    solution_state: 'locked',
    solution_release_at: 1795204800,
    solution_url: null
  },
  meta: { today: '2026-11-25' }
};
let seenUrl = '';
const fakeFetch = async (url) => {
  seenUrl = url;
  return { status: 200, ok: true, json: async () => OK };
};

mod.setup({ ...api, fetch: fakeFetch });

{
  const r = await mod.providers['command.acm-daily.today']({ args: '', chat: chatGroup });
  check('没配令牌（本地配置 + 环境变量都空）→ 提示去配令牌',
    r?.error && r.error.includes('令牌'), JSON.stringify(r));
  check('没令牌时不会发出请求', seenUrl === '', seenUrl);
}

cfg = { ...cfg, token: 't' };
{
  const r = await mod.providers['command.acm-daily.today']({ args: '', chat: chatGroup });
  check('配了令牌 → 拿到题名', r?.text && r.text.includes('部分背包问题'), JSON.stringify(r));
  check('查今天请求 /today', seenUrl.endsWith('/today'), seenUrl);
}
{
  seenUrl = '';
  const r = await mod.providers['command.acm-daily.solution']({ args: '2026-11-20', chat: chatGroup });
  check('/题解 指定日期 → 请求 /2026-11-20', seenUrl.endsWith('/2026-11-20'), seenUrl);
  check('/题解 输出先讲题解状态', r?.text && r.text.includes('题解'), JSON.stringify(r));
}
{
  const r = await mod.providers['command.acm-daily.today']({ args: '明天', chat: chatGroup });
  check('非法日期 → 回用法（不查网）', r?.text && r.text.includes('用法'), JSON.stringify(r));
}
{
  cfg = { ...cfg, allowedGroups: '222' };
  const r = await mod.providers['command.acm-daily.today']({ args: '', chat: chatGroup });
  check('群不在允许列表 → 拒绝并说明', r?.error && r.error.includes('本群'), JSON.stringify(r));
  cfg = { ...cfg, allowedGroups: '' };
}
{
  process.env.ACM_DAILY_BOT_TOKEN = 'env-token';
  cfg = { ...cfg, token: '' };
  seenUrl = '';
  const r = await mod.providers['command.acm-daily.today']({ args: '', chat: chatGroup });
  check('环境变量提供令牌（设置页为空也能用）', r?.text && r.text.includes('部分背包问题'), JSON.stringify(r));
  delete process.env.ACM_DAILY_BOT_TOKEN;
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* Windows 偶发占用 */ }

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exit(failed ? 1 : 0);