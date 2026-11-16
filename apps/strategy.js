/** 导入plugin */
import plugin from "../../../lib/plugins/plugin.js"
import gsCfg from "../model/gsCfg.js"
import common from "../../../lib/common/common.js"
import lodash from "lodash"
import fs from "node:fs"
import fetch from "node-fetch"
import { Meta } from "#miao"
import { Character } from "#miao.models"

gsCfg.cpCfg("mys", "set")

/** 星铁攻略合集缓存（collection_id => { time, posts }） */
const srCollectionCache = new Map()
const SR_CACHE_TIME = 60 * 60 * 1000
/** 星铁角色别名表（按长度倒序，用于从帖子标题中识别角色） */
let srAliasList = null

/**
 * Modify By: ifeng0188
 * 1.增加多个来源的攻略图
 * 2.优化获取攻略图逻辑，更改为对比图片大小来寻找
 * 3.增加攻略说明、设置默认攻略功能
 *
 * 从拓展插件更新
 * 作者：曉K 更新：🌌
 */

export class strategy extends plugin {
  constructor() {
    super({
      name: "米游社攻略",
      dsc: "米游社攻略图",
      event: "message",
      priority: 50,
      rule: [
        {
          reg: "^[#*]?(更新)?(星铁)?\\S+攻略([1-7])?$",
          fnc: "strategy",
        },
        {
          reg: "^#?攻略(说明|帮助)?$",
          fnc: "strategy_help",
        },
        {
          reg: "^#?设置(星铁)?默认攻略([1-7])?$",
          fnc: "strategy_setting",
        },
      ],
    })

    this.set = gsCfg.getConfig("mys", "set")
    this.path = "./temp/strategy"
    this.url =
      "https://bbs-api.mihoyo.com/post/wapi/getPostFullInCollection?&gids=2&order_type=2&collection_id="
    this.srUrl =
      "https://bbs-api.mihoyo.com/post/wapi/getPostFullInCollection?gids=6&order_type=2&collection_id="
    /**
     * 星铁攻略来源
     * filter: 标题需满足的条件，用于排除合集中的抽卡建议、强度盘点等非角色攻略帖
     */
    this.srSource = [
      { name: "HoYo青枫", collection: 1998324, filter: /攻略/ },
      { name: "万事屋YIDA", collection: 3500063, filter: /攻略/ },
      { name: "祈鸢ya", collection: 2049699, filter: /一图流|全面解析|角色攻略/ },
      { name: "清酒微殇", collection: 2280802, filter: /全方位|一图流/ },
      { name: "原神小玩家呀", collection: 3235108, filter: /攻略/ },
    ]
    this.srExclude = /抽取|盘点|专武|对策|优先级|强度/
    this.collection_id = [
      [],
      [2319292, 2319293, 2319295, 2319296, 2319299, 2319294, 2319298, 642956],
      [813033],
      [341284],
      [341523],
      [1582613],
      [22148],
      [1812949],
    ]
    this.source = ["西风驿站", "原神观测枢", "派蒙喵喵屋", "OH是姜姜呀", "曉K", "坤易", "婧枫赛赛"]
    this.oss =
      "?x-oss-process=image//resize,s_1200/quality,q_90/auto-orient,0/interlace,1/format,jpg"
    this.srOss =
      "?x-oss-process=image//resize,s_600/quality,q_80/auto-orient,0/interlace,1/format,jpg"
    this.srPageOss =
      "?x-oss-process=image//resize,w_1080/quality,q_85/auto-orient,0/interlace,1/format,jpg"
  }

  /** 初始化创建配置文件 */
  async init() {
    for (let subId of [1, 2, 3, 4, 5, 6, 7]) {
      common.mkdirs(`${this.path}/gs/${subId}`)
    }
    common.mkdirs(`${this.path}/sr`)
  }

