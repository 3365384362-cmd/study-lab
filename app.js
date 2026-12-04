"use strict";

const main = document.querySelector("#content");
const notice = document.querySelector("#notice");
const types = {
  single: "单选", multi: "多选", truefalse: "判断", number: "数值填空",
  expression: "表达式填空", proof: "证明", written: "计算与简答", output: "程序输出",
};
const origins = {exercise: "练习题摘录", notes: "笔记例题", slides: "课件例题", exam: "2025 原题", guide: "复习资料", variant: "自编变式"};
const courseInfo = {
  name: "ICS", en: "Introduction to Computer Science", unit: "部分", chapters: {
    1: {title: "计算机组织", en: "Computer Organization"},
    2: {title: "Python 编程", en: "Python Programming"},
    3: {title: "递归与算法", en: "Recursion and Algorithms"},
    4: {title: "数据与工具", en: "Data and Tools"},
    5: {title: "人工智能", en: "Artificial Intelligence"},
  },
};
const results = {
  open: "待作答", correct: "答对了", incorrect: "答错了", self: "待自评", understood: "已理解",
  partial: "还需巩固", retry: "想再做一次", skipped: "跳过",
};
const modeNames = {practice: "逐题练习", mixed: "整组练习", review: "错题复练"};
const choiceKinds = new Set(["single", "multi", "truefalse"]);
const directReview = new Set(["proof", "written", "output"]);
const encountered = new Set(["correct", "incorrect", "self", "understood", "partial", "retry"]);
const draftPrefix = "study-lab:draft:";
let dashboard;
let route = {page: "home", params: new URLSearchParams()};
let session;
let pendingImport;
let noticeTimer;
let busy = false;
let navigationVersion = 0;
let draftTimer;
let saving = Promise.resolve();
const memoryDrafts = new Map();

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]);
}

const e = escapeHtml;

function icon(name) {
  return `<svg class="icon" aria-hidden="true" focusable="false"><use href="#i-${e(name)}"/></svg>`;
}

function notify(message, error = false) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.classList.toggle("error", error);
  notice.classList.add("visible");
  noticeTimer = setTimeout(() => notice.classList.remove("visible"), 5200);
}

async function api(path, payload) {
  return studyStore.request(path, payload);
}

function routeFromLocation() {
  const hash = location.hash.slice(1);
  const [path, search = ""] = hash.split("?", 2);
  const segments = path.split("/");
  if (segments[0] === "ics") segments.shift();
  const [page, id] = segments;
  return {page: page || "home", id, params: new URLSearchParams(search)};
}

