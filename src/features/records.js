import Chart from "chart.js/auto";
import { STORAGE_KEYS, safeSaveStorage } from "../core/storage.js";
import {
  calcExerciseVolume,
  calcLoggedItemVolume,
  computeWeeklySetsStats,
  escapeHtml,
  extractRoutineDesc,
  formatSetRowsSummary,
  formatSignedWeight,
  getBaseExerciseName,
  getLoggedItemBestMetrics,
  inferItemPart,
  isDateInPeriod,
  isoDateToDayNumber,
  toKg
} from "../core/metrics.js";
import { showToast } from "../ui/toast.js";
import { openConfirmDeleteModal } from "../ui/modal.js";
import { bindLongPress } from "../ui/gestures.js";
import { iconHtml } from "../ui/icons.js";
import { getChartThemeColors } from "../ui/theme.js";
import { updateSlidingThumb } from "../ui/animations.js";
import { buildProportionalDateXAxis } from "../ui/chartScale.js";

let strengthChartInstance = null;
let volumeChartInstance = null;
let weeklySetsChartInstance = null;

let activeRecordPage = 0; // 0: strength charts, 1: weekly sets, 2: history
let activeStrengthPart = "all";
let activeVolumeExPart = "all";
let activeSetsPart = "all";
let activeStrengthPeriod = "all";
let activeGranularity = "day"; // "day" | "week" | "month"
let customStartDate = "";
let customEndDate = "";
let activeVolumeExercise = "";
let editingHistoryId = null;
let historyDraft = null;

