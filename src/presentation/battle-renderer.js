import { invariant } from "../core/domain-error.js";
import { ActionType, TACTIC_ACTION_TYPES } from "../core/action-request.js";
import { PresentationRequestType } from "../core/presentation-request.js";
import { Affiliation } from "../domain/army.js";
import { Stage } from "../domain/stage.js";
import { Facing, UnitActionState } from "../domain/unit.js";
import { UnitAbility, UnitUse } from "../domain/unit-ability.js";
import { CharacterPortraitView } from "./character-portrait-view.js";
import { LongPressGesture } from "./long-press-gesture.js";
import { UnitDetailView, tacticName, confusionLevel } from "./unit-detail-view.js";
import { BattleMapView } from "./battle-map-view.js";
import { SelectionRingView } from "./selection-ring-view.js";
import { TerrainInfoView, TERRAIN_NAMES } from "./terrain-info-view.js";
import { BoardViewportLayout } from "./board-viewport-layout.js";
import { BoardKeyboardNavigation } from "./board-keyboard-navigation.js";
import { BattleKeyboardControls } from "./battle-keyboard-controls.js";
import { TurnEndConfirmation } from "./turn-end-confirmation.js";
import { DialogueView } from "./dialogue-view.js";
import { ContinueDialog } from "./continue-dialog.js";

const TACTIC_BUTTONS = Object.freeze([
  Object.freeze({ key: "confusionLv1Button", type: ActionType.CONFUSION_LV1 }),
  Object.freeze({ key: "confusionLv2Button", type: ActionType.CONFUSION_LV2 }),
  Object.freeze({ key: "confusionLv3Button", type: ActionType.CONFUSION_LV3 }),
  Object.freeze({ key: "illusionButton", type: ActionType.ILLUSION }),
  Object.freeze({ key: "wideIllusionButton", type: ActionType.WIDE_ILLUSION }),
  Object.freeze({ key: "fireButton", type: ActionType.FIRE }),
  Object.freeze({ key: "waterButton", type: ActionType.WATER })
]);

const REQUIRED_ELEMENT_KEYS = Object.freeze([
  "actionPanel",
  "board",
  "bowButton",
  "chargeButton",
  "confusionLv1Button",
  "confusionLv2Button",
  "confusionLv3Button",
  "dialogueNextButton",
  "dialogueOverlay",
  "dialoguePortrait",
  "dialogueSpeaker",
  "dialogueAction",
  "dialogueText",
  "domainValue",
  "endTurnButton",
  "turnEndOverlay",
  "turnEndMessage",
  "cancelTurnEndButton",
  "confirmTurnEndButton",
  "effectLayer",
  "eventText",
  "fireButton",
  "facingEastButton",
  "facingNorthButton",
  "facingPanel",
  "facingSouthButton",
  "facingWestButton",
  "instructionText",
  "illusionButton",
  "modeValue",
  "pathButton",
  "pathSummary",
  "phaseValue",
  "resetButton",
  "selectedUnitName",
  "selectedUnitMartial",
  "selectedUnitCommand",
  "selectedUnitIntelligence",
  "selectedUnitText",
  "selectedUnitPortrait",
  "tacticButton",
  "tacticPanel",
  "turnValue",
  "versionValue",
  "waitButton",
  "waterButton",
  "wideIllusionButton"
]);

function requireElements(elements) {
  invariant(
    elements !== null && typeof elements === "object",
    "BATTLE_RENDERER_ELEMENTS_REQUIRED"
  );
  for (const key of REQUIRED_ELEMENT_KEYS) {
    invariant(elements[key] !== null && elements[key] !== undefined, "BATTLE_RENDERER_ELEMENT_MISSING", {
      key
    });
  }
  return elements;
}

function totalDamage(entries = []) {
  return entries.reduce((sum, entry) => sum + (entry.damage ?? 0), 0);
}

function useText(unit, useId) {
  return `${unit.remainingUses[useId] ?? 0}/${unit.maxUses[useId] ?? 0}`;
}

