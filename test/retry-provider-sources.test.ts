import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { addPiAiRetrySources, retrySourceFromRow } from "../lib/retry-provider-sources.ts";
import type {
  ConfigurableProviderEntry,
  RetryProviderSource,
} from "../lib/retry-provider-sources.ts";

const ROW_NS = "llm-gateway";
const ENTRY: ConfigurableProviderEntry = {
  provider: "gateway",
  settingsNs: ROW_NS,
  settingsPath: [],
};

describe("retry-provider-sources", () => {
  it("schema 不是对象、dict 与 properties 两条路都按根上的 retryPolicy 判", () => {
    assert.equal(retrySourceFromRow([], ENTRY), null);
    assert.equal(retrySourceFromRow([{ ns: ROW_NS }], ENTRY), null);
    assert.equal(
      retrySourceFromRow([{ ns: ROW_NS, schema: { dict: {} }, value: {} }], ENTRY),
      null,
    );
    assert.deepEqual(
      retrySourceFromRow(
        [
          {
            ns: ROW_NS,
            schema: { dict: { retryPolicy: {} } },
            value: { retryPolicy: { retryableCodes: ["SERVER"] } },
          },
        ],
        ENTRY,
      ),
      {
        provider: "gateway",
        ns: ROW_NS,
        path: ["retryPolicy"],
        retryPolicy: { retryableCodes: ["SERVER"] },
      },
    );
    assert.equal(
      retrySourceFromRow(
        [
          {
            ns: ROW_NS,
            schema: { properties: { retryPolicy: {} } },
            value: {},
          },
        ],
        ENTRY,
      )?.provider,
      "gateway",
    );
  });

  it("pi-ai 字典只收 providers 表里的对象项", () => {
    const sources = new Map<string, RetryProviderSource>();
    assert.equal(addPiAiRetrySources([], sources, "llm-pi-ai"), false);
    assert.equal(
      addPiAiRetrySources([{ ns: "llm-pi-ai", value: {} }], sources, "llm-pi-ai"),
      false,
    );
    assert.equal(
      addPiAiRetrySources(
        [
          {
            ns: "llm-pi-ai",
            value: { providers: { skipped: null, kept: { retryPolicy: { mode: "normal" } } } },
          },
        ],
        sources,
        "llm-pi-ai",
      ),
      true,
    );
    assert.deepEqual([...sources.keys()], ["kept"]);
    assert.deepEqual(sources.get("kept")?.path, ["providers", "kept", "retryPolicy"]);
  });
});
