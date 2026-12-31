import { formatEquipmentLabel, isBodyweightLoadItem } from "../../data/exercises.js";
import { STORAGE_KEYS, safeSaveStorage } from "../../core/storage.js";
import {
  buildRoutineFullTitle,
  calcEpley1RM,
  detectSessionPRs,
  escapeHtml,
  extractRoutineDesc,
  formatDurationShort,
  formatSignedWeight,
  getBodyWeightKg,
  getEffectiveWeightKg,
  getTodayISO,
  toKg
} from "../../core/metrics.js";
import { showToast } from "../../ui/toast.js";
import { flushActiveWheels } from "../../ui/wheel.js";
import { ensureSetRows, getLastSessionTotalVolume, getRoutineByKey } from "./helpers.js";

export function createWorkoutSaveFlow({
  state,
  getTodayDay,
  getTodayPlanItems,
  getWorkoutElapsedSec,
  resetWorkoutSession,
  stopRestTimer,
  syncCurrentRoutineFromToday,
  onAfterSave,
  onWorkoutSaved,
  onDataChanged
}) {
  function showWorkoutSummaryModal(summaryData) {
    const modal = document.getElementById("workout-summary-modal");
    if (!modal) return;
    document.getElementById("summary-title").textContent = summaryData.title;
    document.getElementById("summary-duration").textContent = summaryData.durationText || "未計時";
    document.getElementById("summary-sets").textContent = `${summaryData.totalSets} 組`;
    document.getElementById("summary-volume").textContent = `${summaryData.totalVolumeKg.toLocaleString()} kg`;

    const deltaEl = document.getElementById("summary-delta-banner");
    if (deltaEl) {
      if (summaryData.prevVolumeKg !== null) {
        const diff = summaryData.totalVolumeKg - summaryData.prevVolumeKg;
        const cls = diff >= 0 ? "text-done" : "text-warn";
        deltaEl.innerHTML = `相較上次同課表（${escapeHtml(summaryData.prevDate)}）：<strong class="${cls}">${diff >= 0 ? "+" : ""}${diff.toLocaleString()} kg</strong>`;
        deltaEl.classList.remove("hidden");
      } else {
        deltaEl.classList.add("hidden");
      }
    }

    const prBox = document.getElementById("summary-pr-box");
    const prList = document.getElementById("summary-pr-list");
    if (prBox && prList) {
      if (summaryData.prs.length) {
        prList.innerHTML = summaryData.prs
          .map((p) => {
            const tags = [];
            const dispMaxW = formatSignedWeight(p.newMaxWeightRaw, p.isBodyweightLoad);
            if (p.beatWeight) tags.push(`最大重量 ${dispMaxW} ${escapeHtml(p.unit)}`);
            if (p.beat1RM) tags.push(`估算 1RM ${p.new1RMKg} kg`);
            return `
              <div class="gb-pill-warn border rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <span class="font-bold text-ink truncate">${escapeHtml(p.name)}</span>
                <span class="font-bold text-warn shrink-0">${tags.join(" · ")}</span>
              </div>
            `;
          })
          .join("");
        prBox.classList.remove("hidden");
      } else {
        prBox.classList.add("hidden");
      }
    }

    modal.classList.remove("hidden");
  }

  document.getElementById("summary-close-btn")?.addEventListener("click", () => {
    document.getElementById("workout-summary-modal")?.classList.add("hidden");
  });
  document.getElementById("workout-summary-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.add("hidden");
  });

  function executeSaveCompletedWorkout() {
    const todayDay = getTodayDay();
    const todayPlanItems = getTodayPlanItems();
    const dateVal = document.getElementById("today-date")?.value || getTodayISO();
    const routine = getRoutineByKey(state, todayDay);
    const elapsedSec = getWorkoutElapsedSec();
    const durationText = elapsedSec > 0 ? formatDurationShort(elapsedSec) : "";
    const prevRef = getLastSessionTotalVolume(state, todayDay);

    const completedItems = [];
    let totalDoneSets = 0;
    let totalVolumeKg = 0;

    todayPlanItems.forEach((it) => {
      const rows = ensureSetRows(it);
      const doneRows = rows.filter((r) => r.done);
      if (!doneRows.length) return;
      totalDoneSets += doneRows.length;

      const eqLabel = formatEquipmentLabel(it.equip, it.customEquip);
      const unit = it.unit || "kg";
      const isBw = isBodyweightLoadItem(it);
      const bwKg = isBw ? getBodyWeightKg(state.bodyLogs, dateVal) : 0;
      const setRowsPayload = doneRows.map((r) => ({
        weight: parseFloat(r.weight) || 0,
        reps: parseInt(r.reps, 10) || 0,
        done: true
      }));
      const volumeKg = Math.round(
        setRowsPayload.reduce((s, r) => {
          const effKg = isBw
            ? getEffectiveWeightKg(r.weight, unit, { ...it, bodyWeightKg: bwKg }, bwKg)
            : toKg(r.weight, unit);
          return s + effKg * r.reps;
        }, 0)
      );
      totalVolumeKg += volumeKg;

      const maxWeight = Math.max(...setRowsPayload.map((r) => r.weight));
      const est1RM = Math.max(
        ...setRowsPayload.map((r) => {
          const effKg = isBw
            ? getEffectiveWeightKg(r.weight, unit, { ...it, bodyWeightKg: bwKg }, bwKg)
            : toKg(r.weight, unit);
          return calcEpley1RM(effKg, r.reps);
        })
      );
      const repsListStr = setRowsPayload.map((r) => r.reps).join(",");

      completedItems.push({
        libId: it.libId,
        cat: it.cat || "其他",
        rawName: it.name,
        name: `${it.name} [${eqLabel}]`,
        equip: it.equip,
        customEquip: it.customEquip || "",
        ...(isBw && bwKg > 0 ? { bodyWeightKg: bwKg } : {}),
        weight: maxWeight,
        unit,
        repsRaw: repsListStr,
        sets: setRowsPayload.length,
        reps: `${repsListStr} × ${setRowsPayload.length}組`,
        setRows: setRowsPayload,
        est1RM,
        volumeKg,
        note: it.note || ""
      });
    });

    if (!completedItems.length) {
      showToast("請至少勾選一組已完成再儲存");
      return;
    }

    const prs = detectSessionPRs(completedItems, state.workoutLogs, state.bodyLogs);
    const routineName = routine ? routine.short : todayDay;
    const routineNote = routine ? extractRoutineDesc(routine.short, routine.title) : "";
    const fullTitle = routine ? buildRoutineFullTitle(routine.short, routine.title) : todayDay;

    state.workoutLogs.unshift({
      id: "log_" + Date.now(),
      date: dateVal,
      dayKey: todayDay,
      routineName,
      routineNote,
      title: fullTitle,
      durationSec: elapsedSec,
      durationText,
      items: completedItems
    });
    safeSaveStorage(STORAGE_KEYS.workoutLogs, state.workoutLogs);

    if (routine && Array.isArray(routine.cards)) {
      todayPlanItems.forEach((it, cIdx) => {
        const rows = ensureSetRows(it);
        const doneRows = rows.filter((r) => r.done);
        if (!doneRows.length || !routine.cards[cIdx]) return;
        routine.cards[cIdx] = {
          ...routine.cards[cIdx],
          libId: it.libId || routine.cards[cIdx].libId || "custom",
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
    } else if (routine) {
      syncCurrentRoutineFromToday();
    }

    resetWorkoutSession();
    stopRestTimer(true);
    onAfterSave(todayDay);
    onWorkoutSaved?.();
    onDataChanged?.();

    showWorkoutSummaryModal({
      title: fullTitle || "今日訓練",
      durationText,
      totalSets: totalDoneSets,
      totalVolumeKg,
      prevVolumeKg: prevRef ? prevRef.totalKg : null,
      prevDate: prevRef ? prevRef.date : "",
      prs
    });
  }

  function requestSaveTodayWorkout() {
    flushActiveWheels();
    const todayPlanItems = getTodayPlanItems();
    let doneSets = 0;
    let uncheckedSets = 0;
    let doneExercises = 0;
    todayPlanItems.forEach((it) => {
      const rows = ensureSetRows(it);
      const d = rows.filter((r) => r.done).length;
      if (d > 0) doneExercises += 1;
      doneSets += d;
      uncheckedSets += rows.length - d;
    });

    if (doneSets === 0) {
      showToast("請至少勾選一組已完成再儲存");
      return;
    }

    if (uncheckedSets > 0) {
      const modal = document.getElementById("partial-finish-modal");
      const msgEl = document.getElementById("partial-finish-msg");
      if (msgEl) {
        msgEl.textContent = `將儲存 ${doneExercises} 個動作、共 ${doneSets} 組已完成紀錄（未勾選的 ${uncheckedSets} 組不會計入）。`;
      }
      modal?.classList.remove("hidden");
      return;
    }

    executeSaveCompletedWorkout();
  }

  document.getElementById("partial-finish-cancel")?.addEventListener("click", () => {
    document.getElementById("partial-finish-modal")?.classList.add("hidden");
  });
  document.getElementById("partial-finish-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.add("hidden");
  });
  document.getElementById("partial-finish-confirm")?.addEventListener("click", () => {
    document.getElementById("partial-finish-modal")?.classList.add("hidden");
    executeSaveCompletedWorkout();
  });
  document.getElementById("today-save-btn")?.addEventListener("click", requestSaveTodayWorkout);

  return { requestSaveTodayWorkout };
}
