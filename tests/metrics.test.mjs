import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRoutineFullTitle,
  calcCompletedItemVolume,
  calcEpley1RM,
  calcLoggedItemVolume,
  detectSessionPRs,
  extractRoutineDesc,
  isDateInPeriod
} from "../src/core/metrics.js";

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
