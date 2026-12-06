import test from "node:test";
import assert from "node:assert/strict";

import { createBattleSaveData } from "../src/core/battle-save-data.js";
import { BattleRandom } from "../src/domain/battle-random.js";
import { BattleController, BattleFlowState } from "../src/orchestration/battle-controller.js";
import { SaveCodec, SaveKind } from "../src/persistence/save-codec.js";
import { SaveMigrator } from "../src/persistence/save-migrator.js";
import { SaveRepository } from "../src/persistence/save-repository.js";
import { AIService } from "../src/services/ai-service.js";
import { CombatService } from "../src/services/combat-service.js";
import { MovementService } from "../src/services/movement-service.js";
import { SaveService } from "../src/services/save-service.js";
import { StatusService } from "../src/services/status-service.js";
import { TacticService } from "../src/services/tactic-service.js";
import { MemoryStorage } from "../test-support/memory-storage.js";
import { createSaveStageFactory } from "../test-support/save-fixtures.js";

function createController(stage, battleRandom) {
  const services = {
    movementService: new MovementService(),
    combatService: new CombatService(),
    tacticService: new TacticService(),
    statusService: new StatusService(),
    battleRandom
  };
  const presentations = [], checkpoints = [];
  const controller = new BattleController({
    stage, ...services, aiService: new AIService(services),
    presentationPort: { async present(request) { presentations.push(request); } },
    checkpointPort: {
      requestRecoverySave(snapshot) { checkpoints.push(snapshot); },
      requestRecoveryClear() {}
    }
  });
  return { controller, presentations, checkpoints };
}

const cases = [
  { name: "player selection", kind: "UNIT_SELECT", change() {} },
  { name: "all units finished", kind: "UNIT_SELECT", change(stage) {
    stage.getUnit("save_player").setReadyForPhase(false);
  } },
  { name: "player tactic facing", kind: "TACTIC_FACING_SELECT", change(stage) {
    stage.getUnit("save_player").restoreActionState("TACTIC_COMMITTED");
  } },
  { name: "remaining enemy", kind: "ENEMY_CONTINUE", change(stage) {
    stage.setTurnAndPhase(4, "ENEMY");
    stage.getUnit("save_player").setReadyForPhase(false);
    stage.getUnit("save_enemy").setReadyForPhase(true);
  } },
  { name: "enemy READY in player phase", error: "READY_UNIT_INVALID", change(stage) {
    stage.getUnit("save_enemy").setReadyForPhase(true);
  } },
  { name: "player READY in enemy phase", error: "READY_UNIT_INVALID", change(stage) {
    stage.setTurnAndPhase(4, "ENEMY");
  } },
  { name: "reserve READY", error: "INACTIVE_UNIT_NOT_FINISHED", change(stage) {
    stage.getUnit("save_reserve").setReadyForPhase(true);
  } },
  { name: "defeated READY", error: "INACTIVE_UNIT_NOT_FINISHED", change(stage) {
    stage.getUnit("save_defeated").setReadyForPhase(true);
  } },
  { name: "movement in progress", error: "MOVED_UNIT_FORBIDDEN", change(stage) {
    stage.getUnit("save_player").restoreActionState("MOVED");
  } },
  { name: "two unfinished tactic facings", error: "TACTIC_COMMITTED_MULTIPLE", change(stage) {
    stage.armyManager.transferUnit(stage.getUnit("save_enemy"), stage.armyManager.playerArmy);
    stage.getUnit("save_player").restoreActionState("TACTIC_COMMITTED");
    stage.getUnit("save_enemy").restoreActionState("TACTIC_COMMITTED");
  } },
  { name: "enemy tactic in player phase", error: "TACTIC_COMMITTED_INVALID", change(stage) {
    stage.getUnit("save_enemy").restoreActionState("TACTIC_COMMITTED");
  } },
  { name: "unfinished tactic in enemy phase", error: "ENEMY_TACTIC_COMMITTED", change(stage) {
    stage.setTurnAndPhase(4, "ENEMY");
    stage.getUnit("save_player").setReadyForPhase(false);
    stage.getUnit("save_enemy").restoreActionState("TACTIC_COMMITTED");
  } },
  { name: "living army unit missing from map", error: "UNIT_LIFECYCLE_INVALID", runtimeError: "STAGE_LIVING_UNIT_STATE_INVALID", change(stage) {
    stage.map.removeUnit(stage.getUnit("save_enemy"));
  } },
  { name: "placed unit without army", error: "UNIT_LIFECYCLE_INVALID", runtimeError: "STAGE_LIVING_UNIT_STATE_INVALID", change(stage) {
    stage.armyManager.removeUnit(stage.getUnit("save_enemy"));
  } },
  { name: "defeated unit still on map", error: "UNIT_LIFECYCLE_INVALID", runtimeError: "STAGE_DEFEATED_UNIT_STATE_INVALID", change(stage) {
    stage.getUnit("save_enemy").restoreTroops(0);
  } }
];

