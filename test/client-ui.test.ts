// client-entry.ts 契约测试：真实 DOM 渲染（happy-dom Window + react-dom createRoot
// + React 19 act），不依赖自研 fake-react 替身（其在多组件/跨渲染场景 hook 轴错位，
// 存在断言不到真实 DOM 的固有缺陷）。
//
// 分层：
//   渲染类用例（dock / 设置卡 / 重试策略区块）→ 挂真实组件树、按 DOM 断言；
//   纯逻辑用例（rescueState 轮询 / postCancel / postToggle /
//   notifyHostConnected / apply 装配 / createActions）→ 直调导出函数。
//
// 注意：本文件 import client-entry.ts 并依赖浏览器全局（document/window），
// client 侧测试；tsconfig.json 含 DOM lib。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import {
  rescueState,
  rescueStoreBinding,
  rescueToasts,
  lastToastedBySession,
  MAX_LAST_TOASTED,
  TOAST_HOLD_MS,
  stopReaskElement,
  createActions,
  nextPollMs,
  backoffMs,
  ACTIVE_POLL_MS,
  IDLE_POLL_MS,
  DEAD_POLL_CEILING_MS,
  postCancel,
  postToggle,
  notifyHostConnected,
  apply as clientApply,
  RescuePanelSection,
} from "../src/client-entry.ts";
// 0.1.7 隐式注册的唯一来源测试替身：条目 id 直接读 cordis.patch.yml，不在测试里抄一遍。
import { patchEntryId } from "./config-refs.ts";
// 卡片槽位 key 的唯一来源测试替身：bundle 包名直接读 ~/.dsh/profiles/web/package.json。
import { profileBundleName } from "./profile-bundle.ts";
import type { RescueStateBody } from "../lib/dock-state.ts";
import {
  awaitSessionIdle,
  createHostReaskLedger,
  createReaskLedger,
  reaskViaHost,
} from "../lib/reask-action.ts";
import type { ReaskRequest } from "../lib/reask-action.ts";
import type { RescueReader } from "../src/remote.ts";
import type {
  SessionStatus,
  UseSessionStatus,
} from "@deepseek-ai/dsh-client-ui-session-status/client";
import { brandString } from "@deepseek-ai/dsh-brand";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
// 注册 ns 在本文件写字面量：src/ui-messages.ts 那枚本源经 `LocaleNs` 标注钉在
// client-entry.ts 的 `NS` 上（分叉即编译期红），断言若再 import 本源就成了同义反复；
// 写真串才是「运行时注册的到底是哪个命名空间」的判据（下面还与 cordis.patch.yml 比对）。
import { UI_MESSAGES } from "../src/ui-messages.ts";
import type { Translate, UiMessages } from "../src/ui-messages.ts";
import type { ConfigForm, ConfigFormSnapshot } from "@deepseek-ai/dsh-client-ui-settings/client";

/** 本条目那张共享表单的官方面（src/client-entry.ts 的 EntryForm 同源）。 */
type EntryForm = ConfigForm<Record<string, unknown>>;

/** 官方快照类型：6 位全必选。 */
type FormSnapshot = ConfigFormSnapshot<Record<string, unknown>>;

/** 本卡渲染视模型的形状（src 的 CardSnapshot：status/writable 在官方快照上必选）。 */
interface CardSnapshotView {
  status: "loading" | "ready" | "unavailable";
  writable: boolean;
  value: Record<string, unknown>;
}

/** 官方 `ConfigFormSnapshot` 的合法形状（6 位全必选）；首个快照受理前 value/revision
 *  为 undefined，memory 模式 writable 永假——这两态正是卡片要渲染的「还没数据/只读」。 */
function snap(over: Partial<FormSnapshot> = {}): FormSnapshot {
  return {
    status: "ready",
    value: {},
    base: {},
    user: {},
    revision: 3,
    writable: true,
    ...over,
  };
}

// ── 测试辅助 ─────────────────────────────────────────────────────────────

/** 官方 locale 的 `{name}` 插值（宿主同语义）：测试里自己实现，不引宿主内部实现。 */
function fillTemplate(text: string, params: Record<string, unknown>): string {
  return text.replaceAll(/\{(?<key>\w+)\}/gu, (_all: string, key: string) => {
    const value = params[key];
    if (typeof value === "number") {
      return String(value);
    }
    return typeof value === "string" ? value : "";
  });
}

/**
 * 官方 locale 的取值语义（测试侧复刻）：本包字典命中即用，未命中回落**键名本身**
 * （官方 `LocaleRuntime.translate` 在 active 语言与 fallback 链都 miss、且 common 命名空间
 * 也 miss 之后 `?? key` 的行为）。表按 `Record<string, string>` 承载而不是 `UiMessages`：
 * merge 进 `LocaleNamespaceMap` 之后 `TranslateNS<NS>` 的键域是「本包键 ∪ common 命名空间
 * 键」（官方 `LocaleKeysOf`，installed dsh-client-ui-slots/lib/types/index.d.ts），
 * 按 `UiMessages` 索引那条并集在编译期就红（实测 `Property 'back' does not exist on type
 * 'UiMessages'`）。展开成字面量是为了拿到隐式索引签名（`UiMessages` 是 interface，
 * 本身给不出）。
 */
function localeText(
  dict: Record<string, string>,
  key: string,
  params: Record<string, unknown>,
): string {
  return fillTemplate(dict[key] ?? key, params);
}

const zhTable: Record<string, string> = { ...UI_MESSAGES.zh };
const enTable: Record<string, string> = { ...UI_MESSAGES.en };

/** 中文 translator：既有断言里的中文串因此与 i18n 迁移前完全一致。 */
const tZh: Translate = (key, params) => localeText(zhTable, key, params ?? {});

/** 英文 translator：同一渲染路径换语言（见文末「卡片双语」用例）。 */
const tEn: Translate = (key, params) => localeText(enTable, key, params ?? {});

/** 模板里的 {占位符} 名字清单：按 `{name}` 精确取，不用「按花括号切段」的写法——
 *  本用例要把全部键过一遍一致性，而 "Cancel"/"Toggle" 这类整串是单个词的 plain 文案
 *  会被切段误判成占位符，花括号之外的正文（`{secs}s` 尾巴上的 `s`）同理。
 *  取名字走 replaceAll 的具名组回调（与 fillTemplate 同一手法）：直接读
 *  `match.groups` 会撞上 dot-notation 与 noPropertyAccessFromIndexSignature 的相互要求。 */
function placeholders(template: string): Set<string> {
  const found = new Set<string>();
  template.replaceAll(/\{(?<name>\w+)\}/gu, (_all: string, name: string) => {
    found.add(name);
    return "";
  });
  return found;
}

interface FetchCall {
  url: string;
  init: { method?: unknown; headers?: unknown; body?: unknown };
}
const fetchCalls: FetchCall[] = [];

interface FetchRoute {
  ok: boolean;
  body: unknown;
  /** 响应体不可 JSON 解析（host 直接回 HTML/空体）——真实网络里非罕见。 */
  badJson?: boolean;
  /** 传输层直接以该值 reject（非 Error 的 reject 是真实存在的形态）。 */
  rejectWith?: unknown;
  /** 让响应挂到这枚 promise 落定为止：写通道「在途」那一态的唯一可复跑画法。 */
  wait?: Promise<unknown>;
}

/** 按 URL 路由的 fetch 桩（返回 Promise 化的普通对象，不引用 DOM 类型）。 */
function stubFetch(router: (url: string) => FetchRoute): void {
  fetchCalls.length = 0;
  vi.stubGlobal("fetch", async (url: unknown, init: unknown) => {
    const urlText = String(url);
    fetchCalls.push({
      url: urlText,
      init: init ?? {},
    });
    const route = router(urlText);
    if (route.wait !== undefined) {
      await route.wait;
    }
    if (route.rejectWith !== undefined) {
      const settled = Promise.withResolvers<unknown>();
      settled.reject(route.rejectWith);
      return settled.promise;
    }
    return {
      ok: route.ok,
      status: route.ok ? 200 : 500,
      json: async () => {
        if (route.badJson === true) {
          throw new Error("response body is not json");
        }
        return route.body;
      },
    };
  });
}

const flush = (): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  setTimeout(() => {
    resolve(undefined);
  }, 0);
  return promise;
};

/** 一次业务动作的门控桩：让 Promise 悬住以观察 busy/重入保护，再放行结果。 */
interface Gate {
  promise: Promise<unknown>;
  release: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

function makeGate(): Gate {
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  return { promise, release: resolve, reject };
}

// 测试适配器 `readerFromFetch` 的传输标签：生产读取接口走官方 Remote，这里用 fetch 替身
// 驱动同一批 UI 分支，故按读方法各给一条稳定 URL（只在本文件内路由，不是线上路径）。
const STATE_URL = "rescue/state";
const CANCEL_URL = "rescue/cancel";
const TOGGLE_URL = "rescue/toggle";
const PROVIDERS_URL = "rescue/retry-providers";
const POLICY_URL = "rescue/retry-policy";
/** host 侧写端点的拒因文案（dock 只负责把它显示出来）。 */
const HOST_REJECT_TEXT = "host rejected the write";

// ── 槽位名：测试按名字取注册项，名字写错就是「取到 undefined ⇒ 用例没有实际校验」。 ──
/** dock 的 list 槽位名。 */
const DOCK_SLOT = "conversation.input.dock";
/** 回合级动作的 list 槽位名（0.2.x 拆分：编辑/重试/续写从 dock 迁到这里）。 */
const TURN_TAIL_SLOT = "conversation.chat.turnTail";
/** 耗尽升级提示的 list 槽位名（frame 级悬浮层）。 */
const TOAST_SLOT = "shell.overlay";
/** 配置卡的 keyed 槽位名（0.1.6 起取代 settings.plugin.item）。 */
const BUNDLE_CONFIG_SLOT = "plugins.bundle.config";

// ── DOM 稳定锚点：卡片/ dock 的 data-field 选择器（组件改结构时这里一处跟）。 ──
const SAVE_BUTTON_SELECTOR = '[data-field="save"]';
const RETRY_SAVE_BUTTON_SELECTOR = '[data-field="save"]';
const CODES_SAVE_SELECTOR = '[data-field="retry-codes-save-opendesign"]';
const CODES_INPUT_OPENDESIGN_SELECTOR = '[data-field="retry-codes-opendesign"]';
const RESUME_DELAY_INPUT_SELECTOR = 'input[data-field="resumeDelayMs"]';
/** 排除名单输入框（共享 TextField 把字段名写在 data-field 上）。 */
const EXCLUDES_INPUT_SELECTOR = 'input[data-field="providerExcludes"]';
const DISCARD_BUTTON_SELECTOR = '[data-field="discard"]';
/** 「启用自动续跑」开关（role=switch + 字段锚点，zh/en 面通用）。 */
const ENABLE_TOGGLE_SELECTOR = 'button[role="switch"][data-field="enabled"]';
/** 档位值 → 下拉里的选项序号（共享 SelectField 按 options 声明顺序渲染）。 */

// ── 期望值由测试作者写死（不从 src/client-entry.ts 导入，否则断言自证） ──
/** 会话绑定缺失时卡片该看到的失败码。 */
const SESSION_UNAVAILABLE_CODE = "session-unavailable";
/** host 侧「没有可用路由」的拒因。 */
const NO_PROVIDERS_ERROR = "no providers";
/** 替身 settings 写入被拒时抛/回的消息。 */
const SETTINGS_REJECT_REASON = "settings-rejected";
/** 替身运输层抛错的消息。 */
const CARRIER_DOWN_MESSAGE = "carrier down";
/** 故意不是记录形状的 /state pending 值。 */
const NOT_A_RECORD_VALUE = "not-a-record";
/** fork 重发按钮的 zh 文案（按文本找按钮的锚点）。 */
const FORK_RESEND_LABEL = "Fork 重发（新分支）";

async function postFetch(url: string, body?: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  return (await res.json()) as unknown;
}

/** 测试适配器：把既有的 fetch 替身接到官方 Remote 读取接口形状上（生产代码不经过它）。 */
function readerFromFetch(): RescueReader {
  return {
    state: async () => {
      const res = await fetch(STATE_URL);
      return (await res.json()) as unknown;
    },
    cancel: async (sessionId) =>
      postFetch(`${CANCEL_URL}?sessionId=${encodeURIComponent(sessionId)}`),
    toggle: async (sessionId) =>
      postFetch(`${TOGGLE_URL}?sessionId=${encodeURIComponent(sessionId)}`),
    resume: async () => postFetch("rescue/resume", { connected: true }),
    retryProviders: async () => {
      const res = await fetch(PROVIDERS_URL);
      return (await res.json()) as unknown;
    },
    retryPolicy: async (provider, preset, retryableCodes) =>
      postFetch(POLICY_URL, {
        provider,
        preset,
        ...(retryableCodes === undefined ? {} : { retryableCodes: [...retryableCodes] }),
      }),
  };
}

function resetStateStore(): void {
  rescueState.data = null;
  rescueState.stableKey = "";
  rescueState.listeners.clear();
  rescueState.stop();
  rescueState.inFlight = false;
  rescueState.failStreak = 0;
  rescueState.reader = readerFromFetch();
}

/** 只数 /state 这一条 URL 的请求次数（轮询放大与否的观测量）。 */
function stateFetchCount(): number {
  return fetchCalls.filter((call) => call.url === STATE_URL).length;
}

// ── happy-dom + react-dom 真实渲染环境（每用例独立 Window）────────────────

let win: Window;
let mountHost: HTMLElement;
let root: Root | null = null;

async function mount(ui: React.ReactElement): Promise<void> {
  root = createRoot(mountHost);
  await act(async () => {
    root!.render(ui);
  });
}

/** 卸载当前 root（下次 mount 复用同一 container）。 */
async function unmountRoot(): Promise<void> {
  if (root !== null) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
}

/** 当前挂载容器里的元素（模块级函数而不是用例内闭包：它们不捕获任何父作用域变量，
 *  写成闭包会撞 unicorn/consistent-function-scoping）。 */
function mountedInput(selector: string): HTMLInputElement {
  const input = mountHost.querySelector<HTMLInputElement>(selector);
  assert.ok(input, `挂载容器里应有 ${selector}`);
  return input;
}

function mountedSaveButton(): HTMLButtonElement {
  const button = mountHost.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
  assert.ok(button, "保存按钮应在");
  return button;
}

/** 不写盘的 mutate 替身（只观察快照变化之后的草稿归属）。 */
function noopMutate(): boolean {
  /* 卡片只在保存时读 mutate 的受理结果，本用例不触发保存 */
  return true;
}

/** 悬空分支直测的回调台账：编辑器不渲染，两枚回调永不触发（用例尾部断言台账为空）。 */
const danglingSink: string[] = [];
function danglingBusyChange(busy: boolean): void {
  danglingSink.push(`busy:${String(busy)}`);
}
function danglingSaved(): void {
  danglingSink.push("saved");
}

// happy-dom 运行环境夹具。本文件有 21 个并列的顶层套件，夹具必须对**每一条用例**生效：
// 挂在文件顶层会被 vitest/require-top-level-describe 判成"用例与 hook 不在 describe 里"，
// 塞进其中任意一个套件又只会罩住那一个套件——故夹具做成两个具名函数，由每个套件用
// `beforeEach(resetDomEnv) / afterEach(teardownDomEnv)` 各自登记（作用范围＝全部用例，与
// 原先挂在根上一模一样；漏登记的套件会直接没有 window，当场红，不会静默放行）。
function resetDomEnv(): void {
  win = new Window();
  // type-escape: happy-dom 把 window/document 装进 Node 的 globalThis，而 TS 的 globalThis 类型上并没有这些键；不逃逸成可索引记录就只能退回 any。
  const globals = globalThis as unknown as Record<string, unknown>;
  // Node ≥22 的 globalThis.navigator 是 getter-only：用 defineProperty 覆盖。
  Object.defineProperty(globals, "window", { value: win, configurable: true, writable: true });
  Object.defineProperty(globals, "document", {
    value: win.document,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globals, "navigator", {
    value: win.navigator,
    configurable: true,
    writable: true,
  });
  // 浏览器的全局 Node 构造器：happy-dom 只挂在 window 上，而依赖它的代码（React 事件接口）
  // 读的是全局名；缺了这一位会在渲染期抛 ReferenceError。
  Object.defineProperty(globals, "Node", {
    value: win.Node,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globals, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
    writable: true,
  });
  // type-escape: happy-dom 的 Element 与 lib.dom 的 HTMLElement 是两份互不兼容的类型身份，运行期却是同一个对象；不在此收敛，后续 DOM 断言全部要裸 any。
  mountHost = win.document.createElement("div") as unknown as HTMLElement;
  // type-escape: 同一份 happy-dom body 只用到 append 这一位，故按最小形状收窄；直奔 lib.dom 的 HTMLElement 会因类型身份不同而编译失败。
  (win.document.body as unknown as { append: (child: Node) => void }).append(mountHost);
  // 重置 client apply 幂等守卫（globalThis.__sessionRescueApplied）：否则
  // 首个用例 apply 后后续用例的 apply 直接 return，slot/locale 均不注册。
  globalThis.__sessionRescueApplied = undefined;
  resetStateStore();
  fetchCalls.length = 0;
}

async function teardownDomEnv(): Promise<void> {
  await unmountRoot();
  await win.happyDOM.close();
  // type-escape: 拆卸期要 delete 装进 globalThis 的 window/document/navigator 三位；它们不在 TS 的 globalThis 类型里，不转成可索引记录就删不掉。
  const globals = globalThis as unknown as Record<string, unknown>;
  delete globals["window"];
  delete globals["document"];
  delete globals["navigator"];
  delete globals["Node"];
  delete globals["IS_REACT_ACT_ENVIRONMENT"];
  vi.unstubAllGlobals();
  resetStateStore();
  globalThis.__sessionRescueApplied = undefined;
}

/** 取 React 19 挂在 DOM 节点上的真实 props（含 onChange/onKeyDown），直调绕过
 *  happy-dom 合成事件层（happy-dom 的合成事件到不了 React 19 root 监听器——
 *  danger-guard 已实证；只绕过 DOM 事件传输层，state/防抖/写通道全是真实链路）。 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- Props 只在返回位出现是这里的设计：23 个调用点各自声明本用例关心的 __reactProps$ 形状；去掉泛形就得把 23 处类型断言散进用例，断言比现在这个单一统一处理更大。
function reactProps<Props>(element: Element): Props {
  const key = Object.keys(element).find((keyName) => keyName.startsWith("__reactProps$"));
  assert.ok(key !== undefined, "拿到 React props");
  // type-escape: React 把 props 挂在元素实例的 __reactProps$ 私有键上，官方没有这套类型；不按调用点声明的 Props 收窄，二十余处用例就得各自裸断言。
  return (element as unknown as Record<string, Props>)[key]!;
}

/** 卡片里的档位下拉（共享 SelectField 的 combobox 触发器，按渲染顺序）。 */
function retrySelects(el: HTMLElement): HTMLButtonElement[] {
  return [...el.querySelectorAll<HTMLButtonElement>('button[data-field^="retry-preset"]')];
}

/** 断言第 index 行当前档位（data-value 是共享 SelectField 暴露的档位 id）。 */
function assertPreset(el: HTMLElement, index: number, preset: string): void {
  const select = retrySelects(el)[index];
  assert.ok(select, `第 ${String(index)} 行档位下拉存在`);
  assert.equal(select.dataset["value"], preset, `第 ${String(index)} 行的当前档位`);
}

/** 第 index 行换档位：打开共享 SelectField 浮层，点选目标档位。 */
async function pickPreset(container: HTMLElement, index: number, preset: string): Promise<void> {
  const select = retrySelects(container)[index];
  assert.ok(select, `第 ${String(index)} 行档位下拉存在`);
  await act(async () => {
    select.click();
  });
  await flush();
  const option = [
    ...container.querySelectorAll<HTMLButtonElement>('button[role="option"][data-value]'),
  ].find((node) => node.dataset["value"] === preset && node.closest("[hidden]") === null);
  assert.ok(option, `档位 ${preset} 的候选项存在`);
  await act(async () => {
    option.click();
  });
  await flush();
}

function allButtons(el: HTMLElement): HTMLButtonElement[] {
  return [...el.querySelectorAll("button")] as HTMLButtonElement[];
}

/** 重试按钮的中文标签（用例里多处取用，收成一处）。 */
const RETRY_LABEL = "重试";
const REASK_QUEUED_WARNING = "重问已入队，当前回合结束后会发出；停止本轮未生效";
/** 终态失败节点的种类键（三处夹具共用）。 */
const TURN_ERROR_KIND = "turn-error";

function buttonByText(el: HTMLElement, text: string): HTMLButtonElement | null {
  return allButtons(el).find((btn) => btn.textContent.trim() === text) ?? null;
}

function buttonContaining(el: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    allButtons(el).find(
      (btn) =>
        btn.textContent.includes(text) &&
        btn.closest("[hidden]") === null &&
        btn.closest(".dsu-selectWrap") === null,
    ) ?? null
  );
}

// ── rescueState 轮询（快慢两档、自排循环、订阅启停）───────────────────────

describe("rescueState 轮询契约", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("refresh 成功：内容变化才替换 data 引用（快照稳定化）", async () => {
    let body = {
      ok: true,
      csrf: "t1",
      sessions: { s1: { count: 0, lastFireAt: 0, pending: null } },
    };
    stubFetch(() => ({ ok: true, body }));
    await rescueState.refresh();
    const first = rescueState.data;
    assert.ok(first !== null);
    await rescueState.refresh();
    assert.equal(rescueState.data, first, "内容不变时保留旧引用");
    body = {
      ok: true,
      csrf: "t1",
      sessions: { s1: { count: 1, lastFireAt: 0, pending: null } },
    };
    await rescueState.refresh();
    assert.notEqual(rescueState.data, first, "内容变化才替换引用");
  });

  it("读取接口缺席 → 一跳直接落空，不炸也不改快照", async () => {
    resetStateStore();
    rescueState.reader = undefined;
    await rescueState.refresh();
    assert.equal(rescueState.data, null);
    resetStateStore();
  });

  it("refresh：HTTP 非 ok 或 body.ok!==true → 不更新 data", async () => {
    stubFetch(() => ({ ok: false, body: null }));
    await rescueState.refresh();
    assert.equal(rescueState.data, null);
    stubFetch(() => ({ ok: true, body: { ok: false, error: "x" } }));
    await rescueState.refresh();
    assert.equal(rescueState.data, null);
  });

  it("refresh：fetch 抛错静默（轮询不炸），内容没变就不惊动订阅者", async () => {
    let notified = 0;
    rescueState.listeners.add(() => {
      notified += 1;
    });
    stubFetch(() => {
      throw new Error("network down");
    });
    await rescueState.refresh();
    // 抛错与「非 ok / 坏形状」同档：这一跳没读到有效快照。data 本来就是 null（首帧），
    // 没有内容变化 ⇒ 不该把订阅者 schedule 进 React——旧实现每 tick 都通知一次。
    assert.equal(notified, 0, "空跳不通知");
    assert.equal(rescueState.data, null);
    assert.equal(rescueState.failStreak, 1, "连跳计数用于退避与过期判定");
    rescueState.listeners.clear();
  });

  it("refresh：响应体不可 JSON 解析与传输层非 Error reject 同档（静默空跳）", async () => {
    // 两个真实形态：网关折回 HTML/空体（json() 抛错）、传输层以裸字符串 reject。
    // 都属于「这一跳没读到有效快照」，轮询不炸、data 保持 null。
    stubFetch(() => ({ ok: true, body: null, badJson: true }));
    await rescueState.refresh();
    assert.equal(rescueState.data, null, "坏 JSON 这一跳没读到快照");
    stubFetch(() => ({ ok: true, body: null, rejectWith: "socket hang up" }));
    await rescueState.refresh();
    assert.equal(rescueState.data, null, "非 Error 的 reject 同档");
  });

  it("连着读不到：到档才把快照判为过期，且只在那一跳通知一次", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    await rescueState.refresh();
    assert.notEqual(rescueState.data, null, "首跳读到有效快照");
    rescueState.failStreak = 0;
    let notified = 0;
    rescueState.listeners.add(() => {
      notified += 1;
    });
    stubFetch(() => ({ ok: false, body: null }));
    // 一次抖动不清快照：横幅倒计时不该因为一发 503 就消失。
    await rescueState.refresh();
    assert.notEqual(rescueState.data, null, "第一跳失败仍留着旧快照");
    await rescueState.refresh();
    assert.notEqual(rescueState.data, null, "第二跳失败仍留着旧快照");
    assert.equal(notified, 0, "留旧快照 = 内容没变 = 不通知");
    await rescueState.refresh();
    assert.equal(rescueState.data, null, "第三跳起判为过期");
    assert.equal(notified, 1, "「由有到过期」这一跳才惊动订阅者");
    // 过期之后再空跳：内容仍是 null，不该每 tick 重渲染一遍。
    await rescueState.refresh();
    assert.equal(notified, 1, "过期后的空跳不再通知");
    rescueState.listeners.clear();
  });