export function initRecordsModule(ctx) {
  const { state, getAllExercises, onLogsChanged, onDataChanged } = ctx;
  const RECORD_PAGE_IDS = ["record-page-strength", "record-page-sets", "record-page-history"];

  function syncRecordsViewportHeight() {
    const vp = document.getElementById("records-swipe-viewport");
    const activeEl = document.getElementById(RECORD_PAGE_IDS[activeRecordPage]);
    if (!vp || !activeEl) return;
    const h = activeEl.offsetHeight;
    if (h > 0) vp.style.height = `${h}px`;
  }

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => syncRecordsViewportHeight());
    RECORD_PAGE_IDS.forEach((pid) => {
      const el = document.getElementById(pid);
      if (el) ro.observe(el);
    });
  }

  function renderVolumeExerciseChart(chronoLogs) {
    const canvas = document.getElementById("volumeChart");
    const sel = document.getElementById("volume-exercise-select");
    if (!canvas || !sel) return;
    const c2d = canvas.getContext("2d");
    const theme = getChartThemeColors();

    const exStatsMap = new Map();
    chronoLogs.forEach((log) => {
      if (!isDateInPeriod(log.date, activeStrengthPeriod, customStartDate, customEndDate)) return;
      (log.items || []).forEach((it) => {
        const part = inferItemPart(it);
        if (activeVolumeExPart !== "all" && part !== activeVolumeExPart) return;
        const baseName = getBaseExerciseName(it);
        if (!baseName) return;
        const m = getLoggedItemBestMetrics(it, state.bodyLogs, log.date || "");
        const prev = exStatsMap.get(baseName);
        if (!prev) {
          exStatsMap.set(baseName, { name: baseName, maxWeightKg: m.maxWeightKg, appearances: 1 });
        } else {
          if (m.maxWeightKg > prev.maxWeightKg) prev.maxWeightKg = m.maxWeightKg;
          prev.appearances += 1;
        }
      });
    });

    if (!exStatsMap.size && typeof getAllExercises === "function") {
      getAllExercises().forEach((ex) => {
        if (activeVolumeExPart !== "all" && ex.cat !== activeVolumeExPart) return;
        const baseName = getBaseExerciseName(ex);
        if (baseName && !exStatsMap.has(baseName)) {
          exStatsMap.set(baseName, {
            name: baseName,
            maxWeightKg: toKg(ex.weight, ex.unit || "kg"),
            appearances: 0
          });
        }
      });
    }

    const loggedNames = Array.from(exStatsMap.values())
      .sort((a, b) => {
        if (b.maxWeightKg !== a.maxWeightKg) return b.maxWeightKg - a.maxWeightKg;
        if (b.appearances !== a.appearances) return b.appearances - a.appearances;
        return a.name.localeCompare(b.name, "zh-Hant");
      })
      .map((x) => x.name);

    if (!loggedNames.length) {
      sel.innerHTML = `<option value="">尚無動作項目</option>`;
      activeVolumeExercise = "";
    } else {
      if (!activeVolumeExercise || !loggedNames.includes(activeVolumeExercise)) {
        activeVolumeExercise = loggedNames[0];
      }
      sel.innerHTML = loggedNames
        .map((name) => `<option value="${escapeHtml(name)}" ${name === activeVolumeExercise ? "selected" : ""}>${escapeHtml(name)}</option>`)
        .join("");
    }

    const dateMap = new Map();
    let periodMaxWeight = null;
    let periodBest1RMKg = 0;
    let periodPeakVol = 0;

    if (activeVolumeExercise) {
      chronoLogs.forEach((log) => {
        if (!isDateInPeriod(log.date, activeStrengthPeriod, customStartDate, customEndDate)) return;
        let dayVol = 0;
        let dayMaxWeightKg = 0;
        let dayMaxWeightRaw = 0;
        let dayUnit = "kg";
        let dayIsBwLoad = false;
        let dayBest1RMKg = 0;
        const summaries = [];
        let matched = false;

        (log.items || []).forEach((it) => {
          if (getBaseExerciseName(it) !== activeVolumeExercise) return;
          matched = true;
          dayVol += calcLoggedItemVolume(it, state.bodyLogs, log.date || "").kgVol;
          const m = getLoggedItemBestMetrics(it, state.bodyLogs, log.date || "");
          if (m.isBodyweightLoad) dayIsBwLoad = true;
          if (m.maxWeightKg > dayMaxWeightKg || (summaries.length === 0 && dayMaxWeightKg === 0)) {
            dayMaxWeightKg = m.maxWeightKg;
            dayMaxWeightRaw = m.maxWeightRaw;
            dayUnit = m.unit;
          }
          if (m.best1RMKg > dayBest1RMKg) dayBest1RMKg = m.best1RMKg;
          summaries.push(formatSetRowsSummary(it));
        });

        if (matched && dayVol > 0) {
          const prev = dateMap.get(log.date);
          const mergedVol = Math.round((prev ? prev.vol : 0) + dayVol);
          const useNewMax = !prev || dayMaxWeightKg > prev.maxWeightKg;
          const entry = {
            vol: mergedVol,
            maxWeightKg: useNewMax ? dayMaxWeightKg : prev.maxWeightKg,
            maxWeightRaw: useNewMax ? dayMaxWeightRaw : prev.maxWeightRaw,
            unit: useNewMax ? dayUnit : prev.unit,
            isBodyweightLoad: dayIsBwLoad || Boolean(prev?.isBodyweightLoad),
            best1RMKg: Math.max(prev ? prev.best1RMKg : 0, dayBest1RMKg),
            summaries: prev ? [...prev.summaries, ...summaries] : summaries
          };
          dateMap.set(log.date, entry);

          if (!periodMaxWeight || entry.maxWeightKg > periodMaxWeight.kg) {
            periodMaxWeight = {
              kg: entry.maxWeightKg,
              raw: entry.maxWeightRaw,
              unit: entry.unit,
              isBodyweightLoad: entry.isBodyweightLoad,
              date: log.date
            };
          }
          if (entry.best1RMKg > periodBest1RMKg) periodBest1RMKg = entry.best1RMKg;
          if (entry.vol > periodPeakVol) periodPeakVol = entry.vol;
        }
      });
    }

    const sortedDates = Array.from(dateMap.keys()).sort();
    const vPoints = [];
    sortedDates.forEach((d) => {
      const dayNum = isoDateToDayNumber(d);
      if (dayNum === null) return;
      const entry = dateMap.get(d);
      vPoints.push({ x: dayNum, y: entry.vol, date: d, details: entry });
    });

    const maxWEl = document.getElementById("ex-kpi-max-weight");
    const maxWDateEl = document.getElementById("ex-kpi-max-weight-date");
    const best1RMEl = document.getElementById("ex-kpi-best-1rm");
    const peakVolEl = document.getElementById("ex-kpi-peak-vol");
    if (maxWEl) {
      maxWEl.textContent = periodMaxWeight
        ? `${formatSignedWeight(periodMaxWeight.raw, periodMaxWeight.isBodyweightLoad)} ${periodMaxWeight.unit}`
        : "--";
    }
    if (maxWDateEl) {
      maxWDateEl.textContent = periodMaxWeight ? periodMaxWeight.date : "尚無紀錄";
    }
    if (best1RMEl) {
      best1RMEl.textContent = periodBest1RMKg > 0 ? `${periodBest1RMKg} kg` : "--";
    }
    if (peakVolEl) {
      peakVolEl.textContent = periodPeakVol > 0 ? `${periodPeakVol.toLocaleString()} kg` : "--";
    }

    const gradient = c2d.createLinearGradient(0, 0, 0, 220);
    gradient.addColorStop(0, `${theme.s1}38`);
    gradient.addColorStop(1, `${theme.s1}00`);

    if (volumeChartInstance) volumeChartInstance.destroy();
    volumeChartInstance = new Chart(c2d, {
      type: "line",
      data: {
        datasets: [
          {
            label: activeVolumeExercise || "單項動作",
            data: vPoints,
            borderColor: theme.s1,
            backgroundColor: gradient,
            pointBackgroundColor: theme.s1,
            fill: true,
            borderWidth: 2.2,
            cubicInterpolationMode: "monotone",
            tension: 0.25,
            pointRadius: vPoints.length <= 20 ? 3.5 : 0,
            pointHoverRadius: 6,
            pointHoverBackgroundColor: theme.s1,
            pointHoverBorderColor: theme.ink,
            pointHoverBorderWidth: 2,
            pointHitRadius: 22
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "nearest", axis: "x", intersect: false },
        events: ["mousemove", "mouseout", "click", "touchstart", "touchmove"],
        plugins: {
          legend: {
            labels: {
              color: theme.legend,
              usePointStyle: true,
              pointStyle: "circle",
              boxWidth: 6,
              boxHeight: 6,
              padding: 12,
              font: { size: 12, weight: "600" }
            }
          },
          tooltip: {
            backgroundColor: theme.tooltipBg,
            titleColor: theme.ink,
            bodyColor: theme.ink,
            borderColor: theme.border,
            borderWidth: 1,
            callbacks: {
              title: (items) => items?.[0]?.raw?.date || "",
              label: (ctxTip) => `訓練容量：${Number(ctxTip.parsed.y || 0).toLocaleString()} kg`,
              afterBody: (items) => {
                const d = items?.[0]?.raw?.details;
                if (!d) return [];
                const wDisp = formatSignedWeight(d.maxWeightRaw, d.isBodyweightLoad);
                const lines = [`當日最高重量：${wDisp} ${d.unit}`];
                if (d.best1RMKg > 0) lines.push(`當日估算 1RM：${d.best1RMKg} kg`);
                d.summaries.slice(0, 2).forEach((s) => lines.push(`明細：${s}`));
                return lines;
              }
            }
          }
        },
        scales: {
          x: buildProportionalDateXAxis({
            dayNumbers: vPoints.map((p) => p.x),
            theme,
            granularity: "day"
          }),
          y: {
            beginAtZero: true,
            ticks: { color: theme.tick, font: { size: 11 }, maxTicksLimit: 5 },
            grid: { color: theme.grid },
            title: { display: true, text: "kg", color: theme.tick, font: { size: 11 } }
          }
        }
      }
    });
  }

  function getBucketKey(dateStr, gran) {
    if (!dateStr) return "";
    if (gran === "month") return dateStr.slice(0, 7);
    if (gran === "week") {
      const d = new Date(dateStr + "T00:00:00");
      const day = d.getDay();
      const diff = day === 0 ? -6 : 1 - day;
      d.setDate(d.getDate() + diff);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${dd}`;
    }
    return dateStr;
  }

  function formatBucketLabel(key, gran) {
    if (gran === "month") return key.replace("-", "/");
    if (gran === "week") return `${key.slice(5).replace("-", "/")}週`;
    return key.slice(5);
  }

  function renderCharts() {
    const canvas = document.getElementById("strengthChart");
    if (!canvas) return;
    const c2d = canvas.getContext("2d");
    const theme = getChartThemeColors();

    const chronoLogs = [...state.workoutLogs].sort((a, b) => a.date.localeCompare(b.date));
    const MAIN_PARTS = ["下肢", "胸", "背", "肩"];
    const PART_COLORS = {
      下肢: theme.s1,
      胸: theme.s4,
      背: theme.s2,
      肩: theme.s3,
      手臂: theme.s1,
      核心: theme.s2
    };

    const targetParts = activeStrengthPart === "all" ? MAIN_PARTS : [activeStrengthPart];
    const bucketPartVol = new Map();

    chronoLogs.forEach((log) => {
      if (!isDateInPeriod(log.date, activeStrengthPeriod, customStartDate, customEndDate)) return;
      const bKey = getBucketKey(log.date, activeGranularity);
      if (!bKey) return;
      (log.items || []).forEach((it) => {
        const part = inferItemPart(it);
        if (!targetParts.includes(part)) return;
        const vol = calcLoggedItemVolume(it, state.bodyLogs, log.date || "").kgVol;
        if (vol <= 0) return;
        if (!bucketPartVol.has(bKey)) bucketPartVol.set(bKey, {});
        const entry = bucketPartVol.get(bKey);
        entry[part] = (entry[part] || 0) + Math.round(vol);
      });
    });

    const sortedBuckets = Array.from(bucketPartVol.keys()).sort();
    const bucketDayNums = sortedBuckets.map((k) => isoDateToDayNumber(k)).filter((n) => n !== null);
    const datasets = targetParts.map((part) => {
      const pts = [];
      sortedBuckets.forEach((k) => {
        const v = bucketPartVol.get(k)[part];
        const dayNum = isoDateToDayNumber(k);
        if (v > 0 && dayNum !== null) {
          pts.push({ x: dayNum, y: v, bucketKey: k });
        }
      });
      return {
        label: part,
        data: pts,
        borderColor: PART_COLORS[part] || theme.s1,
        backgroundColor: PART_COLORS[part] || theme.s1,
        borderWidth: 2,
        cubicInterpolationMode: "monotone",
        tension: 0.25,
        pointRadius: pts.length <= 12 ? 3 : 0,
        pointHoverRadius: 6,
        pointHoverBorderColor: theme.ink,
        pointHoverBorderWidth: 2,
        pointHitRadius: 20
      };
    });

    const bucketTotals = sortedBuckets
      .map((k) => {
        const entry = bucketPartVol.get(k);
        return targetParts.reduce((sum, p) => sum + (entry[p] || 0), 0);
      })
      .filter((v) => v > 0);

    const granMeta = {
      day: { latest: "最近單日", cmp: "較前日" },
      week: { latest: "最近單週", cmp: "較上週" },
      month: { latest: "最近單月", cmp: "較上月" }
    }[activeGranularity] || { latest: "最近單日", cmp: "較前日" };

    const latestLabelEl = document.getElementById("part-kpi-latest-label");
    const latestVolEl = document.getElementById("part-kpi-latest-vol");
    const peakVolEl = document.getElementById("part-kpi-peak-vol");
    const growthEl = document.getElementById("part-kpi-growth");
    const growthSubEl = document.getElementById("part-kpi-growth-sub");

    if (latestLabelEl) latestLabelEl.textContent = granMeta.latest;
    if (latestVolEl) {
      latestVolEl.textContent = bucketTotals.length
        ? `${bucketTotals[bucketTotals.length - 1].toLocaleString()} kg`
        : "--";
    }
    if (peakVolEl) {
      peakVolEl.textContent = bucketTotals.length
        ? `${Math.max(...bucketTotals).toLocaleString()} kg`
        : "--";
    }
    if (growthSubEl) growthSubEl.textContent = granMeta.cmp;
    if (growthEl) {
      if (bucketTotals.length >= 2) {
        const prev = bucketTotals[bucketTotals.length - 2];
        const cur = bucketTotals[bucketTotals.length - 1];
        if (prev > 0) {
          const pct = ((cur - prev) / prev) * 100;
          growthEl.textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
          growthEl.className = `text-lg sm:text-xl font-extrabold mt-0.5 tabular-nums ${pct >= 0 ? "text-done" : "text-warn"}`;
        } else {
          growthEl.textContent = "--";
          growthEl.className = "text-lg sm:text-xl font-extrabold text-muted mt-0.5 tabular-nums";
        }
      } else {
        growthEl.textContent = "--";
        growthEl.className = "text-lg sm:text-xl font-extrabold text-muted mt-0.5 tabular-nums";
      }
    }

    const granOrder = ["day", "week", "month"];
    const granIdx = Math.max(0, granOrder.indexOf(activeGranularity));
    updateSlidingThumb(document.getElementById("strength-granularity-pills"), granIdx, 3);
    document.querySelectorAll(".gran-btn").forEach((b) => {
      const on = b.dataset.gran === activeGranularity;
      b.className = on
        ? "gran-btn relative z-10 py-1.5 rounded-full font-bold text-accent-ink transition-colors"
        : "gran-btn relative z-10 py-1.5 rounded-full font-semibold text-muted hover:text-ink transition-colors";
    });

    if (strengthChartInstance) strengthChartInstance.destroy();
    strengthChartInstance = new Chart(c2d, {
      type: "line",
      data: { datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "nearest", axis: "x", intersect: false },
        events: ["mousemove", "mouseout", "click", "touchstart", "touchmove"],
        plugins: {
          legend: {
            labels: {
              color: theme.legend,
              usePointStyle: true,
              pointStyle: "circle",
              boxWidth: 6,
              boxHeight: 6,
              padding: 14,
              font: { size: 12, weight: "600" }
            }
          },
          tooltip: {
            backgroundColor: theme.tooltipBg,
            titleColor: theme.ink,
            bodyColor: theme.ink,
            borderColor: theme.border,
            borderWidth: 1,
            callbacks: {
              title: (items) => {
                const bk = items?.[0]?.raw?.bucketKey;
                return bk ? formatBucketLabel(bk, activeGranularity) : "";
              },
              label: (ctxTip) => `${ctxTip.dataset.label}：${Number(ctxTip.parsed.y || 0).toLocaleString()} kg`
            }
          }
        },
        scales: {
          x: buildProportionalDateXAxis({
            dayNumbers: bucketDayNums,
            theme,
            granularity: activeGranularity
          }),
          y: {
            beginAtZero: true,
            ticks: { color: theme.tick, font: { size: 11 }, maxTicksLimit: 5 },
            grid: { color: theme.grid },
            title: { display: true, text: "kg", color: theme.tick, font: { size: 11 } }
          }
        }
      }
    });

    renderVolumeExerciseChart(chronoLogs);
    renderWeeklySets();
  }

  function renderWeeklySets() {
    const stats = computeWeeklySetsStats(state.workoutLogs, activeStrengthPeriod, customStartDate, customEndDate);
    const rangeEl = document.getElementById("sets-this-week-range");
    if (rangeEl) rangeEl.textContent = `${stats.thisWeekStart.slice(5)} ~ ${stats.thisWeekEnd.slice(5)}`;
    const kpiThis = document.getElementById("sets-kpi-this-week");
    const kpiAvg = document.getElementById("sets-kpi-avg-week");
    const kpiPeak = document.getElementById("sets-kpi-peak-week");
    if (kpiThis) kpiThis.textContent = `${stats.thisWeekTotal} 組`;
    if (kpiAvg) kpiAvg.textContent = stats.weeks.length ? `${stats.avgWeeklySets} 組` : "--";
    if (kpiPeak) kpiPeak.textContent = stats.peakWeeklySets > 0 ? `${stats.peakWeeklySets} 組` : "--";

    const breakdownEl = document.getElementById("sets-this-week-breakdown");
    if (breakdownEl) {
      const displayParts = ["下肢", "胸", "背", "肩", "手臂", "核心"];
      if ((stats.thisWeekByPart["其他"] || 0) > 0) displayParts.push("其他");
      const maxPartSets = Math.max(1, ...displayParts.map((p) => stats.thisWeekByPart[p] || 0));
      breakdownEl.innerHTML = displayParts
        .map((part) => {
          const count = stats.thisWeekByPart[part] || 0;
          const pct = Math.round((count / maxPartSets) * 100);
          return `
            <div class="flex items-center gap-2.5 text-xs tabular-nums">
              <span class="w-9 text-muted font-medium shrink-0">${escapeHtml(part)}</span>
              <div class="flex-1 h-2 bg-elevated rounded-full overflow-hidden">
                <div class="h-full rounded-full ${count > 0 ? "bg-accent" : "bg-transparent"} transition-[width] duration-300" style="width: ${pct}%;"></div>
              </div>
              <span class="w-10 text-right font-bold ${count > 0 ? "text-ink" : "text-muted"}">${count} 組</span>
            </div>
          `;
        })
        .join("");
    }

    const canvas = document.getElementById("weeklySetsChart");
    if (!canvas) return;
    const c2d = canvas.getContext("2d");
    const theme = getChartThemeColors();

    const pts = [];
    stats.weeks.forEach((w) => {
      const dayNum = isoDateToDayNumber(w.weekStart);
      if (dayNum === null) return;
      const val = activeSetsPart === "all" ? w.totalSets : (w.byPart[activeSetsPart] || 0);
      pts.push({ x: dayNum, y: val, weekStart: w.weekStart });
    });

    const gradient = c2d.createLinearGradient(0, 0, 0, 220);
    gradient.addColorStop(0, `${theme.s2}38`);
    gradient.addColorStop(1, `${theme.s2}00`);

    if (weeklySetsChartInstance) weeklySetsChartInstance.destroy();
    weeklySetsChartInstance = new Chart(c2d, {
      type: "line",
      data: {
        datasets: [
          {
            label: activeSetsPart === "all" ? "每週總組數" : `${activeSetsPart} 每週組數`,
            data: pts,
            borderColor: theme.s2,
            backgroundColor: gradient,
            pointBackgroundColor: theme.s2,
            fill: true,
            borderWidth: 2.2,
            cubicInterpolationMode: "monotone",
            tension: 0.25,
            pointRadius: pts.length <= 16 ? 3.5 : 0,
            pointHoverRadius: 6,
            pointHoverBackgroundColor: theme.s2,
            pointHoverBorderColor: theme.ink,
            pointHoverBorderWidth: 2,
            pointHitRadius: 22
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "nearest", axis: "x", intersect: false },
        events: ["mousemove", "mouseout", "click", "touchstart", "touchmove"],
        plugins: {
          legend: {
            labels: {
              color: theme.legend,
              usePointStyle: true,
              pointStyle: "circle",
              boxWidth: 6,
              boxHeight: 6,
              padding: 12,
              font: { size: 12, weight: "600" }
            }
          },
          tooltip: {
            backgroundColor: theme.tooltipBg,
            titleColor: theme.ink,
            bodyColor: theme.ink,
            borderColor: theme.border,
            borderWidth: 1,
            callbacks: {
              title: (items) => {
                const ws = items?.[0]?.raw?.weekStart;
                return ws ? `${ws} 週` : "";
              },
              label: (ctxTip) => `完成組數：${ctxTip.parsed.y} 組`
            }
          }
        },
        scales: {
          x: buildProportionalDateXAxis({
            dayNumbers: pts.map((p) => p.x),
            theme,
            granularity: "week"
          }),
          y: {
            beginAtZero: true,
            ticks: { color: theme.tick, font: { size: 11 }, maxTicksLimit: 5, precision: 0 },
            grid: { color: theme.grid },
            title: { display: true, text: "組", color: theme.tick, font: { size: 11 } }
          }
        }
      }
    });
  }

  function formatHistoryTitleHtml(log) {
    if (log && typeof log === "object") {
      if (log.routineName) {
        const name = String(log.routineName).trim();
        const note =
          log.routineNote !== undefined
            ? String(log.routineNote || "").trim()
            : extractRoutineDesc(name, log.title);
        return (
          `<span class="text-accent font-bold">${escapeHtml(name)}</span>` +
          (note ? `<span class="text-muted font-normal text-xs ml-2">${escapeHtml(note)}</span>` : "")
        );
      }
      const t = String(log.title || "").trim();
      if (!t) return "";
      const match = t.match(/^([^：:·]+?)\s*[：:·]\s*(.+)$/);
      if (match) {
        return `<span class="text-accent font-bold">${escapeHtml(match[1].trim())}</span><span class="text-muted font-normal text-xs ml-2">${escapeHtml(match[2].trim())}</span>`;
      }
      if (log.dayKey) {
        const r = (state.routines || []).find((c) => c.key === log.dayKey);
        if (r && r.short && r.short.trim().toLowerCase() !== t.toLowerCase()) {
          return `<span class="text-accent font-bold">${escapeHtml(r.short.trim())}</span><span class="text-muted font-normal text-xs ml-2">${escapeHtml(t)}</span>`;
        }
      }
      return `<span class="text-accent font-bold">${escapeHtml(t)}</span>`;
    }
    const t = String(log || "").trim();
    if (!t) return "";
    const match = t.match(/^([^：:·]+?)\s*[：:·]\s*(.+)$/);
    if (match) {
      return `<span class="text-accent font-bold">${escapeHtml(match[1].trim())}</span><span class="text-muted font-normal text-xs ml-2">${escapeHtml(match[2].trim())}</span>`;
    }
    return `<span class="text-accent font-bold">${escapeHtml(t)}</span>`;
  }

  function renderHistory(query = "") {
    const container = document.getElementById("history-list");
    if (!container) return;
    const q = query.trim().toLowerCase();

    const allSortedDesc = [...state.workoutLogs].sort((a, b) => b.date.localeCompare(a.date));
    const latestLogId = allSortedDesc.length ? allSortedDesc[0].id : null;

    const filteredLogs = allSortedDesc
      .filter((log) => isDateInPeriod(log.date, activeStrengthPeriod, customStartDate, customEndDate))
      .filter((log) => {
        if (!q) return true;
        if (
          (log.date && log.date.toLowerCase().includes(q)) ||
          (log.title && log.title.toLowerCase().includes(q)) ||
          (log.routineName && log.routineName.toLowerCase().includes(q)) ||
          (log.routineNote && log.routineNote.toLowerCase().includes(q))
        ) return true;
        return (log.items || []).some(
          (i) => (i.name && i.name.toLowerCase().includes(q)) || (i.note && i.note.toLowerCase().includes(q))
        );
      });

    if (!filteredLogs.length) {
      container.innerHTML = `<div class="text-xs text-muted py-4 text-center">${
        q ? `找不到符合「${escapeHtml(query)}」的訓練紀錄。` : "所選週期內尚無訓練紀錄。"
      }</div>`;
      return;
    }

    container.innerHTML = filteredLogs
      .map((log) => {
        const sessionVol = (log.items || []).reduce((sum, it) => sum + calcLoggedItemVolume(it, state.bodyLogs, log.date || "").kgVol, 0);
        const isLatest = log.id === latestLogId;
        const isEdit = editingHistoryId === log.id && historyDraft;

        if (!isEdit) {
          return `
            <div data-hist-id="${escapeHtml(log.id)}" tabindex="0" class="history-log-card longpress-card ${isLatest ? "ring-1 ring-done/45 bg-elevated" : "bg-elevated/75"} rounded-2xl p-3.5 space-y-2 cursor-pointer">
              <div class="space-y-1">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5 tabular-nums flex-1 min-w-0">
                    ${isLatest ? `<span class="px-2.5 py-0.5 rounded-full gb-pill-done font-bold text-[10px]">最新</span>` : ""}
                    <span class="text-xs font-bold text-ink">${escapeHtml(log.date)}</span>
                    <span class="px-2.5 py-0.5 rounded-full gb-pill-accent text-[10px] font-semibold">容量 ${sessionVol.toLocaleString()} kg</span>
                    ${log.durationText ? `<span class="px-2.5 py-0.5 rounded-full gb-pill-done text-[10px] font-semibold">${escapeHtml(log.durationText)}</span>` : ""}
                  </div>
                  <button type="button" data-hist-edit="${escapeHtml(log.id)}" aria-label="編輯 ${escapeHtml(log.date)} 訓練紀錄" title="編輯" class="hist-edit-trigger w-9 h-9 -mr-1.5 -mt-1 rounded-full text-muted/65 hover:text-ink hover:bg-surface/80 flex items-center justify-center shrink-0 transition-colors">
                    ${iconHtml("edit", "w-3.5 h-3.5")}
                  </button>
                </div>
                <div class="text-sm leading-snug">${formatHistoryTitleHtml(log)}</div>
              </div>
              <ul class="text-xs text-ink space-y-1 tabular-nums">
                ${(log.items || [])
                  .map(
                    (i) =>
                      `<li>• <strong>${escapeHtml(i.name)}</strong>：<span class="text-muted">${escapeHtml(formatSetRowsSummary(i))}</span>${
                        i.note ? ` <span class="text-warn">（${escapeHtml(i.note)}）</span>` : ""
                      }</li>`
                  )
                  .join("")}
              </ul>
            </div>
          `;
        }

        return `
          <div data-hist-id="${escapeHtml(log.id)}" class="bg-elevated ring-2 ring-accent/60 rounded-2xl p-3.5 space-y-3 text-xs">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label class="block text-[10px] text-muted mb-0.5">訓練日期</label>
                <input type="date" data-hfield="date" value="${escapeHtml(historyDraft.date)}" class="hist-draft-meta w-full bg-surface border-0 rounded-xl px-2.5 py-1.5 text-ink" />
              </div>
              <div class="sm:col-span-2">
                <label class="block text-[10px] text-muted mb-0.5">課表標題</label>
                <input type="text" data-hfield="title" value="${escapeHtml(historyDraft.title)}" class="hist-draft-meta w-full bg-surface border-0 rounded-xl px-2.5 py-1.5 text-ink" />
              </div>
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-[11px] font-semibold text-muted">動作明細 (${historyDraft.items.length})</span>
                <button type="button" class="hist-add-item-btn px-3 py-1 rounded-full gb-pill-accent text-[11px] font-semibold">+ 新增動作</button>
              </div>
              ${historyDraft.items
                .map(
                  (it, iIdx) => `
                  <div class="bg-surface rounded-2xl p-2.5 space-y-2">
                    <div class="flex items-center gap-2">
                      <input type="text" data-iidx="${iIdx}" data-ifield="name" value="${escapeHtml(it.name)}" placeholder="動作名稱" class="hist-draft-item flex-1 bg-elevated border-0 rounded-xl px-2.5 py-1 text-ink font-medium" />
                      <button type="button" data-rm-iidx="${iIdx}" class="hist-rm-item-btn w-8 h-8 rounded-full bg-elevated text-muted hover:text-danger flex items-center justify-center shrink-0" title="移除此動作">×</button>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label class="block text-[10px] text-muted mb-0.5">代表重量</label>
                        <div class="flex gap-1">
                          <input type="number" step="0.5" data-iidx="${iIdx}" data-ifield="weight" value="${escapeHtml(it.weight)}" class="hist-draft-item w-full bg-elevated border-0 rounded-xl px-2 py-1 text-ink tabular-nums" />
                          <select data-iidx="${iIdx}" data-ifield="unit" class="hist-draft-item bg-elevated border-0 rounded-xl px-1.5 py-1 text-ink">
                            <option value="kg" ${(it.unit || "kg") === "kg" ? "selected" : ""}>kg</option>
                            <option value="lbs" ${it.unit === "lbs" ? "selected" : ""}>lbs</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label class="block text-[10px] text-muted mb-0.5">次數 (逗號分隔)</label>
                        <input type="text" data-iidx="${iIdx}" data-ifield="repsRaw" value="${escapeHtml(it.repsRaw || "")}" placeholder="12,12,12" class="hist-draft-item w-full bg-elevated border-0 rounded-xl px-2 py-1 text-ink tabular-nums" />
                      </div>
                      <div>
                        <label class="block text-[10px] text-muted mb-0.5">組數</label>
                        <input type="number" min="1" max="12" data-iidx="${iIdx}" data-ifield="sets" value="${escapeHtml(it.sets || 4)}" class="hist-draft-item w-full bg-elevated border-0 rounded-xl px-2 py-1 text-ink tabular-nums" />
                      </div>
                      <div>
                        <label class="block text-[10px] text-muted mb-0.5">備註</label>
                        <input type="text" data-iidx="${iIdx}" data-ifield="note" value="${escapeHtml(it.note || "")}" placeholder="備註…" class="hist-draft-item w-full bg-elevated border-0 rounded-xl px-2 py-1 text-ink" />
                      </div>
                    </div>
                  </div>
                `
                )
                .join("")}
            </div>

            <div class="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle">
              <button type="button" data-del-log-id="${escapeHtml(log.id)}" class="history-del-log min-h-[36px] px-3.5 py-1.5 rounded-full gb-pill-danger text-xs font-semibold">刪除這筆</button>
              <div class="flex gap-2">
                <button type="button" class="hist-edit-cancel-btn min-h-[36px] px-3.5 py-1.5 rounded-full bg-surface text-muted text-xs">取消</button>
                <button type="button" data-save-log-id="${escapeHtml(log.id)}" class="hist-edit-save-btn min-h-[36px] px-4 py-1.5 rounded-full bg-done text-done-ink text-xs font-bold">儲存修改</button>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    container.querySelectorAll(".hist-edit-trigger").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.histEdit;
        const orig = state.workoutLogs.find((l) => l.id === id);
        if (!orig) return;
        editingHistoryId = id;
        historyDraft = JSON.parse(JSON.stringify(orig));
        renderHistory(document.getElementById("history-search")?.value || "");
      });
    });

    container.querySelectorAll(".history-log-card").forEach((card) => {
      bindLongPress(
        card,
        () => {
          const id = card.dataset.histId;
          const orig = state.workoutLogs.find((l) => l.id === id);
          if (orig) {
            editingHistoryId = id;
            historyDraft = JSON.parse(JSON.stringify(orig));
            renderHistory(document.getElementById("history-search")?.value || "");
          }
        },
        () => state.prefs.holdMs
      );
      card.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        if (e.target !== card) return;
        e.preventDefault();
        const id = card.dataset.histId;
        const orig = state.workoutLogs.find((l) => l.id === id);
        if (!orig) return;
        editingHistoryId = id;
        historyDraft = JSON.parse(JSON.stringify(orig));
        renderHistory(document.getElementById("history-search")?.value || "");
      });
    });

    container.querySelectorAll(".hist-draft-meta").forEach((inp) => {
      inp.addEventListener("input", () => {
        if (historyDraft) historyDraft[inp.dataset.hfield] = inp.value;
      });
    });

    container.querySelectorAll(".hist-draft-item").forEach((inp) => {
      const evt = inp.tagName === "SELECT" ? "change" : "input";
      inp.addEventListener(evt, () => {
        if (!historyDraft) return;
        const iIdx = parseInt(inp.dataset.iidx, 10);
        const field = inp.dataset.ifield;
        if (historyDraft.items[iIdx]) {
          historyDraft.items[iIdx][field] = field === "weight" || field === "sets" ? parseFloat(inp.value) || 0 : inp.value;
          if (field === "name") historyDraft.items[iIdx].rawName = inp.value;
          if (field === "weight" || field === "repsRaw" || field === "sets") {
            delete historyDraft.items[iIdx].setRows;
          }
        }
      });
    });

    container.querySelectorAll(".hist-add-item-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!historyDraft) return;
        historyDraft.items.push({
          libId: "custom",
          cat: "其他",
          rawName: "自訂動作",
          name: "自訂動作",
          weight: 20,
          unit: "kg",
          repsRaw: "12,12,12",
          sets: 3,
          reps: "12,12,12 × 3組",
          volumeKg: 720,
          note: ""
        });
        renderHistory(document.getElementById("history-search")?.value || "");
      });
    });

    container.querySelectorAll(".hist-rm-item-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!historyDraft) return;
        const iIdx = parseInt(btn.dataset.rmIidx, 10);
        historyDraft.items.splice(iIdx, 1);
        renderHistory(document.getElementById("history-search")?.value || "");
      });
    });

    container.querySelectorAll(".hist-edit-cancel-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingHistoryId = null;
        historyDraft = null;
        renderHistory(document.getElementById("history-search")?.value || "");
      });
    });

    container.querySelectorAll(".hist-edit-save-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!historyDraft) return;
        const id = btn.dataset.saveLogId;
        const realIdx = state.workoutLogs.findIndex((l) => l.id === id);
        if (realIdx >= 0) {
          historyDraft.items = historyDraft.items.map((it) => {
            const sets = Math.max(1, parseInt(it.sets, 10) || 1);
            const repsRaw = String(it.repsRaw || "").trim() || "10";
            const unit = it.unit || "kg";
            const weight = parseFloat(it.weight) || 0;
            const v = Array.isArray(it.setRows) && it.setRows.length
              ? calcLoggedItemVolume(it, state.bodyLogs, historyDraft.date || "")
              : calcExerciseVolume(weight, repsRaw, sets, unit);
            return {
              ...it,
              weight,
              unit,
              sets,
              repsRaw,
              reps: `${repsRaw} × ${sets}組`,
              volumeKg: v.kgVol
            };
          });
          if (state.workoutLogs[realIdx].title !== historyDraft.title) {
            delete historyDraft.routineName;
            delete historyDraft.routineNote;
          }
          state.workoutLogs[realIdx] = JSON.parse(JSON.stringify(historyDraft));
          safeSaveStorage(STORAGE_KEYS.workoutLogs, state.workoutLogs);
        }
        editingHistoryId = null;
        historyDraft = null;
        renderHistory(document.getElementById("history-search")?.value || "");
        renderCharts();
        onLogsChanged?.();
        onDataChanged?.();
      });
    });

    container.querySelectorAll(".history-del-log").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delLogId;
        const target = state.workoutLogs.find((l) => l.id === id);
        openConfirmDeleteModal(
          "刪除訓練紀錄",
          `確定要刪除「${target ? `${target.date} ${target.title}` : "這筆訓練"}」嗎？`,
          () => {
            const realIdx = state.workoutLogs.findIndex((l) => l.id === id);
            if (realIdx >= 0) {
              state.workoutLogs.splice(realIdx, 1);
              safeSaveStorage(STORAGE_KEYS.workoutLogs, state.workoutLogs);
            }
            editingHistoryId = null;
            historyDraft = null;
            renderHistory(document.getElementById("history-search")?.value || "");
            renderCharts();
            onLogsChanged?.();
            onDataChanged?.();
          }
        );
      });
    });
  }

  function setRecordPage(pageIdx) {
    activeRecordPage = Math.max(0, Math.min(2, pageIdx));
    const track = document.getElementById("records-track");
    if (track) track.style.transform = `translateX(-${activeRecordPage * 100}%)`;

    document.querySelectorAll("#rec-dots [data-rec-dot]").forEach((d, idx) => {
      d.className =
        idx === activeRecordPage
          ? "w-4 h-1.5 rounded-full bg-accent transition-[width,background-color]"
          : "w-1.5 h-1.5 rounded-full bg-border-strong transition-[width,background-color]";
    });

    updateSlidingThumb(document.getElementById("rec-seg-tabs"), activeRecordPage, 3);
    document.querySelectorAll("#rec-seg-tabs [data-rec-tab]").forEach((b, idx) => {
      const isActive = idx === activeRecordPage;
      b.setAttribute("aria-selected", isActive ? "true" : "false");
      b.className = isActive
        ? "rec-seg-btn relative z-10 min-h-[38px] px-2.5 py-1 rounded-full text-sm font-bold text-accent-ink transition-colors whitespace-nowrap"
        : "rec-seg-btn relative z-10 min-h-[38px] px-2.5 py-1 rounded-full text-sm font-semibold text-muted hover:text-ink transition-colors whitespace-nowrap";
    });

    if (activeRecordPage === 0) renderCharts();
    if (activeRecordPage === 1) renderWeeklySets();
    if (activeRecordPage === 2) renderHistory(document.getElementById("history-search")?.value || "");
    requestAnimationFrame(syncRecordsViewportHeight);
  }

  document.querySelectorAll("#rec-dots [data-rec-dot]").forEach((dot) => {
    dot.addEventListener("click", () => setRecordPage(parseInt(dot.dataset.recDot, 10)));
  });

  document.querySelectorAll("#rec-seg-tabs [data-rec-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => setRecordPage(parseInt(tabBtn.dataset.recTab, 10)));
  });

  // Touch swipe inside Records viewport
  (function setupRecordsSwipe() {
    const vp = document.getElementById("records-swipe-viewport");
    if (!vp) return;
    let startX = 0;
    let startY = 0;
    let isTracking = false;
    vp.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        isTracking = true;
      },
      { passive: true }
    );
    vp.addEventListener(
      "touchend",
      (e) => {
        if (!isTracking || !e.changedTouches.length) return;
        isTracking = false;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0) setRecordPage(activeRecordPage + 1);
          else setRecordPage(activeRecordPage - 1);
        }
      },
      { passive: true }
    );
  })();

  document.getElementById("volume-exercise-select")?.addEventListener("change", (e) => {
    activeVolumeExercise = e.target.value;
    const chronoLogs = [...state.workoutLogs].sort((a, b) => a.date.localeCompare(b.date));
    renderVolumeExerciseChart(chronoLogs);
  });

  function refreshAllForPeriod() {
    renderCharts();
    renderWeeklySets();
    renderHistory(document.getElementById("history-search")?.value || "");
    requestAnimationFrame(syncRecordsViewportHeight);
  }

  document.querySelectorAll(".vol-part-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeVolumeExPart = btn.dataset.volPart || "all";
      activeVolumeExercise = "";
      document.querySelectorAll(".vol-part-btn").forEach((b) => {
        const on = b.dataset.volPart === activeVolumeExPart;
        b.className = on
          ? "vol-part-btn px-3 py-1 rounded-full text-xs font-bold bg-accent text-accent-ink whitespace-nowrap shrink-0"
          : "vol-part-btn px-3 py-1 rounded-full text-xs font-semibold bg-elevated text-muted hover:text-ink whitespace-nowrap shrink-0";
      });
      const chronoLogs = [...state.workoutLogs].sort((a, b) => a.date.localeCompare(b.date));
      renderVolumeExerciseChart(chronoLogs);
    });
  });

  document.querySelectorAll(".sets-part-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeSetsPart = btn.dataset.setsPart || "all";
      document.querySelectorAll(".sets-part-btn").forEach((b) => {
        const on = b.dataset.setsPart === activeSetsPart;
        b.className = on
          ? "sets-part-btn px-3 py-1 rounded-full text-xs font-bold bg-accent text-accent-ink whitespace-nowrap shrink-0"
          : "sets-part-btn px-3 py-1 rounded-full text-xs font-semibold bg-elevated text-muted hover:text-ink whitespace-nowrap shrink-0";
      });
      renderWeeklySets();
    });
  });

  document.querySelectorAll(".period-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeStrengthPeriod = btn.dataset.period;
      document.querySelectorAll(".period-btn").forEach((b) => {
        const on = b.dataset.period === activeStrengthPeriod;
        b.className = on
          ? "period-btn px-3 py-1 rounded-full text-xs font-bold bg-accent text-accent-ink whitespace-nowrap shrink-0"
          : "period-btn px-3 py-1 rounded-full text-xs font-semibold bg-elevated text-muted hover:text-ink whitespace-nowrap shrink-0";
      });
      const customBox = document.getElementById("strength-custom-range");
      if (activeStrengthPeriod === "custom") {
        customBox?.classList.remove("hidden");
      } else {
        customBox?.classList.add("hidden");
        refreshAllForPeriod();
      }
    });
  });

  document.getElementById("strength-apply-custom")?.addEventListener("click", () => {
    customStartDate = document.getElementById("strength-start-date").value;
    customEndDate = document.getElementById("strength-end-date").value;
    refreshAllForPeriod();
  });

  document.querySelectorAll(".gran-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeGranularity = btn.dataset.gran || "day";
      renderCharts();
    });
  });

  document.querySelectorAll(".part-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeStrengthPart = btn.dataset.part;
      document.querySelectorAll(".part-btn").forEach((b) => {
        const on = b.dataset.part === activeStrengthPart;
        b.className = on
          ? "part-btn px-4 py-1.5 rounded-full text-sm font-bold bg-accent text-accent-ink whitespace-nowrap"
          : "part-btn px-4 py-1.5 rounded-full text-sm font-semibold bg-elevated text-muted hover:text-ink whitespace-nowrap";
      });
      renderCharts();
    });
  });

  document.getElementById("history-search")?.addEventListener("input", (e) => {
    renderHistory(e.target.value);
  });

  return {
    setRecordPage,
    getActiveRecordPage: () => activeRecordPage,
    renderCharts,
    renderWeeklySets,
    renderHistory
  };
}
