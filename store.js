"use strict";

const studyStore = (() => {
  const choices = new Set(["single", "multi", "truefalse"]);
  const direct = new Set(["proof", "written", "output"]);
  const ratings = new Set(["understood", "partial", "retry"]);
  const done = new Set(["correct", "incorrect", "self", ...ratings]);
  const reviewResults = new Set(["incorrect", "partial", "retry"]);
  const originOrder = {exam: 0, exercise: 0, notes: 1, slides: 2, guide: 2, variant: 3};
  const modeTitles = {practice: "自由练习", mixed: "综合练习", review: "错题复练"};
  const catalogFields = ["id", "version", "topic", "family", "title", "prompt", "formula", "kind", "origin", "knowledge", "paper_number", "paper_order"];

  function require(condition, message) {
    if (!condition) throw new Error(message);
  }

  const key = ({id, version}) => `${id}:${version}`;
  const token = value => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(value);
  const hasText = value => typeof value === "string" && !!value.trim();
  const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const pick = (source, fields) => Object.fromEntries(fields.filter(field => Object.hasOwn(source, field)).map(field => [field, source[field]]));
  const stamp = () => new Date().toISOString();

  let resources;
  let opening;
  function loadResources() {
    resources ??= fetch("./catalog-ics.json").then(async response => {
      require(response.ok, "无法读取课程题库，请刷新后重试。");
      const bundle = await response.json();
      const topics = new Map(bundle.topics.map(topic => [topic.id, topic]));
      const paperIds = bundle.questions.filter(q => q.origin === "exam").sort((a, b) => a.paper_order - b.paper_order).map(q => q.id);
      return {...bundle, topics, paperIds};
    }).catch(error => { resources = null; throw error; });
    return resources;
  }

  function openDatabase() {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(`study-lab:${location.pathname.replace(/index\.html$/, "")}`, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("study");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("无法打开浏览器存储。请在普通浏览窗口中允许网站保存数据。"));
    }).catch(error => { opening = null; throw error; });
    return opening;
  }

  async function transaction(write, operation) {
    const [db, seed] = await Promise.all([openDatabase(), loadResources()]);
    return new Promise((resolve, reject) => {
      const tx = db.transaction("study", write ? "readwrite" : "readonly");
      const store = tx.objectStore("study");
      const request = store.get("ics-data");
      let result;
      let error;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(error || new Error("无法保存或读取练习进度，请检查浏览器的网站存储。"));
      function run(state) {
        try {
          result = operation(state, seed);
          if (write) store.put(state, "ics-data");
        } catch (reason) {
          error = reason;
          tx.abort();
        }
      }
      request.onsuccess = () => {
        if (request.result) {
          run(request.result);
          return;
        }
        const previous = store.get("data");
        previous.onsuccess = () => {
          const seedState = {questions: structuredClone(seed.questions), sessions: []};
          run(previous.result ? icsState(previous.result, seed) : seedState);
        };
      };
    });
  }

  function icsState(source, seed) {
    return {questions: source.questions.filter(q => seed.topics.has(q?.topic)),
      sessions: source.sessions.filter(session => session?.course === "ics")};
  }

  const symbols = {"−":"-", "×":"*", "·":"*", "²":"^2", "³":"^3", "′":"'"};
  const normalize = value => value.replace(/\s+/g, "").replace(/[−×·²³′]/g, ch => symbols[ch]);

  function fraction(value) {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const input = String(value);
    if (input.length > 80) return null;
    const ratio = /^([+-]?\d+)\/(\d+)$/.exec(input);
    if (ratio) {
      const denominator = BigInt(ratio[2]);
      return denominator ? [BigInt(ratio[1]), denominator] : null;
    }
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d{1,3})?$/i.test(input) || !Number.isFinite(Number(input))) return null;
    const [coefficient, exponent = "0"] = input.split(/e/i);
    const places = (coefficient.split(".")[1]?.length || 0) - Number(exponent);
    const integer = BigInt(coefficient.replace(".", ""));
    return places >= 0 ? [integer, 10n ** BigInt(places)] : [integer * 10n ** BigInt(-places), 1n];
  }

  function checkedAnswer(q, value) {
    if (value === null) return null;
    if (choices.has(q.kind)) {
      const values = q.kind === "multi" ? value : [value];
      require(Array.isArray(values) && values.every(i => inRange(i, 0, q.options.length - 1)), "请选择题目提供的选项。");
      if (q.kind !== "multi") return value;
      return values.length ? [...new Set(values)].sort((a, b) => a - b) : null;
    }
    require(typeof value === "string" && value.length <= 8000, "答案最多 8,000 字。");
    return hasText(value) ? value : null;
  }

  function grade(q, answer) {
    if (q.kind === "number") {
      const result = fraction(normalize(answer));
      if (!result) return "self";
      const [numerator, denominator] = fraction(q.answer);
      return numerator * result[1] === result[0] * denominator ? "correct" : "incorrect";
    }
    if (q.kind === "expression") return q.answer.some(value => normalize(value) === normalize(answer)) ? "correct" : "self";
    if (q.kind === "output") {
      const tidy = value => value.replace(/\r\n?/g, "\n").split("\n").map(line => line.trimEnd()).join("\n").replace(/\n+$/, "");
      return q.answer.some(value => tidy(value) === tidy(answer)) ? "correct" : "incorrect";
    }
    if (direct.has(q.kind)) return "self";
    if (q.kind === "multi") return answer.length === q.answer.length && answer.every(i => q.answer.includes(i)) ? "correct" : "incorrect";
    return q.answer === answer ? "correct" : "incorrect";
  }

  function indexQuestions(questions) {
    const latest = new Map();
    const versions = new Map();
    for (const q of questions) {
      const previous = latest.get(q.id);
      if (!previous || previous.version < q.version) latest.set(q.id, q);
      versions.set(key(q), q);
    }
    return {latest, versions};
  }

  function history(sessions) {
    const seen = new Map();
    const review = new Map();
    const events = sessions.flatMap(session => session.items.filter(item => item.changed).map(item => ({session: session.id, item})));
    events.sort((a, b) => Date.parse(a.item.changed) - Date.parse(b.item.changed) || a.session.localeCompare(b.session));
    for (const {item, session} of events) {
      const {id, status, flag, changed} = item;
      if (done.has(status)) seen.set(id, changed);
      if (flag || reviewResults.has(status)) review.set(id, {id, status, flag, session, changed});
      else if (["correct", "understood"].includes(status) || review.get(id)?.session === session) review.delete(id);
    }
    return {seen, review};
  }

  function summary(session) {
    return {...pick(session, ["id", "mode", "title", "created", "updated", "finished", "position", "course"]),
      total: session.items.length, done: session.items.filter(item => done.has(item.status)).length};
  }

  function viewSession(session, versions) {
    const items = session.items.map(item => {
      const q = versions.get(key(item));
      require(q, "这道题的历史版本已缺失。");
      const question = {...pick(q, [...catalogFields, "options", "code"]), canHint: !!q.hint};
      if (done.has(item.status)) Object.assign(question, pick(q, ["reference", "reference_code", "steps", "checks", "refs", "answer"]));
      else if (session.finished) question.refs = q.refs;
      if (item.hinted) question.hint = q.hint;
      return {...item, question};
    });
    return {...summary(session), items};
  }

  function dashboard(state, seed) {
    const {latest} = indexQuestions(state.questions);
    const {seen, review} = history(state.sessions);
    return {courses: seed.courses, topics: [...seed.topics.values()], materials: seed.materials,
      questions: [...latest.values()].map(q => ({...pick(q, catalogFields), seen: seen.has(q.id), course: seed.topics.get(q.topic).course})),
      review: [...review.values()].filter(entry => latest.has(entry.id)).sort((a, b) => Date.parse(b.changed) - Date.parse(a.changed)),
      sessions: state.sessions.map(summary).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))};
  }

  function start(state, seed, body) {
    const {course = "ics", mode = "practice", title, ids, paper} = body;
    let {quantity = 6} = body;
    require(Object.hasOwn(modeTitles, mode) && Object.hasOwn(seed.courses, course), "课程或练习模式无效。");
    require(inRange(quantity, 1, 50), "一次可选 1 至 50 道题。");
    require(title == null || (hasText(title) && title.length <= 100), "练习名称无效。");
    const {latest, versions} = indexQuestions(state.questions);
    const {seen, review} = history(state.sessions);
    const bank = new Map([...latest].filter(([, q]) => seed.topics.get(q.topic).course === course));
    let questions;
    if (paper) {
      require(course === "ics" && mode === "mixed", "当前课程或模式不能练习这份试卷。");
      questions = seed.paperIds.map(id => bank.get(id)).filter(Boolean);
      quantity = questions.length;
    } else if (ids != null) {
      require(Array.isArray(ids) && ids.every(id => bank.has(id)), "包含未知题目。");
      questions = [...new Set(ids)].map(id => bank.get(id));
    } else if (mode === "review") {
      questions = [...review.keys()].filter(id => bank.has(id)).map(id => bank.get(id));
    } else {
      questions = [...bank.values()].filter(q => ["topic", "kind", "origin"].every(field => !body[field] || q[field] === body[field])
        && (!body.chapter || seed.topics.get(q.topic).chapter === body.chapter)
        && (!body.family || q.family === body.family && !seen.has(q.id) && q.id !== body.exclude));
      questions.sort((a, b) => (seen.get(a.id) || "").localeCompare(seen.get(b.id) || "") || originOrder[a.origin] - originOrder[b.origin]);
      if (mode === "mixed") {
        const chapters = new Map();
        for (const q of questions) {
          const chapter = seed.topics.get(q.topic).chapter;
          if (!chapters.has(chapter)) chapters.set(chapter, []);
          chapters.get(chapter).push(q);
        }
        const groups = [...chapters.values()];
        questions = Array.from({length: Math.max(0, ...groups.map(group => group.length))}, (_, i) => groups.map(group => group[i]).filter(Boolean)).flat();
      }
    }
    require(questions.length, "当前没有符合条件的题目。");
    const created = stamp();
    const session = {id: crypto.randomUUID().replaceAll("-", ""), mode, course, title: title || modeTitles[mode],
      position: 0, created, updated: created, finished: false,
      items: questions.slice(0, quantity).map(({id, version}) => ({id, version, answer: null, flag: false, status: "open", changed: null}))};
    state.sessions.push(session);
    return viewSession(session, versions);
  }

  function findSession(state, id) {
    const session = state.sessions.find(entry => entry.id === id);
    require(session, "找不到这次练习。练习记录保存在原来使用的浏览器中。");
    return session;
  }

  function update(state, body) {
    const session = findSession(state, body.id);
    const {index = session.position, action} = body;
    require(inRange(index, 0, session.items.length - 1), "题号超出范围。");
    const {versions} = indexQuestions(state.questions);
    const item = session.items[index];
    const question = versions.get(key(item));
    const changed = stamp();
    const mixed = session.mode === "mixed";
    const open = item.status === "open" && !session.finished;
    switch (action) {
      case "navigate": session.position = index; break;
      case "finish":
        if (mixed && !session.finished) {
          for (const part of session.items) {
            part.status = part.answer !== null ? grade(versions.get(key(part)), part.answer) : part.paper ? "self" : "skipped";
            part.changed = changed;
          }
        }
        session.finished = true;
        break;
      case "flag":
        require(typeof body.value === "boolean", "标记状态无效。");
        item.flag = body.value;
        item.changed = changed;
        break;
      case "hint":
        require(open && !mixed, "这道题当前无法显示提示。");
        item.hinted = true;
        break;
      case "reveal":
        require(direct.has(question.kind) && ["open", "skipped"].includes(item.status) && (!mixed || session.finished), "这道题当前无法查看解析。");
        item.status = "self";
        item.changed = changed;
        break;
      case "rate":
        require((item.status === "self" || ratings.has(item.status)) && ratings.has(body.result), "这道题当前无法保存自评。");
        item.status = body.result;
        item.changed = changed;
        break;
      case "save":
      case "submit":
        require(open, "这道题已经结束。");
        require(action !== "submit" || !mixed, "请先结束整组练习。");
        item.answer = checkedAnswer(question, body.answer ?? null);
        item.paper = false;
        if (action === "submit") {
          require(item.answer !== null, "请先作答。");
          item.status = grade(question, item.answer);
          item.changed = changed;
        }
        break;
      default: throw new Error("未知的练习操作。");
    }
    session.updated = changed;
    return viewSession(session, versions);
  }

  function validateBank(bundle, seed) {
    require(bundle?.schema_version === 1 && Array.isArray(bundle.questions) && bundle.questions.length <= 5000, "需要 schema_version 为 1，且最多有 5,000 道题的题库。");
    const keys = new Set();
    const courses = new Map();
    for (const [i, q] of bundle.questions.entries()) {
      const label = `第 ${i + 1} 条题目`;
      require(isRecord(q) && token(q.id) && inRange(q.version, 1, 99999) && token(q.family), `${label}的题号、版本或题族无效。`);
      const course = seed.topics.get(q.topic)?.course;
      require(course && (!courses.has(q.id) || courses.get(q.id) === course) && !keys.has(key(q)), `${label}的知识点、课程或版本冲突。`);
      courses.set(q.id, course);
      keys.add(key(q));
      require([q.title, q.prompt, q.reference].every(hasText) && Array.isArray(q.steps) && q.steps.length && q.steps.every(hasText), `${label}缺少题干或解析。`);
      require(["formula", "hint", "code", "reference_code", "knowledge", "paper_number"].every(field => typeof (q[field] ?? "") === "string")
        && (!Object.hasOwn(q, "checks") || Array.isArray(q.checks) && q.checks.every(hasText)), `${label}的题干或解析格式错误。`);
      require(Object.hasOwn(originOrder, q.origin) && Array.isArray(q.refs) && q.refs.length && q.refs.every(ref => {
        if (!isRecord(ref) || !hasText(ref.label) || !Object.hasOwn(seed.materials, ref.source)) return false;
        const source = seed.materials[ref.source];
        return source.course === course && (source.pages ? inRange(ref.page, 1, source.pages) : hasText(ref.locator));
      }), `${label}的资料来源无效。`);
      if (q.origin === "exam") require(course === "ics" && hasText(q.paper_number) && inRange(q.paper_order, 1, 34), `${label}的原卷题号无效。`);
      if (choices.has(q.kind)) {
        require(Array.isArray(q.options) && inRange(q.options.length, 2, 10) && q.options.every(hasText), `${label}的选项无效。`);
        require(checkedAnswer(q, q.answer) !== null && (q.kind !== "multi" || new Set(q.answer).size === q.answer.length), `${label}的答案无效。`);
      } else if (q.kind === "number") require(fraction(q.answer), `${label}的数值答案无效。`);
      else if (["expression", "output"].includes(q.kind)) require(Array.isArray(q.answer) && q.answer.length && q.answer.every(hasText), `${label}的参考答案无效。`);
      else require(direct.has(q.kind), `${label}的题型无效。`);
    }
    return bundle.questions;
  }

  function canonical(value) {
    return JSON.stringify(value, (_, item) => isRecord(item) ? Object.fromEntries(Object.keys(item).sort().map(field => [field, item[field]])) : item);
  }

  function importBank(state, seed, bundle, commit) {
    const records = validateBank(bundle, seed);
    const {latest, versions} = indexQuestions(state.questions);
    const changes = [];
    const counts = {added: 0, updated: 0, unchanged: 0, historical: 0, conflicts: []};
    for (const q of [...records].sort((a, b) => a.id.localeCompare(b.id) || a.version - b.version)) {
      const newest = latest.get(q.id);
      const same = versions.get(key(q));
      if (newest && seed.topics.get(newest.topic).course !== seed.topics.get(q.topic).course) counts.conflicts.push(`${q.id}（课程不一致）`);
      else if (same) {
        if (canonical(q) === canonical(same)) counts.unchanged++;
        else counts.conflicts.push(`${q.id} v${q.version}`);
      } else {
        if (!newest) counts.added++;
        else if (q.version > newest.version) counts.updated++;
        else counts.historical++;
        if (!newest || q.version > newest.version) latest.set(q.id, q);
        changes.push(q);
      }
    }
    if (commit) {
      require(!counts.conflicts.length, `同版本内容冲突：${counts.conflicts.join("、")}`);
      state.questions.push(...changes);
    }
    return counts;
  }

  function restore(state, seed, backup) {
    require(backup?.format === "study-lab-backup", "请选择 Study Lab 导出的备份。");
    require(Array.isArray(backup.questions) && Array.isArray(backup.sessions), "备份内容不完整。");
    const {questions, sessions} = icsState(backup, seed);
    const {versions} = indexQuestions(validateBank({schema_version: backup.schema_version, questions}, seed));
    require(versions.size, "备份内没有 ICS 题库。");
    const ids = new Set();
    const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));
    for (const session of sessions) {
      require(isRecord(session) && token(session.id) && !ids.has(session.id) && hasText(session.title)
        && validDate(session.created) && validDate(session.updated), "备份内的练习编号、标题或时间无效。");
      ids.add(session.id);
      const {course} = session;
      require(Object.hasOwn(seed.courses, course) && Object.hasOwn(modeTitles, session.mode) && typeof session.finished === "boolean"
        && Array.isArray(session.items) && inRange(session.items.length, 1, 50) && inRange(session.position, 0, session.items.length - 1), "备份内的练习状态或题目位置无效。");
      for (const item of session.items) {
        const q = isRecord(item) && versions.get(key(item));
        require(q && seed.topics.get(q.topic).course === course, "备份内缺少练习引用的题目版本，或题目课程不一致。");
        require((done.has(item.status) || ["open", "skipped"].includes(item.status)) && typeof item.flag === "boolean"
          && (item.changed === null || validDate(item.changed)), "备份内的作答状态无效。");
        checkedAnswer(q, item.answer);
      }
    }
    for (const q of seed.questions) if (!versions.has(key(q))) versions.set(key(q), q);
    state.questions = [...versions.values()];
    state.sessions = sessions;
    return {questions: state.questions.length, sessions: state.sessions.length};
  }

  function request(path, payload) {
    const url = new URL(path, location.origin);
    switch (url.pathname) {
      case "/api/dashboard": return transaction(false, dashboard);
      case "/api/start": return transaction(true, (state, seed) => start(state, seed, payload));
      case "/api/session": return transaction(false, state => viewSession(findSession(state, url.searchParams.get("id")), indexQuestions(state.questions).versions));
      case "/api/update": return transaction(true, state => update(state, payload));
      case "/api/import-preview": return transaction(false, (state, seed) => importBank(state, seed, payload, false));
      case "/api/import": return transaction(true, (state, seed) => importBank(state, seed, payload, true));
      case "/api/backup": return transaction(false, state => ({format: "study-lab-backup", schema_version: 1, ...state}));
      case "/api/restore": return transaction(true, (state, seed) => restore(state, seed, payload));
      default: throw new Error("未知的练习操作。");
    }
  }

  return {request};
})();
