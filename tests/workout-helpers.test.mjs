import test from "node:test";
import assert from "node:assert/strict";
import {
  ensureSetRows,
  findLatestLoggedExercise,
  getWeekStartISO,
  hasAnyActiveDraftProgress,
  hasDoneSetsInItems,
  patchDraftsFromExercise
} from "../src/features/workout/helpers.js";
import { alignUnlockedRowWeightsToTier } from "../src/ui/wheel.js";

test("ensureSetRows preserves decimal weight and comma-separated reps", () => {
  const item = { weight: 32.5, reps: "12,10,8", sets: 3 };
  const rows = ensureSetRows(item);
  assert.deepEqual(rows, [
    { weight: 32.5, reps: 12, done: false },
    { weight: 32.5, reps: 10, done: false },
    { weight: 32.5, reps: 8, done: false }
  ]);
});

test("findLatestLoggedExercise never leaks history across different equipment", () => {
  const state = {
    workoutLogs: [
      {
        date: "2026-12-25",
        items: [
          {
            libId: "row_db",
            rawName: "划船",
            equip: "啞鈴",
            weight: 28,
            unit: "kg",
            setRows: [{ weight: 28, reps: 12, done: true }]
          }
        ]
      }
    ]
  };

  const sameEquip = findLatestLoggedExercise(state, {
    libId: "row_db",
    name: "划船",
    equip: "啞鈴"
  });
  assert.ok(sameEquip);
  assert.equal(sameEquip.weight, 28);

  const differentEquip = findLatestLoggedExercise(state, {
    libId: "row_db",
    name: "划船",
    equip: "機台-A",
    customEquip: "A"
  });
  assert.equal(differentEquip, null);
});

test("draft progress and week start helpers handle edge cases", () => {
  assert.equal(getWeekStartISO("2026-12-27"), "2026-12-21"); // Sunday -> previous Monday
  assert.equal(getWeekStartISO("2026-12-28"), "2026-12-28"); // Monday -> same day

  assert.equal(hasDoneSetsInItems([{ setRows: [{ done: false }] }]), false);
  assert.equal(hasDoneSetsInItems([{ setRows: [{ done: true }] }]), true);

  assert.equal(hasAnyActiveDraftProgress({ items: [{ setRows: [{ done: false }] }] }), false);
  assert.equal(
    hasAnyActiveDraftProgress({
      items: [],
      session: { status: "paused", accumulatedSec: 30 }
    }),
    true
  );
});

test("patchDraftsFromExercise updates metadata without losing done checkmarks or weights", () => {
  const todayPlanItems = [
    {
      libId: "ohp",
      name: "槓鈴肩推",
      cat: "肩",
      equip: "槓鈴",
      customEquip: "",
      weightTier: "large",
      setRows: [
        { weight: 32.5, reps: 10, done: true },
        { weight: 32.5, reps: 8, done: false }
      ],
      note: "穩穩推"
    }
  ];
  const draftItemsByDay = {
    ppl_push: todayPlanItems,
    ppl_legs: [{ libId: "squat", name: "槓鈴深蹲", cat: "下肢", setRows: [{ weight: 80, reps: 8, done: true }] }]
  };

  const patchedCount = patchDraftsFromExercise(todayPlanItems, draftItemsByDay, "ohp", {
    name: "Overhead Press",
    cat: "肩",
    equip: "槓鈴",
    customEquip: "",
    weightTier: "medium"
  });

  assert.equal(patchedCount, 1);
  assert.equal(todayPlanItems[0].name, "Overhead Press");
  assert.equal(todayPlanItems[0].weightTier, "medium");
  assert.equal(todayPlanItems[0].setRows[0].done, true);
  assert.equal(todayPlanItems[0].setRows[0].weight, 32.5);
  assert.equal(todayPlanItems[0].note, "穩穩推");
  assert.equal(draftItemsByDay.ppl_legs[0].setRows[0].done, true);
});

test("alignUnlockedRowWeightsToTier snaps off-grid unlocked weights and preserves done rows", () => {
  const item = {
    libId: "ohp",
    name: "Overhead Press",
    equip: "槓鈴",
    unit: "kg",
    weightTier: "large", // ±2.5 kg
    weight: 32,
    setRows: [
      { weight: 32, reps: 10, done: false },
      { weight: 32, reps: 8, done: true } // already locked, must stay 32
    ]
  };
  alignUnlockedRowWeightsToTier(item, { large: { minKg: 0, maxKg: 180 } });
  assert.equal(item.setRows[0].weight, 32.5);
  assert.equal(item.weight, 32.5);
  assert.equal(item.setRows[1].weight, 32);

  const bwItem = {
    libId: "pull_up",
    name: "引體向上",
    cat: "背",
    equip: "徒手",
    unit: "kg",
    weightTier: "medium", // ±1 kg
    weight: -12.4,
    setRows: [{ weight: -12.4, reps: 8, done: false }]
  };
  alignUnlockedRowWeightsToTier(bwItem, { bodyweight: { minKg: -60, maxKg: 60 } });
  assert.equal(bwItem.setRows[0].weight, -12);
});
