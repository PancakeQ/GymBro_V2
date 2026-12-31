import { EQUIPMENT_OPTIONS, formatEquipmentLabel, isBodyweightLoadItem, parseEquipmentState } from "../../data/exercises.js";
import { STORAGE_KEYS, safeSaveStorage } from "../../core/storage.js";
import { escapeHtml, getExercisePR } from "../../core/metrics.js";
import { showToast } from "../../ui/toast.js";
import { registerModalClose } from "../../ui/modal.js";

export function createExerciseModal({
  state,
  getAllExercises,
  getExerciseById,
  findLatestLoggedExercise,
  getTodayPlanItems,
  onPickExercise
}) {
  let modalMode = "add";
  let modalTargetIdx = -1;
  let modalTargetRef = null;
  const modalSelectedCats = new Set();
  const modalSelectedEquips = new Set();

  function syncCustomMachineCodeVisibility(shouldFocus = false) {
    const sel = document.getElementById("custom-ex-equip");
    const wrap = document.getElementById("custom-ex-machine-wrap");
    const codeInp = document.getElementById("custom-ex-machine-code");
    if (!sel || !wrap) return;
    const isMachine = sel.value === "機台";
    wrap.classList.toggle("hidden", !isMachine);
    if (isMachine && shouldFocus && codeInp) setTimeout(() => codeInp.focus(), 30);
  }

  function populateCustomEquipDropdown() {
    const sel = document.getElementById("custom-ex-equip");
    if (!sel) return;
    sel.innerHTML = EQUIPMENT_OPTIONS.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("");
    syncCustomMachineCodeVisibility(false);
  }

  function syncModalFilterButtons() {
    document.querySelectorAll(".cat-btn").forEach((b) => {
      const val = b.dataset.cat;
      const active = val === "all" ? modalSelectedCats.size === 0 : modalSelectedCats.has(val);
      b.className = active
        ? "cat-btn px-3 py-1 rounded-full text-xs font-bold bg-accent text-accent-ink whitespace-nowrap shrink-0"
        : "cat-btn px-3 py-1 rounded-full text-xs font-medium bg-elevated text-muted whitespace-nowrap shrink-0";
    });
    document.querySelectorAll(".equip-filter-btn").forEach((b) => {
      const val = b.dataset.equip;
      const active = val === "all" ? modalSelectedEquips.size === 0 : modalSelectedEquips.has(val);
      b.className = active
        ? "equip-filter-btn px-3 py-1 rounded-full text-xs font-bold bg-done text-done-ink whitespace-nowrap shrink-0"
        : "equip-filter-btn px-3 py-1 rounded-full text-xs font-medium bg-elevated text-muted whitespace-nowrap shrink-0";
    });
  }

  function closeExerciseModal() {
    document.getElementById("exercise-modal")?.classList.add("hidden");
    document.getElementById("modal-new-form")?.classList.add("hidden");
    modalMode = "add";
    modalTargetIdx = -1;
    modalTargetRef = null;
  }
  registerModalClose("exercise-modal", closeExerciseModal);

  function applyPickedExercise(newItem) {
    const items = getTodayPlanItems();
    let realIdx = -1;
    if (modalMode === "swap") {
      if (modalTargetRef) realIdx = items.indexOf(modalTargetRef);
      if (realIdx < 0 && modalTargetIdx >= 0 && modalTargetIdx < items.length) {
        realIdx = modalTargetIdx;
      }
    }
    const mode = modalMode;
    closeExerciseModal();
    onPickExercise({ mode, realIdx, newItem });
  }

  function renderModalCards() {
    const q = (document.getElementById("modal-search")?.value || "").trim().toLowerCase();
    const grid = document.getElementById("modal-cards-grid");
    if (!grid) return;

    const filtered = getAllExercises().filter((ex) => {
      const matchCat = modalSelectedCats.size === 0 || modalSelectedCats.has(ex.cat);
      const eqBase = parseEquipmentState(ex.equip, ex.customEquip).base;
      const matchEquip = modalSelectedEquips.size === 0 || modalSelectedEquips.has(eqBase);
      const eqLabel = formatEquipmentLabel(ex.equip || "", ex.customEquip).toLowerCase();
      const matchText =
        !q ||
        ex.name.toLowerCase().includes(q) ||
        (ex.defaultName && ex.defaultName.toLowerCase().includes(q)) ||
        ex.cat.toLowerCase().includes(q) ||
        eqLabel.includes(q);
      return matchCat && matchEquip && matchText;
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="col-span-full text-xs text-muted py-6 text-center">找不到符合條件的動作，可點右上角「+ 自訂動作」。</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((ex) => {
        const pr = getExercisePR(ex, state.workoutLogs);
        const latestMatch = findLatestLoggedExercise(ex);
        const lastW =
          latestMatch && Array.isArray(latestMatch.setRows) && latestMatch.setRows.length
            ? latestMatch.setRows[0].weight
            : latestMatch && !isNaN(parseFloat(latestMatch.weight))
            ? parseFloat(latestMatch.weight)
            : null;
        const lastUnit = latestMatch ? latestMatch.unit || ex.unit || "kg" : "";
        const statText =
          latestMatch && lastW !== null
            ? pr.appearances > 0
              ? `上次 ${lastW} ${lastUnit} · 最佳 ${pr.maxWeightRaw} ${pr.maxWeightUnit}`
              : `上次 ${lastW} ${lastUnit}`
            : pr.appearances > 0
            ? `最佳：${pr.maxWeightRaw} ${pr.maxWeightUnit}`
            : `預設：${ex.weight} ${state.prefs.defaultUnit || ex.unit} · ${ex.reps}×${ex.sets}`;
        return `
          <button type="button" data-pick-id="${escapeHtml(ex.id)}" class="pick-ex-card text-left bg-elevated hover:ring-1 hover:ring-accent/60 rounded-2xl p-3 flex flex-col justify-between gap-1.5">
            <div class="flex items-start justify-between gap-1.5">
              <span class="text-xs font-bold text-ink leading-snug">${escapeHtml(ex.name)}</span>
              <span class="px-2 py-0.5 rounded-full bg-surface text-muted text-[10px] shrink-0">${escapeHtml(ex.cat)}</span>
            </div>
            <div class="text-[11px] text-done">${escapeHtml(formatEquipmentLabel(ex.equip, ex.customEquip))}</div>
            <div class="text-[11px] text-accent font-medium truncate tabular-nums">${escapeHtml(statText)}</div>
          </button>
        `;
      })
      .join("");

    grid.querySelectorAll(".pick-ex-card").forEach((card) => {
      card.addEventListener("click", () => {
        const lib = getExerciseById(card.dataset.pickId);
        if (!lib) return;
        const latestMatch = findLatestLoggedExercise(lib);
        let pickedWeight = lib.weight ?? 20;
        let pickedUnit = state.prefs.defaultUnit || lib.unit || "kg";
        let pickedReps = String(lib.reps || 10);
        let pickedSets = lib.sets || 4;
        let pickedSetRows = null;

        if (latestMatch) {
          pickedUnit = latestMatch.unit || lib.unit || state.prefs.defaultUnit || "kg";
          if (Array.isArray(latestMatch.setRows) && latestMatch.setRows.length) {
            pickedSetRows = latestMatch.setRows.map((r) => ({
              weight: parseFloat(r.weight) || 0,
              reps: parseInt(r.reps, 10) || 10,
              done: false
            }));
            pickedWeight = pickedSetRows[0].weight;
            pickedReps = pickedSetRows.map((r) => r.reps).join(",");
            pickedSets = pickedSetRows.length;
          } else {
            pickedWeight = !isNaN(parseFloat(latestMatch.weight)) ? parseFloat(latestMatch.weight) : pickedWeight;
            pickedReps = String(latestMatch.repsRaw || latestMatch.reps || pickedReps);
            pickedSets = latestMatch.sets || pickedSets;
          }
        }

        const newItem = {
          libId: lib.id,
          name: lib.name,
          cat: lib.cat,
          equip: lib.equip || "槓鈴",
          customEquip: lib.customEquip || "",
          weight: pickedWeight,
          unit: pickedUnit,
          weightTier: lib.weightTier || "",
          reps: pickedReps,
          sets: pickedSets,
          ...(pickedSetRows ? { setRows: pickedSetRows } : {}),
          cue: lib.cue || "保持動作控制與呼吸節奏",
          note: "",
          done: false
        };
        applyPickedExercise(newItem);
      });
    });
  }

  function openExerciseModal(mode, targetIdx) {
    const items = getTodayPlanItems();
    modalMode = mode;
    modalTargetIdx = targetIdx;
    modalTargetRef = mode === "swap" && targetIdx >= 0 ? items[targetIdx] || null : null;
    modalSelectedCats.clear();
    modalSelectedEquips.clear();
    const searchEl = document.getElementById("modal-search");
    if (searchEl) searchEl.value = "";
    document.getElementById("modal-new-form")?.classList.add("hidden");
    const titleEl = document.getElementById("modal-title");
    if (titleEl) titleEl.textContent = mode === "swap" ? "替換為其他動作" : "新增動作到課表";
    const newFormTitleEl = document.getElementById("modal-new-form-title");
    if (newFormTitleEl) {
      newFormTitleEl.textContent =
        mode === "swap" && modalTargetRef ? `建立自訂動作並替換「${modalTargetRef.name}」` : "建立自訂動作";
    }
    const saveCustomBtn = document.getElementById("custom-ex-save-btn");
    if (saveCustomBtn) saveCustomBtn.textContent = mode === "swap" ? "建立並替換" : "儲存並新增";
    populateCustomEquipDropdown();
    const unitSel = document.getElementById("custom-ex-unit");
    if (unitSel) unitSel.value = state.prefs.defaultUnit || "kg";
    syncModalFilterButtons();
    renderModalCards();
    document.getElementById("exercise-modal")?.classList.remove("hidden");
  }

  document.getElementById("today-add-ex-btn")?.addEventListener("click", () => openExerciseModal("add", -1));
  document.getElementById("modal-close-btn")?.addEventListener("click", closeExerciseModal);
  document.getElementById("exercise-modal")?.addEventListener("click", (e) => {
    const modal = e.currentTarget;
    const activeEl = document.activeElement;
    const inputFocused =
      activeEl &&
      modal.contains(activeEl) &&
      (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT");
    if (e.target === modal) {
      if (inputFocused) {
        activeEl.blur();
        return;
      }
      closeExerciseModal();
    } else if (inputFocused && !e.target.closest("input, textarea, select, button, label")) {
      activeEl.blur();
    }
  });
  document.getElementById("modal-search")?.addEventListener("input", renderModalCards);
  document.getElementById("custom-ex-equip")?.addEventListener("change", () => syncCustomMachineCodeVisibility(true));
  document.getElementById("modal-toggle-new-btn")?.addEventListener("click", () => {
    document.getElementById("modal-new-form")?.classList.toggle("hidden");
    syncCustomMachineCodeVisibility(false);
  });
  document.getElementById("custom-ex-cancel-btn")?.addEventListener("click", () => document.getElementById("modal-new-form")?.classList.add("hidden"));
  document.getElementById("custom-ex-save-btn")?.addEventListener("click", () => {
    const name = document.getElementById("custom-ex-name")?.value.trim();
    if (!name) { showToast("請輸入新動作名稱"); return; }
    const rawEquip = document.getElementById("custom-ex-equip")?.value;
    const codeInp = document.getElementById("custom-ex-machine-code");
    const machineCode = codeInp ? codeInp.value.trim().replace(/^機[台臺]\s*[-－—]?\s*/, "") : "";
    const catVal = document.getElementById("custom-ex-cat")?.value || "胸";
    const equipVal = rawEquip === "機台" && machineCode ? `機台-${machineCode}` : rawEquip;
    const customEquipVal = rawEquip === "機台" ? machineCode : "";
    const parsedW = parseFloat(document.getElementById("custom-ex-weight")?.value);
    const isBw = isBodyweightLoadItem({ name, cat: catVal, equip: equipVal, customEquip: customEquipVal });
    const resolvedWeight = Number.isFinite(parsedW) ? (isBw ? parsedW : Math.max(0, parsedW)) : 20;
    const newEx = {
      id: "custom_ex_" + Date.now(),
      name,
      cat: catVal,
      equip: equipVal,
      customEquip: customEquipVal,
      weight: resolvedWeight,
      unit: document.getElementById("custom-ex-unit")?.value || "kg",
      reps: document.getElementById("custom-ex-reps")?.value.trim() || "12",
      sets: parseInt(document.getElementById("custom-ex-sets")?.value, 10) || 4,
      weightTier: document.getElementById("custom-ex-tier")?.value || "medium",
      cue: "依當日體感控制離心與呼吸"
    };
    state.customExercises.unshift(newEx);
    safeSaveStorage(STORAGE_KEYS.customExercises, state.customExercises);
    document.getElementById("custom-ex-name").value = "";
    if (codeInp) codeInp.value = "";
    document.getElementById("modal-new-form")?.classList.add("hidden");

    const newItem = {
      libId: newEx.id,
      name: newEx.name,
      cat: newEx.cat,
      equip: newEx.equip || "槓鈴",
      customEquip: newEx.customEquip || "",
      weight: newEx.weight,
      unit: newEx.unit,
      weightTier: newEx.weightTier,
      reps: newEx.reps,
      sets: newEx.sets,
      cue: newEx.cue,
      note: "",
      done: false
    };
    applyPickedExercise(newItem);
  });

  document.querySelectorAll(".cat-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.cat;
      if (val === "all") modalSelectedCats.clear();
      else if (modalSelectedCats.has(val)) modalSelectedCats.delete(val);
      else modalSelectedCats.add(val);
      syncModalFilterButtons();
      renderModalCards();
    });
  });

  document.querySelectorAll(".equip-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.equip;
      if (val === "all") modalSelectedEquips.clear();
      else if (modalSelectedEquips.has(val)) modalSelectedEquips.delete(val);
      else modalSelectedEquips.add(val);
      syncModalFilterButtons();
      renderModalCards();
    });
  });

  return { openExerciseModal, closeExerciseModal };
}
