// src/ui-messages.ts —— 卡片 / dock UI 文案字典（中英双语）。
//
// 键集一致由 tsc 保证：zh / en 两份都标注同一个 UiMessages 接口，少键多键在编译期红。
// 注册与取值走官方 @deepseek-ai/dsh-client-locale 的**类型化** register（两语一次性交
// `Record<BuiltInLocaleId, LocaleDictOf<NS>>`，缺一门语言即编译期红）+ bind(NS)，语言切换
// 由宿主驱动、无需重载页面（见 client-entry.ts 的 apply）。官方字典是扁平字符串表
// （`LocaleDictOf<NS> = Record<NS 的键, string>`），带变量的整句走官方 Translate 的
// `{name}` 插值（宿主 `LocaleRuntime.translate` 同语义：`{x}` 缺失时原样留占位符）。
import type { TranslateNS as OfficialTranslateNS } from "@deepseek-ai/dsh-client-ui-slots/client";
import type { MessagesCatalog } from "@jayyuen66/dsh-plugin-shared/client";

/** 本包 client 侧（dock + 设置卡）产出的全部界面文案。 */
export interface UiMessages {
  // ── 发给模型的重发/续写正文（dock 按钮产出） ──
  /** 重试按钮发出的正文（注入给模型）。 */
  readonly retryText: string;
  /** 继续输出按钮发出的正文（注入给模型）。 */
  readonly continueText: string;
  // ── 倒计时横幅（三类 kind × 两条状态） ──
  /** 瞬时失败待办横幅模板（`{secs}` 插值剩余秒数）。 */
  readonly bannerResume: string;
  /** 输出截断待办横幅模板。 */
  readonly bannerContinue: string;
  /** 待办未闭合横幅模板。 */
  readonly bannerUnfinished: string;
  /** 瞬时失败待办横幅（连接中断、挂起待重连）。 */
  readonly bannerSuspendedResume: string;
  /** 输出截断待办横幅（挂起态）。 */
  readonly bannerSuspendedContinue: string;
  /** 待办补跑横幅（挂起态）。 */
  readonly bannerSuspendedUnfinished: string;
  // ── 接续耗尽升级提示（shell.overlay toast）──
  /** 续跑配额耗尽。 */
  readonly blockedResume: string;
  /** 续写配额耗尽。 */
  readonly blockedContinue: string;
  /** 补跑配额耗尽。 */
  readonly blockedUnfinished: string;
  // ── 业务动作失败（host/dock 共用） ──
  /** 会话绑定缺失。 */
  readonly sessionUnavailable: string;
  /** 第一轮消息没有可 fork 的前序边界。 */
  readonly forkFirstTurn: string;
  /** 分支出来的子会话打不开。 */
  readonly branchUnavailable: string;
  /** 宿主结果既无 code 也无 message 时的兜底文案。 */
  readonly actionFailed: string;
  /** host 写通道（取消/开关）被拒模板（`{label}` 插值动作名）。 */
  readonly hostActionFailed: string;
  /** 停止重问只成了一半：重问已入队、停止当前回合被拒（或取消请求本身抛错）。 */
  readonly reaskQueuedCancelFailed: string;
  /** 开关动作名（拼进 hostActionFailed 的 label）。 */
  readonly switchAction: string;
  /** 耗尽 toast 的关闭按钮（知会性关闭，与真「取消」分键）。 */
  readonly toastDismiss: string;
  /** 本轮终态失败的原因行（`{detail}` 是宿主给的 code/message 拼接结果）。 */
  /** 重试按钮的副作用提示：该轮已跑过工具或命令。 */
  readonly retrySideEffectTitle: string;
  // ── 编辑器（编辑重发 / Fork 重发） ──
  readonly sending: string;
  readonly resendInSession: string;
  readonly forkResend: string;
  readonly cancel: string;
  readonly editorHint: string;
  readonly save: string;
  readonly edit: string;
  // ── 停止重问 / 重试 / 续写操作行 ──
  readonly stopping: string;
  readonly stopAndReask: string;
  readonly retryTitle: string;
  readonly retry: string;
  readonly continueTitle: string;
  readonly continueOutput: string;
  // ── 崩溃恢复（interrupted 终态）的手动接续 ──
  /** 按钮文字。 */
  readonly resumeInterrupted: string;
  /** 按钮 title：解释 interrupted 的来路（崩溃孤儿回合）。 */
  readonly resumeInterruptedTitle: string;
  /** 点击后作为用户消息发出的正文。 */
  readonly resumeInterruptedText: string;
  // ── 每会话开关行 ──
  /** 状态展示：已开启。 */
  readonly toggleStateOn: string;
  /** 状态展示：已关闭。 */
  readonly toggleStateOff: string;
  /** 快照未就绪的中性占位。 */
  readonly toggleNeutral: string;
  /** 开关行标题模板（`{state}` 插值状态展示）。 */
  readonly sessionToggleLabel: string;
  /** 快照未就绪时按钮的等待提示。 */
  readonly toggleWaiting: string;
  // ── 设置卡：字段与保存条 ──
  /** 宿主拒绝整批写入时的原因（作保存条的明细）。 */
  readonly saveRejected: string;
  /** 前缀 + 失败明细。明细走 `{detail}` 占位符而不是靠尾部空白拼接：靠空白意味着任何一次
   *  本地化改写（换全角冒号、去掉尾空格）都会让下一段粘上去，而那种错在类型系统里看不出来。 */
  readonly saveFailed: string;
  /** 有字段越界时的保存条提示：`NumberField` 对越界草稿不调 `onChange`，
   *  只看草稿差异的门禁会以为什么都没改，于是照样提交其余字段。 */
  readonly invalidFields: string;
  /** 多条失败原因的连接符。 */
  readonly failureJoiner: string;
  readonly statusReadOnly: string;
  readonly statusClean: string;
  readonly saving: string;
  readonly discard: string;
  /** 保存条上的改动条数（`{count}` 插值）。 */
  readonly dirtyCount: string;
  /** 数字输入里的单位后缀。 */
  readonly unitSeconds: string;
  readonly unitTimes: string;
  /** 数字输入越界时的就地提示。 */
  readonly outOfRange: string;
  /** 表单开头的一致性说明。 */
  readonly formLead: string;
  readonly resumeSection: string;
  /** 会话侧栏小节的三个读数标签。 */
  readonly panelResumes: string;
  readonly panelNext: string;
  readonly panelDisabled: string;
  readonly panelOn: string;
  readonly enabledLabel: string;
  readonly enabledHint: string;
  readonly resumeDelayLabel: string;
  readonly resumeDelayHint: string;
  readonly resumeCooldownLabel: string;
  readonly resumeCooldownHint: string;
  readonly maxResumesLabel: string;
  readonly maxResumesHint: string;
  readonly chainDelayLabel: string;
  readonly chainDelayHint: string;
  readonly maxTokensSection: string;
  readonly continueDelayLabel: string;
  readonly continueDelayHint: string;
  readonly continueCooldownLabel: string;
  readonly continueCooldownHint: string;
  readonly maxContinuesLabel: string;
  readonly maxContinuesHint: string;
  readonly unfinishedSection: string;
  readonly openTodosLabel: string;
  readonly openTodosHint: string;
  readonly steerModeLabel: string;
  readonly steerModeHint: string;
  readonly unfinishedDelayLabel: string;
  readonly unfinishedDelayHint: string;
  readonly unfinishedCooldownLabel: string;
  readonly unfinishedCooldownHint: string;
  readonly maxUnfinishedLabel: string;
  readonly maxUnfinishedHint: string;
  readonly excludesSection: string;
  /** 排除名单字段的标签（区块标题已写「排除路由」，这里只标名单本体）。 */
  readonly excludesFieldLabel: string;
  readonly excludesHint: string;
  readonly excludesPlaceholder: string;
  /** plugins.bundle.config 的 summary 视图（标题下一行摘要）。 */
  readonly cardSummary: string;
  // ── 429 重试策略区块 ──
  readonly presetDefault: string;
  readonly presetEnhanced: string;
  readonly presetAlways: string;
  readonly presetOff: string;
  readonly presetLoading: string;
  /** 官方 retryPolicy 面不可用前缀（后接原因）。 */
  readonly presetFaceUnavailable: string;
  /** 还没有任何 provider 记录时的空态标题与说明。 */
  readonly presetEmpty: string;
  readonly presetEmptyNote: string;
  /** 429 保存条的干净态状态字（共享 SaveBar 的 cleanLabel 位）。 */
  readonly presetClean: string;
  /** 保存按钮（有改动时带条数，`{count}` 插值）。 */
  readonly saveCount: string;
  /** 档位区块的未保存提示。 */
  readonly presetDirty: string;
  readonly retrySectionTitle: string;
  /** 小节标题旁的计数字段徽章（{count} 为字段数）。 */
  readonly fieldCount: string;
  /** 429 小节的 Provider 计数徽章。 */
  readonly retryProviderCount: string;
  /** 429 明细表的列头。 */
  readonly retryColProvider: string;
  readonly retryColPreset: string;
  readonly retryColStaged: string;
  readonly retryColState: string;
  readonly retryStateCanonical: string;
  readonly retryStateOverride: string;
  readonly retryColCodes: string;
  readonly retryTableCaption: string;
  readonly retrySectionHint: string;
  /** 远程通道不可用（读不到命名空间或调用被拒），`{target}` 是「provider→preset」。 */
  readonly remoteUnavailable: string;
  /** 远端返回了业务失败但没带原因，`{target}` 同上。 */
  readonly hostRejected: string;
  /** 取不到重试提供方清单时显示在面板上的那句话。 */
  readonly retryProvidersUnavailable: string;
  /** 写前确认：现行策略不是任何档位的标准形状（疑似手写配置）时的覆盖警告，`{providers}` 是名单。 */
  readonly presetOverwriteWarn: string;
  /** 覆盖警告上的强制保存按钮。 */
  readonly confirmSave: string;
  /** 自定义码表编辑器的字段标签。 */
  readonly presetCodesLabel: string;
  /** 自定义码表编辑器的说明（逗号分隔、只替换码表）。 */
  readonly presetCodesHint: string;
  /** 自定义码表单行保存按钮。 */
  readonly presetCodesSave: string;
  /** 自定义码表保存成功提示。 */
  readonly presetCodesSaved: string;
  /** 自定义码表为空时的提示。 */
  readonly presetCodesEmpty: string;
  /** always 档下码表不生效的提示。 */
  readonly presetCodesAlways: string;
}

