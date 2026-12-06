// session-rescue host 半（TypeScript 版）：回合非正常收尾时的三类通用自动注入
// （瞬时失败续跑 / 截断续写 / 待办未闭合补跑）+ client 状态/取消/会话开关的读取接口
// （官方 Typert Remote，见文件下方的 SessionRescueRemoteService）。
//
// 三类注入（各自独立的延迟/冷却/次数上限，互不跨类误拦）：
//   - resume     ← agent/error 且 classifyFailure 判为瞬时（限流/5xx/超时/传输…）
//   - continue   ← 回合以 reason.kind='max-tokens' 收尾（输出上限截断）
//   - unfinished ← 回合以 'completed' 收尾，但**本回合自己写的**待办清单仍未闭合
//                  （结构化信号，见 lib/turn-review.ts；零文本猜测）
//
// 判据要点（改动任一条之前，先核对宿主实际交付的形状，别只信类型声明）：
//   - agent/error 是回合级终态（内置 dsh-llm-retry 已耗尽），只做转发决策；
//   - 仅根会话；失败必须被 classifyFailure 判为瞬时；
//   - 调度状态机在 lib/resume-scheduler.ts（单待办/限次/按 kind 独立的冷却）；
//   - 触发前二次校验（仍 idle、inbox 无待办、无更新轮）——手动操作即失效；
//   - 配额是「连续」语义：completed 回合重置 resume/continue；待办闭合才重置
//     unfinished（否则注入→仍不闭合→再注入 会无限自激）；
//   - 模型在等用户（ask_user_question，仅 unfinished 需要判：该类回合本身就是
//     "正常收尾但在等人"）或回合由官方 Schedule 提醒开启（source.kind=schedule）时
//     绝不注入——绝不抢人/抢定时任务的话；goal 轮次（source.kind=goal）**不在排期侧
//     一律让路**：官方 goal-round-driver 在 agent/error 上只 disarm、绝不自动重试
//     （其 README「No abnormal auto-retry」），一律让路等于那条失败回合永久没人收尾，
//     因此让路/接管改到触发侧读它自己的停机位（见 goalTakeoverVerdict）；
//   - 用户中止/打断的回合不注入：这条判定在 agent/status 侧（turn/end 已写到磁盘，
//     reason.kind 就位）。**不**在 agent/error 侧做：harness 的 agent-loop 先
//     emit agent/error（catch 块）再 append turn/end（finally），且被 abort 的
//     轮次根本不 emit agent/error（直接 rethrow），所以在 error 处扫 turn/end
//     永远是空扫——那段判定是死代码，已删（见 test/host-contract.test.ts）。
//   - 严禁自定义会话事件（持久化读取白名单会拒绝加载），状态只走官方 Typert Remote。
//   - 三类判定的会话日志读法：主路径是 `ctx.sessionProjections` 上注册的回合事实
//     投影（lib/turn-facts.ts，`stateOf` 同步水位读）；注册表缺席/迟到、opener 被窗口
//     淘汰、或最后一条 turn/end 对不上它的 start 时，回退 `snapshotEvents()` 全量扫描。
//     两条读法逐项同解，等价用例见 test/turn-facts.test.ts。
//   - 设置面是**隐式注册**的：命名空间 = profile 条目 id（`session-rescue`，
//     见 cordis.patch.yml），可编辑项由导出 `Config` 上的 `.volatile()` 决定，内置默认
//     逐字段落在 `.default()`（本包不调 `settings.register`，也不交 `{ base }` 底座）。
//     十四项**全部**要标 volatile：漏一项就从设置卡上静默消失，全漏则整条不被投影
//     （写入抛 `has no volatile fields`）——那等于用户再也打不开续跑开关。读侧一律
//     `config.<field>.get()`（见 settingsOf），跨命名空间读只剩 `settings.describe()`。
//
// 运行方式：dsh 的 cordis Loader 直接 import 本 .ts 文件（Node ≥22.18 类型剥离）。
// 运行时值导入两枚：@deepseek-ai/dsh-brand（在 dependencies，产物里按包名引用它；它只在
// `brandString<MessageId>` 那一处用）与 schemastery，且必须是**宿主 fork** @deepseek-ai/schemastery：
// 只有它的 resolve 会把标了 .volatile() 的字段包成 Volatile 引用（公共 schemastery@3.18.0
// 既没有 .volatile()，解析出来的也仍是普通值，设置卡写进去的值永远读不到）。
// @deepseek-ai/* 里另有**一处**值导入：`@deepseek-ai/dsh-brand` 的 `brandString`。注入消息
// 要过官方 `Agent["followup"](message: UserMessage)`，而 `UserMessage.id` 带官方类型品牌
// `MessageId`（dsh-llm/lib/types/brand.d.ts 的 `Branded<'MessageId'>`），type-only 面没有任何
// 能把普通串标成它的函数、`as` 又被 lint 的 typescript/no-unsafe-type-assertion 禁掉——唯一合法送法就是官方
// 自己的 `brandString`（同包 lib/types/index.d.ts）。它是恒等函数，且 dsh-brand 自述
// "owns no runtime identity or mutable state, so independently installed copies produce
// interchangeable values"（同文件）。本仓据此把它落在 dependencies、
// 产物留 @deepseek-ai/dsh-brand 裸说明符；放 devDependencies 时 rolldown 会把函数体内联进
// host.js（client 半的外置清单只认 react 家族、zod 与 shared 的 client 行，dsh-brand 不在其列；
// 本仓 client 代码不导入它——见 test/ 里的说明）。
// @deepseek-ai/cordis 除 `Events` 的 type-only 取型外一律不值导入（运行时由 ctx 注入）。

import Schema from "@deepseek-ai/schemastery";
// 注入消息的 id 位要的是带官方 `brand` 标记的 `MessageId`，普通串只能经 `brandString` 标成它（见文件头）。
import { brandString } from "@deepseek-ai/dsh-brand";
// `Events` 只用来取官方事件载荷的类型（Parameters<Events[…]>[0]），不值导入。
import type { Context, Events, Fiber, Volatile } from "@deepseek-ai/cordis";
// 结构类型全部钉回官方声明：`Agent`/`Inbox` 出自 @deepseek-ai/dsh-agent（安装态
// lib/types/runtime-types.d.ts，Agent 的成员由 `declare module './types.ts'` 增强挂上：
// options、session、inbox、status、followup），`Session` 出自
// @deepseek-ai/dsh-session（lib/types/index.d.ts：id、header、snapshotEvents）。
// 这两个包都只是类型依赖（type-only + 一处 dsh-brand 值导入，见文件头）。
import type { Agent, AgentRegistry, Inbox } from "@deepseek-ai/dsh-agent";
import type { Session, SessionEvent, SessionId } from "@deepseek-ai/dsh-session";
import type { MessageId } from "@deepseek-ai/dsh-llm";
import type { SettingsForms, SettingsPathOp } from "@deepseek-ai/dsh-settings";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import {
  classifyFailure,
  isRequestRetryWorthy,
  looksRateLimitish,
} from "./lib/failure-classify.ts";
import type { LlmFailureLike } from "./lib/failure-classify.ts";
import { MAX_RESUMES_REASON, rescueKindOf, ResumeScheduler } from "./lib/resume-scheduler.ts";
import type { PendingRecord, RescueKind, TimerDisposer } from "./lib/resume-scheduler.ts";
import { reviewLastTurn, reviewOpenTurn } from "./lib/turn-review.ts";
import type { OpenTurnReview, TurnReview } from "./lib/turn-review.ts";
// host 侧停止重问：cancel → inbox.prepend(next-turn) → 唤醒（见 lib/reask-host.ts）。
import { performHostReask, ReaskSeen } from "./lib/reask-host.ts";
// 回合事实投影：投影单元 + 读侧换算 + 回退扫描（见 lib/turn-facts.ts）。
import {
  asFacts,
  FACTS_ABSENT,
  hasNewerTurn,
  reviewFromFacts,
  scanNewerTurn,
  scanOpenerKind,
  turnOpenerKind,
} from "./lib/turn-facts.ts";
import type { RescueFacts } from "./lib/turn-facts.ts";
import { mountFactsReader } from "./lib/projection-reader.ts";
import type { ProjectionsRegistry } from "./lib/projection-reader.ts";
import { MESSAGES } from "./lib/messages.ts";
import type { SessionRescueMessages } from "./lib/messages.ts";
// host 侧文案语言跟官方 locale 插件的偏好同源：跨命名空间只有 `settings.describe()`
// 一条路，挑出 `locale` 那一条的 value（该条目未被投影即中文）。
import {
  LOCALE_SETTINGS_NAMESPACE,
  messagesFor,
  resolveLocalePreference,
  settleLessonCall,
  markRemote,
  fieldOf,
  hasMethods,
  isRecord,
  isSettingsConflict,
  claimInstance,
} from "@jayyuen66/dsh-plugin-shared/tool";
import {
  addPiAiRetrySources,
  retrySourceFromRow,
  type ConfigurableProviderEntry,
  type RetryProviderSource,
} from "./lib/retry-provider-sources.ts";

// client 读取接口走官方 Remote（旧 HTTP 数据那一栏已删除）。
// lesson bus 统一处理：lesson-loop 的 report/pass 已异步落库（返回 Promise），只包一层同步
// try/catch 抓不到 rejection——失败既被静默吞掉又给宿主进程留一枚未处理拒绝。
// 同步抛错与异步拒绝共用这一个返回路径（三个包的调用点降级规则一致）。
// 双路径装载的自保：dshmarket 运行期热装时会在 `<profile>/.dsh-market/` 下造一棵它自己的
// Include 子树（条目 id 形如 `mkt-<包>`），把同一份 host.js 再挂一次；而 profile 的
// `dsh.profile.bundles` 那条 bundle 行仍会被宿主按 patch 重新组装。于是同一个进程里
// `apply` 跑两遍，第二次的注册面（这里是 Typert Remote 的「构造即注册」）撞「同名已注册」
// 而抛，那条 fiber 落 failed —— 用户在插件页看到「启动失败」。抢这把锁把第二遍挡在
// 注册面之外；锁随在册那一份的 fiber 卸载自动释放，所以后续装配仍能抢到。

const PLUGIN_NAME = "session-rescue";
/**
 * 单实例锁的服务名。取包名形态而**不带随机后缀**：名字必须每一份实例都算出同一个串才可能
 * 互斥，随机后缀等于谁都能抢到。判据与边界见 shared 的 lib/instance-lock 头注释。
 */
const INSTANCE_LOCK_KEY = "@jayyuen66/dsh-session-rescue/instance";
/** 官方 llm-pi-ai 的 settings namespace（mutate 目标；与 pi-ai src/index.ts NS 一致）。 */
const PI_AI_NS = "llm-pi-ai";

/** goal-round-driver 开轮时的 source.kind（packages/goal/goal-round-driver：
 *  `source: { kind: 'goal', goalId, revision, round }`）。该类回合的让路/接管判据在
 *  **触发侧**读 driver 自己的停机位（见 `goalTakeoverVerdict`），不在排期侧一律让路。 */
const GOAL_SOURCE_KIND = "goal";

/** `GoalView.phase` 里唯一可能被自动续跑的那一值（官方四值 union 的判据位）。 */
const GOAL_PHASE_ACTIVE = "active";

/** `GoalView.activation` 里唯一表示「driver 还在 driving」的那一值：进程本地、从不持久化。 */
const GOAL_ACTIVATION_ARMED = "armed";

/** 官方 `GoalView.activation` 的另一位：只有明确读出这一位才算证明它停了。 */
const GOAL_ACTIVATION_DISARMED = "disarmed";

/** 官方 Schedule 开轮时的 source.kind（packages/schedule/schedule/src/runtime.ts：
 *  `createUserMessage({ …, source: { kind: 'schedule' } })` 后 `agent.followup`）。
 *  0.2.1-alpha.1 起 `@deepseek-ai/dsh-schedule` 进入 base bundle 的默认 Web profile，
 *  属于「外部机制开的回合」：本插件三类注入都在排期侧让路，否则提醒回合会被
 *  「未闭合待办」判据读成一次失败收尾，再补一条本没人要的救援消息。goal 轮次不同——
 *  它有一条「停机后接管」的活路径，判据在触发侧，见 GOAL_SOURCE_KIND。 */
const SCHEDULE_SOURCE_KIND = "schedule";

/** 官方 `session-auto-resume` 续跑时写的 source.kind（packages/experimental/session-auto-resume
 *  的 `followup(..., { source: { kind: 'session-auto-resume' } })`）。它与 schedule 同属
 *  「外部机制开的回合」：该回合失败后的续跑归驱动方，本插件再注一条就是双开抢同一个回合。
 *  官方包实验性、默认关闭，因此这条常量只在真正双开时生效，不影响默认装配。 */
const AUTO_RESUME_SOURCE_KIND = "session-auto-resume";

/** 外部回合驱动者的展示名与归属包：日志文案与让路分支共用一份，避免每处各写一张表。 */
interface ExternalTurnDriver {
  readonly label: string;
  readonly owner: string;
}

const EXTERNAL_TURN_DRIVERS: ReadonlyMap<string, ExternalTurnDriver> = new Map([
  [SCHEDULE_SOURCE_KIND, { label: "schedule", owner: "dsh-schedule" }],
  [AUTO_RESUME_SOURCE_KIND, { label: "auto-resume", owner: "dsh-session-auto-resume" }],
]);

/** 本插件注入消息的 producer-owned source.kind。0.1.7 的 V4 准入拒收旧的
 *  `{ kind: 'plugin', plugin }` 包装（session-format-v3-to-v4 message-sources.ts
 *  对每个持久消息位抛 "format v4 message requires a producer-owned source kind"），
 *  迁移表把未知插件名统一加 `plugin:` 前缀，故历史行读回也是这个串：发出同一
 *  串，历史与新行才是同一个身份（下方 openerKindOf 读回的也是它）。 */
const RESCUE_SOURCE_KIND = "plugin:session-rescue";

/** 本包是那两条注入消息的 **producer**，按官方政策在自己的模块里声明自己的 source.kind：
 *  `@deepseek-ai/dsh-llm` 的 `MessageSourceMap` 注释明写 "each producer declares its own
 *  `kind` in its own module; there is no shared catch-all `plugin` kind"（安装态
 *  lib/types/message.d.ts），宿主自带插件正是这个写法（dsh-agent 的
 *  lib/types/model-selection.d.ts 往同一张表里挂 `'model-selection'`）。
 *  `Agent["followup"](message: UserMessage)` 的入参形状（`UserMessage` 继承
 *  `MessageBase.source: MessageSource`，而 `MessageSource` 就是这张表的价值联合）
 *  因此**由本声明给出**，两个注入点不再靠本地 `followup: (message: unknown) => void` 假装它不存在。 */
declare module "@deepseek-ai/dsh-llm" {
  interface MessageSourceMap {
    // interface 的键位必须是字面量，故用下方那条编译期等式把它与 RESCUE_SOURCE_KIND 钉死
    // （wukil-plugins/lib/tools-rules.ts 同款护栏：键串与常量各写一遍迟早漂）。
    "plugin:session-rescue": {
      readonly kind: typeof RESCUE_SOURCE_KIND;
    };
  }
}

/** 编译期契约：增强里写死的键必须始终等于 RESCUE_SOURCE_KIND（漂了就编译不过）。 */
export const RESCUE_SOURCE_KIND_KEY: "plugin:session-rescue" = RESCUE_SOURCE_KIND;

/** kind → 注入文案的单一映射：调度路径与断连重发路径共用，避免两处 ternary 漂移
 *  （重连补发若漏一种 kind，会拿错文案发出）。
 *  入参写成 `string` 而非 `RescueKind`：闭合集之外的 kind 在运行时**确实到得了**
 *  ——`PendingRecord.kind` 承认跨版本脏快照里的空串（lib/resume-scheduler.ts），
 *  suspended 台账又按原样把 kind 交回这里。那道「抛错」闸门因此必须留在运行时，
 *  而类型声明要给它一条走得到的路（写死 `RescueKind` 会让最后一分支被判定为永远成立、
 *  抛错成为不可达死代码，而那行为 test/text-for-kind.test.ts 的用例所钉）。
 *  调用方照常交 `RescueKind`（`string` 的可赋值子集），窄化只在 host 这边放宽。
 *  来自 wire 的不可信 kind 由 client 侧 `parsePending` + `PENDING_COPY`（Map，
 *  原型键无从命中）处理——那里才是外部输入。
 *  闭合集之外的 kind 一律**抛错**，绝不会静默回退到任何一份 approved 文案
 *  （错文案比不发危害更大，而调用方已无 null 分支可走）。
 *  文案表由调用点经 `runtime.localeMessages()` 取（语言随官方 locale 偏好走、读一次即缓存），
 *  本函数只做 kind → 键的映射，不再持有字符串常量。 */
export function textForKind(kind: string, messages: SessionRescueMessages): string {
  if (kind === "resume") {
    return messages.resumeText;
  }
  if (kind === "continue") {
    return messages.continueText;
  }
  if (kind === "unfinished") {
    return messages.unfinishedText;
  }
  throw new Error(`[session-rescue] unknown rescue kind: ${kind}`);
}

/** 取本包 host 文案表：语言与官方 dsh-client-locale 的偏好同源（该包在 settings 的
 *  `locale` 命名空间里持久化 `preference`）。跨命名空间读只有 `describe()`
 *  一条路（`settings.get(ns)` 随隐式注册一起退场）：挑出 `ns === 'locale'` 那一条的
 *  `value`。该条目未投影（宿主没装 client-locale，或它的 Config 一个 `.volatile()` 都没有）
 *  → `find` 取不到 → undefined → 中文默认；用户在「设置 → 常规」改语言后，下一次注入即
 *  新文案（不重启、不再开一个本包自己的 locale 设置项）。 */
/** 已取到的 locale 偏好值 → 文案表。`hostMessages`（纯函数，测试直接 import）与 apply
 *  侧那条带缓存的取用入口共用这一条，故两边的语言规则逐字同源。
 * @param described describe() 里 locale 那条的 value；undefined = 条目缺席（中文默认）。
 * @returns 对应语言的消息表。
 */
function messagesForPreference(described: unknown): SessionRescueMessages {
  return messagesFor(MESSAGES, resolveLocalePreference(described));
}

export function hostMessages(svc: HostCtx): SessionRescueMessages {
  return messagesForPreference(
    svc.settings.describe().find((row) => row.ns === LOCALE_SETTINGS_NAMESPACE)?.value,
  );
}

// 链式例外：续跑消息开出的回合再次瞬时失败时，不再被冷却闸门静默吞掉
// （resumeDelayMs+失败耗时 恒小于 resumeCooldownMs，冷却会系统性断链）。
// 改为允许重调度，但延迟取 max(resumeDelayMs, chainResumeDelayMs) 跨出
// 限流窗口。chainResumeDelayMs 上限保护：schema max 300s。
const CHAIN_RESUME_DELAY_MS_DEFAULT = 60_000;

/** 请求级 429 重试的常量：次数上限与退避阶梯。原在 apply 闭包内，
 *  拆 helper 时提升为模块常量——handleRequestError 是模块级受控函数，用到它们。 */
const REQUEST_RETRY_MAX = 5;
const REQUEST_RETRY_BACKOFF_MS: readonly number[] = [2000, 5000, 10_000, 20_000, 30_000];
/** 本插件愿意代等的上限（= 阶梯封顶）。提供方 Retry-After 超过它就不等，
 *  请求按终态收束（官方 llm-retry 的策略 maxDelayMs 可达 60s+，它接手时轮不到这里）。 */
const REQUEST_RETRY_BACKOFF_CAP_MS = 30_000;

// 连接感知挂起快照的安全上限：防极端场景下数组无界增长。
const MAX_SUSPENDED = 64;

/** 每会话关闭位的台账上限（`disabledSessions`）：与调度器 MAX_SESSIONS 同一个量级。 */
const MAX_DISABLED_SESSIONS = 200;

/** 「已发生瞬时失败、尚待成功信号兑成 pass」台账的上限：长跑会话不得无界增长，
 *  超上限裁剪最旧一条（与 MAX_SUSPENDED 同策）。 */
const MAX_TRANSIENT_PASS_PENDING = 64;

