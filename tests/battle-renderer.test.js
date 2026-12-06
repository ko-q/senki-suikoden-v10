import test from "node:test";
import assert from "node:assert/strict";

import { ActionType } from "../src/core/action-request.js";
import {
  createSemanticPresentationRequest,
  PresentationRequestType
} from "../src/core/presentation-request.js";
import { Position } from "../src/domain/position.js";
import { UnitAbility, UnitUse } from "../src/domain/unit-ability.js";
import { BattleEffectManager } from "../src/presentation/battle-effect-manager.js";
import { BattleRenderer } from "../src/presentation/battle-renderer.js";
import { createStageDigest } from "../test-support/fixtures.js";
import {
  createFakeBattleElements,
  installFakeDocument
} from "../test-support/fake-battle-dom.js";
import {
  Affiliation,
  createServiceStage
} from "../test-support/service-fixtures.js";

function bindNoopHandlers(renderer) {
  renderer.bindHandlers({
    onAction() {},
    onCell() {},
    onClear() {},
    onEndTurn() {},
    onFacing() {},
    onNextDialogue() {},
    onPath() {},
    onTacticMenu() {},
    onWait() {}
  });
}

test("keyboard board navigation survives redraws without selecting cells or taking focus from a dialog", () => {
  const restore = installFakeDocument();
  const elements = createFakeBattleElements();
  const board = elements.board;
  const doc = globalThis.document;
  doc.body = {};
  doc.activeElement = doc.body;
  board.ownerDocument = doc;
  // Model the two browser focus events absent from the test DOM.
  const create = doc.createElement;
  doc.createElement = (...args) => {
    const node = create(...args);
    node.matches = selector => selector === ":focus-visible";
    node.focus = () => {
      doc.activeElement = node;
      if (node.parentNode === board) board.dispatch("focusin", { target: node });
    };
    return node;
  };
  const replace = board.replaceChildren.bind(board);
  board.replaceChildren = (...items) => {
    if (doc.activeElement.parentNode === board) doc.activeElement = doc.body;
    replace(...items);
  };
  const stage = createServiceStage({
    map: [["plain", "plain"], ["plain", "plain"]],
    units: [{ id: "ally", army: "PLAYER", position: { x: 1, y: 1 } }]
  });
  const renderer = new BattleRenderer(elements);
  const view = { mode: "UNIT_SELECT", selectedUnit: null, inputLocked: false,
    candidatePaths: [], selectedPathIndex: 0, availableActions: [], selectableTargets: [], reachableByKey: new Map() };
  const stops = () => board.children.filter(cell => cell.tabIndex === 0);
  try {
    bindNoopHandlers(renderer);
    renderer.render(stage, view);
    assert.deepEqual(stops(), [board.children[3]]);
    const startButton = elements.missionStartButton;
    startButton.focus = () => { doc.activeElement = startButton; };
    const briefing = { victory: "勝利", defeat: "敗北" };
    for (const keyboard of [false, true]) {
      renderer.showMission(briefing);
      if (keyboard) startButton.dispatch("keydown", { key: "Enter" });
      else startButton.dispatch("click");
      renderer.hideMission();
      doc.activeElement = doc.body;
      renderer.render(stage, view);
      assert.equal(doc.activeElement, keyboard ? board.children[3] : doc.body);
    }
    doc.activeElement = doc.body;
    renderer.render(stage, view);
    assert.equal(doc.activeElement, doc.body, "the opening focus request is used only once");
    const before = createStageDigest(stage);
    board.children[3].focus();
    board.dispatch("keydown", { key: "ArrowLeft", target: doc.activeElement });
    assert.equal(doc.activeElement, board.children[2]);
    board.dispatch("keydown", { key: "ArrowLeft", target: doc.activeElement });
    assert.equal(doc.activeElement, board.children[2], "left edge must not wrap to previous row");
    renderer.render(stage, view);
    assert.equal(doc.activeElement, board.children[2]);
    assert.deepEqual(stops(), [board.children[2]]);
    board.dispatch("keydown", { key: "ArrowUp", target: doc.activeElement });
    assert.equal(doc.activeElement, board.children[0]);
    renderer.render(stage, { ...view, mode: "LOCKED", inputLocked: true });
    assert.deepEqual(stops(), []);
    assert.equal(doc.activeElement, doc.body);
    renderer.render(stage, view);
    assert.equal(doc.activeElement, board.children[0]);
    renderer.render(stage, { ...view, mode: "LOCKED", inputLocked: true });
    elements.dialogueNextButton.focus = () => { doc.activeElement = elements.dialogueNextButton; };
    renderer.renderDialogue({ narratorLabel: "語り", text: "撹乱成功" });
    renderer.render(stage, { ...view, mode: "LOCKED", inputLocked: true });
    assert.equal(doc.activeElement, elements.dialogueNextButton);
    renderer.hideDialogue();
    renderer.render(stage, view);
    assert.equal(doc.activeElement, board.children[0], "resume even if the hidden Continue button still holds focus");
    board.dispatch("keydown", { key: "ArrowRight", target: doc.activeElement });
    assert.equal(doc.activeElement, board.children[1]);
    renderer.render(stage, { ...view, mode: "LOCKED", inputLocked: true });
    doc.activeElement = elements.stageInfoButton;
    renderer.render(stage, view);
    assert.equal(doc.activeElement, elements.stageInfoButton, "a toolbar button keeps user-initiated focus");
    renderer.render(stage, { ...view, mode: "LOCKED", inputLocked: true });
    renderer.renderDialogue({ narratorLabel: "語り", text: "戦況" });
    renderer.render(stage, { ...view, mode: "LOCKED", inputLocked: true });
    renderer.hideDialogue();
    doc.activeElement = doc.body;
    renderer.render(stage, view);
    assert.equal(doc.activeElement, doc.body, "a dialogue entered from outside the board cannot claim focus for the board");
    assert.equal(createStageDigest(stage), before);
  } finally {
    renderer.unbindHandlers();
    restore();
  }
});