function projectileLabel(unit) {
  if (unit === null) {
    return "遠距離不可";
  }
  const throwOnly = unit.hasAbility(UnitAbility.THROW_ATTACK)
    && !unit.hasAbility(UnitAbility.BOW_ATTACK);
  if (!throwOnly && !unit.hasAbility(UnitAbility.BOW_ATTACK)) return "遠距離不可";
  const name = throwOnly ? "投擲" : "弓撃";
  return `${name} ${useText(unit, UnitUse.PROJECTILE)}`;
}

/**
 * Stageと画面状態をDOMへ描画する。Domain objectは一切変更しない。
 */
export class BattleRenderer {
  #elements;
  #handlers;
  #handlersBound;
  #eventBindings;
  #boardBindings;
  #dialogueView;
  #missionDialog;
  #selectedPortrait;
  #mapView;
  #selectionRing;
  #terrainInfo;
  #viewportLayout;
  #boardNavigation;
  #openingPositioned = false;
  #visibleSelectionKey = null;
  #keyboard;
  #keyboardTarget;
  #turnEndConfirmation;
  #detail; #gesture; #gestureBindings = []; #unitInfoBindings = []; #currentStage; #currentView;

  constructor(elements, { keyboardTarget = globalThis.document } = {}) {
    this.#elements = requireElements(elements);
    // A cloned template still belongs to an inert document before activation.
    this.#keyboardTarget = keyboardTarget;
    this.#handlers = null;
    this.#handlersBound = false;
    this.#eventBindings = [];
    this.#boardBindings = [];
    this.#selectedPortrait = new CharacterPortraitView(elements.selectedUnitPortrait);
    this.#mapView = new BattleMapView(elements.board);
    this.#selectionRing = new SelectionRingView(elements.board);
    this.#terrainInfo = new TerrainInfoView(elements.terrainInfoText);
    this.#viewportLayout = new BoardViewportLayout(elements);
  }

