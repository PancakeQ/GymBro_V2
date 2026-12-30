import test from "node:test";
import assert from "node:assert/strict";
import {
  ensureSetRows,
  findLatestLoggedExercise,
  getWeekStartISO,
  hasAnyActiveDraftProgress,
  hasDoneSetsInItems
} from "../src/features/workout/helpers.js";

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
