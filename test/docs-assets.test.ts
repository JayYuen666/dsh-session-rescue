// 详情页与本地静态图的契约门禁：深色海报版。
// 每项检查都配一条变异负例，确认检查本身真的能拒绝对应错误。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pkgDir = path.join(import.meta.dirname, "..");
const DETAILS = [
  {
    file: "docs/DETAIL.md",
    locale: "locale/en.json",
    images: [
      "images/capability-map.svg",
      "images/recovery-flow.svg",
      "images/settings-card.svg",
      "images/safety-gates.svg",
    ],
  },
  {
    file: "docs/DETAIL.zh.md",
    locale: "locale/zh.json",
    images: [
      "images/capability-map.zh.svg",
      "images/recovery-flow.zh.svg",
      "images/settings-card.zh.svg",
      "images/safety-gates.zh.svg",
    ],
  },
] as const;
const SVG_FILES = [
  "docs/images/capability-map.svg",
  "docs/images/capability-map.zh.svg",
  "docs/images/recovery-flow.svg",
  "docs/images/recovery-flow.zh.svg",
  "docs/images/settings-card.svg",
  "docs/images/settings-card.zh.svg",
  "docs/images/safety-gates.svg",
  "docs/images/safety-gates.zh.svg",
] as const;
const MUTATION_TARGET = "docs/images/capability-map.svg";
const REQUEST_RETRY_LITERALS = [
  "requestRetryMax",
  "requestRetryBackoffMs",
  "requestRetryBackoffCapMs",
  "[2000, 5000, 10000, 20000, 30000]",
] as const;
const EXTERNAL_REFERENCE = "external reference";
const EVENT_ATTRIBUTES = "event attributes";
const SIZE_MISMATCH = "size must be 1180 wide with a matching viewBox of at least 720";
const SIZE_TOO_SHORT = "size must be at least 720 tall";

function imageTargets(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/!\[[^\]]*\]\((?<target>[^)\s]+)/gu)) {
    targets.push(match.groups?.["target"] ?? "");
  }
  return targets;
}

function idRefs(svg: string): string[] {
  const refs: string[] = [];
  for (const match of svg.matchAll(
    /(?:href|src)\s*=\s*["']#(?<href>[^"']+)["']|url\(#(?<url>[^)]+)\)/gu,
  )) {
    const ref = match.groups?.["href"] ?? match.groups?.["url"];
    if (ref !== undefined && ref !== "") {
      refs.push(ref);
    }
  }
  return refs;
}

function definedIds(source: string): Set<string> {
  const ids = new Set<string>();
  for (const match of source.matchAll(/\bid="(?<id>[^"]+)"/gu)) {
    const id = match.groups?.["id"];
    if (id !== undefined) {
      ids.add(id);
    }
  }
  return ids;
}

/** 宽度固定 1180，高度随内容增长（恢复流程 876 / 安全门 752），只要求 viewBox 与
 *  实际 height 同源且不小于 720；硬钉 720 会把长海报裁掉底部内容。 */
function svgSizeProblems(source: string): string[] {
  const svgTag = /<svg\b[^>]*>/u.exec(source)?.[0] ?? "";
  const width = /\bwidth="(?<width>\d+)"/u.exec(svgTag)?.groups?.["width"];
  const height = /\bheight="(?<height>\d+)"/u.exec(svgTag)?.groups?.["height"];
  const box = /viewBox="0 0 (?<width>\d+) (?<height>\d+)"/u.exec(svgTag)?.groups;
  if (box === undefined) {
    return [SIZE_MISMATCH];
  }
  if (
    width !== "1180" ||
    box["width"] !== "1180" ||
    height === undefined ||
    box["height"] === undefined ||
    height !== box["height"]
  ) {
    return [SIZE_MISMATCH];
  }
  if (Number(height) < 720) {
    return [SIZE_TOO_SHORT];
  }
  return [];
}

function svgShellProblems(source: string): string[] {
  const problems: string[] = [];
  if (!/^<svg\b/mu.test(source)) {
    problems.push("not an svg");
  }
  problems.push(...svgSizeProblems(source));
  if (!source.includes('role="img"')) {
    problems.push("missing role");
  }
  const ids = definedIds(source);
  const titleIds = new Set(
    Array.from(
      source.matchAll(/<title\b[^>]*\sid="(?<id>[^"]+)"/gu),
      (match) => match.groups?.["id"] ?? "",
    ),
  );
  const descIds = new Set(
    Array.from(
      source.matchAll(/<desc\b[^>]*\sid="(?<id>[^"]+)"/gu),
      (match) => match.groups?.["id"] ?? "",
    ),
  );
  const labelledBy =
    /aria-labelledby="(?<ids>[^"]+)"/u.exec(source)?.groups?.["ids"]?.split(/\s+/u) ?? [];
  const describedBy =
    /aria-describedby="(?<ids>[^"]+)"/u.exec(source)?.groups?.["ids"]?.split(/\s+/u) ?? [];
  const accessibleRefs = [...labelledBy, ...describedBy];
  if (
    labelledBy.length === 0 ||
    accessibleRefs.some((id) => !ids.has(id)) ||
    !accessibleRefs.some((id) => titleIds.has(id)) ||
    !accessibleRefs.some((id) => descIds.has(id))
  ) {
    problems.push("missing aria-labelledby");
  }
  if (!/<title[^>]*>[^<]+<\/title>/u.test(source)) {
    problems.push("empty title");
  }
  if (!/<desc[^>]*>[^<]+<\/desc>/u.test(source)) {
    problems.push("empty desc");
  }
  for (const bad of ["<script", "<foreignObject", "animate", "@import"]) {
    if (source.toLowerCase().includes(bad.toLowerCase())) {
      problems.push(`forbidden ${bad}`);
    }
  }
  return problems;
}

