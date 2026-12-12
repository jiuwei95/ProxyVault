<div align="center">

# ProxyVault

代理工具资源合集 · 模块 / 插件 / 覆写 / 脚本

![Surge](https://img.shields.io/badge/Surge-✓-blue)
![Shadowrocket](https://img.shields.io/badge/Shadowrocket-✓-blue)
![Loon](https://img.shields.io/badge/Loon-✓-blue)
![Quantumult X](https://img.shields.io/badge/Quantumult%20X-✓-blue)
![Stash](https://img.shields.io/badge/Stash-✓-blue)
![Egern](https://img.shields.io/badge/Egern-✓-blue)

</div>

## 📦 资源

| 资源 | Surge · Shadowrocket | Loon | Quantumult X | Stash | Egern |
|---|:---:|:---:|:---:|:---:|:---:|
| [**领克 App 每日签到与任务**](https://github.com/jiuwei95/ProxyVault/tree/main/scripts/lynkco-sign)<br><sub>自动抓 token · 过期自动续期 · 定时签到 · 连签/任务/积分汇总</sub> | [模块](https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/surge/modules/lynkco-sign/LynkCo-Sign.sgmodule) | [插件](https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/loon/plugins/lynkco-sign/LynkCo-Sign.plugin) | [任务](https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/quantumultx/tasks/lynkco-sign/lynkco-sign.json) | [覆写](https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/stash/overrides/lynkco-sign/LynkCo-Sign.stoverride) | [模块](https://raw.githubusercontent.com/jiuwei95/ProxyVault/main/egern/modules/lynkco-sign/LynkCo-Sign.yaml) |

点资源名进入说明页（订阅地址、参数、排错）；点客户端链接可直接复制订阅地址。

## 🚀 使用

1. **添加订阅**：在资源说明页复制对应客户端的地址。
2. **开启 MITM**：安装并信任证书，否则脚本读不到 HTTPS 数据。
3. **首次初始化**：按说明在 App 内操作一次，让脚本抓到登录态。
4. **保持后台**：定时任务需要客户端常驻、VPN 不断开。

## 🧩 版本要求

| 项目 | 最低版本 |
|---|---|
| 系统 | iOS 14（脚本使用 ES2020 语法） |
| Loon | 3.5.1（新版脚本语法） |
| Stash | 5.0（覆写参数表单） |
| 其他 | 近期版本即可 |

## 📁 目录结构

```text
scripts/<资源名>/              共用脚本 + 说明页
surge/modules/<资源名>/        Surge 模块（Shadowrocket 通用）
loon/plugins/<资源名>/         Loon 插件
quantumultx/tasks/<资源名>/    Quantumult X 任务订阅
quantumultx/rewrite/<资源名>/  Quantumult X 重写引用
stash/overrides/<资源名>/      Stash 覆写
egern/modules/<资源名>/        Egern 模块
<客户端>/rules/                分流规则
```

同一资源的脚本只在 `scripts/` 放一份，各客户端配置都引用它；配置文件按资源名命名。

## ⚠️ 声明

- 脚本只操作使用者自己的账号，不包含绕过、破解或影响他人的逻辑。
- 接口与密钥来自对公开客户端的分析，可能随 App 更新失效。
- 仅供学习交流，使用风险自负。
