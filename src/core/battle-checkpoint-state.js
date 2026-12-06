import { Affiliation } from "../domain/army.js";
import { StagePhase } from "../domain/stage.js";
import { UnitActionState } from "../domain/unit.js";

function invalid(code, unitId) {
  return Object.freeze({
    stable: false,
    committedUnitId: null,
    issue: Object.freeze({ code, details: unitId === undefined ? undefined : Object.freeze({ unitId }) })
  });
}

/**
 * Domainまたは検証済み保存DTOの、チェックポイント共通条件を調べる。
 * スキーマ・Map整合性・章定義の検証は各境界に残す。状態・RNGを変更しない。
 */
export function inspectBattleCheckpointState({ phase, units }) {
  const committed = [];
  for (const unit of units) {
    if (unit.actionState === UnitActionState.MOVED) {
      return invalid("MOVED_UNIT_FORBIDDEN", unit.id);
    }
    const deployed = unit.army !== null && unit.position !== null && unit.troops > 0;
    const defeated = unit.army !== null && unit.position === null && unit.troops === 0;
    const reserve = unit.army === null && unit.position === null && unit.troops > 0;
    if (!deployed && !defeated && !reserve) {
      return invalid("UNIT_LIFECYCLE_INVALID", unit.id);
    }
    if (!deployed && unit.actionState !== UnitActionState.FINISHED) {
      return invalid("INACTIVE_UNIT_NOT_FINISHED", unit.id);
    }
    if (unit.actionState === UnitActionState.READY) {
      if (unit.army !== phase) {
        return invalid("READY_UNIT_INVALID", unit.id);
      }
    } else if (unit.actionState === UnitActionState.TACTIC_COMMITTED) {
      committed.push(unit);
    } else if (unit.actionState !== UnitActionState.FINISHED) {
      return invalid("ACTION_STATE_INVALID", unit.id);
    }
  }

  if (phase === StagePhase.ENEMY && committed.length > 0) {
    return invalid("ENEMY_TACTIC_COMMITTED");
  }
  if (committed.length > 1) {
    return invalid("TACTIC_COMMITTED_MULTIPLE");
  }
  if (committed.length === 1 && committed[0].army !== Affiliation.PLAYER) {
    return invalid("TACTIC_COMMITTED_INVALID", committed[0].id);
  }
  return Object.freeze({ stable: true, committedUnitId: committed[0]?.id ?? null, issue: null });
}

export function inspectStageCheckpointState(stage) {
  return inspectBattleCheckpointState({
    phase: stage.phase,
    units: stage.unitOrder.map(unit => ({
      id: unit.id,
      army: stage.armyManager.getAffiliation(unit),
      position: stage.map.getPosition(unit),
      troops: unit.troops,
      actionState: unit.actionState
    }))
  });
}
