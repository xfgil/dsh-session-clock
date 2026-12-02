/**
 * dsh-session-clock / test/selftest.mjs
 *
 * 零依赖自测：只测纯函数（时区解析 / 时间格式化 / 时长格式化）与
 * 「检测不到时区就落到北京时间」这条 2026-10-19 加的策略。
 *
 *   node test/selftest.mjs
 */

import {
  FALLBACK_TIME_ZONE,
  createTimestampFormatter,
  formatDuration,
  formatTimestamp,
  isCanonicalTimeZone,
  isUsableClientTimeZone,
  isUtcLike,
  normalizeTimeZone,
} from '../lib/time.js';
import { cachedFormatterFor, renderClockLinePure } from '../lib/index.js';

let pass = 0;
let fail = 0;

function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass += 1;
  } else {
    fail += 1;
    console.error(`  ✘ ${label}\n      期望 ${e}\n      实际 ${a}`);
  }
}

function ok(value, label) {
  eq(Boolean(value), true, label);
}

function section(title) {
  console.log(`\n== ${title} ==`);
}

// ---------------------------------------------------------------- 兜底时区

section('兜底时区：检测不到就是北京时间');

eq(FALLBACK_TIME_ZONE, 'Asia/Shanghai', 'FALLBACK_TIME_ZONE 是 Asia/Shanghai');

for (const [input, label] of [
  [undefined, 'undefined'],
  [null, 'null'],
  ['', '空串'],
]) {
  const zone = normalizeTimeZone(input);
  eq(zone.ok, true, `${label} 不再让插件停用`);
  eq(zone.isFallback, false, `${label} 在本机（Asia/Shanghai）算检测成功而非兜底`);
  eq(zone.timeZone, 'Asia/Shanghai', `${label} 得到 Asia/Shanghai`);
}

// 模拟「进程时区是 UTC」——容器 / 服务器 / 装系统没选区域的常见形态。
// 用 TZ 无法在这个进程内改（Intl 已缓存），所以直接测 isUtcLike 判据。
section('UTC 一律当成「没检测到」');

for (const z of ['UTC', 'GMT', 'Etc/UTC', 'Etc/UCT', 'Etc/GMT', 'Etc/GMT+0', 'Etc/GMT-0', 'Etc/Universal', 'Etc/Zulu']) {
  eq(isUtcLike(z), true, `isUtcLike(${z}) = true`);
  eq(isUsableClientTimeZone(z) && z === 'Asia/Shanghai', false, `${z} 不能当浏览器时区用`);
}
for (const z of ['Asia/Shanghai', 'Asia/Tokyo', 'America/New_York', 'Europe/London']) {
  eq(isUtcLike(z), false, `isUtcLike(${z}) = false`);
}

section('非法配置值也兜底，不停摆');

for (const bad of ['Mars/Base', 'not a zone', 'Asia/Nowhere', 42, {}]) {
  const zone = normalizeTimeZone(bad);
  eq(zone.ok, true, `${JSON.stringify(bad)} 不停用插件`);
  eq(zone.isFallback, true, `${JSON.stringify(bad)} 标记为兜底`);
  eq(zone.timeZone, 'Asia/Shanghai', `${JSON.stringify(bad)} 落到北京时间`);
  ok(typeof zone.reason === 'string' && zone.reason.length > 0, `${JSON.stringify(bad)} 带失败原因`);
}

section('显式配置优先于兜底');

eq(normalizeTimeZone('Asia/Tokyo').timeZone, 'Asia/Tokyo', 'Asia/Tokyo 原样生效');
eq(normalizeTimeZone('Asia/Tokyo').isFallback, false, 'Asia/Tokyo 不算兜底');
eq(normalizeTimeZone('Asia/shanghai').timeZone, 'Asia/Shanghai', '大小写不规范会被 Intl 规范化');
eq(normalizeTimeZone('UTC').timeZone, 'UTC', '显式写 UTC 时尊重配置（只把「检测不到」当 UTC）');
eq(normalizeTimeZone('UTC').isFallback, false, '显式 UTC 不是兜底');

section('自定义兜底时区');

eq(normalizeTimeZone('Mars/Base', 'Asia/Tokyo').timeZone, 'Asia/Tokyo', '可传入别的兜底值');
eq(normalizeTimeZone('Mars/Base', 'Also/Bogus').timeZone, 'UTC', '兜底值本身非法时最后退到 UTC');

// ---------------------------------------------------------------- 浏览器时区

section('浏览器时区：UTC 视为没报');

eq(isUsableClientTimeZone('Asia/Shanghai'), true, 'Asia/Shanghai 可用');
eq(isUsableClientTimeZone('UTC'), false, 'UTC 不当作有效浏览器时区');
eq(isUsableClientTimeZone(''), false, '空串不可用');
eq(isUsableClientTimeZone(undefined), false, 'undefined 不可用');
eq(isUsableClientTimeZone('Mars/Base'), false, '非法值不可用');
eq(isCanonicalTimeZone('Asia/Shanghai'), true, 'Asia/Shanghai 是规范 IANA 名');

// ---------------------------------------------------------------- 格式化

section('时间戳格式');

const shanghai = createTimestampFormatter('Asia/Shanghai');
// 2026-10-19T20:07:29+08:00 === 2026-10-19T12:07:29Z
const sample = Date.parse('2026-10-19T12:07:29Z');
eq(formatTimestamp(sample, shanghai, 'Asia/Shanghai'), '2026-10-19T20:07:29+08:00[Asia/Shanghai]', '带方括号的 IANA 名');
eq(formatTimestamp(sample, shanghai, ''), '2026-10-19T20:07:29+08:00', '空时区时省略方括号');

