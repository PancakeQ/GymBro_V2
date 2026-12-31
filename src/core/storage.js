import { DEFAULT_ROUTINES, DEFAULT_ROUTINE_TEMPLATES } from "../data/routines.js";
import { DEFAULT_NUTRITION_PRESETS } from "../data/foods.js";
import { BASE_EXERCISE_LIBRARY } from "../data/exercises.js";
import { loadVaultSnapshot, saveVaultSnapshot } from "./vault.js";

// IMPORTANT: NEVER rename existing `gymbro_v2_app_*` keys across updates,
// otherwise returning PWA users will lose access to their local records.
export const STORAGE_KEYS = {
  workoutLogs: "gymbro_v2_app_workout_logs",
  bodyLogs: "gymbro_v2_app_body_logs",
  nutritionLogs: "gymbro_v2_app_nutrition_logs",
  nutritionPresets: "gymbro_v2_app_nutrition_presets",
  foodCombos: "gymbro_v2_app_food_combos",
  customExercises: "gymbro_v2_app_custom_exercises",
  exerciseOverrides: "gymbro_v2_app_exercise_overrides",
  hiddenExercises: "gymbro_v2_app_hidden_exercises",
  routines: "gymbro_v2_app_routines",
  routineTemplates: "gymbro_v2_app_routine_templates",
  prefs: "gymbro_v2_app_prefs",
  todayDraft: "gymbro_v2_app_today_draft",
  onboarded: "gymbro_v2_app_onboarded",
  lastBackupAt: "gymbro_v2_app_last_backup_at"
};

export const DEFAULT_WEIGHT_RANGES = {
  small: { minKg: 0, maxKg: 30 },
  medium: { minKg: 0, maxKg: 80 },
  large: { minKg: 0, maxKg: 180 },
  bodyweight: { minKg: -60, maxKg: 60 }
};

export const DEFAULT_PREFS = {
  theme: "midnight",
  defaultUnit: "kg",
  restSec: 90,
  restSound: "on",
  restNotify: "on",
  holdMs: 400,
  profile: {
    gender: "male",
    heightCm: 175,
    age: 30
  },
  nutActivity: 1.45,
  nutDeficit: -200,
  weightRanges: JSON.parse(JSON.stringify(DEFAULT_WEIGHT_RANGES))
};

export function safeLoadStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

let vaultSyncTimer = null;
function scheduleVaultSync() {
  if (vaultSyncTimer) clearTimeout(vaultSyncTimer);
  vaultSyncTimer = setTimeout(() => {
    vaultSyncTimer = null;
    const snap = {};
    Object.values(STORAGE_KEYS).forEach((k) => {
      try {
        const raw = localStorage.getItem(k);
        if (raw !== null) snap[k] = raw;
      } catch (_) {}
    });
    if (Object.keys(snap).length > 0) {
      saveVaultSnapshot(snap);
    }
  }, 800);
}

export function safeSaveStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    if (key !== STORAGE_KEYS.todayDraft) {
      scheduleVaultSync();
    }
  } catch (err) {
    console.warn("[GymBro] localStorage write failed:", key, err);
  }
}

export function sanitizeWeightRanges(raw) {
  const out = {};
  ["small", "medium", "large"].forEach((tier) => {
    const def = DEFAULT_WEIGHT_RANGES[tier];
    const src = (raw && raw[tier]) || {};
    let minKg = parseFloat(src.minKg);
    let maxKg = parseFloat(src.maxKg);
    if (!Number.isFinite(minKg) || minKg < 0) minKg = def.minKg;
    if (!Number.isFinite(maxKg) || maxKg <= minKg) maxKg = Math.max(minKg + 10, def.maxKg);
    minKg = Math.min(490, Math.round(minKg * 10) / 10);
    maxKg = Math.min(500, Math.max(minKg + 1, Math.round(maxKg * 10) / 10));
    out[tier] = { minKg, maxKg };
  });
  const bwDef = DEFAULT_WEIGHT_RANGES.bodyweight;
  const bwSrc = (raw && raw.bodyweight) || {};
  let bwMin = parseFloat(bwSrc.minKg);
  let bwMax = parseFloat(bwSrc.maxKg);
  if (!Number.isFinite(bwMin)) bwMin = bwDef.minKg;
  bwMin = Math.max(-150, Math.min(0, Math.round(bwMin * 10) / 10));
  if (!Number.isFinite(bwMax) || bwMax < Math.max(10, bwMin + 10)) bwMax = Math.max(bwMin + 10, bwDef.maxKg);
  bwMax = Math.min(200, Math.max(Math.max(10, bwMin + 10), Math.round(bwMax * 10) / 10));
  out.bodyweight = { minKg: bwMin, maxKg: bwMax };
  return out;
}