// ── 结构类型（宿主交互的类型：成员形状一律取官方声明，只把「在位与否」按运行时数据收）──

/**
 * 会话事件流的本插件读取接口：**官方 `Session` 的成员投影**
 * （@deepseek-ai/dsh-session 安装态 `lib/types/index.d.ts`：`get id(): SessionId`、
 * `readonly header: SessionHeader`、
 * `snapshotEvents(fromSeq?: SessionLogOffset, toSeqExclusive?: SessionLogOffset): readonly SessionEvent[]`）。
 * 三个成员的形状一位都不再本地复述——官方换形状就编译不过。
 *
 * `Session` 是**名义类**（`private log` 等私有字段让它按名义比较），所以只 `Pick` 成员、
 * 绝不取整类：整类当作类型会把任何非宿主 `new` 的对象在编译期拒掉，而本包读它只要这三个成员
 * （quality-gate/host.ts 同形）。
 *
 * - `id` 保持**必选**（与官方一致）：本插件把调度器、每会话开关、请求级重试计数、
 *   pass 台账、`agents.get()` 反查全部键在这枚 id 上，缺席时没有任何合法降级可走；
 *   写成可缺失会在五处读取上各凭空长出一条宿主永不可能交付的兜底分支，而本包的
 *   100% 的分支覆盖阈值正好不收这种测不到的分支。
 *   类型品牌是**单向**的：`SessionId` 读出来当 string 用（Map/Set 键、日志插值）不受影响。
 * - `header` / `snapshotEvents` 官方都是必选成员（同文件还写明宿主自己
 *   new 的 Session 一定合成一份最小 header 故 `header` 恒在位），但这里收的是**跨进程
 *   边界送来的宿主对象**，在位与否只能运行时判（`hasEventReader` 的 typeof 守卫、
 *   `agent.session.header?.cwd`）。官方类型描述宿主**承诺**什么，守卫负责宿主**交付**什么。
 *   `SessionHeader.cwd` 官方即 `readonly cwd?: string`（types.d.ts），读法不变。
 *
 * `snapshotEvents` 的返回就此绑成官方 `readonly SessionEvent[]`（那枚 `@deprecated`
 * "new calls are prohibited" 也一并进来，见 readEvents 里带理由的 lint 豁免）。
 * 它现在只服务**回退扫描**（主路径是 lib/turn-facts.ts 的投影读）；`readEvents` 的返回
 * 注解绑同一官方联合（观察 cut 就是这份类型），下游读取器仍按 `unknown` 逐字段守卫
 * （lib/turn-facts.ts 的 `typeOf` / `numIn` / `sourceKindOf`）：日志条目跨版本缺字段是
 * 真事，判据不能因为"类型说必存在"就省掉守卫。
 */
export type SessionEventsLike = Pick<Session, "id"> &
  Partial<Pick<Session, "header" | "snapshotEvents">>;

/**
 * agent/error 与 agent/status 载荷里本插件要用的 agent 面：**官方 `Agent` 的成员投影**
 * （@deepseek-ai/dsh-agent 安装态 `lib/types/types.d.ts` 的 `readonly id: SessionId`，
 * 加上 `lib/types/runtime-types.d.ts` 以 `declare module './types.ts'` 官方增强挂上的成员：
 * `options: AgentOptions`、`session: Session`、`inbox: Inbox`、
 * `status: AgentStatus`、`followup(message: UserMessage): void`）。
 * 字段类型全部由 `Pick` / 索引访问取，本文件不复述任何形状：
 * - `id` 就此是带官方类型品牌的 `SessionId`，`followup` 就此是官方的
 *   `(message: UserMessage) => void`——本地重述写成 `(message: unknown) => void`，等于让
 *   注入载荷的形状由本包自说自话（真正的形状见下方 MessageSourceMap 的 producer 声明）。
 * - `status` 就此是官方 `AgentStatus = 'idle' | 'running'`（runtime-types.d.ts，
 *   先例：quality-gate/host.ts 同款绑定），`agent.status !== "idle"` 那两道判定照旧
 *   成立（闭合集上的比较不会因为换成官方联合而变宽或变窄）。
 * - `options` / `status` / `inbox` 按可缺失收（宿主载荷），`inbox` 取官方 `Inbox` 的两个
 *   只读队列与停止重问用到的 prepend/remove 两位（见 RescueInbox）；自动接续从不改待办。
 * - `session` 用本包的 Partial 投影而不是官方 `Session` 整类（名义类，见上）。
 */
export interface RescueAgent extends Pick<Agent, "id" | "followup" | "steer" | "cancel"> {
  options?: Agent["options"] | null;
  /** 模型选择的实际类型。旧宿主运行时没有这一位（读成 `undefined`），故按可选收。 */
  model?: Agent["model"] | null;
  status?: Agent["status"];
  inbox?: RescueInbox | null;
  session: SessionEventsLike;
}

// ── 对象/字段防御 helper（shared/lib/tool-events / src/client-entry 同款看来）
//    原则：对 JSON/unknown 一律守卫投影，避开 `as SomeInterface` 的 unsafe 断言
//    与 Record 的点访问。动态键读取（fieldOf）同时满足 tsconfig 的
//    noPropertyAccessFromIndexSignature 与 oxlint 的 dot-notation。

/** 值的安全字符串化：原始值直接转，object/null/undefined/function/symbol 出空串
 *  （避免对未知形状值输出无意义的 [object Object]，满足 no-base-to-string）。 */
function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  // 逐分支直接 typeof 收窄原始标量后字符串化（object/function/symbol/… 出空串）。
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "bigint") {
    return String(value);
  }
  return "";
}

/** 错误信息安全提取：失败对象带 message 原样返回，否则回退到自身原始值串。 */
function errorText(error: unknown): string {
  const messageOf = fieldOf(error, "message");
  if (typeof messageOf === "string") {
    return messageOf;
  }
  return stringifyValue(error);
}

/** 失败最多往下剥几层：真宿主只包一层（AggregateError 的 cause 才是原失败），
 *  留一层余量给「适配器再包一次」的漂移；再深就是环引用，宁可不认。 */
const FAILURE_UNWRAP_DEPTH = 3;

/**
 * 从 `agent/error` 的 `error` 位取出可分类的那份 failure。
 *
 * 为什么要剥壳而不只看 `error.failure`：agent-loop 在「步骤失败且待写工具结果也落不了盘」
 * 时把原失败裹进 `AggregateError` 再抛（packages/core/agent-loop/src/agent.ts
 * 两处都是 `new AggregateError([error, other], …, { cause: error })`），此时
 * `.failure` 只在 **cause** 上。只读 `error.failure` 的话，一次货真价实的 429
 * 会被当成「没有 failure 面可分类」而一律判永久 → 该续跑的回合永不续跑。
 */
