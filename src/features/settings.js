import { ROUTINE_PRESET_PACKS } from "../data/routines.js";
import {
  DEFAULT_WEIGHT_RANGES,
  STORAGE_KEYS,
  applyBackupDataToState,
  buildBackupPayload,
  getDaysSinceLastBackup,
  getLastBackupTimestamp,
  parseAndValidateBackup,
  recordLastBackupTimestamp,
  safeSaveStorage,
  sanitizeWeightRanges,
  savePrefs
} from "../core/storage.js";
import { escapeHtml } from "../core/metrics.js";
import { THEMES, applyTheme } from "../ui/theme.js";
import { showToast } from "../ui/toast.js";
import { openConfirmDeleteModal } from "../ui/modal.js";
import { iconHtml } from "../ui/icons.js";
import { triggerHaptic } from "../ui/animations.js";

const THEME_SWATCH_STYLES = {
  midnight: {
    bg: "radial-gradient(circle at 88% 18%, rgba(34,211,238,0.58) 0%, transparent 56%), radial-gradient(circle at 18% 92%, rgba(244,63,142,0.58) 0%, transparent 58%), linear-gradient(135deg, #080B14 0%, #131826 100%)",
    ink: "#F4F7FB",
    badgeBg: "rgba(34,211,238,0.22)",
    badgeInk: "#22D3EE"
  },
  light: {
    bg: "radial-gradient(circle at 88% 18%, rgba(2,132,199,0.34) 0%, transparent 58%), radial-gradient(circle at 14% 90%, rgba(225,29,72,0.28) 0%, transparent 56%), linear-gradient(135deg, #F4F6FA 0%, #FFFFFF 100%)",
    ink: "#0F172A",
    badgeBg: "rgba(2,132,199,0.16)",
    badgeInk: "#0284C7"
  },
  emerald: {
    bg: "radial-gradient(circle at 86% 18%, rgba(52,211,153,0.56) 0%, transparent 56%), radial-gradient(circle at 16% 90%, rgba(56,189,248,0.52) 0%, transparent 58%), linear-gradient(135deg, #08110E 0%, #0F1C17 100%)",
    ink: "#ECFDF5",
    badgeBg: "rgba(52,211,153,0.22)",
    badgeInk: "#34D399"
  },
  amber: {
    bg: "radial-gradient(circle at 86% 18%, rgba(245,158,11,0.56) 0%, transparent 56%), radial-gradient(circle at 16% 90%, rgba(251,113,133,0.52) 0%, transparent 58%), linear-gradient(135deg, #110E0B 0%, #1B1612 100%)",
    ink: "#FAF5EE",
    badgeBg: "rgba(245,158,11,0.22)",
    badgeInk: "#F59E0B"
  }
};

