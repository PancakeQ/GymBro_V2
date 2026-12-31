import { BASE_EXERCISE_LIBRARY, formatEquipmentLabel, isBodyweightLoadItem } from "../data/exercises.js";

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function formatDurationShort(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return `${h}小時${remM}分`;
  }
  return m > 0 ? `${m}分${sec}秒` : `${sec}秒`;
}

export function toKg(weight, unit = "kg") {
  const w = parseFloat(weight) || 0;
  return unit === "lbs" ? w * 0.453592 : w;
}

export function getBodyWeightKg(bodyLogs = [], onOrBeforeDate = "") {
  const valid = (Array.isArray(bodyLogs) ? bodyLogs : [])
    .map((b) => ({ date: String(b?.date || ""), weight: parseFloat(b?.weight) }))
    .filter((b) => Number.isFinite(b.weight) && b.weight > 0);
  if (!valid.length) return 0;
  if (onOrBeforeDate) {
    const onOrBefore = valid
      .filter((b) => b.date && b.date <= onOrBeforeDate)
      .sort((a, b) => b.date.localeCompare(a.date));
    if (onOrBefore.length) return onOrBefore[0].weight;
    const earliest = [...valid].sort((a, b) => a.date.localeCompare(b.date));
    return earliest[0].weight;
  }
  const latest = [...valid].sort((a, b) => b.date.localeCompare(a.date));
  return latest[0].weight;
}

export function getEffectiveWeightKg(rawWeight, unit = "kg", item = null, bodyWeightKg = 0) {
  const rawKg = toKg(rawWeight, unit);
  if (isBodyweightLoadItem(item)) {
    const bw = Number(item?.bodyWeightKg) > 0 ? Number(item.bodyWeightKg) : (Number(bodyWeightKg) || 0);
    return Math.max(0, Math.round((bw + rawKg) * 10) / 10);
  }
  return Math.max(0, Math.round(rawKg * 10) / 10);
}

export function formatSignedWeight(weight, isBwLoad = false) {
  const n = Math.round((parseFloat(weight) || 0) * 10) / 10;
  const normalized = n === 0 ? 0 : n;
  return isBwLoad && normalized > 0 ? `+${normalized}` : String(normalized);
}

export function calcEpley1RM(weight, reps) {
  const w = parseFloat(weight) || 0;
  const r = parseInt(reps, 10) || 0;
  if (w <= 0 || r <= 0) return 0;
  if (r === 1) return Math.round(w * 10) / 10;
  return Math.round(w * (1 + r / 30) * 10) / 10;
}

export function parseTotalReps(repsRaw, sets) {
  const s = Math.max(1, parseInt(sets, 10) || 1);
  const raw = String(repsRaw ?? "").trim();
  if (!raw) return 0;
  const parts = raw
    .split(/[,，\s/]+/)
    .map(Number)
    .filter((n) => !isNaN(n) && n > 0);
  if (parts.length > 1) return parts.reduce((a, b) => a + b, 0);
  if (parts.length === 1) return parts[0] * s;
  return 0;
}

export function calcExerciseVolume(weight, repsRaw, sets, unit = "kg") {
  const w = parseFloat(weight) || 0;
  const totalReps = parseTotalReps(repsRaw, sets);
  const rawVol = Math.round(w * totalReps);
  const kgVol = unit === "lbs" ? Math.round(rawVol * 0.453592) : rawVol;
  return { totalReps, rawVol, kgVol, unit };
}

/**
 * Q10-1: Only count sets marked `done === true` for live workout volume.
 */
export function calcCompletedItemVolume(item, bodyWeightKg = 0) {
  const rows = Array.isArray(item?.setRows) ? item.setRows : [];
  const unit = item?.unit || "kg";
  const isBw = isBodyweightLoadItem(item);
  let rawVol = 0;
  let kgSum = 0;
  let totalReps = 0;
  let doneCount = 0;
  rows.forEach((r) => {
    if (!r.done) return;
    doneCount += 1;
    const rp = parseInt(r.reps, 10) || 0;
    totalReps += rp;
    if (isBw) {
      const effKg = getEffectiveWeightKg(r.weight, unit, item, bodyWeightKg);
      kgSum += effKg * rp;
    } else {
      const w = parseFloat(r.weight) || 0;
      rawVol += w * rp;
    }
  });
  if (isBw) {
    const kgVol = Math.round(kgSum);
    return {
      rawVol: unit === "lbs" ? Math.round(kgSum * 2.20462) : kgVol,
      kgVol,
      totalReps,
      doneCount,
      unit
    };
  }
  rawVol = Math.round(rawVol);
  const kgVol = unit === "lbs" ? Math.round(rawVol * 0.453592) : rawVol;
  return { rawVol, kgVol, totalReps, doneCount, unit };
}

