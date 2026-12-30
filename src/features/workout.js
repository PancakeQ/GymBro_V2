import { formatEquipmentLabel } from "../data/exercises.js";
import { STORAGE_KEYS, safeLoadStorage, safeSaveStorage } from "../core/storage.js";
import {
  calcCompletedItemVolume,
  escapeHtml,
  extractRoutineDesc,
  getExercisePR,
  getTodayISO
} from "../core/metrics.js";
import { showToast } from "../ui/toast.js";
import { openConfirmDeleteModal, registerModalClose } from "../ui/modal.js";
import { getPartIconName, iconHtml } from "../ui/icons.js";
import { animateNumber, triggerHaptic } from "../ui/animations.js";
import {
  WEIGHT_TIER_META,
  getRepsWheelOptions,
  getWeightStepForItem,
  getWeightTierForItem,
  getWeightWheelOptions,
  initWheelDrums,
  renderWheelPicker,
  snapWeightToTier,
  flushActiveWheels
} from "../ui/wheel.js";
import {
  buildTodayItemsFromRoutine,
  detectNextDay,
  ensureSetRows,
  findLatestLoggedExercise,
  getAllExercises,
  getExerciseById,
  getLastSessionTotalVolume,
  getLatestReferenceData,
  getRoutineByKey,
  getVisibleRoutines,
  getWeeklyCountsMap,
  hasAnyActiveDraftProgress,
  hasDoneSetsInItems
} from "./workout/helpers.js";
import { createWorkoutTimers } from "./workout/timers.js";
import { createWorkoutSaveFlow } from "./workout/saveFlow.js";
import { createExerciseModal } from "./workout/exerciseModal.js";
import { createRoutineModals } from "./workout/routineModals.js";

