/*
 * 领克 App 每日自动任务 —— cron 脚本
 * 适用：Surge / Loon / Quantumult X / Stash / Shadowrocket / Egern
 * 仓库：https://github.com/jiuwei95/ProxyVault
 * ------------------------------------------------------------------
 * 每次运行依次完成：
 *   1) 签到            GET  /up/api/v1/user/sign/day/info        （查状态）
 *                      POST /up/api/v1/user/sign/upgrade/secured （X-Scene-Code: SIGN_IN）
 *                      POST /up/api/v1/user/sign/upgrade          （旧接口兜底）
 *   2) 补签（可选）    POST /up/api/v1/user/sign/supplementSign  body {date: 毫秒}
 *                      仅当 autoSupplement 开启且账号有补签卡时执行
 *   3) 签到日历        POST /up/api/v1/user/sign/sign/info       body {startDate, endDate}
 *   4) 连签 / 补签卡   GET  /up/api/v1/userReward/getContinueDaysAndSignCard
 *   5) 签到任务进度    GET  /up/api/v1/userReward/getTaskList
 *   6) 积分 / 能量     GET  /up/api/v1/user/collection/detail/point
 *                      GET  /up/api/v1/user/collection/detail/energy
 *   7) 汇总推送一条通知
 *
 * token 过期自动续期（领克 App 不在后台时 token 很快失效）：
 *   GET app-services.lynkco.com.cn/auth/login/refresh?deviceId=..&deviceType=IOS&refreshToken=..
 *   同样走网关签名，token 头带当前（已过期的）token。refreshToken / deviceId 由 lynkco_token.js
 *   从 App 自己的续期请求里抓取。只在签到返回 token 失效时才续期，避免频繁轮换凭据。
 *
 * 说明：本 App 的「任务」只有签到类与连续签到里程碑（7/25/85/365 天），
 * 里程碑按连签天数自动达成，没有单独的领取接口；浏览/点赞/分享类任务
 * 由行为埋点统计，无对应可提交的接口，脚本不做模拟。
 *
 * 网关签名（阿里云 API 网关 Kaede / HmacSHA256）
 *   AppKey    : 203760416        ← 原生客户端的调用方，签到接口只授权给它
 *   AppSecret : e1msl9aqd101gfcjpo873hrs5jg752og
 *
 *   参与签名的头（区分大小写排序，token 排最后）：
 *     X-Ca-Key, X-Ca-Nonce, X-Ca-Signature-Method, X-Ca-Timestamp, X-Ca-Version, token
 *
 *   StringToSign（换行分隔，第 3 行 Content-MD5 为空；第 5 行为 Date）：
 *     METHOD \n Accept \n \n Content-Type \n Date \n
 *     X-Ca-Key:.. \n X-Ca-Nonce:.. \n X-Ca-Signature-Method:HmacSHA256 \n
 *     X-Ca-Timestamp:.. \n X-Ca-Version:1 \n token:.. \n
 *     /path?sortedQuery
 *
 *   X-Ca-Signature         = base64(HMAC-SHA256(AppSecret, StringToSign))
 *   X-Ca-Signature-Headers = 上面那串头的名字，逗号分隔
 *
 * 业务登录态：请求头 token: bearer<uuid>
 *   签名已用 App 实抓的续期请求逐字节验证一致
 * ------------------------------------------------------------------
 */

const CONF = {
  appKey: '203760416',
  appSecret: 'e1msl9aqd101gfcjpo873hrs5jg752og',
  hosts: ['https://app-api-gw-toc.lynkco.com', 'https://h5-api.lynkco.com'],
  tokenKey: 'lynkco_token', // 持久化 token 的 key
  deviceKey: 'lynkco_device', // 持久化设备上下文（可选，提升通过率）
  logKey: 'lynkco_sign_log', // 最近一次运行结果
  refreshKey: 'lynkco_refresh', // 续期凭据 { refreshToken, deviceId, deviceType }
  authHost: 'https://app-services.lynkco.com.cn', // 续期接口所在网关
  hardToken: '', // 固定 token：填了就优先使用，不再读取自动抓取的值
  sceneCode: 'SIGN_IN',
  autoSupplement: false, // 自动补签：会消耗补签卡，默认关闭，需要时改 true
  maxSupplementPerRun: 3, // 单次最多补签几天
};