  /** #心海攻略 #星铁黄泉攻略 *黄泉攻略 */
  async strategy() {
    let match = /^[#*]?(更新)?(星铁)?(.+?)攻略([1-7])?$/.exec(this.e.msg)
    if (!match) return false

    let isUpdate = !!match[1]
    let isSr = this.e.msg.startsWith("*") || !!match[2] || this.e.isSr || this.e.game === "sr"
    let roleName = match[3]
    let group = match[4]

    if (isSr) return this.starRailStrategy(roleName, isUpdate, group ? Number(group) : 0)

    let role = gsCfg.getRole(roleName)
    if (!role) return false

    /** 主角特殊处理 */
    if (["10000005", "10000007", "20000000"].includes(String(role.roleId))) {
      let travelers = ["风主", "岩主", "雷主", "草主", "水主"]
      if (!travelers.includes(role.alias)) {
        let source = group || this.set.defaultSource
        await this.e.reply(`请选择：${travelers.map(name => `${name}攻略${source}`).join("、")}`)
        return true
      }
      role.name = role.alias
    }

    if (group) return this.sendGenshinSource(role.name, Number(group), isUpdate)
    return this.sendGenshinForward(role.name, isUpdate)
  }

  async sendGenshinSource(name, group, isUpdate) {
    let imgPath = this.getGenshinCachePath(name, group, isUpdate)
    if ((!fs.existsSync(imgPath) || isUpdate) && !(await this.getImg(name, group, imgPath))) return true

    let button = segment.button(
      [1, 2, 3, 4, 5, 6, 7].map(i => ({ text: String(i), callback: `#${name}攻略${i}` })),
    )
    await this.e.reply([segment.image(`file://${imgPath}`), button])
    return true
  }

  async sendGenshinForward(name, isUpdate) {
    let defaultGroup = Number(this.set.defaultSource)
    let groups = [1, 2, 3, 4, 5, 6, 7]
    if (groups.includes(defaultGroup)) {
      groups = [defaultGroup, ...groups.filter(group => group !== defaultGroup)]
    }

    let results = await Promise.allSettled(
      groups.map(async group => {
        let source = this.source[group - 1]
        let path = this.getGenshinCachePath(name, group, isUpdate)
        if (fs.existsSync(path) && !isUpdate) return { source, path }
        return await this.getImg(name, group, path, true) ? { source, path } : false
      }),
    )
    let msg = results
      .map(result => result.status === "fulfilled" && result.value
        ? [`${result.value.source}\n`, segment.image(`file://${result.value.path}`)]
        : false)
      .filter(Boolean)

    if (!msg.length) {
      await this.e.reply(`暂无${name}攻略数据，请稍后再试`)
      return true
    }
    await this.e.reply(await common.makeForwardMsg(this.e, msg, `${name}攻略 · 共找到${msg.length}个来源`))
    return true
  }

  /** 查询星铁米游社攻略：不带序号合并全部来源，带序号查询指定来源 */
  async starRailStrategy(roleName, isUpdate, group = 0) {
    let role = gsCfg.getRole(roleName, "星铁|攻略|更新", true)
    if (!role) return false
    let name = role.name

    if (group) {
      let source = this.srSource[group - 1]
      if (!source) {
        await this.e.reply(`星铁攻略来源仅有1-${this.srSource.length}，发送 #攻略帮助 查看说明`)
        return true
      }
      let ret = await this.findStarRailStrategy(name, group, isUpdate)
      if (!ret) {
        await this.e.reply([
          `暂无${name}攻略（${source.name}）\n请尝试其他的攻略来源查询\n#攻略帮助，查看说明`,
          segment.button([{ text: "攻略帮助", callback: "#攻略帮助" }]),
        ])
        return true
      }
      let button = segment.button(
        this.srSource.map((_, i) => ({ text: String(i + 1), callback: `#星铁${name}攻略${i + 1}` })),
      )
      await this.e.reply([`${ret.text}\n`, ...ret.images.map(url => segment.image(url)), button])
      return true
    }

    let groups = this.srSource.map((_, i) => i + 1)
    let defaultGroup = Number(this.set.srDefaultSource)
    if (groups.includes(defaultGroup)) {
      groups = [defaultGroup, ...groups.filter(i => i !== defaultGroup)]
    }
    let results = await Promise.allSettled(groups.map(i => this.findStarRailStrategy(name, i, isUpdate)))
    let msg = results
      .map(result => result.status === "fulfilled" && result.value
        ? [`${result.value.text}\n`, ...result.value.images.map(url => segment.image(url))]
        : false)
      .filter(Boolean)

    if (!msg.length) {
      await this.e.reply(`暂无${name}的星铁攻略，请稍后再试`)
      return true
    }
    await this.e.reply(await common.makeForwardMsg(this.e, msg, `${name}攻略 · 共找到${msg.length}个来源`))
    return true
  }

  /** 在指定来源中查找角色最新的攻略帖 */
  async findStarRailStrategy(name, group, isUpdate = false) {
    let source = this.srSource[group - 1]
    let posts
    try {
      posts = await this.getStarRailCollection(source.collection, isUpdate)
    } catch (error) {
      logger.warn(`[星铁攻略] ${source.name} 获取失败：${error.message || error}`)
      return false
    }

    let target = this.normalizeStarRailRoleName(name)
    let item = posts
      .filter(val => {
        let subject = val?.post?.subject || ""
        if (!source.filter.test(subject) || this.srExclude.test(subject)) return false
        let titleRole = this.getStarRailTitleRole(subject)
        return titleRole && this.normalizeStarRailRoleName(titleRole) === target
      })
      .sort(
        (a, b) =>
          Number(b.post.created_at || 0) - Number(a.post.created_at || 0) ||
          Number(b.post.post_id || 0) - Number(a.post.post_id || 0),
      )[0]
    if (!item) return false

    let images = this.getStarRailImages(item.image_list)
    if (!images.length) return false
    let post = item.post
    return {
      text: `${source.name}\n${post.subject}\nhttps://www.miyoushe.com/sr/article/${post.post_id}`,
      images,
    }
  }

  /** 获取星铁攻略合集，内存缓存一小时，#更新 时强制刷新 */
  async getStarRailCollection(collectionId, isUpdate = false) {
    let cache = srCollectionCache.get(collectionId)
    if (!isUpdate && cache && Date.now() - cache.time < SR_CACHE_TIME) return cache.posts

    let res = await this.getData(this.srUrl + collectionId)
    if (res?.retcode !== 0 || !Array.isArray(res?.data?.posts)) {
      throw new Error(`接口响应异常：${res?.retcode ?? "unknown"}`)
    }
    srCollectionCache.set(collectionId, { time: Date.now(), posts: res.data.posts })
    return res.data.posts
  }

  /** #攻略帮助 */
  async strategy_help() {
    let gsRange = this.source.map((_, i) => i + 1).join("")
    let srRange = this.srSource.map((_, i) => i + 1).join("")
    await this.e.reply(
      [
        "攻略帮助:",
        "#心海攻略（合并全部来源）",
        `#心海攻略[${gsRange}]（指定来源）`,
        `#更新心海攻略[${gsRange}]`,
        "#星铁黄泉攻略（合并全部来源）",
        `#星铁黄泉攻略[${srRange}]（指定来源）`,
        `#更新星铁黄泉攻略[${srRange}]`,
        `#设置默认攻略[${gsRange}]`,
        `#设置星铁默认攻略[${srRange}]`,
        "",
        "原神攻略来源:",
        ...this.source.map((name, i) => `${i + 1}——${name}${i === 6 ? "(角色配队一图流)" : ""}`),
        "",
        "星铁攻略来源:",
        ...this.srSource.map((src, i) => `${i + 1}——${src.name}`),
      ].join("\n"),
    )
  }

  /** #设置默认攻略1 #设置星铁默认攻略1 */
  async strategy_setting() {
    let match = /^#?设置(星铁)?默认攻略([1-7])?$/.exec(this.e.msg)
    let isSr = !!match[1]
    let sources = isSr ? this.srSource.map(src => src.name) : this.source
    let key = isSr ? "srDefaultSource" : "defaultSource"
    let num = Number(match[2])
    if (!num || num > sources.length) {
      let range = sources.map((_, i) => i + 1).join("")
      await this.e.reply(
        `默认攻略设置方式为: \n#设置${isSr ? "星铁" : ""}默认攻略[${range}] \n 请增加数字1-${sources.length}其中一个`,
      )
      return
    }
    let set = "./plugins/genshin/config/mys.set.yaml"
    let config = fs.readFileSync(set, "utf8")
    let reg = new RegExp(`^${key}: *\\d+`, "m")
    config = reg.test(config)
      ? config.replace(reg, `${key}: ${num}`)
      : `${config.trimEnd()}\n# 星铁攻略图默认来源设置，见 #攻略帮助\n${key}: ${num}\n`
    fs.writeFileSync(set, config, "utf8")
    await this.e.reply(`${isSr ? "星铁" : ""}默认攻略已设置为: ${num}（${sources[num - 1]}）`)
  }

  getGenshinCachePath(name, group, isUpdate = false) {
    let path = `${this.path}/gs/${group}/${name}.jpg`
    let legacyPath = `${this.path}/${group}/${name}.jpg`
    if (!isUpdate && !fs.existsSync(path) && fs.existsSync(legacyPath)) return legacyPath
    return path
  }

  /** 下载攻略图 */
  async getImg(name, group, imgPath, quiet = false) {
    let requests = this.collection_id[group].map(id => this.getData(this.url + id))
    let results = await Promise.allSettled(requests)
    let posts = lodash.flatten(
      results
        .filter(result => result.status === "fulfilled" && result.value)
        .map(result => result.value?.data?.posts || []),
    )
    let url = this.findGenshinImage(posts, name, group)

    if (!url) {
      if (!quiet) {
        await this.e.reply([
          `暂无${name}攻略（${this.source[group - 1]}）\n请尝试其他的攻略来源查询\n#攻略帮助，查看说明`,
          segment.button([{ text: "攻略帮助", callback: "#攻略帮助" }]),
        ])
      }
      return false
    }

    common.mkdirs(`${this.path}/gs/${group}`)
    logger.mark(`${this.e.logFnc} 下载${name}攻略图（${this.source[group - 1]}）`)
    if (!(await common.downFile(url + this.oss, imgPath))) return false
    logger.mark(`${this.e.logFnc} 下载${name}攻略成功`)
    return true
  }

  findGenshinImage(posts, name, group) {
    for (let val of posts) {
      if (group === 4 && val?.post?.structured_content?.includes(name + "】")) {
        let content = val.post.structured_content.replace(/\\\/\{\}/g, "")
        let pattern = new RegExp(name + '】.*?image\\\\?":\\\\?"(.*?)\\\\?"')
        let match = pattern.exec(content)
        let image = val.image_list?.find(item => item.image_id === match?.[1])
        if (image?.url) return image.url
      } else if (val?.post?.subject?.includes(name)) {
        let image = this.getLargestImage(val.image_list)
        if (image) return image
      }
    }
    return false
  }

  getLargestImage(images = []) {
    if (!Array.isArray(images) || !images.length) return false
    return images.reduce((max, image) => Number(image.size || 0) >= Number(max.size || 0) ? image : max).url
  }

  /** 统一角色名写法：去掉间隔符/空格/括号备注，加强版 Pro 视为同一角色 */
  normalizeStarRailRoleName(name = "") {
    return String(name)
      .toLowerCase()
      .replace(/[（(][^）)]*[）)]/g, "")
      .replace(/[\s★☆·•・.\-—–_]/g, "")
      .replace(/pro$/, "")
  }

