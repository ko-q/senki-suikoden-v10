const OFFSETS = new Map([
  ["ArrowLeft", [-1, 0]], ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]], ["ArrowDown", [0, 1]]
]);

/** The keyboard cursor belongs to the board view; focusing a cell never issues a command. */
export class BoardKeyboardNavigation {
  #board;
  #keepVisible;
  #presentationDialogs;
  #width = 0;
  #position = null;
  #tabStop = null;
  #resumeFocus = false;

  constructor(board, keepVisible, presentationDialogs) {
    this.#board = board;
    this.#keepVisible = keepVisible;
    this.#presentationDialogs = presentationDialogs;
    board.addEventListener("focusin", this.#onFocus);
    board.addEventListener("keydown", this.#onKey);
  }

  hasCellFocus() {
    const active = this.#board.ownerDocument?.activeElement;
    return active?.parentNode === this.#board;
  }

  focusWhenUnlocked() {
    this.#resumeFocus = true;
  }

  afterRender(stage, view, restoreFocus) {
    this.#width = stage.map.width;
    this.#tabStop = null;
    // Battle dialogue and the briefing borrow focus while commands are locked.
    // A player-chosen control, including a toolbar or information card, keeps it.
    const doc = this.#board.ownerDocument;
    const presentation = this.#presentationDialogs.get(doc?.activeElement);
    this.#resumeFocus = (restoreFocus || this.#resumeFocus) && !!doc
      && (doc.activeElement === doc.body || !!presentation);
    if (view.inputLocked) return;
    let position = this.#position ?? view.previewDestination ?? view.selectionPosition;
    if (!position) {
      const ally = stage.armyManager.playerArmy.getUnits().find(unit => unit.hasTroops() && stage.map.getPosition(unit));
      if (ally) position = stage.map.getPosition(ally);
    }
    const cell = (position && this.#cellAt(position.x, position.y)) || this.#board.children[0];
    this.#setTabStop(cell);
    // Some browsers still report the Continue button as active just after hide().
    if (presentation && !presentation.hidden) return;
    if (this.#resumeFocus) cell.focus({ preventScroll: true });
    this.#resumeFocus = false;
  }

  #cellAt(x, y) {
    if (x < 0 || x >= this.#width || y < 0) return null;
    return this.#board.children[y * this.#width + x] ?? null;
  }

  #setTabStop(cell) {
    if (this.#tabStop) this.#tabStop.tabIndex = -1;
    cell.tabIndex = 0;
    this.#tabStop = cell;
  }

  #onFocus = event => {
    const cell = event.target;
    if (cell.parentNode !== this.#board || cell.disabled) return;
    this.#position = { x: Number(cell.dataset.x), y: Number(cell.dataset.y) };
    this.#setTabStop(cell);
    if (cell.matches(":focus-visible")) this.#keepVisible(this.#position);
  };

  #onKey = event => {
    const cell = event.target;
    if (cell.parentNode !== this.#board || cell.disabled || event.defaultPrevented || event.isComposing
      || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    // Enter is handled by the native button; a held key must not confirm a second command.
    if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
      return;
    }
    const offset = OFFSETS.get(event.key);
    if (!offset) return;
    event.preventDefault();
    const next = this.#cellAt(Number(cell.dataset.x) + offset[0], Number(cell.dataset.y) + offset[1]);
    next?.focus({ preventScroll: true });
  };

  dispose() {
    this.#board.removeEventListener("focusin", this.#onFocus);
    this.#board.removeEventListener("keydown", this.#onKey);
  }
}