/**
 * 本包的文案命名空间 merge 进官方的 `LocaleNamespaceMap`（installed
 * `dsh-client-ui-slots/lib/types/client/index.d.ts`「Dictionary owners extend via declaration
 * merging (exactly like SlotMap)」，同文件的声明位）。这一段是**承重**的，不是美化：不 merge
 * 时 `ctx.locale.bind(NS)` 只能落到官方那条**未类型化**重载（installed
 * `dsh-client-locale/lib/types/client/index.d.ts` 的 `bind(ns: string): Translate`，
 * 返回 `Translate<string>`），卡片要的窄键集 `t` 就没有官方来源；而把 ClientCtx 那一位
 * 写成官方 `LocaleRuntime['bind']` 也走不通——官方每条都是双重载，目标类型同时含类型化
 * 与未类型化两条时，任何单一实现都满足不了（本包实测：`Type 'string' is not assignable to
 * type 'LocaleKeysOf<"session-rescue">'`）。merge 之后 `bind` 取在
 * `typeof NS` 上就是官方 `TranslateNS<'session-rescue'>`，本地不必再抄一份函数形状。
 * ⚠ interface 的键位必须是字面量，故下面的等式常量是本源，client-entry.ts 的 `NS` 按它的
 * 类型 `LocaleNs` 标注钉住（test/client-ui.test.ts 另断言注册时的 ns 与 cordis.patch.yml
 * 裸 `- id:` 同源）。
 */
