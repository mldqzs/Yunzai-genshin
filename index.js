import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Yunzai 本体（lib/plugins/runtime.js）及 miao-plugin 等插件均按固定路径 plugins/genshin 引用本插件，
 * 目录名不是 genshin 时，e.runtime 中的米游社相关方法会缺失，大量功能将静默失效，因此直接跳过加载并给出提示。
 */
const pluginDir = path.dirname(fileURLToPath(import.meta.url))
const dirName = path.basename(pluginDir)

let apps = {}

if (dirName !== "genshin") {
  logger.error(`[genshin] 插件目录名错误：当前为 plugins/${dirName}，必须为 plugins/genshin，已跳过加载`)
  logger.error(`[genshin] Yunzai 本体及其他插件按固定路径 plugins/genshin 引用本插件，请将目录重命名为 genshin 后重启`)
  if (fs.existsSync(path.join(pluginDir, "..", "genshin"))) {
    logger.error(`[genshin] 检测到 plugins/genshin 已存在，请删除或合并后只保留一份`)
  }
} else {
  const files = fs.readdirSync(path.join(pluginDir, "apps")).filter(file => file.endsWith(".js"))
  const ret = await Promise.allSettled(files.map(file => import(`./apps/${file}`)))

  for (let i in files) {
    let name = files[i].replace(".js", "")

    if (ret[i].status != "fulfilled") {
      logger.error(`载入插件错误：${logger.red(name)}`)
      logger.error(ret[i].reason)
      continue
    }
    apps[name] = ret[i].value[Object.keys(ret[i].value)[0]]
  }
}

export { apps }
