import { defineConfig } from "vitest/config";

// 集成层：真实宿主装配（真 cordis Context + 真 SessionStore/AgentLoop/投影注册表 +
// 真 Loader/SettingsForms + 真 LLM mock server 的 HTTP/SSE），不碰 ~/.dsh、不需要 API key；
// 副作用只有回环端口与仓库内临时目录（loader-boot 会在 .tmp/pkg/ 建逐字节副本，跑完即删）。
// 与单测项目的分工：单测钉「本包自己的判定」，这一层钉「本包对宿主行为的假设是否为真」——
// 手写替身按作者的想象造事件流，真宿主按代码造事件流，两者不一致时只有这一层会红。
// 覆盖率阈值不在此处（见 vitest.config.ts 的 100%）：这一层的价值在于组合可用性与真序，
// 行数命中由单测项目负责，混在一起只会逼出为覆盖率而写的断言。
export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    environment: "node",
    // 与单测项目同一份日志账本契约：接管 console，跑测期间漏出的每一行本包日志都必须被源码里的
    // 骨架认领（见 test/setup-logs.ts）。这一层起的是真宿主装配，插件日志最容易从这里漏进报告。
    //
    // 复用它也带来一条**刻意保留**的严格性：账本还会断言「以 [ 开头但不以本包标签开头的日志」为空。
    // 在单测里那条断言挡的是 fixture 装错插件，在真宿主装配里挡的是同一件事——同一份装配上多出
    // 一个插件会先在这里现形。代价是宿主自己若以方括号前缀打日志，这里会红；真出现时该做的
    // 是把那条断言按标签白名单收窄，而不是摘掉整个账本（摘掉就等于这一层的日志契约也没有了）。
    setupFiles: ["test/setup-logs.ts"],
    // 真服务启动 + 真网络往返 + 真定时器退避（首档 2s）都在这条时限里。
    // 本机实测：最慢一条 3.0s（「配额耗尽是永久失败，绝不注入」那条要等真退避），
    // 60s 已是它的二十倍。再往上是把「卡死」也表现成两分钟等待：端口没释放、连接没关、
    // 退避定时器没清这三种失败在 120s 下与「慢」不可区分，而这三种恰恰是这一层最常见的坏法。
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // 每条用例各自占一个回环端口与一个临时目录；并行跑时失败现场难归因，串行更划算。
    fileParallelism: false,
    // reporter 在 enabled:false 下永不生效，只留开关与意图（覆盖率由 vitest.config.ts 的 100% 负责）。
    coverage: { enabled: false },
  },
});