test("presentation focus follows offscreen enemies while commands stay locked and stops following after it clears", () => {
  const restore = installFakeDocument();
  const stage = createServiceStage({ map: Array.from({ length: 10 }, () => ["plain"]),
    units: [{ id: "enemy", position: { x: 0, y: 8 } }] });
  stage.setTurnAndPhase(1, "ENEMY");
  const elements = createFakeBattleElements();
  const scroll = elements.boardScroll;
  Object.assign(scroll, { scrollTop: 0, scrollLeft: 0, clientHeight: 144, clientWidth: 144,
    scrollHeight: 480, scrollWidth: 144, getBoundingClientRect: () => ({ top: 0, bottom: 144, left: 0, right: 144 }) });
  for (const element of [elements.battleToolbar, elements.commandDock]) element.getClientRects = () => [];
  elements.board.querySelector = (selector) => {
    const y = Number(selector.match(/data-y="(\d+)"/)?.[1]);
    return elements.board.children[y] ? { getBoundingClientRect: () => ({
      top: y * 48 - scroll.scrollTop, bottom: (y + 1) * 48 - scroll.scrollTop, left: 48, right: 96
    }) } : null;
  };
  const renderer = new BattleRenderer(elements);
  const view = { mode: "LOCKED", selectedUnit: null, selectionPosition: null, previewDestination: null,
    reachableByKey: new Map(), candidatePaths: [], selectedPathIndex: 0, availableActions: [], selectableTargets: [],
    inputLocked: true, showPrimaryCommands: false, showTacticPanel: false, showFacingPanel: false };
  try {
    bindNoopHandlers(renderer);
    const before = createStageDigest(stage);
    renderer.render(stage, { ...view, presentationPosition: new Position(0, 8) });
    assert.equal(scroll.scrollTop, 300);
    assert.equal(elements.commandDock.hidden, true);
    assert.equal(elements.battleToolbar.hidden, true);
    scroll.scrollTop = 320;
    renderer.render(stage, { ...view, presentationPosition: new Position(0, 8) });
    assert.equal(scroll.scrollTop, 320, "an ordinary refresh does not undo manual scrolling");
    renderer.render(stage, { ...view, presentationPosition: new Position(0, 1) });
    assert.equal(scroll.scrollTop, 36);
    renderer.render(stage, { ...view, selectionPosition: new Position(0, 9) });
    assert.equal(scroll.scrollTop, 36, "locked command selections cannot move the viewport");
    assert.equal(createStageDigest(stage), before);
  } finally { renderer.unbindHandlers(); restore(); }
});

