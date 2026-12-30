import { formatClock } from "../../core/metrics.js";
import { showToast } from "../../ui/toast.js";
import { bindLongPress } from "../../ui/gestures.js";
import { iconHtml } from "../../ui/icons.js";
import { triggerHaptic } from "../../ui/animations.js";

export function createWorkoutTimers({ state, saveTodayDraft }) {
  const workoutSession = {
    status: "idle",
    accumulatedSec: 0,
    startedAtMs: null,
    intervalId: null
  };

  const restTimer = {
    active: false,
    totalSec: 90,
    remainingSec: 0,
    endAtMs: null,
    intervalId: null
  };

  let showSessionReset = false;
  let resetRevealTimer = null;
  let lastRenderedSessionStatus = null;
  let restDoneFlashTimer = null;
  let restHideTimer = null;

  function getWorkoutElapsedSec() {
    if (workoutSession.status === "running" && workoutSession.startedAtMs) {
      return workoutSession.accumulatedSec + Math.floor((Date.now() - workoutSession.startedAtMs) / 1000);
    }
    return workoutSession.accumulatedSec;
  }

  function renderWorkoutSessionUI() {
    const statusChanged = lastRenderedSessionStatus !== workoutSession.status;
    lastRenderedSessionStatus = workoutSession.status;
    const elapsed = getWorkoutElapsedSec();
    const clockStr = formatClock(elapsed);
    const bar = document.getElementById("workout-session-bar");
    const icon = document.getElementById("session-status-icon");
    const display = document.getElementById("session-timer-display");
    const startBtn = document.getElementById("session-start-btn");
    const pauseBtn = document.getElementById("session-pause-btn");
    const resetBtn = document.getElementById("session-reset-btn");
    const routineCollapse = document.getElementById("today-routine-collapse");

    if (display) display.textContent = clockStr;
    if (routineCollapse) {
      const collapsed = workoutSession.status !== "idle";
      routineCollapse.classList.toggle("is-collapsed", collapsed);
      routineCollapse.setAttribute("aria-hidden", collapsed ? "true" : "false");
      routineCollapse.inert = collapsed;
    }

    if (workoutSession.status === "idle") {
      showSessionReset = false;
      if (resetRevealTimer) { clearTimeout(resetRevealTimer); resetRevealTimer = null; }
      if (bar) bar.className = "gb-hero-card px-4 py-3 space-y-2.5";
      if (icon) icon.className = "w-2.5 h-2.5 rounded-full bg-muted shrink-0";
      startBtn?.classList.remove("hidden");
      pauseBtn?.classList.add("hidden");
      resetBtn?.classList.add("hidden");
    } else if (workoutSession.status === "running") {
      if (bar) bar.className = "gb-hero-card px-4 py-3 space-y-2.5 ring-1 ring-done/40";
      if (icon) icon.className = "w-2.5 h-2.5 rounded-full bg-done shadow-[0_0_8px_var(--gb-done)] shrink-0";
      startBtn?.classList.add("hidden");
      if (pauseBtn) {
        pauseBtn.classList.remove("hidden");
        if (statusChanged) {
          pauseBtn.className = "ripple-host flex-1 h-11 px-4 rounded-full bg-elevated text-ink flex items-center justify-center whitespace-nowrap";
          pauseBtn.setAttribute("aria-label", "暫停訓練");
          pauseBtn.setAttribute("title", "暫停訓練");
          const pIco = document.getElementById("session-pause-icon");
          if (pIco) pIco.outerHTML = iconHtml("pause", "w-5 h-5").replace("<svg", '<svg id="session-pause-icon"');
        }
      }
      if (resetBtn) resetBtn.classList.toggle("hidden", !showSessionReset);
    } else {
      if (bar) bar.className = "gb-hero-card px-4 py-3 space-y-2.5 ring-1 ring-warn/40";
      if (icon) icon.className = "w-2.5 h-2.5 rounded-full bg-warn shrink-0";
      startBtn?.classList.add("hidden");
      if (pauseBtn) {
        pauseBtn.classList.remove("hidden");
        if (statusChanged) {
          pauseBtn.className = "ripple-host flex-1 h-11 px-4 rounded-full bg-accent text-accent-ink flex items-center justify-center whitespace-nowrap";
          pauseBtn.setAttribute("aria-label", "繼續訓練");
          pauseBtn.setAttribute("title", "繼續訓練");
          const pIco = document.getElementById("session-pause-icon");
          if (pIco) pIco.outerHTML = iconHtml("play", "w-5 h-5").replace("<svg", '<svg id="session-pause-icon"');
        }
      }
      if (resetBtn) resetBtn.classList.toggle("hidden", !showSessionReset);
    }
  }

  function startWorkoutSession(silent = false) {
    if (workoutSession.status === "running") return;
    workoutSession.status = "running";
    workoutSession.startedAtMs = Date.now();
    if (workoutSession.intervalId) clearInterval(workoutSession.intervalId);
    workoutSession.intervalId = setInterval(renderWorkoutSessionUI, 500);
    renderWorkoutSessionUI();
    saveTodayDraft();
  }

  function togglePauseWorkoutSession() {
    if (workoutSession.status === "running") {
      workoutSession.accumulatedSec = getWorkoutElapsedSec();
      workoutSession.startedAtMs = null;
      workoutSession.status = "paused";
      if (workoutSession.intervalId) { clearInterval(workoutSession.intervalId); workoutSession.intervalId = null; }
      renderWorkoutSessionUI();
      saveTodayDraft();
    } else if (workoutSession.status === "paused") {
      startWorkoutSession(true);
    }
  }

  function resetWorkoutSession() {
    if (workoutSession.intervalId) { clearInterval(workoutSession.intervalId); workoutSession.intervalId = null; }
    workoutSession.status = "idle";
    workoutSession.accumulatedSec = 0;
    workoutSession.startedAtMs = null;
    renderWorkoutSessionUI();
  }

  function playRestDoneChime() {
    if (state.prefs.restSound === "off") return;
    try { if (navigator.vibrate) navigator.vibrate([180, 90, 180]); } catch (_) {}
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const aCtx = new AudioCtx();
      const now = aCtx.currentTime;
      [880, 1174.66].forEach((freq, i) => {
        const osc = aCtx.createOscillator();
        const gain = aCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.16);
        gain.gain.setValueAtTime(0.001, now + i * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.24);
        osc.connect(gain);
        gain.connect(aCtx.destination);
        osc.start(now + i * 0.16);
        osc.stop(now + i * 0.16 + 0.26);
      });
    } catch (_) {}
  }

  function triggerRestDoneFlash() {
    const ov = document.getElementById("rest-done-overlay");
    if (!ov) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      showToast("休息結束，開始下一組！");
      return;
    }
    ov.classList.remove("hidden", "rest-done-overlay-anim");
    ov.classList.add("flex");
    void ov.offsetWidth;
    ov.classList.add("rest-done-overlay-anim");
    if (restDoneFlashTimer) clearTimeout(restDoneFlashTimer);
    restDoneFlashTimer = setTimeout(() => {
      ov.classList.add("hidden");
      ov.classList.remove("flex", "rest-done-overlay-anim");
    }, 1150);
  }

  document.getElementById("rest-done-overlay")?.addEventListener("click", () => {
    const ov = document.getElementById("rest-done-overlay");
    if (restDoneFlashTimer) clearTimeout(restDoneFlashTimer);
    if (ov) {
      ov.classList.add("hidden");
      ov.classList.remove("flex", "rest-done-overlay-anim");
    }
  });

  function hideRestBarSmoothly() {
    const bar = document.getElementById("rest-timer-bar");
    const scroller = document.getElementById("app-scroll");
    scroller?.classList.remove("rest-bar-active");
    if (!bar || bar.classList.contains("hidden")) return;
    const reduceMotion =
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      bar.classList.add("hidden");
      bar.classList.remove("rest-bar-enter", "rest-bar-exit");
      return;
    }
    if (bar.classList.contains("rest-bar-exit")) return;
    bar.classList.remove("rest-bar-enter");
    bar.classList.add("rest-bar-exit");
    if (restHideTimer) clearTimeout(restHideTimer);
    restHideTimer = setTimeout(() => {
      restHideTimer = null;
      bar.classList.add("hidden");
      bar.classList.remove("rest-bar-exit");
    }, 160);
  }

  function renderRestTimerUI() {
    const bar = document.getElementById("rest-timer-bar");
    const disp = document.getElementById("rest-timer-display");
    const prog = document.getElementById("rest-timer-progress");
    const scroller = document.getElementById("app-scroll");
    if (!bar || !disp || !prog) return;
    if (!restTimer.active) {
      hideRestBarSmoothly();
      return;
    }
    if (restHideTimer) {
      clearTimeout(restHideTimer);
      restHideTimer = null;
    }
    bar.classList.remove("hidden", "rest-bar-exit");
    if (!bar.classList.contains("rest-bar-enter")) {
      bar.classList.add("rest-bar-enter");
    }
    scroller?.classList.add("rest-bar-active");
    const rem = Math.max(0, Math.ceil((restTimer.endAtMs - Date.now()) / 1000));
    restTimer.remainingSec = rem;
    disp.textContent = formatClock(rem);
    const pct = restTimer.totalSec > 0 ? Math.max(0, Math.min(100, (rem / restTimer.totalSec) * 100)) : 0;
    prog.style.width = `${pct}%`;
    if (rem <= 0) {
      if (restTimer.intervalId) { clearInterval(restTimer.intervalId); restTimer.intervalId = null; }
      playRestDoneChime();
      if (document.hidden) showLocalRestDoneNotification();
      stopRestTimer(true);
      triggerRestDoneFlash();
    }
  }

  function ensureRestNotifyPermission() {
    if (state.prefs.restNotify === "off") return;
    if (typeof Notification === "undefined" || Notification.permission !== "default") return;
    try {
      Notification.requestPermission().catch(() => {});
    } catch (_) {}
  }

  function postRestSwMessage(payload) {
    if (!("serviceWorker" in navigator)) return;
    const ctrl = navigator.serviceWorker.controller;
    if (ctrl) {
      ctrl.postMessage(payload);
      return;
    }
    navigator.serviceWorker.ready
      .then((reg) => {
        if (reg && reg.active) reg.active.postMessage(payload);
      })
      .catch(() => {});
  }

  function scheduleSwRestNotification(endAtMs) {
    if (state.prefs.restNotify === "off") return;
    if (typeof Notification !== "undefined" && Notification.permission !== "granted") return;
    postRestSwMessage({
      type: "SCHEDULE_REST_NOTIFY",
      endAtMs,
      title: "休息結束！",
      body: "準備開始下一組訓練",
      icon: "./icons/icon-192-lift-v2.png"
    });
  }

  function cancelSwRestNotification() {
    postRestSwMessage({ type: "CANCEL_REST_NOTIFY" });
  }

  function showLocalRestDoneNotification() {
    if (state.prefs.restNotify === "off") return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const opts = {
      body: "準備開始下一組訓練",
      icon: "./icons/icon-192-lift-v2.png",
      tag: "gymbro-rest-done",
      renotify: true
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => reg?.showNotification?.("休息結束！", opts))
        .catch(() => {});
    }
  }

  function startRestTimer(seconds) {
    const sec = Math.max(5, parseInt(seconds, 10) || 90);
    restTimer.active = true;
    restTimer.totalSec = sec;
    restTimer.remainingSec = sec;
    restTimer.endAtMs = Date.now() + sec * 1000;
    if (restTimer.intervalId) clearInterval(restTimer.intervalId);
    restTimer.intervalId = setInterval(renderRestTimerUI, 250);
    renderRestTimerUI();
    saveTodayDraft();
    ensureRestNotifyPermission();
    scheduleSwRestNotification(restTimer.endAtMs);
  }

  function adjustRestTimer(deltaSec) {
    if (!restTimer.active) return;
    const curRem = Math.max(0, Math.ceil((restTimer.endAtMs - Date.now()) / 1000));
    const nextRem = Math.max(5, curRem + deltaSec);
    restTimer.totalSec = Math.max(restTimer.totalSec, nextRem);
    restTimer.endAtMs = Date.now() + nextRem * 1000;
    renderRestTimerUI();
    scheduleSwRestNotification(restTimer.endAtMs);
  }

  function stopRestTimer(silent = false) {
    if (restTimer.intervalId) { clearInterval(restTimer.intervalId); restTimer.intervalId = null; }
    restTimer.active = false;
    restTimer.remainingSec = 0;
    restTimer.endAtMs = null;
    if (!silent) cancelSwRestNotification();
    hideRestBarSmoothly();
    saveTodayDraft();
  }

  function revealSessionReset() {
    if (workoutSession.status === "idle") return;
    showSessionReset = true;
    triggerHaptic(18);
    renderWorkoutSessionUI();
    const resetBtn = document.getElementById("session-reset-btn");
    if (resetBtn) {
      resetBtn.classList.remove("reset-reveal-anim");
      void resetBtn.offsetWidth;
      resetBtn.classList.add("reset-reveal-anim");
    }
    if (resetRevealTimer) clearTimeout(resetRevealTimer);
    resetRevealTimer = setTimeout(() => {
      showSessionReset = false;
      renderWorkoutSessionUI();
    }, 6000);
  }

  function restoreTimersFromDraft(draft) {
    let hadActiveProgress = false;
    if (draft?.session && (draft.session.status === "running" || draft.session.status === "paused")) {
      workoutSession.status = draft.session.status;
      workoutSession.accumulatedSec = draft.session.accumulatedSec || 0;
      workoutSession.startedAtMs = draft.session.startedAtMs || null;
      if (workoutSession.status === "running") {
        if (workoutSession.intervalId) clearInterval(workoutSession.intervalId);
        workoutSession.intervalId = setInterval(renderWorkoutSessionUI, 500);
      }
      hadActiveProgress = true;
    }
    if (draft?.rest && draft.rest.active && draft.rest.endAtMs && draft.rest.endAtMs > Date.now()) {
      restTimer.active = true;
      restTimer.totalSec = draft.rest.totalSec || 90;
      restTimer.endAtMs = draft.rest.endAtMs;
      if (restTimer.intervalId) clearInterval(restTimer.intervalId);
      restTimer.intervalId = setInterval(renderRestTimerUI, 250);
      hadActiveProgress = true;
    }
    return hadActiveProgress;
  }

  document.getElementById("session-start-btn")?.addEventListener("click", () => startWorkoutSession(false));
  const sessionPauseBtnEl = document.getElementById("session-pause-btn");
  if (sessionPauseBtnEl) {
    let pauseHoldTimer = null;
    let pauseHoldTriggered = false;
    const clearPauseHold = () => {
      if (pauseHoldTimer) { clearTimeout(pauseHoldTimer); pauseHoldTimer = null; }
    };
    sessionPauseBtnEl.addEventListener("contextmenu", (e) => e.preventDefault());
    sessionPauseBtnEl.addEventListener("pointerdown", () => {
      pauseHoldTriggered = false;
      clearPauseHold();
      const holdMs = parseInt(state.prefs.holdMs, 10) || 400;
      pauseHoldTimer = setTimeout(() => {
        pauseHoldTriggered = true;
        revealSessionReset();
      }, holdMs);
    });
    sessionPauseBtnEl.addEventListener("pointerup", clearPauseHold);
    sessionPauseBtnEl.addEventListener("pointercancel", clearPauseHold);
    sessionPauseBtnEl.addEventListener("pointerleave", clearPauseHold);
    sessionPauseBtnEl.addEventListener("click", () => {
      if (pauseHoldTriggered) {
        pauseHoldTriggered = false;
        return;
      }
      togglePauseWorkoutSession();
    });
  }

  const sessionTimerTriggerEl = document.getElementById("session-timer-trigger");
  if (sessionTimerTriggerEl) {
    bindLongPress(sessionTimerTriggerEl, revealSessionReset, () => state.prefs.holdMs);
    sessionTimerTriggerEl.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      revealSessionReset();
    });
  }

  document.getElementById("session-reset-btn")?.addEventListener("click", () => {
    showSessionReset = false;
    if (resetRevealTimer) { clearTimeout(resetRevealTimer); resetRevealTimer = null; }
    resetWorkoutSession();
    saveTodayDraft();
  });
  document.getElementById("session-rest-btn")?.addEventListener("click", () => startRestTimer(parseInt(state.prefs.restSec, 10) || 90));
  document.getElementById("rest-minus-btn")?.addEventListener("click", () => adjustRestTimer(-15));
  document.getElementById("rest-plus-btn")?.addEventListener("click", () => adjustRestTimer(15));
  document.getElementById("rest-skip-btn")?.addEventListener("click", () => stopRestTimer(false));
  document.querySelectorAll(".rest-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => startRestTimer(parseInt(btn.dataset.restPreset, 10) || 90));
  });

  return {
    workoutSession,
    restTimer,
    getWorkoutElapsedSec,
    renderWorkoutSessionUI,
    startWorkoutSession,
    resetWorkoutSession,
    renderRestTimerUI,
    startRestTimer,
    stopRestTimer,
    restoreTimersFromDraft,
    isRestActive: () => restTimer.active
  };
}