const TAG = '[lynkco-sign]';
const OK_CODES = ['200', '0'];
const AUTH_FAIL_CODES = ['10007', '401'];

/* ===================== 客户端环境适配 ===================== */
// Quantumult X 使用 $prefs / $notify / $task；其余客户端使用 Surge 兼容的 $persistentStore / $notification / $httpClient
const IS_QX = typeof $task !== 'undefined';

const store = {
  get: (key) => (IS_QX ? $prefs.valueForKey(key) : $persistentStore.read(key)) ?? '',
  set: (key, val) => (IS_QX ? $prefs.setValueForKey(String(val), key) : $persistentStore.write(String(val), key)),
};

const notify = (title, subtitle = '', body = '') =>
  IS_QX ? $notify(title, subtitle, body) : $notification.post(title, subtitle, body);

const log = (...args) => console.log(`${TAG} ${args.join(' ')}`);

/* ================= 纯 JS SHA256 / HMAC-SHA256 / Base64 ================= */
// JavaScriptCore 没有 crypto 模块，这里自带一份实现
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    } else if (c < 0xd800 || c >= 0xe000) {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    } else {
      i++;
      c = 0x10000 + (((c & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
  }
  return out;
}

const ror = (x, n) => (x >>> n) | (x << (32 - n));

function sha256Bytes(bytes) {
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const msg = [...bytes];
  const bitLen = msg.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  msg.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

  const w = new Array(64);
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const p = off + i * 4;
      w[i] = (msg[p] << 24) | (msg[p + 1] << 16) | (msg[p + 2] << 8) | msg[p + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA_K[i] + w[i]) | 0;
      const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, k) => {
      H[k] = (H[k] + v) | 0;
    });
  }
  return H.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
}

function hmacSha256Bytes(keyBytes, msgBytes) {
  const BLOCK = 64;
  const key = keyBytes.length > BLOCK ? sha256Bytes(keyBytes) : [...keyBytes];
  while (key.length < BLOCK) key.push(0);
  const outer = key.map((b) => b ^ 0x5c);
  const inner = key.map((b) => b ^ 0x36);
  return sha256Bytes([...outer, ...sha256Bytes([...inner, ...msgBytes])]);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64Encode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const rest = bytes.length - i;
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64_CHARS[(n >>> 18) & 63] + B64_CHARS[(n >>> 12) & 63];
    s += rest > 1 ? B64_CHARS[(n >>> 6) & 63] : '=';
    s += rest > 2 ? B64_CHARS[n & 63] : '=';
  }
  return s;
}

const hmacSha256Base64 = (secret, msg) => base64Encode(hmacSha256Bytes(utf8Bytes(secret), utf8Bytes(msg)));

/* ===================== 网关签名头 ===================== */
function uuidv4() {
  let s = '';
  for (let i = 0; i < 36; i++) {
    if ([8, 13, 18, 23].includes(i)) {
      s += '-';
    } else if (i === 14) {
      s += '4';
    } else {
      let r = Math.floor(Math.random() * 16);
      if (i === 19) r = (r & 3) | 8;
      s += r.toString(16);
    }
  }
  return s;
}

// path 中的 query 需按 key 字典序重排后再参与签名
function canonicalPath(url) {
  const idx = url.indexOf('?');
  if (idx < 0) return url;
  const path = url.slice(0, idx);
  const map = {};
  for (const kv of url.slice(idx + 1).split('&')) {
    if (!kv) continue;
    const i = kv.indexOf('=');
    map[i < 0 ? kv : kv.slice(0, i)] = i < 0 ? '' : kv.slice(i + 1);
  }
  const joined = Object.keys(map)
    .sort()
    .map((k) => (map[k] ? `${k}=${map[k]}` : k))
    .join('&');
  return joined ? `${path}?${joined}` : path;
}

