/* 多标签：像浏览器 / WPS 一样，顶部一条「主页 + 每份文件一个页签」。

   - 打开一份资料 = 新开页签；同一份已经开着就直接切过去，不会开两个
   - 页签只有手动点 × 才关：切主页、切别的文件、按 Esc 都不会关
   - 每个页签记住页码 / 缩放 / 滚动位置 / （已解析的 pdf 文档），切回来接着看
   - 页签列表写进 storage，重开应用还在；关了才算真的关了

   这里只管「有哪些页签、当前是哪个」；阅读器本身仍只有一套 DOM 和状态（views-tools.js 的
   imm），由 immEnterTab() 负责把某个页签的状态装进去。 */

const TABS_KEY = "study-tabs-v1";
const TABS = { list: [], active: "home" };   // active = "home" 或某个页签 id
let TABS_MATS = null;                        // 资料名缓存（打开时没带名字的补齐用）

function tabsNewId() {
  return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function tabsInit() {
  let saved = [];
  try { saved = JSON.parse(storage.get(TABS_KEY) || "[]"); } catch (e) { saved = []; }
  TABS.list = (Array.isArray(saved) ? saved : []).filter(t => t && t.mid).map(t => ({
    id: t.id || tabsNewId(),
    mid: String(t.mid),
    title: t.title || "未命名",
    page: Number(t.page) || 0,
    scale: Number(t.scale) || 1,
    fitWidth: t.fitWidth !== false,
    scrollLeft: 0, scrollTop: 0,
    doc: null, total: 0, notes: null, outline: null,
    loaded: false, backTarget: null,
  }));
  // 每次启动都从主页开始：恢复的页签排在右边，点了才加载
  TABS.active = "home";
  renderTabs();
}

function tabsPersist() {
  storage.set(TABS_KEY, JSON.stringify(TABS.list.map(t => ({
    id: t.id, mid: t.mid, title: t.title, page: t.page,
    scale: t.scale, fitWidth: t.fitWidth !== false,
  }))));
}

function renderTabs() {
  const bar = $("#tabbar");
  if (!bar) return;
  bar.innerHTML = "";

  const home = document.createElement("button");
  home.className = "tab tab-home" + (TABS.active === "home" ? " active" : "");
  home.textContent = "主页";
  home.onclick = guard("回到主页", () => tabsActivate("home"));
  bar.appendChild(home);

  for (const t of TABS.list) {
    const el = document.createElement("div");
    el.className = "tab tab-file" + (TABS.active === t.id ? " active" : "");
    el.title = t.title || "未命名";
    el.dataset.tab = t.id;

    const name = document.createElement("span");
    name.className = "tab-title";
    name.textContent = t.title || "未命名";
    const x = document.createElement("button");
    x.className = "tab-x";
    x.textContent = "×";
    x.title = "关闭这个页签";
    x.onclick = (ev) => { ev.stopPropagation(); guard("关闭页签", () => tabsClose(t.id))(); };
    el.append(name, x);
    el.onclick = guard("切换页签", () => tabsActivate(t.id));
    // 中键关闭，浏览器习惯
    el.addEventListener("auxclick", (ev) => {
      if (ev.button === 1) { ev.preventDefault(); guard("关闭页签", () => tabsClose(t.id))(); }
    });
    bar.appendChild(el);
  }

  const act = bar.querySelector(".tab.active");
  if (act && act.scrollIntoView) {
    try { act.scrollIntoView({ inline: "nearest", block: "nearest" }); } catch (e) { /* 老 webview */ }
  }
}

/* 有些入口（知识图跳原文）只带 id 不带文件名：回查一下资料列表补标题 */
function tabsResolveTitle(t, given) {
  if (given) { t.title = given; return; }
  t.title = "加载中…";
  (async () => {
    try {
      if (!TABS_MATS) TABS_MATS = await api("/api/materials/all");
      const m = (TABS_MATS || []).find(x => String(x.id) === t.mid);
      if (m && m.orig_name) t.title = m.orig_name;
      else if (t.title === "加载中…") t.title = "未命名";
    } catch (e) {
      if (t.title === "加载中…") t.title = "未命名";
    }
    renderTabs();
    tabsPersist();
  })();
}

/* 打开一份资料：已开就切过去，新开就加一个页签 */
async function tabsOpenFile(m, startPage = 0) {
  if (!m || !m.id) return;
  const page = Number(startPage) || 0;
  // 「回到对话」只在这次是从问答引用跳过来时出现：一次性信号，读完立刻清掉
  const back = (typeof citeReturnTarget !== "undefined" && citeReturnTarget
                && citeReturnTarget.isConnected) ? citeReturnTarget : null;
  citeReturnTarget = null;

  let t = TABS.list.find(x => x.mid === String(m.id));
  if (!t) {
    t = {
      id: tabsNewId(), mid: String(m.id), title: "", page,
      scale: 1, fitWidth: true, scrollLeft: 0, scrollTop: 0,
      doc: null, total: 0, notes: null, outline: null, loaded: false, backTarget: back,
    };
    TABS.list.push(t);
    tabsResolveTitle(t, m.orig_name || "");
  } else {
    if (m.orig_name && t.title !== m.orig_name) t.title = m.orig_name;
    t.backTarget = back;
  }
  tabsPersist();
  renderTabs();
  await tabsActivate(t.id, page || null);
}

/* 离开当前文件页签前：把页码 / 缩放 / 滚动 / 文档存回页签对象 */
function tabsRemember(id) {
  const t = TABS.list.find(x => x.id === id);
  if (!t || !imm || String(imm.mid) !== t.mid) return;
  t.page = imm.page || t.page || 1;
  t.scale = imm.scale || 1;
  t.fitWidth = imm.fitWidth !== false;
  t.total = imm.total || t.total || 0;
  t.doc = imm.doc || t.doc || null;
  t.notes = imm.notes || t.notes;
  t.backTarget = imm.backTarget || null;
  const box = document.querySelector(".imm-left");
  if (box) { t.scrollLeft = box.scrollLeft; t.scrollTop = box.scrollTop; }
  tabsPersist();
}

/* 切页签。page 只在「去原文 p.N」这类精确跳转时传 */
async function tabsActivate(id, page = null) {
  if (TABS.active === id) {
    if (id !== "home" && page) await immGo(page);
    return;
  }
  const prev = TABS.active;
  if (prev && prev !== "home") {
    tabsRemember(prev);
    stopImmPoll();
    await immSettleEdits();     // 注释编辑器里没点保存的内容，切走前替他存掉
    flushNote();
    inkFlush();
  }
  TABS.active = id;
  renderTabs();
  if (id === "home") {
    $("#immersive").classList.add("hidden");
    return;
  }
  const t = TABS.list.find(x => x.id === id);
  if (!t) { await tabsActivate("home"); return; }
  $("#immersive").classList.remove("hidden");
  try {
    await immEnterTab(t, page);
  } catch (e) {
    reportError("打开课件", e);
  }
}

/* 关掉一个页签。只有这里（× / 中键 / 阅读器里的「关闭」）会真的关 */
function tabsClose(id) {
  const i = TABS.list.findIndex(x => x.id === id);
  if (i < 0) return;
  const wasActive = TABS.active === id;
  if (wasActive) {
    stopImmPoll();
    flushNote();
    inkFlush();
  }
  TABS.list.splice(i, 1);
  tabsPersist();
  if (!wasActive) { renderTabs(); return; }
  TABS.active = null;
  const next = TABS.list[i] || TABS.list[i - 1] || null;
  if (next) { renderTabs(); return tabsActivate(next.id, null); }
  // 最后一个文件也关了：回主页，把文档放掉
  TABS.active = "home";
  renderTabs();
  $("#immersive").classList.add("hidden");
  clearTimeout(immPrefetchTimer);
  immPrefetch = null;
  imm.doc = null;
}

/* 当前页签的标题（资料改名后）同步一下 */
function tabsSyncTitle(mid, title) {
  const t = TABS.list.find(x => x.mid === String(mid));
  if (!t || !title || t.title === title) return;
  t.title = title;
  renderTabs();
  tabsPersist();
}