  it("读通一跳就把连跳清零，档位回到正常周期", async () => {
    stubFetch(() => ({ ok: false, body: null }));
    await rescueState.refresh();
    await rescueState.refresh();
    assert.equal(rescueState.failStreak, 2);
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    await rescueState.refresh();
    assert.equal(rescueState.failStreak, 0, "有效快照 ⇒ 退避归零");
    assert.equal(rescueState.data?.ok, true);
  });

  it("退避：0/1 跳按原档，之后翻倍并封顶", () => {
    assert.equal(backoffMs(IDLE_POLL_MS, 0), IDLE_POLL_MS, "上一跳有效 ⇒ 原档");
    assert.equal(backoffMs(IDLE_POLL_MS, 1), IDLE_POLL_MS, "刚失败一次 ⇒ 仍是原档");
    assert.equal(backoffMs(IDLE_POLL_MS, 2), IDLE_POLL_MS * 2);
    assert.equal(backoffMs(IDLE_POLL_MS, 3), IDLE_POLL_MS * 4);
    assert.equal(backoffMs(ACTIVE_POLL_MS, 2), ACTIVE_POLL_MS * 2, "快档同样翻倍");
    assert.equal(backoffMs(IDLE_POLL_MS, 30), DEAD_POLL_CEILING_MS, "封顶，不指数到天");
  });

  it("读不到时下一跳按退避排程，而不是照档打 1Hz", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    const unsub = rescueState.subscribe(() => {
      /* 只关心排程 */
    });
    await flush();
    assert.equal(rescueState.failStreak, 0);
    assert.notEqual(rescueState.timer, null);
    stubFetch(() => ({ ok: false, body: null }));
    // 捕获排程用的 setTimeout 实参：failStreak===2 只说明计数在涨，退避的
    // 「两倍档」要落到下一跳的实际延迟上才算被钉住。spy 透传，不改变真实时钟。
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    await rescueState.refresh();
    await rescueState.refresh();
    assert.equal(rescueState.failStreak, 2, "两跳空 ⇒ 该退到两倍档");
    const lastDelay = setTimeoutSpy.mock.lastCall?.[1];
    setTimeoutSpy.mockRestore();
    assert.equal(
      lastDelay,
      IDLE_POLL_MS * 2,
      `重试后的下一跳按两倍档排程，实测 ${String(lastDelay)}`,
    );
    unsub();
  });

  it("subscribe：立即刷新并在响应落地后按档位续表；退订归零即停", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    let notified = 0;
    const unsub = rescueState.subscribe(() => {
      notified += 1;
    });
    // 自排循环的下一跳在 refresh 的 finally 里才排：此刻只有在飞标志，没有定时器。
    assert.ok(rescueState.inFlight, "订阅即刷新（在飞）");
    assert.equal(stateFetchCount(), 1, "首个订阅只发一发 /state");
    await flush();
    assert.ok(rescueState.timer !== null, "响应落地后应排好下一跳");
    assert.equal(notified, 1, "快照就绪才通知订阅者一次");
    unsub();
    assert.equal(rescueState.timer, null, "订阅归零应停表");
    // 二次订阅/退订不残留
    const unsub2 = rescueState.subscribe(() => {
      /* 只关心请求次数 */
    });
    await flush();
    // 上面那条 `assert.equal(rescueState.timer, null)` 走 `asserts actual is T`，会把
    // `rescueState.timer` 这一属性引用收窄成 null —— 而 `rescueState` 是模块单例，
    // 重新订阅后 refresh 的 finally 又赋回了定时器（类型声明收窄跟不上可变状态）。
    // 这里改用 notEqual（同一判据、同等强度，且不带断言签名，不再污染后续 narrowing）。
    assert.notEqual(rescueState.timer, null, "二次订阅同样排好下一跳");
    unsub2();
    assert.equal(rescueState.timer, null);
  });

  it("档位：pending 走 1s、其余走 5s 兜底", () => {
    assert.equal(nextPollMs(null), IDLE_POLL_MS, "快照未就绪 → 慢档");
    assert.equal(nextPollMs({ ok: true }), IDLE_POLL_MS, "无 sessions → 慢档");
    assert.equal(
      nextPollMs({ ok: true, sessions: { s1: { count: 1, lastFireAt: 0, pending: null } } }),
      IDLE_POLL_MS,
      "有记录但无 pending → 慢档",
    );
    assert.equal(
      nextPollMs({
        ok: true,
        sessions: {
          s1: { count: 1, lastFireAt: 0, pending: null },
          s2: {
            count: 0,
            lastFireAt: 0,
            pending: { turn: 1, kind: "resume", fireAt: 0, remainingMs: 1 },
          },
        },
      }),
      ACTIVE_POLL_MS,
      "任一会话有 pending → 快档",
    );
  });

  it("订阅者抛错也照排下一跳：轮询不因一次通知失败而永久停表", async () => {
    // 这个循环没有 setInterval 兜底，下一跳只由 refresh() 自己排。通知循环抛错时
    // 若续排被跳过，timer 会停在 null、inFlight 已复位 —— 连「订阅即补一跳」也救不回来，
    // 宿主横幅从此不再刷新。这条用例钉住 finally 里那两行。
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    let calls = 0;
    const unsub = rescueState.subscribe(() => {
      calls += 1;
      throw new Error("listener boom");
    });
    await flush();
    assert.equal(calls, 1, "通知确实发出过一次");
    assert.notEqual(rescueState.timer, null, "抛错后下一跳仍然排好");
    assert.equal(rescueState.inFlight, false, "在飞标志已复位");
    unsub();
  });

  it("订阅抖动不放大：在飞期间的订阅/退订不再各补一发", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    const first = rescueState.subscribe(() => {
      /* 只关心请求次数 */
    });
    assert.equal(stateFetchCount(), 1, "首个订阅起一发");
    // 真机上 20:08:24.352~.372 的五连发就是这个形状：每次渲染 disposer 与新订阅
    // 交替，旧实现里每一轮都撞见 timer===null 而补发一发。
    first();
    const second = rescueState.subscribe(() => {
      /* 只关心请求次数 */
    });
    assert.equal(stateFetchCount(), 1, "在飞期间重新订阅不得补发");
    await flush();
    second();
  });

  it("refresh 重入：并发调用只发一发，不叠请求", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    const first = rescueState.refresh();
    // 第二次撞在飞闸门：同步返回，不再 fetch——一次悬挂的 /state 不该叠出并发。
    const second = rescueState.refresh();
    await Promise.all([first, second]);
    assert.equal(stateFetchCount(), 1, "在飞期间的 refresh 不发第二发");
  });

  it("隐藏页签停表，回到可见补一跳（真实 visibilitychange 事件）", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    const unsub = rescueState.subscribe(() => {
      /* 只关心请求次数 */
    });
    await flush();
    assert.ok(rescueState.timer !== null, "可见时有下一跳");
    const before = stateFetchCount();
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    try {
      // 走事件而不是直调 syncVisibility：绑定点（subscribe 里的 bindVisibility）
      // 与停表动作要一起被验到，直调只测到方法本身。
      win.document.dispatchEvent(new win.Event("visibilitychange"));
      assert.equal(rescueState.timer, null, "隐藏应撤掉下一跳");
      // 不再补固定时长的负向等待：定时器已撤，窗口里没有任何可触发的东西，
      // 下一跳的恢复由下面「回到可见补一跳」的正向断言承担。
    } finally {
      Reflect.deleteProperty(document, "hidden");
    }
    win.document.dispatchEvent(new win.Event("visibilitychange"));
    assert.equal(stateFetchCount(), before + 1, "回到可见补一跳");
    await flush();
    // 仍可见时再进一次事件：下一跳已排好，不该叠发（这条负路径防止循环被事件重复起速）。
    const afterResume = stateFetchCount();
    win.document.dispatchEvent(new win.Event("visibilitychange"));
    assert.equal(stateFetchCount(), afterResume, "已有下一跳时可见事件不补发");
    await flush();
    unsub();
  });
});

// ── postCancel / postToggle 的失败 ─────────────────────────────────────

describe("postCancel / postToggle 失败降级", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("fetch 抛错 → {ok:false}（不向上抛）", async () => {
    stubFetch(() => {
      throw new Error("boom");
    });
    assert.deepEqual(await postCancel("s1"), { ok: false });
    assert.deepEqual(await postToggle("s1"), { ok: false });
  });

  it("响应非 ok → {ok:false}", async () => {
    stubFetch(() => ({ ok: false, body: { ok: false, error: "403" } }));
    assert.deepEqual(await postCancel("s1"), { ok: false });
  });
});

// ── notifyHostConnected 的守卫 ─────────────────────────────────────────

describe("notifyHostConnected 守卫", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("ctx.on 缺失 → 静默不炸", () => {
    // 「不炸」是这条用例的判据本身：不抛错 + 一个 POST 都不发（缺 on 就连订阅都建不起来）。
    expect(() => {
      notifyHostConnected({} as never);
    }).not.toThrow();

    assert.equal(fetchCalls.length, 0, "ctx.on 缺失时不得发出任何 fetch");
  });

  it("读取接口缺席 → 连接重置时静默跳过恢复通知", async () => {
    const listeners = new Map<string, () => void>();
    rescueState.reader = undefined;
    notifyHostConnected({
      on: (event: string, listener: () => void) => {
        listeners.set(event, listener);
      },
    } as never);
    await act(async () => {
      listeners.get("connection/reset")?.();
      await flush();
    });
    assert.equal(fetchCalls.length, 0, "没有读面就什么都不发");
  });

  it("连接重置 → 调 resume；读取接口拒绝时吞掉并降级", async () => {
    const listeners = new Map<string, () => void>();
    let resumes = 0;
    rescueState.reader = {
      ...readerFromFetch(),
      resume: async () => {
        resumes += 1;
        throw new Error(CARRIER_DOWN_MESSAGE);
      },
    };
    notifyHostConnected({
      on: (event: string, listener: () => void) => {
        listeners.set(event, listener);
      },
    } as never);
    await act(async () => {
      listeners.get("connection/reset")?.();
      await flush();
    });
    assert.equal(resumes, 1, "连接重置必须通知 host 重新武装");
    rescueState.reader = readerFromFetch();
  });
});

// ── apply 装配与 createActions 业务动作 ──────────────────────────────────

interface TestSlotReg {
  name: string;
  id?: string;
  label?: () => string;
  key?: string;
  order?: number;
  inject?: () => Record<string, unknown>;
  component: unknown;
  unregister: () => void;
}

interface MockClientCtx {
  effects: (() => void)[];
  listeners: Map<string, () => void>;
  registers: TestSlotReg[];
  setCalls: { field: string; value: unknown }[];
  /** 官方 `mutate` 的调用记录（ops + 固定 revision）。 */
  mutateCalls: { ops: readonly SettingsPathOpView[]; revision: number | undefined }[];
  /** 覆盖 mutate 的受理结果（缺省记录并受理）。 */
  mutateImpl?: (
    ops: readonly SettingsPathOpView[],
    revision: number | undefined,
  ) => Promise<boolean>;
  /** 本条目那张共享表单的替身：**官方 `ConfigForm` 五成员全必选**（getSnapshot /
   *  subscribe / mutate / set / unset），快照 6 位全齐。旧的三成员 + `getSnapshot:
   *  () => {status?: unknown}` 投影已删——那正是让 src 里的 fieldOf 再解析得以
   *  存在的形状，官方面加/改一位这里就编译失败。 */
  scope: EntryForm;
  bindings: Map<string, unknown>;
  forkImpl?: (opts: unknown) => Promise<string>;
  setImpl?: (field: string, value: unknown) => Promise<boolean>;
  effect: (factory: () => (() => void) | undefined) => void;
  on: (event: string, listener: () => void) => void;
  slots: {
    inject: (name: string, factory: () => (() => void) | undefined) => void;
    register: (desc: TestSlotReg, component: unknown) => () => void;
    get: (name: string) => (() => (() => void) | undefined) | undefined;
    readonly size: number;
  };
  /**
   * `ctx.sessions` 的替身按官方 `ISessions` 的三位来：`binding()` 借出已 retain 的
   * binding（官方返回 `SessionBinding`，本包只读其 `.session`），`fork()` 交回子会话 id，
   * `using()` 在一段操作周围自持引用——拿不到引用即抛（生产侧把这次抛出映射成
   * `branch-unavailable`）。官方**没有** `open`：导航属 `ctx.uiWorkspace.openSession`。
   */
  sessions: {
    binding: (id: string) => { session: unknown } | undefined;
    fork: (opts: unknown) => Promise<string>;
    using: (
      target: string,
      options: unknown,
      operation: (reference: unknown) => Promise<unknown>,
    ) => Promise<unknown>;
  };
  /** apply 经 `ctx.get("uiWorkspace")` 拿到的导航替身被调过哪些目标（fork 后应切过去）。 */
  openSessionCalls: string[];
  /** 让导航替身抛错：导航是可选服务，它失败不能带走已经 fork 的子会话与这次发送。 */
  openSessionThrows: boolean;
  /** 当前的配置表单服务（installed dsh-client-ui-settings/lib/types/client/
   *  config-form.d.ts 的 Context 增强）：取代已从宿主消失的 `settingsScope`。
   *  `get` 的入参是 **profile 条目 id**（同文件），这里记下来供装配断言。 */
  configForms: { get: (entryId: string) => MockClientCtx["scope"] };
  /** apply 取表单时交出的条目 id（= settings 命名空间，见 cordis.patch.yml）。 */
  formEntryIds: string[];
  /** 注册进官方 locale 的入参（命名空间 + 一次交齐的两语字典），供双语断言。
   *  元素形状从生产侧的 register 签名派生，测试替身与生产不会各自漂移。 */
  locales: { ns: Parameters<LocaleSeat["register"]>[0]; dicts: LocaleDictArg }[];
  /** 生产 `apply` 的那一位原样引用：测试替身实现一改形状即编译期红。 */
  locale: LocaleSeat;
  /** 同上：可选服务读取直接取生产签名（官方 cordis `Context['get']`）。 */
  get: ApplyCtx["get"];
  /** 覆盖 bind 交出的 translator（默认中文）：双语用例据此让 apply 整条装配链
   *  走英文，等价于宿主在「设置 → 常规」里切了语言。 */
  bindImpl?: Translate;
}

/** 生产 ClientCtx（未导出，但可从 apply 的入参取到）——测试替身的 locale 面跟着它走。 */
type ApplyCtx = Parameters<typeof clientApply>[0];
/** 官方类型化 register 的字典参数（两语目录），同样从生产侧派生。 */
type LocaleDictArg = Parameters<ApplyCtx["locale"]["register"]>[1];
type LocaleSeat = ApplyCtx["locale"];

function makeClientCtx(): MockClientCtx {
  const effects: (() => void)[] = [];
  const listeners = new Map<string, () => void>();
  const slots = new Map<string, () => (() => void) | undefined>();
  const registers: TestSlotReg[] = [];
  const setCalls: { field: string; value: unknown }[] = [];
  const mutateCalls: MockClientCtx["mutateCalls"] = [];
  /** apply 向 `configForms.get()` 要过哪些条目 id（装配断言用）。 */
  const formEntryIds: string[] = [];
  const bindings = new Map<string, unknown>();
  const locales: MockClientCtx["locales"] = [];
  const holder: { ctx: MockClientCtx | null } = { ctx: null };
  const scope: EntryForm = {
    getSnapshot: () => snap(),
    subscribe: (listener: () => void) => {
      listeners.set("scope-sub", listener);
      // 官方 subscribe 的 disposer 面是 `() => void`：写成表达式体会把 Map.delete 的
      // boolean 返回值带进 void 位（strict-void-return），故用语句体丢弃它。
      return () => {
        listeners.delete("scope-sub");
      };
    },
    async set(field: string, value: unknown): Promise<boolean> {
      if (holder.ctx?.setImpl) {
        return holder.ctx.setImpl(field, value);
      }
      holder.ctx?.setCalls.push({ field, value });
      // 老的单字段写口：本卡已改用 mutate，保留它只为满足官方 ConfigForm 的类型声明。
      return true;
    },
    // 官方 `ConfigForm` 的另两位：本卡只写不清（恢复默认不在设置卡上），类型上要求
    // 它们在位——缺一位就编译不过，正是此次迁移要的防漂移。
    unset: (): Promise<boolean> => Promise.resolve(true),
    async mutate(
      ops: readonly SettingsPathOpView[],
      expectedRevision: number | undefined,
    ): Promise<boolean> {
      if (holder.ctx?.mutateImpl) {
        return holder.ctx.mutateImpl(ops, expectedRevision);
      }
      holder.ctx?.mutateCalls.push({ ops, revision: expectedRevision });
      return true;
    },
  };
  const openSessionCalls: string[] = [];
  function sessionFaceOf(id: string): unknown {
    return bindings.get(id);
  }
  const sessions = {
    binding: (id: string) => {
      const session = sessionFaceOf(id);
      return session === undefined ? undefined : { session };
    },
    fork: async (opts: unknown): Promise<string> => {
      if (holder.ctx?.forkImpl) {
        return holder.ctx.forkImpl(opts);
      }
      return `child-${(opts as { sessionId?: string }).sessionId ?? "?"}`;
    },
    // 官方 `using`：retain 一份引用、把 `SessionReference` 交给操作、结束后释放。
    // 替身里「引用」就是同一张 bindings 表——查不到即等价于 retain 失败（抛）。
    async using(
      target: string,
      _options: unknown,
      operation: (reference: unknown) => Promise<unknown>,
    ): Promise<unknown> {
      const session = sessionFaceOf(target);
      if (session === undefined) {
        throw new Error(`cannot retain ${target}`);
      }
      return operation({
        sessionId: target,
        binding: { session },
        ready: Promise.resolve({ session }),
        release: () => {
          void 0;
        },
      });
    },
  };
  const ctx: MockClientCtx = {
    effects,
    listeners,
    registers,
    setCalls,
    mutateCalls,
    scope,
    bindings,
    openSessionCalls,
    openSessionThrows: false,
    effect(factory) {
      const disposer = factory();
      if (typeof disposer === "function") {
        effects.push(disposer);
      }
    },
    on(event, listener) {
      listeners.set(event, listener);
    },
    // 官方 `Context['get']` 是两条重载（已声明服务名 → `undefined | this[K]`，未声明名 →
    // `any`，见 installed cordis 的 `Context["get"]`），单个箭头签名同时满足不了两条，
    // 故一次性投影到官方面（与同类卡片的 effect 手法相同）。可选服务不建立依赖：本包只
    // `get("uiWorkspace")` 取导航，其它名字交回 undefined（等价宿主未装配该服务）。
    get: ((name: string): unknown =>
      name === "uiWorkspace"
        ? {
            openSession: (target: string) => {
              if (ctx.openSessionThrows) {
                throw new Error("navigation unavailable");
              }
              openSessionCalls.push(target);
            },
          }
        : undefined) as ApplyCtx["get"],
    slots: {
      inject(name, factory) {
        slots.set(name, factory);
      },
      // 自引用 mock：unregister 只在稍后被调用，读到的 entry 那时已初始化 ⇒
      // 声明期即完成绑定，`const` 一步到位，无需 prefer-const 豁免。
      register(desc, component) {
        const entry: TestSlotReg = {
          ...desc,
          component,
          unregister: () => {
            const idx = registers.indexOf(entry);
            if (idx !== -1) {
              registers.splice(idx, 1);
            }
          },
        };
        registers.push(entry);
        return entry.unregister;
      },
      get(name) {
        return slots.get(name);
      },
      get size() {
        return slots.size;
      },
    },
    sessions,
    configForms: {
      get: (entryId: string) => {
        formEntryIds.push(entryId);
        return scope;
      },
    },
    formEntryIds,
    locales,
    locale: {
      register(ns, dicts) {
        locales.push({ ns, dicts });
        return () => {
          void 0;
        };
      },
      // bind 交出的 translator 即中文假字典：装配类断言里所有既有中文串都走它。
      // 用例改 holder.ctx.bindImpl 后，重新装配即换语言（真实宿主的 locale.bind 同样
      // 是稳定身份，语言切换由宿主驱动 slot 重渲染，这里以重装配等价模拟）。
      bind: () => holder.ctx?.bindImpl ?? tZh,
    },
  };
  holder.ctx = ctx;
  return ctx;
}

/** 装配一份独立 ctx；translator 决定 apply 交出去的语言（默认中文，双语用例传 en）。 */
function applyWithCtx(translator: Translate = tZh): MockClientCtx {
  // 每次独立装配都重放（apply 幂等守卫按"一次 apply 一次装配"语义设计，
  // 同一用例内多次取独立 ctx 时需复位，否则后续 apply 直接 return）。
  globalThis.__sessionRescueApplied = undefined;
  stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
  const ctx = makeClientCtx();
  ctx.bindImpl = translator;
  clientApply(ctx as never);
  return ctx;
}

describe("apply 装配（幂等守卫 / slot 注册 / 不写 document.head）", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("注册 dock、turnTail、toast、settings 与会话侧栏五个 slot；重复 apply 幂等", () => {
    const ctx = applyWithCtx();
    assert.equal(ctx.slots.size, 5);
    clientApply(ctx as never);
    assert.equal(ctx.slots.size, 5, "重复 apply 不得重复注册");
    assert.equal(ctx.registers.length, 0, "slot factory 未调用前不注册");
    // 触发 dock factory → 注册 conversation.input.dock（order 30：排在官方 queue(20) 之后）
    ctx.slots.get(DOCK_SLOT)?.();
    assert.equal(ctx.registers.length, 1);
    assert.equal(ctx.registers[0]?.name, DOCK_SLOT);
    assert.equal(ctx.registers[0].order, 30);
    // 触发 turnTail factory → 注册 conversation.chat.turnTail（回合级动作的新家）
    ctx.slots.get(TURN_TAIL_SLOT)?.();
    assert.equal(ctx.registers.length, 2);
    assert.equal(ctx.registers[1]?.name, TURN_TAIL_SLOT);
    assert.equal(ctx.registers[1].order, 30);
    // 两个条目的 inject 面都要交全 actions/t：调用一遍，确认形状（漏一位就是运行时
    // 组件读 props 时才炸）
    const tailInject = ctx.registers[1].inject?.() as { actions?: unknown; t?: unknown };
    assert.ok(tailInject.actions !== undefined && tailInject.t !== undefined, "turnTail inject 面");
    // 触发 toast factory → 注册 shell.overlay（耗尽升级提示）
    ctx.slots.get(TOAST_SLOT)?.();
    assert.equal(ctx.registers.length, 3);
    assert.equal(ctx.registers[2]?.name, TOAST_SLOT);
    const toastInject = ctx.registers[2].inject?.() as { t?: unknown };
    assert.ok(toastInject.t !== undefined, "toast inject 面");
    // config factory → 注册 plugins.bundle.config（0.1.6 新契约），cleanup 释放 scope
    const settingsFactory = ctx.slots.get(BUNDLE_CONFIG_SLOT);
    assert.ok(settingsFactory);
    const cleanup = settingsFactory();
    assert.equal(ctx.registers.length, 4);
    // 卡片注册项的 key 必须是 **bundle 包名**（宿主按包名派发 plugins.bundle.config，
    // 证据链见 test/profile-bundle.ts）；裸条目 id 只喂 configForms.get()（同文件
    // 「apply 取配置表单」那条用例）。三个 list 槽的 `id: "session-rescue"` 是各槽的
    // 条目 id，与本 key 无关。
    assert.equal(ctx.registers[3]?.key, profileBundleName(), "设置卡按 bundle 包名 keyed");
    assert.notEqual(
      ctx.registers[3].key,
      patchEntryId(),
      "key 写成不带包名的条目 id = 插件页永不出卡",
    );
    cleanup?.();
    assert.equal(ctx.registers.length, 3, "unregister 生效");
    // 会话侧栏工厂 → 注册 conversation.session.panel.section（id 固定、order 110、
    // label 走本包字典、inject 交 t 与读取器）。工厂不跑就等于这个面从未装配。
    const panelFactory = ctx.slots.get("conversation.session.panel.section");
    assert.ok(panelFactory, "会话侧栏 slot 工厂已登记");
    const panelCleanup = panelFactory();
    assert.equal(ctx.registers.length, 4);
    const panelReg = ctx.registers.at(3);
    assert.ok(panelReg, "panel 注册已登记");
    assert.equal(panelReg.name, "conversation.session.panel.section");
    assert.equal(panelReg.id, "session-rescue-status");
    assert.equal(panelReg.order, 110);
    assert.equal(panelReg.label?.(), tZh("resumeSection"));
    const panelInject = panelReg.inject?.() as { t?: unknown; reader?: unknown };
    assert.ok(panelInject.t !== undefined, "panel inject 面带翻译器");
    assert.ok("reader" in panelInject, "panel inject 面带读取器键（装配期可能尚未就绪）");
    panelCleanup?.();
    assert.equal(ctx.registers.length, 3, "panel unregister 生效");
  });

  it("effect：apply claim 与 locale 字典在卸载时清理，且不写 document.head", () => {
    const append = vi.spyOn(document.head, "append");
    try {
      const ctx = applyWithCtx();
      assert.equal(ctx.effects.length, 2, "apply claim + locale 字典 effect 各一个");
      assert.equal(append.mock.calls.length, 0, "样式由宿主 renderer 管理");
      for (const fn of ctx.effects) {
        fn();
      }
      assert.equal(append.mock.calls.length, 0, "卸载路径也不得写 document.head");
    } finally {
      append.mockRestore();
    }
  });
});