const pad2 = (n) => String(n).padStart(2, '0');
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BEIJING_OFFSET_MS = 8 * 3600 * 1000;

/* App 用的 Date 格式：北京时间 + 字面量 GMT+8（不是标准 HTTP GMT），如 Wed, 09 Dec 2026 01:07:52 GMT+8 */
function appDate(ms = Date.now()) {
  const t = new Date(ms + BEIJING_OFFSET_MS);
  const date = `${DAY_NAMES[t.getUTCDay()]}, ${pad2(t.getUTCDate())} ${MON_NAMES[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
  const time = `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}:${pad2(t.getUTCSeconds())}`;
  return `${date} ${time} GMT+8`;
}

// 北京时间的 YYYY-MM-DD
const todayStr = () => new Date(Date.now() + BEIJING_OFFSET_MS).toISOString().slice(0, 10);

/* 参与签名的头：区分大小写排序后 X-Ca-* 在前、token 最后 */
function buildSignHeaders(method, url, token, extra = {}) {
  const accept = 'application/json';
  const contentType = 'application/json; charset=UTF-8';
  const now = Date.now();
  const date = appDate(now);
  const caHeaders = {
    'X-Ca-Key': CONF.appKey,
    'X-Ca-Nonce': uuidv4().toUpperCase(),
    'X-Ca-Signature-Method': 'HmacSHA256',
    'X-Ca-Timestamp': String(now),
    'X-Ca-Version': '1',
  };
  if (token) caHeaders.token = token;
  const names = Object.keys(caHeaders);

  // StringToSign：METHOD \n Accept \n Content-MD5(空) \n Content-Type \n Date \n <排序后的头> \n path
  const stringToSign = [
    method.toUpperCase(),
    accept,
    '',
    contentType,
    date,
    ...[...names].sort().map((n) => `${n}:${caHeaders[n]}`),
    canonicalPath(url),
  ].join('\n');

  return {
    accept,
    'content-type': contentType,
    date,
    ...caHeaders,
    'X-Ca-Signature-Headers': names.join(','),
    'X-Ca-Signature': hmacSha256Base64(CONF.appSecret, stringToSign),
    ...extra,
  };
}

/* 复用 App 自己上报的设备上下文（有则带上，提高风控通过率） */
const DEVICE_HEADER_MAP = {
  security: ['sweet_security_info'],
  userId: ['gl_user_id'],
  devId: ['gl_dev_id'],
  devBrand: ['gl_dev_brand'],
  devModel: ['gl_dev_model'],
  osVersion: ['gl_os_version'],
  appVersion: ['gl_app_version', 'appversioncode'],
  appVersionName: ['appversionname'],
};

function deviceHeaders() {
  const dev = parseJson(store.get(CONF.deviceKey));
  if (!dev) return {};
  const out = {};
  for (const [field, headerNames] of Object.entries(DEVICE_HEADER_MAP)) {
    if (dev[field]) headerNames.forEach((name) => (out[name] = dev[field]));
  }
  out.publicplatform = 'iOS';
  out.gl_dev_platform = 'iOS';
  return out;
}

/* ===================== HTTP ===================== */
function request(method, host, path, token, extraHeaders, body = '') {
  const opts = { url: host + path, headers: buildSignHeaders(method, path, token, extraHeaders) };
  if (method === 'POST') opts.body = body;

  if (IS_QX) {
    return $task.fetch({ ...opts, method }).then(
      (resp) => ({ status: resp.statusCode ?? 0, body: resp.body ?? '', headers: resp.headers ?? {} }),
      (err) => ({ status: -1, body: `request error: ${err?.error ?? err}`, headers: {} }),
    );
  }

  return new Promise((resolve) => {
    const callback = (err, resp, data) => {
      if (err) {
        resolve({ status: -1, body: `request error: ${err}`, headers: {} });
        return;
      }
      resolve({
        status: resp?.status ?? resp?.statusCode ?? 0,
        body: data == null ? '' : String(data),
        headers: resp?.headers ?? {},
      });
    };
    if (method === 'GET') $httpClient.get(opts, callback);
    else $httpClient.post(opts, callback);
  });
}

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const codeOf = (obj) => String(obj?.code ?? obj?.status ?? '');

// 与 lynkco_token.js 保持一致：统一成 bearer<uuid>，兼容手动填入的裸 uuid 或 "Bearer <uuid>"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeToken(raw) {
  const token = String(raw ?? '').trim();
  const bare = token.replace(/^bearer\s*/i, '');
  return UUID_RE.test(bare) ? `bearer${bare}` : token;
}

/* ===================== 主流程 ===================== */
const isOk = (code) => OK_CODES.includes(code);
const isAuthFail = (code) => AUTH_FAIL_CODES.includes(code);

/* 北京时间当月范围：月初 00:00 与月末 23:59:59.999 的毫秒时间戳 */
function monthRange() {
  const t = new Date(Date.now() + BEIJING_OFFSET_MS);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  return {
    year: y,
    month: m + 1,
    days: new Date(Date.UTC(y, m + 1, 0)).getUTCDate(),
    start: Date.UTC(y, m, 1) - BEIJING_OFFSET_MS,
    end: Date.UTC(y, m + 1, 0) - BEIJING_OFFSET_MS + 86400000 - 1,
  };
}

/* 某一天（北京时间）的毫秒时间戳 */
const dayMs = (year, monthIndex, day) => Date.UTC(year, monthIndex, day) - BEIJING_OFFSET_MS;
const dateKey = (year, monthIndex, day) => `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;