function failureFaceOf(
  error: unknown,
  depth = FAILURE_UNWRAP_DEPTH,
): Record<string, unknown> | null {
  if (depth <= 0) {
    return null;
  }
  const direct = fieldOf(error, "failure");
  if (isRecord(direct)) {
    return direct;
  }
  // AggregateError 的 `.errors`：官方在那里把原失败放在第 0 位。
  // cause 先于 errors：官方两处包壳都把**原失败**同时放进 `errors[0]` 与
  // `{ cause: error }`（agent.ts 同两处），而 `errors` 里还躺着第二条（写到磁盘/结算
  // 失败）。按 cause 取才回答「这次模型调用为什么失败」；先扫 errors 有把附带错误
  // 当分类依据的风险。
  const viaCause = failureFaceOf(fieldOf(error, "cause"), depth - 1);
  if (viaCause !== null) {
    return viaCause;
  }
  const members = fieldOf(error, "errors");
  if (Array.isArray(members)) {
    for (const member of members) {
      const found = failureFaceOf(member, depth - 1);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}

/**
 * `agent/error` 载荷＝官方 cordis `Events`（@deepseek-ai/cordis 安装态
 * `lib/types/events.d.ts`，由 `lib/types/index.d.ts` 原样 re-export）里 `agent/error`
 * 条目的 payload（@deepseek-ai/dsh-agent 安装态 `lib/types/runtime-types.d.ts` 以
 * `declare module '@deepseek-ai/cordis'` 官方增强登记，`@mode emit`），官方形状
 * `{ agent: Agent; turn: number; step: number; error: unknown }`——四位全必填。
 * 本包只把 `agent` 换成本包的 `RescueAgent` Pick 投影（官方 `Agent["session"]` 是名义的
 * `Session` **整类**，跨边界的替身永远满足不了它），并整体 `Partial` 化：官方类型说的是
 * 宿主**承诺**什么，事件载荷是跨进程边界送来的，在位与否仍由运行时守卫逐项判
 * （`if (!agent) return`、`typeof payload.turn === "number"`）。字段一位都不复述。
 *
 * ⚠ 官方的 `error` 就是 `unknown`（同文件，注释 "the failure, verbatim"）：抛出的可能是
 * `LlmError`（自带 `.failure`）也**可能**是任何普通 Error（无 `.failure`）。本地重述把这一位
 * 写成 `{ failure?: FailureLike } | null`，是**替宿主虚构了一个形状**——它既没描述
 * 普通 Error 那一支，又凭空少了官方在场的 `step`。现在按官方收 `unknown`，读 `.failure`
 * 一律走本文件既有的守卫投影（见 handleAgentError 的 `fieldOf` + `isRecord`）。
 */
export type AgentErrorPayload = Partial<Omit<Parameters<Events["agent/error"]>[0], "agent">> & {
  agent?: RescueAgent | null;
};

/** `agent/status` 载荷＝官方 `Events` 的 `agent/status` 条目
 *  （runtime-types.d.ts，`@mode emit`）：`{ agent: Agent; status: AgentStatus }`。
 *  `status` 就此是官方 `AgentStatus = 'idle' | 'running'`（同文件），本地重述的 `string` 比官方
 *  宽（写得出宿主永远不会发的第三种状态并让它进比较分支）；`agent` 换成本包投影的理由
 *  同上，`Partial` 的理由是载荷跨进程边界（host-contract 有用例喂 null 与空对象）。 */
export type AgentStatusPayload = Partial<Omit<Parameters<Events["agent/status"]>[0], "agent">> & {
  agent?: RescueAgent | null;
};

/** `agent/request-error` 载荷＝官方 `Events` 的 `agent/request-error` 条目
 *  （runtime-types.d.ts，`@mode waterfall`）：
 *  `{ agent: Agent; turn: number; step: number; provider: string; failure: LlmFailure;
 *     retryPolicy: ResolvedRetryPolicy | undefined; signal: AbortSignal }`，除 `retryPolicy`
 *  自己就是 `| undefined` 外全必选。除 `agent`/`failure` 两位按本插件的运行时读取接口放宽
 *  （见下）外，字段类型（`code`/`message` 必填、`status`/`providerRetryAfterMs` 可选，
 *  dsh-llm lib/types/types.d.ts）全部由官方给出；可选化只发生在
 *  「整位可缺失」这一层（Partial），运行时仍逐项守卫。 */
export type RequestErrorPayload = Partial<
  Omit<Parameters<Events["agent/request-error"]>[0], "agent" | "failure">
> & {
  agent?: RescueAgent | null;
  /** `failure` 按 `LlmFailureLike`（= Partial<LlmFailure>）+ null 读：官方给的是必填的
   *  `LlmFailure`，但这一位来自进程外的 LLM 适配器（缺 code/message 的坏形状、以及整位
   *  null 都实测到得了，守卫的写法见 lib/failure-classify.ts 的逐项投影），所以类型声明必须
   *  给 handleRequestError 里那些 `?? ""` / `?? 0` 一条 reachable 的路。 */
  failure?: LlmFailureLike | null;
};

/** agent/request-error 返回值：{ kind:'retry' } 触发重发；undefined 终结。 */
export type RequestErrorAction = { kind: "retry" } | undefined;

/** waterfall 的终态结论（无人重发）。显式常量而非字面 `return undefined`：consistent-return
 *  把字面 undefined 当 valueless return，与带值出口混用会被判不一致。 */
const REQUEST_TERMINAL: RequestErrorAction = undefined;

/**
 * `agent/turn-stopping` 载荷＝官方 `Events` 的该条目（@deepseek-ai/dsh-agent 安装态
 * `lib/types/runtime-types.d.ts`，`@mode serial`）：`{ agent: Agent; turn: number;
 * signal: AbortSignal }`。监听者没有决策返回值——异议通过副作用 `agent.steer(...)`
 * 表达，宿主在监听返回后重读 inbox 决定是否继续步进。本包只把 `agent` 换成
 * RescueAgent 投影并整体 Partial 化（跨进程载荷逐项守卫，同 agent/error 的纪律）。
 */
export interface TurnStoppingPayload {
  agent?: RescueAgent | null;
  turn?: unknown;
  signal?: { aborted?: boolean } | null;
}

/**
 * agent **下一步**要走哪条线：新版按 `model.current()`（含会话里已记录的待切换选择），
 * 旧版没有这一位，回落到初始化时的 `options.provider`。
 *
 * `current()` 交回 undefined 是「这次会话还没记录过选择」，不是「读失败」——官方
 * `AgentModel` 的文档写明 options 就是「直到记录下选择或请求为止的活线回落」。
 *
 * ⚠ 只用于**排期准入**这一类「接下来要动哪条线」的判断。失败归因（这次请求实际走了什么）
 * 不能读它：`current()` 可能已含下一步的待切换选择。
 */
function currentProviderOf(agent: RescueAgent): string | undefined {
  const selected = agent.model?.current()?.provider;
  if (typeof selected === "string") {
    return selected;
  }
  const fallback = agent.options?.provider;
  return typeof fallback === "string" ? fallback : undefined;
}

/**
 * agents 服务的本插件读取接口 = 官方 `AgentRegistry`（installed
 * @deepseek-ai/dsh-agent/lib/types/index.d.ts）的成员投影：
 * - `get(id: SessionId): Agent | undefined`：两版都有，入参就此是带官方类型品牌的
 *   `SessionId`（经 `Parameters<AgentRegistry["get"]>[0]` 索引，不重述）；
 * - `list(): Agent[]`：两版都有，存活代理全集；
 * - `roots()`：**只有 rc.1 有**（rc.1「All live top-level agents」）。rc.2 删除了它
 *   （所有权改由 cordis fiber 承载，注册表条目不再记录 owner），顶层/子代理改由持久会话头
 *   的 `origin` 判定（见 isRootAgent）。故这里按可缺失收，供两版宿主共用。
 * 返回值域换成 {@link RescueAgent} 投影而不是官方整枚 `Agent`：本包只读 id/followup/status/
 * inbox/session 五位，且官方 `Agent.session` 是 dsh-session 的 `Session` **类**（private 字段
 * → 名义比较），替身会话满足不了整类，渗进本包会让那几条运行时守卫在编译器眼里变成死代码
 * （规则与 danger-guard/host.ts 的 `GuardExecution` 一致：借键名、换值域）。
 * 两个读口返回按 `readonly` 收：本包只遍历不改写。
 */
export interface RescueAgents {
  /** rc.1 的顶层代理读口；rc.2 已移除（读 `typeof` 分流，见 isRootAgent）。 */
  roots?: (() => readonly RescueAgent[]) | undefined;
  /** 两版宿主都有的存活代理全集；rc.2 判顶层时与 `session.header.origin` 合用。 */
  list?: (() => readonly RescueAgent[]) | undefined;
  get: (id: Parameters<AgentRegistry["get"]>[0]) => RescueAgent | undefined;
}

/** 宿主 sessionQuery 服务的最小读取面（官方 @deepseek-ai/dsh-session-query）：
 *  observeSession 异步交回一份不可变事件 cut（Disposable）。本包只读 events 一位，
 *  用完即 dispose；projectionMode:"none" 不算投影（本包回退路径只要原始事件流）。
 *  events 元素绑官方 `SessionEvent` 联合（readEvents 的返回随之绑定），下游读取器
 *  仍按 unknown 逐字段守卫——类型说宿主承诺什么，守卫负责宿主交付什么。 */
interface SessionObservationLike {
  readonly events: readonly SessionEvent[];
  [Symbol.dispose]: () => void;
}
interface SessionQueryLike {
  observeSession: (
    sessionId: string,
    options?: { projectionMode?: "all" | "none" },
  ) => Promise<SessionObservationLike>;
}

/** 插件用到的宿主 ctx 面：注入的服务（timer/settings）+ 无 inject 语义的服务读
 *  （get）+ cordis 的生命周期类型（effect/inject/on）+ 本插件 fiber。契约来源：
 *  - `inject: ['timer','settings']` 保证两服务在位（模块底部 default 导出）；
 *  - `ctx.get` 是 cordis reflect.ts 的存储读（"without the inject
 *    requirement"），未提供时返回 undefined，故一律按可缺席处理；
 *  - `Context.on` 的 `keyof Events` 泛型不含 dsh 自定义事件，这里点名本插件
 *    用到的四个事件（运行期由 cordis 事件总线保证）。
 *  apply 用 isHostCtx 把 Context 收窄到本类型（不写 `as unknown as` 断言，
 *  也不靠 lint 忽略注释：见 lesson-loop/ocr-review 同款守卫写法）。 */
export interface HostCtx {
  timer: { timeout: (fn: () => void | Promise<void>, ms: number) => TimerDisposer };
  /** 0.1.7 的 settings 服务对本包只剩三件事（`register`/`get`/`installSection` 均已
   *  被宿主移除，命名空间改为按 profile 条目 id 隐式注册，见下方 `Config`）：
   *  - `describe()`：跨命名空间读的**唯一**入口（locale 偏好、llm-pi-ai providers
   *    与 alpha.3 的 provider row）；
   *  - `mutate(ns, ops)`：路径级写入，ns 是**被写条目**的 profile 条目 id。本包写两类
   *    位置：官方 `llm-pi-ai` 的 `providers.<p>.retryPolicy`（该 schema 标了
   *    `.volatile()`），以及 provider row 的根 `retryPolicy`（`settingsPath: []`）；
   *  - `configure(presentation, owner)`：页面策略（本包自带卡片 → 不走自动生成），
   *    只在 `ctx.inject(['settings'])` 的子上下文上调用。
   *  宿主服务直接取官方 `SettingsForms`（dsh-settings 已把 `settings` 增强进 cordis
   *  Context），不再本地投影 describe/mutate/configure 的签名。 */
  settings: SettingsForms;
  get: ((name: "agents") => RescueAgents | undefined) &
    ((name: "lessonLoop") => LessonLoopReporter | undefined) &
    ((name: "goals") => RescueGoalService | undefined) &
    ((name: "sessionQuery") => SessionQueryLike | undefined) &
    /** 泛型兜底：cordis 的 `get(name: string)` 对任何未声明的名字同样返回 undefined
     *  （installed reflect.d.ts 的兜底重载）。前四条给本包真正用到的服务名收窄类型，
     *  这一条让「读一个不进契约的名字」也能照实读——单实例锁那一位就是这种情况。 */
    ((name: string) => unknown);
  /** cordis 的注册口（单实例锁要用；`Context["reflect"]` 的 `provide` 那一位）。
   *  可选：本包其余部分从不碰它，缺了就是「能力缺席」，锁按放行处理（见 shared 的
   *  lib/instance-lock 头注释）。取值时**直接交对象本身**，不要包一层 `{ provide }`：
   *  包出来的箭头恒是函数，会让「没有注册口」伪装成「有注册口但 provide 抛错」。 */
  reflect?:
    | { readonly provide?: ((name: string, value?: unknown) => unknown) | undefined }
    | undefined;
  /** 本插件 fiber：`settings.configure` 的 owner 必须显式传它（缺省是 settings
   *  服务自己的 fiber，传错等于给别人的页面定策略）。类型取官方 cordis `Fiber`。 */
  fiber: Fiber;
  effect: (factory: () => () => void, label?: string) => unknown;
  /** 注入子上下文：本包用它挂页面策略与回合事实投影单元，故回调类型按用到的三个
   *  成员投影。`sessionProjections` 在这里是**必选**：cordis 只在依赖到位时才激活回调，
   *  缺席的那条路径上本回调根本不运行（不需要再造一次 undefined 分支）。 */
  inject: (
    deps: readonly string[],
    activate: (child: {
      effect: HostCtx["effect"];
      settings: HostCtx["settings"];
      sessionProjections: ProjectionsRegistry;
    }) => void,
  ) => unknown;
  on: ((
    event: "agent/error",
    listener: (payload: AgentErrorPayload) => void | Promise<void>,
  ) => unknown) &
    ((
      event: "agent/status",
      listener: (payload: AgentStatusPayload) => void | Promise<void>,
    ) => unknown) &
    ((
      event: "agent/request-error",
      listener: (
        payload: RequestErrorPayload,
        next: () => Promise<RequestErrorAction>,
      ) => Promise<RequestErrorAction>,
    ) => unknown) &
    ((
      event: "agent/turn-stopping",
      listener: (payload: TurnStoppingPayload) => void | Promise<void>,
    ) => unknown) &
    ((
      event: "agent/disposed",
      listener: (payload: { agent?: { session?: { id?: unknown } } }) => void,
    ) => unknown) &
    ((event: "settings/document-updated", listener: (ns: unknown) => void) => unknown);
}

/** 宿主 ctx 是否满足本插件契约：点名 HostCtx 上每个要被调用的方法。只查
 *  「有没有对象」等于没查——缺方法要在这里就急停，而不是跑一半再炸。
 *
 *  ⚠ 不能再探 `settings.register`/`settings.get`：0.1.7 已把它们连同 `installSection`
 *  一起移除（命名空间改由 profile 条目 id 隐式注册），拿它们当硬前置会让**每一条真
 *  宿主**都判成「宿主服务不齐」——本包设置界面就会静默失效、三类注入全部停摆。
 *  settings 上探的是本包**直接在宿主 ctx 上调**的两个方法：`describe`（locale 偏好 +
 *  llm-pi-ai providers）与 `mutate`（retry-policy 写到磁盘）。`configure` 不探：它只在
 *  `inject(['settings'])` 的子上下文上被调，探测宿主等于断言一条没有测试撑着的能力。 */
function isHostCtx(value: unknown): value is HostCtx {
  if (!isRecord(value)) {
    return false;
  }
  return (
    hasMethods(value, ["get", "effect", "inject", "on"]) &&
    isRecord(fieldOf(value, "fiber")) &&
    hasMethods(fieldOf(value, "timer"), ["timeout"]) &&
    hasMethods(fieldOf(value, "settings"), ["describe", "mutate"])
  );
}

/**
 * lesson-loop 总线最小类型（自进化闭环）：可选读——总线缺失只丢报告；
 * report 自身容错，续跑主流程绝不因总线故障失败。全量 detail，不截断。
 * `pass` 声明为可选成员：总线按版本可能只有 report（契约见 lesson-loop/host.ts
 *  的 bus.pass），缺失即整条度量增强降级为无操作。
 *
 * 返回值按 unknown 收而不是 void：本插件确实**不据返回值判定**（既不据此重发，
 *  也不据此改行为），但形状要如实——lesson-loop 落库已异步（report 返回 Promise）。
 *  而 `(input) => void` 的函数类型**恰好允许调用方丢弃返回的 Promise**：TS 不报
 *  "游离 Promise"，no-floating-promises 也看不到，失败于是被静默吞掉并留下一枚未处理
 *  拒绝，正是这次修的真正的原因。unknown 既保留真实形状（调用一律经 settleLessonCall统一处理），
 *  也不被跨版本返回形状绑住。
 */
export interface LessonLoopReporter {
  report: (input: {
    source: "session-rescue";
    category: string;
    cwd?: unknown;
    sessionId?: unknown;
    turn?: number;
    signature: string;
    detail: string;
    evidence?: Record<string, unknown>;
  }) => unknown;
  pass?: (input: {
    category: string;
    cwd?: unknown;
    sessionId?: string;
    signature: string;
  }) => unknown;
}

// ── 会话事件读口 ───────────────────────────────────────────────────────────

/** 读会话事件流的统一入口（回退路径）：经宿主 sessionQuery.observeSession 异步取一份
 *  不可变事件 cut，读完即 dispose。sessionQuery 缺席 / session.id 非字符串 / 读取抛错
 *  → 空数组（触发前校验宁可误 veto 也不误发，判定失败优于崩溃）。
 *  主路径是 lib/turn-facts.ts 的同步投影读；本异步读只在投影缺席/窗口淘汰/终态对不上时走。
 *  调用方把本读法**前置**到同步 veto+fire 块之前（方案A）：await 落在 veto 之前，
 *  veto+fire 仍在同一同步块，原子不变量不破；veto 内同步重判 agent.status 兜住 await 间隙的新回合。 */
async function readEvents(
  runtime: ApplyRuntime,
  session: SessionEventsLike | undefined,
): Promise<readonly SessionEvent[]> {
  const sessionQuery = runtime.svc.get("sessionQuery");
  const sessionId = fieldOf(session, "id");
  if (sessionQuery === undefined || typeof sessionId !== "string") {
    return [];
  }
  try {
    const observation = await sessionQuery.observeSession(sessionId, { projectionMode: "none" });
    try {
      return observation.events;
    } finally {
      observation[Symbol.dispose]();
    }
  } catch {
    return [];
  }
}

/** 投影注册表的读取接口定义在 lib/projection-reader.ts（双协议分流同在那个文件）。 */
export type { ProjectionsRegistry } from "./lib/projection-reader.ts";

/** 投影态读口（`runtime.facts` 的装箱形状）：注册表在位时由 inject 回调装上。 */
type FactsReader = (session: SessionEventsLike) => unknown;

/**
 * 三处判定的统一投影读：注册表缺席/迟到、key 未落地、或回填形状不符 ⇒ undefined
 * ⇒ 调用方回退扫描。`apply()` 只在注册表到位时才装读口，故这里不再判第二次在位。
 *
 * 「没落地」与「被 schema 拒」不是一件事：后者说明读口在位但交回的东西不合形状
 * （持久缓存坏值、宿主漂移），三类判定会长期停在回退扫描上。以前两侧都只交回同一个
 * undefined，生产里无从分辨降级由谁造成，所以现在把判错原因报到 stderr——每个会话
 * 只报一次（降级是持续状态，不该每次判定都刷屏），并随 agent/disposed 释放。
 */
function factsOf(runtime: ApplyRuntime, session: SessionEventsLike): RescueFacts | undefined {
  const read: FactsReader | undefined = runtime.facts.value;
  const parsed = read === undefined ? FACTS_ABSENT : asFacts(read(session));
  if (parsed.status === "rejected" && !runtime.factsRejections.has(session.id)) {
    runtime.factsRejections.add(session.id);
    console.error(
      `[session-rescue] ${session.id}: rescue facts rejected by schema (${parsed.reason}) — falling back to event scans`,
    );
  }
  return parsed.status === "facts" ? parsed.facts : undefined;
}

/**
 * 最后回合的复盘（agent/status→idle 的三项判定之源）：投影可用则 O(1) 读，
 * 否则回退全量扫描（与迁移前同一入口、同一判据）。
 */
async function reviewOf(
  runtime: ApplyRuntime,
  agent: RescueAgent,
  state: RescueFacts | undefined = factsOf(runtime, agent.session),
): Promise<TurnReview> {
  const projected = state === undefined ? undefined : reviewFromFacts(state);
  if (projected !== undefined) {
    return projected;
  }
  return reviewLastTurn(await readEvents(runtime, agent.session));
}

/**
 * 该回合 opener 的 `source.kind`（Schedule 让路 / goal 触发侧判定 / 链式失败三项共用的
 * 依据）：投影在位且该回合在窗口内 ⇒ 增量折叠（`rescueFactsProjection.apply`）的当前态（O(1) 读）；否则回退全量扫描
 * （注册表缺席/迟到、opener 被窗口淘汰）。两条读法在同一串事件上逐项同解，判据见
 * lib/turn-facts.ts 文件头与 test/turn-facts.test.ts。读回的是会话事件流里的持久 source，
 * 与注入点发出的是同一个 producer-owned kind（官方没有 `{ kind: 'plugin', plugin }` 可比）。
 * `preRead` 给调用方复用已到手的那份投影态：`asFacts` 每次都要过一遍 schema 校验，
 * 同一次判定里读两遍等于白解析一遍（preFireCheck 的 newer-turn 与 goal 判据同源）。
 */
async function openerKindOf(
  runtime: ApplyRuntime,
  agent: RescueAgent,
  turn: number,
  preRead: RescueFacts | undefined = factsOf(runtime, agent.session),
): Promise<string | null> {
  const state = preRead;
  const kind = state === undefined ? undefined : turnOpenerKind(state, turn);
  if (kind !== undefined) {
    return kind;
  }
  return scanOpenerKind(await readEvents(runtime, agent.session), turn);
}

/** 待处理队列的**防御读型**：`Inbox` 的两个只读待办队列（@deepseek-ai/dsh-agent 安装态
 *  lib/types/runtime-types.d.ts，`nextTurn` / `nextStep` 官方都是
 *  **必填**的 `readonly UserMessage[]`）。元素/数组形状仍钉回官方声明（`Inbox["nextTurn"]`），
 *  只在「这一位是否缺失」上按运行时放宽：这里跨的是宿主进程边界，Inbox 自早期宿主
 *  才统一成类型接口，旧宿主与夹具交回的对象可以缺任一位——守卫 `?.length ?? 0` 的
 *  运行时意义不因官方必选而消失（见 inboxHasPending）。自动接续只读前两位；停止重问
 *  额外用 prepend/remove 改队列（见 lib/reask-host.ts）。 */
export interface RescueInbox {
  readonly nextTurn?: Inbox["nextTurn"] | undefined;
  readonly nextStep?: Inbox["nextStep"] | undefined;
  /** 停止重问的 host 侧写口：把重问插到 next-turn 队首，并清理唤醒用的临时消息。 */
  readonly prepend?: Inbox["prepend"] | undefined;
  readonly remove?: Inbox["remove"] | undefined;
}

/**
 * `ctx.goals` 的本包读取接口，只读 `get(agent)` 那一位（官方声明见 installed
 * `@deepseek-ai/dsh-goal/lib/types/index.d.ts`：`get(agent: Agent): GoalView | undefined`，
 * 同步、`@throws GoalError` 当 agent 不是注册表里的在位实例）。
 *
 * 为什么不直接把官方类型钉上来：`dsh-goal` 只是本仓的 devDependency（用来对账真实形状与
 * 跑集成层），发布名单里它是**可选条目**——没装 goal 的 profile 一样要能装本插件。把官方
 * 类型写进 `types/` 等于要求消费方解析一个并不存在的依赖，所以这里按用到的两位投影
 * （`phase` / `activation`），与 `RescueInbox`/`LessonLoopReporter` 同一纪律。
 * 两位都按可缺读：官方是必选位，说的是宿主承诺什么，跨进程读到的对象缺位是真事。
 */
export interface RescueGoalView {
  readonly phase?: unknown;
  readonly activation?: unknown;
}

export interface RescueGoalService {
  get: (agent: unknown) => RescueGoalView | undefined;
}

/** Inbox 是否有待处理消息（Inbox 是类型接口，`hasPending` 不在公共
 *  API 上 → 待处理判定读两个待办队列）。 */
function inboxHasPending(inbox: RescueInbox | null | undefined): boolean {
  if (inbox === null || inbox === undefined) {
    return false;
  }
  // 官方两位都是必读数组，`?.` / `?? 0` 挡的是类型外的输入（宿主漂移与夹具的
  // 空对象），方向是保守的「当作没有待办」——把缺字段读成有待办会让续跑永久自 veto。
  return (inbox.nextTurn?.length ?? 0) > 0 || (inbox.nextStep?.length ?? 0) > 0;
}

/** 触发前校验结论：`ready` 一支直接带出确认过的 agent——调用方因此不需要再
 *  补一次 `if (current === null) return`（那份判定在那份自己抄的形状下永远走不到：
 *  agent 为 null 时本函数就返回 not-ready 了）。 */
type PreFireVerdict =
  | { readonly ready: true; readonly agent: RescueAgent }
  | { readonly ready: false; readonly reason: string };

/**
 * goal 轮次失败后到底谁接管：读官方 round driver 自己的停机位，交回**否决理由**
 * （null = 可以接管）。
 *
 * 判据不能在排期侧做：driver 的 `agent/error` 监听里 `disarm`，本包的监听与它的
 * 先后顺序不是契约（cordis 只保证首个注册者是瀑布最外层，不保证跨插件的监听次序），
 *  而 `agent/status→idle` 那条路上 driver 还在做 pause/disarm 的收尾。到得了这里
 *  已经过了 `resumeDelayMs` 的窗口，停机位是 settled 的最终值。
 *
 * 为什么不能像迁移前那样「goal 轮一律让路」：round driver 官方语义是**只 disarm、
 *  绝不自动重试**（其 README「No abnormal auto-retry —— transient provider and
 *  persistence failures require a later human-authorized resume」）。一律让路等于
 *  一条被限流打掉的 goal 轮永久没人收尾，而本包正是用户装了、开着、用来兜这种断点的。
 *
 * 五位判定（`GoalView` 官方形状：phase 四值 + 进程本地 activation 两值）：
 *  - `active` + `armed`：driver 还在 driving（通常是窗口里人手动 resume 过）⇒ 让路；
 *  - `active` + `disarmed`：driver 已放弃本进程的自动续跑 ⇒ 接管这一条失败回合；
 *  - `paused`/`blocked`/`complete`：人或生命周期明确停过 ⇒ 让路（`round-limit` 那类
 *    blocked 尤其不能接管，否则把「等授权」读成「可以继续跑」）；
 *  - 无 current goal / 服务不在位 / 读抛错（agent 已不是在位实例）⇒ 让路：
 *    证不了停机就不接管，与迁移前的保守同解。
 */
function goalTakeoverVerdict(runtime: ApplyRuntime, agent: RescueAgent): string | null {
  const goals = runtime.svc.get("goals");
  if (goals === undefined || typeof goals.get !== "function") {
    return "goal-service-unavailable";
  }
  let view: RescueGoalView | undefined;
  try {
    view = goals.get(agent);
  } catch {
    return "goal-state-unreadable";
  }
  if (view === undefined) {
    return "goal-absent";
  }
  const { phase, activation } = view;
  if (phase !== GOAL_PHASE_ACTIVE) {
    return typeof phase === "string" ? `goal-${phase}` : "goal-phase-unknown";
  }
  if (activation === GOAL_ACTIVATION_ARMED) {
    return "goal-armed";
  }
  // 接管的前提是**证明**它停了：`activation` 缺位或不是官方那两位之一时，
  // 「不是 armed」不等于「disarmed」，按读不到处理（与其余保守支同向）。
  return activation === GOAL_ACTIVATION_DISARMED ? null : "goal-activation-unknown";
}

/** 触发前校验：全局开关在位、会话仍 idle、inbox 无待处理、且失败轮之后没有新轮开启。
 *  开关必须在这里**现读**而不是只在排期时读：从失败到 fire 之间隔着
 *  `resumeDelayMs`（默认 10s，上限 300s），用户在设置卡上关掉本功能就发生在这段窗口里。
 *  只在排期侧判的话，已武装的定时器照样把一个「用户刚刚明确说不想要」的回合塞回模型。
 *  每会话开关不在这里判：/toggle 的关闭支紧接着就 `scheduler.cancel` 撤掉已武装的
 *  定时器，而排期侧（handleAgentError/handleAgentStatus）也先判它——到得了这里的
 *  只剩「关掉之后再排期」那一种，那条路已在排期侧挡下。
 *  用户中止的判定不在此处（agent/error 时该轮的 turn/end 尚未写到磁盘，见文件头）。 */
async function preFireCheck(
  runtime: ApplyRuntime,
  agent: RescueAgent | null,
  failedTurn: number,
  cfg: ResolvedSettings,
): Promise<PreFireVerdict> {
  if (!agent) {
    return { ready: false, reason: "agent-gone" };
  }
  if (!cfg.enabled) {
    return { ready: false, reason: "plugin disabled" };
  }
  // 排除名单同样现读：与 enabled 同一道窗口（失败到 fire 之间隔着 delay）。用户在
  // 窗口里把这个 provider 加进 `providerExcludes`，意思就是「这条线路别再自动动它」；
  // 只在排期侧判的话，已武装的那一发照样落进模型。
  const provider = currentProviderOf(agent);
  if (typeof provider === "string" && cfg.providerExcludes.includes(provider)) {
    return { ready: false, reason: "provider excluded" };
  }
  if (agent.status !== "idle") {
    return { ready: false, reason: "not-idle" };
  }
  if (inboxHasPending(agent.inbox)) {
    return { ready: false, reason: "inbox-pending" };
  }
  // 「有没有更大的 turn/start」只看最大值，投影态这一位对任意日志都与旧倒扫同解。
  const state = factsOf(runtime, agent.session);
  const newer =
    state === undefined
      ? scanNewerTurn(await readEvents(runtime, agent.session), failedTurn)
      : hasNewerTurn(state, failedTurn);
  if (newer) {
    return { ready: false, reason: "newer-turn" };
  }
  // goal 轮次的让路判据在此而不在排期侧（判据的来路见 goalTakeoverVerdict）。opener 读
  // 的是失败轮自己那条 `turn/start` 之后的首条 user/message——投影在位时 O(1)，与上面
  // 那次 factsOf 同一份状态，不额外读日志。
  if ((await openerKindOf(runtime, agent, failedTurn, state)) === GOAL_SOURCE_KIND) {
    const blocked = goalTakeoverVerdict(runtime, agent);
    if (blocked !== null) {
      return { ready: false, reason: blocked };
    }
  }
  // 方案A 安全网：异步读（readEvents/openerKindOf）完成后同步重判活状态，兜住 await 间隙
  // 介入的新回合/dispose。此后到调用方 followup 无 await（同一同步块），原子不变量不破。
  // agent.status 是活态，以 string 重读避开 TS 把上方的 idle 收窄当成恒真。
  const liveStatus: string = agent.status;
  if (liveStatus !== "idle") {
    return { ready: false, reason: "not-idle" };
  }
  if (inboxHasPending(agent.inbox)) {
    return { ready: false, reason: "inbox-pending" };
  }
  return { ready: true, agent };
}

// ── apply 的模块级受控 helper ─────────────────────────────────────────────
// apply 原本 ~474 行、complexity 24，超 max-lines-per-function(300)
// 与 complexity(20)。用户拍板把内部闭包拆成模块级受控函数，依赖经 ApplyRuntime
// 显式传入——每个函数 <300 行、complexity<20，且消息流转/不变量语义与原先
// apply 闭包完全一致（218 测试零回归）。可变状态（msgSeq/suspendedSnapshots）
// 用 { value } 箱包装，保证按引用读写对读取接口仍可见。

/** 失败原文（全量，不截断）：message 优先，回退 code/status 序列化。
 *  入参是**已确认在位**的失败对象（两个调用点都在 failure 缺失时提前返回），
 *  所以这里不再对 `failure?.` 的空值侧做分支——那条降级永远走不到。 */
function failureText(failure: LlmFailureLike): string {
  const parts: string[] = [];
  if (failure.code !== undefined) {
    parts.push(stringifyValue(failure.code));
  }
  if (failure.status !== undefined) {
    parts.push(`status=${stringifyValue(failure.status)}`);
  }
  if (failure.message !== undefined) {
    parts.push(stringifyValue(failure.message));
  }
  return parts.join(" ");
}

/** apply 运行期共享状态的可变箱。闭包拆出 apply 后仍须按引用读写同一份可变
 *  状态：`msgSeq`/`suspendedSnapshots` 用 { value } 包装，使内部自增/整体替换
 *  之后暴露给读取接口的读取依然拿得到最新值（不变量语义零变差）。 */
interface ApplyRuntime {
  svc: HostCtx;
  /** cordis 交进 apply 的那份 volatile 引用配置（旧 `scope` 的等价物）：各消费方
   *  经 `settingsOf()` 现读，设置卡改完下一次读即生效，不必重载插件。 */
  config: PluginConfig;
  scheduler: ResumeScheduler;
  disabledSessions: Set<string>;
  requestRetryCounts: Map<string, number>;
  /** 每个会话最近一次**失败请求**实际走的线路（来自 `agent/request-error` 的 `provider`）。
   *  失败归因与 pass 兑换读它，不读 `options`（初始化线路），也不再读 `current()`
   *  （后者可能已含下一步待切换的选择）。会话销毁时清。 */
  requestProviders: Map<string, string>;
  /** 已就「投影形状被拒」报过一次的会话（`agent/disposed` 时随会话释放）。 */
  factsRejections: Set<string>;
  /** 每会话最近一次「配额耗尽被拒」（ RescueKind → 造次失败轮）：/state 的 blocked 位，
   *  供客户端弹一次升级提示。配额恢复（正常完成回合 / 清单闭合）或会话关闭时清除。 */
  blocked: Map<string, { kind: RescueKind; turn: number }>;
  /** 在途的请求级退避 sleep 释放器集合：这些定时器不属于 scheduler，
   *  disposeAll() 管不到它们，插件卸载必须逐个回收，否则卸载后还会唤醒注入。 */
  backoffs: Set<() => void>;
  /** 调度器容量饱和的告警去重位：饱和期间新会话的每次 onFailure 都会 skip(capacity)，
   *  逐条 warn 会刷屏；只报一次，回落（任一次 schedule 成功）后重新武装。 */
  capacityWarned: { value: boolean };
  msgSeq: { value: number };
  suspendedSnapshots: { value: SuspendedItem[] };
  /** 停止重问的 requestId 去重台账：同一次结果不明的重试复用身份，宿主据此拒绝重复入队。 */
  reaskSeen: ReaskSeen;
  /** 待兑 lesson-loop pass 的瞬时失败台账（有界，见 rememberTransientFailure）。
   *  用 { value } 箱与 suspendedSnapshots 同型：整体替换后各处读到的仍是同一份。 */
  transientPasses: { value: TransientPassItem[] };
  /** 投影读口：`ctx.sessionProjections` 到位时由 inject 回调装上（缺席/迟到 ⇒
   *  undefined ⇒ 三处判定走回退扫描）。装箱同 msgSeq 那批：回调晚于本对象构造。 */
  facts: { value: FactsReader | undefined };
  /** 本包 host 文案表（语言随官方 locale 偏好走）。apply 内建的**带缓存**取用入口：
   *  跨命名空间读只剩 settings.describe() 一条路，而它对每个活跃条目都要
   *  schema.toJSON() + JSON.stringify 算 revision 再投影三份。`hostMessages` 保持纯函数
   *  （`textForKind` 那族单测直接 import 它断言语言选取），缓存只挂在 apply 里，
   *  失效靠宿主推送的 `settings/document-updated`。 */
  localeMessages: () => SessionRescueMessages;
}

/** 一条挂起的续跑快照（断连窗口内保留，重连后按原 fireAt 恢复）。 */
interface SuspendedItem {
  sessionId: string;
  pending: PendingRecord;
}

/** 一条「该会话该 provider 刚发生瞬时失败、尚待成功信号」的记录（lesson-loop pass
 *  台账）。`signature` 存**最终串**（transientSignatureOf 的产物）而不是重算素材：
 *  pass 与 report 因此不可能各自算出一份。`cwd` 是 lesson-loop 推导 project 的唯一
 *  入参，必须与 report 当时读到的那一份同源。 */
interface TransientPassItem {
  sessionId: string;
  provider: string;
  signature: string;
  cwd: unknown;
}

/** 一次读全的解析后设置快照（旧 `settings.register` 返回 scope 的 `get()` 等价物）：
 *  续跑/续写/补跑三类注入按事件现读一份，纯值往下传，不必让每个消费方持有引用。
 *  十四项全是 `Config` 里的 volatile 字段（见文件末 configSchema），逐项 `.get()`
 *  即当前值 —— 设置卡改完，下一次读即生效，不必重载插件。 */
interface ResolvedSettings {
  enabled: boolean;
  /** volatile 引用的 `get()` 交回的是**不可变快照**（cosmokit VolatileSnapshot 递归
   *  readonly，见 vendor/cosmokit/src/volatile.ts），故这里收 readonly 数组；本包只读
   *  它做 `includes` 判定，不原地改。 */
  providerExcludes: readonly string[];
  resumeDelayMs: number;
  resumeCooldownMs: number;
  maxResumes: number;
  chainResumeDelayMs: number;
  continueDelayMs: number;
  continueCooldownMs: number;
  maxContinues: number;
  resumeOnOpenTodos: boolean;
  unfinishedDelayMs: number;
  unfinishedCooldownMs: number;
  maxUnfinished: number;
  unfinishedSteerMode: boolean;
  /** 部署值（非 volatile，装载期定值）：请求级 429 重试的次数上限。 */
  requestRetryMax: number;
  /** 部署值：退避阶梯（毫秒，超出档位取末档）。 */
  requestRetryBackoffMs: readonly number[];
  /** 部署值：本插件愿意代等的上限（毫秒），即阶梯封顶。 */
  requestRetryBackoffCapMs: number;
}

/** 逐字段现读当前设置（引用不变、值可变）。schema 已给全部十四项 `.default()`，
 *  故交进来的引用恒有值 —— 投影本身是否漏项由 test/host.test.ts 的验收用例守住。 */
function settingsOf(config: PluginConfig): ResolvedSettings {
  return {
    enabled: config.enabled.get(),
    providerExcludes: config.providerExcludes.get(),
    resumeDelayMs: config.resumeDelayMs.get(),
    resumeCooldownMs: config.resumeCooldownMs.get(),
    maxResumes: config.maxResumes.get(),
    chainResumeDelayMs: config.chainResumeDelayMs.get(),
    continueDelayMs: config.continueDelayMs.get(),
    continueCooldownMs: config.continueCooldownMs.get(),
    maxContinues: config.maxContinues.get(),
    resumeOnOpenTodos: config.resumeOnOpenTodos.get(),
    unfinishedDelayMs: config.unfinishedDelayMs.get(),
    unfinishedCooldownMs: config.unfinishedCooldownMs.get(),
    maxUnfinished: config.maxUnfinished.get(),
    unfinishedSteerMode: config.unfinishedSteerMode.get(),
    // 这三项是**非 volatile** 的部署值：cordis 交进来的是值而不是引用（改值随重启
    // 生效），所以这里不带 .get()。
    requestRetryMax: config.requestRetryMax,
    requestRetryBackoffMs: config.requestRetryBackoffMs,
    requestRetryBackoffCapMs: config.requestRetryBackoffCapMs,
  };
}

function findAgent(runtime: ApplyRuntime, sessionId: string): RescueAgent | null {
  const agents = runtime.svc.get("agents");
  if (!agents) {
    return null;
  }
  // 官方 `AgentRegistry.get` 的入参是带类型品牌的 `SessionId`（installed dsh-agent/lib/types/index.d.ts，
  // 形参类型经 `Parameters<AgentRegistry["get"]>[0]` 索引进本包的 RescueAgents，见那位的注记）；
  // 本包的 sessionId 走的是调度器键与 Remote 请求体（裸 string），构造口只有文件头那枚
  // `brandString` 把它标成 `SessionId`（恒等函数，与 MessageId 那一位同一处值导入）。
  return agents.get(brandString<SessionId>(sessionId)) ?? null;
}

/** 定时器到点时的现读判定：preFireCheck 里任何一步抛错都必须把待办结算掉，否则
 *  `rec.pending` 永久非空——该会话此后再也排不进新的续跑，记录也不再可淘汰。 */
async function preFireCheckSafely(
  runtime: ApplyRuntime,
  sessionId: string,
  turn: number,
  kind: RescueKind | "",
): Promise<PreFireVerdict | undefined> {
  let verdict: PreFireVerdict | undefined;
  try {
    verdict = await preFireCheck(
      runtime,
      findAgent(runtime, sessionId),
      turn,
      settingsOf(runtime.config),
    );
  } catch (error) {
    runtime.scheduler.settle(sessionId, "skipped");
    console.error(`[session-rescue] ${sessionId}: auto-${kind} check threw (${String(error)})`);
    return undefined as PreFireVerdict | undefined;
  }
  return verdict;
}

function isRootAgent(runtime: ApplyRuntime, agent: RescueAgent): boolean {
  const agents = runtime.svc.get("agents");
  if (!agents) {
    return false;
  }
  // rc.1：roots() 是「运行时无 owner 的顶层代理」的权威读口，优先用它（fork 恢复的
  // 子代理会话在运行时也是顶层，旧行为逐字保留）。
  if (typeof agents.roots === "function") {
    for (const root of agents.roots()) {
      if (root.id === agent.id) {
        return true;
      }
    }
    return false;
  }
  // 当前宿主移除了 roots()：顶层与否改由持久会话头的 `origin` 判定。dsh-session 的
  // SessionHeader 明写「parentSession 单独出现不算，区分 subagent 要用 origin」
  // （installed dsh-session/types.d.ts：普通 fork 会保留 parentSession）。
  // list() 先确认目标仍在注册表里（与 roots() 同一存活语义）。
  if (typeof agents.list !== "function") {
    return false;
  }
  if (!agents.list().some((live) => live.id === agent.id)) {
    return false;
  }
  return agent.session.header?.origin !== "subagent";
}

/** 入列挂起快照：同会话去重（后进覆盖），超上限裁剪最旧。 */
function pushSuspended(runtime: ApplyRuntime, sessionId: string, pending: PendingRecord): void {
  const next: SuspendedItem[] = [
    ...runtime.suspendedSnapshots.value.filter((x) => x.sessionId !== sessionId),
    { sessionId, pending },
  ];
  if (next.length > MAX_SUSPENDED) {
    const kept = next.slice(next.length - MAX_SUSPENDED);
    // 被裁掉的每一条都等于「宿主不再欠它一次补发」：不释放的话调度器那条记录
    // 的 suspended 位永远为真，此后它再也不会被淘汰（长跑进程里就是永久占位）。
    for (const evicted of next.slice(0, next.length - kept.length)) {
      runtime.scheduler.releaseSuspended(evicted.sessionId);
    }
    runtime.suspendedSnapshots.value = kept;
    return;
  }
  runtime.suspendedSnapshots.value = next;
}

/** 移除某会话的挂起快照；返回被移除的待办（无则 null）。
 *  无条件释放调度器的 suspended 位（即便这里没找到快照）：那一位是「宿主欠它一次
 *  补发」的唯一记录下来，两处各清一半迟早漂；清成 idempotent 才谈得上「记录可被淘汰」。 */
function dropSuspended(runtime: ApplyRuntime, sessionId: string): PendingRecord | null {
  let dropped: PendingRecord | null = null;
  runtime.suspendedSnapshots.value = runtime.suspendedSnapshots.value.filter((x) => {
    if (x.sessionId !== sessionId) {
      return true;
    }
    dropped = x.pending;
    return false;
  });
  runtime.scheduler.releaseSuspended(sessionId);
  return dropped;
}

/** 总线写入（自进化闭环）：失败事实与注入决策解耦——配额耗尽/冷却/
 *  会话开关都不影响写入，度量"同类失败是否被规则抑制"由此才有分母。report 容错。 */
interface LessonInput {
  category: string;
  signature: string;
  detail: string;
  agent: RescueAgent;
  turn: number;
  evidence?: Record<string, unknown>;
}

function reportLesson(runtime: ApplyRuntime, input: LessonInput): void {
  const bus = runtime.svc.get("lessonLoop");
  if (bus === undefined || typeof bus.report !== "function") {
    return;
  }
  settleLessonCall(
    () =>
      bus.report({
        source: "session-rescue",
        category: input.category,
        cwd: input.agent.session.header?.cwd,
        sessionId: input.agent.session.id,
        turn: input.turn,
        signature: input.signature,
        detail: input.detail,
        ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
      }),
    (reason) => {
      console.warn(
        `[session-rescue] lessonLoop report failed: ${String(reason instanceof Error ? reason.message : reason)}`,
      );
    },
  );
}

/** transient-failure 教训的类别名：report 与 pass 必须落在同一张规则卡上，而规则卡
 *  由 (project, category, signature) 三元组定位（project 由 cwd 推导）。三者任一处
 *  各写一遍字面量，迟早漂一个空格/少一段前缀——那时 violation 记在 A 卡、pass 记在
 *  B 卡，被度量的规则永远拿不到"已遵守"观测，复发率结构性 1.0（lesson-loop 只能报
 *  不可判定）。故类别与签名都唯一来源。 */
const TRANSIENT_LESSON_CATEGORY = "transient-failure";

/** 瞬时失败签名（provider + 分类理由）的唯一算式：report 侧与 pass 台账共用，
 *  pass 存的即是本函数的产物，不再重算。 */
export function transientSignatureOf(provider: string | undefined, reason: string): string {
  return `${provider ?? "unknown"} ${reason}`.trim();
}

/** 最近一次失败请求的实际线路：只有 `agent/request-error` 带得出来。 */
function requestProviderOf(runtime: ApplyRuntime, agent: RescueAgent): string | undefined {
  return runtime.requestProviders.get(agent.session.id);
}

/** 失败归因的线路：请求级事件优先，没有时才回落到初始化线路。
 *  不读 `current()`——它是排期判据，可能已含下一步待切换的选择。 */
function failureProviderOf(runtime: ApplyRuntime, agent: RescueAgent): string | undefined {
  return requestProviderOf(runtime, agent) ?? agent.options?.provider;
}

/** provider 归一键（缺失 → "unknown"）：pass 只在该会话**同一 provider** 的后续
 *  请求真跑成功时才兑，比对的键与签名首段同源。 */
function providerKeyOf(runtime: ApplyRuntime, agent: RescueAgent): string {
  return failureProviderOf(runtime, agent) ?? "unknown";
}

/** 记下一次瞬时失败（待兑 pass）。同 (会话, 签名) 已在册则不重复记录——本地台账
 *  不随失败次数增长，同一条教训也只兑一次 pass（lesson-loop 侧另有会话去重）。
 *  超上限裁剪最旧，与 pushSuspended 同策。 */
function rememberTransientFailure(runtime: ApplyRuntime, item: TransientPassItem): void {
  const next: TransientPassItem[] = [
    ...runtime.transientPasses.value.filter(
      (x) => !(x.sessionId === item.sessionId && x.signature === item.signature),
    ),
    item,
  ];
  runtime.transientPasses.value =
    next.length > MAX_TRANSIENT_PASS_PENDING
      ? next.slice(next.length - MAX_TRANSIENT_PASS_PENDING)
      : next;
}

/** 会话结束即撤销其未兑付的记录（与 requestRetryCounts/disabledSessions 同一处置点）：
 *  已消失的会话不可能再跑成功，留着只是一条永不兑现的观察，白占台账额度。 */
function dropTransientPasses(runtime: ApplyRuntime, sessionId: string): void {
  runtime.transientPasses.value = runtime.transientPasses.value.filter(
    (x) => x.sessionId !== sessionId,
  );
}

/** agent/disposed：会话死亡即释放本会话的全部内存台账（请求级重试计数、失败线路、
 *  每会话开关、投影告警去重位、耗尽位、待兑 pass、挂起快照）。前几表此前仅 idle /
 *  重试耗尽时自洁（泄漏审计：LOW 级缓慢无界），显式清理后按会话严格有界。事件载荷与
 *  gateway 那边的 auto-recall 同型（payload.agent.session.id；fork 收尾同样触发）。 */
function handleAgentDisposed(
  runtime: ApplyRuntime,
  payloadRaw: {
    agent?: { session?: { id?: unknown } } | null;
  },
): void {
  const sid = payloadRaw.agent?.session?.id;
  if (typeof sid !== "string" || sid === "") {
    return;
  }
  runtime.requestRetryCounts.delete(sid);
  runtime.requestProviders.delete(sid);
  runtime.disabledSessions.delete(sid);
  runtime.reaskSeen.forget(sid);
  runtime.factsRejections.delete(sid);
  runtime.blocked.delete(sid);
  // 未兑的 pass 记录一并撤销：会话都没了，"之后跑成功"永不可能发生，
  // 继续留着就是一条永不兑现的观察（且可能被误兑）。
  dropTransientPasses(runtime, sid);
  // 会话已不存在：挂起中的补发永不可能再发出，留着快照就是让调度器那条记录
  // 永久不可淘汰（agent/disposed 是这张台账唯一的"会话死亡"信号）。
  dropSuspended(runtime, sid);
}

/** lesson-loop pass 入参（总线契约的 pass 面；project 由 bus 内部按 cwd 推导，
 *  故 cwd 必须是 report 当时读到的那一份）。 */
interface LessonPassInput {
  category: string;
  cwd: unknown;
  sessionId: string;
  signature: string;
}

/** pass 上报（度量增强，非主流程依赖）：总线缺席 / 跨版本无 pass / pass 抛错一律
 *  静默降级，只 warn——与 reportLesson 同构，成功路径绝不因总线故障受影响。 */
function reportPass(runtime: ApplyRuntime, input: LessonPassInput): void {
  const bus = runtime.svc.get("lessonLoop");
  if (bus === undefined || typeof bus.pass !== "function") {
    return;
  }
  settleLessonCall(
    () =>
      // `?.` 不是第二道守卫（上面已判过）：TS 不把属性收窄带进闭包，回调里 pass 的可选性
      // 要重新面对；写成方法调用（而不是取出函数）才保住接收方。
      bus.pass?.({
        category: input.category,
        cwd: input.cwd,
        sessionId: input.sessionId,
        signature: input.signature,
      }),
    (reason) => {
      console.warn(
        `[session-rescue] lessonLoop pass failed: ${String(reason instanceof Error ? reason.message : reason)}`,
      );
    },
  );
}

/** 兑 pass：该会话该 provider 在瞬时失败之后**真的跑成功**了一次 → 规则（退避重试
 *  而非换路由/放弃）被遵守。比对按 (会话, provider) 成对匹配，故一条记录只能由它
 *  自己的会话兑走，绝不跨会话串观测。先摘牌后上报：pass 抛错也不补发第二次，
 *  宁可少一条观测也不能给出"没验证过的已遵守"。 */
function emitTransientPasses(runtime: ApplyRuntime, agent: RescueAgent): void {
  const sessionId = agent.session.id;
  const provider = providerKeyOf(runtime, agent);
  const due = runtime.transientPasses.value.filter(
    (x) => x.sessionId === sessionId && x.provider === provider,
  );
  if (due.length === 0) {
    return;
  }
  runtime.transientPasses.value = runtime.transientPasses.value.filter(
    (x) => !(x.sessionId === sessionId && x.provider === provider),
  );
  for (const item of due) {
    reportPass(runtime, {
      category: TRANSIENT_LESSON_CATEGORY,
      cwd: item.cwd,
      sessionId: item.sessionId,
      signature: item.signature,
    });
  }
}

// ── 请求级 429 退避等待 ────────────────────────────────────────────────────
/** 带中止感知的退避等待。为什么这里刻意不用 `new Promise` 字面量而是
 *  Promise.withResolvers：语义完全等价（同构造 Promise + resolve），但后者
 *  不触发 promise/avoid-new。本等待必须在「计时到点」「signal 中止」「插件卸载」
 *  三个来源的竞态里只结算一次——中止/卸载要委托 next() 终结、到点要返回重试。
 *  timers/promises 的 setTimeout 无法同时观察外部 signal，也无法替换成宿主
 *  提供的 timer 宿主服务——故仍为架构必需的显式 Promise（architecture-required）。 */
async function sleepWithAbort(
  timer: { timeout: (fn: () => void, ms: number) => TimerDisposer },
  signal: AbortSignal | undefined,
  ms: number,
  backoffs: Set<() => void>,
): Promise<boolean> {
  // ES2024 lib（Promise.withResolvers）：语义与裸 new Promise 完全等价，但不触发
  // promise/avoid-new。
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let settled = false;
  // 前向引用经 holder 解开（no-use-before-define）：finish 要在 stopTimer 赋值前
  // 存在（作为 timer 回调的捕获），而 stopTimer 只能在 timer.timeout() 返回后有值。
  const holder: { stopTimer: TimerDisposer | null; unregister: (() => void) | null } = {
    stopTimer: null,
    unregister: null,
  };
  const finish = (aborted: boolean): void => {
    if (settled) {
      return;
    }
    settled = true;
    holder.stopTimer?.();
    if (holder.unregister !== null) {
      backoffs.delete(holder.unregister);
    }
    resolve(aborted);
  };
  const onAbort = (): void => {
    finish(true);
  };
  holder.stopTimer = timer.timeout(() => {
    signal?.removeEventListener("abort", onAbort);
    finish(false);
  }, ms);
  // 卸载释放器：结算为「已中止」→ 调用方走 next()，既不重发也不占重试名额。
  // 卸载这一支同样要摘 abort 监听：监听带 once，但 signal 真正中止时的那次回调落在已结算的
  // promise 上，不会再改动结果，属于多余调用；而监听本体还挂在 signal 上多留一段。到点一支同理
  // （上方）；onAbort 自身由 once 语义自摘，先判 aborted 的那一支还没注册，无须摘。
  holder.unregister = (): void => {
    signal?.removeEventListener("abort", onAbort);
    finish(true);
  };
  backoffs.add(holder.unregister);
  if (signal?.aborted === true) {
    finish(true);
  } else {
    signal?.addEventListener("abort", onAbort, { once: true });
  }
  // 等的是本函数自己造的那一场竞态（计时到点 / 外部 abort / 卸载释放器），落地后再交回
  // 结算值：`async` 函数不带 await 会踩 require-await，而 `return await promise`
  // 踩 return-await，故写成落地一跳。调用点（handleRequestError）本来就 await 它，
  // 语义与行为不变。
  const aborted = await promise;
  return aborted;
}

/** 阶梯取第 count 档、超出档位取最后一档。用遍历而不是 `LADDER[i] ?? 0`：
 *  可达性证明——count 唯一来源是 `requestRetryCounts.get(sessionId) ?? 0` 的自增链
 *  （0..requestRetryMax-1，≥上限时调用方提前 return），`Math.min` 又把它夹进
 *  [0, length-1] 的稠密常量数组下标内，所以 `?? 0` 的右支永远走不到；而
 *  noUncheckedIndexedAccess 又不允许直接返回 `LADDER[i]`，只能这样整体消掉。 */
function ladderPick(ladderMs: readonly number[], count: number): number {
  let pickedMs = 0;
  let steps = 0;
  for (const stepMs of ladderMs) {
    pickedMs = stepMs;
    steps += 1;
    if (steps > count) {
      break;
    }
  }
  return pickedMs;
}

/** 本次重试该等多久（ms）。返回 null = 提供方要求等待超过本插件封顶，本阶梯不接手，
 *  请求按终态收束（官方 llm-retry 的策略 maxDelayMs 更大；它也没接时这一失败就终结）。
 *  优先服从 provider 的 Retry-After（与 llm-retry 对 providerRetryAfterMs 的消费同一优先序），
 *  固定阶梯不得盖过它——429 带 `Retry-After: 120` 时若仍按 2s 重发，等于对着
 *  限流窗口继续砸请求。
 *  阶梯与封顶都由 entry config 交进来（cap 与 providerRetryAfterMs 同单位 ms），
 *  函数不再回读模块常量——常量只剩 schema 的 `.default()` 一处。 */
function requestBackoffMs(
  count: number,
  providerRetryAfterMs: number | undefined,
  ladderMs: readonly number[],
  capMs: number,
): number | null {
  // 「有限且 >= 0」才按 provider 的话办：`Retry-After: 0` 是字面意义的「现在就能再来」，
  // 本包照它走（零延迟不挂定时器，host-contract 钉着这条）。这一位与官方
  // llm-retry 有意不同——它用 `> 0`（llm-retry/src/index.ts）、
  // `LlmError`/`failureSnapshot` 更是在构造期就把 <=0/非有限值整个丢掉
  // （llm/src/adapter-failure.ts），所以 0 与 NaN 都不是今天的真形，
  // 走到这里只能是宿主/适配器漂移。NaN 与负数连 `> capMs` 比较都过不掉
  // （NaN 与任何数比都是 false），既不配当延迟也不配当「等不起」的信号
  // （那会把一次可重试的 429 直接终结），因此回落到固定阶梯。
  if (
    typeof providerRetryAfterMs === "number" &&
    Number.isFinite(providerRetryAfterMs) &&
    providerRetryAfterMs >= 0
  ) {
    if (providerRetryAfterMs > capMs) {
      return null;
    }
    return providerRetryAfterMs;
  }
  return ladderPick(ladderMs, count);
}

/** agent/request-error：官方重试策略**拒绝接手**之后的最后一级限速重试（不打断模型
 *  运行）。waterfall 返回 {kind:'retry'} → agent-loop 同一回合重发；退避优先服从
 *  provider Retry-After，否则走固定阶梯，超出封顶则请求按终态收束。
 *
 *  分工是「先问下游、无人接再自己来」（与官方 llm-retry `always` 模式的
 *  settleDownstream 同款）：本函数先 `await next()` 把决策权交给链上其他监听者——
 *  官方 llm-retry 愿意接的失败（码表内、次数未耗尽、Retry-After 在策略上限内）在这里
 *  就归它，下游交回 {kind:'retry'} 就原样采纳；下游交回 undefined 说明没人接——llm-retry
 *  对码表外的失败（默认码表不含 QUOTA）、normal 模式次数耗尽、Retry-After 超过策略
 *  maxDelay、以及 signal 已 abort/条目已失效四种情形都会放行 `next()`——这时本函数的
 *  阶梯才是唯一的接手者。compaction 等其他监听者的恢复决策同样被采纳。
 *
 *  为什么不能按「宿主有没有解析出 retryPolicy」划线：llm 注册表在适配器注册时对
 *  未配置的 provider 无条件补一份默认策略（`providerRetryPolicy()` 为空也走
 *  `resolveRetryPolicy(undefined)`，见 `AdapterRegistration.retryPolicy` 的非可选声明），
 *  所以那个判据恒真、「无策略 provider」在真宿主上不存在——按它让位等于本阶梯永远
 *  不可达。
 *
 *  `next()` 一次性：开始自查之后不能再调——采纳之后的任何出口都返回 undefined（终态）
 *  或自己的 retry 决策。与 agent/error（回合级续跑）互补：请求级先重试，耗尽仍失败才续跑。
 *  等待中 signal 中止 → 终结，不重发**也不占重试名额**。 */
const OFFICIAL_DEFAULT_BACKOFF = {
  initialDelayMs: 500,
  maxDelayMs: 10_000,
  jitterRatio: 0.1,
} as const;

/** 导出仅供单测：test/retry-table.test.ts 把它与 client 侧的码表常量逐项比对钉住漂移。 */
export const OFFICIAL_DEFAULT_RETRY_POLICY: Record<string, unknown> = {
  mode: "normal",
  maxRetries: 5,
  retryableCodes: [
    "EMPTY_RESPONSE",
    "INVALID_TOOL_ARGUMENTS",
    "RATE_LIMIT",
    "SERVER",
    "TIMEOUT",
    "TRANSPORT",
  ],
  backoff: { ...OFFICIAL_DEFAULT_BACKOFF },
};

interface ConfigurableProviderDirectory {
  listConfigurableProviders: () => unknown;
}

/** 结构守卫收窄 provider 目录服务；不写 `as unknown as`（本仓 lint 禁断言）。 */
function isConfigurableProviderDirectory(value: unknown): value is ConfigurableProviderDirectory {
  return isRecord(value) && typeof value["listConfigurableProviders"] === "function";
}

/** 目录项的逐字段守卫：provider/settingsNs 非空串、settingsPath 全是字符串。 */
function configurableEntryOf(value: unknown): ConfigurableProviderEntry | null {
  if (!isRecord(value)) {
    return null;
  }
  const provider = fieldOf(value, "provider");
  const settingsNs = fieldOf(value, "settingsNs");
  const settingsPath = fieldOf(value, "settingsPath");
  if (
    typeof provider !== "string" ||
    provider === "" ||
    typeof settingsNs !== "string" ||
    settingsNs === "" ||
    !Array.isArray(settingsPath) ||
    !settingsPath.every((part): part is string => typeof part === "string")
  ) {
    return null;
  }
  return { provider, settingsNs, settingsPath: [...settingsPath] };
}

/** 读取 provider 目录；服务缺席/调用抛错都按空目录处理（目录是可选增强）。 */
function listConfigurableProviderEntries(runtime: ApplyRuntime): ConfigurableProviderEntry[] {
  try {
    const directory = runtime.svc.get("llm");
    if (!isConfigurableProviderDirectory(directory)) {
      return [];
    }
    const listed = directory.listConfigurableProviders();
    if (!Array.isArray(listed)) {
      return [];
    }
    const entries: ConfigurableProviderEntry[] = [];
    for (const raw of listed) {
      const entry = configurableEntryOf(raw);
      if (entry !== null) {
        entries.push(entry);
      }
    }
    return entries;
  } catch {
    return [];
  }
}

/** 取 settings.describe() 的行；服务缺席或形状坏掉都返回 null（调用方按不可用处理）。 */
function describedRows(runtime: ApplyRuntime): unknown[] | null {
  let described: unknown;
  try {
    described = runtime.svc.settings.describe();
  } catch {
    return null;
  }
  if (!Array.isArray(described)) {
    return null;
  }
  return described as unknown[];
}

/** 从 describe 的 namespace value 投影出 providers（动态键 + 守卫，不经 unsafe 断言）。
 *  兼容两种来源：llm-pi-ai 的 `providers.<p>.retryPolicy` 与 provider row 的根 `retryPolicy`。
 *  目录缺席（旧宿主）时只剩前者；两者都无可读面时返回 null（调用方按 settings 不可用处理）。 */
function retryProviderSources(runtime: ApplyRuntime): Map<string, RetryProviderSource> | null {
  const described = describedRows(runtime);
  if (described === null) {
    return null;
  }
  const sources = new Map<string, RetryProviderSource>();
  const piAiPresent = addPiAiRetrySources(described, sources, PI_AI_NS);
  for (const entry of listConfigurableProviderEntries(runtime)) {
    // 字典 provider 已由上面那条覆盖；只接扁平 provider row（settingsPath 为空）。
    const eligible = !sources.has(entry.provider) && entry.settingsPath.length === 0;
    if (eligible) {
      const source = retrySourceFromRow(described, entry);
      if (source !== null) {
        sources.set(entry.provider, source);
      }
    }
  }
  if (!piAiPresent && sources.size === 0) {
    return null;
  }
  return sources;
}

/** 读取现行码表：只收非空字符串，去空白、去重；坏项静默丢弃（只用于读侧并集）。 */
function retryCodesOf(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const codes: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const code = item.trim();
      if (code !== "" && !codes.includes(code)) {
        codes.push(code);
      }
    }
  }
  return codes;
}