function prettyTime(value) {
  return new Intl.DateTimeFormat("zh-CN", {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"})
    .format(new Date(value));
}

function topicOf(question) {
  return dashboard.topics.find(topic => topic.id === question.topic);
}

function courseUrl(path) {
  return "#ics/" + path;
}

function quizUrl(id) {
  return courseUrl("session/" + encodeURIComponent(id));
}

function applyCourseLinks() {
  document.querySelector("#brand-home").href = courseUrl("home");
  document.querySelectorAll("[data-path]").forEach(node => { node.href = courseUrl(node.dataset.path); });
  main.querySelectorAll('a[href^="#"]').forEach(node => {
    const path = node.getAttribute("href").slice(1);
    if (path && !path.startsWith("ics/")) node.href = courseUrl(path);
  });
}

function button(label, action, options = {}) {
  const {style = "secondary", value, disabled = false, extra = "", mark} = options;
  return `<button type="button" class="btn ${style}" data-act="${e(action)}"
    ${value === undefined ? "" : `data-value="${e(value)}"`} ${disabled ? "disabled" : ""} ${extra}>${mark ? icon(mark) : ""}${e(label)}</button>`;
}

function link(label, href, style = "secondary", mark) {
  return `<a class="btn ${style}" href="${e(href)}">${mark ? icon(mark) : ""}${e(label)}</a>`;
}

function topBar(page) {
  const {name} = courseInfo;
  return `<div class="workspace-bar">
    <nav class="breadcrumbs" aria-label="当前所在位置"><a href="#home">${e(name)}</a>${icon("chevron")}<span aria-current="page">${e(page)}</span></nav>
    ${route.page === "materials" ? "" : `<a class="text-link" href="#materials">${icon("files")}课程资料</a>`}
  </div>`;
}

function title(name, description, extra = "") {
  const labels = {bank: "题库", review: "待复练", history: "练习记录", materials: "课程资料", mixed: "综合练习", data: "题库与备份"};
  return topBar(labels[route.page] || name) + `<header class="page-title"><div><h1>${e(name)}</h1>${description ? `<p>${e(description)}</p>` : ""}</div>${extra}</header>`;
}

function docUrl(source, page) {
  const file = dashboard.materials[source].file;
  return "./materials/" + encodeURIComponent(file) + (page ? "#page=" + encodeURIComponent(page) : "");
}

function sourceLink(ref) {
  const source = dashboard.materials[ref.source];
  if (!source) return "";
  const locator = ref.page ? `第 ${ref.page} 页` : ref.locator;
  return `<a class="source-link" href="${e(docUrl(ref.source, ref.page))}" target="_blank" rel="noopener">
      ${icon("document")}<span>${e(source.name)}<small>${locator ? e(locator) + "　" : ""}${e(ref.label)}</small></span>${icon("external")}
    </a>`;
}

function counter(number, label, mark) {
  return `<div class="counter"><span class="counter-icon">${icon(mark)}</span><span class="counter-text"><span>${e(label)}</span><strong>${e(number)}</strong></span></div>`;
}

function empty(titleText, body, action = "") {
  return `<div class="empty"><strong>${e(titleText)}</strong><p>${e(body)}</p>${action}</div>`;
}

function home() {
  const {chapters, unit, en, name} = courseInfo;
  const latest = dashboard.sessions.find(s => !s.finished && s.done < s.total);
  const practiced = dashboard.questions.filter(q => q.seen).length;
  const total = dashboard.questions.length;
  return topBar("复习台") + `<header class="home-heading">
    <h1>ICS 复习台</h1>
    <p lang="en"><span class="course-code">UFUG1601</span>${e(en)}</p>
  </header>
  <section class="course-hero" aria-label="${e(name)}练习入口">
    <div class="course-intro">
      <div class="study-card-heading">
        <span class="study-glyph">${icon("logo")}</span>
        <div><h2>${latest ? e(latest.title) : "自由练习"}</h2>
          ${latest ? `<p>${latest.done} / ${latest.total} 题已完成</p>` : "<p>按章节、知识点或题型挑题</p>"}</div>
      </div>
      <div class="course-actions">
        ${latest ? link("继续上次练习", quizUrl(latest.id), "primary", "arrow") : link("挑题练习", "#bank", "primary", "arrow")}
        <div class="course-secondary">
          ${button("综合练习", "mixed", {style: "quiet", mark: "layers"})}
          ${latest ? `<a href="#bank" class="text-link">浏览题库</a>` : ""}
        </div>
      </div>
    </div>
    <section class="paper-entry" aria-labelledby="paper-title">
      <div class="feature-top"><span class="feature-icon">${icon("document")}</span><time datetime="2025-12">2025 年 12 月</time></div>
      <h2 id="paper-title">期末试卷</h2>
      <p>${dashboard.questions.filter(q => q.origin === "exam").length} 道原题，保留试卷顺序</p>
      ${button("按原卷顺序练", "paper", {style: "paper-action", mark: "arrow"})}
    </section>
  </section>
  <section class="overview" aria-label="题库概况">
    ${counter(total, "可练习题", "list")}
    ${counter(dashboard.topics.length, "知识点", "layers")}
    ${counter(practiced, "已练过", "check")}
    ${counter(dashboard.review.length, "待复练", "review")}
  </section>
  <div class="home-layout">
    <section class="chapter-section panel">
      <div class="section-head"><h2>按章节练习</h2><a class="text-link" href="#bank">全部题目${icon("arrow")}</a></div>
      <div class="chapter-list">${Object.entries(chapters).map(([number, chapter]) => {
        const topics = dashboard.topics.filter(t => t.chapter === Number(number));
        const ids = new Set(topics.map(t => t.id));
        const entries = dashboard.questions.filter(q => ids.has(q.topic));
        const done = entries.filter(q => q.seen).length;
        return `<a class="chapter-row" href="#bank?chapter=${number}">
            <span class="chapter-number" aria-label="第 ${number} ${unit}">${String(number).padStart(2, "0")}</span>
            <span class="chapter-name"><strong>${e(chapter.title)}</strong><small lang="en">${e(chapter.en)}</small></span>
            <span class="chapter-progress"><span>${done} / ${entries.length} 已练</span><progress value="${done}" max="${Math.max(1, entries.length)}" aria-hidden="true"></progress></span>
            ${icon("chevron")}
          </a>`;
      }).join("")}</div>
    </section>
    <div class="activity-column">
      <section class="panel activity-panel"><div class="section-head"><h2>${icon("review")}待复练</h2><a class="text-link" href="#review">错题本${icon("chevron")}</a></div>
        ${dashboard.review.length ? reviewRows(dashboard.review.slice(0, 3), true) : empty("待复练列表是空的", "错题和不确定的题会收在这里。")}
      </section>
      <section class="panel activity-panel"><div class="section-head"><h2>${icon("clock")}最近练习</h2><a class="text-link" href="#history">全部记录${icon("chevron")}</a></div>
        ${dashboard.sessions.length ? sessionRows(dashboard.sessions.slice(0, 3)) : empty("还没有练习记录", "从题库选一道题开始。")}
      </section>
    </div>
  </div>`;
}

function bank() {
  const {chapters, unit} = courseInfo;
  const chapter = route.params.get("chapter");
  const selectedTopic = dashboard.topics.find(topic => topic.id === route.params.get("topic"));
  const activeChapter = chapters[chapter] ? chapter : selectedTopic?.chapter?.toString() || "";
  const activeTitle = activeChapter ? chapters[activeChapter].title : "ICS 题库";
  const availableOrigins = new Set(dashboard.questions.map(q => q.origin));
  const availableTypes = new Set(dashboard.questions.map(q => q.kind));
  return title(activeTitle, "", link("综合练习设置", "#mixed")) +
    `<section class="catalog panel" aria-label="课程题库与筛选">
    <div class="chapter-tabs" aria-label="按单元筛选">
      ${[["", "全部单元"], ...Object.entries(chapters).map(([n, c]) => [n, `第 ${n} ${unit} ${c.title}`])]
        .map(([n, label]) => `<a href="#bank${n ? `?chapter=${n}` : ""}" class="${n === activeChapter ? "selected" : ""}" ${n === activeChapter ? 'aria-current="page"' : ""}>${e(label)}</a>`).join("")}
    </div>
    <div class="filter-panel">
      <div class="filters">
        <label class="search-field">搜索题目<span class="search-control">${icon("search")}<input id="search" type="search" placeholder="递归、III.5"></span></label>
        <label>知识点<select id="topic-filter"><option value="">全部知识点</option>
          ${dashboard.topics.filter(t => !activeChapter || String(t.chapter) === activeChapter)
            .map(t => `<option value="${t.id}" ${t.id === selectedTopic?.id ? "selected" : ""}>${e(t.title)}</option>`).join("")}
        </select></label>
        <label>题型<select id="kind-filter"><option value="">全部题型</option>
          ${Object.entries(types).filter(([k]) => availableTypes.has(k)).map(([k,v]) => `<option value="${k}">${v}</option>`).join("")}
        </select></label>
        <label>来源<select id="origin-filter"><option value="">全部来源</option>
          ${Object.entries(origins).filter(([k]) => availableOrigins.has(k)).map(([k,v]) => `<option value="${k}">${v}</option>`).join("")}
        </select></label>
      </div>
      <div class="list-toolbar"><span id="bank-count" role="status" aria-atomic="true"></span>
        <label class="quantity">题量<select id="quantity"><option>3</option><option selected>6</option><option>10</option><option>15</option><option>30</option><option value="50">最多 50</option></select></label>
        ${button("开始这组练习", "filtered", {style: "primary"})}
      </div>
    </div>
    <div class="catalog-head" aria-hidden="true"><span>题目</span><span>进度</span><span>练习</span></div>
    <section class="question-list" id="question-list" data-chapter="${e(activeChapter)}" aria-label="题目列表"></section>
    </section>`;
}

function bankMatches() {
  const chapter = document.querySelector("#question-list").dataset.chapter;
  const search = document.querySelector("#search").value.trim().toLowerCase();
  const topic = document.querySelector("#topic-filter").value;
  const kind = document.querySelector("#kind-filter").value;
  const origin = document.querySelector("#origin-filter").value;
  return dashboard.questions.filter(q => {
    const details = topicOf(q);
    return (!chapter || String(details.chapter) === chapter) && (!topic || q.topic === topic) &&
      (!kind || q.kind === kind) && (!origin || q.origin === origin) &&
      (!search || [q.id, q.title, q.prompt, q.formula, q.paper_number, q.knowledge, details.title, details.english].some(text => text?.toLowerCase().includes(search)));
  }).sort((a, b) => Number(a.seen) - Number(b.seen) || Number(a.origin === "variant") - Number(b.origin === "variant"));
}

function renderBankItems() {
  const matches = bankMatches();
  const count = document.querySelector("#bank-count");
  count.textContent = `${matches.length} 道题 · ${matches.filter(q => !q.seen).length} 道未练`;
  document.querySelector('[data-act="filtered"]').disabled = !matches.length;
  document.querySelector("#question-list").innerHTML = matches.length
    ? matches.map(rowQuestion).join("") : empty("没找到匹配的题", "修改关键词或筛选条件后再试。");
}

function rowQuestion(q) {
  const mark = q.kind === "output" ? "terminal" : choiceKinds.has(q.kind) ? "list" : "document";
  return `<div class="question-row">
    <div class="catalog-question"><span class="question-mark">${icon(mark)}</span>
      <div><h3>${e(q.title)}</h3><div class="row-meta">${e(topicOf(q).title)}<span>${e(types[q.kind])}</span><span>${e(origins[q.origin])}${q.paper_number ? " " + e(q.paper_number) : ""}</span></div></div>
    </div>
    <span class="practice-state ${q.seen ? "practiced" : ""}">${q.seen ? "已练" : "未练"}</span>
    ${button("练这题", "one", {value: q.id, extra: `aria-label="练这题：${e(q.title)}"`})}
    </div>`;
}

function reviewRows(entries, compact = false) {
  const byId = new Map(dashboard.questions.map(q => [q.id, q]));
  return entries.map(item => {
    const q = byId.get(item.id);
    if (!q) return "";
    const statuses = [item.flag ? "不确定" : "", results[item.status] && item.status !== "open" ? results[item.status] : ""].filter(Boolean).join(" · ");
    return `<div class="question-row compact"><div><h3>${e(q.title)}</h3><div class="row-meta">${e(topicOf(q).title)}<span>${e(statuses)}</span></div></div>
      ${compact ? "" : link("查看记录", quizUrl(item.session) + "?question=" + encodeURIComponent(q.id), "quiet")}
      ${button("重做", "retry", {value: q.id})}</div>`;
  }).join("");
}

function review() {
  return title("错题与标记", `${dashboard.review.length} 道题等待复练。`,
    button("复练一组", "review-set", {style: "primary", disabled: !dashboard.review.length})) +
    `<section class="panel question-list">${dashboard.review.length
      ? reviewRows(dashboard.review) : empty("待复练列表是空的", "答错的题、标记不确定的题和需要巩固的主观题会收在这里。", link("去题库挑题", "#bank"))}</section>`;
}

function sessionRows(items) {
  return items.map(s => `<div class="session-row"><div><h3>${e(s.title)}</h3>
      <div class="row-meta">${e(prettyTime(s.updated))}<span>${e(modeNames[s.mode])}</span><span>${s.done}/${s.total} 已完成</span></div></div>
      ${link(s.finished ? "回看" : "继续", quizUrl(s.id), s.finished ? "quiet" : "secondary")}</div>`).join("");
}

function history() {
  return title("练习记录", "可继续未完成的练习，也可回看以前的答案。") +
    `<div class="record-layout">
      <section class="panel"><div class="section-head"><h2>所有练习</h2></div>
        ${dashboard.sessions.length ? sessionRows(dashboard.sessions) : empty("还没有练习记录", "从题库选一道题开始。", link("打开题库", "#bank"))}
      </section>
      <section class="panel"><div class="section-head"><h2>知识点覆盖</h2></div><div class="coverage">
        ${dashboard.topics.map(topic => {
          const questions = dashboard.questions.filter(q => q.topic === topic.id);
          const seen = questions.filter(q => q.seen).length;
          return `<div class="coverage-item">
            <a href="#bank?topic=${e(topic.id)}">${e(topic.title)}</a><span>${seen} / ${questions.length}</span>
            <progress value="${seen}" max="${Math.max(1, questions.length)}" aria-label="${e(topic.title)}已练覆盖"></progress>
          </div>`;
        }).join("")}
      </div></section>
    </div>`;
}

function materials() {
  return title("课程资料", "每道题的解析末尾都有对应的资料页或原题题号。") +
    `<div class="material-grid">${Object.entries(dashboard.materials).map(([key, source]) =>
      `<section class="panel document-card"><span class="document-icon">${icon("document")}</span>
        <h2>${e(source.name)}</h2><p>${e(source.description)}</p>
        <div><span>${source.pages ? source.pages + " 页" : "Word"}</span><a class="btn secondary" href="${e(docUrl(key))}" target="_blank" rel="noopener" ${source.pages ? "" : "download"}>${source.pages ? "打开 PDF" : "下载 Word"} ${icon("external")}</a></div>
      </section>`).join("")}</div>`;
}

function mixed() {
  return title("综合练习", "从本课程的多个单元抽题，结束整组后一起看解析。") +
    `<div class="panel settings-card"><label>题量
      <select id="mixed-quantity"><option>3</option><option selected>6</option><option>10</option><option>15</option><option>30</option></select>
    </label>${button("开始综合练习", "mixed", {style: "primary"})}</div>`;
}

function dataPage() {
  return title("题库与备份", "进度保存在当前浏览器。换设备或从 Windows 本地版迁移时，可以恢复导出的备份。") +
    `<div class="data-layout">
      <section class="panel data-card"><h2>更新题库</h2><p>选择题库 JSON 文件以预览新增、版本更新和冲突。</p>
        <label for="import-file">题库文件</label><input type="file" id="import-file" accept=".json,application/json">
        <div id="import-result" role="status"></div>
      </section>
      <section class="panel data-card"><h2>备份练习和题库</h2><p>下载一份包含练习历史和题目版本的 JSON 备份。</p>
        ${button("导出备份", "backup", {style: "primary"})}</section>
      <section class="panel data-card"><h2>恢复备份</h2><p>恢复会用备份里的 ICS 内容覆盖当前题库和本机练习记录。</p>
        <label for="restore-file">备份文件</label><input type="file" id="restore-file" accept=".json,application/json">
        <p id="restore-status" role="status"></p>
        ${button("恢复所选备份", "restore", {style: "danger", disabled: true})}
      </section>
    </div>`;
}

function draftKey(s, index) {
  return `${draftPrefix}${s.id}:${index}`;
}

function getDraft(s, index, item) {
  if (item.status !== "open" || s.finished) return {answer: item.answer};
  const key = draftKey(s, index);
  if (memoryDrafts.has(key)) return memoryDrafts.get(key);
  try {
    const stored = localStorage.getItem(key);
    if (stored) return JSON.parse(stored);
  } catch { /* SQLite receives drafts while the app is open. */ }
  return {answer: item.answer};
}

function setDraft(key, draft) {
  memoryDrafts.set(key, draft);
  try { localStorage.setItem(key, JSON.stringify(draft)); } catch { /* Memory is still available. */ }
}

function dropDraft(key) {
  memoryDrafts.delete(key);
  try { localStorage.removeItem(key); } catch { /* The study database retains the submitted answer. */ }
}

function answerForm(q, draft, disabled) {
  if (choiceKinds.has(q.kind)) {
    return `<fieldset class="choices" ${disabled ? "disabled" : ""}><legend>${q.kind === "multi" ? "选择所有符合的选项" : "选择你的答案"}</legend>
      ${q.options.map((option, index) => {
        const checked = Array.isArray(draft.answer) ? draft.answer.includes(index) : draft.answer === index;
        return `<label class="choice"><input type="${q.kind === "multi" ? "checkbox" : "radio"}" name="answer" value="${index}" ${checked ? "checked" : ""}>
          <span class="option-letter" aria-hidden="true">${String.fromCharCode(65 + index)}</span><span>${e(option)}</span></label>`;
      }).join("")}</fieldset>`;
  }
  return `<label class="answer-label">你的答案<input type="text" id="answer-text" maxlength="8000"
      autocomplete="off" spellcheck="false" ${disabled ? "readonly" : ""} value="${e(draft.answer)}"
      placeholder="${q.kind === "number" ? "例如 1/2 或 0.5" : "例如 -1/(1+x)^2"}"></label>`;
}

function codeBlock(code) {
  return code ? `<pre class="code-block" tabindex="0"><code>${e(code)}</code></pre>` : "";
}

function knowledgeRefs(q) {
  const rank = {"ics-guide": 0, "ics-week13": 1, "ics-bilingual": 2};
  return [...q.refs].sort((a, b) => (rank[a.source] ?? 3) - (rank[b.source] ?? 3));
}

function knowledgeLabel(q, refs) {
  const topic = topicOf(q);
  return q.knowledge || [topic?.title, refs[0]?.label].filter(Boolean).join(" · ");
}

function tutorText(q, refs) {
  const topic = topicOf(q);
  const materials = refs.map(ref => {
    const place = ref.page ? `PDF 第 ${ref.page} 页` : `题号 ${ref.locator}`;
    return `- ${dashboard.materials[ref.source].name}，${place}（${ref.label}）`;
  });
  return [
    `请当我的大学课程助教，用中文教我补上 ${courseInfo.en} 的这个知识点，保留关键英文术语。`,
    `知识点：${knowledgeLabel(q, refs)}${topic?.english ? `（所属单元：${topic.english}）` : ""}`,
    `题目${q.paper_number ? " " + q.paper_number : ""}：${q.prompt}`,
    q.formula || "",
    q.code ? "题目代码：\n" + q.code : "",
    q.options ? "题目选项：\n" + q.options.map((option, i) => `${String.fromCharCode(65 + i)}. ${option}`).join("\n") : "",
    "资料位置：\n" + materials.join("\n"),
    "先用简单例子解释定义和适用条件，再带我判断这道题该用什么方法，并说明一个常见错误。最后出一道同类小题，先让我自己作答。如果你需要核对原资料，请告诉我上传哪一页。"
  ].filter(Boolean).join("\n\n");
}

function knowledgePanel(q) {
  if (!q.refs?.length) return "";
  const refs = knowledgeRefs(q);
  return `<section class="knowledge-panel" aria-labelledby="knowledge-title">
    <div class="knowledge-heading"><div><h3 id="knowledge-title">这题的知识点</h3>
      <p>${e(knowledgeLabel(q, refs))}</p></div>${button("复制 AI 补学提示", "copy-tutor", {style: "secondary", mark: "copy"})}</div>
    <h4>在哪补学</h4>
    <div class="knowledge-sources">${refs.map(sourceLink).join("")}</div>
    <details id="tutor-details"><summary>查看提示词</summary>
      <label class="answer-label" for="tutor-text">可粘贴给 AI 的提示词</label>
      <textarea id="tutor-text" readonly rows="7" spellcheck="false">${e(tutorText(q, refs))}</textarea>
    </details>
  </section>`;
}

function solution(item, q) {
  const selfStatus = ["self", "understood", "partial", "retry"].includes(item.status);
  const tone = ["correct", "understood"].includes(item.status) ? "positive" : item.status === "incorrect" ? "negative" : "neutral";
  return `<section id="solution" class="solution ${tone}" tabindex="-1">
    <header><span class="result-label">${e(results[item.status])}</span><span class="reference-tag">${q.kind === "output" ? "参考输出" : "自拟参考解法"}</span></header>
    <p class="reference-answer">${e(q.reference)}</p>
    ${codeBlock(q.reference_code)}
    <h3>解题步骤</h3><ol class="steps">${q.steps.map(step => `<li>${e(step)}</li>`).join("")}</ol>
    ${q.checks?.length ? `<h3>核对要点</h3><ul class="checks">${q.checks.map(check => `<li>${e(check)}</li>`).join("")}</ul>` : ""}
    ${selfStatus ? `<div class="self-eval"><h3>做完这道题，你的感觉是？</h3><div class="actions">
      ${["understood", "partial", "retry"].map(result => button(results[result], "rate", {
        value: result, style: item.status === result ? "chosen" : "secondary",
        extra: `aria-pressed="${item.status === result}"`,
      })).join("")}</div></div>` : ""}
    <div class="solution-actions">
      ${button("重做这题", "one", {value: q.id, style: "quiet"})}
      ${button("练一道同类题", "variant", {value: q.id, style: "secondary"})}
    </div></section>`;
}

function drawSession(motion = "enter", timer = null) {
  const s = session;
  const item = s.items[s.position];
  const q = item.question;
  const topic = topicOf(q);
  const showSolution = encountered.has(item.status);
  const disabled = item.status !== "open" || s.finished;
  const direct = directReview.has(q.kind);
  const canReveal = direct && !showSolution && (s.mode !== "mixed" || s.finished);
  const revealLabel = q.kind === "output" ? "看参考输出" : "看参考解法";
  main.innerHTML = `<header class="quiz-head">
      <a href="#bank" class="back-link">${icon("back")}回到题库</a>
      <span class="save-status" id="save-state" aria-live="polite">${s.finished ? "练习已结束" : "进度自动保存"}</span>
      ${s.finished ? link("返回复习首页", "#home", "quiet") : button(s.mode === "mixed" ? "结束并看解析" : "结束练习", "finish", {style: "quiet"})}
    </header>
    <div class="quiz-layout">
      <section class="question-paper panel" data-motion="${motion}">
        <div class="paper-meta"><span>${e(topic?.title || courseInfo.name)}</span><span>${e(types[q.kind])}</span><span>${e(origins[q.origin])}${q.paper_number ? " " + e(q.paper_number) : ""}</span></div>
        <h1>${e(q.title)}</h1>
        <p class="prompt" lang="en">${e(q.prompt)}</p>
        ${q.formula ? formula(q.formula) : ""}
        ${codeBlock(q.code)}
        ${direct ? "" : `<div class="answer-zone">${answerForm(q, getDraft(s, s.position, item), disabled)}</div>`}
        ${!s.finished && s.mode !== "mixed" && (q.canHint && !disabled) ? `<div class="hint-area">${q.hint ? `<p>${e(q.hint)}</p>` : button("看提示", "hint", {style: "quiet"})}</div>` : ""}
        <div class="quiz-actions">
          ${button(item.flag ? "取消不确定标记" : "标记不确定", "flag", {style: item.flag ? "chosen" : "quiet", extra: `aria-pressed="${!!item.flag}"`})}
          ${canReveal ? button(revealLabel, "reveal", {style: "primary"}) : ""}
          ${!direct && !disabled && s.mode !== "mixed" ? button("提交并看解析", "submit", {style: "primary"}) : ""}
          ${!disabled && s.mode === "mixed" ? `<span class="muted">整组结束后显示解析</span>` : ""}
        </div>
        ${showSolution ? solution(item, q) : ""}
        ${!direct && (item.status === "skipped" || (s.finished && item.status === "open"))
          ? empty("这道题未作答", "可以单独重做这道题。", button("练这题", "one", {value: q.id})) : ""}
        ${knowledgePanel(q)}
        <div class="quiz-footer">${s.position ? button("上一题", "jump", {value: s.position - 1}) : "<span></span>"}
          ${s.position < s.total - 1 ? button("下一题", "jump", {value: s.position + 1, style: "primary"}) :
            s.finished ? link("返回复习首页", "#home", "primary") : button(s.mode === "mixed" ? "结束并看解析" : "结束练习", "finish", {style: "primary"})}</div>
      </section>
      <aside class="quiz-aside" aria-label="练习工具">
        ${timer ? '<div id="timer-slot"></div>' : pomodoro.markup()}
        <section class="quiz-side panel">
        <span class="muted">${e(modeNames[s.mode])}</span><h2>${e(s.title)}</h2>
        <div class="quiz-progress"><span>第 ${s.position + 1} / ${s.total} 题</span><span>${s.mode === "mixed" && !s.finished ? s.items.filter(p => p.answer !== null || p.paper).length + " 已作答" : s.done + " 已完成"}</span></div>
        <progress value="${s.position + 1}" max="${s.total}" aria-label="当前题号"></progress>
        <div class="question-map" aria-label="答题卡">${s.items.map((part, index) => {
          const picked = index === s.position;
          const filled = part.status !== "open" && part.status !== "skipped" || part.answer !== null || part.paper;
          const representation = part.flag ? "，标记不确定" : filled ? "，已完成" : "，待完成";
          return button(String(index + 1), "jump", {value: index, style: "map-button" + (picked ? " current" : "") + (filled ? " filled" : "") + (part.flag ? " flagged" : ""),
            extra: `aria-label="第 ${index + 1} 题${representation}" ${picked ? 'aria-current="step"' : ""}`});
        }).join("")}</div>
        </section>
      </aside>
    </div>`;
  if (timer) document.querySelector("#timer-slot").replaceWith(timer);
  setNav("bank");
  applyCourseLinks();
  pomodoro.paint();
}

function formula(text) {
  const limit = /^lim([ₓₙ])→([^ ]+)\s+(.+)$/u.exec(text);
  if (!limit) return `<div class="formula" lang="en">${e(text)}</div>`;
  return `<div class="formula math-formula" lang="en">
    <math display="inline"><munder><mi mathvariant="normal">lim</mi><mrow><mi>${limit[1] === "ₓ" ? "x" : "n"}</mi>
    <mo>→</mo><mi>${e(limit[2].replace("₀","0").replace("₁","1"))}</mi></mrow></munder></math>
    <span>${e(limit[3])}</span></div>`;
}

function readDraft() {
  const q = session.items[session.position].question;
  if (!choiceKinds.has(q.kind)) return {answer: document.querySelector("#answer-text")?.value || null};
  const checked = [...main.querySelectorAll('input[name="answer"]:checked')].map(element => Number(element.value));
  return {answer: q.kind === "multi" ? checked : checked[0] ?? null};
}

function rememberInput() {
  const s = session;
  const index = s.position;
  if (s.finished || s.items[index].status !== "open") return;
  const key = draftKey(s, index);
  const draft = readDraft();
  setDraft(key, draft);
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    saveDraft(s, index, draft).catch(error => notify(error.message, true));
  }, 420);
}

