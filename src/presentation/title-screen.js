import { invariant } from "../core/domain-error.js";
import {
  DEFAULT_SCREEN_VISUAL_ASSET_URLS,
  ScreenVisualAssetId,
  requireScreenVisualAssetCatalog
} from "./screen-visual-assets.js";

export const V9_TITLE_SCREEN_TIMING = Object.freeze({
  WHITEOUT_AUDIO_MS: 2900,
  TITLE_THEME_MS: 6620,
  READY_MS: 8500,
  EXIT_MS: 460
});

function normalizeTiming(timing) {
  invariant(
    timing !== null && typeof timing === "object" && !Array.isArray(timing),
    "TITLE_SCREEN_TIMING_INVALID"
  );
  const normalized = {};
  for (const key of Object.keys(V9_TITLE_SCREEN_TIMING)) {
    const value = timing[key];
    invariant(Number.isInteger(value) && value >= 0, "TITLE_SCREEN_TIMING_VALUE_INVALID", {
      key,
      value
    });
    normalized[key] = value;
  }
  return Object.freeze(normalized);
}

function requireElement(element, code) {
  invariant(element !== null && typeof element === "object", code);
  for (const methodName of ["addEventListener", "removeEventListener", "setAttribute"]) {
    invariant(typeof element[methodName] === "function", code, { methodName });
  }
  return element;
}

function safeInvoke(callback) {
  try {
    return Promise.resolve(callback()).catch(() => false);
  } catch (error) {
    return Promise.resolve(false);
  }
}

/**
 * タイトルを自動再生し、ロゴを表示してから章選択に進む。
 */
export class TitleScreen {
  #elements;
  #assetUrls;
  #timing;
  #onPrepare;
  #onThunder;
  #onWhiteout;
  #onTitleTheme;
  #onStart;
  #timers;
  #started;
  #audioReady = false;
  #currentCue = null;
  #closed;
  #disposed;

  constructor({
    elements,
    assetUrls = DEFAULT_SCREEN_VISUAL_ASSET_URLS,
    timing = V9_TITLE_SCREEN_TIMING,
    onPrepare = () => true,
    onThunder = () => {},
    onWhiteout = () => {},
    onTitleTheme = () => {},
    onStart
  }) {
    invariant(elements !== null && typeof elements === "object", "TITLE_SCREEN_ELEMENTS_REQUIRED");
    this.#elements = Object.freeze({
      background: requireElement(elements.background, "TITLE_SCREEN_BACKGROUND_INVALID"),
      logo: requireElement(elements.logo, "TITLE_SCREEN_LOGO_INVALID"),
      root: requireElement(elements.root, "TITLE_SCREEN_ROOT_INVALID")
    });
    this.#assetUrls = requireScreenVisualAssetCatalog(assetUrls);
    this.#timing = normalizeTiming(timing);
    for (const callback of [onPrepare, onThunder, onWhiteout, onTitleTheme, onStart]) {
      invariant(typeof callback === "function", "TITLE_SCREEN_CALLBACK_INVALID");
    }
    this.#onPrepare = onPrepare;
    this.#onThunder = onThunder;
    this.#onWhiteout = onWhiteout;
    this.#onTitleTheme = onTitleTheme;
    this.#onStart = onStart;
    this.#timers = new Set();
    this.#started = false;
    this.#closed = false;
    this.#disposed = false;
  }

  get isClosed() {
    return this.#closed;
  }

  start() {
    invariant(!this.#started, "TITLE_SCREEN_ALREADY_STARTED");
    invariant(!this.#disposed, "TITLE_SCREEN_DISPOSED");
    this.#started = true;
    this.#elements.background.style.backgroundImage = `url("${this.#assetUrls[ScreenVisualAssetId.TITLE_BACKGROUND]}")`;
    this.#elements.logo.src = this.#assetUrls[ScreenVisualAssetId.TITLE_LOGO];
    this.#elements.root.hidden = false;
    this.#elements.root.classList.add("active");
    this.#elements.root.setAttribute("aria-hidden", "false");
    this.#elements.root.addEventListener("click", this.#handleClick);
    this.#elements.root.addEventListener("keydown", this.#handleKeydown);
    this.#elements.root.focus?.({ preventScroll: true });
    this.#elements.root.classList.add("intro");
    this.#setCue(this.#onThunder);
    this.#schedule(this.#timing.WHITEOUT_AUDIO_MS, () => this.#setCue(this.#onWhiteout));
    this.#schedule(this.#timing.TITLE_THEME_MS, () => this.#setCue(this.#onTitleTheme));
    this.#schedule(this.#timing.READY_MS, () => this.#leave());
    this.#prepareAudio();
  }

  dispose() {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const timerId of this.#timers) {
      clearTimeout(timerId);
    }
    this.#timers.clear();
    this.#elements.root.removeEventListener("click", this.#handleClick);
    this.#elements.root.removeEventListener("keydown", this.#handleKeydown);
  }

  #handleClick = (event) => {
    event?.preventDefault?.();
    this.#activate();
  };

  #handleKeydown = (event) => {
    if (event?.key !== "Enter" && event?.key !== " ") {
      return;
    }
    event.preventDefault?.();
    if (event.repeat) {
      return;
    }
    this.#activate();
  };

  #activate() {
    if (!this.#started || this.#disposed || this.#closed) {
      return;
    }
    // A pending autoplay request must not consume the first genuine gesture.
    this.#prepareAudio();
  }

  #prepareAudio() {
    if (this.#audioReady) return;
    safeInvoke(this.#onPrepare).then(prepared => {
      if (prepared === false || this.#audioReady || this.#disposed || this.#closed) return;
      this.#audioReady = true;
      safeInvoke(this.#currentCue);
    });
  }

  #setCue(cue) {
    // Audio may join the current cue until the title starts fading out.
    this.#currentCue = cue;
    if (this.#audioReady) safeInvoke(cue);
  }

  #leave() {
    if (this.#closed || this.#disposed) {
      return;
    }
    this.#closed = true;
    this.#elements.root.classList.add("leaving");
    this.#schedule(this.#timing.EXIT_MS, () => {
      if (this.#disposed) {
        return;
      }
      this.#elements.root.classList.remove("active");
      this.#elements.root.hidden = true;
      this.#elements.root.setAttribute("aria-hidden", "true");
      this.#elements.root.removeEventListener("click", this.#handleClick);
      this.#elements.root.removeEventListener("keydown", this.#handleKeydown);
      safeInvoke(this.#onStart);
    });
  }

  #schedule(duration, callback) {
    const timerId = setTimeout(() => {
      this.#timers.delete(timerId);
      callback();
    }, duration);
    this.#timers.add(timerId);
    return timerId;
  }
}
