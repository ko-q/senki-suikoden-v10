import test from "node:test";
import assert from "node:assert/strict";
import { TitleScreen, V9_TITLE_SCREEN_TIMING as timing } from "../src/presentation/title-screen.js";
import { createFakeTitleElements } from "../test-support/fake-battle-dom.js";

const settle = () => new Promise(resolve => setImmediate(resolve));

function opening(prepare) {
  const elements = createFakeTitleElements(), calls = [];
  const screen = new TitleScreen({
    elements, onPrepare: prepare,
    onThunder: () => calls.push("thunder"), onWhiteout: () => calls.push("whiteout"),
    onTitleTheme: () => calls.push("theme"), onStart: () => calls.push("menu")
  });
  screen.start();
  return { screen, elements, calls };
}

test("the opening plays through its logo and enters the menu once without any input", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { screen, elements, calls } = opening(() => true);
  try {
    assert.ok(elements.root.classList.has("intro"));
    assert.ok(elements.logo.src.endsWith("/title-logo.png"));
    await settle();
    t.mock.timers.tick(timing.READY_MS);
    assert.deepEqual(calls, ["thunder", "whiteout", "theme"]);
    assert.ok(elements.root.classList.has("leaving"));
    t.mock.timers.tick(timing.EXIT_MS);
    assert.ok(elements.root.hidden);
    assert.equal(elements.root.listeners.has("click"), false);
    assert.equal(elements.root.listeners.has("keydown"), false);
    t.mock.timers.tick(20000);
    assert.deepEqual(calls, ["thunder", "whiteout", "theme", "menu"]);
  } finally { screen.dispose(); }
});

test("delayed audio joins the current scene and never restarts the title during or after the fade", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [delay, expected] of [[2000, ["thunder", "whiteout", "theme"]],
    [4000, ["whiteout", "theme"]], [8000, ["theme"]], [timing.READY_MS, []], [10000, []]]) {
    let allow;
    const { screen, calls } = opening(() => new Promise(resolve => { allow = resolve; }));
    try {
      t.mock.timers.tick(delay);
      allow(true);
      await settle();
      t.mock.timers.tick(timing.READY_MS);
      t.mock.timers.tick(timing.EXIT_MS);
      assert.deepEqual(calls, [...expected, "menu"]);
    } finally { screen.dispose(); }
  }
});

test("blocked autoplay does not hold the menu; a gesture can enable the current cue without skipping ahead", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const gesture of ["none", "click", "keydown"]) {
    let allowOriginal, attempts = 0;
    const { screen, elements, calls } = opening(() =>
      ++attempts === 1 ? new Promise(resolve => { allowOriginal = resolve; }) : true);
    try {
      t.mock.timers.tick(4000);
      if (gesture !== "none") elements.root.dispatch(gesture, { key: "Enter" });
      await settle();
      assert.deepEqual(calls, gesture === "none" ? [] : ["whiteout"]);
      t.mock.timers.tick(timing.READY_MS - 4000);
      t.mock.timers.tick(timing.EXIT_MS);
      allowOriginal(true);
      await settle();
      assert.deepEqual(calls, gesture === "none" ? ["menu"] : ["whiteout", "theme", "menu"]);
    } finally { screen.dispose(); }
  }
});

test("disposing the title cancels automatic advancement and ignores pending audio", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let allow;
  const { screen, elements, calls } = opening(() => new Promise(resolve => { allow = resolve; }));
  screen.dispose();
  allow(true);
  await settle();
  t.mock.timers.tick(20000);
  assert.deepEqual(calls, []);
  assert.equal(elements.root.listeners.has("keydown"), false);
  assert.equal(elements.root.listeners.has("click"), false);
});