/** 宿主**显式配置**的重试码表是否覆盖这次失败的码：覆盖则重试归宿主（含 normal 次数耗尽后的
 *  终态），本阶梯不再叠加，避免宿主 maxRetries 与插件 requestRetryMax 的等待相加。按**码覆盖**
 *  划线，不是按「有没有解析出 retryPolicy」（那恒真，见 handleRequestError 头注）。只看用户在
 *  RetryPolicyEditor 里显式写下的 retryableCodes：未显式配置时不让路，默认码（RATE_LIMIT/SERVER
 *  等）的救援仍由本阶梯承担——否则会把插件对最常见失败码的救援整个废掉。 */
function hostOwnsRetry(runtime: ApplyRuntime, provider: unknown, failure: unknown): boolean {
  if (typeof provider !== "string" || provider.length === 0 || !isRecord(failure)) {
    return false;
  }
  const code = typeof failure["code"] === "string" ? failure["code"] : "";
  if (code === "") {
    return false;
  }
  const policy = retryProviderSources(runtime)?.get(provider)?.retryPolicy;
  const configured = isRecord(policy) ? retryCodesOf(policy["retryableCodes"]) : [];
  return configured.includes(code);
}

/** 本阶梯是否该接手这次请求失败：值得请求级重试，且宿主显式码表没有覆盖它。
 *  收成一枚谓词，handleRequestError 的早退守卫复杂度不随协调逻辑增长。 */
