import { ROUTINE_PRESET_PACKS } from "../data/routines.js";
import { EQUIPMENT_OPTIONS, formatEquipmentLabel, isBodyweightLoadItem, parseEquipmentState } from "../data/exercises.js";
import {
  DEFAULT_WEIGHT_RANGES,
  STORAGE_KEYS,
  applyBackupDataToState,
  buildBackupPayload,
  getDaysSinceLastBackup,
  getLastBackupTimestamp,
  getMergedExercises,
  parseAndValidateBackup,
  recordLastBackupTimestamp,
  safeSaveStorage,
  sanitizeWeightRanges,
  savePrefs
} from "../core/storage.js";
import { clearVaultSnapshot } from "../core/vault.js";
import {
  clearAllCloudStorage,
  connectCloudDrive,
  disconnectCloudDrive,
  fetchCloudBackupRaw,
  getCloudMeta,
  hasPermanentRefreshToken,
  isCloudConfigured,
  isPermanentAuthEnabled,
  scheduleAutoCloudBackup,
  setCloudAutoSync,
  uploadCloudBackup
} from "../core/cloudDrive.js";
import { escapeHtml } from "../core/metrics.js";
import { THEMES, applyTheme } from "../ui/theme.js";
import { showToast } from "../ui/toast.js";
import { openConfirmDeleteModal, registerModalClose } from "../ui/modal.js";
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
  const {
    state,
    onThemeApplied,
    onProfileOrUnitChanged,
    onRoutinesChanged,
    onExerciseUpdated,
    onExercisesOrRangesChanged,
    hasActiveWorkoutProgress,
    onFullReload
  } = ctx;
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
    const nEl = document.getElementById("pref-rest-notify");
    const holdEl = document.getElementById("pref-hold-ms");
    if (uEl) uEl.value = state.prefs.defaultUnit || "kg";
    if (rEl) rEl.value = String(state.prefs.restSec || 90);
    if (sEl) sEl.value = state.prefs.restSound || "on";
    if (nEl) nEl.value = state.prefs.restNotify || "on";
    if (holdEl) holdEl.value = String(state.prefs.holdMs || 400);

    ["small", "medium", "large", "bodyweight"].forEach((tier) => {
      const minEl = document.getElementById(`range-${tier}-min`);
      const maxEl = document.getElementById(`range-${tier}-max`);
      const r = state.prefs.weightRanges[tier];
      if (minEl && r) minEl.value = String(r.minKg);
      if (maxEl && r) maxEl.value = String(r.maxKg);
    });
    const sumEl = document.getElementById("settings-ranges-summary");
    if (sumEl) {
      const s = state.prefs.weightRanges.small;
      const m = state.prefs.weightRanges.medium;
      const l = state.prefs.weightRanges.large;
      const bw = state.prefs.weightRanges.bodyweight || { minKg: -60, maxKg: 60 };
      sumEl.textContent = `小 ${s.minKg}–${s.maxKg} · 中 ${m.minKg}–${m.maxKg} · 大 ${l.minKg}–${l.maxKg} · 徒手 ${bw.minKg}–+${bw.maxKg} kg`;
    }
  }

  function updateBackupStats() {
    const exCountEl = document.getElementById("settings-ex-count-badge");
    if (exCountEl) {
      exCountEl.textContent = `${getMergedExercises(state).length} 個動作`;
    }
    const statW = document.getElementById("backup-stat-workout");
    const statB = document.getElementById("backup-stat-body");
    const statN = document.getElementById("backup-stat-nutrition");
    const statR = document.getElementById("backup-stat-routine");
    if (statW) statW.textContent = String(state.workoutLogs.length);
    if (statB) statB.textContent = String(state.bodyLogs.length);
    if (statN) statN.textContent = String(state.nutritionLogs.length);
    if (statR) statR.textContent = String(state.routines.length);

    const lastEl = document.getElementById("backup-last-at");
    const bannerEl = document.getElementById("backup-reminder-banner");
    const lastIso = getLastBackupTimestamp();
    const days = getDaysSinceLastBackup();
    if (lastEl) {
      lastEl.textContent = lastIso ? `上次備份 ${lastIso.slice(0, 10)}` : "尚未備份";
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
        const warnText = hasActiveWorkoutProgress?.()
          ? " ⚠️ 目前訓練分頁尚有進行中的組別紀錄，套用新課表將會清空今日暫存進度。"
          : "";
        openConfirmDeleteModal(
          `套用「${pack.name}」？`,
          `將覆蓋目前的 ${state.routines.length} 組課表設定（套用後可於 4 秒內復原）。${warnText}`,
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

  document.getElementById("pref-rest-notify")?.addEventListener("change", (e) => {
    state.prefs.restNotify = e.target.value === "off" ? "off" : "on";
    savePrefs(state.prefs);
    if (state.prefs.restNotify === "on" && typeof Notification !== "undefined" && Notification.permission === "default") {
      try { Notification.requestPermission().catch(() => {}); } catch (_) {}
    }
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
        },
        bodyweight: {
          minKg: parseFloat(document.getElementById("range-bodyweight-min")?.value),
          maxKg: parseFloat(document.getElementById("range-bodyweight-max")?.value)
        }
      };
      state.prefs.weightRanges = sanitizeWeightRanges(next);
      savePrefs(state.prefs);
      syncSettingsInputs();
      (onExercisesOrRangesChanged || onRoutinesChanged)?.();
    });
  });

  document.getElementById("reset-weight-ranges-btn")?.addEventListener("click", () => {
    state.prefs.weightRanges = sanitizeWeightRanges(DEFAULT_WEIGHT_RANGES);
    savePrefs(state.prefs);
    syncSettingsInputs();
    (onExercisesOrRangesChanged || onRoutinesChanged)?.();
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
    showToast("已匯出本機備份檔");
  });

  // Import & Cloud Restore Comparison Modal
  const importBtn = document.getElementById("backup-import-btn");
  const importFileInp = document.getElementById("backup-import-file");
  const restoreModal = document.getElementById("backup-restore-modal");
  const restoreMetaEl = document.getElementById("backup-restore-meta");
  const restoreCompareEl = document.getElementById("backup-restore-compare");

  function closeBackupRestoreModal() {
    pendingImportPayload = null;
    restoreModal?.classList.add("hidden");
  }

  registerModalClose("backup-restore-modal", closeBackupRestoreModal);

  function openBackupRestoreModal(sourceLabel, parsed, fallbackDate = "") {
    pendingImportPayload = parsed.data;
    const d = parsed.data;
    const timeLabel = parsed.exportedAt
      ? parsed.exportedAt.slice(0, 10)
      : fallbackDate
      ? fallbackDate.slice(0, 10)
      : "未知日期";
    if (restoreMetaEl) {
      restoreMetaEl.textContent = `${sourceLabel} · ${timeLabel} · v${parsed.version}`;
    }
    if (restoreCompareEl) {
      const curRoutines = Array.isArray(state.routines) ? state.routines.length : 0;
      const nextRoutines = Array.isArray(d.routines) ? d.routines.length : 0;
      restoreCompareEl.innerHTML = `
        <div class="gb-tile p-3 space-y-1.5">
          <div class="text-[11px] font-bold text-muted">目前本機</div>
          <div class="space-y-0.5 text-ink">
            <div class="flex justify-between"><span>訓練</span><strong>${state.workoutLogs.length}</strong></div>
            <div class="flex justify-between"><span>體態</span><strong>${state.bodyLogs.length}</strong></div>
            <div class="flex justify-between"><span>飲食</span><strong>${state.nutritionLogs.length}</strong></div>
            <div class="flex justify-between"><span>課表</span><strong>${curRoutines}</strong></div>
            <div class="flex justify-between"><span>自訂動作</span><strong>${state.customExercises.length}</strong></div>
          </div>
        </div>
        <div class="gb-pill-accent rounded-2xl p-3 space-y-1.5">
          <div class="text-[11px] font-bold text-accent">即將還原</div>
          <div class="space-y-0.5 text-ink">
            <div class="flex justify-between"><span>訓練</span><strong>${d.workoutLogs.length}</strong></div>
            <div class="flex justify-between"><span>體態</span><strong>${d.bodyLogs.length}</strong></div>
            <div class="flex justify-between"><span>飲食</span><strong>${d.nutritionLogs.length}</strong></div>
            <div class="flex justify-between"><span>課表</span><strong>${nextRoutines}</strong></div>
            <div class="flex justify-between"><span>自訂動作</span><strong>${d.customExercises.length}</strong></div>
          </div>
        </div>
      `;
    }
    restoreModal?.classList.remove("hidden");
    setTimeout(() => document.getElementById("backup-import-cancel")?.focus(), 20);
  }

  restoreModal?.addEventListener("click", (e) => {
    if (e.target === restoreModal) closeBackupRestoreModal();
  });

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
        openBackupRestoreModal("本機檔案", parsed);
      } catch (_) {
        showToast("備份檔格式不符，請確認選擇正確的 GymBro 備份檔");
      }
    };
    reader.readAsText(file);
  });

  document.getElementById("backup-import-cancel")?.addEventListener("click", closeBackupRestoreModal);

  document.getElementById("backup-import-apply")?.addEventListener("click", () => {
    if (!pendingImportPayload) return;
    const prevSnapshot = JSON.parse(JSON.stringify(buildBackupPayload(state).data));
    applyBackupDataToState(state, pendingImportPayload);
    closeBackupRestoreModal();
    applyTheme(state.prefs.theme);
    renderThemePicker();
    syncSettingsInputs();
    updateBackupStats();
    onFullReload?.();
    showToast("已還原備份資料", {
      undoLabel: "復原",
      durationMs: 6000,
      onUndo: () => {
        applyBackupDataToState(state, prevSnapshot);
        applyTheme(state.prefs.theme);
        renderThemePicker();
        syncSettingsInputs();
        updateBackupStats();
        onFullReload?.();
        showToast("已復原還原前的資料");
      }
    });
  });

  // Collapsible Local File Backup (Settings 2B)
  const localBackupToggle = document.getElementById("local-backup-toggle");
  const localBackupBody = document.getElementById("local-backup-body");
  const localBackupChevron = document.getElementById("local-backup-chevron");
  let localBackupUserToggled = false;

  function setLocalBackupExpanded(expanded) {
    if (!localBackupBody || !localBackupToggle) return;
    localBackupBody.classList.toggle("hidden", !expanded);
    localBackupToggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    if (localBackupChevron) {
      localBackupChevron.style.transform = expanded ? "rotate(180deg)" : "rotate(0deg)";
    }
  }

  localBackupToggle?.addEventListener("click", () => {
    localBackupUserToggled = true;
    const isOpen = !localBackupBody?.classList.contains("hidden");
    setLocalBackupExpanded(!isOpen);
  });

  // Google Drive Cloud Backup (Scheme A: appDataFolder)
  function formatCloudSyncTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad2 = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  let cloudBusy = false;

  function setCloudBusy(busy, activeBtn = null, busyLabel = "") {
    cloudBusy = busy;
    const controls = [
      document.getElementById("cloud-connect-btn"),
      document.getElementById("cloud-backup-now-btn"),
      document.getElementById("cloud-restore-btn"),
      document.getElementById("cloud-download-btn"),
      document.getElementById("cloud-disconnect-btn"),
      document.getElementById("cloud-auto-sync-toggle")
    ];
    controls.forEach((el) => {
      if (!el) return;
      el.disabled = busy;
      if (busy) el.setAttribute("aria-busy", "true");
      else el.removeAttribute("aria-busy");
    });

    if (activeBtn) {
      const spanEl = activeBtn.querySelector("span:last-child");
      if (busy && busyLabel && spanEl) {
        if (!activeBtn.dataset.origLabel) activeBtn.dataset.origLabel = spanEl.textContent;
        spanEl.textContent = busyLabel;
      } else if (!busy && activeBtn.dataset.origLabel && spanEl) {
        spanEl.textContent = activeBtn.dataset.origLabel;
        delete activeBtn.dataset.origLabel;
      }
    }
    if (!busy) renderCloudBackupUI();
  }

  function renderCloudBackupUI() {
    const panelEl = document.getElementById("cloud-sync-panel");
    const iconWrap = document.getElementById("cloud-hero-icon-wrap");
    const badgeEl = document.getElementById("cloud-status-badge");
    const dotEl = document.getElementById("cloud-status-dot");
    const textEl = document.getElementById("cloud-status-text");
    const subEl = document.getElementById("cloud-last-sync");
    const discBtn = document.getElementById("cloud-disconnect-btn");
    const discWrap = document.getElementById("cloud-disconnected-actions");
    const connWrap = document.getElementById("cloud-connected-actions");
    const autoToggle = document.getElementById("cloud-auto-sync-toggle");
    const connectBtn = document.getElementById("cloud-connect-btn");
    const backupNowBtn = document.getElementById("cloud-backup-now-btn");
    const restoreBtn = document.getElementById("cloud-restore-btn");
    const downloadBtn = document.getElementById("cloud-download-btn");
    if (!badgeEl || !subEl) return;

    const configured = isCloudConfigured();
    const meta = getCloudMeta();
    const isOffline = typeof navigator !== "undefined" && !navigator.onLine;

    const setBadgeState = (stateKey, text, badgeCls, dotCls, iconCls, iconName) => {
      if (panelEl) panelEl.dataset.cloudState = stateKey;
      if (textEl) textEl.textContent = text;
      badgeEl.className = `inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${badgeCls}`;
      if (dotEl) dotEl.className = `w-1.5 h-1.5 rounded-full ${dotCls}`;
      if (iconWrap) {
        iconWrap.className = `w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${iconCls}`;
        iconWrap.innerHTML = iconHtml(iconName, "w-5 h-5");
      }
    };

    if (!configured) {
      setBadgeState("disconnected", "待設定", "bg-surface text-muted", "bg-muted", "bg-surface text-accent", "cloud");
      subEl.textContent = "尚未設定 Google Client ID";
      discBtn?.classList.add("hidden");
      discWrap?.classList.remove("hidden");
      connWrap?.classList.add("hidden");
      if (connectBtn) connectBtn.disabled = true;
      if (!localBackupUserToggled) setLocalBackupExpanded(true);
      return;
    }

    if (!meta.connected) {
      setBadgeState("disconnected", isOffline ? "離線" : "未連結", "bg-surface text-muted", "bg-muted", "bg-surface text-accent", "cloud");
      subEl.textContent = isOffline ? "目前離線，連線後可連結 Google 帳號" : "私密同步至 Google 雲端硬碟（僅此 App 可見）";
      discBtn?.classList.add("hidden");
      discWrap?.classList.remove("hidden");
      connWrap?.classList.add("hidden");
      if (connectBtn && !cloudBusy) connectBtn.disabled = isOffline;
      if (!localBackupUserToggled) setLocalBackupExpanded(true);
      return;
    }

    discBtn?.classList.remove("hidden");
    discWrap?.classList.add("hidden");
    connWrap?.classList.remove("hidden");
    if (autoToggle) autoToggle.setAttribute("aria-checked", meta.autoSync ? "true" : "false");
    if (!localBackupUserToggled) setLocalBackupExpanded(false);

    if (!cloudBusy) {
      [backupNowBtn, restoreBtn, downloadBtn].forEach((b) => {
        if (b) b.disabled = isOffline;
      });
    }

    const timeText = formatCloudSyncTime(meta.lastSyncAt);
    const needsPermanentUpgrade = isPermanentAuthEnabled() && !hasPermanentRefreshToken();

    if (isOffline) {
      setBadgeState("pending", "離線", "gb-pill-warn", "bg-warn", "gb-pill-warn", "cloud");
      subEl.textContent = "離線中・變更已保存於本機，連線後自動同步";
    } else if (meta.pendingSync) {
      setBadgeState("pending", "待同步", "gb-pill-warn", "bg-warn", "gb-pill-warn", "cloud");
      if (meta.lastError === "AUTH_REQUIRED" || meta.lastError === "AUTH_EXPIRED") {
        subEl.textContent = `${timeText ? `同步於 ${timeText} · ` : ""}授權已過期，點立即備份重新連結`;
      } else {
        subEl.textContent = `${timeText ? `同步於 ${timeText} · ` : ""}有未同步變更，點立即備份`;
      }
    } else if (needsPermanentUpgrade) {
      setBadgeState("pending", "待同步", "gb-pill-warn", "bg-warn", "gb-pill-warn", "cloud");
      subEl.textContent = "點立即備份重新授權一次即可自動同步";
    } else {
      setBadgeState("connected", "已連結", "gb-pill-done", "bg-done", "gb-pill-done", "cloud-check");
      subEl.textContent = timeText ? `同步於 ${timeText}` : "尚未建立雲端備份";
    }
  }

  window.addEventListener("online", renderCloudBackupUI);
  window.addEventListener("offline", renderCloudBackupUI);

  function mapCloudErrorMsg(err) {
    const code = err?.message || "";
    if (code === "NO_CLIENT_ID") return "尚未設定 Google Client ID";
    if (code === "OFFLINE") return "目前為離線狀態，請連線後再試";
    if (code === "AUTH_CANCELLED" || code === "popup_closed") return "已取消 Google 登入";
    if (code === "AUTH_FAILED") return "Google 登入授權失敗，請再試一次";
    if (code === "AUTH_EXPIRED" || code === "AUTH_REQUIRED") return "登入授權已過期，請再點一次重新授權";
    if (code === "GIS_LOAD_TIMEOUT" || code === "GIS_LOAD_FAILED" || code === "GIS_UNAVAILABLE") {
      return "無法載入 Google 登入元件，請檢查網路連線";
    }
    if (code.startsWith("DRIVE_LIST_") || code.startsWith("DRIVE_UPLOAD_") || code.startsWith("DRIVE_DOWNLOAD_")) {
      const status = code.split("_").pop();
      return status === "403" || status === "429"
        ? "Google Drive 請求受限，請稍後再試"
        : `Google Drive 回應異常（${status}）`;
    }
    if (code.startsWith("WORKER_EXCHANGE_FAILED") || code.startsWith("WORKER_REFRESH_FAILED")) {
      const colonIdx = code.indexOf(":");
      const detail = colonIdx >= 0 ? code.slice(colonIdx + 1) : "";
      return detail ? `雲端授權服務回應異常（${detail}）` : "雲端授權服務回應異常，請確認 Worker 設定";
    }
    return "雲端同步失敗，請稍後再試";
  }

  document.getElementById("cloud-connect-btn")?.addEventListener("click", async (e) => {
    if (cloudBusy) return;
    if (!isCloudConfigured()) {
      showToast("尚未設定 Google Client ID");
      return;
    }
    const btn = e.currentTarget;
    setCloudBusy(true, btn, "連結中…");
    try {
      const { remoteFile } = await connectCloudDrive();
      showToast(remoteFile ? "已連結 Google Drive（雲端已有備份檔）" : "已連結 Google Drive");
    } catch (err) {
      showToast(mapCloudErrorMsg(err));
    } finally {
      setCloudBusy(false, btn);
    }
  });

  document.getElementById("cloud-backup-now-btn")?.addEventListener("click", async (e) => {
    if (cloudBusy) return;
    const btn = e.currentTarget;
    setCloudBusy(true, btn, "備份中…");
    try {
      await uploadCloudBackup(state, { interactive: true });
      updateBackupStats();
      showToast("已完成雲端備份");
    } catch (err) {
      showToast(mapCloudErrorMsg(err));
    } finally {
      setCloudBusy(false, btn);
    }
  });

  document.getElementById("cloud-restore-btn")?.addEventListener("click", async (e) => {
    if (cloudBusy) return;
    const btn = e.currentTarget;
    setCloudBusy(true, btn, "讀取中…");
    try {
      const res = await fetchCloudBackupRaw({ interactive: true });
      if (!res) {
        showToast("雲端尚無備份檔");
        return;
      }
      const parsed = parseAndValidateBackup(res.rawText);
      openBackupRestoreModal("Google Drive 雲端備份", parsed, res.modifiedTime || "");
    } catch (err) {
      showToast(err?.message === "INVALID_STRUCTURE" ? "雲端備份檔格式不符" : mapCloudErrorMsg(err));
    } finally {
      setCloudBusy(false, btn);
    }
  });

  document.getElementById("cloud-download-btn")?.addEventListener("click", async (e) => {
    if (cloudBusy) return;
    const btn = e.currentTarget;
    setCloudBusy(true, btn, "下載中…");
    try {
      const res = await fetchCloudBackupRaw({ interactive: true });
      if (!res) {
        showToast("雲端尚無備份檔");
        return;
      }
      const now = new Date();
      const pad2 = (n) => String(n).padStart(2, "0");
      const dateTag = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
      const blob = new Blob([res.rawText], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `GymBro_Cloud_Backup_${dateTag}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("已下載雲端備份檔");
    } catch (err) {
      showToast(mapCloudErrorMsg(err));
    } finally {
      setCloudBusy(false, btn);
    }
  });

  document.getElementById("cloud-disconnect-btn")?.addEventListener("click", () => {
    if (cloudBusy) return;
    openConfirmDeleteModal(
      "中斷 Google Drive 連結？",
      "中斷後將停止自動同步，本機與雲端既有的備份資料都不會被刪除。",
      () => {
        disconnectCloudDrive();
        renderCloudBackupUI();
        showToast("已中斷 Google Drive 連結");
      }
    );
  });

  document.getElementById("cloud-auto-sync-toggle")?.addEventListener("click", () => {
    const next = !getCloudMeta().autoSync;
    setCloudAutoSync(next);
    triggerHaptic(10);
    renderCloudBackupUI();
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
      "確定要清除本機所有訓練、體態、飲食與設定嗎？此動作無法復原（會同時中斷此裝置的 Google Drive 連結，但雲端既有備份檔不受影響）。",
      async () => {
        clearAllCloudStorage();
        await clearVaultSnapshot();
        Object.values(STORAGE_KEYS).forEach((k) => {
          try { localStorage.removeItem(k); } catch (_) {}
        });
        window.location.reload();
      }
    );
  });

  // Exercise Library Manager (Add / Edit / Delete in Settings)
  (function bindExerciseManager() {
    const openBtn = document.getElementById("open-exercise-manager-btn");
    const modal = document.getElementById("exercise-manager-modal");
    const closeBtn = document.getElementById("ex-mgr-close-btn");
    const addBtn = document.getElementById("ex-mgr-add-btn");
    const form = document.getElementById("ex-mgr-form");
    const formTitle = document.getElementById("ex-mgr-form-title");
    const nameInp = document.getElementById("ex-mgr-name");
    const catSel = document.getElementById("ex-mgr-cat");
    const equipSel = document.getElementById("ex-mgr-equip");
    const codeWrap = document.getElementById("ex-mgr-machine-wrap");
    const codeInp = document.getElementById("ex-mgr-machine-code");
    const weightInp = document.getElementById("ex-mgr-weight");
    const unitSel = document.getElementById("ex-mgr-unit");
    const repsInp = document.getElementById("ex-mgr-reps");
    const setsInp = document.getElementById("ex-mgr-sets");
    const tierSel = document.getElementById("ex-mgr-tier");
    const cancelFormBtn = document.getElementById("ex-mgr-cancel-btn");
    const saveFormBtn = document.getElementById("ex-mgr-save-btn");
    const searchInp = document.getElementById("ex-mgr-search");
    const listEl = document.getElementById("ex-mgr-list");
    if (!modal || !listEl) return;

    let activeCat = "all";
    let editingExId = null;

    if (equipSel) {
      equipSel.innerHTML = EQUIPMENT_OPTIONS.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("");
    }

    function syncMachineVisibility(shouldFocus = false) {
      const isM = equipSel?.value === "機台";
      codeWrap?.classList.toggle("hidden", !isM);
      if (isM && shouldFocus) setTimeout(() => codeInp?.focus(), 30);
    }

    equipSel?.addEventListener("change", () => syncMachineVisibility(true));

    function openForm(ex = null) {
      editingExId = ex ? ex.id : null;
      if (formTitle) formTitle.textContent = ex ? `編輯「${ex.name}」` : "新增自訂動作";
      if (nameInp) nameInp.value = ex ? ex.name : "";
      if (catSel) catSel.value = ex?.cat || "胸";
      const eq = parseEquipmentState(ex?.equip, ex?.customEquip);
      if (equipSel) equipSel.value = eq.base || "槓鈴";
      if (codeInp) codeInp.value = eq.code || "";
      if (weightInp) weightInp.value = String(ex?.weight ?? 20);
      if (unitSel) unitSel.value = ex?.unit || state.prefs.defaultUnit || "kg";
      if (repsInp) repsInp.value = String(ex?.reps ?? 12);
      if (setsInp) setsInp.value = String(ex?.sets ?? 4);
      if (tierSel) tierSel.value = ex?.weightTier || "medium";
      syncMachineVisibility(false);
      form?.classList.remove("hidden");
      setTimeout(() => nameInp?.focus(), 40);
    }

    function renderExList() {
      const q = (searchInp?.value || "").trim().toLowerCase();
      const all = getMergedExercises(state).filter((ex) => {
        if (activeCat !== "all" && ex.cat !== activeCat) return false;
        if (!q) return true;
        const eqLabel = formatEquipmentLabel(ex.equip, ex.customEquip).toLowerCase();
        return ex.name.toLowerCase().includes(q) || (ex.cat || "").toLowerCase().includes(q) || eqLabel.includes(q);
      });

      if (!all.length) {
        listEl.innerHTML = `<div class="text-xs text-muted text-center py-6">找不到符合條件的動作</div>`;
        return;
      }

      listEl.innerHTML = all
        .map((ex) => {
          const eqLabel = formatEquipmentLabel(ex.equip, ex.customEquip);
          return `
            <div class="flex items-center justify-between gap-2 gb-tile px-3.5 py-2.5 text-xs">
              <div class="min-w-0 flex-1">
                <div class="font-bold text-ink truncate">${escapeHtml(ex.name)}</div>
                <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                  <span class="px-2 py-0.5 rounded-full border border-muted/35 text-muted text-[10px]">${escapeHtml(ex.cat || "其他")}</span>
                  <span class="px-2 py-0.5 rounded-full border border-muted/35 text-muted text-[10px]">${escapeHtml(eqLabel)}</span>
                  <span class="text-[11px] text-muted tabular-nums">${ex.weight} ${escapeHtml(ex.unit || "kg")} · ${escapeHtml(ex.reps)}×${ex.sets}</span>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" data-mgr-edit="${escapeHtml(ex.id)}" aria-label="編輯 ${escapeHtml(ex.name)}" class="ex-mgr-edit-btn w-9 h-9 rounded-full bg-surface text-muted hover:text-accent flex items-center justify-center">
                  ${iconHtml("edit", "w-4 h-4")}
                </button>
                <button type="button" data-mgr-del="${escapeHtml(ex.id)}" aria-label="刪除 ${escapeHtml(ex.name)}" class="ex-mgr-del-btn w-9 h-9 rounded-full bg-surface text-muted hover:text-danger flex items-center justify-center">
                  ${iconHtml("trash", "w-4 h-4")}
                </button>
              </div>
            </div>
          `;
        })
        .join("");

      listEl.querySelectorAll(".ex-mgr-edit-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = getMergedExercises(state).find((x) => x.id === btn.dataset.mgrEdit);
          if (target) openForm(target);
        });
      });

      listEl.querySelectorAll(".ex-mgr-del-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.mgrDel;
          const target = getMergedExercises(state).find((x) => x.id === id);
          if (!target) return;
          openConfirmDeleteModal(
            "刪除動作",
            `確定要從動作庫移除「${target.name}」嗎？（既有訓練歷史紀錄會保留）`,
            () => {
              const customIdx = state.customExercises.findIndex((x) => x.id === id);
              if (customIdx >= 0) {
                const removed = state.customExercises.splice(customIdx, 1)[0];
                safeSaveStorage(STORAGE_KEYS.customExercises, state.customExercises);
                showToast(`已移除「${removed.name}」`, {
                  onUndo: () => {
                    state.customExercises.splice(customIdx, 0, removed);
                    safeSaveStorage(STORAGE_KEYS.customExercises, state.customExercises);
                    renderExList();
                    updateBackupStats();
                    (onExercisesOrRangesChanged || onRoutinesChanged)?.();
                  }
                });
              } else {
                if (!state.hiddenExercises.includes(id)) {
                  state.hiddenExercises.push(id);
                  safeSaveStorage(STORAGE_KEYS.hiddenExercises, state.hiddenExercises);
                }
                showToast(`已移除「${target.name}」`, {
                  onUndo: () => {
                    state.hiddenExercises = state.hiddenExercises.filter((x) => x !== id);
                    safeSaveStorage(STORAGE_KEYS.hiddenExercises, state.hiddenExercises);
                    renderExList();
                    updateBackupStats();
                    (onExercisesOrRangesChanged || onRoutinesChanged)?.();
                  }
                });
              }
              renderExList();
              updateBackupStats();
              (onExercisesOrRangesChanged || onRoutinesChanged)?.();
            }
          );
        });
      });
    }

    openBtn?.addEventListener("click", () => {
      form?.classList.add("hidden");
      if (searchInp) searchInp.value = "";
      renderExList();
      modal.classList.remove("hidden");
    });

    closeBtn?.addEventListener("click", () => {
      form?.classList.add("hidden");
      modal.classList.add("hidden");
    });

    modal.addEventListener("click", (e) => {
      const ae = document.activeElement;
      const focused = ae && modal.contains(ae) && (ae.tagName === "INPUT" || ae.tagName === "SELECT" || ae.tagName === "TEXTAREA");
      if (e.target === modal) {
        if (focused) { ae.blur(); return; }
        form?.classList.add("hidden");
        modal.classList.add("hidden");
      } else if (focused && !e.target.closest("input, select, textarea, button, label")) {
        ae.blur();
      }
    });

    addBtn?.addEventListener("click", () => openForm(null));
    cancelFormBtn?.addEventListener("click", () => {
      editingExId = null;
      form?.classList.add("hidden");
    });

    saveFormBtn?.addEventListener("click", () => {
      const name = (nameInp?.value || "").trim();
      if (!name) {
        showToast("請輸入動作名稱");
        nameInp?.focus();
        return;
      }
      const rawEquip = equipSel?.value || "槓鈴";
      const code = codeInp ? codeInp.value.trim().replace(/^機[台臺]\s*[-－—]?\s*/, "") : "";
      const equip = rawEquip === "機台" && code ? `機台-${code}` : rawEquip;
      const customEquip = rawEquip === "機台" ? code : "";
      const cat = catSel?.value || "胸";
      const parsedW = parseFloat(weightInp?.value);
      const isBw = isBodyweightLoadItem({ name, cat, equip, customEquip });
      const weight = Number.isFinite(parsedW) ? (isBw ? parsedW : Math.max(0, parsedW)) : 0;
      const payload = {
        name,
        cat,
        equip,
        customEquip,
        weight,
        unit: unitSel?.value === "lbs" ? "lbs" : "kg",
        reps: (repsInp?.value || "").trim() || "12",
        sets: Math.max(1, Math.min(12, parseInt(setsInp?.value, 10) || 4)),
        weightTier: tierSel?.value || "medium"
      };

      const editedId = editingExId;
      if (editedId) {
        const customIdx = state.customExercises.findIndex((x) => x.id === editedId);
        if (customIdx >= 0) {
          state.customExercises[customIdx] = { ...state.customExercises[customIdx], ...payload };
          safeSaveStorage(STORAGE_KEYS.customExercises, state.customExercises);
        } else {
          state.exerciseOverrides[editedId] = payload;
          safeSaveStorage(STORAGE_KEYS.exerciseOverrides, state.exerciseOverrides);
        }
        (state.routines || []).forEach((r) => {
          (r.cards || []).forEach((c) => {
            if (c.libId === editedId) {
              c.name = payload.name;
              c.cat = payload.cat;
              c.equip = payload.equip;
              c.customEquip = payload.customEquip;
              c.weightTier = payload.weightTier;
            }
          });
        });
        safeSaveStorage(STORAGE_KEYS.routines, state.routines);
      } else {
        state.customExercises.unshift({
          id: "custom_ex_" + Date.now(),
          ...payload,
          cue: "依當日體感控制離心與呼吸"
        });
        safeSaveStorage(STORAGE_KEYS.customExercises, state.customExercises);
      }

      editingExId = null;
      form?.classList.add("hidden");
      renderExList();
      updateBackupStats();
      if (editedId && onExerciseUpdated) {
        onExerciseUpdated(editedId, payload);
      } else {
        (onExercisesOrRangesChanged || onRoutinesChanged)?.();
      }
    });

    searchInp?.addEventListener("input", renderExList);
    modal.querySelectorAll(".ex-mgr-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCat = btn.dataset.mgrCat;
        modal.querySelectorAll(".ex-mgr-cat-btn").forEach((b) => {
          const on = b.dataset.mgrCat === activeCat;
          b.className = on
            ? "ex-mgr-cat-btn px-3 py-1 rounded-full text-xs font-bold bg-accent text-accent-ink whitespace-nowrap shrink-0"
            : "ex-mgr-cat-btn px-3 py-1 rounded-full text-xs font-medium bg-elevated text-muted whitespace-nowrap shrink-0";
        });
        renderExList();
      });
    });
  })();

  function renderSettingsPage() {
    resetWipeSwipe();
    renderThemePicker();
    syncSettingsInputs();
    renderSettingsPackButtons();
    updateBackupStats();
    renderCloudBackupUI();
  }

  function triggerAutoCloudBackup() {
    scheduleAutoCloudBackup(state, () => {
      renderCloudBackupUI();
      updateBackupStats();
    });
  }

  return {
    renderSettingsPage,
    updateBackupStats,
    syncSettingsInputs,
    triggerAutoCloudBackup
  };
}