export function loadPrefs() {
  const saved = safeLoadStorage(STORAGE_KEYS.prefs, {});
  const merged = {
    ...DEFAULT_PREFS,
    ...(saved && typeof saved === "object" ? saved : {}),
    profile: {
      ...DEFAULT_PREFS.profile,
      ...(saved?.profile || {})
    },
    weightRanges: sanitizeWeightRanges(saved?.weightRanges)
  };
  if (merged.theme === "carbon") merged.theme = "midnight";
  return merged;
}

export function savePrefs(prefs) {
  safeSaveStorage(STORAGE_KEYS.prefs, prefs);
}

export function createInitialAppState() {
  const workoutLogs = safeLoadStorage(STORAGE_KEYS.workoutLogs, []);
  const bodyLogs = safeLoadStorage(STORAGE_KEYS.bodyLogs, []);
  const nutritionLogs = safeLoadStorage(STORAGE_KEYS.nutritionLogs, []);
  const savedPresets = safeLoadStorage(STORAGE_KEYS.nutritionPresets, null);
  const nutritionPresets = Array.isArray(savedPresets)
    ? savedPresets
    : JSON.parse(JSON.stringify(DEFAULT_NUTRITION_PRESETS));
  const foodCombos = safeLoadStorage(STORAGE_KEYS.foodCombos, []);
  const customExercises = safeLoadStorage(STORAGE_KEYS.customExercises, []);
  const exerciseOverrides = safeLoadStorage(STORAGE_KEYS.exerciseOverrides, {});
  const hiddenExercises = safeLoadStorage(STORAGE_KEYS.hiddenExercises, []);
  const savedRoutines = safeLoadStorage(STORAGE_KEYS.routines, null);
  const routines = Array.isArray(savedRoutines) && savedRoutines.length
    ? savedRoutines
    : JSON.parse(JSON.stringify(DEFAULT_ROUTINES));
  const savedTemplates = safeLoadStorage(STORAGE_KEYS.routineTemplates, null);
  const routineTemplates = Array.isArray(savedTemplates)
    ? savedTemplates
    : JSON.parse(JSON.stringify(DEFAULT_ROUTINE_TEMPLATES));

  return {
    workoutLogs: Array.isArray(workoutLogs) ? workoutLogs : [],
    bodyLogs: Array.isArray(bodyLogs) ? bodyLogs : [],
    nutritionLogs: Array.isArray(nutritionLogs) ? nutritionLogs : [],
    nutritionPresets,
    foodCombos: Array.isArray(foodCombos) ? foodCombos : [],
    customExercises: Array.isArray(customExercises) ? customExercises : [],
    exerciseOverrides: exerciseOverrides && typeof exerciseOverrides === "object" && !Array.isArray(exerciseOverrides) ? exerciseOverrides : {},
    hiddenExercises: Array.isArray(hiddenExercises) ? hiddenExercises : [],
    routines,
    routineTemplates,
    prefs: loadPrefs()
  };
}

export function getMergedExercises(state) {
  const hiddenSet = new Set(Array.isArray(state?.hiddenExercises) ? state.hiddenExercises : []);
  const overrides = state?.exerciseOverrides || {};
  const baseList = BASE_EXERCISE_LIBRARY
    .filter((ex) => !hiddenSet.has(ex.id))
    .map((ex) => (overrides[ex.id] ? { ...ex, ...overrides[ex.id], id: ex.id, isBase: true } : { ...ex, isBase: true }));
  const customList = (Array.isArray(state?.customExercises) ? state.customExercises : []).map((ex) => ({
    ...ex,
    isBase: false
  }));
  return [...customList, ...baseList];
}

export async function recoverFromVaultIfNeeded(state) {
  const hasLocalData =
    (state.workoutLogs && state.workoutLogs.length > 0) ||
    (state.bodyLogs && state.bodyLogs.length > 0) ||
    (state.nutritionLogs && state.nutritionLogs.length > 0) ||
    (state.customExercises && state.customExercises.length > 0) ||
    safeLoadStorage(STORAGE_KEYS.onboarded, false);
  if (hasLocalData) return false;

  const snap = await loadVaultSnapshot();
  if (!snap || !snap.data || typeof snap.data !== "object") return false;
  const entries = Object.entries(snap.data);
  if (!entries.length) return false;

  entries.forEach(([k, raw]) => {
    try {
      if (typeof raw === "string") localStorage.setItem(k, raw);
    } catch (_) {}
  });

  const fresh = createInitialAppState();
  Object.assign(state, fresh);
  return true;
}

