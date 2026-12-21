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

// ==================== 可调参数 ====================
const CFG = {
  reqTimeout: 9000,       // 单条链路超时(ms)
  concurrent: 3,          // 首批并发链路数
  cacheTTL: 3 * 60 * 60 * 1000,  // 缓存有效期 3 小时
  cacheMax: 600,          // 缓存最大条目
  failThreshold: 3,       // 连续失败多少次后冷却
  cooldown: 10 * 60 * 1000,       // 冷却时间 10 分钟
  enablePrecheck: true,   // 取到直链后做可播放性校验
  precheckTimeout: 3500,  // 预检超时视为可用（不阻塞）
  enableFallback: true,   // 目标音质全部失败时，降级到相邻音质
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
const TAG = '[1010]'

// ==================== 平台与音质 ====================
const PLATFORM_NAMES = { wy: '网易云音乐', tx: 'QQ音乐', kw: '酷我音乐', kg: '酷狗音乐', mg: '咪咕音乐' }

const END = (() => {
  if (FORCE_END) return FORCE_END
  try {
    const g = (typeof globalThis !== 'undefined' && globalThis && globalThis.YYZONE_END) || ''
    if (g === 'mobile') return 'mobile'
    if (g === 'desktop') return 'desktop'
  } catch (e) {}
  try { if (typeof process !== 'undefined' && process && process.platform === 'android') return 'mobile' } catch (e) {}
  try { if (typeof lx !== 'undefined' && lx && typeof lx.env === 'string' && /mobile|android|tv/i.test(lx.env)) return 'mobile' } catch (e) {}
  return 'desktop'
})()
const IS_MOBILE = END === 'mobile'

const PLATFORM_QUALITY = {
  wy: ['flac', '320k'].concat(IS_MOBILE ? [] : ['192k'], ['128k']),
  tx: ['flac', '320k', '128k'],
  kw: ['flac', '320k'].concat(IS_MOBILE ? [] : ['192k'], ['128k']),
  kg: ['flac', '320k', '128k'],
  mg: ['320k', '128k'],
}

const Q_ORDER = ['flac24bit', 'flac', '320k'].concat(IS_MOBILE ? [] : ['192k'], ['128k'])

// ==================== HTTP 层 ====================
function httpGet(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const timeout = opts.timeout || CFG.reqTimeout
    const options = {
      method: opts.method || 'GET',
      timeout,
      headers: Object.assign({ 'User-Agent': UA }, opts.headers || {}),
    }
    if (opts.body) options.body = opts.body
    let settled = false
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('请求超时')) } }, timeout)
    request(url, options, (err, res) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) return reject(new Error('请求失败:' + (err && err.message ? err.message : err)))
      const status = (res && res.statusCode) || 0
      if (status >= 400) return reject(new Error('HTTP ' + status))
      let body = res && res.body
      if (typeof body === 'string') {
        const t = body.trim()
        if (t.charAt(0) === '{' || t.charAt(0) === '[' || t.charAt(0) === '"') {
          try { body = JSON.parse(t) } catch (e) {}
        }
      }
      resolve(body)
    })
  })
}

// ==================== 通用工具 ====================
const BAD_EXT = /\.(jpe?g|png|gif|webp|svg|ico|css|js|json|html?|txt|xml)(\?|$)/i