/**
 * Q10-2: Compute logged item volume from per-set `setRows` when present,
 * falling back to legacy scalar `weight` + `repsRaw` if absent.
 */
export function calcLoggedItemVolume(it, bodyLogs = [], logDate = "") {
  if (!it) return { rawVol: 0, kgVol: 0, totalReps: 0, unit: "kg" };
  const unit = it.unit || "kg";
  if (isBodyweightLoadItem(it)) {
    const bw = Number(it.bodyWeightKg) > 0 ? Number(it.bodyWeightKg) : getBodyWeightKg(bodyLogs, logDate);
    let kgSum = 0;
    let totalReps = 0;
    if (Array.isArray(it.setRows) && it.setRows.length) {
      it.setRows.forEach((r) => {
        const rp = parseInt(r.reps, 10) || 0;
        const effKg = getEffectiveWeightKg(r.weight, unit, it, bw);
        kgSum += effKg * rp;
        totalReps += rp;
      });
    } else {
      totalReps = parseTotalReps(it.repsRaw || it.reps, it.sets || 1);
      const effKg = getEffectiveWeightKg(it.weight, unit, it, bw);
      kgSum = effKg * totalReps;
    }
    const kgVol = Math.round(kgSum);
    return {
      rawVol: unit === "lbs" ? Math.round(kgSum * 2.20462) : kgVol,
      kgVol,
      totalReps,
      unit
    };
  }
  if (Array.isArray(it.setRows) && it.setRows.length) {
    let rawVol = 0;
    let totalReps = 0;
    it.setRows.forEach((r) => {
      const w = parseFloat(r.weight) || 0;
      const rp = parseInt(r.reps, 10) || 0;
      rawVol += w * rp;
      totalReps += rp;
    });
    rawVol = Math.round(rawVol);
    const kgVol = unit === "lbs" ? Math.round(rawVol * 0.453592) : rawVol;
    return { rawVol, kgVol, totalReps, unit };
  }
  if (typeof it.volumeKg === "number" && it.volumeKg >= 0) {
    return {
      rawVol: unit === "lbs" ? Math.round(it.volumeKg / 0.453592) : it.volumeKg,
      kgVol: Math.round(it.volumeKg),
      totalReps: parseTotalReps(it.repsRaw || it.reps, it.sets || 1),
      unit
    };
  }
  return calcExerciseVolume(it.weight, it.repsRaw || it.reps, it.sets || 1, unit);
}

export function getBaseExerciseName(it) {
  return String(it?.rawName || it?.name || "")
    .replace(/\s*\[[^\]]*\]\s*$/, "")
    .trim() || "未命名動作";
}