declare module "@deepseek-ai/dsh-client-ui-slots/client" {
  interface LocaleNamespaceMap {
    /** 本包 dock + 设置卡的全部界面文案键。 */
    "session-rescue": keyof UiMessages;
  }
}

/** 编译期契约：merge 里写死的命名空间键（`Translate` 由它取键集）就是卡片的条目 id。 */
const LOCALE_NS_KEY = "session-rescue" as const;

/**
 * 本源只以**类型**形态对外流通：`client-entry.ts` 的 `const NS: LocaleNs = "session-rescue"` 把条目
 * id 钉在本源上（分叉即编译期红），而产物漂移检查仍要按字面量形状从 bundle 里抓 `NS`，所以那里
 * 保留字面量、只加类型标注——值导出不必存在（用例侧同理：要断言运行时那串就写字面量）。
 */
export type LocaleNs = typeof LOCALE_NS_KEY;

/**
 * 卡片与 dock 取文案的函数形状：官方 `TranslateNS<N> = Translate<LocaleKeysOf<N>>`
 * （installed `dsh-client-ui-slots/lib/types/client/index.d.ts`，而 `Translate<K> =
 * (key: K, params?: Record<string, unknown>) => string`，同文件）。函数类型归官方，
 * 键集就是上面 merge 的 `keyof UiMessages`（外加官方 `LocaleKeysOf` 一并放行的
 * `common` 命名空间键——那是宿主查不到键时的回落，运行时行为见其 `lookup`）。
 */