test("waiting-unit labels follow event state without hiding independent confusion and illusion", () => {
  const restore = installFakeDocument();
  const stage = createServiceStage({ map: [["plain", "plain", "plain"]],
    units: ["infiltrator", "defector", "cart"].map((id, x) => ({ id, army: "ENEMY", position: { x, y: 0 }, actionState: "FINISHED",
      character: { martial: 100 - x, command: 75 + x, intelligence: x } })),
    events: [{ id: "arrival", type: "MISSION_TRANSITION", trigger: "AFTER_OPERATION" }],
    unitControlRules: [
      { unitId: "infiltrator", inactiveUntilEventId: "arrival", actionLabel: "潜入待機" },
      { unitId: "defector", inactiveUntilEventId: "arrival", actionLabel: "陣中待機" },
      { unitId: "cart", alwaysInactive: true }
    ] });
  const elements = createFakeBattleElements(), renderer = new BattleRenderer(elements);
  const view = { mode: "UNIT_SELECT", previewDestination: null, reachableByKey: new Map(), candidatePaths: [], selectedPathIndex: 0,
    availableActions: [], selectableTargets: [], inputLocked: false, showPrimaryCommands: false, showTacticPanel: false, showFacingPanel: false };
  try {
    bindNoopHandlers(renderer);
    const unit = stage.getUnit("infiltrator"); unit.setStatus("CONFUSED", 2); unit.setStatus("ILLUSION", 1);
    const before = createStageDigest(stage);
    renderer.render(stage, { ...view, selectedUnit: unit });
    assert.equal(elements.selectedUnitName.textContent, `部隊情報：${unit.character.name}`);
    const shownStats = () => [elements.selectedUnitMartial, elements.selectedUnitCommand, elements.selectedUnitIntelligence]
      .map(element => element.textContent);
    assert.deepEqual(shownStats(), ["100", "75", "0"]);
    assert.match(elements.selectedUnitInfo.attributes.get("aria-label"), /infiltrator。武力 100、統率 75、知略 0。兵力[\s\S]*撹乱2・幻術1・潜入待機。クリック・長押し・Enter/);
    assert.match(elements.selectedUnitText.textContent, /撹乱2/); assert.match(elements.selectedUnitText.textContent, /幻術1/);
    assert.match(elements.selectedUnitText.textContent, /潜入待機/);
    renderer.render(stage, { ...view, selectedUnit: stage.getUnit("defector") });
    assert.deepEqual(shownStats(), ["99", "76", "1"]);
    assert.match(elements.selectedUnitText.textContent, /陣中待機/);
    assert.equal(createStageDigest(stage), before);
    stage.eventManager.resolveChain({ stage, trigger: "AFTER_OPERATION" });
    renderer.render(stage, { ...view, selectedUnit: unit });
    assert.doesNotMatch(elements.selectedUnitText.textContent, /潜入待機/);
    assert.match(elements.selectedUnitText.textContent, /撹乱2/); assert.match(elements.selectedUnitText.textContent, /幻術1/);
    stage.eventManager.restoreCompletedEventIds([]);
    renderer.render(stage, { ...view, selectedUnit: stage.getUnit("defector") });
    assert.match(elements.selectedUnitText.textContent, /陣中待機/);
    stage.setTurnAndPhase(1, "ENEMY");
    renderer.render(stage, { ...view, selectedUnit: stage.getUnit("cart") });
    assert.match(elements.selectedUnitText.textContent, /状態 通常/);
    renderer.render(stage, { ...view, selectedUnit: null });
    assert.equal(elements.selectedUnitInfo.hidden, true);
    assert.deepEqual(shownStats(), ["", "", ""]);
    assert.deepEqual(stage.battleLog.getEntries(), []);
  } finally { renderer.unbindHandlers(); restore(); }
});