function saveDraft(s, index, draft) {
  const task = saving.catch(() => {}).then(() => api("/api/update", {id: s.id, index, action: "save", ...draft}));
  saving = task;
  return task.then(updated => {
    if (session?.id === s.id && session.position === index && !session.finished && session.items[index].status === "open") {
      session.items[index] = updated.items[index];
      const state = document.querySelector("#save-state");
      if (state) state.textContent = "草稿已保存";
    }
    return updated;
  });
}

async function flushDraft() {
  clearTimeout(draftTimer);
  const s = session;
  if (!s || s.finished || s.items[s.position].status !== "open" || !document.querySelector(".answer-zone")) return;
  await saving.catch(() => {});
  if (s !== session || !document.querySelector(".answer-zone")) return;
  const draft = readDraft();
  const item = s.items[s.position];
  const saved = {answer: item.answer};
  const hasDraft = JSON.stringify(draft) !== JSON.stringify(saved);
  if (hasDraft) await saveDraft(s, s.position, draft);
}

async function update(action, payload = {}) {
  const s = session;
  const data = await api("/api/update", {id: s.id, index: s.position, action, ...payload});
  if (session?.id !== s.id) return;
  let motion = action;
  if (action === "navigate" && data.position !== s.position) {
    motion = data.position > s.position ? "forward" : "backward";
  }
  session = data;
  drawSession(motion, main.querySelector("#pomodoro"));
  if (action === "submit" || action === "reveal" || action === "rate") document.querySelector("#solution")?.focus();
  if (action === "navigate") document.querySelector(".question-paper h1")?.scrollIntoView({block: "nearest"});
}