function actionsOf(): {
  sendSameSession: (id: string, text: string) => Promise<unknown>;
  stopAndReask: (id: string, text: string) => Promise<unknown>;
  forkAndSend: (id: string, atSeq: number | null, text: string) => Promise<unknown>;
} {
  const ctx = applyWithCtx();
  ctx.slots.get(DOCK_SLOT)?.();
  const reg = ctx.registers[0]!;
  const injected = reg.inject?.() as {
    actions: {
      sendSameSession: (id: string, text: string) => Promise<unknown>;
      stopAndReask: (id: string, text: string) => Promise<unknown>;
      forkAndSend: (id: string, atSeq: number | null, text: string) => Promise<unknown>;
    };
  };
  return injected.actions;
}

describe("createActions 业务动作（经 apply 注入的 actions）", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("binding 缺失 → 各动作返回 session-unavailable（不炸）", async () => {
    const actions = actionsOf();
    assert.deepEqual(await actions.sendSameSession("ghost", "x"), {
      ok: false,
      code: SESSION_UNAVAILABLE_CODE,
      message: "会话不可用",
    });
    assert.deepEqual(await actions.stopAndReask("ghost", "x"), {
      ok: false,
      code: SESSION_UNAVAILABLE_CODE,
      message: "会话不可用",
    });
    // fork 不经父会话 binding（按历史轮次切分）：ghost 无 binding → fork
    // stub 产出 child-ghost → 子 binding 缺失 → branch-unavailable。
    // fork-unavailable 仅用于首轮（atSeq null），由下方 forkAndSend 用例覆盖。
    assert.deepEqual(await actions.forkAndSend("ghost", 5, "x"), {
      ok: false,
      code: "branch-unavailable",
      message: "分支会话不可用",
    });
  });

  it("sendSameSession：prompt 成功/失败（failResult 透传 error 字段）", async () => {
    const ctx = applyWithCtx();
    const session = {
      prompt: async () => ({ ok: false, error: { code: "rejected", message: "no" } }),
      cancel: async () => ({ ok: true }),
      updateQueue: async () => ({ ok: true }),
    };
    ctx.bindings.set("s1", session);
    ctx.slots.get(DOCK_SLOT)?.();
    const { actions } = ctx.registers[0]!.inject!() as {
      actions: { sendSameSession: (sessionId: string, text: string) => Promise<unknown> };
    };
    assert.deepEqual(await actions.sendSameSession("s1", "t"), {
      ok: false,
      code: "rejected",
      message: "no",
    });
  });

  it("sendSameSession：失败体整位缺 error 也不抛（按无 code/message 透传）", async () => {
    const ctx = applyWithCtx();
    ctx.bindings.set("s1", {
      // 网关转发的是原样 JSON：`{ok:false}` 不带 error 也能到得了这一层。
      prompt: async () => ({ ok: false }),
      cancel: async () => ({ ok: true }),
      updateQueue: async () => ({ ok: true }),
    });
    ctx.slots.get(DOCK_SLOT)?.();
    const { actions } = ctx.registers[0]!.inject!() as {
      actions: { sendSameSession: (sessionId: string, text: string) => Promise<unknown> };
    };
    assert.deepEqual(await actions.sendSameSession("s1", "t"), { ok: false });
  });

  it("stopAndReask：先 cancel；确认 idle 时 steer 插队，取消失败仍 queue 并带半成功提示", async () => {
    const ctx = applyWithCtx();
    const calls: string[] = [];
    const prompts: { mode: string; requestId: string | undefined }[] = [];
    let cancelBehavior: "ok" | "reject" | "reject-empty" | "throw" = "ok";
    let promptResult: unknown = { ok: true };
    let running = false;
    let seq = 0;
    const session = {
      getSnapshot: () => ({ running }),
      subscribe: () => () => void 0,
      beginSubmission: () => {
        seq += 1;
        return { requestId: `req-${seq}`, abandon: () => void 0 };
      },
      prompt: async (
        _content: unknown,
        mode: string,
        _signal: unknown,
        requestId: string | undefined,
      ): Promise<unknown> => {
        calls.push("prompt");
        prompts.push({ mode, requestId });
        return promptResult;
      },
      cancel: async (): Promise<unknown> => {
        calls.push("cancel");
        if (cancelBehavior === "throw") {
          throw new Error("cancel boom");
        }
        if (cancelBehavior === "reject") {
          return { ok: false, error: { message: "cancel no" } };
        }
        if (cancelBehavior === "reject-empty") {
          return { ok: false, error: {} };
        }
        return { ok: true };
      },
      updateQueue: async () => ({ ok: true }),
    };
    ctx.bindings.set("s1", session);
    ctx.slots.get(DOCK_SLOT)?.();
    const { actions } = ctx.registers[0]!.inject!() as {
      actions: { stopAndReask: (sessionId: string, text: string) => Promise<unknown> };
    };
    // 1) cancel 成功且已 idle：steer 让重问排在已有排队回合之前。
    assert.deepEqual(await actions.stopAndReask("s1", "t"), { ok: true });
    assert.deepEqual(calls, ["cancel", "prompt"]);
    assert.deepEqual(prompts[0], { mode: "steer", requestId: "req-1" });
    // 2) cancel 被拒：当前回合还在跑，只能 queue；结果按半成功返回。
    calls.length = 0;
    cancelBehavior = "reject";
    running = true;
    assert.deepEqual(await actions.stopAndReask("s1", "t"), {
      ok: true,
      warning: "重问已入队，当前回合结束后会发出；停止本轮未生效（cancel no）",
    });
    assert.deepEqual(calls, ["cancel", "prompt"]);
    assert.deepEqual(prompts[1], { mode: "queue", requestId: "req-2" });
    // 3) 宿主没给理由：提示不带空括号；仍入队。
    calls.length = 0;
    cancelBehavior = "reject-empty";
    assert.deepEqual(await actions.stopAndReask("s1", "t"), {
      ok: true,
      warning: REASK_QUEUED_WARNING,
    });
    assert.deepEqual(calls, ["cancel", "prompt"]);
    assert.deepEqual(prompts[2], { mode: "queue", requestId: "req-3" });
    // 4) cancel 请求本身抛错：按未生效处理，仍入队并带异常文本。
    calls.length = 0;
    cancelBehavior = "throw";
    assert.deepEqual(await actions.stopAndReask("s1", "t"), {
      ok: true,
      warning: "重问已入队，当前回合结束后会发出；停止本轮未生效（Error: cancel boom）",
    });
    assert.deepEqual(calls, ["cancel", "prompt"]);
    assert.deepEqual(prompts[3], { mode: "queue", requestId: "req-4" });
    // 5) cancel 成功、入队失败：原样透传宿主理由，草稿由调用方保留。
    calls.length = 0;
    cancelBehavior = "ok";
    running = false;
    promptResult = { ok: false, error: { code: "prompt-no", message: "prompt no" } };
    assert.deepEqual(await actions.stopAndReask("s1", "t"), {
      ok: false,
      code: "prompt-no",
      message: "prompt no",
    });
    assert.deepEqual(calls, ["cancel", "prompt"]);
    assert.deepEqual(prompts[4], { mode: "steer", requestId: "req-5" });
  });

  it("stopAndReask：结果不明的失败重试复用 requestId；文本改动或明确拒绝才换身份", async () => {
    const ctx = applyWithCtx();
    let promptBehavior: "throw" | "ok" | "reject" = "throw";
    let running = false;
    const submits: string[] = [];
    const prompts: (string | undefined)[] = [];
    let seq = 0;
    const session = {
      getSnapshot: () => ({ running }),
      subscribe: () => () => void 0,
      beginSubmission: (input: { text: string }) => {
        submits.push(input.text);
        seq += 1;
        return { requestId: `req-${seq}`, abandon: () => void 0 };
      },
      prompt: async (
        _content: unknown,
        _mode: unknown,
        _signal: unknown,
        requestId: string | undefined,
      ): Promise<unknown> => {
        prompts.push(requestId);
        if (promptBehavior === "throw") {
          throw new Error("network");
        }
        return promptBehavior === "reject"
          ? { ok: false, error: { code: "no", message: "rejected" } }
          : { ok: true };
      },
      cancel: async () => {
        running = false;
        return { ok: true };
      },
    };
    ctx.bindings.set("s1", session);
    ctx.slots.get(DOCK_SLOT)?.();
    const { actions } = ctx.registers[0]!.inject!() as {
      actions: { stopAndReask: (sessionId: string, text: string) => Promise<unknown> };
    };
    // 传输层抛错：结果不明，台账保留身份。
    await assert.rejects(actions.stopAndReask("s1", "same"), /network/u);
    promptBehavior = "ok";
    // 同文本重试：不重新 beginSubmission，复用 req-1。
    assert.deepEqual(await actions.stopAndReask("s1", "same"), { ok: true });
    assert.deepEqual(submits, ["same"]);
    assert.deepEqual(prompts, ["req-1", "req-1"]);
    // 文本改动：旧身份作废，mint 新身份。
    promptBehavior = "throw";
    await assert.rejects(actions.stopAndReask("s1", "other"), /network/u);
    promptBehavior = "ok";
    assert.deepEqual(await actions.stopAndReask("s1", "other"), { ok: true });
    assert.deepEqual(submits, ["same", "other"]);
    assert.deepEqual(prompts, ["req-1", "req-1", "req-2", "req-2"]);
    // 宿主明确拒绝：身份已结算，下次同文本重试必须换新身份（不拿旧 id 赌去重）。
    promptBehavior = "reject";
    assert.deepEqual(await actions.stopAndReask("s1", "third"), {
      ok: false,
      code: "no",
      message: "rejected",
    });
    promptBehavior = "ok";
    assert.deepEqual(await actions.stopAndReask("s1", "third"), { ok: true });
    assert.deepEqual(submits, ["same", "other", "third", "third"]);
    assert.deepEqual(prompts, ["req-1", "req-1", "req-2", "req-2", "req-3", "req-4"]);
  });

  it("awaitSessionIdle：已 idle 直返；订阅回放/竞态/超时三条路径都收敛", async () => {
    // 1) 已 idle：不订阅。
    let subscribed = false;
    assert.equal(
      await awaitSessionIdle(
        {
          getSnapshot: () => ({ running: false }),
          subscribe: () => {
            subscribed = true;
            return () => void 0;
          },
        },
        100,
      ),
      true,
    );
    assert.equal(subscribed, false, "已 idle 不建立订阅");
    // 2) 运行中 → 订阅后翻假：返回 true 并退订。
    let running = true;
    let notify: (() => void) | undefined;
    let unsubscribed = false;
    const pending = awaitSessionIdle(
      {
        getSnapshot: () => ({ running }),
        subscribe: (fn) => {
          notify = fn;
          return () => {
            unsubscribed = true;
          };
        },
      },
      1000,
    );
    running = false;
    notify!();
    assert.equal(await pending, true);
    assert.equal(unsubscribed, true);
    // 3) 超时：仍运行 → false；回调在运行中触发也不误判。
    running = true;
    unsubscribed = false;
    const timedOut = awaitSessionIdle(
      {
        getSnapshot: () => ({ running }),
        subscribe: (fn) => {
          notify = fn;
          return () => {
            unsubscribed = true;
          };
        },
      },
      20,
    );
    notify!();
    assert.equal(await timedOut, false, "超时按未收敛返回");
    assert.equal(unsubscribed, true);
    // 4) 同步回放：subscribe 内就翻假并回调 → 不能等到超时，且补一次退订。
    running = true;
    unsubscribed = false;
    assert.equal(
      await awaitSessionIdle(
        {
          getSnapshot: () => ({ running }),
          subscribe: (fn) => {
            running = false;
            fn();
            return () => {
              unsubscribed = true;
            };
          },
        },
        1000,
      ),
      true,
    );
    assert.equal(unsubscribed, true);
  });

  it("createReaskLedger：超上限淘汰最旧并退休回显；limit=0 的空表分支可达", () => {
    const abandoned: string[] = [];
    const request = (text: string): ReaskRequest => ({
      text,
      requestId: `req-${text}` as never,
      abandon: () => {
        abandoned.push(text);
      },
    });
    const ledger = createReaskLedger(1);
    ledger.remember("a", request("a"));
    ledger.remember("b", request("b"));
    assert.equal(ledger.get("a"), undefined, "最旧一条被淘汰");
    assert.equal(ledger.get("b")?.text, "b");
    assert.deepEqual(abandoned, ["a"], "淘汰时退休旧回显");
    const empty = createReaskLedger(0);
    empty.remember("c", request("c"));
    assert.equal(empty.get("c")?.text, "c", "空表时不误淘汰新条目");
  });

  it("createHostReaskLedger：超上限淘汰最旧；limit=0 的空表分支可达", () => {
    const ledger = createHostReaskLedger(1);
    ledger.remember("a", { text: "a", requestId: "1" });
    ledger.remember("b", { text: "b", requestId: "2" });
    assert.equal(ledger.get("a"), undefined, "最旧一条被淘汰");
    assert.equal(ledger.get("b")?.requestId, "2");
    const empty = createHostReaskLedger(0);
    empty.remember("c", { text: "c", requestId: "3" });
    assert.equal(empty.get("c")?.requestId, "3", "空表时不误淘汰新条目");
  });

  it("reaskViaHost：宿主返回 ok:false 或非对象时透传失败并清台账", async () => {
    const ledger = createHostReaskLedger();
    const options = { ledger, queuedCancelFailed: "queued" };
    assert.deepEqual(
      await reaskViaHost(
        async () => ({ ok: false, code: "x", message: "nope" }),
        "s1",
        "t",
        options,
      ),
      { ok: false, code: "x", message: "nope" },
    );
    assert.equal(ledger.get("s1"), undefined, "明确失败后身份结算");
    assert.deepEqual(await reaskViaHost(async () => "bad", "s1", "t", options), { ok: false });
  });

  it("stopAndReask：宿主 Remote 有 reask 时走 host prepend，失败重试复用 requestId", async () => {
    const calls: { sessionId: string; text: string; requestId: string }[] = [];
    let behavior: "ok" | "warn" | "throw" = "ok";
    const reader: RescueReader = {
      state: async () => ({}),
      cancel: async () => ({}),
      toggle: async () => ({}),
      resume: async () => ({}),
      retryProviders: async () => ({}),
      retryPolicy: async () => ({}),
      reask: async (sessionId, text, requestId) => {
        calls.push({ sessionId, text, requestId });
        if (behavior === "throw") {
          throw new Error("network");
        }
        return behavior === "warn" ? { ok: true, warning: "cancel-failed" } : { ok: true };
      },
    };
    const sessions = {
      binding: (id: string): unknown => (id === "s1" ? { session: {} } : undefined),
      fork: async (): Promise<string> => "child",
      using: async (): Promise<never> => {
        throw new Error("unused");
      },
    };
    const actions = createActions(sessions as never, () => void 0, reader, tZh);
    const sid = brandString<SessionId>("s1");
    assert.deepEqual(await actions.stopAndReask(sid, "hello"), { ok: true });
    const first = calls.at(0);
    assert.ok(first !== undefined);
    assert.equal(first.sessionId, "s1");
    assert.equal(first.text, "hello");
    const firstId = first.requestId;
    assert.deepEqual(await actions.stopAndReask(sid, "hello"), { ok: true });
    const second = calls.at(1);
    assert.ok(second !== undefined);
    assert.notEqual(second.requestId, firstId, "成功后的再次发起是新动作");
    assert.deepEqual(await actions.stopAndReask(sid, "other"), { ok: true });
    const third = calls.at(2);
    assert.ok(third !== undefined);
    assert.notEqual(third.requestId, firstId, "文本改动换新身份");
    behavior = "warn";
    assert.deepEqual(await actions.stopAndReask(sid, "warn"), {
      ok: true,
      warning: REASK_QUEUED_WARNING,
    });
    behavior = "throw";
    await assert.rejects(actions.stopAndReask(sid, "boom"), /network/u);
    const boomId = calls.at(-1)?.requestId;
    assert.ok(boomId !== undefined);
    behavior = "ok";
    assert.deepEqual(await actions.stopAndReask(sid, "boom"), { ok: true });
    assert.equal(calls.at(-1)?.requestId, boomId, "结果不明失败重试复用身份");
  });

  it("forkAndSend：fork 抛错 → fork-failed；分支 binding 缺失 → branch-unavailable", async () => {
    const ctx = applyWithCtx();
    ctx.forkImpl = async () => {
      throw new Error("fork exploded");
    };
    ctx.slots.get(DOCK_SLOT)?.();
    const { actions } = ctx.registers[0]!.inject!() as {
      actions: {
        forkAndSend: (sessionId: string, turn: number | null, text: string) => Promise<unknown>;
      };
    };
    const failed = (await actions.forkAndSend("s1", 5, "x")) as { code?: string; message?: string };
    assert.equal(failed.code, "fork-failed");
    assert.equal(failed.message, "fork exploded");

    // 分支创建成功但子会话 binding 缺失
    const ctx2 = applyWithCtx();
    ctx2.slots.get(DOCK_SLOT)?.();
    const actions2 = (
      ctx2.registers[0]!.inject!() as {
        actions: {
          forkAndSend: (sessionId: string, turn: number | null, text: string) => Promise<unknown>;
        };
      }
    ).actions;
    assert.deepEqual(await actions2.forkAndSend("s1", 5, "x"), {
      ok: false,
      code: "branch-unavailable",
      message: "分支会话不可用",
    });
  });

  it("forkAndSend 成功：fork 子会话 → prompt", async () => {
    const ctx = applyWithCtx();
    const prompts: { id: string; text: string }[] = [];
    ctx.bindings.set("child-s1", {
      prompt: async (content: { type: string; text: string }[]) => {
        prompts.push({ id: "child-s1", text: content[0]?.text ?? "" });
        return { ok: true };
      },
      cancel: async () => ({ ok: true }),
      updateQueue: async () => ({ ok: true }),
    });
    ctx.slots.get(DOCK_SLOT)?.();
    const { actions } = ctx.registers[0]!.inject!() as {
      actions: {
        forkAndSend: (sessionId: string, turn: number | null, text: string) => Promise<unknown>;
      };
    };
    assert.deepEqual(await actions.forkAndSend("s1", 5, "forked text"), { ok: true });
    assert.deepEqual(prompts, [{ id: "child-s1", text: "forked text" }]);
    // 这条就是此次改对的语义：「切到子会话」是 view owner 的导航（官方
    // `ctx.uiWorkspace.openSession(target)`），旧实现叫 `sessions.open(childId)` 在真宿主上
    // 是 undefined 成员 → TypeError → 整条 fork 分支被 catch 成一次失败。
    assert.deepEqual(ctx.openSessionCalls, ["child-s1"], "fork 后应把视图切到子会话");
  });

  it("forkAndSend：导航抛错不影响已经建好的子会话与这次发送", async () => {
    const ctx = applyWithCtx();
    ctx.openSessionThrows = true;
    const prompts: string[] = [];
    ctx.bindings.set("child-s1", {
      prompt: async (content: { type: string; text: string }[]) => {
        prompts.push(content[0]?.text ?? "");
        return { ok: true };
      },
      cancel: async () => ({ ok: true }),
      updateQueue: async () => ({ ok: true }),
    });
    ctx.slots.get(DOCK_SLOT)?.();
    const { actions } = ctx.registers[0]!.inject!() as {
      actions: {
        forkAndSend: (sessionId: string, turn: number | null, text: string) => Promise<unknown>;
      };
    };
    // 导航是可选服务：切不过去只是少一次导航，fork 与发送是主功能。
    assert.deepEqual(await actions.forkAndSend("s1", 5, "still sent"), { ok: true });
    assert.deepEqual(prompts, ["still sent"]);
    assert.deepEqual(ctx.openSessionCalls, [], "抛错的导航没有记录目标");
  });
});

// ── dock 组件渲染（RescueDockView 经 apply slot 获取，真实 DOM 挂载）──────

interface DockActionsStub {
  sendSameSession: (id: string, text: string) => Promise<unknown>;
  stopAndReask: (id: string, text: string) => Promise<unknown>;
  forkAndSend: (id: string, atSeq: number | null, text: string) => Promise<unknown>;
}

function makeDockStub(): { actions: DockActionsStub; calls: { name: string; args: unknown[] }[] } {
  const calls: { name: string; args: unknown[] }[] = [];
  const actions: DockActionsStub = {
    sendSameSession: async (id, text) => {
      calls.push({ name: "sendSameSession", args: [id, text] });
      return { ok: true };
    },
    stopAndReask: async (id, text) => {
      calls.push({ name: "stopAndReask", args: [id, text] });
      return { ok: true };
    },
    forkAndSend: async (id, atSeq, text) => {
      calls.push({ name: "forkAndSend", args: [id, atSeq, text] });
      return { ok: true };
    },
  };
  return { actions, calls };
}

function dockComponent(): unknown {
  const ctx = applyWithCtx();
  ctx.slots.get(DOCK_SLOT)?.();
  return ctx.registers[0]!.component;
}

interface DockNode {
  kind: string;
  seq: number;
  turn?: number;
  message?: string;
  code?: string;
  retryState?: string;
  interrupted?: boolean;
  content?: { type: string; text: string }[];
}

interface DockView {
  nodes: DockNode[];
  turnEnds: Map<number, number>;
  runningCalls: { turn?: number }[];
  running: boolean;
  removed: boolean;
  lastAgentError: string | null;
  /** 0.1.6：inbox "next-turn" 线格式（UserMessage 子集），经 projection 注入。 */
  queue: { id: string; content?: { type: string; text?: string }[] }[];
}

/** useSession 快照的真实形状（src DockProps 契约子集；0.1.6 起无 queue）。 */
interface SessionSnapshot {
  running: boolean;
  removed: boolean;
  lastAgentError: string | null;
}

interface DockPropsForTest {
  sessionId: string;
  actions: DockActionsStub;
  /** 官方 ctx.locale.bind 的结果由框架经 slot inject 下发（见 apply）：真实挂载
   *  必然带上，故测试替身同样按必填声明，避免漏传只在运行时才炸。 */
  t: Translate;
  useChat: <Out>(
    sel: (snap: {
      legacy: {
        nodes: DockNode[];
        turnEnds: Map<number, number>;
        runningCalls: { turn?: number }[];
      };
    }) => Out,
  ) => Out;
  useSession: <Out>(sel: (snap: SessionSnapshot) => Out) => Out;
  useProjection: (name: string) => unknown;
}

/** 框架不含 slots 契约的形态：useProjection 整个缺席（0.1.5 之前的宿主）。 */
type DockPropsWithoutProjection = Omit<DockPropsForTest, "useProjection">;

interface MountDockOptions {
  /** 覆盖用例侧 fetch 路由（默认只服务 STATE_URL）。 */
  route?: (url: string) => FetchRoute;
  /** 不注入 useProjection：验证 seat 缺席时 dock 回空队列而非抛错。 */
  noProjection?: boolean;
  /** 下发给 dock 的 translator（默认中文；双语用例传 en 走同一渲染路径）。 */
  t?: Translate;
}

/** 挂载 dock：先复位全局 store 再写入 sessionState（useSyncExternalStore 真实订阅
 *  轮询（快慢档见 nextPollMs），stub 需路由 STATE_URL 保证内容不漂移；每次挂载都重新起一根 root）。 */
/** dock 里的每会话开关（设置卡同款 switch：无文本内容，按角色取）。 */
function dockSwitch(el: HTMLElement): HTMLButtonElement | null {
  return el.querySelector<HTMLButtonElement>('[role="switch"]');
}

