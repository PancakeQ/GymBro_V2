import { computeProportionalDayStep, formatDayAxisLabel } from "../core/metrics.js";

/**
 * Build a Chart.js linear X-axis scaled by actual calendar days.
 * Ensures integer day ticks (no duplicate fractional MM-DD labels).
 */
export function buildProportionalDateXAxis({ dayNumbers = [], theme, granularity = "day" }) {
  const validDays = dayNumbers.filter((n) => Number.isFinite(n));
  if (!validDays.length) {
    return {
      type: "linear",
      ticks: { color: theme.tick, font: { size: 11 }, maxTicksLimit: 3, callback: () => "" },
      grid: { color: theme.grid }
    };
  }

  const minDay = Math.min(...validDays);
  const maxDay = Math.max(...validDays);
  const spanDays = Math.max(0, maxDay - minDay);
  const stepSize = computeProportionalDayStep(spanDays);
  const pad = spanDays > 0 ? Math.max(0.3, spanDays * 0.025) : 1;

  return {
    type: "linear",
    bounds: "data",
    min: minDay - pad,
    max: maxDay + pad,
    afterBuildTicks: (axis) => {
      if (spanDays === 0) {
        axis.ticks = [{ value: minDay }];
        return;
      }
      const ticks = [];
      for (let v = minDay; v <= maxDay; v += stepSize) {
        ticks.push({ value: v });
      }
      if (ticks.length && ticks[ticks.length - 1].value < maxDay) {
        if (maxDay - ticks[ticks.length - 1].value < stepSize * 0.45 && ticks.length > 1) {
          ticks[ticks.length - 1] = { value: maxDay };
        } else {
          ticks.push({ value: maxDay });
        }
      }
      axis.ticks = ticks;
    },
    ticks: {
      color: theme.tick,
      font: { size: 11 },
      autoSkip: false,
      maxRotation: 35,
      callback: (val) => {
        const rounded = Math.round(Number(val));
        if (!Number.isFinite(rounded)) return "";
        return formatDayAxisLabel(rounded, spanDays, granularity);
      }
    },
    grid: { color: theme.grid }
  };
}
