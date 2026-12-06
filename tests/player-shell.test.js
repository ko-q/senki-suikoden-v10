import test from "node:test";
import assert from "node:assert/strict";
import { PlayerShell } from "../src/presentation/player-shell.js";
import { formatStageInformation } from "../src/presentation/stage-information.js";
import { InteractionMode } from "../src/presentation/battle-screen.js";
import { createV9CharacterManager } from "../src/definitions/v9-characters.js";
import { createV9CompatibleTerrainCatalog } from "../src/definitions/v9-compatible-terrain.js";
import { V9_OPENING_STAGE_SOURCE } from "../src/definitions/v9-opening-stage-source.js";
import { createV9OpeningStageDefinition } from "../src/definitions/v9-opening-stages.js";
import { StageFactory } from "../src/factories/stage-factory.js";
import { FakeElement, installFakeDocument } from "../test-support/fake-battle-dom.js";

test("V9 information opens by tap, closes on text taps, preserves action buttons and rejects inactive battles", () => {
  const restore = installFakeDocument();
  const elements = Object.fromEntries(["stageSelectOverlay", "stageList", "stageSelectLoadButton", "closeSaveSlotsButton", "saveSlotOverlay",
    "closeBattleInfoButton", "battleInfoOverlay", "openSaveButton", "openLoadButton", "returnStageSelectButton", "battleInfoTitle",
    "battleInfoBody", "stageInfoActions", "persistenceTitle"].map((id) => [id, new FakeElement()]));
  const buttons = Object.fromEntries(["stageInfoButton", "battleStatusButton", "strategyGuideButton"].map((id) => [id, new FakeElement()]));
  elements.battleHost = new FakeElement({ selectorMap: new Map(Object.entries(buttons).map(([id, element]) => [`#${id}`, element])) });
  let raidComplete = false;
  const stage = { id: "first", phase: "PLAYER", turn: 1, armyManager: { enemyArmy: {} }, countDeployedUnits: () => 8,
    eventManager: { isCompleted: () => raidComplete }, battleLog: { getEntries: () => [{ text: "味方ターン 1" }] } };
  const controller = { isDisposed: false, flowState: "IDLE", isStableForSave: () => true, getBattleResult: () => null };
  const session = { stage, controller, screen: { mode: InteractionMode.UNIT_SELECT, refresh() {} } };
  let refreshes = 0;
  const shell = new PlayerShell({ elements, game: { refreshManualSlots() { refreshes++; } },
    stages: [{ id: "first", title: "第一章", description: "章説明", objectiveText: "勝利：護送隊殲滅<br>敗北：期限超過", raid: { turnLimit: 5, escapeObjective: "勝利：晁蓋が北端の旗へ到達<br>敗北：晁蓋が敗走" }, turnLimit: 15 }] });
  try {
    shell.attachSession(session);
    buttons.stageInfoButton.dispatch("pointerdown"); assert.equal(elements.battleInfoOverlay.hidden, true);
    buttons.stageInfoButton.dispatch("click"); assert.equal(elements.battleInfoOverlay.hidden, false);
    assert.equal(elements.battleHost.inert, true);
    assert.equal(elements.closeBattleInfoButton.focusCount, 1);
    assert.match(elements.battleInfoBody.textContent, /護送隊殲滅/);
    assert.match(elements.battleInfoBody.textContent, /味方ターン 1 \/ 15　部隊選択　敵 8/);
    assert.match(elements.battleInfoBody.textContent, /護送部隊殲滅まで残り5ターン/);
    assert.equal(buttons.stageInfoButton.attributes.get("aria-expanded"), "true");
    elements.battleInfoOverlay.dispatch("click", { target: { closest: () => elements.openSaveButton } });
    assert.equal(elements.battleInfoOverlay.hidden, false);
    elements.battleInfoOverlay.dispatch("click", { target: elements.battleInfoBody });
    assert.equal(elements.battleInfoOverlay.hidden, true);
    assert.equal(elements.battleHost.inert, false);
    assert.equal(buttons.stageInfoButton.attributes.get("aria-expanded"), "false");
    buttons.stageInfoButton.dispatch("click"); elements.openSaveButton.dispatch("click");
    assert.equal(elements.battleInfoOverlay.hidden, true); assert.equal(elements.saveSlotOverlay.hidden, false); assert.equal(refreshes, 1);
    assert.equal(elements.battleHost.inert, true);
    assert.equal(elements.stageSelectOverlay.inert, true);
    elements.saveSlotOverlay.dispatch("keydown", { key: "Escape" });
    assert.equal(elements.saveSlotOverlay.hidden, true);
    assert.equal(elements.battleHost.inert, false);
    shell.attachSession(session); stage.phase = "ENEMY";
    buttons.battleStatusButton.dispatch("click"); assert.equal(elements.battleInfoOverlay.hidden, true);
    stage.phase = "PLAYER"; controller.flowState = "TURN_TRANSITION";
    buttons.battleStatusButton.dispatch("click"); assert.equal(elements.battleInfoOverlay.hidden, true);
    controller.flowState = "IDLE"; buttons.battleStatusButton.dispatch("click");
    assert.equal(elements.battleInfoBody.textContent, "味方ターン 1");
    elements.battleInfoOverlay.dispatch("keydown", { key: "Escape" });
    assert.equal(elements.battleInfoOverlay.hidden, true);
    assert.equal(buttons.battleStatusButton.attributes.get("aria-expanded"), "false");
    raidComplete = true; shell.attachSession(session); buttons.stageInfoButton.dispatch("click");
    assert.match(elements.battleInfoBody.textContent, /晁蓋が北端の旗へ到達/);
    assert.doesNotMatch(elements.battleInfoBody.textContent, /期限超過/);
    assert.doesNotMatch(elements.battleInfoBody.textContent, /護送部隊殲滅まで残り/);
    raidComplete = false; stage.turn = 5; shell.attachSession(session); buttons.stageInfoButton.dispatch("click");
    assert.match(elements.battleInfoBody.textContent, /期限超過/);
    assert.match(elements.battleInfoBody.textContent, /護送部隊殲滅まで残り1ターン/);
    shell.dispose(); assert.equal(elements.battleInfoOverlay.hidden, true);
    assert.equal(buttons.battleStatusButton.listeners.size, 0);
    assert.equal(elements.battleHost.inert, false);
    assert.equal(elements.stageSelectOverlay.inert, false);
  } finally { shell.dispose(); restore(); }
});