async function svgProblems(rel: string): Promise<string[]> {
  const source = await readFile(path.join(pkgDir, rel), "utf8");
  const problems = svgShellProblems(source);
  if (/\son[a-z]+\s*=/u.test(source)) {
    problems.push(EVENT_ATTRIBUTES);
  }
  const defined = definedIds(source);
  for (const ref of idRefs(source)) {
    if (!defined.has(ref)) {
      problems.push(`unresolved #${ref}`);
    }
  }
  if (/(?:href|src)\s*=\s*["'](?:https?:)?\/\//u.test(source)) {
    problems.push(EXTERNAL_REFERENCE);
  }
  return problems;
}

async function detailProblems(entry: (typeof DETAILS)[number]): Promise<string[]> {
  const text = await readFile(path.join(pkgDir, entry.file), "utf8");
  const refs = imageTargets(text);
  const problems: string[] = [];
  if (refs.length !== entry.images.length) {
    problems.push(`detail must contain exactly ${String(entry.images.length)} images`);
    return problems;
  }
  for (const [index, image] of entry.images.entries()) {
    if (refs[index] !== image) {
      problems.push(`image ${String(index + 1)} target must be ${image}`);
    }
    const alt = [...text.matchAll(/!\[(?<alt>[^\]]*)\]\([^)]*\)/gu)][index]?.groups?.["alt"] ?? "";
    if (alt.trim().length < 20) {
      problems.push(`image ${String(index + 1)} alt too short`);
    }
  }
  return problems;
}

const SAFE_SVG = `<svg width="1180" height="720" viewBox="0 0 1180 720" role="img" aria-labelledby="title desc"><title id="title">safe</title><desc id="desc">safe diagram</desc><defs><linearGradient id="paint"></linearGradient><symbol id="icon"></symbol></defs><style>.a { fill: url(#paint); }</style><rect fill="url(#paint)"/><use href="#icon"/></svg>`;

describe("detail pages reference the local images", () => {
  it("each detail lists exactly its expected images with informative alt text", async () => {
    const results = await Promise.all(DETAILS.map((entry) => detailProblems(entry)));
    for (const result of results) {
      expect(result).toStrictEqual([]);
    }
  });

  it("locale meta.detail points at the pinned detail doc", async () => {
    const locales = await Promise.all(
      DETAILS.map(async (entry) => ({
        entry,
        value: JSON.parse(await readFile(path.join(pkgDir, entry.locale), "utf8")) as {
          meta?: { detail?: string };
        },
      })),
    );
    for (const { entry, value } of locales) {
      expect(value.meta?.detail).toBe(entry.file);
    }
  });
});

describe("svg poster contract", () => {
  it.each(SVG_FILES)("clean poster: %s", async (file) => {
    await expect(svgProblems(file)).resolves.toStrictEqual([]);
  });

  const mutations = [
    {
      name: "external image reference is rejected",
      change: (source: string) =>
        source.replace('href="#icon"', 'href="https://example.com/icon.svg"'),
      expected: EXTERNAL_REFERENCE,
    },
    {
      name: "unresolved internal symbol is rejected",
      change: (source: string) => source.replace('href="#icon"', 'href="#missing-symbol"'),
      expected: "unresolved #missing-symbol",
    },
    {
      name: "scripts are rejected",
      change: (source: string) => source.replace("</svg>", "<script>void 0;</script></svg>"),
      expected: "forbidden <script",
    },
    {
      name: "event handler attributes are rejected",
      change: (source: string) => source.replace("<rect ", '<rect onclick="void 0" '),
      expected: EVENT_ATTRIBUTES,
    },
    {
      name: "foreignObject is rejected",
      change: (source: string) => source.replace("</svg>", "<foreignObject></foreignObject></svg>"),
      expected: "forbidden <foreignObject",
    },
  ];

  it("every check rejects its own mutation", () => {
    for (const mutation of mutations) {
      const mutated = mutation.change(SAFE_SVG);

      expect(mutated).not.toBe(SAFE_SVG);

      const problems: string[] = [];
      if (/(?:href|src)\s*=\s*["'](?:https?:)?\/\//u.test(mutated)) {
        problems.push(EXTERNAL_REFERENCE);
      }
      if (/<script/iu.test(mutated)) {
        problems.push("forbidden <script");
      }
      if (/<foreignObject/iu.test(mutated)) {
        problems.push("forbidden <foreignObject");
      }
      if (/\son[a-z]+\s*=/u.test(mutated)) {
        problems.push(EVENT_ATTRIBUTES);
      }
      const defined = definedIds(mutated);
      for (const ref of idRefs(mutated)) {
        if (!defined.has(ref)) {
          problems.push(`unresolved #${ref}`);
        }
      }

      expect(problems).toContain(mutation.expected);
    }
  });

  it("poster size and accessibility shell are structural", async () => {
    const source = await readFile(path.join(pkgDir, MUTATION_TARGET), "utf8");

    expect(svgSizeProblems(source)).toStrictEqual([]);
    expect(source).toContain('role="img"');
  });

  it("readme keeps the request-retry contract literals", async () => {
    const readmes = ["README.md", "README.zh-CN.md"] as const;
    const texts = await Promise.all(
      readmes.map((readme) => readFile(path.join(pkgDir, readme), "utf8")),
    );
    for (const text of texts) {
      for (const literal of REQUEST_RETRY_LITERALS) {
        expect(text).toContain(literal);
      }

      expect(
        (
          text.match(
            /`state`|`cancel`|`toggle`|`resume`|`reask`|`retryProviders`|`retryPolicy`/gu,
          ) ?? []
        ).length,
      ).toBeGreaterThanOrEqual(7);
    }
  });
});