/* 1. 签到：已签直接返回，未签走 secured，失败落旧接口 */
async function doSign(host, token, dev) {
  const info = await request('GET', host, '/up/api/v1/user/sign/day/info', token, dev);
  const infoJson = parseJson(info.body);
  const code = codeOf(infoJson);
  log('签到状态', host, info.status, info.body.slice(0, 200));

  if (isAuthFail(code)) return { authFailed: true, code };
  if (!isOk(code)) return { ok: false, msg: '状态查询异常', detail: infoJson?.message || infoJson?.msg || info.body.slice(0, 120) || `HTTP ${info.status}` };

  const data = infoJson?.data ?? {};
  if (Number(data.signStatus) === 1) {
    return { ok: true, skipped: true, msg: '今日已签到', data };
  }

  const headers = { 'X-Scene-Code': CONF.sceneCode, ...dev };
  let resp = await request('POST', host, '/up/api/v1/user/sign/upgrade/secured', token, headers);
  let json = parseJson(resp.body);
  let rc = codeOf(json);
  log('签到 secured', host, resp.status, resp.body.slice(0, 300));

  if (!isOk(rc)) {
    resp = await request('POST', host, '/up/api/v1/user/sign/upgrade', token, headers);
    json = parseJson(resp.body);
    rc = codeOf(json);
    log('签到 legacy', host, resp.status, resp.body.slice(0, 300));
  }

  if (isOk(rc)) return { ok: true, msg: '签到成功', data: json?.data ?? {} };
  if (isAuthFail(rc)) return { authFailed: true, code: rc };
  return { ok: false, msg: '签到失败', detail: json?.message || json?.msg || resp.body.slice(0, 150) || `HTTP ${resp.status}` };
}

/* 2. 连签天数与补签卡 */
async function fetchStreak(host, token, dev) {
  const resp = await request('GET', host, '/up/api/v1/userReward/getContinueDaysAndSignCard', token, dev);
  const json = parseJson(resp.body);
  if (!isOk(codeOf(json))) return null;
  const d = json?.data ?? {};
  return {
    continueDays: Number(d.continueDays ?? d.continueSignDays ?? 0),
    signCardNumber: Number(d.signCardNumber ?? d.signCard ?? 0),
  };
}

/* 3. 当月签到日历：返回已签日期集合 */
async function fetchCalendar(host, token, dev) {
  const { start, end } = monthRange();
  const resp = await request(
    'POST',
    host,
    '/up/api/v1/user/sign/sign/info',
    token,
    dev,
    JSON.stringify({ startDate: start, endDate: end }),
  );
  const json = parseJson(resp.body);
  if (!isOk(codeOf(json))) return null;

  const data = json?.data ?? {};
  const signed = new Set();
  for (const key of Object.keys(data)) {
    const item = data[key];
    if (item && Number(item.signStatus) === 1) signed.add(key);
  }
  return signed;
}