function pluginLadderWorthy(
  runtime: ApplyRuntime,
  provider: unknown,
  failure: LlmFailureLike | null | undefined,
): boolean {
  return isRequestRetryWorthy(failure) && !hostOwnsRetry(runtime, provider, failure);
}

async function handleRequestError(
  runtime: ApplyRuntime,
  payload: RequestErrorPayload,
  next: () => Promise<RequestErrorAction>,
): Promise<RequestErrorAction> {
  const { agent } = payload;
  if (agent === null || agent === undefined) {
    return next();
  }
  const cfg = settingsOf(runtime.config);
  if (!cfg.enabled) {
    return next();
  }
  // 这条事件是窗口内**唯一**带「本次请求实际线路」的宿主载荷（`agent/error` 与
  // `agent/status` 都没有）。先记录下来再判重试：不重试的失败同样要能被归因。
  const requestProvider = payload.provider;
  if (typeof requestProvider === "string" && requestProvider.length > 0) {
    runtime.requestProviders.set(agent.session.id, requestProvider);
  }
  const { failure } = payload;
  if (failure === null || failure === undefined) {
    return next();
  }
  // 判据与回合级同源（lib/failure-classify.ts 的 isRequestRetryWorthy）。
  // 这里原先另写了一份 `status === 429 || 文本`，于是 QUOTA@429（真宿主对余额/配额
  // 到期的交回形，见 test/integration/agent-loop.test.ts 抓的原始载荷）在无策略
  // provider 上仍被当限速连发最多 requestRetryMax 次：回合级修好了，请求级还坏着。
  // 值得请求级重试、且宿主显式码表没覆盖时才由本阶梯接手；宿主显式覆盖的码归宿主
  // （含耗尽终态），避免等待相加。判定收在 pluginLadderWorthy。
  if (!pluginLadderWorthy(runtime, requestProvider, failure)) {
    return next();
  }
  // 先问下游：官方 llm-retry（与 compaction 等其他监听者）愿意接的失败在这里就归它们，
  // 本函数原样采纳它们的决策——码表过滤、Retry-After、抖动、写入持久日志的 llm/retry
  // 事件全部保留。下游抛错按「无决策」处理（与 llm-retry settleDownstream 的容错同向），
  // 本阶梯照常接手。
  let downstream: RequestErrorAction;
  try {
    // node/callback-return 在这里误报：next() 是 waterfall 的延续函数而不是 err-back
    // 回调，await 它的落点就是下游结论本身，没有「调用后不返回」的形状可修。
    // oxlint-disable-next-line node/callback-return -- 见上
    downstream = await next();
  } catch (error) {
    // gates-allow: 下游失败按"无决策"继续，本阶梯还要接手；return 会跳过整段阶梯
    console.warn(
      `[session-rescue] ${agent.session.id}: downstream request-error recovery failed (${String(error instanceof Error ? error.message : error)}) — taking over with own ladder`,
    );
    downstream = undefined;
  }
  if (downstream?.kind === "retry") {
    return downstream;
  }
  // 下游放行（码表外 / 次数耗尽 / Retry-After 超限 / abort）→ 本阶梯是最后一级。
  // `next()` 已消费：此后任何出口只能交回终态（REQUEST_TERMINAL）或自己的 retry 决策。
  const sessionId = agent.session.id;
  const retryCount = runtime.requestRetryCounts.get(sessionId) ?? 0;
  if (retryCount >= cfg.requestRetryMax) {
    runtime.requestRetryCounts.delete(sessionId);
    return REQUEST_TERMINAL;
  }
  const delayMs = requestBackoffMs(
    retryCount,
    failure.providerRetryAfterMs,
    cfg.requestRetryBackoffMs,
    cfg.requestRetryBackoffCapMs,
  );
  if (delayMs === null) {
    console.info(
      `[session-rescue] ${sessionId}: provider Retry-After ${String(failure.providerRetryAfterMs)}ms exceeds ${String(cfg.requestRetryBackoffCapMs)}ms cap — leaving the request terminal`,
    );
    return REQUEST_TERMINAL;
  }
  // 退避等待：第 n 次重试取阶梯第 n 档；等待中回合被中止（用户停止/会话关闭）
  // → 终结，不重发。名额只在真的要重发时才占用：先 ++ 再判 abort 的话，
  // 白等一场还要烧掉一次配额。
  if (delayMs > 0) {
    const abortedDuringWait = await sleepWithAbort(
      runtime.svc.timer,
      payload.signal ?? undefined,
      delayMs,
      runtime.backoffs,
    );
    if (abortedDuringWait) {
      return REQUEST_TERMINAL;
    }
  }
  runtime.requestRetryCounts.set(sessionId, retryCount + 1);
  return { kind: "retry" };
}

/** 调度一次自动注入（resume/continue/unfinished 共用）：经 scheduler 限频限次 →
 *  定时器 → 触发前校验 → followup。三种 kind 各自独立的次数上限与冷却。
 *  参数以 opts 对象聚合（保持函数参数 ≤ max-params 上限）。 */
interface InjectionOptions {
  agent: RescueAgent;
  turn: number;
  kind: RescueKind;
  text: string;
  chainDelayMs?: number;
}

function scheduleInjection(runtime: ApplyRuntime, opts: InjectionOptions): void {
  const { agent, turn, kind, text, chainDelayMs = 0 } = opts;
  const cfg = settingsOf(runtime.config);
  const sessionId = agent.session.id;
  let timing: { delayMs: number; cooldownMs: number; maxResumes: number };
  if (kind === "resume") {
    timing = {
      delayMs: cfg.resumeDelayMs,
      cooldownMs: cfg.resumeCooldownMs,
      maxResumes: cfg.maxResumes,
    };
  } else if (kind === "continue") {
    timing = {
      delayMs: cfg.continueDelayMs,
      cooldownMs: cfg.continueCooldownMs,
      maxResumes: cfg.maxContinues,
    };
  } else {
    timing = {
      delayMs: cfg.unfinishedDelayMs,
      cooldownMs: cfg.unfinishedCooldownMs,
      maxResumes: cfg.maxUnfinished,
    };
  }
  const decision = runtime.scheduler.onFailure({
    sessionId,
    turn,
    kind,
    delayMs: timing.delayMs,
    cooldownMs: timing.cooldownMs,
    maxResumes: timing.maxResumes,
    chainDelayMs: kind === "resume" ? chainDelayMs : 0,
  });
  if (decision.action === "skip") {
    if (decision.reason === "capacity") {
      // 容量饱和 = 新会话**永久**失去自动救援（除非旧会话释放），与 pending/配额/冷却
      // 那类一次性流控不同：淹没在 info 里就是静默失效。升 warn 且去重——饱和期间
      // 每条新会话都 skip，逐条刷屏没有增量信息；任一次 schedule 成功即回落再武装。
      if (!runtime.capacityWarned.value) {
        runtime.capacityWarned.value = true;
        console.warn(
          `[session-rescue] scheduler at capacity: new sessions will NOT be auto-rescued — all session records are suspended/pending until they free up`,
        );
      }
      return;
    }
    // skip（pending/配额/冷却）是正常流控，不是错误：log 级即可（旧用 error 级刷屏）。
    // 配额耗尽额外登记进 blocked 台账：客户端据此弹一次「自动救援已用尽」的升级提示
    // （此前这条只存在于 console，用户在界面上无从知晓为什么它不再救）。
    if (decision.reason === MAX_RESUMES_REASON) {
      runtime.blocked.set(sessionId, { kind, turn });
    }
    console.info(`[session-rescue] ${sessionId}: auto-${kind} skipped (${decision.reason})`);
    return;
  }
  runtime.capacityWarned.value = false;
  if (decision.chained) {
    console.info(
      `[session-rescue] ${sessionId}: chained failure at turn ${turn} (rescue-opened turn) — bypassing cooldown, re-scheduling in ${decision.delayMs}ms`,
    );
  } else {
    console.info(
      `[session-rescue] ${sessionId}: ${kind} trigger at turn ${turn} — auto-${kind} in ${decision.delayMs}ms`,
    );
  }
  const dispose = runtime.svc.timer.timeout(async () => {
    // 异步读前置（方案A）：await 落在 veto 之前，veto+fire 仍在同一同步块，原子不变量不破。
    // 设置现读：这一发从排期到这里隔着整个 delay 窗口。
    const check = await preFireCheckSafely(runtime, sessionId, turn, kind);
    if (check === undefined) {
      return;
    }
    if (!check.ready) {
      runtime.scheduler.settle(sessionId, "skipped");
      console.info(
        `[session-rescue] ${sessionId}: auto-${kind} vetoed at fire time (${check.reason})`,
      );
      return;
    }
    const current = check.agent;
    runtime.msgSeq.value += 1;
    try {
      // 官方 `followup(message: UserMessage)`（dsh-agent lib/types/runtime-types.d.ts）
      // 要求的正是官方消息形状：`id` 带类型品牌 `MessageId`（dsh-llm lib/types/brand.d.ts），
      // 只能由官方 `brandString` 送出（见文件头列出的 dsh-brand 值导入）；`source.kind` 由本包
      // 上方的 producer 声明进 `MessageSourceMap`——不再是本包自说自话的 `message: unknown`。
      current.followup({
        id: brandString<MessageId>(`${PLUGIN_NAME}-${Date.now()}-${runtime.msgSeq.value}`),
        role: "user",
        content: [{ type: "text", text }],
        source: { kind: RESCUE_SOURCE_KIND },
      });
      runtime.scheduler.settle(sessionId, "fired");
      console.info(`[session-rescue] ${sessionId}: auto-${kind} message sent`);
    } catch (error) {
      // gates-allow: 发送抛错（通常是传输/连接类瞬时问题）：不丢待办，挂起等待重连恢复，
      // 由 client 的 connection/reset 信号触发重新武装（聪明重试：断连窗口
      // 内不再空发，重连后按原 fireAt 剩余时间补发）。
      const pending = runtime.scheduler.suspendSession(sessionId);
      if (pending === null) {
        console.error(
          `[session-rescue] ${sessionId}: failed to send auto-${kind}: ${String(error)}`,
        );
      } else {
        pushSuspended(runtime, sessionId, pending);
        console.error(
          `[session-rescue] ${sessionId}: auto-${kind} send failed (${String(error)}) — pending preserved; will re-fire after connection/reset`,
        );
      }
    }
  }, decision.delayMs);
  runtime.scheduler.attachTimer(sessionId, dispose);
}