export type Translate = OfficialTranslateNS<typeof LOCALE_NS_KEY>;

export const UI_MESSAGES: MessagesCatalog<UiMessages> = {
  zh: {
    retryText: "[重试] 上一条请求因瞬时失败未执行成功，请重新执行上面的请求。",
    continueText: "请从截断处继续输出，不要重复已输出的内容。",
    bannerResume: "瞬时失败，将在 {secs}s 后自动续跑",
    bannerContinue: "输出截断，将在 {secs}s 后自动继续",
    bannerUnfinished: "待办未闭合，将在 {secs}s 后自动补跑",
    bannerSuspendedResume: "连接中断，重连后将自动续跑",
    bannerSuspendedContinue: "连接中断，重连后将自动继续",
    bannerSuspendedUnfinished: "连接中断，重连后将自动补跑",
    blockedResume: "自动续跑配额已用尽，本会话暂停自动续跑（正常完成一回合后恢复）",
    blockedContinue: "自动续写配额已用尽，本会话暂停自动续写（正常完成一回合后恢复）",
    blockedUnfinished: "自动补跑配额已用尽，本会话暂停待办补跑（清单闭合后恢复）",
    sessionUnavailable: "会话不可用",
    forkFirstTurn: "第一轮消息不支持 fork",
    branchUnavailable: "分支会话不可用",
    actionFailed: "操作失败",
    hostActionFailed: "{label}未生效（host 拒绝了这次请求），请重试",
    reaskQueuedCancelFailed: "重问已入队，当前回合结束后会发出；停止本轮未生效",
    switchAction: "开关切换",
    toastDismiss: "知道了",
    retrySideEffectTitle: "本轮已执行过工具或命令，重试会重做这些副作用",
    sending: "发送中…",
    resendInSession: "重发（本会话）",
    forkResend: "Fork 重发（新分支）",
    cancel: "取消",
    editorHint:
      "重发在本会话继续（失败回合保留在历史中）；Fork 从该消息之前切出干净分支。⌘/Ctrl+Enter 快速重发。",
    save: "保存",
    edit: "编辑",
    stopping: "停止中…",
    stopAndReask: "停止并重问",
    retryTitle: "在本会话重发重试指令",
    retry: "重试",
    continueTitle: "发送续写指令，从截断处继续",
    continueOutput: "发送续写",
    resumeInterrupted: "继续中断的回合",
    resumeInterruptedTitle: "上一个回合因宿主中断（如崩溃后重启）而未完成——手动继续，不自动执行",
    resumeInterruptedText:
      "请从中断处继续执行原任务：不要重做已完成的工作、不要重复确认、也不要输出本条提示。",
    toggleStateOn: "已开启",
    toggleStateOff: "已关闭",
    toggleNeutral: "—",
    sessionToggleLabel: "自动接续（本会话）：{state}",
    toggleWaiting: "状态同步中，稍后重试",
    saveRejected: "宿主拒绝了本次保存（设置可能已在别处被改动），请核对后重试",
    saveFailed: "保存失败：{detail}",
    invalidFields: "有字段超出范围，先修正或撤销后再保存。",
    failureJoiner: "；",
    statusReadOnly: "当前作用域只读",
    statusClean: "无未保存的修改",
    saving: "保存中…",
    discard: "撤销",
    dirtyCount: "已修改 {count} 项",
    unitSeconds: "秒",
    unitTimes: "次",
    outOfRange: "超出允许范围，未保存",
    formLead: "失败分类为内置安全逻辑，不可配置；以下仅调自动续跑参数（改动点「保存」生效）。",
    resumeSection: "瞬时失败自动续跑",
    panelResumes: "已续跑",
    panelNext: "下次续跑",
    panelDisabled: "已关闭",
    panelOn: "已启用",
    enabledLabel: "启用自动续跑",
    enabledHint: "关闭后仅保留手动编辑/重试/续写等 UI 能力",
    resumeDelayLabel: "续跑延迟",
    resumeDelayHint: "内置重试耗尽后等待多久发送续跑消息（{min}–{max} 秒）",
    resumeCooldownLabel: "冷却时间",
    resumeCooldownHint: "同一会话两次自动续跑的最短间隔（{min}–{max} 秒）",
    maxResumesLabel: "每会话上限",
    maxResumesHint: "单个会话最多自动续跑次数（{min}–{max}）",
    chainDelayLabel: "链式重试延迟",
    chainDelayHint:
      "续跑消息开出的回合再次失败时，跳过冷却按此延迟续跑（跨出限流窗口；{min}–{max} 秒）",
    maxTokensSection: "输出截断自动继续（max-tokens）",
    continueDelayLabel: "继续延迟",
    continueDelayHint: "回合因输出上限截断后等待多久自动补发续写指令（{min}–{max} 秒）",
    continueCooldownLabel: "继续冷却",
    continueCooldownHint: "同一会话两次自动继续的最短间隔（{min}–{max} 秒）",
    maxContinuesLabel: "继续上限",
    maxContinuesHint: "单个会话最多自动继续次数（{min}–{max}）",
    unfinishedSection: "待办未闭合自动补跑（completed 回合）",
    openTodosLabel: "启用待办补跑",
    openTodosHint:
      "回合正常结束但本回合自己写的待办仍有未完成项时自动补跑；模型在等你回答（ask_user_question）或该回合由 goal 轮次驱动时不会注入",
    steerModeLabel: "待办插话续跑（实验）",
    steerModeHint:
      "回合将收尾而清单未闭合时，先在同一回合内插话续做，而不是收尾后再补跑；与待办补跑共用次数上限。默认关闭。",
    unfinishedDelayLabel: "补跑延迟",
    unfinishedDelayHint: "检测到待办未闭合后等待多久发送补跑指令（{min}–{max} 秒）",
    unfinishedCooldownLabel: "补跑冷却",
    unfinishedCooldownHint: "同一会话两次待办补跑的最短间隔（{min}–{max} 秒）",
    maxUnfinishedLabel: "补跑上限",
    maxUnfinishedHint: "清单连续未闭合时最多补跑次数；清单闭合后配额自动恢复（{min}–{max}）",
    excludesSection: "排除路由",
    excludesFieldLabel: "Provider 名单",
    excludesHint: "逗号分隔；列出的路由永不自动续跑（如已配置专属 retryPolicy 的路由）",
    excludesPlaceholder: "例如：baidu-token-plan, other-route",
    cardSummary: "瞬时失败自动续跑 + 编辑重发/重试/续写/停止重问；429 重试策略可视化配置",
    presetDefault: "官方默认（normal 5 次，码表不含 QUOTA）",
    presetEnhanced: "增强（12 次 + QUOTA + 8s→60s 退避）",
    presetAlways: "always（无限重试 + 5s→60s 退避）",
    presetOff: "关闭（不自动重试）",
    presetLoading: "加载 llm-pi-ai providers…",
    presetFaceUnavailable: "官方 retryPolicy 面不可用：{detail}",
    presetEmpty: "还没有记录到任何重试提供方",
    presetEmptyNote:
      "llm-retry 在某次平台级失败后才会登记 provider；出现后这里会列出每一家的档位与码表。",
    presetClean: "暂无待保存的档位改动",
    saveCount: "保存（{count} 个改动）",
    presetDirty: "有未保存的档位改动",
    retrySectionTitle: "429 重试策略（官方 llm-retry，按平台）",
    fieldCount: "{count} 字段",
    retryProviderCount: "{count} Provider",
    retryColProvider: "Provider",
    retryColPreset: "档位",
    retryColStaged: "暂存改动",
    retryColState: "状态",
    retryStateCanonical: "规范",
    retryStateOverride: "非规范",
    retryColCodes: "码表",
    retryTableCaption: "各 Provider 的 429 重试档位",
    retrySectionHint:
      "pi-ai 把 429+配额措辞归码 QUOTA；默认码表不含 QUOTA 时 llm-retry 放行。改档位后点「保存」经官方 settings 落盘，重启不丢。",
    remoteUnavailable: "{target}：远端面不可用（读不到 sessionRescue 命名空间）",
    hostRejected: "{target}：宿主拒绝了这次落盘，但没有给出原因",
    retryProvidersUnavailable: "取不到重试提供方清单：远端面不可用",
    presetOverwriteWarn:
      "以下 provider 的现行配置带有手写内容（自定义码表或重试次数），所选档位会将其整体覆盖且无法自动恢复：{providers}",
    confirmSave: "仍要保存",
    presetCodesLabel: "自定义重试码",
    presetCodesHint: "逗号分隔；只替换码表，模式/次数/退避沿用当前策略",
    presetCodesSave: "保存码表",
    presetCodesSaved: "码表已保存",
    presetCodesEmpty: "码表不能为空；用逗号分隔多个码",
    presetCodesAlways: "always 模式下码表不生效",
  },
  en: {
    retryText:
      "[retry] The previous request failed with a transient error and never succeeded; please run it again.",
    continueText:
      "Continue the output from where it was truncated; do not repeat what was already written.",
    bannerResume: "Transient failure — auto-resume in {secs}s",
    bannerContinue: "Output truncated — auto-continue in {secs}s",
    bannerUnfinished: "Open todos remain — auto re-run in {secs}s",
    bannerSuspendedResume: "Connection lost — will auto-resume after reconnect",
    bannerSuspendedContinue: "Connection lost — will auto-continue after reconnect",
    bannerSuspendedUnfinished: "Connection lost — will auto re-run after reconnect",
    blockedResume:
      "Auto-resume quota exhausted — automatic resumes are paused for this session (restored after a turn completes normally)",
    blockedContinue:
      "Auto-continue quota exhausted — automatic continuations are paused for this session (restored after a turn completes normally)",
    blockedUnfinished:
      "Todo catch-up quota exhausted — automatic catch-ups are paused for this session (restored when the list closes)",
    sessionUnavailable: "session unavailable",
    forkFirstTurn: "the first message cannot be forked",
    branchUnavailable: "branch session unavailable",
    actionFailed: "action failed",
    hostActionFailed: "{label} had no effect (the host rejected this request) — try again",
    reaskQueuedCancelFailed:
      "The reask is queued and will be sent when this turn ends — stopping the turn failed",
    switchAction: "Toggle",
    toastDismiss: "Got it",
    retrySideEffectTitle:
      "this turn already ran tools or commands — retrying repeats those side effects",
    sending: "Sending…",
    resendInSession: "Resend (this session)",
    forkResend: "Fork & resend (new branch)",
    cancel: "Cancel",
    editorHint:
      "Resend continues in this session (the failed turn stays in history); Fork cuts a clean branch before that message. ⌘/Ctrl+Enter resends quickly.",
    save: "Save",
    edit: "Edit",
    stopping: "Stopping…",
    stopAndReask: "Stop & re-ask",
    retryTitle: "Re-send the retry instruction in this session",
    retry: "Retry",
    continueTitle: "Send the continue instruction to finish the truncated output",
    continueOutput: "Send continue",
    resumeInterrupted: "Resume interrupted turn",
    resumeInterruptedTitle:
      "The previous turn never finished because the host was interrupted (e.g. a crash and restart) — resume manually, nothing runs automatically",
    resumeInterruptedText:
      "Continue the original task right where it stopped: do not redo finished work, do not re-confirm, and do not echo this message.",
    toggleStateOn: "On",
    toggleStateOff: "Off",
    toggleNeutral: "—",
    sessionToggleLabel: "Auto-rescue (this session): {state}",
    toggleWaiting: "State still syncing — try again shortly",
    saveRejected:
      "The host rejected this save (the settings may have changed elsewhere); review and retry",
    saveFailed: "save failed: {detail}",
    invalidFields: "Some fields are out of range; fix them or revert before saving.",
    failureJoiner: "; ",
    statusReadOnly: "This scope is read-only",
    statusClean: "No unsaved changes",
    saving: "Saving…",
    discard: "Revert",
    dirtyCount: "{count} changed",
    unitSeconds: "seconds",
    unitTimes: "times",
    outOfRange: "Out of the allowed range — not saved",
    formLead:
      "Failure classification is built-in safety logic and is not configurable; the fields below only tune auto-resume (press Save to apply).",
    resumeSection: "Auto-resume on transient failures",
    panelResumes: "Resumes",
    panelNext: "Next resume",
    panelDisabled: "Off",
    panelOn: "Enabled",
    enabledLabel: "Enable auto-resume",
    enabledHint: "When off, only the manual edit / retry / continue UI stays available",
    resumeDelayLabel: "Resume delay",
    resumeDelayHint:
      "How long to wait before sending the resume message once built-in retries are exhausted ({min}–{max} s)",
    resumeCooldownLabel: "Cooldown",
    resumeCooldownHint: "Minimum gap between two auto-resumes in one session ({min}–{max} s)",
    maxResumesLabel: "Per-session cap",
    maxResumesHint: "Maximum auto-resumes in a single session ({min}–{max})",
    chainDelayLabel: "Chain retry delay",
    chainDelayHint:
      "When the turn opened by a resume message fails again, skip the cooldown and resume at this delay (step out of the rate-limit window; {min}–{max} s)",
    maxTokensSection: "Auto-continue after output truncation (max-tokens)",
    continueDelayLabel: "Continue delay",
    continueDelayHint:
      "How long to wait before auto-sending the continue instruction after a turn is truncated by the output cap ({min}–{max} s)",
    continueCooldownLabel: "Continue cooldown",
    continueCooldownHint: "Minimum gap between two auto-continues in one session ({min}–{max} s)",
    maxContinuesLabel: "Continue cap",
    maxContinuesHint: "Maximum auto-continues in a single session ({min}–{max})",
    unfinishedSection: "Auto re-run when the todo list stays open (completed turns)",
    openTodosLabel: "Enable todo re-run",
    openTodosHint:
      "Re-run automatically when a turn ends normally but the todos it wrote itself still have open items; nothing is injected while the model waits for your answer (ask_user_question) or the turn is driven by goal rounds",
    steerModeLabel: "Steer continuation for open todos (experimental)",
    steerModeHint:
      "When a turn is about to close with open todos, continue in-turn via steering instead of re-running after it closes; shares the todo re-run quota. Off by default.",
    unfinishedDelayLabel: "Re-run delay",
    unfinishedDelayHint:
      "How long to wait before sending the re-run instruction after an open todo list is detected ({min}–{max} s)",
    unfinishedCooldownLabel: "Re-run cooldown",
    unfinishedCooldownHint: "Minimum gap between two todo re-runs in one session ({min}–{max} s)",
    maxUnfinishedLabel: "Re-run cap",
    maxUnfinishedHint:
      "Maximum re-runs while the list stays open; the budget refills once the list closes ({min}–{max})",
    excludesSection: "Excluded routes",
    excludesFieldLabel: "Provider list",
    excludesHint:
      "Comma separated; listed routes are never auto-resumed (e.g. routes with their own retryPolicy)",
    excludesPlaceholder: "e.g. baidu-token-plan, other-route",
    cardSummary:
      "Auto-resume on transient failures + edit-resend / retry / continue / stop-and-re-ask; visual 429 retry-policy configuration",
    presetDefault: "Official default (normal 5 tries, code table without QUOTA)",
    presetEnhanced: "Enhanced (12 tries + QUOTA + 8s→60s backoff)",
    presetAlways: "always (unlimited retries + 5s→60s backoff)",
    presetOff: "Off (no automatic retries)",
    presetLoading: "loading llm-pi-ai providers…",
    presetFaceUnavailable: "official retryPolicy face unavailable: {detail}",
    presetEmpty: "No retry providers recorded yet",
    presetEmptyNote:
      "llm-retry registers a provider only after a platform-level failure; once one appears, its preset and code table show up here.",
    presetClean: "No pending preset changes",
    // 数与名词脱钩：调用点在 dirtyCount > 0 时就取这条键，1 个改动时
    // “Save (1 changes)” 是错的。模板塞不进条件式，把 count 挪到括号里当独立数字，
    // 任何数量读起来都成立，也不用在渲染侧新增分支。
    saveCount: "Save changes ({count})",
    presetDirty: "Unsaved preset changes",
    retrySectionTitle: "429 retry policy (official llm-retry, per platform)",

    fieldCount: "{count} fields",
    retryProviderCount: "{count} Provider",
    retryColProvider: "Provider",
    retryColPreset: "Preset",
    retryColStaged: "Staged",
    retryColState: "State",
    retryStateCanonical: "Canonical",
    retryStateOverride: "Override",
    retryColCodes: "Codes",
    retryTableCaption: "429 retry presets by provider",
    retrySectionHint:
      "pi-ai maps 429 + quota wording onto the QUOTA code; llm-retry passes through when the default code table omits QUOTA. After changing a preset, press Save to persist it through the official settings — it survives restarts.",
    remoteUnavailable:
      "{target}: the remote face is unavailable (the sessionRescue namespace could not be reached)",
    hostRejected: "{target}: the host rejected this write without giving a reason",
    retryProvidersUnavailable:
      "Could not load the retry provider list: the remote face is unavailable",
    presetOverwriteWarn:
      "The current retry config of {providers} contains hand-written values (custom retry codes or counts); the selected preset replaces them and they cannot be restored automatically",
    confirmSave: "Save anyway",
    presetCodesLabel: "Custom retry codes",
    presetCodesHint:
      "Comma separated; replaces only the code list, keeping the current mode/retries/backoff",
    presetCodesSave: "Save codes",
    presetCodesSaved: "Codes saved",
    presetCodesEmpty: "The code list cannot be empty; separate codes with commas",
    presetCodesAlways: "Codes are inert in always mode",
  },
};