test("V9 escape flags remain landmarks while mission activation follows restored event state", () => {
  const restore = installFakeDocument();
  const stage = createServiceStage({ map: [["plain", "plain"]], units: [{ id: "actor", army: "PLAYER", position: { x: 0, y: 0 } }],
    events: [{ id: "clear_convoy", type: "MISSION_TRANSITION", trigger: "AFTER_OPERATION" }],
    objectives: [{ id: "escape", type: "REACH", outcome: "VICTORY", unitIds: ["actor"], destination: { x: 1, y: 0 }, radius: 0, activeAfterEventId: "clear_convoy" }] });
  const elements = createFakeBattleElements(), renderer = new BattleRenderer(elements);
  const view = { mode: "IDLE", selectedUnit: null, previewDestination: null, reachableByKey: new Map(), candidatePaths: [], selectedPathIndex: 0,
    availableActions: [], selectableTargets: [], inputLocked: false, showPrimaryCommands: false, showTacticPanel: false, showFacingPanel: false };
  const hasFlag = () => elements.board.children[1].children.some((child) => child.className === "escape-flag");
  try {
    bindNoopHandlers(renderer); renderer.render(stage, view); assert.equal(hasFlag(), true);
    assert.equal(elements.board.children[1].classList.has("escape-zone"), false);
    stage.eventManager.resolveChain({ stage, trigger: "AFTER_OPERATION" });
    renderer.render(stage, view); assert.equal(hasFlag(), true);
    assert.equal(elements.board.children[1].classList.has("escape-zone"), true);
    stage.eventManager.restoreCompletedEventIds([]); renderer.render(stage, view); assert.equal(hasFlag(), true);
    assert.equal(elements.board.children[1].classList.has("escape-zone"), false);
    stage.eventManager.restoreCompletedEventIds(["clear_convoy"]); renderer.render(stage, view);
    assert.equal(elements.board.children[1].classList.has("escape-zone"), true);
  } finally { renderer.unbindHandlers(); restore(); }
});

test("BattleRenderer draws Stage and Preview without changing Domain", () => {
  const restoreDocument = installFakeDocument();
  try {
    const stage = createServiceStage({
      id: "renderer_preview",
      map: [["plain", "plain", "plain"]],
      units: [
        { id: "actor", army: Affiliation.PLAYER, position: { x: 0, y: 0 } },
        { id: "target", army: Affiliation.ENEMY, position: { x: 2, y: 0 } }
      ]
    });
    const elements = createFakeBattleElements();
    const renderer = new BattleRenderer(elements);
    const actor = stage.getUnit("actor");
    const target = stage.getUnit("target");
    const digestBefore = createStageDigest(stage);
    bindNoopHandlers(renderer);

    renderer.render(stage, {
      mode: "MOVE_PREVIEW",
      domainLabel: "Stable",
      instruction: "Select a target.",
      selectedUnit: actor,
      reachableByKey: new Map([["1,0", 1]]),
      previewDestination: new Position(1, 0),
      candidatePaths: [[new Position(1, 0)]],
      selectedPathIndex: 0,
      availableActions: [ActionType.NORMAL_ATTACK],
      selectedActionType: null,
      selectableTargets: [target],
      previewCost: 1,
      inputLocked: false,
      canWait: true,
      canEndTurn: true,
      showPrimaryCommands: true,
      showTacticPanel: false,
      showFacingPanel: false
    });

    assert.equal(elements.board.children.length, 3);
    assert.equal(elements.board.children[1].classList.has("is-destination"), true);
    assert.equal(elements.board.children[2].classList.has("is-target"), true);
    assert.equal(elements.selectedUnitName.textContent.includes("actor"), true);
    assert.equal(elements.waitButton.disabled, false);
    assert.equal(elements.endTurnButton.disabled, false);
    assert.equal(createStageDigest(stage), digestBefore);
  } finally {
    restoreDocument();
  }
});