// ── 连接感知（dsh 0.1.2-alpha.2）：client 在 connection/reset 时通知"传输已
//    就绪"。host 曾挂起的自动续跑待办在此恢复并重新武装定时器。挂起发生在
//    fire 发送抛错（见 scheduleInjection）；client 侧仅做恢复方向（断连本身不臆测）。
//    恢复前过闸门（审查修正）：全局 enabled 或会话 disabled 时
//    丢弃快照（不补发）——被用户关闭的功能不得在重连后悄悄恢复执行。
//    两道闸门并成一个 `||` 而不是 if/else-if：可达性证明——`disabledSessions.add`
//    只发生在 toggle 的关闭支，而该支紧接着就 `dropSuspended(sessionId)`
//    （并 cancel 已武装定时器，之后该会话也不可能再产生快照），故「快照存在 &&
//    该会话已 disabled」在今日的装配线下不可达，独立分支的文案永远测不到。
//    合并后两条闸门逐项照旧生效。
function resumeAfterReconnect(runtime: ApplyRuntime): void {
  if (runtime.suspendedSnapshots.value.length === 0) {
    return;
  }
  const snapshots = runtime.suspendedSnapshots.value;
  runtime.suspendedSnapshots.value = [];
  const cfg = settingsOf(runtime.config);
  for (const item of snapshots) {
    // 跨版本脏快照的 kind 可能是空串（见 PendingRecord 的注释）。这里与两个读点同一条
    // 回落：不回落的话 textForKind 会在循环里抛错，把后面所有会话的补发一起带走。
    const pending = { ...item.pending, kind: rescueKindOf(item.pending.kind) };
    if (!cfg.enabled || runtime.disabledSessions.has(item.sessionId)) {
      // 闸门拦下 = 这次补发作废，调度器那位的 suspended 记录下来必须一起清掉。
      runtime.scheduler.releaseSuspended(item.sessionId);
      console.info(
        `[session-rescue] ${item.sessionId}: suspended auto-${pending.kind} dropped (disabled: plugin off or session toggle off)`,
      );
    } else {
      const text = textForKind(pending.kind, runtime.localeMessages());
      // 剩余时间走调度器注入时钟的 remainingMsFor(fireAt)（与 state 读取接口同一算式）：
      // `restorePending` 交回 true 即已把 pending 写进同一条记录，紧随其后的同步读
      // 不可能为空，所以这里不需要按会话再开一条读口。
      // restorePending 交回 false = 该会话此刻已有别的待办，这份快照就此作废：
      // 同样要释放，否则那条记录从此不可淘汰。
      if (runtime.scheduler.restorePending(item.sessionId, pending)) {
        const remaining = runtime.scheduler.remainingMsFor(pending.fireAt);
        runtime.msgSeq.value += 1;
        // 断连重发路径与 scheduleInjection 的 fire 路径同一形状：官方 `UserMessage.id` 要的是
        // 带 `brand` 标记的字符串类型（dsh-llm lib/types/brand.d.ts），只能由官方 `brandString`
        // 把那个普通串标成它。
        const msgId = brandString<MessageId>(
          `${PLUGIN_NAME}-${Date.now()}-${runtime.msgSeq.value}`,
        );
        const dispose = runtime.svc.timer.timeout(async () => {
          const check = await preFireCheckSafely(
            runtime,
            item.sessionId,
            pending.turn,
            pending.kind,
          );
          if (check === undefined) {
            return;
          }
          if (!check.ready) {
            runtime.scheduler.settle(item.sessionId, "skipped");
            console.info(
              `[session-rescue] ${item.sessionId}: auto-${pending.kind} vetoed at re-fire (${check.reason})`,
            );
            return;
          }
          const current = check.agent;
          try {
            current.followup({
              id: msgId,
              role: "user",
              content: [{ type: "text", text }],
              source: { kind: RESCUE_SOURCE_KIND },
            });
            runtime.scheduler.settle(item.sessionId, "fired");
            console.info(
              `[session-rescue] ${item.sessionId}: auto-${pending.kind} message sent after reconnect`,
            );
          } catch (error) {
            // gates-allow: 恢复后再次发送失败：再挂起一次，等下一次 connection/reset。
            const again = runtime.scheduler.suspendSession(item.sessionId);
            if (again === null) {
              console.error(
                `[session-rescue] ${item.sessionId}: failed to send auto-${pending.kind} after reconnect: ${String(error)}`,
              );
            } else {
              pushSuspended(runtime, item.sessionId, again);
              console.error(
                `[session-rescue] ${item.sessionId}: re-fire failed (${String(error)}) — preserved, waiting next reconnect`,
              );
            }
          }
        }, remaining);
        runtime.scheduler.attachTimer(item.sessionId, dispose);
      } else {
        // 该会话此刻已有别的待办 ⇒ 这份快照作废（不会静默：这条观察就是「为什么这次
        // 补发没了」的唯一线索）。作废即释放，否则 suspended 位会一直挂着，
        // 那条记录从此不可淘汰。
        console.info(
          `[session-rescue] ${item.sessionId}: suspended auto-${pending.kind} dropped (a newer pending is already armed)`,
        );
        runtime.scheduler.releaseSuspended(item.sessionId);
      }
    }
  }
}

/** 观察性兜底：疑似限流但被判永久 → 打日志 + 总线写入（误分类本身就是匹配器
 *  扩展的线索，signature 带上分类理由）。 */
function observeUnclassifiedFailure(
  runtime: ApplyRuntime,
  agent: RescueAgent,
  failure: LlmFailureLike,
  verdictReason: string,
  turn: number,
): void {
  const provider = failureProviderOf(runtime, agent);
  console.error(
    `[session-rescue] ${agent.id} (${provider ?? "?"}): failure looks rate-limit-ish but classified permanent (${verdictReason}) — matcher may need extension: ${stringifyValue(failure.message).slice(0, 160)}`,
  );
  reportLesson(runtime, {
    category: "unclassified-failure",
    signature: provider ?? "unknown",
    detail: failureText(failure),
    agent,
    turn,
    evidence: { reason: verdictReason },
  });
}

async function handleAgentError(runtime: ApplyRuntime, payload: AgentErrorPayload): Promise<void> {
  const { agent } = payload;
  if (!agent) {
    return;
  }
  const cfg = settingsOf(runtime.config);
  if (!cfg.enabled) {
    return;
  }
  const provider = failureProviderOf(runtime, agent);
  if (typeof provider === "string" && cfg.providerExcludes.includes(provider)) {
    return;
  }
  // 轮次号只收安全整数：`payload.turn` 是宿主载荷里的 number，`NaN`/`1.5` 都能过
  // `typeof === "number"`，而它会被写进调度器的 `lastHandledTurn`（比较用的是 `<=`，
  // 任何数与 NaN 比都判 false）——一旦写进 NaN，那条会话的「旧轮重放」闸门从此
  // 永久失效，重放的旧回合既能复位配额又能再排一次注入。缺失/坏形状落回 0（与迁移前
  // 同一降级方向），0 在判序里代表「无轮次信息」，不参与水位比较。
  const rawTurn = payload.turn;
  const turn = typeof rawTurn === "number" && Number.isSafeInteger(rawTurn) ? rawTurn : 0;
  // 官方 `agent/error` 的 `error` 位是 `unknown`（dsh-agent lib/types/runtime-types.d.ts，
  // 注记 "the failure, verbatim"）：抛出的可能是自带 `.failure` 的 `LlmError`，也可能是任何
  // 普通 Error（无 `.failure`），类型声明给不出形状 → 走本文件既有的守卫投影，不经断言。
  // `Record<string, unknown>` 交得进 `classifyFailure`/`looksRateLimitish`/`failureText`，
  // 是因为它们的入参本就是 `Partial<LlmFailure>`（`lib/failure-classify.ts` 的 `LlmFailureLike`，官方派生）——
  // 可选位在源里不存在即可，故这里不需要任何字段级重映射。
  const failure = failureFaceOf(payload.error);
  if (failure === null) {
    // error 既无 `.failure` 面、cause 链里也没有（普通 Error / 宿主自造的失败）：
    // 根本没有可分类的失败，一律永久、不注入。原先靠 classifyFailure 的 not-a-failure
    // 降级间接达成：写死在这一层之后，failureText 的入参就是**已确认在位**的对象，无需再防御。
    return;
  }
  const verdict = classifyFailure(failure);
  if (!verdict.transient) {
    // 观察性兜底：疑似限流但被判永久 → 打日志以便扩展匹配器。
    if (looksRateLimitish(failure)) {
      observeUnclassifiedFailure(runtime, agent, failure, verdict.reason, turn);
    }
    return;
  }

  // 总线写入：瞬时失败（限流/服务端/超时…）。signature = provider + 分类理由——
  // 同 provider 的同类瞬时失败反复发生（尤其 429 链）是最常见的高频教训。
  const signature = transientSignatureOf(provider, verdict.reason);
  reportLesson(runtime, {
    category: TRANSIENT_LESSON_CATEGORY,
    signature,
    detail: failureText(failure),
    agent,
    turn,
    evidence: { reason: verdict.reason },
  });
  // 同一处登记"待兑 pass"：本会话该 provider 之后真跑成功一次，才说明规则
  // （退避重试而非换路由/放弃）被遵守。与写入解耦——非根会话/已关会话同样记录下来，
  // 只是它们到不了成功信号（兑不出去，随会话 dispose 撤销）。
  rememberTransientFailure(runtime, {
    sessionId: agent.session.id,
    provider: providerKeyOf(runtime, agent),
    signature,
    cwd: agent.session.header?.cwd,
  });

  if (!isRootAgent(runtime, agent)) {
    return;
  }
  const sessionId = agent.session.id;
  if (runtime.disabledSessions.has(sessionId)) {
    return;
  }
  // 该回合的 opener：一次读，两位判定共用（两次独立倒扫会把同一份日志读两遍）。
  const opener = await openerKindOf(runtime, agent, turn);
  // goal 轮次不在这里让路：round driver 在 agent/error 上只 disarm、绝不自动重试
  // （其 README「No abnormal auto-retry」），排期侧一律让路等于这条失败回合永久没人收尾。
  // 让路/接管的判据在触发侧读它的停机位（见 goalTakeoverVerdict）。
  // Schedule 提醒回合不同：回合由官方定时任务开启，本插件无从判断这次失败该不该由自己
  // 续跑——提醒本身就是用户安排的动作，不是被打断的工作。官方 session-auto-resume 的
  // 恢复回合同策：它自己会在会话恢复时跟进，本插件再注一条就是两个续跑器抢同一回合。
  const driver = opener === null ? undefined : EXTERNAL_TURN_DRIVERS.get(opener);
  if (driver !== undefined) {
    console.info(
      `[session-rescue] ${sessionId}: turn ${turn} is ${driver.label}-driven — resume suppressed (${driver.owner} owns it)`,
    );
    return;
  }
  // 链式例外：失败轮由本插件上次 fire 开启 → 不受冷却拦截，改按
  // max(resumeDelayMs, chainResumeDelayMs) 重调度（跨出限流窗口）。
  // 曾经这里是 `|| CHAIN_RESUME_DELAY_MS_DEFAULT`：schema 的 min(1000) 让 0 不可表示
  // （行 config 与设置卡都过同一份 schema），右支永远走不到，留着反而暗示「0 有含义」。
  const chainDelayMs = opener === RESCUE_SOURCE_KIND ? cfg.chainResumeDelayMs : 0;
  scheduleInjection(runtime, {
    agent,
    turn,
    kind: "resume",
    text: runtime.localeMessages().resumeText,
    chainDelayMs,
  });
}

/** 回合终态处理的三道门：全局开关、是否根会话、该会话是否被关掉。
 *  交回解析后的设置快照（调用方接着用它判 cooldown/quota），任一闸门拦下则交回 null。 */
function idleRescueGates(
  runtime: ApplyRuntime,
  agent: RescueAgent,
  sessionId: string,
): ResolvedSettings | null {
  const cfg = settingsOf(runtime.config);
  if (!cfg.enabled || !isRootAgent(runtime, agent) || runtime.disabledSessions.has(sessionId)) {
    return null;
  }
  return cfg;
}

/** 旧轮重放闸门：登记「这一轮的终态已处理」。宿主在 `turn/start` 或 `turn/end` 写到磁盘
 *  失败时照样会发一次 `status→idle`，而读侧只能取「日志里最后一条 turn/end」——
 *  不挡就会为一条根本没跑的轮次复位配额，或为一条已经续写过的截断再排一次注入。
 *  返回 true = 这是比上次处理过的更旧的轮次，调用方整条丢弃。 */
function staleTurnReview(runtime: ApplyRuntime, sessionId: string, turn: number): boolean {
  if (runtime.scheduler.noteTurnHandled(sessionId, turn)) {
    return false;
  }
  console.info(`[session-rescue] ${sessionId}: stale turn review (turn ${String(turn)}) skipped`);
  return true;
}

/** agent/status 处理器（回合终态：max-tokens→continue，completed→unfinished/配额恢复）。 */
interface CompletedTurnOptions {
  turn: number;
  openTodos: number | null;
  todoUpdatedInTurn: boolean;
  awaitsUser: boolean;
  /** 该回合由外部驱动者开启时给出它的归属；null = 用户/本插件开的回合。 */
  externalDriver: ExternalTurnDriver | null;
}

function handleCompletedTurn(
  runtime: ApplyRuntime,
  agent: RescueAgent,
  cfg: ResolvedSettings,
  sessionId: string,
  opts: CompletedTurnOptions,
): void {
  // completed：先重置失败配额——失败序列已断（A）。配额恢复即撤掉 blocked 位
  // （客户端的升级提示按「出现一次」去重，位撤掉后下次耗尽会再报一次）。
  runtime.blocked.delete(sessionId);
  runtime.scheduler.onSuccess(sessionId);
  // 同一个成功信号也是 lesson-loop 的 pass：瞬时失败发生过、之后同 provider 的请求
  // 真的跑完了整个回合 → 退避重试这条规则被遵守。必须在下面的清单/开关判定**之前**
  // 兑——那几项与"这一轮有没有跑成功"无关，提前 return 会把观测整批吞掉。
  emitTransientPasses(runtime, agent);

  // 清单从未写过（null）→ 无从判断；写过但属更早回合 → 陈旧，不据此触发。
  if (opts.openTodos === null || !opts.todoUpdatedInTurn) {
    return;
  }
  if (opts.openTodos === 0) {
    // 补跑配额恢复，blocked 位一并撤掉。
    runtime.blocked.delete(sessionId);
    runtime.scheduler.onTodosClosed(sessionId);
    return;
  }
  // 未闭合但需抑制：模型在等用户 / 回合由 goal 轮次驱动 / 开关关闭。
  if (!cfg.resumeOnOpenTodos) {
    return;
  }
  if (opts.awaitsUser) {
    return;
  }
  // 官方 Schedule / session-auto-resume 开的回合同理：驱动方自己收口，它带来的未闭合
  // 待办不该被读成「模型自己撂下没做完」。goal 轮不在此列——让路/接管由触发侧判
  // driver 的停机位。
  if (opts.externalDriver !== null) {
    return;
  }
  // 总线写入：带着未闭合待办结束回合（等用户/goal/schedule 驱动的合法收尾不计）。
  const messages = runtime.localeMessages();
  reportLesson(runtime, {
    category: "unfinished-turn",
    signature: "open-todos",
    detail: messages.unfinishedLessonDetail.replaceAll("{count}", String(opts.openTodos)),
    agent,
    turn: opts.turn,
    evidence: { openTodos: opts.openTodos },
  });
  scheduleInjection(runtime, {
    agent,
    turn: opts.turn,
    kind: "unfinished",
    text: messages.unfinishedText,
  });
}

/** 外部驱动者：opener 命中按它查；窗口未命中时用复盘事实里的 schedule 位兜底。 */
export function externalDriverOf(
  opener: string | null,
  scheduleDrivenTurn: boolean,
): ExternalTurnDriver | undefined {
  const kind = opener ?? (scheduleDrivenTurn ? SCHEDULE_SOURCE_KIND : null);
  return kind === null ? undefined : EXTERNAL_TURN_DRIVERS.get(kind);
}

/** 读本轮 opener：投影态命中直接用，窗口未命中才回退事件全量扫描。 */
async function resolveTurnOpener(
  runtime: ApplyRuntime,
  agent: RescueAgent,
  facts: Parameters<typeof turnOpenerKind>[0] | undefined,
  turn: number,
): Promise<string | null> {
  const projected = facts === undefined ? undefined : turnOpenerKind(facts, turn);
  if (projected !== undefined) {
    return projected;
  }
  return scanOpenerKind(await readEvents(runtime, agent.session), turn);
}

