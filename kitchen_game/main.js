(async function () {
  const FILES = ["config", "rooms", "items", "recipes", "npcs", "commands"];
  const DATA = {};
  const screen = document.getElementById("screen");

  try {
    const results = await Promise.all(FILES.map(f => fetch(`./data/${f}.json`).then(r => { if (!r.ok) throw new Error(`data/${f}.json —— HTTP ${r.status}`); return r.json(); })));
    FILES.forEach((f, i) => (DATA[f] = results[i]));
  } catch (e) {
    screen.innerHTML = `<div style="color:#f85149;padding:20px;white-space:normal">⚠ 数据加载失败：${e.message}<br>请用 localhost 打开。</div>`;
    return;
  }

  VM.boot(DATA, screen);

  const itemsBar = document.getElementById("items-bar"), invBar = document.getElementById("inventory-bar"), commandsBar = document.getElementById("commands-bar"), sceneActionsBar = document.getElementById("scene-actions-bar"), hintEl = document.getElementById("hint"), mapBar = document.getElementById("map-bar"), shopSection = document.getElementById("shop-section"), shopBar = document.getElementById("shop-bar"), npcsSection = document.getElementById("npcs-section"), npcsBar = document.getElementById("npcs-bar");

  let selectedItemId = null, selectedNpcId = null;

  function renderMap() {
    const data = VM.getData(), state = VM.getState(); mapBar.innerHTML = "";
    for (const id in data.rooms) {
      const room = data.rooms[id], btn = document.createElement("button");
      btn.className = "map-btn" + (state.room === id ? " active" : ""); btn.textContent = room.name;
      btn.onclick = () => {
        if (state.room !== id) { VM.goto(id); selectedItemId = null; selectedNpcId = null; renderMap(); renderShop(); renderNpcs(); renderItems(); renderInventory(); renderCommands(); updateHint(); }
      };
      mapBar.appendChild(btn);
    }
  }

  function renderNpcs() {
    const state = VM.getState();
    if (state.room !== "dining" || state.npcs.length === 0) { npcsSection.style.display = "none"; selectedNpcId = null; return; }
    npcsSection.style.display = "block"; npcsBar.innerHTML = "";
    for (const npc of state.npcs) {
      const btn = document.createElement("button"); btn.className = "item-btn" + (selectedNpcId === npc.id ? " selected" : ""); btn.textContent = `${npc.name} (等 ${npc.patience}s) 想吃：${npc.orderName}`;
      btn.onclick = () => { selectedNpcId = (selectedNpcId === npc.id) ? null : npc.id; renderNpcs(); updateHint(); };
      npcsBar.appendChild(btn);
    }
  }

  function renderShop() {
    const state = VM.getState(), data = VM.getData();
    if (state.room !== "market") { shopSection.style.display = "none"; return; }
    const keepTop = shopBar.scrollTop; // 每 800ms 重建会清空列表，得把滚动位置还回去
    shopSection.style.display = "block"; shopBar.innerHTML = "";

    const market = data.rooms.market || {};
    // 兼容旧结构：没有 stalls 时按单个摊位处理
    const stalls = market.stalls || [{ name: "商品", items: market.shop || [] }];
    if (stalls.length === 0) { shopBar.innerHTML = '<span class="empty">今天没有开张。</span>'; return; }

    for (const stall of stalls) {
      const wrap = document.createElement("div"); wrap.className = "stall";
      const title = document.createElement("div"); title.className = "stall-title"; title.textContent = stall.name;
      wrap.appendChild(title);

      const row = document.createElement("div"); row.className = "bar";
      const goods = stall.items || [];
      if (goods.length === 0) {
        row.innerHTML = '<span class="empty">今天没货，明天再来看看。</span>';
      }
      for (const item of goods) {
        const def = data.items[item.id] || {}, btn = document.createElement("button");
        btn.className = "item-btn"; btn.textContent = `买 ${def.name || item.id} (${item.price}元)`;
        btn.onclick = () => { if (VM.buy(item.id, item.price)) renderInventory(); };
        row.appendChild(btn);
      }
      wrap.appendChild(row);
      shopBar.appendChild(wrap);
    }
    shopBar.scrollTop = keepTop;
  }

  function renderItems() {
    const state = VM.getState(), data = VM.getData(); itemsBar.innerHTML = "";
    const ids = Object.keys(state.items);
    if (ids.length === 0) { itemsBar.innerHTML = '<span class="empty">台面上什么也没有</span>'; return; }
    for (const id of ids) {
      const inst = state.items[id], def = data.items[id] || {}, stateDef = (def.states || {})[inst.state] || {};
      const btn = document.createElement("button"); btn.className = "item-btn" + (selectedItemId === id ? " selected" : ""); btn.textContent = stateDef.desc || `${def.name || id}（${inst.state}）`;
      btn.onclick = () => { selectedItemId = (selectedItemId === id) ? null : id; renderItems(); renderCommands(); updateHint(); };
      itemsBar.appendChild(btn);
    }
  }

  function renderInventory() {
    const state = VM.getState(), data = VM.getData(); invBar.innerHTML = "";
    if (state.inv.length === 0) { invBar.innerHTML = '<span class="empty">（空）</span>'; return; }
    const counts = {};
    for (const item of state.inv) { const key = `${item.id}_${item.state || 'default'}`; if (!counts[key]) counts[key] = { ...item, count: 0 }; counts[key].count++; }
    for (const key in counts) {
      const item = counts[key], def = data.items[item.id] || {}, stateDef = (def.states || {})[item.state] || {};
      const btn = document.createElement("button"); btn.className = "item-btn"; btn.textContent = `${stateDef.desc || def.name || item.id} *${item.count}`;
      if (!!def.states) {
        btn.title = "点击放到台面";
        btn.onclick = () => { selectedItemId = null; VM.input(`放上台面 ${item.id}`); renderItems(); renderInventory(); renderCommands(); updateHint(); };
      } else { btn.title = "工具"; btn.style.opacity = "0.7"; btn.style.cursor = "default"; }
      invBar.appendChild(btn);
    }
  }

  function renderCommands() {
    const data = VM.getData(), state = VM.getState(); commandsBar.innerHTML = ""; sceneActionsBar.innerHTML = "";

    // 动态场景动作
    if (selectedItemId && state.items[selectedItemId]) {
      const itemInst = state.items[selectedItemId], itemDef = data.items[itemInst.id] || {}, stateDef = (itemDef.states || {})[itemInst.state] || {}, actions = stateDef.actions || {};
      for (const actionName in actions) {
        const actionCfg = actions[actionName];
        let reqTools = typeof actionCfg === 'object' ? actionCfg.requireTools : null, hasAllTools = true, missingTools = [];
        if (reqTools) { for (const t of reqTools) { if (!state.inv.some(i => i.id === t)) { missingTools.push(data.items[t]?.name || t); hasAllTools = false; } } }
        const btn = document.createElement("button"); btn.className = "cmd-btn scene-btn"; btn.textContent = actionName;
        if (!hasAllTools) {
          btn.disabled = true; btn.style.opacity = "0.4"; btn.style.cursor = "not-allowed"; btn.title = `缺少工具：${missingTools.join("、")}`;
        } else {
          btn.onclick = () => { VM.doAction(selectedItemId, actionName); renderItems(); renderInventory(); updateHint(); };
        }
        sceneActionsBar.appendChild(btn);
      }
    }

    // 基础操作
    for (const verb in data.commands) {
      const cmd = data.commands[verb];
      if (cmd.room && cmd.room !== state.room) continue;
      if (cmd.isSceneAction) continue;

      let missingTools = [];
      if (cmd.requireTools) { for (const t of cmd.requireTools) { if (!state.inv.some(i => i.id === t)) missingTools.push(data.items[t]?.name || t); } }
      const hasAllTools = missingTools.length === 0;

      const btn = document.createElement("button"); btn.textContent = verb; btn.className = "cmd-btn";
      if (!hasAllTools) {
        btn.disabled = true; btn.style.opacity = "0.4"; btn.style.cursor = "not-allowed"; btn.title = `缺少工具：${missingTools.join("、")}`;
      } else {
        btn.onclick = () => {
          if (verb === "出餐") {
            if (!selectedNpcId) return VM.out("请先在顾客列表选中要交菜的顾客！", "sys");
            if (!selectedItemId) return VM.out("请先在台面选中你要端上去的菜！", "sys");
            VM.serve(selectedNpcId, selectedItemId);
            selectedItemId = null; selectedNpcId = null;
            renderNpcs(); renderItems(); renderInventory(); renderCommands(); updateHint(); return;
          }
          let text = verb;
          if (cmd.needTarget) {
            if (!selectedItemId) return VM.out(`先在上面选一个物品，再点「${verb}」。`, "sys");
            text = `${verb} ${data.items[selectedItemId]?.name || selectedItemId}`;
          }
          VM.input(text); renderItems(); renderInventory(); renderCommands(); updateHint();
        };
      }
      commandsBar.appendChild(btn);
    }
  }

  function updateHint() {
    if (selectedNpcId) {
      const state = VM.getState(), npc = state.npcs.find(n => n.id === selectedNpcId);
      if (!npc) { selectedNpcId = null; return updateHint(); }
      hintEl.textContent = (selectedItemId && state.items[selectedItemId]) ? `准备把【${state.items[selectedItemId].name}】给 ${npc.name}，请点击基础操作里的【出餐】按钮。` : `已选中顾客：${npc.name}。请在台面选中做好的菜。`;
      return;
    }
    if (!selectedItemId) return hintEl.textContent = "提示：点击台面物品选中，下方自动出现可用动作。点击背包食材放上台面。";
    const data = VM.getData(), inst = VM.getState().items[selectedItemId];
    if (!inst) { selectedItemId = null; return updateHint(); }
    const def = data.items[selectedItemId] || {}, stateDef = (def.states || {})[inst.state] || {};
    hintEl.textContent = `已选中台面：${stateDef.desc || def.name || selectedItemId}（再次点击取消选中）`;
  }

  renderMap(); renderShop(); renderNpcs(); renderItems(); renderInventory(); renderCommands(); updateHint();
  setInterval(() => { renderMap(); renderShop(); renderNpcs(); renderItems(); renderInventory(); renderCommands(); updateHint(); }, 800);

  // ==================== 存读档 ====================
  const modal = document.getElementById("save-modal"), modalTitle = document.getElementById("modal-title"), saveInputArea = document.getElementById("save-input-area"), saveListArea = document.getElementById("save-list-area"), saveNameInput = document.getElementById("save-name-input");
  document.getElementById("btn-close-modal").onclick = () => modal.style.display = "none";
  document.getElementById("btn-open-save").onclick = () => { modal.style.display = "flex"; modalTitle.textContent = "保存进度"; saveInputArea.style.display = "block"; saveListArea.style.display = "none"; saveNameInput.value = `存档 - ${new Date().toLocaleTimeString()}`; };
  document.getElementById("btn-do-save").onclick = () => { if (VM.save(saveNameInput.value.trim())) modal.style.display = "none"; };
  document.getElementById("btn-open-load").onclick = () => { modal.style.display = "flex"; modalTitle.textContent = "读取存档"; saveInputArea.style.display = "none"; saveListArea.style.display = "block"; renderSaveList(); };
  
  function renderSaveList() {
    const saves = VM.getSaves(); saveListArea.innerHTML = "";
    if (saves.length === 0) return saveListArea.innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:10px;">暂无存档</div>';
    saves.reverse().forEach(s => {
      const item = document.createElement("div"); item.className = "save-list-item";
      item.innerHTML = `<div class="save-list-info"><div class="save-list-name">${s.name}</div><div class="save-list-date">${s.date}</div></div><div class="save-list-actions"><button class="cmd-btn btn-load" style="color:var(--accent-green); border-color:var(--accent-green);">读取</button><button class="cmd-btn btn-del" style="color:#f85149; border-color:#f85149;">删除</button></div>`;
      item.querySelector(".btn-load").onclick = () => {
        if (VM.load(s.id)) { modal.style.display = "none"; selectedItemId = null; selectedNpcId = null; renderMap(); renderShop(); renderNpcs(); renderItems(); renderInventory(); renderCommands(); updateHint(); }
      };
      item.querySelector(".btn-del").onclick = () => { if (confirm("确定删除该存档吗？")) { VM.deleteSave(s.id); renderSaveList(); } };
      saveListArea.appendChild(item);
    });
  }

  // ==================== 菜单管理 ====================
  const menuModal = document.getElementById("menu-modal"), menuListArea = document.getElementById("menu-list-area");
  document.getElementById("btn-close-menu").onclick = () => menuModal.style.display = "none";
  document.getElementById("btn-open-menu").onclick = () => { menuModal.style.display = "flex"; renderMenuList(); };

  function renderMenuList() {
    const state = VM.getState(), data = VM.getData();
    menuListArea.innerHTML = "";

    if (state.unlockedRecipes.length === 0) {
      menuListArea.innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:10px;">你还没有研发任何菜谱，快去厨房研发吧！</div>';
      return;
    }

    state.unlockedRecipes.forEach(rId => {
      const r = data.recipes[rId];
      if (!r) return;
      
      const isOnMenu = state.menu[rId] !== undefined;
      const currentPrice = isOnMenu ? state.menu[rId] : r.price;
      const basePrice = r.price;

      const item = document.createElement("div");
      item.className = "save-list-item";
      item.style.flexWrap = "wrap";
      
      item.innerHTML = `
        <div class="save-list-info" style="width: 100%; flex-direction: row; justify-content: space-between; margin-bottom: 8px;">
          <span class="save-list-name">${r.name}</span>
          <span style="font-size:12px; color:var(--text-muted);">参考价: ${basePrice} 元</span>
        </div>
        <div style="display:flex; gap:8px; align-items:center; width:100%;">
          <span style="font-size:13px;">定价:</span>
          <input type="number" min="0" class="menu-price-input" data-id="${rId}" value="${currentPrice}" style="width: 70px; padding:4px; margin-bottom:0; border-radius:4px; border:1px solid var(--border-color); background:var(--bg-screen); color:var(--text-main); font-family:inherit;">
          <button class="cmd-btn ${isOnMenu ? 'btn-remove' : 'btn-add'}" data-id="${rId}" style="margin-left:auto; color:${isOnMenu ? '#f85149' : 'var(--accent-green)'}; border-color:${isOnMenu ? '#f85149' : 'var(--accent-green)'};">
            ${isOnMenu ? '下架' : '上架'}
          </button>
        </div>
      `;

      const btn = item.querySelector("button"), input = item.querySelector("input");
      
      btn.onclick = () => {
        const price = Number(input.value);
        if (isNaN(price) || price < 0) return alert("请输入合法的价格！");
        if (isOnMenu) delete state.menu[rId];
        else state.menu[rId] = price;
        renderMenuList();
      };

      input.oninput = () => {
        const price = Number(input.value);
        if (!isNaN(price) && price >= 0) {
          if (state.menu[rId] !== undefined) {
            state.menu[rId] = price;
          }
        }
      };

      menuListArea.appendChild(item);
    });
  }

  // ==================== 主题切换 ====================
  const themeBtn = document.getElementById("theme-btn");
  function initTheme() {
    if (localStorage.getItem("kitchen_theme") === "dark") { document.documentElement.setAttribute("data-theme", "dark"); themeBtn.textContent = "☀️ 浅色模式"; }
    else { document.documentElement.removeAttribute("data-theme"); themeBtn.textContent = "🌙 深色模式"; }
  }
  themeBtn.onclick = () => {
    if (document.documentElement.getAttribute("data-theme") === "dark") { document.documentElement.removeAttribute("data-theme"); themeBtn.textContent = "🌙 深色模式"; localStorage.setItem("kitchen_theme", "light"); }
    else { document.documentElement.setAttribute("data-theme", "dark"); themeBtn.textContent = "☀️ 浅色模式"; localStorage.setItem("kitchen_theme", "dark"); }
  };
  initTheme();

  // ==================== 菜谱大全 ====================
  const recipeBtn = document.getElementById("recipe-btn"), recipeModal = document.getElementById("recipe-modal"), recipeBody = document.getElementById("recipe-body");
  if (recipeBtn && recipeModal) {
    document.getElementById("btn-close-recipe").onclick = () => recipeModal.style.display = "none";
    recipeBtn.onclick = () => { renderRecipeBook(); recipeModal.style.display = "flex"; };
  }

  function ingLabel(data, id, st) {
    const def = data.items[id] || {}, sd = (def.states || {})[st] || {};
    return sd.desc || def.name || id;
  }

  function renderRecipeBook() {
    const data = VM.getData();
    const list = Object.keys(data.recipes).map(id => Object.assign({ id }, data.recipes[id])).sort((a, b) => a.price - b.price);
    if (!list.length) { recipeBody.innerHTML = '<div class="empty">还没有菜谱。</div>'; return; }
    const rows = list.map(r => {
      const ings = Object.keys(r.ingredients).map(i => ingLabel(data, i, r.ingredients[i])).join(" ＋ ");
      return `<div class="recipe-row"><div class="recipe-top"><span class="recipe-name">${r.name}</span><span class="recipe-price">${r.price} 元</span></div><div class="recipe-ing">${ings}</div></div>`;
    }).join("");
    recipeBody.innerHTML = `<div class="empty" style="margin-bottom:6px;">共 ${list.length} 道，按售价从低到高</div>` + rows;
  }

  // ==================== 更新日志 ====================
  const updateBtn = document.getElementById("update-btn"), updateModal = document.getElementById("update-modal"), updateBody = document.getElementById("update-body");
  if (updateBtn && updateModal) {
    document.getElementById("btn-close-update").onclick = () => updateModal.style.display = "none";
    updateBtn.onclick = () => { updateModal.style.display = "flex"; };
    fetch("./data/gengxin.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(log => {
      const entries = log.entries || (Array.isArray(log) ? log : []);
      updateBody.innerHTML = entries.map(e => `
        <div class="log-entry">
          <div class="log-head"><span class="log-ver">v${e.version || ""}</span><span class="log-date">${e.date || ""}</span></div>
          <ul>${(e.changes || []).map(c => `<li>${c}</li>`).join("")}</ul>
        </div>`).join("") || '<div class="empty">暂无更新内容。</div>';
    }).catch(() => { updateBtn.style.display = "none"; });
  }

  // ==================== 封面 ====================
  const cover = document.getElementById("cover"), startBtn = document.getElementById("start-btn");
  const askModal = document.getElementById("ask-modal");
  startBtn.onclick = () => {
    cover.classList.add("hidden");
    setTimeout(() => cover.remove(), 500);
    // 每次开新档都问一次会不会玩
    setTimeout(() => { askModal.style.display = "flex"; }, 700);
  };
  document.getElementById("ask-yes").onclick = () => { askModal.style.display = "none"; Tutorial.start(); };
  document.getElementById("ask-no").onclick = () => { askModal.style.display = "none"; };

  // ==================== 游戏内新手引导 ====================
  const Tutorial = (function () {
    const S = () => VM.getState();
    const hasInv = id => S().inv.some(i => i.id === id);
    const onTable = id => !!S().items[id];
    const stateOf = id => (S().items[id] || {}).state;
    const btnByText = (sel, text) => {
      const list = document.querySelectorAll(sel);
      for (const el of list) if (el.textContent.includes(text)) return el;
      return null;
    };
    const buyBtn = id => btnByText("#shop-bar .item-btn", "买 " + ((VM.getData().items[id] || {}).name || id));
    const firstMissing = ids => { for (const id of ids) if (!hasInv(id)) { const b = buyBtn(id); if (b) return b; } return null; };

    const STEPS = [
      { target: () => btnByText("#map-bar .map-btn", "早市"), text: "跟着点就行。<br>先点「<b>早市</b>」，菜和刀都在那儿。" },
      {
        target: () => firstMissing(["knife", "pan"]),
        need: () => hasInv("knife") && hasInv("pan"),
        text: "在<b>杂货摊</b>把「<b>菜刀</b>」和「<b>铁锅</b>」都买下。<br>两样缺一不可，只买一样过不去。"
      },
      {
        target: () => firstMissing(["tomato", "egg"]),
        need: () => hasInv("tomato") && hasInv("egg"),
        text: "再买「<b>番茄</b>」和「<b>鸡蛋</b>」，两样都要。<br>番茄在瓜果摊，鸡蛋在干货摊。"
      },
      { target: () => btnByText("#map-bar .map-btn", "厨房"), text: "回「<b>厨房</b>」。台面是这游戏唯一的工作台。" },
      {
        target: () => document.querySelector("#inventory-bar"),
        need: () => onTable("tomato") && onTable("egg"),
        text: "点背包里的<b>番茄</b>和<b>鸡蛋</b>，它们会自己摆上台面。<br>台面上得有两样东西才能继续。"
      },
      {
        target: () => document.querySelector("#items-bar"),
        need: () => selectedItemId === "tomato" || selectedItemId === "egg",
        text: "点台面上的食材<b>选中</b>它，下面才会冒出它能做的事。"
      },
      {
        target: () => document.querySelector("#scene-actions-bar"),
        need: () => stateOf("tomato") === "cooked" && stateOf("egg") === "cooked",
        text: "按「<b>洗 → 切 → 炒</b>」把番茄和鸡蛋都做到「炒熟」。<br>每样都要走完这三步，炒要等 3 秒。"
      },
      {
        target: () => btnByText("#commands-bar .cmd-btn", "研发"),
        need: () => S().unlockedRecipes.includes("tomato_egg"),
        text: "两样都炒熟、同时摆在台面上，再点「<b>研发</b>」。<br>第一次做成会顺手解锁配方。"
      },
      { target: () => document.querySelector("#btn-open-menu"), text: "点「<b>📋 管理菜单</b>」，给番茄炒蛋定个价（参考 14 元）。" },
      {
        target: () => document.querySelector("#menu-list-area"),
        need: () => S().menu["tomato_egg"] !== undefined,
        text: "填好价格后点「<b>上架</b>」。<br>没上架的菜，客人不会点。"
      },
      { target: () => document.querySelector("#btn-close-menu"), text: "点「<b>关闭</b>」收起菜单窗口。" },
      { target: () => btnByText("#map-bar .map-btn", "餐厅"), text: "去「<b>餐厅</b>」招呼客人。" },
      {
        target: () => btnByText("#commands-bar .cmd-btn", "来客"),
        need: () => S().npcs.length > 0,
        text: "点「<b>来客</b>」，等顾客推门进来。"
      },
      {
        target: () => document.querySelector("#npcs-section"),
        need: () => S().npcs.length === 0,
        text: "先点<b>顾客</b>，再点台面上做好的<b>菜</b>，最后点「<b>出餐</b>」。<br>标价别超他心理上限，不然掀桌走人。"
      }
    ];
    let idx = 0, timer = null, glow = null, tip = null, active = false;

    function resolve(step) {
      if (!step) return null;
      if (step.target) return step.target();
      if (step.match) return btnByText(step.sel, step.match);
      return document.querySelector(step.sel);
    }

    let lastAutoScroll = -1, lastScrollAt = 0, scrollRepaint = null;

    // 找最近的可滚动祖先（早市摊列表、背包横条等）
    function scrollParentOf(el) {
      let p = el.parentElement;
      while (p && p !== document.body && p !== document.documentElement) {
        const cs = getComputedStyle(p);
        const canY = /(auto|scroll)/.test(cs.overflowY) && p.scrollHeight - p.clientHeight > 2;
        const canX = /(auto|scroll)/.test(cs.overflowX) && p.scrollWidth - p.clientWidth > 2;
        if (canY || canX) return p;
        p = p.parentElement;
      }
      return null;
    }

    // 手动滚动：先滚容器，再滚整页
    function scrollTo(el) {
      const p = scrollParentOf(el);
      if (p) {
        const er = el.getBoundingClientRect(), pr = p.getBoundingClientRect();
        p.scrollTop += (er.top - pr.top) - (pr.height - er.height) / 2;
        p.scrollLeft += (er.left - pr.left) - (pr.width - er.width) / 2;
      }
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight;
      if (r.top < 8 || r.bottom > vh - 8) {
        const y = window.scrollY + r.top - Math.max(8, (vh - r.height) / 2);
        window.scrollTo(0, Math.max(0, y));
      }
    }

    // 目标没露出来就滚过去。注意要同时判断「视口」和「滚动容器」两条边界：
    // 元素可能位置在视口内，但被上面那个 overflow 容器裁掉了（早市列表就是这样）
    function keepInView(el) {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return false;
      const vh = window.innerHeight || document.documentElement.clientHeight, vw = window.innerWidth;
      let hidden = r.top < 8 || r.bottom > vh - 8 || r.left < 8 || r.right > vw - 8;
      const p = scrollParentOf(el);
      if (p) {
        const pr = p.getBoundingClientRect();
        if (r.top < pr.top + 4 || r.bottom > pr.bottom - 4 || r.left < pr.left + 4 || r.right > pr.right - 4) hidden = true;
      }
      if (!hidden) return false;
      // 同一步短时间内不反复拉扯
      if (lastAutoScroll === idx && Date.now() - lastScrollAt < 1200) return false;
      lastAutoScroll = idx; lastScrollAt = Date.now();
      scrollTo(el);
      return true;
    }

    function paint() {
      const step = STEPS[idx];
      if (!step) return finish();
      // 有硬性条件的步骤：条件满足才放行，点错东西不会过
      if (step.need && step.need()) return show(idx + 1);
      const el = resolve(step);
      const scrolled = keepInView(el);
      const r = el ? el.getBoundingClientRect() : null;
      if (r && r.width > 0 && r.height > 0) {
        glow.style.display = "block";
        glow.style.top = (r.top - 4) + "px";
        glow.style.left = (r.left - 4) + "px";
        glow.style.width = (r.width + 8) + "px";
        glow.style.height = (r.height + 8) + "px";
        const tw = tip.offsetWidth || 300, th = tip.offsetHeight || 120, vw = window.innerWidth, vh = window.innerHeight;
        const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
        const left = clamp(r.left, 8, vw - tw - 8);
        // 别盖住这一步要用的东西。台面（菜品）最要紧，背包次之，命令栏再次
        const reserved = [["items-bar", 3], ["inventory-bar", 1.5], ["commands-bar", 0.5]]
          .map(([id, weight]) => {
            const b = document.getElementById(id);
            if (!b || b.offsetParent === null || b === el || b.contains(el)) return null;
            const q = b.getBoundingClientRect();
            return q.width > 0 && q.height > 0 ? { q, weight } : null;
          })
          .filter(Boolean);
        const cands = [
          { top: r.bottom + 10, left },                                  // 下
          { top: r.top - th - 10, left },                                // 上
          { top: clamp(r.top, 8, vh - th - 8), left: r.right + 12 },     // 右
          { top: clamp(r.top, 8, vh - th - 8), left: r.left - tw - 12 }, // 左
          { top: 8, left: 8 },                                           // 左上角兜底
          { top: 8, left: clamp(vw - tw - 12, 8, vw - tw - 8) },         // 右上角兜底
          { top: clamp(vh - th - 12, 8, vh - th - 8), left: 8 }          // 左下角兜底
        ];
        const fits = c => c.top >= 8 && c.top + th <= vh - 8 && c.left >= 8 && c.left + tw <= vw - 8;
        const penalty = c => reserved.reduce((s, { q, weight }) =>
          s + (c.left < q.right && c.left + tw > q.left && c.top < q.bottom && c.top + th > q.top ? weight : 0), 0);
        // 同样“干净”的情况下，优先离目标近的
        const dist = c => Math.abs(c.top + th / 2 - (r.top + r.height / 2)) / 240;
        let best = cands[0], bestScore = -1e9;
        for (const c of cands) {
          const score = (fits(c) ? 6 : 0) - penalty(c) - dist(c);
          if (score > bestScore) { bestScore = score; best = c; }
        }
        // 硬保险：台面是点菜的地方，绝不能被提示框压住
        const ib = document.getElementById("items-bar");
        if (ib && ib !== el && !ib.contains(el)) {
          const b = ib.getBoundingClientRect();
          const covers = best.left < b.right && best.left + tw > b.left && best.top < b.bottom && best.top + th > b.top;
          if (covers) best = { top: 8, left: clamp(r.left, 8, vw - tw - 8) };
        }
        tip.style.top = best.top + "px"; tip.style.left = best.left + "px";
      } else {
        // 目标还没出现，提示框居中显示
        glow.style.display = "none";
        tip.style.top = "50%"; tip.style.left = "50%";
        tip.style.transform = "translate(-50%, -50%)";
        return;
      }
      tip.style.transform = "none";
    }

    function show(n) {
      idx = n;
      const step = STEPS[idx];
      if (!step) return finish();
      tip.querySelector(".tut-tip-step").textContent = `新手引导 ${idx + 1} / ${STEPS.length}`;
      tip.querySelector(".tut-tip-text").innerHTML = step.text;
      const nextBtn = tip.querySelector(".tut-next");
      nextBtn.textContent = idx === STEPS.length - 1 ? "完成" : "下一步";
      // 需要按步骤真做对的环节，不给“下一步”偷懒
      nextBtn.style.display = step.need ? "none" : "";
      tip.style.display = "block";
      paint();
    }

    function next() { if (!active) return; show(idx + 1); }

    function finish() {
      active = false;
      clearInterval(timer);
      clearTimeout(scrollRepaint); lastAutoScroll = -1;
      document.removeEventListener("click", onClick, true);
      if (glow) glow.remove();
      if (tip) tip.remove();
      glow = tip = null;
      VM.out("🎓 引导结束。想再看一遍，点基础操作里的「🎓 新手引导」。", "sys");
    }

    function stop(silent) {
      if (!silent) finish();
      else { active = false; clearInterval(timer); document.removeEventListener("click", onClick, true); if (glow) glow.remove(); if (tip) tip.remove(); glow = tip = null; }
    }

    function onClick(e) {
      if (!active) return;
      const step = STEPS[idx];
      if (!step || step.need) return; // 有条件校验的步骤只认条件，不认点击
      const el = resolve(step);
      if (el && (el === e.target || el.contains(e.target))) setTimeout(next, 120);
    }

    function start(force) {
      if (active) { active = false; clearInterval(timer); document.removeEventListener("click", onClick, true); if (glow) glow.remove(); if (tip) tip.remove(); glow = tip = null; }
      active = true; idx = 0;
      glow = document.createElement("div"); glow.className = "tut-glow";
      tip = document.createElement("div"); tip.className = "tut-tip";
      tip.innerHTML = '<div class="tut-tip-step"></div><div class="tut-tip-text"></div>' +
        '<div class="tut-tip-bar"><button class="tut-skip">跳过教程</button><button class="tut-next">下一步</button></div>';
      document.body.appendChild(glow);
      document.body.appendChild(tip);
      tip.querySelector(".tut-skip").onclick = () => stop(false);
      tip.querySelector(".tut-next").onclick = next;
      document.addEventListener("click", onClick, true);
      timer = setInterval(paint, 400);
      show(0);
      return true;
    }

    return { start, stop: () => stop(true), active: () => active };
  })();

  // 手动重看引导（不受“已完成”标记限制）
  const replayBtn = document.getElementById("btn-replay-tutorial") || document.getElementById("btn-tutorial");
  if (replayBtn) replayBtn.onclick = () => {
    const a = document.getElementById("ask-modal");
    if (a) a.style.display = "none";
    Tutorial.start(true);
  };
})();