export function initSettingsModule(ctx) {
  const { state, onThemeApplied, onProfileOrUnitChanged, onRoutinesChanged, onFullReload } = ctx;
  let pendingImportPayload = null;

  function renderThemePicker() {
    const grid = document.getElementById("theme-picker-grid");
    const sysBtn = document.getElementById("theme-system-btn");
    if (!grid) return;

    const currentPref = state.prefs.theme || "midnight";
    if (sysBtn) {
      const isSys = currentPref === "system";
      sysBtn.className = isSys
        ? "min-h-[34px] px-3.5 py-1 rounded-full text-xs font-bold gb-pill-accent"
        : "min-h-[34px] px-3.5 py-1 rounded-full text-xs font-semibold bg-elevated text-muted hover:text-ink";
    }

    grid.innerHTML = THEMES.map((t) => {
      const active = currentPref === t.id || (currentPref === "carbon" && t.id === "midnight");
      const sw = THEME_SWATCH_STYLES[t.id] || THEME_SWATCH_STYLES.midnight;
      return `
        <button type="button" data-theme-id="${t.id}" aria-pressed="${active ? "true" : "false"}" style="background:${sw.bg};color:${sw.ink}" class="theme-card-btn ripple-host relative h-[76px] rounded-2xl overflow-hidden flex items-center justify-center px-3 transition-all active:scale-[0.98] ${
          active ? "ring-2 ring-accent ring-offset-2 ring-offset-surface shadow-card" : "opacity-90 hover:opacity-100"
        }">
          <span class="text-sm font-extrabold tracking-wide text-center leading-tight drop-shadow-sm">${escapeHtml(t.name)}</span>
          ${
            active
              ? `<span style="background-color:${sw.badgeBg};color:${sw.badgeInk}" class="absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center">${iconHtml("check", "w-3 h-3")}</span>`
              : ""
          }
        </button>
      `;
    }).join("");

    grid.querySelectorAll(".theme-card-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.prefs.theme = btn.dataset.themeId;
        savePrefs(state.prefs);
        applyTheme(state.prefs.theme);
        renderThemePicker();
        onThemeApplied?.();
      });
    });
  }

  document.getElementById("theme-system-btn")?.addEventListener("click", () => {
    state.prefs.theme = "system";
    savePrefs(state.prefs);
    applyTheme("system");
    renderThemePicker();
    onThemeApplied?.();
  });

  function syncSettingsInputs() {
    const gEl = document.getElementById("pref-gender");
    const hEl = document.getElementById("pref-height");
    const aEl = document.getElementById("pref-age");
    if (gEl) gEl.value = state.prefs.profile.gender || "male";
    if (hEl) hEl.value = String(state.prefs.profile.heightCm || 175);
    if (aEl) aEl.value = String(state.prefs.profile.age || 30);

    const uEl = document.getElementById("pref-default-unit");
    const rEl = document.getElementById("pref-rest-sec");
    const sEl = document.getElementById("pref-rest-sound");
    const holdEl = document.getElementById("pref-hold-ms");
    if (uEl) uEl.value = state.prefs.defaultUnit || "kg";
    if (rEl) rEl.value = String(state.prefs.restSec || 90);
    if (sEl) sEl.value = state.prefs.restSound || "on";
    if (holdEl) holdEl.value = String(state.prefs.holdMs || 400);

    ["small", "medium", "large"].forEach((tier) => {
      const minEl = document.getElementById(`range-${tier}-min`);
      const maxEl = document.getElementById(`range-${tier}-max`);
      if (minEl) minEl.value = String(state.prefs.weightRanges[tier].minKg);
      if (maxEl) maxEl.value = String(state.prefs.weightRanges[tier].maxKg);
    });
    const sumEl = document.getElementById("settings-ranges-summary");
    if (sumEl) {
      const s = state.prefs.weightRanges.small;
      const m = state.prefs.weightRanges.medium;
      const l = state.prefs.weightRanges.large;
      sumEl.textContent = `小 ${s.minKg}–${s.maxKg} · 中 ${m.minKg}–${m.maxKg} · 大 ${l.minKg}–${l.maxKg} kg`;
    }
  }

  function updateBackupStats() {
    const badge = document.getElementById("backup-stats-badge");
    if (badge) {
      badge.textContent = `訓練 ${state.workoutLogs.length} · 體態 ${state.bodyLogs.length} · 飲食 ${state.nutritionLogs.length} · 課表 ${state.routines.length}`;
    }
    const lastEl = document.getElementById("backup-last-at");
    const bannerEl = document.getElementById("backup-reminder-banner");
    const lastIso = getLastBackupTimestamp();
    const days = getDaysSinceLastBackup();
    if (lastEl) {
      lastEl.textContent = lastIso ? `上次備份：${lastIso.slice(0, 10)}（${days === 0 ? "今天" : `${days} 天前`}）` : "上次備份：尚未備份";
    }
    const hasData = state.workoutLogs.length > 0 || state.bodyLogs.length > 0 || state.nutritionLogs.length > 0;
    if (bannerEl) {
      const showReminder = hasData && (days === null || days >= 14);
      bannerEl.classList.toggle("hidden", !showReminder);
      const txtEl = document.getElementById("backup-reminder-text");
      if (txtEl && days !== null && days >= 14) {
        txtEl.textContent = `距離上次備份已過 ${days} 天，建議匯出備份以防遺失資料`;
      }
    }
  }

  function renderSettingsPackButtons() {
    const wrap = document.getElementById("settings-pack-buttons");
    if (!wrap) return;
    wrap.innerHTML = ROUTINE_PRESET_PACKS.map(
      (pack) => `
      <button type="button" data-pack-id="${pack.id}" class="settings-pack-btn ripple-host text-left p-3 rounded-2xl bg-surface hover:opacity-90">
        <div class="text-xs font-bold text-ink">${escapeHtml(pack.name)}</div>
        <div class="text-[10px] text-muted mt-0.5">${escapeHtml(pack.badge)}</div>
      </button>
    `
    ).join("");
    wrap.querySelectorAll(".settings-pack-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pack = ROUTINE_PRESET_PACKS.find((p) => p.id === btn.dataset.packId);
        if (!pack) return;
        const applyPack = () => {
          const prevRoutines = JSON.parse(JSON.stringify(state.routines));
          state.routines = JSON.parse(JSON.stringify(pack.routines));
          safeSaveStorage(STORAGE_KEYS.routines, state.routines);
          onRoutinesChanged?.();
          updateBackupStats();
          showToast(`已套用「${pack.name}」課表`, {
            onUndo: () => {
              state.routines = prevRoutines;
              safeSaveStorage(STORAGE_KEYS.routines, state.routines);
              onRoutinesChanged?.();
              updateBackupStats();
            }
          });
        };
        openConfirmDeleteModal(
          `套用「${pack.name}」？`,
          `將覆蓋目前的 ${state.routines.length} 組課表設定（套用後可於 4 秒內復原）。`,
          applyPack
        );
      });
    });
  }

  // Bind profile & preference inputs
  ["pref-gender", "pref-height", "pref-age"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      state.prefs.profile = {
        gender: document.getElementById("pref-gender")?.value === "female" ? "female" : "male",
        heightCm: Math.min(230, Math.max(120, parseFloat(document.getElementById("pref-height")?.value) || 175)),
        age: Math.min(100, Math.max(12, parseInt(document.getElementById("pref-age")?.value, 10) || 30))
      };
      savePrefs(state.prefs);
      syncSettingsInputs();
      onProfileOrUnitChanged?.();
    });
  });

  document.getElementById("pref-default-unit")?.addEventListener("change", (e) => {
    state.prefs.defaultUnit = e.target.value === "lbs" ? "lbs" : "kg";
    savePrefs(state.prefs);
    onProfileOrUnitChanged?.();
  });

  document.getElementById("pref-rest-sec")?.addEventListener("change", (e) => {
    state.prefs.restSec = parseInt(e.target.value, 10) || 90;
    savePrefs(state.prefs);
  });

  document.getElementById("pref-rest-sound")?.addEventListener("change", (e) => {
    state.prefs.restSound = e.target.value === "off" ? "off" : "on";
    savePrefs(state.prefs);
  });

  document.getElementById("pref-hold-ms")?.addEventListener("change", (e) => {
    state.prefs.holdMs = parseInt(e.target.value, 10) || 400;
    savePrefs(state.prefs);
  });

  // Weight Ranges Collapsible
  const rangesToggle = document.getElementById("settings-ranges-toggle");
  const rangesBody = document.getElementById("settings-ranges-body");
  const rangesChev = document.getElementById("settings-ranges-chevron");
  rangesToggle?.addEventListener("click", () => {
    const isOpen = !rangesBody.classList.contains("hidden");
    rangesBody.classList.toggle("hidden", isOpen);
    rangesToggle.setAttribute("aria-expanded", isOpen ? "false" : "true");
    if (rangesChev) rangesChev.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
  });

  document.querySelectorAll(".weight-range-input").forEach((inp) => {
    inp.addEventListener("change", () => {
      const next = {
        small: {
          minKg: parseFloat(document.getElementById("range-small-min")?.value),
          maxKg: parseFloat(document.getElementById("range-small-max")?.value)
        },
        medium: {
          minKg: parseFloat(document.getElementById("range-medium-min")?.value),
          maxKg: parseFloat(document.getElementById("range-medium-max")?.value)
        },
        large: {
          minKg: parseFloat(document.getElementById("range-large-min")?.value),
          maxKg: parseFloat(document.getElementById("range-large-max")?.value)
        }
      };
      state.prefs.weightRanges = sanitizeWeightRanges(next);
      savePrefs(state.prefs);
      syncSettingsInputs();
      onRoutinesChanged?.();
    });
  });

  document.getElementById("reset-weight-ranges-btn")?.addEventListener("click", () => {
    state.prefs.weightRanges = sanitizeWeightRanges(DEFAULT_WEIGHT_RANGES);
    savePrefs(state.prefs);
    syncSettingsInputs();
    onRoutinesChanged?.();
  });

  // Export JSON v2.0
  document.getElementById("backup-export-btn")?.addEventListener("click", () => {
    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, "0");
    const dateTag = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
    const payload = buildBackupPayload(state);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `GymBro_Backup_${dateTag}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    recordLastBackupTimestamp();
    updateBackupStats();
  });

  // Import JSON
  const importBtn = document.getElementById("backup-import-btn");
  const importFileInp = document.getElementById("backup-import-file");
  const importConfirmBox = document.getElementById("backup-import-confirm");
  const importSummaryEl = document.getElementById("backup-import-summary");

  importBtn?.addEventListener("click", () => {
    if (!importFileInp) return;
    importFileInp.value = "";
    importFileInp.click();
  });

  importFileInp?.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseAndValidateBackup(reader.result);
        pendingImportPayload = parsed.data;
        const d = parsed.data;
        const timeLabel = parsed.exportedAt ? parsed.exportedAt.slice(0, 10) : "未知日期";
        if (importSummaryEl) {
          importSummaryEl.innerHTML = `<strong>準備還原備份（${escapeHtml(timeLabel)} · v${escapeHtml(parsed.version)}）：</strong>訓練紀錄 <strong>${d.workoutLogs.length}</strong> 筆、體態紀錄 <strong>${d.bodyLogs.length}</strong> 筆、飲食紀錄 <strong>${d.nutritionLogs.length}</strong> 筆、自訂動作 <strong>${d.customExercises.length}</strong> 個。確認後將覆蓋目前資料。`;
        }
        importConfirmBox?.classList.remove("hidden");
      } catch (_) {
        showToast("備份檔格式不符，請確認選擇正確的 GymBro 備份檔");
      }
    };
    reader.readAsText(file);
  });

  document.getElementById("backup-import-cancel")?.addEventListener("click", () => {
    pendingImportPayload = null;
    importConfirmBox?.classList.add("hidden");
  });

  document.getElementById("backup-import-apply")?.addEventListener("click", () => {
    if (!pendingImportPayload) return;
    applyBackupDataToState(state, pendingImportPayload);
    pendingImportPayload = null;
    importConfirmBox?.classList.add("hidden");
    applyTheme(state.prefs.theme);
    renderThemePicker();
    syncSettingsInputs();
    updateBackupStats();
    onFullReload?.();
  });

  // Wipe All Data (Full Slide-to-Unlock)
  const wipeWrap = document.getElementById("settings-wipe-swipe");
  const wipeLocked = document.getElementById("settings-wipe-locked");
  const wipeFill = document.getElementById("settings-wipe-fill");
  const wipeLabel = document.getElementById("settings-wipe-label");
  const wipeThumb = document.getElementById("settings-wipe-thumb");
  const wipeUnlocked = document.getElementById("settings-wipe-unlocked");
  const wipeCancelBtn = document.getElementById("settings-wipe-cancel-btn");
  const wipeBtn = document.getElementById("settings-wipe-all-btn");

  function resetWipeSwipe() {
    if (!wipeWrap || !wipeLocked || !wipeUnlocked) return;
    wipeWrap.dataset.unlocked = "false";
    wipeLocked.classList.remove("hidden");
    wipeUnlocked.classList.add("hidden");
    if (wipeThumb) {
      wipeThumb.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      wipeThumb.style.transform = "translateX(0px)";
      wipeThumb.setAttribute("aria-valuenow", "0");
    }
    if (wipeFill) {
      wipeFill.style.transition = "width 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      wipeFill.style.width = "0px";
    }
    if (wipeLabel) {
      wipeLabel.style.transition = "opacity 180ms ease";
      wipeLabel.style.opacity = "1";
    }
  }

  function unlockWipeSwipe() {
    if (!wipeWrap || !wipeLocked || !wipeUnlocked) return;
    triggerHaptic(25);
    wipeWrap.dataset.unlocked = "true";
    wipeLocked.classList.add("hidden");
    wipeUnlocked.classList.remove("hidden");
  }

  if (wipeWrap && wipeThumb && wipeLocked) {
    let startX = 0;
    let curDx = 0;
    let maxTravel = 0;
    let isDragging = false;
    let pointerId = null;

    const getMaxTravel = () => Math.max(40, wipeWrap.clientWidth - wipeThumb.offsetWidth - 12);

    wipeThumb.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (wipeWrap.dataset.unlocked === "true") return;
      startX = e.clientX;
      curDx = 0;
      maxTravel = getMaxTravel();
      isDragging = true;
      pointerId = e.pointerId;
      wipeThumb.style.transition = "none";
      if (wipeFill) wipeFill.style.transition = "none";
      if (wipeLabel) wipeLabel.style.transition = "none";
      try { wipeThumb.setPointerCapture(e.pointerId); } catch (_) {}
    });

    wipeThumb.addEventListener("pointermove", (e) => {
      if (!isDragging || pointerId !== e.pointerId) return;
      curDx = Math.max(0, Math.min(maxTravel, e.clientX - startX));
      const pct = curDx / maxTravel;
      wipeThumb.style.transform = `translateX(${curDx}px)`;
      wipeThumb.setAttribute("aria-valuenow", String(Math.round(pct * 100)));
      if (wipeFill) wipeFill.style.width = `${curDx + wipeThumb.offsetWidth + 12}px`;
      if (wipeLabel) wipeLabel.style.opacity = String(Math.max(0, 1 - pct * 1.4));
      if (pct >= 0.92) {
        isDragging = false;
        pointerId = null;
        unlockWipeSwipe();
      }
    });

    const endSlide = (e) => {
      if (!isDragging || pointerId !== e.pointerId) return;
      isDragging = false;
      pointerId = null;
      const pct = maxTravel > 0 ? curDx / maxTravel : 0;
      if (pct >= 0.85) {
        unlockWipeSwipe();
      } else {
        resetWipeSwipe();
      }
    };

    wipeThumb.addEventListener("pointerup", endSlide);
    wipeThumb.addEventListener("pointercancel", () => {
      if (!isDragging) return;
      isDragging = false;
      pointerId = null;
      resetWipeSwipe();
    });

    wipeThumb.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "End" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        unlockWipeSwipe();
        wipeBtn?.focus();
      }
    });
  }

  wipeCancelBtn?.addEventListener("click", resetWipeSwipe);

  wipeBtn?.addEventListener("click", () => {
    openConfirmDeleteModal(
      "清除本機所有資料",
      "確定要清除所有訓練、體態、飲食與自訂設定嗎？此動作無法復原。",
      () => {
        Object.values(STORAGE_KEYS).forEach((k) => {
          try { localStorage.removeItem(k); } catch (_) {}
        });
        window.location.reload();
      }
    );
  });

  function renderSettingsPage() {
    resetWipeSwipe();
    renderThemePicker();
    syncSettingsInputs();
    renderSettingsPackButtons();
    updateBackupStats();
  }

  return {
    renderSettingsPage,
    updateBackupStats,
    syncSettingsInputs
  };
}
