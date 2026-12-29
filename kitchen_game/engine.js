/* ============================================================
 * engine.js —— 虚拟机（解释器）3.0 菜单博弈版
 * ============================================================ */
const VM = (function () {
  let DATA = null;
  let state = null;
  let outEl = null;
  let timer = null;

  function out(text, cls) {
    const line = document.createElement("div");
    line.className = "line" + (cls ? " " + cls : "");
    line.textContent = text;
    outEl.appendChild(line);
    outEl.scrollTop = outEl.scrollHeight;
  }

  function getPath(obj, path) {
    if (!obj || !path) return undefined;
    return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }
  
  function setPath(obj, path, val) {
    const keys = path.split(".");
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (cur[keys[i]] == null) cur[keys[i]] = {};
      cur = cur[keys[i]];
    }
    cur[keys[keys.length - 1]] = val;
  }

  function render(text, ctx) {
    if (text == null) return "";
    return String(text).replace(/\{([^}]+)\}/g, (_, expr) => {
      expr = expr.trim();
      if (expr === "inventory") {
        if (!state.inv.length) return "（空）";
        return state.inv.map(i => {
          const def = DATA.items[i.id] || {};
          const stateDef = (def.states || {})[i.state] || {};
          return stateDef.desc || def.name || i.id;
        }).join("、");
      }
      if (expr === "money") return String(Number(state.money.toFixed(2)));
      if (expr === "room.name") return DATA.rooms[state.room]?.name || state.room;
      if (expr === "room.desc") return DATA.rooms[state.room]?.desc || "";
      const v = getPath(ctx, expr) ?? getPath(state, expr);
      return v == null ? "" : String(v);
    });
  }

  const CMP = {
    ">=": (a, b) => a >= b, "<=": (a, b) => a <= b, ">": (a, b) => a > b,
    "<": (a, b) => a < b, "==": (a, b) => a === b, "!=": (a, b) => a !== b
  };

  function evalCond(cond, ctx) {
    if (cond == null) return true;
    if (typeof cond === "boolean") return cond;
    if (cond.and) return cond.and.every(c => evalCond(c, ctx));
    if (cond.or)  return cond.or.some(c => evalCond(c, ctx));
    if (cond.not) return !evalCond(cond.not, ctx);
    if (cond.has !== undefined) return state.inv.some(i => i.id === cond.has);
    if (cond.state !== undefined) {
      const val = getPath(ctx, cond.state) ?? getPath(state, cond.state);
      const op = Object.keys(cond).find(k => CMP[k]);
      if (!op) return val != null;
      return CMP[op](val, cond[op]);
    }
    return Object.keys(cond).every(k => {
      const val = getPath(ctx, k) ?? getPath(state, k);
      return val === cond[k];
    });
  }

  // 生成随机整数
  function rand(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  /* ============================================================
   * 工具：品质与耐久
   * 品质只管工具（items 里带 tool:true 的），食材和菜不受影响。
   * 三个效果：耐久上限 / 每次磨损 / 动作耗时。
   * ============================================================ */
  const QUALITY = {
    1: { name: "低", maxMul: 0.7, wearMul: 1.5, speedMul: 1.25, repairMul: 1 },
    2: { name: "中", maxMul: 1.0, wearMul: 1.0, speedMul: 1.0, repairMul: 1.5 },
    3: { name: "高", maxMul: 1.3, wearMul: 0.6, speedMul: 0.8, repairMul: 2 }
  };
  // 钱一律按「分」四舍五入，避免 0.1+0.2 尾巴
  function money2(v) {
    const n = Number(v);
    if (!isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }
  const REPAIR_TIERS = {
    1: { name: "低档维修", rate: 0.2, mul: 1.0 },
    2: { name: "中档维修", rate: 0.5, mul: 1.15 },
    3: { name: "高档维修", rate: 1.0, mul: 1.3 }
  };
  // 修一点耐久要多少钱：品质越高越贵（按点数算，便宜到能修，贵到不该修）
  const POINT_COST = { 1: 0.12, 2: 0.25, 3: 0.4 };

  function qDef(q) { return QUALITY[q] || QUALITY[2]; }
  function isTool(id) { const d = DATA && DATA.items && DATA.items[id]; return !!(d && d.tool); }
  function makeTool(id, q) {
    q = QUALITY[q] ? q : 2;
    const def = (DATA.items[id] || {}), qd = qDef(q);
    const maxDur = Math.max(5, Math.round((def.dur || 60) * qd.maxMul));
    return { id, name: def.name || id, state: "raw", tool: true, quality: q, dur: maxDur, maxDur };
  }
  function toolLabel(t) { return `${t.name}·${qDef(t.quality).name}`; }

  // 口碑：0~100，开局 50。影响客人的心理价位浮动、小费概率和店名号
  function clampRep(v) { return Math.max(0, Math.min(100, Math.round(Number(v) || 0))); }
  function repOf() { return clampRep(state && state.reputation !== undefined ? state.reputation : 50); }
  function repName(r) {
    if (r >= 85) return "排队名店";
    if (r >= 70) return "口碑不错";
    if (r >= 50) return "小有名气";
    if (r >= 30) return "普通小店";
    return "差评缠身";
  }

  // ---------------- 餐厅改造（墙面 / 椅子 / 桌子） ----------------
  const DECOR_KEYS = ["wall", "chair", "table"];
  function decorCat(key) { return (DATA && DATA.decor && DATA.decor[key]) || null; }
  function decorLv(key) {
    const cat = decorCat(key);
    if (!cat) return null;
    const lv = (state && state.decor && state.decor[key]) || 1;
    return cat.levels.find(l => l.level === lv) || cat.levels[0];
  }
  function decorNext(key) {
    const cat = decorCat(key);
    if (!cat) return null;
    const cur = decorLv(key);
    return cat.levels.find(l => l.level === cur.level + 1) || null;
  }
  function decorVal(key, field, dflt) {
    const lv = decorLv(key);
    return lv && lv[field] !== undefined ? lv[field] : dflt;
  }
  function seatCount() { return Math.max(1, decorVal("table", "seats", 1)); }
  function patienceBonus() { return decorVal("chair", "patienceBonus", 0); }
  function chairTipMul() { return decorVal("chair", "tipMul", 1); }
  function repBonus() { return decorVal("wall", "repBonus", 0); }
  function tolBonus() { return decorVal("wall", "tolBonus", 0); }

  // ===== 配方匹配：支持只用台面上的其中几样 =====
  function instName(id) {
    const it = state.items[id];
    const def = DATA.items[id] || {};
    if (it) {
      const st = (def.states || {})[it.state];
      if (st && st.desc) return st.desc;
      if (it.name) return it.name;
    }
    return def.name || id;
  }

  function exactMatch(r, ids) {
    const rk = Object.keys(r.ingredients);
    if (rk.length !== ids.length) return false;
    for (const k of rk) {
      if (!ids.includes(k)) return false;
      const it = state.items[k];
      if (!it || it.state !== r.ingredients[k]) return false;
    }
    return true;
  }

  function exactRecipeId(ids) {
    for (const rId in DATA.recipes) {
      if (exactMatch(DATA.recipes[rId], ids)) return rId;
    }
    return null;
  }

  // 在 pool 里枚举组合，找出能凑成配方的；按「用到的样数」从多到少
  function findSubsetMatches(pool, filterFn) {
    const n = pool.length;
    if (n < 2 || n > 12) return [];
    const hits = [];
    for (let mask = 1; mask < (1 << n); mask++) {
      const ids = [];
      for (let i = 0; i < n; i++) if (mask & (1 << i)) ids.push(pool[i]);
      if (ids.length < 2) continue;
      for (const rId in DATA.recipes) {
        const r = DATA.recipes[rId];
        if (filterFn && !filterFn(rId, r)) continue;
        if (exactMatch(r, ids)) hits.push({ rId, ids: ids.slice(), size: ids.length });
      }
    }
    hits.sort((a, b) => b.size - a.size);
    return hits;
  }

  function cookIt(rId, ids, mode) {
    const r = DATA.recipes[rId];
    for (const id of ids) delete state.items[id];
    if (!state.unlockedRecipes.includes(rId)) state.unlockedRecipes.push(rId);
    const resDef = DATA.items[r.result] || {};
    state.items[r.result] = { id: r.result, name: resDef.name || r.result, state: "dish" };
    if (mode === "研发") {
      out("你把这堆东西下锅试了试，尝一口——“绝了！”", "sys");
      out(`🎉 研发成功：会做【${r.name}】了，台上已经是一份成品。`, "sys");
    } else {
      out(`🍽 装盘：一盘${resDef.name || rId}端上桌，热气还冒着。`, "sys");
    }
    const left = Object.keys(state.items).filter(id => id !== r.result);
    if (left.length) out(`台上还剩：${left.map(instName).join("、")}。`, "sys");
  }

  const OPS = {
    say(ctx, ins) { out(render(ins.text, ctx)); },
    
    give(ctx, ins) {
      const def = DATA.items[ins.item] || {};
      const newItem = { id: ins.item, name: def.name || ins.item, state: ins.state || "raw" };
      if (ins.to === "table") {
        state.items[ins.item] = newItem;
        out(`台上多了 ${def.name || ins.item}。`);
      } else {
        state.inv.push(newItem);
        out(`${def.name || ins.item} 收进背包。`);
      }
    },

    remove(ctx, ins) {
      const itemId = ins.item || (ctx.target ? ctx.target.id : null);
      if (!itemId) return;
      if (ins.from === "table") delete state.items[itemId];
      else {
        const i = state.inv.findIndex(item => item.id === itemId);
        if (i >= 0) state.inv.splice(i, 1);
      }
    },

    place(ctx, ins) {
      const itemId = ins.item || (ctx.target ? ctx.target.id : null);
      if (!itemId) return;
      if (state.items[itemId]) {
        out(`台上已经有 ${DATA.items[itemId]?.name || itemId} 了，别摆两份。`, "sys");
        return;
      }
      const i = state.inv.findIndex(item => item.id === itemId);
      if (i >= 0) {
        const item = state.inv[i];
        state.items[itemId] = item;
        state.inv.splice(i, 1);
        const def = DATA.items[itemId] || {};
        const stateDef = (def.states || {})[item.state] || {};
        out(`${stateDef.desc || def.name || itemId}，摆到台面上了。`, "sys");
      }
    },    
    
    pick(ctx, ins) {
      const itemId = ins.item || (ctx.target ? ctx.target.id : null);
      if (!itemId) return;
      
      if (state.items[itemId]) {
        const item = state.items[itemId];
        state.inv.push(item);
        delete state.items[itemId];
        
        const def = DATA.items[itemId] || {};
        const stateDef = (def.states || {})[item.state] || {};
        out(`${stateDef.desc || def.name || itemId}，收回了背包。`, "sys");
      }
    },

    set(ctx, ins) {
      if (ins.path.startsWith("target.") && ctx.target) {
        setPath(ctx.target, ins.path.slice(7), ins.value);
      } else {
        setPath(state, ins.path, ins.value);
      }
    },
    
    add(ctx, ins) {
      const cur = getPath(state, ins.path) || 0;
      setPath(state, ins.path, cur + ins.value);
    },

    if(ctx, ins) { run(evalCond(ins.cond, ctx) ? ins.then : ins.else, ctx); },
    
    goto(ctx, ins) {
      state.room = ins.room;
      const room = DATA.rooms[ins.room];
      if (room) {
        out(`—— ${room.name} ——`, "sys");
        if (room.desc) out(render(room.desc, ctx), "sys");
        if (room.onEnter) run(room.onEnter, makeCtx({ room }));
      }
    },

    spawn(ctx, ins) {
      let npcId = ins.npc;
      
      // 随机抽 NPC
      if (!npcId || npcId === "random") {
        const keys = Object.keys(DATA.npcs);
        npcId = keys[Math.floor(Math.random() * keys.length)];
      }

      const def = DATA.npcs[npcId];
      if (!def) return;

      // 桌子决定同时能坐几位，坐满了新客只能走
      if (state.npcs.length >= seatCount()) {
        out(`${def.name || npcId}推门进来，扫了一圈：「没位子了？那我等会儿再来。」转头走了。`, "sys");
        return;
      }

      // 检查菜单里有没有菜
      const menuIds = Object.keys(state.menu);
      if (menuIds.length === 0) {
        out(`${def.name || npcId}推门进来，看了看空荡荡的菜单：“老板，你连菜都没上架，开什么店？”然后走了。`, "sys");
        return;
      }

      // 从菜单里随机点一个
      const randomRecipeId = menuIds[Math.floor(Math.random() * menuIds.length)];
      const recipeDef = DATA.recipes[randomRecipeId];
      const basePrice = recipeDef?.price || 10;

      // 生成客人的心理价位：口碑和店面装修越高，越敢接受贵价
      const rep = repOf();
      const tol = 1 + Math.round(rep / 25) + tolBonus();   // 口碑 0→±1，50→±3，100→±5；再加墙面加成
      const slack = 2 + Math.floor(rep / 50) + tolBonus(); // 天花板也随装修抬高
      const idealPrice = basePrice + rand(-tol, tol);
      const maxPrice = idealPrice + slack; // 最高能接受的极限

      const maxPatience = (def.patience ?? 60) + patienceBonus(); // 椅子越好，客人越坐得住

      const npc = { 
        id: npcId, 
        name: def.name || npcId, 
        patience: maxPatience,
        patienceMax: maxPatience,
        order: randomRecipeId,
        orderName: recipeDef ? recipeDef.name : randomRecipeId,
        idealPrice: idealPrice,
        maxPrice: maxPrice
      };
      
      state.npcs.push(npc);
      if (def.onSpawn) run(def.onSpawn, makeCtx({ self: npc }));
    },

    wait(ctx, ins) {
      setTimeout(() => run(ins.then, ctx), (ins.sec || 1) * 1000);
    },

    craft(ctx, ins) {
      const tableIds = Object.keys(state.items);
      if (!tableIds.length) { out("台上空的，先放点食材再装盘。", "sys"); return; }

      const wanted = (ctx.targets || []).map(t => (t && t.id) || t);
      const pool = wanted.length ? [...new Set(wanted)].filter(id => state.items[id]) : tableIds;
      if (!pool.length) { out("你点的这几样都不在台面上。", "sys"); return; }

      const exactId = exactRecipeId(pool);
      if (exactId && state.unlockedRecipes.includes(exactId)) { cookIt(exactId, pool, "装盘"); return; }

      const hits = findSubsetMatches(pool, rId => state.unlockedRecipes.includes(rId));
      if (hits.length) { cookIt(hits[0].rId, hits[0].ids, "装盘"); return; }

      out("台上这几样凑不出你会做的菜。要么照菜谱把配料补齐，要么拿去「研发」赌一把。", "sys");
    },

    research(ctx, ins) {
      const tableIds = Object.keys(state.items);
      if (tableIds.length === 0) { out("台上空的，先放点食材再研发。", "sys"); return; }

      const wanted = (ctx.targets || []).map(t => (t && t.id) || t);
      const chosen = wanted.length ? [...new Set(wanted)].filter(id => state.items[id]) : null;

      // 1) 明确指定了要下锅的几样
      if (chosen) {
        const rId = exactRecipeId(chosen);
        if (!rId) {
          out(`这几样（${chosen.map(instName).join("、")}）凑不出配方，食材我没动。`, "sys");
          return;
        }
        if (state.unlockedRecipes.includes(rId)) { out("这配方你早背熟了，别浪费食材，直接点【装盘】。", "sys"); return; }
        cookIt(rId, chosen, "研发");
        return;
      }

      // 2) 没指定：先看整个台面能不能成一道
      const full = exactRecipeId(tableIds);
      if (full && state.unlockedRecipes.includes(full)) { out("这配方你早背熟了，别浪费食材，直接点【装盘】。", "sys"); return; }
      if (full) { cookIt(full, tableIds, "研发"); return; }

      // 3) 台面上只取其中几样能凑出来的（没解锁的）
      const locked = findSubsetMatches(tableIds, rId => !state.unlockedRecipes.includes(rId));
      if (locked.length) {
        const bestSize = locked[0].size;
        const best = locked.filter(h => h.size === bestSize);
        if (best.length > 1) {
          out("台上能凑出不止一道没做过的菜，你想试哪个？", "sys");
          best.slice(0, 6).forEach(h => out(`  研发 ${h.ids.map(id => (DATA.items[id] && DATA.items[id].name) || id).join(" ")}　→　${DATA.recipes[h.rId].name}`, "sys"));
          out("（挑一行打出来就行，食材我先没动）", "sys");
          return;
        }
        cookIt(best[0].rId, best[0].ids, "研发");
        return;
      }

      // 4) 只能凑出已经会做的
      const unlockedHits = findSubsetMatches(tableIds, rId => state.unlockedRecipes.includes(rId));
      if (unlockedHits.length) { out("这配方你早背熟了，别浪费食材，直接点【装盘】。", "sys"); return; }

      // 5) 真没戏，全废
      for (const id of tableIds) delete state.items[id];
      out("你尝了一口……yue！这什么黑暗料理！", "sys");
      out("💀 研发失败：台上的食材全废了，一样不返。", "sys");
    },

    end() {}
  };

  function run(program, ctx) {
    if (!program) return;
    if (!Array.isArray(program)) program = [program];
    for (const ins of program) {
      if (!ins || !ins.op) continue;
      const fn = OPS[ins.op];
      if (!fn) { out(`[未知指令: ${ins.op}]`, "sys"); continue; }
      try { fn(ctx, ins); } catch (e) { out(`[出错 ${ins.op}: ${e.message}]`, "sys"); }
    }
  }

  function makeCtx(extra) {
    return Object.assign({ state, room: DATA.rooms[state.room], target: null, self: null }, extra || {});
  }

  function resolveItem(name) {
    if (!name) return null;
    const q = String(name).trim();
    if (!q) return null;
    const low = q.toLowerCase();
    const byId = id => DATA.items[id] || {};
    const tableIds = Object.keys(state.items);
    const invIds = state.inv.map(i => i.id);

    // 1. id 完全一致（台面 → 背包）
    if (state.items[q]) return state.items[q];
    const invExact = state.inv.find(i => i.id === low);
    const invInstance = v => state.inv.find(i => i.id === v) || { id: v };
    // 2. 名称完全一致：台面优先
    for (const id of tableIds) if (byId(id).name === q) return state.items[id];
    if (invExact) return invExact;
    for (const id of invIds) if (byId(id).name === q) return invInstance(id);
    // 3. 状态名完全一致（「切好的番茄」「打散的蛋液」）
    for (const id of tableIds) {
      const it = state.items[id], st = (byId(id).states || {})[it.state] || {};
      if (st.desc === q) return it;
    }
    // 4. 包含匹配：台面 → 背包（「番茄」对上「番茄炒蛋」这种，先看谁短）
    const fuzzy = ids => {
      let best = null, bestLen = 1e9;
      for (const id of ids) {
        const n = byId(id).name || "";
        if ((n.includes(q) || q.includes(n) || id.includes(low)) && n.length < bestLen) { best = id; bestLen = n.length; }
      }
      return best;
    };
    const t = fuzzy(tableIds);
    if (t) return state.items[t];
    const v = fuzzy(invIds);
    if (v) return invInstance(v);
    return null;
  }

  // 打字直接上动作：动词就是台面物品当前状态下的动作名（切/洗/炒/打散/沥干…）
  function tryActionVerb(verb, arg) {
    const targets = arg ? [resolveItem(arg)].filter(Boolean) : [];
    if (arg && !targets.length) return false;
    if (!arg) {
      // 没写物品：台上只有一件会用这个动作，就直接用它
      for (const id in state.items) {
        const it = state.items[id], st = ((DATA.items[id] || {}).states || {})[it.state] || {};
        if (st.actions && st.actions[verb]) targets.push(it);
      }
      if (targets.length > 1) {
        out(`台上有好几样能「${verb}」：${targets.map(t => t.name || t.id).join("、")}，带上名字再打一次。`, "sys");
        return true;
      }
    }
    if (!targets.length) return false;
    const target = targets[0];
    const itemDef = DATA.items[target.id] || {};
    const st = (itemDef.states || {})[target.state] || {};
    const has = st.actions && st.actions[verb];
    // 这件东西在任何状态下都用得上这个动词吗？用不上就是「没这条命令」
    const later = Object.keys(itemDef.states || {}).some(s => (((itemDef.states[s] || {}).actions) || {})[verb]);
    if (!has && !later) return false;
    if (!state.items[target.id]) {
      out(`${target.name || target.id}还在背包里，先「放上台面」（打「放 ${target.name || target.id}」）。`, "sys");
      return true;
    }
    if (!has) {
      const now = Object.keys(st.actions || {}).join(" / ");
      out(`${st.desc || target.name || target.id}这会儿做不了「${verb}」${now ? `，能做的只有：${now}` : "，先处理一下"}。`, "sys");
      return true;
    }
    VM.doAction(target.id, verb);
    return true;
  }

  function initState(data) {
    const start = data.config?.start || {};
    const s = {
      room: start.room || Object.keys(data.rooms)[0],
      money: start.money ?? 50,
      rating: start.rating ?? 5,
      // 口碑 0~100；老配置里只有 rating(0~5 星)，换算成 10 倍
      reputation: start.reputation ?? Math.max(0, Math.min(100, Math.round((start.rating ?? 5) * 10))),
      inv: (start.inv || []).map(id => (data.items[id] && data.items[id].tool) ? makeTool(id, 2) : { id, state: "raw" }),
      items: {}, npcs: [], flags: {},
      unlockedRecipes: (start.unlockedRecipes || []).slice(),
      menu: {}, // 新增：菜单状态
      decor: { wall: 1, chair: 1, table: 1 } // 餐厅改造等级
    };
    if (start.items) {
      for (const id in start.items) {
        const def = data.items[id] || {};
        s.items[id] = Object.assign({ id, name: def.name || id, state: "raw" }, start.items[id]);
      }
    }
    return s;
  }

  function tick() {
    if (!DATA) return;
    const room = DATA.rooms[state.room];
    if (room?.onTick) run(room.onTick, makeCtx({ room }));
    for (const npc of state.npcs.slice()) {
      npc.patience--;
      if (npc.patience <= 0) {
        const def = DATA.npcs[npc.id];
        if (def?.onTimeout) run(def.onTimeout, makeCtx({ self: npc }));
        state.reputation = clampRep(repOf() - 3);
        out(`客人等到没耐心走了，口碑 -3 → ${state.reputation}（${repName(state.reputation)}）`, "sys");
        state.npcs = state.npcs.filter(n => n !== npc);
      }
    }
  }

  function handleInput(text) {
    const raw = String(text).trim();
    if (!raw) return;
    // 回显里的英文 id 换成中文名（点按钮也是走这里）
    const pretty = raw.replace(/[A-Za-z][A-Za-z0-9_]*/g, m => (DATA.items[m] && DATA.items[m].name) || m);
    out(`> ${pretty}`, "echo");
    const parts = raw.split(/\s+/);
    const verb = parts[0];
    const arg = parts.slice(1).join(" ").trim();

    let cmd = DATA.commands[verb];
    if (!cmd) {
      for (const k in DATA.commands) {
        if ((DATA.commands[k].aliases || []).includes(verb)) { cmd = DATA.commands[k]; break; }
      }
    }
    if (!cmd) {
      // 打字模式：动词也可以是动作名（切 番茄 / 炒 鸡蛋 / 打散 鸡蛋）
      if (tryActionVerb(verb, arg)) return;
      out("没这条命令。点「帮助」看看都会些什么。");
      return;
    }
    execute(cmd, arg, verb);
  }

  function execute(cmd, arg, verb) {
    const ctx = makeCtx({});
    if (arg) {
      // 一次点了好几样：「研发 番茄 鸡蛋」——先按多个物品解析
      const tokens = arg.split(/[\s、,，]+/).filter(Boolean);
      let multi = null;
      if (tokens.length > 1) {
        const list = [];
        let ok = true;
        for (const tk of tokens) { const it = resolveItem(tk); if (!it) { ok = false; break; } list.push(it); }
        if (ok) multi = list;
      }
      if (multi) { ctx.targets = multi; ctx.target = multi[0]; }
      else {
        const item = resolveItem(arg);
        if (item) ctx.target = item;
        else if (cmd.needTarget) { out(`台上和背包里都没有「${arg}」。`); return; }
        else ctx.target = arg;
      }
    }
    if (cmd.needTarget && !ctx.target) {
      out(`你要${verb}什么？例如：「${cmd.example || verb + " 番茄"}」`);
      return;
    }
    run(cmd.program, ctx);
  }

  return {
    boot(data, element) {
      DATA = data; outEl = element; state = initState(data);
      out("==================== 厨房模拟器 ====================", "sys");
      const room = DATA.rooms[state.room];
      if (room) {
        out("", "sys");
        out(`—— ${room.name} ——`, "sys");
        if (room.desc) out(room.desc, "sys");
        if (room.onEnter) run(room.onEnter, makeCtx({ room }));
      }
      timer = setInterval(tick, 1000);
    },
    input: handleInput,
    // 只拿台面上指定的这几样去研发（id 数组）
    researchWith: (ids) => {
      const list = (ids || []).map(id => state.items[id]).filter(Boolean);
      if (!list.length) { out("台上没有你挑的东西。", "sys"); return false; }
      const ctx = makeCtx({});
      ctx.targets = list;
      ctx.target = list[0];
      run([{ op: "research" }], ctx);
      return true;
    },
    out,
    getState: () => state,
    getData: () => DATA,
    goto: (roomId) => { if (DATA.rooms[roomId]) OPS.goto(makeCtx({}), { room: roomId }); },
    
    buy: (itemId, price, quality) => {
      const p = Math.max(0, money2(price));
      if (state.money >= p) {
        state.money = money2(state.money - p);
        const def = DATA.items[itemId] || {};
        if (def.tool) {
          const inst = makeTool(itemId, quality);
          state.inv.push(inst);
          out(`买下 ${toolLabel(inst)}，花 ${p} 元，耐久 ${inst.dur}/${inst.maxDur}，塞进背包。`);
        } else {
          state.inv.push({ id: itemId, name: def.name || itemId, state: "raw" });
          out(`买下 ${def.name || itemId}，花 ${p} 元，塞进背包。`);
        }
        return true;
      } else {
        out(`钱不够：这件要 ${p} 元，你只有 ${money2(state.money)} 元。`, "sys");
        return false;
      }
    },
    
    // 结算：包含菜单价格与心理价位博弈
    serve: (npcId, itemId) => {
      const npcIndex = state.npcs.findIndex(n => n.id === npcId);
      if (npcIndex < 0) return;
      const npc = state.npcs[npcIndex];

      const item = state.items[itemId];
      if (!item || item.state !== "dish") {
        out("这还不是成品菜，不能出餐。", "sys");
        return;
      }

      const rawPrice = state.menu[npc.order];
      // 菜单价可能是负的、空的、或者奇怪的字符串，先清一遍再用
      if (rawPrice !== undefined && (!isFinite(Number(rawPrice)) || Number(rawPrice) < 0)) {
        out(`这道菜的标价（${rawPrice}）不对劲，去「管理菜单」重新填一个正常价格。`, "sys");
        return;
      }
      const playerPrice = rawPrice === undefined ? undefined : money2(Number(rawPrice));

      if (item.id === npc.order) {
        if (playerPrice === undefined) {
           out(`你试图把这道菜端给 ${npc.name}，但他看了看菜单：“这菜你都没上架，我不要！”`, "sys");
           return;
        }

        if (playerPrice > npc.maxPrice) {
          // 太贵了，客人不吃
          out(`你把【${item.name}】端给了 ${npc.name}。标价 ${playerPrice} 元。`, "sys");
          out(`${npc.name}瞪大了眼睛：“这么贵？你怎么不去抢！我心理价位最多 ${npc.maxPrice} 元！”`, "sys");
          npc.patience = Math.max(0, npc.patience - 10); // 扣耐心
          state.reputation = clampRep(repOf() - 1);
          out(`客人觉得被宰了，口碑 -1 → ${state.reputation}`, "sys");
          return;
        }

        // 接受交易
        state.money = money2(state.money + playerPrice);
        out(`你把【${item.name}】端给了 ${npc.name}。`, "sys");
        
        if (playerPrice <= npc.idealPrice) {
           out(`${npc.name}觉得物超所值，痛快地付了 ${playerPrice} 元！（心理预期 ${npc.idealPrice} 元）`, "sys");
        } else {
           out(`${npc.name}虽然觉得有点小贵，但还是勉强付了 ${playerPrice} 元。`, "sys");
        }

        // ---------- 小费与口碑 ----------
        const sDef = DATA.npcs[npc.id] || {};
        const basePat = Math.max(1, npc.patienceMax || sDef.patience || 60);
        const patRatio = Math.max(0, Math.min(1, npc.patience / basePat));
        const tipMul = Math.max(0, Math.min(2, sDef.tipMul ?? 1));
        const repBefore = repOf();
        const goodPrice = playerPrice <= npc.idealPrice;

        let tipChance = (repBefore / 100) * 0.5 + patRatio * 0.25 + (goodPrice ? 0.15 : 0);
        tipChance = Math.min(0.9, Math.max(0, tipChance * tipMul * chairTipMul())); // 椅子越好越舍得给
        if (Math.random() < tipChance) {
          const tip = Math.max(1, Math.round((1 + (playerPrice >= 20 ? 1 : 0)) * Math.min(2, tipMul * chairTipMul())));
          state.money = money2(state.money + tip);
          out(sDef.tipSay ? `${npc.name}：「${sDef.tipSay}」多给了 ${tip} 元小费。`
                          : `${npc.name}心情不错，多给了 ${tip} 元小费。`, "sys");
        }

        // 口碑越高越难涨，避免几十单就刷满；墙面装修额外加成
        let gain = (goodPrice && patRatio >= 0.35) ? 2 : 1;
        if (repBefore >= 70) gain = Math.max(1, gain - 1);
        gain += repBonus();
        state.reputation = clampRep(repBefore + gain);
        out(`口碑 +${gain} → ${state.reputation}（${repName(state.reputation)}）`, "sys");

        delete state.items[itemId];
        state.npcs.splice(npcIndex, 1);
      } else {
        out(`${npc.name}看了一眼【${item.name}】，眉头一皱：“我没点这个啊！”`, "sys");
        npc.patience = Math.max(0, npc.patience - 5);
      }
    },

    // ==================== 核心升级：动态动作执行器 ====================
    doAction: (itemId, actionName) => {
      const item = state.items[itemId];
      if (!item) return;
      
      const itemDef = DATA.items[itemId] || {};
      const stateDef = (itemDef.states || {})[item.state] || {};
      const actionConfig = stateDef.actions ? stateDef.actions[actionName] : null;

      if (!actionConfig) {
        out(`${stateDef.desc || item.name}现在做不了「${actionName}」。`, "sys");
        return;
      }

      let usedTools = [];
      if (actionConfig.requireTools) {
        for (const t of actionConfig.requireTools) {
          if (!state.inv.some(i => i.id === t)) {
            out(actionConfig.fail || `手上没${DATA.items[t] ? DATA.items[t].name : t}，干不了「${actionName}」。`, "sys");
            return;
          }
          // 工具要查耐久；淀粉、水这类配料型不算工具，不吃耐久
          if (isTool(t)) {
            const usable = state.inv.filter(i => i.id === t && i.dur > 0);
            if (!usable.length) {
              out(`${DATA.items[t].name || t}已经用废了——去维修铺修，或者换一把。`, "sys");
              return;
            }
            // 优先用品质高的、磨损少的
            usable.sort((a, b) => (b.quality - a.quality) || (b.dur - a.dur));
            usedTools.push(usable[0]);
          }
        }
      }

      let nextState = typeof actionConfig === "string" ? actionConfig : actionConfig.next;
      let delay = actionConfig.delay || 0;
      let pendingMsg = actionConfig.pending || "";
      let successMsg = actionConfig.success || `「${actionName}」做完了。`;

      // 品质影响手速：高品质工具更省时间
      if (delay > 0 && usedTools.length) {
        const speed = Math.min(...usedTools.map(t => qDef(t.quality).speedMul));
        delay = Math.max(200, Math.round(delay * speed));
      }

      // 开工就扣耐久，防止连点白嫖
      for (const t of usedTools) {
        const wear = Math.max(1, Math.round((actionConfig.wear || 2) * qDef(t.quality).wearMul));
        t.dur = Math.max(0, t.dur - wear);
        if (t.dur === 0) out(`咔嚓——${toolLabel(t)}用到头了，得去维修铺修。`, "sys");
      }

      const ctx = makeCtx({ target: item });
      
      const applyChange = () => {
        item.state = nextState;
        if (state.items[itemId]) state.items[itemId].state = nextState;
        out(render(successMsg, ctx));
      };

      if (delay > 0) {
        if (pendingMsg) out(render(pendingMsg, ctx));
        setTimeout(applyChange, delay);
      } else {
        applyChange();
      }
    },

    // ==================== 口碑 ====================
    reputation: () => repOf(),
    reputationName: () => repName(repOf()),
    // 某位客人眼下给小费的大概概率（给界面提示用，不影响结算）
    tipChanceOf: (npc) => {
      if (!npc) return 0;
      const def = DATA.npcs[npc.id] || {};
      const basePat = Math.max(1, npc.patienceMax || def.patience || 60);
      const patRatio = Math.max(0, Math.min(1, npc.patience / basePat));
      const tipMul = Math.max(0, Math.min(2, def.tipMul ?? 1));
      return Math.min(0.9, Math.max(0, ((repOf() / 100) * 0.5 + patRatio * 0.25) * tipMul * chairTipMul()));
    },

    // ==================== 餐厅改造 ====================
    seats: () => seatCount(),
    decor: () => {
      const map = {};
      for (const key of DECOR_KEYS) {
        const cat = decorCat(key), cur = decorLv(key), next = decorNext(key);
        map[key] = {
          key,
          name: cat ? cat.name : key,
          icon: cat ? cat.icon : "",
          desc: cat ? cat.desc : "",
          level: cur ? cur.level : 1,
          levelName: cur ? cur.name : "",
          levelDesc: cur ? cur.desc : "",
          value: cur || {},
          maxLevel: cat ? cat.levels.length : 1,
          next: next ? { level: next.level, name: next.name, desc: next.desc, price: next.price, value: next } : null
        };
      }
      return map;
    },

    // 升一级装修，钱不够/已满级直接返回 false
    upgradeDecor: (key) => {
      const cat = decorCat(key);
      if (!cat) return false;
      const next = decorNext(key);
      if (!next) { out(`${cat.name}已经是最高档了。`, "sys"); return false; }
      if (money2(state.money) < next.price) {
        out(`${next.name}要 ${next.price} 元，你只有 ${money2(state.money)} 元，先把生意做起来。`, "sys");
        return false;
      }
      state.money = money2(state.money - next.price);
      state.decor = state.decor || { wall: 1, chair: 1, table: 1 };
      state.decor[key] = next.level;
      out(`🔨 ${cat.name}换成了【${next.name}】，花了 ${next.price} 元。`, "sys");
      if (key === "table") out(`现在同时能接待 ${seatCount()} 位客人了。`, "sys");
      if (key === "chair") out(`客人耐心 +${patienceBonus()} 秒，小费也更舍得了。`, "sys");
      if (key === "wall") out(`口碑成长 +${repBonus()}，客人对价格也更好说话。`, "sys");
      return true;
    },

    // ==================== 搜索 / 背包整理 ====================
    // 背包按物品 id 合并计数
    bagCounts: () => {
      const map = {};
      for (const it of state.inv) {
        const def = DATA.items[it.id] || {};
        if (!map[it.id]) map[it.id] = { id: it.id, name: def.name || it.name || it.id, count: 0, tool: !!def.tool };
        map[it.id].count++;
      }
      return Object.values(map);
    },

    // 扔掉背包里的东西：不传 count 就全扔
    dropItem: (itemId, count) => {
      const total = state.inv.filter(i => i.id === itemId).length;
      const def = DATA.items[itemId] || {};
      if (!total) { out(`背包里没有【${def.name || itemId}】。`, "sys"); return 0; }
      const n = (count === undefined || count === null || count === "")
        ? total
        : Math.max(1, Math.min(total, Math.floor(Number(count)) || 1));
      for (let i = state.inv.length - 1, left = n; i >= 0 && left > 0; i--) {
        if (state.inv[i].id === itemId) { state.inv.splice(i, 1); left--; }
      }
      out(`🗑 扔掉了 ${n} 个【${def.name || itemId}】${n === total ? "，背包里一个不剩" : `，还剩 ${total - n} 个`}。`, "sys");
      return n;
    },

    // 把台面上的东西直接倒掉（做废了、放错了都在这儿清）
    dropTable: (itemId) => {
      const it = state.items[itemId];
      if (!it) return false;
      const def = DATA.items[itemId] || {};
      const st = (def.states || {})[it.state] || {};
      delete state.items[itemId];
      out(`🗑 把台面上的${st.desc || def.name || itemId}倒掉了。`, "sys");
      return true;
    },

    // 关键词搜索：背包 / 台面 / 当前房间摊位 / 菜谱
    search: (kw) => {
      const key = String(kw || "").trim().toLowerCase();
      const hit = s => !key || String(s || "").toLowerCase().includes(key);
      const bag = [], table = [], shop = [], recipes = [];

      for (const b of VM.bagCounts()) if (hit(b.name) || hit(b.id)) bag.push(b);

      for (const id in state.items) {
        const inst = state.items[id], def = DATA.items[id] || {};
        const st = (def.states || {})[inst.state] || {};
        const shown = st.desc || def.name || id;
        if (hit(shown) || hit(def.name) || hit(id)) table.push({ id, name: shown, base: def.name || id, state: inst.state });
      }

      const room = DATA.rooms[state.room];
      for (const stall of (room && room.stalls) || []) {
        for (const g of stall.items || []) {
          const def = DATA.items[g.id] || {};
          if (hit(def.name) || hit(g.id)) shop.push({ id: g.id, name: def.name || g.id, price: g.price, quality: g.quality, stall: stall.name });
        }
      }

      for (const rid in DATA.recipes) {
        const r = DATA.recipes[rid];
        if (!hit(r.name)) continue;
        const ings = Object.keys(r.ingredients).map(i => (DATA.items[i] || {}).name || i).join("、");
        recipes.push({ id: rid, name: r.name, price: r.price, ings, unlocked: state.unlockedRecipes.includes(rid) });
      }
      return { bag, table, shop, recipes };
    },


    isTool: (id) => isTool(id),
    qualityName: (q) => qDef(q).name,
    toolLabel: (t) => toolLabel(t),
    tools: () => state.inv.map((it, i) => ({ it, i })).filter(x => isTool(x.it.id)),

    // 身上有没有「能干活」的工具（耐久 0 的工具不算，拿着废刀一样是死局）
    hasUsableTool: () => state.inv.some(i => isTool(i.id) && i.dur > 0),

    // 能不能领救助：钱见底 + 一件能干活的工具都没有 + 这个档还没领过
    canClaimWelfare: () => {
      if (money2(state.money) >= 20) return false;
      if (VM.hasUsableTool()) return false;
      if (state.flags && state.flags.welfareClaimed) return false;
      return true;
    },

    // 发一套低品质厨具，够开局洗切炒
    claimWelfare: () => {
      if (!VM.canClaimWelfare()) return false;
      const knife = makeTool("knife", 1), pan = makeTool("pan", 1);
      state.inv.push(knife, pan);
      state.flags = state.flags || {};
      state.flags.welfareClaimed = true;
      out("🆘 社区救助站送来一套低保厨具：低品质菜刀 + 低品质铁锅。", "sys");
      out("先把番茄炒蛋做起来，赚到钱再换好刀。", "sys");
      return true;
    },

    // 某档维修要花多少钱、能补多少
    repairQuote: (t, tier) => {
      const cfg = REPAIR_TIERS[tier];
      if (!cfg || !t) return null;
      const add = Math.min(t.maxDur - t.dur, Math.max(1, Math.round(t.maxDur * cfg.rate)));
      const unit = POINT_COST[t.quality] || POINT_COST[2];
      return {
        name: cfg.name,
        price: Math.max(1, Math.ceil(add * unit * cfg.mul)),
        add,
        full: t.dur >= t.maxDur
      };
    },

    repair: (invIndex, tier) => {
      const t = state.inv[invIndex];
      if (!t || !isTool(t.id)) return false;
      const q = VM.repairQuote(t, tier);
      if (!q) return false;
      if (q.full) { out(`${toolLabel(t)} 是满状态，不用修。`, "sys"); return false; }
      if (state.money < q.price) { out(`${q.name}要 ${q.price} 元，你只有 ${money2(state.money)} 元，不够。`, "sys"); return false; }
      state.money = money2(state.money - q.price);
      t.dur = Math.min(t.maxDur, t.dur + q.add);
      out(`${q.name}：${toolLabel(t)} 花了 ${q.price} 元，耐久 +${q.add}，现在 ${t.dur}/${t.maxDur}。`, "sys");
      return true;
    },

    // ==================== 多存档系统 ====================
    getSaves: () => {
      const s = localStorage.getItem("kitchen_saves");
      return s ? JSON.parse(s) : [];
    },
    save: (name) => {
      try {
        const saves = VM.getSaves();
        const newSave = {
          id: Date.now().toString(),
          name: name || "无名存档",
          date: new Date().toLocaleString(),
          state: JSON.parse(JSON.stringify(state)) // 深拷贝当前状态
        };
        saves.push(newSave);
        localStorage.setItem("kitchen_saves", JSON.stringify(saves));
        out(`💾 存档【${newSave.name}】保存成功！`, "sys");
        return true;
      } catch (e) {
        out("❌ 保存失败：" + e.message, "sys");
        return false;
      }
    },
    load: (id) => {
      const saves = VM.getSaves();
      const save = saves.find(s => s.id === id);
      if (!save) {
        out("❌ 找不到该存档。", "sys");
        return false;
      }
      state = save.state; // 恢复状态
      // 兼容旧存档
      if (!state.menu) state.menu = {}; 
      // 旧档没有口碑字段：用 rating(0~5 星)换算，默认 50
      if (state.reputation === undefined) {
        state.reputation = Math.max(0, Math.min(100, Math.round((state.rating ?? 5) * 10)));
      }
      // 旧档没有装修字段：都按初始档
      if (!state.decor) state.decor = { wall: 1, chair: 1, table: 1 };
      for (const k of ["wall", "chair", "table"]) {
        if (typeof state.decor[k] !== "number") state.decor[k] = 1;
      }
      // 旧档里的工具没有品质/耐久，按「中」品质补上，别让它变 undefined
      state.inv = (state.inv || []).map(i => {
        const d = DATA.items[i.id] || {};
        if (!d.tool) return i;
        if (i.quality === undefined || i.maxDur === undefined) {
          const t = makeTool(i.id, i.quality || 2);
          if (typeof i.dur === "number") t.dur = Math.min(i.dur, t.maxDur);
          return t;
        }
        return i;
      }); 
      
      out(`📂 成功读取存档【${save.name}】！`, "sys");
      const room = DATA.rooms[state.room];
      if (room) out(`—— ${room.name} ——\n${room.desc}`, "sys");
      return true;
    },
    deleteSave: (id) => {
      let saves = VM.getSaves();
      saves = saves.filter(s => s.id !== id);
      localStorage.setItem("kitchen_saves", JSON.stringify(saves));
      return true;
    }
  };
})();