  bindHandlers({
    onAction,
    onCell,
    onClear,
    onEndTurn,
    onEndTurnDecision = () => {},
    onFacing,
    onNextDialogue,
    onPath,
    onTacticMenu,
    onWait,
    onMissionStart = () => {}
  }) {
    invariant(!this.#handlersBound, "BATTLE_RENDERER_HANDLERS_ALREADY_BOUND");
    for (const handler of [
      onAction,
      onCell,
      onClear,
      onEndTurn,
      onFacing,
      onNextDialogue,
      onPath,
      onTacticMenu,
      onWait
    ]) {
      invariant(typeof handler === "function", "BATTLE_RENDERER_HANDLER_REQUIRED");
    }
    this.#handlers = {
      onAction,
      onCell,
      onClear,
      onEndTurn,
      onFacing,
      onNextDialogue,
      onPath,
      onTacticMenu,
      onWait
    };
    this.#handlersBound = true;
    this.#boardNavigation = new BoardKeyboardNavigation(this.#elements.board,
      position => this.#viewportLayout.keepCellVisible(position), new Map([
        [this.#elements.dialogueNextButton, this.#elements.dialogueOverlay],
        [this.#elements.missionStartButton, this.#elements.missionOverlay]
      ]));
    this.#turnEndConfirmation = new TurnEndConfirmation(this.#elements, onEndTurnDecision);
    this.#keyboard = new BattleKeyboardControls({
      target: this.#keyboardTarget,
      root: this.#elements.board.closest?.("[data-battle-view-root]") ?? this.#elements.board,
      canGoBack: () => this.#handlersBound && this.#currentView && !this.#currentView.inputLocked
        && !this.#elements.resetButton.disabled && !this.#detail?.isOpen,
      onBack: () => this.#handlers?.onClear()
    });
    this.#detail = new UnitDetailView(this.#elements.unitDetailOverlay);
    this.#gesture = new LongPressGesture({
      canOpen: () => this.#canShowUnitDetail(),
      open: ({ unit, position }) => this.#showUnitDetail(unit, false, position), release: () => this.#detail.release()
    });
    for (const element of [this.#elements.selectedUnitInfo]) {
      this.#unitInfoBindings.push(this.#gesture.bind(element, () => {
        const unit = this.#currentView?.selectedUnit;
        return unit ? { unit } : null;
      }));
      this.#listen(element, () => {
        if (!this.#gesture.consumeClick()) this.#showUnitDetail(this.#currentView?.selectedUnit, true);
      });
      this.#listen(element, (event) => {
        if (!event.defaultPrevented && !event.isComposing && ["Enter", " "].includes(event.key)) {
          event.preventDefault();
          if (!event.repeat) this.#showUnitDetail(this.#currentView?.selectedUnit, true);
        }
      }, "keydown");
      element.tabIndex = 0; element.setAttribute("role", "button");
      element.setAttribute("aria-keyshortcuts", "Enter Space");
      element.setAttribute("aria-haspopup", "dialog");
      element.setAttribute("title", "部隊の能力詳細（クリック・長押し・Enter）");
    }
    this.#dialogueView = new DialogueView(this.#elements, () => this.#handlers?.onNextDialogue());
    if (this.#elements.missionStartButton) this.#missionDialog = new ContinueDialog({
      root: this.#elements.missionOverlay, button: this.#elements.missionStartButton,
      onContinue: (fromKeyboard) => {
        if (fromKeyboard) this.#boardNavigation.focusWhenUnlocked();
        onMissionStart();
      }
    });

    this.#listen(this.#elements.resetButton, () => this.#handlers?.onClear());
    this.#listen(this.#elements.endTurnButton, () => this.#handlers?.onEndTurn());
    this.#listen(
      this.#elements.bowButton,
      () => this.#handlers?.onAction(ActionType.BOW_ATTACK)
    );
    this.#listen(
      this.#elements.chargeButton,
      () => this.#handlers?.onAction(ActionType.CHARGE)
    );
    this.#listen(
      this.#elements.tacticButton,
      () => this.#handlers?.onTacticMenu()
    );
    for (const { key, type } of TACTIC_BUTTONS) {
      this.#listen(this.#elements[key], () => this.#handlers?.onAction(type));
    }
    this.#listen(this.#elements.pathButton, () => this.#handlers?.onPath());
    this.#listen(this.#elements.waitButton, () => this.#handlers?.onWait());
    this.#listen(
      this.#elements.facingNorthButton,
      () => this.#handlers?.onFacing(Facing.NORTH)
    );
    this.#listen(
      this.#elements.facingEastButton,
      () => this.#handlers?.onFacing(Facing.EAST)
    );
    this.#listen(
      this.#elements.facingSouthButton,
      () => this.#handlers?.onFacing(Facing.SOUTH)
    );
    this.#listen(
      this.#elements.facingWestButton,
      () => this.#handlers?.onFacing(Facing.WEST)
    );
  }

  /**
   * session破棄後に固定buttonと旧盤面からcallbackを到達不能にする。
   */
  unbindHandlers() {
    if (!this.#handlersBound) {
      return;
    }
    this.#clearBoardBindings();
    this.#keyboard?.dispose();
    this.#boardNavigation.dispose();
    this.#turnEndConfirmation.dispose();
    for (const dispose of this.#unitInfoBindings) dispose();
    this.#unitInfoBindings = []; this.#gesture.cancel(); this.#detail.dispose();
    for (const binding of this.#eventBindings) {
      binding.element.removeEventListener(binding.type, binding.listener);
    }
    this.#eventBindings = [];
    this.#handlers = null;
    this.#handlersBound = false;
    this.#dialogueView.dispose();
    this.#missionDialog?.dispose();
    this.#selectedPortrait.clear();
    this.#mapView.clear();
    this.#selectionRing.clear();
    this.#viewportLayout.dispose();
  }

  render(stage, viewState) {
    invariant(stage instanceof Stage, "BATTLE_RENDERER_STAGE_REQUIRED");
    invariant(this.#handlersBound, "BATTLE_RENDERER_HANDLERS_REQUIRED");
    invariant(
      viewState !== null && typeof viewState === "object",
      "BATTLE_RENDERER_VIEW_STATE_REQUIRED"
    );

    this.#currentStage = stage; this.#currentView = viewState;
    this.#dialogueView.refreshFocus();
    this.#missionDialog?.refreshFocus();
    if (this.#elements.battleToolbar) this.#elements.battleToolbar.hidden = stage.phase !== "PLAYER" || viewState.battleFinished === true;
    if (viewState.inputLocked) this.#detail.hide();
    this.#elements.modeValue.textContent = viewState.mode;
    this.#elements.domainValue.textContent = viewState.domainLabel;
    const turnLimit = stage.objectiveManager.getAll().find((objective) => typeof objective.maxTurn === "number")?.maxTurn;
    this.#elements.turnValue.textContent = `${stage.turn}${turnLimit ? `/${turnLimit}` : ""}`;
    this.#elements.phaseValue.textContent = stage.phase === "PLAYER" ? "味方ターン" : "敵ターン";
    for (const [key, army, label] of [["playerCountText", stage.armyManager.playerArmy, "味方"], ["enemyCountText", stage.armyManager.enemyArmy, "敵"]]) {
      if (this.#elements[key]) this.#elements[key].textContent = `${label} ${stage.countDeployedUnits(army)}`;
    }
    this.showCommandInstruction(viewState.instruction);
    this.#mapView.render(stage);
    const boardHadFocus = this.#boardNavigation.hasCellFocus();
    this.#renderBoard(stage, viewState);
    this.#selectionRing.render(stage, viewState);
    this.#renderSelectedUnit(viewState.selectedUnit, stage, viewState);
    this.#renderControls(viewState);
    this.#viewportLayout.sync();
    if (!viewState.inputLocked && !this.#openingPositioned) {
      const scroll = this.#elements.board.closest?.(".board-scroll");
      if (scroll && scroll.clientHeight > 0) {
        const positions = stage.unitOrder.filter((unit) => stage.armyManager.playerArmy.has(unit) && unit.hasTroops()).map((unit) => stage.map.getPosition(unit)).filter(Boolean);
        if (positions.length) {
          const cell = this.#elements.board.children[0];
          const row = positions.reduce((sum, position) => sum + position.y, 0) / positions.length;
          scroll.scrollTop = Math.max(0, (this.#elements.boardTopSpacer?.offsetHeight ?? 0) + (row + .5) * cell.offsetHeight - scroll.clientHeight * .65);
        }
        this.#openingPositioned = true;
      }
    }
    const selection = viewState.presentationPosition ?? viewState.selectionPosition ?? viewState.previewDestination
      ?? (viewState.selectedUnit ? stage.map.getPosition(viewState.selectedUnit) : null);
    const selectionKey = selection ? `${selection.toKey()}:${viewState.mode}` : null;
    if ((!viewState.inputLocked || viewState.presentationPosition) && selectionKey !== this.#visibleSelectionKey) {
      this.#viewportLayout.keepCellVisible(selection);
      this.#visibleSelectionKey = selectionKey;
    }
    this.#turnEndConfirmation.render(viewState.turnEndConfirmation);
    this.#boardNavigation.afterRender(stage, viewState, boardHadFocus);
  }

  renderPresentation(request) {
    if (request.type === PresentationRequestType.UNIT_FOCUS) return;
    let text = request.type;
    if (request.type === PresentationRequestType.NOTICE) {
      text = request.messageKey;
    } else if (request.type === PresentationRequestType.MOVE) {
      text = `${request.payload.unitId} moved.`;
    } else if (request.type === PresentationRequestType.ACTION) {
      text = `${request.payload.actorId} used ${request.payload.actionType}.`;
    } else if (request.type === PresentationRequestType.DAMAGE) {
      text = `Damage ${totalDamage(request.payload.entries)}.`;
    } else if (request.type === PresentationRequestType.STATUS) {
      text = `Status updated: ${request.payload.reason}.`;
    } else if (request.type === PresentationRequestType.TRAP) {
      text = request.payload.neutralized
        ? `${request.payload.trapId} was neutralized.`
        : `${request.payload.unitId} triggered ${request.payload.trapId}.`;
    } else if (request.type === PresentationRequestType.PHASE) {
      text = `Turn ${request.payload.turn}: ${request.payload.phase}.`;
    } else if (request.type === PresentationRequestType.CONFIRM) {
      text = request.payload.messageKey ?? "Confirmation required.";
    } else if (request.type === PresentationRequestType.BATTLE_RESULT) {
      text = request.payload.outcome === "VICTORY" ? "Victory." : "Defeat.";
    }
    this.showInfo(text);
  }

  renderDialogue(speech) {
    this.#dialogueView.render(speech);
  }

  hideDialogue(options) { this.#dialogueView.hide(options); }

  showMission(briefing) {
    this.#elements.missionVictory.textContent = briefing.victory;
    this.#elements.missionDefeat.textContent = briefing.defeat;
    this.#missionDialog.show();
  }
  hideMission(options) { this.#missionDialog?.hide(options); }

  showInfo(text) {
    this.#elements.eventText.textContent = String(text);
    this.#elements.eventText.dataset.tone = "info";
  }

  showCommandInstruction(text) {
    if (this.#elements.instructionText.textContent !== text) {
      this.#elements.instructionText.textContent = text;
    }
  }

  showError(text) {
    this.#elements.eventText.textContent = String(text);
    this.#elements.eventText.dataset.tone = "error";
  }

  #renderBoard(stage, viewState) {
    const escapes = stage.objectiveManager.getAll().filter(objective => objective.destination);
    const activeEscapes = escapes.filter(objective => objective.isActive(stage.eventManager));
    const selectedPath = viewState.candidatePaths[viewState.selectedPathIndex] ?? [];
    const pathKeys = new Set(selectedPath.map((position) => position.toKey()));
    const showReachable = viewState.mode === "UNIT_SELECTED" || viewState.mode === "MOVE_PREVIEW";
    const choosingFacing = viewState.mode === "WAIT_FACING_SELECT" || viewState.mode === "TACTIC_FACING_SELECT";
    const targetKeys = new Set(viewState.selectableTargets
      .map((unit) => stage.map.getPosition(unit))
      .filter((position) => position !== null)
      .map((position) => position.toKey()));
    const selectedPosition = viewState.selectedUnit === null
      ? null
      : stage.map.getPosition(viewState.selectedUnit);
    const facingOrigin = viewState.previewDestination ?? selectedPosition;

    this.#clearBoardBindings();
    this.#elements.board.replaceChildren();
    this.#elements.board.style.gridTemplateColumns = `repeat(${stage.map.width}, var(--cell))`;
    this.#elements.board.setAttribute("aria-busy", viewState.inputLocked ? "true" : "false");
    this.#elements.board.dataset.actionType = viewState.selectedActionType ?? "";

    for (let y = 0; y < stage.map.height; y += 1) {
      for (let x = 0; x < stage.map.width; x += 1) {
        const cell = stage.map.getCellAt(x, y);
        const key = cell.position.toKey();
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cell";
        button.tabIndex = -1;
        button.dataset.x = String(x);
        button.dataset.y = String(y);
        button.dataset.terrain = cell.terrain.id;
        button.disabled = viewState.inputLocked;
        button.setAttribute("role", "gridcell");
        const isDestination = viewState.previewDestination?.equals(cell.position);
        const isOrigin = viewState.previewDestination && cell.occupant === viewState.selectedUnit;
        const displayUnit = isDestination ? viewState.selectedUnit : cell.occupant;
        const marker = isDestination ? " 仮移動先" : isOrigin ? " 移動元" : "";
        button.setAttribute("aria-label", this.#cellLabel(cell, stage, displayUnit) + marker);
        const cues = [];

        if (showReachable && viewState.reachableByKey.has(key)) {
          button.classList.add("is-reachable");
          const cost = document.createElement("span");
          cost.className = "move-cost";
          cost.textContent = String(isDestination ? viewState.previewCost : viewState.reachableByKey.get(key));
          cues.push(`移動可能、消費移動力${cost.textContent}`);
          button.append(cost);
        }
        if (pathKeys.has(key)) {
          button.classList.add("is-path");
        }
        if (targetKeys.has(key)) {
          button.classList.add("is-target");
          cues.push("攻撃・計略の対象");
        }
        if (isDestination) {
          button.classList.add("is-destination");
        }
        if (selectedPosition?.equals(cell.position)) {
          button.classList.add("is-origin");
          if (viewState.previewDestination) button.classList.add("has-preview");
        }
        if (choosingFacing && facingOrigin?.manhattanDistanceTo(cell.position) === 1) {
          button.classList.add("is-facing");
          cues.push("向き指定");
        }
        if (activeEscapes.some(objective => cell.position.manhattanDistanceTo(objective.destination) <= objective.radius)) {
          button.classList.add("escape-zone");
          cues.push("脱出範囲");
        }
        if (cues.length) button.setAttribute("aria-description", cues.join("。"));
        const escape = escapes.find(objective => objective.destination.equals(cell.position));
        if (escape) {
          // V9 keeps the flag visible as a landmark before the raid objective activates.
          const flag = document.createElement("span"), pole = document.createElement("span"), cloth = document.createElement("span");
          flag.className = "escape-flag"; pole.className = "pole"; cloth.className = "cloth";
          flag.setAttribute("aria-hidden", "true"); cloth.textContent = "脱";
          flag.append(pole, cloth); button.append(flag);
        }
        if (displayUnit !== null) {
          button.append(this.#createUnitToken(displayUnit, stage, isDestination ? viewState.previewFacing : null));
        }
        this.#gestureBindings.push(this.#gesture.bind(button, () => displayUnit ? { unit: displayUnit, position: cell.position } : null));
        const listener = () => { if (!this.#gesture.consumeClick() && !this.#detail.isOpen) this.#handlers?.onCell(cell.position); };
        button.addEventListener("click", listener);
        this.#boardBindings.push({ element: button, type: "click", listener });
        this.#elements.board.append(button);
      }
    }
  }

  #listen(element, listener, type = "click") {
    element.addEventListener(type, listener);
    this.#eventBindings.push({ element, type, listener });
  }

  #canShowUnitDetail() {
    return this.#handlersBound && this.#currentStage?.phase === "PLAYER"
      && this.#currentView && !this.#currentView.inputLocked && !this.#detail.isOpen
      && this.#elements.board.isConnected !== false && !this.#elements.board.closest?.("[hidden], [inert]");
  }

  #showUnitDetail(unit, keyboard = false, cellPosition = null) {
    if (!unit || !this.#canShowUnitDetail()) return;
    const preview = unit === this.#currentView.selectedUnit ? this.#currentView.previewDestination : null;
    const position = cellPosition ?? preview ?? this.#currentStage.map.getPosition(unit);
    const facing = preview?.equals(position) ? this.#currentView.previewFacing ?? unit.facing : unit.facing;
    this.#detail.show(unit, this.#currentStage, position, { keyboard, facing });
  }

  #clearBoardBindings() {
    for (const dispose of this.#gestureBindings) dispose();
    this.#gestureBindings = [];
    for (const binding of this.#boardBindings) {
      binding.element.removeEventListener(binding.type, binding.listener);
    }
    this.#boardBindings = [];
  }

  #createUnitToken(unit, stage, displayFacing = null) {
    const token = document.createElement("span");
    const affiliation = stage.armyManager.getAffiliation(unit);
    token.className = `unit-token ${affiliation === Affiliation.PLAYER ? "player" : "enemy"}`;
    token.dataset.unitId = unit.id;
    if (unit.actionState === UnitActionState.FINISHED && affiliation === stage.phase) {
      token.classList.add("is-finished");
    }

    const name = document.createElement("strong");
    name.textContent = unit.character.shortName;
    const troops = document.createElement("small");
    troops.textContent = String(unit.troops);
    const hp = document.createElement("span"), fill = document.createElement("span"), facing = document.createElement("span");
    hp.className = "unit-hp"; fill.style.width = `${100 * unit.troops / unit.maxTroops}%`; hp.append(fill);
    facing.className = "unit-facing"; facing.dataset.facing = displayFacing ?? unit.facing;
    token.append(name, troops, hp, facing);
    for (const effect of unit.statusEffects) {
      const status = document.createElement("span"); status.className = "unit-status";
      status.dataset.status = effect.type;
      status.textContent = `${effect.type === "ILLUSION" ? "☠" : "？"}${effect.remainingTurns}`;
      status.setAttribute("aria-label", `${effect.type === "ILLUSION" ? "幻術" : "撹乱"} 残り${effect.remainingTurns}ターン`);
      token.append(status);
    }
    return token;
  }

  #cellLabel(cell, stage, unit = cell.occupant) {
    if (unit === null) {
      return `${TERRAIN_NAMES[cell.terrain.id] ?? cell.terrain.nameKey} ${cell.position.toKey()}`;
    }
    const affiliation = stage.armyManager.getAffiliation(unit);
    return `${TERRAIN_NAMES[cell.terrain.id] ?? cell.terrain.nameKey} ${cell.position.toKey()} ${affiliation === "PLAYER" ? "味方" : "敵"} ${unit.character.name} ${unit.troops}`;
  }

  #renderSelectedUnit(unit, stage, viewState) {
    this.#selectedPortrait.render(unit?.character ?? null);
    const position = viewState.selectionPosition ?? viewState.previewDestination ?? (unit ? stage.map.getPosition(unit) : null);
    if (this.#elements.commandDock) this.#elements.commandDock.hidden = position === null;
    if (this.#elements.selectedUnitInfo) this.#elements.selectedUnitInfo.hidden = unit === null;
    const terrain = position ? stage.map.getCellAt(position.x, position.y).terrain : null;
    this.#terrainInfo.render(terrain, unit);
    const facingNames = { NORTH: "北", EAST: "東", SOUTH: "南", WEST: "西" };
    const inactiveRules = unit ? stage.unitControlRules.filter((rule) => rule.unit === unit && !rule.canAct(stage.eventManager)) : [];
    const statuses = unit?.statusEffects.map((effect) => `${effect.type === "ILLUSION" ? "幻術" : "撹乱"}${effect.remainingTurns}`) ?? [];
    statuses.push(...inactiveRules.map((rule) => rule.actionLabel).filter(Boolean));
    if (unit && !statuses.length && !inactiveRules.length && unit.actionState === UnitActionState.FINISHED
      && stage.armyManager.getAffiliation(unit) === stage.phase) statuses.push("行動済み");
    const name = unit === null ? "" : `部隊情報：${unit.character.name}`;
    const character = unit?.character;
    this.#elements.selectedUnitMartial.textContent = String(character?.martial ?? "");
    this.#elements.selectedUnitCommand.textContent = String(character?.command ?? "");
    this.#elements.selectedUnitIntelligence.textContent = String(character?.intelligence ?? "");
    const summary = unit === null ? "" : `兵力 ${unit.troops}/${unit.maxTroops}　方向 ${facingNames[viewState.previewFacing ?? unit.facing]}　移動 ${unit.move}　状態 ${statuses.join("・") || "通常"}`;
    this.#elements.selectedUnitName.textContent = name;
    this.#elements.selectedUnitText.textContent = summary;
    this.#elements.selectedUnitInfo.setAttribute("aria-label", character
      ? `${name}。武力 ${character.martial}、統率 ${character.command}、知略 ${character.intelligence}。${summary}。クリック・長押し・Enterで能力詳細`
      : "");
  }

  #renderControls(viewState) {
    const path = viewState.candidatePaths[viewState.selectedPathIndex] ?? [];
    const availableActions = new Set(viewState.availableActions);
    const selectedUnit = viewState.selectedUnit;
    const tacticAvailable = TACTIC_ACTION_TYPES.some((type) => availableActions.has(type));

    this.#elements.actionPanel.hidden = !viewState.showPrimaryCommands;
    this.#elements.bowButton.textContent = projectileLabel(selectedUnit);
    this.#elements.bowButton.disabled = viewState.inputLocked
      || !availableActions.has(ActionType.BOW_ATTACK);
    this.#elements.chargeButton.textContent = selectedUnit === null
      ? "突撃"
      : selectedUnit.hasAbility(UnitAbility.CHARGE) ? `突撃 ${useText(selectedUnit, UnitUse.CHARGE)}` : "突撃不可";
    this.#elements.chargeButton.disabled = viewState.inputLocked
      || !availableActions.has(ActionType.CHARGE);
    const tactic = tacticName(selectedUnit);
    this.#elements.tacticButton.textContent = !selectedUnit || !(selectedUnit.maxUses[UnitUse.TACTIC] > 0) ? "計略不可"
      : `${tactic} ${useText(selectedUnit, UnitUse.TACTIC)}${tactic === "撹乱" ? ` Lv${confusionLevel(selectedUnit)}` : ""}`;
    this.#elements.tacticButton.disabled = viewState.inputLocked || !tacticAvailable;

    this.#elements.pathButton.disabled = !viewState.canChangePath;
    this.#elements.pathButton.hidden = !viewState.canChangePath;
    this.#elements.pathButton.textContent = viewState.candidatePaths.length === 0
      ? "経路 0/0"
      : `経路 ${viewState.selectedPathIndex + 1}/${viewState.candidatePaths.length}`;
    const showPathSummary = viewState.mode === "MOVE_PREVIEW" && path.length > 0;
    this.#elements.pathSummary.hidden = !showPathSummary;
    this.#elements.pathSummary.textContent = showPathSummary
      ? `${path.length}歩　消費移動力 ${viewState.previewCost}／${selectedUnit.move}`
      : "";
    this.#elements.resetButton.disabled = viewState.inputLocked
      || viewState.mode === "TACTIC_FACING_SELECT"
      || (viewState.selectedUnit === null && !viewState.selectionPosition);
    this.#elements.waitButton.disabled = viewState.inputLocked || !viewState.canWait;
    this.#elements.endTurnButton.disabled = viewState.inputLocked || !viewState.canEndTurn;
    for (const key of ["stageInfoButton", "battleStatusButton", "strategyGuideButton"]) {
      if (this.#elements[key]) this.#elements[key].disabled = viewState.inputLocked;
    }

    this.#elements.tacticPanel.hidden = !viewState.showTacticPanel;
    this.#elements.tacticPanel.setAttribute(
      "aria-hidden",
      viewState.showTacticPanel ? "false" : "true"
    );
    for (const { key, type } of TACTIC_BUTTONS) {
      const button = this.#elements[key];
      button.hidden = ![ActionType.CONFUSION_LV1, ActionType.CONFUSION_LV2, ActionType.CONFUSION_LV3].includes(type) && !availableActions.has(type);
      button.disabled = viewState.inputLocked || !availableActions.has(type);
      button.dataset.active = viewState.selectedActionType === type ? "true" : "false";
    }

    this.#elements.facingPanel.hidden = !viewState.showFacingPanel;
    for (const button of [
      this.#elements.facingNorthButton,
      this.#elements.facingEastButton,
      this.#elements.facingSouthButton,
      this.#elements.facingWestButton
    ]) {
      button.disabled = viewState.inputLocked;
    }
  }
}
