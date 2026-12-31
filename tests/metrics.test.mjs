import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRoutineFullTitle,
  calcCompletedItemVolume,
  calcEpley1RM,
  calcLoggedItemVolume,
  computeProportionalDayStep,
  computeWeeklySetsStats,
  dayNumberToIsoDate,
  detectSessionPRs,
  extractRoutineDesc,
  getBodyWeightKg,
  getEffectiveWeightKg,
  getLoggedItemBestMetrics,
  isDateInPeriod,
  isoDateToDayNumber
} from "../src/core/metrics.js";
import { isBodyweightLoadItem } from "../src/data/exercises.js";

test("calcCompletedItemVolume preserves decimal weights and ignores unchecked sets", () => {
  const item = {
    unit: "kg",
    setRows: [
      { weight: 32.5, reps: 10, done: true },
      { weight: 32.5, reps: 8, done: false }
    ]
  };
  const res = calcCompletedItemVolume(item);
  assert.equal(res.doneCount, 1);
  assert.equal(res.totalReps, 10);
  assert.equal(res.rawVol, 325);
  assert.equal(res.kgVol, 325);

  const lbsRes = calcCompletedItemVolume({
    unit: "lbs",
    setRows: [{ weight: 100, reps: 10, done: true }]
  });
  assert.equal(lbsRes.rawVol, 1000);
  assert.equal(lbsRes.kgVol, 454);
});

test("calcLoggedItemVolume handles setRows and scalar fallback", () => {
  const fromRows = calcLoggedItemVolume({
    unit: "kg",
    setRows: [
      { weight: 50, reps: 10 },
      { weight: 55, reps: 8 }
    ]
  });
  assert.equal(fromRows.kgVol, 940);
  assert.equal(fromRows.totalReps, 18);

  const fromScalar = calcLoggedItemVolume({
    unit: "kg",
    weight: 40,
    repsRaw: "12,10,8",
    sets: 3
  });
  assert.equal(fromScalar.kgVol, 1200);
  assert.equal(fromScalar.totalReps, 30);
});

test("calcEpley1RM computes 1-rep exact and multi-rep formula", () => {
  assert.equal(calcEpley1RM(100, 1), 100);
  assert.equal(calcEpley1RM(100, 10), 133.3);
  assert.equal(calcEpley1RM(0, 10), 0);
  assert.equal(calcEpley1RM(80, 0), 0);
});

test("detectSessionPRs isolates equipment and requires prior log", () => {
  const current = [
    {
      libId: "bench",
      rawName: "槓鈴臥推",
      equip: "槓鈴",
      unit: "kg",
      setRows: [{ weight: 85, reps: 5 }]
    },
    {
      libId: "bench",
      rawName: "槓鈴臥推",
      equip: "啞鈴",
      unit: "kg",
      setRows: [{ weight: 90, reps: 5 }]
    }
  ];

  assert.deepEqual(detectSessionPRs(current, []), []);

  const priorLogs = [
    {
      date: "2026-12-20",
      items: [
        {
          libId: "bench",
          rawName: "槓鈴臥推",
          equip: "槓鈴",
          unit: "kg",
          setRows: [{ weight: 80, reps: 5 }]
        }
      ]
    }
  ];

  const prs = detectSessionPRs(current, priorLogs);
  assert.equal(prs.length, 1);
  assert.equal(prs[0].name, "槓鈴臥推");
  assert.equal(prs[0].beatWeight, true);
  assert.equal(prs[0].newMaxWeightRaw, 85);
});

test("routine title helpers and isDateInPeriod work as expected", () => {
  assert.equal(extractRoutineDesc("Push", "Push：胸肩三頭"), "胸肩三頭");
  assert.equal(buildRoutineFullTitle("Push", "胸肩三頭"), "Push：胸肩三頭");
  assert.equal(isDateInPeriod("2026-12-15", "custom", "2026-12-01", "2026-12-20"), true);
  assert.equal(isDateInPeriod("2026-12-25", "custom", "2026-12-01", "2026-12-20"), false);
  assert.equal(isDateInPeriod("2020-01-01", "all"), true);
});

