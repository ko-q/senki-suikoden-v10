import { formatV9ObjectiveText } from "../definitions/v9-objective-text.js";
import { InteractionMode } from "./battle-screen.js";

const modeLabels = Object.freeze({
  [InteractionMode.UNIT_SELECT]: "部隊選択",
  [InteractionMode.UNIT_SELECTED]: "移動先選択",
  [InteractionMode.MOVE_PREVIEW]: "仮移動中",
  [InteractionMode.CONFUSION_LEVEL_SELECT]: "撹乱レベル選択",
  [InteractionMode.CONFUSION_LV1_TARGET_SELECT]: "撹乱Lv1対象選択",
  [InteractionMode.CONFUSION_LV2_TARGET_SELECT]: "撹乱Lv2対象選択",
  [InteractionMode.CONFUSION_LV3_TARGET_SELECT]: "撹乱Lv3対象選択",
  [InteractionMode.ILLUSION_TARGET_SELECT]: "幻術対象選択",
  [InteractionMode.FIRE_TARGET_SELECT]: "火計対象選択",
  [InteractionMode.WATER_TARGET_SELECT]: "水計対象選択",
  [InteractionMode.BOW_TARGET_SELECT]: "遠距離攻撃対象選択",
  [InteractionMode.CHARGE_TARGET_SELECT]: "突撃対象選択",
  [InteractionMode.WAIT_FACING_SELECT]: "待機の向き選択",
  [InteractionMode.TACTIC_FACING_SELECT]: "計略後の向き選択"
});

function currentObjective(stage, source) {
  if (!source.raid) return source.objectiveText;
  if (stage.eventManager.isCompleted(`${source.id}_raid_complete`)) return source.raid.escapeObjective;
  const remaining = Math.max(0, source.raid.turnLimit - stage.turn + 1);
  return source.objectiveText.replace("<br>", `（護送部隊殲滅まで残り${remaining}ターン）<br>`);
}

export function formatStageInformation(stage, source, mode) {
  const phase = stage.phase === "PLAYER" ? "味方ターン" : "敵ターン";
  const enemies = stage.countDeployedUnits(stage.armyManager.enemyArmy);
  const summary = [`${phase} ${stage.turn} / ${source.turnLimit}`, modeLabels[mode], `敵 ${enemies}`]
    .filter(Boolean).join("　");
  return [summary, source.description, formatV9ObjectiveText(currentObjective(stage, source))].join("\n\n");
}