/** switch 的选中态读数（"true"/"false"/null）；选择器缺省为 dock 那枚。 */
function switchChecked(el: HTMLElement, selector = '[role="switch"]'): string | null {
  return el.querySelector<HTMLButtonElement>(selector)?.getAttribute("aria-checked") ?? null;
}

/** 会话已开始的视图（转录非空）：开关行只在已开始会话上渲染（③）。 */
const withNode: Partial<DockView> = {
  nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] }],
};

async function mountDock(
  view: Partial<DockView>,
  sessionState: unknown,
  opts: MountDockOptions = {},
): Promise<{
  container: HTMLElement;
  stub: ReturnType<typeof makeDockStub>;
  rerender: (view2: Partial<DockView>) => Promise<void>;
}> {
  await unmountRoot();
  resetStateStore();
  const stub = makeDockStub();
  const body = sessionState as RescueStateBody | null;
  rescueState.data = body;
  rescueState.stableKey = JSON.stringify(body);
  // 先捕获组件（applyWithCtx 内部带默认 stub），再覆盖用例路由。
  const comp = dockComponent() as React.ComponentType<DockPropsForTest>;
  stubFetch(
    opts.route ??
      ((url) =>
        url === STATE_URL ? { ok: true, body } : { ok: true, body: { ok: true, sessions: {} } }),
  );
  const propsFor = (view2: Partial<DockView>): DockPropsWithoutProjection => ({
    sessionId: "s1",
    actions: stub.actions,
    t: opts.t ?? tZh,
    useChat: (sel) =>
      sel({
        legacy: {
          nodes: view2.nodes ?? [],
          turnEnds: view2.turnEnds ?? new Map<number, number>(),
          runningCalls: view2.runningCalls ?? [],
        },
      }),
    useSession: (sel) =>
      sel({
        running: view2.running ?? false,
        removed: view2.removed ?? false,
        lastAgentError: view2.lastAgentError ?? null,
      }),
  });
  const withProjection = (
    view2: Partial<DockView>,
  ): DockPropsForTest | DockPropsWithoutProjection =>
    opts.noProjection === true
      ? propsFor(view2)
      : {
          ...propsFor(view2),
          useProjection: (name) =>
            name === "inbox" ? { "next-turn": view2.queue ?? [] } : undefined,
        };
  rescueState.reader = readerFromFetch();
  await mount(React.createElement(comp, withProjection(view) as DockPropsForTest));
  return {
    container: mountHost,
    stub,
    rerender: async (view2: Partial<DockView>) => {
      await act(async () => {
        root!.render(React.createElement(comp, withProjection(view2) as DockPropsForTest));
      });
    },
  };
}

function turnTailComponent(): unknown {
  const ctx = applyWithCtx();
  ctx.slots.get(TURN_TAIL_SLOT)?.();
  return ctx.registers[0]!.component;
}

function toastHostComponent(): unknown {
  const ctx = applyWithCtx();
  ctx.slots.get(TOAST_SLOT)?.();
  return ctx.registers[0]!.component;
}

/** 清空 toast 台账与去重位（模块级状态，用例间互不串台）。 */
function resetToasts(): void {
  rescueToasts.items = [];
  rescueToasts.nextSeq = 0;
}

/** turnTail 条目的 owner 测试替身：真实挂载时属主交 TurnLocation 全形；测试只消费
 *  `turn` 号与（F1 判据的）`end.data.reason.kind` 两位，其余字段留给真实宿主。 */
function turnTailOwnerForTest(
  turn: number,
  endReason: string | undefined,
): Record<string, unknown> {
  return {
    turn,
    ...(endReason === undefined
      ? {}
      : {
          end: {
            type: "turn/end",
            data: { turn, reason: { kind: endReason } },
          },
        }),
  };
}

/** 挂载 turnTail 条目：与 mountDock 同一套 view 替身，外加 owner 的回合号与（可选的）
 *  owner 终态 reason.kind。turnTail 不读轮询快照，也不发 /state——无需 fetch 替身。 */
async function mountTurnTail(
  view: Partial<DockView>,
  ownerTurn: number,
  opts: { t?: Translate; endReason?: string } = {},
): Promise<{
  container: HTMLElement;
  stub: ReturnType<typeof makeDockStub>;
  rerender: (view2: Partial<DockView>) => Promise<void>;
}> {
  await unmountRoot();
  const stub = makeDockStub();
  const comp = turnTailComponent() as React.ComponentType<Record<string, unknown>>;
  const propsFor = (view2: Partial<DockView>, ownerTurn2: number): Record<string, unknown> => ({
    sessionId: "s1",
    turn: turnTailOwnerForTest(ownerTurn2, opts.endReason),
    seq: view2.turnEnds?.get(ownerTurn2) ?? 0,
    openFile: (path: string): string => path,
    actions: stub.actions,
    t: opts.t ?? tZh,
    useChat: (
      sel: (snap: {
        legacy: {
          nodes: DockNode[];
          turnEnds: Map<number, number>;
          runningCalls: { turn?: number }[];
        };
      }) => unknown,
    ) =>
      sel({
        legacy: {
          nodes: view2.nodes ?? [],
          turnEnds: view2.turnEnds ?? new Map<number, number>(),
          runningCalls: view2.runningCalls ?? [],
        },
      }),
    useSession: (sel: (snap: SessionSnapshot) => unknown) =>
      sel({
        running: view2.running ?? false,
        removed: view2.removed ?? false,
        lastAgentError: view2.lastAgentError ?? null,
      }),
  });
  await mount(React.createElement(comp, propsFor(view, ownerTurn)));
  return {
    container: mountHost,
    stub,
    rerender: async (view2: Partial<DockView>) => {
      await act(async () => {
        root!.render(React.createElement(comp, propsFor(view2, ownerTurn)));
      });
    },
  };
}

describe("RescueDockView 渲染决策", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("宿主不带 slots 契约（useProjection 整个缺席）→ dock 照常渲染不抛错", async () => {
    // 0.1.5 之前的宿主没有 useProjection：inbox seat 缺席时排队读取接口回空而不是抛。
    const { container } = await mountDock(
      withNode,
      { ok: true, sessions: {} },
      { noProjection: true },
    );
    assert.ok(container.textContent.length > 0, "dock 仍渲染出内容");
    assert.equal(container.textContent.includes("undefined"), false, "缺席的投影不漏进文案");
  });

  it("inbox 投影交回坏形状：非数组 / 条目 content 不是数组 / 条目不是对象 ⇒ 都退化成空队列", async () => {
    // 投影是宿主交进来的外部输入。这一炸炸掉的是整张 dock（用户连取消都点不到），
    // 而不是队列里的一行，所以宽容这条要有判据——本节标题此前是空头承诺。
    // 判据取「与空队列渲染得一模一样」：只断渲染出来了，半截文案漏进来也算过。
    const baseline = await mountDock({ ...withNode, queue: [] }, { ok: true, sessions: {} });
    const emptyText = baseline.container.textContent;
    assert.ok(emptyText.length > 0, "空队列基线本身要有内容，否则这组比对比不出东西");
    const expectEmptyLike = async (label: string, queue: unknown): Promise<void> => {
      const bad = await mountDock(
        { ...withNode, queue: queue as never },
        { ok: true, sessions: {} },
      );
      assert.equal(bad.container.textContent, emptyText, `${label}：坏形状要退化成空队列`);
      assert.equal(
        bad.container.textContent.includes("undefined"),
        false,
        `${label}：坏形状不得漏出 undefined 文案`,
      );
    };
    await expectEmptyLike("非数组", "not-an-array");
    await expectEmptyLike("条目 content 不是数组", [{ id: "x", content: "text" }]);
    await expectEmptyLike("条目不是对象", [42]);
  });

  it("pending 横幅：显示倒计时；点取消 → 走 cancel 读取接口", async () => {
    const body: RescueStateBody = {
      ok: true,
      sessions: {
        s1: {
          count: 1,
          lastFireAt: 0,
          pending: { turn: 2, kind: "resume", fireAt: 0, remainingMs: 5000 },
          disabled: false,
        },
      },
    };
    const { container, stub } = await mountDock({}, body);
    assert.match(container.textContent, /5s 后自动续跑/u, "倒计时文案");
    const cancelBtn = buttonByText(container, "取消");
    assert.ok(cancelBtn, "横幅带取消按钮");
    await act(async () => {
      cancelBtn.click();
    });
    await act(async () => {
      await flush();
    });
    const call = fetchCalls.find((entry) => entry.url.startsWith(CANCEL_URL));
    assert.ok(call, "取消走 cancel 端点");
    assert.equal(stub.calls.length, 0, "取消不触发业务动作");
  });

  it("suspended 横幅：文案为连接中断（不显示倒计时）", async () => {
    const body: RescueStateBody = {
      ok: true,
      sessions: {
        s1: {
          count: 1,
          lastFireAt: 0,
          pending: {
            turn: 2,
            kind: "unfinished",
            fireAt: 0,
            remainingMs: 999,
            suspended: true,
          },
          disabled: false,
        },
      },
    };
    const { container } = await mountDock({}, body);
    assert.match(container.textContent, /连接中断，重连后将自动补跑/u, "挂起文案用 kind=补跑");
  });

  it("running + 有最后用户消息：停止重问先展开草稿，确认后按预填原文入队", async () => {
    const { container, stub } = await mountDock(
      {
        nodes: [{ kind: "user", seq: 1, turn: 2, content: [{ type: "text", text: "go" }] }],
        turnEnds: new Map([[2, 5]]),
        running: true,
      },
      null,
    );
    const stopBtn = buttonContaining(container, "停止并重问");
    assert.ok(stopBtn, "running 时显示停止重问");
    await act(async () => {
      stopBtn.click();
    });
    const area = container.querySelector("textarea");
    assert.ok(area, "先展开草稿再停（不直接原样重发）");
    assert.equal(area.value, "go", "预填最后用户消息");
    const confirmBtn = buttonContaining(container, "停止并重问");
    assert.ok(confirmBtn, "草稿态的确认按钮");
    await act(async () => {
      reactProps<{ onClick: () => void }>(confirmBtn).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls[0]?.name, "stopAndReask");
    assert.equal(stub.calls[0].args[1], "go", "未改动时按预填原文入队");
  });

  it("停止重问草稿：可改文本后入队；Esc 收起；失败时草稿保留", async () => {
    const { container, stub } = await mountDock(
      {
        nodes: [{ kind: "user", seq: 1, turn: 2, content: [{ type: "text", text: "go" }] }],
        turnEnds: new Map([[2, 5]]),
        running: true,
      },
      null,
    );
    const expand = buttonContaining(container, "停止并重问");
    assert.ok(expand, "展开按钮");
    await act(async () => {
      expand.click();
    });
    const area = container.querySelector("textarea");
    assert.ok(area);
    // Esc 收起回按钮行
    await act(async () => {
      reactProps<{ onKeyDown: (ev: { key: string; preventDefault: () => void }) => void }>(
        area,
      ).onKeyDown({ key: "Escape", preventDefault: () => void 0 });
    });
    assert.equal(container.querySelector("textarea"), null, "Esc 后收起");
    // 重新展开 → 改文本 → 确认 → 发修改后的文本
    const expand2 = buttonContaining(container, "停止并重问");
    assert.ok(expand2, "再次展开");
    await act(async () => {
      expand2.click();
    });
    const area2 = container.querySelector("textarea");
    assert.ok(area2, "重新展开");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(area2).onChange({
        target: { value: "换个问法" },
      });
    });
    const confirm2 = buttonContaining(container, "停止并重问");
    assert.ok(confirm2, "确认按钮");
    await act(async () => {
      reactProps<{ onClick: () => void }>(confirm2).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls[0]?.args[1], "换个问法", "发修改后的文本");
    assert.equal(container.querySelector("textarea"), null, "成功后收起");
    // 失败时草稿保留：下次展开前先造一次失败
    const expand3 = buttonContaining(container, "停止并重问");
    assert.ok(expand3, "再次展开");
    await act(async () => {
      expand3.click();
    });
    stub.actions.stopAndReask = async (): Promise<unknown> => ({
      ok: false,
      code: "busy",
      message: "稍后再试",
    });
    const area3 = container.querySelector("textarea");
    assert.ok(area3);
    const confirm3 = buttonContaining(container, "停止并重问");
    assert.ok(confirm3, "失败路径的确认按钮");
    await act(async () => {
      reactProps<{ onClick: () => void }>(confirm3).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("busy: 稍后再试"), "失败文案就地显示");
    const area4 = container.querySelector("textarea");
    assert.ok(area4, "失败时草稿不收起");
  });

  it("停止重问：cancel 已生效而重问发送失败 → 草稿与错误不随 running 收起，可直接重试", async () => {
    const view = {
      nodes: [{ kind: "user", seq: 1, turn: 2, content: [{ type: "text", text: "go" }] }],
      turnEnds: new Map([[2, 5]]),
      running: true,
    };
    const { container, stub, rerender } = await mountDock(view, null);
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    const area = container.querySelector("textarea");
    assert.ok(area);
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(area).onChange({
        target: { value: "换个问法" },
      });
    });
    const stop = Promise.withResolvers<unknown>();
    stub.actions.stopAndReask = (): Promise<unknown> => stop.promise;
    const confirm = buttonContaining(container, "停止并重问");
    assert.ok(confirm);
    await act(async () => {
      reactProps<{ onClick: () => void }>(confirm).onClick();
    });
    // 宿主侧 cancel 已生效（running 翻假），重问 RPC 还在路上：草稿不能被收起。
    await rerender({ ...view, running: false });
    assert.ok(container.querySelector("textarea"), "在途窗口内草稿保留");
    await act(async () => {
      stop.resolve({ ok: false, code: "prompt-no", message: "prompt no" });
      await flush();
    });
    const kept = container.querySelector("textarea");
    assert.ok(kept, "重问失败后草稿仍可见");
    assert.equal(kept.value, "换个问法", "编辑后的文本没丢");
    assert.ok(container.textContent.includes("prompt-no: prompt no"), "失败原因就地显示");
    // 再次确认即重试：cancel 已是空操作，prompt 用保留的草稿再发一次。
    let retried: string | null = null;
    stub.actions.stopAndReask = async (_id: string, text: string): Promise<unknown> => {
      retried = text;
      return { ok: true };
    };
    const retry = buttonContaining(container, "停止并重问");
    assert.ok(retry);
    await act(async () => {
      reactProps<{ onClick: () => void }>(retry).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(retried, "换个问法");
    assert.equal(container.querySelector("textarea"), null, "成功后收起");
  });

  it("停止重问草稿：回合自然结束（无在途/失败）→ 立即收起，不留一帧", async () => {
    const view = {
      nodes: [{ kind: "user", seq: 1, turn: 2, content: [{ type: "text", text: "go" }] }],
      turnEnds: new Map([[2, 5]]),
      running: true,
    };
    const { container, rerender } = await mountDock(view, null);
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    assert.ok(container.querySelector("textarea"), "运行中展开草稿");
    await rerender({ ...view, running: false });
    assert.equal(container.querySelector("textarea"), null, "自然结束立即收起");
  });

  it("停止重问：取消失败但重问已入队 → 半成功提示并收起", async () => {
    const view = {
      nodes: [{ kind: "user", seq: 1, turn: 2, content: [{ type: "text", text: "go" }] }],
      turnEnds: new Map([[2, 5]]),
      running: true,
    };
    const { container, stub } = await mountDock(view, null);
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    const area = container.querySelector("textarea");
    assert.ok(area);
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(area).onChange({
        target: { value: "换个问法" },
      });
    });
    stub.actions.stopAndReask = async (id: string, text: string): Promise<unknown> => {
      stub.calls.push({ name: "stopAndReask", args: [id, text] });
      return {
        ok: true,
        warning: REASK_QUEUED_WARNING,
      };
    };
    const confirm = buttonContaining(container, "停止并重问");
    assert.ok(confirm);
    await act(async () => {
      reactProps<{ onClick: () => void }>(confirm).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls.at(-1)?.args[1], "换个问法");
    assert.equal(container.querySelector("textarea"), null, "半成功也收起草稿");
    assert.ok(container.textContent.includes("重问已入队"), "半成功提示可见");
  });

  it("开关行：off 显示已关闭与开启按钮；unknown 时不显示行", async () => {
    const body: RescueStateBody = {
      ok: true,
      sessions: { s1: { count: 0, lastFireAt: 0, pending: null, disabled: true } },
    };
    const { container } = await mountDock(withNode, body);
    assert.ok(container.textContent.includes("已关闭"), "off 状态文案");
    const sw = dockSwitch(container);
    assert.ok(sw !== null, "off 时 switch 在行上");
    assert.equal(switchChecked(container), "false", "off ⇒ switch 未选中");
    // rescue 快照未就绪（null）→ 无开关行
    const { container: v2 } = await mountDock({}, null);
    assert.ok(!v2.textContent.includes("自动接续（本会话）"), "unknown 态不显示开关行");
  });

  it("开关写通道在途：按钮禁用，第二次点击不再发请求", async () => {
    // 开关是翻转语义：往返中再点一次会把刚设好的状态翻回去，而两次都回 {ok:true}，
    // 用户在 UI 上看不出任何异常。判据是「在途期间只可能有一次请求」。
    const gate = Promise.withResolvers<undefined>();
    const body: RescueStateBody = {
      ok: true,
      sessions: { s1: { count: 0, lastFireAt: 0, pending: null, disabled: false } },
    };
    const { container } = await mountDock(withNode, body, {
      route: (url) =>
        url === STATE_URL
          ? { ok: true, body }
          : { ok: true, body: { ok: true }, wait: gate.promise },
    });
    const toggleBtn = dockSwitch(container);
    assert.ok(toggleBtn, "on 态 switch 在行上");
    assert.equal(switchChecked(container), "true", "on ⇒ switch 选中");
    await act(async () => {
      toggleBtn.click();
    });
    assert.equal(toggleBtn.disabled, true, "写通道在途时开关禁用");
    await act(async () => {
      toggleBtn.click();
    });
    assert.equal(
      fetchCalls.filter((call) => call.url.startsWith(TOGGLE_URL)).length,
      1,
      "第二次点击不再发请求",
    );
    gate.resolve(undefined);
    await act(async () => {
      await flush();
    });
    assert.equal(toggleBtn.disabled, false, "落定后恢复可点");
  });

  it("取消写通道在途：横幅按钮禁用且横幅开关行一起禁用", async () => {
    const gate = Promise.withResolvers<undefined>();
    const body: RescueStateBody = {
      ok: true,
      sessions: {
        s1: {
          count: 1,
          lastFireAt: 0,
          pending: { turn: 2, kind: "resume", fireAt: 0, remainingMs: 5000 },
          disabled: false,
        },
      },
    };
    const { container } = await mountDock(withNode, body, {
      route: (url) =>
        url === STATE_URL
          ? { ok: true, body }
          : { ok: true, body: { ok: true }, wait: gate.promise },
    });
    const cancelBtn = buttonByText(container, "取消");
    assert.ok(cancelBtn, "横幅带取消按钮");
    await act(async () => {
      cancelBtn.click();
    });
    assert.equal(cancelBtn.disabled, true, "取消在途时禁用");
    assert.equal(dockSwitch(container)?.disabled, true, "同一次在途也禁用开关");
    await act(async () => {
      cancelBtn.click();
    });
    assert.equal(fetchCalls.filter((call) => call.url.startsWith(CANCEL_URL)).length, 1);
    gate.resolve(undefined);
    await act(async () => {
      await flush();
    });
    assert.equal(cancelBtn.disabled, false, "落定后恢复可点");
  });

  it("编辑重发入口已迁往 turnTail：dock 不再渲染动作行", async () => {
    // 拆分后的判据：正常完成回合的操作行在失败回合的 tail seat 上，dock 里没有它。
    const base = {
      nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] }],
      turnEnds: new Map([[1, 3]]),
    };
    const { container } = await mountDock(base, { ok: true, sessions: {} });
    assert.equal(buttonByText(container, "编辑"), null, "dock 不再有编辑按钮");
    assert.equal(buttonByText(container, RETRY_LABEL), null, "dock 不再有重试按钮");
    assert.equal(buttonByText(container, "发送续写"), null, "dock 不再有发送续写按钮");
  });
});

