# Security Policy / 安全策略

## Supported versions / 受支持的版本

Only the latest published version on npm receives security fixes; the host support window (`engines.dsh`) rolls with it. / 只有 npm 上的最新发布版会收到安全修复；`engines.dsh` 声明的宿主支持窗口随它滚动。

## Reporting a vulnerability / 报告漏洞

Please report security issues privately through GitHub's private vulnerability reporting for this repository (<https://github.com/JayYuen666/dsh-session-rescue/security/advisories/new>) — do **not** open a public issue with exploit details. / 安全问题请通过本仓库的 GitHub 私密漏洞上报提交（勿带利用细节开公开 issue）。

Include: the dsh host version, the rescue action involved (state / cancel / toggle / resume / retryProviders / retryPolicy), and a minimal reproduction. / 请附上：dsh 宿主版本、涉及的恢复动作（state / cancel / toggle / resume / retryProviders / retryPolicy），以及最小复现。

## Scope / 范围

- Rescue semantics: an action that resumes, retries or toggles a session must never reach a session it was not addressed to, and must not replay content into the wrong conversation.
- Session content handling: transcripts and provider payloads handled by the rescue paths (untrusted input framed as data).
- The settings card's write path and the Typert Remote namespace (`sessionRescue`): what a card write may change.

## What is out of scope / 不在范围内

- Host-side session storage, compaction and fork internals: report storage-engine issues upstream (`@deepseek-ai/dsh-session` et al.).
- Provider-side failures beyond what this plugin forwards (retry targets are the deployment's configuration).

## Hardening notes / 加固说明

Every remote action is keyed by an id the host registry owns; acting on a stale or foreign id must fail with a named error, never a best-effort resume. A reproduction where a rescued conversation receives another session's content is a high-priority report. / 每个 Remote 动作都以宿主注册表认领的 id 寻址；对陈旧或他人 id 的操作必须报点名错误，绝不能尽力恢复。被恢复的会话收到另一会话内容的复现属高优先级报告。
