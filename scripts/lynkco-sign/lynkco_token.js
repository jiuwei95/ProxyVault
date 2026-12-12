/*
 * 领克 App token / 设备上下文抓取
 * 适用：Surge / Loon / Quantumult X / Stash / Shadowrocket / Egern
 * 仓库：https://github.com/jiuwei95/ProxyVault
 * ------------------------------------------------------------------
 * 模式 A：http-request —— 任意已登录业务请求，取请求头里的 token 与设备上下文
 *   pattern: ^https?:\/\/(app-api-gw-toc\.lynkco\.com|h5-api\.lynkco\.com)\/up\/api\/
 *   写入 lynkco_token  : token 字符串（bearer<uuid>）
 *   写入 lynkco_device : { security, userId, devId, devBrand, devModel, osVersion, appVersion, appVersionName }
 *   设备上下文只是把 App 自己上报的值缓存下来复用，不做伪造
 *
 * 模式 B：http-response —— 登录 / 刷新 token 的响应里取 token
 *   pattern: ^https?:\/\/(app-services\.lynkco\.com\.cn|app-api-gw-toc\.lynkco\.com|h5-api\.lynkco\.com)\/.*(login|refresh|token)
 *   写入 lynkco_refresh : { refreshToken, deviceId, deviceType }，供签到脚本在 token 过期时自行续期
 *     来源：App 续期请求 GET app-services.lynkco.com.cn/auth/login/refresh?deviceId=..&deviceType=IOS&refreshToken=..
 *     的查询参数，以及登录 / 续期响应体里的 refreshToken 字段
 * ------------------------------------------------------------------
 */

const TOKEN_KEY = 'lynkco_token';
const DEVICE_KEY = 'lynkco_device';
const META_KEY = 'lynkco_token_meta';
const REFRESH_KEY = 'lynkco_refresh';
const TAG = '[lynkco-token]';

// Quantumult X 使用 $prefs；其余客户端使用 Surge 兼容的 $persistentStore
const IS_QX = typeof $task !== 'undefined';

const store = {
  get: (key) => (IS_QX ? $prefs.valueForKey(key) : $persistentStore.read(key)) ?? '',
  set: (key, val) => (IS_QX ? $prefs.setValueForKey(String(val), key) : $persistentStore.write(String(val), key)),
};

const log = (...args) => console.log(`${TAG} ${args.join(' ')}`);

/* ---------- 响应体里的 token：先看常见字段名，再递归往下找 ---------- */
const TOKEN_FIELDS = ['token', 'access_token', 'accessToken', 'centerToken', 'idToken'];

function pickToken(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return '';
  for (const field of TOKEN_FIELDS) {
    const v = obj[field];
    if (typeof v === 'string' && v.length > 20) return v;
  }
  for (const v of Object.values(obj)) {
    const t = typeof v === 'object' ? pickToken(v, depth + 1) : '';
    if (t) return t;
  }
  return '';
}

// 统一成请求头里的 bearer<uuid> 形式：响应体里的 token 通常是裸 uuid，也兼容 "Bearer <uuid>"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeToken(raw) {
  const token = String(raw ?? '').trim();
  const bare = token.replace(/^bearer\s*/i, '');
  return UUID_RE.test(bare) ? `bearer${bare}` : token;
}

function saveToken(raw, from) {
  const token = normalizeToken(raw);
  if (token.length < 16) return;
  if (store.get(TOKEN_KEY) === token) return;
  store.set(TOKEN_KEY, token);
  store.set(META_KEY, JSON.stringify({ from, at: new Date().toString() }));
  log('token 已更新，来源:', from, '长度:', token.length);
}

/* ---------- 续期凭据：refreshToken + deviceId ---------- */
const REFRESH_FIELDS = ['refreshToken', 'refresh_token'];

function pickRefresh(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return '';
  for (const field of REFRESH_FIELDS) {
    const v = obj[field];
    if (typeof v === 'string' && v.length > 20) return v;
  }
  for (const v of Object.values(obj)) {
    const t = typeof v === 'object' ? pickRefresh(v, depth + 1) : '';
    if (t) return t;
  }
  return '';
}

function queryOf(url) {
  const out = {};
  const q = String(url ?? '').split('?')[1] ?? '';
  for (const kv of q.split('&')) {
    const i = kv.indexOf('=');
    if (i > 0) {
      try {
        out[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
      } catch {
        out[kv.slice(0, i)] = kv.slice(i + 1);
      }
    }
  }
  return out;
}

function saveRefresh(patch, from) {
  let cur = {};
  try {
    cur = JSON.parse(store.get(REFRESH_KEY) || '{}') ?? {};
  } catch {
    cur = {};
  }
  const next = { ...cur };
  if (patch.refreshToken) next.refreshToken = normalizeToken(patch.refreshToken);
  if (patch.deviceId) next.deviceId = patch.deviceId;
  if (patch.deviceType) next.deviceType = patch.deviceType;
  const json = JSON.stringify(next);
  if (json === JSON.stringify(cur)) return;
  store.set(REFRESH_KEY, json);
  log('续期凭据已更新，来源:', from, '字段:', Object.keys(next).join(','));
}

/* ---------- 请求头里的 token + 设备上下文 ---------- */
// 存储字段 → App 上报的请求头（小写）
const DEVICE_FIELDS = {
  security: 'sweet_security_info',
  userId: 'gl_user_id',
  devId: 'gl_dev_id',
  devBrand: 'gl_dev_brand',
  devModel: 'gl_dev_model',
  osVersion: 'gl_os_version',
  appVersion: 'gl_app_version',
  appVersionName: 'appversionname',
};

const lowerHeaders = (headers) =>
  Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [String(k).toLowerCase(), v]));

function captureDevice(headers) {
  const dev = {};
  for (const [field, header] of Object.entries(DEVICE_FIELDS)) {
    if (headers[header]) dev[field] = headers[header];
  }
  const fields = Object.keys(dev);
  if (!fields.length) return;
  // 每个业务请求都会触发，内容没变就不重复写入
  const json = JSON.stringify(dev);
  if (store.get(DEVICE_KEY) === json) return;
  store.set(DEVICE_KEY, json);
  log('设备上下文已缓存，字段:', fields.join(','));
}

function fromRequest() {
  try {
    const headers = lowerHeaders($request?.headers);
    const token = headers.token || headers['x-auth-token'] || '';
    if (token) saveToken(token, 'request-header');
    captureDevice(headers);
  } catch (e) {
    log('request 模式异常', e);
  }
}

function fromResponse() {
  try {
    // 续期请求的查询参数里带着 refreshToken 与 deviceId
    const q = queryOf($request?.url);
    if (q.refreshToken || q.deviceId) {
      saveRefresh({ refreshToken: q.refreshToken, deviceId: q.deviceId, deviceType: q.deviceType }, 'refresh-query');
    }

    const body = $response?.body;
    if (!body) return;
    let json;
    try {
      json = JSON.parse(body);
    } catch {
      return;
    }
    const token = pickToken(json);
    if (token) saveToken(token, 'response-body');
    const refresh = pickRefresh(json);
    if (refresh) saveRefresh({ refreshToken: refresh }, 'response-body');
  } catch (e) {
    log('response 模式异常', e);
  }
}

// 不修改请求 / 响应，只读取后原样放行
if (typeof $response !== 'undefined' && $response) {
  fromResponse();
  $done({});
} else if (typeof $request !== 'undefined' && $request) {
  fromRequest();
  $done({});
} else {
  $done();
}