describe("turnTail 条目渲染决策（回合级动作）", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("turn-error 回合：可编辑 + 可重试；宿主重试在途时重试按钮隐藏", async () => {
    const base = {
      nodes: [
        { kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] },
        { kind: TURN_ERROR_KIND, seq: 2, turn: 1, message: "boom", code: "X" },
      ],
      turnEnds: new Map([[1, 3]]),
    };
    const { container, rerender } = await mountTurnTail(base, 1);
    assert.ok(buttonByText(container, "编辑"), "canEditDock");
    const retry = buttonByText(container, RETRY_LABEL);
    assert.ok(retry, "canRetryDock 渲染重试按钮");
    // 失败原因是本轮自己的两个字段拼出来的，不再借会话级快照。
    // 失败原因不再由本包渲染：宿主 transcript 的 turn-error 节点已展示（重复显示已删）
    assert.doesNotMatch(container.textContent, /本轮失败原因/u, "原因行不重复");
    assert.equal(retry.title, "在本会话重发重试指令", "本轮没跑过工具 ⇒ 标题不带副作用提示");
    // 宿主重试在途（同类失败回合有 model-retry 节点）→ 隐藏而非禁用：
    // composer 主按钮此刻已是「继续生成」，两个可用入口并存没有增量信息。
    await rerender({
      ...base,
      nodes: [...base.nodes, { kind: "model-retry", seq: 3, turn: 1, retryState: "started" }],
    });
    assert.equal(buttonByText(container, RETRY_LABEL), null, "宿主在途 ⇒ 重试按钮隐藏");
    assert.ok(buttonByText(container, "编辑"), "编辑不受宿主重试影响");
  });

  it("重试按钮：本轮跑过工具/命令时标题带副作用提示", async () => {
    const { container } = await mountTurnTail(
      {
        nodes: [
          { kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] },
          { kind: "tool-result", seq: 2, turn: 1 },
          { kind: TURN_ERROR_KIND, seq: 3, turn: 1, message: "boom", code: "X" },
        ],
        turnEnds: new Map([[1, 4]]),
      },
      1,
    );
    const retry = buttonByText(container, RETRY_LABEL);
    assert.ok(retry, "canRetryDock");
    assert.match(retry.title, /本轮已执行过工具或命令，重试会重做这些副作用/u, "副作用提示");
  });

  it("max-tokens 回合：显示发送续写按钮", async () => {
    const { container } = await mountTurnTail(
      {
        nodes: [
          { kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] },
          { kind: "turn-max-tokens", seq: 2, turn: 1 },
        ],
        turnEnds: new Map([[1, 3]]),
      },
      1,
    );
    const continueBtn = buttonByText(container, "发送续写");
    assert.ok(continueBtn, "canContinueDock");
    // 该类的 code 固定、message 为空：原因行只带 code。
    assert.doesNotMatch(container.textContent, /本轮失败原因/u, "截断原因同样不重复");
  });

  it("interrupted 回合：轮内没有原因文本，不出原因行", async () => {
    const { container } = await mountTurnTail(
      {
        nodes: [
          { kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] },
          { kind: "assistant", seq: 2, turn: 1, content: [], interrupted: true },
        ],
        turnEnds: new Map([[1, 3]]),
      },
      1,
    );
    assert.ok(buttonByText(container, "编辑"), "编辑入口仍开");
    assert.doesNotMatch(container.textContent, /本轮失败原因/u, "没有轮内原因就不出行");
  });

  it("非最新完成回合的 seat → 返回 null（每个回合各有一个 seat，旧 seat 不出内容）", async () => {
    // turnEnds 故意按降序插入：最大轮扫描的「不大于当前最大」分支也要走到。
    const { container } = await mountTurnTail(
      {
        nodes: [
          { kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "第一轮" }] },
          { kind: "user", seq: 4, turn: 2, content: [{ type: "text", text: "第二轮" }] },
          { kind: TURN_ERROR_KIND, seq: 5, turn: 2, message: "boom", code: "X" },
        ],
        turnEnds: new Map([
          [4, 6],
          [1, 3],
        ]),
      },
      1,
    );
    assert.equal(container.textContent, "", "旧 seat 不渲染任何内容");
  });

  it("正常完成回合（无失败）：只出编辑入口，无原因行", async () => {
    const { container } = await mountTurnTail(
      {
        nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] }],
        turnEnds: new Map([[1, 3]]),
      },
      1,
    );
    assert.ok(buttonByText(container, "编辑"), "编辑不要求失败态");
    assert.equal(buttonByText(container, RETRY_LABEL), null, "无失败 ⇒ 无重试");
    assert.doesNotMatch(container.textContent, /本轮失败原因/u);
  });

  it("崩溃恢复：owner 终态为 interrupted → 出「继续中断的回合」，点击发恢复正文", async () => {
    const { container, stub } = await mountTurnTail(
      {
        nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] }],
        turnEnds: new Map([[1, 3]]),
      },
      1,
      { endReason: "interrupted" },
    );
    const btn = buttonByText(container, "继续中断的回合");
    assert.ok(btn, "崩溃孤儿回合出手动接续按钮");
    await act(async () => {
      btn.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls[0]?.name, "sendSameSession");
    assert.ok(String(stub.calls[0].args[1]).includes("从中断处继续"), "发的是恢复正文");
  });

  it("用户中止（aborted 终态）不出崩溃恢复按钮", async () => {
    // live 中止的终态是 aborted；interrupted 只由宿主崩溃修复追加——按 owner 终态分流。
    const { container } = await mountTurnTail(
      {
        nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] }],
        turnEnds: new Map([[1, 3]]),
      },
      1,
      { endReason: "aborted" },
    );
    assert.equal(buttonByText(container, "继续中断的回合"), null, "aborted 不是崩溃孤儿");
    assert.ok(buttonByText(container, "编辑"), "编辑照常");
  });

  it("会话运行中不出现崩溃恢复按钮（整 seat 无可用入口即 null）", async () => {
    const { container } = await mountTurnTail(
      {
        nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] }],
        turnEnds: new Map([[1, 3]]),
        running: true,
      },
      1,
      { endReason: "interrupted" },
    );
    assert.equal(buttonByText(container, "继续中断的回合"), null, "运行中不注入");
    assert.equal(container.textContent, "", "无任何可用入口 ⇒ 整块 null");
  });

  it("编辑重发：打开编辑器 → Escape 关闭；⌘Enter 发送", async () => {
    const base = {
      nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "hi" }] }],
      turnEnds: new Map([[1, 3]]),
    };
    const { container, stub } = await mountTurnTail(base, 1);
    const editBtn = buttonByText(container, "编辑");
    assert.ok(editBtn);
    await act(async () => {
      editBtn.click();
    });
    let textarea = container.querySelector<HTMLTextAreaElement>("textarea");
    assert.ok(textarea, "编辑器含 textarea");
    // Escape 关闭：onDone → editing false → 编辑器卸载
    await act(async () => {
      reactProps<{ onKeyDown: (ev: { key: string; preventDefault: () => void }) => void }>(
        textarea!,
      ).onKeyDown({ key: "Escape", preventDefault: () => void 0 });
    });
    textarea = container.querySelector("textarea");
    assert.equal(textarea, null, "Escape 后编辑器关闭（无 textarea）");
    // 重新打开编辑器 → 输入草稿 → ⌘Enter → sendSameSession
    const editBtn2 = buttonByText(container, "编辑");
    assert.ok(editBtn2);
    await act(async () => {
      editBtn2.click();
    });
    textarea = container.querySelector("textarea");
    assert.ok(textarea, "再次打开编辑器含 textarea");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(textarea!).onChange({
        target: { value: "重发内容" },
      });
    });
    textarea = container.querySelector("textarea");
    assert.ok(textarea, "重渲染后仍含 textarea");
    await act(async () => {
      reactProps<{
        onKeyDown: (ev: { key: string; metaKey: boolean; preventDefault: () => void }) => void;
      }>(textarea).onKeyDown({ key: "Enter", metaKey: true, preventDefault: () => void 0 });
    });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls[0]?.name, "sendSameSession");
    assert.equal(stub.calls[0].args[1], "重发内容");
  });

  it("blocked 位出现 → 推一条耗尽 toast；同一次耗绝不重复弹，位撤掉再耗尽再弹", async () => {
    resetToasts();
    const body = {
      ok: true,
      sessions: {
        s1: {
          count: 3,
          lastFireAt: 0,
          pending: null,
          blocked: { kind: "resume", turn: 9 },
        },
      },
    };
    const { rerender } = await mountDock({}, body);
    await act(async () => {
      await flush();
    });
    assert.equal(rescueToasts.items.length, 1, "blocked 出现推一条");
    assert.equal(rescueToasts.items[0]?.kind, "resume");
    // 同一份快照重渲染：去重位挡住，不重复弹
    await rerender({});
    await act(async () => {
      await flush();
    });
    assert.equal(rescueToasts.items.length, 1, "同一次耗绝不重复弹");
    // 位撤掉后再耗尽（turn 前进）→ 再弹一次；跨 remount 同样去重（模块级去重位）
    const body2 = {
      ok: true,
      sessions: {
        s1: {
          count: 3,
          lastFireAt: 0,
          pending: null,
          blocked: { kind: "resume", turn: 12 },
        },
      },
    };
    await mountDock({}, body2);
    await act(async () => {
      await flush();
    });
    assert.equal(rescueToasts.items.length, 2, "新的耗尽（turn 前进）再弹一次");
    await mountDock({}, body2);
    await act(async () => {
      await flush();
    });
    assert.equal(rescueToasts.items.length, 2, "跨 remount 同一次耗尽也不重复弹");
  });
});

describe("shell.overlay 上的耗尽提示宿主", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("到时自动清理（TOAST_HOLD_MS）；未知 seq 的 dismiss 是无操作", async () => {
    resetToasts();
    vi.useFakeTimers();
    try {
      const comp = toastHostComponent() as React.ComponentType<{ t: Translate }>;
      await mount(React.createElement(comp, { t: tZh }));
      await act(async () => {
        rescueToasts.push("resume");
      });
      assert.match(mountHost.textContent, /自动续跑配额已用尽/u);
      await act(async () => {
        vi.advanceTimersByTime(TOAST_HOLD_MS);
      });
      assert.equal(mountHost.textContent, "", "到时自动清理");
      // 未知 seq：无操作（不通知、不炸）
      const before = rescueToasts.items.length;
      rescueToasts.dismiss(999);
      assert.equal(rescueToasts.items.length, before, "未知 seq 无操作");
    } finally {
      vi.useRealTimers();
    }
  });

  it("去重位超上限裁最旧（MAX_LAST_TOASTED）", async () => {
    resetToasts();
    lastToastedBySession.clear();
    for (let i = 0; i < MAX_LAST_TOASTED; i += 1) {
      // 前置键避开 s1：同名 set 只覆盖不增体积，超限裁剪支就测不到。
      lastToastedBySession.set(`w${String(i)}`, `old-${String(i)}`);
    }
    // mountDock 固定以 "s1" 挂载 dock：blocked 记在 s1 名下，前置键不含 s1。
    const body = {
      ok: true,
      sessions: {
        s1: {
          count: 0,
          lastFireAt: 0,
          pending: null,
          blocked: { kind: "resume", turn: 1 },
        },
      },
    };
    await mountDock({}, body);
    await act(async () => {
      await flush();
    });
    assert.equal(rescueToasts.items.length, 1, "新键（s1）的耗尽照常上报");
    assert.equal(lastToastedBySession.size, 0, "超上限整表清空（防重复位重置）");
  });

  it("未知 kind 回落 blockedResume 文案；收起态停止重问行的 busy 与错误分支", async () => {
    resetToasts();
    rescueToasts.push("weird-kind");
    const comp = toastHostComponent() as React.ComponentType<{ t: Translate }>;
    await mount(React.createElement(comp, { t: tZh }));
    assert.match(mountHost.textContent, /自动续跑配额已用尽/u, "未知 kind 回落");
    // 收起态停止重问行：busy 文案支 + stopError 非空支（dock 装配下不可达，直渲钉住）
    await unmountRoot();
    const row = stopReaskElement(true, "boom", "重问已入队", (): void => void 0, tZh);
    await mount(React.createElement("div", null, row));
    assert.match(mountHost.textContent, /停止中…/u, "busy 支");
    assert.match(mountHost.textContent, /boom/u, "错误支");
    assert.match(mountHost.textContent, /重问已入队/u, "半成功提示支");
  });

  it("渲染台账文案；手动关闭即清空；超限丢最旧", async () => {
    resetToasts();
    const comp = toastHostComponent() as React.ComponentType<{ t: Translate }>;
    await mount(React.createElement(comp, { t: tZh }));
    assert.equal(mountHost.textContent, "", "空台账不出内容");
    // push 触发订阅者 setState，必须在 act 里（否则 React 记 act 告警，日志门判红）
    await act(async () => {
      rescueToasts.push("resume");
    });
    await act(async () => {
      await flush();
    });
    assert.match(mountHost.textContent, /自动续跑配额已用尽/u, "按 kind 取文案");
    await act(async () => {
      rescueToasts.push("unfinished");
    });
    await act(async () => {
      await flush();
    });
    assert.match(mountHost.textContent, /自动补跑配额已用尽/u, "两条并存");
    // 手动关闭最旧一条
    await act(async () => {
      buttonByText(mountHost, "知道了")!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(mountHost.textContent.includes("自动续跑配额已用尽"), false, "最旧一条已关");
    // 超限丢最旧：台账只留 4 条
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        rescueToasts.push("continue");
      }
    });
    await act(async () => {
      await flush();
    });
    assert.equal(rescueToasts.items.length, 4, "台账有界");
    assert.equal(rescueToasts.items[0]?.kind, "continue", "最旧的被丢掉");
  });
});

// ── 设置卡渲染（RescueSettingsCard / NumberRow / ToggleRow / 保存条）──────

interface SettingsPropsForTest {
  view: "summary" | "page";
  /** 框架把 hooks.card 映射成 useCard prop：快照形状即 src 的 CardSnapshot
   *  （status/writable 都是官方必选位，不再用 unknown 假装它们会缺）。 */
  useCard: (sel: (snap: CardSnapshotView) => unknown) => unknown;
  /** 官方 mutate：一次原子写入，resolve 受理结果。 */
  mutate: (ops: readonly SettingsPathOpView[], revision?: number) => unknown;
  /** 保存时固定一次的 revision。 */
  revision: () => number | undefined;
  /** 官方 ctx.locale.bind 的结果（经 slot inject 下发）：卡片全部界面文案取自它。 */
  t: Translate;
}

function settingsCardComponent(): unknown {
  const ctx = applyWithCtx();
  const factory = ctx.slots.get(BUNDLE_CONFIG_SLOT);
  assert.ok(factory);
  factory();
  // 该 ctx 只执行了 config factory：registers[0] 即配置组件
  return ctx.registers[0]!.component;
}

/** 挂载配置表单（plugins.bundle.config 的 page 视图：表单直渲，不带展开/收起的卡片 外壳）。 */
async function mountSettingsCard(
  value: Record<string, unknown>,
  opts: {
    status?: CardSnapshotView["status"];
    writable?: boolean;
    t?: Translate;
    revision?: number | undefined;
  } = {},
  mutateImpl?: (ops: readonly SettingsPathOpView[]) => unknown,
  route?: (url: string) => FetchRoute,
): Promise<{
  container: HTMLElement;
  mutateCalls: { ops: readonly SettingsPathOpView[]; revision: number | undefined }[];
  writes: { field: string; value: unknown }[];
}> {
  // 先捕获组件（applyWithCtx 内部带默认 stub），再覆盖用例路由。
  const comp = settingsCardComponent() as React.ComponentType<SettingsPropsForTest>;
  stubFetch(route ?? (() => ({ ok: true, body: { ok: false, error: NO_PROVIDERS_ERROR } })));
  const mutateCalls: {
    ops: readonly SettingsPathOpView[];
    revision: number | undefined;
  }[] = [];
  const writes: { field: string; value: unknown }[] = [];
  rescueState.reader = readerFromFetch();
  await mount(
    React.createElement(comp, {
      view: "page",
      t: opts.t ?? tZh,
      revision: () => ("revision" in opts ? opts.revision : 3),
      useCard: (sel) =>
        sel({
          status: opts.status ?? "ready",
          writable: opts.writable ?? true,
          value,
        }),
      mutate: (ops, revision) => {
        mutateCalls.push({ ops, revision });
        for (const op of ops) {
          if (op.op === "set") {
            writes.push({ field: op.path.join("."), value: op.value });
          }
        }
        return mutateImpl === undefined ? true : mutateImpl(ops);
      },
    }),
  );
  // page 视图直挂 RetryPolicySection，异步拉 providers，flush 让状态落定。
  await act(async () => {
    await flush();
  });
  return { container: mountHost, mutateCalls, writes };
}

describe("RescueSettingsCard 设置卡", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("summary 视图：渲染一行摘要，不渲染表单", async () => {
    const comp = settingsCardComponent() as React.ComponentType<SettingsPropsForTest>;
    stubFetch(() => ({ ok: true, body: { ok: false, error: NO_PROVIDERS_ERROR } }));
    await mount(
      React.createElement(comp, {
        view: "summary",
        t: tZh,
        useCard: (sel) => sel({ status: "ready", writable: true, value: {} }),
        mutate: noopMutate,
        revision: () => 3,
      }),
    );
    const full = mountHost.textContent;
    assert.ok(full.includes("自动续跑"), "summary 摘要文案");
    assert.equal(
      mountHost.querySelector(SAVE_BUTTON_SELECTOR),
      null,
      "summary 不渲染保存按钮（表单只在 page 视图）",
    );
  });

  it("渲染全字段；无改动时保存禁用", async () => {
    const { container } = await mountSettingsCard({
      enabled: true,
      resumeDelayMs: 10_000,
      providerExcludes: ["baidu"],
    });
    const full = container.textContent;
    assert.ok(full.includes("启用自动续跑"));
    assert.ok(full.includes("续跑延迟"));
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.ok(saveBtn);
    assert.equal(saveBtn.disabled, true, "无改动保存禁用");
  });

  it("只读（status!==ready）→ 输入与按钮全部禁用", async () => {
    const { container } = await mountSettingsCard(
      { enabled: true },
      { status: "unavailable", writable: true },
    );
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(saveBtn!.disabled, true);
    const numInput = container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR);
    assert.equal(numInput!.disabled, true);
    const sw = container.querySelector<HTMLButtonElement>('button[role="switch"]');
    assert.equal(sw!.disabled, true);
  });

  it("修改 providerExcludes 草稿 → 保存 → commitTouched 写到磁盘数组", async () => {
    const { container, writes: setCalls } = await mountSettingsCard({
      enabled: true,
      providerExcludes: [],
    });
    const input = container.querySelector<HTMLInputElement>(EXCLUDES_INPUT_SELECTOR);
    assert.ok(input, "excludes 输入框存在");
    const save0 = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(save0!.disabled, true, "未改动保存禁用");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(input).onChange({
        target: { value: "baidu-token-plan, xkiro" },
      });
    });
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(saveBtn!.disabled, false, "有改动保存可点");
    await act(async () => {
      saveBtn!.click();
    });
    await act(async () => {
      await flush();
    });
    const excludes = setCalls.find((entry) => entry.field === "providerExcludes");
    assert.deepEqual(excludes?.value, ["baidu-token-plan", "xkiro"], "草稿串拆分成数组");
  });

  it("外部改动落进快照：没在这边动过的草稿跟着快照走", async () => {
    // 草稿存的是「用户输入」而不是「当前显示值」：另一次 apply / 另一个页签写了同一个
    // 命名空间时，快照换了而这边从没动过 ⇒ 文本框与脏位都跟着快照。旧实现把挂载那帧
    // 的文本一直揣着：显示的是旧值、保存条报「有改动」，一按保存就把别人刚写的值盖回去。
    const comp = settingsCardComponent() as React.ComponentType<SettingsPropsForTest>;
    stubFetch(() => ({ ok: true, body: { ok: false, error: NO_PROVIDERS_ERROR } }));
    let excludes: string[] = [];
    const props = (): SettingsPropsForTest => ({
      view: "page",
      t: tZh,
      useCard: (sel) =>
        sel({ status: "ready", writable: true, value: { providerExcludes: excludes } }),
      mutate: noopMutate,
      revision: () => 3,
    });
    await mount(React.createElement(comp, props()));
    assert.equal(mountedInput(EXCLUDES_INPUT_SELECTOR).value, "", "初始草稿 = 快照");
    assert.equal(mountedSaveButton().disabled, true);
    excludes = ["baidu"];
    await act(async () => {
      root!.render(React.createElement(comp, props()));
    });
    assert.equal(mountedInput(EXCLUDES_INPUT_SELECTOR).value, "baidu", "未动过的字段镜像快照");
    assert.equal(mountedSaveButton().disabled, true, "外部改动不是「这边的改动」");
    // 用户动过之后反过来：编辑中的文本不被外部快照冲掉，脏位按与最新快照之差判。
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        mountedInput(EXCLUDES_INPUT_SELECTOR),
      ).onChange({ target: { value: "xkiro" } });
    });
    excludes = ["other"];
    await act(async () => {
      root!.render(React.createElement(comp, props()));
    });
    assert.equal(
      mountedInput(EXCLUDES_INPUT_SELECTOR).value,
      "xkiro",
      "编辑中的草稿不被外部快照冲掉",
    );
    assert.equal(mountedSaveButton().disabled, false, "与最新快照不同 ⇒ 确有改动");
  });

  it("数值行：以秒键入 → 保存按毫秒写到磁盘", async () => {
    const { container, writes: setCalls } = await mountSettingsCard({
      enabled: true,
      resumeDelayMs: 10_000,
    });
    const numInput = container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR);
    assert.ok(numInput, "数值输入框存在");
    assert.equal(numInput.value, "10", "毫秒值以秒显示");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(numInput).onChange({
        target: { value: "15" },
      });
    });
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(saveBtn!.disabled, false, "有改动保存可点");
    await act(async () => {
      saveBtn!.click();
    });
    await act(async () => {
      await flush();
    });
    const committed = setCalls.find((entry) => entry.field === "resumeDelayMs");
    assert.equal(committed?.value, 15_000);
  });

  it("开关行：点击切换（enabled → false 入 touched）", async () => {
    const { container, writes: setCalls } = await mountSettingsCard({ enabled: true });
    const toggleBtn = container.querySelector<HTMLButtonElement>(ENABLE_TOGGLE_SELECTOR);
    assert.ok(toggleBtn, "switch 按钮存在");
    await act(async () => {
      toggleBtn.click();
    });
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(saveBtn!.disabled, false, "有改动保存可点");
    await act(async () => {
      saveBtn!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.deepEqual(
      setCalls.find((entry) => entry.field === "enabled")?.value,
      false,
      "toggle 提交 false",
    );
  });

  it("成组布尔：两个 ToggleCell 各自写回 touched", async () => {
    const { container, writes: setCalls } = await mountSettingsCard({
      resumeOnOpenTodos: false,
      unfinishedSteerMode: false,
    });
    const clickSwitch = async (field: string): Promise<void> => {
      const cell = container.querySelector<HTMLButtonElement>(
        `button[role="switch"][data-field="${field}"]`,
      );
      assert.ok(cell, `${field} 的开关存在`);
      await act(async () => {
        cell.click();
      });
    };
    await clickSwitch("resumeOnOpenTodos");
    await clickSwitch("unfinishedSteerMode");
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(saveBtn!.disabled, false, "两个成组开关都进了草稿");
    await act(async () => {
      saveBtn!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(setCalls.find((entry) => entry.field === "resumeOnOpenTodos")?.value, true);
    assert.equal(setCalls.find((entry) => entry.field === "unfinishedSteerMode")?.value, true);
  });

  it("撤销：清空 touched 草稿", async () => {
    const { container } = await mountSettingsCard({ enabled: true, providerExcludes: [] });
    const input = container.querySelector<HTMLInputElement>(EXCLUDES_INPUT_SELECTOR);
    assert.ok(input);
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(input).onChange({
        target: { value: "a, b" },
      });
    });
    const save0 = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(save0!.disabled, false, "有改动保存可点");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(DISCARD_BUTTON_SELECTOR)!.click();
    });
    const saveAfter = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR);
    assert.equal(saveAfter!.disabled, true, "撤销后回到无改动");
  });

  it("保存抛错 → saveError 显示（commitTouched catch 面）", async () => {
    // save 的 `failure = await commitTouched(...)` 在 try/catch 里：mutate 同步 throw
    // 经 await 链转成 rejection、异步 reject 原样 —— 两种形态都落同一条 catch 面，
    // 本用例覆盖的就是「非 Error 的 reject 原值进文案」这一支。
    const { container } = await mountSettingsCard(
      { enabled: true, resumeDelayMs: 10_000 },
      {},
      () => {
        throw new Error(SETTINGS_REJECT_REASON);
      },
    );
    const numInput = container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR);
    assert.ok(numInput);
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(numInput).onChange({
        target: { value: "15" },
      });
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes(SETTINGS_REJECT_REASON), "保存失败文案可见");
  });

  it("数字栏键入即上报这一击的新值（不是上一次渲染的旧草稿）", async () => {
    // 回归护栏：旧实现的 onChange 从闭包旧草稿取值，键入 5 写到磁盘的却是上一个值 3。
    const { container, writes: setCalls } = await mountSettingsCard({
      enabled: true,
      maxResumes: 3,
    });
    const input = container.querySelector<HTMLInputElement>('input[data-field="maxResumes"]')!;
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(input).onChange({
        target: { value: "5" },
      });
    });
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!;
    assert.equal(saveBtn.disabled, false, "键入 5 就是一条待保存的改动");
    // 上报的值本身必须是这一击的 5：只断回显不断写到磁盘时，提交侧换回旧值这条用例照样绿。
    assert.equal(input.value, "5", "输入框回显这一击的新值");
    await act(async () => {
      saveBtn.click();
    });
    await act(async () => {
      await flush();
    });
    const write = setCalls.find((entry) => entry.field === "maxResumes");
    assert.equal(write?.value, 5, "落盘的是这一击的 5");
  });

  it("清空数字栏（全选 + Delete）不上报 0：空草稿等于没填", async () => {
    // `Number("")` 是 **0**：不设这一道的话，抹掉 maxResumes 会被当成「设成 0」
    // 记成改动并写到磁盘，那一类自动接续整段停用，而标签上看着还是一个正常的数。
    const { container, writes: setCalls } = await mountSettingsCard({
      enabled: true,
      maxResumes: 3,
    });
    const input = container.querySelector<HTMLInputElement>('input[data-field="maxResumes"]');
    assert.ok(input !== null, "maxResumes 是一枚数字栏");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(input).onChange({
        target: { value: "" },
      });
    });
    const saveBtn = container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!;
    assert.equal(saveBtn.disabled, true, "空草稿不得被当成 0 记成改动");
    assert.deepEqual(setCalls, [], "没有改动就没有落盘");
  });
});

// ── RetryPolicySection（429 重试策略区块）────────────────────────────────

/** 只挂一个带码表的 provider；POLICY_URL 的响应用例给。 */
async function mountCodesCard(policyRoute: FetchRoute): Promise<{ container: HTMLElement }> {
  return mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
    if (url === PROVIDERS_URL) {
      return {
        ok: true,
        body: {
          ok: true,
          providers: [
            {
              provider: "opendesign",
              mode: "normal",
              maxRetries: 12,
              hasQuota: true,
              retryableCodes: ["PI_AI_ERROR"],
            },
          ],
        },
      };
    }
    if (url === STATE_URL) {
      return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
    }
    if (url === POLICY_URL) {
      return policyRoute;
    }
    return { ok: false, body: null };
  });
}