async function start(data) {
  const s = await api("/api/start", data);
  location.hash = quizUrl(s.id);
}

function setNav(page) {
  document.querySelectorAll("[data-nav]").forEach(linkNode => {
    if (linkNode.dataset.nav === page) linkNode.setAttribute("aria-current", "page");
    else linkNode.removeAttribute("aria-current");
  });
}

async function render() {
  const revision = ++navigationVersion;
  notice.classList.remove("visible");
  await flushDraft().catch(error => notify(error.message, true));
  if (revision !== navigationVersion) return;
  session = null;
  route = routeFromLocation();
  main.setAttribute("aria-busy", "true");
  try {
    const catalog = await api("/api/dashboard");
    if (revision !== navigationVersion) return;
    dashboard = catalog;
    setNav(route.page);
    if (route.page === "session") {
      const incoming = await api("/api/session?id=" + encodeURIComponent(route.id));
      if (revision !== navigationVersion) return;
      session = incoming;
      const target = route.params.get("question");
      const position = target ? session.items.findIndex(item => item.id === target) : -1;
      if (position >= 0 && position !== session.position) {
        session = await api("/api/update", {id: session.id, index: position, action: "navigate"});
        if (revision !== navigationVersion) return;
      }
      drawSession();
    } else {
      const pages = {home, bank, review, history, materials, data: dataPage, mixed};
      const view = pages[route.page] || home;
      main.innerHTML = view();
      if (view === bank) renderBankItems();
      if (view === dataPage) pendingImport = null;
    }
    applyCourseLinks();
    window.scrollTo(0, 0);
    main.focus({preventScroll: true});
  } catch (error) {
    if (revision === navigationVersion) main.innerHTML = empty("暂时无法打开页面", error.message, button("重试", "reload"));
  } finally {
    if (revision === navigationVersion) main.setAttribute("aria-busy", "false");
  }
}