export function initWorkoutModule(ctx) {
  const { state, onWorkoutSaved, onDataChanged } = ctx;

  let todayDay = "ppl_push";
  let todayPlanItems = [];
  let expandedTodayIdx = null;
  let justExpandedIdx = null;
  let justAddedSetKey = null;
  let justCheckedSetKey = null;
  let draftItemsByDay = {};
  let manualDateOverride = false;
  let activeExerciseSheetIdx = null;

  function currentDateISO() {
    return document.getElementById("today-date")?.value || getTodayISO();
  }

  function syncCurrentRoutineFromToday() {
    const routine = state.routines.find((c) => c.key === todayDay);
    if (!routine) return;
    routine.ids = todayPlanItems.map((it) => it.libId || "custom");
    routine.cards = todayPlanItems.map((it) => {
      const rows = ensureSetRows(it);
      return {
        libId: it.libId || "custom",
        name: it.name,
        cat: it.cat || "其他",
        equip: it.equip || "槓鈴",
        customEquip: it.customEquip || "",
        weight: rows[0]?.weight ?? it.weight ?? 20,
        unit: it.unit || "kg",
        weightTier: it.weightTier || "",
        reps: rows.map((r) => r.reps).join(","),
        sets: rows.length,
        cue: it.cue || "保持動作控制與呼吸節奏"
      };
    });
    safeSaveStorage(STORAGE_KEYS.routines, state.routines);
    onDataChanged?.();
  }

  function saveTodayDraft() {
    try {
      if (!Array.isArray(todayPlanItems)) return;
      if (todayDay) draftItemsByDay[todayDay] = todayPlanItems;
      const draft = {
        date: currentDateISO(),
        manualDate: manualDateOverride,
        dayKey: todayDay,
        items: todayPlanItems,
        draftItemsByDay,
        expandedTodayIdx,
        session: {
          status: timers.workoutSession.status,
          accumulatedSec: timers.workoutSession.accumulatedSec,
          startedAtMs: timers.workoutSession.startedAtMs
        },
        rest: {
          active: timers.restTimer.active,
          totalSec: timers.restTimer.totalSec,
          endAtMs: timers.restTimer.endAtMs
        },
        savedAt: Date.now()
      };
      safeSaveStorage(STORAGE_KEYS.todayDraft, draft);
    } catch (_) {}
  }

  function clearTodayDraft() {
    try { localStorage.removeItem(STORAGE_KEYS.todayDraft); } catch (_) {}
  }

  const timers = createWorkoutTimers({ state, saveTodayDraft });

  createWorkoutSaveFlow({
    state,
    getTodayDay: () => todayDay,
    getTodayPlanItems: () => todayPlanItems,
    getWorkoutElapsedSec: timers.getWorkoutElapsedSec,
    resetWorkoutSession: timers.resetWorkoutSession,
    stopRestTimer: timers.stopRestTimer,
    syncCurrentRoutineFromToday,
    onWorkoutSaved,
    onDataChanged,
    onAfterSave: (savedDayKey) => {
      delete draftItemsByDay[savedDayKey];
      const hasRemainingDrafts = Object.values(draftItemsByDay).some((list) => hasDoneSetsInItems(list));
      manualDateOverride = false;
      const todayDateEl = document.getElementById("today-date");
      if (todayDateEl) todayDateEl.value = getTodayISO();

      todayDay = detectNextDay(state, currentDateISO());
      if (hasRemainingDrafts && Array.isArray(draftItemsByDay[todayDay]) && draftItemsByDay[todayDay].length) {
        todayPlanItems = draftItemsByDay[todayDay];
      } else {
        if (!hasRemainingDrafts) {
          draftItemsByDay = {};
          clearTodayDraft();
        }
        todayPlanItems = buildTodayItemsFromRoutine(state, todayDay);
      }
      expandedTodayIdx = null;
      renderTodayPage();
    }
  });

  const exerciseModal = createExerciseModal({
    state,
    getAllExercises: () => getAllExercises(state),
    getExerciseById: (id) => getExerciseById(state, id),
    findLatestLoggedExercise: (target) => findLatestLoggedExercise(state, target),
    getTodayPlanItems: () => todayPlanItems,
    onPickExercise: ({ mode, realIdx, newItem }) => {
      if (mode === "swap" && realIdx >= 0) {
        todayPlanItems.splice(realIdx, 1, newItem);
        expandedTodayIdx = realIdx;
        justExpandedIdx = realIdx;
      } else {
        todayPlanItems.push(newItem);
      }
      draftItemsByDay[todayDay] = todayPlanItems;
      syncCurrentRoutineFromToday();
      renderTodayPage();
    }
  });

  const routineModals = createRoutineModals({
    state,
    getTodayDay: () => todayDay,
    getDraftItemsByDay: () => draftItemsByDay,
    syncCurrentRoutineFromToday,
    onRoutineAdded: (newKey) => {
      todayDay = newKey;
      todayPlanItems = buildTodayItemsFromRoutine(state, todayDay);
      expandedTodayIdx = null;
      renderTodayPage();
      onDataChanged?.();
    },
    onRoutineUpdated: () => renderTodayPage(),
    onRoutineDeleted: (targetKey, removedName) => {
      if (todayDay === targetKey) {
        todayDay = state.routines[0].key;
        todayPlanItems =
          Array.isArray(draftItemsByDay[todayDay]) && draftItemsByDay[todayDay].length
            ? draftItemsByDay[todayDay]
            : buildTodayItemsFromRoutine(state, todayDay);
        expandedTodayIdx = null;
      }
      renderTodayPage();
      onDataChanged?.();
      showToast(`已刪除「${removedName}」課表`);
    }
  });

  function updateTodayVolumeDisplays() {
    let totalKg = 0;
    todayPlanItems.forEach((it, idx) => {
      const v = calcCompletedItemVolume(it);
      totalKg += v.kgVol;
      const el = document.getElementById(`today-card-vol-${idx}`);
      if (el) {
        if (v.kgVol > 0) {
          el.textContent =
            v.unit === "lbs"
              ? `${v.rawVol.toLocaleString()} lbs (約 ${v.kgVol.toLocaleString()} kg · ${v.doneCount}組)`
              : `${v.kgVol.toLocaleString()} kg (${v.doneCount}組 · ${v.totalReps}下)`;
        } else {
          el.textContent = "0 kg";
        }
      }
    });

    const totalEl = document.getElementById("today-total-volume");
    if (totalEl) {
      animateNumber(totalEl, totalKg, {
        format: (v) => `${Math.round(v).toLocaleString()} kg`
      });
    }

    const refEl = document.getElementById("today-last-volume-ref");
    if (refEl) {
      const lastRef = getLastSessionTotalVolume(state, todayDay);
      if (lastRef) {
        const diff = totalKg - lastRef.totalKg;
        const diffCls = diff >= 0 ? "text-done" : "text-warn";
        const diffText = `${diff >= 0 ? "+" : ""}${diff.toLocaleString()} kg`;
        refEl.innerHTML = `上次 ${lastRef.totalKg.toLocaleString()} kg <span class="${diffCls} font-semibold">(${diffText})</span>`;
      } else {
        refEl.textContent = "上次：尚無紀錄";
      }
    }
  }

  function renderTodayPage() {
    const visibleRoutines = getVisibleRoutines(state);
    if (!visibleRoutines.some((c) => c.key === todayDay) && visibleRoutines.length) {
      todayDay = visibleRoutines[0].key;
      todayPlanItems = buildTodayItemsFromRoutine(state, todayDay);
    }

    const { counts, total } = getWeeklyCountsMap(state, currentDateISO());
    const routine = getRoutineByKey(state, todayDay);

    const totalBadgeEl = document.getElementById("today-week-total-badge");
    if (totalBadgeEl) totalBadgeEl.textContent = `本週 ${total} 次`;

    const pillsEl = document.getElementById("today-week-pills");
    if (pillsEl) {
      pillsEl.innerHTML =
        state.routines
          .map((c) => {
            const cnt = counts[c.key] || 0;
            const isCurrent = todayDay === c.key;
            const cls = isCurrent
              ? "bg-accent text-accent-ink shadow-card"
              : "bg-elevated text-ink hover:opacity-90";
            const badgeCls = isCurrent
              ? "bg-black/15 text-accent-ink"
              : cnt > 0
              ? "gb-pill-done"
              : "bg-surface text-muted";
            return `
              <button type="button" data-today-day="${escapeHtml(c.key)}" class="today-pill-btn ripple-host longpress-card shrink-0 whitespace-nowrap ${cls} rounded-full min-h-[40px] px-3.5 py-2 text-sm font-bold flex items-center">
                <span>${escapeHtml(c.short)}</span>
                <span class="ml-1.5 px-1.5 py-0.5 rounded-full text-xs tabular-nums ${badgeCls}">${cnt}</span>
              </button>
            `;
          })
          .join("") +
        `
        <button id="today-add-combo-btn" type="button" class="ripple-host shrink-0 whitespace-nowrap gb-pill-accent rounded-full w-10 h-10 text-sm font-bold flex items-center justify-center" title="新增訓練課表" aria-label="新增訓練課表">
          ${iconHtml("plus", "w-4 h-4")}
        </button>
      `;

      pillsEl.querySelectorAll(".today-pill-btn").forEach((btn) => {
        let holdTriggered = false;
        let holdTimer = null;
        let sx = 0;
        let sy = 0;
        const holdMsPill = parseInt(state.prefs.holdMs, 10) || 400;
        const clearPillHold = () => {
          if (holdTimer) {
            clearTimeout(holdTimer);
            holdTimer = null;
          }
        };
        btn.addEventListener("contextmenu", (e) => e.preventDefault());
        btn.addEventListener("pointerdown", (e) => {
          holdTriggered = false;
          sx = e.clientX;
          sy = e.clientY;
          clearPillHold();
          holdTimer = setTimeout(() => {
            holdTriggered = true;
            routineModals.openComboEditModal(btn.dataset.todayDay);
          }, holdMsPill);
        });
        btn.addEventListener("pointermove", (e) => {
          if (holdTimer && (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10)) clearPillHold();
        });
        btn.addEventListener("pointerup", clearPillHold);
        btn.addEventListener("pointercancel", clearPillHold);

        btn.addEventListener("click", () => {
          if (holdTriggered) {
            holdTriggered = false;
            return;
          }
          const nextDay = btn.dataset.todayDay;
          if (!nextDay || nextDay === todayDay) return;
          draftItemsByDay[todayDay] = todayPlanItems;
          todayDay = nextDay;
          if (Array.isArray(draftItemsByDay[todayDay]) && draftItemsByDay[todayDay].length) {
            todayPlanItems = draftItemsByDay[todayDay];
          } else {
            todayPlanItems = buildTodayItemsFromRoutine(state, todayDay);
            draftItemsByDay[todayDay] = todayPlanItems;
          }
          expandedTodayIdx = null;
          justExpandedIdx = null;
          renderTodayPage();
        });
      });

      document.getElementById("today-add-combo-btn")?.addEventListener("click", routineModals.openAddComboModal);
    }

    const subEl = document.getElementById("today-plan-subtitle");
    if (subEl && routine) {
      const cDesc = extractRoutineDesc(routine.short, routine.title);
      subEl.innerHTML =
        `<span class="text-accent font-bold">${escapeHtml(routine.short || routine.title || "")}</span>` +
        (cDesc ? `<span class="text-muted font-normal text-xs ml-1.5">${escapeHtml(cDesc)}</span>` : "");
    }

    const listEl = document.getElementById("today-exercises-list");
    if (!listEl) return;

    if (!todayPlanItems.length) {
      listEl.innerHTML = `<div class="gb-card p-6 text-center text-xs text-muted">此課表尚無動作</div>`;
    } else {
      const repsWheelOpts = getRepsWheelOptions();
      listEl.innerHTML = todayPlanItems
        .map((item, idx) => {
          const rows = ensureSetRows(item);
          const isExpanded = expandedTodayIdx === idx;
          const eqLabel = formatEquipmentLabel(item.equip, item.customEquip);
          const doneSetsCount = rows.filter((r) => r.done).length;
          const allSetsDone = rows.length > 0 && doneSetsCount === rows.length;
          item.done = allSetsDone;

          const cardRing = allSetsDone
            ? "ring-1 ring-done/40"
            : isExpanded
            ? "ring-1 ring-accent/35"
            : "";

          if (!isExpanded) {
            return `
              <div data-card-idx="${idx}" data-collapsed="true" data-swipe-open="false" class="today-ex-card longpress-card relative rounded-[24px] overflow-hidden select-none shadow-card">
                <div class="swipe-delete-bg absolute inset-[1px] rounded-[24px] bg-danger opacity-0 flex items-center justify-start pl-3.5 transition-colors duration-150">
                  <button type="button" data-swipe-del-idx="${idx}" class="swipe-del-btn flex items-center gap-1.5 text-danger-ink font-semibold text-xs px-3 py-1.5 rounded-full bg-black/20">
                    ${iconHtml("trash", "w-4 h-4")}
                    <span class="swipe-del-label">刪除</span>
                  </button>
                </div>
                <div role="button" tabindex="0" aria-expanded="false" class="swipe-card-front relative z-10 gb-card ${cardRing} px-4 py-3.5 transition-transform duration-200 cursor-pointer touch-pan-y">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5 flex-1 min-w-0">
                      <span class="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 ${allSetsDone ? "gb-pill-done" : "gb-pill-accent"}">
                        ${iconHtml(getPartIconName(item.cat), "w-[22px] h-[22px]")}
                      </span>
                      <div class="flex flex-col items-start gap-0.5 min-w-0">
                        <span class="text-base sm:text-lg font-bold truncate max-w-full ${allSetsDone ? "text-done" : "text-ink"}">${escapeHtml(item.name)}</span>
                        <span class="text-muted text-xs max-w-[190px] truncate">${escapeHtml(item.cat)} · ${escapeHtml(eqLabel)}</span>
                      </div>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold tabular-nums ${allSetsDone ? "gb-pill-done" : "bg-elevated text-ink"}">
                        <span>${allSetsDone ? "已完成" : `${doneSetsCount}/${rows.length}`}</span>
                      </span>
                      <span class="w-8 h-8 rounded-full bg-elevated text-muted flex items-center justify-center">
                        ${iconHtml("chevron-down", "w-3.5 h-3.5")}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            `;
          }

          const refData = getLatestReferenceData(state, item);
          const prData = getExercisePR(item, state.workoutLogs);
          const rowsHtml = rows
            .map((row, sIdx) => {
              const isNewSet = justAddedSetKey === `${idx}-${sIdx}`;
              const rowLocked = !!row.done;
              const weightOpts = rowLocked
                ? [Math.round((parseFloat(row.weight) || 0) * 10) / 10]
                : getWeightWheelOptions(row.weight, item.unit, item, state.prefs.weightRanges);
              return `
                <div data-card-idx="${idx}" data-set-row-idx="${sIdx}" data-row-locked="${rowLocked ? "true" : "false"}" class="set-row-item longpress-card ${isNewSet ? "set-row-enter" : ""} grid grid-cols-12 items-center gap-1.5 px-2 py-2 rounded-2xl ${row.done ? "gb-pill-done" : "bg-elevated/75"}">
                  <div class="col-span-2 flex items-center justify-center">
                    <span class="w-7 h-7 rounded-full text-xs font-bold tabular-nums flex items-center justify-center ${row.done ? "bg-done text-done-ink" : "bg-surface text-muted"}">${sIdx + 1}</span>
                  </div>
                  <div class="col-span-4 flex items-center justify-center">
                    ${renderWheelPicker("weight", idx, sIdx, row.weight, weightOpts, item.unit, rowLocked)}
                  </div>
                  <div class="col-span-4 flex items-center justify-center">
                    ${renderWheelPicker("reps", idx, sIdx, row.reps, repsWheelOpts, "次", rowLocked)}
                  </div>
                  <div class="col-span-2 flex items-center justify-center">
                    <button type="button" data-idx="${idx}" data-set-idx="${sIdx}" aria-label="${row.done ? `第 ${sIdx + 1} 組已完成（長按解鎖）` : `完成第 ${sIdx + 1} 組`}" aria-pressed="${row.done ? "true" : "false"}" class="today-set-done-btn w-11 h-11 rounded-full flex items-center justify-center ${justCheckedSetKey === `${idx}-${sIdx}` ? "check-just-done" : ""} ${row.done ? "bg-done text-done-ink" : "bg-surface text-muted hover:text-ink"}">
                      ${iconHtml("check", "w-4 h-4")}
                    </button>
                  </div>
                </div>
              `;
            })
            .join("");

          const isJustExpanded = justExpandedIdx === idx;
          return `
            <div data-card-idx="${idx}" data-collapsed="false" class="today-ex-card ${isJustExpanded ? "card-expand-anim card-animating-guard" : ""} gb-card ${cardRing} p-3.5 sm:p-4 space-y-2.5 select-none overflow-visible">
              <div role="button" tabindex="0" aria-expanded="true" class="today-card-header space-y-1.5 cursor-pointer">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 flex-1 min-w-0">
                    <div class="text-base sm:text-lg font-bold leading-snug truncate ${allSetsDone ? "text-done" : "text-ink"}">${escapeHtml(item.name)}</div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button data-more-idx="${idx}" type="button" aria-label="更多動作選項" title="更多選項" class="today-more-btn w-9 h-9 rounded-full bg-elevated text-muted hover:text-ink flex items-center justify-center">
                      ${iconHtml("more", "w-4 h-4")}
                    </button>
                  </div>
                </div>

                <div class="flex items-center justify-between flex-wrap gap-2">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full border border-muted/35 text-muted text-[11px] font-medium leading-tight">${escapeHtml(item.cat)}</span>
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full border border-muted/35 text-muted text-[11px] font-medium leading-tight">${escapeHtml(eqLabel)}</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <button type="button" data-unit-idx="${idx}" class="today-unit-toggle-btn inline-flex items-center gap-1 min-h-[34px] px-2.5 py-0.5 rounded-full gb-pill-accent text-xs font-bold">
                      <span>${escapeHtml(item.unit || "kg")}</span>
                    </button>
                    <button type="button" data-tier-idx="${idx}" class="today-tier-toggle-btn inline-flex items-center gap-1 min-h-[34px] px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${(WEIGHT_TIER_META[getWeightTierForItem(item)] || WEIGHT_TIER_META.large).cls}">
                      <span>±${getWeightStepForItem(item, item.unit)}</span>
                    </button>
                  </div>
                </div>

                <div class="space-y-0.5 tabular-nums">
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
                    <span>參考 ${escapeHtml(refData.summary)}</span>
                    ${
                      prData.appearances > 0
                        ? `<span class="text-muted font-medium">PR ${prData.maxWeightRaw} ${escapeHtml(prData.maxWeightUnit)}</span>`
                        : ""
                    }
                  </div>
                  ${refData.note ? `<div class="text-[11px] text-muted">上次備註：${escapeHtml(refData.note)}</div>` : ""}
                </div>
              </div>

              <div>
                <input type="text" value="${escapeHtml(item.note)}" data-field="note" data-idx="${idx}" placeholder="體感備註" aria-label="體感備註" class="today-input w-full bg-elevated rounded-2xl px-3.5 py-2 text-sm text-ink border-0" />
              </div>

              <div class="space-y-1.5">
                <div class="grid grid-cols-12 gap-2 px-2.5 text-xs text-muted font-semibold text-center">
                  <div class="col-span-2">組</div>
                  <div class="col-span-4">重量</div>
                  <div class="col-span-4">次數</div>
                  <div class="col-span-2">完成</div>
                </div>
                ${rowsHtml}
              </div>

              <div class="pt-2 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2 text-sm">
                <div class="flex items-center gap-2">
                  <button type="button" data-idx="${idx}" aria-label="減少一組" class="today-set-remove w-10 h-10 rounded-full bg-elevated text-ink flex items-center justify-center ${rows.length <= 1 ? "opacity-40 pointer-events-none" : ""}">
                    ${iconHtml("minus", "w-4 h-4")}
                  </button>
                  <button type="button" data-idx="${idx}" aria-label="新增一組" class="today-set-add ripple-host px-3.5 h-10 rounded-full gb-pill-accent text-sm font-bold flex items-center gap-1.5">
                    ${iconHtml("plus", "w-3.5 h-3.5")}
                    <span>加一組</span>
                  </button>
                  <span class="text-xs text-muted tabular-nums ml-0.5">${rows.length} 組</span>
                </div>
                <div class="text-xs text-muted tabular-nums">
                  容量 <span id="today-card-vol-${idx}" class="font-bold text-accent"></span>
                </div>
              </div>
            </div>
          `;
        })
        .join("");
    }

    if (justExpandedIdx !== null) {
      const targetScrollIdx = justExpandedIdx;
      const animCard = listEl.querySelector(`.today-ex-card[data-card-idx="${targetScrollIdx}"]`);
      justExpandedIdx = null;
      if (animCard) {
        setTimeout(() => animCard.classList.remove("card-expand-anim", "card-animating-guard"), 290);
      }
      scrollExpandedCardToBanner(targetScrollIdx);
    }
    justAddedSetKey = null;
    justCheckedSetKey = null;
    saveTodayDraft();
    updateTodayVolumeDisplays();
    attachTodayListeners();
  }

  function scrollExpandedCardToBanner(idx) {
    requestAnimationFrame(() => {
      const scroller = document.getElementById("app-scroll");
      const card = document.querySelector(`.today-ex-card[data-card-idx="${idx}"][data-collapsed="false"]`);
      if (!scroller || !card) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const targetTop = scroller.scrollTop + (cardRect.top - scrollerRect.top) - 8;
      scroller.scrollTo({
        top: Math.max(0, targetTop),
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth"
      });
    });
  }

  function attachTodayListeners() {
    initWheelDrums({
      getRow: (idx, sIdx) => {
        const item = todayPlanItems[idx];
        if (!item) return null;
        return ensureSetRows(item)[sIdx] || null;
      },
      onCommit: (idx, sIdx, type, newVal) => {
        const item = todayPlanItems[idx];
        if (!item) return;
        const rows = ensureSetRows(item);
        if (!rows[sIdx]) return;
        rows[sIdx][type] = newVal;
        if (type === "weight") delete item._tierOrigWeights;
        item.weight = rows[0].weight;
        item.reps = rows.map((r) => r.reps).join(",");
        updateTodayVolumeDisplays();
        saveTodayDraft();
      }
    });

    document.querySelectorAll(".today-unit-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.unitIdx, 10);
        const item = todayPlanItems[idx];
        if (!item) return;
        const rows = ensureSetRows(item);
        const oldUnit = item.unit || "kg";
        const nextUnit = oldUnit === "lbs" ? "kg" : "lbs";
        const factor = nextUnit === "lbs" ? 2.20462 : 0.453592;
        const step = getWeightStepForItem(item, nextUnit);
        rows.forEach((r) => {
          const converted = (parseFloat(r.weight) || 0) * factor;
          r.weight = Math.max(0, Math.round(converted / step) * step);
          r.weight = Math.round(r.weight * 10) / 10;
        });
        delete item._tierOrigWeights;
        item.unit = nextUnit;
        item.weight = rows[0]?.weight ?? 0;
        syncCurrentRoutineFromToday();
        renderTodayPage();
      });
    });

    document.querySelectorAll(".today-tier-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.tierIdx, 10);
        const item = todayPlanItems[idx];
        if (!item) return;
        const rows = ensureSetRows(item);
        if (!Array.isArray(item._tierOrigWeights) || item._tierOrigWeights.length !== rows.length) {
          item._tierOrigWeights = rows.map((r) => parseFloat(r.weight) || 0);
        }
        const order = ["small", "medium", "large"];
        const cur = getWeightTierForItem(item);
        const next = order[(order.indexOf(cur) + 1) % order.length];
        item.weightTier = next;
        rows.forEach((r, rIdx) => {
          if (r.done) return;
          const baseW = item._tierOrigWeights[rIdx] ?? r.weight;
          r.weight = snapWeightToTier(baseW, item.unit, item, state.prefs.weightRanges);
        });
        item.weight = rows[0]?.weight ?? item.weight;
        syncCurrentRoutineFromToday();
        renderTodayPage();
      });
    });

    document.querySelectorAll(".today-set-done-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rowEl = btn.closest(".set-row-item");
        if (rowEl?.dataset.holdUnlocked === "true") return;
        flushActiveWheels();
        const idx = parseInt(btn.dataset.idx, 10);
        const sIdx = parseInt(btn.dataset.setIdx, 10);
        const item = todayPlanItems[idx];
        if (!item) return;
        const rows = ensureSetRows(item);
        if (!rows[sIdx]) return;
        if (rows[sIdx].done) {
          showToast("長按此列可解鎖", { durationMs: 1500 });
          return;
        }
        rows[sIdx].done = true;
        triggerHaptic(12);
        justCheckedSetKey = `${idx}-${sIdx}`;
        if (timers.workoutSession.status === "idle") timers.startWorkoutSession(true);
        timers.startRestTimer(parseInt(state.prefs.restSec, 10) || 90);
        renderTodayPage();
      });
    });

    const rowHoldMs = parseInt(state.prefs.holdMs, 10) || 400;
    document.querySelectorAll('.set-row-item[data-row-locked="true"]').forEach((rowEl) => {
      let holdTimer = null;
      let sx = 0;
      let sy = 0;
      const clearRowHold = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
      };
      rowEl.addEventListener("contextmenu", (e) => e.preventDefault());
      rowEl.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.stopPropagation();
        sx = e.clientX;
        sy = e.clientY;
        clearRowHold();
        const idx = parseInt(rowEl.dataset.cardIdx, 10);
        const sIdx = parseInt(rowEl.dataset.setRowIdx, 10);
        holdTimer = setTimeout(() => {
          holdTimer = null;
          const rows = todayPlanItems[idx] ? ensureSetRows(todayPlanItems[idx]) : null;
          if (rows && rows[sIdx] && rows[sIdx].done) {
            rowEl.dataset.holdUnlocked = "true";
            rows[sIdx].done = false;
            triggerHaptic(15);
            renderTodayPage();
          }
        }, rowHoldMs);
      });
      rowEl.addEventListener("pointermove", (e) => {
        if (holdTimer && (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10)) clearRowHold();
      });
      rowEl.addEventListener("pointerup", clearRowHold);
      rowEl.addEventListener("pointercancel", clearRowHold);
      rowEl.addEventListener("pointerleave", clearRowHold);
    });

    document.querySelectorAll(".today-set-add").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.idx, 10);
        const rows = ensureSetRows(todayPlanItems[idx]);
        const last = rows[rows.length - 1] || { weight: 0, reps: 10 };
        rows.push({ weight: last.weight, reps: last.reps, done: false });
        todayPlanItems[idx].sets = rows.length;
        todayPlanItems[idx].reps = rows.map((r) => r.reps).join(",");
        justAddedSetKey = `${idx}-${rows.length - 1}`;
        syncCurrentRoutineFromToday();
        renderTodayPage();
      });
    });

    document.querySelectorAll(".today-set-remove").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (btn.dataset.animating === "true") return;
        const idx = parseInt(btn.dataset.idx, 10);
        const rows = ensureSetRows(todayPlanItems[idx]);
        if (rows.length <= 1) return;

        const performRemoveSet = () => {
          btn.dataset.animating = "true";
          const card = btn.closest(".today-ex-card");
          const rowEls = card ? card.querySelectorAll(".set-row-item") : [];
          const lastRowEl = rowEls.length ? rowEls[rowEls.length - 1] : null;
          if (lastRowEl) {
            lastRowEl.classList.add("set-row-leaving");
            setTimeout(() => {
              rows.pop();
              todayPlanItems[idx].sets = rows.length;
              todayPlanItems[idx].reps = rows.map((r) => r.reps).join(",");
              syncCurrentRoutineFromToday();
              renderTodayPage();
            }, 240);
          } else {
            rows.pop();
            todayPlanItems[idx].sets = rows.length;
            todayPlanItems[idx].reps = rows.map((r) => r.reps).join(",");
            syncCurrentRoutineFromToday();
            renderTodayPage();
          }
        };

        const lastRow = rows[rows.length - 1];
        if (lastRow && lastRow.done) {
          openConfirmDeleteModal(
            "移除已完成組別？",
            `第 ${rows.length} 組已勾選完成，確定要移除這組紀錄嗎？`,
            performRemoveSet
          );
          return;
        }
        performRemoveSet();
      });
    });

    document.querySelectorAll(".today-input").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = parseInt(inp.dataset.idx, 10);
        todayPlanItems[idx][inp.dataset.field] = inp.value;
        saveTodayDraft();
      });
      inp.addEventListener("pointerdown", (e) => e.stopPropagation());
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && inp.dataset.field !== "note") {
          const idx = parseInt(inp.dataset.idx, 10);
          todayPlanItems[idx].editing = false;
          syncCurrentRoutineFromToday();
          renderTodayPage();
        }
      });
    });

    document.querySelectorAll(".today-more-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openExerciseActionSheet(parseInt(btn.dataset.moreIdx, 10));
      });
    });

    document.querySelectorAll(".swipe-del-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.swipeDelIdx, 10);
        const removed = todayPlanItems[idx];
        if (!removed) return;
        const prevExpanded = expandedTodayIdx;
        if (expandedTodayIdx === idx) expandedTodayIdx = null;
        else if (expandedTodayIdx > idx) expandedTodayIdx--;
        todayPlanItems.splice(idx, 1);
        syncCurrentRoutineFromToday();
        renderTodayPage();
        showToast(`已移除「${removed.name}」`, {
          undoLabel: "復原",
          durationMs: 4000,
          onUndo: () => {
            todayPlanItems.splice(idx, 0, removed);
            expandedTodayIdx = prevExpanded;
            syncCurrentRoutineFromToday();
            renderTodayPage();
          }
        });
      });
    });

    const listEl = document.getElementById("today-exercises-list");
    const holdMs = parseInt(state.prefs.holdMs, 10) || 400;
    const SWIPE_REVEAL_PX = 96;

    const closeOtherSwipes = (exceptCard = null) => {
      document.querySelectorAll('.today-ex-card[data-swipe-open="true"]').forEach((c) => {
        if (c === exceptCard) return;
        const f = c.querySelector(".swipe-card-front");
        const bg = c.querySelector(".swipe-delete-bg");
        const lbl = c.querySelector(".swipe-del-label");
        if (f) {
          f.style.transition = "transform 180ms ease";
          f.style.transform = "translateX(0px)";
        }
        if (bg) bg.classList.add("opacity-0");
        if (lbl) lbl.textContent = "刪除";
        c.dataset.swipeOpen = "false";
      });
    };

    document.querySelectorAll(".today-ex-card").forEach((card) => {
      const front = card.querySelector(".swipe-card-front");
      const swipeBg = card.querySelector(".swipe-delete-bg");
      const swipeLbl = card.querySelector(".swipe-del-label");

      let holdTimer = null;
      let isPointerDown = false;
      let isDragging = false;
      let isSwiping = false;
      let didMove = false;
      let longPressTriggered = false;
      let activePointerId = null;
      let lastPointerY = 0;
      let startX = 0;
      let startY = 0;
      let lastY = 0;
      let baseSwipeX = 0;
      let currentSwipeX = 0;

      const clearHold = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
      };

      card.addEventListener("contextmenu", (e) => {
        if (!e.target.closest("input, textarea")) e.preventDefault();
      });

      card.addEventListener(
        "touchmove",
        (e) => {
          if (isDragging) e.preventDefault();
        },
        { passive: false }
      );

      card.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target.closest("button, input, select, .wheel-clip, .set-row-item")) return;

        isPointerDown = true;
        activePointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        lastY = e.clientY;
        lastPointerY = e.clientY;
        didMove = false;
        longPressTriggered = false;
        isSwiping = false;
        baseSwipeX = card.dataset.swipeOpen === "true" ? SWIPE_REVEAL_PX : 0;
        currentSwipeX = baseSwipeX;

        if (baseSwipeX === 0 && card.dataset.collapsed === "true") {
          clearHold();
          holdTimer = setTimeout(() => {
            if (!isDragging && !isSwiping && !didMove) {
              longPressTriggered = true;
              isDragging = true;
              startY = lastPointerY;
              lastY = lastPointerY;
              closeOtherSwipes(null);
              triggerHaptic(18);
              card.classList.add("ring-2", "ring-accent", "shadow-float", "opacity-95", "scale-[1.02]", "z-20", "relative");
              card.style.touchAction = "none";
              if (activePointerId !== null) {
                try { card.setPointerCapture(activePointerId); } catch (_) {}
              }
            }
          }, holdMs);
        }
      });

      card.addEventListener("pointermove", (e) => {
        if (!isPointerDown) return;
        if (e.pointerType === "mouse" && e.buttons === 0) {
          isPointerDown = false;
          clearHold();
          return;
        }
        if (!isDragging && !isSwiping) lastPointerY = e.clientY;
        const isCollapsed = card.dataset.collapsed === "true";
        const dx = e.clientX - startX;
        const dyFromStart = e.clientY - startY;

        if (!isDragging && !isSwiping && (Math.abs(dx) > 8 || Math.abs(dyFromStart) > 8)) {
          didMove = true;
          clearHold();
          if (isCollapsed && front && Math.abs(dx) > Math.abs(dyFromStart) * 1.15 && (dx > 0 || baseSwipeX > 0)) {
            closeOtherSwipes(card);
            isSwiping = true;
            front.style.transition = "none";
            try { card.setPointerCapture(e.pointerId); } catch (_) {}
          }
        }

        if (isSwiping && front) {
          const cardW = card.getBoundingClientRect().width || 320;
          currentSwipeX = Math.max(0, Math.min(cardW, baseSwipeX + dx));
          front.style.transform = `translateX(${currentSwipeX}px)`;
          const overDelete = currentSwipeX >= cardW * 0.55;
          if (swipeBg) swipeBg.classList.toggle("opacity-0", currentSwipeX <= 1);
          if (swipeLbl) swipeLbl.textContent = overDelete ? "放開刪除" : "刪除";
          return;
        }

        if (!isDragging) return;
        const dy = e.clientY - lastY;
        lastY = e.clientY;
        card.style.transform = `translateY(${e.clientY - startY}px)`;
        card.style.transition = "none";

        const cards = Array.from(listEl.querySelectorAll(".today-ex-card"));
        const currentIdx = cards.indexOf(card);
        const cardRect = card.getBoundingClientRect();
        const cardMid = cardRect.top + cardRect.height / 2;

        if (dy > 0 && currentIdx < cards.length - 1) {
          const nextCard = cards[currentIdx + 1];
          const nextRect = nextCard.getBoundingClientRect();
          if (cardMid > nextRect.top + nextRect.height / 2) {
            const [moved] = todayPlanItems.splice(currentIdx, 1);
            todayPlanItems.splice(currentIdx + 1, 0, moved);
            if (expandedTodayIdx === currentIdx) expandedTodayIdx = currentIdx + 1;
            else if (expandedTodayIdx === currentIdx + 1) expandedTodayIdx = currentIdx;
            listEl.insertBefore(nextCard, card);
            startY += nextRect.height + 12;
            card.style.transform = `translateY(${e.clientY - startY}px)`;
            document.querySelectorAll("#today-exercises-list .today-ex-card").forEach((c, i) => { c.dataset.cardIdx = String(i); });
          }
        } else if (dy < 0 && currentIdx > 0) {
          const prevCard = cards[currentIdx - 1];
          const prevRect = prevCard.getBoundingClientRect();
          if (cardMid < prevRect.top + prevRect.height / 2) {
            const [moved] = todayPlanItems.splice(currentIdx, 1);
            todayPlanItems.splice(currentIdx - 1, 0, moved);
            if (expandedTodayIdx === currentIdx) expandedTodayIdx = currentIdx - 1;
            else if (expandedTodayIdx === currentIdx - 1) expandedTodayIdx = currentIdx;
            listEl.insertBefore(card, prevCard);
            startY -= prevRect.height + 12;
            card.style.transform = `translateY(${e.clientY - startY}px)`;
            document.querySelectorAll("#today-exercises-list .today-ex-card").forEach((c, i) => { c.dataset.cardIdx = String(i); });
          }
        }
      });

      const finishPointer = (e) => {
        isPointerDown = false;
        clearHold();
        if (isSwiping && front) {
          isSwiping = false;
          const cardW = card.getBoundingClientRect().width || 320;
          front.style.transition = "transform 180ms ease, opacity 180ms ease";
          const idx = parseInt(card.dataset.cardIdx, 10);
          if (currentSwipeX >= cardW * 0.55) {
            front.style.transform = `translateX(${cardW}px)`;
            card.style.opacity = "0";
            const removed = todayPlanItems[idx];
            setTimeout(() => {
              if (expandedTodayIdx === idx) expandedTodayIdx = null;
              else if (expandedTodayIdx > idx) expandedTodayIdx--;
              todayPlanItems.splice(idx, 1);
              syncCurrentRoutineFromToday();
              renderTodayPage();
              if (removed) {
                showToast(`已刪除「${removed.name}」`, {
                  onUndo: () => {
                    todayPlanItems.splice(idx, 0, removed);
                    syncCurrentRoutineFromToday();
                    renderTodayPage();
                  }
                });
              }
            }, 170);
          } else if (currentSwipeX >= 44) {
            front.style.transform = `translateX(${SWIPE_REVEAL_PX}px)`;
            card.dataset.swipeOpen = "true";
            if (swipeLbl) swipeLbl.textContent = "刪除";
          } else {
            front.style.transform = "translateX(0px)";
            card.dataset.swipeOpen = "false";
            if (swipeBg) swipeBg.classList.add("opacity-0");
          }
          return;
        }

        if (isDragging) {
          isDragging = false;
          activePointerId = null;
          card.style.touchAction = "";
          card.style.transform = "";
          card.style.transition = "";
          card.classList.remove("ring-2", "ring-accent", "shadow-float", "opacity-95", "scale-[1.02]", "z-20", "relative");
          syncCurrentRoutineFromToday();
          renderTodayPage();
          return;
        }

        if (!didMove && !longPressTriggered) {
          if (e.target.closest("button, input, select, .wheel-clip, .set-row-item")) return;
          const idx = parseInt(card.dataset.cardIdx, 10);
          if (card.dataset.collapsed === "true") {
            if (card.dataset.swipeOpen === "true" && front) {
              front.style.transition = "transform 180ms ease";
              front.style.transform = "translateX(0px)";
              card.dataset.swipeOpen = "false";
              if (swipeBg) swipeBg.classList.add("opacity-0");
              return;
            }
            closeOtherSwipes(null);
            expandedTodayIdx = idx;
            justExpandedIdx = idx;
            renderTodayPage();
          } else if (e.target.closest(".today-card-header") && !todayPlanItems[idx]?.editing) {
            expandedTodayIdx = null;
            renderTodayPage();
          }
        }
      };

      card.addEventListener("pointerup", finishPointer);
      card.addEventListener("pointercancel", () => {
        clearHold();
        if (isSwiping && front) {
          isSwiping = false;
          front.style.transition = "transform 180ms ease";
          front.style.transform = card.dataset.swipeOpen === "true" ? `translateX(${SWIPE_REVEAL_PX}px)` : "translateX(0px)";
        }
        if (isDragging) {
          isDragging = false;
          activePointerId = null;
          card.style.touchAction = "";
          card.style.transform = "";
          card.style.transition = "";
          card.classList.remove("ring-2", "ring-accent", "shadow-float", "opacity-95", "scale-[1.02]", "z-20", "relative");
          renderTodayPage();
        }
      });

      const frontTrigger = card.querySelector(".swipe-card-front");
      frontTrigger?.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        const idx = parseInt(card.dataset.cardIdx, 10);
        expandedTodayIdx = idx;
        justExpandedIdx = idx;
        renderTodayPage();
      });

      const headerTrigger = card.querySelector(".today-card-header");
      headerTrigger?.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        if (e.target !== headerTrigger) return;
        e.preventDefault();
        expandedTodayIdx = null;
        renderTodayPage();
      });
    });
  }

  // --- Exercise Action Sheet ---
  function closeExerciseActionSheet() {
    document.getElementById("exercise-action-sheet")?.classList.add("hidden");
    activeExerciseSheetIdx = null;
  }
  registerModalClose("exercise-action-sheet", closeExerciseActionSheet);

  function openExerciseActionSheet(idx) {
    const item = todayPlanItems[idx];
    const sheet = document.getElementById("exercise-action-sheet");
    const titleEl = document.getElementById("ex-sheet-title");
    if (!item || !sheet) return;
    activeExerciseSheetIdx = idx;
    if (titleEl) titleEl.textContent = item.name || "動作選項";
    sheet.classList.remove("hidden");
  }

  document.getElementById("exercise-action-sheet")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeExerciseActionSheet();
  });
  document.getElementById("ex-sheet-close-btn")?.addEventListener("click", closeExerciseActionSheet);
  document.getElementById("ex-sheet-swap-btn")?.addEventListener("click", () => {
    const idx = activeExerciseSheetIdx;
    closeExerciseActionSheet();
    if (idx !== null && todayPlanItems[idx]) exerciseModal.openExerciseModal("swap", idx);
  });
  document.getElementById("ex-sheet-delete-btn")?.addEventListener("click", () => {
    const idx = activeExerciseSheetIdx;
    closeExerciseActionSheet();
    if (idx === null || !todayPlanItems[idx]) return;
    const removed = todayPlanItems[idx];
    const prevExpanded = expandedTodayIdx;
    if (expandedTodayIdx === idx) expandedTodayIdx = null;
    else if (expandedTodayIdx > idx) expandedTodayIdx--;
    todayPlanItems.splice(idx, 1);
    syncCurrentRoutineFromToday();
    renderTodayPage();
    showToast(`已移除「${removed.name}」`, {
      undoLabel: "復原",
      durationMs: 4000,
      onUndo: () => {
        todayPlanItems.splice(idx, 0, removed);
        expandedTodayIdx = prevExpanded;
        syncCurrentRoutineFromToday();
        renderTodayPage();
      }
    });
  });

  // --- Draft Restore & Lifecycle ---
  document.getElementById("today-date")?.addEventListener("change", (e) => {
    manualDateOverride = e.target.value !== getTodayISO();
    renderTodayPage();
  });

  function syncDateIfNeeded(prevTodayISO, nextTodayISO) {
    const dateEl = document.getElementById("today-date");
    if (!dateEl) return;
    const isIdle = timers.workoutSession.status === "idle" && !hasDoneSetsInItems(todayPlanItems);
    if (isIdle || !manualDateOverride || dateEl.value === prevTodayISO || !dateEl.value) {
      dateEl.value = nextTodayISO;
      manualDateOverride = false;
      renderTodayPage();
    }
  }

  function loadAndRestoreTodayDraft() {
    const draft = safeLoadStorage(STORAGE_KEYS.todayDraft, null);
    if (!draft || !Array.isArray(draft.items) || !draft.items.length) return false;

    const realToday = getTodayISO();
    const hasActive = hasAnyActiveDraftProgress(draft);
    if (draft.date && draft.date !== realToday && !hasActive) {
      clearTodayDraft();
      return false;
    }

    const dayExists = !!(draft.dayKey && state.routines.some((c) => c.key === draft.dayKey));
    todayDay = dayExists ? draft.dayKey : detectNextDay(state, currentDateISO());
    const dateEl = document.getElementById("today-date");
    if (dateEl) {
      if (draft.date && (draft.date === realToday || (draft.manualDate === true && hasActive))) {
        dateEl.value = draft.date;
        manualDateOverride = draft.date !== realToday;
      } else {
        dateEl.value = realToday;
        manualDateOverride = false;
      }
    }

    todayPlanItems = dayExists ? draft.items : buildTodayItemsFromRoutine(state, todayDay);
    todayPlanItems.forEach((it) => {
      if (it && it.editing) it.editing = false;
    });
    draftItemsByDay =
      draft.draftItemsByDay && typeof draft.draftItemsByDay === "object"
        ? draft.draftItemsByDay
        : { [todayDay]: todayPlanItems };
    draftItemsByDay[todayDay] = todayPlanItems;

    expandedTodayIdx =
      typeof draft.expandedTodayIdx === "number" && draft.expandedTodayIdx < todayPlanItems.length
        ? draft.expandedTodayIdx
        : null;

    timers.restoreTimersFromDraft(draft);
    return true;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) saveTodayDraft();
    else {
      if (timers.workoutSession.status === "running") timers.renderWorkoutSessionUI();
      if (timers.restTimer.active) timers.renderRestTimerUI();
    }
  });
  window.addEventListener("pagehide", saveTodayDraft);

  function reloadFromState() {
    draftItemsByDay = {};
    clearTodayDraft();
    manualDateOverride = false;
    const dateEl = document.getElementById("today-date");
    if (dateEl) dateEl.value = getTodayISO();
    todayDay = detectNextDay(state, currentDateISO());
    todayPlanItems = buildTodayItemsFromRoutine(state, todayDay);
    expandedTodayIdx = null;
    renderTodayPage();
    timers.renderWorkoutSessionUI();
    if (timers.restTimer.active) timers.renderRestTimerUI();
  }

  const restored = loadAndRestoreTodayDraft();
  if (!restored) {
    todayDay = detectNextDay(state, currentDateISO());
    todayPlanItems = buildTodayItemsFromRoutine(state, todayDay);
  }

  return {
    getAllExercises: () => getAllExercises(state),
    renderTodayPage,
    renderWorkoutSessionUI: timers.renderWorkoutSessionUI,
    renderRestTimerUI: timers.renderRestTimerUI,
    isRestActive: timers.isRestActive,
    syncDateIfNeeded,
    reloadFromState
  };
}