test("BattleRenderer uses the speaker portrait key and clears it on hide and unbind", () => {
  const restore = installFakeDocument();
  try {
    const elements = createFakeBattleElements();
    const renderer = new BattleRenderer(elements);
    bindNoopHandlers(renderer);
    const speech = { speaker: Object.freeze({ name: "宋江", portraitKey: "song_jiang" }), text: "台詞", actionLabel: "味方救援" };
    renderer.renderDialogue(speech);
    assert.equal(elements.dialoguePortrait.hidden, false);
    assert.equal(elements.dialoguePortrait.children[0].alt, "宋江");
    assert.equal(elements.dialogueAction.textContent, "味方救援");
    assert.equal(elements.dialogueAction.hidden, false);
    renderer.hideDialogue();
    assert.equal(elements.dialoguePortrait.hidden, true);
    assert.equal(elements.dialogueAction.hidden, true);
    assert.equal(elements.dialogueAction.textContent, "");
    renderer.renderDialogue({ ...speech, actionLabel: undefined });
    assert.equal(elements.dialogueAction.hidden, true);
    const image = elements.dialoguePortrait.children[0];
    renderer.unbindHandlers();
    assert.equal(image.listeners.size, 0);
    assert.equal(elements.dialoguePortrait.children.length, 0);
  } finally { restore(); }
});

test("BattleEffectManager renders semantic results and aborts its own wait", async () => {
  const restoreDocument = installFakeDocument();
  try {
    const elements = createFakeBattleElements();
    const renderer = new BattleRenderer(elements);
    bindNoopHandlers(renderer);
    const manager = new BattleEffectManager({
      renderer,
      durations: { [PresentationRequestType.MOVE]: 1000 }
    });
    const abortController = new AbortController();
    const request = createSemanticPresentationRequest(
      PresentationRequestType.MOVE,
      { unitId: "unit_a", from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }
    );

    const pending = manager.present(request, abortController.signal);
    assert.equal(elements.eventText.textContent, "unit_a moved.");
    abortController.abort();

    await assert.rejects(pending, { name: "AbortError" });
  } finally {
    restoreDocument();
  }
});

test("BattleEffectManager completes and disposes its Battle-owned audio session", async () => {
  const restoreDocument = installFakeDocument();
  try {
    const elements = createFakeBattleElements();
    const renderer = new BattleRenderer(elements);
    bindNoopHandlers(renderer);
    const recording = {
      completed: 0,
      disposed: 0,
      requests: [],
      present(request) {
        this.requests.push(request);
        return {
          complete: () => {
            this.completed += 1;
          }
        };
      },
      dispose() {
        this.disposed += 1;
      }
    };
    const visualRecording = {
      disposed: 0,
      requests: [],
      async present(request, abortSignal, durationOverride) {
        this.requests.push({ request, abortSignal, durationOverride });
        return true;
      },
      dispose() {
        this.disposed += 1;
      }
    };
    const manager = new BattleEffectManager({
      renderer,
      audioSession: recording,
      visualSession: visualRecording,
      durations: { [PresentationRequestType.MOVE]: 0 }
    });
    const request = createSemanticPresentationRequest(
      PresentationRequestType.MOVE,
      { unitId: "unit_a", from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }
    );

    await manager.present(request, new AbortController().signal);
    manager.dispose();
    manager.dispose();
    assert.deepEqual(recording.requests, [request]);
    assert.equal(recording.completed, 1);
    assert.equal(recording.disposed, 1);
    assert.equal(visualRecording.requests.length, 1);
    assert.equal(visualRecording.requests[0].request, request);
    assert.equal(visualRecording.requests[0].durationOverride, 0);
    assert.equal(visualRecording.disposed, 1);
  } finally {
    restoreDocument();
  }
});