test("chapter information follows the live turn, command, casualties and undeployed reserves", () => {
  const characterManager = createV9CharacterManager();
  const [road, forest, convoy] = V9_OPENING_STAGE_SOURCE;
  const factory = new StageFactory({ characterManager, terrainCatalog: createV9CompatibleTerrainCatalog(),
    definitions: [road, forest, convoy].map(source => createV9OpeningStageDefinition(source.id, characterManager)) });
  const opening = factory.create(road.id);
  assert.match(formatStageInformation(opening, road, InteractionMode.MOVE_PREVIEW),
    /味方ターン 1 \/ 15　仮移動中　敵 8[\s\S]*史進が北の旗へ到達/);

  const stage = factory.create(forest.id);
  assert.match(formatStageInformation(stage, forest, InteractionMode.UNIT_SELECTED), /味方ターン 1 \/ 15　移動先選択　敵 7/);
  const enemy = stage.getUnit("dong_chao");
  enemy.applyDamage(enemy.troops);
  stage.map.removeUnit(enemy);
  stage.setTurnAndPhase(4, "PLAYER");
  assert.match(formatStageInformation(stage, forest, InteractionMode.TACTIC_FACING_SELECT),
    /味方ターン 4 \/ 15　計略後の向き選択　敵 6[\s\S]*林冲が敗走/);

  const raid = factory.create(convoy.id);
  const reinforcements = convoy.units.filter(unit => unit.reserve && unit.army === "ENEMY");
  assert.ok(reinforcements.length > 0);
  const onMap = convoy.units.filter(unit => !unit.reserve && unit.army === "ENEMY").length;
  assert.match(formatStageInformation(raid, convoy, InteractionMode.UNIT_SELECT),
    new RegExp(`部隊選択　敵 ${onMap}\\n`));
});
