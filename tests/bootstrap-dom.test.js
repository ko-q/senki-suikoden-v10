import test from "node:test";
import assert from "node:assert/strict";

import { SAVE_STORAGE_PREFIX } from "../src/config/version.js";
import {
  FakeElement,
  createFakeBattleViewTemplate,
  createFakeGameResultElements,
  createFakeTitleElements,
  createFakePersistenceElements
} from "../test-support/fake-battle-dom.js";
import { MemoryStorage } from "../test-support/memory-storage.js";
import {
  FakeAudioContext,
  createFakeAudioFetcher,
  flushAudioTasks
} from "../test-support/fake-audio.js";

async function waitUntil(predicate, label) {
  for (let attempt = 0; attempt < 1800; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`WAIT_TIMEOUT_${label}`);
}

test("bootstrap opens all nine chapters, starts the selected v9 battle, and loads without replaying intro or briefing", async () => {
  const { template, createdViews } = createFakeBattleViewTemplate();
  const battleHost = new FakeElement();
  const persistence = createFakePersistenceElements();
  const result = createFakeGameResultElements();
  const title = createFakeTitleElements();
  const shell = Object.fromEntries(["stageSelectOverlay", "stageList", "stageSelectLoadButton", "closeSaveSlotsButton", "saveSlotOverlay", "closeBattleInfoButton", "battleInfoOverlay", "openSaveButton", "openLoadButton", "returnStageSelectButton", "battleInfoTitle", "battleInfoBody", "stageInfoActions", "persistenceTitle"].map((id) => [id, new FakeElement()]));
  for (const id of ["actionConfirmationOverlay", "actionConfirmationMessage", "cancelActionButton", "confirmActionButton"]) shell[id] = new FakeElement();
  shell.stageSelectOverlay.hidden = true;
  const elementsBySelector = new Map([
    ["#battleHost", battleHost],
    ["#battleViewTemplate", template],
    ...Object.entries(shell).map(([key, element]) => [`#${key}`, element]),
    ...Object.entries(persistence).map(([key, element]) => [`#${key}`, element]),
    ["#resultDetails", result.details],
    ["#resultMessage", result.message],
    ["#resultNewBattleButton", result.newBattleButton],
    ["#resultNextBattleButton", result.nextBattleButton],
    ["#resultOverlay", result.overlay],
    ["#resultTitle", result.title],
    ["#titleBackground", title.background],
    ["#titleLogo", title.logo],
    ["#titlePrompt", title.prompt],
    ["#titleScreen", title.root]
  ]);
  const previousDocument = globalThis.document;
  const previousLocalStorage = globalThis.localStorage;
  const previousConfirm = globalThis.confirm;
  const previousAudioContext = globalThis.AudioContext;
  const previousFetch = globalThis.fetch;
  const storage = new MemoryStorage({ senki_suikoden_save_v2: "v9-untouched" });
  globalThis.document = {
    createElement() {
      return new FakeElement();
    },
    querySelector(selector) {
      return elementsBySelector.get(selector) ?? null;
    }
  };
  globalThis.localStorage = storage;
  globalThis.confirm = () => { throw new Error("NATIVE_CONFIRM_MUST_NOT_BE_USED"); };
  const audio = new FakeAudioContext();
  const requestedAudio = [];
  const playingLoop = () => audio.startedSources.findLast(source => source.loop && source.stopped.length === 0);
  globalThis.AudioContext = function () { return audio; };
  globalThis.fetch = createFakeAudioFetcher(requestedAudio);

  try {
    await import(`../src/app/bootstrap.js?dom-test=${Date.now()}`);
    assert.equal(createdViews.length, 0);
    assert.equal(title.root.hidden, false);
    title.root.dispatch("click");
    await waitUntil(() => title.root.classList.has("intro"), "TITLE_INTRO");
    await waitUntil(() => title.root.classList.has("ready"), "TITLE_READY");
    const titleTheme = playingLoop();
    assert.ok(titleTheme);
    title.root.dispatch("click");
    await waitUntil(() => !shell.stageSelectOverlay.hidden, "STAGE_MENU");
    await flushAudioTasks();
    assert.ok(requestedAudio.some(url => url.endsWith("/stage-select-theme.ogg")));
    const menuTheme = playingLoop();
    assert.ok(menuTheme);
    assert.equal(titleTheme.stopped.length, 1);
    assert.notEqual(menuTheme.buffer, titleTheme.buffer);
    assert.equal(createdViews.length, 0);
    assert.equal(shell.stageList.children.length, 9);
    assert.equal(shell.stageList.children[0].children[0].textContent, "第一章　少華山への道");
    shell.stageList.children[0].dispatch("click");
    await waitUntil(() => createdViews.length === 1, "TITLE_CLOSED");
    assert.equal(createdViews.length, 1);
    const firstView = createdViews[0];
    const { elements } = firstView;
    assert.equal(battleHost.children[0], firstView.root);
    assert.equal(elements.board.children.length, 128);
    assert.equal(elements.modeValue.textContent, "LOCKED");
    assert.equal(elements.dialogueOverlay.hidden, false);
    assert.equal(persistence.manualSlotList.children.length, 20);
    assert.equal(title.root.hidden, true);
    assert.equal(persistence.audioButton.textContent, "音声：入");

    persistence.audioButton.dispatch("click");
    assert.equal(persistence.audioButton.textContent, "音声：切");
    assert.equal(persistence.audioButton.attributes.get("aria-pressed"), "false");
    persistence.audioButton.dispatch("click");
    assert.equal(persistence.audioButton.textContent, "音声：入");
    assert.equal(persistence.audioButton.attributes.get("aria-pressed"), "true");

    elements.dialogueNextButton.dispatch("keydown", { key: "Enter" });
    assert.equal(elements.dialogueSpeaker.textContent, "朱武");
    elements.dialogueNextButton.dispatch("keydown", { key: "Enter", repeat: true });
    elements.dialogueOverlay.dispatch("keydown", { key: "Escape" });
    assert.equal(elements.dialogueSpeaker.textContent, "朱武");
    elements.dialogueNextButton.dispatch("keydown", { key: " " });
    elements.dialogueNextButton.dispatch("keyup", { key: " " });
    await waitUntil(() => !elements.missionOverlay.hidden, "MISSION_BRIEFING");
    assert.equal(elements.missionVictory.textContent, "史進が北の旗へ到達、または敵軍を全滅");
    assert.equal(elements.endTurnButton.disabled, true);
    elements.missionStartButton.dispatch("keydown", { key: "Enter", repeat: true });
    elements.missionStartButton.dispatch("keyup", { key: " " });
    elements.missionOverlay.dispatch("keydown", { key: "Escape" });
    assert.equal(elements.missionOverlay.hidden, false, "intro key repeats must not skip the briefing");
    elements.missionStartButton.dispatch("keydown", { key: "Enter" });
    await waitUntil(
      () => elements.modeValue.textContent === "UNIT_SELECT",
      "BATTLE_READY"
    );
    await waitUntil(
      () => storage.getItem(`${SAVE_STORAGE_PREFIX}slot:recovery:primary`) !== null,
      "RECOVERY_SAVE"
    );
    await waitUntil(
      () => persistence.manualSlotList.children[0].children[2].children[0].disabled === false,
      "MANUAL_SAVE_ENABLED"
    );
    assert.equal(elements.domainValue.textContent, "Stable");
    assert.equal(storage.getItem("senki_suikoden_save_v2"), "v9-untouched");

    const firstSlotActions = persistence.manualSlotList.children[0].children[2];
    firstSlotActions.children[0].dispatch("click");
    const manualPrimaryKey = `${SAVE_STORAGE_PREFIX}slot:manual_01:primary`;
    const manualTemporaryKey = `${SAVE_STORAGE_PREFIX}slot:manual_01:temporary`;
    const savedRaw = storage.getItem(manualPrimaryKey);
    assert.notEqual(savedRaw, null);

    storage.setItem(manualTemporaryKey, savedRaw);
    storage.removeItem(manualPrimaryKey);
    persistence.refreshSlotsButton.dispatch("click");
    const fallbackSlotActions = persistence.manualSlotList.children[0].children[2];
    assert.equal(fallbackSlotActions.children[3].textContent, "修復");
    fallbackSlotActions.children[3].dispatch("click");
    assert.equal(shell.actionConfirmationOverlay.hidden, false);
    assert.equal(storage.getItem(manualPrimaryKey), null);
    shell.confirmActionButton.dispatch("click");
    await waitUntil(() => storage.getItem(manualPrimaryKey) === savedRaw, "REPAIR_CONFIRMED");
    assert.equal(storage.getItem(manualPrimaryKey), savedRaw);
    assert.equal(storage.getItem(manualTemporaryKey), null);

    const refreshedSlotActions = persistence.manualSlotList.children[0].children[2];
    refreshedSlotActions.children[1].dispatch("click");
    shell.cancelActionButton.dispatch("click");
    await new Promise(setImmediate);
    assert.equal(createdViews.length, 1);
    refreshedSlotActions.children[1].dispatch("click");
    shell.confirmActionButton.dispatch("click");
    await waitUntil(() => createdViews.length === 2, "SESSION_SWAP");
    const secondView = createdViews[1];
    await waitUntil(
      () => secondView.elements.modeValue.textContent === "UNIT_SELECT",
      "LOADED_BATTLE_READY"
    );

    assert.equal(battleHost.children[0], secondView.root);
    assert.equal(secondView.elements.missionOverlay.hidden, true);
    assert.equal(secondView.elements.dialogueOverlay.hidden, true);
    assert.equal(firstView.root.parentNode, null);
    assert.equal(firstView.elements.resetButton.listeners.has("click"), false);
    assert.equal(firstView.elements.board.children[0].listeners.has("click"), false);
    assert.equal(storage.getItem("senki_suikoden_save_v2"), "v9-untouched");
    secondView.elements.stageInfoButton.dispatch("click");
    assert.equal(shell.battleInfoTitle.textContent, "第一章　少華山への道");
    const loadedBattleTheme = playingLoop();
    assert.ok(loadedBattleTheme);
    assert.notEqual(loadedBattleTheme.buffer, menuTheme.buffer);
    shell.returnStageSelectButton.dispatch("click");
    await flushAudioTasks();
    assert.equal(shell.stageSelectOverlay.hidden, false);
    assert.equal(loadedBattleTheme.stopped.length, 1);
    assert.equal(playingLoop()?.buffer, menuTheme.buffer);
    shell.stageList.children[8].dispatch("click");
    await flushAudioTasks();
    assert.ok(requestedAudio.some(url => url.endsWith("/battle-strategy.ogg")));
    const lastChapterTheme = playingLoop();
    assert.ok(lastChapterTheme);
    assert.notEqual(lastChapterTheme.buffer, menuTheme.buffer);
    assert.equal(createdViews.length, 3);
    assert.equal(createdViews[2].elements.board.children.length, 160);
    assert.equal(firstView.elements.stageInfoButton.listeners.has("click"), false);
  } finally {
    globalThis.document = previousDocument;
    if (previousLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = previousLocalStorage;
    }
    if (previousConfirm === undefined) {
      delete globalThis.confirm;
    } else {
      globalThis.confirm = previousConfirm;
    }
    if (previousAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = previousAudioContext;
    }
    if (previousFetch === undefined) {
      delete globalThis.fetch;
    } else {
      globalThis.fetch = previousFetch;
    }
  }
});
