/*!
 * @name 1010🎵音源
 * @description 五大平台(wy/tx/kw/kg/mg)聚合直链音源｜每条链路经真实取链 + HTTP Range 音频校验｜按音质能力分层 + 优先级并发 + 串行兜底｜链路健康度与实测延迟动态排序｜结果缓存｜音质自动降级｜kg/mg 支持按歌名跨平台兜底
 * @version 2.1.0
 * @platform 双端自适应：桌面端含 192k，手机/TV 端自动去掉 192k（也可用导出的手机端专用文件强制关闭）
 * @author Lincoln
 * @license MIT
 * @update 2026-12-21
 * @changelog
 *   - 2.1.0 (2026-12-21) 与主音源 v2.1.0 同步链路库：
 *     · 以本轮 10 源五平台实测 + Range 206 字节校验后的存活端点重建链路（wy 3 / tx 5 / kw 7 / kg 4 / mg 3）
 *     · 清掉 1010 v1.2.0 中已死的旧链：gdstudio/oiapi 溯音163/cenguigui 笒鬼鬼/HYW(502)/Bugpk/ikunshare/sayqz 幻音/FFAPI(拒连)/Lzm(NEED_PASS)、Vkeys v2 503、海棠/念心 kg 401·404、XCVTS 咪咕 502
 *     · kg 并入两条真酷狗本体链：星海kxwa(yy.kxwa.top)、cyapi酷狗(cyapi.top)；补酷狗官方(128k) 与酷我检索备用
 *     · 新增调度体系：音质分层、链路健康度+延迟排序、试听片段/ogg 候补识别、强制 https 改写、跨平台酷我检索兜底、逐级降档
 */

// —— 端侧强制开关 ——
// 本文件（双端自适应版）保持 undefined，由运行环境自动判定；
// 导出的「手机端专用」文件会把它改成 'mobile'，那样即使误装到桌面端也只给 flac/320k/128k。
const FORCE_END = undefined

const { EVENT_NAMES, request, on, send } = globalThis.lx