describe("RetryPolicySection 重试策略区块", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("加载 → providers 行（档位推断）→ 改档位 → 保存写到磁盘 POST", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              { provider: "xkiro", mode: "normal", maxRetries: 12, hasQuota: true },
              { provider: "openrouter", mode: "normal", maxRetries: 5, hasQuota: false },
              { provider: "ag", mode: "always", maxRetries: 999, hasQuota: false },
            ],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: false, body: null };
    });
    assert.equal(retrySelects(container).length, 3);
    assertPreset(container, 0, "enhanced");
    assertPreset(container, 1, "default");
    assertPreset(container, 2, "always");
    // 改 openrouter 档位为 off
    await pickPreset(container, 1, "off");
    assert.ok(container.textContent.includes("已修改 1 项"), "保存条计数");
    const saveBtn = container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR);
    assert.ok(saveBtn);
    await act(async () => {
      saveBtn.click();
    });
    await act(async () => {
      await flush();
    });
    const post = fetchCalls.find((entry) => entry.url === POLICY_URL);
    assert.ok(post, "落盘走 retry-policy POST");
    assert.equal((post.init.body as string).includes('"preset":"off"'), true, "body 携带档位");
  });

  it("自定义码表：编辑后保存 → POST 携带 preset=custom 与完整码表", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              {
                provider: "opendesign",
                mode: "normal",
                maxRetries: 12,
                hasQuota: true,
                retryableCodes: ["SERVER", "TRANSPORT"],
              },
            ],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true, provider: "opendesign", preset: "custom" } };
      }
      return { ok: false, body: null };
    });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const codesInput = container.querySelector<HTMLInputElement>(CODES_INPUT_OPENDESIGN_SELECTOR);
    assert.ok(codesInput, "码表输入框存在");
    assert.equal(codesInput.value, "SERVER, TRANSPORT", "初始值镜像现行码表");
    await act(async () => {
      reactProps<{ onChange: (event: { target: { value: string } }) => void }>(codesInput).onChange(
        { target: { value: "SERVER, TRANSPORT, PI_AI_ERROR" } },
      );
    });
    const saveCodes = container.querySelector<HTMLButtonElement>(CODES_SAVE_SELECTOR);
    assert.ok(saveCodes, "码表保存按钮存在");
    await act(async () => {
      saveCodes.click();
    });
    await act(async () => {
      await flush();
    });
    const post = fetchCalls.findLast((entry) => entry.url === POLICY_URL);
    assert.ok(post, "码表保存走 retry-policy POST");
    assert.deepEqual(JSON.parse(String(post.init.body)), {
      provider: "opendesign",
      preset: "custom",
      retryableCodes: ["SERVER", "TRANSPORT", "PI_AI_ERROR"],
    });
    assert.ok(container.textContent.includes("码表已保存"), "成功提示");
  });

  it("自定义码表：宿主拒绝并给出原因 → 错误提示", async () => {
    const { container } = await mountCodesCard({
      ok: true,
      body: { ok: false, error: SETTINGS_REJECT_REASON },
    });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const saveCodes = container.querySelector<HTMLButtonElement>(CODES_SAVE_SELECTOR);
    assert.ok(saveCodes);
    await act(async () => {
      saveCodes.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes(SETTINGS_REJECT_REASON), "显示宿主给的原因");
    assert.equal(container.textContent.includes("码表已保存"), false, "失败不得误报成功");
  });

  it("自定义码表：宿主拒绝但没给原因 → hostRejected 文案", async () => {
    const { container } = await mountCodesCard({ ok: true, body: { ok: false } });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const saveCodes = container.querySelector<HTMLButtonElement>(CODES_SAVE_SELECTOR);
    assert.ok(saveCodes);
    await act(async () => {
      saveCodes.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("宿主拒绝了这次落盘"), "回落文案");
  });

  it("自定义码表：传输层失败 → 错误提示", async () => {
    const { container } = await mountCodesCard({
      ok: false,
      body: null,
      rejectWith: new Error(CARRIER_DOWN_MESSAGE),
    });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const saveCodes = container.querySelector<HTMLButtonElement>(CODES_SAVE_SELECTOR);
    assert.ok(saveCodes);
    await act(async () => {
      saveCodes.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes(CARRIER_DOWN_MESSAGE), "传输错误原文");
  });

  it("自定义码表：远端读面缺失 → remoteUnavailable 文案", async () => {
    const { container } = await mountCodesCard({ ok: true, body: { ok: true } });
    // reader 现在是渲染期捕获的 prop：先撤读面再展开编辑器，保存时拿到的就是 undefined。
    rescueState.reader = undefined;
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const saveCodes = container.querySelector<HTMLButtonElement>(CODES_SAVE_SELECTOR);
    assert.ok(saveCodes);
    await act(async () => {
      saveCodes.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("远端面不可用"), "读面缺失文案");
  });

  it("自定义码表：空表时保存按钮禁用且不发请求", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [{ provider: "empty", mode: "normal", maxRetries: 5, hasQuota: false }],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      return { ok: false, body: null };
    });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const saveCodes = container.querySelector<HTMLButtonElement>(
      '[data-field="retry-codes-save-empty"]',
    );
    assert.ok(saveCodes);
    assert.equal(saveCodes.disabled, true, "空表禁用");
    await act(async () => {
      reactProps<{ onClick: () => void }>(saveCodes).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(
      fetchCalls.some((entry) => entry.url === POLICY_URL),
      false,
      "空表不发请求",
    );
  });

  it("非规范现行配置（手写形状）→ 首次保存只出覆盖警告不落盘，仍要保存才写", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [{ provider: "custom10", mode: "normal", maxRetries: 10, hasQuota: false }],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: false, body: null };
    });
    // 目标选 off（整表替换型）：enhanced 只合并不破坏，按新判据永不确认。
    await pickPreset(container, 0, "off");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(
      container.textContent.includes("custom10") && container.textContent.includes("覆盖"),
      "警告行点名 provider 并说明覆盖后果",
    );
    assert.equal(
      fetchCalls.some((entry) => entry.url === POLICY_URL),
      false,
      "警告态不落盘",
    );
    const force = buttonByText(container, "仍要保存");
    assert.ok(force, "仍要保存按钮在警告行上");
    await act(async () => {
      force.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(
      fetchCalls.filter((entry) => entry.url === POLICY_URL).length,
      1,
      "force 后按暂存落盘",
    );
    assert.equal(container.textContent.includes("覆盖"), false, "保存成功后警告收起");
  });

  it("覆盖警告上的取消：收警告、暂存保留、不落盘", async () => {
    // 目标选 off（整表替换型）：enhanced 只合并不破坏，按新判据永不确认。
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [{ provider: "custom10", mode: "normal", maxRetries: 10, hasQuota: false }],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: false, body: null };
    });
    await pickPreset(container, 0, "off");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("仍要保存"), "警告已亮出");
    const dismiss = buttonByText(container, "取消");
    assert.ok(dismiss);
    await act(async () => {
      dismiss.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(container.textContent.includes("仍要保存"), false, "警告收起");
    assert.ok(container.textContent.includes("已修改 1 项"), "暂存保留，可改完再存");
    assert.equal(
      fetchCalls.some((entry) => entry.url === POLICY_URL),
      false,
      "取消路径不落盘",
    );
  });

  it("撤销同时清掉确认态与暂存", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [{ provider: "custom10", mode: "normal", maxRetries: 10, hasQuota: false }],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: false, body: null };
    });
    await pickPreset(container, 0, "off");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    const discard = container.querySelector<HTMLButtonElement>(DISCARD_BUTTON_SELECTOR);
    assert.ok(discard);
    await act(async () => {
      discard.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(container.textContent.includes("仍要保存"), false, "确认态随暂存一起清");
    assert.equal(container.textContent.includes("已修改 1 项"), false, "暂存清空");
  });

  it("四档规范形状整批直存：不出警告，逐行落盘", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              // 未配置行：host 对缺 retryPolicy 的 provider 投影 normal/5/码表 []。
              {
                provider: "p-default",
                mode: "normal",
                maxRetries: 5,
                hasQuota: false,
                retryableCodes: [],
              },
              // enhanced 产出（未改造基座）：normal/5/预设七码；次数 12 写不出，改 5。
              {
                provider: "p-enhanced",
                mode: "normal",
                maxRetries: 5,
                hasQuota: true,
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
              {
                provider: "p-always",
                mode: "always",
                maxRetries: 999,
                hasQuota: false,
                retryableCodes: [],
              },
              {
                provider: "p-off",
                mode: "normal",
                maxRetries: 0,
                hasQuota: false,
                retryableCodes: ["RATE_LIMIT"],
              },
            ],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: false, body: null };
    });
    // default(5/✗) → off；enhanced(12/✓) → off；always → off；off(0/✗) → enhanced
    await pickPreset(container, 0, "off");
    await pickPreset(container, 1, "off");
    await pickPreset(container, 2, "off");
    await pickPreset(container, 3, "enhanced");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(container.textContent.includes("仍要保存"), false, "规范形状不警告");
    assert.equal(fetchCalls.filter((entry) => entry.url === POLICY_URL).length, 4, "四行逐项落盘");
  });

  it("非规范 default/off 形状同样警告（15 次无 QUOTA、0 次+QUOTA）", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              { provider: "p-def15", mode: "normal", maxRetries: 15, hasQuota: false },
              { provider: "p-offq", mode: "normal", maxRetries: 0, hasQuota: true },
            ],
          },
        };
      }
      if (url === STATE_URL) {
        return { ok: true, body: { ok: true, csrf: "rp-tok", sessions: {} } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: false, body: null };
    });
    await pickPreset(container, 0, "default");
    await pickPreset(container, 1, "default");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(
      container.textContent.includes("p-def15") && container.textContent.includes("p-offq"),
      "两个非规范形状的 provider 都进警告名单",
    );
    assert.equal(
      fetchCalls.some((entry) => entry.url === POLICY_URL),
      false,
      "确认前不落盘",
    );
  });

  it("provider 列表不可用（ok:false）→ 错误文案", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, () => ({
      ok: true,
      body: { ok: false, error: "llm-pi-ai settings unavailable" },
    }));
    assert.ok(container.textContent.includes("不可用"), "错误态文案");
  });

  it("写到磁盘抛错（POST reject）→ 保存失败文案", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [{ provider: "xkiro", mode: "normal", maxRetries: 5, hasQuota: false }],
          },
        };
      }
      if (url === POLICY_URL) {
        throw new Error(CARRIER_DOWN_MESSAGE);
      }
      return { ok: true, body: { ok: true, csrf: "t", sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("保存失败"), "落盘失败文案");
  });
});

// ── /state wire 载荷防御与轮询循环（纯逻辑，不挂 DOM）────────────────────

describe("rescueState：/state 坏形状逐字段降级（wire 是唯一的外部输入框状态）", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("pending 非对象/字段类型不符 → null；count·lastFireAt 非数字 → 0；非对象会话条目丢弃", async () => {
    stubFetch(() => ({
      ok: true,
      body: {
        ok: true,
        sessions: {
          badPending: { count: "3", lastFireAt: null, pending: NOT_A_RECORD_VALUE },
          badPendingField: {
            count: 1,
            lastFireAt: 2,
            pending: { turn: "2", kind: "resume", fireAt: 0, remainingMs: 100 },
          },
          flagged: {
            pending: {
              turn: 3,
              kind: "continue",
              fireAt: 9,
              remainingMs: 10,
              chained: true,
              suspended: true,
            },
          },
          dropped: NOT_A_RECORD_VALUE,
        },
      },
    }));
    await rescueState.refresh();
    // 会话表按条目构造（键来自服务端 JSON，`__proto__` 必须落成一行而不是换掉整张表的
    // 原型），因此它就是普通对象，deepEqual 直接比。
    assert.deepEqual(rescueState.data, {
      ok: true,
      sessions: {
        badPending: { count: 0, lastFireAt: 0, pending: null },
        badPendingField: { count: 1, lastFireAt: 2, pending: null },
        flagged: {
          count: 0,
          lastFireAt: 0,
          pending: {
            turn: 3,
            kind: "continue",
            fireAt: 9,
            remainingMs: 10,
            chained: true,
            suspended: true,
          },
        },
      },
    });
  });

  it("sessions 非对象 → 这一跳没读到有效快照（不折成「读到了，只是没有会话」）", async () => {
    // 折成 { ok: true } 等于把「读坏了」显示成「读到了，一切正常」：开关行照常显示、
    // 每个会话都按没关过判 on。坏载荷应当走与传输失败同一条路（记连跳、到档判过期）。
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: "nope" } }));
    await rescueState.refresh();
    assert.equal(rescueState.data, null, "坏载荷不得落成一份确信的空快照");
  });

  it("服务端会话键 `__proto__` 落在表里成为一行，不换掉快照表的骨架", async () => {
    // 必须走 JSON.parse：对象字面量里的 `__proto__:` 命中的是**原型 setter**，
    // 造不出服务端真正交回的那种「自己的键叫 __proto__」的形状。
    const body = JSON.parse(
      '{"ok":true,"sessions":{"__proto__":{"count":7,"lastFireAt":0,"pending":null},' +
        '"real":{"count":1,"lastFireAt":2,"pending":null}}}',
    ) as Record<string, unknown>;
    stubFetch(() => ({ ok: true, body }));
    await rescueState.refresh();
    const sessions = rescueState.data?.sessions;
    assert.deepEqual(Object.keys(sessions ?? {}).toSorted(), ["__proto__", "real"]);
    // 反证据：任何其他键都不得因为原型被替换而读到别人的数（真实缺陷的形状是
    // `sessions["__proto__"] = row` 命中原型 setter，那一行消失且全表按原型兜底）。
    assert.equal((sessions as Record<string, { count: number }> | undefined)?.["real"]?.count, 1);
    assert.equal(({} as Record<string, unknown>)["count"], undefined);
  });

  it("pending 走快档：下一跳在一秒内补发", async () => {
    const pendingBody: RescueStateBody = {
      ok: true,
      sessions: {
        s1: {
          count: 1,
          lastFireAt: 0,
          pending: { turn: 2, kind: "resume", fireAt: 0, remainingMs: 5000 },
        },
      },
    };
    stubFetch(() => ({ ok: true, body: pendingBody }));
    const unsubscribe = rescueState.subscribe(() => {
      /* 只关心定时器是否再拉 */
    });
    await flush();
    assert.equal(stateFetchCount(), 1, "订阅即首跳");
    // 轮询等第二跳出现而不是赌固定 1.3s：CI 负载下 1s 定时器可能迟到。
    // 仍用真实时钟（假定时器会打乱 fetch 的 Promise 链与 act 的队列交错）。
    await vi.waitFor(
      () => {
        assert.ok(stateFetchCount() > 1, "快档：一秒档应再发一次 /state");
      },
      { timeout: 5000, interval: 50 },
    );
    unsubscribe();
    assert.equal(rescueState.timer, null);
  });

  it("无 pending 走慢档：下一跳按 IDLE 档排程，而不是 1Hz 空轮询", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    // 判据落在**排程延迟**上，不是「等 1.3 秒看有没有第二发」：无 pending 的下一跳是
    // IDLE_POLL_MS(5s)，1.3s 窗口里等不到既证不了实现对、也只白等一秒（旧实现正是 1Hz 空轮询）。
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const unsubscribe = rescueState.subscribe(() => {
      /* 计数无关 */
    });
    await flush();
    const lastDelay = setTimeoutSpy.mock.lastCall?.[1];
    setTimeoutSpy.mockRestore();
    assert.equal(lastDelay, IDLE_POLL_MS, `慢档：下一跳按 IDLE 排程，实测 ${String(lastDelay)}`);
    unsubscribe();
  });

  it("多订阅者共享一条循环；最后一个退订才停表", async () => {
    stubFetch(() => ({ ok: true, body: { ok: true, sessions: {} } }));
    const first = rescueState.subscribe(() => {
      /* 计数无关 */
    });
    await flush();
    const { timer } = rescueState;
    assert.ok(timer !== null, "首跳落定后排定下一跳");
    const second = rescueState.subscribe(() => {
      /* 计数无关 */
    });
    assert.equal(rescueState.timer, timer, "第二个订阅者不得另起循环");
    first();
    assert.equal(rescueState.timer, timer, "仍有订阅者 → 不停表");
    second();
    assert.equal(rescueState.timer, null, "订阅归零才停表");
  });

  it("喂给 useSyncExternalStore 的是模块级稳定引用", () => {
    // 写成内联箭头函数会让 React 每次渲染重跑订阅 effect（官方 React 18.3.1 的实现
    // 是 useEffect(bind(...),[subscribe])），重跑的 disposer→新订阅会多打一发 /state。
    assert.equal(typeof rescueStoreBinding.subscribe, "function");
    assert.equal(typeof rescueStoreBinding.getSnapshot, "function");
    assert.equal(rescueStoreBinding.getSnapshot(), rescueState.getSnapshot(), "读同一份快照");
    const bound = rescueStoreBinding.subscribe;
    const read = rescueStoreBinding.getSnapshot;
    assert.equal(rescueStoreBinding.subscribe, bound, "subscribe 引用恒定");
    assert.equal(rescueStoreBinding.getSnapshot, read, "getSnapshot 引用恒定");
  });

  it("dock 重渲染不触发额外 /state（订阅不随渲染抖动）", async () => {
    const { rerender } = await mountDock({}, null);
    const mounted = stateFetchCount();
    assert.equal(mounted, 1, "挂载只起一发");
    // 逐次 await（不写成 for + await：串行渲染没有并发可言，no-await-in-loop 的
    // 顾虑正是循环里 await 掩盖串行成本）。
    await rerender({ running: false });
    await rerender({ running: false });
    await rerender({ running: false });
    assert.equal(stateFetchCount(), mounted, "三次重渲染后仍只有一发 /state");
  });
});

// ── createActions 的成功支与残余失败支 ───────────────────────────────────

/** 取 dock slot 注入的 actions（真实 createActions 装配，不另起桩）。 */
function actionsFromCtx(ctx: MockClientCtx): DockActionsStub {
  ctx.slots.get(DOCK_SLOT)?.();
  const reg = ctx.registers[0]!;
  const injectFactory = reg.inject;
  assert.ok(injectFactory !== undefined, "dock slot 描述符应带 inject");
  return (injectFactory() as { actions: DockActionsStub }).actions;
}

/** 会话桩：动作各自固定结果并记调用；getSnapshot/subscribe 供 cancel 收敛等待使用。 */
function sessionStub(
  results: { prompt?: unknown; cancel?: unknown; updateQueue?: unknown; running?: boolean } = {},
): {
  calls: string[];
  prompts: { mode: string; requestId: string | undefined }[];
  session: Record<string, unknown>;
} {
  const calls: string[] = [];
  const prompts: { mode: string; requestId: string | undefined }[] = [];
  let seq = 0;
  const session: Record<string, unknown> = {
    getSnapshot: () => ({ running: results.running ?? false }),
    subscribe: () => () => void 0,
    beginSubmission: () => {
      seq += 1;
      return { requestId: `req-${seq}`, abandon: (): void => void 0 };
    },
    prompt: async (
      _content: unknown,
      mode: string,
      _signal: unknown,
      requestId: string | undefined,
    ): Promise<unknown> => {
      calls.push("prompt");
      prompts.push({ mode, requestId });
      return results.prompt ?? { ok: true };
    },
    cancel: async (): Promise<unknown> => {
      calls.push("cancel");
      return results.cancel ?? { ok: true };
    },
    updateQueue: async (): Promise<unknown> => {
      calls.push("updateQueue");
      return results.updateQueue ?? { ok: true };
    },
  };
  return { calls, prompts, session };
}

describe("createActions 成功支与残余失败支", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("sendSameSession / stopAndReask 成功 → {ok:true}（不走 failResult）", async () => {
    const ctx = applyWithCtx();
    const binding = sessionStub();
    ctx.bindings.set("s1", binding.session);
    const actions = actionsFromCtx(ctx);
    assert.deepEqual(await actions.sendSameSession("s1", "t"), { ok: true });
    assert.deepEqual(await actions.stopAndReask("s1", "t"), { ok: true });
    assert.deepEqual(binding.calls, ["prompt", "cancel", "prompt"]);
  });

  it("forkAndSend：第一轮（atSeq null）拒绝切分；子会话 prompt 失败透传", async () => {
    const ctx = applyWithCtx();
    const actions = actionsFromCtx(ctx);
    assert.deepEqual(await actions.forkAndSend("s1", null, "x"), {
      ok: false,
      code: "fork-unavailable",
      message: "第一轮消息不支持 fork",
    });
    ctx.bindings.set(
      "child-s1",
      sessionStub({ prompt: { ok: false, error: { code: "no" } } }).session,
    );
    assert.deepEqual(await actions.forkAndSend("s1", 7, "x"), { ok: false, code: "no" });
  });

  it("forkAndSend：fork 以非 Error reject → message 取原值串（不显示 undefined）", async () => {
    const ctx = applyWithCtx();
    const brokenFork = makeGate();
    brokenFork.reject("fork-broken");
    ctx.forkImpl = (): Promise<string> => brokenFork.promise as Promise<string>;
    const actions = actionsFromCtx(ctx);
    assert.deepEqual(await actions.forkAndSend("s1", 7, "x"), {
      ok: false,
      code: "fork-failed",
      message: "fork-broken",
    });
  });
});

// ── RescueEditor 全链路（发送 / fork / 键盘 / 失败呈现）───────────────────

/** 双回合 view：最后一条用户消息之前已有结束的轮 → target.forkAtSeq 非空。 */
const twoTurnView: Partial<DockView> = {
  nodes: [
    { kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "第一轮" }] },
    { kind: "user", seq: 4, turn: 2, content: [{ type: "text", text: "第二轮草稿" }] },
  ],
  turnEnds: new Map([
    [1, 3],
    [4, 6],
  ]),
};

/** 打开 dock 编辑器。 */
async function openEditor(container: HTMLElement): Promise<void> {
  const editBtn = buttonByText(container, "编辑");
  assert.ok(editBtn, "编辑按钮存在");
  await act(async () => {
    editBtn.click();
  });
}

/** 把 textarea 的键盘事件直接递给 React props（happy-dom 合成事件到不了 root）。 */
async function pressKey(
  area: Element,
  ev: { key: string; metaKey?: boolean; ctrlKey?: boolean },
): Promise<void> {
  const props = reactProps<{
    onKeyDown: (next: {
      key: string;
      metaKey: boolean;
      ctrlKey: boolean;
      preventDefault: () => void;
    }) => void;
  }>(area);
  await act(async () => {
    props.onKeyDown({
      key: ev.key,
      metaKey: ev.metaKey ?? false,
      ctrlKey: ev.ctrlKey ?? false,
      preventDefault: () => void 0,
    });
  });
}

describe("RescueEditor 发送 / fork / 键盘路径", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("发送中禁重入；失败文案两态；reject 面两种", async () => {
    // twoTurnView 的 turnEnds 键是 1 与 4：最新完成回合的 seat 按 4 取。
    const { container, stub } = await mountTurnTail(twoTurnView, 4);
    await openEditor(container);
    const gate = makeGate();
    let sends = 0;
    stub.actions.sendSameSession = (): Promise<unknown> => {
      sends += 1;
      return gate.promise;
    };
    await act(async () => {
      buttonByText(container, "重发（本会话）")!.click();
    });
    const busyBtn = buttonContaining(container, "发送中…");
    assert.ok(busyBtn, "busy 态按钮文案");
    // React 19 不在 disabled 按钮上派发 click（实测）：重入闸门只能由 handler
    // 直调命中——它守的是「事件层漏过来时也只发一次」这条不变量。
    await act(async () => {
      reactProps<{ onClick: () => void }>(busyBtn).onClick();
    });
    assert.equal(sends, 1, "run 的 busy 闸门挡住第二次");
    gate.release({ ok: false, code: "rejected" });
    await act(async () => {
      await flush();
    });
    assert.ok(
      container.textContent.includes("rejected: 操作失败"),
      "errText：code 前缀 + 默认消息",
    );

    stub.actions.sendSameSession = async (): Promise<unknown> => ({ ok: false, message: "仅消息" });
    await act(async () => {
      buttonByText(container, "重发（本会话）")!.click();
    });
    await act(async () => {
      await flush();
    });
    const afterSecond = container.textContent;
    assert.ok(afterSecond.includes("仅消息"), "errText：无 code 时不加前缀");
    assert.equal(afterSecond.includes("rejected"), false, "错误条只呈现最近一次");

    stub.actions.sendSameSession = async (): Promise<unknown> => {
      throw new Error(CARRIER_DOWN_MESSAGE);
    };
    await act(async () => {
      buttonByText(container, "重发（本会话）")!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes(CARRIER_DOWN_MESSAGE), "reject(Error) 面");

    const rawGate = makeGate();
    stub.actions.sendSameSession = (): Promise<unknown> => rawGate.promise;
    await act(async () => {
      buttonByText(container, "重发（本会话）")!.click();
    });
    rawGate.reject("raw-string-fail");
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("raw-string-fail"), "reject(非 Error) 面");
  });

  it("forkAtSeq 非空才出 Fork 按钮；点击走 forkAndSend 并关闭编辑器", async () => {
    const { container, stub } = await mountTurnTail(twoTurnView, 4);
    assert.equal(buttonByText(container, FORK_RESEND_LABEL), null, "编辑器未开时没有 fork");
    await openEditor(container);
    const forkBtn = buttonByText(container, FORK_RESEND_LABEL);
    assert.ok(forkBtn, "forkAtSeq 非空 → 出按钮");
    await act(async () => {
      forkBtn.click();
    });
    await act(async () => {
      await flush();
    });
    assert.deepEqual(stub.calls[0]?.args, ["s1", 3, "第二轮草稿"]);
    assert.equal(container.querySelector("textarea"), null, "成功后关闭编辑器");
    // 第一轮（无更早的已结束轮）→ 不给 fork 入口
    const { container: firstTurn } = await mountTurnTail(
      {
        nodes: [{ kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "第一轮" }] }],
        turnEnds: new Map([[1, 3]]),
      },
      1,
    );
    await openEditor(firstTurn);
    assert.equal(buttonByText(firstTurn, FORK_RESEND_LABEL), null, "第一轮禁止 fork");
  });

  it("键盘：⌘Enter 与 Ctrl+Enter 都发送；无关键与空白草稿不动作", async () => {
    const { container, stub } = await mountTurnTail(twoTurnView, 4);
    await openEditor(container);
    await pressKey(container.querySelector("textarea")!, { key: "a" });
    assert.equal(stub.calls.length, 0, "无关按键不动作");
    await pressKey(container.querySelector("textarea")!, { key: "Enter", metaKey: true });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls[0]?.name, "sendSameSession", "⌘Enter 发送");
    await openEditor(container);
    await pressKey(container.querySelector("textarea")!, { key: "Enter", ctrlKey: true });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls.length, 2, "Ctrl+Enter 同样发送");
    await openEditor(container);
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        container.querySelector("textarea")!,
      ).onChange({ target: { value: "   " } });
    });
    await pressKey(container.querySelector("textarea")!, { key: "Enter", metaKey: true });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls.length, 2, "空白草稿不发送");
    assert.ok(container.querySelector("textarea"), "编辑器仍在");
  });
});

