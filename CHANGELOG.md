# Changelog

本文件遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的格式，版本号遵循
[语义化版本](https://semver.org/lang/zh-CN/)。这里的偏离是刻意的：版本标题不写发布日期，
各版发布时间以 npm registry 为准（`npm view <包名> time` 取得到）。

## 0.1.22

### 退役

本包已并入 [`@jayyuen66/dsh-sentinel`](https://www.npmjs.com/package/@jayyuen66/dsh-sentinel)，成为它的救援段。
新装请直接装 sentinel；已装本包的机器按 README 横幅里那三步换过去。

### rc.3 宿主适配

本版同时跟随 dsh `0.3.0-rc.3` 宿主线，并把 shared 下限经根 catalog 抬到 `^0.3.6`。

### Changed

- **宿主契约整组抬到 0.3.0-rc.3。** `engines.dsh` 与各 `@deepseek-ai/dsh-*` peer 窗口改为 `^0.3.0-rc.3`，开发钉版同步 `0.3.0-rc.3`；cordis / schemastery 随宿主族到 `4.2.1` / `3.20.1`，`fast-check` 到 `5.0.0`。两份 README 的徽章、宿主窗口与 shared 下限改为 `^0.3.6`。
- **会话事件改读 `observation.data.readEvents()`。** `SessionEventsLike` 去掉 `snapshotEvents`；`readEvents` 改为 `await observation.data.readEvents()`，在 `finally` 中释放 observation，并按数组与 record 过滤事件。
- **投影读口只接受 handle。** `lib/projection-reader.ts` 删除旧 disposer 与注册表级 `stateOf(session, key)` 兼容，改用 shared 的 `isProjectionHandle`；`stateOf(session)` 读回合事实，`dispose()` 释放，注册失败仍按原 fail-fast 抛出。
- **开发依赖补 `@deepseek-ai/dsh-working-directory-context`。** 供 `dsh-agent-loop-testkit` 使用；`pnpm-workspace.yaml` 的 override 与锁文件同步。
- **CI tarball 探针改用 `probe-install.mjs`。** 新增由伞根投影的 `probe-install.mjs`；CI 在一次性目录写 `.probe-install-ok` 后以 `npm ci` 按锁文件 integrity 安装 tarball，`tsconfig.build-scripts.json` 收入该文件。
- **配置接上 shared。** `oxfmt.config.ts` 改用 shared 的 `definePackageOxfmtConfig()`；两份 README 顶部加并入 sentinel 横幅，中英文 locale 描述补一句「已并入 @jayyuen66/dsh-sentinel 的救援段」。

#### Tests

- 投影读口、宿主契约、集成与属性测试同步到 `data.readEvents()` 与 handle-only 协议，属性测试适配 `fast-check` 5.0.0。

## 0.1.21

### alpha.4 宿主适配

本版跟随 dsh `0.2.3-alpha.4` 宿主线，并让官方自动续跑器优先收口。

### Added

- **门禁入口与三枚脚本。** `scripts/gates.mjs` 调 `gatesCli()`；`package.json` 增 `check:gates`（`node scripts/gates.mjs run --all`）、`check:close`（`run --close`，另跑 tests 与 lockfile）与 `check:report`（`run --report`，只报不阻塞）。`check` 链改成两段式：`check:pre`（`run --pre`，16 道只要源码的门）排在 `build` 之前；`check:post`（`run --post`，coverage 与 assembly-smoke）排在既有的四条分档测试之后——覆盖率门读的是 `test` 写出的 `coverage/coverage-summary.json`，排在它之前会把「产物旧于源码」判成红。`check:gates`（`run --all`）保留为一次跑全 18 道门的入口。
- **检查器表。** `typecheckChecks` 逐条 `presetTsc`，覆盖四个程序（`tsconfig.json` / `tsconfig.host.json` / `tsconfig.client.json` / `tsconfig.build-scripts.json`）；`lintChecks` 为 `presetOxlint()` + `presetMarkdownlint(markdownlintConfigPath())` + `presetSvglint()`；`formatChecks` 为 `presetOxfmt()`。`unchecked` 白名单逐条写 `checkedBy` 与 `reason`：`.gitattributes` / `.gitignore` / `.npmrc` / `LICENSE` / `pnpm-lock.yaml`。
- **`.gates/baseline.json` 入库，装配证据改为运行时生成。** 前者是 13 道门的棘轮基线（`lint` 不落条目，四道报告门只报不阻塞；本仓逐门为 0）。装配冒烟的证据（真实宿主启动、探针 HTTP 200 且 JSON `ok` 为真、子进程存活）现在由 `node scripts/gates.mjs record --live` 现场取证写进 `.gates/assembly.json`，该路径已进 `.gitignore`、不再入库——证据证明的是「这台机器上的这一次」，提交进来只会让别人继承一份与自己产物无关的读数。CI 不跑这一段：它跑的是 `check:ci`（`check` 去掉末尾 `check:post`），装配证据由本机 `record --live` 现取现写。
- **`devDependencies` 增 `markdownlint-cli2` 与 `svglint`**（走根 catalog）。

### Changed

- **发布 workflow 与 CI 同口径。** `publish.yml` 的验证步从完整 `check` 改为 `check:ci` + `node scripts/gates.mjs run --only coverage`：干净检出没有 `.gates/assembly.json`，完整 `check` 会在 assembly-smoke 判「无证据」而挡住发布；覆盖率仍由 coverage 门在打包前把关。
- **Node.js 下限统一为 `>=24.22.3`。** `engines.node` 从 `^24.22.3 || >=26.13.1` 改为 `>=24.22.3`，两份 README 与生成物口径同步；宿主自身仍按自己的 `engines.node` 决定能否启动。
- **Markdown 与 SVG 进 lint 面。** `markdownlint-cli2` 与 `svglint` 从此与 oxlint 并列在 `lint` 门里；本仓两份 README、CHANGELOG 与 `THIRD_PARTY_NOTICES.md` 在改动前已是零命中，这一项是**保持**而不是清存量。
- **类型逃逸逐处写理由。** 37 处 `as unknown as` 在同一行注释里补 `type-escape: <理由>`；`type-escapes` 门四类各自计数、各自只降不升，缺理由即红。
- **静默吞异常的豁免显式化。** 17 处 catch 补 `gates-allow: <理由>`，写明为什么这里不处置异常（状态恢复路径上「读不到就按没有」这类分支）；被免掉的命中仍进 `facts`，不再无声放过。
- **`session-auto-resume` 进入外部回合驱动让路集合。** `handleTurnEnd` 与 `handleAgentStatus` 共用 `EXTERNAL_TURN_DRIVERS` 映射：schedule 仍报 `schedule-driven`，auto-resume 报 `auto-resume-driven`；max-tokens 分支与日志骨架同步，避免两个续跑器同时收口。
- `CompletedTurnOptions.scheduleDrivenTurn` 改为 `externalDriver`；`reviewOf` 支持传入已读状态，opener 只投影一次。两份 README 的让路条款补 `session-auto-resume`。
- `engines.dsh`、peer 与开发钉版统一到 `0.2.3-alpha.4`；cordis / schemastery 随宿主族到 `4.2.0-alpha.3` / `3.20.0-alpha.3`。`host.js` 重建。

#### Tests

- 新增 completed 与 max-tokens 两条 auto-resume 让路用例；`test/log-templates` 的扫描骨架收敛为通用 `⟨slot⟩-driven`。`typecheck` 与全量 vitest 通过。

本轮接入统一的仓库门禁体系。新增 `scripts/gates.mjs` 作为仓内唯一入口，类型检查、lint、格式、依赖环、密钥、静默跳过、静默吞异常、覆盖率、运行期 DDL、相对引用越界、I/O 容错、类型逃逸与装配冒烟统一交给 `@jayyuen66/dsh-plugin-shared/tool/gates` 的引擎，本仓只声明检查器表与白名单。

### Docs

- **README 精简。** 删除与设置卡重复的字段清单、内部装配细节与重复的 shared 下限段落；目录（TOC）退役，章节按「它做什么 → 安装 → 验证 → 不提供什么 → 用法/边界 → 设置 → 数据与隐私 → 已知边界 → 开发」收敛。
- **设置段去重。** 删除默认闸门枚举，范围与默认值交给卡片；安装段的 peer/产物叙述合成两条。

## 0.1.20

shared 经 catalog 抬到 `^0.3.3`（两份 README 与第三方声明同步）；开发工具链 catalog 与 CI 同步到当期现量（oxfmt 0.81.0 / oxlint 1.96.0 / vite 8.4.1，pnpm 12.25.1）。

- **`commitTouched` 显式 `undefined` 的草稿位改写成 `unset`，并把未触碰面收窄成 `Partial`。** shared 的 `CardDraft.clearField` 写的是显式 `undefined`（unset 语义），照抄成 `{ op: "set", path: [field], value: undefined }` 会被宿主 schema 判非法、整批写入被拒；现在这一支产出官方 `SettingsPathOpView` 的 `{ op: "unset", path: [field] }`。参数类型从 `Record<string, SettingsPathValue>` 收成 `Partial<Record<...>>`，与 `diffTouched` 的入参形状一致；本卡 UI 目前不产生空草稿位（NumberField 遇到 `undefined` 直接 return），该分支用 `/* v8 ignore next 3 */` 标明不可达并保留承接能力。
- **保存成功后清空越界集改为带守卫。** 设置卡在写请求在途期间仍可编辑，`useInvalidFields().clear({ guard: invalidAtSubmit })` 按引用判「期间有没有人上报过」：有人报过就整次作废（集合与 `resetToken` 都不动），用户新敲的越界草稿与保存门禁一起保住；没人动过才照旧清空并把数字框重置回已提交值。
- **样式令牌与重试表列宽。** 卡片与 dock 的自有样式改用 shared 的 `--dsu-line` / `--dsu-hover` / `--dsu-surface`，与 shared 卡片同源；重试表给 provider / preset / state / codes 四列定宽，「暂存改动」吃剩余宽度，`stickyFirst` 不再把整表宽度压到最后一列（此前中段两列被挤成每行一个字、表头竖排）。

## 0.1.19

shared 经 catalog 抬到 `^0.3.1`：运行期入口收敛为 `./tool` / `./client`，本仓导入全部迁移，host 构建经 `toolImportTransform` 拆分 `/tool`；client 仍按 `dsh.client.external` 外置 `/client`。设置卡的草稿与越界字段状态改由 shared 的 `useCardDraft` 统一提供，`src/card-invalid.ts` 只保留保存条的摆放，原先对 `useInvalidFields` 的直接再导出删除；Remote 读取器接入 `parseOrThrow` / `remoteMounterOf`。devDependencies 补 `dsh-fs-patch`、`dsh-output-retention` 与 `@rolldown/plugin-transform-imports`（peer 同步）。恢复策略、重发/续写行为与设置项不变；另按 alpha.3 对齐官方默认码表（补 `INVALID_TOOL_ARGUMENTS`），并让 provider 重试档位读写覆盖 provider row 的根 `retryPolicy`。

发布面不再随包发 `types/` 声明：`exports["."]` 回到纯运行期映射，`files` 与 `prepare` 去掉声明链，`build-types.mjs`、`tsconfig.types.json` 与声明相关用例一并退役；新增 `tsconfig.host.json` 接管宿主侧的“无 DOM”检查。插件是终端产物，宿主按包名载入 `host.js` / `client.js`，没有 TypeScript 消费方。

- 客户端的样式注入迁到 `meta.stylesheets`，客户端不再自行追加 `<style>` 节点。

## 0.1.18

宿主基线切到 `dsh 0.2.3-alpha.2`（Node `^24.22.3 || >=26.13.1`），shared 经 catalog 抬到 `^0.2.13`。`llm-deepseek-api-key` 在 alpha.2 新增 `DeepSeekAuth` 注入后，集成与 E2E 台架（agent-loop / abort-semantics / goal-round / rescue-loop）统一补挂官方 `DeepSeekAuth`；devDependencies 补 `@deepseek-ai/dsh-deepseek-auth` 与 `@deepseek-ai/dsh-client-ui-session-status`。设置卡随 shared v3 视觉层更新，并新增 `RescuePanelSection` 会话面板段：避让官方 SessionStatus、保留 `latestActions`，客户端工厂/隐藏/空树/分支用例与双语文案同步。

## 0.1.17

宿主基线抬到 `0.2.2-rc.5`；会话事件的判别键钉进官方联合，Typert 远端方法的程序化标记收编 shared。

### Changed

- **宿主依赖线抬到 `0.2.2-rc.5`**：devDependencies 全族精确钉 rc.5，`engines.dsh` 与 dsh 家族 peer 同一条窗口；shared 经 catalog 抬到 `^0.2.12`——收编的 `./lib/session-projection` 子路径随 shared 0.2.12 发布，`pnpm-lock.yaml` 经 `pnpm install --lockfile-only` 重解到 registry 现量。两份 README 的支持窗口徽章同步。
- **事件判别键官方化**：`lib/event-fields.ts` 的五个事件键常量逐枚 `satisfies` 进官方 `SessionEvent` 键联合（`todo/write` 由官方 `dsh-tool-todo` 自带的增补供给）；`lib/turn-facts.ts` 的折叠表改 `switch (event.type)`，case 键获得编译期校验（判别键守卫保留，跨版本日志里的畸形条目仍按无关事件跳过）；`host.ts` 的 `readEvents` 与 sessionQuery 观察面绑定官方 `readonly SessionEvent[]`。字段读取保持防御式 `unknown`（日志条目跨版本缺字段是真事），运行时行为不变。
- **markRemote 收编**：`host.ts` 内联的装饰器程序化调用删除，改用 shared `./lib/remote-marker`——与 dir-prep / ocr-review 的副本剥注释后 md5 一致，五个仓的形状解释只剩 shared 一份。
- **投影挂载判别件收编 shared**：`lib/projection-reader.ts` 的三段判别（与 danger-guard 的副本 md5 一致）改从 `./lib/session-projection` 取用；fail-fast 策略留本地。

## 0.1.16

`cordis.patch.yml` 显式插入固定 id `dsh-plugin-shared` 的 shared 供应行——多消费者共用同一个 id 时宿主把开关标成「无法唯一定位」并禁用，单插件 profile 里不再有能被误关的供应组件，误关导致的 `missed the module table`（dsh-ocr-review 仓 issue #2）路径被堵死；`package.json` 新增 `dsh.client.external` 声明该行，`client.js` 的外置清单从 react 家族 + zod 扩到 shared 的 `./client`。client 产物开启压缩并按新 shared 重建：134,348 B → 53,106 B，体积预算由 136 KB 重定为 67 KB；外部化断言改由冒烟夹具的 stub require 判定，`test/profile-bundle.ts` 随之适配压缩产物的声明形态。`@jayyuen66/dsh-plugin-shared` 抬到 `^0.2.10`：设置卡吸底保存条的旧固定 id 样式冲突与底色随 shared 修复。双语 README 与 DETAIL 增加 Feedback 入口，「随包发布」一条改述压缩后的产物形态。续跑与重问行为不变。

## 0.1.15

market 热挂与 bundle 层双路径装载时第二份 `apply` 整份让路（此前第二遍会撞「同名已注册」把 fiber 打成 failed）；设置卡接「有字段越界就不许保存」那道门禁；卡片样式改用 shared 的共享 `<style>`；shared 抬到 `^0.2.9`，输入框不再撑出容器、小节内补上纵向间距；宿主 peer 窗口抬到 `^0.2.2-rc.2`。续跑与重问行为不变。

### Added

- **单实例锁**：`apply` 最前面用 shared 的 `claimInstance` 抢 `INSTANCE_LOCK_KEY = "@jayyuen66/dsh-session-rescue/instance"`，抢不到就 `console.warn` 一行「本次装配让路，续跑与设置卡由在册的那一份提供」并直接返回。本包的注册面（调度器、事件监听、Typert Remote 服务）在第二遍会撞名抛错，把 fiber 打成 failed —— 那正是这条锁要挡掉的形态。
- **`src/card-invalid.ts`**：设置卡的越界状态机与保存条各占一半。状态机本体（`useInvalidFields`）来自 shared，本文件只再做一层 `export`；**保存条是本仓自己的**——撤销按钮的文案键是 `discard` 而不是别处的 `revert`。抽成独立文件的直接原因是 `src/client-entry.ts` 已经贴着 `eslint/max-lines`（2000）的上限。
- **回归测试**：`test/host.test.ts` 新增「同一作用域第二次装配让路：不建调度器、不挂事件监听、不重复注册」，判据含「让路那一份不该抛」与 `warn` 恰好一次、文案匹配 `/本次装配让路/u`；`test/client-ui.test.ts` 新增「越界草稿 + 其他改动 → 保存被拦、撤销仍可点；撤销后非法草稿清回已提交值」，盯住 `blocked` 与 `dirty` 分开算这条（撤销不跟着灰）。

### Changed

- **卡片样式改用 shared 的 `ensureCardUiCss()`**：不再把 `CARD_UI_CSS` 整段拼进本仓的 `<style>`，改为固定 id `dsh-card-ui-css` 的幂等注入 + 引用计数。
- **`test/dist-size.test.ts` 的 `CLIENT_BUDGET_BYTES` 从 130,000 调到 136,000**，注释写明两条：① 本轮接越界门禁（`src/card-invalid.ts` + 两张数字行各补两位 + 一句文案），实测 134,348 B；② **既有漂移也记一笔**——按已装的 shared 0.2.9 把 `src/client-entry.ts` 换回 HEAD 那份重建得 130,547 B，旧常量 130,000 在换 shared 之后就已经压不住（那 547 B 不是本轮带来的）。
- **运行时依赖 shared 抬到 `^0.2.9`**；**宿主 peer 窗口 `^0.2.2-rc.1` → `^0.2.2-rc.2`**（三枚 `@deepseek-ai/dsh*` peer 与 `engines.dsh` 一起抬；`devDependencies` 的整组钉版自 0.1.13 起已是 rc.2），两份 README 的徽章跟着改。

### Fixed

- **越界数字草稿会被静默丢掉**：`NumberField` 对越界草稿**不调 `onChange`**，于是它根本不进 `touched`。两张数字行现在都接 `onInvalidChange` 上报，卡片据此灰掉保存并在保存条上点名「有字段超出范围，先修正或撤销后再保存。」；`resetToken` 在保存/撤销后把框里的非法草稿清回已提交值。**本仓的 `dirty` 刻意不含越界**——否则只改了一格的用户连撤销都点不动。
- **越界时连撤销都点不动**：上一版两个按钮会一起灰掉。现在 `SaveBar` 分开算：保存被 `blocked` 拦下，撤销保持可点。
- **输入控件撑出容器**（shared 侧）：`.dsu-form` 整棵子树统一 `border-box`，否则 `.dsu-input` 的 `width:100%` 会连同左右 padding 一起撑出容器 26px。
- **小节内相邻元素间距为 0**（shared 侧）：`.dsu-form .dsu-section>*+*` 给 10px，`.dsu-sectionHint` 4px，`.dsu-field` 之间仍 0。

## 0.1.14

设置卡的下拉候选与说明浮层不再漂到浏览器最左边；shared 抬到 `^0.2.8`（含运行时几何自检），CI 的 action 钉版升到最新。续跑与重问行为不变。

### Fixed

- **下拉候选与说明浮层被钉在视口左边缘**：`.dsu-menu` 与 `.dsu-tip` 的 `position-area: block-end span-inline-start` 选中的是「行内起始列 + 中间列」，而 `position: fixed` 下该区域的起始边是**视口左边缘**、不是触发器左边缘，再叠一条 `justify-self: start`，浮层就落在 `x=0`。改为 `block-end span-inline-end`——真实 Chromium（patchright headless，156.0.8078.4）实测：1440px 视口、触发器左边缘 860px，改前浮层左边缘 0，改后 860；触发器贴到右侧时 `flip-inline` 会改成右边缘对齐，贴到视口底部时 `flip-block` 翻到上方。
- **锚定没兑现时改回 JS 矩形定位**：`select.ts` 与 `field.ts` 的 `place()` 此前只要 `CSS.supports("position-area: block-end")` 为真就直接 `return`，方向性错误没有任何兜底。现在锚定后先量一次浮层矩形，用 shared 0.2.8 的 `anchorPlacementOff` 判它是否真贴在触发器上（行内起始边或结束边任一在 2px 容差内贴住，且块向落在触发器下方或上方），不通过才把 `position-area` 显式置 `none` 再写 `left` / `top`。顺序是承重的：实测同时留着 `position-area` 只写坐标时块向仍由锚定决定（浮层 `y` 落在 314 而不是 160），必须先关。回退是单向的——同一个浮层一旦走过 JS 路径，后续 `resize` 不再尝试锚定，避免两个定位源来回抢。
- **回归测试**：`test/card-ui.test.ts` 新增 `anchorPlacementOff` 的四种对齐形态（左边缘对齐、`flip-inline` 右对齐、`flip-block` 翻上方、两轴都不沾）与容差边界，以及三条锚定用例（浮层真贴住时不写 JS 坐标、被钉到视口左侧时改写坐标并关掉 `position-area`、回退过的浮层不再重试锚定）。

### Changed

- **运行时依赖 shared 抬到 `^0.2.8`**：`pnpm-workspace.yaml` 的 catalog 由根 `sync` 投影，`pnpm-lock.yaml` 随 `sync:lock` 重解；`client.js` 按新 shared 重建，内联的 `CARD_UI_CSS` 逐字节等于已装 shared 导出的那一份。0.2.8 新增的 `anchorPlacementOff` / `ANCHOR_PLACEMENT_TOLERANCE` 只被卡片内部使用，本包对外工具与 Remote 方法名单不变。
- **CI 的 action 钉版升到最新**：`github/codeql-action` 的 `init` / `analyze` / `upload-sarif` 由 `v4.39.2` 升到 `v4.39.3`（`33d7b85da1a04171e211befe2c739303b9a4c066`）。钉版仍是 40 位 commit SHA + 版本注释，由根 `scripts/upgrade-actions.mjs` 现量比对上游 tag 后改写，`--check` 可复跑。

## 0.1.13

失败分类码表补全、enhanced 重试预设保留用户调参、请求级重试与宿主策略协调；宿主开发基线抬到 `0.2.2-rc.2`，支持窗口收到 `^0.2.2-rc.1`。

### Changed

- **失败码表补全**：`failure-classify` 的回合级瞬时码补上 `STREAM_CLOSED` / `MALFORMED_RESPONSE`（宿主 `LLM_FAILURE_CODES` 标 `retryChoice` 的非 QUOTA 码此前漏了这两枚），不再落「未分类=永久」而永不自动续跑。
- **enhanced 预设保留用户调参**：`enhanced` 重试预设只合并码表，`mode/maxRetries/backoff` 沿用用户在宿主 `RetryPolicyEditor` 设的值（不再强设 12 次 / 8s→60s）；卡片档位识别随之改为按码表（normal+QUOTA）而非 `maxRetries>=12`。`always/off/default` 本职不变。
- **请求级重试协调**：宿主显式配置的重试码表覆盖该失败码时，请求级重试归宿主（含耗尽终态），本阶梯不再叠加等待；按**码覆盖**而非策略存在性划线（默认策略恒在，按存在性会让阶梯永远不可达）。码表外的码（如默认不含的 QUOTA）仍由本阶梯填补。
- **宿主开发基线抬到 `0.2.2-rc.2`**：`devDependencies` 整组 `@deepseek-ai/dsh-*` 抬到 `0.2.2-rc.2`，并补上 rc.2 新增的 `@deepseek-ai/dsh-error`（`dsh-llm` 的精确 peer，`autoInstallPeers: false` 下须显式声明）。
- **支持窗口收到 `^0.2.2-rc.1`**：`engines.dsh` 与 `@deepseek-ai/dsh*` peer 由 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 改为 `^0.2.2-rc.1`（单条 0.2.2 线）；`@deepseek-ai/schemastery` peer 由 `^3.18.5 || ^3.18.6-alpha.1` 收到 `^3.19.0`。devDependencies 仍精确钉版。

## 0.1.12

修复「停止并重问」在宿主真实取消语义下的发送问题：重问不再停在排队区，取消后的失败也不再静默丢草稿。

### Fixed

- **停止重问改为先 cancel 再入队**（`src/client-entry.ts` + `lib/reask-action.ts`）：宿主驱动只重放 cancel 之后到达的唤醒（`wakeRequested`），旧顺序把重问留在 `inbox.next-turn`，模型停止后不会自己发出，只会等下一次唤醒。
- **cancel 被拒时仍入队并给半成功提示**：cancel 返回失败或请求本身抛错时，重问照样入队（当前回合还在跑，只能 `queue`），dock 以中性提示说明「停止本轮未生效」并收起草稿；只有在重问也失败时才保留草稿与红色错误。
- **宿主侧严格插队（新 Remote 方法 `reask`）**：宿主拿到 agent 后 `cancel(keepInbox)`，用 `agent.inbox.prepend('next-turn')` 把重问放到队首，再以一条只负责唤醒的空消息触发 driver 并立即移除。客户端优先走这条；宿主 Remote 缺席时回退客户端路径。
- **客户端回退：收敛等待与 steer**：cancel 成功后等会话快照 `running=false`（上限 2 秒），确认 idle 时用 `steer` 让重问先于已有排队回合被 claim；超时未收敛回退 `queue`，由宿主的 abort 收尾唤醒它。
- **停止重问的 requestId 幂等**：客户端在结果不明的失败重试里复用同一身份；宿主 `reask` 按 `(sessionId, requestId)` 去重（最近 200 会话 × 8 条），客户端回退路径经 `beginSubmission` 生成身份。文本改动或宿主明确拒绝才换新身份。
- **回归测试**：客户端钉住 host 路径优先级、requestId 复用、取消失败的半成功与 fallback；宿主单测钉住 prepend → 唤醒 → 移除、去重台账；集成层用真 AgentLoop 钉住「先入队再 cancel 会停在 inbox、cancel 后再入队才会被唤醒、idle 后 steer 会排在已有排队回合之前」。
- **沙箱实测修复：Remote 读取器只创建一次**（`src/client-entry.ts`）：`apply` 原先给 `rescueState.reader` 与 dock 动作各造一个读取器，两边各自 `$mount` 同一批 descriptor，第二次被宿主以 `direct method sessionRescue/state is already mounted` 拒绝，点击确认后发不出 `reask`。现在只造一个并共用。
- **产物体积预算**：`client.js` 实测 128,019 B，预算由 124,000 B 重定为 130,000 B（新增停止重问编排与幂等台账）。

## 0.1.11

一轮围绕「重试码表不被预设误删」的修正：`enhanced` 从整表替换改为并集，设置卡新增按 provider 编辑自定义重试码；请求级/回合级判定逻辑不变。

### Changed

- **`enhanced` 预设改为增量并集**（`host.ts`）：写入前读取该 provider 现行的 `retryableCodes`，把预设码表与现行自定义码合并去重后再落盘，不再整表替换。应用 `enhanced` 不会再删掉 `PI_AI_ERROR` / `MALFORMED_RESPONSE` 这类手写码；`default` 仍保持「重置为官方默认」的语义，`always` / `off` 不变。
- **设置卡支持自定义重试码**（`src/client-entry.ts` + `src/remote.ts` + `host.ts`）：每个 provider 行新增码表输入框与「保存码表」；写入走 `retryPolicy` 的 `custom` 档，只替换 `retryableCodes`，`mode` / `maxRetries` / `backoff` 沿用现行策略（缺省回官方默认）。`retryProviders` 回传现行码表，输入框初始值与磁盘一致。
- **`custom` 校验**：客户端按逗号拆分为数组；宿主端 trim、去重并拒绝空表、空项、非字符串与未知 provider（400），CAS revision 冲突仍走 409。

### Added

- **码表编辑的回归测试**：host 覆盖 `enhanced` 并集、`custom` 保留非码字段、空表/坏码 400、`retryProviders` 回传码表；client 覆盖编辑后保存的 `preset=custom` 请求体与成功提示。

## 0.1.10

一轮围绕「手动接续入口与请求级分工」的调整：回合级动作迁到回合尾部，dock 只留会话级三件；请求级限流重试改为先问下游、下游放行才接手；新增默认关闭的插话续跑与配额耗尽提示。三类自动注入的判定语义不变。

### Changed

- **回合级动作迁到 `conversation.chat.turnTail`**（`src/client-entry.ts`）：编辑重发 / 重试 / 发送续写从输入框上方的 dock 移到最新完成回合的操作行（与一方 deliverables / plan / schedule 同栈）；dock 只保留续跑倒计时横幅 / 停止并重问 / 每会话开关。`lastCompletedUserTarget` 与 `failureOfLastTurn` 在会话运行中交回 null，动作行随整块隐藏，与迁移前「运行中不出回合级动作」一致。
- **停止重问改为先改文本再停**：按钮展开草稿（预填最后一条用户消息，Esc 收起、⌘/Ctrl+Enter 确认），失败时草稿保留、错误行就地显示；成功后才收起。
- **失败原因行不再由本包重复渲染**：宿主 transcript 的 `turn-error` / `turn-max-tokens` 节点已经渲染 code 与 message，动作行里那一份逐字重复的文本删除。
- **宿主内置重试在途时重试按钮改为整块隐藏**：此前的禁用态与 composer 此刻的「继续生成」主按钮并存没有增量信息。
- **每会话开关改用设置卡同款 switch**（`.dsu-switch`，样式随唯一的 `<style>` 与 `CARD_UI_CSS` 一起注入）；hero 空态（转录为空且不在跑）不显示开关行，第一条消息发出后立即回显。
- **请求级限流重试改为「先问下游」**（`host.ts`）：先 `await next()`，下游交回 `{ kind: "retry" }` 就原样采纳（官方 `llm-retry` 的码表过滤、`Retry-After`、抖动与持久事件全部保留）；下游放行（码表外、次数耗尽、`Retry-After` 超过策略上限、abort 或条目失效）才由本包阶梯接手。原先「宿主解析出 `retryPolicy` 就让位」的判据在真宿主上恒真，已删除。`Retry-After` 超过本包封顶（默认 30 秒）时不再委托 `next()`，请求按终态收束；`next()` 只问一次。
- **重试档位 `default` 改为显式写官方默认策略**：不再 `unset`——settings 的 user section 与行配置同文档，`unset` 会把插件接管前手写的 `retryPolicy` 一并删掉；代价是官方将来调整默认值时该 provider 不自动跟随。设置卡在覆盖非规范形状（疑似手写）的配置前先弹确认。
- **`agent/disposed` 的按会话清理集中到 `handleAgentDisposed`**：新增撤掉耗尽位，其余既有台账（请求计数、失败线路、每会话开关、投影告警去重位、待兑 pass、挂起快照）原样释放。
- **文案与产物预算**：插件列表标题改为「会话自动接续 / Session auto-continue」；`HOST_BUDGET_BYTES` 按实量重定为 144 KB。

### Added

- **插话续跑（实验，默认关）**：`unfinishedSteerMode` 打开后，回合将收尾而该回合自己写的清单仍未闭合时，经 `agent.steer` 在同一回合内续做；与补跑共用 `maxUnfinished` 配额。等用户（`ask_user_question`）、Schedule 开启的回合与 goal 轮一律让路；调度器已有待办时不叠加。设置字段由十三项增至十四项。
- **配额耗尽升级提示**：`/state` 的会话行新增 `blocked` 位（`kind` + 造次失败轮），客户端经 `shell.overlay` 弹一次提示，按「会话 → 轮次:类别」去重；正常完成回合（补跑为清单闭合）后撤位，再次耗尽会再报。
- **崩溃恢复的手动接续**：回合终态为 `interrupted`（宿主崩溃修复给孤儿回合补写的闭合标记）时，回合尾部落一个「继续中断的回合」按钮，纯手动；live 中止（`aborted`）不出现。

## 0.1.9

修复 0.1.8 引入的 web 启动隐患：卡片组件收回 `client.js` 内联，移除对 `@jayyuen66/dsh-plugin-shared/client` 的模块表外置与 `cordis.patch.yml` 里的 shared 供应行。调度、恢复与投影的判定逻辑不变。

### Fixed

- **卡片组件内联进 `client.js`，产物自足**：0.1.8 把 `@jayyuen66/dsh-plugin-shared/client` 外置给宿主模块表，靠 `cordis.patch.yml` 插入的一条**不写 id** 的 shared 组件行把 shared 装载成供应方。这份供应链在 shared 只作为传递依赖装进 profile 时（`dsh plugin add` 的正常结果）没有保证——宿主侧可以既不报错也不把 shared 的 client 产物排进启动图，页面启动时 `require("@jayyuen66/dsh-plugin-shared/client")` 落进 `missed the module table`，整窗「应用无法启动或已意外停止」（dsh-ocr-review 仓 issue #2，宿主 0.2.2-rc.1 dsh desktop 实报）。`build-client.mjs` 的外置清单收回 react / zod 两族（宿主 `PLATFORM_MODULES` 供给，内联反而会产生第二份身份），卡片组件全部内联；`package.json` 的 `dsh.bundle.client.external` 与 patch 里的 shared 供应行随之移除，`cordis.patch.yml` 回到只声明本包一行。`test/build-client.test.ts` 的工厂替身对未知请求的抛出把外置回流挡在装配层。

## 0.1.8

宿主开发基线抬到 `0.2.2-rc.1`（支持窗口 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 未变），`engines.node` 下限抬到 `>=24.9.0`；卡片组件改由 shared 的 `./client` 供。调度、恢复与投影的判定逻辑不变，需要留意的是 `engines.node` 抬高后 node 22 装不上本包。

### Changed

- **shared 抬到 0.2.4**：catalog、生成物与 lockfile 随之同步；shared 新增的普通依赖 `@deepseek-ai/dsh-fs-patch` 由 shared 自己安装，本包不重复声明。
- **宿主开发基线**：`devDependencies` 的 dsh 家族抬到 `0.2.2-rc.1`，`@deepseek-ai/cordis` 抬到 `4.1.0`，cordis 插件组四枚分别抬到 `1.1.0`（timer 为 `1.2.0`），`@deepseek-ai/schemastery` 抬到 `3.19.0`；`@deepseek-ai/dsh-ptc-runtime` 从 devDependencies 移除（源码与测试都不再引用它）。`engines.dsh` 与三枚 `@deepseek-ai/dsh*` peer 保持 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 未动；`@deepseek-ai/schemastery` 的 peer 由 `^3.18.6-alpha.1` 放宽为 `^3.18.5 || ^3.18.6-alpha.1`，与两条宿主线各自的实装版本对齐——写确切值会在另一条线上被 npm 的严格 peer 解析拦在 `ERESOLVE`。`engines.node` 由 `>=22.12.0` 抬到 `>=24.9.0`，取值取自宿主自己的下限。
- **卡片组件改由 shared 的 `./client` 供**：`src/client-entry.ts` 与 `src/remote.ts` 的运行期值导入迁到 `./client`（只换说明符，没有逻辑改动），`package.json` 新增 `dsh.bundle.client.external`，`build-client.mjs` 的外置清单同步；`cordis.patch.yml` 因此插入一条**不写 id** 的 `@jayyuen66/dsh-plugin-shared` 组件行（写 id 会在插件页多出一个可关闭的组件，关掉后设置卡失去组件供应）。
- **CI 的 node 矩阵收敛**：`ci.yml` 的 `node: [22, 24]` 加 macOS 排除改为单格 `node: [24.9]`，两份 workflow 的 `node-version` 由 `24` 改为 `24.9`，与 `engines.node` 同值。
- **文档纠偏**：README 的 shared 值导入名单原列 `lib/card-apply` 与 `lib/card-diff`，这两位在产物里已不存在——按 `host.js` / `client.js` 当场实测改为四枚 `lib/*`（host 侧）加 `client`（client 侧）；`host.js` 值导入的宿主包由「两枚」改为三枚（原文漏了 `@deepseek-ai/dsh-typert-protocol`）；`insert:` 块由「本包那一行」改为「两条条目」并写明 shared 那行为何不写 id；检查职责那句把两条规则写反了——精确钉版那条扫的是 **devDependencies**，peer 那条要求的是与 `engines.dsh` 同一条窗口范围，原文说成「peer 精确钉且同范围」。

## 0.1.7

一轮围绕「记录被淘汰后状态仍然成立」的加固：调度器把配额记忆留在淘汰之外，回合读取接口统一按最后一次结果；
客户端重试档位不再把 always 显示成次数上限；发布链把守卫前移、产物改为 tarball 交棒，
测试补上 SEED 解析、文档同源与工作流钉版三道检查。

### Changed

- **宿主开发线抬到 `0.2.2-alpha.3`**：devDependencies 与 catalog/overrides 同值；`engines.dsh` 与
  `@deepseek-ai/dsh*` peer 改为 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 的并集窗口；cordis 家族与
  schemastery 同步抬到 `*-alpha.2` 线。
- **调度器配额跨淘汰保留**（`lib/resume-scheduler.ts`）：新增 `quotaMemo`，记录因容量闸门被淘汰时
  记下三档 `counts`，重建时接回原计数；`hasCapacity` / `evictIdleSessions` 接受 `protect` 参数，
  为当前会话腾位时不挤掉它自己的配额。`onSuccess` / `onTodosClosed` 改走 `quotaOf()`，记录已被
  淘汰时仍能复位或递增。`MAX_RESUMES_REASON` 导出，调用方与测试不再抄字面量。
- **`restorePending` 只接受挂起来源**：记录必须处于 `suspended` 且当前没有 pending，否则快照作废；
  脏快照不再覆盖正常记录。
- **回合读取接口 last-wins**（`lib/turn-facts.ts`、`lib/turn-scope.ts`）：opener 查找改 `findLast`；
  中断助手消息与 `turn-error` 按 `seq` 取最后一条，不再依赖 nodes 排列顺序。
  `TranscriptView.running` / `removed` 改为只读，客户端不再有写回宿主快照位的口子。
- **客户端重试档位**（`src/client-entry.ts`）：`always` 档显示 `unlimited`，不再把宿主兜底的
  5 次显示成上限。
- **发布链与 CI**：`publish.yml` 增加默认分支守护 job；`check` 用 `pnpm pack` 产出 tarball，
  经 artifact 交给只持有 `id-token` 的 publish job；`ci.yml` 的 tracked-tree 门禁扩到全部 OS，
  dependency-review 显式关闭 PR 评论，bundle patch 解析改为块内向下找 `name` 并在解析不出时点名。
- **工作流钉版**：`pnpm/action-setup` 抬到 `6.1.1`、`github/codeql-action` 抬到 `4.39.2`，
  `publish.yml` 的 `actions/download-artifact` 与 `ci.yml` 统一到 `8.0.2`。
- **文档**：两份 README 的宿主窗口与徽章同步到 manifest；`cordis.patch.yml` 的说明改成
  「操作列表 + insert 条目」的实际形态。

### Fixed

- **abort 监听残留**（`host.ts`）：`sleepWithAbort` 的卸载释放器先摘 `abort` 监听再结算。
- **idle 清理多余守卫**（`host.ts`）：`requestRetryCounts.delete` 不再单设 `typeof` 守卫，
  与同文件其他调用同一信任档。

### Added

- **SEED 解析门禁**（`test/property-seed.test.ts`）：只接受十进制非负、安全整数且 32 位宽度的种子；
  十六进制、科学计数法、正号、小数、负数、超宽值全部拒绝，避免「换种子换序列」的假复现。
- **文档与版本同源门禁**：`test/publish-manifest.test.ts` 新增三条断言——CHANGELOG 顶部条目必须
  等于 `package.json` 的 version；两份 README 必须写明 `engines.dsh` 的完整窗口；README 的 `dsh`
  徽章解码后必须等于窗口的第一条。
- **工作流钉版门禁**（`test/workflow-pins.test.ts`）：同一 action 在本仓只允许一个 SHA 与一个版本
  注释，且 `uses` 必须是 40 位 SHA 钉版；`publish.yml` 与 `ci.yml` 的 download-artifact 漂移由它兜住。
- **工具链与构建**：`.gitattributes` 补 CRLF/二进制规则；`.gitignore` 放行 `.env.example` 与测试
  证书夹具；property 层改为串行，integration/property 的 coverage 配置只留开关；dependabot
  名额放宽到 6 并补 `*` 兜底分组。

## 0.1.6

一轮跨模块审查修复：调度器加容量闸门、投影读取接口改三态、失败分类与编辑重发判据统一处理，
测试补 e2e 与 platform 两层；宿主开发线抬升，发布链同步加固。

### Changed

- **宿主开发线抬到 `0.2.2-alpha.2`**：devDependencies 与 catalog/overrides 同值；`engines.dsh` 与
  `@deepseek-ai/dsh*` peer 写支持窗口 `^0.2.1-rc.3`。
- **`prepack` 并入 `prepare`**：两段脚本内容逐字相同，而 pnpm 12 的 `pack` 与 `publish` 都会在
  `prepare` **之前**先跑 `prepack`（实测 `pnpm pack` 与 `pnpm publish --dry-run --no-git-checks`
  的回执里两段都出现），同一条发布因此把整套构建跑两遍。删掉 `prepack`——`prepare` 在两条路上
  都会被跑，产物照样在打包前就位。
- **投影挂载的两处统一处理**：`handle.dispose()` 的拒绝不再变成 `unhandledRejection`（它只说明注册
  已随宿主卸载被撤销，不是需要重启插件的错误，改为一条 `[session-rescue]` 警告）；`publish`
  抛错时先释放这次注册再抛——否则调用方把这次挂载当成「没装上」，注册却已经成功，泄漏一个常驻 effect。
- **文案**：英文 `unfinishedLessonDetail` 不再把复数名词硬连在 `{count}` 后（`count=1` 时是语法
  错误，而这条 detail 会持久化进 lesson-loop），改为 `… still had open items (open count: {count})`；
  中文 `unfinishedText` 与英文对齐成「从清单中未完成的**第一项**继续执行」。
- **调度器容量闸门**（`lib/resume-scheduler.ts`）：新增 `hasCapacity()`，200 条满且无可淘汰空闲记录时不再新建排期（skip 理由 `capacity`）；`host.ts` 对 capacity skip 升 warn 并去重，任一次 schedule 成功后回落再武装，堵会话表无界膨胀。
- **投影读取接口三态化**（`lib/turn-facts.ts`）：`asFacts` 由二值改三态（absent / rejected / facts），`host.ts` 对 rejected 每会话报一次 stderr——投影降级的原因不再与「投影缺席」混叠。
- **失败分类判序与白名单**（`lib/failure-classify.ts`）：请求级重发把 `RATE_LIMIT` 提到余额措辞之前（与回合级同序，属性层钉死）；`UNRECOGNIZED_FINISH_REASON` 白名单扩 `tool_calls` / `function_call` / `length` / `safety` / `recitation`；余额耗尽不再报「疑似限流」。
- **客户端写通道**（`src/client-entry.ts`）：取消/开关在途时按钮 disabled；重试档位改逐项串行写到磁盘（并行写入会撞 settings-revision-conflict）；stopAndReask 的 cancel 被拒改报「重问已入队」。
- **包元数据**：author 改对象形；`@deepseek-ai/schemastery` peer 放宽为 `^3.18.6-alpha.1`；devDependencies 新增 `@deepseek-ai/dsh-app-boot` / `@deepseek-ai/dsh-config-editor`；catalog 的 shared 抬到 0.2.2。
- **文档**：两份 README 与 `docs/DETAIL(.zh).md` 重写配额清零语义、`providerExcludes` 精确匹配、重启清冷却、开关台账满额 409、429 窄化；ci.yml 的 actionlint 改按文件豁免。

### Fixed

- **定时器重复挂载泄漏**（`lib/resume-scheduler.ts`）：`attachTimer` 覆盖前先 `releaseTimer`。
- **preFireCheck 抛错卡死补发**（`host.ts`）：新增 `preFireCheckSafely`，判据抛错时 `settle("skipped")` 并报 error——否则该会话的 `rec.pending` 永久非空，再也排不进、记录不可淘汰。
- **跨版本脏 kind 回落**（`lib/resume-scheduler.ts`、`host.ts`）：新增导出 `rescueKindOf`（空串回落 `resume`），`resumeAfterReconnect` 先归一再发文案，脏快照不再让 `textForKind` 在循环里抛错、带走后续所有会话的补发。
- **可调用投影 handle 误判**（`lib/projection-reader.ts`）：`isProjectionHandle` 收 `typeof === "function"` 且判序提前，新宿主可调用+可等待的 handle 不再被当旧 disposer 接走（旧症：读口恒 undefined 且无日志）。
- **编辑重发目标过滤**（`lib/transcript.ts`、`lib/turn-scope.ts`、`lib/turn-review.ts`）：`lastUserNode` 按 `source.kind` 过滤非人类 user 节点，goal/schedule/插件注入不再被当编辑重发文本；中断轮不再借会话级 `lastAgentError` 冒充本轮原因；`turnStartSeq` 边界不连续时返回 undefined；todos 快照改倒扫 last-wins。
- **客户端展示**（`src/client-entry.ts`、`src/remote.ts`）：fork 导航 `openSession` 包 try/catch；补 `.sr-dock[hidden]{display:none}`（flex 盖掉 UA hidden）；三入参校验改 `.trim().min(1)`。
- **构建脚本**（`build-client.mjs`、`build-host.mjs`、`build-types.mjs`）：`BUNDLE_PKG` 采集先剥注释，块注释里的旧值不再被采信；host 产物判据改「恰好一条」；类型清单 JSON 解析报错带路径、0 份声明即抛错；删除幻影声明 `build-utils.d.mts`。

### Added

- **测试两层**：`test/e2e/rescue-loop.e2e.test.ts`（真 AgentLoop + 官方 mock LLM 的多回合/跨会话全旅程）与 `test/platform/scheduler.platform.test.ts`（非单调时钟、容量饱和、0 是合法时钟），check 链相应新增 `test:e2e`、`test:platform` 两腿；另新增 `test/integration/settings-real.test.ts`（真 app-boot + config-editor 钉 volatile 投影与 CAS）与 `test/projection-reader.test.ts`。
- **事件字段唯一来源**：新增 `lib/event-fields.ts`（投影折叠与回退扫描的事件读取判据）。

## 0.1.5

这一版把失败归因改到「本次请求实际走的线路」，投影挂载改成兼容新旧宿主协议的时序，
设置卡与 dock 读取接口统一到 shared 组件和 zod。

### Changed

- **失败归因读实际请求线路**：`agent/request-error` 载荷里的 `provider` 记进每会话台账；`pass` 兑换与
  未分类失败日志用它，取不到才回落初始化时的 `options.provider`。排期侧的排除名单改读
  `model.current()`（旧宿主回落 `options`），不再拿初始化线路当下一步线路。
- **投影挂载改双协议**：新增 `lib/projection-reader.ts`，`await register()` 之后按 disposer / handle
  分流；读口只在注册成功后交出，卸载途中迟到的注册当场释放，注册失败与注册表缺席同档回退全量扫描。
- **dock 状态解析改 zod**：信封 `ok` 必须为字面量 true，`sessions` 保留原对象再逐条投影；坏形状降级成
  中性显示，原型链键不会被写进表。
- **设置卡迁到 shared 组件与 zod**：时间输入按秒录入、按毫秒存，越界就地提示；保存条改整批拒绝文案。
- **客户端用例的 React 基线回到 `^19.3.0` / `^19.3.1`**：0.1.2 曾把 devDependencies 落回
  `18.3.1` 并注明「宿主锁的是 React 18.3.1」，这一版按 `@types/react` 的 catalog 规则与客户端
  代码使用的 API 面统一回 19。宿主运行期提供的仍是 18.x（`packages/client/*` 声明 `^18.2.0`），
  客户端代码因此**不得**使用 React 19 独有 API——这条约束不变，只是验收环境与类型声明回到同一 major。
- **构建与依赖**：client 产物按宿主 `PLATFORM_MODULES` 外置 zod；devDependencies 与 catalog/overrides
  抬到 `0.2.2-alpha.2`，`engines.dsh` 与 peer 保持 `^0.2.1-rc.3` 窗口，README 补滚动窗口说明。
- **插件页展示进包**：新增 `locale/en.json`、`locale/zh.json` 与 `docs/DETAIL.md`、`docs/DETAIL.zh.md`；
  `exports` 增加 `./locale/en.json` 与 `./locale/zh.json` 两条显式子路径（install-probe 不解引用
  通配键），`files` 收进 locale 与 docs。
- **正则常量提取**：失败分类里的余额耗尽与限速措辞提取为命名常量，行为不变。
- **cordis 家族与 schemastery 抬版**：`@deepseek-ai/cordis` `4.0.5` → `4.0.6-alpha.1`、
  `cordis-plugin-include` `1.0.10` → `1.0.11-alpha.1`、`cordis-plugin-loader` `1.0.6` →
  `1.0.7-alpha.1`、`cordis-plugin-timer` `1.1.7` → `1.1.8-alpha.1`、`@deepseek-ai/schemastery`
  `3.18.5` → `3.18.6-alpha.1`（overrides、devDependencies 与 `peerDependencies` 里那一条同值）；
  宿主族 devDependencies 同步抬到 `0.2.2-alpha.2`，peer 的 dsh 三枚仍留 `^0.2.1-rc.3` 窗口。

## 0.1.4

### Changed

- **失败分类器三个入口共用同一份字段投影与判序**：裸 429 只在 HTTP 语境里算限速证据；已知的 `finish_reason` 不再被当成上游异常；408/425 判瞬时，402 归永久，余额证据排在状态码之前。
- **回合事实与评审统一处理**：未闭合待办改成白名单，未知状态不再算「未完成」；缺 `turn` 的调用按本轮窗口判「等用户」；`retryState` 取官方字面量联合，没有 `turn/end` 时不再按节点区间判工具活动。
- **Remote 数据那一栏**：`$mount` 失败不再缓存；空的 `sessionId` / `provider` / `preset` 直接拒绝；六个端点收敛到同一条 `invoke`，错误带 `cause`。
- **设置卡文案**改用 `{detail}` 占位，并补三条远端不可用文案。
- **定时器释放统一成 `releaseTimer`**（纯重构，行为不变）。
- **宿主线抬到 `0.2.1-rc.3`**：`engines.dsh`、peer/dev 依赖、overrides 与 README 徽标/正文同值。
- **CI/CodeQL/Scorecard/Dependabot 与 Windows 矩阵补齐**：构建脚本统一走 shared 的 `lib/build-*`，产物仍落 `dist/`。

### Fixed

- **dock 状态区分「字段缺失」与「坏形状」**：坏载荷不再显示成确信的空快照；非有限数被拒收；查表走 `Object.hasOwn`，原型链键不会冒充字段。
- **轮询的 `refresh` 改 try/finally**：订阅者抛错不再让定时器停表；dock 显隐计入编辑态与写失败；`RescueEditor` 的 key 带上会话与轮次，草稿不串档。

### Added

- `DockActionSignals` 增加 `editing` 与 `hostActionFailed`。

## 0.1.3

### Fixed

- **冷却哨兵 `lastFireAt` 由 `0` 改为 `null`**：`0` 是合法时钟值，零起点时钟下一次真实 fire 会被当成「从未发生」，冷却被静默关闭。对外快照仍是 number；全为 null 时回 0，与旧契约逐字一致。
- **补上 integration / property 两份 vitest 配置的遗漏项**；client 产物里 `//#region` 行内的 pnpm store 路径一并折叠，跨机器构建字节一致。

## 0.1.2

这一版把数据那一栏迁到官方 Typert Remote，并修掉非回环绑定的信任闸门回归；宿主生态升到 alpha.2 后继续跟到 rc.2，发布清单补上类型声明、tarball 内容与 registry 元数据检查。

一类自动注入的判据也变了：**goal 轮次不再一律让路**。其余改动集中在客户端侧的可见性与发布/构建流程，注入文案与默认配置未改。

### Changed

- **六条 `/_dsh/session-rescue/*` 端点改为官方 `sessionRescue` Remote**：客户端改走 source-mode descriptor + remote 读取接口；HTTP 路由、CSRF、`shared/lib/http`、`shared/lib/trust`、`connection.requestRejection` 与 webServer 子 fiber 一并删除。
- **发布清单补齐 `types/` 声明产物**：构建后把相对 `.ts` 的说明符改写成 `.js`；`exports["."].types`、keywords/homepage/bugs/engines.node 与 `files` 同步。
- **门禁补齐**：包根每份 `.md` 都进发布面；声明入口存在且不比源码旧、不含本机绝对路径与 pnpm 内容寻址目录；registry 与宿主发现面四道检查；产物体积预算。
- **publish.yml 加固**：concurrency、action 钉 commit SHA、`--provenance`、`--publish-wait-timeout`、registry 预检，不再打印 token 长度。
- **goal 轮次：让路判据从排期侧移到触发侧，driver 停机后由本包接管**。官方
  `goal-round-driver` 在 `agent/error`（以及 max-tokens、flush 失败、卸载）上只 `disarm`，
  其 README 明写「No abnormal auto-retry —— 瞬时 provider 与持久化失败要等人授权续跑」。
  原先「三类注入一律让路」因此等于把那条失败回合丢给没人管。现在 goal 轮照样排期，
  触发侧现读 `ctx.goals.get(agent)` 的 `phase`/`activation`：`active` + `disarmed` ⇒ 接管；
  `active` + `armed`（窗口里人 `resume` 过）⇒ 让路；`paused`/`blocked`/`complete` ⇒ 让路
  （那是人和生命周期的决定，不覆盖）；服务不在位、读抛错、无 current goal、或那两位不是
  官方字面量 ⇒ 让路（证不了停机就不接管）。判据必须放在触发侧：driver 的 `disarm` 发生在它
  自己的 `agent/error` 监听里，而跨插件的监听先后不是契约。
- 回合事实投影去掉 `EndRow.goalDrivenTurn`（该结论不再由回合事实给出），`stateVersion` 1 → 2；
  `TurnReview` 同步少一位。`scheduleDrivenTurn` 不动——Schedule 提醒回合仍在排期侧一律让路。
- `devDependencies` 的 `react`/`react-dom` 从 `^19.3.0` 改为 `18.3.1`：宿主锁的是 React 18.3.1，
  客户端 bundle 又把 react 外部化，测试层跑在 19 上等于用产品从不运行的那个 major 验收 UI。整套
  客户端用例（含真实 happy-dom + react-dom 挂载）在 18.3.1 上重跑通过。`@types/react*` 仍随 catalog
  取 19.3.0——类型声明比运行时新，故客户端代码不得使用 React 19 独有 API 与语法糖。
  （更正：该回落未保留，0.1.5 已把 devDependencies 写回 `^19.3.0`/`^19.3.1`，见该版 Changed 里的那一条；
  「客户端代码不得使用 React 19 独有 API」这条约束仍然有效。）
- `engines.dsh` 从 `>=0.2.1-alpha.2` 改为与 peer 同一份范围（随宿主线升到 `^0.2.1-rc.2`）。宿主装插件时校验的是
  peer，`0.` 主版本上的 `^` 带上界（<0.3.0），而 `>=` 没有——旧写法等于对外宣称兼容 0.3/1.x，
  宿主却会当场拒装。检查断言随之从「同值」改成「同一份范围」。
- **客户端不再重复渲染排队区**：官方 `dsh-client-ui-conversation` 自己就往
  `conversation.input.dock` 注册了 `QueueDock`（`id="queue"`，逐行编辑/删除/插话都有），本包在
  同一条槽（`order=500`）按同一份 inbox 投影又列了一遍，同一批待发消息显示两次。删掉本包那份
  及其 `withdrawQueueItem`/`editQueueItem` 动作位、两条队列 CSS 与两个 locale key；顺带消掉了
  一处条件调用 `useProjection` 的 hook 违例。
- `/state` 轮询加了退避与过期判定：连续读不到有效快照时按翻倍增到 30s 上限；连着三跳读不到才把
  缓存判为过期（横幅与每会话开关回到中性态），且只有「由有到过期」那一跳才惊动订阅者。此前读不通
  既不停增档、又继续拿着旧快照走倒计时。
- 设置卡的 `providerExcludes` 草稿改存「用户输入或 null」而不是「当前显示值」：未在这边动过的字段
  恒等快照。旧写法在别的页签/别次 apply 写了同一命名空间后会显示旧值、报「有改动」，一按保存就把
  别人刚写的值盖回去。

### Fixed

- **有失败轮可重试时 dock 容器可能整块隐藏**。`decideDockState` 的 `hasContent` 漏算编辑/重试/续写
  三条动作位：快照空窗 + 无 pending + 无队列那一帧容器 `hidden`，而容器里那几个按钮本该在——用户看到
  的就是「回合失败了却没有任何入口」。`/state` 一直读不通的部署下这是常驻状态。
- `npm install` 在 pnpm 12 下半途失败：`dsh-fs-local` 传递引入 `koffi`，而其安装脚本未被放行，
  pnpm 12 起「被忽略的构建脚本」直接判错。`pnpm-workspace.yaml` 的 `allowBuilds` 补上 `koffi: true`
  （`esbuild` 同批已有）。发布流程那条 `pnpm install --frozen-lockfile` 因此才走得通。
- `build-types.mjs` 不再走 `npx tsc`：`npx` 要在 PATH 上找 `npx`/`npx.cmd`，Windows 上
  `execFileSync` 不带 `shell: true` 就 ENOENT，pnpm 装的仓里 `npx` 本身也不保证存在。改为解析本地
  `typescript/bin/tsc` 并用 `process.execPath` 调用。
- `src/client-entry.ts` 回到 `max-lines` 阈值内（写路径此前逐条返回路径各写一遍 403 重试语义，现收敛成
  一条共享写通道；`/state` 载荷解析器移入 `lib/dock-state.ts`，与它输出的类型同源）。
- **显式瞬时码不再被配额措辞抢判**。`classifyFailure` 把文本兜底排在 code 路由之前，于是 provider
  把「本分钟速率已到顶」写进 message 时，`RATE_LIMIT`/`SERVER`/`TIMEOUT`/`TRANSPORT`/`EMPTY_RESPONSE`
  这五个本该重开回合的码被读成余额耗尽并判永久——瞬时失败因此永不续跑。现按「永久码一票否决 →
  401/403 → 显式瞬时码 → 429 → 余额证据 → 速率措辞」的次序走，请求级重发判据同序。
- **轮次号只收安全整数**。宿主投影里 `turn` 是 number，坏载荷（NaN、小数、超 2^53）此前一路直穿：
  写进 `turn-facts` 的折叠态会让自家 schema 在读回时拒收整份快照，写进调度器的
  `lastHandledTurn` 更糟——水位比较 `turn <= lastHandledTurn` 对 NaN 恒判 false，那条会话的
  「旧轮重放」闸门从此永久失效，重放的旧回合既能复位配额又能再排一次注入，日志里一个字都不提。
  现两侧都在入口处统一处理（同一条判据，`lib/turn-facts.ts` 与 `host.ts` 各有一处）。
- `restorePending()` 不再为未知会话凭空造记录。旧写法走 `rec()`，于是「恢复一条已被 dispose/淘汰的
  挂起待办」拿到的是 counts 全 0 的新记录——`maxResumes` 这道防失控闸门被静默复位，且没有任何
  说明。现在记录不在位就返回 false，由调用方按「这一条补发不出去」处置。

### Added

- 集成层新增两条真 goal 用例（`test/integration/goal-round.test.ts`）：真 `GoalService` + 真
  `goal-round-driver` + 真 AgentLoop + 官方 mock LLM 故障脚本。一条钉住「driver 只 disarm、
  本包接管恰好补发一条且不带 goal kind」，另一条钉住「窗口里 resume 之后同一条会话只留下 driver
  一个续跑者」。`@deepseek-ai/dsh-goal` 与 `@deepseek-ai/dsh-goal-round-driver` 按 `0.2.1-alpha.2`
  进 devDependencies（只用于类型对账与这层装配；发布清单里它们是可选条目，所以 `host.ts` 的读取接口
  仍按防御式本地投影，不把官方类型写进 `types/`）。
- **集成层补齐真宿主语义与真实传输**（`test/integration/`，`npm run test:integration`，已接进
  `npm run check`，发布流水线因此也会跑）：`agent-loop.test.ts` 用官方 testkit 装真
  SessionStore/AgentLoop/投影注册表；`http-routes.test.ts` 与真 `WebServer` + 真 socket 对账
  成帧、Host 权威、keep-alive 与残断请求体；`abort-semantics.test.ts` 钉住「用户中止不 emit
  `agent/error`、不消耗续跑配额，之后的真瞬时失败照常续跑」；`goal-round.test.ts` 见上。
  装配抽到 `http-harness.ts` 唯一来源，两个 HTTP 用例文件共读一份闸门形状。
- **属性/模糊层**（`test/property/` + `test/integration/http-fuzz.test.ts`，`npm run test:property`）。
  `fast-check` 进 devDependencies。四份属性用例覆盖失败分类判序、回合事实折叠、`/state` 载荷解析，
  以及调度器的**状态机不变量**：随机指令序列驱动，逐步核对会话数上限、按 kind 的配额与冷却、
  待办双向一致、定时器配对、水位单调与淘汰只发生在空闲记录上。随机报文那一份把方法/路径/查询串/
  Host/Origin/sec-fetch-site/写令牌/请求体十个维度打散重投，判三条与形状无关的承诺（不 5xx、
  信封完好、越权不得碰巧放行）。
  两层都带「判据必须真被走到」的计数守卫：`size: "max"` 之前 fast-check 默认只把 `maxLength` 当
  上界（实测 400 的上界默认只到 12 条），会话数上限那道闸门在短序列里永远碰不到，越界与淘汰两条
 判据就成了没有实际校验的通过结果；守卫让「没走到」直接变红灯。调度器用例另外先把状态机灌过上限再腾出空闲位，
  使这两支不靠概率命中。

## 0.1.1

宿主生态与工具链升到当前发布线，并修掉一处会让局域网部署整片失效的信任闸门判据。**三类自动注入的判据、注入文案与默认配置未改**，改的是「跟谁对齐」以及发布清单。

### Changed

- `@deepseek-ai/dsh-*` 家族（41 枚）与 peer 的 `@deepseek-ai/dsh` 从 `0.2.1-alpha.1` 升到 `0.2.1-alpha.2`：`devDependencies`、`peerDependencies`、`pnpm-workspace.yaml` 的 `overrides` 与 `engines.dsh` 四处同值——`test/publish-manifest.test.ts` 要求它们与 peer 逐项相等，且一律精确钉（registry 的 `latest` 标签可能指向远早于宿主 ABI 的版本，`^`/`~` 会让消费方在没有测试的情况下换掉宿主类型声明）。`@deepseek-ai/cordis` `4.0.5-alpha.1` 与 `@deepseek-ai/schemastery` `3.18.5-alpha.1` 不动：那是 alpha.2 自己声明的约束（`~4.0.5-alpha.1` / `~3.18.5-alpha.1`），registry 上没有更新的 alpha。
- `@jayyuen66/dsh-plugin-shared` `^0.1.2` → `^0.1.4`：0.1.3 把宿主包从它自己的 `dependencies` 挪进 `peerDependencies`，消费方 profile（`nodeLinker: hoisted` + `autoInstallPeers: false`）因此不再物化出第二份宿主类型；0.1.4 把那些 peer 对齐到 `0.2.1-alpha.2`，依赖树里最后一处旧宿主需求随之清零。
- 工具链：`vitest`/`@vitest/coverage-v8` 5.0.3、`vite` 8.3.4、`rolldown` 1.2.13、`oxlint` 1.87.0、`oxfmt` 0.72.0、`oxlint-tsgolint` 7.0.2004、`happy-dom` 20.14.6、`@types/node` 26.6.5。
- README 拆成两份语言纯净的文档：`README.md`（英文，registry 页面默认读它）与 `README.zh-CN.md`（中文），两份内容对等、互相链接。

### Fixed

- **局域网绑定下六条 `/_dsh/session-rescue/*` 路由整片 403**。宿主 0.2.1-alpha.2 把 `WebServer` 的 `Config.host` 从 `'127.0.0.1' | '0.0.0.0'` 换成任意真实网卡地址字面量，并在载入时拒掉通配地址；本包那句 `webServer.host === "0.0.0.0"` 因此恒为 false，`servingNonLoopback` 再也传不到信任闸门，非回环部署会被 Host 腿判成 `untrusted host authority`。类型声明放宽成 `string`，编译期抓不到，所以这道改判据只能落在检查与文档上。现改用 shared 的 `isNonLoopbackBindHost(webServer.host)`——规则与官方 `isLoopbackHost` 对齐，且不必对本包只做类型消费的宿主包做值导入。
- 源码注释里钉住的上游坐标全部按安装态重核：`@deepseek-ai/dsh-session` 的 `id`/`header`/`snapshotEvents` 与那两枚 `@deprecated` 行号、`@deepseek-ai/dsh-host-webserver` 的类与 `register`、`dsh-session-projection` 的 host-only `register` 重载、客户端侧 `slot-contract`/`sessions`/ui-chat 若干处；agent-loop 那条「对 retry 只是 `continue`」的注记此前指错了文件也指错了行，真址是 `packages/core/agent-loop/src/agent.ts:523-526`。退避阶梯保留：上游到 alpha.2 仍然不插任何延迟。

### Added

- `types/` 声明产物：新增 `build-types.mjs` 与 `tsconfig.types.json`，`exports["."]` 加 `types` 条件，`npm run build:types` 接进 `check`/`prepack`/`prepare`。声明里的相对 `.ts`说明符由脚本改写成 `.js`——`tsc` 会把 NodeNext 的源码后缀原样抄进 `.d.ts`，留着它消费方就解析不到。
- 发布面门禁：包根每份 `.md` 都必须在 `files` 里（npm 只无条件附带 `README*` 与 `LICENSE`）；声明入口存在、声明不比源码旧、声明不含本机绝对路径与 pnpm 内容寻址目录、声明里的相对说明符指向产物后缀。
- registry 与宿主发现机制门禁：`keywords`/`homepage`/`bugs`/`repository` 四项与包名同源于同一个仓库归属；`engines.node` 存在且 `engines.dsh` 与 peer 的 dsh 同值（宿主装插件时校验的是 peer，从 dsh 0.1.7-rc 起还包括 `@deepseek-ai/dsh-*`）；`dsh` 段的 `manifestVersion`/`bundle.patch`/`client.platform` 齐备且 patch 文件随包发出；`files` 不打包源码范围。
- `test/dist-size.test.ts`：给 `host.js`、`client.js` 与入口声明设体积预算（按实测值加约 25%）。产物刻意不 minify——压缩会抹掉跨包说明符字符串，让「依赖必须外部化」那两条断言变成永远通过。
- 注释卫生检查扩展：除日期外，再禁本机绝对路径、评审条目号、决策来源与修复过程的簿记、退役叙事，存量一并清掉。