/* 4. 补签：消耗补签卡 */
async function doSupplement(host, token, dev, ms) {
  const resp = await request(
    'POST',
    host,
    '/up/api/v1/user/sign/supplementSign',
    token,
    dev,
    JSON.stringify({ date: ms }),
  );
  const json = parseJson(resp.body);
  const code = codeOf(json);
  log('补签', new Date(ms).toISOString().slice(0, 10), resp.status, resp.body.slice(0, 200));
  return { ok: isOk(code), code, msg: json?.message || json?.msg || '' };
}

/* 5. 签到任务进度（7 / 25 / 85 / 365 天里程碑） */
async function fetchTasks(host, token, dev) {
  const resp = await request('GET', host, '/up/api/v1/userReward/getTaskList', token, dev);
  const json = parseJson(resp.body);
  if (!isOk(codeOf(json))) return null;
  const list = Array.isArray(json?.data) ? json.data : [];
  return list.map((t, i) => ({
    index: i,
    remain: Number(t.taskProcess ?? 0),
    name: t.taskName || t.name || `任务${i + 1}`,
  }));
}

/* 6. 积分 / 能量余额 */
async function fetchBalance(host, token, dev, kind) {
  const resp = await request('GET', host, `/up/api/v1/user/collection/detail/${kind}`, token, dev);
  const json = parseJson(resp.body);
  if (!isOk(codeOf(json))) return null;
  const d = json?.data ?? {};
  if (typeof d === 'number') return d;
  const v = d[kind] ?? d.value ?? d.amount ?? d.balance ?? d.total ?? d.count;
  return v === undefined ? null : Number(v);
}

/* token 续期：成功返回新 token，失败返回 { error } */
const TOKEN_FIELDS = ['token', 'access_token', 'accessToken', 'centerToken', 'idToken'];
const REFRESH_FIELDS = ['refreshToken', 'refresh_token'];

function pickField(obj, fields, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return '';
  for (const f of fields) {
    const v = obj[f];
    if (typeof v === 'string' && v.length > 20) return v;
  }
  for (const v of Object.values(obj)) {
    const t = typeof v === 'object' ? pickField(v, fields, depth + 1) : '';
    if (t) return t;
  }
  return '';
}

async function renewToken(oldToken, dev) {
  const cred = parseJson(store.get(CONF.refreshKey)) ?? {};
  if (!cred.refreshToken || !cred.deviceId) {
    return { error: '没有续期凭据，请打开一次领克 App 让它自己续期一次' };
  }
  const query = [
    `deviceId=${encodeURIComponent(cred.deviceId)}`,
    `deviceType=${encodeURIComponent(cred.deviceType || 'IOS')}`,
    `refreshToken=${encodeURIComponent(normalizeToken(cred.refreshToken))}`,
  ].join('&');
  const resp = await request('GET', CONF.authHost, `/auth/login/refresh?${query}`, oldToken, dev);
  log('续期', resp.status, resp.body.slice(0, 300).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '***'));

  const json = parseJson(resp.body);
  const access = normalizeToken(pickField(json, TOKEN_FIELDS));
  if (!access || access === oldToken) {
    return { error: `续期失败：${json?.message || json?.msg || `HTTP ${resp.status}`}` };
  }

  store.set(CONF.tokenKey, access);
  store.set('lynkco_token_meta', JSON.stringify({ from: 'sign-renew', at: new Date().toString() }));
  const refresh = pickField(json, REFRESH_FIELDS);
  if (refresh) store.set(CONF.refreshKey, JSON.stringify({ ...cred, refreshToken: normalizeToken(refresh) }));
  log('续期成功，新 token 已保存', refresh ? '（refreshToken 已轮换）' : '');
  return { token: access };
}