async function handleAgentStatus(
  runtime: ApplyRuntime,
  payload: AgentStatusPayload | null | undefined,
): Promise<void> {
  if (payload === null || payload === undefined) {
    return;
  }
  if (payload.status !== "idle") {
    return;
  }
  const { agent } = payload;
  if (!agent) {
    return;
  }
  // 请求级重试计数是「同一回合内」的量：回合统一处理（status→idle）= 请求周期结束
  // （重试循环内 status 恒为 running，不会误重置），此处重置该会话计数——放在
  // root/disabled/review 判定之前，任何 idle 都清，兼防 Map 随会话增长泄漏。
  // 不重置的后果：长跑会话把零星 429 累加到 requestRetryMax 后，本阶梯对之后的失败
  // 一律按终态收束。与下面 disabledSessions / scheduler 对同一值的用法同一信任档，
  // 不再单设 typeof 守卫。
  const sessionId = agent.session.id;
  runtime.requestRetryCounts.delete(sessionId);
  const cfg = idleRescueGates(runtime, agent, sessionId);
  if (cfg === null) {
    return;
  }

  // 投影态读一次，review 与 opener 两位共用：两次独立读会把同一份 schema 校验跑两遍，
  // 也会让「装载期只读投影」的判据多记一笔。
  const facts = factsOf(runtime, agent.session);
  const review = await reviewOf(runtime, agent, facts);
  if (review.lastTurn === null) {
    return;
  }
  if (staleTurnReview(runtime, sessionId, review.lastTurn)) {
    return;
  }

  // `aborted`（用户/父级/hook 中止）与 `interrupted`（崩溃孤儿回合的修复闭合标记，由
  // agent-loop resume 追加、loop 运行中从不发射——宿主 `TurnEndReasonMap` 的原文即
  // "closed after the fact"）都不调度也不重置配额（不消耗、不恢复，原样保留），并且要在
  // max-tokens 那一档之前统一处理。判只能落在这里：turn/end 到此刻才写到磁盘，从
  // agent/error 的事件里扫它是空扫。下面 `!== "completed"` 那一档今天也会把这两种 reason
  // 挡回去，所以这一支不是唯一闸门——留着它是因为「这两种终态不注入」要显式成立，
  // 靠下一档的顺带效果会在取值名单被改动时静默失效。
  if (review.lastReasonKind === "aborted" || review.lastReasonKind === "interrupted") {
    return;
  }

  // 外部驱动者判定一次读、两条分支共用：opener 在事件流里署名，facts 里的
  // scheduleDrivenTurn 只覆盖 schedule 一种，留着它作回退（opener 窗口未命中时仍能识别）。
  // facts 是上面 reviewOf 已经过 schema 的那一份；窗口未命中才回退全量扫描。
  const opener = await resolveTurnOpener(runtime, agent, facts, review.lastTurn);
  const externalDriver = externalDriverOf(opener, review.scheduleDrivenTurn);

  if (review.lastReasonKind === "max-tokens") {
    if (externalDriver !== undefined) {
      console.info(
        `[session-rescue] ${sessionId}: turn ${review.lastTurn} is ${externalDriver.label}-driven — continue suppressed`,
      );
      return;
    }
    // 文案一次取全：这一分支要用两处（lesson detail + 续跑正文），拆成两次调用
    // 只会让同一回合里读两遍同一张表。
    const messages = runtime.localeMessages();
    // 总线写入：输出截断（provider 维度签名——长输出任务撞顶是可改进的工作方式问题）。
    reportLesson(runtime, {
      category: "max-tokens",
      signature: agent.options?.provider ?? "unknown",
      detail: messages.maxTokensLessonDetail,
      agent,
      turn: review.lastTurn,
    });
    scheduleInjection(runtime, {
      agent,
      turn: review.lastTurn,
      kind: "continue",
      text: messages.continueText,
    });
    return;
  }
  if (review.lastReasonKind !== "completed") {
    return;
  }
  handleCompletedTurn(runtime, agent, cfg, sessionId, {
    turn: review.lastTurn,
    openTodos: review.openTodos,
    todoUpdatedInTurn: review.todoUpdatedInTurn,
    awaitsUser: review.awaitsUser,
    externalDriver: externalDriver ?? null,
  });
}

/** steer 的开放回合判据簇：交回否决理由，null = 可以 steer。从 handleTurnStopping
 *  拆出（complexity 门）：主函数只留开关与配额闸门，判据本体在这里逐项给因。 */
async function steerReviewVerdict(
  runtime: ApplyRuntime,
  agent: RescueAgent,
  review: OpenTurnReview,
  turn: number,
): Promise<string | null> {
  if (review.turn === null || review.turn !== turn) {
    return "turn-mismatch";
  }
  if (review.openTodos === null || review.openTodos === 0 || !review.todoUpdatedInTurn) {
    return "open-todos";
  }
  if (review.awaitsUser) {
    return "awaits-user";
  }
  const opener = await openerKindOf(runtime, agent, review.turn);
  // opener 窗口没命中时退回复盘事实：schedule 的判据两侧同源，这一支是兜底。
  const driver = externalDriverOf(opener, review.scheduleDrivenTurn);
  if (driver !== undefined) {
    return `${driver.label}-driven`;
  }
  if (opener === GOAL_SOURCE_KIND) {
    return "goal-driven";
  }
  return null;
}

/**
 * agent/turn-stopping（serial）：steer 续跑模式——回合将收尾、开放回合自己写的清单
 * 仍有未闭合项时，经 `agent.steer(...)` 注入一条 steering 消息让**同一回合**继续，
 * 而不是收尾后再 followup 开新回合（与 unfinished 注入互补：steer 在边界之前拦下，
 * 回合根本不结束，unfinished 那条路自然不再触发）。
 *
 * 判据与 unfinished 注入同向：全局开关、steerMode（默认关）、根会话、每会话开关、
 * 调度器无已武装待办、补跑配额可用（steer 消耗 counts.unfinished，与 unfinished
 * 注入共轨——配额耗尽即不再 steer，回合照常收尾）。开放回合的复盘读事件流本体
 * （reviewOpenTurn）：此刻本回合还没有 turn/end，reviewLastTurn 那套读法够不着。
 * goal 轮让路：round driver 在 driving 时有自己的续轮机制，steer 插进去会打架。
 */
async function handleTurnStopping(
  runtime: ApplyRuntime,
  payload: TurnStoppingPayload,
): Promise<void> {
  const { agent } = payload;
  if (!agent || payload.signal?.aborted === true) {
    return;
  }
  const cfg = settingsOf(runtime.config);
  if (!cfg.enabled || !cfg.unfinishedSteerMode) {
    return;
  }
  if (!isRootAgent(runtime, agent)) {
    return;
  }
  const sessionId = agent.session.id;
  if (runtime.disabledSessions.has(sessionId) || runtime.scheduler.hasPending(sessionId)) {
    return;
  }
  const review = reviewOpenTurn(await readEvents(runtime, agent.session));
  if (review === null) {
    return;
  }
  const turn =
    typeof payload.turn === "number" && Number.isSafeInteger(payload.turn) ? payload.turn : 0;
  const veto = await steerReviewVerdict(runtime, agent, review, turn);
  if (veto !== null) {
    console.info(`[session-rescue] ${sessionId}: steer vetoed (${veto})`);
    return;
  }
  if (!runtime.scheduler.consumeUnfinishedQuota(sessionId, cfg.maxUnfinished)) {
    console.info(`[session-rescue] ${sessionId}: steer skipped (max-unfinished) — turn will close`);
    return;
  }
  runtime.msgSeq.value += 1;
  try {
    // steer 与 followup 同一消息形状（官方 `steer(input: UserMessage)`）；
    // source.kind 与注入同源，客户端照 inject 行渲染。
    agent.steer({
      id: brandString<MessageId>(`${PLUGIN_NAME}-${Date.now()}-${runtime.msgSeq.value}`),
      role: "user",
      content: [{ type: "text", text: runtime.localeMessages().steerUnfinishedText }],
      source: { kind: RESCUE_SOURCE_KIND },
    });
    console.info(
      `[session-rescue] ${sessionId}: steer at turn ${String(turn)} (open todos) — continuing in-turn`,
    );
  } catch (error) {
    // gates-allow: steer 失败的出口是日志；这一趟没有调用方等返回值
    console.error(`[session-rescue] ${sessionId}: steer failed: ${String(error)}`);
  }
}

// ── 官方 llm-retry 策略读写通道 ────────────────────────────────────────────
// 背景：pi-ai 对 429+insufficient_quota 归码 QUOTA（官方测试锁定语义），
// 默认 retryableCodes 不含 QUOTA → llm-retry 放行 → 请求级 5 次瞬发耗尽 →
// 回合失败。此通道把官方 provider 级 retryPolicy 配置表暴露到本插件设置卡：
// GET 列出 llm-pi-ai 全部 providers 与当前策略摘要；POST 按 preset 经
// settings.mutate 写到磁盘（validator 在写处把关，坏值 settings-rejected）。
// preset → 官方 RetryPolicyConfig（z.union([normal, always])）：
//   default   → 显式写官方默认对象（normal 5 次，码表 EMPTY_RESPONSE/INVALID_TOOL_ARGUMENTS/
//               RATE_LIMIT/SERVER/TIMEOUT/TRANSPORT，500ms→10s；不再 unset，理由见
//               OFFICIAL_DEFAULT_RETRY_POLICY 处的注释）
//   enhanced  → 合并 QUOTA 等预设码；mode/maxRetries/backoff 沿用用户现行策略（不盖掉宿主 RetryPolicyEditor 的调参）
//   always    → 官方无限重试（until success/cancellation/disposal）+ 5s→60s
//   off       → normal maxRetries:0（码表非空校验所迫带单 RATE_LIMIT 占位）
//
// 用 Map 而不是字面量 Record：preset 名来自 POST body（不可信输入），
// `RETRY_PRESETS["constructor"]` / `["toString"]` / `["__proto__"]` 在对象表上
// 都**不是** undefined —— 400 闸门被原型键绕过，`value: undefined` 被发给
// settings.mutate 并回 200。Map.get 只看自有条目，原型链无从命中。
//
// default 档显式写官方默认对象而不是 unset：0.2.2-rc.1 的 settings 把 user section
// 持久化进 profile 的 patch 文档，与行配置同源，unset 是对文档删路径——会把插件
// 接管之前手写的 retryPolicy 一并删掉（实测 sensenova 的 normal/10 自定义码表整块
// 消失）。显式写默认值的代价：官方将来调默认时该 provider 不自动跟随，需重存一次。
// 取值是 @deepseek-ai/dsh-llm lib/src/retry-policy.ts 的 DEFAULT_MAX_RETRIES=5、
// DEFAULT_RETRYABLE_CODES、DEFAULT_INITIAL_DELAY_MS=500、DEFAULT_MAX_DELAY_MS=10s、
// DEFAULT_JITTER_RATIO=0.1 的现量。
interface RetryPreset {
  readonly op: "set";
  readonly value: Record<string, unknown>;
  /** 写入前把现行 retryableCodes 并进来，而不是整表替换（enhanced 用）。 */
  readonly mergeCodes?: boolean;
}

const RETRY_PRESETS = new Map<string, RetryPreset>([
  ["default", { op: "set", value: OFFICIAL_DEFAULT_RETRY_POLICY }],
  [
    "enhanced",
    {
      op: "set",
      mergeCodes: true,
      value: {
        retryableCodes: [
          "EMPTY_RESPONSE",
          "INVALID_TOOL_ARGUMENTS",
          "RATE_LIMIT",
          "SERVER",
          "TIMEOUT",
          "TRANSPORT",
          "QUOTA",
        ],
      },
    },
  ],
  [
    "always",
    {
      op: "set",
      value: {
        mode: "always",
        backoff: { initialDelayMs: 5000, maxDelayMs: 60_000, jitterRatio: 0.2 },
      },
    },
  ],
  [
    "off",
    {
      op: "set",
      value: {
        mode: "normal",
        maxRetries: 0,
        retryableCodes: ["RATE_LIMIT"],
        backoff: { initialDelayMs: 1000, maxDelayMs: 1000, jitterRatio: 0 },
      },
    },
  ],
]);

/** custom 请求的码表入参：非数组/含非字符串/含空项 → null（写侧回 400）；重复项去重。 */
function parseRequestedRetryCodes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const codes: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      return null;
    }
    const code = item.trim();
    if (code === "") {
      return null;
    }
    if (!codes.includes(code)) {
      codes.push(code);
    }
  }
  return codes;
}

/** custom：只替换码表；mode/maxRetries/backoff 沿用现行策略（缺省回官方默认）。 */
function customPolicyValue(
  codes: readonly string[],
  currentPolicy: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const mode = currentPolicy?.["mode"] === "always" ? "always" : "normal";
  const backoff = isRecord(currentPolicy?.["backoff"])
    ? { ...currentPolicy["backoff"] }
    : { ...OFFICIAL_DEFAULT_BACKOFF };
  if (mode === "always") {
    return { mode, retryableCodes: [...codes], backoff };
  }
  const rawMaxRetries = currentPolicy?.["maxRetries"];
  const maxRetries =
    typeof rawMaxRetries === "number" && Number.isSafeInteger(rawMaxRetries) && rawMaxRetries >= 0
      ? rawMaxRetries
      : 5;
  return { mode, maxRetries, retryableCodes: [...codes], backoff };
}

/** enhanced：预设码在前、现行自定义码追加在后（不删任何一边）；mode/maxRetries/backoff
 *  沿用现行策略（缺省回官方默认），不盖掉用户在宿主 RetryPolicyEditor 里调的次数与等待。 */
function mergedPresetValue(
  preset: RetryPreset,
  currentPolicy: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const merged = retryCodesOf(preset.value["retryableCodes"]);
  for (const code of retryCodesOf(currentPolicy?.["retryableCodes"])) {
    if (!merged.includes(code)) {
      merged.push(code);
    }
  }
  return customPolicyValue(merged, currentPolicy);
}

interface RetryPolicyApplied {
  readonly value: Record<string, unknown>;
}

interface RetryPolicyRejected {
  readonly error: string;
}

type RetryPolicyResolution = RetryPolicyApplied | RetryPolicyRejected;

/** preset/custom → 待写入的 retryPolicy 值；错误只回文案，HTTP 状态码由调用方统一给 400。 */
function resolveRequestedPolicy(
  preset: string,
  rawCodes: unknown,
  currentPolicy: Record<string, unknown> | undefined,
): RetryPolicyResolution {
  if (preset === "custom") {
    const codes = parseRequestedRetryCodes(rawCodes);
    if (codes === null) {
      return {
        error: "retryableCodes must be a non-empty array of non-empty strings",
      };
    }
    return { value: customPolicyValue(codes, currentPolicy) };
  }
  const mapped = RETRY_PRESETS.get(preset);
  if (mapped === undefined) {
    return { error: `unknown preset: ${preset}` };
  }
  return {
    value: mapped.mergeCodes === true ? mergedPresetValue(mapped, currentPolicy) : mapped.value,
  };
}

/** `/state` 的会话表：调度器快照、禁用位与挂起待办三者的合并投影。 */
function stateSessionsOf(runtime: ApplyRuntime): Record<string, unknown> {
  const { scheduler, disabledSessions, suspendedSnapshots } = runtime;
  const snap = scheduler.stateSnapshot();
  // 会话 id 是外部可影响的字符串（宿主生成的 id 之外，toggle 把请求体里的 sessionId
  // 原样记进 disabledSessions）。在普通对象上 `table[id] = …` 遇到 `__proto__` 这个键命中的是
  // 原型 setter：那一行既不进快照，又把整张表的原型换成一条会话记录。合并层因此按 Map
  // 记录下来，只在最后一次性交出一个普通对象给序列化；`scheduler.stateSnapshot()` 的键只来自
  // 宿主会话 id（客户端传的 id 进不了调度器台账），不经过这条处理外部字符串的路径。
  const byId = new Map<string, Record<string, unknown>>(
    Object.entries(snap).map(([id, rec]) => [
      id,
      {
        ...rec,
        disabled: disabledSessions.has(id),
        // 配额耗尽位（客户端升级提示的来源）：有记录才写，缺位即「没有在报耗尽」。
        ...(runtime.blocked.has(id) ? { blocked: runtime.blocked.get(id) } : {}),
      },
    ]),
  );
  for (const id of disabledSessions) {
    if (!byId.has(id)) {
      byId.set(id, { count: 0, lastFireAt: 0, pending: null, disabled: true });
    }
  }
  // 挂起中的待办并入 state：断连窗口里 UI 也要看得到横幅并可取消，否则用户对
  // 「已挂起待重连」的续跑既不知情也无法干预。
  // 这里**按调度器行**遍历，而不是按快照补一行：挂起中的记录不可被淘汰
  // （lib/resume-scheduler.ts 的 suspended 位），欠补发的会话必定已经在表里。
  const owedById = new Map<string, PendingRecord>(
    suspendedSnapshots.value.map((item) => [item.sessionId, item.pending]),
  );
  for (const [id, rec] of byId) {
    const owed = owedById.get(id);
    if (owed !== undefined) {
      byId.set(id, {
        ...rec,
        pending: {
          turn: owed.turn,
          kind: owed.kind,
          fireAt: owed.fireAt,
          // 走调度器注入时钟（与 scheduler.remainingMs 同源），不直调 Date.now()
          // 致 UI 倒计时与真实 fire 时刻漂移。
          remainingMs: scheduler.remainingMsFor(owed.fireAt),
          chained: owed.chained === true,
          suspended: true,
        },
        disabled: disabledSessions.has(id),
      });
    }
  }
  return Object.fromEntries(byId);
}

function reserveDisabledSlot(
  runtime: ApplyRuntime,
  disabledSessions: Set<string>,
  sessionId: string,
): boolean {
  if (disabledSessions.size < MAX_DISABLED_SESSIONS || disabledSessions.has(sessionId)) {
    return true;
  }
  for (const candidateId of disabledSessions) {
    if (findAgent(runtime, candidateId) === null) {
      disabledSessions.delete(candidateId);
      runtime.scheduler.cancel(candidateId);
      dropSuspended(runtime, candidateId);
      return true;
    }
  }
  return false;
}

/** 两条会话动作共用的缺参文案。 */
const MISSING_SESSION_ID = "missing sessionId";

/** 官方 Typert Remote 的服务键（= 线上命名空间）。 */
export const RESCUE_REMOTE_NAMESPACE = "sessionRescue";

/**
 * 设置卡读取接口（官方 Typert Remote）：七条方法，取代原先的 HTTP 端点（旧数据那一栏已删除）。
 * `reask` 是宿主侧停止重问：客户端 prompt 只有 queue/steer，无法把消息放到 next-turn 队首。
 */
export class SessionRescueRemoteService extends TypertRemoteService {
  private readonly runtime: ApplyRuntime;

  public constructor(ctx: Context, runtime: ApplyRuntime) {
    super(ctx, RESCUE_REMOTE_NAMESPACE);
    this.runtime = runtime;
  }

  public state(): { ok: true; sessions: Record<string, unknown> } {
    return { ok: true, sessions: stateSessionsOf(this.runtime) };
  }

  public cancel(request: { sessionId: string }): Record<string, unknown> {
    const sessionId =
      isRecord(request) && typeof request.sessionId === "string" ? request.sessionId : "";
    if (sessionId === "") {
      return { ok: false, error: MISSING_SESSION_ID, status: 400 };
    }
    const sched = this.runtime.scheduler.cancel(sessionId);
    const dropped = dropSuspended(this.runtime, sessionId);
    return dropped === null
      ? { ok: true, ...sched }
      : { ok: true, cancelled: true, turn: dropped.turn };
  }

  public toggle(request: { sessionId: string }): Record<string, unknown> {
    const sessionId =
      isRecord(request) && typeof request.sessionId === "string" ? request.sessionId : "";
    if (sessionId === "") {
      return { ok: false, error: MISSING_SESSION_ID, status: 400 };
    }
    const { disabledSessions } = this.runtime;
    if (disabledSessions.has(sessionId)) {
      disabledSessions.delete(sessionId);
    } else {
      if (!reserveDisabledSlot(this.runtime, disabledSessions, sessionId)) {
        return {
          ok: false,
          error: "per-session toggle ledger is full (no dead session to evict)",
          status: 409,
        };
      }
      disabledSessions.add(sessionId);
      // 会话被用户关掉：耗尽提示随之撤掉（关掉的会话不再需要「为什么不在救」的解释）。
      this.runtime.blocked.delete(sessionId);
      this.runtime.scheduler.cancel(sessionId);
      dropSuspended(this.runtime, sessionId);
    }
    return { ok: true, disabled: disabledSessions.has(sessionId) };
  }

  public resume(): { ok: true; restored: number } {
    const restored = this.runtime.suspendedSnapshots.value.length;
    resumeAfterReconnect(this.runtime);
    return { ok: true, restored };
  }

  /**
   * 停止并重问：cancel(keepInbox) → inbox.prepend(next-turn) → 唤醒。
   * `requestId` 由客户端在同一次操作的重试里复用；宿主只记成功插入过的身份，
   * 因此「宿主已插入但响应丢失」的重试不会变成两条。
   */
  public reask(request: {
    sessionId: string;
    text: string;
    requestId: string;
  }): Record<string, unknown> {
    const body: Record<string, unknown> = isRecord(request) ? request : {};
    const sessionId = typeof body["sessionId"] === "string" ? body["sessionId"].trim() : "";
    const text = typeof body["text"] === "string" ? body["text"] : "";
    const requestId = typeof body["requestId"] === "string" ? body["requestId"].trim() : "";
    if (sessionId === "" || text.trim() === "" || requestId === "") {
      return { ok: false, error: "sessionId, text and requestId required", status: 400 };
    }
    if (this.runtime.reaskSeen.has(sessionId, requestId)) {
      return { ok: true, duplicate: true };
    }
    const agent = findAgent(this.runtime, sessionId);
    if (agent === null) {
      return { ok: false, error: "session-unavailable", status: 404 };
    }
    const result = performHostReask(agent, text, () => {
      this.runtime.msgSeq.value += 1;
      return brandString<MessageId>(
        `${PLUGIN_NAME}-reask-${Date.now()}-${this.runtime.msgSeq.value}`,
      );
    });
    if (!result.ok) {
      return { ok: false, error: result.error, status: 500 };
    }
    this.runtime.reaskSeen.add(sessionId, requestId);
    return result.warning === undefined ? { ok: true } : { ok: true, warning: result.warning };
  }