const utcFormatter = createTimestampFormatter('UTC');
eq(formatTimestamp(sample, utcFormatter, 'UTC'), '2026-10-19T12:07:29+00:00[UTC]', 'UTC 偏移渲染成 +00:00');

section('时长格式');

eq(formatDuration(0), '0s', '0 毫秒');
eq(formatDuration(1000), '1s', '1 秒');
eq(formatDuration(90_000), '1m 30s', '1 分 30 秒');
eq(formatDuration(3_661_000), '1h 1m 1s', '1 小时 1 分 1 秒');
eq(formatDuration(90_061_000), '1d 1h 1m 1s', '1 天 1 小时 1 分 1 秒');
eq(formatDuration(-5000), '0s', '负数夹到 0');
eq(formatDuration('abc'), '0s', '非数字夹到 0');

// ---------------------------------------------------------------- 边界保护
//
// 2026-11-16 自查补的。这两条保护防的是「整轮注入崩掉」：注入跑在
// agent/pre-step 里，抛一次异常 = 这一轮一条消息都没注入，而且每轮重演，
// 会话看起来像卡住。失败模式全是静默的，只能靠测试钉住。

section('formatTimestamp 遇到坏 now 会抛（所以要有人挡）');

function throws(fn) {
  try { fn(); return false; } catch { return true; }
}
eq(throws(() => formatTimestamp(NaN, shanghai, 'Asia/Shanghai')), true, 'NaN 会抛');
eq(throws(() => formatTimestamp(Infinity, shanghai, 'Asia/Shanghai')), true, 'Infinity 会抛');
eq(throws(() => createTimestampFormatter('Not/AZone')), true, '非法时区构造会抛');
// 正例：有限数字不该抛，别为了兜底把正常路也堵了。
eq(throws(() => formatTimestamp(sample, shanghai, 'Asia/Shanghai')), false, '正常时间戳不抛');

section('坏值不许污染别的子句');

eq(Number.isFinite(NaN), false, 'NaN 被 Number.isFinite 判掉（renderClockLine 用它归一 now）');
eq(Number.isFinite(Infinity), false, 'Infinity 同样被判掉');
eq(Number.isFinite(undefined), false, 'undefined 同样被判掉');
eq(Number.isFinite(0), true, '0 是合法时间（1970），不能误杀');

// ---------------------------------------------------------------- 两个保护
//
// 2026-11-16 把 `formatterFor` / `renderClockLine` 从 apply() 里抽成纯函数，
// 就是为了这两条能被测到。抽之前它们是闭包，删掉保护 selftest 依然全绿 ——
// 那种绿是假的。

section('cachedFormatterFor：非法时区不许抛出去');

{
  const warnings = [];
  const cache = new Map();
  let result;
  let threw = false;
  try {
    // 「Not/AZone」实测会让 Intl 抛 RangeError。注入跑在 agent/pre-step 里，
    // 抛出去 = 整轮一条消息都没注入，且每轮重演。
    result = cachedFormatterFor(cache, 'Not/AZone', (level, msg) => warnings.push(`${level}:${msg}`));
  } catch {
    threw = true;
  }
  eq(threw, false, '非法时区不抛异常（会带崩整轮注入）');
  ok(result && typeof result.format === 'function', '回落到一个能用的格式化器');
  ok(warnings.some((w) => w.startsWith('warn:')), '落回时要留下 warn 日志');

  // 兜底之后必须真能格式化出时间，不能是个空壳。
  const stamp = formatTimestamp(Date.parse('2026-10-19T12:07:29Z'), result, '');
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(stamp), `兜底格式化器要能出时间戳，实际 ${stamp}`);
  // 缓存命中：同一个坏时区再问一次，不重复告警、不重复构造。
  cachedFormatterFor(cache, 'Not/AZone', (level, msg) => warnings.push(`${level}:${msg}`));
  eq(warnings.length, 1, '同一个坏时区只告警一次（缓存生效）');
}

section('renderClockLinePure：坏 now 不许污染其它子句');

{
  const cfg = { includeSessionId: true, includeTurnCount: true };
  const flags = { idle: true, userGap: true, global: true };
  const rec = { lastTurnEndAt: 1_000, previousUserAt: 500, turns: 7 };
  const formatter = createTimestampFormatter('Asia/Shanghai');
  const line = renderClockLinePure({
    mode: 'supplement',
    sessionId: 's1',
    rec,
    now: Number.NaN, // 就是它：原来会渲染出 "NaNs ago"
    timeZone: 'Asia/Shanghai',
    formatter,
    cfg,
    flags,
    getGlobal: () => undefined,
    log: () => {},
  });
  ok(line !== null, '坏 now 时仍要给出时钟行（不能整行消失）');
  ok(!/NaN/.test(line), `绝对不能出现 NaN，实际 ${line}`);
  ok(line.includes('previous user message unavailable'), `算不出来的间隔要写 unavailable，实际 ${line}`);

  // 正例：正常 now 要真的算出间隔，别为了兜底把正常路也堵了。
  const good = renderClockLinePure({
    mode: 'supplement',
    sessionId: 's1',
    rec,
    now: 61_000,
    timeZone: 'Asia/Shanghai',
    formatter,
    cfg,
    flags,
    getGlobal: () => undefined,
    log: () => {},
  });
  ok(good.includes('previous user message 1m 0s ago'), `正常路径要算对，实际 ${good}`);
}

// ----------------------------------------------------------------

console.log(`\n${'='.repeat(56)}`);
console.log(`pass=${pass} fail=${fail}`);
if (fail > 0) process.exitCode = 1;