async function runOnHost(host, token, dev) {
  const sign = await doSign(host, token, dev);
  if (sign.authFailed) return { authFailed: true };
  if (!sign.ok) return { ok: false, msg: sign.msg, detail: sign.detail };

  const lines = [];

  const streak = await fetchStreak(host, token, dev);
  if (streak) {
    lines.push(`连签 ${streak.continueDays} 天｜补签卡 ${streak.signCardNumber} 张`);
  }

  // 补签：仅在开启且确实有卡时执行
  if (CONF.autoSupplement && streak && streak.signCardNumber > 0) {
    const signed = await fetchCalendar(host, token, dev);
    if (signed) {
      const { year, month, days } = monthRange();
      const now = Date.now();
      const missed = [];
      for (let d = 1; d <= days; d++) {
        const ms = dayMs(year, month - 1, d);
        if (ms > now) break; // 未来不补
        if (todayStr() === dateKey(year, month - 1, d)) continue; // 今天交给签到
        if (!signed.has(dateKey(year, month - 1, d))) missed.push({ d, ms });
      }

      let done = 0;
      for (const item of missed) {
        if (done >= CONF.maxSupplementPerRun || done >= streak.signCardNumber) break;
        const r = await doSupplement(host, token, dev, item.ms);
        if (r.ok) done += 1;
        else if (r.code === 'userSign.supplementSign.notHaveCard') break;
      }
      lines.push(done ? `补签：成功 ${done} 天` : `补签：漏 ${missed.length} 天，未补`);
    }
  }

  const tasks = await fetchTasks(host, token, dev);
  if (tasks && tasks.length) {
    const doneCount = tasks.filter((t) => t.remain === 0).length;
    lines.push(`签到任务：${doneCount}/${tasks.length} 已完成`);
  }

  const [point, energy] = await Promise.all([
    fetchBalance(host, token, dev, 'point'),
    fetchBalance(host, token, dev, 'energy'),
  ]);
  if (point !== null || energy !== null) {
    lines.push(`积分 ${point ?? '-'}｜能量 ${energy ?? '-'}`);
  }

  return { ok: true, msg: sign.skipped ? '今日已签到' : '签到成功', lines };
}

async function runAllHosts(token, dev) {
  let result = null;
  // 多网关依次尝试：任一成功即停；token 失效换网关也没用，直接停
  for (const host of CONF.hosts) {
    result = await runOnHost(host, token, dev);
    if (result.ok || result.authFailed) break;
  }
  return result;
}

async function main() {
  let token = normalizeToken(CONF.hardToken || store.get(CONF.tokenKey));
  if (!token) {
    notify('领克签到失败', '未获取到 token', `请先启用配置，在 App 内打开一次签到页，或手动写入持久化存储 ${CONF.tokenKey}`);
    return;
  }

  const dev = deviceHeaders();
  let result = await runAllHosts(token, dev);
  let renewed = false;

  // token 失效：用 refreshToken 续期后重试一次（固定 token 模式不续期）
  if (result.authFailed && !CONF.hardToken) {
    const r = await renewToken(token, dev);
    if (r.token) {
      token = r.token;
      renewed = true;
      result = await runAllHosts(token, dev);
    } else {
      result = { ok: false, msg: 'token 失效', detail: r.error };
    }
  }
  if (result.authFailed) result = { ok: false, msg: 'token 失效', detail: '续期后仍失效，请打开领克 App 重新登录' };

  const date = todayStr();
  const lines = result.ok ? [...result.lines] : [result.detail || '所有网关均不可用'];
  if (renewed) lines.push('token 已自动续期');

  store.set(CONF.logKey, JSON.stringify({ date, time: new Date().toString(), ok: result.ok, msg: result.msg, renewed, lines }));
  notify(result.ok ? '领克签到' : '领克签到失败', `${date} ${result.msg}`, lines.join('\n'));
  log('完成', result.msg, lines.join(' | '));
}

main()
  .catch((e) => {
    log('脚本异常', e?.stack ?? e);
    notify('领克每日任务', '脚本异常', String(e?.message ?? e));
  })
  .finally(() => $done());
