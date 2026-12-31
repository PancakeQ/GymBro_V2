import { BASE_EXERCISE_LIBRARY, formatEquipmentLabel } from "../../data/exercises.js";
import { getMergedExercises } from "../../core/storage.js";
import { getBaseExerciseName, getTodayISO } from "../../core/metrics.js";

export function getUserExerciseAliasMap(state) {
  const baseById = new Map();
  BASE_EXERCISE_LIBRARY.forEach((ex) => baseById.set(ex.id, ex));
  const aliasMap = new Map();

  (state.routines || []).forEach((r) => {
    if (!Array.isArray(r?.cards)) return;
    r.cards.forEach((c) => {
      if (!c?.libId || !baseById.has(c.libId) || aliasMap.has(c.libId)) return;
      const n = String(c.name || "").trim();
      if (n && n !== baseById.get(c.libId).name) {
        aliasMap.set(c.libId, n);
      }
    });
  });

  const sortedLogs = [...(state.workoutLogs || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  for (const log of sortedLogs) {
    for (const it of log.items || []) {
      if (!it?.libId || !baseById.has(it.libId) || aliasMap.has(it.libId)) continue;
      const n = getBaseExerciseName(it);
      if (n && n !== "未命名動作" && n !== baseById.get(it.libId).name) {
        aliasMap.set(it.libId, n);
      }
    }
  }
  return aliasMap;
}

export function getAllExercises(state) {
  const aliasMap = getUserExerciseAliasMap(state);
  return getMergedExercises(state).map((ex) =>
    ex.isBase && !state.exerciseOverrides?.[ex.id]?.name && aliasMap.has(ex.id)
      ? { ...ex, name: aliasMap.get(ex.id), defaultName: ex.name }
      : ex
  );
}

export function getExerciseById(state, id) {
  return getAllExercises(state).find((e) => e.id === id) || null;
}

export function getVisibleRoutines(state) {
  const vis = state.routines.filter((c) => c.visibleInToday !== false);
  return vis.length ? vis : state.routines;
}

export function getRoutineByKey(state, key) {
  return state.routines.find((c) => c.key === key) || state.routines[0];
}

export function getWeekStartISO(dateStr) {
  const d = dateStr ? new Date(dateStr + "T00:00:00") : new Date();
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function getWeeklyCountsMap(state, todayStr = getTodayISO()) {
  const weekStart = getWeekStartISO(todayStr || getTodayISO());
  const counts = {};
  let total = 0;
  (state.workoutLogs || []).forEach((log) => {
    if (log.date >= weekStart && log.dayKey) {
      counts[log.dayKey] = (counts[log.dayKey] || 0) + 1;
      total += 1;
    }
  });
  return { counts, total };
}

export function detectNextDay(state, todayStr = getTodayISO()) {
  const { counts } = getWeeklyCountsMap(state, todayStr);
  const visible = getVisibleRoutines(state);
  const uncompleted = visible.find((c) => !counts[c.key]);
  return uncompleted ? uncompleted.key : visible[0] ? visible[0].key : "";
}

export function ensureSetRows(item) {
  if (Array.isArray(item.setRows) && item.setRows.length) return item.setRows;
  const s = Math.max(1, Math.min(12, parseInt(item.sets, 10) || 4));
  const parts = String(item.reps ?? "")
    .split(/[,，\s/]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const fallbackRep = parseInt(parts[0], 10) || 10;
  const baseW = parseFloat(item.weight) || 0;
  item.setRows = [];
  for (let i = 0; i < s; i++) {
    const repVal = parts[i] !== undefined ? parseInt(parts[i], 10) || fallbackRep : fallbackRep;
    item.setRows.push({ weight: baseW, reps: repVal, done: false });
  }
  return item.setRows;
}

export function buildTodayItemsFromRoutine(state, routineKey) {
  const routine = getRoutineByKey(state, routineKey);
  if (!routine) return [];
  if (Array.isArray(routine.cards) && routine.cards.length) {
    return routine.cards.map((c) => ({
      libId: c.libId || "custom",
      name: c.name,
      cat: c.cat || "其他",
      equip: c.equip || "槓鈴",
      customEquip: c.customEquip || "",
      weight: c.weight ?? 20,
      unit: c.unit || state.prefs.defaultUnit || "kg",
      weightTier: c.weightTier || "",
      reps: String(c.reps ?? "10"),
      sets: c.sets || 4,
      cue: c.cue || "保持動作控制與呼吸節奏",
      note: "",
      done: false
    }));
  }
  const sortedLogs = [...(state.workoutLogs || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return (routine.ids || [])
    .map((id) => {
      const lib = getExerciseById(state, id);
      let latestMatch = null;
      for (const log of sortedLogs) {
        const hit = (log.items || []).find(
          (it) =>
            (it.libId && it.libId === id) ||
            (lib && it.rawName && it.rawName.toLowerCase() === lib.name.toLowerCase()) ||
            (lib && it.name && getBaseExerciseName(it).toLowerCase() === lib.name.toLowerCase())
        );
        if (hit) {
          latestMatch = hit;
          break;
        }
      }
      if (!lib && !latestMatch) return null;
      const resolvedName = lib ? lib.name : getBaseExerciseName(latestMatch) || "自訂動作";
      const resolvedCat = (lib && lib.cat) || (latestMatch && latestMatch.cat) || "其他";
      const latestW =
        latestMatch && Array.isArray(latestMatch.setRows) && latestMatch.setRows.length
          ? latestMatch.setRows[0].weight
          : latestMatch && !isNaN(parseFloat(latestMatch.weight))
          ? parseFloat(latestMatch.weight)
          : lib?.weight ?? 20;
      const latestReps =
        latestMatch && Array.isArray(latestMatch.setRows) && latestMatch.setRows.length
          ? latestMatch.setRows.map((r) => r.reps).join(",")
          : latestMatch && (latestMatch.repsRaw || latestMatch.reps)
          ? String(latestMatch.repsRaw || latestMatch.reps)
          : String(lib?.reps || 10);
      const latestSets =
        latestMatch && Array.isArray(latestMatch.setRows) && latestMatch.setRows.length
          ? latestMatch.setRows.length
          : (latestMatch && latestMatch.sets) || lib?.sets || 4;

      return {
        libId: lib ? lib.id : id,
        name: resolvedName,
        cat: resolvedCat,
        equip: (latestMatch && latestMatch.equip) || lib?.equip || "槓鈴",
        customEquip: (latestMatch && latestMatch.customEquip) || "",
        weight: latestW,
        unit: (latestMatch && latestMatch.unit) || state.prefs.defaultUnit || lib?.unit || "kg",
        weightTier: lib?.weightTier || "",
        reps: latestReps,
        sets: latestSets,
        cue: lib?.cue || "保持動作控制與呼吸節奏",
        note: "",
        done: false
      };
    })
    .filter(Boolean);
}

export function hasDoneSetsInItems(items) {
  return Array.isArray(items) && items.some((it) => Array.isArray(it?.setRows) && it.setRows.some((r) => r.done));
}

export function hasAnyActiveDraftProgress(draft) {
  if (!draft || typeof draft !== "object") return false;
  if (hasDoneSetsInItems(draft.items)) return true;
  if (draft.draftItemsByDay && typeof draft.draftItemsByDay === "object") {
    for (const list of Object.values(draft.draftItemsByDay)) {
      if (hasDoneSetsInItems(list)) return true;
    }
  }
  if (draft.session && (draft.session.status === "running" || draft.session.status === "paused")) return true;
  if (draft.rest && draft.rest.active && draft.rest.endAtMs && draft.rest.endAtMs > Date.now()) return true;
  return false;
}

export function findLatestLoggedExercise(state, target) {
  if (!target || !Array.isArray(state.workoutLogs) || !state.workoutLogs.length) return null;
  const targetId = target.libId || target.id || "";
  const targetName = getBaseExerciseName(target).toLowerCase();
  const targetEqLabel = target.equip ? formatEquipmentLabel(target.equip, target.customEquip) : "";
  const sorted = [...state.workoutLogs].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  if (targetId && targetId !== "custom") {
    for (const log of sorted) {
      for (const it of log.items || []) {
        if (it.libId !== targetId) continue;
        const itEqLabel = it.equip ? formatEquipmentLabel(it.equip, it.customEquip) : "";
        if (targetEqLabel && itEqLabel && targetEqLabel !== itEqLabel) continue;
        return it;
      }
    }
  }

  if (targetName) {
    for (const log of sorted) {
      for (const it of log.items || []) {
        if (getBaseExerciseName(it).toLowerCase() !== targetName) continue;
        const eqLabel = it.equip ? formatEquipmentLabel(it.equip, it.customEquip) : "";
        if (targetEqLabel && eqLabel !== targetEqLabel) continue;
        return it;
      }
    }
  }
  return null;
}

export function getLatestReferenceData(state, item) {
  const it = findLatestLoggedExercise(state, item);
  if (it) {
    const repsDisplay = Array.isArray(it.setRows) && it.setRows.length
      ? it.setRows.map((r) => r.reps).join(",")
      : it.repsRaw || it.reps || "-";
    const setsCount = Array.isArray(it.setRows) && it.setRows.length ? it.setRows.length : it.sets || 4;
    return {
      summary: `${it.weight} ${it.unit || "kg"} × ${repsDisplay} × ${setsCount}組`,
      note: it.note ? String(it.note).trim() : ""
    };
  }
  return { summary: "尚無歷史紀錄", note: "" };
}

export function getLastSessionTotalVolume(state, dayKey) {
  const routine = getRoutineByKey(state, dayKey);
  const shortLower = routine ? routine.short.toLowerCase() : "";
  const sorted = [...(state.workoutLogs || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const match = sorted.find((log) => {
    if (log.dayKey && log.dayKey === dayKey) return true;
    if (shortLower && log.title && log.title.toLowerCase().includes(shortLower)) return true;
    return false;
  });
  if (!match || !Array.isArray(match.items)) return null;
  const totalKg = match.items.reduce((sum, it) => sum + (it.volumeKg || 0), 0);
  return { totalKg: Math.round(totalKg), date: match.date };
}

export function patchWorkoutItemsFromExercise(items, libId, patch) {
  if (!Array.isArray(items) || !libId || !patch) return 0;
  let count = 0;
  items.forEach((it) => {
    if (!it || it.libId !== libId) return;
    if (patch.name !== undefined) it.name = patch.name;
    if (patch.cat !== undefined) it.cat = patch.cat;
    if (patch.equip !== undefined) it.equip = patch.equip;
    if (patch.customEquip !== undefined) it.customEquip = patch.customEquip;
    if (patch.weightTier !== undefined) it.weightTier = patch.weightTier;
    count += 1;
  });
  return count;
}

export function patchDraftsFromExercise(todayPlanItems, draftItemsByDay, libId, patch) {
  const visited = new Set();
  let total = 0;
  if (Array.isArray(todayPlanItems)) {
    visited.add(todayPlanItems);
    total += patchWorkoutItemsFromExercise(todayPlanItems, libId, patch);
  }
  if (draftItemsByDay && typeof draftItemsByDay === "object") {
    Object.values(draftItemsByDay).forEach((list) => {
      if (!Array.isArray(list) || visited.has(list)) return;
      visited.add(list);
      total += patchWorkoutItemsFromExercise(list, libId, patch);
    });
  }
  return total;
}