// ── dock 动作行与 host 写通道（取消 / 开关）的失败 ──────────────────────

const turnErrorNodes: DockNode[] = [
  { kind: TURN_ERROR_KIND, seq: 2, turn: 1, message: "boom", code: "X" },
];

describe("dock 动作行与 host 写通道", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("重试发出续跑文案；失败进错误条；无 target 时不出编辑入口", async () => {
    const { container, stub } = await mountTurnTail(
      { nodes: turnErrorNodes, turnEnds: new Map([[1, 3]]) },
      1,
    );
    assert.equal(buttonByText(container, "编辑"), null, "无用户消息 → 编辑按钮不渲染");
    let runs = 0;
    const gate = makeGate();
    stub.actions.sendSameSession = (id: string, text: string): Promise<unknown> => {
      runs += 1;
      assert.equal(id, "s1");
      assert.ok(text.includes("[重试]"), "重试发送 RETRY_TEXT");
      return gate.promise;
    };
    await act(async () => {
      buttonByText(container, RETRY_LABEL)!.click();
    });
    // 与编辑器同理：disabled 按钮收不到 click，重入闸门由 handler 直调命中。
    await act(async () => {
      reactProps<{ onClick: () => void }>(buttonByText(container, RETRY_LABEL)!).onClick();
    });
    assert.equal(runs, 1, "runAction 的 busy 闸门挡住第二次");
    gate.release({ ok: true });
    await act(async () => {
      await flush();
    });
    stub.actions.sendSameSession = async (): Promise<unknown> => ({
      ok: false,
      code: "no-binding",
      message: "会话不可用",
    });
    await act(async () => {
      buttonByText(container, RETRY_LABEL)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("no-binding: 会话不可用"), "错误条可见");

    stub.actions.sendSameSession = async (): Promise<unknown> => {
      throw new Error("dock-blast");
    };
    await act(async () => {
      buttonByText(container, RETRY_LABEL)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("dock-blast"), "动作 reject(Error) 面");

    const bareDock = makeGate();
    stub.actions.sendSameSession = (): Promise<unknown> => bareDock.promise;
    await act(async () => {
      buttonByText(container, RETRY_LABEL)!.click();
    });
    bareDock.reject("dock-bare");
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("dock-bare"), "动作 reject(非 Error) 面");
  });

  it("发送续写走同一个 外壳；成功时不显示错误条", async () => {
    const { container, stub } = await mountTurnTail(
      {
        nodes: [
          { kind: "user", seq: 1, turn: 1, content: [{ type: "text", text: "长文" }] },
          { kind: "turn-max-tokens", seq: 2, turn: 1 },
        ],
        turnEnds: new Map([[1, 3]]),
      },
      1,
    );
    assert.ok(buttonByText(container, "编辑"), "有 target → 编辑按钮在");
    await act(async () => {
      buttonByText(container, "发送续写")!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls[0]?.name, "sendSameSession");
    assert.ok(String(stub.calls[0].args[1]).includes("从截断处继续"), "续写文案");
    assert.equal(container.querySelector(".dsu-error"), null, "成功时错误条不渲染");
  });

  it("停止重问草稿键盘：⌘Enter 确认、空白草稿不动作、Esc 收起、Ctrl+Enter 确认", async () => {
    const { container, stub } = await mountDock(
      {
        nodes: [{ kind: "user", seq: 1, turn: 2, content: [{ type: "text", text: "go" }] }],
        turnEnds: new Map([[2, 5]]),
        running: true,
      },
      null,
    );
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    const area = container.querySelector("textarea");
    assert.ok(area, "草稿已展开");
    // 无关键不动作（Enter/modifier 之外的外层分支）
    await pressKey(area, { key: "a" });
    assert.equal(stub.calls.length, 0, "无关键不发送");
    // ⌘Enter：预填原文入队
    await pressKey(area, { key: "Enter", metaKey: true });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls[0]?.name, "stopAndReask", "⌘Enter 确认按预填原文入队");
    assert.equal(stub.calls[0].args[1], "go");
    // 成功后收起 → 再展开 → 清空草稿 → ⌘Enter 不动作
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    const area2 = container.querySelector("textarea");
    assert.ok(area2);
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(area2).onChange({
        target: { value: "   " },
      });
    });
    await pressKey(area2, { key: "Enter", metaKey: true });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls.length, 1, "空白草稿不发送");
    assert.ok(container.querySelector("textarea"), "编辑器仍在");
    // Esc 收起
    await pressKey(area2, { key: "Escape" });
    assert.equal(container.querySelector("textarea"), null, "Esc 后收起");
    // 重新展开（重新预填原文）→ Ctrl+Enter 同样确认（metaKey 之外的另一支）
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    const area3 = container.querySelector("textarea");
    assert.ok(area3);
    assert.equal(area3.value, "go", "重新展开按当时的最后消息预填");
    await pressKey(area3, { key: "Enter", ctrlKey: true });
    await act(async () => {
      await flush();
    });
    assert.equal(stub.calls.length, 2, "Ctrl+Enter 同样确认");
  });

  it("停止重问：busy 文案 + 重入闸门（草稿展开后的确认按钮）", async () => {
    const { container, stub } = await mountDock(
      {
        nodes: [{ kind: "user", seq: 1, turn: 2, content: [{ type: "text", text: "go" }] }],
        turnEnds: new Map([[2, 5]]),
        running: true,
      },
      null,
    );
    const gate = makeGate();
    let stops = 0;
    stub.actions.stopAndReask = (): Promise<unknown> => {
      stops += 1;
      return gate.promise;
    };
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    await act(async () => {
      buttonContaining(container, "停止并重问")!.click();
    });
    const waiting = buttonContaining(container, "停止中…");
    assert.ok(waiting, "busy 态文案");
    await act(async () => {
      reactProps<{ onClick: () => void }>(waiting).onClick();
    });
    assert.equal(stops, 1, "重入闸门只放行一次");
    gate.release({ ok: true });
    await act(async () => {
      await flush();
    });
  });

  it("取消/开关被 host 拒绝（{ok:false}）→ 文案可见；成功时不留痕", async () => {
    const body: RescueStateBody = {
      ok: true,
      sessions: {
        s1: {
          count: 1,
          lastFireAt: 0,
          pending: { turn: 2, kind: "resume", fireAt: 0, remainingMs: 5000 },
          disabled: false,
        },
      },
    };
    const { container } = await mountDock(withNode, body, {
      route: (url) =>
        url.startsWith(CANCEL_URL) || url.startsWith(TOGGLE_URL)
          ? { ok: true, body: { ok: false, error: HOST_REJECT_TEXT } }
          : { ok: true, body },
    });
    await act(async () => {
      buttonByText(container, "取消")!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("取消未生效"), "取消失败必须可见");
    await act(async () => {
      dockSwitch(container)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("开关切换未生效"), "开关失败必须可见");

    const { container: okHost } = await mountDock(withNode, body, {
      route: (url) =>
        url === STATE_URL
          ? { ok: true, body }
          : { ok: true, body: { ok: true, cancelled: true, disabled: true } },
    });
    await act(async () => {
      buttonByText(okHost, "取消")!.click();
    });
    await act(async () => {
      dockSwitch(okHost)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(okHost.textContent.includes("未生效"), false, "成功路径不留错误条");
  });

  it("读取接口缺席 → 会话动作直接失败并可见", async () => {
    const body: RescueStateBody = {
      ok: true,
      sessions: {
        s1: {
          count: 1,
          lastFireAt: 0,
          pending: { turn: 2, kind: "resume", fireAt: 0, remainingMs: 5000 },
          disabled: false,
        },
      },
    };
    const { container } = await mountDock({}, body);
    rescueState.reader = undefined;
    await act(async () => {
      buttonByText(container, "取消")!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("取消未生效"), "没有读面就按失败呈现");
    rescueState.reader = readerFromFetch();
  });

  it("未知 kind 的 pending 用兜底文案（Map 查表，原型键无从命中）", async () => {
    const body: RescueStateBody = {
      ok: true,
      sessions: {
        s1: {
          count: 0,
          lastFireAt: 0,
          pending: { turn: 1, kind: "constructor", fireAt: 0, remainingMs: 4000 },
          disabled: false,
        },
      },
    };
    const { container } = await mountDock({}, body);
    assert.ok(
      container.textContent.includes("瞬时失败，将在 4s 后自动续跑"),
      "闭合集之外的 kind 走兜底文案",
    );
  });
});

// ── 真实注入：cardStore 快照稳定化 + set 的写后复读 ─────────────────────

/** 官方 `ConfigForm.mutate` 的 op 视图（从被测表单类型派生，不另抄形状）。 */
type SettingsPathOpView = Parameters<MockClientCtx["scope"]["mutate"]>[0][number];

interface InjectedCardStore {
  /** 本卡渲染视模型：status/writable 在官方快照上是必选位，视图同样按必选声明。 */
  getSnapshot: () => CardSnapshotView;
  subscribe: (listener: () => void) => () => void;
}

/** 取 plugins.bundle.config 的注入（真实 cardStore + 绑到 scope 的 mutate/revision）。 */
function settingsWiring(ctx: MockClientCtx): {
  card: InjectedCardStore;
  mutate: (ops: readonly SettingsPathOpView[], revision?: number) => Promise<boolean>;
  revision: () => number | undefined;
  /** apply 经 ctx.locale.bind 拿到、再由 slot payload 下发的 translator。 */
  t: Translate;
  component: unknown;
} {
  const factory = ctx.slots.get(BUNDLE_CONFIG_SLOT);
  assert.ok(factory, "配置 slot 工厂应已注册");
  factory();
  const reg = ctx.registers[0]!;
  const injected = reg.inject!() as {
    hooks: { card: InjectedCardStore };
    mutate: (ops: readonly SettingsPathOpView[], revision?: number) => Promise<boolean>;
    revision: () => number | undefined;
    t: Translate;
  };
  return {
    card: injected.hooks.card,
    mutate: injected.mutate,
    revision: injected.revision,
    t: injected.t,
    component: reg.component,
  };
}

/** 把 mock 的官方配置表单变成"宿主真会写到磁盘"的形态：写入即换快照身份。
 *  accept=false 模拟宿主校验拒绝——快照纹丝不动，且受理结果回 false（官方
 *  `ConfigForm.set`：拒绝/跳过回 false，不抛）。卡片的判定点仍是事后复读，
 *  故本测试替身的失败路径与 0.1.6 完全同形。 */
function reflectingScope(
  ctx: MockClientCtx,
  initial: Record<string, unknown>,
  accept: boolean,
): void {
  let snapshot: FormSnapshot = snap({ value: { ...initial } });
  ctx.scope.mutate = async (ops): Promise<boolean> => {
    if (!accept) {
      return false;
    }
    const value: Record<string, unknown> = { ...snapshot.value };
    for (const op of ops) {
      if (op.op === "set") {
        value[op.path.join(".")] = op.value;
      }
    }
    // 换代必须换**引用**：cardStore 的 memo 靠引用相等判「未换代」。
    snapshot = snap({ value, revision: (snapshot.revision ?? 0) + 1 });
    return true;
  };
  ctx.scope.getSnapshot = () => snapshot;
}

/** 用真实注入（hooks.card + set + t）挂载设置卡，而不是测试自己的 useCard 替身。 */
async function mountInjectedSettingsCard(ctx: MockClientCtx): Promise<HTMLElement> {
  const { card, mutate, revision, t, component } = settingsWiring(ctx);
  const comp = component as React.ComponentType<SettingsPropsForTest>;
  stubFetch(() => ({ ok: true, body: { ok: false, error: NO_PROVIDERS_ERROR } }));
  await mount(
    React.createElement(comp, {
      view: "page",
      t,
      useCard: (sel) => sel(card.getSnapshot()),
      mutate,
      revision,
    }),
  );
  await act(async () => {
    await flush();
  });
  return mountHost;
}

describe("cardStore：快照引用稳定化与投影降级", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("同一宿主快照复用缓存对象；subscribe 直通宿主 scope", () => {
    const ctx = applyWithCtx();
    reflectingScope(ctx, { enabled: true }, true);
    const { card } = settingsWiring(ctx);
    const first = card.getSnapshot();
    assert.deepEqual(first, { status: "ready", writable: true, value: { enabled: true } });
    assert.equal(card.getSnapshot(), first, "宿主快照未换代 → 复用缓存（防无限重渲染）");
    const unsubscribe = card.subscribe(() => {
      /* 宿主通知即触发重渲染 */
    });
    assert.equal(typeof unsubscribe, "function", "subscribe 直通 scope");
    unsubscribe();
  });

  it("快照换代才重算；首个快照受理前（value 缺席）→ 空对象；memory 只读位独立", async () => {
    const ctx = applyWithCtx();
    reflectingScope(ctx, { enabled: true }, true);
    const { card } = settingsWiring(ctx);
    const first = card.getSnapshot();
    await ctx.scope.mutate([{ op: "set", path: ["enabled"], value: false }]);
    assert.notEqual(card.getSnapshot(), first, "换代 → 重算视图");
    assert.deepEqual(card.getSnapshot(), {
      status: "ready",
      writable: true,
      value: { enabled: false },
    });
    // 原用例在这里喂 `value:"坏形状"` 与整个快照 `null`，断言它们被归一成空值。那是
    // 生产代码写 `getSnapshot: () => unknown` 才存在的补救；绑官方后这些形状**不可表示**
    // （provider 侧 decode/derive 已把住这一层），故改钉官方真会送来的两态：
    // ① 首个快照受理前 value/revision 缺席 → 视图落到空对象；② memory 模式 writable 假。
    ctx.scope.getSnapshot = () =>
      snap({ status: "loading", value: undefined, revision: undefined });
    assert.deepEqual(card.getSnapshot(), { status: "loading", writable: true, value: {} });

    const memory = applyWithCtx();
    memory.scope.getSnapshot = () =>
      snap({ status: "unavailable", writable: false, value: undefined });
    assert.deepEqual(settingsWiring(memory).card.getSnapshot(), {
      status: "unavailable",
      writable: false,
      value: {},
    });
  });
});

describe("commitTouched：一次命名空间 mutation", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("多字段 + providerExcludes → 一次 mutate，ops 齐全、revision 取保存时刻", async () => {
    const { container, mutateCalls } = await mountSettingsCard(
      { enabled: true, resumeDelayMs: 10_000, providerExcludes: [] },
      { revision: 7 },
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>(ENABLE_TOGGLE_SELECTOR)!.click();
    });
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR)!,
      ).onChange({ target: { value: "15" } });
    });
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        container.querySelector<HTMLInputElement>(EXCLUDES_INPUT_SELECTOR)!,
      ).onChange({ target: { value: "baidu-token-plan, xkiro" } });
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(mutateCalls.length, 1, "一次保存只发一次 mutation");
    assert.equal(mutateCalls[0]?.revision, 7, "revision 固定为保存时读到的那一个");
    const [{ ops }] = mutateCalls;
    const byField = new Map(
      ops.filter((op) => op.op === "set").map((op) => [op.path.join("."), op.value]),
    );
    assert.deepEqual(byField.get("enabled"), false, "开关按新值写");
    assert.equal(byField.get("resumeDelayMs"), 15_000, "秒输入按毫秒落盘");
    assert.deepEqual(byField.get("providerExcludes"), ["baidu-token-plan", "xkiro"]);
    assert.equal(ops.length, 3, "三个字段同批，无重复 op");
  });

  it("宿主拒绝整批 → 可见文案且草稿保留（可原地重试）", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, () => false);
    await act(async () => {
      container.querySelector<HTMLButtonElement>(ENABLE_TOGGLE_SELECTOR)!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("宿主拒绝了本次保存"), "拒绝必须可见");
    assert.equal(
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.disabled,
      false,
      "草稿保留 → 仍可点保存重试",
    );
  });

  it("保存时读一次 revision：中途快照换代也只用保存那一刻的值", async () => {
    let reads = 0;
    const { container, mutateCalls } = await mountSettingsCard(
      { enabled: true },
      {
        get revision() {
          reads += 1;
          return reads === 1 ? 3 : 99;
        },
      },
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>(ENABLE_TOGGLE_SELECTOR)!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(mutateCalls.length, 1);
    assert.equal(mutateCalls[0]?.revision, 3, "固定保存时那一次读到的 revision");
    assert.equal(reads, 1, "保存路径只读一次 revision");
  });
});

describe("设置卡保存闭环（真实 hooks.card + mutate）", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("改开关 → 保存 → 宿主落库 → 草稿清空回到无改动态", async () => {
    const ctx = applyWithCtx();
    reflectingScope(ctx, { enabled: true, providerExcludes: [] }, true);
    const container = await mountInjectedSettingsCard(ctx);
    const sw = container.querySelector<HTMLButtonElement>(ENABLE_TOGGLE_SELECTOR);
    assert.ok(sw);
    assert.equal(switchChecked(container, ENABLE_TOGGLE_SELECTOR), "true");
    await act(async () => {
      sw.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    const full = container.textContent;
    assert.equal(full.includes("保存失败"), false, "落库成功不该报错");
    assert.equal(full.includes("未被宿主接受"), false);
    assert.equal(
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.disabled,
      true,
      "touched 清空 → 回到无改动",
    );
    assert.equal(
      switchChecked(container, ENABLE_TOGGLE_SELECTOR),
      "false",
      "显示值取自宿主快照回读",
    );
  });

  it("宿主拒绝写入 → 文案可见且草稿保留（可原地重试）", async () => {
    const ctx = applyWithCtx();
    reflectingScope(ctx, { enabled: true, providerExcludes: [] }, false);
    const container = await mountInjectedSettingsCard(ctx);
    await act(async () => {
      container.querySelector<HTMLButtonElement>(ENABLE_TOGGLE_SELECTOR)!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("宿主拒绝了本次保存"), "拒绝必须可见");
    assert.equal(
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.disabled,
      false,
      "草稿保留 → 仍可点保存重试",
    );
  });

  it("数值行：非数字/越界不进 touched；无改动时保存直接返回", async () => {
    const ctx = applyWithCtx();
    reflectingScope(ctx, { enabled: true, resumeDelayMs: 10_000 }, true);
    const container = await mountInjectedSettingsCard(ctx);
    const saveBtn = (): HTMLButtonElement =>
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!;
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR)!,
      ).onChange({ target: { value: "abc" } });
    });
    assert.equal(saveBtn().disabled, true, "非数字不进 touched");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR)!,
      ).onChange({ target: { value: "" } });
    });
    assert.equal(saveBtn().disabled, true, "空草稿不写入");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR)!,
      ).onChange({ target: { value: "5000" } });
    });
    assert.equal(saveBtn().disabled, true, "越界不进 touched");
    // shared 0.2.7 起数字字段的错误改为**失焦后**展示：输入过程中只清旧错误（forms 指南的校验时机）。
    // 所以要看到这句提示必须先离开输入框，而不是在 onChange 之后立刻断言。
    await act(async () => {
      reactProps<{ onBlur: () => void }>(
        container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR)!,
      ).onBlur();
    });
    assert.ok(container.textContent.includes("超出允许范围"), "越界失焦后就地提示可见");
    const before = JSON.stringify(ctx.scope.getSnapshot().value);
    // disabled 按钮收不到 click（React 19），陈旧 handler 直调命中的正是 save 的
    // `!dirty` 早退闸门——它保证任何路径下都不会发出空写入。
    await act(async () => {
      reactProps<{ onClick: () => void }>(saveBtn()).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(JSON.stringify(ctx.scope.getSnapshot().value), before, "无改动 → 一次都不写");
  });

  it("越界草稿 + 其他改动 → 保存被拦、撤销仍可点；撤销后非法草稿清回已提交值", async () => {
    const ctx = applyWithCtx();
    reflectingScope(ctx, { enabled: true, resumeDelayMs: 10_000 }, true);
    const container = await mountInjectedSettingsCard(ctx);
    const saveBtn = (): HTMLButtonElement =>
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!;
    const discardBtn = (): HTMLButtonElement =>
      container.querySelector<HTMLButtonElement>(DISCARD_BUTTON_SELECTOR)!;
    const delayInput = (): HTMLInputElement =>
      container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR)!;
    // 先落一处合法改动：dirty 成立后越界必须能把它拦回去——只按 dirty 判的门禁在这里会放行。
    await act(async () => {
      container.querySelector<HTMLButtonElement>(ENABLE_TOGGLE_SELECTOR)!.click();
    });
    assert.equal(saveBtn().disabled, false, "合法改动 → 保存可点");
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(delayInput()).onChange({
        target: { value: "5000" },
      });
    });
    await act(async () => {
      reactProps<{ onBlur: () => void }>(delayInput()).onBlur();
    });
    assert.equal(saveBtn().disabled, true, "越界草稿拦住保存");
    assert.ok(container.textContent.includes("有字段超出范围"), "保存条点名越界");
    assert.equal(discardBtn().disabled, false, "撤销是出路，不能一起灰");
    await act(async () => {
      discardBtn().click();
    });
    assert.equal(delayInput().value, "10", "撤销后非法草稿清回已提交值");
    assert.equal(container.textContent.includes("有字段超出范围"), false, "撤销后提示消失");
    assert.equal(saveBtn().disabled, true, "撤销后回到无改动");
  });
});

// ── RetryPolicySection：传输失败与暂存语义 ──────────────────────────────

function callsTo(url: string): number {
  return fetchCalls.filter((entry) => entry.url.startsWith(url)).length;
}

async function clickRetrySave(container: HTMLElement): Promise<void> {
  const saveBtn = container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR);
  assert.ok(saveBtn);
  await act(async () => {
    saveBtn.click();
  });
  await act(async () => {
    await flush();
  });
}

const xkiroRow = { provider: "xkiro", mode: "normal", maxRetries: 5, hasQuota: false };