export function recordLastBackupTimestamp() {
  const iso = new Date().toISOString();
  safeSaveStorage(STORAGE_KEYS.lastBackupAt, iso);
  return iso;
}

export function getLastBackupTimestamp() {
  return safeLoadStorage(STORAGE_KEYS.lastBackupAt, null);
}

export function getDaysSinceLastBackup() {
  const iso = getLastBackupTimestamp();
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.floor(ms / 86400000);
}

export function buildBackupPayload(state) {
  return {
    app: "GymBro",
    version: "2.0",
    exportedAt: new Date().toISOString(),
    data: {
      workoutLogs: state.workoutLogs,
      bodyLogs: state.bodyLogs,
      nutritionLogs: state.nutritionLogs,
      nutritionPresets: state.nutritionPresets,
      foodCombos: state.foodCombos,
      customExercises: state.customExercises,
      exerciseOverrides: state.exerciseOverrides,
      hiddenExercises: state.hiddenExercises,
      routines: state.routines,
      routineTemplates: state.routineTemplates,
      preferences: state.prefs
    }
  };
}

export function parseAndValidateBackup(rawText) {
  const parsed = JSON.parse(String(rawText || ""));
  const d = parsed && parsed.data ? parsed.data : parsed;
  if (!d || typeof d !== "object") {
    throw new Error("INVALID_STRUCTURE");
  }
  const hasAny =
    Array.isArray(d.workoutLogs) ||
    Array.isArray(d.bodyLogs) ||
    Array.isArray(d.nutritionLogs) ||
    Array.isArray(d.routines) ||
    Array.isArray(d.combosConfig) ||
    Array.isArray(d.customExercises);
  if (!hasAny) {
    throw new Error("INVALID_STRUCTURE");
  }
  return {
    exportedAt: parsed.exportedAt || null,
    version: parsed.version || "1.0",
    data: {
      workoutLogs: Array.isArray(d.workoutLogs) ? d.workoutLogs : [],
      bodyLogs: Array.isArray(d.bodyLogs) ? d.bodyLogs : [],
      nutritionLogs: Array.isArray(d.nutritionLogs) ? d.nutritionLogs : [],
      nutritionPresets: Array.isArray(d.nutritionPresets) ? d.nutritionPresets : null,
      foodCombos: Array.isArray(d.foodCombos) ? d.foodCombos : null,
      customExercises: Array.isArray(d.customExercises) ? d.customExercises : [],
      exerciseOverrides: d.exerciseOverrides && typeof d.exerciseOverrides === "object" ? d.exerciseOverrides : null,
      hiddenExercises: Array.isArray(d.hiddenExercises) ? d.hiddenExercises : null,
      routines: Array.isArray(d.routines) ? d.routines : (Array.isArray(d.combosConfig) ? d.combosConfig : null),
      routineTemplates: Array.isArray(d.routineTemplates)
        ? d.routineTemplates
        : (Array.isArray(d.presetCombos) ? d.presetCombos : null),
      preferences: d.preferences || null
    }
  };
}