  public retryProviders(): Record<string, unknown> {
    const providers = retryProviderSources(this.runtime);
    if (providers === null) {
      return { ok: false, error: "llm settings unavailable", status: 503 };
    }
    const list: {
      provider: string;
      mode: string;
      maxRetries: number;
      hasQuota: boolean;
      retryableCodes: string[];
    }[] = [];
    for (const source of providers.values()) {
      const rp = source.retryPolicy;
      const rpRec = isRecord(rp) ? rp : undefined;
      const mode = typeof rpRec?.["mode"] === "string" ? rpRec["mode"] : "normal";
      const maxRetries = typeof rpRec?.["maxRetries"] === "number" ? rpRec["maxRetries"] : 5;
      const codes = retryCodesOf(rpRec?.["retryableCodes"]);
      list.push({
        provider: source.provider,
        mode,
        maxRetries,
        hasQuota: codes.includes("QUOTA"),
        retryableCodes: codes,
      });
    }
    list.sort((left, right) => left.provider.localeCompare(right.provider));
    return { ok: true, providers: list };
  }

  public async retryPolicy(request: {
    provider: string;
    preset: string;
    retryableCodes?: unknown;
  }): Promise<Record<string, unknown>> {
    const body: Record<string, unknown> = isRecord(request) ? request : {};
    const provider = typeof body["provider"] === "string" ? body["provider"] : "";
    const preset = typeof body["preset"] === "string" ? body["preset"] : "";
    if (provider === "" || preset === "") {
      return { ok: false, error: "provider and preset required", status: 400 };
    }
    const known = retryProviderSources(this.runtime);
    const source = known?.get(provider);
    if (source === undefined) {
      return { ok: false, error: "unknown provider", status: 400 };
    }
    const currentPolicy = isRecord(source.retryPolicy) ? source.retryPolicy : undefined;
    const resolved = resolveRequestedPolicy(preset, body["retryableCodes"], currentPolicy);
    if ("error" in resolved) {
      return { ok: false, error: resolved.error, status: 400 };
    }
    const op: SettingsPathOp = {
      op: "set",
      path: [...source.path],
      value: resolved.value,
    };
    const targetRevision = this.runtime.svc.settings
      .describe()
      .find((row) => row.ns === source.ns)?.revision;
    const expectedRevision = typeof targetRevision === "number" ? targetRevision : undefined;
    try {
      await this.runtime.svc.settings.mutate(source.ns, [op], expectedRevision);
      return { ok: true, provider, preset };
    } catch (error: unknown) {
      if (isSettingsConflict(error)) {
        return { ok: false, error: "settings-revision-conflict", status: 409 };
      }
      console.error(`[session-rescue] retry-policy mutate failed (${provider}/${preset}):`, error);
      return { ok: false, error: errorText(error), status: 500 };
    }
  }
}

markRemote(SessionRescueRemoteService.prototype, "state");
markRemote(SessionRescueRemoteService.prototype, "cancel");
markRemote(SessionRescueRemoteService.prototype, "toggle");
markRemote(SessionRescueRemoteService.prototype, "resume");
markRemote(SessionRescueRemoteService.prototype, "reask");
markRemote(SessionRescueRemoteService.prototype, "retryProviders");
markRemote(SessionRescueRemoteService.prototype, "retryPolicy");

/** 注册读取接口（构造即注册）；替身上下文没有注册口时只少掉这一栏。 */
export function installSessionRescueRemote(ctx: HostCtx, runtime: ApplyRuntime): boolean {
  // `HostCtx` 现在带可选的 reflect（单实例锁要用），所以这一处可以按成员读。
  if (!isRecord(ctx) || !isRecord(ctx.reflect) || typeof ctx.reflect.provide !== "function") {
    return false;
  }
  // oxlint-disable-next-line eslint/no-new, typescript/no-unsafe-type-assertion -- 构造即注册；HostCtx 是 apply 上下文的结构投影，Service 构造只读 reflect/provide
  new SessionRescueRemoteService(ctx as never, runtime);
  return true;
}

// ── 插件体 ─────────────────────────────────────────────────────────────────

/** 交进 apply 的那份配置：0.1.7 起每个 `.volatile()` 字段是一枚 **Volatile 引用**
 *  而不是值快照（读当前值一律 `.get()`，设置卡改完下一次读即生效，不必重载插件）。
 *  同一份 `Config` schema 也用于校验 loader 行 config（组合包层/用户层行的 `config:`），
 *  cordis 装载期按 `.default()` 填齐后交进来。
 *  优先级：settings 运行时值（设置卡）> 行 config > schema 的 `.default()`。 */
export interface PluginConfig {
  enabled: Volatile<boolean>;
  providerExcludes: Volatile<string[]>;
  resumeDelayMs: Volatile<number>;
  resumeCooldownMs: Volatile<number>;
  maxResumes: Volatile<number>;
  chainResumeDelayMs: Volatile<number>;
  continueDelayMs: Volatile<number>;
  continueCooldownMs: Volatile<number>;
  maxContinues: Volatile<number>;
  resumeOnOpenTodos: Volatile<boolean>;
  unfinishedDelayMs: Volatile<number>;
  unfinishedCooldownMs: Volatile<number>;
  maxUnfinished: Volatile<number>;
  /** steer 续跑开关（默认关）：回合将收尾、开放回合清单未闭合时经 agent.steer 同回合
   *  续做，而不是收尾后再 followup。消耗 counts.unfinished 配额（防失控同轨）。 */
  unfinishedSteerMode: Volatile<boolean>;
  /** 部署值：请求级 429 自动重试的次数上限（非 volatile ⇒ 不进设置卡）。 */
  requestRetryMax: number;
  /** 部署值：退避阶梯毫秒数；数组是整体替换，行 config 要给完整的一份。 */
  requestRetryBackoffMs: readonly number[];
  /** 部署值：愿意代等的上限毫秒数（= 阶梯封顶），provider Retry-After 超过即交回 llm-retry。 */
  requestRetryBackoffCapMs: number;
}

/** 设置面（= profile 条目 `session-rescue` 的可编辑表单，见 cordis.patch.yml）与
 *  loader 行 config 共用同一 schema（唯一来源，防漂移）。
 *
 *  当前迁移要点（两处都是**静默失效**，写错不报错，而本包失效的代价是续跑哑掉）：
 *   - `.volatile()` 决定字段是否进设置表单。宿主 `describe()` 只投影 volatile 字段
 *     （packages/settings/settings/src/schema.ts 的 volatileForm），全漏标则整条被跳过
 *     （settings/src/index.ts）、写入抛 `has no volatile fields`（同文件）。
 *     十四项全是本卡的可编辑项，一个都不能漏（见 test/host.test.ts 的投影验收）。
 *   - `settings.register(ns, schema, { base })` 的「底座」层已被宿主移除：原 BUILTIN_BASE
 *     逐字段落成下面的 `.default()`（同值同源，cordis 装载期按它校验行 config 并填默认，
 *     再把 volatile 字段包成引用交给 apply）。
 *   - 数组字段（providerExcludes）由 `.default([])` 承载缺省，写入按整表替换（与旧 base
 *     层的数组语义一致，卡片侧也是整表写回）。
 *  ⚠ 下面每个数值都是**延迟/冷却/配额**语义（见文件头不变量），改默认等于改调度行为。 */
const configSchema = Schema.object({
  enabled: Schema.boolean().default(true).volatile(),
  providerExcludes: Schema.array(String).default([]).volatile(),
  resumeDelayMs: Schema.natural().min(1000).max(300_000).default(10_000).volatile(),
  resumeCooldownMs: Schema.natural().min(5000).max(3_600_000).default(120_000).volatile(),
  maxResumes: Schema.natural().min(0).max(20).default(3).volatile(),
  chainResumeDelayMs: Schema.natural()
    .min(1000)
    .max(300_000)
    .default(CHAIN_RESUME_DELAY_MS_DEFAULT)
    .volatile(),
  continueDelayMs: Schema.natural().min(500).max(300_000).default(3000).volatile(),
  continueCooldownMs: Schema.natural().min(5000).max(3_600_000).default(60_000).volatile(),
  maxContinues: Schema.natural().min(0).max(20).default(3).volatile(),
  resumeOnOpenTodos: Schema.boolean().default(true).volatile(),
  unfinishedDelayMs: Schema.natural().min(1000).max(300_000).default(5000).volatile(),
  unfinishedCooldownMs: Schema.natural().min(5000).max(3_600_000).default(120_000).volatile(),
  maxUnfinished: Schema.natural().min(0).max(20).default(2).volatile(),
  // steer 续跑默认关：它在回合收尾边界上改写宿主行为（turn-stopping + steer），风险
  // 面比三类注入宽（实验包 hooks-claude-code 用同一点位时自留了「必须自限」的 TODO），
  // 配额与 unfinished 注入共轨兜住连跑；默认交给用户显式打开。
  unfinishedSteerMode: Schema.boolean().default(false).volatile(),
  // 请求级 429 重试的三枚部署值。刻意不标 volatile —— 它们是「两部署可能想设不同
  // 值」的调优参数（官方 config.md:78-92），不是用户随时翻的开关，因此不进设置卡；
  // 默认与旧模块常量同值，行为冻结由 test/host.test.ts 的字面值钉住。
  requestRetryMax: Schema.natural().min(0).max(20).default(REQUEST_RETRY_MAX),
  requestRetryBackoffMs: Schema.array(Schema.natural().min(0))
    .min(1)
    .default([...REQUEST_RETRY_BACKOFF_MS]),
  requestRetryBackoffCapMs: Schema.natural().min(1000).default(REQUEST_RETRY_BACKOFF_CAP_MS),
});
export { configSchema as Config };

function apply(ctx: Context, config: PluginConfig): void {
  // 宿主契约经守卫收窄（不写 `as unknown as`、不靠 lint 忽略注释）：缺失的那一位即急停，
  // 而不是跑到某个事件才炸（同 lesson-loop/ocr-review 的纪律）。
  if (!isHostCtx(ctx)) {
    throw new Error(
      "[session-rescue] host context contract violated: 缺少 get/effect/inject/on/fiber 或 timer/settings 服务面",
    );
  }
  // 交并后的 svc 只保留本插件声明过的成员：`Context.get(name): any` 那条
  // 兜底重载不得混进来（否则每个服务读都成了 any）。
  const svc: HostCtx = ctx;

  // 抢单实例锁：抢不到说明同一作用域里已经有一份在册（market 热挂 + bundle 层双路径），
  // 那一份已经把读取面上齐了，本份再注册一遍不可能成功，只会把 fiber 打成 failed。
  // 放在最前面：让路那一份不该建调度器、不该挂任何事件监听。
  // `get` 要箭头包一层（成员的 `this` 不能丢），`reflect` 整个传对象本身 —— 再包一层
  // `{ provide }` 会让「这台上下文根本没有注册口」伪装成「有注册口但 provide 抛错」，
  // 让路判据当场误判而把插件整个关掉。
  const lockContext = {
    get: (name: string): unknown => svc.get(name),
    reflect: svc.reflect,
  };
  if (!claimInstance(lockContext, INSTANCE_LOCK_KEY)) {
    console.warn(
      `[session-rescue] 检测到本插件已在同一作用域内装载：本次装配让路，续跑与设置卡由在册的那一份提供。`,
    );
    return;
  }

  // 0.1.7 起命名空间是**隐式**的：宿主把本条目导出的 Config 里标了 `.volatile()` 的
  // 十四项投影成设置表单，ns = profile 条目 id（`session-rescue`，见 cordis.patch.yml）。
  // 插件侧不再 register、也不再交 base（内置默认已逐字段落成 schema 的 `.default()`，
  // cordis 装载期按它校验行 config 并把引用交进上面的 config 参数），只剩一条页面策略：
  // 本包自带设置卡片，别让宿主再生成一份自动表单页。owner 必须显式传本插件 fiber
  // （缺省是 settings 服务自己的 fiber），且经 child.effect 挂载以便随注入子上下文回收
  // ——同类插件（quality-gate、zvec-grep 等）同款写法。
  svc.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, svc.fiber));
  });

  const scheduler = new ResumeScheduler();
  const disabledSessions = new Set<string>();
  // 每会话开关（运行期内存；重启回到全局默认；agent/disposed 时随会话释放）
  const requestRetryCounts = new Map<string, number>();
  /** 会话 → 最近一次失败请求的线路（见 ApplyRuntime.requestProviders）。 */
  const requestProviders = new Map<string, string>();
  // 投影形状被拒的告警去重位（agent/disposed 时随会话释放）：降级是持续状态，报一次就够。
  const factsRejections = new Set<string>();
  // 配额耗尽台账（/state 的 blocked 位来源；agent/disposed 时随会话释放）。
  const blocked = new Map<string, { kind: RescueKind; turn: number }>();
  // locale 偏好读一次即缓存：跨命名空间读只剩 describe() 一条路，而它对每个活跃条目
  // 都要 schema.toJSON() + JSON.stringify 算 revision 再投影 value/base/user 三份。
  // 失效链：写配置 → app-boot/config-reload → SettingsForms invalidate() → 微任务里
  // describe() → 对 raw 变化的条目 emit('settings/document-updated', ns, revision)。
  let cachedPreference: unknown;
  let hasCachedPreference = false;
  svc.on("settings/document-updated", (ns: unknown) => {
    if (ns === LOCALE_SETTINGS_NAMESPACE) {
      hasCachedPreference = false;
    }
  });
  const runtime: ApplyRuntime = {
    svc,
    config,
    scheduler,
    disabledSessions,
    requestRetryCounts,
    requestProviders,
    factsRejections,
    blocked,
    backoffs: new Set<() => void>(),
    capacityWarned: { value: false },
    msgSeq: { value: 0 },
    suspendedSnapshots: { value: [] },
    reaskSeen: new ReaskSeen(),
    transientPasses: { value: [] },
    facts: { value: undefined },
    // **缺席不缓存**：locale 条目可能晚于本条目才到位，缓存一次缺席就把语言跟随永久
    // 钉死——代价只是缺席时每次取用多一次 describe()。
    localeMessages: (): SessionRescueMessages => {
      if (!hasCachedPreference) {
        const row = svc.settings.describe().find((item) => item.ns === LOCALE_SETTINGS_NAMESPACE);
        if (row !== undefined) {
          cachedPreference = row.value;
          hasCachedPreference = true;
        }
      }
      return messagesForPreference(hasCachedPreference ? cachedPreference : undefined);
    },
  };

  // 回合事实投影（把「agent/status→idle 每次全量 readEvents 是 O(n)」这条发现统一处理）：
  // 注册表订阅一次 session/event 并增量折叠，三类判定的读侧经 runtime.facts 走 stateOf
  // （同步水位读，时序与迁移前逐字一致）。注册表缺席（未装 dsh-session-projection 的
  // profile）或迟到时回调根本不激活——cordis 只在依赖到位时才激活子 fiber——读口保持
  // undefined ⇒ 三处判定沿用回退扫描（wukil-plugins 的 rules 判重同策）。
  // 不写进插件级 inject：那会让没装投影包的 profile 整个插件不再激活。
  svc.inject(["sessionProjections"], (child) => {
    const registry = child.sessionProjections;
    // 注册是 effect 的语义不变：注册与释放都随这条注入子 fiber 回收。差别只在**时序**——
    // 新宿主的 `register()` 要 await 之后才有 handle，所以注册结果迟到一步到达：
    //   · 卸载先到、注册后到：`active` 已经是 false，读口不交出，注册当场释放；
    //   · 注册先到：读口装上，随卸载撤下。
    // 读口只在注册**成功之后**才装上；失败与注册表缺席同档——三类判定沿用回退扫描。
    child.effect(() => {
      // 两个跨 await 的可变位收在一个对象里：`let` 会被类型窄成字面量（`active` 永远是
      // `true`、`release` 永远已赋值），于是"等待期间被卸载"那条分支会被判成永远不成立而删掉。
      const mount: { active: boolean; release: (() => void) | undefined } = {
        active: true,
        release: undefined,
      };
      void (async () => {
        try {
          mount.release = await mountFactsReader(registry, (reader) => {
            if (mount.active) {
              runtime.facts.value = reader;
            }
          });
        } catch (error: unknown) {
          console.warn(
            `[session-rescue] sessionProjections register failed, falling back to log scan: ${errorText(error)}`,
          );
          return;
        }
        if (!mount.active) {
          // 等待期间被卸载：这次注册当场释放，读口一个都没交出去。
          mount.release();
          mount.release = undefined;
        }
      })();
      return () => {
        mount.active = false;
        runtime.facts.value = undefined;
        mount.release?.();
      };
    }, "session-rescue: rescue facts projection");
  });

  // agent/disposed：会话结束即按会话释放各张内存台账（清理项见 handleAgentDisposed）。
  svc.on("agent/disposed", (payloadRaw) => {
    handleAgentDisposed(runtime, payloadRaw);
  });

  // ── 请求级最后一级限流重试（规则：官方策略拒绝接手的限流失败由本包
  //    在回合内重试，不打断模型运行，等待按阶梯退避）。agent/request-error 是
  //    waterfall：返回 {kind:'retry'} → agent-loop 同一回合重发该请求——
  //    已核实 agent-loop 对 retry 只是 continue（packages/core/agent-loop/src/agent.ts
  //    的 waterfall 消费段：只有 `action?.kind !== 'retry'` 才抛，否则 `continue`），
  //    不退避的连发会加重限流。退避走固定阶梯（对齐官方 llm-retry 量纲：
  //    首退避短、逐级拉长、30s 封顶），sleep 用宿主 timer（插件卸载可回收、
  //    测试 tick 可控）；sleep 期间 signal 中止 → 终结，不重发。
  //    0.2.1-alpha.2 起每次 attempt 都会在同回合补一条 runtime-context
  //    `user/message`（agent-loop 的 pre-step 注入，`contextAdmitted` 按 attempt 复位），
  //    代价是重发的 token 数——阶梯的次数上限就是它的上限。
  // ── steer 续跑（默认关）：turn-stopping serial 边界咨询，steer 表达异议；
  //    闸门与配额语义见 handleTurnStopping。
  svc.on("agent/turn-stopping", (payloadRaw) => handleTurnStopping(runtime, payloadRaw));

  svc.on("agent/request-error", (payloadRaw, next) =>
    handleRequestError(runtime, payloadRaw, next),
  );

  svc.on("agent/error", (payload: AgentErrorPayload) => handleAgentError(runtime, payload));

  // 回合终态处理（agent/status→idle 检测）：
  //   max-tokens → 截断续写（continue）；
  //   completed  → ①成功回合重置 resume/continue 配额（A：长跑会话不得用完即哑）；
  //                ②清单已闭合 → 恢复 unfinished 配额；
  //                ③本回合自己写的清单仍有未完成 → 自动补跑（unfinished，C）。
  //   error/aborted/interrupted → 不处理（error 走 agent/error 路径）。
  svc.on("agent/status", (payload: AgentStatusPayload) => handleAgentStatus(runtime, payload));

  svc.inject([], (child) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- inject 子上下文在运行时就是 Context；本地类型只投影了本包用到的成员
    installSessionRescueRemote(child as never, runtime);
  });

  svc.effect(
    () => () => {
      scheduler.disposeAll();
      blocked.clear();
      // 退避 sleep 的定时器不归 scheduler：disposeAll 只回收调度器待办，
      // 这些在途 sleep 必须逐个结算为「已中止」，否则插件卸载后它照样唤醒。
      const pending: (() => void)[] = [...runtime.backoffs];
      runtime.backoffs.clear();
      for (const dispose of pending) {
        dispose();
      }
    },
    "session-rescue: dispose scheduler and backoff timers",
  );
}

export default {
  inject: ["timer", "settings"],
  // 隐式注册靠的就是这个键：宿主按它校验行 config、投影 volatile 字段（ns = 条目 id
  // `session-rescue`，见 cordis.patch.yml）。
  Config: configSchema,
  apply,
};
