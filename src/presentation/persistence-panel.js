import { invariant } from "../core/domain-error.js";

export const MANUAL_SAVE_SLOT_COUNT = 20;

export const DEFAULT_MANUAL_SLOT_IDS = Object.freeze(Array.from(
  { length: MANUAL_SAVE_SLOT_COUNT },
  (_, index) => `manual_${String(index + 1).padStart(2, "0")}`
));

const REQUIRED_ELEMENT_KEYS = Object.freeze([
  "manualSlotList",
  "newBattleButton",
  "persistenceStatus",
  "persistenceUnavailable",
  "recoveryOverlay",
  "recoverySummary",
  "refreshSlotsButton",
  "resumeRecoveryButton",
  "startNewFromRecoveryButton"
]);

const READABLE_STATUSES = new Set(["occupied", "temporary", "backup"]);
const REPAIRABLE_STATUSES = new Set(["temporary", "backup"]);

function requireElements(elements) {
  invariant(
    elements !== null && typeof elements === "object",
    "PERSISTENCE_PANEL_ELEMENTS_REQUIRED"
  );
  for (const key of REQUIRED_ELEMENT_KEYS) {
    invariant(
      elements[key] !== null && elements[key] !== undefined,
      "PERSISTENCE_PANEL_ELEMENT_MISSING",
      { key }
    );
  }
  return elements;
}

function slotNumber(slotId) {
  const match = /^manual_(\d+)$/.exec(slotId);
  return match === null ? slotId : String(Number(match[1]));
}

function formatSavedAt(savedAt) {
  return new Date(savedAt).toLocaleString("ja-JP");
}

function statusLabel(status) {
  const labels = {
    occupied: "保存済み",
    temporary: "一時保存から復旧可能",
    backup: "バックアップ",
    empty: "空き",
    corrupt: "破損",
    incompatible: "対応していないデータ"
  };
  return labels[status] ?? status;
}

function createButton(label, className) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  return button;
}

/**
 * 20枠のSave／Load／Repairと起動時recovery選択を描画し、Gameへcallbackする。
 */
export class PersistencePanel {
  #elements;
  #confirmAction;
  #handlers;
  #staticBindings;
  #slotBindings;
  #inspections;
  #recoveryInspection;
  #available;
  #busy;
  #hasSession;
  #canSave;
  #disposed;
  #stageTitleForId;
  #pendingConfirmation = null;

  constructor({ elements, confirmAction = () => false, stageTitleForId = (id) => id }) {
    this.#elements = requireElements(elements);
    invariant(typeof confirmAction === "function", "PERSISTENCE_CONFIRM_REQUIRED");
    this.#confirmAction = confirmAction;
    invariant(typeof stageTitleForId === "function", "PERSISTENCE_STAGE_TITLE_REQUIRED");
    this.#stageTitleForId = stageTitleForId;
    this.#handlers = null;
    this.#staticBindings = [];
    this.#slotBindings = [];
    this.#inspections = [];
    this.#recoveryInspection = null;
    this.#available = true;
    this.#busy = false;
    this.#hasSession = false;
    this.#canSave = false;
    this.#disposed = false;
  }