for (const scenario of cases) {
  test(`checkpoint/save/load agree: ${scenario.name}`, async () => {
    const stageFactory = createSaveStageFactory();
    const stage = stageFactory.create("save_stage");
    const random = new BattleRandom(12345);
    const runtime = createController(stage, random);
    const completion = runtime.controller.startNewBattle();
    try {
      for (let attempt = 0; runtime.controller.flowState !== BattleFlowState.IDLE; attempt++) {
        assert.ok(attempt < 100, "battle must become idle");
        await new Promise(resolve => setImmediate(resolve));
      }
      const defeated = stage.getUnit("save_defeated");
      defeated.restoreTroops(0);
      stage.map.removeUnit(defeated);
      defeated.setReadyForPhase(false);
      const storage = new MemoryStorage();
      const repository = new SaveRepository({ storage });
      const service = new SaveService({ repository, codec: new SaveCodec(), migrator: new SaveMigrator(), stageFactory });
      const baseline = runtime.controller.createSaveSnapshot();
      assert.equal(service.saveBattle({ slotId: "manual_01", saveKind: SaveKind.MANUAL, battle: baseline }).ok, true);
      const stored = [...storage.values];

      scenario.change(stage);
      const before = createBattleSaveData(stage, random);
      const checkpointCount = runtime.checkpoints.length;
      if (scenario.error) {
        assert.equal(runtime.controller.isStableForSave(), false);
        assert.throws(() => runtime.controller.createSaveSnapshot(), { code: "BATTLE_SAVE_STATE_UNSTABLE" });
        assert.throws(() => service.saveBattle({ slotId: "manual_01", saveKind: SaveKind.MANUAL, battle: before }),
          { code: `SAVE_DATA_${scenario.error}` });
        assert.deepEqual([...storage.values], stored, "invalid snapshot must not replace primary or backup");
        const prepared = service.prepareLoad({ slotId: "manual_01", saveKind: SaveKind.MANUAL });
        assert.deepEqual(createBattleSaveData(prepared.stage, random), baseline);
      } else {
        assert.equal(runtime.controller.isStableForSave(), true);
        const saved = service.saveBattle({ slotId: "manual_01", saveKind: SaveKind.MANUAL,
          battle: runtime.controller.createSaveSnapshot() });
        assert.equal(saved.ok, true);
        const prepared = service.prepareLoad({ slotId: "manual_01", saveKind: SaveKind.MANUAL });
        assert.equal(prepared.resumeContext.kind, scenario.kind);
        assert.equal(prepared.resumeContext.committedUnitId, scenario.kind === "TACTIC_FACING_SELECT" ? "save_player" : null);
        assert.deepEqual(prepared.randomState, random.exportState());
        assert.deepEqual(createBattleSaveData(prepared.stage, random), before);
      }
      assert.deepEqual(createBattleSaveData(stage, random), before, "inspection and save preparation must not mutate battle or RNG");
      assert.equal(runtime.checkpoints.length, checkpointCount);

      if (scenario.error) {
        const resumed = createController(stage, random);
        try {
          await assert.rejects(resumed.controller.resumeLoadedBattle(), {
            code: scenario.runtimeError ?? `BATTLE_RESUME_${scenario.error}`
          });
          assert.equal(resumed.controller.flowState, BattleFlowState.FAULTED);
          assert.deepEqual(resumed.checkpoints, []);
          assert.deepEqual(resumed.presentations, []);
          assert.deepEqual(createBattleSaveData(stage, random), before);
        } finally {
          resumed.controller.dispose();
        }
      }
    } finally {
      runtime.controller.dispose();
      await completion.catch(() => {});
    }
  });
}
