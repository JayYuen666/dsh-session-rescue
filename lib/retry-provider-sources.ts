// lib/retry-provider-sources.ts —— provider 重试来源的纯投影：从 settings.describe() 的
// namespace 行里认出 llm-pi-ai 的 providers 字典，或 alpha.3 的扁平 provider row。
//
// 这里只做结构与 schema 守卫，不碰宿主服务；host.ts 负责取 describe() 与目录，
// 因此这段逻辑可以独立测试，也不把 host 的行数继续推高。

import { fieldOf, isRecord } from "@jayyuen66/dsh-plugin-shared/tool";

/** 一个可编辑 retryPolicy 的 provider 来源：官方 llm-pi-ai 的 providers 字典，
 *  或 alpha.3 起 `llm.listConfigurableProviders()` 报出的 provider row。 */
export interface RetryProviderSource {
  readonly provider: string;
  readonly ns: string;
  readonly path: readonly string[];
  readonly retryPolicy: unknown;
}

/** 目录里报出的 provider row：settingsPath 为空表示整份 section 就是该 route 的 profile。 */
export interface ConfigurableProviderEntry {
  readonly provider: string;
  readonly settingsNs: string;
  readonly settingsPath: readonly string[];
}

/** 设置 schema 根上是否声明了 retryPolicy（provider row 有，DeepSeek 一类的单 section 没有）。
 *  settings 投影给的是 schemastery 节点（`dict`），也兼容序列化后的 JSON `properties`。 */
function schemaHasRetryPolicy(schema: unknown): boolean {
  if (!isRecord(schema)) {
    return false;
  }
  const { dict, properties } = schema;
  if (isRecord(dict) && Object.hasOwn(dict, "retryPolicy")) {
    return true;
  }
  return isRecord(properties) && Object.hasOwn(properties, "retryPolicy");
}

/** 把 llm-pi-ai 字典里的 provider 收进来源表；返回该命名空间是否有可读的 providers 表。 */
export function addPiAiRetrySources(
  rows: readonly unknown[],
  sources: Map<string, RetryProviderSource>,
  piAiNs: string,
): boolean {
  const piAi = rows.find((row) => isRecord(row) && row["ns"] === piAiNs);
  if (!isRecord(piAi)) {
    return false;
  }
  const rawProviders = fieldOf(fieldOf(piAi, "value"), "providers");
  if (!isRecord(rawProviders)) {
    return false;
  }
  for (const [name, profile] of Object.entries(rawProviders)) {
    if (isRecord(profile)) {
      sources.set(name, {
        provider: name,
        ns: piAiNs,
        path: ["providers", name, "retryPolicy"],
        retryPolicy: fieldOf(profile, "retryPolicy"),
      });
    }
  }
  return true;
}

/** 扁平 provider row 只在 schema 根确实声明 retryPolicy 时才算可编辑来源。 */
export function retrySourceFromRow(
  rows: readonly unknown[],
  entry: ConfigurableProviderEntry,
): RetryProviderSource | null {
  const row = rows.find((candidate) => isRecord(candidate) && candidate["ns"] === entry.settingsNs);
  if (!isRecord(row) || !schemaHasRetryPolicy(fieldOf(row, "schema"))) {
    return null;
  }
  return {
    provider: entry.provider,
    ns: entry.settingsNs,
    path: ["retryPolicy"],
    retryPolicy: fieldOf(fieldOf(row, "value"), "retryPolicy"),
  };
}
