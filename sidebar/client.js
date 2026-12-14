// 记忆面板 —— 客户端一半。
// 侧栏一项「记忆」+ 主面板（全局预览 / 本对话）。
// 2026-12-01 v5：视觉重做 —— 环形图主视觉、卡片图标、KPI 强调色、候选词分数条、
//                右列等高、六色系统统一；只改前端，不动任何后端逻辑。
window.__ModuleLoader__.load({
  id: '@local/dsh-memory-panel',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const CSS = [
      '.mp-root{--mp-blue:#4d6bfe;--mp-cyan:#2fa8c7;--mp-amber:#e0a33e;--mp-violet:#a06bfe;--mp-green:#35a56b;--mp-pink:#d95d7f;',
      'padding:24px 28px 32px;font:13px/1.5 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;',
      'color:var(--dsw-alias-label-primary);max-width:1380px;margin:0 auto;box-sizing:border-box;',
      // ★ 主面板外层是 height:900 + overflow:hidden，必须自己当滚动容器，否则内容超长被裁
      'height:100%;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;',
      'scrollbar-color:var(--dsw-alias-border-l2) transparent;',
      'background:radial-gradient(900px 320px at 40% -8%,rgba(77,107,254,.07),transparent 70%)}',
      '.mp-root::-webkit-scrollbar{width:10px}',
      '.mp-root::-webkit-scrollbar-track{background:transparent}',
      '.mp-root::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:999px;border:3px solid transparent;background-clip:content-box}',
      // 父级（main 槽的直接子 div）撑满，百分比高度才有参照
      '[data-slot="main"]>div{height:100%;min-height:0}',
      '.mp-root *{box-sizing:border-box}',
      // 头部 + 档位行滚动时吸顶（实色背景 + 细分隔线，避免下层内容透出）
      '.mp-sticky{position:sticky;top:0;z-index:6;padding:14px 0 10px;margin:-14px 0 4px;',
      'background:var(--dsw-alias-bg-layer-1,#16181d);',
      'border-bottom:.5px solid var(--dsw-alias-border-l2)}',

      '.mp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:16px}',
      '.mp-title{font-size:20px;font-weight:650;line-height:27px;display:flex;align-items:center;gap:9px;letter-spacing:.2px}',
      '.mp-title .mp-swatch{width:4px;height:18px;border-radius:2px;background:var(--mp-accent,var(--mp-blue));display:inline-block;',
      'box-shadow:0 0 12px var(--mp-accent,var(--mp-blue))}',
      '.mp-sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary);margin-top:4px;font-variant-numeric:tabular-nums}',
      // 顶部状态徽标（填满标题与刷新之间的空白）
      '.mp-hchips{display:flex;align-items:center;gap:6px;flex:1;justify-content:flex-end;',
      'flex-wrap:wrap;margin:0 14px;min-width:0}',
      '.mp-hchip{display:inline-flex;align-items:center;gap:5px;font-size:11px;line-height:19px;padding:1px 10px;',
      'border-radius:999px;border:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);',
      'background:var(--dsw-alias-fill-l2,rgba(128,128,128,.06));font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.mp-hchip i{width:6px;height:6px;border-radius:50%;flex:none}',
      '.mp-hchip b{font-weight:600;color:var(--dsw-alias-label-primary)}',
      // 全局覆盖开关
      '.mp-gscope{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px;border-radius:999px;',
      'border:.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-tertiary);',
      'font:inherit;font-size:11.5px;cursor:pointer;outline:none;flex:none;transition:all .15s;margin-right:2px}',
      '.mp-gscope:hover{border-color:var(--mp-accent,#4d6bfe);color:var(--dsw-alias-label-primary)}',
      '.mp-gscope.on{border-color:rgba(53,165,107,.5);color:#35a56b;background:rgba(53,165,107,.1)}',
      '.mp-gscope-dot{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.45}',
      '.mp-gscope.on .mp-gscope-dot{opacity:1;box-shadow:0 0 6px currentColor}',
      '.mp-gscope-v{font-size:10.5px;opacity:.75}',
      // 开发者模式
      '.mp-dev-dot{width:20px;height:20px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l2);',
      'background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:8px;line-height:1;',
      'cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center;margin-right:5px;',
      'opacity:.35;transition:all .15s;outline:none}',
      '.mp-dev-dot:hover{opacity:1;border-color:var(--mp-accent,#4d6bfe);color:var(--mp-accent,#4d6bfe)}',
      '.mp-dev-dot.on{opacity:1;color:#e0a33e;border-color:rgba(224,163,62,.55);background:rgba(224,163,62,.1)}',
      '.mp-dev{margin-top:14px;border-color:rgba(224,163,62,.35)}',
      '.mp-dev-head{display:flex;align-items:center;gap:10px;margin-bottom:11px}',
      '.mp-dev-title{font-size:12.5px;font-weight:600;color:#e0a33e}',
      '.mp-dev-meta{font-size:10.5px;color:var(--dsw-alias-label-tertiary);flex:1}',
      '.mp-dev-actions{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:12px}',
      '.mp-dev-sec{margin-bottom:13px}',
      '.mp-dev-h{font-size:10px;color:var(--dsw-alias-label-tertiary);letter-spacing:.5px;',
      'text-transform:uppercase;margin-bottom:7px;opacity:.85}',
      '.mp-dev-chips{display:flex;flex-wrap:wrap;gap:6px}',
      '.mp-dev-chip{font-size:10.5px;color:var(--dsw-alias-label-secondary);border:.5px solid var(--dsw-alias-border-l2);',
      'border-radius:999px;padding:1px 9px;font-variant-numeric:tabular-nums}',
      '.mp-dev-btns{display:flex;flex-wrap:wrap;gap:7px}',
      '.mp-btn.on{background:color-mix(in srgb,var(--mp-accent,#4d6bfe) 18%,transparent);',
      'border-color:var(--mp-accent,#4d6bfe);color:var(--dsw-alias-label-primary)}',
      '.mp-btn.ghost{opacity:.38;cursor:not-allowed}',
      '.mp-btn.warn{color:#e0a33e;border-color:rgba(224,163,62,.4)}',
      '.mp-btn.warn:hover{background:rgba(224,163,62,.12);border-color:rgba(224,163,62,.7)}',
      '.mp-dev-viewer{margin:2px 0 12px}',
      '.mp-dev-viewer-head{display:flex;align-items:center;gap:10px;font-size:10.5px;',
      'color:var(--dsw-alias-label-tertiary);margin-bottom:5px;font-variant-numeric:tabular-nums}',
      '.mp-dev-sub{font-size:10.5px;color:var(--dsw-alias-label-tertiary);margin:10px 0 6px}',
      '.mp-dev-cands{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:3px 14px;',
      'max-height:190px;overflow:auto}',
      '.mp-dev-cand{display:flex;justify-content:space-between;gap:6px;font-size:10px;',
      'color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;min-width:0}',
      '.mp-dev-cand span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:90px}',
      '.mp-hchip.accent{border-color:color-mix(in srgb,var(--mp-accent,#4d6bfe) 45%,transparent);',
      'background:color-mix(in srgb,var(--mp-accent,#4d6bfe) 12%,transparent)}',
      '@media (max-width:1180px){.mp-hchips{display:none}}',
      '.mp-head-actions{display:flex;align-items:center;gap:8px;flex:none}',
      '.mp-btn{height:28px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:999px;',
      'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;',
      'display:inline-flex;align-items:center;gap:5px;cursor:pointer;outline:none;white-space:nowrap;text-decoration:none;transition:all .15s}',
      '.mp-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l3)}',
      '.mp-btn:focus-visible{box-shadow:inset 0 0 0 2px var(--mp-blue)}',
      '.mp-btn.primary{background:var(--mp-accent,var(--mp-blue));border-color:transparent;color:#fff;',
      'box-shadow:0 2px 10px color-mix(in srgb,var(--mp-accent,#4d6bfe) 36%,transparent)}',
      '.mp-btn.primary:hover{filter:brightness(1.1);color:#fff}',
      '.mp-btn.danger{color:#e05252;border-color:rgba(224,82,82,.4)}',
      '.mp-btn.danger:hover{background:rgba(224,82,82,.12);color:#ff6b6b;border-color:rgba(224,82,82,.7)}',

      '.mp-seg{display:inline-flex;background:var(--dsw-alias-fill-l2,rgba(128,128,128,.09));border-radius:999px;padding:2px;gap:2px}',
      '.mp-seg button{border:0;background:transparent;border-radius:999px;padding:0 12px;height:24px;',
      'font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;outline:none;white-space:nowrap;transition:color .15s}',
      '.mp-seg button:hover{color:var(--dsw-alias-label-primary)}',
      '.mp-seg button.on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 1px 3px rgba(0,0,0,.28)}',
      '.mp-seg button:focus-visible{box-shadow:inset 0 0 0 2px var(--mp-blue)}',
      '.mp-seg .n{font-variant-numeric:tabular-nums;margin-left:5px;opacity:.75}',

      '.mp-modes{display:flex;align-items:center;gap:10px;margin:0 0 16px}',
      '.mp-modes-label{font-size:11.5px;color:var(--dsw-alias-label-tertiary);flex:none}',
      '.mp-mode-seg{display:flex;gap:3px;background:var(--dsw-alias-fill-l2,rgba(128,128,128,.09));',
      'border-radius:12px;padding:3px;width:min(540px,58vw);box-sizing:border-box}',
      '.mp-mode{position:relative;flex:1;display:inline-flex;align-items:center;justify-content:center;gap:5px;',
      'border:0;background:transparent;border-radius:9px;color:var(--dsw-alias-label-secondary);',
      'font:inherit;font-size:11.5px;height:30px;padding:0;cursor:pointer;outline:none;',
      'transition:background .18s,color .18s,box-shadow .18s}',
      '.mp-mode:hover{color:var(--dsw-alias-label-primary);background:rgba(128,128,128,.1)}',
      '.mp-mode.on{background:var(--lv-color,#4d6bfe);color:#fff;',
      'background-image:linear-gradient(135deg,rgba(255,255,255,.24),rgba(255,255,255,0) 68%);',
      'box-shadow:0 2px 14px color-mix(in srgb,var(--lv-color,#4d6bfe) 48%,transparent),inset 0 1px 0 rgba(255,255,255,.2)}',
      '.mp-mode:focus-visible{box-shadow:inset 0 0 0 2px var(--mp-blue)}',
      '.mp-sig{display:inline-flex;align-items:flex-end;gap:2px;height:13px;flex:none}',
      '.mp-sig i{width:3px;border-radius:1.5px;background:currentColor;opacity:.3;transition:opacity .18s}',
      '.mp-sig i.on{opacity:.95}',
      '.mp-mode-n{font-size:9.5px;line-height:14px;padding:0 5px;border-radius:999px;margin-left:1px;',
      'background:rgba(128,128,128,.18);color:inherit;opacity:.85;font-variant-numeric:tabular-nums}',

      // 卡片头「?」说明气泡
      '.mp-curve-head{display:inline-flex;align-items:center;gap:6px}',
      '.mp-help{width:16px;height:16px;border-radius:50%;border:.5px solid var(--dsw-alias-border-l2);',
      'background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:10px;line-height:1;',
      'cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;outline:none;transition:all .15s}',
      '.mp-help:hover,.mp-help.on{color:var(--dsw-alias-label-primary);border-color:var(--mp-accent,#4d6bfe)}',
      '.mp-helpbox{position:absolute;left:16px;right:16px;top:46px;z-index:9;',
      'background:var(--dsw-alias-bg-layer-1,#16181d);border:.5px solid var(--dsw-alias-border-l2);',
      'border-radius:10px;padding:11px 13px;font-size:11.5px;line-height:1.75;',
      'color:var(--dsw-alias-label-secondary);box-shadow:0 12px 36px rgba(0,0,0,.45)}',
      '.mp-helpbox b{display:block;color:var(--dsw-alias-label-primary);font-size:12px;margin-bottom:5px}',

      // 质量分布（0.0 ~ 1.0，0.1 分桶）
      '.mp-qbars{display:flex;align-items:flex-end;gap:5px;height:96px;margin:6px 0 2px}',
      // 处理流水线
      '.mp-pipe{display:flex;align-items:stretch;margin:8px 0 12px}',
      '.mp-pipe-cell{display:flex;align-items:center;flex:1;min-width:0}',
      '.mp-pipe-arrow{flex:none;color:var(--dsw-alias-label-tertiary);font-size:13px;padding:0 5px;opacity:.6}',
      '.mp-pipe-node{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:2px;',
      'padding:10px 4px 9px;border-radius:10px;background:var(--dsw-alias-fill-l2,rgba(128,128,128,.07));',
      'border:.5px solid var(--dsw-alias-border-l2);transition:background .15s}',
      '.mp-pipe-node:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.mp-pipe-dot{width:6px;height:6px;border-radius:50%;margin-bottom:2px;flex:none}',
      '.mp-pipe-n{font-size:16px;font-weight:650;line-height:1.1;font-variant-numeric:tabular-nums;',
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}',
      '.mp-pipe-l{font-size:10px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      '.mp-pipe-del{display:flex;align-items:baseline;gap:7px;font-size:10.5px;',
      'color:var(--dsw-alias-label-secondary);padding:7px 9px;border-radius:8px;',
      'background:rgba(192,57,43,.07);border:.5px dashed rgba(192,57,43,.32);font-variant-numeric:tabular-nums}',
      '.mp-pipe-del b{color:#e05252;font-weight:650}',
      '.mp-pipe-note{margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:10px}',
      '.mp-qbar{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;',
      'height:100%;gap:3px;min-width:0}',
      '.mp-qbar i{width:100%;border-radius:3px 3px 0 0;min-height:2px;',
      'background:linear-gradient(180deg,var(--mp-accent,#4d6bfe),color-mix(in srgb,var(--mp-accent,#4d6bfe) 28%,transparent))}',
      '.mp-qbar-x{font-size:9px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;height:10px}',

      // 遗忘曲线
      '.mp-curve-legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.mp-curve-leg{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%}',
      '.mp-curve-leg i{width:7px;height:7px;border-radius:2px;flex:none}',

      // 记忆库切换
      '.mp-stores{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 2px;align-items:center}',
      '.mp-stores-label{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-right:2px}',
      '.mp-store{border:.5px solid var(--dsw-alias-border-l2);background:transparent;border-radius:999px;',
      'padding:2px 10px;font:inherit;font-size:11.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;outline:none;transition:all .15s}',
      '.mp-store:hover{border-color:var(--mp-blue);color:var(--dsw-alias-label-primary)}',
      '.mp-store.on{background:color-mix(in srgb,var(--mp-accent,#4d6bfe) 16%,transparent);',
      'border-color:var(--mp-accent,var(--mp-blue));color:var(--dsw-alias-label-primary)}',

      // 存档快照
      '.mp-snaps{margin-top:14px;border-top:.5px solid var(--dsw-alias-border-l2);padding-top:12px}',
      '.mp-snaps-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;',
      'font-size:11.5px;color:var(--dsw-alias-label-secondary)}',
      '.mp-snap{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:7px;font-size:11.5px;min-width:0}',
      '.mp-snap:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.mp-snap-name{flex:none;max-width:130px;font-weight:600;color:var(--dsw-alias-label-primary);',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.mp-snap-meta{flex:1;min-width:0;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.mp-mode-desc{flex:1;min-width:0;font-size:11px;color:var(--dsw-alias-label-tertiary);',
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0 2px}',
      '@media (max-width:1440px){.mp-mode-desc{display:none}}',

      // 档位行右侧：今日写入配额
      '.mp-quota{position:relative;margin-left:auto;margin-right:10px;display:flex;align-items:center;gap:9px;flex:none;',
      'font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.mp-quota-label{font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.mp-qhelpbox{position:absolute;right:0;top:100%;margin-top:9px;width:290px;z-index:30;',
      'background:var(--dsw-alias-bg-layer-1,#16181d);border:.5px solid var(--dsw-alias-border-l2);',
      'border-radius:10px;padding:10px 12px;font-size:11.5px;line-height:1.7;text-align:left;',
      'color:var(--dsw-alias-label-secondary);box-shadow:0 12px 36px rgba(0,0,0,.45)}',
      '.mp-qhelpbox b{display:block;color:var(--dsw-alias-label-primary);font-size:12px;margin-bottom:5px}',

      // 命中率迷你分布
      '.mp-hitdist{display:flex;align-items:center;gap:7px;flex:none;margin-right:12px;',
      'font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.mp-hitdist-bars{display:flex;align-items:flex-end;gap:2px;height:18px}',
      '.mp-hitdist-bars i{width:4px;border-radius:1px;background:var(--mp-accent,#4d6bfe);opacity:.75;min-height:2px;display:block}',
      '.mp-hitdist-val{color:var(--dsw-alias-label-secondary);font-weight:600}',

      // 自学习控制
      '.mp-sl-wrap{position:relative;flex:none;margin-right:12px}',
      '.mp-sl-btn{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;',
      'border:.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);',
      'font:inherit;font-size:11px;cursor:pointer;outline:none;transition:all .15s}',
      '.mp-sl-btn:hover{border-color:var(--mp-accent,#4d6bfe);color:var(--dsw-alias-label-primary)}',
      '.mp-sl-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary);opacity:.5}',
      '.mp-sl-dot.on{background:#35a56b;opacity:1;box-shadow:0 0 6px rgba(53,165,107,.7)}',
      '.mp-sl-panel{position:absolute;right:0;top:100%;margin-top:9px;width:330px;z-index:30;',
      'background:var(--dsw-alias-bg-layer-1,#16181d);border:.5px solid var(--dsw-alias-border-l2);',
      'border-radius:11px;padding:12px 14px;box-shadow:0 14px 40px rgba(0,0,0,.45);text-align:left}',
      '.mp-sl-row{display:flex;align-items:center;gap:9px;font-size:11.5px;color:var(--dsw-alias-label-secondary);margin-bottom:9px}',
      '.mp-sl-row input[type=range]{flex:1;min-width:0;accent-color:var(--mp-accent,#4d6bfe)}',
      '.mp-switch{width:34px;height:19px;border-radius:999px;border:0;background:rgba(128,128,128,.35);',
      'position:relative;cursor:pointer;outline:none;margin-left:auto;transition:background .15s}',
      '.mp-switch i{position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:#fff;transition:left .15s}',
      '.mp-switch.on{background:#35a56b}',
      '.mp-switch.on i{left:17px}',
      '.mp-sl-last{font-size:11px;color:var(--dsw-alias-label-tertiary);margin:6px 0;font-variant-numeric:tabular-nums}',
      '.mp-sl-sep{height:1px;background:var(--dsw-alias-border-l2);margin:10px 0}',
      '.mp-sl-panel .mp-sl-row{margin-bottom:6px}',
      '.mp-sl-hist{display:flex;flex-direction:column;gap:3px;margin-top:6px;max-height:110px;overflow-y:auto}',
      '.mp-sl-hist div{font-size:10.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      // 回溯弹层的小分段按钮
      '.mp-seg2{display:inline-flex;gap:3px;flex:1;min-width:0}',
      '.mp-seg2-i{flex:1;min-width:0;border:.5px solid var(--dsw-alias-border-l2);background:transparent;',
      'color:var(--dsw-alias-label-tertiary);font:inherit;font-size:10.5px;height:22px;padding:0 6px;',
      'border-radius:6px;cursor:pointer;outline:none;white-space:nowrap;transition:all .12s}',
      '.mp-seg2-i:hover{color:var(--dsw-alias-label-primary)}',
      '.mp-seg2-i.on{background:color-mix(in srgb,var(--mp-accent,#4d6bfe) 20%,transparent);',
      'border-color:var(--mp-accent,#4d6bfe);color:var(--dsw-alias-label-primary)}',
      '.mp-ingest-act{display:flex;margin:10px 0 4px}',
      '.mp-ingest-act .mp-btn{flex:1;justify-content:center}',
      '.mp-sl-logrow{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:8px}',
      '.mp-link{background:none;border:0;color:var(--mp-accent,#4d6bfe);font:inherit;font-size:11px;cursor:pointer;',
      'padding:0;text-decoration:underline;outline:none}',
      '.mp-link:hover{filter:brightness(1.2)}',
      '.mp-sl-logbox{margin:6px 0 0;padding:7px 9px;background:rgba(0,0,0,.28);border-radius:7px;',
      'font-family:ui-monospace,Consolas,monospace;font-size:10px;line-height:1.55;max-height:130px;',
      'overflow:auto;white-space:pre-wrap;color:var(--dsw-alias-label-tertiary);word-break:break-all}',
      '.mp-quota b{color:var(--dsw-alias-label-primary);font-weight:600}',
      '.mp-quota-bar{width:76px;height:4px;border-radius:999px;overflow:hidden;',
      'background:var(--dsw-alias-fill-l2,rgba(128,128,128,.16))}',
      '.mp-quota-bar i{display:block;height:100%;border-radius:999px;background:var(--mp-accent,#4d6bfe);transition:width .3s}',
      '.mp-quota.over b{color:#e0a33e}',
      '.mp-quota.over .mp-quota-bar i{background:#e0a33e}',

      // 档位下面：每个档位下的对话数量
      '.mp-ms-row{display:flex;align-items:center;gap:7px;margin:-6px 0 2px;flex-wrap:wrap;font-size:11px}',
      '.mp-ms-label{color:var(--dsw-alias-label-tertiary);flex:none;margin-right:2px}',
      '.mp-ms{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;',
      'background:var(--dsw-alias-fill-l2,rgba(128,128,128,.08));color:var(--dsw-alias-label-secondary);',
      'font-variant-numeric:tabular-nums;line-height:16px}',
      '.mp-ms i{width:6px;height:6px;border-radius:50%;flex:none}',
      '.mp-ms b{font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.mp-ms.zero{opacity:.45}',
      '.mp-ms.total{background:transparent;border:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary)}',
      '.mp-scope{flex:none;height:27px;padding:0 11px;border:.5px solid var(--dsw-alias-border-l2);border-radius:999px;',
      'background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer;outline:none;transition:all .15s}',
      '.mp-scope:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.mp-mode-msg{font-size:11.5px;color:#e05252;margin:-10px 0 12px}',

      '.mp-kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin-bottom:16px}',
      '@media (max-width:1280px){.mp-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}',
      '@media (max-width:640px){.mp-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}',
      '.mp-kpi{position:relative;background:var(--dsw-alias-fill-l2,rgba(128,128,128,.07));border-radius:12px;',
      'padding:12px 14px 11px;min-width:0;overflow:hidden;transition:background .15s}',
      '.mp-kpi:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.mp-kpi::before{content:"";position:absolute;left:0;top:12px;bottom:12px;width:2.5px;border-radius:2px;background:var(--mp-accent,transparent);opacity:.9}',
      '.mp-kpi-n{font-size:23px;font-weight:650;line-height:1.15;font-variant-numeric:tabular-nums;white-space:nowrap;',
      'overflow:hidden;text-overflow:ellipsis;letter-spacing:-.3px}',
      '.mp-kpi-l{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',

      '.mp-layout{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:16px;align-items:stretch}',
      '@media (max-width:1080px){.mp-layout{grid-template-columns:minmax(0,1fr)}}',
      '.mp-col{display:flex;flex-direction:column;gap:16px;min-width:0}',
      '.mp-col.end{justify-content:space-between}',

      '.mp-card{background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l2);',
      'border-radius:14px;padding:15px 17px 17px;min-width:0;transition:border-color .15s;position:relative}',
      '.mp-card:hover{border-color:var(--dsw-alias-border-l3,rgba(128,128,128,.35))}',
      '.mp-card.grow{flex:1;display:flex;flex-direction:column}',
      '.mp-card.grow .mp-note{margin-top:auto}',
      '.mp-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:13px}',
      '.mp-card-title{font-size:12.5px;font-weight:600;line-height:18px;display:flex;align-items:center;gap:7px}',
      '.mp-card-title svg{opacity:.55;flex:none}',
      '.mp-card-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}',

      '.mp-donut-wrap{display:flex;align-items:center;gap:20px}',
      '@media (max-width:760px){.mp-donut-wrap{flex-direction:column;align-items:stretch}}',
      '.mp-donut{flex:none;position:relative;display:flex;align-items:center;justify-content:center}',
      '.mp-donut svg{display:block}',
      '.mp-donut-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none}',
      '.mp-donut-n{font-size:26px;font-weight:650;line-height:1;font-variant-numeric:tabular-nums;letter-spacing:-.5px}',
      '.mp-donut-l{font-size:10.5px;color:var(--dsw-alias-label-tertiary);margin-top:4px}',
      '.mp-legend{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px 18px;flex:1;min-width:0}',
      '@media (max-width:560px){.mp-legend{grid-template-columns:1fr}}',
      '.mp-leg{display:flex;align-items:center;gap:8px;padding:4px 6px;border-radius:7px;min-width:0}',
      '.mp-leg:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.mp-leg.zero{opacity:.4}',
      '.mp-leg-dot{width:8px;height:8px;border-radius:2.5px;flex:none}',
      '.mp-leg-name{color:var(--dsw-alias-label-secondary);font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.mp-leg-n{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;text-align:right}',
      '.mp-leg-pct{width:34px;font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;text-align:right;flex:none}',

      '.mp-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1px;max-height:268px;overflow-y:auto;',
      'scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}',
      '.mp-list::-webkit-scrollbar{width:8px}',
      '.mp-list::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:999px;border:2px solid transparent;background-clip:content-box}',
      '.mp-row{display:flex;flex-direction:column;gap:1px;padding:5px 7px;border-radius:7px;min-width:0;cursor:pointer}',
      '.mp-row:hover{background:rgba(128,128,128,.06)}',
      '.mp-row.open{background:rgba(128,128,128,.09)}',
      '.mp-row-full{font-size:11px;color:var(--dsw-alias-label-secondary);padding-left:14px;line-height:1.65;',
      'white-space:pre-wrap;word-break:break-word;margin-top:4px;max-height:280px;overflow:auto}',
      '.mp-row-main{display:flex;align-items:baseline;gap:8px;min-width:0}',
      '.mp-row-sub{font-size:10.5px;color:var(--dsw-alias-label-tertiary);padding-left:14px;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.5}',
      '.mp-row:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.mp-row-dot{width:6px;height:6px;border-radius:50%;flex:none;align-self:center;opacity:.85}',
      '.mp-row-id{color:var(--dsw-alias-label-tertiary);font-size:11px;font-variant-numeric:tabular-nums;flex:none;width:38px}',
      '.mp-row-title{flex:1;min-width:0;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.mp-row-ago{font-size:11px;color:var(--dsw-alias-label-tertiary);flex:none;font-variant-numeric:tabular-nums}',
      '.mp-row-tag{font-size:10px;color:var(--dsw-alias-label-tertiary);border:.5px solid var(--dsw-alias-border-l2);',
      'border-radius:999px;padding:0 6px;line-height:15px;flex:none}',
      '.mp-empty{color:var(--dsw-alias-label-tertiary);font-size:12px;padding:8px 6px;line-height:1.7}',
      '.mp-note{margin-top:12px;padding:9px 11px;border-radius:9px;background:var(--dsw-alias-fill-l2,rgba(128,128,128,.07));',
      'color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:1.6}',

      '.mp-input{width:100%;height:32px;border:.5px solid var(--dsw-alias-border-l2);border-radius:9px;',
      'background:var(--dsw-alias-fill-l2,rgba(128,128,128,.07));color:var(--dsw-alias-label-primary);',
      'font:inherit;font-size:12px;padding:0 11px;outline:none;transition:border-color .15s,background .15s}',
      '.mp-input:focus{border-color:var(--mp-accent,var(--mp-blue));background:transparent}',
      '.mp-input::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.mp-ex{display:flex;flex-wrap:wrap;gap:6px;margin-top:11px}',
      '.mp-ex-btn{border:.5px solid var(--dsw-alias-border-l2);background:transparent;border-radius:999px;',
      'padding:2px 10px;font:inherit;font-size:11.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;outline:none;transition:all .15s}',
      '.mp-ex-btn:hover{border-color:var(--mp-blue);color:var(--dsw-alias-label-primary)}',
      '.mp-prev{display:flex;flex-direction:column;gap:7px;margin-top:10px;max-height:250px;overflow-y:auto}',
      '.mp-hit{border:.5px solid var(--dsw-alias-border-l2);border-radius:9px;padding:8px 10px;min-width:0;transition:border-color .15s}',
      '.mp-hit:hover{border-color:var(--mp-blue)}',
      '.mp-hit-head{display:flex;align-items:baseline;gap:6px;min-width:0}',
      '.mp-hit-title{font-size:12px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.mp-hit-score{font-size:10.5px;color:var(--mp-blue);font-variant-numeric:tabular-nums;flex:none;background:rgba(77,107,254,.12);',
      'border-radius:999px;padding:0 6px;line-height:15px}',
      '.mp-hit-body{font-size:11px;color:var(--dsw-alias-label-secondary);margin-top:3px;line-height:1.55;',
      'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',

      // 对话检索（未沉淀）
      '.mp-conv{margin-top:10px;border-top:.5px dashed var(--dsw-alias-border-l2);padding-top:8px}',
      '.mp-conv-head{font-size:10.5px;color:var(--dsw-alias-label-tertiary);text-align:center;margin-bottom:6px}',
      '.mp-conv-row{display:flex;align-items:baseline;gap:6px;font-size:10.5px;padding:2px 0;min-width:0}',
      '.mp-conv-sess{flex:none;color:var(--mp-accent,#4d6bfe);font-variant-numeric:tabular-nums}',
      '.mp-conv-text{flex:1;min-width:0;color:var(--dsw-alias-label-tertiary);overflow:hidden;',
      'text-overflow:ellipsis;white-space:nowrap}',
      '.mp-conv-score{flex:none;color:var(--dsw-alias-label-tertiary);opacity:.7}',

      // 四通道
      '.mp-ch-list{display:flex;flex-direction:column;gap:7px;margin-bottom:11px}',
      '.mp-ch-row{display:flex;align-items:baseline;gap:8px;font-size:11.5px;min-width:0}',
      '.mp-ch-dot{width:6px;height:6px;border-radius:50%;flex:none;align-self:center}',
      '.mp-ch-name{flex:none;width:32px;color:var(--dsw-alias-label-secondary)}',
      '.mp-ch-main{flex:none;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;font-size:11.5px}',
      '.mp-ch-latest{flex:1;min-width:0;color:var(--dsw-alias-label-tertiary);font-size:10.5px;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}',
      '.mp-ch-meta{border-top:.5px solid var(--dsw-alias-border-l2);padding-top:9px;display:flex;',
      'flex-direction:column;gap:4px;font-size:10.5px;color:var(--dsw-alias-label-tertiary);line-height:1.5}',
      '.mp-ch-scene{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;font-size:10.5px;',
      'color:var(--dsw-alias-label-tertiary);margin-bottom:9px;font-variant-numeric:tabular-nums}',
      '.mp-ch-scene-l{color:var(--dsw-alias-label-secondary)}',
      '.mp-ch-you{color:var(--dsw-alias-label-secondary)}',
      '.mp-ch-you.warn{color:#e0a33e;font-weight:600}',
      '.mp-ch-compress{color:inherit}',
      '.mp-ch-compress.warn{color:#e0a33e}',
      '.mp-ch-row.clickable{cursor:pointer;border-radius:6px;padding:2px 4px;margin:-2px -4px;transition:background .12s}',
      '.mp-ch-row.clickable:hover{background:rgba(128,128,128,.1)}',
      '.mp-ch-clickable{cursor:pointer;text-decoration:underline dotted;text-underline-offset:2px}',
      '.mp-ch-clickable:hover{color:var(--dsw-alias-label-primary)}',
      '.mp-ch-panel{margin-top:10px;border-top:.5px dashed var(--dsw-alias-border-l2);padding-top:9px}',
      '.mp-ch-panel-head{display:flex;align-items:center;justify-content:space-between;gap:10px;',
      'font-size:10.5px;color:var(--dsw-alias-label-tertiary);margin-bottom:8px}',
      '.mp-dec-list{display:flex;flex-direction:column;gap:9px;max-height:300px;overflow:auto}',
      '.mp-dec{padding:6px 0;border-bottom:.5px solid rgba(128,128,128,.12)}',
      '.mp-dec:last-child{border-bottom:0}',
      '.mp-dec-t{font-size:11px;font-weight:600;color:var(--dsw-alias-label-primary);margin-bottom:3px}',
      '.mp-dec-k{font-size:10.5px;color:var(--dsw-alias-label-tertiary);line-height:1.55;margin-top:2px}',
      '.mp-dec-k i{font-style:normal;color:var(--dsw-alias-label-secondary);margin-right:6px;',
      'display:inline-block;min-width:26px;opacity:.75}',

      '.mp-kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px 12px;font-size:12px;margin:0}',
      '.mp-kv dt{color:var(--dsw-alias-label-tertiary);font-size:11.5px;white-space:nowrap}',
      '.mp-kv dd{margin:0;text-align:right;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',

      '.mp-file{display:flex;gap:8px;align-items:baseline;padding:6px 7px;border-radius:7px;font-size:11.5px;min-width:0}',
      '.mp-file:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.mp-file-dot{width:6px;height:6px;border-radius:50%;flex:none;align-self:center}',
      '.mp-file-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}',
      '.mp-file-meta{color:var(--dsw-alias-label-tertiary);font-size:10.5px;font-variant-numeric:tabular-nums;flex:none}',

      '.mp-cand{display:flex;gap:9px;align-items:center;padding:5px 6px;border-radius:7px;font-size:12px;min-width:0}',
      '.mp-cand:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.mp-cand-term{width:52px;flex:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.mp-cand-bar{flex:1;min-width:24px;height:4px;border-radius:999px;background:var(--dsw-alias-fill-l2,rgba(128,128,128,.16));overflow:hidden}',
      '.mp-cand-fill{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,var(--mp-blue),var(--mp-violet))}',
      '.mp-cand-score{width:34px;flex:none;text-align:right;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:11.5px}',
      '.mp-cand-tag{font-size:10px;color:var(--dsw-alias-label-tertiary);border:.5px solid var(--dsw-alias-border-l2);',
      'border-radius:999px;padding:0 5px;line-height:14px;flex:none}',
      '.mp-cand-tag.on{color:#35a56b;border-color:rgba(53,165,107,.45)}',
      '.mp-cand-rules{font-size:10.5px;color:var(--dsw-alias-label-tertiary);margin:2px 0 8px;line-height:1.5}',
      '.mp-cand-reason{font-size:10px;color:var(--dsw-alias-label-tertiary);flex:none;max-width:84px;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',

      // 命令速查
      '.mp-tips{display:flex;flex-direction:column;gap:7px;font-size:11.5px;line-height:1.55}',
      '.mp-tip{display:flex;gap:8px;align-items:baseline;min-width:0}',
      '.mp-tip code{flex:none;font-family:ui-monospace,Consolas,"Cascadia Mono",monospace;font-size:10.5px;',
      'color:var(--mp-accent,#4d6bfe);background:var(--dsw-alias-fill-l2,rgba(128,128,128,.1));',
      'border-radius:5px;padding:1px 6px;white-space:nowrap}',
      '.mp-tip span{color:var(--dsw-alias-label-tertiary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',

      '.mp-foot{margin-top:18px;display:flex;justify-content:space-between;gap:10px;',
      'font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.mp-err{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7;word-break:break-all}',
    ].join('')

    function useStyles() {
      React.useEffect(() => {
        const tagId = '@local/dsh-memory-panel/styles'
        const old = document.querySelector('style[data-plugin-css="' + tagId + '"]')
        if (old) old.remove()
        const tag = document.createElement('style')
        tag.dataset.plugin = '@local/dsh-memory-panel'
        tag.dataset.pluginCss = tagId
        tag.textContent = CSS
        document.head.appendChild(tag)
      }, [])
    }

    const LEVELS = ['off', 'low', 'high', 'max', 'ultra']
    // 档位 → 信号格数 / 说明（与 memory.mjs 的 LEVEL_PROFILE 对齐）
    const SIG_LEVELS = { off: 0, low: 1, high: 2, max: 3, ultra: 4 }
    const MODE_COLOR = { off: '#8b93a1', low: '#2fa8c7', high: '#4d6bfe', max: '#a06bfe', ultra: '#d95d7f' }
    const LEVEL_RECALL = { off: 0, low: 2, high: 4, max: 6, ultra: 8 }
    const LEVEL_DESC = {
      off: '不注入、不自动写，工具仍可用',
      low: '召回 top2 · 300 字短横幅',
      high: '召回 top4 · 含联想与时间线',
      max: '召回 top6 · 开启自动沉淀',
      ultra: '召回 top8 · 全量 + 候选沉淀',
    }

    /** 信号格：0-4 根逐渐升高的竖条 */
    function Signal(level) {
      const n = SIG_LEVELS[level] || 0
      return h('span', { className: 'mp-sig' }, [0, 1, 2, 3].map((i) =>
        h('i', { key: i, className: i < n ? 'on' : '', style: { height: (4 + i * 3) + 'px' } })))
    }
    const LAYER_ORDER = ['fact', 'log', 'task', 'profile', 'project', 'rules']
    const LAYER_LABEL = { fact: '事实', log: '流水', task: '任务', profile: '画像', project: '项目', rules: '规则' }
    const LAYER_COLOR = {
      fact: '#4d6bfe', log: '#2fa8c7', task: '#e0a33e',
      profile: '#a06bfe', project: '#35a56b', rules: '#d95d7f',
    }
    const EXTRA_COLORS = ['#8b93a1', '#7c8aa5', '#9a8c7a']

    function layerList(layers) {
      const map = {}
      ;(layers || []).forEach((x) => { map[x.layer] = x.n })
      const order = LAYER_ORDER.slice()
      ;(layers || []).forEach((x) => {
        if (x.n > 0 && order.indexOf(x.layer) < 0) order.push(x.layer)
      })
      return { map, order }
    }

    function colorOf(layer, order) {
      if (LAYER_COLOR[layer]) return LAYER_COLOR[layer]
      const i = order.indexOf(layer)
      return EXTRA_COLORS[Math.abs(i) % EXTRA_COLORS.length]
    }

    function pct(n, total) {
      if (!total || n <= 0) return '—'
      const s = (n / total) * 100
      if (s < 0.5) return '<1%'
      return Math.round(s) + '%'
    }

    function ago(iso) {
      // 兼容 ISO 字符串、毫秒数字、空值（后端 lastAt 可能是毫秒数）
      const t = typeof iso === 'number' ? iso : Date.parse(iso || '')
      if (!isFinite(t)) return ''
      const d = Math.max(0, Date.now() - t)
      const m = Math.floor(d / 60000)
      if (m < 1) return '刚刚'
      if (m < 60) return m + ' 分钟前'
      const hr = Math.floor(m / 60)
      if (hr < 24) return hr + ' 小时前'
      return Math.floor(hr / 24) + ' 天前'
    }

    function hhmmss(iso) {
      const t = Date.parse(iso || '')
      if (!isFinite(t)) return '--:--:--'
      const d = new Date(t)
      const p = (n) => String(n).padStart(2, '0')
      return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
    }

    function bytes(n) {
      const v = Number(n) || 0
      if (v < 1024) return v + ' B'
      if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB'
      return (v / 1024 / 1024).toFixed(2) + ' MB'
    }

    function scopeCount(stats, name) {
      const row = ((stats && stats.scope) || []).find((x) => x.scope === name)
      return row ? row.n : 0
    }

    function normLevel(v) {
      if (v === 'auto' || LEVELS.indexOf(v) < 0) return 'high'
      return v
    }

    function currentSessionId() {
      try {
        const raw = localStorage.getItem('dsh.sessions.current')
        if (!raw) return ''
        const o = JSON.parse(raw)
        return String((o && o.sessionId) || '')
      } catch { return '' }
    }

    /** 线性图标集（16px，stroke=currentColor） */
    const ICONS = {
      layers: ['M12 3 3 7.5l9 4.5 9-4.5L12 3Z', 'M3 12.5 12 17l9-4.5', 'M3 17.5 12 22l9-4.5'],
      list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
      archive: ['M3 7v13a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V7', 'M2 3h20v4H2z', 'M10 11h4'],
      search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z', 'M21 21l-4.3-4.3'],
      database: ['M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3Z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
      spark: ['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'M5.6 5.6l2.8 2.8', 'M15.6 15.6l2.8 2.8', 'M18.4 5.6l-2.8 2.8', 'M8.4 15.6l-2.8 2.8'],
    }

    function Icon(name, size) {
      const paths = ICONS[name] || ICONS.layers
      const s = size || 15
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      }, paths.map((d, i) => h('path', { key: i, d })))
    }

    function MemoryIcon(props) {
      const active = props && props.active
      const size = (props && props.size) || 16
      try {
        return h('svg', {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
          stroke: active ? '#4d6bfe' : 'currentColor',
          strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        }, ICONS.layers.map((d, i) => h('path', { key: i, d })))
      } catch {
        return h('span', null, '◍')
      }
    }

    function CardHead(icon, title, meta) {
      return h('div', { className: 'mp-card-head', key: 'h' }, [
        h('span', { className: 'mp-card-title', key: 't' }, [Icon(icon, 15), title]),
        meta ? h('span', { className: 'mp-card-meta', key: 'm' }, meta) : null,
      ])
    }

    function Kpi(n, label, accent) {
      return h('div', { className: 'mp-kpi', key: label, style: { '--mp-accent': accent || 'transparent' } }, [
        h('div', { className: 'mp-kpi-n', key: 'n' }, String(n)),
        h('div', { className: 'mp-kpi-l', key: 'l' }, label),
      ])
    }

    /** 记忆强度档位说明（与 memory.mjs 的 LEVEL_PROFILE 对齐） */
    // 与 memory.mjs 的 LEVEL_PROFILE 对齐：distillTurns = low 6 / high 3 / max 2 / ultra 1
    const LEVEL_META = {
      off: '召回 0 · 不蒸馏',
      low: '召回 2 · 蒸馏 6 轮',
      high: '召回 4 · 蒸馏 3 轮',
      max: '召回 6 · 蒸馏 2 轮',
      ultra: '召回 8 · 每轮蒸馏',
    }
    const CURVE_COLORS = ['#4d6bfe', '#2fa8c7', '#e0a33e', '#a06bfe', '#35a56b']
    // 线型：importance 相近时曲线会重合，靠 dash 区分
    const CURVE_DASH = ['', '7 4', '2 4', '9 3 2 3', '1 5']

    /** 遗忘曲线：top5 记忆 30 天 strength（每 5 天一点） */
    function CurveChart(items) {
      const W = 640
      const H = 190
      const P = 30
      const first = (items[0] && items[0].points) || []
      const n = Math.max(1, first.length - 1)
      // points 可能是数字数组（后端返回）也可能是 {strength,t} 对象数组，两种都兼容
      const valOf = (pt) => (typeof pt === 'number' ? pt : (pt && pt.strength))
      const labOf = (pt) => (pt && typeof pt === 'object' && pt.t) ? String(pt.t) : ''
      const xOf = (i) => P + (i / n) * (W - P * 2)
      const yOf = (v) => H - P - Math.max(0, Math.min(1, Number(v) || 0)) * (H - P * 2)
      const grid = [0, 0.25, 0.5, 0.75, 1].map((v, k) => h('line', {
        key: 'g' + k, x1: P, x2: W - P, y1: yOf(v), y2: yOf(v),
        stroke: 'rgba(128,128,128,.18)', strokeDasharray: '3 5', strokeWidth: 1,
      }))
      const yLabels = [0, 0.5, 1].map((v, k) => h('text', {
        key: 'yl' + k, x: 6, y: yOf(v) + 3, fontSize: 9,
        fill: 'var(--dsw-alias-label-tertiary)',
      }, String(v)))
      const lines = items.map((it, k) => h('polyline', {
        key: 'p' + k, fill: 'none', stroke: CURVE_COLORS[k % CURVE_COLORS.length],
        strokeWidth: 2, strokeLinejoin: 'round', strokeLinecap: 'round', opacity: 0.95,
        strokeDasharray: CURVE_DASH[k % CURVE_DASH.length] || undefined,
        points: (it.points || []).map((pt, i) => xOf(i) + ',' + yOf(valOf(pt))).join(' '),
      }, h('title', { key: 'tt' },
        '#' + it.id + ' ' + (it.title || '') +
        (it.layer ? ' · ' + (LAYER_LABEL[it.layer] || it.layer) : '') +
        ' · importance ' + Number(it.importance || 0).toFixed(2))))
      const dots = items.flatMap((it, k) => (it.points || []).map((pt, i) => h('circle', {
        key: 'd' + k + '-' + i, cx: xOf(i), cy: yOf(valOf(pt)), r: 2.4,
        fill: CURVE_COLORS[k % CURVE_COLORS.length],
      })))
      const xLabels = first.map((pt, i) => h('text', {
        key: 'xl' + i, x: xOf(i), y: H - 8, textAnchor: 'middle', fontSize: 9,
        fill: 'var(--dsw-alias-label-tertiary)',
      }, labOf(pt).slice(5)))
      return h('svg', {
        key: 'curve', viewBox: '0 0 ' + W + ' ' + H, width: '100%', style: { height: '172px', display: 'block' },
      }, [...grid, ...yLabels, ...lines, ...dots, ...xLabels])
    }

    /** 环形图：六色分段 + 中心总数 */
    function Donut(segments, total, size) {
      const S = size || 138
      const R = 54
      const C = 2 * Math.PI * R
      const gap = 2.5
      let acc = 0
      const arcs = segments.map((s) => {
        const len = Math.max(0, (s.n / total) * C - gap)
        const el = h('circle', {
          key: 'a' + s.key, cx: 69, cy: 69, r: R, fill: 'none', stroke: s.color,
          strokeWidth: 15, strokeDasharray: len + ' ' + (C - len), strokeDashoffset: -acc,
          transform: 'rotate(-90 69 69)', strokeLinecap: 'butt',
        })
        acc += (s.n / total) * C
        return el
      })
      return h('div', { className: 'mp-donut', key: 'donut' }, [
        h('svg', { key: 'svg', width: S, height: S, viewBox: '0 0 138 138' }, [
          h('circle', {
            key: 'bg', cx: 69, cy: 69, r: R, fill: 'none',
            stroke: 'var(--dsw-alias-fill-l2, rgba(128,128,128,.14))', strokeWidth: 15,
          }),
          ...arcs,
        ]),
        h('div', { className: 'mp-donut-center', key: 'c' }, [
          h('div', { className: 'mp-donut-n', key: 'n' }, String(total)),
          h('div', { className: 'mp-donut-l', key: 'l' }, '条记忆'),
        ]),
      ])
    }

    function Panel() {
      useStyles()
      const [stats, setStats] = React.useState(null)
      const [lib, setLib] = React.useState(null)
      const [mstats, setMstats] = React.useState(null)
      const [curve, setCurve] = React.useState(null)
      const [curveHelp, setCurveHelp] = React.useState(false)
      const [quotaHelp, setQuotaHelp] = React.useState(false)
      const [sl, setSl] = React.useState(null)
      const [cands, setCands] = React.useState(null)
      const [modeInfo, setModeInfo] = React.useState(null)
      const [ch, setCh] = React.useState(null)
      const [chPanel, setChPanel] = React.useState(null)
      const [chData, setChData] = React.useState(null)
      const [expanded, setExpanded] = React.useState(null)
      const [sdays, setSdays] = React.useState(null)
      const [sdaysOpen, setSdaysOpen] = React.useState(false)
      const [ingestOpen, setIngestOpen] = React.useState(false)
      const [ingestMode, setIngestMode] = React.useState('session')
      const [ingestTime, setIngestTime] = React.useState('today')
      const [ingestBusy, setIngestBusy] = React.useState(false)
      const [ingestMsg, setIngestMsg] = React.useState('')
      const [dreamMin, setDreamMin] = React.useState(null)
      // 开发者模式：连点标题左侧小圆 5 次解锁（2 秒窗口），本地持久
      const [devMode, setDevMode] = React.useState(false)
      const [devData, setDevData] = React.useState(null)
      const devTap = React.useRef({ n: 0, t: 0 })
      React.useEffect(() => {
        try { if (window.localStorage.getItem('dsh-mem-dev') === '1') setDevMode(true) } catch { /* ignore */ }
      }, [])
      const onDevTap = React.useCallback(() => {
        const now = Date.now()
        const st = devTap.current
        if (now - st.t > 2000) st.n = 0
        st.t = now
        st.n += 1
        if (st.n >= 5) {
          st.n = 0
          setDevMode(true)
          try { window.localStorage.setItem('dsh-mem-dev', '1') } catch { /* ignore */ }
        }
      }, [])
      const exitDev = React.useCallback(() => {
        setDevMode(false)
        try { window.localStorage.removeItem('dsh-mem-dev') } catch { /* ignore */ }
      }, [])
      const [slOpen, setSlOpen] = React.useState(false)
      const [slLog, setSlLog] = React.useState(null)
      const [stores, setStores] = React.useState(null)
      const [snaps, setSnaps] = React.useState(null)
      const [storeMsg, setStoreMsg] = React.useState('')
      const [err, setErr] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [sid, setSid] = React.useState(() => currentSessionId())
      const [modeMsg, setModeMsg] = React.useState('')
      const [q, setQ] = React.useState('')
      const [hits, setHits] = React.useState(null)
      const [conv, setConv] = React.useState(null)
      const [hitBusy, setHitBusy] = React.useState(false)
      const [hitErr, setHitErr] = React.useState('')

      const load = React.useCallback((fresh) => {
        const query = sid ? '?session=' + encodeURIComponent(sid) + (fresh ? '&fresh=1' : '') : (fresh ? '?fresh=1' : '')
        setBusy(true)
        fetch('/dsh-memory-panel/stats.json' + query)
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) { setStats(s); setErr('') } else setErr(String((s && s.error) || 'stats 读取失败')) })
          .catch((e) => setErr(String(e)))
          .finally(() => setBusy(false))
        fetch('/dsh-memory-panel/library')
          .then((r) => r.json())
          .then((l) => { if (l && l.ok) setLib(l) })
          .catch(() => { /* 旧 host 没有 library */ })
        fetch('/dsh-memory-panel/mode-stats')
          .then((r) => r.json())
          .then((m) => { if (m && m.ok) setMstats(m) })
          .catch(() => { /* 旧 host 没有 mode-stats */ })
        fetch('/dsh-memory-panel/curve')
          .then((r) => r.json())
          .then((c) => { if (c && c.ok) setCurve(c) })
          .catch(() => { /* 旧 host 没有 curve */ })
        fetch('/dsh-memory-panel/stores')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setStores(s) })
          .catch(() => { /* 旧 host 没有 stores */ })
        fetch('/dsh-memory-panel/snapshot/list')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setSnaps(s) })
          .catch(() => { /* 旧 host 没有 snapshot */ })
        fetch('/dsh-memory-panel/selflearn')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setSl(s) })
          .catch(() => { /* 旧 host 没有 selflearn */ })
        fetch('/dsh-memory-panel/candidates?limit=300')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setCands(s) })
          .catch(() => { /* 旧 host 没有 candidates */ })
        fetch('/dsh-memory-panel/mode')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setModeInfo(s) })
          .catch(() => { /* ignore */ })
        fetch('/dsh-memory-panel/sessions-days')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setSdays(s.days) })
          .catch(() => { /* ignore */ })
        fetch('/dsh-memory-panel/dream')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setDreamMin(s.minutes) })
          .catch(() => { /* ignore */ })
        fetch('/dsh-memory-panel/channels')
          .then((r) => r.json())
          .then((s) => { if (s && s.ok) setCh(s) })
          .catch(() => { /* 旧 host 没有 channels */ })
      }, [sid])

      const postMode = React.useCallback((level) => {
        // 主面板的档位只切全局默认（本对话覆盖请在顶栏卡片里改）
        setModeMsg('')
        fetch('/dsh-memory-panel/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ level, scope: 'global' }),
        })
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.ok) throw new Error((j && j.error) || '切换失败')
            load(true)
          })
          .catch((e) => setModeMsg('档位切换失败：' + String((e && e.message) || e).slice(0, 160)))
      }, [load])

      const doSwitch = React.useCallback((name) => {
        setStoreMsg('')
        fetch('/dsh-memory-panel/switch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ store: name }),
        })
          .then((r) => r.json())
          .then((j) => { if (!j || !j.ok) throw new Error((j && j.error) || '切换失败'); load(true) })
          .catch((e) => setStoreMsg('切库失败：' + String((e && e.message) || e).slice(0, 140)))
      }, [load])

      const doArchive = React.useCallback(() => {
        setStoreMsg('')
        fetch('/dsh-memory-panel/archive', { method: 'POST' })
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.ok) throw new Error((j && j.error) || '归档失败')
            setStoreMsg('已归档 ' + j.archived + ' 条冷数据')
            load(true)
          })
          .catch((e) => setStoreMsg('归档失败：' + String((e && e.message) || e).slice(0, 140)))
      }, [load])

      const doSave = React.useCallback(() => {
        const def = 'exp-' + new Date().toISOString().slice(5, 16).replace(/[-:T]/g, '')
        const name = window.prompt('存档名（字母/数字/短横线）', def)
        if (!name) return
        setStoreMsg('')
        fetch('/dsh-memory-panel/snapshot/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        })
          .then((r) => r.json())
          .then((j) => { if (!j || !j.ok) throw new Error((j && j.error) || '存档失败'); setStoreMsg('已创建存档 ' + name); load(true) })
          .catch((e) => setStoreMsg('存档失败：' + String((e && e.message) || e).slice(0, 140)))
      }, [load])

      const doRestore = React.useCallback((name, total) => {
        if (!window.confirm('恢复存档「' + name + '」（' + total + ' 条）会覆盖当前记忆库。\n系统会先自动备份当前库。继续？')) return
        setStoreMsg('')
        fetch('/dsh-memory-panel/snapshot/load', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        })
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.ok) throw new Error((j && j.error) || '恢复失败')
            setStoreMsg('已恢复 ' + name + '，正在刷新…')
            setTimeout(() => { try { location.reload() } catch { /* ignore */ } }, 600)
          })
          .catch((e) => setStoreMsg('恢复失败：' + String((e && e.message) || e).slice(0, 140)))
      }, [load])

      const doDelete = React.useCallback((name) => {
        if (!window.confirm('确定删除存档「' + name + '」？\n该操作不可恢复。')) return
        setStoreMsg('')
        fetch('/dsh-memory-panel/snapshot/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, confirm: true }),
        })
          .then((r) => r.json())
          .then((j) => { if (!j || !j.ok) throw new Error((j && j.error) || '删除失败'); setStoreMsg('已删除存档 ' + name); load(true) })
          .catch((e) => setStoreMsg('删除失败：' + String((e && e.message) || e).slice(0, 140)))
      }, [load])

      const postSelflearn = React.useCallback((patch) => {
        const cur = (sl && sl.config) || {}
        const body = {
          enabled: patch.enabled != null ? patch.enabled : (cur.enabled !== false),
          interval: patch.interval != null ? patch.interval : (Number(cur.interval) || 20),
        }
        fetch('/dsh-memory-panel/selflearn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
          .then((r) => r.json())
          .then((j) => { if (j && j.ok) setSl((prev) => ({ ...(prev || {}), config: j.config })) })
          .catch(() => { /* ignore */ })
      }, [sl])

      const runPreview = React.useCallback((text0) => {
        const text = String(text0 != null ? text0 : (q || '')).trim()
        if (!text) { setHits([]); setConv([]); return }
        setHitBusy(true)
        setHitErr('')
        fetch('/dsh-memory-panel/preview?topK=10&session=' + encodeURIComponent(sid) + '&q=' + encodeURIComponent(text))
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.ok) throw new Error((j && j.error) || '预览失败')
            setHits(j.hits || [])
            setConv(j.conv || [])
          })
          .catch((e) => { setHitErr('召回预览不可用：' + String((e && e.message) || e).slice(0, 120)); setHits([]); setConv([]) })
          .finally(() => setHitBusy(false))
      }, [q, sid])

      React.useEffect(() => {
        const now = currentSessionId()
        if (now !== sid) setSid(now)
      }, [])

      React.useEffect(() => {
        load(false)
        const t = setInterval(() => load(false), 10000)
        return () => clearInterval(t)
      }, [load])

      // 主面板 = 全局预览（本对话视角只在顶栏卡片里）
      const view = {
        total: (stats && stats.total) || 0,
        layers: (stats && stats.layers) || [],
        recent: (stats && stats.recent) || [],
        label: '最近召回',
      }
      const curLevel = normLevel((stats && stats.modeGlobal) || (stats && stats.mode))

      // 自学习：开关 / 频率 / 历史命中率
      const slEnabled = !!(sl && sl.config && sl.config.enabled)
      const slInterval = Number(sl && sl.config && sl.config.interval) || 20
      const hitRates = (sl && sl.history && sl.history.length)
        ? sl.history.map((x) => Number(x.newRate) || 0).slice(-8)
        : (sl && sl.last ? [Number(sl.last.newRate) || 0] : [])

      // 档位参数：/mode-stats 的 params（后端 LEVEL_PARAMS）优先，其次 stats.params，最后回退本地文案
      const lp = (mstats && mstats.params && mstats.params[curLevel])
        || (stats && stats.params && stats.params[curLevel])
        || null
      const levelMeta = lp
        ? ('召回 ' + Number(lp.topK ?? 0) + ' · ' + (Number(lp.distillTurns ?? 0) > 0
          ? (Number(lp.distillTurns) === 1 ? '每轮蒸馏' : '蒸馏 ' + Number(lp.distillTurns) + ' 轮')
          : '不蒸馏'))
        : (LEVEL_META[curLevel] || LEVEL_DESC[curLevel] || '')

      // 全局覆盖开关：开=调档清空所有会话覆盖；关=只改默认（head 里要用，必须定义在前）
      const loadSlLog = React.useCallback(() => {
        fetch('/dsh-memory-panel/selflearn-log')
          .then((r) => r.json())
          .then((j) => { if (j && j.ok) setSlLog(j) })
          .catch(() => { /* ignore */ })
      }, [])

      const loadDev = React.useCallback((key) => {
        const urls = {
          library: '/dsh-memory-panel/library',
          stats: '/dsh-memory-panel/stats.json',
          candidates: '/dsh-memory-panel/candidates?limit=300',
          log: '/dsh-memory-panel/selflearn-log',
        }
        const u = urls[key]
        if (!u) return
        fetch(u)
          .then((r) => r.text())
          .then((t) => {
            let text = t
            try {
              const j = JSON.parse(t)
              text = (key === 'log') ? String(j.text || '（日志为空）') : JSON.stringify(j, null, 2)
            } catch { /* 非 JSON 原样显示 */ }
            setDevData({ key, text: text.length > 30000 ? text.slice(0, 30000) + '\n…（已截断）' : text })
          })
          .catch((e) => setDevData({ key, text: '读取失败：' + String((e && e.message) || e) }))
      }, [])

      const copyDev = React.useCallback(() => {
        if (!devData) return
        try { navigator.clipboard.writeText(devData.text) } catch { /* ignore */ }
      }, [devData])

      const openChPanel = React.useCallback((key) => {
        setChPanel((prev) => (prev === key ? null : key))
        setChData(null)
        const url = key === 'decisions'
          ? '/dsh-memory-panel/decisions?limit=20'
          : '/dsh-memory-panel/dream-detail'
        fetch(url)
          .then((r) => r.json())
          .then((j) => { if (j && j.ok) setChData(j); else setChData({ ok: false, error: (j && j.error) || '读取失败' }) })
          .catch(() => setChData({ ok: false, error: '读取失败（需要重启一次 3081）' }))
      }, [])

      const timeSince = (t) => {
        const now = new Date()
        const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        if (t === 'today') return d0.toISOString()
        if (t === 'yesterday') return new Date(d0.getTime() - 86400000).toISOString()
        if (t === 'week') {
          const dow = (d0.getDay() + 6) % 7
          return new Date(d0.getTime() - dow * 86400000).toISOString()
        }
        return ''
      }

      const runIngestAll = React.useCallback(() => {
        if (!window.confirm('回溯全部会话的历史账本？\n会扫几十到上百个账本，可能慢（几十秒到几分钟）。')) return
        setIngestBusy(true)
        setModeMsg('')
        fetch('/dsh-memory-panel/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'all', since: '' }),
        })
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.ok) throw new Error((j && j.error) || '回溯失败')
            setModeMsg('回溯全部：会话 ' + j.sessions + ' · 切块 ' + j.chunks +
              ' · 新增 ' + j.inserted + (j.c2m && j.c2m.inserted ? ' · 记忆 ' + j.c2m.inserted : ''))
            load(true)
          })
          .catch((e) => setModeMsg('回溯失败：' + String((e && e.message) || e).slice(0, 140)))
          .finally(() => setIngestBusy(false))
      }, [load])

      const postDream = React.useCallback((minutes) => {
        const n = Math.max(5, Math.min(720, Number(minutes) || 60))
        setDreamMin(n)
        fetch('/dsh-memory-panel/dream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ minutes: n }),
        })
          .then((r) => r.json())
          .then((j) => { if (j && j.ok) setDreamMin(j.minutes) })
          .catch(() => { /* ignore */ })
      }, [])

      const postSdays = React.useCallback((days) => {
        const n = Math.min(9, Math.max(1, Number(days) || 3))
        setSdays(n)
        fetch('/dsh-memory-panel/sessions-days', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ days: n }),
        })
          .then((r) => r.json())
          .then((j) => { if (j && j.ok) setSdays(j.days) })
          .catch(() => { /* ignore */ })
      }, [])

      const toggleGlobalScope = React.useCallback(() => {
        const on = !!(modeInfo && modeInfo.globalScope)
        fetch('/dsh-memory-panel/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ level: curLevel, scope: 'global', globalScope: !on }),
        })
          .then((r) => r.json())
          .then((j) => { if (j && j.ok) load(true) })
          .catch(() => { /* ignore */ })
      }, [modeInfo, curLevel, load])

      const modesRow = h('div', { className: 'mp-modes', key: 'modes' }, [
        h('span', { className: 'mp-modes-label', key: 'l' }, '档位'),
        h('div', { className: 'mp-mode-seg', key: 'seg' }, LEVELS.map((lv) => {
          const n = mstats ? ((mstats.counts && mstats.counts[lv]) || 0) : 0
          return h('button', {
            key: lv, type: 'button',
            className: 'mp-mode' + (curLevel === lv ? ' on' : ''),
            style: { '--lv-color': MODE_COLOR[lv] },
            title: lv + ' · ' + (LEVEL_DESC[lv] || '') + (mstats ? ' · ' + n + ' 个对话' : ''),
            onClick: () => postMode(lv),
          },
          Signal(lv),
          h('span', { key: 't' }, lv),
          n > 0 ? h('span', { key: 'c', className: 'mp-mode-n' }, String(n)) : null)
        })),
        h('span', { className: 'mp-mode-desc', key: 'desc' }, levelMeta),
        // 自动回溯（时间关键词）：最近 N 天有活动的会话自动形成记忆
        h('div', { className: 'mp-sl-wrap', key: 'sdays' }, [
          h('button', {
            className: 'mp-sl-btn', type: 'button',
            title: '自动机制：dream 时扫描最近 N 天有活动的会话账本，按时间关键词形成记忆（不是检索范围）',
            onClick: () => setSdaysOpen(!sdaysOpen),
          }, [
            h('i', { key: 'd', className: 'mp-sl-dot' + (sdays == null ? '' : ' on') }),
            '自动回溯 ' + (sdays == null ? '—' : sdays) + ' 天',
          ]),
          sdaysOpen
            ? h('div', { className: 'mp-sl-panel', style: { width: 300 } }, [
              h('div', { className: 'mp-sl-row', key: 'r' }, [
                h('span', { key: 'l' }, '最近'),
                h('input', {
                  type: 'range', min: 1, max: 9, step: 1, value: sdays == null ? 3 : sdays, key: 'i',
                  onChange: (e) => postSdays(Number(e.target.value)),
                }),
                h('span', { key: 'v' }, (sdays == null ? 3 : sdays) + ' 天'),
              ]),
              h('div', { className: 'mp-sl-last', key: 'n' },
                '自动把最近 N 天有活动的会话按时间关键词形成记忆（dream 时跑）；不删改已有记忆，历史仍可检索。'),
              h('div', { className: 'mp-sl-sep', key: 'sep' }),
              h('div', { className: 'mp-sl-row', key: 'dm' }, [
                h('span', { key: 'l' }, '触发间隔'),
                h('input', {
                  type: 'range', min: 5, max: 120, step: 5,
                  value: dreamMin == null ? 60 : dreamMin, key: 'i',
                  onChange: (e) => postDream(Number(e.target.value)),
                }),
                h('span', { key: 'v' }, (dreamMin == null ? 60 : dreamMin) + ' 分'),
              ]),
              h('div', { className: 'mp-sl-last', key: 'dmn' },
                'dream 两次之间至少隔 N 分钟（另有前提：空闲满 5 分钟 + 启动满 5 分钟）。'),
            ])
            : null,
        ]),
        // 回溯全部（手动触发 ingest all）
        h('button', {
          className: 'mp-sl-btn', type: 'button', key: 'ingestAll',
          title: '回溯全部会话的历史账本 → 切块 → 写入记忆（较慢，会二次确认）',
          disabled: ingestBusy,
          onClick: runIngestAll,
        }, ingestBusy ? '回溯中…' : '回溯全部'),
      ])

      // 顶部状态徽标：库 / 档位 / 候选 / 召回
      const headChips = h('div', { className: 'mp-hchips', key: 'chips' }, [
        h('span', { className: 'mp-hchip', key: 'store', title: '当前记忆库' }, [
          h('i', { key: 'i', style: { background: '#35a56b' } }),
          '库 ',
          h('b', { key: 'b' }, (stores && stores.current) || 'default'),
        ]),
        h('span', { className: 'mp-hchip accent', key: 'mode', title: '当前全局档位' }, [
          h('i', { key: 'i', style: { background: MODE_COLOR[curLevel] } }),
          '档位 ',
          h('b', { key: 'b' }, curLevel),
          ' · 召回 ' + (LEVEL_RECALL[curLevel] || 0),
        ]),
        lib && lib.lastInject && lib.lastInject.chars > 0
          ? h('span', { className: 'mp-hchip', key: 'inj', title: '上一轮注入的字符数与记忆条数' }, [
            '注入 ',
            h('b', { key: 'b' }, String(lib.lastInject.chars)),
            ' 字 · ' + lib.lastInject.count + ' 条',
          ])
          : null,
        lib
          ? h('span', { className: 'mp-hchip', key: 'cand', title: '待提升的候选词' }, [
            '候选 ',
            h('b', { key: 'b' }, String(lib.candidates.pending)),
          ])
          : null,
        lib
          ? h('span', { className: 'mp-hchip', key: 'recall', title: '累计召回次数' }, [
            '召回 ',
            h('b', { key: 'b' }, String(lib.recall.total)),
          ])
          : null,
      ])

      const head = h('div', { className: 'mp-head', key: 'head' }, [
        h('div', { key: 'main' }, [
          h('div', { className: 'mp-title', key: 't' }, [
            h('button', {
              key: 'dev', type: 'button', className: 'mp-dev-dot' + (devMode ? ' on' : ''),
              title: devMode ? '开发者模式已开启' : '连点 5 次进入开发者模式',
              onClick: onDevTap,
            }, devMode ? 'DEV' : '</>'),
            h('span', { className: 'mp-swatch', key: 's' }),
            '记忆',
          ]),
          h('div', { className: 'mp-sub', key: 'sub' }, stats
            ? ('全局 ' + (stats.total || 0) + ' 条' +
              ' · 会话层 ' + scopeCount(stats, 'session') +
              ' · 全局层 ' + scopeCount(stats, 'global') +
              ' · 最近召回 ' + (lib && lib.recall.lastAt ? ago(lib.recall.lastAt) : '—') +
              ' · 更新 ' + hhmmss(stats.at))
            : (err ? '读取失败' : '加载中…')),
        ]),
        // 全局覆盖开关：开=调档清空所有会话覆盖；关=只改默认
        h('button', {
          key: 'gscope',
          type: 'button',
          className: 'mp-gscope' + (modeInfo && modeInfo.globalScope ? ' on' : ''),
          title: (modeInfo && modeInfo.globalScope)
            ? '开：调档立即对所有会话生效（清空会话级覆盖）。点击关闭。'
            : '关：调档只改全局默认，已单独设置的会话不动。点击开启全局覆盖。',
          onClick: toggleGlobalScope,
        }, [
          h('i', { key: 'd', className: 'mp-gscope-dot' }),
          '全局覆盖',
          h('span', { key: 'v', className: 'mp-gscope-v' }, (modeInfo && modeInfo.globalScope) ? '开' : '关'),
        ]),
        headChips,
        h('div', { className: 'mp-head-actions', key: 'act' }, [
          h('button', {
            key: 'r', className: 'mp-btn', type: 'button', onClick: () => load(true),
          }, busy ? '刷新中…' : '刷新'),
        ]),
      ])

      if (err) {
        return h('div', { className: 'mp-root' }, [head, h('div', { className: 'mp-card', key: 'e' },
          h('div', { className: 'mp-err', key: 'x' }, '记忆面板加载失败：' + err))])
      }
      if (!stats) return h('div', { className: 'mp-root' }, [head])

      const total = view.total
      const L = layerList(view.layers)
      const activeLayers = L.order.filter((k) => (L.map[k] || 0) > 0).length

      const kpis = [
        Kpi(total, '总条数', 'var(--mp-accent, #4d6bfe)'),
        Kpi(scopeCount(stats, 'session'), '会话层', '#2fa8c7'),
        Kpi(scopeCount(stats, 'global'), '全局层', '#35a56b'),
        Kpi(activeLayers, '分层', '#a06bfe'),
        Kpi(lib ? lib.candidates.pending : '—', '候选词', '#e0a33e'),
        Kpi(lib ? lib.recall.total : '—', '召回次数', '#d95d7f'),
      ]

      const segs = L.order.filter((k) => (L.map[k] || 0) > 0).map((k) => ({
        key: k, n: L.map[k] || 0, color: colorOf(k, L.order),
      }))

      const legend = L.order.map((k) => {
        const n = L.map[k] || 0
        return h('div', { key: 'leg-' + k, className: 'mp-leg' + (n ? '' : ' zero') }, [
          h('span', { key: 'd', className: 'mp-leg-dot', style: { background: colorOf(k, L.order) } }),
          h('span', { key: 'n', className: 'mp-leg-name', title: 'memories 表里 layer=fact 的条数（与五通道的 facts 表不是一回事）' }, LAYER_LABEL[k] || k),
          h('span', { key: 'v', className: 'mp-leg-n' }, String(n)),
          h('span', { key: 'p', className: 'mp-leg-pct' }, pct(n, total)),
        ])
      })

      const recent = (view.recent || []).slice(0, 30)
      const rows = recent.length
        ? recent.map((m) => h('li', {
          key: 'r' + m.id,
          className: 'mp-row' + (expanded === m.id ? ' open' : ''),
          onClick: () => setExpanded(expanded === m.id ? null : m.id),
          title: '点击展开全文',
        }, [
          h('div', { className: 'mp-row-main', key: 'm' }, [
            h('span', { key: 'd', className: 'mp-row-dot', style: { background: colorOf(m.layer || 'fact', L.order) } }),
            h('span', { key: 'id', className: 'mp-row-id' }, '#' + m.id),
            h('span', { key: 't', className: 'mp-row-title', title: m.title || '' }, m.title || '(无标题)'),
            h('span', { key: 'g', className: 'mp-row-tag' }, m.scope === 'global' ? '全局' : '会话'),
            h('span', { key: 'a', className: 'mp-row-ago' }, ago(m.lastUsed || m.createdAt)),
          ]),
          m.body
            ? (expanded === m.id
              ? h('div', { className: 'mp-row-full', key: 's' }, m.body)
              : h('div', { className: 'mp-row-sub', key: 's', title: m.body }, m.body))
            : null,
        ]))
        : [h('li', { key: 'none', className: 'mp-empty' }, '（还没有召回记录 —— last_used 只在检索命中时更新）')]

      const note = null

      // ---- 左列 ----
      // 五通道（事实 / 偏好 / 决策 / 记忆 / 原话）+ 场景 + dream + 模型版本
      const chRow = (name, main, latest, color, onClick) => h('div', {
        className: 'mp-ch-row' + (onClick ? ' clickable' : ''),
        key: name,
        onClick: onClick || undefined,
        title: onClick ? '点击查看详情' : '',
      }, [
        h('span', { className: 'mp-ch-dot', key: 'd', style: { background: color } }),
        h('span', { className: 'mp-ch-name', key: 'n' }, name),
        h('span', { className: 'mp-ch-main', key: 'm' }, main),
        h('span', { className: 'mp-ch-latest', key: 'l', title: latest || '' }, latest || ''),
      ])
      const chCard = h('section', { className: 'mp-card', key: 'channels' }, [
        CardHead('layers', '五通道', ch ? '词面基线 88%' : '待重启'),
        ch
          ? h('div', { className: 'mp-ch-list', key: 'l' }, [
            chRow('事实', ch.facts.n + ' 条 KV（facts 表）',
              ch.facts.latest ? ch.facts.latest.key + ' = ' + ch.facts.latest.value : '—', '#4d6bfe'),
            chRow('偏好', ch.prefs.n + ' 条（' + ch.prefs.strong + ' 强 / ' + ch.prefs.weak + ' 弱）',
              ch.prefs.latest ? ch.prefs.latest.topic + ' · ' + ch.prefs.latest.content : '—', '#2fa8c7'),
            chRow('决策', ch.decisions.n + ' 条（' + ch.decisions.formal + ' 正式 / ' + ch.decisions.draft + ' 草稿）',
              ch.decisions.latest ? ch.decisions.latest.topic : '—', '#e0a33e', () => openChPanel('decisions')),
            chRow('记忆', ch.memories.active + ' 条',
              'superseded ' + ch.memories.superseded + ' · archived ' + ch.memories.archived, '#35a56b'),
            chRow('原话', ch.chunks
              ? '用户 ' + (ch.chunks.total - ch.chunks.assistant).toLocaleString() + ' 块'
              : '—（无 chunks.db）',
            ch.chunks ? '助手 ' + ch.chunks.assistant.toLocaleString() + ' · 已删 ' + ch.chunks.deleted.toLocaleString() : '',
            '#d95d7f'),
          ])
          : h('div', { className: 'mp-empty', key: 'e' }, '五通道接口需要重启一次 3081。'),
        (ch && ch.chunks)
          ? h('div', { className: 'mp-ch-scene', key: 'scene' }, [
            h('span', { key: 'l', className: 'mp-ch-scene-l' }, '场景'),
            (ch.chunks.scene.project + ch.chunks.scene.chat + ch.chunks.scene.you) > 0
              ? [
                h('span', { key: 'p' }, '项目 ' + ch.chunks.scene.project),
                h('span', { key: 'c' }, '聊天 ' + ch.chunks.scene.chat),
                h('span', {
                  key: 'y',
                  className: 'mp-ch-you' + (ch.chunks.scene.you < 100 ? ' warn' : ''),
                  title: ch.chunks.scene.you < 100 ? '「你」类偏少 —— v3 的核心是记住人，这块是短板' : '',
                }, '你 ' + ch.chunks.scene.you),
              ]
              : h('span', { key: 'none', className: 'mp-ch-scene-none' }, '未分类（场景分类未启用）'),
          ])
          : null,
        ch
          ? h('div', { className: 'mp-ch-meta', key: 'meta' }, [
            ch.compress
              ? h('div', {
                key: 'c',
                className: 'mp-ch-compress' + (ch.compress.flushChunks === 0 ? ' warn' : ''),
                title: ch.compress.note || '',
              }, [
                '压缩 ' + (ch.compress.at ? ago(ch.compress.at) : '未记录'),
                ch.compress.tokenBefore ? ' · ' + Math.round(ch.compress.tokenBefore / 1000) + 'K tok' : '',
                ' · flush ' + ch.compress.flushChunks + ' 块',
                ch.compress.flushChunks === 0 ? '（压缩联动待验证）' : '',
                ' · ' + (ch.compress.reinjected
                  ? '重注入 ' + ch.compress.reinjectQuotes + ' 条'
                  : '未重注入'),
              ])
              : null,
            h('div', {
              key: 'd', className: 'mp-ch-clickable', onClick: () => openChPanel('dream'),
              title: '点击查看上次 dream 后新增了哪些会话',
            }, 'dream 上次 ' + (ch.dream.lastAt ? ago(ch.dream.lastAt) : '未运行') +
              ' · 间隔 ' + ch.dream.minutes + ' 分 · 空闲 ' + ch.dream.idleMin + ' 分'),
            h('div', { key: 'm' }, '模型：' + [
              ch.models.quality ? '质量 ' + ch.models.quality.dim + ' 维' : null,
              ch.models.rel ? '关系 ' + ch.models.rel.dim + ' 维 / ' + ch.models.rel.vocab + ' 词' : null,
              ch.models.embed ? 'embed ' + ch.models.embed.dim + ' 维' : null,
              ch.models.xling ? '跨语言 ' + ch.models.xling.dim + ' 维' : null,
            ].filter(Boolean).join(' · ')),
          ])
          : null,
        chPanel
          ? h('div', { className: 'mp-ch-panel', key: 'panel' }, [
            h('div', { className: 'mp-ch-panel-head', key: 'h' }, [
              h('span', { key: 't' }, chPanel === 'decisions' ? '最近决策（四段）' : '上次 dream 后新增原话'),
              h('button', {
                key: 'x', type: 'button', className: 'mp-link',
                onClick: () => { setChPanel(null); setChData(null) },
              }, '收起'),
            ]),
            chData
              ? (chData.ok
                ? (chPanel === 'decisions'
                  ? h('div', { className: 'mp-dec-list', key: 'l' }, chData.items.slice(0, 10).map((d) => h('div', { className: 'mp-dec', key: d.id }, [
                    h('div', { className: 'mp-dec-t', key: 't' }, '#' + d.id + ' ' + d.topic),
                    h('div', { className: 'mp-dec-k', key: 'u' }, h('i', null, '输入'), d.userInput.slice(0, 90)),
                    h('div', { className: 'mp-dec-k', key: 'j' }, h('i', null, '判定'), d.judgment.slice(0, 110)),
                    h('div', { className: 'mp-dec-k', key: 'c' }, h('i', null, '抉择'), d.choice.slice(0, 110)),
                    d.hindsight ? h('div', { className: 'mp-dec-k', key: 'h' }, h('i', null, '后见'), d.hindsight.slice(0, 90)) : null,
                  ])))
                  : h('div', { className: 'mp-dec-list', key: 'l' }, (chData.sessions || []).length
                    ? chData.sessions.map((s) => h('div', { className: 'mp-dec', key: s.session }, [
                      h('div', { className: 'mp-dec-t', key: 't' }, '[' + String(s.session).slice(0, 18) + ']  ' + s.n + ' 块'),
                      h('div', { className: 'mp-dec-k', key: 'a' }, '最近写入 ' + ago(s.lastAt)),
                    ]))
                    : h('div', { className: 'mp-empty', key: 'e' }, '上次 dream 后还没有新增原话')))
                : h('div', { className: 'mp-empty', key: 'e' }, String(chData.error || '读取失败')))
              : h('div', { className: 'mp-empty', key: 'b' }, '读取中…'),
          ])
          : null,
      ])

      const layersCard = h('section', { className: 'mp-card', key: 'layers' }, [
        CardHead('layers', '分层组成', activeLayers + ' / ' + L.order.length + ' 层有数据'),
        h('div', { className: 'mp-donut-wrap', key: 'w' }, [
          Donut(segs, total, 138),
          h('div', { className: 'mp-legend', key: 'l' }, legend),
        ]),
      ])

      // 质量分布：写入时 quality 已落库，按 0.1 分桶
      const QBUCKETS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]
      const qMap = {}
      ;(lib && lib.quality ? lib.quality : []).forEach((x) => { qMap[x.q] = x.n })
      const qMax = Math.max(1, ...QBUCKETS.map((b) => qMap[b] || 0))
      // 处理流水线（一眼查）：账本 → 切块 → 候选 → 转记忆 → 记忆库，删除单列
      const pipeNodes = (ch && ch.pipeline) ? [
        { key: 'ledgers', label: '账本', n: Number(ch.pipeline.ledgers) || 0, color: '#7d3c98' },
        { key: 'chunks', label: '切块', n: ch.chunks ? Number(ch.chunks.total) || 0 : 0, color: '#2471a3' },
        { key: 'cand', label: '候选', n: (ch.candidates && ch.candidates.pending) || 0, color: '#b7950b' },
        { key: 'conv', label: '转记忆', n: Number(ch.pipeline.converted) || 0, color: '#1e8449' },
        { key: 'mem', label: '记忆库', n: Number(ch.memories.active) || 0, color: '#4d6bfe' },
      ] : null
      const pipeCard = h('section', { className: 'mp-card', key: 'pipeline' }, [
        CardHead('layers', '处理流水线', pipeNodes ? '账本 → 记忆库' : '待重启'),
        pipeNodes
          ? h('div', { className: 'mp-pipe', key: 'p' }, pipeNodes.map((nd, i) => h('div', { className: 'mp-pipe-cell', key: nd.key }, [
            i > 0 ? h('span', { className: 'mp-pipe-arrow', key: 'a' }, '→') : null,
            h('div', { className: 'mp-pipe-node', key: 'n' }, [
              h('span', { className: 'mp-pipe-dot', key: 'd', style: { background: nd.color } }),
              h('b', { className: 'mp-pipe-n', key: 'v' }, nd.n.toLocaleString()),
              h('span', { className: 'mp-pipe-l', key: 'l' }, nd.label),
            ]),
          ])))
          : h('div', { className: 'mp-empty', key: 'e' }, '需要重启一次 3081 才能读到流水线数据。'),
        (ch && ch.chunks)
          ? h('div', { className: 'mp-pipe-del', key: 'del' }, [
            h('span', { key: 'd', className: 'mp-pipe-dot', style: { background: '#c0392b' } }),
            h('span', { key: 't' }, '删除/排除'),
            h('b', { key: 'v' }, Number(ch.chunks.deleted || 0).toLocaleString()),
            h('span', { key: 'x', className: 'mp-pipe-note' }, '重复 · 无意义 · 垃圾 · 杂项'),
          ])
          : null,
      ])

      // 遗忘曲线：top5 记忆 30 天 strength
      const curveCard = h('section', { className: 'mp-card', key: 'curve' }, [
        h('div', { className: 'mp-card-head', key: 'h' }, [
          h('span', { className: 'mp-card-title', key: 't' }, [Icon('spark', 15), '遗忘曲线']),
          h('span', { className: 'mp-curve-head', key: 'r' }, [
            h('span', { className: 'mp-card-meta', key: 'm' }, (curve && curve.items && curve.items.length)
              ? curve.items.length + ' 条 · 30 天 · 按层半衰 7~365 天'
              : '待接口'),
            h('button', {
              key: 'q', type: 'button', className: 'mp-help' + (curveHelp ? ' on' : ''),
              title: '什么是遗忘曲线',
              onClick: () => setCurveHelp(!curveHelp),
              onMouseEnter: () => setCurveHelp(true),
              onMouseLeave: () => setCurveHelp(false),
            }, '?'),
          ]),
        ]),
        curveHelp
          ? h('div', { className: 'mp-helpbox', key: 'help' }, [
            h('b', { key: 't' }, '遗忘曲线怎么看'),
            h('div', { key: 'a' }, '强度 = importance × 0.5^（天数 ÷ 半衰期）；线越陡，忘得越快。'),
            h('div', { key: 'b' }, '半衰期按层：流水 7 天 · 任务 14 · 项目 30 · 事实 90 · 规则 180 · 画像 365。'),
            h('div', { key: 'c' }, '横轴 30 天（每 5 天一点），纵轴 0~1；取 importance 最高的 5 条。'),
            h('div', { key: 'd' }, '把鼠标停在线条上，可看那条记忆的 #id、标题、层和 importance。'),
          ])
          : null,
        (curve && curve.items && curve.items.length)
          ? h('div', { key: 'chart' }, [
            CurveChart(curve.items),
            h('div', { className: 'mp-curve-legend', key: 'lg' }, curve.items.map((it, i) => h('span', {
              key: 'lg' + it.id, className: 'mp-curve-leg', title: (it.title || '') + (it.layer ? ' · ' + (LAYER_LABEL[it.layer] || it.layer) : ''),
            }, [
              h('i', { key: 'i', style: { background: CURVE_COLORS[i % CURVE_COLORS.length] } }),
              '#' + it.id + (it.layer ? ' · ' + (LAYER_LABEL[it.layer] || it.layer) : '') + ' ' + String(it.title || '').slice(0, 12),
            ]))),
          ])
          : h('div', { className: 'mp-empty', key: 'e' }, '曲线接口需要重启一次 3081 后可用。'),
      ])

      const listCard = h('section', { className: 'mp-card', key: 'recent' }, [
        CardHead('list', view.label, recent.length + ' 条'),
        h('ul', { className: 'mp-list', key: 'l' }, rows),
      ])

      const archiveFiles = lib ? [].concat(
        (lib.files.archives || []).map((f) => ({ ...f, kind: '存档', color: '#35a56b' })),
        (lib.files.backups || []).map((f) => ({ ...f, kind: '备份', color: '#e0a33e' })),
        (lib.files.exports || []).map((f) => ({ ...f, kind: '导出', color: '#4d6bfe' })),
      ).slice(0, 8) : []

      const archiveCard = h('section', { className: 'mp-card', key: 'archive' }, [
        CardHead('archive', '存档系统', lib ? bytes(lib.db.bytes) + ' · ' + (lib.files.archives.length + lib.files.backups.length) + ' 个文件' : '待接口'),
        lib
          ? h('div', { className: 'mp-kv', key: 'kv' }, [
            h('dt', { key: 'p' }, '当前库'), h('dd', { key: 'pv', title: lib.db.path }, lib.db.path.split(/[\\/]/).slice(-2).join('/')),
            h('dt', { key: 's' }, '体积'), h('dd', { key: 'sv' }, bytes(lib.db.bytes) + '（WAL ' + bytes(lib.db.walBytes) + '）'),
            h('dt', { key: 't' }, '最近写入'), h('dd', { key: 'tv' }, lib.lastWrite ? '#' + lib.lastWrite.id + ' · ' + ago(lib.lastWrite.at) : '—'),
            h('dt', { key: 'r' }, '召回日志'), h('dd', { key: 'rv' }, lib.recall.total + ' 次（24h ' + lib.recall.last24h + '）'),
          ])
          : h('div', { className: 'mp-empty', key: 'e' }, '库统计接口需要重启一次 3081 后可用。'),
        // 记忆库切换（/stores + /switch）
        stores && stores.items && stores.items.length
          ? h('div', { className: 'mp-stores', key: 'stores' }, [
            h('span', { className: 'mp-stores-label', key: 'l' }, '记忆库'),
            ...stores.items.map((it) => h('button', {
              key: it.name, type: 'button',
              className: 'mp-store' + (it.current ? ' on' : ''),
              title: it.current ? '当前库' : '点击切换到这个库',
              onClick: () => { if (!it.current) doSwitch(it.name) },
            }, it.label || it.name)),
          ])
          : null,
        storeMsg ? h('div', { className: 'mp-empty', key: 'sm' }, storeMsg) : null,
        // 存档快照（save / list / load）
        h('div', { className: 'mp-snaps', key: 'snaps' }, [
          h('div', { className: 'mp-snaps-head', key: 'h' }, [
            h('span', { key: 't' }, '存档快照' + (snaps && snaps.items ? '（' + snaps.items.length + '）' : '')),
            h('button', { className: 'mp-btn', key: 'b', type: 'button', onClick: doSave }, '新建'),
          ]),
          (snaps && snaps.items && snaps.items.length)
            ? snaps.items.slice(0, 6).map((s) => h('div', { className: 'mp-snap', key: 's' + s.name }, [
              h('span', { className: 'mp-snap-name', key: 'n', title: s.name }, s.name),
              h('span', { className: 'mp-snap-meta', key: 'm' },
                (s.total != null ? s.total + ' 条 · ' : '') + (s.sizeKB != null ? s.sizeKB + ' KB · ' : '') + ago(s.createdAt)),
              h('button', {
                className: 'mp-btn', key: 'r', type: 'button',
                onClick: () => doRestore(s.name, s.total),
                title: '恢复这个存档（会覆盖当前库，先自动备份）',
              }, '恢复'),
              h('button', {
                className: 'mp-btn danger', key: 'd', type: 'button',
                onClick: () => doDelete(s.name),
                title: '删除这个存档（不可恢复）',
              }, '删除'),
            ]))
            : h('div', { className: 'mp-empty', key: 'e' }, snaps ? '还没有存档 —— 点「新建」把当前库存一份' : '快照接口需要重启一次 3081'),
        ]),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 13, flexWrap: 'wrap' }, key: 'act' }, [
          h('a', { key: 'exp', className: 'mp-btn primary', href: '/dsh-memory-panel/export', download: '' }, '导出 JSON'),
          h('a', { key: 'bak', className: 'mp-btn', href: '/dsh-memory-panel/library', target: '_blank', rel: 'noreferrer' }, '库详情'),
          h('button', {
            key: 'arch', className: 'mp-btn', type: 'button', onClick: doArchive,
            title: '把 60 天未使用且 strength<0.3 的记忆归档（status=archived）',
          }, '归档冷数据'),
        ]),
        archiveFiles.length
          ? h('div', { key: 'files', style: { marginTop: 12, display: 'flex', flexDirection: 'column', gap: 1 } },
            archiveFiles.map((f) => h('div', { className: 'mp-file', key: f.kind + f.name }, [
              h('span', { className: 'mp-file-dot', key: 'd', style: { background: f.color } }),
              h('span', { className: 'mp-file-name', key: 'n', title: f.name }, f.name),
              h('span', { className: 'mp-file-meta', key: 'm' }, f.kind + ' · ' + bytes(f.size != null ? f.size : f.bytes) + ' · ' + ago(f.at)),
            ])))
          : h('div', { className: 'mp-empty', key: 'nf' }, '暂无存档/备份文件。'),
      ])

      // ---- 右列 ----
      const previewCard = h('section', { className: 'mp-card', key: 'preview' }, [
        CardHead('search', '记忆搜索', hits ? hits.length + ' 条命中' : '字面匹配 · 回车'),
        h('input', {
          key: 'in', className: 'mp-input', placeholder: '输入一句话，回车看会召回哪些记忆…',
          value: q,
          onChange: (e) => setQ(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') runPreview() },
        }),
        hitErr ? h('div', { className: 'mp-empty', key: 'e' }, hitErr) : null,
        hitBusy ? h('div', { className: 'mp-empty', key: 'b' }, '检索中…') : null,
        hits
          ? h('div', { key: 'clr', style: { display: 'flex', justifyContent: 'flex-end', marginTop: 6 } },
            h('button', {
              type: 'button', className: 'mp-ex-btn',
              onClick: () => { setHits(null); setConv(null); setQ('') },
            }, '清空'))
          : null,
        (!hits && !hitBusy)
          ? h('div', { className: 'mp-ex', key: 'ex' }, ['压缩', '记忆面板', '检索', '存档'].map((w) => h('button', {
            key: w, type: 'button', className: 'mp-ex-btn',
            onClick: () => { setQ(w); runPreview(w) },
          }, w)))
          : null,
        hits && hits.length
          ? h('div', { className: 'mp-prev', key: 'hits' }, hits.map((x) => h('div', { className: 'mp-hit', key: 'h' + x.id }, [
            h('div', { className: 'mp-hit-head', key: 'hd' }, [
              h('span', { className: 'mp-hit-title', key: 't', title: x.title }, '#' + x.id + ' ' + (x.title || '(无标题)')),
              h('span', { className: 'mp-hit-score', key: 's' }, 'score ' + x.score),
            ]),
            h('div', { className: 'mp-hit-body', key: 'b' }, x.snippet || ''),
          ])))
          : (hits && !hits.length && !hitBusy ? h('div', { className: 'mp-empty', key: 'none' }, '记忆里没有命中 —— 换个说法试试。') : null),
        // 对话检索（未沉淀）：上次聊过但还没写成记忆的片段
        (conv && conv.length)
          ? h('div', { className: 'mp-conv', key: 'conv' }, [
            h('div', { className: 'mp-conv-head', key: 'h' }, '— 对话检索（未沉淀）—'),
            ...conv.map((c, i) => h('div', { className: 'mp-conv-row', key: 'c' + i }, [
              h('span', { className: 'mp-conv-sess', key: 's' }, '[' + c.session + ']'),
              h('span', { className: 'mp-conv-text', key: 't', title: c.text }, c.text),
              h('span', { className: 'mp-conv-score', key: 'sc' }, (Number(c.score) || 0).toFixed(2)),
            ])),
          ])
          : null,
      ])

      const libCard = h('section', { className: 'mp-card', key: 'lib' }, [
        CardHead('database', '当前库统计', lib ? 'memory.db' : '待重启'),
        lib
          ? h('dl', { className: 'mp-kv', key: 'kv' }, [
            h('dt', { key: 'a' }, 'active'), h('dd', { key: 'av' }, lib.active),
            h('dt', { key: 's' }, 'superseded'), h('dd', { key: 'sv' }, lib.superseded),
            h('dt', { key: 'c' }, '候选词'), h('dd', { key: 'cv' }, lib.candidates.pending + ' / ' + lib.candidates.total),
            h('dt', { key: 'r' }, '召回日志'), h('dd', { key: 'rv' }, lib.recall.total + ' 次'),
            h('dt', { key: 'l' }, '最近召回'), h('dd', { key: 'lv' }, lib.recall.lastAt ? ago(lib.recall.lastAt) : '—'),
            h('dt', { key: 'w' }, '最近写入'), h('dd', { key: 'wv' }, lib.lastWrite ? '#' + lib.lastWrite.id + ' · ' + ago(lib.lastWrite.at) : '—'),
            h('dt', { key: 'd' }, '库文件'), h('dd', { key: 'dv' }, bytes(lib.db.bytes) + ' + WAL ' + bytes(lib.db.walBytes)),
            h('dt', { key: 'cold' }, '冷数据'), h('dd', { key: 'coldv' }, lib.coldCount == null ? '—' : lib.coldCount + ' 条未召回'),
            h('dt', { key: 'q' }, '今日写入'), h('dd', { key: 'qv' }, lib.quota ? lib.quota.count + ' / ' + lib.quota.limit : '—'),
          ])
          : h('div', { className: 'mp-empty', key: 'e' }, '需要重启一次 3081 才能读到库统计。'),
        // 上次注入详情（哪几条进了上下文）
        (lib && lib.lastInject && lib.lastInject.items && lib.lastInject.items.length)
          ? h('div', { key: 'inj', style: { marginTop: 13 } }, [
            h('div', { key: 'h', className: 'mp-card-meta', style: { marginBottom: 5, textAlign: 'left' } },
              '上次注入 ' + lib.lastInject.chars + ' 字 / ' + lib.lastInject.count + ' 条'),
            ...lib.lastInject.items.slice(0, 12).map((it) => h('div', { className: 'mp-row', key: 'i' + it.id },
              h('div', { className: 'mp-row-main', key: 'm' }, [
                h('span', { key: 'd', className: 'mp-row-dot', style: { background: colorOf(it.layer || 'fact', L.order) } }),
                h('span', { key: 'id', className: 'mp-row-id' }, '#' + it.id),
                h('span', { key: 't', className: 'mp-row-title', title: it.title }, it.title || '(无标题)'),
              ]))),
          ])
          : null,
      ])

      // 候选池（透明度）：规则 + 每条为什么没提升
      const candSrc = (cands && cands.items)
        ? cands
        : (lib && lib.candidates
          ? { total: lib.candidates.total, promoted: null, pending: lib.candidates.pending, ready: null, rules: null, items: lib.candidates.top }
          : null)
      // 优先展示「待提升」的（才看得出为什么没聚合），再补几条已提升的做对照
      const candRaw = candSrc && candSrc.items ? candSrc.items : []
      const candPend = candRaw.filter((c) => !c.promoted).slice(0, 8)
      const candDone = candRaw.filter((c) => c.promoted).slice(0, 3)
      const candItems = candPend.length ? candPend.concat(candDone) : candRaw.slice(0, 10)
      const candMax = Math.max(1, ...candItems.map((c) => Number(c.score) || 0))
      const candRules = (cands && cands.rules) ? cands.rules : null
      const candCard = h('section', { className: 'mp-card', key: 'cand' }, [
        CardHead('spark', '候选池', candSrc
          ? String(candSrc.pending) + ' 待提升' + (candSrc.ready != null ? ' · 就绪 ' + candSrc.ready : '')
          : '待接口'),
        candRules
          ? h('div', { className: 'mp-cand-rules', key: 'rules' },
            '规则：score ≥ ' + candRules.minScore + ' 且同轮 ≥ ' + candRules.minWords + ' 个词才聚合成 1 条记忆')
          : null,
        candItems.length
          ? h('div', { key: 'list', style: { display: 'flex', flexDirection: 'column', gap: 1 } },
            candItems.map((c) => h('div', { className: 'mp-cand', key: 'c-' + c.term }, [
              c.promoted ? null : h('span', { className: 'mp-cand-tag', key: 'g' }, '待提升'),
              h('span', { className: 'mp-cand-term', key: 't', title: c.term }, c.term),
              h('span', { className: 'mp-cand-bar', key: 'b' },
                h('span', { className: 'mp-cand-fill', style: { width: Math.max(4, ((Number(c.score) || 0) / candMax) * 100) + '%' } })),
              h('span', { className: 'mp-cand-score', key: 's' }, (Number(c.score) || 0).toFixed(1)),
              h('span', { className: 'mp-cand-reason', key: 'r', title: c.reason || '' }, c.reason || ''),
            ])))
          : h('div', { className: 'mp-empty', key: 'e' }, candSrc ? '还没有候选词 —— 对话里反复出现的词会被打分沉淀。' : '需要重启一次 3081。'),
        h('div', { className: 'mp-note', key: 'h' }, candSrc
          ? '共 ' + candSrc.total + ' 个候选' + (candSrc.promoted != null ? '，已提升 ' + candSrc.promoted + ' 个' : '') +
            '；候选 = 重复度 × 轮次打分，攒够（score 与词数）才聚合。'
          : '候选词 = 自动记忆提炼管线按「重复度 × 轮次」打分，dream 时提升为正式记忆。'),
      ])

      // 热门记忆（按 use_count）+ 冷数据条数
      const hotCard = h('section', { className: 'mp-card', key: 'hot' }, [
        CardHead('spark', '高频引用', lib ? (lib.coldCount == null ? '待重启' : '冷数据 ' + lib.coldCount + ' 条') : '待接口'),
        (lib && lib.topUsed && lib.topUsed.length)
          ? h('div', { key: 'l', style: { display: 'flex', flexDirection: 'column', gap: 1 } },
            lib.topUsed.map((it) => h('div', { className: 'mp-row', key: 'h' + it.id }, [
              h('div', { className: 'mp-row-main', key: 'm' }, [
                h('span', { key: 'd', className: 'mp-row-dot', style: { background: colorOf(it.layer || 'fact', L.order) } }),
                h('span', { key: 'id', className: 'mp-row-id' }, '#' + it.id),
                h('span', { key: 't', className: 'mp-row-title', title: it.title }, it.title || '(无标题)'),
                h('span', { key: 'n', className: 'mp-row-ago' }, '×' + it.useCount),
              ]),
              it.body ? h('div', { className: 'mp-row-sub', key: 's', title: it.body }, it.body) : null,
            ])))
          : h('div', { key: 'e', className: 'mp-empty' }, lib ? '还没有召回记录' : '需要重启一次 3081。'),
        h('div', { className: 'mp-note', key: 'n' }, '按引用次数（注入命中）排序；前几条常驻记忆（画像/评测集）会刷榜，属正常。冷数据 = 从未被召回的记忆。'),
      ])

      // 开发者模式 v2：分区 + 内嵌查看器
      const dbtn = (label, tip, onClick, kind, href) => {
        const cls = 'mp-btn' + (kind ? ' ' + kind : '')
        if (href) return h('a', { key: label, className: cls, href, download: '', title: tip }, label)
        return h('button', {
          key: label, type: 'button', className: cls, title: tip,
          onClick: onClick || undefined, disabled: !onClick,
        }, label)
      }
      const dview = (key, label) => h('button', {
        key: 'v-' + key, type: 'button',
        className: 'mp-btn' + (devData && devData.key === key ? ' on' : ''),
        title: '在卡内展开原文（不跳新窗口）',
        onClick: () => loadDev(key),
      }, label)
      const dchip = (t) => h('span', { className: 'mp-dev-chip', key: t }, t)

      const devCard = h('section', { className: 'mp-card mp-dev', key: 'dev' }, [
        h('div', { className: 'mp-dev-head', key: 'h' }, [
          h('span', { className: 'mp-dev-title', key: 't' }, '⌘ DEV · 开发者'),
          h('span', { className: 'mp-dev-meta', key: 'm' }, '连点标题左侧 5 次解锁 · 本地持久'),
          h('button', { key: 'x', type: 'button', className: 'mp-btn danger', onClick: exitDev }, '退出'),
        ]),

        // 状态
        h('div', { className: 'mp-dev-sec', key: 'st' }, [
          h('div', { className: 'mp-dev-h', key: 'h' }, '状态'),
          h('div', { className: 'mp-dev-chips', key: 'c' }, [
            dchip('库 ' + ((stores && stores.current) || (lib && lib.db ? 'default' : '—'))),
            dchip((stats ? stats.total : '—') + ' 条'),
            dchip(lib ? 'DB ' + bytes(lib.db.bytes) : 'DB —'),
            dchip(lib && lib.quota ? '今日 ' + lib.quota.count + '/' + lib.quota.limit : '今日 —'),
            dchip('自学习 ' + (sl && sl.config ? (sl.config.enabled ? '开' : '关') + ' ' + sl.config.interval : '—')),
            dchip('候选 ' + (candRaw.length || 0)),
          ]),
        ]),

        // 操作
        h('div', { className: 'mp-dev-sec', key: 'op' }, [
          h('div', { className: 'mp-dev-h', key: 'h' }, '操作'),
          h('div', { className: 'mp-dev-btns', key: 'b' }, [
            dbtn('强制刷新', '重新拉取 stats / library / 候选 / 曲线 / 自学习', () => load(true)),
            dbtn('归档冷数据', '60 天未使用且 strength<0.3 → status=archived（可逆）', doArchive, 'warn'),
            dbtn('重新蒸馏', '待后端接口（distillSessions）', null, 'ghost'),
            dbtn('清空候选', '待后端接口（DELETE FROM candidates）', null, 'ghost'),
          ]),
        ]),

        // 数据查看器
        h('div', { className: 'mp-dev-sec', key: 'v' }, [
          h('div', { className: 'mp-dev-h', key: 'h' }, '数据查看器（内嵌展开）'),
          h('div', { className: 'mp-dev-btns', key: 'b' }, [
            dview('stats', 'stats.json'),
            dview('library', 'library.json'),
            dview('candidates', 'candidates'),
            dview('log', 'last-run.log'),
            dbtn('导出全库', '下载完整记忆库 JSON', null, '', '/dsh-memory-panel/export'),
          ]),
        ]),

        devData
          ? h('div', { className: 'mp-dev-viewer', key: 'dv' }, [
            h('div', { className: 'mp-dev-viewer-head', key: 'h' }, [
              h('span', { key: 'n' }, devData.key + ' · ' + devData.text.length + ' 字符'),
              h('button', { key: 'c', type: 'button', className: 'mp-link', onClick: copyDev }, '复制'),
              h('button', { key: 'x', type: 'button', className: 'mp-link', onClick: () => setDevData(null) }, '收起'),
            ]),
            h('pre', { className: 'mp-sl-logbox', key: 'p' }, devData.text),
          ])
          : null,

        // 全量候选（主面板装不下）
        h('div', { className: 'mp-dev-sec', key: 'cands' }, [
          h('div', { className: 'mp-dev-h', key: 'h' }, '候选全量（' + candRaw.length + ' 条 · 前 40）'),
          h('div', { className: 'mp-dev-cands', key: 'l' }, candRaw.slice(0, 40).map((c) => h('div', {
            className: 'mp-dev-cand', key: 'dc-' + c.term,
          }, [
            h('span', { key: 't', title: c.term }, c.term),
            h('span', { key: 's' }, (Number(c.score) || 0).toFixed(1)),
            h('span', { key: 'r' }, c.reason || ''),
          ]))),
        ]),
      ])

      // 命令速查（纯提示，不占后端）
      const TIPS = [
        ['/memory 存档 <名字>', '保存当前库快照'],
        ['/memory 恢复 <名字>', '恢复快照（先自动备份）'],
        ['/memory 切到 <库名>', '切换记忆库'],
        ['/memory 列出存档', '看所有快照'],
        ['/memory 记下 <内容>', '写入一条记忆'],
        ['/memory <任意需求>', '不是命令也能听懂（LLM 路由）'],
      ]
      const tipsCard = h('section', { className: 'mp-card', key: 'tips' }, [
        CardHead('spark', '命令速查', '在聊天框直接输入'),
        h('div', { className: 'mp-tips', key: 'l' }, TIPS.map(([cmd, desc]) => h('div', { className: 'mp-tip', key: cmd }, [
          h('code', { key: 'c' }, cmd),
          h('span', { key: 'd', title: desc }, desc),
        ]))),
      ])

      return h('div', { className: 'mp-root', style: { '--mp-accent': MODE_COLOR[curLevel] || '#4d6bfe' } }, [
        h('div', { className: 'mp-sticky', key: 'sticky' }, [
          head,
          modesRow,
          modeMsg ? h('div', { className: 'mp-mode-msg', key: 'mm' }, modeMsg) : null,
        ]),
        h('div', { className: 'mp-kpis', key: 'kpi' }, kpis),
        note,
        h('div', { className: 'mp-layout', key: 'layout' }, [
          h('div', { className: 'mp-col end', key: 'left' }, [chCard, layersCard, pipeCard, curveCard, listCard, archiveCard]),
          h('div', { className: 'mp-col end', key: 'right' }, [previewCard, libCard, hotCard, candCard, tipsCard]),
        ]),
        devMode ? devCard : null,
        h('div', { className: 'mp-foot', key: 'foot' }, [
          h('span', { key: 'a' }, '只读 · memory.db'),
          h('span', { key: 'b' }, stats.at ? '更新 ' + hhmmss(stats.at) + ' · 每 20 秒自动刷新' : '每 20 秒自动刷新'),
        ]),
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // ★ 兜底加载顶栏按钮脚本：正常由 host 的 tapIndex 注入；若那次注入没生效
        //   （实测重启后偶发丢失），由已在运行的 client 插件自己拉一次。
        //   panel.js 内部有 __dshMemoryPanelLoaded 守卫，重复加载无害。
        try {
          const SRC = '/dsh-memory-panel/panel.js'
          if (!window.__dshMemoryPanelLoaded) {
            const loaded = Array.from(document.querySelectorAll('script[src]')).some((s) => s.getAttribute('src') === SRC)
            if (!loaded) {
              const tag = document.createElement('script')
              tag.src = SRC
              tag.defer = true
              document.head.appendChild(tag)
            }
          }
        } catch { /* ignore */ }

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'memory',
          order: 26,
          label: '记忆',
        }, MemoryIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'memory',
        }, Panel))
      },
    }
  },
})
