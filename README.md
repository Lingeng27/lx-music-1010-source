# 1010音源

洛雪音乐助手（LX Music）自定义音源，覆盖 **WY / QQ / KW / KG / MG** 五大平台。每条链路都经过真实取链实测（HTTP Range 206 音频校验 + 歌名/歌手匹配）后才写入脚本，而不是照搬源码里的 URL。

## 文件说明

| 文件 | 适用 | 说明 |
|---|---|---|
| `1010.js` | 桌面自适应 | ASCII 主文件，双端自适应：桌面端含 192k，手机/TV 端自动去掉 192k |
| `1010音源.js` / `1010🎵音源.js` | 桌面自适应 | 中文别名，与 `1010.js` 同 blob |
| `1010-mobile.js` | 手机/TV 专用 | `FORCE_END='mobile'`，强制只给 flac / 320k / 128k（无 192k） |
| `1010音源-手机版.js` / `1010🎵音源-手机版.js` | 手机/TV 专用 | 中文别名，与 `1010-mobile.js` 同 blob |

> 中文文件名在 raw 链接里需要 URL 编码，容易出错，所以额外提供 ASCII 副本。**在线导入优先用 ASCII 版本**（`1010.js` / `1010-mobile.js`）。

### 为什么手机版要单独一份？

手机版洛雪（`lx-music-mobile`）用 **QuickJS** 引擎执行自定义源，和桌面版 Electron 是两套运行时，有两个硬差异：

1. **Android 9+ 默认禁止明文 HTTP**（cleartext traffic）。手机版把全部上游升级为 HTTPS（已逐个验证可用）。
2. **手机版只支持 `128k / 320k / flac / flac24bit` 四个音质档**，声明 `192k` 会被静默过滤 → 手机版移除该档位。

## 安装

### 桌面版

洛雪 → 设置 → 基本设置 → 音乐来源 → 自定义源管理 → 导入 → 本地导入 / 在线导入

### 手机版

侧边栏 → 设置 → 自定义源管理 → 导入 → 在线导入 / 本地导入

在线直链：

```
https://raw.githubusercontent.com/Lingeng27/lx-music-1010-source/main/1010.js
https://raw.githubusercontent.com/Lingeng27/lx-music-1010-source/main/1010-mobile.js
```

国内访问 raw 不畅时加镜像前缀：

```
https://ghproxy.net/https://raw.githubusercontent.com/Lingeng27/lx-music-1010-source/main/1010.js
```

导入后记得在列表里**勾选启用**。

## 链路表（v2.1.0）

顺序即优先级，首批并发 3 条，严格按数组顺序取首个成功者；失败后串行兜底剩余链路。

| 平台 | 链路 |
|---|---|
| WY（网易云） | bileizhen网易 → 念心网易 → 网易官方 |
| QQ（QQ音乐） | Vkeys无损 → 收集聚合QQ → YuafengQQ → 流云BaiMusic → 讯汇QQ |
| KW（酷我） | 酷我官方nmobi → 酷我官方mobi → 酷我antiserver → 酷我车机版 → 酷我车机版(fish) → 酷我surl版 → 海棠w酷我 |
| KG（酷狗） | 星海kxwa → cyapi酷狗 → 酷狗官方(128k) → 酷我检索备用 |
| MG（咪咕） | 溯音咪咕(歌手) → 溯音咪咕 → 酷我检索备用 |

链路条数：**wy 3 / tx 5 / kw 7 / kg 4 / mg 3**。

内置机制：请求超时 9s、链路健康度降权（连续失败 3 次冷却 10 分钟）、实测延迟动态排序、直链可播放性预检、试听片段 / ogg 候补识别、强制 HTTPS 改写、LRU 结果缓存、音质逐级降级、kg/mg 按歌名跨平台严格匹配兜底（防串歌）。

## 已知限制

- **KG**：免费曲走 kxwa / cyapi 两条真酷狗本体链；付费曲官方只回「需要付费」，跨平台酷我检索仅在存在同名原版时兜底。
- **MG**：官方接口已加签名 / 设备校验，无法按 copyrightId 精确取链，改为按歌名搜索 + 歌手匹配校验，同名翻唱较多时可能匹配到非预期版本。
- 本音源只实现 `musicUrl`（取直链），搜索与歌词仍走洛雪内置源。

## 免责声明

本项目仅实现播放链接的聚合与调度，不存储、不托管任何音频文件，所有内容均来自各平台公开接口。第三方接口由各自的维护者提供，可能随时失效或变更。

请勿用于商业用途，下载内容仅限个人学习欣赏，请在下载后 24 小时内删除。

## 洛雪音乐助手（LX Music）官方下载

本音源只是插件，需要配合洛雪客户端使用。官方项目与下载地址：

| 项目 | 说明 | 地址 |
|---|---|---|
| `lx-music-desktop` | 桌面版（Windows / macOS / Linux） | https://github.com/lyswhut/lx-music-desktop |
| 桌面版 Releases | 各版本安装包下载 | https://github.com/lyswhut/lx-music-desktop/releases |
| `lx-music-mobile` | 手机版（Android / iOS） | https://github.com/lyswhut/lx-music-mobile |
| 手机版 Releases | APK / IPA 下载 | https://github.com/lyswhut/lx-music-mobile/releases |

> 请始终从上面两个官方仓库获取客户端，第三方渠道的安装包安全性无法保证。

---

版本 v2.1.0 ｜ 2026-12-21 ｜ 五平台真实取链实测 + Range 206 音频校验
