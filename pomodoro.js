"use strict";

const pomodoro = (() => {
  const key = "study-lab:pomodoro";
  const modes = {
    focus: {seconds: 25 * 60, label: "专注", next: "break"},
    break: {seconds: 5 * 60, label: "休息", next: "focus"},
  };

  function fresh(phase) {
    return {phase, remaining: modes[phase].seconds, endAt: null};
  }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved && Object.hasOwn(modes, saved.phase) && Number.isFinite(saved.remaining) &&
          saved.remaining >= 0 && saved.remaining <= modes[saved.phase].seconds &&
          (saved.endAt === null || Number.isFinite(saved.endAt))) return saved;
    } catch { /* The timer can still be used in this tab. */ }
    return fresh("focus");
  }

  let state = load();

  function write(next) {
    state = next;
    try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* Keep the timer in this tab. */ }
  }

  function secondsLeft() {
    if (state.endAt === null) return state.remaining;
    return Math.max(0, Math.ceil((state.endAt - Date.now()) / 1000));
  }

  function clockText(seconds) {
    return [Math.floor(seconds / 60), seconds % 60].map(unit => String(unit).padStart(2, "0")).join(":");
  }

  function markup() {
    return `<section class="panel timer-card" aria-labelledby="timer-heading" id="pomodoro">
      <div class="timer-head"><h2 id="timer-heading">番茄钟</h2><span id="timer-phase"></span></div>
      <div id="timer-clock" role="timer" aria-live="off"></div>
      <div class="timer-track">
        <progress id="timer-progress" aria-label="本轮计时进度"></progress>
        <span class="timer-fill" aria-hidden="true"></span>
      </div>
      <div class="timer-controls">
        <button class="btn primary" type="button" data-timer-action="toggle"></button>
        <button class="btn quiet" type="button" data-timer-action="reset">重置</button>
      </div>
      <button class="btn quiet timer-switch" type="button" data-timer-action="switch"></button>
      <p id="timer-status" role="status"></p>
    </section>`;
  }

  function text(root, selector, value) {
    const node = root.querySelector(selector);
    if (node.textContent !== value) node.textContent = value;
  }

  function paint() {
    const seconds = secondsLeft();
    if (state.endAt !== null && seconds === 0) write({...state, remaining: 0, endAt: null});
    const root = document.querySelector("#pomodoro");
    if (!root) return;
    const mode = modes[state.phase];
    const running = state.endAt !== null;
    const timerState = running ? "running" : seconds === 0 ? "done" : "stopped";
    if (root.dataset.phase !== state.phase) root.dataset.phase = state.phase;
    if (root.dataset.timerState !== timerState) root.dataset.timerState = timerState;
    text(root, "#timer-phase", mode.label);
    text(root, "#timer-clock", clockText(seconds));
    text(root, '[data-timer-action="toggle"]',
      running ? "暂停" : seconds === 0 ? "重开一轮" : seconds < mode.seconds ? "继续" : "开始" + mode.label);
    const next = modes[mode.next];
    text(root, '[data-timer-action="switch"]', `切换到${next.label}（${next.seconds / 60} 分钟）`);
    text(root, "#timer-status", seconds === 0 ? `${mode.label}时间到，可以切换到${next.label}。` : "");
    const progress = root.querySelector("#timer-progress");
    const elapsed = mode.seconds - seconds;
    if (progress.max !== mode.seconds || progress.value !== elapsed) {
      progress.max = mode.seconds;
      progress.value = elapsed;
      progress.parentElement.style.setProperty("--elapsed", elapsed / mode.seconds);
    }
    root.querySelector('[data-timer-action="reset"]').disabled = !running && seconds === mode.seconds;
  }

  document.addEventListener("click", event => {
    const control = event.target.closest("[data-timer-action]");
    if (!control) return;
    const mode = modes[state.phase];
    switch (control.dataset.timerAction) {
      case "toggle": {
        const remaining = secondsLeft() || mode.seconds;
        write({phase: state.phase, remaining, endAt: state.endAt === null ? Date.now() + remaining * 1000 : null});
        break;
      }
      case "reset":
        write(fresh(state.phase));
        break;
      case "switch":
        write(fresh(mode.next));
        break;
    }
    paint();
  });

  window.addEventListener("storage", event => {
    if (event.key !== key) return;
    state = load();
    paint();
  });
  document.addEventListener("visibilitychange", paint);
  setInterval(paint, 250);
  return {markup, paint};
})();