  bindHandlers({
    onDelete,
    onLoad,
    onNewBattle,
    onRepair,
    onRefresh,
    onResumeRecovery,
    onSave,
    onStartNewFromRecovery
  }) {
    invariant(this.#handlers === null, "PERSISTENCE_HANDLERS_ALREADY_BOUND");
    for (const handler of [
      onDelete,
      onLoad,
      onNewBattle,
      onRepair,
      onRefresh,
      onResumeRecovery,
      onSave,
      onStartNewFromRecovery
    ]) {
      invariant(typeof handler === "function", "PERSISTENCE_HANDLER_REQUIRED");
    }
    this.#handlers = {
      onDelete,
      onLoad,
      onNewBattle,
      onRepair,
      onRefresh,
      onResumeRecovery,
      onSave,
      onStartNewFromRecovery
    };
    this.#listen(this.#elements.newBattleButton, () => {
      if (this.#busy) {
        return;
      }
      const operation = () => this.#handlers.onNewBattle();
      if (this.#hasSession) this.#confirm("ステージ選択に戻りますか？ 未保存の進行は新しい戦闘を開始すると失われます。", "ステージ選択", operation);
      else this.#invoke(operation);
    });
    this.#listen(this.#elements.refreshSlotsButton, () => {
      if (!this.#available || this.#busy) {
        return;
      }
      this.#invoke(() => this.#handlers.onRefresh());
    });
    this.#listen(this.#elements.resumeRecoveryButton, () => {
      if (this.#recoveryInspection === null || this.#busy) {
        return;
      }
      this.#invoke(() => this.#handlers.onResumeRecovery(
        this.#recoveryInspection.guard
      ));
    });
    this.#listen(this.#elements.startNewFromRecoveryButton, () => {
      if (this.#busy) {
        return;
      }
      this.#invoke(() => this.#handlers.onStartNewFromRecovery());
    });
  }

  setPersistenceAvailable(available) {
    this.#available = available === true;
    this.#elements.persistenceUnavailable.hidden = this.#available;
    this.#elements.refreshSlotsButton.disabled = !this.#available || this.#busy;
    this.#renderSlots();
  }

  setSessionState({ hasSession, canSave }) {
    this.#hasSession = hasSession === true;
    this.#canSave = canSave === true;
    this.#renderSlots();
  }

  setBusy(busy) {
    this.#busy = busy === true;
    this.#elements.newBattleButton.disabled = this.#busy;
    this.#elements.refreshSlotsButton.disabled = !this.#available || this.#busy;
    this.#elements.resumeRecoveryButton.disabled = this.#busy;
    this.#elements.startNewFromRecoveryButton.disabled = this.#busy;
    this.#renderSlots();
  }

  renderManualSlots(inspections) {
    invariant(Array.isArray(inspections), "PERSISTENCE_INSPECTIONS_INVALID");
    this.#inspections = [...inspections];
    this.#renderSlots();
  }

  showRecoveryPrompt(inspection) {
    invariant(
      inspection !== null
        && typeof inspection === "object"
        && READABLE_STATUSES.has(inspection.status)
        && inspection.summary !== null,
      "PERSISTENCE_RECOVERY_INSPECTION_INVALID"
    );
    this.#recoveryInspection = inspection;
    const fallback = inspection.status === "temporary"
      ? "\n正常な一時保存から復帰します。"
      : inspection.status === "backup"
        ? "\n直前の正常なバックアップから復帰します。"
        : "";
    this.#elements.recoverySummary.textContent = [
      this.#stageTitleForId(inspection.summary.stageId),
      `${inspection.summary.turn}ターン目・${inspection.summary.phase === "PLAYER" ? "味方" : "敵"}ターン`,
      formatSavedAt(inspection.summary.savedAt)
    ].join("\n") + fallback;
    this.#elements.recoveryOverlay.hidden = false;
    this.#elements.recoveryOverlay.setAttribute("aria-hidden", "false");
  }

  hideRecoveryPrompt() {
    this.#recoveryInspection = null;
    this.#elements.recoveryOverlay.hidden = true;
    this.#elements.recoveryOverlay.setAttribute("aria-hidden", "true");
  }

  showStatus(message, tone = "info") {
    this.#elements.persistenceStatus.textContent = String(message);
    this.#elements.persistenceStatus.dataset.tone = tone;
  }

  cancelPendingConfirmation() { this.#cancelConfirmation(); }

  dispose() {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#cancelConfirmation();
    this.#clearSlotBindings();
    for (const binding of this.#staticBindings) {
      binding.element.removeEventListener(binding.type, binding.listener);
    }
    this.#staticBindings = [];
    this.#handlers = null;
    this.hideRecoveryPrompt();
  }

  #renderSlots() {
    this.#cancelConfirmation();
    this.#clearSlotBindings();
    this.#elements.manualSlotList.replaceChildren();
    for (const inspection of this.#inspections) {
      this.#elements.manualSlotList.append(this.#createSlotRow(inspection));
    }
  }

  #createSlotRow(inspection) {
    invariant(
      inspection !== null && typeof inspection === "object",
      "PERSISTENCE_INSPECTION_INVALID"
    );
    const row = document.createElement("article");
    row.className = "save-slot-row";
    row.dataset.status = inspection.status;
    row.setAttribute("role", "listitem");

    const heading = document.createElement("div");
    heading.className = "save-slot-heading";
    const title = document.createElement("strong");
    title.textContent = `セーブ ${slotNumber(inspection.slotId)}`;
    const state = document.createElement("span");
    state.textContent = statusLabel(inspection.status);
    heading.append(title, state);

    const summary = document.createElement("p");
    summary.className = "save-slot-summary";
    summary.textContent = inspection.summary === null
      ? this.#emptySummary(inspection.status)
      : `${this.#stageTitleForId(inspection.summary.stageId)}・${inspection.summary.turn}ターン目・${inspection.summary.phase === "PLAYER" ? "味方" : "敵"}\n${formatSavedAt(inspection.summary.savedAt)}`;
    if (inspection.writeProtected && inspection.summary !== null) {
      summary.textContent += "\n別の版のデータを保護中です。読み込めるデータはロードできます。";
    }

    const actions = document.createElement("div");
    actions.className = "save-slot-actions";
    const saveButton = createButton("セーブ", "primary-button");
    const loadButton = createButton("ロード", "secondary-button");
    const deleteButton = createButton("削除", "danger-button");
    const repairButton = REPAIRABLE_STATUSES.has(inspection.status)
      && inspection.repairable === true
      ? createButton("修復", "repair-button")
      : null;
    saveButton.disabled = !this.#available
      || this.#busy
      || !this.#hasSession
      || !this.#canSave
      || inspection.writeProtected === true
      || inspection.status === "incompatible";
    loadButton.disabled = !this.#available
      || this.#busy
      || !READABLE_STATUSES.has(inspection.status);
    deleteButton.disabled = !this.#available
      || this.#busy
      || inspection.status === "empty";
    if (repairButton !== null) {
      repairButton.disabled = !this.#available || this.#busy;
    }

    this.#listenSlot(saveButton, () => {
      const operation = () => this.#handlers.onSave(inspection.slotId);
      if (inspection.status !== "empty") this.#confirm(`セーブ ${slotNumber(inspection.slotId)} を上書きしますか？`, "上書き", operation);
      else this.#invoke(operation);
    });
    this.#listenSlot(loadButton, () => {
      this.#confirm(`セーブ ${slotNumber(inspection.slotId)} を読み込みますか？ 現在の未保存の進行は失われます。`,
        "ロード", () => this.#handlers.onLoad(inspection.slotId, inspection.guard));
    });
    this.#listenSlot(deleteButton, () => {
      this.#confirm(`セーブ ${slotNumber(inspection.slotId)} とそのバックアップを削除しますか？`,
        "削除", () => this.#handlers.onDelete(inspection.slotId, inspection.guard));
    });
    actions.append(saveButton, loadButton, deleteButton);
    if (repairButton !== null) {
      this.#listenSlot(repairButton, () => {
        const source = inspection.status === "temporary"
          ? "正常な一時保存"
          : "直前のバックアップ";
        this.#confirm(`セーブ ${slotNumber(inspection.slotId)} を${source}から修復しますか？`,
          "修復", () => this.#handlers.onRepair(inspection.slotId, inspection.guard));
      });
      actions.append(repairButton);
    }
    row.append(heading, summary, actions);
    return row;
  }

  #emptySummary(status) {
    if (status === "corrupt") {
      return "正常なデータがありません。上書きまたは削除できます。";
    }
    if (status === "incompatible") {
      return "この版では読み込めないデータです。";
    }
    return "セーブデータはありません。";
  }

  #listen(element, listener, type = "click") {
    const guarded = () => { if (!this.#disposed && !this.#pendingConfirmation && !this.#busy && !element.disabled) listener(); };
    element.addEventListener(type, guarded);
    this.#staticBindings.push({ element, type, listener: guarded });
  }

  #listenSlot(element, listener, type = "click") {
    const guarded = () => { if (!this.#disposed && !this.#pendingConfirmation && !this.#busy && this.#available && !element.disabled) listener(); };
    element.addEventListener(type, guarded);
    this.#slotBindings.push({ element, type, listener: guarded });
  }

  #clearSlotBindings() {
    for (const binding of this.#slotBindings) {
      binding.element.removeEventListener(binding.type, binding.listener);
    }
    this.#slotBindings = [];
  }

  #cancelConfirmation() {
    const pending = this.#pendingConfirmation;
    this.#pendingConfirmation = null;
    pending?.abort();
  }

  #confirm(message, confirmLabel, operation) {
    if (this.#disposed || this.#busy || this.#pendingConfirmation) return;
    const pending = new AbortController();
    this.#pendingConfirmation = pending;
    const finish = answer => {
      if (this.#pendingConfirmation !== pending || this.#disposed) return;
      this.#pendingConfirmation = null;
      if (answer === true) this.#invoke(operation);
    };
    const fail = error => {
      if (this.#pendingConfirmation !== pending) return;
      this.#cancelConfirmation();
      this.showStatus(error?.message ?? String(error), "error");
    };
    try {
      const answer = this.#confirmAction(message, { confirmLabel, signal: pending.signal });
      if (typeof answer?.then === "function") Promise.resolve(answer).then(finish, fail);
      else finish(answer);
    } catch (error) { fail(error); }
  }

  #invoke(operation) {
    try {
      const completion = operation();
      if (completion !== null && typeof completion?.catch === "function") {
        completion.catch((error) => this.showStatus(
          error?.message ?? String(error),
          "error"
        ));
      }
    } catch (error) {
      this.showStatus(error?.message ?? String(error), "error");
    }
  }
}
