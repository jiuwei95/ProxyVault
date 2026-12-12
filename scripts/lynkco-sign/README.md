# 领克 App 每日签到与任务

自动抓取 token、过期自动续期，每天定时完成签到，并汇总连签天数、补签卡、任务进度和积分余额，一条通知推给你。默认每天 **07:17**（北京时间）。

## 🚀 快速开始

1. 添加下方对应客户端的订阅地址。
2. 开启 MITM 并信任证书。
3. 打开领克 App，进一次 **我的 → 签到** 页，脚本会自动保存 token。
4. 让领克 App 自己续期一次 token（划掉 App，过一两个小时再打开即可），脚本会保存续期凭据。
5. 完成。之后每天自动执行并推送结果；token 过期时自动续期，领克 App 不用常驻后台。

## 🔗 订阅地址

**Surge · Shadowrocket** · 模块

```text
https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/surge/modules/lynkco-sign/LynkCo-Sign.sgmodule
```

**Loon** · 插件

```text
https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/loon/plugins/lynkco-sign/LynkCo-Sign.plugin
```

**Quantumult X** · 任务订阅（已自动关联重写，只加这一个）

```text
https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/quantumultx/tasks/lynkco-sign/lynkco-sign.json
```

**Stash** · 覆写

```text
https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/stash/overrides/lynkco-sign/LynkCo-Sign.stoverride
```

**Egern** · 模块

```text
https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/egern/modules/lynkco-sign/LynkCo-Sign.yaml
```

## 📋 每次运行做什么

| 步骤 | 接口 | 说明 |
|---|---|---|
| 0. 续期（按需） | `GET app-services…/auth/login/refresh` | 仅在签到返回 token 失效时调用，换到新 token 后重试一次 |
| 1. 查签到状态 | `GET /up/api/v1/user/sign/day/info` | `signStatus=1` 表示今天已签，直接跳过 |
| 2. 执行签到 | `POST /up/api/v1/user/sign/upgrade/secured` | 头 `X-Scene-Code: SIGN_IN`；失败自动落旧接口 `/upgrade` |
| 3. 连签与补签卡 | `GET /up/api/v1/userReward/getContinueDaysAndSignCard` | 读取连签天数、可用补签卡数量 |
| 4. 自动补签（可选） | `POST /up/api/v1/user/sign/supplementSign` | **默认关闭**，开启后消耗补签卡，见下方说明 |
| 5. 签到任务进度 | `GET /up/api/v1/userReward/getTaskList` | 7 / 25 / 85 / 365 天里程碑的完成情况 |
| 6. 积分与能量 | `GET /up/api/v1/user/collection/detail/point` · `/energy` | 当前余额 |
| 7. 推送汇总 | — | 一条通知；失败时标题为「领克签到失败」并写明原因 |

通知示例：

```text
领克签到
2026-12-12 签到成功
连签 6 天｜补签卡 2 张
签到任务：0/4 已完成
积分 1280｜能量 340
```

## ⚠️ 关于「所有任务」

这个 App 的任务体系只有两类：

1. **签到** —— 本脚本自动完成。
2. **连续签到里程碑**（7 / 25 / 85 / 365 天）—— 按连签天数**自动达成**，没有单独的「领取」接口，脚本只读取进度并展示。

至于浏览文章、点赞、收藏、分享这类任务，客户端是用行为埋点（sensorsdata）统计的，服务端**没有对应的可提交接口**。要让它们自动完成，只能伪造埋点事件，那属于刷量，脚本不做。

所以本脚本覆盖的是「每天能通过接口真正完成的所有动作」，不含行为类任务。

## 🩹 自动补签

补签会**消耗补签卡**，所以默认关闭。需要时打开 `lynkco_sign.js` 里的开关：

```js
autoSupplement: false,      // 改成 true 开启自动补签
maxSupplementPerRun: 3,     // 单次最多补几天，防止一次烧光
```

开启后的行为：

- 读取当月签到日历，找出漏签的日期；
- 跳过今天（今天由正常签到处理）和未来日期；
- 按补签卡数量上限补签，卡用完即停；
- 通知里会显示「补签：成功 N 天」。

## 🛠 自定义

**改签到时间**（各客户端改的位置不同）：

| 客户端 | 改哪里 |
|---|---|
| Surge / Shadowrocket | 模块 `cronexp="{{{minute}}} {{{hour}}} * * *"`，或在模块参数里填 hour / minute |
| Loon | 插件参数「签到时间」，默认 `17 7 * * *` |
| Quantumult X | 任务 `config` 开头的 `17 7 * * *` |
| Stash | 覆写参数「签到时间」，默认 `17 7 * * *` |
| Egern | 模块 `compat_arguments` 里的 `CRON` |

**固定 token**：编辑 `lynkco_sign.js` 的 `CONF.hardToken`，或直接把 token 写进持久化存储 `lynkco_token`。

## 🔑 持久化存储