test("isBodyweightLoadItem includes pull-up/dips and excludes core/timed exercises", () => {
  assert.equal(isBodyweightLoadItem({ libId: "pull_up", name: "引體向上", cat: "背", equip: "徒手" }), true);
  assert.equal(isBodyweightLoadItem({ libId: "dips", name: "雙槓撐體", cat: "胸", equip: "徒手" }), true);
  assert.equal(isBodyweightLoadItem({ libId: "plank", name: "平板支撐（秒）", cat: "核心", equip: "徒手" }), false);
  assert.equal(isBodyweightLoadItem({ libId: "hanging_leg_raise", name: "懸垂舉腿", cat: "核心", equip: "徒手" }), false);
  assert.equal(isBodyweightLoadItem({ libId: "custom_1", name: "棒式支撐", cat: "背", equip: "徒手" }), false);
  assert.equal(isBodyweightLoadItem({ libId: "bench", name: "槓鈴臥推", cat: "胸", equip: "槓鈴" }), false);
});

test("bodyweight load volume & PR calculation handles negative, zero, and positive adjustments", () => {
  const bodyLogs = [
    { date: "2026-12-20", weight: "80.0" },
    { date: "2026-12-30", weight: "82.0" }
  ];
  assert.equal(getBodyWeightKg(bodyLogs, "2026-12-25"), 80);
  assert.equal(getBodyWeightKg(bodyLogs, "2026-12-30"), 82);

  const pullUpItem = {
    libId: "pull_up",
    name: "引體向上",
    cat: "背",
    equip: "徒手",
    unit: "kg",
    setRows: [
      { weight: -15, reps: 10, done: true }, // 82 - 15 = 67 kg * 10 = 670
      { weight: 0, reps: 8, done: true },    // 82 + 0 = 82 kg * 8 = 656
      { weight: 10, reps: 5, done: true },   // 82 + 10 = 92 kg * 5 = 460
      { weight: 10, reps: 5, done: false }   // ignored
    ]
  };
  assert.equal(getEffectiveWeightKg(-15, "kg", pullUpItem, 82), 67);
  assert.equal(getEffectiveWeightKg(0, "kg", pullUpItem, 82), 82);
  assert.equal(getEffectiveWeightKg(10, "kg", pullUpItem, 82), 92);

  const liveVol = calcCompletedItemVolume(pullUpItem, 82);
  assert.equal(liveVol.kgVol, 670 + 656 + 460);
  assert.equal(liveVol.doneCount, 3);

  // Historical snapshot overrides bodyLogs lookup
  const loggedWithSnapshot = {
    ...pullUpItem,
    bodyWeightKg: 75,
    setRows: [{ weight: -10, reps: 10, done: true }]
  };
  assert.equal(calcLoggedItemVolume(loggedWithSnapshot, bodyLogs, "2026-12-30").kgVol, 650);

  const best = getLoggedItemBestMetrics({
    libId: "pull_up",
    name: "引體向上",
    cat: "背",
    equip: "徒手",
    unit: "kg",
    bodyWeightKg: 80,
    setRows: [{ weight: -10, reps: 8, done: true }]
  });
  assert.equal(best.maxWeightRaw, -10);
  assert.equal(best.maxWeightKg, 70);
  assert.equal(best.isBodyweightLoad, true);
});

test("computeWeeklySetsStats aggregates this week breakdown and weekly trend", () => {
  const logs = [
    {
      date: "2026-12-21",
      items: [
        { cat: "胸", sets: 4, setRows: [{}, {}, {}, {}] },
        { cat: "肩", sets: 3 }
      ]
    },
    {
      date: "2026-12-29",
      items: [
        { cat: "下肢", sets: 5, setRows: [{}, {}, {}, {}, {}] },
        { cat: "背", sets: 4, setRows: [{}, {}, {}, {}] }
      ]
    }
  ];
  const stats = computeWeeklySetsStats(logs, "all", "", "", "2026-12-31");
  assert.equal(stats.thisWeekStart, "2026-12-28");
  assert.equal(stats.thisWeekTotal, 9);
  assert.equal(stats.thisWeekByPart["下肢"], 5);
  assert.equal(stats.thisWeekByPart["背"], 4);
  assert.equal(stats.weeks.length, 2);
  assert.equal(stats.peakWeeklySets, 9);
  assert.equal(stats.avgWeeklySets, 8);
});

test("proportional date day-number helpers preserve exact calendar spacing", () => {
  const d24 = isoDateToDayNumber("2026-12-24");
  const d25 = isoDateToDayNumber("2026-12-25");
  const d30 = isoDateToDayNumber("2026-12-30");
  assert.equal(d25 - d24, 1);
  assert.equal(d30 - d25, 5);
  assert.equal(dayNumberToIsoDate(d30), "2026-12-30");
  assert.equal(computeProportionalDayStep(6), 1);
  assert.ok(computeProportionalDayStep(30) >= 5);
});
