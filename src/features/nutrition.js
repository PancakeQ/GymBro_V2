import { TAIWAN_FITNESS_FOODS } from "../data/foods.js";
import { STORAGE_KEYS, safeSaveStorage, savePrefs } from "../core/storage.js";
import { escapeHtml, getTodayISO } from "../core/metrics.js";
import { showToast } from "../ui/toast.js";
import { openConfirmDeleteModal } from "../ui/modal.js";
import { bindLongPress } from "../ui/gestures.js";
import { iconHtml } from "../ui/icons.js";

export function initNutritionModule(ctx) {
  const { state, onGotoBody, onDataChanged } = ctx;
  let currentNutTargets = { targetKcal: 2300, proteinG: 150, fatG: 64, carbsG: 280 };
  let refreshFoodSearchResults = null;
  let openFoodPortionModal = null;

  function getLatestBodyWeight() {
    if (Array.isArray(state.bodyLogs) && state.bodyLogs.length) {
      const sorted = [...state.bodyLogs].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      const w = parseFloat(sorted[0].weight);
      if (!isNaN(w) && w > 0) return w;
    }
    return 75;
  }

  function normalizePresetKey(name) {
    return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function findPresetIndexByName(name) {
    const key = normalizePresetKey(name);
    return state.nutritionPresets.findIndex((p) => normalizePresetKey(p.name) === key);
  }

  function parseBaseUnitSpec(unitStr, nameStr) {
    const text = `${unitStr || ""} ${nameStr || ""}`;
    const m = text.match(/(\d+(?:\.\d+)?)\s*(ml|g)\b/i);
    if (m) {
      const qty = parseFloat(m[1]);
      if (!isNaN(qty) && qty > 0) return { baseQty: qty, unitType: m[2].toLowerCase() };
    }
    return null;
  }

  function updateNutritionCalc() {
    const weight = getLatestBodyWeight();
    const hiddenWeightEl = document.getElementById("nut-weight");
    if (hiddenWeightEl) hiddenWeightEl.value = String(weight);
    const weightDispEl = document.getElementById("nut-weight-display");
    if (weightDispEl) weightDispEl.textContent = `${weight.toFixed(1)} kg`;

    const actEl = document.getElementById("nut-activity");
    const defEl = document.getElementById("nut-deficit");
    const activity = actEl ? parseFloat(actEl.value) || 1.45 : state.prefs.nutActivity || 1.45;
    const delta = defEl ? parseInt(defEl.value, 10) || 0 : state.prefs.nutDeficit ?? -200;

    state.prefs.nutActivity = activity;
    state.prefs.nutDeficit = delta;
    savePrefs(state.prefs);

    const hCm = parseFloat(state.prefs.profile.heightCm) || 175;
    const ageY = parseFloat(state.prefs.profile.age) || 30;
    const genderOffset = state.prefs.profile.gender === "female" ? -161 : 5;
    const bmr = Math.round(10 * weight + 6.25 * hCm - 5 * ageY + genderOffset);
    const tdee = Math.round(bmr * activity);
    const targetKcal = Math.max(1200, tdee + delta);

    const proteinG = Math.round(weight * 2.0);
    const fatG = Math.round(weight * 0.85);
    const remainingKcal = Math.max(0, targetKcal - (proteinG * 4 + fatG * 9));
    const carbsG = Math.round(remainingKcal / 4);
    currentNutTargets = { targetKcal, proteinG, fatG, carbsG };

    let deltaText = "0 kcal (維持體重)";
    if (delta > 0) deltaText = `+${delta} kcal (增肌)`;
    else if (delta <= -100 && delta >= -250) deltaText = `${delta} kcal (Recomp)`;
    else if (delta < -250) deltaText = `${delta} kcal (加速減脂)`;
    else if (delta < 0) deltaText = `${delta} kcal (微幅減脂)`;

    const lblEl = document.getElementById("deficit-label");
    if (lblEl) lblEl.textContent = deltaText;
    const bmrEl = document.getElementById("bmr-val");
    if (bmrEl) bmrEl.textContent = `${bmr.toLocaleString()} kcal`;
    const tdeeEl = document.getElementById("tdee-val");
    if (tdeeEl) tdeeEl.textContent = `${tdee.toLocaleString()} kcal`;
    const tkEl = document.getElementById("target-kcal-val");
    if (tkEl) tkEl.textContent = `${targetKcal.toLocaleString()} kcal`;
    const mpEl = document.getElementById("macro-p");
    if (mpEl) mpEl.textContent = `${proteinG} g`;
    const mfEl = document.getElementById("macro-f");
    if (mfEl) mfEl.textContent = `${fatG} g`;
    const mcEl = document.getElementById("macro-c");
    if (mcEl) mcEl.textContent = `${carbsG} g`;
    const sumEl = document.getElementById("nut-tdee-summary");
    if (sumEl) sumEl.textContent = `目標 ${targetKcal.toLocaleString()} kcal · 蛋白 ${proteinG} g · ${deltaText}`;

    renderNutritionLogs();
  }

  function addNutritionEntry({ date, name, kcal, prot, carbs, fat }) {
    const entryDate = date || document.getElementById("log-date")?.value || getTodayISO();
    const entry = {
      id: "nut-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      date: entryDate,
      name: (name || "").trim() || "飲食紀錄",
      kcal: Math.round((parseFloat(kcal) || 0) * 10) / 10,
      prot: Math.round((parseFloat(prot) || 0) * 10) / 10,
      carbs: carbs !== undefined && carbs !== "" && carbs !== null && !isNaN(parseFloat(carbs)) ? Math.round(parseFloat(carbs) * 10) / 10 : null,
      fat: fat !== undefined && fat !== "" && fat !== null && !isNaN(parseFloat(fat)) ? Math.round(parseFloat(fat) * 10) / 10 : null
    };
    state.nutritionLogs.unshift(entry);
    safeSaveStorage(STORAGE_KEYS.nutritionLogs, state.nutritionLogs);
    renderNutritionLogs();
    onDataChanged?.();
    showToast(`已加入「${entry.name}」+${entry.kcal} kcal · P ${entry.prot}g`, {
      undoLabel: "復原",
      durationMs: 4000,
      onUndo: () => {
        const idx = state.nutritionLogs.findIndex((x) => x.id === entry.id);
        if (idx !== -1) {
          state.nutritionLogs.splice(idx, 1);
          safeSaveStorage(STORAGE_KEYS.nutritionLogs, state.nutritionLogs);
          renderNutritionLogs();
          onDataChanged?.();
        }
      }
    });
  }

  function renderNutritionPresets() {
    const grid = document.getElementById("nut-presets-grid");
    if (!grid) return;
    if (!state.nutritionPresets.length) {
      grid.innerHTML = `<div class="col-span-2 sm:col-span-3 text-xs text-muted py-2">尚無常用快捷</div>`;
      return;
    }
    grid.innerHTML = state.nutritionPresets
      .map((p, idx) => {
        const optMacro = p.carbs || p.fat ? ` · ${p.carbs ? `C${p.carbs}` : ""}${p.carbs && p.fat ? "/" : ""}${p.fat ? `F${p.fat}` : ""}` : "";
        return `
          <div class="relative group">
            <button type="button" data-preset-idx="${idx}" class="nut-preset-tap longpress-card ripple-host w-full min-h-[54px] text-left gb-tile hover:opacity-90 pl-3.5 pr-10 py-2.5 select-none">
              <div class="text-sm font-bold text-ink truncate">${escapeHtml(p.name)}</div>
              <div class="text-xs text-muted tabular-nums truncate mt-0.5">${p.kcal} kcal · <span class="text-done font-semibold">P${p.prot}g</span>${optMacro}</div>
            </button>
            <button type="button" data-preset-del="${idx}" aria-label="刪除快捷 ${escapeHtml(p.name)}" title="移除此快捷" class="nut-preset-del absolute top-1 right-1 w-9 h-9 rounded-full text-muted hover:text-danger flex items-center justify-center">${iconHtml("close", "w-3.5 h-3.5")}</button>
          </div>
        `;
      })
      .join("");

    grid.querySelectorAll(".nut-preset-tap").forEach((btn) => {
      let suppressNextClick = false;
      let clearTimer = null;
      const scheduleReset = () => {
        if (clearTimer) clearTimeout(clearTimer);
        clearTimer = setTimeout(() => {
          suppressNextClick = false;
          clearTimer = null;
        }, 350);
      };
      bindLongPress(
        btn,
        () => {
          suppressNextClick = true;
          if (clearTimer) {
            clearTimeout(clearTimer);
            clearTimer = null;
          }
          const p = state.nutritionPresets[parseInt(btn.dataset.presetIdx, 10)];
          if (p && typeof openFoodPortionModal === "function") openFoodPortionModal(p);
        },
        () => state.prefs.holdMs
      );
      btn.addEventListener("pointerup", () => {
        if (suppressNextClick) scheduleReset();
      });
      btn.addEventListener("pointercancel", () => {
        if (suppressNextClick) scheduleReset();
      });
      btn.addEventListener("click", () => {
        if (suppressNextClick) {
          suppressNextClick = false;
          if (clearTimer) {
            clearTimeout(clearTimer);
            clearTimer = null;
          }
          return;
        }
        const p = state.nutritionPresets[parseInt(btn.dataset.presetIdx, 10)];
        if (p) addNutritionEntry({ name: p.name, kcal: p.kcal, prot: p.prot, carbs: p.carbs, fat: p.fat });
      });
    });

    grid.querySelectorAll(".nut-preset-del").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.presetDel, 10);
        const removed = state.nutritionPresets[idx];
        if (!removed) return;
        state.nutritionPresets.splice(idx, 1);
        safeSaveStorage(STORAGE_KEYS.nutritionPresets, state.nutritionPresets);
        renderNutritionPresets();
        refreshFoodSearchResults?.();
        showToast(`已移除快捷「${removed.name}」`, {
          undoLabel: "復原",
          durationMs: 4000,
          onUndo: () => {
            state.nutritionPresets.splice(idx, 0, removed);
            safeSaveStorage(STORAGE_KEYS.nutritionPresets, state.nutritionPresets);
            renderNutritionPresets();
            refreshFoodSearchResults?.();
          }
        });
      });
    });
  }

  function renderNutritionLogs() {
    const selectedDate = document.getElementById("log-date")?.value || getTodayISO();
    const dayItems = [];
    state.nutritionLogs.forEach((item, rawIdx) => {
      if (item.date === selectedDate) dayItems.push({ item, rawIdx });
    });

    let sumKcal = 0;
    let sumProt = 0;
    let sumCarbs = 0;
    let sumFat = 0;
    let hasOptMacro = false;

    dayItems.forEach(({ item }) => {
      sumKcal += parseFloat(item.kcal) || 0;
      sumProt += parseFloat(item.prot) || 0;
      if (item.carbs !== null && item.carbs !== undefined && item.carbs !== "" && !isNaN(parseFloat(item.carbs))) {
        sumCarbs += parseFloat(item.carbs);
        hasOptMacro = true;
      }
      if (item.fat !== null && item.fat !== undefined && item.fat !== "" && !isNaN(parseFloat(item.fat))) {
        sumFat += parseFloat(item.fat);
        hasOptMacro = true;
      }
    });

    sumKcal = Math.round(sumKcal);
    sumProt = Math.round(sumProt * 10) / 10;
    sumCarbs = Math.round(sumCarbs * 10) / 10;
    sumFat = Math.round(sumFat * 10) / 10;

    const { targetKcal, proteinG, carbsG, fatG } = currentNutTargets;
    const kcalPct = Math.min(100, Math.round((sumKcal / Math.max(1, targetKcal)) * 100));
    const protPct = Math.min(100, Math.round((sumProt / Math.max(1, proteinG)) * 100));
    const kcalDiff = targetKcal - sumKcal;
    const protDiff = Math.round((proteinG - sumProt) * 10) / 10;

    const ktEl = document.getElementById("nut-prog-kcal-text");
    const kbEl = document.getElementById("nut-prog-kcal-bar");
    if (ktEl) ktEl.textContent = `${sumKcal.toLocaleString()} / ${targetKcal.toLocaleString()} kcal`;
    if (kbEl) {
      kbEl.style.width = `${kcalPct}%`;
      kbEl.className =
        kcalDiff < 0
          ? "h-full bg-warn rounded-full transition-[width] duration-300"
          : "h-full bg-gradient-to-r from-accent to-highlight rounded-full transition-[width] duration-300";
    }

    const ptEl = document.getElementById("nut-prog-prot-text");
    const pbEl = document.getElementById("nut-prog-prot-bar");
    if (ptEl) ptEl.textContent = `${sumProt} / ${proteinG} g`;
    if (pbEl) pbEl.style.width = `${protPct}%`;

    const optWrap = document.getElementById("nut-prog-optional-macros");
    if (optWrap) {
      if (hasOptMacro && (sumCarbs > 0 || sumFat > 0)) {
        optWrap.classList.remove("hidden");
        const cp = document.getElementById("nut-prog-carbs-pill");
        const fp = document.getElementById("nut-prog-fat-pill");
        if (cp) cp.textContent = `碳水 ${sumCarbs} / ${carbsG} g`;
        if (fp) fp.textContent = `脂肪 ${sumFat} / ${fatG} g`;
      } else {
        optWrap.classList.add("hidden");
      }
    }

    const dayTitleEl = document.getElementById("nut-day-entries-title");
    const dayCountEl = document.getElementById("nut-day-entries-count");
    const dayListEl = document.getElementById("nut-day-entries");
    if (dayTitleEl) dayTitleEl.textContent = `${selectedDate} 飲食明細`;
    if (dayCountEl) dayCountEl.textContent = `${dayItems.length} 筆`;
    if (dayListEl) {
      if (!dayItems.length) {
        dayListEl.innerHTML = `<div class="text-xs text-muted py-2">尚無紀錄</div>`;
      } else {
        dayListEl.innerHTML = dayItems
          .map(({ item, rawIdx }) => {
            const label = item.name || "飲食紀錄";
            const optStr = [
              item.carbs !== null && item.carbs !== undefined && item.carbs !== "" ? `C ${item.carbs}g` : "",
              item.fat !== null && item.fat !== undefined && item.fat !== "" ? `F ${item.fat}g` : ""
            ]
              .filter(Boolean)
              .join(" · ");
            return `
              <div class="flex items-center justify-between gap-2 gb-tile px-3.5 py-2.5 text-xs">
                <div class="min-w-0">
                  <div class="font-semibold text-ink truncate">${escapeHtml(label)}</div>
                  <div class="text-[11px] text-muted tabular-nums mt-0.5">
                    <span class="text-accent font-semibold">${escapeHtml(String(item.kcal))} kcal</span>
                    · <span class="text-done font-semibold">P ${escapeHtml(String(item.prot))}g</span>
                    ${optStr ? ` · ${escapeHtml(optStr)}` : ""}
                  </div>
                </div>
                <button type="button" data-nut-entry-del="${rawIdx}" aria-label="刪除 ${escapeHtml(label)}" class="nut-entry-del-btn w-9 h-9 rounded-full bg-surface text-muted hover:text-danger flex items-center justify-center shrink-0">
                  ${iconHtml("close", "w-3.5 h-3.5")}
                </button>
              </div>
            `;
          })
          .join("");

        dayListEl.querySelectorAll(".nut-entry-del-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const idx = parseInt(btn.dataset.nutEntryDel, 10);
            const removed = state.nutritionLogs[idx];
            if (!removed) return;
            state.nutritionLogs.splice(idx, 1);
            safeSaveStorage(STORAGE_KEYS.nutritionLogs, state.nutritionLogs);
            renderNutritionLogs();
            onDataChanged?.();
            showToast(`已刪除「${removed.name || "飲食紀錄"}」`, {
              undoLabel: "復原",
              durationMs: 4000,
              onUndo: () => {
                state.nutritionLogs.splice(idx, 0, removed);
                safeSaveStorage(STORAGE_KEYS.nutritionLogs, state.nutritionLogs);
                renderNutritionLogs();
                onDataChanged?.();
              }
            });
          });
        });
      }
    }

    const clearBtn = document.getElementById("nut-clear-all-btn");
    if (clearBtn) clearBtn.classList.toggle("hidden", state.nutritionLogs.length === 0);

    const list = document.getElementById("nut-log-list");
    if (!list) return;
    if (!state.nutritionLogs.length) {
      list.innerHTML = `<div class="text-xs text-muted">尚無飲食紀錄。</div>`;
      return;
    }

    const byDate = new Map();
    state.nutritionLogs.forEach((it) => {
      const d = it.date || "未知日期";
      if (!byDate.has(d)) byDate.set(d, { date: d, count: 0, kcal: 0, prot: 0 });
      const g = byDate.get(d);
      g.count += 1;
      g.kcal += parseFloat(it.kcal) || 0;
      g.prot += parseFloat(it.prot) || 0;
    });
    const sortedDays = Array.from(byDate.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 14);

    list.innerHTML = sortedDays
      .map((g) => {
        const isSel = g.date === selectedDate;
        return `
          <button type="button" data-nut-day-pick="${escapeHtml(g.date)}" class="nut-day-pick-btn w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl text-xs tabular-nums ${
            isSel ? "gb-pill-accent text-ink" : "bg-elevated text-muted hover:text-ink"
          }">
            <div class="flex items-center gap-2">
              <span class="font-semibold text-ink">${escapeHtml(g.date)}</span>
              <span class="text-[11px] text-muted">${g.count} 筆</span>
            </div>
            <div class="flex items-center gap-2.5">
              <span class="text-accent font-semibold">${Math.round(g.kcal).toLocaleString()} kcal</span>
              <span class="text-done font-semibold">P ${Math.round(g.prot * 10) / 10}g</span>
            </div>
          </button>
        `;
      })
      .join("");

    list.querySelectorAll(".nut-day-pick-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ld = document.getElementById("log-date");
        if (ld) ld.value = btn.dataset.nutDayPick;
        renderNutritionLogs();
      });
    });
  }

  // Bind TDEE Controls
  const actEl = document.getElementById("nut-activity");
  const defEl = document.getElementById("nut-deficit");
  if (actEl) actEl.value = String(state.prefs.nutActivity || 1.45);
  if (defEl) defEl.value = String(state.prefs.nutDeficit ?? -200);
  [actEl, defEl].forEach((el) => el?.addEventListener("input", updateNutritionCalc));

  const toggleBtn = document.getElementById("nut-tdee-toggle");
  const tdeeBody = document.getElementById("nut-tdee-body");
  const tdeeChev = document.getElementById("nut-tdee-chevron");
  toggleBtn?.addEventListener("click", () => {
    const isOpen = !tdeeBody.classList.contains("hidden");
    tdeeBody.classList.toggle("hidden", isOpen);
    toggleBtn.setAttribute("aria-expanded", isOpen ? "false" : "true");
    if (tdeeChev) tdeeChev.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
  });

  document.getElementById("nut-goto-body-btn")?.addEventListener("click", () => onGotoBody?.());
  document.getElementById("log-date")?.addEventListener("change", renderNutritionLogs);

  document.getElementById("add-nut-log-btn")?.addEventListener("click", () => {
    const nameEl = document.getElementById("log-food-name");
    const kcalEl = document.getElementById("log-kcal");
    const protEl = document.getElementById("log-prot");
    const carbsEl = document.getElementById("log-carbs");
    const fatEl = document.getElementById("log-fat");
    const kcal = parseFloat(kcalEl?.value);
    const prot = parseFloat(protEl?.value);
    if ((isNaN(kcal) || kcal <= 0) && (isNaN(prot) || prot <= 0)) {
      showToast("請至少輸入熱量或蛋白質數值");
      kcalEl?.focus();
      return;
    }
    addNutritionEntry({
      date: document.getElementById("log-date")?.value,
      name: nameEl?.value,
      kcal: isNaN(kcal) ? 0 : kcal,
      prot: isNaN(prot) ? 0 : prot,
      carbs: carbsEl?.value,
      fat: fatEl?.value
    });
    if (nameEl) nameEl.value = "";
    if (kcalEl) kcalEl.value = "";
    if (protEl) protEl.value = "";
    if (carbsEl) carbsEl.value = "";
    if (fatEl) fatEl.value = "";
  });

  document.getElementById("nut-clear-all-btn")?.addEventListener("click", () => {
    openConfirmDeleteModal(
      "清除全部飲食紀錄",
      `確定要清除全部 ${state.nutritionLogs.length} 筆飲食紀錄嗎？清除後無法復原。`,
      () => {
        state.nutritionLogs = [];
        safeSaveStorage(STORAGE_KEYS.nutritionLogs, state.nutritionLogs);
        renderNutritionLogs();
        onDataChanged?.();
      }
    );
  });

  // Custom Preset Modal
  (function bindNutPresetModal() {
    const modal = document.getElementById("nut-preset-modal");
    const openBtn = document.getElementById("nut-preset-add-btn");
    const closeBtn = document.getElementById("nut-preset-close-btn");
    const saveBtn = document.getElementById("nut-preset-save-btn");
    if (!modal) return;
    const closeModal = () => modal.classList.add("hidden");
    openBtn?.addEventListener("click", () => {
      modal.classList.remove("hidden");
      setTimeout(() => document.getElementById("preset-food-name")?.focus(), 60);
    });
    closeBtn?.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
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
        closeModal();
      } else if (inputFocused && !e.target.closest("input, textarea, select, button, label")) {
        activeEl.blur();
      }
    });
    saveBtn?.addEventListener("click", () => {
      const nameEl = document.getElementById("preset-food-name");
      const kcalEl = document.getElementById("preset-food-kcal");
      const protEl = document.getElementById("preset-food-prot");
      const carbsEl = document.getElementById("preset-food-carbs");
      const fatEl = document.getElementById("preset-food-fat");
      const name = (nameEl?.value || "").trim();
      const kcal = parseFloat(kcalEl?.value);
      const prot = parseFloat(protEl?.value);
      if (!name) { showToast("請輸入快捷名稱"); nameEl?.focus(); return; }
      if (findPresetIndexByName(name) !== -1) { showToast(`「${name}」已在常用快捷中`); nameEl?.focus(); return; }
      if (isNaN(kcal) && isNaN(prot)) { showToast("請輸入熱量或蛋白質"); kcalEl?.focus(); return; }
      if ((!isNaN(kcal) && kcal < 0) || (!isNaN(prot) && prot < 0)) { showToast("數值不可為負數"); return; }
      state.nutritionPresets.push({
        id: "preset-" + Date.now(),
        name,
        kcal: Math.round((isNaN(kcal) ? 0 : kcal) * 10) / 10,
        prot: Math.round((isNaN(prot) ? 0 : prot) * 10) / 10,
        carbs: carbsEl?.value !== "" && !isNaN(parseFloat(carbsEl.value)) ? Math.round(parseFloat(carbsEl.value) * 10) / 10 : null,
        fat: fatEl?.value !== "" && !isNaN(parseFloat(fatEl.value)) ? Math.round(parseFloat(fatEl.value) * 10) / 10 : null
      });
      safeSaveStorage(STORAGE_KEYS.nutritionPresets, state.nutritionPresets);
      renderNutritionPresets();
      if (nameEl) nameEl.value = "";
      if (kcalEl) kcalEl.value = "";
      if (protEl) protEl.value = "";
      if (carbsEl) carbsEl.value = "";
      if (fatEl) fatEl.value = "";
      closeModal();
    });
  })();

  // Portion Stepper Sheet
  (function bindFoodPortionModal() {
    const modal = document.getElementById("food-portion-modal");
    const closeBtn = document.getElementById("portion-close-btn");
    const nameEl = document.getElementById("portion-food-name");
    const baseEl = document.getElementById("portion-food-base");
    const modeWrap = document.getElementById("portion-mode-wrap");
    const modeServBtn = document.getElementById("portion-mode-serving");
    const modeGramBtn = document.getElementById("portion-mode-gram");
    const amtInp = document.getElementById("portion-amount-input");
    const suffixEl = document.getElementById("portion-unit-suffix");
    const bigMinusBtn = document.getElementById("portion-step-big-minus");
    const smMinusBtn = document.getElementById("portion-step-sm-minus");
    const smPlusBtn = document.getElementById("portion-step-sm-plus");
    const bigPlusBtn = document.getElementById("portion-step-big-plus");
    const chipsEl = document.getElementById("portion-quick-chips");
    const prevKcalEl = document.getElementById("portion-prev-kcal");
    const prevProtEl = document.getElementById("portion-prev-prot");
    const prevCarbsEl = document.getElementById("portion-prev-carbs");
    const prevFatEl = document.getElementById("portion-prev-fat");
    const confirmBtn = document.getElementById("portion-confirm-btn");
    if (!modal || !amtInp) return;

    let activeFood = null;
    let unitSpec = null;
    let mode = "serving";

    function getMultiplier() {
      const val = parseFloat(amtInp.value);
      if (isNaN(val) || val <= 0) return 0;
      if (mode === "gram" && unitSpec) return val / unitSpec.baseQty;
      return val;
    }

    function updatePreview() {
      if (!activeFood) return;
      const mult = getMultiplier();
      const k = Math.round((parseFloat(activeFood.kcal) || 0) * mult);
      const p = Math.round((parseFloat(activeFood.prot) || 0) * mult * 10) / 10;
      const hasC = activeFood.carbs !== null && activeFood.carbs !== undefined && activeFood.carbs !== "";
      const hasF = activeFood.fat !== null && activeFood.fat !== undefined && activeFood.fat !== "";
      const c = hasC ? Math.round((parseFloat(activeFood.carbs) || 0) * mult * 10) / 10 : null;
      const fa = hasF ? Math.round((parseFloat(activeFood.fat) || 0) * mult * 10) / 10 : null;
      if (prevKcalEl) prevKcalEl.textContent = `${k.toLocaleString()}`;
      if (prevProtEl) prevProtEl.textContent = `${p}g`;
      if (prevCarbsEl) prevCarbsEl.textContent = c !== null ? `${c}g` : "--";
      if (prevFatEl) prevFatEl.textContent = fa !== null ? `${fa}g` : "--";
    }

    function renderModeUI() {
      const isGram = mode === "gram" && !!unitSpec;
      if (modeServBtn && modeGramBtn) {
        modeServBtn.className = !isGram
          ? "py-2 rounded-full font-bold bg-accent text-accent-ink"
          : "py-2 rounded-full font-semibold text-muted hover:text-ink";
        modeGramBtn.className = isGram
          ? "py-2 rounded-full font-bold bg-accent text-accent-ink"
          : "py-2 rounded-full font-semibold text-muted hover:text-ink";
      }
      if (isGram) {
        const u = unitSpec.unitType;
        if (suffixEl) suffixEl.textContent = u;
        amtInp.step = "5";
        amtInp.min = "1";
        if (bigMinusBtn) bigMinusBtn.textContent = "-50";
        if (smMinusBtn) smMinusBtn.textContent = "-10";
        if (smPlusBtn) smPlusBtn.textContent = "+10";
        if (bigPlusBtn) bigPlusBtn.textContent = "+50";
        const presets = u === "ml" ? [150, 250, 350, 500] : [50, 100, 150, 200];
        if (chipsEl) {
          chipsEl.innerHTML = presets
            .map((v) => `<button type="button" data-pchip="${v}" class="portion-chip-btn min-h-[36px] rounded-full bg-elevated border-0 text-ink font-semibold">${v}${u}</button>`)
            .join("");
        }
      } else {
        if (suffixEl) suffixEl.textContent = "份";
        amtInp.step = "0.05";
        amtInp.min = "0.05";
        if (bigMinusBtn) bigMinusBtn.textContent = "-0.3";
        if (smMinusBtn) smMinusBtn.textContent = "-0.1";
        if (smPlusBtn) smPlusBtn.textContent = "+0.1";
        if (bigPlusBtn) bigPlusBtn.textContent = "+0.3";
        if (chipsEl) {
          chipsEl.innerHTML = [0.5, 1, 1.5, 2]
            .map((v) => `<button type="button" data-pchip="${v}" class="portion-chip-btn min-h-[36px] rounded-full bg-elevated border-0 text-ink font-semibold">${v}×</button>`)
            .join("");
        }
      }
      chipsEl?.querySelectorAll(".portion-chip-btn").forEach((b) => {
        b.addEventListener("click", () => {
          amtInp.value = b.dataset.pchip;
          updatePreview();
        });
      });
      updatePreview();
    }

    function stepAmount(delta) {
      const cur = parseFloat(amtInp.value) || 0;
      const minVal = mode === "gram" ? 5 : 0.1;
      const next = Math.max(minVal, Math.round((cur + delta) * 100) / 100);
      amtInp.value = String(next);
      updatePreview();
    }

    bigMinusBtn?.addEventListener("click", () => stepAmount(mode === "gram" ? -50 : -0.3));
    smMinusBtn?.addEventListener("click", () => stepAmount(mode === "gram" ? -10 : -0.1));
    smPlusBtn?.addEventListener("click", () => stepAmount(mode === "gram" ? 10 : 0.1));
    bigPlusBtn?.addEventListener("click", () => stepAmount(mode === "gram" ? 50 : 0.3));
    amtInp.addEventListener("input", updatePreview);

    modeServBtn?.addEventListener("click", () => {
      if (mode === "serving") return;
      const mult = getMultiplier() || 1;
      mode = "serving";
      amtInp.value = String(Math.round(mult * 100) / 100);
      renderModeUI();
    });
    modeGramBtn?.addEventListener("click", () => {
      if (mode === "gram" || !unitSpec) return;
      const mult = getMultiplier() || 1;
      mode = "gram";
      amtInp.value = String(Math.round(mult * unitSpec.baseQty));
      renderModeUI();
    });

    const closeModal = () => {
      modal.classList.add("hidden");
      activeFood = null;
    };
    closeBtn?.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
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
        closeModal();
      } else if (inputFocused && !e.target.closest("input, textarea, select, button, label")) {
        activeEl.blur();
      }
    });

    confirmBtn?.addEventListener("click", () => {
      if (!activeFood) return;
      const mult = getMultiplier();
      if (mult <= 0) {
        showToast("請輸入大於 0 的份量");
        amtInp.focus();
        return;
      }
      const rawVal = parseFloat(amtInp.value);
      let label = activeFood.name;
      if (mode === "gram" && unitSpec) {
        label = `${activeFood.name} (${Math.round(rawVal)}${unitSpec.unitType})`;
      } else if (Math.abs(mult - 1) > 0.001) {
        label = `${activeFood.name} (${Math.round(mult * 100) / 100}×)`;
      }
      const hasC = activeFood.carbs !== null && activeFood.carbs !== undefined && activeFood.carbs !== "";
      const hasF = activeFood.fat !== null && activeFood.fat !== undefined && activeFood.fat !== "";
      addNutritionEntry({
        name: label,
        kcal: Math.round((parseFloat(activeFood.kcal) || 0) * mult),
        prot: Math.round((parseFloat(activeFood.prot) || 0) * mult * 10) / 10,
        carbs: hasC ? Math.round((parseFloat(activeFood.carbs) || 0) * mult * 10) / 10 : null,
        fat: hasF ? Math.round((parseFloat(activeFood.fat) || 0) * mult * 10) / 10 : null
      });
      closeModal();
    });

    openFoodPortionModal = (food) => {
      activeFood = food;
      unitSpec = parseBaseUnitSpec(food.unit, food.name);
      mode = "serving";
      if (nameEl) nameEl.textContent = food.name || "調整份量";
      if (baseEl) baseEl.textContent = `基準：${food.unit || "1 份"} · ${food.kcal} kcal · P${food.prot}g`;
      if (modeWrap) {
        if (unitSpec) {
          modeWrap.classList.remove("hidden");
          if (modeGramBtn) modeGramBtn.textContent = unitSpec.unitType === "ml" ? "按毫升 (ml)" : "按克數 (g)";
        } else {
          modeWrap.classList.add("hidden");
        }
      }
      amtInp.value = "1";
      renderModeUI();
      modal.classList.remove("hidden");
    };
  })();

  // Taiwan Food Library + Custom Food Combos Search Modal
  (function bindFoodSearchModal() {
    const modal = document.getElementById("food-search-modal");
    const openBtn = document.getElementById("nut-food-search-open-btn");
    const closeBtn = document.getElementById("food-search-close-btn");
    const comboOpenBtn = document.getElementById("food-combo-open-btn");
    const searchInp = document.getElementById("food-search-input");
    const listEl = document.getElementById("food-search-list");
    const countEl = document.getElementById("food-lib-count");
    if (!modal || !listEl) return;

    let activeCat = "all";

    function computeComboTotals(combo) {
      let kcal = 0;
      let prot = 0;
      let carbs = 0;
      let fat = 0;
      const parts = [];
      (combo.items || []).forEach((it) => {
        const mult = parseFloat(it.qty) || 1;
        kcal += (parseFloat(it.kcal) || 0) * mult;
        prot += (parseFloat(it.prot) || 0) * mult;
        carbs += (parseFloat(it.carbs) || 0) * mult;
        fat += (parseFloat(it.fat) || 0) * mult;
        parts.push(`${it.name}×${mult}`);
      });
      return {
        id: combo.id,
        isCombo: true,
        name: combo.name,
        cat: "我的組合",
        unit: "1 組",
        summary: parts.join(" + "),
        kcal: Math.round(kcal),
        prot: Math.round(prot * 10) / 10,
        carbs: Math.round(carbs * 10) / 10,
        fat: Math.round(fat * 10) / 10,
        items: combo.items || []
      };
    }

    function updateFoodLibCount() {
      const combosCount = Array.isArray(state.foodCombos) ? state.foodCombos.length : 0;
      if (countEl) {
        countEl.textContent = combosCount > 0 ? `(${TAIWAN_FITNESS_FOODS.length} + ${combosCount}組合)` : `(${TAIWAN_FITNESS_FOODS.length} 筆)`;
      }
    }
    updateFoodLibCount();

    function renderFoodResults() {
      updateFoodLibCount();
      const q = (searchInp?.value || "").trim().toLowerCase();
      const comboFoods = (state.foodCombos || []).map(computeComboTotals);

      let filtered = [];
      if (activeCat === "__combos__") {
        filtered = comboFoods.filter((c) => !q || c.name.toLowerCase().includes(q) || c.summary.toLowerCase().includes(q));
      } else if (activeCat === "all") {
        const matchedCombos = comboFoods.filter((c) => !q || c.name.toLowerCase().includes(q) || c.summary.toLowerCase().includes(q));
        const matchedSingles = TAIWAN_FITNESS_FOODS.filter(
          (f) => !q || f.name.toLowerCase().includes(q) || f.cat.toLowerCase().includes(q) || f.unit.toLowerCase().includes(q) || (f.tags || "").toLowerCase().includes(q)
        );
        filtered = [...matchedCombos, ...matchedSingles];
      } else {
        filtered = TAIWAN_FITNESS_FOODS.filter((f) => {
          if (f.cat !== activeCat) return false;
          if (q && !f.name.toLowerCase().includes(q) && !f.cat.toLowerCase().includes(q) && !f.unit.toLowerCase().includes(q) && !(f.tags || "").toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });
      }

      if (!filtered.length) {
        listEl.innerHTML =
          activeCat === "__combos__" && !q
            ? `<div class="text-xs text-muted text-center py-6 space-y-2"><div>尚未建立任何食物組合</div><button type="button" id="food-combo-empty-create" class="px-4 py-1.5 rounded-full bg-done text-done-ink font-bold">+ 建立第一個組合</button></div>`
            : `<div class="text-xs text-muted text-center py-6">找不到符合「${escapeHtml(q)}」的食物，可直接關閉並手動輸入。</div>`;
        document.getElementById("food-combo-empty-create")?.addEventListener("click", () => openFoodComboModal(null));
        return;
      }

      listEl.innerHTML = filtered
        .map((f, idx) => {
          const isSaved = findPresetIndexByName(f.name) !== -1;
          const badgeCls = f.isCombo ? "gb-pill-done font-bold" : "bg-surface text-muted";
          const subLine = f.isCombo
            ? `${escapeHtml(f.summary || "自訂組合")} · <span class="text-accent font-semibold">${f.kcal} kcal</span> · <span class="text-done font-semibold">P${f.prot}g</span> · C${f.carbs}g · F${f.fat}g`
            : `${escapeHtml(f.unit)} · <span class="text-accent font-semibold">${f.kcal} kcal</span> · <span class="text-done font-semibold">P${f.prot}g</span> · C${f.carbs}g · F${f.fat}g`;
          return `
            <div data-fitem="${idx}" role="button" tabindex="0" class="food-row-item flex items-center justify-between gap-2 gb-tile hover:opacity-90 px-3.5 py-2.5 text-xs cursor-pointer">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="font-bold text-ink truncate">${escapeHtml(f.name)}</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] shrink-0 ${badgeCls}">${escapeHtml(f.cat)}</span>
                </div>
                <div class="text-[11px] text-muted tabular-nums mt-0.5 truncate">
                  ${subLine}
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                ${
                  f.isCombo
                    ? `<button type="button" data-fcombo-edit="${escapeHtml(f.id)}" aria-label="編輯組合 ${escapeHtml(f.name)}" class="food-combo-edit-btn w-9 h-9 rounded-full bg-surface text-muted hover:text-accent flex items-center justify-center">${iconHtml("edit", "w-3.5 h-3.5")}</button>`
                    : ""
                }
                <button type="button" data-fsave="${idx}" aria-pressed="${isSaved ? "true" : "false"}" aria-label="${isSaved ? "從常用快捷移除" : "存成常用快捷"}" class="food-save-preset-btn w-9 h-9 rounded-full flex items-center justify-center ${isSaved ? "gb-pill-warn" : "bg-surface text-muted hover:text-warn"}">${iconHtml(isSaved ? "star-fill" : "star", "w-4 h-4")}</button>
                <button type="button" data-fadd="${idx}" class="food-quick-add-btn ripple-host min-h-[34px] px-3 rounded-full bg-accent text-accent-ink font-bold">+1×</button>
              </div>
            </div>
          `;
        })
        .join("");

      listEl.querySelectorAll(".food-row-item").forEach((row) => {
        const triggerOpen = () => {
          const f = filtered[parseInt(row.dataset.fitem, 10)];
          if (f && typeof openFoodPortionModal === "function") openFoodPortionModal(f);
        };
        row.addEventListener("click", triggerOpen);
        row.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          triggerOpen();
        });
      });

      listEl.querySelectorAll(".food-combo-edit-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const combo = (state.foodCombos || []).find((c) => c.id === btn.dataset.fcomboEdit);
          if (combo) openFoodComboModal(combo);
        });
      });

      listEl.querySelectorAll(".food-quick-add-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const f = filtered[parseInt(btn.dataset.fadd, 10)];
          if (f) addNutritionEntry({ name: f.name, kcal: f.kcal, prot: f.prot, carbs: f.carbs, fat: f.fat });
        });
      });

      listEl.querySelectorAll(".food-save-preset-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const f = filtered[parseInt(btn.dataset.fsave, 10)];
          if (!f) return;
          const existingIdx = findPresetIndexByName(f.name);
          if (existingIdx !== -1) {
            const removed = state.nutritionPresets[existingIdx];
            state.nutritionPresets.splice(existingIdx, 1);
            safeSaveStorage(STORAGE_KEYS.nutritionPresets, state.nutritionPresets);
            renderNutritionPresets();
            renderFoodResults();
            showToast(`已從常用快捷移除「${removed.name}」`, {
              undoLabel: "復原",
              durationMs: 4000,
              onUndo: () => {
                state.nutritionPresets.splice(existingIdx, 0, removed);
                safeSaveStorage(STORAGE_KEYS.nutritionPresets, state.nutritionPresets);
                renderNutritionPresets();
                renderFoodResults();
              }
            });
            return;
          }
          state.nutritionPresets.push({
            id: "preset-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5),
            name: f.name,
            unit: f.unit,
            kcal: f.kcal,
            prot: f.prot,
            carbs: f.carbs,
            fat: f.fat
          });
          safeSaveStorage(STORAGE_KEYS.nutritionPresets, state.nutritionPresets);
          renderNutritionPresets();
          renderFoodResults();
        });
      });
    }

    // Custom Food Combo Builder Modal
    const comboModal = document.getElementById("food-combo-modal");
    const comboTitle = document.getElementById("combo-food-modal-title");
    const comboCloseBtn = document.getElementById("combo-food-close-btn");
    const comboNameInp = document.getElementById("combo-food-name");
    const comboSearchInp = document.getElementById("combo-food-search");
    const comboPickerList = document.getElementById("combo-food-picker-list");
    const comboSelectedList = document.getElementById("combo-food-selected-list");
    const comboDeleteBtn = document.getElementById("combo-food-delete-btn");
    const comboSaveBtn = document.getElementById("combo-food-save-btn");

    let editingComboId = null;
    let draftComboItems = [];

    function renderComboSummaryAndSelected() {
      let kcal = 0;
      let prot = 0;
      let carbs = 0;
      let fat = 0;
      draftComboItems.forEach((it) => {
        const q = parseFloat(it.qty) || 1;
        kcal += (parseFloat(it.kcal) || 0) * q;
        prot += (parseFloat(it.prot) || 0) * q;
        carbs += (parseFloat(it.carbs) || 0) * q;
        fat += (parseFloat(it.fat) || 0) * q;
      });
      const kEl = document.getElementById("combo-food-sum-kcal");
      const pEl = document.getElementById("combo-food-sum-prot");
      const cEl = document.getElementById("combo-food-sum-carbs");
      const fEl = document.getElementById("combo-food-sum-fat");
      if (kEl) kEl.textContent = `${Math.round(kcal)}`;
      if (pEl) pEl.textContent = `${Math.round(prot * 10) / 10}g`;
      if (cEl) cEl.textContent = `${Math.round(carbs * 10) / 10}g`;
      if (fEl) fEl.textContent = `${Math.round(fat * 10) / 10}g`;

      if (!comboSelectedList) return;
      if (!draftComboItems.length) {
        comboSelectedList.innerHTML = `<div class="text-muted py-2 text-center bg-elevated/60 rounded-2xl">請從下方搜尋並點選單品加入組合</div>`;
        return;
      }
      comboSelectedList.innerHTML = draftComboItems
        .map((it, i) => `
          <div class="flex items-center justify-between gap-2 gb-tile px-3 py-2">
            <div class="min-w-0 flex-1">
              <div class="font-bold text-ink truncate">${escapeHtml(it.name)}</div>
              <div class="text-[10px] text-muted tabular-nums">${Math.round(it.kcal * it.qty)} kcal · P${Math.round(it.prot * it.qty * 10) / 10}g</div>
            </div>
            <div class="flex items-center gap-1 shrink-0 tabular-nums">
              <button type="button" data-cs-dec="${i}" class="w-9 h-9 rounded-full bg-surface text-ink font-bold">−</button>
              <span class="min-w-[34px] text-center font-bold text-accent">${it.qty}×</span>
              <button type="button" data-cs-inc="${i}" class="w-9 h-9 rounded-full bg-surface text-ink font-bold">+</button>
              <button type="button" data-cs-rm="${i}" class="w-9 h-9 rounded-full bg-surface text-muted hover:text-danger ml-0.5">×</button>
            </div>
          </div>
        `)
        .join("");

      comboSelectedList.querySelectorAll("[data-cs-dec]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.dataset.csDec, 10);
          const next = Math.round((draftComboItems[i].qty - 0.5) * 10) / 10;
          if (next <= 0) draftComboItems.splice(i, 1);
          else draftComboItems[i].qty = next;
          renderComboSummaryAndSelected();
        });
      });
      comboSelectedList.querySelectorAll("[data-cs-inc]").forEach((b) => {
        b.addEventListener("click", () => {
          const i = parseInt(b.dataset.csInc, 10);
          draftComboItems[i].qty = Math.round((draftComboItems[i].qty + 0.5) * 10) / 10;
          renderComboSummaryAndSelected();
        });
      });
      comboSelectedList.querySelectorAll("[data-cs-rm]").forEach((b) => {
        b.addEventListener("click", () => {
          draftComboItems.splice(parseInt(b.dataset.csRm, 10), 1);
          renderComboSummaryAndSelected();
        });
      });
    }

    function renderComboPicker() {
      if (!comboPickerList) return;
      const q = (comboSearchInp?.value || "").trim().toLowerCase();
      const hits = TAIWAN_FITNESS_FOODS.filter(
        (f) => !q || f.name.toLowerCase().includes(q) || f.cat.toLowerCase().includes(q) || (f.tags || "").toLowerCase().includes(q)
      ).slice(0, 30);

      if (!hits.length) {
        comboPickerList.innerHTML = `<div class="text-muted text-center py-3">找不到符合單品</div>`;
        return;
      }
      comboPickerList.innerHTML = hits
        .map((f, i) => `
          <button type="button" data-cpick="${i}" class="w-full text-left flex items-center justify-between gap-2 bg-elevated hover:opacity-90 px-3 py-2 rounded-2xl">
            <div class="min-w-0 flex-1">
              <div class="font-semibold text-ink truncate">${escapeHtml(f.name)}</div>
              <div class="text-[10px] text-muted tabular-nums">${escapeHtml(f.unit)} · ${f.kcal} kcal · P${f.prot}g</div>
            </div>
            <span class="px-2.5 py-1 rounded-full bg-surface text-accent font-bold shrink-0">+ 加入</span>
          </button>
        `)
        .join("");

      comboPickerList.querySelectorAll("[data-cpick]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = hits[parseInt(btn.dataset.cpick, 10)];
          if (!f) return;
          const existing = draftComboItems.find((x) => x.name === f.name);
          if (existing) {
            existing.qty = Math.round((existing.qty + 1) * 10) / 10;
          } else {
            draftComboItems.push({
              name: f.name,
              unit: f.unit,
              kcal: f.kcal,
              prot: f.prot,
              carbs: f.carbs || 0,
              fat: f.fat || 0,
              qty: 1
            });
          }
          renderComboSummaryAndSelected();
        });
      });
    }

    function openFoodComboModal(combo = null) {
      if (!comboModal) return;
      editingComboId = combo ? combo.id : null;
      if (comboTitle) comboTitle.textContent = combo ? "編輯食物組合" : "建立食物組合";
      if (comboNameInp) comboNameInp.value = combo ? combo.name : "";
      if (comboSearchInp) comboSearchInp.value = "";
      draftComboItems = combo ? JSON.parse(JSON.stringify(combo.items || [])) : [];
      comboDeleteBtn?.classList.toggle("hidden", !combo);
      renderComboSummaryAndSelected();
      renderComboPicker();
      comboModal.classList.remove("hidden");
      setTimeout(() => comboNameInp?.focus(), 60);
    }

    comboOpenBtn?.addEventListener("click", () => openFoodComboModal(null));
    comboCloseBtn?.addEventListener("click", () => comboModal?.classList.add("hidden"));
    comboModal?.addEventListener("click", (e) => {
      const ae = document.activeElement;
      const focused = ae && comboModal.contains(ae) && (ae.tagName === "INPUT" || ae.tagName === "SELECT" || ae.tagName === "TEXTAREA");
      if (e.target === comboModal) {
        if (focused) { ae.blur(); return; }
        comboModal.classList.add("hidden");
      } else if (focused && !e.target.closest("input, select, textarea, button, label")) {
        ae.blur();
      }
    });
    comboSearchInp?.addEventListener("input", renderComboPicker);

    comboDeleteBtn?.addEventListener("click", () => {
      if (!editingComboId) return;
      const targetId = editingComboId;
      const targetCombo = (state.foodCombos || []).find((c) => c.id === targetId);
      const targetName = targetCombo?.name || "此食物組合";
      openConfirmDeleteModal(
        "刪除食物組合？",
        `確定要刪除「${targetName}」嗎？`,
        () => {
          state.foodCombos = (state.foodCombos || []).filter((c) => c.id !== targetId);
          safeSaveStorage(STORAGE_KEYS.foodCombos, state.foodCombos);
          comboModal?.classList.add("hidden");
          renderFoodResults();
          onDataChanged?.();
          showToast(`已刪除「${targetName}」`);
        }
      );
    });

    comboSaveBtn?.addEventListener("click", () => {
      const name = (comboNameInp?.value || "").trim();
      if (!name) {
        showToast("請輸入組合名稱");
        comboNameInp?.focus();
        return;
      }
      if (!draftComboItems.length) {
        showToast("請至少加入一個食物單品");
        return;
      }
      if (!Array.isArray(state.foodCombos)) state.foodCombos = [];
      if (editingComboId) {
        const idx = state.foodCombos.findIndex((c) => c.id === editingComboId);
        if (idx >= 0) {
          state.foodCombos[idx] = { id: editingComboId, name, items: draftComboItems };
        }
      } else {
        state.foodCombos.unshift({
          id: "fcombo-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5),
          name,
          items: draftComboItems
        });
      }
      safeSaveStorage(STORAGE_KEYS.foodCombos, state.foodCombos);
      comboModal?.classList.add("hidden");
      renderFoodResults();
      onDataChanged?.();
    });

    refreshFoodSearchResults = () => {
      if (!modal.classList.contains("hidden")) renderFoodResults();
    };

    openBtn?.addEventListener("click", () => {
      modal.classList.remove("hidden");
      renderFoodResults();
      setTimeout(() => searchInp?.focus(), 60);
    });
    const closeModal = () => modal.classList.add("hidden");
    closeBtn?.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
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
        closeModal();
      } else if (inputFocused && !e.target.closest("input, textarea, select, button, label")) {
        activeEl.blur();
      }
    });
    searchInp?.addEventListener("input", renderFoodResults);

    modal.querySelectorAll(".food-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCat = btn.dataset.fcat;
        modal.querySelectorAll(".food-cat-btn").forEach((b) => {
          const on = b.dataset.fcat === activeCat;
          b.className = on
            ? "food-cat-btn px-3 py-1 rounded-full text-xs font-bold bg-accent text-accent-ink whitespace-nowrap shrink-0"
            : "food-cat-btn px-3 py-1 rounded-full text-xs font-medium bg-elevated text-muted whitespace-nowrap shrink-0";
        });
        renderFoodResults();
      });
    });
  })();

  return {
    updateNutritionCalc,
    renderNutritionLogs,
    renderNutritionPresets
  };
}