  /** 构建星铁角色别名表（来自 miao-plugin 角色数据） */
  getStarRailAliasList() {
    if (srAliasList) return srAliasList
    let list = []
    for (let alias of Meta.getAlias("sr", "char")) {
      let char = Character.get(alias, "sr")
      if (!char) continue
      let key = this.normalizeStarRailRoleName(alias)
      // 单字别名容易误匹配，只保留与角色本名一致的（如「刃」）
      if (key.length < 2 && key !== this.normalizeStarRailRoleName(char.name)) continue
      list.push([key, char.name])
    }
    srAliasList = list.sort((a, b) => b[0].length - a[0].length)
    return srAliasList
  }

  /** 从帖子标题识别角色：取最长匹配的别名，避免「黑塔」误匹配「大黑塔」 */
  getStarRailTitleRole(subject = "") {
    let title = this.normalizeStarRailRoleName(subject.replace(/^\s*[【「]\s*v?[\d.]+[^】」]*[】」]/i, ""))
    for (let [key, name] of this.getStarRailAliasList()) {
      if (title.includes(key)) return name
    }
    return false
  }

  /** 选取攻略图：有一图流长图则只发长图，否则发送攻略分页 */
  getStarRailImages(images = []) {
    if (!Array.isArray(images)) return []
    let valid = images.filter(image => {
      let url = image?.url || ""
      return /^https?:\/\//.test(url) && !/\.gif(?:$|\?)/i.test(url) && Number(image?.width) > 0
    })
    let long = valid
      .filter(image => Number(image.height) / Number(image.width) >= 4)
      .sort((a, b) => {
        let ratio = Number(b.height) / Number(b.width) - Number(a.height) / Number(a.width)
        return ratio || Number(b.width) * Number(b.height) - Number(a.width) * Number(a.height)
      })[0]
    if (long) return [long.url + this.srOss]
    return valid
      .filter(image => Number(image.width) >= 600 && Number(image.height) >= 600)
      .slice(0, 20)
      .map(image => image.url + this.srPageOss)
  }

  /** 获取数据 */
  async getData(url) {
    let controller = new AbortController()
    let timer = setTimeout(() => controller.abort(), 15000)
    try {
      let response = await fetch(url, { method: "get", signal: controller.signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }
}