function normalizeExKey(name) {
  return String(name || "")
    .replace(/\s*\[[^\]]*\]\s*$/, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function doesLoggedItemMatch(target, logged) {
  const tEq = target.equip ? formatEquipmentLabel(target.equip, target.customEquip) : "";
  const lEq = logged.equip ? formatEquipmentLabel(logged.equip, logged.customEquip) : "";
  const tId = target.libId || target.id || "";
  const lId = logged.libId || "";
  if (tId && tId !== "custom" && lId && lId === tId) {
    if (tEq && lEq && tEq !== lEq) return false;
    return true;
  }
  const tName = normalizeExKey(target.rawName || target.name);
  const lName = normalizeExKey(logged.rawName || logged.name);
  if (!tName || !lName || tName !== lName) return false;
  if (tEq && tEq !== lEq) return false;
  return true;
}

export function getLoggedItemBestMetrics(logged, bodyLogs = [], logDate = "") {
  const unit = logged?.unit || "kg";
  const isBw = isBodyweightLoadItem(logged);
  if (isBw) {
    const bw = Number(logged?.bodyWeightKg) > 0 ? Number(logged.bodyWeightKg) : getBodyWeightKg(bodyLogs, logDate);
    if (Array.isArray(logged?.setRows) && logged.setRows.length) {
      let maxWeightRaw = -Infinity;
      let maxEffKg = 0;
      let best1RMKg = 0;
      logged.setRows.forEach((r) => {
        const w = parseFloat(r.weight) || 0;
        const rp = parseInt(r.reps, 10) || 0;
        if (w > maxWeightRaw) maxWeightRaw = w;
        const effKg = getEffectiveWeightKg(w, unit, logged, bw);
        if (effKg > maxEffKg) maxEffKg = effKg;
        const est = calcEpley1RM(effKg, rp);
        if (est > best1RMKg) best1RMKg = est;
      });
      return {
        maxWeightRaw: Number.isFinite(maxWeightRaw) ? maxWeightRaw : 0,
        maxWeightKg: Math.round(maxEffKg * 10) / 10,
        best1RMKg: Math.round(best1RMKg * 10) / 10,
        unit,
        isBodyweightLoad: true,
        bodyWeightKg: bw
      };
    }
    const w = parseFloat(logged?.weight) || 0;
    const parts = String(logged?.repsRaw || logged?.reps || "")
      .split(/[,，\s/]+/)
      .map((x) => parseInt(x, 10))
      .filter((n) => !isNaN(n) && n > 0);
    const maxReps = parts.length ? Math.max(...parts) : 0;
    const effKg = getEffectiveWeightKg(w, unit, logged, bw);
    return {
      maxWeightRaw: w,
      maxWeightKg: effKg,
      best1RMKg: calcEpley1RM(effKg, maxReps),
      unit,
      isBodyweightLoad: true,
      bodyWeightKg: bw
    };
  }
  if (Array.isArray(logged?.setRows) && logged.setRows.length) {
    let maxWeightRaw = 0;
    let best1RMKg = 0;
    logged.setRows.forEach((r) => {
      const w = parseFloat(r.weight) || 0;
      const rp = parseInt(r.reps, 10) || 0;
      if (w > maxWeightRaw) maxWeightRaw = w;
      const est = calcEpley1RM(toKg(w, unit), rp);
      if (est > best1RMKg) best1RMKg = est;
    });
    return {
      maxWeightRaw,
      maxWeightKg: Math.round(toKg(maxWeightRaw, unit) * 10) / 10,
      best1RMKg: Math.round(best1RMKg * 10) / 10,
      unit,
      isBodyweightLoad: false
    };
  }
  const w = parseFloat(logged?.weight) || 0;
  const parts = String(logged?.repsRaw || logged?.reps || "")
    .split(/[,，\s/]+/)
    .map((x) => parseInt(x, 10))
    .filter((n) => !isNaN(n) && n > 0);
  const maxReps = parts.length ? Math.max(...parts) : 0;
  const wKg = Math.round(toKg(w, unit) * 10) / 10;
  return {
    maxWeightRaw: w,
    maxWeightKg: wKg,
    best1RMKg: calcEpley1RM(wKg, maxReps),
    unit,
    isBodyweightLoad: false
  };
}

/**
 * Q11: Dual PR lookup across prior workoutLogs (Max Weight + Epley 1RM)
 */
export function getExercisePR(itemOrId, workoutLogs = [], bodyLogs = []) {
  const target = typeof itemOrId === "string" ? { libId: itemOrId, name: "" } : itemOrId;
  let maxWeightKg = 0;
  let maxWeightRaw = 0;
  let maxWeightUnit = "kg";
  let maxWeightDate = "";
  let best1RMKg = 0;
  let best1RMDate = "";
  let appearances = 0;
  let isBodyweightLoad = isBodyweightLoadItem(target);

  (workoutLogs || []).forEach((log) => {
    (log.items || []).forEach((it) => {
      if (!doesLoggedItemMatch(target, it)) return;
      appearances += 1;
      const m = getLoggedItemBestMetrics(it, bodyLogs, log.date || "");
      if (m.isBodyweightLoad) isBodyweightLoad = true;
      if (m.maxWeightKg > maxWeightKg || (appearances === 1 && maxWeightKg === 0)) {
        maxWeightKg = m.maxWeightKg;
        maxWeightRaw = m.maxWeightRaw;
        maxWeightUnit = m.unit;
        maxWeightDate = log.date || "";
      }
      if (m.best1RMKg > best1RMKg) {
        best1RMKg = m.best1RMKg;
        best1RMDate = log.date || "";
      }
    });
  });

  return {
    appearances,
    maxWeightKg,
    maxWeightRaw,
    maxWeightUnit,
    maxWeightDate,
    best1RMKg,
    best1RMDate,
    isBodyweightLoad
  };
}

/**
 * Q11: Detect new Max Weight PR & Estimated 1RM PR against prior logs.
 * Only celebrates PRs when the exercise has at least 1 prior logged record.
 */
export function detectSessionPRs(completedItems = [], priorLogs = [], bodyLogs = []) {
  const prs = [];
  completedItems.forEach((it) => {
    const prior = getExercisePR(it, priorLogs, bodyLogs);
    if (prior.appearances === 0) return;
    const cur = getLoggedItemBestMetrics(it, bodyLogs, getTodayISO());
    const beatWeight = cur.maxWeightKg > 0 && cur.maxWeightKg > prior.maxWeightKg + 0.05;
    const beat1RM = cur.best1RMKg > 0 && cur.best1RMKg > prior.best1RMKg + 0.1;
    if (beatWeight || beat1RM) {
      prs.push({
        name: getBaseExerciseName(it),
        beatWeight,
        beat1RM,
        newMaxWeightRaw: cur.maxWeightRaw,
        unit: cur.unit,
        isBodyweightLoad: cur.isBodyweightLoad,
        prevMaxWeightKg: prior.maxWeightKg,
        new1RMKg: cur.best1RMKg,
        prev1RMKg: prior.best1RMKg
      });
    }
  });
  return prs;
}

export function inferItemPart(item) {
  if (item?.cat && ["下肢", "胸", "背", "肩", "手臂", "核心"].includes(item.cat)) return item.cat;
  const libMatch = BASE_EXERCISE_LIBRARY.find((e) => e.id === item?.libId);
  if (libMatch) return libMatch.cat;
  const n = String(item?.rawName || item?.name || "").toLowerCase();
  if (n.includes("squat") || n.includes("deadlift") || n.includes("rdl") || n.includes("leg") || n.includes("calf")) return "下肢";
  if (n.includes("bench") || n.includes("fly") || n.includes("chest") || n.includes("dip")) return "胸";
  if (n.includes("row") || (n.includes("pull") && !n.includes("face"))) return "背";
  if (n.includes("shoulder") || n.includes("overhead") || n.includes("ohp") || n.includes("face") || n.includes("lateral") || n.includes("rear")) return "肩";
  if (n.includes("tricep") || n.includes("bicep") || n.includes("curl")) return "手臂";
  if (n.includes("plank") || n.includes("crunch") || n.includes("ab") || n.includes("leg raise")) return "核心";
  return "其他";
}

export function isDateInPeriod(dateStr, period = "all", customStart = "", customEnd = "") {
  if (period === "all") return true;
  if (!dateStr) return true;
  if (period === "custom") {
    if (customStart && dateStr < customStart) return false;
    if (customEnd && dateStr > customEnd) return false;
    return true;
  }
  const today = new Date();
  const daysMap = { "1m": 30, "2m": 60, "6m": 180, "1y": 365 };
  const days = daysMap[period] || 3650;
  const cutoffDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  const y = cutoffDate.getFullYear();
  const m = String(cutoffDate.getMonth() + 1).padStart(2, "0");
  const d = String(cutoffDate.getDate()).padStart(2, "0");
  const cutoff = `${y}-${m}-${d}`;
  return dateStr >= cutoff;
}

export function formatSetRowsSummary(it) {
  const isBw = isBodyweightLoadItem(it);
  const fmtW = (w) => formatSignedWeight(w, isBw);
  const prefix = isBw ? "自重 " : "";
  if (Array.isArray(it?.setRows) && it.setRows.length) {
    const allSameWeight = it.setRows.every((r) => Number(r.weight) === Number(it.setRows[0].weight));
    const unit = it.unit || "kg";
    if (allSameWeight) {
      const repsList = it.setRows.map((r) => r.reps).join(",");
      return `${prefix}${fmtW(it.setRows[0].weight)} ${unit} × ${repsList} (${it.setRows.length}組)`;
    }
    return prefix + it.setRows.map((r) => `${fmtW(r.weight)}${unit}×${r.reps}`).join(" · ");
  }
  return `${prefix}${fmtW(it.weight)} ${it.unit || "kg"} × ${it.reps || "-"}`;
}

export function extractRoutineDesc(short, rawTitle) {
  const s = String(short || "").trim();
  const t = String(rawTitle || "").trim();
  if (!t) return "";
  if (!s) return t;
  const escShort = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = t.replace(new RegExp("^" + escShort + "(?:\\s*Day)?\\s*[：:·\\-—]?\\s*", "i"), "").trim();
  if (!stripped || stripped.toLowerCase() === s.toLowerCase()) return "";
  return stripped;
}

export function buildRoutineFullTitle(short, rawTitle) {
  const s = String(short || "").trim();
  const desc = extractRoutineDesc(s, rawTitle);
  if (s && desc) return `${s}：${desc}`;
  return s || desc;
}

export function getMondayWeekStartISO(dateStr) {
  const d = dateStr ? new Date(dateStr + "T00:00:00") : new Date();
  if (Number.isNaN(d.getTime())) return getTodayISO();
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function computeWeeklySetsStats(
  workoutLogs = [],
  period = "all",
  customStart = "",
  customEnd = "",
  todayISO = getTodayISO()
) {
  const PARTS = ["下肢", "胸", "背", "肩", "手臂", "核心", "其他"];
  const emptyParts = () => Object.fromEntries(PARTS.map((p) => [p, 0]));

  const thisWeekStart = getMondayWeekStartISO(todayISO);
  const endDateObj = new Date(thisWeekStart + "T00:00:00");
  endDateObj.setDate(endDateObj.getDate() + 6);
  const thisWeekEnd = `${endDateObj.getFullYear()}-${String(endDateObj.getMonth() + 1).padStart(2, "0")}-${String(
    endDateObj.getDate()
  ).padStart(2, "0")}`;

  const thisWeekByPart = emptyParts();
  let thisWeekTotal = 0;

  const weekMap = new Map();

  (workoutLogs || []).forEach((log) => {
    if (!log || !log.date) return;
    const items = Array.isArray(log.items) ? log.items : [];

    // Always compute this week's breakdown from actual logs in [thisWeekStart, thisWeekEnd]
    if (log.date >= thisWeekStart && log.date <= thisWeekEnd) {
      items.forEach((it) => {
        const setsCount =
          Array.isArray(it?.setRows) && it.setRows.length
            ? it.setRows.length
            : Math.max(0, parseInt(it?.sets, 10) || 0);
        if (setsCount <= 0) return;
        const part = inferItemPart(it);
        thisWeekByPart[part] = (thisWeekByPart[part] || 0) + setsCount;
        thisWeekTotal += setsCount;
      });
    }

    if (!isDateInPeriod(log.date, period, customStart, customEnd)) return;
    const wk = getMondayWeekStartISO(log.date);
    if (!weekMap.has(wk)) {
      weekMap.set(wk, { weekStart: wk, totalSets: 0, byPart: emptyParts() });
    }
    const entry = weekMap.get(wk);
    items.forEach((it) => {
      const setsCount =
        Array.isArray(it?.setRows) && it.setRows.length
          ? it.setRows.length
          : Math.max(0, parseInt(it?.sets, 10) || 0);
      if (setsCount <= 0) return;
      const part = inferItemPart(it);
      entry.byPart[part] = (entry.byPart[part] || 0) + setsCount;
      entry.totalSets += setsCount;
    });
  });

  const weeks = Array.from(weekMap.values()).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  const avgWeeklySets = weeks.length
    ? Math.round((weeks.reduce((s, w) => s + w.totalSets, 0) / weeks.length) * 10) / 10
    : 0;
  const peakWeeklySets = weeks.length ? Math.max(...weeks.map((w) => w.totalSets)) : 0;

  return {
    thisWeekStart,
    thisWeekEnd,
    thisWeekTotal,
    thisWeekByPart,
    weeks,
    avgWeeklySets,
    peakWeeklySets
  };
}

export function isoDateToDayNumber(dateStr) {
  const s = String(dateStr || "").trim();
  const fullMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (fullMatch) {
    const y = parseInt(fullMatch[1], 10);
    const m = parseInt(fullMatch[2], 10);
    const d = parseInt(fullMatch[3], 10);
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
  }
  const monthMatch = s.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const y = parseInt(monthMatch[1], 10);
    const m = parseInt(monthMatch[2], 10);
    return Math.round(Date.UTC(y, m - 1, 1) / 86400000);
  }
  return null;
}

export function dayNumberToIsoDate(dayNum) {
  if (!Number.isFinite(dayNum)) return "";
  const d = new Date(Math.round(dayNum) * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function computeProportionalDayStep(spanDays) {
  const span = Math.max(0, Number(spanDays) || 0);
  if (span <= 6) return 1;
  const candidates = [2, 3, 5, 7, 14, 21, 30, 60, 90, 180];
  for (const step of candidates) {
    if (span / step <= 6) return step;
  }
  return 180;
}

export function formatDayAxisLabel(dayNum, spanDays, granularity = "day") {
  const iso = dayNumberToIsoDate(dayNum);
  if (!iso) return "";
  if (granularity === "month" || spanDays > 210) {
    return `${iso.slice(2, 4)}/${iso.slice(5, 7)}`;
  }
  return iso.slice(5);
}