describe("RetryPolicySection 传输面与暂存语义", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("档位推断含 off；坏字段按空值降级；非对象行直接丢弃", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) =>
      url === PROVIDERS_URL
        ? {
            ok: true,
            body: {
              ok: true,
              providers: [
                { provider: "zero", mode: "normal", maxRetries: 0, hasQuota: false },
                { provider: "unlim", mode: "always", maxRetries: 5, hasQuota: true },
                { provider: 42, mode: 7, maxRetries: "x", hasQuota: "yes" },
                "not-a-row",
              ],
            },
          }
        : { ok: true, body: { ok: true, sessions: {} } },
    );
    assert.equal(retrySelects(container).length, 3, "非对象行丢弃");
    assertPreset(container, 0, "off");
    assertPreset(container, 1, "always");
    assertPreset(container, 2, "off");
    assert.ok(container.textContent.includes("normal · max 0 · QUOTA ✗"));
    // always（无限）不得把宿主兜底的 5 显示成次数上限。
    assert.ok(
      container.textContent.includes("always · unlimited · QUOTA ✓"),
      "always 档的提示行不得出现 max 次数",
    );
    assert.ok(!/always · max /u.test(container.textContent));
    // always 档的码表编辑器提示走「不可用」那一支：展开 unlim 行（第二行）的编辑器，
    // hint 是 presetCodesAlways（首行 zero 是 off 档，提示走普通说明）。
    const alwaysRow = retrySelects(container)[1]!.closest("tr");
    assert.ok(alwaysRow, "always 行存在");
    await act(async () => {
      buttonContaining(alwaysRow, "码表")!.click();
    });
    assert.ok(
      container.textContent.includes("always 模式下码表不生效"),
      "码表编辑器对 always 档给出不可用说明",
    );
  });

  it("码表编辑器指向的行消失时整块不渲染（悬空分支直测）", async () => {
    // 直接挂载 retryCodesElement：codesProvider 指向的行不在行表里 → 整块 null。
    // 不经整卡挂载——该路径上「codes 保存后」存在一条微任务自旋（构造 ArrayBuffer，
    // CPU 190%、RSS →5.7GB 后被 OOM SIGKILL），采样证据留档待查，与本分支无关。
    const { retryCodesElement } = await import("../src/retry-table.ts");
    const view = React.createElement(retryCodesElement, {
      state: {
        ok: true,
        providers: [
          { provider: "kept", mode: "normal", maxRetries: 5, hasQuota: false, retryableCodes: [] },
        ],
      },
      codesProvider: "gone",
      reader: undefined,
      saving: false,
      onBusyChange: danglingBusyChange,
      onSaved: danglingSaved,
      t: tZh,
    });
    const host = document.createElement("div");
    document.body.append(host);
    const cardRoot = createRoot(host);
    await act(async () => {
      cardRoot.render(view);
    });
    assert.equal(host.querySelector('[data-field="retry-codes-gone"]'), null, "悬空位整块不渲染");
    assert.equal(danglingSink.length, 0, "悬空分支不触发任何回调");
    await act(async () => {
      cardRoot.render(
        React.createElement(retryCodesElement, {
          state: {
            ok: true,
            providers: [
              {
                provider: "gone",
                mode: "normal",
                maxRetries: 5,
                hasQuota: false,
                retryableCodes: [],
              },
            ],
          },
          codesProvider: "gone",
          reader: undefined,
          saving: false,
          onBusyChange: danglingBusyChange,
          onSaved: danglingSaved,
          t: tZh,
        }),
      );
    });
    assert.ok(host.querySelector('[data-field="retry-codes-gone"]'), "行在位时编辑器渲染");
    await act(async () => {
      cardRoot.unmount();
    });
  });

  it("连续两次保存各自写到磁盘：成功清空暂存，第二次照常发", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              xkiroRow,
              { provider: "ag", mode: "normal", maxRetries: 5, hasQuota: false },
            ],
          },
        };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    await clickRetrySave(container);
    assert.equal(container.textContent.includes("已修改 1 项"), false, "落盘成功清空暂存");
    await pickPreset(container, 1, "always");
    await clickRetrySave(container);
    assert.equal(callsTo(POLICY_URL), 2, "第二次保存仍发出写请求");
  });

  it("host 拒绝写到磁盘 → 保留暂存并显示原因", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return { ok: true, body: { ok: true, providers: [xkiroRow] } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: false, error: SETTINGS_REJECT_REASON } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    await clickRetrySave(container);
    assert.ok(container.textContent.includes(SETTINGS_REJECT_REASON), "host 文案可见");
    assert.ok(container.textContent.includes("已修改 1 项"), "失败的档位仍是用户意图");
    assert.equal(callsTo(POLICY_URL), 1, "被拒一次就交回用户，不自动重试");
  });

  it("写到磁盘 {ok:false} 且无 error → 回退到本包的「宿主拒绝且未给原因」文案", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return { ok: true, body: { ok: true, providers: [xkiroRow] } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: false } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    await clickRetrySave(container);
    // 文案走 UI_MESSAGES（中英双语字典），不再硬编码英文。
    assert.ok(
      container.textContent.includes("xkiro→off：宿主拒绝了这次落盘，但没有给出原因"),
      "无原因时用本包措辞，不只回一个英文单词",
    );
  });

  it("读取接口中途缺席 → 保存报「远程通道不可用」且保留暂存", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return { ok: true, body: { ok: true, providers: [xkiroRow] } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    rescueState.reader = undefined;
    await clickRetrySave(container);
    assert.ok(
      container.textContent.includes("xkiro→off：远端面不可用（读不到 sessionRescue 命名空间）"),
    );
    assert.ok(container.textContent.includes("已修改 1 项"), "未落盘的档位必须留着");
    rescueState.reader = readerFromFetch();
  });

  it("provider 拉取抛错 → 面板点名异常", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        throw new Error("offline");
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    assert.ok(container.textContent.includes("offline"), "拉取异常归面板不可用");
  });

  it("撤销清空暂存；改回当前档位等同撤销；无暂存时保存直接返回", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return { ok: true, body: { ok: true, providers: [xkiroRow] } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: true, body: { ok: true, csrf: "tok-1", sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    assert.ok(container.textContent.includes("已修改 1 项"));
    await pickPreset(container, 0, "default");
    assert.equal(container.textContent.includes("已修改 1 项"), false, "改回原档位即无改动");
    const retrySave = container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR);
    assert.ok(retrySave);
    assert.equal(retrySave.disabled, true);
    // 陈旧 handler 直调：saveAll 的 dirtyCount===0 早退兜住任何越过的点击。
    await act(async () => {
      reactProps<{ onClick: () => void }>(retrySave).onClick();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(callsTo(POLICY_URL), 0, "无暂存时一个 POST 都不发");
    await pickPreset(container, 0, "always");
    const discard = container.querySelector<HTMLButtonElement>(DISCARD_BUTTON_SELECTOR);
    assert.ok(discard);
    await act(async () => {
      discard.click();
    });
    assert.equal(container.textContent.includes("已修改 1 项"), false, "撤销后回到无改动");
    assert.equal(callsTo(POLICY_URL), 0, "撤销不发 POST");
  });
});

// ── 覆盖确认判据（按目标档位）与码表编辑器状态隔离 ─────────────────────────────
// 判据期望值独立写死（host 写盘语义见 host.ts RETRY_PRESETS）：enhanced/custom 不破坏，
// default/off/always 整表替换。

describe("覆盖确认判据与码表编辑器状态", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("手写码表恰为规范次数 → 整表替换档位先确认（例1 回归）", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              {
                provider: "hand5",
                mode: "normal",
                maxRetries: 5,
                hasQuota: false,
                retryableCodes: ["PI_AI_ERROR"],
              },
            ],
          },
        };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(
      container.textContent.includes("hand5") && container.textContent.includes("覆盖"),
      "手写码表行进警告名单（旧判据只看次数，漏报这一行）",
    );
    assert.equal(callsTo(POLICY_URL), 0, "确认前不落盘");
    const force = buttonByText(container, "仍要保存");
    assert.ok(force, "仍要保存按钮在警告行上");
    await act(async () => {
      force.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(callsTo(POLICY_URL), 1, "仍要保存后落盘");
  });

  it("enhanced 产状但次数写不出 → 切 default 先确认（例2 回归）", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              {
                provider: "handq",
                mode: "normal",
                maxRetries: 10,
                hasQuota: true,
                retryableCodes: [
                  "EMPTY_RESPONSE",
                  "RATE_LIMIT",
                  "SERVER",
                  "TIMEOUT",
                  "TRANSPORT",
                  "QUOTA",
                ],
              },
            ],
          },
        };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "default");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(
      container.textContent.includes("handq") && container.textContent.includes("覆盖"),
      "旧判据对 enhanced 归类行恒免检，漏报这一行",
    );
    assert.equal(callsTo(POLICY_URL), 0, "确认前不落盘");
    const force = buttonByText(container, "仍要保存");
    assert.ok(force);
    await act(async () => {
      force.click();
    });
    await act(async () => {
      await flush();
    });
    const post = fetchCalls.findLast((entry) => entry.url === POLICY_URL);
    assert.ok(post, "仍要保存后落盘");
    assert.equal((post.init.body as string).includes('"preset":"default"'), true);
  });

  it("enhanced 目标只合并不破坏：手写行直存不确认", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [{ provider: "custom10", mode: "normal", maxRetries: 10, hasQuota: false }],
          },
        };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "enhanced");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(container.textContent.includes("仍要保存"), false, "enhanced 永不确认");
    assert.equal(callsTo(POLICY_URL), 1, "直接落盘");
  });

  it("未改造行切整表替换档位：直存不确认（常用路径不添噪）", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return { ok: true, body: { ok: true, providers: [xkiroRow] } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "always");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(container.textContent.includes("仍要保存"), false, "未改造行免检");
    assert.equal(callsTo(POLICY_URL), 1, "直接落盘");
  });

  it("码表保存在途：两个写入口一起锁，保存条在途守卫拦住重入", async () => {
    const gate = makeGate();
    // 行取免检形状（官方默认码表）：否则暂存档位先撞覆盖确认门，与本用例无关。
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              {
                provider: "opendesign",
                mode: "normal",
                maxRetries: 5,
                hasQuota: false,
                retryableCodes: [
                  "EMPTY_RESPONSE",
                  "INVALID_TOOL_ARGUMENTS",
                  "RATE_LIMIT",
                  "SERVER",
                  "TIMEOUT",
                  "TRANSPORT",
                ],
              },
            ],
          },
        };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true }, wait: gate.promise };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    // 先暂存一个档位，再打开码表编辑器保存——两条写路径写同一 settings 命名空间。
    await pickPreset(container, 0, "off");
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const codesSave = container.querySelector<HTMLButtonElement>(CODES_SAVE_SELECTOR);
    assert.ok(codesSave);
    await act(async () => {
      codesSave.click();
    });
    const select = retrySelects(container)[0]!;
    assert.equal(select.disabled, true, "码表写盘在途时档位下拉锁住");
    const retrySave = container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!;
    assert.equal(retrySave.disabled, true, "保存条锁住");
    // 绕过禁用态直调保存条：在途守卫拦住，不发出第二笔写。
    await act(async () => {
      reactProps<{ onClick: () => void }>(retrySave).onClick();
    });
    assert.equal(callsTo(POLICY_URL), 1, "在途期间只有码表这一笔 POST");
    gate.release(undefined);
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("码表已保存"), "码表落盘成功");
    assert.equal(select.disabled, false, "结算后解锁");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    const post = fetchCalls.findLast((entry) => entry.url === POLICY_URL);
    assert.ok(post, "暂存的档位随后落盘");
    assert.equal((post.init.body as string).includes('"preset":"off"'), true);
  });

  it("档位批量在途：保存条守卫拦住重入（陈旧 handler 直调）", async () => {
    const gate = makeGate();
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return { ok: true, body: { ok: true, providers: [xkiroRow] } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true }, wait: gate.promise };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await pickPreset(container, 0, "off");
    const retrySave = container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!;
    await act(async () => {
      retrySave.click();
    });
    await act(async () => {
      reactProps<{ onClick: () => void }>(retrySave).onClick();
    });
    assert.equal(callsTo(POLICY_URL), 1, "在途重入不发第二笔");
    gate.release(undefined);
    await act(async () => {
      await flush();
    });
    assert.equal(callsTo(POLICY_URL), 1, "结算后也不补发");
  });

  it("脏草稿在档位保存触发的重读后保留", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return { ok: true, body: { ok: true, providers: [xkiroRow] } };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const codesInput = container.querySelector<HTMLInputElement>(
      '[data-field="retry-codes-xkiro"]',
    );
    assert.ok(codesInput);
    await act(async () => {
      reactProps<{ onChange: (event: { target: { value: string } }) => void }>(codesInput).onChange(
        {
          target: { value: "MY_CODE" },
        },
      );
    });
    await pickPreset(container, 0, "off");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(RETRY_SAVE_BUTTON_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.equal(callsTo(POLICY_URL), 1, "档位落盘");
    const codesInputAfter = container.querySelector<HTMLInputElement>(
      '[data-field="retry-codes-xkiro"]',
    );
    assert.equal(codesInputAfter!.value, "MY_CODE", "重读不得覆盖未保存的码表草稿");
  });

  it("码表保存成功后重读：编辑器采纳 host 落盘值", async () => {
    let providersCalls = 0;
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        providersCalls += 1;
        const codes =
          providersCalls === 1 ? ["SERVER", "TRANSPORT"] : ["SERVER", "TRANSPORT", "PI_AI_ERROR"];
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              {
                provider: "opendesign",
                mode: "normal",
                maxRetries: 12,
                hasQuota: false,
                retryableCodes: codes,
              },
            ],
          },
        };
      }
      if (url === POLICY_URL) {
        return { ok: true, body: { ok: true, provider: "opendesign", preset: "custom" } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    const codesInput = container.querySelector<HTMLInputElement>(CODES_INPUT_OPENDESIGN_SELECTOR);
    assert.ok(codesInput);
    assert.equal(codesInput.value, "SERVER, TRANSPORT", "初始值镜像现行码表");
    await act(async () => {
      // 草稿多写一个重复项：host 写盘会去重，重读值与草稿由此不同。
      reactProps<{ onChange: (event: { target: { value: string } }) => void }>(codesInput).onChange(
        {
          target: { value: "SERVER, TRANSPORT, PI_AI_ERROR, SERVER" },
        },
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(CODES_SAVE_SELECTOR)!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("码表已保存"), "成功提示");
    assert.ok(providersCalls >= 2, "保存成功后重读了 providers");
    const codesInputAfter = container.querySelector<HTMLInputElement>(
      CODES_INPUT_OPENDESIGN_SELECTOR,
    );
    assert.equal(
      codesInputAfter!.value,
      "SERVER, TRANSPORT, PI_AI_ERROR",
      "草稿以 host 落盘值（去重）为准",
    );
  });

  it("编辑器按 provider 重挂：A 的失败提示不串到 B", async () => {
    const { container } = await mountSettingsCard({ enabled: true }, {}, undefined, (url) => {
      if (url === PROVIDERS_URL) {
        return {
          ok: true,
          body: {
            ok: true,
            providers: [
              {
                provider: "alpha",
                mode: "normal",
                maxRetries: 5,
                hasQuota: false,
                retryableCodes: ["PI_AI_ERROR"],
              },
              {
                provider: "beta",
                mode: "normal",
                maxRetries: 5,
                hasQuota: false,
                retryableCodes: ["QUOTA"],
              },
            ],
          },
        };
      }
      if (url === POLICY_URL) {
        return { ok: false, body: { ok: false, error: "boom-from-alpha" } };
      }
      return { ok: true, body: { ok: true, sessions: {} } };
    });
    await act(async () => {
      buttonContaining(container, "码表")!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-field="retry-codes-save-alpha"]')!.click();
    });
    await act(async () => {
      await flush();
    });
    assert.ok(container.textContent.includes("alpha→custom: boom-from-alpha"), "失败提示可见");
    const rowCodesButtons = allButtons(container).filter(
      (btn) => btn.textContent.trim() === "码表",
    );
    assert.equal(rowCodesButtons.length, 2, "两行各一个码表入口（保存钮文案不同）");
    await act(async () => {
      rowCodesButtons[1]!.click();
    });
    assert.ok(
      container.querySelector<HTMLButtonElement>('[data-field="retry-codes-save-beta"]'),
      "编辑器已切到 beta",
    );
    assert.equal(
      container.textContent.includes("alpha→custom"),
      false,
      "A 的失败提示随实例卸载，不显示在 B 下",
    );
    const betaInput = container.querySelector<HTMLInputElement>('[data-field="retry-codes-beta"]');
    assert.equal(betaInput!.value, "QUOTA", "B 的草稿来自 B 的现行码表");
  });
});

describe("写通道自身的抛错面（save 的 catch）", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  it("set 以非 Error reject → 原值进文案（不显示 undefined）", async () => {
    const bareWrite = makeGate();
    const { container } = await mountSettingsCard(
      { enabled: true, resumeDelayMs: 10_000 },
      {},
      (): Promise<unknown> => bareWrite.promise,
    );
    await act(async () => {
      reactProps<{ onChange: (ev: { target: { value: string } }) => void }>(
        container.querySelector<HTMLInputElement>(RESUME_DELAY_INPUT_SELECTOR)!,
      ).onChange({ target: { value: "15" } });
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(SAVE_BUTTON_SELECTOR)!.click();
    });
    bareWrite.reject("bare-write-fail");
    await act(async () => {
      await flush();
    });
    assert.ok(
      container.textContent.includes("保存失败：bare-write-fail"),
      "非 Error 抛错同样要可见",
    );
  });
});

// ── i18n：dock 与卡片文案取自官方 locale 字典（切语言 = 换 translator）──────
describe("卡片双语（@deepseek-ai/dsh-client-locale 契约）", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  /** 一条瞬时失败待办：横幅 + 取消按钮 + 开关行，覆盖 dock 三类文案。 */
  const pendingBody: RescueStateBody = {
    ok: true,
    sessions: {
      s1: {
        count: 1,
        lastFireAt: 0,
        pending: { turn: 2, kind: "resume", fireAt: 0, remainingMs: 5000 },
        disabled: false,
      },
    },
  };

  it("apply 向官方 locale 一次性注册本包两语字典（内容即 UI_MESSAGES）", () => {
    const ctx = applyWithCtx();
    assert.deepEqual(
      ctx.locales.map((row) => row.ns),
      ["session-rescue"],
      "字典按本包命名空间注册进官方 locale，且只注册一次（官方类型化重载两语一次交齐）",
    );
    // 命名空间字面量必须就是 cordis.patch.yml 的裸 `- id:`：`LocaleNamespaceMap` 的 merge
    // 键位是字面量（见 src/ui-messages.ts），抄错一处 = bind 落回未类型化重载、运行时查不到字典。
    assert.equal(ctx.locales[0]?.ns, patchEntryId(), "locale 命名空间 = profile 条目 id");
    assert.equal(ctx.locales[0].dicts.zh.cardSummary, UI_MESSAGES.zh.cardSummary);
    assert.equal(ctx.locales[0].dicts.en.cardSummary, UI_MESSAGES.en.cardSummary);
  });

  it("apply 取配置表单用的是本条目的 profile id（= 当前宿主的 settings 命名空间）", () => {
    // 当前宿主没有 register 声明 ns 这一步：命名空间 = profile 条目 id（installed
    // dsh-settings/lib/index.js 的 `ns: entry.options.id`），而 client 侧
    // `configForms.get(entryId)`（installed config-form.d.ts）按同一个 id 取表单。
    // 取错 id 的形状是「卡片能打开、保存却写进别的条目」，两侧各写各的常量就会漂移，
    // 故这里把 client 取的 id 钉在 cordis.patch.yml 上（host.test.ts 用同一个 helper
    // 钉 host 侧），且只取一次。
    const ctx = applyWithCtx();
    assert.deepEqual(ctx.formEntryIds, [patchEntryId()]);
  });

  it("en 装配渲染整张设置卡：字段与按钮是英文，且不残留中文", async () => {
    // 走真实注入：t 由 apply 的 ctx.locale.bind 产出、经 slot payload 下发到卡片 props。
    const ctx = applyWithCtx(tEn);
    reflectingScope(ctx, { enabled: true, providerExcludes: [] }, true);
    const container = await mountInjectedSettingsCard(ctx);
    const text = container.textContent;
    assert.match(text, /Enable auto-resume/u, "英文开关 label");
    assert.match(text, /Resume delay/u, "英文数值行 label");
    assert.match(text, /Save/u, "英文保存按钮");
    assert.doesNotMatch(text, /[一-鿿]/u, "整卡不该混进中文");
  });

  it("zh 装配渲染同一张设置卡：中文 label 在位（两语走同一渲染路径）", async () => {
    const ctx = applyWithCtx();
    reflectingScope(ctx, { enabled: true, providerExcludes: [] }, true);
    const container = await mountInjectedSettingsCard(ctx);
    assert.match(container.textContent, /启用自动续跑/u);
  });

  it("en 字典渲染 dock：横幅倒计时与按钮都是英文，不残留中文", async () => {
    const { container } = await mountDock(withNode, pendingBody, { t: tEn });
    const text = container.textContent;
    assert.match(text, /auto-resume in 5s/u, "英文倒计时横幅");
    assert.match(text, /Auto-rescue \(this session\)/u, "英文开关行标题");
    assert.ok(buttonByText(container, "Cancel") !== null, "英文取消按钮");
    assert.doesNotMatch(text, /[一-鿿]/u, "整条 dock 不该混进中文");
  });

  it("zh 字典渲染同一条 dock 横幅：中文在位（同一渲染路径换语言）", async () => {
    const { container } = await mountDock({}, pendingBody, { t: tZh });
    assert.match(container.textContent, /5s 后自动续跑/u);
  });

  it("两语模板的 {占位符} 集合一致（翻译不会漏掉插值）", () => {
    for (const key of Object.keys(UI_MESSAGES.zh) as (keyof UiMessages)[]) {
      assert.deepEqual(
        placeholders(UI_MESSAGES.en[key]),
        placeholders(UI_MESSAGES.zh[key]),
        `${key} 占位符不一致`,
      );
    }
  });
});

/** 侧栏小节用例的 SessionStatus 夹具：只写本包关心的四位，其余按官方必选补齐。 */
function panelStatusOf(over: Partial<SessionStatus> = {}): SessionStatus {
  return {
    running: false,
    pendingInteraction: undefined,
    completionUnread: false,
    completionFailed: false,
    ...over,
  };
}

describe("会话侧栏小节：SessionStatus 避让", () => {
  beforeEach(resetDomEnv);

  afterEach(teardownDomEnv);

  // type-escape: 夹具只实现被卡片读到的 state 一位，与 RescueReader 的完整契约不同形；不逃逸就得为每个用例补齐其余方法。
  const panelReader = {
    state: async () => ({
      ok: true,
      sessions: { s1: { count: 2, lastFireAt: 0, pending: null, disabled: false } },
    }),
  } as unknown as RescueReader;

  async function renderPanel(
    status: SessionStatus,
    reader: RescueReader | undefined = panelReader,
  ): Promise<void> {
    // type-escape: brandString 的 T 只出现在返回位与并集成员里，传普通字符串推不出 SessionId（会退到约束 Branded<string>），运行期是同一串故就地收窄。
    const snapshot = new Map([[brandString("s1") as unknown as SessionId, status]]);
    const useSessionStatus: UseSessionStatus = (selector) => selector(snapshot);
    await mount(
      React.createElement(RescuePanelSection, {
        t: tZh,
        // type-escape: SessionStatus 一侧要求 SessionId 品牌，而 brandString 无显式实参只能退回 Branded<string>；运行期同一个字符串，故就此收窄。
        sessionId: brandString("s1") as unknown as SessionId,
        reader,
        useSessionStatus,
      }),
    );
  }

  it("普通会话渲染已续跑计数与开关态", async () => {
    await renderPanel(panelStatusOf());
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(mountHost.textContent, /已续跑/u);
    assert.match(mountHost.textContent, /已启用/u);
  });

  it("读取器返回非对象 → 空树", async () => {
    // type-escape: 要伪造 state 返回数组这种契约外形状，以触达卡片对非对象返回的否定分支；合法的 RescueReader 永远给不出这个值。
    const rawArray = { state: async () => [] } as unknown as RescueReader;
    await renderPanel(panelStatusOf(), rawArray);
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(mountHost.textContent, "");
  });

  it("pending 与 disabled 都走非默认分支", async () => {
    // type-escape: 夹具只写 state 一位并给出 pending 与 disabled 两个非默认值，与 RescueReader 完整契约不同形；不逃逸就得补齐全部方法。
    const pendingReader = {
      state: async () => ({
        ok: true,
        sessions: {
          s1: {
            count: 1,
            lastFireAt: 0,
            pending: { turn: 1, kind: "rate_limit", fireAt: 0, remainingMs: 2500 },
            disabled: true,
          },
        },
      }),
    } as unknown as RescueReader;
    await renderPanel(panelStatusOf(), pendingReader);
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(mountHost.textContent, /3s/u);
    assert.match(mountHost.textContent, /已关闭/u);
  });

  it("读取器缺席 → 空树（effect 首跳直接收）", async () => {
    const snapshot = new Map<SessionId, SessionStatus>();
    const useSessionStatus: UseSessionStatus = (selector) => selector(snapshot);
    await mount(
      React.createElement(RescuePanelSection, {
        t: tZh,
        // type-escape: sessionId 位要求 SessionId 品牌，而 brandString 推不出该实参（会退回 Branded<string>）；运行期是同一字符串，故就地收窄。
        sessionId: brandString("s1") as unknown as SessionId,
        reader: undefined,
        useSessionStatus,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(mountHost.textContent, "");
  });

  it("等待用户输入 → 整段不渲染", async () => {
    await renderPanel(
      panelStatusOf({
        pendingInteraction: {
          key: "ask-1",
          kind: "ask",
          // type-escape: pendingInteraction.sessionId 同样要 SessionId 品牌；brandString 无显式实参推不出它，运行期同一串，故就地收窄。
          sessionId: brandString("s1") as unknown as SessionId,
        },
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(mountHost.textContent.includes("已续跑"), false);
  });

  it("最近一次完成失败 → 整段不渲染", async () => {
    await renderPanel(panelStatusOf({ completionFailed: true }));
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(mountHost.textContent.includes("已续跑"), false);
  });
});