export function applyBackupDataToState(state, data) {
  if (Array.isArray(data.workoutLogs)) {
    state.workoutLogs = data.workoutLogs;
    safeSaveStorage(STORAGE_KEYS.workoutLogs, state.workoutLogs);
  }
  if (Array.isArray(data.bodyLogs)) {
    state.bodyLogs = data.bodyLogs;
    safeSaveStorage(STORAGE_KEYS.bodyLogs, state.bodyLogs);
  }
  if (Array.isArray(data.nutritionLogs)) {
    state.nutritionLogs = data.nutritionLogs;
    safeSaveStorage(STORAGE_KEYS.nutritionLogs, state.nutritionLogs);
  }
  if (Array.isArray(data.nutritionPresets)) {
    state.nutritionPresets = data.nutritionPresets;
    safeSaveStorage(STORAGE_KEYS.nutritionPresets, state.nutritionPresets);
  }
  if (Array.isArray(data.foodCombos)) {
    state.foodCombos = data.foodCombos;
    safeSaveStorage(STORAGE_KEYS.foodCombos, state.foodCombos);
  }
  if (Array.isArray(data.customExercises)) {
    state.customExercises = data.customExercises;
    safeSaveStorage(STORAGE_KEYS.customExercises, state.customExercises);
  }
  if (data.exerciseOverrides && typeof data.exerciseOverrides === "object") {
    state.exerciseOverrides = data.exerciseOverrides;
    safeSaveStorage(STORAGE_KEYS.exerciseOverrides, state.exerciseOverrides);
  }
  if (Array.isArray(data.hiddenExercises)) {
    state.hiddenExercises = data.hiddenExercises;
    safeSaveStorage(STORAGE_KEYS.hiddenExercises, state.hiddenExercises);
  }
  if (Array.isArray(data.routines) && data.routines.length) {
    const knownMap = new Map();
    [...BASE_EXERCISE_LIBRARY, ...state.customExercises].forEach((ex) => {
      if (ex && ex.id) knownMap.set(ex.id, ex);
    });

    const logByLibId = new Map();
    [...state.workoutLogs]
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
      .forEach((log) => {
        (log.items || []).forEach((it) => {
          if (it && it.libId && !logByLibId.has(it.libId)) {
            logByLibId.set(it.libId, it);
          }
        });
      });

    const resolvedRoutines = data.routines
      .map((r) => {
        if (!r || typeof r !== "object") return null;
        if (Array.isArray(r.cards) && r.cards.length > 0) return r;
        const ids = Array.isArray(r.ids) ? r.ids : [];
        if (!ids.length) return null;

        const hasLegacyOnlyId = ids.some((id) => !knownMap.has(id) && logByLibId.has(id));
        const validIds = ids.filter((id) => knownMap.has(id) || logByLibId.has(id));
        if (!validIds.length) return null;

        if (!hasLegacyOnlyId) {
          return { ...r, ids: validIds };
        }

        const cards = validIds
          .map((id) => {
            const lib = knownMap.get(id);
            if (lib) {
              return {
                libId: lib.id,
                name: lib.name,
                cat: lib.cat || "其他",
                equip: lib.equip || "槓鈴",
                customEquip: "",
                weight: lib.weight ?? 20,
                unit: lib.unit || "kg",
                weightTier: lib.weightTier || "",
                reps: String(lib.reps ?? "10"),
                sets: lib.sets || 4,
                cue: lib.cue || "保持動作控制與呼吸節奏"
              };
            }
            const hit = logByLibId.get(id);
            if (!hit) return null;
            const rawName = String(hit.rawName || hit.name || "").replace(/\s*\([^)]*\)\s*$/, "").trim() || "自訂動作";
            const repsStr = Array.isArray(hit.setRows) && hit.setRows.length
              ? hit.setRows.map((row) => row.reps).join(",")
              : String(hit.repsRaw || hit.reps || "10");
            const setsCount = Array.isArray(hit.setRows) && hit.setRows.length ? hit.setRows.length : hit.sets || 4;
            return {
              libId: hit.libId || "custom",
              name: rawName,
              cat: hit.cat || "其他",
              equip: hit.equip || "槓鈴",
              customEquip: hit.customEquip || "",
              weight: parseFloat(hit.weight) || 20,
              unit: hit.unit || "kg",
              weightTier: hit.weightTier || "",
              reps: repsStr,
              sets: setsCount,
              cue: "保持動作控制與呼吸節奏"
            };
          })
          .filter(Boolean);

        return cards.length ? { ...r, ids: validIds, cards } : null;
      })
      .filter(Boolean);

    state.routines = resolvedRoutines.length
      ? resolvedRoutines
      : JSON.parse(JSON.stringify(DEFAULT_ROUTINES));
    safeSaveStorage(STORAGE_KEYS.routines, state.routines);
  }
  if (Array.isArray(data.routineTemplates)) {
    state.routineTemplates = data.routineTemplates;
    safeSaveStorage(STORAGE_KEYS.routineTemplates, state.routineTemplates);
  }
  if (data.preferences && typeof data.preferences === "object") {
    state.prefs = {
      ...DEFAULT_PREFS,
      ...state.prefs,
      ...data.preferences,
      profile: {
        ...DEFAULT_PREFS.profile,
        ...(state.prefs.profile || {}),
        ...(data.preferences.profile || {})
      },
      weightRanges: sanitizeWeightRanges(data.preferences.weightRanges || state.prefs.weightRanges)
    };
    savePrefs(state.prefs);
  }
  safeSaveStorage(STORAGE_KEYS.onboarded, true);
  recordLastBackupTimestamp();
}
