import test from "node:test";
import assert from "node:assert/strict";
import {
  STORAGE_KEYS,
  getMergedExercises,
  parseAndValidateBackup,
  sanitizeWeightRanges
} from "../src/core/storage.js";

test("STORAGE_KEYS preserves exact gymbro_v2_app_* contract", () => {
  assert.deepEqual(STORAGE_KEYS, {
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
  });
});

test("sanitizeWeightRanges clamps invalid, negative, and inverted ranges", () => {
  const out = sanitizeWeightRanges({
    small: { minKg: -5, maxKg: 10 },
    medium: { minKg: 40, maxKg: 20 },
    large: { minKg: 999, maxKg: 999 },
    bodyweight: { minKg: -25, maxKg: 40 }
  });
  assert.equal(out.small.minKg, 0);
  assert.equal(out.small.maxKg, 10);
  assert.equal(out.medium.minKg, 40);
  assert.equal(out.medium.maxKg, 80);
  assert.equal(out.large.minKg, 490);
  assert.equal(out.large.maxKg, 500);
  assert.equal(out.bodyweight.minKg, -25);
  assert.equal(out.bodyweight.maxKg, 40);

  const clampedBw = sanitizeWeightRanges({ bodyweight: { minKg: -999, maxKg: -200 } });
  assert.equal(clampedBw.bodyweight.minKg, -150);
  assert.equal(clampedBw.bodyweight.maxKg, 60);
});

test("parseAndValidateBackup accepts v2 backup, legacy combosConfig, and rejects empty", () => {
  const v2 = parseAndValidateBackup(
    JSON.stringify({
      app: "GymBro",
      version: "2.0",
      exportedAt: "2026-12-29T00:00:00.000Z",
      data: { workoutLogs: [{ id: "1", date: "2026-12-29", items: [] }] }
    })
  );
  assert.equal(v2.version, "2.0");
  assert.equal(v2.data.workoutLogs.length, 1);

  const legacy = parseAndValidateBackup(
    JSON.stringify({ combosConfig: [{ key: "push", short: "Push", ids: [] }] })
  );
  assert.equal(legacy.version, "1.0");
  assert.equal(legacy.data.routines.length, 1);

  assert.throws(() => parseAndValidateBackup("{}"), /INVALID_STRUCTURE/);
  assert.throws(() => parseAndValidateBackup("not-json"), SyntaxError);
});

test("getMergedExercises prepends custom exercises, applies overrides, and hides deleted base items", () => {
  const merged = getMergedExercises({
    customExercises: [{ id: "custom_1", name: "自訂飛鳥", cat: "胸" }],
    exerciseOverrides: { bench: { name: "平板槓鈴臥推 (Gym)" } },
    hiddenExercises: ["dips"]
  });

  assert.equal(merged[0].id, "custom_1");
  assert.equal(merged[0].isBase, false);

  const bench = merged.find((e) => e.id === "bench");
  assert.ok(bench);
  assert.equal(bench.name, "平板槓鈴臥推 (Gym)");
  assert.equal(bench.isBase, true);

  assert.equal(merged.some((e) => e.id === "dips"), false);
});