| Key | 内容 | 写入方 |
|---|---|---|
| `lynkco_token` | `bearer<uuid>` 形式的登录态 | `lynkco_token.js` |
| `lynkco_device` | 设备上下文 JSON（`sweet_security_info`、`gl_user_id`、`gl_dev_id` 等） | `lynkco_token.js` |
| `lynkco_refresh` | 续期凭据 JSON（`refreshToken`、`deviceId`、`deviceType`） | `lynkco_token.js`，续期轮换时 `lynkco_sign.js` |
| `lynkco_sign_log` | 最近一次运行结果 | `lynkco_sign.js` |

`lynkco_device` 只是把 App 自己上报的请求头缓存下来复用，不做伪造；缺失时脚本照常运行。

## ❓ 排错

| 现象 | 原因 / 处理 |
|---|---|
| `未获取到 token` | 配置未启用，或还没进过签到页；打开 App 进一次「我的 → 签到」 |
| `10007 用户未登录` | 请求没带 token，检查 `lynkco_token` 是否有值 |
| `401 uaa.oauthAccessToken.not.exist` | token 过期。脚本会自动续期；通知里出现「token 已自动续期」即已处理 |
| `没有续期凭据` | 还没抓到 App 的续期请求；划掉领克 App，过一两个小时再打开一次 |
| `续期失败` / `续期后仍失效` | refreshToken 也过期了（如在别处重新登录过），打开领克 App 重新登录一次 |
| `400 Invalid Signature` | 网关签名不对，见下方签名说明 |
| `403 Unauthorized Consumer` | 用了错误的 AppKey，签到接口只认原生客户端的调用方 |
| `补签：漏 N 天，未补` | 补签卡为 0，或 `autoSupplement` 没开 |
| 到点没有通知 | 客户端未常驻后台，或 VPN 已断开 |
| Loon 装了没反应 | 确认 Loon 版本 ≥ 3.5，且插件里三条脚本都显示为「已启用」 |

## 🔬 逆向结论

### 接口清单

| 用途 | 请求 |
|---|---|
| 今日状态 | `GET /up/api/v1/user/sign/day/info` |
| 执行签到 | `POST /up/api/v1/user/sign/upgrade/secured`，头 `X-Scene-Code: SIGN_IN` |
| 旧版兜底 | `POST /up/api/v1/user/sign/upgrade` |
| 补签 | `POST /up/api/v1/user/sign/supplementSign`，body `{date: 毫秒}` |
| 签到日历 | `POST /up/api/v1/user/sign/sign/info`，body `{startDate, endDate}` |
| 连签与补签卡 | `GET /up/api/v1/userReward/getContinueDaysAndSignCard` |
| 签到任务 | `GET /up/api/v1/userReward/getTaskList` |
| 签到奖励列表 | `POST /up/api/v1/userReward/getPage` |
| 积分 / 能量 | `GET /up/api/v1/user/collection/detail/point` · `/energy` |
| 场景密钥 | `GET /app/signature/secret`，需头 `X-Scene-Code` |
| token 续期 | `GET app-services.lynkco.com.cn/auth/login/refresh?deviceId=..&deviceType=IOS&refreshToken=..`，头 `token` 带旧 token |

### 网关签名（阿里云 API 网关 Kaede / HmacSHA256）

签到接口只授权给**原生客户端**的调用方。H5 端使用的 `204644386` 会被拦成
`403 Unauthorized Consumer`，必须换成原生客户端的 AppKey。

```text
AppKey    : 203760416
AppSecret : e1msl9aqd101gfcjpo873hrs5jg752og

参与签名的头（区分大小写排序，X-Ca-* 在前、token 最后）：
  X-Ca-Key, X-Ca-Nonce, X-Ca-Signature-Method, X-Ca-Timestamp, X-Ca-Version, token

StringToSign（换行分隔，第 3 行为空）：
  METHOD \n Accept \n \n Content-Type \n Date \n
  X-Ca-Key:.. \n X-Ca-Nonce:.. \n X-Ca-Signature-Method:HmacSHA256 \n
  X-Ca-Timestamp:.. \n X-Ca-Version:1 \n token:.. \n
  /path?sortedQuery

X-Ca-Signature         = base64(HMAC-SHA256(AppSecret, StringToSign))
X-Ca-Signature-Headers = 上面那串头的名字，逗号分隔
```

三个容易踩的坑：

1. **排序区分大小写**。`token` 是小写，ASCII 里排在大写 `X-Ca-*` 之后，所以它在最后；按不区分大小写排序会把 `token` 排到最前，签名必然失败。
2. **`Accept` 与 `Content-Type` 参与签名**。原生客户端固定 `application/json` 和 `application/json; charset=UTF-8`，两个都要原样带进 StringToSign 和请求头。
3. **`Date` 头格式特殊**。格式是 `Wed, 09 Dec 2026 01:07:52 GMT+8`——本地时间加字面量 `GMT+8`，不是标准 HTTP GMT 格式。

登录态放在请求头 `token: bearer<uuid>`。POST 带 JSON body 时不需要 Content-MD5，签名第 3 行留空即可。

### 自检

签名错误时网关返回 `400 Invalid Signature`，并在响应头 `x-ca-error-message` 中回显它自己计算的
StringToSign，可逐字符对照定位差异。签名正确但 token 无效时返回
`200 {"code":"401","message":"uaa.oauthAccessToken.not.exist"}`。