function pickUrl(body, depth = 0) {
  if (!body || depth > 6) return null
  if (typeof body === 'string') {
    const t = body.trim()
    if (/^https?:\/\/\S+$/.test(t) && !BAD_EXT.test(t)) return t
    const m = /https?:\/\/[\w\-._~:/?#@!$&'()*+,;=%]{20,900}/.exec(t)
    if (m) {
      const u = m[0].replace(/["'\\)\]}>,]+$/g, '')
      if (!BAD_EXT.test(u)) return u
    }
    return null
  }
  if (Array.isArray(body)) {
    for (const v of body) { const r = pickUrl(v, depth + 1); if (r) return r }
    return null
  }
  if (typeof body === 'object') {
    const preferred = ['url', 'musicUrl', 'music_url', 'playUrl', 'play_url', 'link', 'song_url', 'mp3', 'src', 'audio', 'download', 'data']
    for (const k of preferred) if (body[k] != null) { const r = pickUrl(body[k], depth + 1); if (r) return r }
    for (const k of Object.keys(body)) {
      if (preferred.indexOf(k) >= 0) continue
      const r = pickUrl(body[k], depth + 1)
      if (r) return r
    }
  }
  return null
}

function isLikelyAudio(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) && url.length > 15 && !BAD_EXT.test(url)
}

function pickField(obj, names) {
  if (!obj) return ''
  for (const n of names) {
    if (obj[n] !== undefined && obj[n] !== null && String(obj[n]) !== '') return String(obj[n])
  }
  return ''
}

function getSongId(platform, mi) {
  if (!mi) return ''
  switch (platform) {
    case 'kg': return pickField(mi, ['hash', 'songmid', 'id', 'mhash'])
    case 'tx': return pickField(mi, ['songmid', 'mid', 'strMediaMid', 'id'])
    case 'kw': return pickField(mi, ['songmid', 'rid', 'id'])
    case 'mg': return pickField(mi, ['songmid', 'copyrightId', 'id'])
    default: return pickField(mi, ['songmid', 'id'])
  }
}

function kgHashOf(mi, q) {
  const t = (mi && (mi._types || null)) || null
  const g = (k) => (t && t[k] && (t[k].hash || t[k].mhash)) || ''
  if (q === 'flac24bit' || q === 'flac') return g('flac') || g('320k') || g('128k') || ''
  if (q === '320k' || q === '192k') return g('320k') || g('128k') || ''
  return g('128k') || (mi && mi.hash) || ''
}

function getSongName(mi) { return pickField(mi, ['name', 'songName', 'title']) }
function getSinger(mi) {
  const s = pickField(mi, ['singer', 'artist', 'author'])
  if (s && s !== 'Unknown') return s
  const arr = mi && (mi.singers || mi.artists)
  if (Array.isArray(arr) && arr.length) {
    return arr.map(x => (typeof x === 'string' ? x : (x && (x.name || x.singer)) || '')).filter(Boolean).join('、')
  }
  return ''
}

function normText(s) {
  return String(s || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\\u0026/gi, '&')
    .replace(/[\s、,，·.。&/\\'"~!?()（）【】\[\]—\-+]/g, '')
    .toLowerCase()
}

function singerHit(a, b) {
  if (!a || !b) return true
  const A = normText(a), B = normText(b)
  if (!A || !B) return true
  return A.indexOf(B) >= 0 || B.indexOf(A) >= 0
}

function selectQuality(requested, list) {
  const q = String(requested || '128k').toLowerCase()
  if (list.indexOf(q) >= 0) return q
  const idx = Q_ORDER.indexOf(q)
  if (idx >= 0) {
    for (let i = idx; i < Q_ORDER.length; i++) if (list.indexOf(Q_ORDER[i]) >= 0) return Q_ORDER[i]
  }
  return list[list.length - 1]
}

function degradeList(q, list) {
  const idx = Q_ORDER.indexOf(q)
  if (idx < 0) return []
  const out = []
  for (let i = idx + 1; i < Q_ORDER.length; i++) if (list.indexOf(Q_ORDER[i]) >= 0) out.push(Q_ORDER[i])
  return out
}

// ==================== 音质参数映射 ====================
const WY_BR = { flac24bit: '999000', flac: '999000', '320k': '320000', '192k': '192000', '128k': '128000' }
const KW_BR = { flac24bit: '4000kflac', flac: '2000kflac', '320k': '320kmp3', '192k': '192kmp3', '128k': '128kmp3' }
const TX_YF = { flac24bit: '母带', flac: 'SQ', '320k': 'HQ', '192k': 'HQ', '128k': '标准' }
const NX_WY_LV = { flac24bit: 'lossless', flac: 'lossless', '320k': 'exhigh', '192k': 'exhigh', '128k': 'standard' }
const BIZ_LEVEL = { flac24bit: 'lossless', flac: 'lossless', '320k': 'exhigh', '192k': 'exhigh', '128k': 'standard' }
const KG_CY_Q = { flac24bit: 'flac', flac: 'flac', '320k': '320', '128k': '128' }
const HW_KW_LV = { flac24bit: '2000', flac: '2000', '320k': '320', '192k': '320', '128k': '320' }

const enc = v => encodeURIComponent(String(v === undefined || v === null ? '' : v))

const H_JSON = { Accept: 'application/json' }
const H_WY = { Referer: 'https://music.163.com/' }
const H_KW = { Referer: 'https://www.kuwo.cn/' }

// ==================== 酷我检索（跨平台兜底用） ====================
const KUWO_CAR_SRC = 'kwplayercar_ar_6.0.1.0_apk_keluze.apk'

function parseKuwoSearch(raw) {
  const out = []
  const re = /'MUSICRID'\s*:\s*'MUSIC_(\d+)'/g
  const anchors = []
  let m
  while ((m = re.exec(raw))) anchors.push({ idx: m.index, rid: m[1] })
  for (let i = 0; i < anchors.length; i++) {
    const before = raw.slice(i > 0 ? anchors[i - 1].idx : 0, anchors[i].idx)
    const after = raw.slice(anchors[i].idx, i + 1 < anchors.length ? anchors[i + 1].idx : raw.length)
    const artists = [...before.matchAll(/'ARTIST'\s*:\s*'([^']*)'/g)]
    const name = /'NAME'\s*:\s*'([^']*)'/.exec(after)
    out.push({ rid: anchors[i].rid, song: name ? name[1] : '', artist: artists.length ? artists[artists.length - 1][1] : '' })
  }
  return out
}

function pickKuwoExact(list, name, singer) {
  const want = normText(name)
  if (!want) return null
  const bad = /伴奏|纯音乐|铃声|cover|翻唱|现场|演唱会|live|remix|dj|吉他|ktv|原唱|版$/i
  let best = null
  for (const it of list) {
    if (!it.artist || !singerHit(it.artist, singer)) continue
    if (normText(it.song) !== want) continue
    if (bad.test(it.song) || /\+/.test(it.song)) continue
    if (!best) best = it
  }
  return best
}

// ==================== 链路定义 ====================
const CHAIN = {
  wy: [
    {
      name: 'bileizhen网易',
      from: 'pdone 轻量音源 v2.1.0 · r74 实测 lossless/exhigh/standard 三档全通，直接回音频流（无需二次解析）',
      asStream: true,
      q: ['flac24bit', 'flac', '320k', '128k'],
      build: c => `https://api.bileizhen.top/api/netease?id=${enc(c.id)}&level=${BIZ_LEVEL[c.q] || 'exhigh'}`,
    },
    {
      name: '念心网易',
      from: 'pdone 12 月念心新域名 mcp.nianxinxz.com/share/ceshi/wy.php · 12-02 实测 standard/exhigh/lossless 三档全通',
      timeout: 6000,
      build: c => `https://mcp.nianxinxz.com/share/ceshi/wy.php?id=${enc(c.id)}&level=${NX_WY_LV[c.q] || 'exhigh'}`,
    },
    {
      name: '网易官方',
      from: '旧包 晴天 / FreeListen 同款官方接口 · 匿名部分曲不下发 url，留作最后兜底',
      build: c => `https://music.163.com/api/song/enhance/player/url?id=${enc(c.id)}&ids=%5B${enc(c.id)}%5D&br=${WY_BR[c.q] || '320000'}`,
      headers: H_WY,
      timeout: 4000,
    },
  ],

  tx: [
    {
      name: 'Vkeys无损',
      from: '上游 Vkeys 公开接口',
      q: ['flac24bit', 'flac'],
      build: c => `https://api.vkeys.cn/music/tencent/song/link?mid=${enc(c.id)}`,
    },
    {
      name: '收集聚合QQ',
      from: '上游 收集聚合 / cyapi',
      build: c => `https://cyapi.top/API/qq_music.php?apikey=1ffdf5733f5d538760e63d7e46ba17438d9f7b9dfc18c51be1109386fd74c3a1&type=json&mid=${enc(c.id)}`,
    },
    {
      name: 'YuafengQQ',
      from: '上游 Yuafeng 公开接口',
      build: c => `https://api-v2.yuafeng.cn/API/qqmusic.php?type=${enc(TX_YF[c.q] || 'HQ')}&mid=${enc(c.id)}&apikey=3ff23523e47465224a3f48579acf41f241540ce04b6cc0b94164f37a5b6299d5`,
    },
    {
      name: '流云BaiMusic',
      from: '上游 流云 BaiMusic',
      build: c => `https://api.liuyunidc.cn/baimusic/musicurl.php?source=tx&musicId=${enc(c.id)}&quality=${enc(c.q)}`,
    },
    {
      name: '讯汇QQ',
      from: 'pdone 11-08 新增源 轻量音源 v2.1.0（qingliang）实测最稳新端点，music_url 字段',
      build: c => `https://api.xunhuisi.store/API/QQMusic/Song.php?mid=${enc(c.id)}&type=json`,
    },
  ],

  kw: [
    {
      name: '酷我官方nmobi',
      from: '旧包 酷我 HD 客户端接口（1010 v1.0.0 实测可用，排首位保证手机版兼容）',
      build: c => `https://nmobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayerhd_ar_4.3.0.8_tianbao_T1A_qirui.apk&type=convert_url_with_sign&rid=${enc(c.id)}&br=${KW_BR[c.q] || '320kmp3'}`,
    },
    {
      name: '酷我官方mobi',
      from: '旧包 酷我网页版接口（1010 v1.0.0 实测可用）',
      build: c => `https://mobi.kuwo.cn/mobi.s?f=web&type=convert_url_with_sign&rid=${enc(c.id)}&br=${KW_BR[c.q] || '320kmp3'}`,
    },
    {
      name: '酷我antiserver',
      from: '旧包 酷我 anti 接口（1010 v1.0.0 实测可用，返回 https 直链）',
      q: ['320k', '192k', '128k'],
      build: c => `https://antiserver.kuwo.cn/anti.s?type=convert_url&rid=${enc(c.id)}&format=mp3&response=url`,
    },
    {
      name: '酷我车机版',
      from: '旧包 晴天 / monster 同款车机接口',
      build: c => `https://mobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayercar_ar_6.0.0.9_B_jiakong_vh.apk&type=convert_url_with_sign&br=${KW_BR[c.q] || '320kmp3'}&sig=0&rid=${enc(c.id)}`,
      headers: { 'User-Agent': UA_ANDROID },
    },
    {
      name: '酷我车机版(fish)',
      from: '上游 fish v1.0.1(latest) 实测在用的 keluze 车机源',
      build: c => `https://mobi.kuwo.cn/mobi.s?f=web&user=0&source=${KUWO_CAR_SRC}&type=convert_url_with_sign&br=${KW_BR[c.q] || '320kmp3'}&sig=0&rid=${enc(c.id)}`,
      headers: { 'User-Agent': UA_ANDROID },
    },
    {
      name: '酷我surl版',
      from: '旧包 小熊猫 / 晴天 同款 mobi 接口',
      build: c => `https://mobi.kuwo.cn/mobi.s?f=web&rid=${enc(c.id)}&br=${KW_BR[c.q] || '320kmp3'}&source=jiakong&type=convert_url_with_sign&surl=1`,
    },
    {
      name: '海棠w酷我',
      from: 'pdone 11-08 新增源 非常刀 v5（feichangdao）：302 直跳真实音频，需跟随跳转',
      asStream: true,
      q: ['flac', '320k', '128k'],
      build: c => `https://musicapi.haitangw.net/music/kw.php?type=mp3&id=${enc(c.id)}&level=${HW_KW_LV[c.q] || '320'}`,
    },
  ],

  kg: [
    {
      name: '星海kxwa',
      from: '星海 v3.2.23 主后端 yy.kxwa.top · 12-21 实测 128k/320k/flac 两首全通免令牌，mainHash 取链，fsandroid.tx.kugou.com CDN',
      q: ['flac', '320k', '128k'],
      timeout: 7000,
      build: c => `https://yy.kxwa.top/lx/api/?source=kg&quality=${enc(c.q)}&mainHash=${enc(kgHashOf(c.mi, c.q) || c.id)}`,
    },
    {
      name: 'cyapi酷狗',
      from: '上游 cyapi 聚合 · 12-21 实测三档返 flac（fLaC 头），data.songName/singerName 与目标匹配；复用 tx 聚合同一把 apikey，fs.youthandroid2.kugou.com CDN',
      q: ['flac', '320k', '128k'],
      timeout: 7000,
      build: c => `https://cyapi.top/API/kugou_music.php?apikey=1ffdf5733f5d538760e63d7e46ba17438d9f7b9dfc18c51be1109386fd74c3a1&id=${enc(kgHashOf(c.mi, c.q) || c.id)}&quality=${enc(KG_CY_Q[c.q] || '320')}`,
    },
    {
      name: '酷狗官方(128k)',
      from: 'm.kugou.com 手机版 getSongInfo（cmd=playInfo）· 免费曲直接下发 sharefs.kugou.com 完整音频（Range 206 audio/mpeg），付费曲回「需要付费」；只给 128k',
      q: ['320k', '128k'],
      build: c => `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${enc(kgHashOf(c.mi, c.q) || c.id)}`,
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0 Mobile Safari/537.36', Referer: 'https://m.kugou.com/' },
      parse: (b) => {
        if (b && typeof b === 'string') { try { b = JSON.parse(b) } catch { return null } }
        if (!b || typeof b !== 'object') return null
        if (b.url) return b.url
        if (b.error) throw new Error('酷狗:' + b.error)
        return null
      },
    },
    {
      name: '酷我检索备用',
      from: '旧包 fish v1.0.1 的跨平台思路（酷我搜索 + 车机取链），本文件重写为严格匹配版 · r74 起升为酷狗主链',
      needName: true,
      q: ['flac', '320k', '128k'],
      build: c => `http://search.kuwo.cn/r.s?all=${enc(c.name + ' ' + c.singer)}&ft=music&itemset=web_2013&client=kt&pn=0&rn=30&rformat=json&encoding=utf8`,
      headers: H_KW,
      parse: async (body, c) => {
        const list = parseKuwoSearch(String(body || ''))
        const hit = pickKuwoExact(list, c.name, c.singer)
        if (!hit) throw new Error('酷我无同名原版，放弃（防串歌）')
        const r2 = await httpGet(`https://mobi.kuwo.cn/mobi.s?f=web&user=0&source=${KUWO_CAR_SRC}&type=convert_url_with_sign&br=${KW_BR[c.q] || '320kmp3'}&sig=0&rid=${enc(hit.rid)}`, { headers: H_KW })
        return pickUrl(r2)
      },
    },
  ],

  mg: [
    {
      name: '溯音咪咕(歌手)',
      from: '旧包 溯音系 / 上游 922 接口',
      needName: true,
      timeout: 5000,
      build: c => `https://oiapi.net/api/MiGu_Music?msg=${enc(c.name + ' ' + c.singer)}&n=1&type=json`,
      parse: (b, c) => {
        if (!singerHit(pickField(b && b.data, ['singer', 'singers', 'artist']), c.singer)) return null
        return pickUrl(b)
      },
    },
    {
      name: '溯音咪咕',
      from: '旧包 溯音系 / 上游 922 接口',
      needName: true,
      timeout: 5000,
      build: c => `https://oiapi.net/api/MiGu_Music?msg=${enc(c.name)}&n=1&type=json`,
      parse: (b, c) => {
        if (!singerHit(pickField(b && b.data, ['singer', 'singers', 'artist']), c.singer)) return null
        return pickUrl(b)
      },
    },
    {
      name: '酷我检索备用',
      from: '旧包 fish v1.0.1 的跨平台思路，本文件重写为严格匹配版',
      needName: true,
      q: ['320k', '128k'],
      build: c => `http://search.kuwo.cn/r.s?all=${enc(c.name + ' ' + c.singer)}&ft=music&itemset=web_2013&client=kt&pn=0&rn=30&rformat=json&encoding=utf8`,
      headers: H_KW,
      parse: async (body, c) => {
        const list = parseKuwoSearch(String(body || ''))
        const hit = pickKuwoExact(list, c.name, c.singer)
        if (!hit) throw new Error('酷我无同名原版，放弃（防串歌）')
        const r2 = await httpGet(`https://mobi.kuwo.cn/mobi.s?f=web&user=0&source=${KUWO_CAR_SRC}&type=convert_url_with_sign&br=${KW_BR[c.q] || '320kmp3'}&sig=0&rid=${enc(hit.rid)}`, { headers: H_KW })
        return pickUrl(r2)
      },
    },
  ],
}

// ==================== 链路健康度 + 实测延迟 ====================
const health = Object.create(null)
function isCooling(name) {
  const h = health[name]
  if (!h) return false
  return h.fail >= CFG.failThreshold && Date.now() < h.until
}
function markOk(name, ms) {
  const h = health[name] || (health[name] = { fail: 0, until: 0, ema: ms || 0 })
  h.fail = 0
  h.until = 0
  h.ema = h.ema ? Math.round(h.ema * 0.75 + (ms || 0) * 0.25) : (ms || 0)
}
function markFail(name) {
  const h = health[name] || (health[name] = { fail: 0, until: 0, ema: 0 })
  h.fail += 1
  if (h.fail >= CFG.failThreshold) h.until = Date.now() + CFG.cooldown
}

function orderLinks(links) {
  return links
    .map((l, i) => ({ l, i, h: health[l.name] }))
    .sort((a, b) => {
      const ca = isCooling(a.l.name) ? 1 : 0
      const cb = isCooling(b.l.name) ? 1 : 0
      if (ca !== cb) return ca - cb
      const ea = a.h && a.h.ema ? a.h.ema : 99999
      const eb = b.h && b.h.ema ? b.h.ema : 99999
      if (ea !== eb) return ea - eb
      return a.i - b.i
    })
    .map(x => x.l)
}

// ==================== 缓存 ====================
const cache = new Map()
function cacheGet(key) {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.t > CFG.cacheTTL) { cache.delete(key); return null }
  return hit.url
}
function cacheSet(key, url) {
  cache.set(key, { url, t: Date.now() })
  if (cache.size > CFG.cacheMax) {
    const first = cache.keys().next().value
    cache.delete(first)
  }
}

// ==================== 可播放性预检 ====================
function totalBytes(res) {
  const h = (res && res.headers) || {}
  const key = Object.keys(h).find(k => k.toLowerCase() === 'content-range')
  if (!key) return 0
  const m = /\/(\d+)$/.exec(String(h[key] || '').trim())
  return m ? Number(m[1]) : 0
}

function probeSize(url) {
  if (!CFG.enablePrecheck) return Promise.resolve({ ok: true, total: 0 })
  return new Promise(resolve => {
    let settled = false
    const done = v => { if (!settled) { settled = true; resolve(v) } }
    const timer = setTimeout(() => done({ ok: true, total: 0 }), CFG.precheckTimeout)
    try {
      request(url, { method: 'GET', timeout: CFG.precheckTimeout, headers: { 'User-Agent': UA, Range: 'bytes=0-511' } }, (err, res) => {
        clearTimeout(timer)
        if (err) return done({ ok: true, total: 0 })
        const code = (res && res.statusCode) || 0
        if (code >= 400) return done({ ok: false, total: 0 })
        done({ ok: true, total: totalBytes(res) })
      })
    } catch (e) { clearTimeout(timer); done({ ok: true, total: 0 }) }
  })
}

function precheck(url) {
  if (!CFG.enablePrecheck) return Promise.resolve(true)
  return new Promise(resolve => {
    let settled = false
    const done = v => { if (!settled) { settled = true; resolve(v) } }
    const timer = setTimeout(() => done(true), CFG.precheckTimeout)
    try {
      request(url, { method: 'GET', timeout: CFG.precheckTimeout, headers: { 'User-Agent': UA, Range: 'bytes=0-511' } }, (err, res) => {
        clearTimeout(timer)
        if (err) return done(true)
        const code = (res && res.statusCode) || 0
        if (code >= 400) return done(false)
        if (!code) return done(true)
        const body = res && res.body
        if (typeof body === 'string' && (/^\s*<(!doctype|html)/i.test(body) || /^\s*\{/.test(body))) return done(false)
        done(true)
      })
    } catch (e) { clearTimeout(timer); done(true) }
  })
}

const SECURE_RE = /^http:\/\/(?:[a-z0-9-]+\.)*(?:kuwo\.cn|music\.126\.net|qqmusic\.qq\.com|tc\.qq\.com|migu\.cn|kugou\.com|kugou\.net)\//i
function toSecure(url) {
  if (typeof url !== 'string') return url
  return SECURE_RE.test(url) ? url.replace(/^http:/i, 'https:') : url
}

// ==================== 单链路执行 ====================
function audioFmt(u) {
  const m = /\.(\w{2,5})(?:[?#]|$)/i.exec(String(u || ''))
  if (m) return m[1].toLowerCase()
  if (/format=ogg/i.test(String(u || ''))) return 'ogg'
  return ''
}

async function runLink(link, ctx) {
  const t0 = Date.now()
  if (link.asStream) {
    const direct = toSecure(link.build(ctx))
    if (!/^https?:\/\//i.test(direct)) throw new Error('直链无效')
    if (!(await precheck(direct))) throw new Error('直链不可播放')
    const meta = await probeSize(direct)
    const preview = meta.total > 0 && meta.total < 500000
    return { url: direct, ms: Date.now() - t0, preview, fmt: audioFmt(direct) }
  }
  const o = (typeof link.opts === 'function' ? link.opts(ctx) : link.opts) || {}
  const body = await httpGet(link.build(ctx), {
    method: o.method,
    body: o.body,
    headers: Object.assign({}, H_JSON, link.headers || {}, o.headers || {}),
    timeout: link.timeout || CFG.reqTimeout,
  })
  let direct = link.parse ? link.parse(body, ctx) : pickUrl(body)
  if (direct && typeof direct.then === 'function') direct = await direct
  if (!isLikelyAudio(direct)) throw new Error('未取到直链')
  direct = toSecure(direct)
  if (!(await precheck(direct))) throw new Error('直链不可播放')
  const meta = await probeSize(direct)
  const preview = /\.aac(?:[?#]|$)/i.test(direct) || /[?&]format\$aac/i.test(direct)
    || (meta.total > 0 && meta.total < 500000)
  return { url: direct, ms: Date.now() - t0, preview, fmt: audioFmt(direct) }
}

// ==================== 调度：按音质分层 + 优先级并发 + 串行兜底 ====================
async function tryChain(links, ctx, ck) {
  const errors = []
  const linksSorted = orderLinks(links)
  if (!linksSorted.length) return { url: null, errors: ['该音质无可用链路'] }

  const batch = linksSorted.slice(0, CFG.concurrent)
  const weak = []
  const oggList = []
  if (batch.length) {
    const results = await Promise.allSettled(batch.map(l => runLink(l, ctx)))
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      if (r.status === 'fulfilled') {
        if (r.value.preview) { weak.push(r.value); errors.push(batch[i].name + ':仅试听片段'); continue }
        if (r.value.fmt === 'ogg') { oggList.push(r.value); errors.push(batch[i].name + ':ogg 封装(候补)'); continue }
        markOk(batch[i].name, r.value.ms)
        cacheSet(ck, r.value.url)
        return { url: r.value.url, errors }
      }
      markFail(batch[i].name)
      errors.push(batch[i].name + ':' + ((r.reason && r.reason.message) || '失败'))
    }
  }
  for (const l of linksSorted.slice(CFG.concurrent)) {
    try {
      const r = await runLink(l, ctx)
      if (r.preview) { weak.push(r); errors.push(l.name + ':仅试听片段'); continue }
      if (r.fmt === 'ogg') { oggList.push(r); errors.push(l.name + ':ogg 封装(候补)'); continue }
      markOk(l.name, r.ms)
      cacheSet(ck, r.url)
      return { url: r.url, errors }
    } catch (e) {
      markFail(l.name)
      errors.push(l.name + ':' + (e.message || '失败'))
    }
  }
  if (weak.length) {
    cacheSet(ck, weak[0].url)
    return { url: weak[0].url, errors, preview: true }
  }
  if (oggList.length) {
    cacheSet(ck, oggList[0].url)
    return { url: oggList[0].url, errors, ogg: true }
  }
  return { url: null, errors }
}

async function getUrl(platform, musicInfo, requestedQuality) {
  const qualitys = PLATFORM_QUALITY[platform]
  if (!qualitys) throw new Error('不支持的平台: ' + platform)
  const wantQ = selectQuality(requestedQuality, qualitys)
  const id = getSongId(platform, musicInfo)
  const name = getSongName(musicInfo)
  const singer = getSinger(musicInfo)
  if (!id && !name) throw new Error('缺少歌曲 ID / 歌名')

  const ctx = { id, name, singer, q: wantQ, platform, mi: musicInfo }

  const ck = platform + ':' + (id || name) + ':' + wantQ
  const cached = cacheGet(ck)
  if (cached) return cached

  const all = (CHAIN[platform] || []).filter(l => !l.needName || name).filter(l => l.needName || id)
  const usable = all.filter(l => !l.q || l.q.indexOf(wantQ) >= 0)
  const errors = []
  let res = await tryChain(usable, ctx, ck)
  if (res.url) {
    if (res.preview) console.log(`${TAG} ${platform} ${wantQ} 仅取到试听片段（付费曲只给 ~22s，播放会提前结束）`)
    return res.url
  }
  errors.push.apply(errors, res.errors)

  const rest = all.filter(l => l.q && l.q.indexOf(wantQ) < 0 && l.q.indexOf('320k') >= 0)
  if (rest.length && wantQ !== '128k') {
    const ctx2 = Object.assign({}, ctx, { q: '320k' })
    res = await tryChain(rest, ctx2, ck)
    if (res.url) {
      console.log(`${TAG} ${platform} ${wantQ} 无专属链路，已用 320k 链路顶上`)
      return res.url
    }
    errors.push.apply(errors, res.errors)
  }

  if (CFG.enableFallback) {
    for (const alt of degradeList(wantQ, qualitys)) {
      const ctx3 = Object.assign({}, ctx, { q: alt })
      const pool = all.filter(l => !l.q || l.q.indexOf(alt) >= 0)
      const r2 = await tryChain(pool, ctx3, platform + ':' + (id || name) + ':' + alt)
      if (r2.url) {
        console.log(`${TAG} ${platform} ${wantQ} 全链失败，已降级到 ${alt}`)
        cacheSet(ck, r2.url)
        return r2.url
      }
    }
  }
  console.log(`${TAG} ${platform} ${wantQ} 全部链路失败 → ` + errors.join(' | '))
  throw new Error('全部链路失败 → ' + errors.join(' | '))
}

// ==================== 注册 ====================
const sourceConfig = {}
Object.keys(PLATFORM_QUALITY).forEach(p => {
  sourceConfig[p] = {
    name: PLATFORM_NAMES[p],
    type: 'music',
    actions: ['musicUrl'],
    qualitys: PLATFORM_QUALITY[p],
  }
})

on(EVENT_NAMES.request, ({ action, source, info }) => {
  if (action !== 'musicUrl') return Promise.reject(new Error('action not support'))
  if (!sourceConfig[source]) return Promise.reject(new Error('source not support'))
  const musicInfo = info && info.musicInfo
  if (!musicInfo) return Promise.reject(new Error('请求参数不完整'))
  return getUrl(source, musicInfo, (info && info.type) || '128k')
})

send(EVENT_NAMES.inited, { openDevTools: false, sources: sourceConfig })

globalThis.__X = { CFG, CHAIN, getUrl, runLink, tryChain, pickUrl, health, sourceConfig, parseKuwoSearch, pickKuwoExact, toSecure }

console.log(`${TAG} 1010🎵音源 v2.1.0（${IS_MOBILE ? '手机/TV端·无192k' : '桌面端·含192k'}）已加载 —— wy/tx/kw/kg/mg，共 ` +
  Object.keys(CHAIN).map(p => p + ':' + CHAIN[p].length).join(' / '))