async function importPreview(file) {
  const result = document.querySelector("#import-result");
  pendingImport = null;
  result.textContent = "";
  if (!file) return;
  try {
    if (file.size > 32 * 1024 * 1024) throw new Error("文件超过 32 MB。");
    const bundle = JSON.parse(await file.text());
    const details = await api("/api/import-preview", bundle);
    if (document.querySelector("#import-file")?.files[0] !== file) return;
    if (!details.conflicts.length) pendingImport = bundle;
    result.innerHTML = `<p>新增 ${details.added} · 新版本 ${details.updated} · 已有 ${details.unchanged} · 旧版补录 ${details.historical}</p>
      ${details.conflicts.length ? `<p class="error-text">版本冲突：${details.conflicts.map(e).join("、")}</p>` : button("确认导入", "import", {style: "primary"})}`;
  } catch (error) {
    if (document.querySelector("#import-file")?.files[0] === file) result.textContent = error.message;
  }
}

function downloadBackup(data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: "application/json"}));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `study-lab-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const handlers = {
  reload: render,
  paper: () => start({mode: "mixed", paper: true, title: "2025 年 12 月 ICS 期末试卷"}),
  mixed: () => start({mode: "mixed", quantity: Number(document.querySelector("#mixed-quantity")?.value || 6)}),
  filtered: () => {
    const topic = dashboard.topics.find(t => t.id === document.querySelector("#topic-filter").value);
    const chapter = document.querySelector("#question-list").dataset.chapter;
    return start({ids: bankMatches().map(q => q.id), quantity: Number(document.querySelector("#quantity").value),
      title: topic?.title || courseInfo.chapters[chapter]?.title || "自由练习"});
  },
  one: async id => {
    await flushDraft();
    return start({ids: [id], quantity: 1, title: dashboard.questions.find(q => q.id === id)?.title});
  },
  retry: id => start({mode: "review", ids: [id], quantity: 1, title: dashboard.questions.find(q => q.id === id)?.title}),
  "review-set": () => start({mode: "review", quantity: Math.min(10, dashboard.review.length)}),
  variant: async id => {
    const q = dashboard.questions.find(question => question.id === id);
    if (!q) throw new Error("找不到这道题。");
    try {
      await start({family: q.family, exclude: id, quantity: 1, title: `${topicOf(q).title} · 同类练习`});
    } catch (error) {
      if (error.message === "当前没有符合条件的题目。") throw new Error("这道题目前没有未练过的同类题。");
      throw error;
    }
  },
  jump: async index => { await flushDraft(); await update("navigate", {index: Number(index)}); },
  hint: async () => { await flushDraft(); await update("hint"); },
  flag: async () => {
    await flushDraft();
    await update("flag", {value: !session.items[session.position].flag});
  },
  submit: async () => {
    clearTimeout(draftTimer);
    await saving.catch(() => {});
    const draft = readDraft();
    const key = draftKey(session, session.position);
    await update("submit", draft);
    dropDraft(key);
  },
  reveal: () => update("reveal"),
  rate: result => update("rate", {result}),
  "copy-tutor": async () => {
    const field = document.querySelector("#tutor-text");
    try {
      await navigator.clipboard.writeText(field.value);
    } catch {
      document.querySelector("#tutor-details").open = true;
      field.focus();
      field.select();
      if (!document.execCommand("copy")) {
        notify("提示词已选中，按 Ctrl+C 复制。");
        return;
      }
    }
    notify("已复制补学提示，可以粘贴给 AI。");
  },
  finish: async () => {
    await flushDraft();
    const s = session;
    const unanswered = s.items.filter(item => !directReview.has(item.question.kind) &&
      (s.mode === "mixed" ? item.answer === null : item.status === "open")).length;
    if (unanswered && !window.confirm(`还有 ${unanswered} 道题未提交。结束这次练习？`)) return;
    await update("finish");
    s.items.forEach((_, index) => dropDraft(draftKey(s, index)));
    if (s.mode !== "mixed") location.hash = courseUrl("home");
    else notify("整组练习已结束，可以逐题查看解析。");
  },
  backup: async () => downloadBackup(await api("/api/backup")),
  import: async () => {
    if (!pendingImport) return;
    await api("/api/import", pendingImport);
    await render();
    notify("题库已更新。");
  },
  restore: async () => {
    const file = document.querySelector("#restore-file").files[0];
    if (!file || !window.confirm("恢复备份会覆盖当前题库和练习记录。继续吗？")) return;
    if (file.size > 32 * 1024 * 1024) throw new Error("备份超过 32 MB。");
    const bundle = JSON.parse(await file.text());
    const result = await api("/api/restore", bundle);
    memoryDrafts.clear();
    try { Object.keys(localStorage).filter(key => key.startsWith(draftPrefix)).forEach(key => localStorage.removeItem(key)); }
    catch { /* Restored sessions remain available in the study database. */ }
    await render();
    notify(`已恢复 ${result.sessions} 次练习。`);
  },
};

main.addEventListener("click", async event => {
  const target = event.target.closest("button[data-act]");
  if (!target || busy) return;
  const action = handlers[target.dataset.act];
  if (!action) return;
  busy = true;
  target.disabled = true;
  try {
    await action(target.dataset.value);
  } catch (error) {
    notify(error.message, true);
  } finally {
    busy = false;
    if (target.isConnected) target.disabled = false;
  }
});

main.addEventListener("input", event => {
  const node = event.target;
  if (node.id === "search") renderBankItems();
  if (node.matches('input[name="answer"]')) node.closest(".choice").classList.add("picked");
  if (route.page === "session" && node.matches('#answer-text, input[name="answer"]')) rememberInput();
});

main.addEventListener("change", event => {
  const node = event.target;
  if (node.matches("#topic-filter, #kind-filter, #origin-filter")) renderBankItems();
  if (node.id === "import-file") importPreview(node.files[0]);
  if (node.id === "restore-file") {
    document.querySelector('[data-act="restore"]').disabled = !node.files.length;
    document.querySelector("#restore-status").textContent = node.files[0]?.name || "";
  }
});

document.querySelector(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
});

window.addEventListener("hashchange", render);
window.addEventListener("pagehide", () => flushDraft().catch(() => {}));
render();