test("BattleRenderer exposes projectile, charge and tactic controls from ViewState", () => {
  const restoreDocument = installFakeDocument();
  try {
    const stage = createServiceStage({
      id: "renderer_commands",
      map: [["plain", "plain", "plain"]],
      units: [
        {
          id: "actor",
          army: Affiliation.PLAYER,
          position: { x: 0, y: 0 },
          abilities: [
            UnitAbility.THROW_ATTACK,
            UnitAbility.CHARGE,
            UnitAbility.CONFUSION_LEVEL_2,
            UnitAbility.FIRE_TACTIC
          ],
          maxUses: {
            [UnitUse.PROJECTILE]: 2,
            [UnitUse.CHARGE]: 3,
            [UnitUse.TACTIC]: 4
          }
        },
        { id: "target", army: Affiliation.ENEMY, position: { x: 2, y: 0 } }
      ]
    });
    const elements = createFakeBattleElements();
    const renderer = new BattleRenderer(elements);
    const selectedActions = [];
    let tacticMenuCount = 0;
    renderer.bindHandlers({
      onAction(actionType) {
        selectedActions.push(actionType);
      },
      onCell() {},
      onClear() {},
      onEndTurn() {},
      onFacing() {},
      onNextDialogue() {},
      onPath() {},
      onTacticMenu() {
        tacticMenuCount += 1;
      },
      onWait() {}
    });

    renderer.render(stage, {
      mode: "CONFUSION_LEVEL_SELECT",
      domainLabel: "Stable",
      instruction: "Choose a tactic.",
      selectedUnit: stage.getUnit("actor"),
      reachableByKey: new Map(),
      previewDestination: null,
      candidatePaths: [],
      selectedPathIndex: 0,
      availableActions: [
        ActionType.BOW_ATTACK,
        ActionType.CHARGE,
        ActionType.CONFUSION_LV1,
        ActionType.CONFUSION_LV2,
        ActionType.FIRE
      ],
      selectedActionType: null,
      selectableTargets: [],
      previewCost: 0,
      inputLocked: false,
      canWait: false,
      canEndTurn: true,
      showPrimaryCommands: true,
      showTacticPanel: true,
      showFacingPanel: false
    });

    assert.equal(elements.bowButton.textContent, "投擲 2/2");
    assert.equal(elements.chargeButton.textContent, "突撃 3/3");
    assert.equal(elements.tacticButton.textContent, "火計 4/4");
    assert.equal(elements.bowButton.disabled, false);
    assert.equal(elements.confusionLv2Button.disabled, false);
    assert.equal(elements.confusionLv3Button.disabled, true);
    assert.equal(elements.fireButton.disabled, false);
    assert.equal(elements.waterButton.disabled, true);
    assert.equal(elements.tacticPanel.hidden, false);

    elements.bowButton.dispatch("click");
    elements.fireButton.dispatch("click");
    elements.tacticButton.dispatch("click");
    assert.deepEqual(selectedActions, [ActionType.BOW_ATTACK, ActionType.FIRE]);
    assert.equal(tacticMenuCount, 1);
  } finally {
    restoreDocument();
  }
});

test("BattleRenderer unbinds fixed controls and rendered cells idempotently", () => {
  const restoreDocument = installFakeDocument();
  try {
    const stage = createServiceStage({
      id: "renderer_unbind",
      map: [["plain"]],
      units: [
        { id: "actor", army: Affiliation.PLAYER, position: { x: 0, y: 0 } }
      ]
    });
    const elements = createFakeBattleElements();
    const renderer = new BattleRenderer(elements);
    let clearCount = 0;
    let cellCount = 0;
    renderer.bindHandlers({
      onAction() {},
      onCell() {
        cellCount += 1;
      },
      onClear() {
        clearCount += 1;
      },
      onEndTurn() {},
      onFacing() {},
      onNextDialogue() {},
      onPath() {},
      onTacticMenu() {},
      onWait() {}
    });
    renderer.render(stage, {
      mode: "UNIT_SELECT",
      domainLabel: "Stable",
      instruction: "Select a unit.",
      selectedUnit: stage.getUnit("actor"),
      reachableByKey: new Map(),
      previewDestination: null,
      candidatePaths: [],
      selectedPathIndex: 0,
      availableActions: [],
      selectedActionType: null,
      selectableTargets: [],
      previewCost: 0,
      inputLocked: false,
      canWait: false,
      canEndTurn: true,
      showPrimaryCommands: false,
      showTacticPanel: false,
      showFacingPanel: false
    });
    const oldCell = elements.board.children[0];

    elements.resetButton.dispatch("click");
    oldCell.dispatch("click");
    assert.equal(clearCount, 1);
    assert.equal(cellCount, 1);

    renderer.unbindHandlers();
    renderer.unbindHandlers();
    elements.resetButton.dispatch("click");
    oldCell.dispatch("click");
    assert.equal(clearCount, 1);
    assert.equal(cellCount, 1);
    assert.equal(elements.resetButton.listeners.has("click"), false);
    assert.equal(oldCell.listeners.has("click"), false);
  } finally {
    restoreDocument();
  }
});
