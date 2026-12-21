/* 启动入口：依赖 core.js → views-study.js → views-tools.js（加载顺序不可调换）*/
// ---------- 启动 ----------
tabsInit();          // 顶部多标签：恢复上次没关掉的页签（回主页，点页签才加载）
loadMeta();
showHome();
loadCourses();

window.__appReady = true;
