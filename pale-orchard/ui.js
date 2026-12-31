/**
 * PALE ORCHARD — ui.js
 * ============================================================================
 * Complete client-side UI, Storage, Settings, Save Slots, HUD, Multi-Touch
 * Controls, Fallback Title Scene, and engine.js integration bridge.
 *
 * Designed strictly as a classic script for file:// compatibility (no ES
 * modules, no CORS issues, no inline innerHTML injection of user data).
 *
 * Public global API: window.PaleOrchardUI
 * Expected Title hook from engine.js: window.TitleScene
 *   - init(canvas) -> optional
 *   - start() -> starts live 3D title camera
 *   - pause() -> pauses rendering during gameplay handoff
 *   - onSettingsChange(settings) -> live resolution / jitter / fov / shadows
 * Expected Game hook from engine.js: window.GameEngine
 *   - startNewGame(saveData)
 *   - loadGame(saveData)
 *   - resumeGame()
 *   - pauseGame()
 *   - returnToTitle()
 *   - onSettingsChange(settings)
 * ============================================================================
 */

(function () {
  "use strict";

  var STORAGE_KEYS = {
    gate: "pale_orchard_gate_v1",
    settings: "pale_orchard_settings_v1",
    saves: "pale_orchard_saves_v1",
    endings: "pale_orchard_endings_v1"
  };

  var MAX_SLOTS = 3;
  var DEFAULT_TARGETS = {
    items: 12,
    gates: 6,
    puzzles: 5,
    endings: 3
  };

  var DEFAULT_SETTINGS = {
    resolution: "0.5",
    ps1Jitter: true,
    crtMode: "subtle",
    shadowQuality: "medium",
    brightness: 1.0,
    fov: 75,
    masterVolume: 80,
    ambienceVolume: 70,
    sfxVolume: 85,
    heartbeatVolume: 90,
    sensitivity: 1.0,
    invertY: false,
    controlMode: "auto"
  };

  var ORCHARD_SECTORS = [
    { id: "north_gate", label: "North Gate" },
    { id: "outer_grove", label: "Outer Grove" },
    { id: "caretaker_shed", label: "Caretaker Shed" },
    { id: "east_orchard", label: "East Rows" },
    { id: "well_court", label: "Dry Well" },
    { id: "press_barn", label: "Press Barn" },
    { id: "briar_path", label: "Briar Path" },
    { id: "effigy_clear", label: "Effigy Glade" },
    { id: "cellar_crypt", label: "Root Cellar" }
  ];

  /* ========================================================================
     SAFE STORAGE (localStorage with graceful in-memory fallback)
     ======================================================================== */
  var memoryStore = {};
  var storageAvailable = false;

  (function probeStorage() {
    try {
      var testKey = "__po_storage_probe__";
      window.localStorage.setItem(testKey, "1");
      window.localStorage.removeItem(testKey);
      storageAvailable = true;
    } catch (err) {
      storageAvailable = false;
    }
  })();

  function readJSON(key, fallback) {
    try {
      var raw = storageAvailable ? window.localStorage.getItem(key) : memoryStore[key];
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed !== null && typeof parsed !== "undefined" ? parsed : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      var raw = JSON.stringify(value);
      if (storageAvailable) {
        window.localStorage.setItem(key, raw);
      } else {
        memoryStore[key] = raw;
      }
      return true;
    } catch (err) {
      memoryStore[key] = JSON.stringify(value);
      return false;
    }
  }

  /* ========================================================================
     STATE
     ======================================================================== */
  var state = {
    mode: "gate", // "gate" | "title" | "gameplay"
    gateData: readJSON(STORAGE_KEYS.gate, { accepted: false, survivorName: "" }),
    settings: mergeSettings(readJSON(STORAGE_KEYS.settings, {})),
    saves: readJSON(STORAGE_KEYS.saves, {}),
    globalEndings: readJSON(STORAGE_KEYS.endings, []),
    activeSlot: null,
    selectedNewSlot: 1,
    settingsReturnTarget: "title", // "title" | "pause"
    isPaused: false,
    isInventoryOpen: false,
    isPuzzleOpen: false,
    confirmCallback: null,
    playtimeTimerId: null,
    autosaveTickCounter: 0,
    selectedInventoryIdx: 0,
    currentInventory: [],
    currentMapState: {
      current: "outer_grove",
      visited: ["north_gate", "outer_grove"],
      locked: ["press_barn", "cellar_crypt"]
    },
    touch: {
      moveX: 0,
      moveY: 0,
      lookDX: 0,
      lookDY: 0,
      sprinting: false,
      crouched: false,
      dragging: false,
      moveTouchId: null,
      lookTouchId: null,
      lookLastX: 0,
      lookLastY: 0
    },
    fallbackRunning: false,
    fallbackRafId: null
  };

  function mergeSettings(raw) {
    var out = {};
    var keys = Object.keys(DEFAULT_SETTINGS);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      out[k] = raw && Object.prototype.hasOwnProperty.call(raw, k)
        ? raw[k]
        : DEFAULT_SETTINGS[k];
    }
    return out;
  }

  /* ========================================================================
     DOM HELPERS
     ======================================================================== */
  function el(id) {
    return document.getElementById(id);
  }

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof text === "string") node.textContent = text;
    return node;
  }

  function sanitizeName(str) {
    return String(str || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 20);
  }

  function formatPlaytime(totalSeconds) {
    var sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    return String(h).padStart(2, "0") + ":" +
           String(m).padStart(2, "0") + ":" +
           String(s).padStart(2, "0");
  }

  function formatDateTime(isoString) {
    if (!isoString) return "Unknown";
    try {
      var d = new Date(isoString);
      if (isNaN(d.getTime())) return "Unknown";
      return d.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric"
      }) + " · " + d.toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit"
      });
    } catch (err) {
      return isoString;
    }
  }

  function uniqueArray(arr) {
    if (!Array.isArray(arr)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var item = String(arr[i]);
      if (!seen[item]) {
        seen[item] = true;
        out.push(item);
      }
    }
    return out;
  }

  function calculateCompletion(slotData) {
    if (!slotData) return 0;
    var targets = slotData.progressTargets || DEFAULT_TARGETS;
    var totalGoal = (targets.items || DEFAULT_TARGETS.items) +
                    (targets.gates || DEFAULT_TARGETS.gates) +
                    (targets.puzzles || DEFAULT_TARGETS.puzzles) +
                    (targets.endings || DEFAULT_TARGETS.endings);
    if (totalGoal <= 0) return 0;

    var itemsDone = Math.min(targets.items, uniqueArray(slotData.discoveredItems).length);
    var gatesDone = Math.min(targets.gates, uniqueArray(slotData.unlockedGates).length);
    var puzzlesDone = Math.min(targets.puzzles, uniqueArray(slotData.puzzlesSolved).length);
    var combinedEndings = uniqueArray((slotData.endingsUnlocked || []).concat(state.globalEndings || []));
    var endingsDone = Math.min(targets.endings, combinedEndings.length);

    var pct = Math.round(((itemsDone + gatesDone + puzzlesDone + endingsDone) / totalGoal) * 100);
    return Math.max(0, Math.min(100, pct));
  }

  function createFreshSave(slotNum, survivorName) {
    var now = new Date().toISOString();
    return {
      slot: Number(slotNum),
      survivorName: sanitizeName(survivorName) || "Survivor",
      chapter: "Prologue — The Outer Gate",
      location: "North Orchard Approach",
      playtimeSeconds: 0,
      createdAt: now,
      lastSaved: now,
      discoveredItems: [],
      unlockedGates: [],
      puzzlesSolved: [],
      endingsUnlocked: [],
      lanternOil: 100,
      composure: 100,
      inventory: [
        {
          id: "oil_lantern",
          name: "Brass Oil Lantern",
          qty: 1,
          desc: "A weathered hurricane lantern. Reveals etched trail markers in fog but burns oil steadily while lit.",
          meta: "Active tool — press F or tap LANTERN to toggle."
        }
      ],
      mapState: {
        current: "outer_grove",
        visited: ["north_gate", "outer_grove"],
        locked: ["press_barn", "cellar_crypt"]
      },
      playerState: { x: 0, y: 1.65, z: 18, yaw: 0, pitch: 0 },
      flags: {},
      progressTargets: {
        items: DEFAULT_TARGETS.items,
        gates: DEFAULT_TARGETS.gates,
        puzzles: DEFAULT_TARGETS.puzzles,
        endings: DEFAULT_TARGETS.endings
      }
    };
  }

  /* ========================================================================
     TOASTS & CONFIRM DIALOG
     ======================================================================== */
  function showToast(message, type) {
    var container = el("toast-container");
    if (!container) return;
    var node = make("div", "toast-item" + (type === "error" ? " toast-error" : ""), message);
    container.appendChild(node);
    window.setTimeout(function () {
      node.style.opacity = "0";
      node.style.transition = "opacity 280ms ease";
      window.setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 300);
    }, 2800);
  }

  function openConfirm(title, message, confirmLabel, onConfirm) {
    el("confirm-title").textContent = title;
    el("confirm-message").textContent = message;
    el("btn-confirm-yes").textContent = confirmLabel || "CONFIRM";
    state.confirmCallback = typeof onConfirm === "function" ? onConfirm : null;
    el("confirm-modal").classList.remove("hidden");
    el("btn-confirm-no").focus();
  }

  function closeConfirm() {
    el("confirm-modal").classList.add("hidden");
    state.confirmCallback = null;
  }

  /* ========================================================================
     SETTINGS SYNC & LIVE APPLICATION
     ======================================================================== */
  function detectTouchDevice() {
    return (
      ("ontouchstart" in window) ||
      (navigator.maxTouchPoints > 0) ||
      (window.matchMedia && window.matchMedia("(pointer: coarse)").matches)
    );
  }

  function isTouchActive() {
    if (state.settings.controlMode === "mobile") return true;
    if (state.settings.controlMode === "desktop") return false;
    return detectTouchDevice();
  }

  function applySettings(settings, persist, flashStatus) {
    state.settings = mergeSettings(settings);
    var s = state.settings;

    // Brightness / Gamma filter on canvas
    var b = Math.max(0.5, Math.min(2.0, Number(s.brightness) || 1.0));
    document.documentElement.style.setProperty("--canvas-brightness", b.toFixed(2));

    // PS1 nearest-neighbor scaling flag
    var res = parseFloat(s.resolution) || 1.0;
    var canvas = el("game-canvas");
    if (canvas) {
      if (res < 0.99) {
        canvas.classList.add("ps1-pixelated");
      } else {
        canvas.classList.remove("ps1-pixelated");
      }
    }

    // CRT Scanlines & Film Grain
    document.body.classList.remove("crt-off", "crt-subtle", "crt-heavy");
    var crtClass = s.crtMode === "off" ? "crt-off" : (s.crtMode === "heavy" ? "crt-heavy" : "crt-subtle");
    document.body.classList.add(crtClass);

    // Update Touch UI visibility if actively in gameplay
    updateTouchVisibility();

    // Update resolution on fallback canvas immediately
    if (state.fallbackRunning) {
      resizeFallbackCanvas();
    }

    // Persist immediately
    if (persist) {
      writeJSON(STORAGE_KEYS.settings, s);
      if (flashStatus) {
        var note = el("settings-save-status");
        if (note) {
          note.textContent = "Saved locally — applied live.";
          note.classList.add("flash");
          window.clearTimeout(note._t);
          note._t = window.setTimeout(function () {
            note.classList.remove("flash");
            note.textContent = "Changes apply immediately and save locally.";
          }, 1600);
        }
      }
    }

    // Notify Three.js TitleScene / GameEngine / AudioEngine if loaded
    if (window.TitleScene && typeof window.TitleScene.onSettingsChange === "function") {
      try { window.TitleScene.onSettingsChange(Object.assign({}, s)); } catch (err) {}
    }
    if (window.GameEngine && typeof window.GameEngine.onSettingsChange === "function") {
      try { window.GameEngine.onSettingsChange(Object.assign({}, s)); } catch (err) {}
    }
    try {
      window.dispatchEvent(new CustomEvent("paleorchard:settingschange", {
        detail: Object.assign({}, s)
      }));
    } catch (err) {}
  }

  function syncSettingsInputs() {
    var s = state.settings;
    el("set-resolution").value = String(s.resolution);
    setToggleState(el("set-ps1-jitter"), !!s.ps1Jitter);
    el("set-crt-mode").value = s.crtMode;
    el("set-shadow-quality").value = s.shadowQuality;

    el("set-brightness").value = String(s.brightness);
    el("set-brightness-val").textContent = Number(s.brightness).toFixed(2);

    el("set-fov").value = String(s.fov);
    el("set-fov-val").textContent = Math.round(s.fov) + "°";

    el("set-master-vol").value = String(s.masterVolume);
    el("set-master-vol-val").textContent = Math.round(s.masterVolume) + "%";

    el("set-ambience-vol").value = String(s.ambienceVolume);
    el("set-ambience-vol-val").textContent = Math.round(s.ambienceVolume) + "%";

    el("set-sfx-vol").value = String(s.sfxVolume);
    el("set-sfx-vol-val").textContent = Math.round(s.sfxVolume) + "%";

    el("set-heartbeat-vol").value = String(s.heartbeatVolume);
    el("set-heartbeat-vol-val").textContent = Math.round(s.heartbeatVolume) + "%";

    el("set-sensitivity").value = String(s.sensitivity);
    el("set-sensitivity-val").textContent = Number(s.sensitivity).toFixed(1) + "x";

    setToggleState(el("set-invert-y"), !!s.invertY);
    el("set-control-mode").value = s.controlMode;
  }

  function setToggleState(btn, isOn) {
    btn.classList.toggle("is-on", isOn);
    btn.setAttribute("aria-checked", isOn ? "true" : "false");
    btn.textContent = isOn ? "ON" : "OFF";
  }

  function bindSettingsEvents() {
    // Tab Switching
    var tabButtons = document.querySelectorAll("#settings-tabs .tab-btn");
    for (var i = 0; i < tabButtons.length; i++) {
      tabButtons[i].addEventListener("click", function () {
        activateSettingsTab(this.getAttribute("data-tab"));
      });
    }

    el("set-resolution").addEventListener("change", function () {
      state.settings.resolution = this.value;
      applySettings(state.settings, true, true);
    });

    el("set-ps1-jitter").addEventListener("click", function () {
      state.settings.ps1Jitter = !state.settings.ps1Jitter;
      setToggleState(this, state.settings.ps1Jitter);
      applySettings(state.settings, true, true);
    });

    el("set-crt-mode").addEventListener("change", function () {
      state.settings.crtMode = this.value;
      applySettings(state.settings, true, true);
    });

    el("set-shadow-quality").addEventListener("change", function () {
      state.settings.shadowQuality = this.value;
      applySettings(state.settings, true, true);
    });

    el("set-brightness").addEventListener("input", function () {
      var val = parseFloat(this.value);
      state.settings.brightness = val;
      el("set-brightness-val").textContent = val.toFixed(2);
      applySettings(state.settings, true, true);
    });

    el("set-fov").addEventListener("input", function () {
      var val = parseInt(this.value, 10);
      state.settings.fov = val;
      el("set-fov-val").textContent = val + "°";
      applySettings(state.settings, true, true);
    });

    el("set-master-vol").addEventListener("input", function () {
      var val = parseInt(this.value, 10);
      state.settings.masterVolume = val;
      el("set-master-vol-val").textContent = val + "%";
      applySettings(state.settings, true, true);
    });

    el("set-ambience-vol").addEventListener("input", function () {
      var val = parseInt(this.value, 10);
      state.settings.ambienceVolume = val;
      el("set-ambience-vol-val").textContent = val + "%";
      applySettings(state.settings, true, true);
    });

    el("set-sfx-vol").addEventListener("input", function () {
      var val = parseInt(this.value, 10);
      state.settings.sfxVolume = val;
      el("set-sfx-vol-val").textContent = val + "%";
      applySettings(state.settings, true, true);
    });

    el("set-heartbeat-vol").addEventListener("input", function () {
      var val = parseInt(this.value, 10);
      state.settings.heartbeatVolume = val;
      el("set-heartbeat-vol-val").textContent = val + "%";
      applySettings(state.settings, true, true);
    });

    el("set-sensitivity").addEventListener("input", function () {
      var val = parseFloat(this.value);
      state.settings.sensitivity = val;
      el("set-sensitivity-val").textContent = val.toFixed(1) + "x";
      applySettings(state.settings, true, true);
    });

    el("set-invert-y").addEventListener("click", function () {
      state.settings.invertY = !state.settings.invertY;
      setToggleState(this, state.settings.invertY);
      applySettings(state.settings, true, true);
    });

    el("set-control-mode").addEventListener("change", function () {
      state.settings.controlMode = this.value;
      applySettings(state.settings, true, true);
    });

    el("btn-reset-settings").addEventListener("click", function () {
      openConfirm(
        "RESET SETTINGS",
        "Restore all graphics, audio, and control settings to their original defaults?",
        "RESET",
        function () {
          applySettings(DEFAULT_SETTINGS, true, true);
          syncSettingsInputs();
          showToast("Settings restored to defaults.");
        }
      );
    });

    el("btn-close-settings").addEventListener("click", closeSettingsModal);
    el("btn-done-settings").addEventListener("click", closeSettingsModal);
  }

  function activateSettingsTab(tabKey) {
    var btns = document.querySelectorAll("#settings-tabs .tab-btn");
    var panels = document.querySelectorAll("#settings-modal .tab-panel");
    for (var i = 0; i < btns.length; i++) {
      var isTarget = btns[i].getAttribute("data-tab") === tabKey;
      btns[i].classList.toggle("active", isTarget);
      btns[i].setAttribute("aria-selected", isTarget ? "true" : "false");
    }
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.toggle("active", panels[j].id === "tab-" + tabKey);
    }
  }

  function openSettingsModal(returnTo, initialTab) {
    state.settingsReturnTarget = returnTo || (state.mode === "gameplay" ? "pause" : "title");
    syncSettingsInputs();
    activateSettingsTab(initialTab || "graphics");
    if (state.settingsReturnTarget === "pause") {
      el("pause-modal").classList.add("hidden");
    }
    el("settings-modal").classList.remove("hidden");
  }

  function closeSettingsModal() {
    el("settings-modal").classList.add("hidden");
    if (state.settingsReturnTarget === "pause" && state.mode === "gameplay" && state.isPaused) {
      el("pause-modal").classList.remove("hidden");
    }
  }

  /* ========================================================================
     SAVE SLOTS (CREATE NEW GAME & LOAD GAME)
     ======================================================================== */
  function renderNewGameSlots() {
    var container = el("new-game-slots");
    container.textContent = "";

    for (var slotNum = 1; slotNum <= MAX_SLOTS; slotNum++) {
      (function (num) {
        var save = state.saves[String(num)];
        var card = make("button", "slot-pick-card" + (state.selectedNewSlot === num ? " selected" : ""));
        card.type = "button";
        card.setAttribute("role", "radio");
        card.setAttribute("aria-checked", state.selectedNewSlot === num ? "true" : "false");

        card.appendChild(make("span", "slot-pick-num", "SLOT 0" + num));
        if (save) {
          card.appendChild(make("span", "slot-pick-name", save.survivorName));
          card.appendChild(make(
            "span",
            "slot-pick-meta",
            calculateCompletion(save) + "% · " + formatPlaytime(save.playtimeSeconds) + "\n" + save.chapter
          ));
        } else {
          card.appendChild(make("span", "slot-pick-name", "EMPTY SLOT"));
          card.appendChild(make("span", "slot-pick-meta", "Available for a new survivor record."));
        }

        card.addEventListener("click", function () {
          state.selectedNewSlot = num;
          var input = el("new-game-name-input");
          if (!input.value.trim()) {
            input.value = state.gateData.survivorName || "";
          }
          el("new-game-overwrite-warning").classList.toggle("hidden", !save);
          renderNewGameSlots();
        });

        container.appendChild(card);
      })(slotNum);
    }

    var currentOccupied = !!state.saves[String(state.selectedNewSlot)];
    el("new-game-overwrite-warning").classList.toggle("hidden", !currentOccupied);
  }

  function openNewGameModal() {
    // Pick first empty slot by default, otherwise slot 1
    var defaultSlot = 1;
    for (var i = 1; i <= MAX_SLOTS; i++) {
      if (!state.saves[String(i)]) {
        defaultSlot = i;
        break;
      }
    }
    state.selectedNewSlot = defaultSlot;
    el("new-game-name-input").value = state.gateData.survivorName || "";
    el("new-game-name-error").classList.add("hidden");
    renderNewGameSlots();
    el("new-game-modal").classList.remove("hidden");
    el("new-game-name-input").focus();
  }

  function confirmStartNewGame() {
    var nameInput = el("new-game-name-input");
    var errEl = el("new-game-name-error");
    var name = sanitizeName(nameInput.value);

    if (!name) {
      errEl.textContent = "Enter a Survivor Name before beginning.";
      errEl.classList.remove("hidden");
      nameInput.focus();
      return;
    }
    errEl.classList.add("hidden");

    var slotNum = state.selectedNewSlot;
    var existing = state.saves[String(slotNum)];

    function createAndLaunch() {
      var fresh = createFreshSave(slotNum, name);
      state.saves[String(slotNum)] = fresh;
      writeJSON(STORAGE_KEYS.saves, state.saves);
      // Remember latest chosen survivor name for convenience
      state.gateData.survivorName = name;
      writeJSON(STORAGE_KEYS.gate, state.gateData);
      updateProfileBadge();

      el("new-game-modal").classList.add("hidden");
      launchSlot(fresh, true);
    }

    if (existing) {
      openConfirm(
        "OVERWRITE SLOT 0" + slotNum,
        "Overwrite \"" + existing.survivorName + "\" (" + calculateCompletion(existing) + "%, " + formatPlaytime(existing.playtimeSeconds) + ") with a brand-new run?",
        "OVERWRITE",
        createAndLaunch
      );
    } else {
      createAndLaunch();
    }
  }

  function renderLoadGameSlots() {
    var container = el("load-game-slots");
    container.textContent = "";

    for (var slotNum = 1; slotNum <= MAX_SLOTS; slotNum++) {
      (function (num) {
        var save = state.saves[String(num)];
        if (!save) {
          var emptyRow = make("div", "save-row is-empty");
          var emptyInfo = make("div", "save-row-info");
          var emptyHead = make("div", "save-row-header");
          emptyHead.appendChild(make("span", "save-slot-badge", "SLOT 0" + num));
          emptyHead.appendChild(make("span", "save-survivor-name", "NO RECORD SAVED"));
          emptyInfo.appendChild(emptyHead);
          emptyInfo.appendChild(make("p", "save-chapter", "Begin a new run from the main menu to occupy this archive slot."));
          emptyRow.appendChild(emptyInfo);
          container.appendChild(emptyRow);
          return;
        }

        var pct = calculateCompletion(save);
        var row = make("div", "save-row");
        var info = make("div", "save-row-info");

        var head = make("div", "save-row-header");
        head.appendChild(make("span", "save-slot-badge", "SLOT 0" + num));
        head.appendChild(make("span", "save-survivor-name", save.survivorName));
        info.appendChild(head);

        info.appendChild(make("p", "save-chapter", save.chapter + " — " + (save.location || "Orchard")));

        var metrics = make("div", "save-metrics-grid");
        var mPct = make("span", "save-metric", "COMPLETION: ");
        mPct.appendChild(make("strong", "", pct + "%"));
        var mTime = make("span", "save-metric", "TIME PLAYED: ");
        mTime.appendChild(make("strong", "", formatPlaytime(save.playtimeSeconds)));
        var mDate = make("span", "save-metric", "LAST SAVED: ");
        mDate.appendChild(make("strong", "", formatDateTime(save.lastSaved)));
        metrics.appendChild(mPct);
        metrics.appendChild(mTime);
        metrics.appendChild(mDate);
        info.appendChild(metrics);

        var track = make("div", "save-progress-track");
        var fill = make("div", "save-progress-fill");
        fill.style.width = pct + "%";
        track.appendChild(fill);
        info.appendChild(track);

        var actions = make("div", "save-row-actions");
        var loadBtn = make("button", "btn-primary", "LOAD");
        loadBtn.type = "button";
        loadBtn.addEventListener("click", function () {
          el("load-game-modal").classList.add("hidden");
          launchSlot(save, false);
        });

        var delBtn = make("button", "btn-danger-outline", "DELETE");
        delBtn.type = "button";
        delBtn.addEventListener("click", function () {
          openConfirm(
            "DELETE SLOT 0" + num,
            "Permanently erase \"" + save.survivorName + "\" from local storage? This cannot be undone.",
            "DELETE",
            function () {
              delete state.saves[String(num)];
              writeJSON(STORAGE_KEYS.saves, state.saves);
              if (state.activeSlot && state.activeSlot.slot === num) {
                state.activeSlot = null;
              }
              renderLoadGameSlots();
              showToast("Deleted Save Slot 0" + num + ".");
            }
          );
        });

        actions.appendChild(loadBtn);
        actions.appendChild(delBtn);

        row.appendChild(info);
        row.appendChild(actions);
        container.appendChild(row);
      })(slotNum);
    }
  }

  function openLoadGameModal() {
    renderLoadGameSlots();
    el("load-game-modal").classList.remove("hidden");
  }

  function launchSlot(saveData, isNew) {
    state.activeSlot = saveData;
    state.currentInventory = Array.isArray(saveData.inventory) ? saveData.inventory.slice() : [];
    if (saveData.mapState) {
      state.currentMapState = saveData.mapState;
    }

    if (window.GameEngine && typeof (isNew ? window.GameEngine.startNewGame : window.GameEngine.loadGame) === "function") {
      enterGameplay(saveData);
      if (isNew) {
        window.GameEngine.startNewGame(saveData);
      } else {
        window.GameEngine.loadGame(saveData);
      }
      return;
    }

    // Graceful status before engine.js is attached
    showToast(
      (isNew ? "Created Slot 0" : "Prepared Slot 0") + saveData.slot + " (" + saveData.survivorName + "). Add engine.js to enter the 3D orchard."
    );
  }

  function saveActiveSlot(overrides) {
    if (!state.activeSlot) return null;
    if (overrides && typeof overrides === "object") {
      Object.assign(state.activeSlot, overrides);
    }
    state.activeSlot.lastSaved = new Date().toISOString();
    state.activeSlot.inventory = state.currentInventory.slice();
    state.activeSlot.mapState = state.currentMapState;
    state.saves[String(state.activeSlot.slot)] = state.activeSlot;
    writeJSON(STORAGE_KEYS.saves, state.saves);
    return state.activeSlot;
  }

  /* ========================================================================
     LIVE PLAYTIME TRACKER (HH:MM:SS)
     ======================================================================== */
  function startPlaytimeTimer() {
    stopPlaytimeTimer();
    state.playtimeTimerId = window.setInterval(function () {
      if (
        state.mode === "gameplay" &&
        !state.isPaused &&
        !state.isInventoryOpen &&
        !state.isPuzzleOpen &&
        !document.hidden &&
        state.activeSlot
      ) {
        state.activeSlot.playtimeSeconds = (Number(state.activeSlot.playtimeSeconds) || 0) + 1;
        var formatted = formatPlaytime(state.activeSlot.playtimeSeconds);
        el("hud-playtime-badge").textContent = formatted;
        el("pause-playtime").textContent = formatted;

        // Quiet autosave every 30 seconds of active play
        state.autosaveTickCounter += 1;
        if (state.autosaveTickCounter >= 30) {
          state.autosaveTickCounter = 0;
          saveActiveSlot();
        }
      }
    }, 1000);
  }

  function stopPlaytimeTimer() {
    if (state.playtimeTimerId !== null) {
      window.clearInterval(state.playtimeTimerId);
      state.playtimeTimerId = null;
    }
  }

  /* ========================================================================
     UPDATE LOGS RENDERER (changelog.js)
     ======================================================================== */
  function renderChangelog() {
    var list = el("changelog-list");
    list.textContent = "";
    var logs = Array.isArray(window.UPDATE_LOGS) ? window.UPDATE_LOGS : [];

    if (!logs.length) {
      list.appendChild(make("p", "modal-lead", "No update records found. Verify changelog.js is present in the same directory."));
      return;
    }

    for (var i = 0; i < logs.length; i++) {
      var entry = logs[i];
      var card = make("article", "changelog-entry");

      var meta = make("div", "changelog-meta");
      meta.appendChild(make("span", "version-badge", String(entry.version || "v0.0.0")));
      if (i === 0) {
        meta.appendChild(make("span", "latest-tag", "LATEST"));
      }
      meta.appendChild(make("span", "changelog-date", String(entry.date || "")));
      card.appendChild(meta);

      card.appendChild(make("h3", "changelog-title", String(entry.title || "Update")));

      if (Array.isArray(entry.changes) && entry.changes.length) {
        var ul = make("ul", "changelog-changes");
        for (var j = 0; j < entry.changes.length; j++) {
          ul.appendChild(make("li", "", String(entry.changes[j])));
        }
        card.appendChild(ul);
      }

      list.appendChild(card);
    }
  }

  function openChangelogModal() {
    renderChangelog();
    el("changelog-modal").classList.remove("hidden");
  }

  /* ========================================================================
     GAMEPLAY, PAUSE, INVENTORY & MAP
     ======================================================================== */
  function updateTouchVisibility() {
    var touchWrap = el("touch-controls");
    if (!touchWrap) return;
    var show = state.mode === "gameplay" && !state.isPaused && !state.isInventoryOpen && !state.isPuzzleOpen && isTouchActive();
    touchWrap.classList.toggle("hidden", !show);
  }

  function enterGameplay(slotData) {
    stopFallbackTitleScene();
    if (window.TitleScene && typeof window.TitleScene.pause === "function") {
      try { window.TitleScene.pause(); } catch (err) {}
    }

    state.mode = "gameplay";
    state.isPaused = false;
    state.isInventoryOpen = false;
    state.isPuzzleOpen = false;
    state.activeSlot = slotData || state.activeSlot;

    document.body.classList.remove("state-gate", "state-title");
    document.body.classList.add("state-gameplay");

    el("storage-gate-modal").classList.add("hidden");
    el("title-screen").classList.add("hidden");
    el("pause-modal").classList.add("hidden");
    el("gameplay-hud").classList.remove("hidden");

    if (state.activeSlot) {
      el("hud-playtime-badge").textContent = formatPlaytime(state.activeSlot.playtimeSeconds);
      setChapterBanner(state.activeSlot.chapter, state.activeSlot.location);
    }

    updateTouchVisibility();
    startPlaytimeTimer();
  }

  function returnToTitle() {
    if (state.activeSlot) {
      saveActiveSlot();
    }
    stopPlaytimeTimer();
    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch (err) {}
    }
    if (window.GameEngine && typeof window.GameEngine.returnToTitle === "function") {
      try { window.GameEngine.returnToTitle(); } catch (err) {}
    }

    state.mode = "title";
    state.isPaused = false;
    state.isInventoryOpen = false;
    state.isPuzzleOpen = false;

    document.body.classList.remove("state-gate", "state-gameplay");
    document.body.classList.add("state-title");

    el("gameplay-hud").classList.add("hidden");
    el("pause-modal").classList.add("hidden");
    el("inventory-modal").classList.add("hidden");
    el("puzzle-modal").classList.add("hidden");
    el("settings-modal").classList.add("hidden");
    el("title-screen").classList.remove("hidden");

    activateTitleBackdrop();
  }

  function togglePause(force) {
    if (state.mode !== "gameplay") return;
    var next = typeof force === "boolean" ? force : !state.isPaused;
    if (next === state.isPaused) return;

    state.isPaused = next;
    el("pause-modal").classList.toggle("hidden", !next);

    if (next) {
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch (err) {}
      }
      if (state.activeSlot) {
        el("pause-chapter").textContent = state.activeSlot.chapter;
        el("pause-completion").textContent = calculateCompletion(state.activeSlot) + "%";
        el("pause-playtime").textContent = formatPlaytime(state.activeSlot.playtimeSeconds);
      }
      if (window.GameEngine && typeof window.GameEngine.pauseGame === "function") {
        try { window.GameEngine.pauseGame(); } catch (err) {}
      }
    } else {
      el("settings-modal").classList.add("hidden");
      if (window.GameEngine && typeof window.GameEngine.resumeGame === "function") {
        try { window.GameEngine.resumeGame(); } catch (err) {}
      }
    }

    updateTouchVisibility();
  }

  function renderInventory() {
    var list = el("inventory-list");
    list.textContent = "";

    var items = state.currentInventory;
    if (!items.length) {
      list.appendChild(make("p", "modal-lead", "Satchel is empty."));
    } else {
      if (state.selectedInventoryIdx >= items.length) state.selectedInventoryIdx = 0;
      for (var i = 0; i < items.length; i++) {
        (function (idx, item) {
          var btn = make("button", "inventory-item-btn" + (idx === state.selectedInventoryIdx ? " selected" : ""));
          btn.type = "button";
          btn.appendChild(make("span", "", item.name || item.id));
          btn.appendChild(make("span", "tabular", item.qty > 1 ? "x" + item.qty : ""));
          btn.addEventListener("click", function () {
            state.selectedInventoryIdx = idx;
            renderInventory();
          });
          list.appendChild(btn);
        })(i, items[i]);
      }

      var sel = items[state.selectedInventoryIdx];
      el("inventory-detail-name").textContent = sel.name || sel.id;
      el("inventory-detail-desc").textContent = sel.desc || "";
      el("inventory-detail-meta").textContent = sel.meta || "";
    }

    var oilPct = state.activeSlot ? Math.round(state.activeSlot.lanternOil || 0) : 100;
    el("inventory-oil-val").textContent = oilPct + "%";
    el("inventory-oil-bar").style.width = Math.max(0, Math.min(100, oilPct)) + "%";

    // Render Orchard Map Grid
    var mapEl = el("inventory-map-grid");
    mapEl.textContent = "";
    var visited = state.currentMapState.visited || [];
    var locked = state.currentMapState.locked || [];
    var current = state.currentMapState.current || "";

    for (var s = 0; s < ORCHARD_SECTORS.length; s++) {
      var sec = ORCHARD_SECTORS[s];
      var cls = "map-sector";
      if (sec.id === current) cls += " is-current";
      else if (visited.indexOf(sec.id) !== -1) cls += " is-visited";
      else if (locked.indexOf(sec.id) !== -1) cls += " is-locked";
      mapEl.appendChild(make("div", cls, sec.label));
    }
  }

  function toggleInventory(force) {
    if (state.mode !== "gameplay" || state.isPaused || state.isPuzzleOpen) return;
    var next = typeof force === "boolean" ? force : !state.isInventoryOpen;
    state.isInventoryOpen = next;
    el("inventory-modal").classList.toggle("hidden", !next);

    if (next) {
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch (err) {}
      }
      renderInventory();
    }
    updateTouchVisibility();
  }

  function setChapterBanner(chapter, location) {
    var banner = el("hud-chapter-banner");
    el("hud-chapter-title").textContent = chapter || "PROLOGUE";
    el("hud-chapter-location").textContent = location || "";
    banner.classList.remove("hidden");
  }

  /* ========================================================================
     MULTI-TOUCH VIRTUAL CONTROLS (THUMBSTICK + DRAG LOOK + ACTION BUTTONS)
     ======================================================================== */
  function bindTouchControls() {
    var moveZone = el("touch-move-zone");
    var knob = el("touch-move-knob");
    var lookZone = el("touch-look-zone");
    var maxRadius = 42;

    function updateStick(clientX, clientY) {
      var rect = el("touch-move-base").getBoundingClientRect();
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      var dx = clientX - cx;
      var dy = clientY - cy;
      var dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }
      state.touch.moveX = dx / maxRadius;
      state.touch.moveY = dy / maxRadius;
      knob.style.transform = "translate3d(" + dx.toFixed(1) + "px, " + dy.toFixed(1) + "px, 0)";
    }

    function resetStick() {
      state.touch.moveTouchId = null;
      state.touch.moveX = 0;
      state.touch.moveY = 0;
      knob.style.transform = "translate3d(0, 0, 0)";
    }

    moveZone.addEventListener("touchstart", function (e) {
      if (state.touch.moveTouchId !== null) return;
      var t = e.changedTouches[0];
      if (!t) return;
      state.touch.moveTouchId = t.identifier;
      updateStick(t.clientX, t.clientY);
      e.preventDefault();
    }, { passive: false });

    moveZone.addEventListener("touchmove", function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === state.touch.moveTouchId) {
          updateStick(t.clientX, t.clientY);
          e.preventDefault();
          break;
        }
      }
    }, { passive: false });

    moveZone.addEventListener("touchend", function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === state.touch.moveTouchId) {
          resetStick();
          break;
        }
      }
    });
    moveZone.addEventListener("touchcancel", resetStick);

    lookZone.addEventListener("touchstart", function (e) {
      if (state.touch.lookTouchId !== null) return;
      var t = e.changedTouches[0];
      if (!t) return;
      state.touch.lookTouchId = t.identifier;
      state.touch.lookLastX = t.clientX;
      state.touch.lookLastY = t.clientY;
      e.preventDefault();
    }, { passive: false });

    lookZone.addEventListener("touchmove", function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === state.touch.lookTouchId) {
          var dx = t.clientX - state.touch.lookLastX;
          var dy = t.clientY - state.touch.lookLastY;
          state.touch.lookLastX = t.clientX;
          state.touch.lookLastY = t.clientY;
          state.touch.lookDX += dx;
          state.touch.lookDY += dy;
          e.preventDefault();
          break;
        }
      }
    }, { passive: false });

    lookZone.addEventListener("touchend", function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === state.touch.lookTouchId) {
          state.touch.lookTouchId = null;
          break;
        }
      }
    });
    lookZone.addEventListener("touchcancel", function () {
      state.touch.lookTouchId = null;
    });

    function emitAction(actionName, active) {
      try {
        window.dispatchEvent(new CustomEvent("paleorchard:touch-action", {
          detail: { action: actionName, active: active }
        }));
      } catch (err) {}
    }

    el("touch-btn-interact").addEventListener("click", function () { emitAction("interact", true); });
    el("touch-btn-lantern").addEventListener("click", function () { emitAction("lantern", true); });
    el("touch-btn-skill").addEventListener("click", function () { emitAction("skillcheck", true); });
    el("touch-btn-bag").addEventListener("click", function () { toggleInventory(); });
    el("touch-btn-pause").addEventListener("click", function () { togglePause(true); });

    el("touch-btn-crouch").addEventListener("click", function () {
      state.touch.crouched = !state.touch.crouched;
      this.classList.toggle("is-active", state.touch.crouched);
      emitAction("crouch", state.touch.crouched);
    });

    var sprintBtn = el("touch-btn-sprint");
    sprintBtn.addEventListener("touchstart", function (e) {
      e.preventDefault();
      state.touch.sprinting = true;
      this.classList.add("is-active");
      emitAction("sprint", true);
    }, { passive: false });
    sprintBtn.addEventListener("touchend", function () {
      state.touch.sprinting = false;
      this.classList.remove("is-active");
      emitAction("sprint", false);
    });

    var dragBtn = el("touch-btn-drag");
    dragBtn.addEventListener("touchstart", function (e) {
      e.preventDefault();
      state.touch.dragging = true;
      this.classList.add("is-active");
      emitAction("drag", true);
    }, { passive: false });
    dragBtn.addEventListener("touchend", function () {
      state.touch.dragging = false;
      this.classList.remove("is-active");
      emitAction("drag", false);
    });
  }

  /* ========================================================================
     ATMOSPHERIC FALLBACK TITLE SCENE (Canvas 2D)
     Drifts through twilight wind-swaying grass toward a brooding sky,
     twisted dead orchard tree, and antlered wicker-and-bone effigy
     silhouetted against distant lightning. Hands off seamlessly the instant
     engine.js registers window.TitleScene.
     ======================================================================== */
  var fallbackCanvas = null;
  var fallbackCtx = null;
  var fallbackGrass = [];
  var fallbackLightning = 0;
  var fallbackNextFlash = 3.2;
  var fallbackTime = 0;
  var fallbackLastTs = 0;

  function initFallbackGrass() {
    fallbackGrass = [];
    var count = 135;
    for (var i = 0; i < count; i++) {
      fallbackGrass.push({
        x: Math.random(),
        h: 0.14 + Math.random() * 0.24,
        w: 1.5 + Math.random() * 2.8,
        lean: (Math.random() - 0.5) * 0.28,
        phase: Math.random() * Math.PI * 2,
        layer: Math.random() > 0.45 ? 1 : 0
      });
    }
  }

  function resizeFallbackCanvas() {
    fallbackCanvas = el("game-canvas");
    if (!fallbackCanvas) return;
    var scale = parseFloat(state.settings.resolution) || 1.0;
    var w = Math.max(160, Math.floor(window.innerWidth * scale));
    var h = Math.max(90, Math.floor(window.innerHeight * scale));
    fallbackCanvas.width = w;
    fallbackCanvas.height = h;
    fallbackCtx = fallbackCanvas.getContext("2d");
  }

  function drawOrchardTree(ctx, w, h, driftX, sway) {
    var baseX = w * 0.72 + driftX * 0.35;
    var baseY = h * 0.88;
    ctx.save();
    ctx.strokeStyle = "#08090d";
    ctx.lineCap = "round";

    // Twisted trunk
    ctx.lineWidth = Math.max(3, w * 0.016);
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.bezierCurveTo(baseX - w * 0.02, h * 0.68, baseX + w * 0.028, h * 0.52, baseX - w * 0.012 + sway * 1.5, h * 0.36);
    ctx.stroke();

    // Knotted branches
    var branches = [
      [baseX + w * 0.004, h * 0.58, baseX - w * 0.09, h * 0.44, baseX - w * 0.17, h * 0.38],
      [baseX + w * 0.005, h * 0.52, baseX + w * 0.1, h * 0.38, baseX + w * 0.16, h * 0.28],
      [baseX - w * 0.008, h * 0.42, baseX - w * 0.07, h * 0.28, baseX - w * 0.13, h * 0.21],
      [baseX - w * 0.009, h * 0.39, baseX + w * 0.04, h * 0.25, baseX + w * 0.09, h * 0.16],
      [baseX - w * 0.11, h * 0.42, baseX - w * 0.16, h * 0.31, baseX - w * 0.2, h * 0.27],
      [baseX + w * 0.1, h * 0.38, baseX + w * 0.14, h * 0.31, baseX + w * 0.19, h * 0.32]
    ];
    for (var i = 0; i < branches.length; i++) {
      var b = branches[i];
      ctx.lineWidth = Math.max(1, w * (i < 4 ? 0.006 : 0.003));
      ctx.beginPath();
      ctx.moveTo(b[0], b[1]);
      ctx.quadraticCurveTo(b[2] + sway * 1.4, b[3], b[4] + sway * 2.1, b[5]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawAntleredEffigy(ctx, w, h, driftX, sway) {
    var cx = w * 0.48 + driftX * 0.52;
    var baseY = h * 0.87;
    var height = h * 0.44;
    var headY = baseY - height * 0.78;
    var shoulderY = baseY - height * 0.62;
    var torsoW = w * 0.032;

    ctx.save();
    ctx.strokeStyle = "#06070a";
    ctx.fillStyle = "#06070a";
    ctx.lineCap = "round";

    // Tall central stake & crossbeam
    ctx.lineWidth = Math.max(2, w * 0.0065);
    ctx.beginPath();
    ctx.moveTo(cx, baseY);
    ctx.lineTo(cx + sway * 0.4, headY + height * 0.08);
    ctx.stroke();

    ctx.lineWidth = Math.max(2, w * 0.005);
    ctx.beginPath();
    ctx.moveTo(cx - torsoW * 2.4, shoulderY + height * 0.03);
    ctx.lineTo(cx + torsoW * 2.4, shoulderY - height * 0.01);
    ctx.stroke();

    // Wicker ribcage silhouette
    ctx.beginPath();
    ctx.moveTo(cx - torsoW * 1.05, shoulderY);
    ctx.lineTo(cx + torsoW * 1.05, shoulderY);
    ctx.lineTo(cx + torsoW * 0.52, baseY - height * 0.25);
    ctx.lineTo(cx - torsoW * 0.52, baseY - height * 0.25);
    ctx.closePath();
    ctx.fill();

    // Subtle lightning edge rim on skull/wicker
    if (fallbackLightning > 0.08) {
      ctx.strokeStyle = "rgba(210, 224, 248, " + (fallbackLightning * 0.55).toFixed(2) + ")";
      ctx.lineWidth = Math.max(1, w * 0.0018);
      ctx.stroke();
      ctx.strokeStyle = "#06070a";
    }

    // Bone mask / head silhouette
    ctx.beginPath();
    ctx.ellipse(cx + sway * 0.45, headY, torsoW * 0.58, height * 0.095, 0, 0, Math.PI * 2);
    ctx.fill();

    // Towering branching antlers
    var antlerBaseY = headY - height * 0.04;
    var side;
    for (side = -1; side <= 1; side += 2) {
      ctx.lineWidth = Math.max(1.5, w * 0.004);
      ctx.beginPath();
      ctx.moveTo(cx + side * torsoW * 0.22 + sway * 0.45, antlerBaseY);
      ctx.bezierCurveTo(
        cx + side * torsoW * 1.5, antlerBaseY - height * 0.14,
        cx + side * torsoW * 2.3, antlerBaseY - height * 0.26,
        cx + side * torsoW * 2.9 + sway * 0.9, antlerBaseY - height * 0.36
      );
      ctx.stroke();

      // Secondary antler tines
      ctx.lineWidth = Math.max(1, w * 0.0024);
      var tineStarts = [
        [0.95, 0.09, 1.4, 0.24],
        [1.75, 0.19, 1.45, 0.34],
        [2.25, 0.25, 3.1, 0.29]
      ];
      for (var t = 0; t < tineStarts.length; t++) {
        var ts = tineStarts[t];
        ctx.beginPath();
        ctx.moveTo(cx + side * torsoW * ts[0], antlerBaseY - height * ts[1]);
        ctx.lineTo(cx + side * torsoW * ts[2] + sway * 0.8, antlerBaseY - height * ts[3]);
        ctx.stroke();
      }
    }

    // Hanging wicker bundles off crossbeam
    ctx.lineWidth = Math.max(1, w * 0.0016);
    for (var hIdx = -2; hIdx <= 2; hIdx++) {
      if (hIdx === 0) continue;
      var hx = cx + hIdx * torsoW * 0.95;
      var hy = shoulderY + height * 0.015;
      var drop = height * (0.09 + Math.abs(hIdx) * 0.02);
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx + sway * (1.2 + Math.abs(hIdx) * 0.25), hy + drop);
      ctx.stroke();
    }

    ctx.restore();
  }

  function renderFallbackFrame(ts) {
    if (!state.fallbackRunning) return;
    if (!fallbackLastTs) fallbackLastTs = ts;
    var dt = Math.min(0.05, (ts - fallbackLastTs) / 1000);
    fallbackLastTs = ts;
    fallbackTime += dt;

    // Distant lightning scheduling
    fallbackNextFlash -= dt;
    if (fallbackNextFlash <= 0) {
      fallbackLightning = 0.85 + Math.random() * 0.25;
      fallbackNextFlash = 5.5 + Math.random() * 7.5;
    } else {
      fallbackLightning = Math.max(0, fallbackLightning - dt * 2.4);
    }
    var flashEl = el("fx-lightning");
    if (flashEl) {
      flashEl.style.opacity = (fallbackLightning * 0.72).toFixed(3);
    }

    var ctx = fallbackCtx;
    var w = fallbackCanvas.width;
    var h = fallbackCanvas.height;

    // Stormy twilight sky gradient
    var sky = ctx.createLinearGradient(0, 0, 0, h);
    var lit = fallbackLightning * 42;
    sky.addColorStop(0, "rgb(" + Math.round(12 + lit * 0.7) + "," + Math.round(15 + lit * 0.8) + "," + Math.round(24 + lit) + ")");
    sky.addColorStop(0.55, "rgb(" + Math.round(30 + lit) + "," + Math.round(35 + lit) + "," + Math.round(48 + lit * 1.1) + ")");
    sky.addColorStop(0.84, "rgb(" + Math.round(44 + lit * 0.7) + "," + Math.round(42 + lit * 0.65) + "," + Math.round(48 + lit * 0.6) + ")");
    sky.addColorStop(1, "#08090c");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Brooding storm clouds drifting slowly
    var cloudDrift = (fallbackTime * w * 0.008) % (w * 1.4);
    ctx.save();
    for (var c = 0; c < 6; c++) {
      var cx = ((c * w * 0.28 + cloudDrift) % (w * 1.4)) - w * 0.2;
      var cy = h * (0.14 + (c % 3) * 0.1);
      var grad = ctx.createRadialGradient(cx, cy, w * 0.02, cx, cy, w * 0.24);
      grad.addColorStop(0, "rgba(8, 10, 15, 0.56)");
      grad.addColorStop(1, "rgba(8, 10, 15, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(cx - w * 0.24, cy - h * 0.2, w * 0.48, h * 0.4);
    }
    ctx.restore();

    // Subtle slow camera parallax drift
    var driftX = Math.sin(fallbackTime * 0.22) * w * 0.028;
    var sway = Math.sin(fallbackTime * 1.35) * w * 0.004;

    // Distant rolling ridge
    ctx.fillStyle = "#0f1218";
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.74);
    ctx.quadraticCurveTo(w * 0.26 + driftX * 0.12, h * 0.67, w * 0.54 + driftX * 0.12, h * 0.74);
    ctx.quadraticCurveTo(w * 0.8 + driftX * 0.12, h * 0.79, w, h * 0.7);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Silhouetted dead orchard tree + towering antlered effigy
    drawOrchardTree(ctx, w, h, driftX, sway);
    drawAntleredEffigy(ctx, w, h, driftX, sway);

    // Horizon mist band separating effigy base from foreground grass
    var fog = ctx.createLinearGradient(0, h * 0.64, 0, h * 0.96);
    fog.addColorStop(0, "rgba(170, 180, 198, 0)");
    fog.addColorStop(0.55, "rgba(130, 138, 152, " + (0.14 + fallbackLightning * 0.12).toFixed(3) + ")");
    fog.addColorStop(1, "rgba(6, 7, 10, 0.95)");
    ctx.fillStyle = fog;
    ctx.fillRect(0, h * 0.62, w, h * 0.38);

    // Wind-swaying foreground twilight grass blades
    for (var g = 0; g < fallbackGrass.length; g++) {
      var blade = fallbackGrass[g];
      var gx = ((blade.x * w * 1.2 + driftX * (blade.layer ? 1.15 : 0.75)) % (w * 1.2)) - w * 0.1;
      var bh = blade.h * h;
      var bend = (Math.sin(fallbackTime * 1.85 + blade.phase) * 0.032 + blade.lean) * w;
      ctx.strokeStyle = blade.layer ? "#050608" : "#0e1116";
      ctx.lineWidth = Math.max(1, blade.w * (w / 1280));
      ctx.beginPath();
      ctx.moveTo(gx, h + 4);
      ctx.quadraticCurveTo(gx + bend * 0.35, h - bh * 0.52, gx + bend, h - bh);
      ctx.stroke();
    }

    state.fallbackRafId = window.requestAnimationFrame(renderFallbackFrame);
  }

  function startFallbackTitleScene() {
    if (state.fallbackRunning) return;
    if (!fallbackGrass.length) initFallbackGrass();
    resizeFallbackCanvas();
    state.fallbackRunning = true;
    fallbackLastTs = 0;
    state.fallbackRafId = window.requestAnimationFrame(renderFallbackFrame);
    el("title-engine-status-text").textContent = "TWILIGHT VIEW";
  }

  function stopFallbackTitleScene() {
    state.fallbackRunning = false;
    if (state.fallbackRafId !== null) {
      window.cancelAnimationFrame(state.fallbackRafId);
      state.fallbackRafId = null;
    }
    var flashEl = el("fx-lightning");
    if (flashEl) flashEl.style.opacity = "0";
  }

  function activateTitleBackdrop() {
    if (window.TitleScene && typeof window.TitleScene.start === "function") {
      stopFallbackTitleScene();
      el("title-engine-status-text").textContent = "LIVE 3D SCENE";
      try {
        if (typeof window.TitleScene.init === "function") {
          window.TitleScene.init(el("game-canvas"));
        }
        if (typeof window.TitleScene.onSettingsChange === "function") {
          window.TitleScene.onSettingsChange(Object.assign({}, state.settings));
        }
        window.TitleScene.start();
      } catch (err) {
        startFallbackTitleScene();
      }
    } else {
      startFallbackTitleScene();
    }
  }

  /* ========================================================================
     FIRST-LAUNCH LOCAL STORAGE GATE & PROFILE BADGE
     ======================================================================== */
  function updateProfileBadge() {
    var name = state.gateData && state.gateData.survivorName
      ? state.gateData.survivorName
      : "UNNAMED";
    el("title-profile-name").textContent = name.toUpperCase();
  }

  function enterTitleScreen() {
    state.mode = "title";
    document.body.classList.remove("state-gate", "state-gameplay");
    document.body.classList.add("state-title");
    el("storage-gate-modal").classList.add("hidden");
    el("title-screen").classList.remove("hidden");
    updateProfileBadge();
    activateTitleBackdrop();
  }

  function bindGateEvents() {
    el("gate-storage-warning").classList.toggle("hidden", storageAvailable);

    el("gate-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = el("gate-name-input");
      var err = el("gate-name-error");
      var name = sanitizeName(input.value);

      if (!name) {
        err.textContent = "Please enter a Survivor Name to continue.";
        err.classList.remove("hidden");
        input.focus();
        return;
      }

      err.classList.add("hidden");
      state.gateData = {
        accepted: true,
        survivorName: name,
        acceptedAt: new Date().toISOString()
      };
      writeJSON(STORAGE_KEYS.gate, state.gateData);
      enterTitleScreen();
      showToast("Welcome, " + name + ". Local archive active.");
    });

    el("title-profile-btn").addEventListener("click", function () {
      var input = el("gate-name-input");
      input.value = state.gateData.survivorName || "";
      el("gate-name-error").classList.add("hidden");
      el("storage-gate-modal").classList.remove("hidden");
      input.focus();
    });
  }

  /* ========================================================================
     CORE EVENT WIRING
     ======================================================================== */
  function bindGlobalEvents() {
    // Title screen main buttons
    el("btn-new-game").addEventListener("click", openNewGameModal);
    el("btn-load-game").addEventListener("click", openLoadGameModal);
    el("btn-settings").addEventListener("click", function () {
      openSettingsModal("title", "graphics");
    });
    el("btn-changelog").addEventListener("click", openChangelogModal);

    // New game confirm
    el("btn-confirm-new-game").addEventListener("click", confirmStartNewGame);
    el("new-game-name-input").addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        confirmStartNewGame();
      }
    });

    // Generic modal close buttons
    var closeBtns = document.querySelectorAll("[data-close-modal]");
    for (var i = 0; i < closeBtns.length; i++) {
      closeBtns[i].addEventListener("click", function () {
        var targetId = this.getAttribute("data-close-modal");
        var modal = el(targetId);
        if (modal) modal.classList.add("hidden");
        if (targetId === "inventory-modal") {
          state.isInventoryOpen = false;
          updateTouchVisibility();
        }
      });
    }

    // Confirm modal actions
    el("btn-confirm-no").addEventListener("click", closeConfirm);
    el("btn-confirm-yes").addEventListener("click", function () {
      var cb = state.confirmCallback;
      closeConfirm();
      if (cb) cb();
    });

    // Pause menu buttons
    el("hud-pause-btn").addEventListener("click", function () { togglePause(true); });
    el("btn-pause-resume").addEventListener("click", function () { togglePause(false); });
    el("btn-pause-save").addEventListener("click", function () {
      if (saveActiveSlot()) {
        el("pause-completion").textContent = calculateCompletion(state.activeSlot) + "%";
        showToast("Record saved — Slot 0" + state.activeSlot.slot + ".");
      }
    });
    el("btn-pause-settings").addEventListener("click", function () {
      openSettingsModal("pause", "graphics");
    });
    el("btn-pause-controls").addEventListener("click", function () {
      openSettingsModal("pause", "guide");
    });
    el("btn-pause-title").addEventListener("click", function () {
      openConfirm(
        "RETURN TO TITLE",
        "Your current playtime and inventory progress will be saved locally before leaving the orchard.",
        "EXIT",
        returnToTitle
      );
    });

    // Puzzle close button
    el("btn-close-puzzle").addEventListener("click", function () {
      closePuzzleModal();
    });

    // Keyboard shortcuts (Escape / Tab)
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        if (!el("confirm-modal").classList.contains("hidden")) {
          closeConfirm();
          return;
        }
        if (!el("settings-modal").classList.contains("hidden")) {
          closeSettingsModal();
          return;
        }
        if (!el("changelog-modal").classList.contains("hidden")) {
          el("changelog-modal").classList.add("hidden");
          return;
        }
        if (!el("new-game-modal").classList.contains("hidden")) {
          el("new-game-modal").classList.add("hidden");
          return;
        }
        if (!el("load-game-modal").classList.contains("hidden")) {
          el("load-game-modal").classList.add("hidden");
          return;
        }
        if (state.isPuzzleOpen) {
          closePuzzleModal();
          return;
        }
        if (state.isInventoryOpen) {
          toggleInventory(false);
          return;
        }
        if (state.mode === "gameplay") {
          togglePause();
        }
      } else if (e.key === "Tab" && state.mode === "gameplay") {
        e.preventDefault();
        toggleInventory();
      }
    });

    // Window resize sync
    window.addEventListener("resize", function () {
      if (state.fallbackRunning) {
        resizeFallbackCanvas();
      }
      updateTouchVisibility();
    });

    // If engine.js registers window.TitleScene after ui.js boots
    window.addEventListener("paleorchard:titlescene-ready", function () {
      if (state.mode === "title") {
        activateTitleBackdrop();
      }
    });

    // Save automatically on tab close / hide during active play
    document.addEventListener("visibilitychange", function () {
      if (document.hidden && state.mode === "gameplay" && state.activeSlot) {
        saveActiveSlot();
      }
    });
    window.addEventListener("beforeunload", function () {
      if (state.mode === "gameplay" && state.activeSlot) {
        saveActiveSlot();
      }
    });
  }

  /* ========================================================================
     PUZZLE MODAL HELPERS (FOR engine.js)
     ======================================================================== */
  function openPuzzleModal(config) {
    if (!config) return;
    state.isPuzzleOpen = true;
    el("puzzle-title").textContent = config.title || "LOCK MECHANISM";
    el("puzzle-subtitle").textContent = config.subtitle || "INSPECT";
    var body = el("puzzle-body");
    body.textContent = "";
    if (config.contentNode) {
      body.appendChild(config.contentNode);
    }
    el("puzzle-modal").classList.remove("hidden");
    updateTouchVisibility();
  }

  function closePuzzleModal() {
    state.isPuzzleOpen = false;
    el("puzzle-modal").classList.add("hidden");
    updateTouchVisibility();
    try {
      window.dispatchEvent(new CustomEvent("paleorchard:puzzle-closed"));
    } catch (err) {}
  }

  /* ========================================================================
     PUBLIC API FOR engine.js / world.js / audio.js / puzzles.js
     ======================================================================== */
  window.PaleOrchardUI = {
    getSettings: function () { return Object.assign({}, state.settings); },
    getActiveSave: function () { return state.activeSlot; },
    getAllSaves: function () { return state.saves; },
    calculateCompletion: calculateCompletion,
    formatPlaytime: formatPlaytime,
    saveActiveSlot: saveActiveSlot,
    isTouchActive: isTouchActive,
    isModalOpen: function () {
      return state.isPaused || state.isInventoryOpen || state.isPuzzleOpen ||
        !el("settings-modal").classList.contains("hidden") ||
        !el("confirm-modal").classList.contains("hidden");
    },

    recordDiscovery: function (kind, id) {
      if (!state.activeSlot || !id) return 0;
      var s = state.activeSlot;
      if (kind === "item") s.discoveredItems = uniqueArray((s.discoveredItems || []).concat([id]));
      if (kind === "gate") s.unlockedGates = uniqueArray((s.unlockedGates || []).concat([id]));
      if (kind === "puzzle") s.puzzlesSolved = uniqueArray((s.puzzlesSolved || []).concat([id]));
      if (kind === "ending") {
        s.endingsUnlocked = uniqueArray((s.endingsUnlocked || []).concat([id]));
        state.globalEndings = uniqueArray((state.globalEndings || []).concat([id]));
        writeJSON(STORAGE_KEYS.endings, state.globalEndings);
      }
      saveActiveSlot();
      return calculateCompletion(s);
    },

    enterGameplay: enterGameplay,
    returnToTitle: returnToTitle,
    togglePause: togglePause,
    toggleInventory: toggleInventory,
    openSettings: openSettingsModal,
    openPuzzleModal: openPuzzleModal,
    closePuzzleModal: closePuzzleModal,
    openConfirm: openConfirm,
    showToast: showToast,
    setChapterBanner: setChapterBanner,

    showSubtitle: function (text, durationMs) {
      var bar = el("subtitle-bar");
      if (!text) {
        bar.classList.add("hidden");
        return;
      }
      bar.textContent = text;
      bar.classList.remove("hidden");
      window.clearTimeout(bar._t);
      if (durationMs && durationMs > 0) {
        bar._t = window.setTimeout(function () {
          bar.classList.add("hidden");
        }, durationMs);
      }
    },

    setInteractionPrompt: function (text, mode, keyLabel) {
      var prompt = el("hud-interact-prompt");
      var reticle = el("hud-reticle");
      var dragBtn = el("touch-btn-drag");
      reticle.classList.toggle("is-interactive", mode === "interact");
      reticle.classList.toggle("is-dragging", mode === "drag");
      dragBtn.classList.toggle("hidden", mode !== "drag" && mode !== "draggable");

      if (!text) {
        prompt.classList.add("hidden");
        return;
      }
      el("hud-interact-key").textContent = keyLabel || (mode === "drag" ? "HOLD LMB" : "E");
      el("hud-interact-text").textContent = text;
      prompt.classList.remove("hidden");
    },

    updateHud: function (metrics) {
      if (!metrics) return;
      if (typeof metrics.oil === "number") {
        var oil = Math.max(0, Math.min(100, metrics.oil));
        el("hud-oil-fill").style.width = oil + "%";
        el("hud-oil-text").textContent = Math.round(oil) + "%";
        if (state.activeSlot) state.activeSlot.lanternOil = oil;
      }
      if (typeof metrics.composure === "number") {
        var comp = Math.max(0, Math.min(100, metrics.composure));
        el("hud-composure-fill").style.width = comp + "%";
        el("fx-damage-edge").style.opacity = comp < 45 ? ((45 - comp) / 55).toFixed(2) : "0";
        if (state.activeSlot) state.activeSlot.composure = comp;
      }
      if (typeof metrics.stamina === "number") {
        var stam = Math.max(0, Math.min(100, metrics.stamina));
        el("hud-stamina-fill").style.width = stam + "%";
      }
      if (typeof metrics.crouched === "boolean") {
        el("hud-stealth-badge").classList.toggle("hidden", !metrics.crouched);
      }
      if (typeof metrics.lanternOn === "boolean") {
        el("hud-lantern-badge").textContent = metrics.lanternOn ? "LANTERN ON" : "LANTERN OFF";
      }
      if (typeof metrics.lightning === "number") {
        el("fx-lightning").style.opacity = Math.max(0, Math.min(1, metrics.lightning)).toFixed(3);
      }
    },

    setSkillCheckUI: function (opts) {
      var overlay = el("skill-check-overlay");
      var touchSkill = el("touch-btn-skill");
      if (!opts || !opts.visible) {
        overlay.classList.add("hidden");
        touchSkill.classList.add("hidden");
        return;
      }
      overlay.classList.remove("hidden");
      touchSkill.classList.remove("hidden");

      if (typeof opts.angle === "number") {
        el("skill-check-needle").style.transform = "rotate(" + opts.angle + "deg)";
      }
      if (typeof opts.targetStart === "number" && typeof opts.targetSize === "number") {
        var circumference = 2 * Math.PI * 62;
        var arcLen = (opts.targetSize / 360) * circumference;
        var offset = -(opts.targetStart / 360) * circumference;
        var zone = el("skill-check-zone");
        zone.setAttribute("stroke-dasharray", arcLen.toFixed(1) + " " + circumference.toFixed(1));
        zone.setAttribute("stroke-dashoffset", offset.toFixed(1));
      }
      if (typeof opts.feedback === "string") {
        el("skill-check-feedback").textContent = opts.feedback;
      }
      el("skill-check-key").textContent = isTouchActive() ? "TAP" : "SPACE";
    },

    updateInventory: function (items, mapState) {
      if (Array.isArray(items)) state.currentInventory = items.slice();
      if (mapState) state.currentMapState = mapState;
      if (state.isInventoryOpen) renderInventory();
    },

    getTouchState: function () {
      return {
        moveX: state.touch.moveX,
        moveY: state.touch.moveY,
        sprinting: state.touch.sprinting,
        crouched: state.touch.crouched,
        dragging: state.touch.dragging
      };
    },

    consumeTouchLook: function () {
      var dx = state.touch.lookDX;
      var dy = state.touch.lookDY;
      state.touch.lookDX = 0;
      state.touch.lookDY = 0;
      return { dx: dx, dy: dy };
    }
  };

  /* ========================================================================
     BOOTSTRAP
     ======================================================================== */
  document.addEventListener("DOMContentLoaded", function () {
    applySettings(state.settings, false, false);
    bindGateEvents();
    bindSettingsEvents();
    bindGlobalEvents();
    bindTouchControls();

    // First-launch gate check
    if (state.gateData && state.gateData.accepted && state.gateData.survivorName) {
      enterTitleScreen();
    } else {
      state.mode = "gate";
      document.body.classList.add("state-gate");
      el("storage-gate-modal").classList.remove("hidden");
      startFallbackTitleScene();
      window.setTimeout(function () {
        el("gate-name-input").focus();
      }, 60);
    }
  });
})();
