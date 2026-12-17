// lib/projection-reader.ts —— 会话投影的 handle 挂载：等待注册结果、交出读口、卸载释放。
//
// 为什么单列：host.ts 顶着 `eslint/max-lines` 的行数预算，而这一段是自成一体的一次判断
//（一次注册、形状校验、交出读口），与判定链没有别的关系。
//
// 官方 `sessionProjections.register` 在 0.3 线返回可等待的 handle（`stateOf(session)` +
// `dispose()`）；注册表级双参 `stateOf(session, key)` 已标记弃用，不再作为兼容读口。

import { rescueFactsProjection } from "./turn-facts.ts";
import { isProjectionHandle } from "@jayyuen66/dsh-plugin-shared/tool";

/**
 * `ctx.sessionProjections` 的本包读取接口。`stateOf` 的第一参按 `unknown` 收（官方钉名义类
 * `Session`，替身会话永远满足不了）；`register` 的返回域按 `unknown` 收，形状在 await 后判别。
 */
export interface ProjectionsRegistry {
  register: (definition: typeof rescueFactsProjection) => unknown;
}

/**
 * 注册回合事实投影，**成功之后**才把读口交给 `publish`。
 *
 * 新宿主的注册可能异步失败，那时先交出去的读者会永远读到 `undefined`，判定却以为自己有
 * 投影。失败以抛出表达，由调用方决定怎么记（本仓的 `errorText` 在 host.ts 里）。
 *
 * @param registry 宿主注入的投影注册表
 * @param publish 交出读口；调用方负责在卸载时撤下
 * @returns 释放这次注册的函数
 */
export async function mountFactsReader(
  registry: ProjectionsRegistry,
  publish: (reader: (session: unknown) => unknown) => void,
): Promise<() => void> {
  const pending = registry.register(rescueFactsProjection);
  const ready: unknown = isProjectionHandle(pending) ? pending : await pending;
  if (!isProjectionHandle(ready)) {
    throw new TypeError("sessionProjections.register 交回了非 handle 的形状");
  }
  const handle = ready;
  const read = (session: unknown): unknown => handle.stateOf(session);
  const release = (): void => {
    // 释放是异步的，但这条路径上没有东西需要等它：卸载之后本插件不再判定。
    // 拒绝必须接住：丢掉一个 rejected promise 会变成 unhandledRejection（Node 默认终止
    // 进程），而这条拒绝只说明注册已随宿主卸载被撤销，不是需要重启插件的错误。
    const disposed = handle.dispose();
    void (async () => {
      try {
        await disposed;
      } catch (error: unknown) {
        // gates-allow: 宿主卸载后的释放失败只说明注册已撤销；后台链没有调用方等返回值
        console.warn(
          `[session-rescue] sessionProjections handle dispose failed (registration already released): ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    })();
  };
  try {
    publish(read);
  } catch (error: unknown) {
    // 调用方只在拿到返回的释放函数时才记录下来；`publish` 抛错时它会把这次挂载当成「没装上」，
    // 而注册其实已经成功——不在这里释放就是一条静默泄漏。
    release();
    throw error;
  }
  return release;
}
