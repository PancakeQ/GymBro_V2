import { ROUTINE_PRESET_PACKS } from "../../data/routines.js";
import { STORAGE_KEYS, safeSaveStorage } from "../../core/storage.js";
import { buildRoutineFullTitle, escapeHtml, extractRoutineDesc } from "../../core/metrics.js";
import { showToast } from "../../ui/toast.js";
import { openConfirmDeleteModal, registerModalClose } from "../../ui/modal.js";

export function createRoutineModals({
  state,
  getTodayDay,
  getDraftItemsByDay,
  syncCurrentRoutineFromToday,
  onRoutineAdded,
  onRoutineUpdated,
  onRoutineDeleted
}) {
  let comboModalMode = "preset";
  let selectedPackTab = "all";
  let selectedPresetKey = "";
  let editingComboKey = null;

  function renderPackTabs() {
    const tabsEl = document.getElementById("combo-pack-tabs");
    if (!tabsEl) return;
    const tabs = [
      { id: "all", label: "全部" },
      ...ROUTINE_PRESET_PACKS.map((p) => ({ id: p.id, label: p.name.split(" ")[0] })),
      { id: "custom", label: "我的範本" }
    ];
    tabsEl.innerHTML = tabs
      .map((t) => {
        const active = selectedPackTab === t.id;
        return `<button type="button" data-pack-tab="${t.id}" class="pack-tab-btn px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 ${
          active ? "bg-accent text-accent-ink" : "bg-elevated text-muted hover:text-ink"
        }">${escapeHtml(t.label)}</button>`;
      })
      .join("");
    tabsEl.querySelectorAll(".pack-tab-btn").forEach((b) => {
      b.addEventListener("click", () => {
        selectedPackTab = b.dataset.packTab;
        renderPackTabs();
        renderTemplateList();
      });
    });
  }

  function prefillFromSelectedTemplate() {
    const preset = state.routineTemplates.find((p) => p.key === selectedPresetKey);
    const shortEl = document.getElementById("new-combo-short");
    const titleEl = document.getElementById("new-combo-title");
    if (preset && shortEl && titleEl) {
      shortEl.value = preset.short;
      titleEl.value = preset.title.includes("：") ? preset.title.split("：").slice(1).join("：") : preset.title;
    } else if (shortEl && titleEl) {
      shortEl.value = "";
      titleEl.value = "";
    }
  }

  function renderTemplateList() {
    const listEl = document.getElementById("combo-preset-list");
    if (!listEl) return;
    const filtered = state.routineTemplates.filter((p) => {
      if (selectedPackTab === "all") return true;
      if (selectedPackTab === "custom") return !p.packId || p.packId === "custom";
      return p.packId === selectedPackTab;
    });

    if (!filtered.length) {
      selectedPresetKey = "";
      listEl.innerHTML = `<div class="bg-elevated border border-dashed border-border-strong rounded-xl p-3 text-center text-[11px] text-muted">此分類尚無課表範本，長按任一課表膠囊即可存為範本。</div>`;
      return;
    }
    if (!filtered.some((p) => p.key === selectedPresetKey)) selectedPresetKey = filtered[0].key;

    listEl.innerHTML = filtered
      .map((p) => {
        const isSel = p.key === selectedPresetKey;
        const count = Array.isArray(p.cards) && p.cards.length ? p.cards.length : p.ids ? p.ids.length : 0;
        return `
          <div data-preset-key="${escapeHtml(p.key)}" role="button" tabindex="0" class="preset-option-row flex items-center justify-between gap-2 px-3 py-2 rounded-2xl cursor-pointer ${
            isSel ? "gb-pill-accent ring-1 ring-accent/45" : "bg-elevated text-ink"
          }">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <span class="truncate font-medium">${escapeHtml(p.title)}</span>
              <span class="px-2 py-0.5 rounded-full bg-surface text-[10px] text-muted shrink-0">${count}動作</span>
            </div>
            <button type="button" data-rm-preset-key="${escapeHtml(p.key)}" class="preset-rm-btn px-1.5 py-0.5 rounded-lg text-muted hover:text-danger text-sm leading-none shrink-0" title="移除範本">×</button>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".preset-option-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest(".preset-rm-btn")) return;
        selectedPresetKey = row.dataset.presetKey;
        renderTemplateList();
        prefillFromSelectedTemplate();
      });
      row.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        if (e.target.closest(".preset-rm-btn")) return;
        e.preventDefault();
        selectedPresetKey = row.dataset.presetKey;
        renderTemplateList();
        prefillFromSelectedTemplate();
      });
    });

    listEl.querySelectorAll(".preset-rm-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const key = btn.dataset.rmPresetKey;
        const idx = state.routineTemplates.findIndex((p) => p.key === key);
        if (idx >= 0) {
          const removedShort = state.routineTemplates[idx].short;
          openConfirmDeleteModal(
            "移除課表範本？",
            `確定要移除「${removedShort}」範本嗎？`,
            () => {
              const curIdx = state.routineTemplates.findIndex((p) => p.key === key);
              if (curIdx < 0) return;
              state.routineTemplates.splice(curIdx, 1);
              safeSaveStorage(STORAGE_KEYS.routineTemplates, state.routineTemplates);
              renderTemplateList();
              prefillFromSelectedTemplate();
              showToast(`已移除「${removedShort}」範本`);
            }
          );
        }
      });
    });
  }

  function setComboModalMode(mode) {
    comboModalMode = mode;
    const presetBtn = document.getElementById("combo-mode-preset");
    const newBtn = document.getElementById("combo-mode-new");
    const picker = document.getElementById("combo-preset-picker");
    if (mode === "preset") {
      presetBtn.className = "py-2 rounded-full font-bold bg-accent text-accent-ink";
      newBtn.className = "py-2 rounded-full font-semibold text-muted hover:text-ink";
      picker?.classList.remove("hidden");
      renderPackTabs();
      renderTemplateList();
      prefillFromSelectedTemplate();
    } else {
      newBtn.className = "py-2 rounded-full font-bold bg-accent text-accent-ink";
      presetBtn.className = "py-2 rounded-full font-semibold text-muted hover:text-ink";
      picker?.classList.add("hidden");
      document.getElementById("new-combo-short").value = "";
      document.getElementById("new-combo-title").value = "";
    }
  }

  function openAddComboModal() {
    setComboModalMode(state.routineTemplates.length ? "preset" : "new");
    document.getElementById("combo-modal")?.classList.remove("hidden");
  }

  document.getElementById("combo-mode-preset")?.addEventListener("click", () => setComboModalMode("preset"));
  document.getElementById("combo-mode-new")?.addEventListener("click", () => setComboModalMode("new"));
  document.getElementById("combo-close-btn")?.addEventListener("click", () => document.getElementById("combo-modal")?.classList.add("hidden"));
  document.getElementById("combo-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.add("hidden");
  });

  document.getElementById("combo-save-btn")?.addEventListener("click", () => {
    const shortName = document.getElementById("new-combo-short")?.value.trim();
    const titleName = document.getElementById("new-combo-title")?.value.trim();
    if (!shortName) { showToast("請輸入課表按鈕名稱"); return; }
    let baseIds = [];
    let baseCards = null;
    if (comboModalMode === "preset") {
      const src = state.routineTemplates.find((p) => p.key === selectedPresetKey);
      if (src) {
        baseIds = [...(src.ids || [])];
        if (Array.isArray(src.cards) && src.cards.length) baseCards = JSON.parse(JSON.stringify(src.cards));
      }
    }
    const newKey = "routine_" + Date.now();
    const obj = {
      key: newKey,
      short: shortName,
      title: titleName ? `${shortName}：${titleName}` : shortName,
      visibleInToday: true,
      ids: baseIds
    };
    if (baseCards) obj.cards = baseCards;
    state.routines.push(obj);
    safeSaveStorage(STORAGE_KEYS.routines, state.routines);
    document.getElementById("combo-modal")?.classList.add("hidden");
    onRoutineAdded(newKey);
  });

  function refreshComboEditPresetUI() {
    const routine = state.routines.find((c) => c.key === editingComboKey);
    const isPreset = routine ? state.routineTemplates.some((p) => p.key === routine.key || p.short === routine.short) : false;
    const lbl = document.getElementById("combo-save-as-preset-label");
    const unsetBtn = document.getElementById("combo-unset-preset-btn");
    if (lbl) lbl.textContent = isPreset ? "更新課表範本" : "存為課表範本";
    unsetBtn?.classList.toggle("hidden", !isPreset);
  }

  function openComboEditModal(key) {
    const routine = state.routines.find((c) => c.key === key);
    if (!routine) return;
    editingComboKey = key;
    document.getElementById("edit-combo-short").value = routine.short || "";
    document.getElementById("edit-combo-title").value = extractRoutineDesc(routine.short, routine.title);
    document.getElementById("combo-edit-delete-btn")?.classList.toggle("hidden", state.routines.length <= 1);
    refreshComboEditPresetUI();
    document.getElementById("combo-edit-modal")?.classList.remove("hidden");
  }

  function closeComboEditModal() {
    editingComboKey = null;
    document.getElementById("combo-edit-modal")?.classList.add("hidden");
  }
  registerModalClose("combo-edit-modal", closeComboEditModal);

  document.getElementById("combo-edit-close-btn")?.addEventListener("click", closeComboEditModal);
  document.getElementById("combo-edit-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeComboEditModal();
  });

  document.getElementById("combo-save-as-preset-btn")?.addEventListener("click", () => {
    if (!editingComboKey) return;
    if (editingComboKey === getTodayDay()) syncCurrentRoutineFromToday();
    const routine = state.routines.find((c) => c.key === editingComboKey);
    if (!routine) return;
    const shortName = document.getElementById("edit-combo-short").value.trim() || routine.short;
    const descInput = document.getElementById("edit-combo-title").value.trim();
    const titleName = buildRoutineFullTitle(shortName, descInput);
    const snapshot = {
      key: routine.key,
      short: shortName,
      title: titleName,
      packId: "custom",
      ids: [...(routine.ids || [])],
      cards: Array.isArray(routine.cards) ? JSON.parse(JSON.stringify(routine.cards)) : null
    };
    const idx = state.routineTemplates.findIndex((p) => p.key === routine.key || p.short === routine.short);
    if (idx >= 0) {
      state.routineTemplates[idx] = snapshot;
    } else {
      state.routineTemplates.push(snapshot);
    }
    safeSaveStorage(STORAGE_KEYS.routineTemplates, state.routineTemplates);
    refreshComboEditPresetUI();
  });

  document.getElementById("combo-unset-preset-btn")?.addEventListener("click", () => {
    if (!editingComboKey) return;
    const routine = state.routines.find((c) => c.key === editingComboKey);
    const idx = routine ? state.routineTemplates.findIndex((p) => p.key === routine.key || p.short === routine.short) : -1;
    if (idx >= 0) {
      state.routineTemplates.splice(idx, 1);
      safeSaveStorage(STORAGE_KEYS.routineTemplates, state.routineTemplates);
      refreshComboEditPresetUI();
    }
  });

  document.getElementById("combo-edit-save-btn")?.addEventListener("click", () => {
    if (!editingComboKey) return;
    const routine = state.routines.find((c) => c.key === editingComboKey);
    const newShort = document.getElementById("edit-combo-short").value.trim();
    const newDesc = document.getElementById("edit-combo-title").value.trim();
    if (!newShort) { showToast("課表按鈕名稱不可為空"); return; }
    if (routine) {
      routine.short = newShort;
      routine.title = buildRoutineFullTitle(newShort, newDesc);
      safeSaveStorage(STORAGE_KEYS.routines, state.routines);
    }
    editingComboKey = null;
    document.getElementById("combo-edit-modal")?.classList.add("hidden");
    onRoutineUpdated();
  });

  document.getElementById("combo-edit-delete-btn")?.addEventListener("click", () => {
    if (!editingComboKey || state.routines.length <= 1) return;
    const targetKey = editingComboKey;
    const targetRoutine = state.routines.find((c) => c.key === targetKey);
    if (!targetRoutine) return;
    const removedName = targetRoutine.short || targetRoutine.title || "課表";
    openConfirmDeleteModal(
      "刪除課表？",
      `確定要刪除「${removedName}」課表嗎？歷史訓練紀錄仍會保留。`,
      () => {
        const idx = state.routines.findIndex((c) => c.key === targetKey);
        if (idx < 0 || state.routines.length <= 1) return;
        const draftItemsByDay = getDraftItemsByDay();
        delete draftItemsByDay[targetKey];
        state.routines.splice(idx, 1);
        safeSaveStorage(STORAGE_KEYS.routines, state.routines);
        editingComboKey = null;
        document.getElementById("combo-edit-modal")?.classList.add("hidden");
        onRoutineDeleted(targetKey, removedName);
      }
    );
  });

  return { openAddComboModal, openComboEditModal };
}
