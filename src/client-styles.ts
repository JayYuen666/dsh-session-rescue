export const CSS = [
  ".sr-row{display:flex;align-items:center;gap:8px;padding:2px 0}",
  // 开关行的 switch 靠右对齐（标签居左、控制件居右，与官方设置行同构）。
  ".sr-row .dsu-switch{margin-left:auto;flex:none}",
  ".sr-primary{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary);font-weight:500}",
  ".sr-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent)}",
  ".sr-editor{display:flex;flex-direction:column;gap:6px}",
  // dock 面板：官方 QueueDock 同款——玻璃底 + 0.5px 顶边框 + 只有上圆角，负 margin
  // 贴住输入卡（下边由输入卡自己的顶边框收口），宽度按 composer 的 inset 体系算。
  ".sr-dock{box-sizing:border-box;width:calc(100% - var(--dsh-composer-side-clearance,16px)*2 - var(--dsh-composer-dock-inset,8px)*2);max-width:calc(var(--dsh-composer-card-max-width,var(--dsh-chat-content-width,748px)) - var(--dsh-composer-dock-inset,8px)*2);margin:0 auto calc(0px - var(--dsh-composer-stack-gap,6px) - 3px);display:flex;flex-direction:column;gap:6px;padding:6px var(--dsh-composer-dock-inset,8px) 8px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary,inherit);background:var(--dsw-menu-surface-fill,var(--dsw-specific-menu,var(--dsw-alias-bg-layer-1,#fff)));backdrop-filter:var(--dsw-menu-backdrop-filter,none);border:0.5px solid var(--dsw-alias-border-l1,#d8dbe2);border-bottom:none;border-radius:var(--dsw-radius-lg,10px) var(--dsw-radius-lg,10px) 0 0}",
  // 上面这条 display:flex 会盖掉 UA 的 [hidden]{display:none}：没有内容时容器不会隐藏，
  // 仍以 padding 占一行高度。显式补一条，hidden 才是真的隐藏。
  ".sr-dock[hidden]{display:none}",
  // turnTail 操作行：回合尾部的轻量条（不做整卡，避免与消息操作行争视觉权重）。
  // 按钮用 ghost 形态（无边框、hover 才起底）：紧贴宿主的消息图标操作行，盒子按钮
  // 在这里会显得突兀。主操作（继续中断的回合）保留品牌色文字以区分层级。
  ".sr-tail{box-sizing:border-box;width:100%;display:flex;flex-direction:column;gap:4px;padding:2px 0;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary,inherit)}",
  ".sr-tail .dsu-btn{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary,inherit)}",
  ".sr-tail .dsu-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));border-color:transparent}",
  ".sr-tail .dsu-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.08))}",
  ".sr-tail .sr-primary{color:var(--dsw-alias-state-business-primary)}",
  // 倒计时横幅：画板 F 的 dock-banner——品牌色状态点 + 文案，底为 interactive-bg-hover，
  // 不做实心警示条（它贴着输入卡，不是独立的错误块）。
  ".sr-banner{display:flex;align-items:center;gap:8px;padding:4px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-interactive-bg-hover,rgba(47,111,237,.05))}",
  ".sr-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-business-primary)}",
  ".sr-bannerText{flex:1;min-width:0}",
  // 耗尽提示（shell.overlay 条目）：悬浮层本体 pointer-events:none，子元素自动恢复；
  // 容器自己钉在 frame 右上角，不随滚动走。
  ".sr-toasts{position:absolute;top:12px;right:12px;display:flex;flex-direction:column;gap:6px;max-width:360px;z-index:30}",
  ".sr-toast{display:flex;align-items:center;gap:8px;border:0.5px solid var(--dsw-alias-border-l2,#d8dbe2);border-left:4px solid var(--dsw-alias-state-error-primary,#d33);border-radius:8px;padding:8px 10px;background:var(--dsw-alias-card-fill,#fff);box-shadow:0 4px 12px rgba(0,0,0,.1);font-size:12px;line-height:20px;color:var(--dsw-alias-label-primary,inherit)}",
  ".sr-toastText{flex:1;min-width:0}",
].join("\n");
