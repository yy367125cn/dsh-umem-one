/* DSH 记忆面板 · 客户端半边（只读）
 * ---------------------------------------------------------------------------
 * 由 memory-panel.mjs 通过 webServer.tapIndex 注入到每个页面。
 * 2026-11-30 v4：**按会话区分**。顶栏按钮显示的是「本对话」的会话层记忆条数，
 * 不是全局总数；卡片里可在「本对话 / 全局」之间切换。
 *
 * · 按钮挂进原生顶栏右侧（conversation.session.header.utilities → actions → corner）；
 * · 当前会话 id 取自 localStorage['dsh.sessions.current'].sessionId；
 * · 唯一数据来源：GET /dsh-memory-panel/stats.json[?session=<id>]（服务端只读打开 memory.db）；
 * · 旧 host 不返回 session 字段时自动降级为全局视图（不报错）；
 * · 不写记忆库、不改配置、不发消息 —— 只发出 GET。
 */
(function () {
  if (window.__dshMemoryPanelLoaded) return
  window.__dshMemoryPanelLoaded = true

  var API = '/dsh-memory-panel/stats.json'
  var REFRESH_MS = 10000
  var CARD_W = 340

  var LAYER_ORDER = ['fact', 'log', 'task', 'profile', 'project', 'rules']
  var LAYER_LABEL = {
    fact: '事实', log: '流水', task: '任务', profile: '画像',
    project: '项目', rules: '规则',
  }
  var LAYER_COLOR = {
    fact: '#4d6bfe', log: '#2fa8c7', task: '#e0a33e',
    profile: '#a06bfe', project: '#35a56b', rules: '#d95d7f',
  }
  var EXTRA_COLORS = ['#8b93a1', '#7c8aa5', '#9a8c7a']

  var CSS = [
    ':host{display:inline-flex;align-items:center;position:relative;',
    '--mc-track:var(--dsw-alias-fill-l2,rgba(128,128,128,.16));',
    '--mc-line:var(--dsw-alias-border-l3,rgba(128,128,128,.24));',
    '--mc-line-2:var(--dsw-alias-border-l2,rgba(128,128,128,.38));',
    '--mc-card:var(--dsw-specific-menu,var(--dsw-alias-bg-layer-2,#1d1f26));',
    '--mc-text:var(--dsw-alias-label-primary,#f3f4f6);',
    '--mc-dim:var(--dsw-alias-label-secondary,#a3a8b0);',
    '--mc-faint:var(--dsw-alias-label-tertiary,#7f858e);',
    '--mc-brand:var(--dsw-alias-brand-primary,#4d6bfe);',
    '--mc-hover:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));',
    'font:12px/1.45 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;',
    'color:var(--mc-text)}',
    ':host([hidden]){display:none}',
    '[hidden]{display:none !important}',

    '.trigger{position:relative;display:inline-flex;align-items:center;justify-content:center;',
    'width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;',
    'color:var(--mc-dim);cursor:pointer;flex:none;outline:none}',
    '.trigger:hover{background:var(--mc-hover);color:var(--mc-text)}',
    '.trigger:focus-visible{box-shadow:inset 0 0 0 2px var(--mc-brand)}',
    '.trigger[data-open]{background:var(--mc-hover);color:var(--mc-text)}',
    '.trigger svg{width:16px;height:16px;display:block}',
    '.badge{position:absolute;top:-3px;right:-4px;min-width:13px;height:13px;padding:0 3px;',
    'box-sizing:border-box;border-radius:999px;background:var(--mc-brand);color:#fff;',
    'font-size:9px;line-height:13px;font-weight:600;font-variant-numeric:tabular-nums;',
    'text-align:center;pointer-events:none;box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1,#16181d)}',
    '.badge[hidden]{display:none}',
    '.badge.dim{background:var(--mc-line-2);color:var(--mc-dim)}',
    '.dot{position:absolute;top:4px;right:4px;width:6px;height:6px;border-radius:50%;',
    'background:var(--mc-brand);pointer-events:none}',
    '.dot[hidden]{display:none}',
    '.dot.err{background:#e05252}',

    '.card{position:fixed;z-index:2147483000;width:' + CARD_W + 'px;max-width:calc(100vw - 16px);',
    'box-sizing:border-box;padding:12px 12px 10px;border-radius:12px;',
    'display:flex;flex-direction:column;max-height:min(80vh,620px);',
    'border:.5px solid var(--mc-line-2);background:var(--mc-card);',
    'backdrop-filter:blur(20px) saturate(140%);-webkit-backdrop-filter:blur(20px) saturate(140%);',
    'box-shadow:0 14px 40px rgba(0,0,0,.42),0 2px 8px rgba(0,0,0,.28);',
    'color:var(--mc-text);cursor:default;animation:mc-in .13s ease-out}',
    '.card[hidden]{display:none}',
    '.card>:not(.recent){flex:none}',
    '@keyframes mc-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}',

    '.card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:8px}',
    '.card-title{font-size:13px;font-weight:600;line-height:18px;display:flex;align-items:center;gap:6px}',
    '.card-title .swatch{width:3px;height:12px;border-radius:2px;background:var(--mc-brand);display:inline-block}',
    '.card-sub{font-size:10.5px;color:var(--mc-faint);margin-top:2px;font-variant-numeric:tabular-nums}',

    '.tabs{display:flex;gap:4px;margin:0 0 10px;background:var(--mc-track);padding:2px;border-radius:8px}',
    '.tab{flex:1;border:0;background:transparent;border-radius:6px;color:var(--mc-dim);',
    'font:inherit;font-size:11.5px;line-height:20px;padding:0;cursor:pointer;outline:none}',
    '.tab:hover{color:var(--mc-text)}',
    '.tab.on{background:var(--mc-card);color:var(--mc-text);box-shadow:0 1px 3px rgba(0,0,0,.28)}',
    '.tab:focus-visible{box-shadow:inset 0 0 0 2px var(--mc-brand)}',
    '.tab .n{font-variant-numeric:tabular-nums;margin-left:4px;opacity:.8}',

    // 档位：五档分段（off/low/high/max/ultra）+ 作用域
    '.modes{display:flex;align-items:center;gap:6px;margin:0 0 9px}',
    '.modes-label{font-size:10.5px;color:var(--mc-faint);flex:none}',
    '.mode-seg{display:flex;flex:1;gap:2px;background:var(--mc-track);border-radius:7px;padding:2px;min-width:0}',
    '.mode{flex:1;display:inline-flex;align-items:center;justify-content:center;gap:4px;border:0;background:transparent;',
    'border-radius:6px;color:var(--mc-dim);font:inherit;font-size:10.5px;height:22px;padding:0;cursor:pointer;',
    'outline:none;white-space:nowrap;transition:background .15s,color .15s}',
    '.mode:hover{color:var(--mc-text);background:rgba(128,128,128,.1)}',
    '.mode.on{background:var(--lv-color,#4d6bfe);color:#fff;',
    'background-image:linear-gradient(135deg,rgba(255,255,255,.22),rgba(255,255,255,0) 70%);',
    'box-shadow:0 1px 8px color-mix(in srgb,var(--lv-color,#4d6bfe) 45%,transparent)}',
    '.sig{display:inline-flex;align-items:flex-end;gap:1.5px;height:12px;flex:none}',
    '.sig i{width:2.5px;border-radius:1px;background:currentColor;opacity:.3;transition:opacity .15s}',
    '.sig i.on{opacity:.95}',
    '.mode:focus-visible{box-shadow:inset 0 0 0 2px var(--mc-brand)}',
    '.scope{flex:none;border:.5px solid var(--mc-line-2);background:transparent;color:var(--mc-dim);',
    'border-radius:999px;font:inherit;font-size:10px;padding:0 7px;line-height:17px;cursor:pointer;',
    'outline:none;white-space:nowrap}',
    '.scope:hover{background:var(--mc-hover);color:var(--mc-text)}',
    '.scope:focus-visible{box-shadow:inset 0 0 0 2px var(--mc-brand)}',

    '.icon{width:24px;height:24px;padding:0;border:0;border-radius:6px;background:0 0;',
    'color:var(--mc-dim);display:inline-flex;align-items:center;justify-content:center;',
    'cursor:pointer;flex:none;outline:none}',
    '.icon:hover{background:var(--mc-hover);color:var(--mc-text)}',
    '.ingest-btn{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 10px;',
    'border:1px solid var(--mc-line-2);border-radius:7px;background:var(--mc-track,rgba(128,128,128,.12));',
    'color:var(--mc-text);font:inherit;font-size:11px;font-weight:500;cursor:pointer;outline:none;',
    'margin-right:6px;white-space:nowrap;user-select:none;transition:all .12s}',
    '.ingest-btn:hover{background:var(--mc-hover);border-color:var(--mc-brand,#4d6bfe)}',
    '.ingest-btn:active{transform:scale(.97)}',
    '.ingest-btn.busy{opacity:.7;cursor:progress}',
    '.ingest-ico{font-size:13px;line-height:1;color:var(--mc-brand,#4d6bfe)}',
    '.ingest-hint{font-size:10px;color:var(--mc-faint);text-align:right;line-height:0;opacity:0;',
    'padding:0 3px;overflow:hidden;transition:opacity .32s ease,line-height .22s ease;',
    'white-space:normal;word-break:break-word}',
    '.ingest-hint.on{line-height:15px;opacity:1}',
    '.icon:focus-visible{box-shadow:inset 0 0 0 2px var(--mc-brand)}',
    '.icon.spin svg{animation:mc-spin .9s linear infinite}',
    '@keyframes mc-spin{to{transform:rotate(360deg)}}',

    '.card-stack{height:7px;border-radius:999px;overflow:hidden;background:var(--mc-track);',
    'display:flex;margin:0 0 8px}',
    '.seg{height:100%;min-width:2px}',
    '.seg:hover{filter:brightness(1.15)}',

    '.chips{display:flex;flex-wrap:wrap;gap:5px;margin:0 0 10px}',
    '.chip{font-size:10.5px;color:var(--mc-dim);background:var(--mc-track);border-radius:999px;',
    'padding:1px 8px;font-variant-numeric:tabular-nums}',

    '.sec{font-size:10.5px;color:var(--mc-faint);margin:0 0 4px;letter-spacing:.02em}',
    '.dna{margin:0 0 9px}',
    '.dna-row{display:flex;align-items:center;gap:7px;padding:2.5px 4px;border-radius:6px}',
    '.dna-row:hover{background:var(--mc-hover)}',
    '.dna-row.zero{opacity:.42}',
    '.dna-dot{width:7px;height:7px;border-radius:2px;flex:none}',
    '.dna-name{width:32px;flex:none;font-size:11px;color:var(--mc-dim);white-space:nowrap}',
    '.dna-bar{flex:1 1 auto;min-width:24px;height:4px;border-radius:999px;background:var(--mc-track);overflow:hidden}',
    '.dna-fill{display:block;height:100%;border-radius:999px}',
    '.dna-n{width:40px;flex:none;text-align:right;font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums}',
    '.dna-pct{width:34px;flex:none;text-align:right;font-size:10.5px;color:var(--mc-faint);font-variant-numeric:tabular-nums}',

    '.recent{list-style:none;margin:0 0 8px;padding:0 2px 0 0;flex:1 1 auto;min-height:44px;',
    'max-height:240px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;',
    'scrollbar-color:var(--mc-line-2) transparent}',
    '.recent::-webkit-scrollbar{width:8px}',
    '.recent::-webkit-scrollbar-track{background:transparent}',
    '.recent::-webkit-scrollbar-thumb{background:var(--mc-line-2);border-radius:999px;',
    'border:2px solid transparent;background-clip:content-box}',
    '.recent-row{display:flex;flex-direction:column;gap:1px;padding:4px 6px;border-radius:6px;overflow:hidden}',
    '.recent-main{display:flex;align-items:baseline;gap:6px;min-width:0}',
    '.recent-sub{font-size:10px;color:var(--mc-faint);padding-left:14px;overflow:hidden;text-overflow:ellipsis;',
    'white-space:nowrap;line-height:1.5}',
    '.row-dot{width:6px;height:6px;border-radius:50%;flex:none;align-self:center;opacity:.85}',
    '.empty2{display:flex;flex-direction:column;align-items:center;gap:6px;padding:20px 10px 22px;text-align:center}',
    '.empty2 svg{width:26px;height:26px;opacity:.32}',
    '.empty2-t{font-size:11.5px;color:var(--mc-dim)}',
    '.empty2-s{font-size:10.5px;color:var(--mc-faint);line-height:1.6;max-width:250px}',
    '.recent-row:hover{background:var(--mc-hover)}',
    '.rid{color:var(--mc-brand);font-variant-numeric:tabular-nums;flex:none}',
    '.rt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px}',
    '.rago{color:var(--mc-faint);font-size:10.5px;flex:none;font-variant-numeric:tabular-nums}',
    '.empty{color:var(--mc-faint);font-size:11px;padding:6px;line-height:1.6}',

    '.err-box{color:var(--mc-dim);font-size:11.5px;line-height:1.6;word-break:break-all}',
    '.warn{color:var(--mc-faint);font-size:10.5px;padding:4px 6px;line-height:1.5}',

    // 悬停展开：完整标题浮层（不改变列表布局）
    '.tip{position:fixed;z-index:2147483002;left:0;top:0;max-width:340px;box-sizing:border-box;',
    'padding:8px 10px;border-radius:8px;border:.5px solid var(--mc-line-2);background:var(--mc-card);',
    'box-shadow:0 10px 30px rgba(0,0,0,.45);color:var(--mc-text);font-size:11.5px;line-height:1.55;',
    'pointer-events:none;white-space:pre-wrap;word-break:break-word;display:none}',
    '.tip[data-show]{display:block}',
    '.tip-t{font-weight:600;margin-bottom:3px}',
    '.tip-m{color:var(--mc-faint);font-size:10.5px;font-variant-numeric:tabular-nums}',
    '.tip-b{margin-top:6px;padding-top:6px;border-top:.5px solid var(--mc-line);',
    'color:var(--mc-dim);font-size:10.5px;line-height:1.6;max-height:132px;overflow:hidden;',
    'display:-webkit-box;-webkit-line-clamp:7;-webkit-box-orient:vertical}',

    '.foot{margin-top:8px;padding-top:7px;border-top:.5px solid var(--mc-line);',
    'color:var(--mc-faint);font-size:10.5px;display:flex;justify-content:space-between;gap:8px}',
  ].join('')

  var host = document.createElement('div')
  host.id = 'dsh-memory-panel'
  host.setAttribute('data-dsh-memory-panel', '')
  var root = host.attachShadow({ mode: 'open' })
  var styleEl = document.createElement('style')
  styleEl.textContent = CSS
  root.appendChild(styleEl)

  function el(tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text !== undefined && text !== null) n.textContent = String(text)
    return n
  }

  function svgBase(size) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    s.setAttribute('viewBox', '0 0 24 24')
    s.setAttribute('width', String(size || 16))
    s.setAttribute('height', String(size || 16))
    s.setAttribute('fill', 'none')
    s.setAttribute('stroke', 'currentColor')
    s.setAttribute('stroke-width', '1.8')
    s.setAttribute('stroke-linecap', 'round')
    s.setAttribute('stroke-linejoin', 'round')
    s.setAttribute('aria-hidden', 'true')
    return s
  }
  function svgPath(s, d) {
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    p.setAttribute('d', d)
    s.appendChild(p)
    return s
  }
  function layersIcon() {
    var s = svgBase(16)
    svgPath(s, 'M12 3 3 7.5l9 4.5 9-4.5L12 3Z')
    svgPath(s, 'M3 12.5 12 17l9-4.5')
    svgPath(s, 'M3 17.5 12 22l9-4.5')
    return s
  }
  function refreshIcon() {
    var s = svgBase(14)
    svgPath(s, 'M20 11a8.1 8.1 0 0 0-14.5-4.5M4 4v4h4')
    svgPath(s, 'M4 13a8.1 8.1 0 0 0 14.5 4.5M20 20v-4h-4')
    return s
  }

  // ---- 顶栏按钮 ----
  var trigger = el('button', 'trigger')
  trigger.type = 'button'
  trigger.title = '记忆（只读）'
  trigger.setAttribute('aria-label', '打开记忆面板')
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.appendChild(layersIcon())
  var badge = el('span', 'badge')
  badge.hidden = true
  var dot = el('span', 'dot')
  dot.hidden = true
  trigger.appendChild(badge)
  trigger.appendChild(dot)

  // ---- 卡片 ----
  var card = el('div', 'card')
  card.hidden = true
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-label', '记忆面板')

  var cardHead = el('div', 'card-head')
  var headText = el('div')
  var cardTitle = el('div', 'card-title')
  cardTitle.appendChild(el('span', 'swatch'))
  cardTitle.appendChild(el('span', null, '记忆'))
  var cardSub = el('div', 'card-sub', '加载中…')
  headText.appendChild(cardTitle)
  headText.appendChild(cardSub)
  var cardRefresh = el('button', 'icon')
  cardRefresh.type = 'button'
  cardRefresh.title = '刷新'
  cardRefresh.setAttribute('aria-label', '刷新记忆统计')
  cardRefresh.appendChild(refreshIcon())

  // 回溯本对话（双击触发 ingest：账本 → 切块 → 写入记忆）
  var ingesting = false
  var ingestHint = el('div', 'ingest-hint')
  var hintTimer = null
  function showIngestHint(text, ms) {
    ingestHint.textContent = text
    ingestHint.classList.add('on')
    if (hintTimer) clearTimeout(hintTimer)
    if (ms) hintTimer = setTimeout(function () { ingestHint.classList.remove('on') }, ms)
  }
  var cardIngest = el('button', 'ingest-btn')
  cardIngest.type = 'button'
  cardIngest.title = '双击：回溯本对话历史账本 → 切块 → 写入记忆'
  var ingestIco = el('span', 'ingest-ico')
  ingestIco.textContent = '⟲'
  var ingestLabel = el('span', null, '回溯')
  cardIngest.appendChild(ingestIco)
  cardIngest.appendChild(ingestLabel)
  // 单击只给提示，双击才真跑（防误触）
  cardIngest.addEventListener('click', function (e) {
    e.stopPropagation()
    if (ingesting) return
    showIngestHint('双击才回溯', 1400)
  })
  cardIngest.addEventListener('dblclick', function (e) {
    e.stopPropagation()
    e.preventDefault()
    if (ingesting) return
    ingesting = true
    cardIngest.disabled = true
    cardIngest.classList.add('busy')
    ingestLabel.textContent = '回溯中'
    showIngestHint('正在整理中，请稍等…')
    var sid = currentSessionId()
    fetch('/dsh-memory-panel/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'session', sessionId: sid, since: '' }),
    })
      .then(function (r) { return r.json() })
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || '失败')
        showIngestHint('完成：会话 ' + j.sessions + ' · 切块 ' + j.chunks + ' · 新增 ' + j.inserted, 3200)
      })
      .catch(function (err) {
        var msg = String((err && err.message) || err)
        if (/Unexpected end of JSON|JSON input/i.test(msg)) msg = '接口未就绪，重启一次 3081 后再试'
        showIngestHint('失败：' + msg.slice(0, 60), 4200)
      })
      .then(function () {
        ingesting = false
        cardIngest.disabled = false
        cardIngest.classList.remove('busy')
        ingestLabel.textContent = '回溯'
      })
  })

  cardHead.appendChild(headText)
  cardHead.appendChild(cardIngest)
  cardHead.appendChild(cardRefresh)

  // 分段：本对话 / 全局
  var tabsEl = el('div', 'tabs')
  var tabSess = el('button', 'tab on')
  var tabGlobal = el('button', 'tab')
  tabSess.type = 'button'
  tabGlobal.type = 'button'
  tabsEl.appendChild(tabSess)
  tabsEl.appendChild(tabGlobal)

  // 档位：五档分段 + 作用域（本对话 / 全局）
  var LEVELS = ['off', 'low', 'high', 'max', 'ultra']
  var MODE_API = '/dsh-memory-panel/mode'
  var MODE_COLOR = { off: '#8b93a1', low: '#2fa8c7', high: '#4d6bfe', max: '#a06bfe', ultra: '#d95d7f' }
  var SIG_LEVELS = { off: 0, low: 1, high: 2, max: 3, ultra: 4 }

  /** 信号格：0-4 根逐渐升高的竖条 */
  function signalOf(lv) {
    var n = SIG_LEVELS[lv] || 0
    var s = el('span', 'sig')
    for (var i = 0; i < 4; i++) {
      var bar = el('i', i < n ? 'on' : '')
      bar.style.height = (4 + i * 3) + 'px'
      s.appendChild(bar)
    }
    return s
  }

  var modesEl = el('div', 'modes')
  modesEl.appendChild(el('span', 'modes-label', '档位'))
  var modeSeg = el('div', 'mode-seg')
  var modeBtns = {}
  LEVELS.forEach(function (lv) {
    var b = el('button', 'mode')
    b.type = 'button'
    b.title = lv
    b.setAttribute('data-level', lv)
    b.style.setProperty('--lv-color', MODE_COLOR[lv])
    b.appendChild(signalOf(lv))
    b.appendChild(el('span', 'mode-t', lv))
    b.addEventListener('click', function (e) {
      e.stopPropagation()
      postMode(lv)
    })
    modeBtns[lv] = b
    modeSeg.appendChild(b)
  })
  var scopeBtn = el('button', 'scope', '本对话')
  scopeBtn.type = 'button'
  scopeBtn.title = '点击切换：改本对话的档位 / 改全局默认'
  scopeBtn.addEventListener('click', function (e) {
    e.stopPropagation()
    state.modeScope = state.modeScope === 'session' ? 'global' : 'session'
    renderModes(state.data)
  })
  modesEl.appendChild(modeSeg)
  modesEl.appendChild(scopeBtn)
  var modeNote = el('div', 'warn')
  modeNote.hidden = true

  var cardStack = el('div', 'card-stack')
  var chipsEl = el('div', 'chips')
  var secLayers = el('div', 'sec', '分层')
  var dnaEl = el('div', 'dna')
  var secRecent = el('div', 'sec', '最近写入')
  var recentEl = el('ul', 'recent')
  var noteEl = el('div', 'warn')
  noteEl.hidden = true
  var footEl = el('div', 'foot')
  footEl.appendChild(el('span', null, '只读 · memory.db'))
  footEl.appendChild(el('span', null, '每 20 秒刷新'))

  card.appendChild(cardHead)
  card.appendChild(ingestHint)
  card.appendChild(tabsEl)
  card.appendChild(modesEl)
  card.appendChild(modeNote)
  card.appendChild(cardStack)
  card.appendChild(chipsEl)
  card.appendChild(secLayers)
  card.appendChild(dnaEl)
  card.appendChild(secRecent)
  card.appendChild(recentEl)
  card.appendChild(noteEl)
  card.appendChild(footEl)

  root.appendChild(trigger)
  root.appendChild(card)

  // ---- 悬停展开浮层（完整标题） ----
  var tipEl = el('div', 'tip')
  var tipTitle = el('div', 'tip-t')
  var tipMeta = el('div', 'tip-m')
  var tipBody = el('div', 'tip-b')
  tipEl.appendChild(tipTitle)
  tipEl.appendChild(tipMeta)
  tipEl.appendChild(tipBody)
  root.appendChild(tipEl)
  var tipTimer = null
  var tipItem = null

  function placeTip(li) {
    var r = li.getBoundingClientRect()
    var w = tipEl.offsetWidth
    var ht = tipEl.offsetHeight
    // 优先贴条目左侧（不遮列表），左边放不下再放右侧
    var left = r.left - w - 10
    if (left < 8) left = r.right + 10
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8
    var top = r.top - 6
    if (top + ht > window.innerHeight - 8) top = window.innerHeight - 8 - ht
    if (top < 8) top = 8
    tipEl.style.left = Math.round(left) + 'px'
    tipEl.style.top = Math.round(top) + 'px'
  }

  function hideTip() {
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null }
    tipItem = null
    tipEl.removeAttribute('data-show')
  }

  function bindTip(li, m) {
    li.addEventListener('mouseenter', function () {
      tipItem = li
      if (tipTimer) clearTimeout(tipTimer)
      tipTimer = setTimeout(function () {
        if (tipItem !== li) return
        tipTitle.textContent = m.title || '(无标题)'
        var meta = '#' + m.id + ' · ' + (m.layer ? (LAYER_LABEL[m.layer] || m.layer) : '') +
          ' · ' + (m.scope === 'global' ? '全局' : '会话')
        if (m.useCount) meta += ' · 用到 ' + m.useCount + ' 次'
        meta += ' · ' + (m.lastUsed || m.createdAt ? ago(m.lastUsed || m.createdAt) : '')
        tipMeta.textContent = meta
        var bodyText = String(m.body || '').replace(/\s+/g, ' ').trim()
        if (bodyText.length > 220) bodyText = bodyText.slice(0, 220) + '…'
        tipBody.textContent = bodyText
        tipBody.style.display = bodyText ? '' : 'none'
        tipEl.setAttribute('data-show', '')
        placeTip(li)
      }, 260)
    })
    li.addEventListener('mouseleave', hideTip)
  }

  // ---- 会话上下文 ----
  function currentSessionId() {
    try {
      var raw = localStorage.getItem('dsh.sessions.current')
      if (!raw) return ''
      var o = JSON.parse(raw)
      return String((o && o.sessionId) || '')
    } catch (e) { return '' }
  }

  // ---- 数据 ----
  var state = { data: null, busy: false, open: false, tab: 'session', sessionId: '', modeScope: '' }

  function ago(iso) {
    var t = Date.parse(iso || '')
    if (!isFinite(t)) return ''
    var d = Date.now() - t
    if (d < 0) d = 0
    var m = Math.floor(d / 60000)
    if (m < 1) return '刚刚'
    if (m < 60) return m + ' 分钟前'
    var h = Math.floor(m / 60)
    if (h < 24) return h + ' 小时前'
    return Math.floor(h / 24) + ' 天前'
  }

  function hhmmss(iso) {
    var t = Date.parse(iso || '')
    if (!isFinite(t)) return '--:--:--'
    var d = new Date(t)
    var p = function (n) { return String(n).padStart(2, '0') }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
  }

  function layerList(layers) {
    var map = {}
    ;(layers || []).forEach(function (x) { map[x.layer] = x.n })
    var order = LAYER_ORDER.slice()
    ;(layers || []).forEach(function (x) {
      if (x.n > 0 && order.indexOf(x.layer) < 0) order.push(x.layer)
    })
    return { map: map, order: order }
  }

  function colorOf(layer, order) {
    if (LAYER_COLOR[layer]) return LAYER_COLOR[layer]
    var i = order.indexOf(layer)
    return EXTRA_COLORS[Math.abs(i) % EXTRA_COLORS.length]
  }

  function share(n, total) {
    if (!total || n <= 0) return 0
    return (n / total) * 100
  }

  function pctText(n, total) {
    var s = share(n, total)
    if (n > 0 && s < 0.5) return '<1%'
    return Math.round(s) + '%'
  }

  function buildStack(container, map, order, total) {
    container.textContent = ''
    if (!total) { container.appendChild(el('span', 'seg')); return }
    var any = false
    order.forEach(function (key) {
      var n = map[key] || 0
      if (n <= 0) return
      any = true
      var seg = el('span', 'seg')
      seg.style.background = colorOf(key, order)
      seg.style.flexGrow = String(n)
      seg.style.flexBasis = '0'
      seg.title = (LAYER_LABEL[key] || key) + ' ' + n + ' 条 · ' + pctText(n, total)
      container.appendChild(seg)
    })
    if (!any) container.appendChild(el('span', 'seg'))
  }

  /** 当前视图的数据源：有 session 字段时用会话维度 */
  function viewData(d) {
    if (!d) return null
    var s = d.session
    var hasSession = !!(s && s.id)
    if (state.tab === 'session' && hasSession) {
      return { total: s.total, layers: s.layers || [], recent: s.recent || [], scope: null, recentLabel: '最近写入' }
    }
    if (state.tab === 'session' && !hasSession) {
      // 旧 host：没有会话字段，降级到全局
      return { total: d.total || 0, layers: d.layers || [], recent: d.recent || [], scope: d.scope || [], recentLabel: '最近召回' }
    }
    return { total: d.total || 0, layers: d.layers || [], recent: d.recent || [], scope: d.scope || [], recentLabel: '最近召回' }
  }

  function sessionTotal(d) {
    var s = d && d.session
    return s && s.id ? s.total : null
  }

  function renderBadge(d) {
    badge.hidden = true
    badge.classList.remove('dim')
    dot.hidden = true
    if (!d) {
      dot.hidden = false
      dot.className = 'dot err'
      return
    }
    var sTotal = sessionTotal(d)
    var n = sTotal === null ? (d.total || 0) : sTotal
    var gTotal = d.total || 0
    if (n > 0) {
      badge.textContent = n > 999 ? '999+' : String(n)
      badge.hidden = false
      if (sTotal !== null && n < gTotal) badge.classList.add('dim') // 会话条数少于全局时用灰底提示
    } else {
      dot.hidden = false
      dot.className = 'dot'
    }
    trigger.title = sTotal === null
      ? '记忆 ' + gTotal + ' 条 · 档位 ' + (d.mode || '?')
      : '本对话 ' + n + ' 条 · 全局 ' + gTotal + ' 条 · 档位 ' + (d.mode || '?')
  }

  function renderTabs(d) {
    var sTotal = sessionTotal(d)
    tabSess.textContent = '本对话'
    if (sTotal !== null) tabSess.appendChild(el('span', 'n', String(sTotal)))
    tabGlobal.textContent = '全局'
    tabGlobal.appendChild(el('span', 'n', String((d && d.total) || 0)))
    tabSess.classList.toggle('on', state.tab === 'session')
    tabGlobal.classList.toggle('on', state.tab === 'global')
  }

  // ---- 档位切换 ----
  function normLevel(v) {
    return (v === 'auto' || LEVELS.indexOf(v) < 0) ? 'high' : v
  }

  function renderModes(d) {
    if (!state.modeScope) state.modeScope = currentSessionId() ? 'session' : 'global'
    var g = normLevel(d ? (d.modeGlobal || d.mode) : 'high')
    var s = (d && d.modeSession) ? normLevel(d.modeSession) : null
    var cur = state.modeScope === 'session' ? (s || g) : g
    LEVELS.forEach(function (lv) {
      var b = modeBtns[lv]
      b.classList.toggle('on', cur === lv)
      b.title = lv + (state.modeScope === 'session' && !s ? '（跟随全局）' : '')
    })
    scopeBtn.textContent = state.modeScope === 'session' ? '本对话' : '全局'
    scopeBtn.title = state.modeScope === 'session'
      ? '当前改「本对话」的档位；点击改为改全局默认'
      : '当前改「全局」默认档位；点击改回本对话'
  }

  function postMode(lv) {
    var body = { level: lv, scope: state.modeScope }
    if (state.modeScope === 'session') body.sessionId = currentSessionId()
    modeNote.hidden = true
    fetch(MODE_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then(function (r) { return r.json() })
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || '切换失败')
        refresh(true)
      })
      .catch(function (err) {
        modeNote.hidden = false
        modeNote.textContent = '档位切换失败：' + String((err && err.message) || err).slice(0, 160)
      })
  }

  function renderErrorCard(err) {
    cardStack.textContent = ''
    chipsEl.textContent = ''
    dnaEl.textContent = ''
    recentEl.textContent = ''
    cardSub.textContent = '统计读取失败'
    dnaEl.appendChild(el('div', 'err-box', String(err || '读取失败').slice(0, 200)))
  }

  function renderCard(d) {
    if (!d) { renderErrorCard('正在读取…'); return }
    renderModes(d)
    var sTotal = sessionTotal(d)
    cardSub.textContent = sTotal === null
      ? (d.total || 0) + ' 条 · 档位 ' + (d.mode || '?') + ' · 更新 ' + hhmmss(d.at)
      : '本对话 ' + sTotal + ' 条 · 档位 ' + (d.mode || '?') + ' · 更新 ' + hhmmss(d.at)
    renderTabs(d)

    var v = viewData(d)
    var L = layerList(v.layers)
    // 空数据时只保留一个空态（避免「分层/最近写入」各说一遍）
    var isEmpty = (v.total || 0) === 0
    cardStack.hidden = isEmpty
    chipsEl.hidden = isEmpty || state.tab !== 'global'
    secLayers.hidden = isEmpty
    dnaEl.hidden = isEmpty
    secRecent.hidden = isEmpty
    buildStack(cardStack, L.map, L.order, v.total)

    // 作用域 chips 只在全局视图显示
    chipsEl.textContent = ''
    if (state.tab === 'global' && v.scope) {
      v.scope.forEach(function (s) {
        var label = s.scope === 'global' ? '全局' : (s.scope === 'session' ? '会话' : String(s.scope))
        chipsEl.appendChild(el('span', 'chip', label + ' ' + s.n))
      })
    }
    chipsEl.hidden = !chipsEl.childNodes.length

    // 分层
    secLayers.textContent = '分层'
    dnaEl.textContent = ''
    var hasLayer = L.order.some(function (k) { return (L.map[k] || 0) > 0 })
    if (!hasLayer) {
      dnaEl.appendChild(el('div', 'empty', state.tab === 'session'
        ? '这个对话还没有写入记忆（会话层为空）'
        : '记忆库为空'))
    } else {
      L.order.forEach(function (key) {
        var n = L.map[key] || 0
        var row = el('div', 'dna-row' + (n ? '' : ' zero'))
        var color = colorOf(key, L.order)
        var d2 = el('span', 'dna-dot')
        d2.style.background = color
        var barWrap = el('span', 'dna-bar')
        var fill = el('span', 'dna-fill')
        fill.style.width = Math.max(n > 0 ? 1.5 : 0, share(n, v.total)) + '%'
        fill.style.background = color
        barWrap.appendChild(fill)
        row.appendChild(d2)
        row.appendChild(el('span', 'dna-name', LAYER_LABEL[key] || key))
        row.appendChild(barWrap)
        row.appendChild(el('span', 'dna-n', n))
        row.appendChild(el('span', 'dna-pct', v.total ? pctText(n, v.total) : '—'))
        dnaEl.appendChild(row)
      })
    }

    // 列表
    secRecent.textContent = v.recentLabel
    recentEl.textContent = ''
    var recent = v.recent || []
    if (!recent.length) {
      var emptyLi = el('li', 'empty2')
      emptyLi.appendChild(layersIcon())
      emptyLi.appendChild(el('div', 'empty2-t', state.tab === 'session'
        ? '这个对话还没有写入记忆'
        : '还没有召回记录'))
      emptyLi.appendChild(el('div', 'empty2-s', state.tab === 'session'
        ? '在对话里出现值得长期保留的事实/决策时，会自动写入这里'
        : 'last_used 只在检索命中时更新'))
      recentEl.appendChild(emptyLi)
    } else {
      recent.slice(0, 40).forEach(function (m) {
        var li = el('li', 'recent-row')
        var main = el('div', 'recent-main')
        var dot = el('span', 'row-dot')
        dot.style.background = colorOf(m.layer || 'fact', L.order)
        main.appendChild(dot)
        main.appendChild(el('span', 'rid', '#' + m.id))
        main.appendChild(el('span', 'rt', m.title || '(无标题)'))
        main.appendChild(el('span', 'rago', ago(m.lastUsed || m.createdAt)))
        li.appendChild(main)
        if (m.body) li.appendChild(el('div', 'recent-sub', String(m.body).slice(0, 60)))
        bindTip(li, m)
        recentEl.appendChild(li)
      })
    }

    // 新内容渲染后把列表滚回顶部
    recentEl.scrollTop = 0

    // 旧 host 提示
    noteEl.hidden = !(state.tab === 'session' && sTotal === null)
    if (!noteEl.hidden) noteEl.textContent = '当前 host 还没提供会话维度（需重启一次 3081），先显示全局。'

    // 内容变化会改变卡片高度，重新贴边
    if (state.open && !card.hidden) positionCard()
  }

  function setBusy(on) {
    state.busy = !!on
    cardRefresh.classList.toggle('spin', !!on)
  }

  function apiUrl(force) {
    var q = []
    var sid = currentSessionId()
    if (sid) q.push('session=' + encodeURIComponent(sid))
    if (force) q.push('fresh=1')
    return API + (q.length ? '?' + q.join('&') : '')
  }

  function refresh(force) {
    if (state.busy) return
    state.sessionId = currentSessionId()
    setBusy(true)
    fetch(apiUrl(force), { cache: 'no-store' })
      .then(function (r) { return r.json() })
      .then(function (d) {
        if (!d || !d.ok) throw new Error((d && d.error) || 'stats 读取失败')
        state.data = d
        renderBadge(d)
        if (state.open) renderCard(d)
      })
      .catch(function (err) {
        renderBadge(null)
        if (state.open) renderErrorCard((err && err.message) || err)
      })
      .finally(function () { setBusy(false) })
  }

  // ---- 定位 ----
  function positionCard() {
    if (card.hidden) return
    var r = host.getBoundingClientRect()
    if (!r.width) { closeCard(); return }
    var w = Math.min(CARD_W, window.innerWidth - 16)
    card.style.width = w + 'px'
    var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8)
    var h = card.offsetHeight || 380
    var top = r.bottom + 8
    if (top + h > window.innerHeight - 8) {
      var up = r.top - 8 - h
      top = up >= 8 ? up : Math.max(8, window.innerHeight - 8 - h)
    }
    card.style.left = Math.round(left) + 'px'
    card.style.top = Math.round(top) + 'px'
  }

  function openCard() {
    if (state.open) return
    state.open = true
    card.hidden = false
    trigger.setAttribute('data-open', '')
    // 默认视图：本对话；若当前没有会话 id 就用全局
    state.tab = currentSessionId() ? 'session' : 'global'
    renderCard(state.data)
    positionCard()
    refresh(true)
  }

  function closeCard() {
    if (!state.open) return
    state.open = false
    card.hidden = true
    trigger.removeAttribute('data-open')
    hideTip()
  }

  recentEl.addEventListener('scroll', hideTip)

  trigger.addEventListener('click', function (e) {
    e.preventDefault()
    e.stopPropagation()
    if (state.open) closeCard()
    else openCard()
  })
  trigger.addEventListener('pointerdown', function (e) { e.stopPropagation() })
  cardRefresh.addEventListener('click', function (e) { e.stopPropagation(); refresh(true) })
  tabSess.addEventListener('click', function (e) {
    e.stopPropagation()
    state.tab = 'session'
    renderCard(state.data)
  })
  tabGlobal.addEventListener('click', function (e) {
    e.stopPropagation()
    state.tab = 'global'
    renderCard(state.data)
  })

  document.addEventListener('pointerdown', function (e) {
    if (!state.open) return
    var path = e.composedPath ? e.composedPath() : []
    if (path.indexOf(host) >= 0) return
    closeCard()
  }, true)

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.open) closeCard()
  })

  window.addEventListener('resize', positionCard)
  window.addEventListener('scroll', positionCard, true)

  // ---- 挂载 ----
  var ANCHORS = [
    '[data-slot="conversation.session.header.utilities"]',
    '[data-slot="conversation.session.header.actions"]',
    '[data-conversation-header-corner]',
  ]

  function findAnchor() {
    for (var i = 0; i < ANCHORS.length; i++) {
      var a = document.querySelector(ANCHORS[i])
      if (a) return a
    }
    return null
  }

  function place() {
    var a = findAnchor()
    if (!a) { host.hidden = true; return false }
    if (host.parentNode !== a) a.insertBefore(host, a.firstChild)
    host.hidden = false
    return true
  }

  var pending = false
  function watch() {
    if (pending) return
    pending = true
    requestAnimationFrame(function () {
      pending = false
      place()
      // 会话切换时立即换数据
      var sid = currentSessionId()
      if (sid !== state.sessionId) {
        state.sessionId = sid
        refresh(false)
      }
      if (state.open) positionCard()
    })
  }

  function boot() {
    if (!document.body) return false
    place()
    if (!document.body.contains(host)) document.body.appendChild(host)
    var mo = new MutationObserver(watch)
    mo.observe(document.documentElement, { childList: true, subtree: true })
    return true
  }

  if (!boot()) document.addEventListener('DOMContentLoaded', boot)

  state.sessionId = currentSessionId()
  renderBadge(null)
  refresh(false)
  setInterval(function () {
    if (!document.hidden) refresh(false)
  }, REFRESH_MS)
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) refresh(false)
  })
})()
