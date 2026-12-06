/**
 * 插件配置 schema（schemastery 形状）——**只为一件事存在**：
 * 让宿主的设置镜像里出现本插件的 settings 命名空间。
 *
 * ## 为什么非要有它
 *
 * DS Bot 的「模型服务商」页只渲染两类行（dsh-client-ui-settings-models 的
 * ModelsSection / store.joinProviderDirectory）：
 *   1. `configured` 的行 —— 命名空间存在，且 `settingsPath` 为根或该路径有值；
 *   2. 命名空间存在但还没配置的行 —— 显示成「添加」卡片。
 * 命名空间来自 `settings.describe()`：它只收「**导出了 Config**、fiber 处于 ACTIVE」
 * 的 profile 条目。我们以前只调 `registerConfigurableProviders` 却从不导出 Config，
 * 于是 `namespaces.get(settingsNs)` 恒为 undefined，那一行被 store 直接丢掉 ——
 * 这才是「列表里根本不显示」的真实原因（不是注册方式不对）。
 *
 * ## 为什么声明得这么"少"
 *
 * schemastery 的 object 在非 strict 解析下会把**未声明的键原样合并**（`merge(result, data)`），
 * 所以这里不需要把 port/autoStart/budget 全部重抄一遍；没声明的键照样活着、照样
 * 通过 `normalizeConfig()` 兜底。声明它们只会把同一份默认值写两遍，日后必然漂移。
 *
 * `provider` 必须带默认值：`settingsPath: ['provider']` 只有在生效配置里取得到这个
 * 对象时才算 `configured`，否则该行会退化成一个「添加 provider」的空卡片。
 *
 * @param {any} z schemastery 的默认导出（`Schema` 工厂）
 * @returns {any} 插件 Config
 */
export function buildConfigSchema(z) {
  return z.object({
    /**
     * 模型服务商条目 —— 「设置 → 模型服务商」里那张 ManageAPI 卡片编辑的就是这一段。
     * 只放进与 provider 有关的字段：插件运行参数（端口/自动启动/预算）不在这里，
     * 免得把它们暴露成"provider 设置"让人误改。
     */
    provider: z
      .object({
        /** 网关地址；留空用 http://127.0.0.1:<port>/v1。填了就按它发请求。 */
        baseURL: z.string(),
      })
      .default({})
      /**
       * 必须 volatile：`settings.describe()` 只把 **volatile 字段**放进设置镜像
       * （dsh-settings 的 volatileForm —— 整棵 schema 没有一个 volatile 节点时
       * 直接 `return []`，命名空间又没了）。标在 provider 上，镜子里就只暴露这一段，
       * 端口/Key 这些运行参数不进设置页。
       */
      .volatile(),
    /** provider 路由 id（默认 manage-api-gw）。换 id 等于换一条路由，旧的已经注册过就会撞槽位。 */
    dshProvider: z.string(),
    /** 旧静态块清理开关：true 时启动后尝试删掉 llm-pi-ai.providers['dsh-manage-api']。 */
    removeLegacyProviderBlock: z.boolean(),
    /** 网关 Key 覆盖（一般留空：Key 由插件自己从 daemon `/api/state` 读）。 */
    apiKey: z.string().role('secret'),
  })
}
