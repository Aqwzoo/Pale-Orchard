/**
 * PALE ORCHARD — gameplay.js
 * ============================================================================
 * Complete 40-Minute Psychological Horror Campaign Controller
 * Connects engine.js, world.js, audio.js, and ui.js with zero shortcuts:
 *
 *   1. Classic RE Lock & Key Progression + Full Slot/Grid Inventory (Tab / Bag)
 *      - Inspect items with procedural canvas thumbnails & descriptions
 *      - Combine recipes (Medallion Halves, Oil Can + Fuel Drum, Match + Striker)
 *      - Use key items on matching nearby locks
 *      - Iron Crowbar, Rusted Skeleton Key, Brass Valve Wheel, 14 Lore Notes
 *        & Cassette Transcripts contributing to live % Completion
 *   2. Tactile World Dragging Mechanics
 *      - Two Mossy Boulders -> Ritual Clearing Pressure Slabs
 *      - Two Timber Planks -> Ranger Cabin Door / Window Barricades
 *      - Burnt Fuse removal, 2 Fresh Copper Fuses -> Generator Slots,
 *        Heavy Red Fuel Can -> Greenhouse Exterior Floodlight Bay
 *   3. Shrinking-Ring Skill Checks (Good Arc + White Great Sliver)
 *      - Padlock picking, Generator hotwiring, Damp Match lantern relight,
 *        Silent Breathing Checks inside tall grass & cabin hiding closets
 *   4. Weeping-Angel + Stalker Hybrid AI, Capture Sequence & Silent Checkpoints
 *      - Antlered Wicker Effigies freeze inside lit camera frustum; sprint
 *        behind your back, in lightning blinks, or when the lantern is out
 *      - The Harvester actively patrols & hunts by sound/beam in Acts 2 & 3
 *      - First-person capture lunge + shadow-static blackout + silent
 *        localStorage auto-checkpoints (zero UI "Checkpoint Saved" indicators)
 *   5. All 5 Playable/Cinematic Endings & Live Save-Slot Stat Sync
 *      - playtimeSeconds, completionPercent, unlockedEndings, currentObjective
 *
 * Zero ES modules, zero build step, 100% file:// compatible.
 * Public API: window.PaleOrchardGameplay
 * ============================================================================
 */

(function () {
  "use strict";

  /* ========================================================================
     CONSTANTS & COMPLETION SCHEMA
     ======================================================================== */
  var TOTAL_NOTES = 14;
  var TOTAL_ENDINGS = 5;
  var CHECKPOINT_KEY_PREFIX = "pale_orchard_cp_";
  var SAVE_SYNC_INTERVAL = 2.0;

  var COMBINE_RECIPES = [
    {
      a: "medallion_left",
      b: "medallion_right",
      consumeA: true,
      consumeB: true,
      result: {
        id: "complete_sun_medallion",
        name: "Complete Silver Sun Medallion",
        qty: 1,
        desc: "Both weathered sun halves snap together cleanly on a hidden brass dovetail. Faint star marks ring the rim.",
        meta: "Relic — Ritual Clearing Pedestal"
      },
      toast: "Combined into the Complete Silver Sun Medallion!"
    },
    {
      a: "empty_oil_can",
      b: "fuel_drum",
      consumeA: false,
      consumeB: true,
      result: {
        id: "filled_oil_can",
        name: "Filled Oil Can",
        qty: 1,
        desc: "Heavy brass reserve can brimming with lamp kerosene. Use it to top up your Oil Lantern.",
        meta: "Consumable — Refills +75% Oil"
      },
      toast: "Filled Oil Can from the Fuel Drum!",
      onCombine: function () {
        refillLanternSafe(30);
      }
    },
    {
      a: "damp_match",
      b: "matchbox_striker",
      consumeA: false,
      consumeB: false,
      result: {
        id: "dry_match_bundle",
        name: "Waxed Match Bundle",
        qty: 1,
        desc: "Dry phosphorus matches tucked against a sandpaper strip. Reliable for relighting the lantern in fog.",
        meta: "Tool — Faster Match Skill Check"
      },
      toast: "Paired the damp match with the dry striker strip!"
    }
  ];

  /* 14 Distinct Lore Notes & Cassette Transcripts across the 6 Landmarks */
  var LORE_NOTES = [
    {
      id: "note_01_caretaker_warning",
      title: "Trailhead Dispatch #01",
      subtitle: "WEATHERED BULLETIN",
      occult: false,
      x: 2.8, y: 0.9, z: 112.0,
      lines: [
        "Orchard Maintenance Log — November 2.",
        "Storm drains north of the well are backing up. We bolted the old Root Cellar hatch and moved spare fuses to the Cabin supply crate.",
        "Do not walk the rows alone once fog drops below the lowest apple boughs."
      ]
    },
    {
      id: "note_02_shed_crowbar_tag",
      title: "Tool Shed Inventory Slip",
      subtitle: "GREENHOUSE ANNEX",
      occult: false,
      x: 64.2, y: 0.95, z: 24.4,
      lines: [
        "Left the heavy Iron Crowbar inside the exterior shed beside an empty brass oil can.",
        "If the Ranger Cabin front door jams in the rain, pry the east boarded window—just watch the nails so they don't echo."
      ]
    },
    {
      id: "note_03_well_chalk",
      title: "Dry Well Scrap",
      subtitle: "CLARA'S HANDWRITING",
      occult: false,
      x: -2.0, y: 0.92, z: 46.8,
      lines: [
        "Brother — if you reached the well, listen closely. The antlered wicker figures aren't blowing in the wind.",
        "As long as my brass lantern beam stays on them, they freeze dead still. Turn away, and you hear twigs snapping right behind your heels."
      ]
    },
    {
      id: "note_04_bridge_tape",
      title: "Cassette Transcript A",
      subtitle: "FOUND AT CREEK BRIDGE",
      occult: false,
      x: -44.2, y: 1.05, z: 37.6,
      lines: [
        "[Tape hiss — distant creek rushing.]",
        "\"Recording four. The groundskeeper insisted tall grass keeps the Harvester from tracking lantern heat. Crouch low. Hold your breath when the shadow drifts past.\"",
        "[Sharp click as the tape stops.]"
      ]
    },
    {
      id: "note_05_porch_manifest",
      title: "Cabin Porch Memo",
      subtitle: "PINNED BY THE DOOR",
      occult: false,
      x: -86.2, y: 1.25, z: 32.0,
      lines: [
        "Two fallen timber planks sit near the cabin foundation. If something starts prowling the ridge, drag them across the door and east window frames.",
        "Barricades slow down whatever stalks the mud."
      ]
    },
    {
      id: "note_06_cabin_occult_1",
      title: "Hollow Orchard Pamphlet I",
      subtitle: "CABIN HEARTHSTONE",
      occult: true,
      x: -89.4, y: 1.25, z: 24.4,
      lines: [
        "Before the orchard was planted, the first stewards wove tall stag frames from dead willow.",
        "They believed every storm needed a still witness standing beneath the boughs—a watcher who trades speech for quiet shelter."
      ]
    },
    {
      id: "note_07_cabin_closet_note",
      title: "Scratched Closet Wall",
      subtitle: "RANGER CABIN F1",
      occult: false,
      x: -73.6, y: 1.35, z: 27.6,
      lines: [
        "Carved into the dark cedar slats with a pocket knife:",
        "\"KEEP STEADY. BREATHE ONLY ON THE WHITE MARK. WHEN FOOTSTEPS STOP OUTSIDE, DO NOT CLICK THE LANTERN.\""
      ]
    },
    {
      id: "note_08_greenhouse_fuse_guide",
      title: "Pump Wiring Diagram",
      subtitle: "GREENHOUSE BENCH",
      occult: false,
      x: 79.0, y: 1.22, z: 13.0,
      lines: [
        "Step 1: Pull the burnt copper fuse out of the west generator box.",
        "Step 2: Slide two fresh copper fuses into the brass brackets.",
        "Step 3: Haul the heavy red fuel can across the mud to feed the floodlights and unlock the backup car battery."
      ]
    },
    {
      id: "note_09_greenhouse_tape",
      title: "Cassette Transcript B",
      subtitle: "GREENHOUSE FLOOR",
      occult: true,
      x: 88.6, y: 0.95, z: 23.0,
      lines: [
        "[Static hum — rain tapping cracked glass.]",
        "\"I found half the Silver Sun Medallion under the iron drain grate. The other half sleeps in the cemetery crypt.\"",
        "\"If you ever want to leave tonight without going underground, the green sedan's battery bracket takes this backup 12-volt unit.\""
      ]
    },
    {
      id: "note_10_cemetery_occult_2",
      title: "Hollow Orchard Pamphlet II",
      subtitle: "CEMETERY GATEPOST",
      occult: true,
      x: 61.8, y: 1.15, z: -56.4,
      lines: [
        "One key opens the iron cemetery fence; four stars open the altar inside.",
        "Those who reject the ash and step willingly into the empty wicker crown learn why the valley stays calm when dawn finally breaks."
      ]
    },
    {
      id: "note_11_mausoleum_valve_note",
      title: "Engineer's Brass Tag",
      subtitle: "MAUSOLEUM PILLAR",
      occult: false,
      x: 72.2, y: 1.2, z: -80.4,
      lines: [
        "Attached to the heavy Brass Valve Wheel beside the rear stone crypt:",
        "\"Fits the subterranean floodgate spindle beneath the Ritual Clearing. Keep it dry until the medallion unseals the outer slabs.\""
      ]
    },
    {
      id: "note_12_clearing_occult_3",
      title: "Monolith Charcoal Rubbing",
      subtitle: "RITUAL CLEARING",
      occult: true,
      x: -33.2, y: 1.2, z: -73.0,
      lines: [
        "Two stone boulders weigh down the iron counter-springs holding the cellar hatch shut.",
        "Drag both onto the pale stone pressure slabs. Only then will the Sun Medallion Pedestal awaken."
      ]
    },
    {
      id: "note_13_cellar_floodgate_code",
      title: "Cassette Transcript C",
      subtitle: "ROOT CELLAR TUNNEL",
      occult: true,
      x: -40.2, y: -1.8, z: -103.5,
      lines: [
        "[Low echoing timber creaks.]",
        "\"Floodgate wheel order changed during the 1978 frost: MOON, then SUN, then SEED, then ANTLER.\"",
        "\"Once the gate lifts, you'll face three choices inside the chamber—deliver Clara with oil and flame, claim the Hollow Crown, or shatter the medallion in the crusher gears.\""
      ]
    },
    {
      id: "note_14_clara_final_journal",
      title: "Clara's Torn Last Page",
      subtitle: "CELLAR CHAMBER WALL",
      occult: true,
      x: -54.0, y: -2.8, z: -120.5,
      lines: [
        "If the lamp ever runs dry out in the grass with no sun seal in your coat, stop searching and let the mist drift past.",
        "I kept hearing the orchard answer back every time the thunder broke. Thank you for coming all the way down into the roots for me."
      ]
    }
  ];

  /* ========================================================================
     SHARED CAMPAIGN STATE
     ======================================================================== */
  var state = {
    mounted: false,
    world: null,
    scene: null,
    active: false,
    paused: false,
    dying: false,
    endingActive: false,
    inventoryOpen: false,
    selectedItemId: null,
    combineFirstId: null,
    activeTab: "items",
    syncTimer: 0,
    lightningBlinkTimer: 0,
    wasLightningHigh: false,
    lastBreathCheckTime: 0,
    checkpoint: null,
    checkpointSlotId: null,
    flags: {},
    notesFound: {},
    occultRead: {},
    dragTasksDone: {},
    barricades: { front: false, window: false },
    hidingSpot: null, // null | { id, exitX, exitZ, label }
    harvester: null,
    effigyStates: [],
    alertTarget: null, // { x, z, timer }
    skillCheck: null,
    saveSlotKey: "slot_1",
    sessionTickLast: 0,
    rafId: null,
    objects: {},
    worldRefs: []
  };

  /* Helpers */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function dist2D(ax, az, bx, bz) { return Math.hypot(ax - bx, az - bz); }
  function eng() { return window.PaleOrchardEngine || null; }
  function ui() { return window.PaleOrchardUI || null; }
  function sfx() { return window.PaleOrchardAudio || null; }
  function assets() { return window.PaleOrchardAssets || null; }

  function refillLanternSafe(amount) {
    var e = eng();
    if (e && e.refillLantern) e.refillLantern(amount);
  }

  function hasItem(id) {
    var e = eng();
    return e && e.hasItem ? e.hasItem(id) : false;
  }

  function getInventoryList() {
    var u = ui();
    var save = u && u.getActiveSave ? u.getActiveSave() : null;
    if (!save) return [];
    if (!Array.isArray(save.inventory)) save.inventory = [];
    return save.inventory;
  }

  function addItem(item) {
    var e = eng();
    if (!e || !e.addInventoryItem) return;
    e.addInventoryItem(item);
    updateProgressAndSave(true);
  }

  function removeItem(id) {
    var u = ui();
    var save = u && u.getActiveSave ? u.getActiveSave() : null;
    if (!save || !Array.isArray(save.inventory)) return;
    save.inventory = save.inventory.filter(function (it) { return it.id !== id; });
    if (u && u.updateInventory) u.updateInventory(save.inventory, save.mapState);
    if (u && u.saveActiveSlot) u.saveActiveSlot();
  }

  function setFlag(key, val) {
    state.flags[key] = typeof val === "undefined" ? true : val;
    var e = eng();
    if (e && e.setFlag) e.setFlag(key, val);
    updateProgressAndSave(false);
  }

  function hasFlag(key) {
    var e = eng();
    return !!(state.flags[key] || (e && e.hasFlag && e.hasFlag(key)));
  }

  function toast(msg, kind) {
    var u = ui();
    if (u && u.showToast) u.showToast(msg, kind);
  }

  function subtitle(msg, ms) {
    var u = ui();
    if (u && u.showSubtitle) u.showSubtitle(msg, ms || 4600);
  }

  function getCurrentSlotId() {
    var u = ui();
    var save = u && u.getActiveSave ? u.getActiveSave() : null;
    return (save && (save.id || save.slotId || save.slot)) ? String(save.id || save.slotId || save.slot) : "default";
  }

  /* ========================================================================
     CURRENT OBJECTIVE & LIVE % COMPLETION SYNC (LOAD GAME ACCURACY)
     ======================================================================== */
  function computeCurrentObjective() {
    if (hasFlag("ending_triggered")) return "Campaign complete — explore for other endings";
    if (!hasFlag("gate_north_open")) return "Unlock the chained North Orchard Gate (Trailhead)";
    if (!hasItem("iron_crowbar") && !hasFlag("cabin_door_open") && !hasFlag("cabin_window_open")) {
      return "Grab the Iron Crowbar at the Greenhouse Shed or search Cabin Porch";
    }
    if (!hasFlag("safe_opened")) return "Enter the Ranger Cabin and unlock the upstairs Wall Safe";
    if (!hasFlag("gh_door_open")) return "Unlock the Collapsed Glass Greenhouse (East Trail)";
    if (!hasFlag("gh_pump_fueled") || !hasFlag("gen_hotwired")) {
      return "Replace fuses, drag fuel can & hotwire Greenhouse Generator";
    }
    if (!hasItem("medallion_left") && !hasItem("complete_sun_medallion")) {
      return "Collect the Left Silver Sun Medallion from the Greenhouse pump";
    }
    if (!hasFlag("cem_gate_open")) return "Unlock the Cemetery Iron Gate with the Rusted Skeleton Key";
    if (!hasFlag("altar_solved")) return "Solve the Four-Dial Astronomical Altar in the Mausoleum";
    if (!hasItem("medallion_right") && !hasItem("complete_sun_medallion")) {
      return "Take the Right Medallion Half & Brass Valve Wheel";
    }
    if (!hasItem("complete_sun_medallion") && !hasFlag("cellar_open")) {
      return "Combine both Sun Medallion halves inside Inventory (Tab)";
    }
    if (!hasFlag("boulder_west_placed") || !hasFlag("boulder_east_placed")) {
      return "Drag both mossy boulders onto the Ritual Clearing pressure slabs";
    }
    if (!hasFlag("cellar_open")) return "Place the Complete Silver Sun Medallion on the Clearing Pedestal";
    if (!hasFlag("floodgate_open")) return "Attach Brass Valve Wheel & solve the Root Cellar Floodgate";
    return "Decide Clara's fate inside the Subterranean Root Chamber (or escape by wagon)";
  }

  function computeCompletionPercent(save) {
    var score = 0;
    var maxScore = 100;

    // 14 Lore Notes -> 28%
    var notesCount = Object.keys(state.notesFound).filter(function (k) { return state.notesFound[k]; }).length;
    score += Math.min(28, (notesCount / TOTAL_NOTES) * 28);

    // Major Locks & Progression Gates -> 27%
    var gates = [
      "gate_north_open", "cabin_door_open", "safe_opened", "gh_door_open",
      "gen_hotwired", "gh_pump_fueled", "cem_gate_open", "altar_solved",
      "boulder_west_placed", "boulder_east_placed", "cellar_open", "floodgate_open"
    ];
    var gatesDone = 0;
    for (var i = 0; i < gates.length; i++) {
      if (hasFlag(gates[i])) gatesDone++;
    }
    score += (gatesDone / gates.length) * 27;

    // Key Items & Tactile Drags -> 20%
    var keyChecks = [
      hasItem("iron_crowbar"),
      hasItem("rusted_skeleton_key") || hasFlag("cem_gate_open"),
      hasItem("medallion_left") || hasItem("complete_sun_medallion"),
      hasItem("medallion_right") || hasItem("complete_sun_medallion"),
      hasItem("complete_sun_medallion") || hasFlag("cellar_open"),
      hasItem("brass_valve_wheel") || hasFlag("floodgate_open"),
      hasItem("car_battery") || hasFlag("ending_3_done"),
      hasFlag("plank_front_placed") || hasFlag("plank_window_placed"),
      hasFlag("fuse_slot_a_done") && hasFlag("fuse_slot_b_done")
    ];
    var kDone = keyChecks.filter(Boolean).length;
    score += (kDone / keyChecks.length) * 20;

    // Endings Unlocked -> 25% (5% each)
    var endings = (save && Array.isArray(save.unlockedEndings)) ? save.unlockedEndings : [];
    score += Math.min(25, endings.length * 5);

    return Math.min(maxScore, Math.round(score));
  }

  function updateProgressAndSave(forcePersist) {
    var u = ui();
    var save = u && u.getActiveSave ? u.getActiveSave() : null;
    if (!save) return;

    save.unlockedEndings = Array.isArray(save.unlockedEndings) ? save.unlockedEndings : [];
    save.currentObjective = computeCurrentObjective();
    save.completionPercent = computeCompletionPercent(save);
    save.flags = Object.assign({}, save.flags || {}, state.flags);
    save.notesFound = Object.assign({}, state.notesFound);
    save.occultRead = Object.assign({}, state.occultRead);

    if (forcePersist && u.saveActiveSlot) {
      if (eng() && eng().syncSaveState) eng().syncSaveState();
      else u.saveActiveSlot();
    }
  }

  /* ========================================================================
     INVISIBLE AUTO-CHECKPOINT SYSTEM (ZERO ON-SCREEN TEXT OR ICONS)
     ======================================================================== */
  function saveSilentCheckpoint() {
    var e = eng();
    var u = ui();
    var p = e && e.getPlayer ? e.getPlayer() : null;
    if (!p || state.dying || state.endingActive) return;

    var slotId = getCurrentSlotId();
    state.checkpointSlotId = slotId;

    var invCopy = JSON.parse(JSON.stringify(getInventoryList()));
    var flagsCopy = JSON.parse(JSON.stringify(state.flags));
    var notesCopy = JSON.parse(JSON.stringify(state.notesFound));
    var occultCopy = JSON.parse(JSON.stringify(state.occultRead));

    var cp = {
      x: Number(p.x.toFixed(2)),
      y: Number(p.y.toFixed(2)),
      z: Number(p.z.toFixed(2)),
      yaw: Number(p.yaw.toFixed(3)),
      pitch: Number(p.pitch.toFixed(3)),
      oil: Math.max(25, Math.round(p.oil)), // Guarantee recoverable oil at checkpoint
      composure: Math.max(55, Math.round(p.composure)),
      inventory: invCopy,
      flags: flagsCopy,
      notesFound: notesCopy,
      occultRead: occultCopy,
      objective: computeCurrentObjective()
    };

    state.checkpoint = cp;
    try {
      window.localStorage.setItem(CHECKPOINT_KEY_PREFIX + slotId, JSON.stringify(cp));
    } catch (err) {}

    // Also silently keep the main save slot fresh
    if (u && u.getActiveSave) {
      var sv = u.getActiveSave();
      if (sv) {
        sv.checkpointState = cp;
        sv.currentObjective = cp.objective;
        sv.completionPercent = computeCompletionPercent(sv);
        if (u.saveActiveSlot) u.saveActiveSlot();
      }
    }
  }

  function loadSilentCheckpointForSlot(slotId) {
    try {
      var raw = window.localStorage.getItem(CHECKPOINT_KEY_PREFIX + slotId);
      if (raw) return JSON.parse(raw);
    } catch (err) {}
    var u = ui();
    var sv = u && u.getActiveSave ? u.getActiveSave() : null;
    if (sv && sv.checkpointState) return sv.checkpointState;
    return null;
  }

  function respawnAtSilentCheckpoint() {
    var e = eng();
    var u = ui();
    var p = e && e.getPlayer ? e.getPlayer() : null;
    var w = state.world;
    var cp = state.checkpoint || loadSilentCheckpointForSlot(getCurrentSlotId());

    if (!cp) {
      cp = {
        x: 0, y: 0, z: 134, yaw: 0, pitch: 0,
        oil: 90, composure: 90, inventory: [], flags: {}, notesFound: {}, occultRead: {}
      };
    }

    if (p) {
      p.x = cp.x;
      p.y = cp.y;
      p.z = cp.z;
      p.vx = 0; p.vy = 0; p.vz = 0;
      p.yaw = cp.yaw;
      p.pitch = cp.pitch;
      p.oil = Math.max(25, cp.oil);
      p.composure = Math.max(60, cp.composure);
      p.stamina = 100;
      p.lanternOn = true;
      p.crouched = false;
      p.draggingObj = null;
    }

    state.hidingSpot = null;
    state.alertTarget = null;
    state.skillCheck = null;
    hideSkillCheckOverlay();

    // Restore saved progression flags and inventory
    state.flags = JSON.parse(JSON.stringify(cp.flags || {}));
    state.notesFound = JSON.parse(JSON.stringify(cp.notesFound || {}));
    state.occultRead = JSON.parse(JSON.stringify(cp.occultRead || {}));

    if (u && u.getActiveSave) {
      var sv = u.getActiveSave();
      if (sv) {
        sv.inventory = JSON.parse(JSON.stringify(cp.inventory || []));
        sv.flags = Object.assign({}, state.flags);
        if (u.updateInventory) u.updateInventory(sv.inventory, sv.mapState);
      }
    }

    if (w && w.applySaveFlags) {
      w.applySaveFlags({ flags: state.flags });
    }
    syncWorldVisualsToFlags();
    resetEntitiesToPatrol();
  }

  /* ========================================================================
     CUSTOM DOM OVERLAYS (INVENTORY, SKILL CHECK, BLACKOUT, ENDING CARD)
     ======================================================================== */
  var dom = {
    styleEl: null,
    invOverlay: null,
    invBody: null,
    scOverlay: null,
    scCanvas: null,
    scLabel: null,
    scHint: null,
    deathOverlay: null,
    deathNoiseCanvas: null,
    endingOverlay: null,
    bagBtn: null
  };

  function ensureOverlays() {
    if (dom.styleEl) return;

    dom.styleEl = document.createElement("style");
    dom.styleEl.textContent = [
      ".po-gp-overlay{position:fixed;inset:0;display:none;align-items:center;justify-content:center;z-index:88;font-family:'Inter',system-ui,sans-serif;}",
      ".po-gp-overlay.open{display:flex;}",
      ".po-inv-backdrop{background:rgba(5,7,10,0.84);backdrop-filter:blur(4px);}",
      ".po-inv-panel{width:min(94vw,860px);max-height:88vh;background:#0d1015;border:1px solid #b89d68;box-shadow:0 24px 64px rgba(0,0,0,0.85);display:flex;flex-direction:column;overflow:hidden;color:#e8e2d5;}",
      ".po-inv-header{display:flex;align-items:center;justify-content:space-between;padding:14px 20px;border-bottom:1px solid rgba(184,157,104,0.35);background:#090b0f;}",
      ".po-inv-title{font-family:'Cinzel',serif;letter-spacing:0.14em;font-size:1.05rem;color:#f4f0e7;margin:0;}",
      ".po-inv-tabs{display:flex;gap:8px;padding:10px 20px;border-bottom:1px solid rgba(255,255,255,0.08);background:#0b0e13;}",
      ".po-inv-tab{background:transparent;border:1px solid rgba(184,157,104,0.35);color:#a4a9b1;padding:6px 14px;font-size:0.76rem;letter-spacing:0.12em;cursor:pointer;text-transform:uppercase;}",
      ".po-inv-tab.active{background:rgba(184,157,104,0.22);border-color:#d4b371;color:#fff6e2;}",
      ".po-inv-content{display:grid;grid-template-columns:1.25fr 1fr;gap:16px;padding:18px 20px;overflow-y:auto;}",
      "@media(max-width:720px){.po-inv-content{grid-template-columns:1fr;}}",
      ".po-inv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(122px,1fr));gap:10px;align-content:start;}",
      ".po-inv-slot{background:#12161d;border:1px solid rgba(232,226,213,0.16);padding:10px;cursor:pointer;text-align:center;transition:border-color 0.14s,background 0.14s;min-height:94px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;}",
      ".po-inv-slot:hover{border-color:#b89d68;background:#171c25;}",
      ".po-inv-slot.selected{border-color:#e5c37e;background:#1e232e;box-shadow:inset 0 0 0 1px #e5c37e;}",
      ".po-inv-slot.combine-src{border-color:#8cb8ff;background:#172233;}",
      ".po-inv-slot-name{font-size:0.76rem;color:#f1ece0;line-height:1.25;}",
      ".po-inv-slot-qty{font-size:0.68rem;color:#b89d68;letter-spacing:0.08em;}",
      ".po-inv-detail{background:#090c10;border:1px solid rgba(184,157,104,0.26);padding:14px;display:flex;flex-direction:column;gap:10px;min-height:240px;}",
      ".po-inv-preview{width:100%;height:110px;background:radial-gradient(circle at center,#1d222b 0%,#080a0e 80%);border:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:center;}",
      ".po-inv-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;}",
      ".po-inv-btn{padding:8px 14px;border:1px solid #b89d68;background:#1a1e26;color:#f4f0e7;font-size:0.74rem;letter-spacing:0.1em;cursor:pointer;text-transform:uppercase;}",
      ".po-inv-btn:hover{background:#2a2f3a;}",
      ".po-inv-btn.primary{background:#9f824b;color:#0a0b0e;border-color:#d6b672;font-weight:700;}",
      ".po-inv-btn:disabled{opacity:0.4;cursor:not-allowed;}",
      ".po-sc-wrap{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;z-index:92;}",
      ".po-sc-wrap.open{display:flex;pointer-events:auto;}",
      ".po-sc-box{background:rgba(6,8,12,0.58);border:1px solid rgba(232,226,213,0.18);border-radius:16px;padding:18px 22px;display:flex;flex-direction:column;align-items:center;gap:8px;cursor:pointer;}",
      ".po-sc-label{font-family:'Cinzel',serif;font-size:0.8rem;letter-spacing:0.16em;color:#f4f0e7;text-shadow:0 2px 6px #000;}",
      ".po-sc-hint{font-size:0.72rem;letter-spacing:0.12em;color:#d6b672;text-transform:uppercase;}",
      ".po-death-overlay{position:fixed;inset:0;display:none;background:#000;z-index:96;pointer-events:none;opacity:0;transition:opacity 0.25s ease;}",
      ".po-death-overlay.open{display:block;pointer-events:auto;}",
      ".po-death-noise{width:100%;height:100%;opacity:0.42;}",
      ".po-death-vignette{position:absolute;inset:0;background:radial-gradient(circle,transparent 15%,rgba(12,14,18,0.88) 70%,#000 100%);}",
      ".po-ending-overlay{position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:radial-gradient(circle at center,#141720 0%,#050608 80%);z-index:98;padding:20px;}",
      ".po-ending-overlay.open{display:flex;}",
      ".po-ending-card{max-width:640px;width:100%;border:1px solid #b89d68;background:rgba(8,10,14,0.94);padding:34px 32px;text-align:center;color:#f1ece0;box-shadow:0 28px 90px #000;}",
      ".po-ending-eyebrow{font-size:0.76rem;letter-spacing:0.24em;color:#c7a461;text-transform:uppercase;margin:0 0 8px;}",
      ".po-ending-title{font-family:'Cinzel',serif;font-size:clamp(1.5rem,4vw,2.2rem);letter-spacing:0.14em;margin:0 0 18px;color:#fff8ea;}",
      ".po-ending-text{font-size:0.96rem;line-height:1.72;color:#d3cfc5;margin:0 0 16px;text-align:left;}",
      ".po-ending-stats{display:flex;justify-content:center;gap:18px;flex-wrap:wrap;padding:12px 0;margin:14px 0 22px;border-top:1px solid rgba(184,157,104,0.3);border-bottom:1px solid rgba(184,157,104,0.3);font-size:0.78rem;letter-spacing:0.1em;color:#d6b672;}",
      ".po-bag-btn{position:fixed;top:16px;right:16px;z-index:45;padding:7px 13px;background:rgba(9,11,15,0.72);border:1px solid rgba(184,157,104,0.55);color:#f4f0e7;font-family:'Cinzel',serif;font-size:0.72rem;letter-spacing:0.12em;cursor:pointer;display:none;}",
      ".po-bag-btn.visible{display:block;}"
    ].join("\n");
    document.head.appendChild(dom.styleEl);

    // Floating quick Satchel button (always accessible on desktop & touch)
    dom.bagBtn = document.createElement("button");
    dom.bagBtn.type = "button";
    dom.bagBtn.className = "po-bag-btn";
    dom.bagBtn.textContent = "SATCHEL [TAB]";
    dom.bagBtn.addEventListener("click", function () { toggleInventory(); });
    document.body.appendChild(dom.bagBtn);

    // Inventory Overlay
    dom.invOverlay = document.createElement("div");
    dom.invOverlay.className = "po-gp-overlay po-inv-backdrop";
    dom.invOverlay.addEventListener("click", function (e) {
      if (e.target === dom.invOverlay) closeInventory();
    });

    var panel = document.createElement("div");
    panel.className = "po-inv-panel";

    var header = document.createElement("div");
    header.className = "po-inv-header";
    var title = document.createElement("h2");
    title.className = "po-inv-title";
    title.textContent = "SURVIVOR SATCHEL";
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "po-inv-btn";
    closeBtn.textContent = "CLOSE [TAB]";
    closeBtn.addEventListener("click", closeInventory);
    header.append(title, closeBtn);

    var tabs = document.createElement("div");
    tabs.className = "po-inv-tabs";
    ["items", "notes", "map"].forEach(function (tId) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "po-inv-tab" + (tId === "items" ? " active" : "");
      b.dataset.tab = tId;
      b.textContent = tId === "items" ? "ITEMS & COMBINE" : (tId === "notes" ? "LORE & TAPES" : "VALLEY MAP");
      b.addEventListener("click", function () {
        state.activeTab = tId;
        state.combineFirstId = null;
        var all = tabs.querySelectorAll(".po-inv-tab");
        for (var i = 0; i < all.length; i++) all[i].classList.toggle("active", all[i].dataset.tab === tId);
        renderInventory();
      });
      tabs.appendChild(b);
    });

    dom.invBody = document.createElement("div");
    dom.invBody.className = "po-inv-content";
    panel.append(header, tabs, dom.invBody);
    dom.invOverlay.appendChild(panel);
    document.body.appendChild(dom.invOverlay);

    // Shrinking-Ring Skill Check Overlay
    dom.scOverlay = document.createElement("div");
    dom.scOverlay.className = "po-sc-wrap";
    var scBox = document.createElement("div");
    scBox.className = "po-sc-box";
    scBox.addEventListener("mousedown", function (e) { e.stopPropagation(); triggerSkillCheckHit(); });
    scBox.addEventListener("touchstart", function (e) { e.stopPropagation(); e.preventDefault(); triggerSkillCheckHit(); }, { passive: false });

    dom.scLabel = document.createElement("div");
    dom.scLabel.className = "po-sc-label";
    dom.scCanvas = document.createElement("canvas");
    dom.scCanvas.width = 180;
    dom.scCanvas.height = 180;
    dom.scHint = document.createElement("div");
    dom.scHint.className = "po-sc-hint";
    dom.scHint.textContent = "PRESS SPACE / TAP";
    scBox.append(dom.scLabel, dom.scCanvas, dom.scHint);
    dom.scOverlay.appendChild(scBox);
    document.body.appendChild(dom.scOverlay);

    // Capture Blackout / Shadow-Static Overlay (pure psychological dread, zero gore)
    dom.deathOverlay = document.createElement("div");
    dom.deathOverlay.className = "po-death-overlay";
    dom.deathNoiseCanvas = document.createElement("canvas");
    dom.deathNoiseCanvas.className = "po-death-noise";
    dom.deathNoiseCanvas.width = 160;
    dom.deathNoiseCanvas.height = 90;
    var vig = document.createElement("div");
    vig.className = "po-death-vignette";
    dom.deathOverlay.append(dom.deathNoiseCanvas, vig);
    document.body.appendChild(dom.deathOverlay);

    // Ending Title Card Overlay
    dom.endingOverlay = document.createElement("div");
    dom.endingOverlay.className = "po-ending-overlay";
    document.body.appendChild(dom.endingOverlay);
  }

  /* Procedural Item Silhouette Preview on Inventory Canvas */
  function drawItemPreview(canvas, itemId) {
    var c = canvas.getContext("2d");
    var w = canvas.width;
    var h = canvas.height;
    c.clearRect(0, 0, w, h);

    c.save();
    c.translate(w * 0.5, h * 0.5);
    c.strokeStyle = "#e6c681";
    c.fillStyle = "rgba(184,157,104,0.22)";
    c.lineWidth = 2.2;

    if (itemId.indexOf("medallion") !== -1) {
      c.beginPath();
      if (itemId === "medallion_left") c.arc(0, 0, 28, Math.PI * 0.5, Math.PI * 1.5);
      else if (itemId === "medallion_right") c.arc(0, 0, 28, -Math.PI * 0.5, Math.PI * 0.5);
      else c.arc(0, 0, 28, 0, Math.PI * 2);
      c.closePath();
      c.fill();
      c.stroke();
      for (var r = 0; r < 8; r++) {
        var a = (r / 8) * Math.PI * 2;
        if (itemId === "medallion_left" && Math.cos(a) > 0.1) continue;
        if (itemId === "medallion_right" && Math.cos(a) < -0.1) continue;
        c.beginPath();
        c.moveTo(Math.cos(a) * 28, Math.sin(a) * 28);
        c.lineTo(Math.cos(a) * 38, Math.sin(a) * 38);
        c.stroke();
      }
    } else if (itemId.indexOf("key") !== -1) {
      c.beginPath(); c.arc(-20, 0, 12, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(-8, 0); c.lineTo(30, 0); c.moveTo(18, 0); c.lineTo(18, 12); c.moveTo(28, 0); c.lineTo(28, 9); c.stroke();
    } else if (itemId.indexOf("crowbar") !== -1) {
      c.strokeStyle = "#b7bec9";
      c.lineWidth = 5;
      c.beginPath(); c.moveTo(-36, 20); c.lineTo(22, -18); c.quadraticCurveTo(36, -26, 36, -6); c.stroke();
    } else if (itemId.indexOf("valve") !== -1) {
      c.beginPath(); c.arc(0, 0, 26, 0, Math.PI * 2); c.stroke();
      for (var s = 0; s < 4; s++) {
        var sa = (s / 4) * Math.PI * 2;
        c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(sa) * 26, Math.sin(sa) * 26); c.stroke();
      }
    } else if (itemId.indexOf("battery") !== -1) {
      c.fillStyle = "rgba(110,145,170,0.28)";
      c.strokeStyle = "#9ab6c8";
      c.strokeRect(-26, -18, 52, 36);
      c.fillRect(-26, -18, 52, 36);
      c.strokeRect(-18, -24, 10, 6);
      c.strokeRect(8, -24, 10, 6);
    } else if (itemId.indexOf("oil") !== -1 || itemId.indexOf("fuel") !== -1) {
      c.fillStyle = "rgba(195,120,60,0.28)";
      c.fillRect(-16, -18, 32, 40);
      c.strokeRect(-16, -18, 32, 40);
      c.beginPath(); c.moveTo(-6, -18); c.lineTo(-6, -26); c.lineTo(6, -26); c.lineTo(6, -18); c.stroke();
    } else {
      c.fillRect(-20, -24, 40, 48);
      c.strokeRect(-20, -24, 40, 48);
      for (var ln = -12; ln <= 12; ln += 8) {
        c.beginPath(); c.moveTo(-12, ln); c.lineTo(12, ln); c.stroke();
      }
    }
    c.restore();
  }

  /* ========================================================================
     INVENTORY MODAL LOGIC (INSPECT, COMBINE, USE)
     ======================================================================== */
  function openInventory() {
    if (!state.active || state.dying || state.endingActive) return;
    ensureOverlays();
    state.inventoryOpen = true;
    state.combineFirstId = null;
    if (document.pointerLockElement && document.exitPointerLock) {
      try { document.exitPointerLock(); } catch (e) {}
    }
    dom.invOverlay.classList.add("open");
    renderInventory();
    if (sfx() && sfx().playNoteRustle) sfx().playNoteRustle();
  }

  function closeInventory() {
    state.inventoryOpen = false;
    state.combineFirstId = null;
    if (dom.invOverlay) dom.invOverlay.classList.remove("open");
  }

  function toggleInventory() {
    if (state.inventoryOpen) closeInventory();
    else openInventory();
  }

  function tryCombineItems(idA, idB) {
    if (idA === idB) return false;
    for (var i = 0; i < COMBINE_RECIPES.length; i++) {
      var r = COMBINE_RECIPES[i];
      var match = (r.a === idA && r.b === idB) || (r.a === idB && r.b === idA);
      if (!match) continue;
      if (r.consumeA) removeItem(r.a);
      if (r.consumeB) removeItem(r.b);
      if (r.result) addItem(r.result);
      if (typeof r.onCombine === "function") r.onCombine();
      state.selectedItemId = r.result ? r.result.id : null;
      state.combineFirstId = null;
      if (sfx() && sfx().playSkillCheckSuccess) sfx().playSkillCheckSuccess();
      toast(r.toast);
      saveSilentCheckpoint();
      renderInventory();
      return true;
    }
    if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(false);
    toast("Those items do not fit together.", "error");
    state.combineFirstId = null;
    renderInventory();
    return false;
  }

  function useInventoryItem(item) {
    var e = eng();
    var p = e && e.getPlayer ? e.getPlayer() : null;
    if (!item || !p) return;

    if (item.id === "filled_oil_can") {
      refillLanternSafe(75);
      removeItem("filled_oil_can");
      toast("Refilled Oil Lantern (+75%).");
      closeInventory();
      return;
    }
    if (item.id === "iron_crowbar") {
      if (dist2D(p.x, p.z, -72, 22) < 5.0) {
        closeInventory();
        triggerCrowbarWindow();
        return;
      }
      if (dist2D(p.x, p.z, -76.5, 16.5) < 4.5) {
        closeInventory();
        triggerCabinCratePry();
        return;
      }
      toast("Use near the boarded Cabin window or nailed supply crate.");
      return;
    }
    if (item.id === "rusted_skeleton_key") {
      if (dist2D(p.x, p.z, 66, -54) < 5.5) {
        closeInventory();
        openCemeteryGate();
        return;
      }
      toast("Use at the locked Cemetery Iron Gate (northeast).");
      return;
    }
    if (item.id === "complete_sun_medallion") {
      if (dist2D(p.x, p.z, -42, -86.5) < 5.5) {
        closeInventory();
        triggerMedallionPedestal();
        return;
      }
      if (dist2D(p.x, p.z, -50.5, -133.5) < 5.5) {
        closeInventory();
        triggerEnding4ShatteredSun();
        return;
      }
      toast("Carry to the Ritual Clearing Pedestal or Root Cellar Floodgate.");
      return;
    }
    if (item.id === "brass_valve_wheel") {
      if (dist2D(p.x, p.z, -42, -108.5) < 5.5) {
        closeInventory();
        triggerFloodgatePuzzle();
        return;
      }
      toast("Attach to the Root Cellar Floodgate spindle underground.");
      return;
    }
    if (item.id === "car_battery") {
      if (dist2D(p.x, p.z, -4.5, 121.5) < 6.5) {
        closeInventory();
        triggerEnding3Abandonment();
        return;
      }
      toast("Install inside the Station Wagon hood back at the Trailhead.");
      return;
    }
    if (item.id === "damp_match" || item.id === "dry_match_bundle") {
      closeInventory();
      triggerMatchRelight();
      return;
    }
    toast("No matching lock nearby. Inspect for clues or combine with another item.");
  }

  function renderInventory() {
    if (!dom.invBody) return;
    dom.invBody.innerHTML = "";

    var u = ui();
    var save = u && u.getActiveSave ? u.getActiveSave() : null;
    var pct = save ? computeCompletionPercent(save) : 0;

    if (state.activeTab === "items") {
      var grid = document.createElement("div");
      grid.className = "po-inv-grid";
      var items = getInventoryList();

      if (items.length === 0) {
        var empty = document.createElement("p");
        empty.style.cssText = "color:#8a9099;font-size:0.86rem;grid-column:1/-1;";
        empty.textContent = "Your satchel is empty. Explore Pale Orchard for tools, keys, and relics.";
        grid.appendChild(empty);
      } else {
        for (var i = 0; i < items.length; i++) {
          (function (it) {
            var slot = document.createElement("button");
            slot.type = "button";
            slot.className = "po-inv-slot";
            if (state.selectedItemId === it.id) slot.classList.add("selected");
            if (state.combineFirstId === it.id) slot.classList.add("combine-src");

            var nm = document.createElement("div");
            nm.className = "po-inv-slot-name";
            nm.textContent = it.name;
            var qt = document.createElement("div");
            qt.className = "po-inv-slot-qty";
            qt.textContent = it.meta ? it.meta.split("—")[0].trim() : ("x" + (it.qty || 1));
            slot.append(nm, qt);

            slot.addEventListener("click", function () {
              if (state.combineFirstId && state.combineFirstId !== it.id) {
                tryCombineItems(state.combineFirstId, it.id);
                return;
              }
              state.selectedItemId = it.id;
              renderInventory();
            });
            grid.appendChild(slot);
          })(items[i]);
        }
      }

      var detail = document.createElement("div");
      detail.className = "po-inv-detail";
      var chosen = items.find(function (x) { return x.id === state.selectedItemId; }) || items[0] || null;
      if (chosen) state.selectedItemId = chosen.id;

      var prev = document.createElement("div");
      prev.className = "po-inv-preview";
      var cv = document.createElement("canvas");
      cv.width = 220; cv.height = 96;
      if (chosen) drawItemPreview(cv, chosen.id);
      prev.appendChild(cv);

      var dt = document.createElement("div");
      dt.style.cssText = "font-family:'Cinzel',serif;font-size:0.96rem;color:#fff4dc;";
      dt.textContent = chosen ? chosen.name : "Select an Item";
      var dd = document.createElement("div");
      dd.style.cssText = "font-size:0.82rem;line-height:1.5;color:#b8bec8;";
      dd.textContent = chosen ? (chosen.desc || "An object recovered from Pale Orchard.") : "Choose an item to inspect its markings, combine pairs, or apply to a nearby lock.";

      var cHint = document.createElement("div");
      cHint.style.cssText = "font-size:0.74rem;color:#8cb8ff;min-height:16px;";
      if (state.combineFirstId) cHint.textContent = "Select a second item in the grid to combine with this one.";

      var actions = document.createElement("div");
      actions.className = "po-inv-actions";
      var useBtn = document.createElement("button");
      useBtn.type = "button"; useBtn.className = "po-inv-btn primary"; useBtn.textContent = "USE";
      useBtn.disabled = !chosen;
      useBtn.addEventListener("click", function () { useInventoryItem(chosen); });

      var combBtn = document.createElement("button");
      combBtn.type = "button"; combBtn.className = "po-inv-btn";
      combBtn.textContent = state.combineFirstId ? "CANCEL COMBINE" : "COMBINE";
      combBtn.disabled = !chosen || items.length < 2;
      combBtn.addEventListener("click", function () {
        state.combineFirstId = state.combineFirstId ? null : chosen.id;
        renderInventory();
      });

      actions.append(useBtn, combBtn);
      detail.append(prev, dt, dd, cHint, actions);
      dom.invBody.append(grid, detail);
    } else if (state.activeTab === "notes") {
      var listWrap = document.createElement("div");
      listWrap.style.cssText = "display:flex;flex-direction:column;gap:8px;max-height:54vh;overflow-y:auto;";
      var viewer = document.createElement("div");
      viewer.className = "po-inv-detail";

      var foundArr = LORE_NOTES.filter(function (n) { return state.notesFound[n.id]; });
      var hdr = document.createElement("div");
      hdr.style.cssText = "font-size:0.76rem;color:#d6b672;letter-spacing:0.12em;margin-bottom:4px;";
      hdr.textContent = "COLLECTED: " + foundArr.length + " / " + TOTAL_NOTES;
      listWrap.appendChild(hdr);

      if (foundArr.length === 0) {
        var none = document.createElement("p");
        none.style.cssText = "color:#8a9099;font-size:0.84rem;";
        none.textContent = "No notes or cassette transcripts collected yet.";
        listWrap.appendChild(none);
      } else {
        foundArr.forEach(function (n, idx) {
          var row = document.createElement("button");
          row.type = "button";
          row.className = "po-inv-btn";
          row.style.textAlign = "left";
          row.textContent = n.title + (n.occult ? "  ✦" : "");
          row.addEventListener("click", function () {
            viewer.innerHTML = "";
            var vt = document.createElement("div");
            vt.style.cssText = "font-family:'Cinzel',serif;font-size:0.96rem;color:#fff4dc;";
            vt.textContent = n.title;
            var vs = document.createElement("div");
            vs.style.cssText = "font-size:0.72rem;color:#b89d68;letter-spacing:0.14em;";
            vs.textContent = n.subtitle;
            viewer.append(vt, vs);
            n.lines.forEach(function (ln) {
              var p = document.createElement("p");
              p.style.cssText = "margin:4px 0;font-size:0.84rem;line-height:1.55;color:#d6d2c8;";
              p.textContent = ln;
              viewer.appendChild(p);
            });
          });
          listWrap.appendChild(row);
          if (idx === 0) row.click();
        });
      }
      dom.invBody.append(listWrap, viewer);
    } else {
      // Map & Campaign Progress Tab
      var left = document.createElement("div");
      left.style.cssText = "display:flex;flex-direction:column;gap:8px;font-size:0.84rem;";
      var landmarks = [
        ["Trailhead & Station Wagon", true, hasFlag("gate_north_open") ? "North Gate OPEN" : "North Gate LOCKED"],
        ["Overgrown Orchard & Dry Well", hasFlag("gate_north_open"), "8 Wicker Effigies"],
        ["Decaying Ranger Cabin (2 Floors)", hasFlag("cabin_door_open") || hasFlag("cabin_window_open"), hasFlag("safe_opened") ? "Safe OPEN" : "Safe LOCKED"],
        ["Collapsed Glass Greenhouse", hasFlag("gh_door_open"), hasFlag("gen_hotwired") ? "Floodlights ON" : "Generator Offline"],
        ["Stone Mausoleum & Cemetery", hasFlag("cem_gate_open"), hasFlag("altar_solved") ? "Altar SOLVED" : "Altar SEALED"],
        ["Ritual Clearing & Root Cellar", hasFlag("cellar_open"), hasFlag("floodgate_open") ? "Chamber OPEN" : "Floodgate SEALED"]
      ];
      landmarks.forEach(function (lm) {
        var card = document.createElement("div");
        card.style.cssText = "padding:9px 12px;border:1px solid rgba(184,157,104,0.28);background:#10141b;display:flex;justify-content:space-between;gap:8px;";
        var a = document.createElement("span");
        a.style.color = lm[1] ? "#f1ece0" : "#777e88";
        a.textContent = lm[0];
        var b = document.createElement("span");
        b.style.cssText = "font-size:0.72rem;color:#c7a461;letter-spacing:0.08em;";
        b.textContent = lm[2];
        card.append(a, b);
        left.appendChild(card);
      });

      var right = document.createElement("div");
      right.className = "po-inv-detail";
      var objH = document.createElement("div");
      objH.style.cssText = "font-family:'Cinzel',serif;font-size:0.84rem;color:#d6b672;letter-spacing:0.14em;";
      objH.textContent = "CURRENT OBJECTIVE";
      var objT = document.createElement("p");
      objT.style.cssText = "margin:0;font-size:0.9rem;line-height:1.5;color:#fff5e2;";
      objT.textContent = computeCurrentObjective();

      var endCount = (save && Array.isArray(save.unlockedEndings)) ? save.unlockedEndings.length : 0;
      var noteCount = Object.keys(state.notesFound).filter(function (k) { return state.notesFound[k]; }).length;
      var stats = document.createElement("div");
      stats.style.cssText = "margin-top:auto;font-size:0.78rem;line-height:1.8;color:#b2b8c2;border-top:1px solid rgba(255,255,255,0.08);padding-top:10px;";
      stats.textContent =
        "Completion: " + pct + "%  |  Lore Notes: " + noteCount + "/" + TOTAL_NOTES +
        "  |  Endings Unlocked: " + endCount + "/" + TOTAL_ENDINGS +
        "  |  Time: " + (u && save ? u.formatPlaytime(save.playtimeSeconds || 0) : "00:00:00");
      right.append(objH, objT, stats);
      dom.invBody.append(left, right);
    }
  }

  /* ========================================================================
     DEAD BY DAYLIGHT-STYLE SHRINKING-RING SKILL CHECKS
     ======================================================================== */
  function startSkillCheck(cfg) {
    if (state.skillCheck || state.dying || state.endingActive) return;
    ensureOverlays();
    var targetStart = 115 + Math.random() * 145;
    var goodSize = cfg.goodSize || 58;
    var greatSize = cfg.greatSize || 16;

    state.skillCheck = {
      angle: 0,
      speed: cfg.speed || 205,
      targetStart: targetStart,
      goodSize: goodSize,
      greatSize: greatSize,
      shrink: 1.0, // shrinks from 1.0 -> 0.56 as the needle approaches
      label: cfg.label || "STEADY ACTION",
      lastTick: -1,
      onGreat: cfg.onGreat || cfg.onSuccess,
      onGood: cfg.onGood || cfg.onSuccess,
      onFail: cfg.onFail
    };

    dom.scLabel.textContent = state.skillCheck.label;
    dom.scOverlay.classList.add("open");
    renderSkillCheckCanvas();
  }

  function hideSkillCheckOverlay() {
    if (dom.scOverlay) dom.scOverlay.classList.remove("open");
  }

  function alertEntitiesAt(x, z, radius) {
    state.alertTarget = { x: x, z: z, radius: radius || 65, timer: 11.0 };
    if (sfx() && sfx().setThreatState) {
      sfx().setThreatState({ proximity: 0.9, stress: 0.95, effigyVisible: true });
    }
  }

  function triggerSkillCheckHit() {
    if (!state.skillCheck) return;
    var sc = state.skillCheck;
    var a = sc.angle;
    state.skillCheck = null;
    hideSkillCheckOverlay();

    var e = eng();
    var p = e && e.getPlayer ? e.getPlayer() : null;

    var inGreat = a >= sc.targetStart && a <= sc.targetStart + sc.greatSize;
    var inGood = a > sc.targetStart + sc.greatSize && a <= sc.targetStart + sc.goodSize;

    if (inGreat) {
      if (sfx() && sfx().playSkillCheckSuccess) sfx().playSkillCheckSuccess();
      if (p) p.composure = Math.min(100, p.composure + 6);
      toast("GREAT CHECK — silent and swift!");
      if (typeof sc.onGreat === "function") sc.onGreat();
    } else if (inGood) {
      if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(true);
      toast("Good check.");
      if (typeof sc.onGood === "function") sc.onGood();
    } else {
      if (sfx() && sfx().playSkillCheckFail) sfx().playSkillCheckFail();
      if (p) {
        p.composure = Math.max(0, p.composure - 16);
        p.oil = Math.max(0, p.oil - 5);
        alertEntitiesAt(p.x, p.z, 75);
      }
      toast("SNAP! Something heard that noise in the fog!", "error");
      if (typeof sc.onFail === "function") sc.onFail();
    }
  }

  function renderSkillCheckCanvas() {
    if (!dom.scCanvas || !state.skillCheck) return;
    var sc = state.skillCheck;
    var c = dom.scCanvas.getContext("2d");
    var cx = 90, cy = 90;
    c.clearRect(0, 0, 180, 180);

    var baseR = 62;
    var shrinkR = 30 + sc.shrink * 44;

    // Subtle shrinking tension ring
    c.beginPath();
    c.arc(cx, cy, shrinkR, 0, Math.PI * 2);
    c.strokeStyle = "rgba(214,182,114," + (0.28 + (1 - sc.shrink) * 0.48).toFixed(2) + ")";
    c.lineWidth = 2;
    c.stroke();

    // Base dark circle
    c.beginPath();
    c.arc(cx, cy, baseR, 0, Math.PI * 2);
    c.strokeStyle = "rgba(240,235,225,0.28)";
    c.lineWidth = 9;
    c.stroke();

    var radStart = (sc.targetStart - 90) * (Math.PI / 180);
    var radGreatEnd = (sc.targetStart + sc.greatSize - 90) * (Math.PI / 180);
    var radGoodEnd = (sc.targetStart + sc.goodSize - 90) * (Math.PI / 180);

    // Good Zone (amber arc)
    c.beginPath();
    c.arc(cx, cy, baseR, radGreatEnd, radGoodEnd);
    c.strokeStyle = "#c99f53";
    c.lineWidth = 10;
    c.stroke();

    // Great Zone (high-contrast white sliver)
    c.beginPath();
    c.arc(cx, cy, baseR, radStart, radGreatEnd);
    c.strokeStyle = "#ffffff";
    c.lineWidth = 13;
    c.stroke();

    // Sweeping Needle
    var na = (sc.angle - 90) * (Math.PI / 180);
    c.beginPath();
    c.moveTo(cx + Math.cos(na) * (baseR - 20), cy + Math.sin(na) * (baseR - 20));
    c.lineTo(cx + Math.cos(na) * (baseR + 18), cy + Math.sin(na) * (baseR + 18));
    c.strokeStyle = "#f26b55";
    c.lineWidth = 4;
    c.stroke();
  }

  function updateSkillCheck(dt) {
    if (!state.skillCheck) return;
    var sc = state.skillCheck;
    sc.angle += sc.speed * dt;
    sc.shrink = clamp(1 - sc.angle / 360, 0.25, 1.0);

    var bucket = Math.floor(sc.angle / 52);
    if (bucket !== sc.lastTick) {
      sc.lastTick = bucket;
      if (sfx() && sfx().playSkillCheckTick) sfx().playSkillCheckTick(clamp(sc.angle / 360, 0, 1));
    }

    if (sc.angle >= 360) {
      triggerSkillCheckHit(); // Timed out = miss
    } else {
      renderSkillCheckCanvas();
    }
  }

  /* ========================================================================
     SHARED INTERACTION HELPERS (DIAL MODAL, NOTE READER)
     ======================================================================== */
  function openDialModal(title, subtitleTxt, solution, symbols, hint, onSolve) {
    var wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:14px;";
    var desc = document.createElement("p");
    desc.textContent = hint;
    desc.style.cssText = "margin:0;color:#9ea3ab;font-size:0.86rem;text-align:center;";
    wrap.appendChild(desc);

    var row = document.createElement("div");
    row.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap;";
    var values = [];

    for (var i = 0; i < solution.length; i++) {
      (function (idx) {
        values[idx] = 0;
        var box = document.createElement("div");
        box.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;";
        var up = document.createElement("button");
        up.type = "button"; up.className = "btn-secondary"; up.textContent = "▲";
        up.style.padding = "6px 14px";
        var face = document.createElement("div");
        face.textContent = symbols[0];
        face.style.cssText = "min-width:68px;padding:12px 8px;text-align:center;border:1px solid #b89d68;background:#0a0c10;font-family:'Cinzel',serif;font-size:0.9rem;color:#f4f0e7;";
        var down = document.createElement("button");
        down.type = "button"; down.className = "btn-secondary"; down.textContent = "▼";
        down.style.padding = "6px 14px";

        up.addEventListener("click", function () {
          values[idx] = (values[idx] + 1) % symbols.length;
          face.textContent = symbols[values[idx]];
          if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(false);
        });
        down.addEventListener("click", function () {
          values[idx] = (values[idx] - 1 + symbols.length) % symbols.length;
          face.textContent = symbols[values[idx]];
          if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(false);
        });
        box.append(up, face, down);
        row.appendChild(box);
      })(i);
    }
    wrap.appendChild(row);

    var status = document.createElement("p");
    status.style.cssText = "margin:0;min-height:18px;font-size:0.82rem;color:#d4a657;";
    wrap.appendChild(status);

    var submit = document.createElement("button");
    submit.type = "button"; submit.className = "btn-primary"; submit.textContent = "TURN LOCK";
    submit.addEventListener("click", function () {
      var ok = true;
      for (var j = 0; j < solution.length; j++) {
        if (symbols[values[j]] !== solution[j]) { ok = false; break; }
      }
      if (ok) {
        if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(true);
        if (ui()) ui().closePuzzleModal();
        onSolve();
      } else {
        if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(false);
        status.textContent = "The stones grind and refuse to yield.";
      }
    });
    wrap.appendChild(submit);
    if (ui()) ui().openPuzzleModal({ title: title, subtitle: subtitleTxt, contentNode: wrap });
  }

  function showLoreNote(noteDef) {
    state.notesFound[noteDef.id] = true;
    if (noteDef.occult) state.occultRead[noteDef.id] = true;
    updateProgressAndSave(true);
    saveSilentCheckpoint();

    if (sfx() && sfx().playNoteRustle) sfx().playNoteRustle();
    var wrap = document.createElement("div");
    wrap.style.cssText = "text-align:left;line-height:1.65;color:#e8e2d5;font-size:0.92rem;";
    noteDef.lines.forEach(function (ln) {
      var p = document.createElement("p");
      p.textContent = ln;
      p.style.margin = "0 0 10px";
      wrap.appendChild(p);
    });
    var done = document.createElement("button");
    done.type = "button"; done.className = "btn-secondary"; done.textContent = "FILE IN SATCHEL";
    done.addEventListener("click", function () { if (ui()) ui().closePuzzleModal(); });
    wrap.appendChild(done);

    if (ui()) {
      ui().recordDiscovery("note", noteDef.id);
      ui().openPuzzleModal({
        title: noteDef.title,
        subtitle: noteDef.subtitle + (noteDef.occult ? "  ·  OCCULT ARCHIVE" : ""),
        contentNode: wrap
      });
    }
  }

  /* ========================================================================
     NAMED WORLD ACTIONS (LOCKS, PUZZLES, BARRICADES, ENDINGS)
     ======================================================================== */
  function triggerCrowbarWindow() {
    var winCol = state.objects.winBoardCol;
    var winMesh = state.objects.winBoardMesh;
    if (hasFlag("cabin_window_open")) return;
    if (!hasItem("iron_crowbar")) {
      toast("Boarded tight. Find the Iron Crowbar in the Greenhouse Shed (east trail).");
      return;
    }
    startSkillCheck({
      label: "PRYING WINDOW BOARDS",
      goodSize: 60,
      greatSize: 18,
      speed: 190,
      onSuccess: function () {
        setFlag("cabin_window_open", true);
        if (winCol) winCol.active = false;
        if (winMesh) winMesh.visible = false;
        if (sfx() && sfx().playHingeCreak) sfx().playHingeCreak(1.0);
        toast("Pried the boarded window clear!");
        saveSilentCheckpoint();
      }
    });
  }

  function triggerCabinCratePry() {
    if (hasFlag("cabin_crate_opened")) return;
    if (!hasItem("iron_crowbar")) {
      toast("Nailed shut. Needs the Iron Crowbar from the Greenhouse Shed.");
      return;
    }
    startSkillCheck({
      label: "PRYING SUPPLY CRATE",
      goodSize: 58,
      greatSize: 16,
      speed: 200,
      onSuccess: function () {
        setFlag("cabin_crate_opened", true);
        if (state.objects.cabinCrateLid) state.objects.cabinCrateLid.visible = false;
        if (state.objects.freshFuseA) state.objects.freshFuseA.visible = true;
        addItem({
          id: "fuel_drum",
          name: "Sealed Fuel Drum",
          qty: 1,
          desc: "A small drum of kerosene. Combine with the Empty Oil Can in your satchel to refill it.",
          meta: "Combine Material — Oil Can"
        });
        toast("Crate opened! Found a Sealed Fuel Drum and exposed a Fresh Copper Fuse.");
        saveSilentCheckpoint();
      }
    });
  }

  function openCemeteryGate() {
    if (hasFlag("cem_gate_open")) return;
    setFlag("cem_gate_open", true);
    if (state.objects.cemGateCol) state.objects.cemGateCol.active = false;
    if (state.objects.cemGateL) {
      state.objects.cemGateL.position.set(62.2, 1.5, -52.2);
      state.objects.cemGateL.rotation.y = Math.PI * 0.44;
    }
    if (state.objects.cemGateR) {
      state.objects.cemGateR.position.set(69.8, 1.5, -52.2);
      state.objects.cemGateR.rotation.y = -Math.PI * 0.44;
    }
    if (sfx() && sfx().playHingeCreak) sfx().playHingeCreak(1.6);
    if (ui()) ui().recordDiscovery("gate", "cemetery_iron_gate");
    toast("Cemetery Iron Gate unlocked.");
    saveSilentCheckpoint();
  }

  function triggerMatchRelight() {
    var e = eng();
    var p = e && e.getPlayer ? e.getPlayer() : null;
    if (!p) return;
    if (p.oil <= 0.1) {
      toast("Your lantern is completely dry. Combine Oil Can + Fuel Drum or find a flask.", "error");
      return;
    }
    var hasDry = hasItem("dry_match_bundle");
    startSkillCheck({
      label: "STRIKING DAMP MATCH",
      goodSize: hasDry ? 76 : 48,
      greatSize: hasDry ? 22 : 14,
      speed: hasDry ? 175 : 225,
      onGreat: function () {
        p.lanternOn = true;
        p.oil = Math.min(100, p.oil + 8);
        if (sfx() && sfx().playLanternSpark) sfx().playLanternSpark(true);
        toast("Flame caught bright and silent!");
      },
      onGood: function () {
        p.lanternOn = true;
        if (sfx() && sfx().playLanternSpark) sfx().playLanternSpark(true);
        toast("Lantern relit.");
      },
      onFail: function () {
        p.lanternOn = false;
        toast("Match snapped in the damp wind!", "error");
      }
    });
  }

  function triggerMedallionPedestal() {
    if (hasFlag("cellar_open")) return;
    if (!hasFlag("boulder_west_placed") || !hasFlag("boulder_east_placed")) {
      var wOk = hasFlag("boulder_west_placed") ? "West ✓" : "West ✗";
      var eOk = hasFlag("boulder_east_placed") ? "East ✓" : "East ✗";
      toast("Heavy stone clamps still hold the hatch. Drag both mossy boulders onto the pressure slabs (" + wOk + ", " + eOk + ").");
      return;
    }
    if (!hasItem("complete_sun_medallion")) {
      if (hasItem("medallion_left") && hasItem("medallion_right")) {
        toast("Open Inventory [Tab] and COMBINE the two Silver Sun Medallion halves first!");
      } else {
        toast("Requires the Complete Silver Sun Medallion.");
      }
      return;
    }
    setFlag("cellar_open", true);
    if (state.world && state.world.applySaveFlags) {
      state.world.applySaveFlags({ flags: state.flags });
    }
    if (sfx() && sfx().triggerThunder) sfx().triggerThunder(0.9, 0);
    toast("The stone slabs parted — descend into the Subterranean Root Cellar.");
    saveSilentCheckpoint();
  }

  function triggerFloodgatePuzzle() {
    if (hasFlag("floodgate_open")) return;
    if (!hasItem("brass_valve_wheel")) {
      toast("The floodgate spindle is bare. Recover the Brass Valve Wheel inside the Mausoleum.");
      return;
    }
    openDialModal(
      "FLOODGATE WHEEL LOCK",
      "SUBTERRANEAN CHAMBER",
      ["MOON", "SUN", "SEED", "ANTLER"],
      ["SEED", "MOON", "ANTLER", "SUN"],
      "Turn the brass valve ring in the frost-year sequence from Cassette Transcript C.",
      function () {
        setFlag("floodgate_open", true);
        if (state.objects.floodgateCol) state.objects.floodgateCol.active = false;
        if (state.objects.floodgateDoor) state.objects.floodgateDoor.position.y = 2.6;
        if (state.objects.valveVisual) state.objects.valveVisual.visible = true;
        if (sfx() && sfx().playHingeCreak) sfx().playHingeCreak(2.0);
        toast("The iron floodgate groaned upward. The ritual chamber lies ahead.");
        saveSilentCheckpoint();
      }
    );
  }

  /* ========================================================================
     ALL 5 DISTINCT PLAYABLE / CINEMATIC ENDINGS
     ======================================================================== */
  function showEndingCard(endingId, numeral, title, paragraphs, extraLabel) {
    if (state.endingActive) return;
    state.endingActive = true;
    state.skillCheck = null;
    hideSkillCheckOverlay();
    closeInventory();
    setFlag("ending_triggered", true);
    setFlag(endingId + "_done", true);

    if (document.pointerLockElement && document.exitPointerLock) {
      try { document.exitPointerLock(); } catch (err) {}
    }

    var u = ui();
    var save = u && u.getActiveSave ? u.getActiveSave() : null;
    if (save) {
      save.unlockedEndings = Array.isArray(save.unlockedEndings) ? save.unlockedEndings : [];
      if (save.unlockedEndings.indexOf(endingId) === -1) save.unlockedEndings.push(endingId);
      save.currentObjective = "Unlocked: " + title;
      save.completionPercent = computeCompletionPercent(save);
      if (u.saveActiveSlot) u.saveActiveSlot();
      if (u.recordDiscovery) u.recordDiscovery("ending", endingId);
    }

    ensureOverlays();
    dom.endingOverlay.innerHTML = "";
    var card = document.createElement("div");
    card.className = "po-ending-card";

    var eye = document.createElement("p");
    eye.className = "po-ending-eyebrow";
    eye.textContent = "ENDING " + numeral + "  ·  " + (extraLabel || "PALE ORCHARD");
    var h = document.createElement("h2");
    h.className = "po-ending-title";
    h.textContent = title;
    card.append(eye, h);

    paragraphs.forEach(function (txt) {
      var p = document.createElement("p");
      p.className = "po-ending-text";
      p.textContent = txt;
      card.appendChild(p);
    });

    var stats = document.createElement("div");
    stats.className = "po-ending-stats";
    var endCount = save && Array.isArray(save.unlockedEndings) ? save.unlockedEndings.length : 1;
    var pct = save ? save.completionPercent : 0;
    var timeStr = u && save ? u.formatPlaytime(save.playtimeSeconds || 0) : "00:00:00";
    stats.textContent = "COMPLETION: " + pct + "%  ·  ENDINGS: " + endCount + "/5  ·  TIME: " + timeStr;
    card.appendChild(stats);

    var btns = document.createElement("div");
    btns.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap;";
    var keepBtn = document.createElement("button");
    keepBtn.type = "button"; keepBtn.className = "po-inv-btn";
    keepBtn.textContent = "RESUME FROM CHECKPOINT";
    keepBtn.addEventListener("click", function () {
      state.endingActive = false;
      dom.endingOverlay.classList.remove("open");
      respawnAtSilentCheckpoint();
    });
    var titleBtn = document.createElement("button");
    titleBtn.type = "button"; titleBtn.className = "po-inv-btn primary";
    titleBtn.textContent = "RETURN TO TITLE";
    titleBtn.addEventListener("click", function () {
      state.endingActive = false;
      dom.endingOverlay.classList.remove("open");
      if (u && u.returnToTitle) u.returnToTitle();
    });
    btns.append(keepBtn, titleBtn);
    card.appendChild(btns);

    dom.endingOverlay.appendChild(card);
    dom.endingOverlay.classList.add("open");
  }

  function triggerEnding1AshenDeliverance() {
    if (!hasFlag("clara_rescued")) {
      toast("Unlock Clara's ritual cage beside the shrine first!");
      return;
    }
    if (eng() && eng().getPlayer() && eng().getPlayer().oil < 8 && !hasItem("filled_oil_can")) {
      toast("You need lantern oil left to douse the central wicker altar.");
      return;
    }
    if (sfx() && sfx().playLanternSpark) sfx().playLanternSpark(true);
    showEndingCard(
      "ending_ashen_deliverance",
      "I",
      "THE ASHEN DELIVERANCE",
      [
        "With the iron latch parted, Clara steadies herself beside you. Together you empty the brass lantern over the base of the central wicker shrine, stepping back as a quiet amber glow climbs the dry timber.",
        "By the time the cool dawn mist rolls down the valley ridge, the howling behind the apple rows has faded into open wind. Both of you follow the logging road back toward the highway station—never once looking back into the pale haze."
      ],
      "TRUE RESCUE"
    );
  }

  function triggerEnding2HollowCrown() {
    var occultCount = Object.keys(state.occultRead).filter(function (k) { return state.occultRead[k]; }).length;
    if (occultCount < 3) {
      toast("You sense something missing in the glyphs. Read more occult pamphlets & tapes first (" + occultCount + "/3).");
      return;
    }
    if (sfx() && sfx().triggerThunder) sfx().triggerThunder(0.75, 0);
    showEndingCard(
      "ending_hollow_crown",
      "II",
      "THE HOLLOW CROWN",
      [
        "You refuse to strike a match against the central altar. Instead, you step silently between the tall willow frames of the empty antlered effigy beside the root wall.",
        "The cold fog settles peacefully around the valley. Clara escapes up the stone stairs alone, calling your name into the clearing—until all that answers her through the wind is the patient creak of woven timber watching over Pale Orchard."
      ],
      "DARK ASSIMILATION"
    );
  }

  function triggerEnding3Abandonment() {
    if (!hasItem("car_battery")) {
      toast("The station wagon's battery bay is dead. Recover the backup battery from the Greenhouse generator.");
      return;
    }
    if (sfx() && sfx().playHingeCreak) sfx().playHingeCreak(1.2);
    showEndingCard(
      "ending_midnight_abandonment",
      "III",
      "MIDNIGHT ABANDONMENT",
      [
        "The salvaged 12-volt battery clicks neatly under the station wagon's hood. Headlights flare bright white against the chained North Gate as the engine coughs back to life.",
        "You reverse into the gravel turnout and steer down the empty county road alone. In the rearview mirror, the dark orchard ridge vanishes beneath storm clouds while Clara's brass lamp still waits far below the roots."
      ],
      "COWARD'S ESCAPE"
    );
  }

  function triggerEnding4ShatteredSun() {
    if (!hasItem("complete_sun_medallion")) {
      toast("Requires the Complete Silver Sun Medallion inside the gearworks.");
      return;
    }
    if (sfx() && sfx().triggerThunder) sfx().triggerThunder(1.0, 0);
    showEndingCard(
      "ending_shattered_sun",
      "IV",
      "THE SHATTERED SUN",
      [
        "You wedge the Complete Silver Sun Medallion directly between the iron teeth of the floodgate crusher and pull the counter-lever. Metal screams beneath the valley floor before shearing apart in a blinding spark.",
        "Dust drifts down from every timber brace as the heavy entrance slabs drop solidly shut behind you. Above the hill, morning quiet settles permanently over the sealed orchard—its secrets locked beneath earth forever."
      ],
      "COLLAPSE"
    );
  }

  function triggerEnding5LostInGrass() {
    if (sfx() && sfx().playJumpScare) sfx().playJumpScare(0.45);
    showEndingCard(
      "ending_lost_in_tall_grass",
      "V",
      "LOST IN THE TALL GRASS",
      [
        "Your brass lantern sputters dry right in the center of the Ritual Clearing, with no sun medallion left in your satchel to guide the way out.",
        "As blue dawn slowly tints the tall grass, familiar whispers echo from every direction along the mist. Tall antlered silhouettes stand motionless at the edge of the clearing, waiting silently until the storm passes."
      ],
      "MADNESS"
    );
  }

  /* ========================================================================
     BUILD EXPANDED 3D CAMPAIGN PROPS, DRAGGABLES, CLOSETS & 14 LORE NOTES
     ======================================================================== */
  function mountCampaignObjects(world, scene) {
    var THREE = window.THREE;
    if (!THREE || !world || !scene) return;

    function getMat(key, opts, hex) {
      if (assets() && assets().getMaterial) {
        var m = assets().getMaterial(key, opts);
        if (m) return m;
      }
      return new THREE.MeshStandardMaterial({ color: hex || 0x555555, roughness: 0.9, flatShading: true });
    }

    function addColBox(cx, cy, cz, w, h, d, tag) {
      var c = {
        type: "aabb",
        minX: cx - w * 0.5, maxX: cx + w * 0.5,
        minY: cy - h * 0.5, maxY: cy + h * 0.5,
        minZ: cz - d * 0.5, maxZ: cz + d * 0.5,
        tag: tag || "gp_solid", active: true
      };
      world.colliders.push(c);
      return c;
    }

    function trackMesh(m) {
      scene.add(m);
      state.worldRefs.push(m);
      if (eng() && eng().applyPs1ToScene) eng().applyPs1ToScene(m);
      return m;
    }

    var mWood = getMat("cabin_wood", { repeatX: 2, repeatY: 2 }, 0x4f3d2b);
    var mPlank = getMat("rotten_plank", { repeatX: 2, repeatY: 1 }, 0x5a4632);
    var mStone = getMat("mausoleum_stone", { repeatX: 2, repeatY: 2 }, 0x525653);
    var mIron = getMat("rusted_iron", { repeatX: 1, repeatY: 1 }, 0x463932);
    var mBrass = getMat("tarnished_brass", { roughness: 0.35, metalness: 0.8 }, 0xc29e58);
    var mRedCan = new THREE.MeshStandardMaterial({ color: 0x9b2e26, roughness: 0.55, metalness: 0.28, flatShading: true });
    var mCopper = new THREE.MeshStandardMaterial({ color: 0xca7846, roughness: 0.35, metalness: 0.82, flatShading: true });
    var mSlabGlow = new THREE.MeshStandardMaterial({ color: 0x7c8e8c, emissive: 0x1a2c2b, roughness: 0.8, flatShading: true });

    /* --- A. All 14 Physical Lore Notes & Cassette Transcripts --- */
    LORE_NOTES.forEach(function (n) {
      var gy = n.y !== null ? n.y : 0.4;
      var mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.38, 0.06, 0.48),
        new THREE.MeshStandardMaterial({
          color: n.occult ? 0xcab087 : 0xd8d3c8,
          emissive: n.occult ? 0x261d12 : 0x121417,
          roughness: 0.85,
          flatShading: true
        })
      );
      mesh.position.set(n.x, gy, n.z);
      mesh.rotation.y = (n.x + n.z) * 0.2;
      trackMesh(mesh);

      world.interactables.push({
        id: n.id,
        kind: "note",
        label: n.title,
        prompt: "Read " + (n.title.indexOf("Cassette") !== -1 ? "Transcript" : "Note"),
        mesh: mesh,
        range: 3.8,
        onInteract: function () { showLoreNote(n); }
      });
    });

    /* --- B. Greenhouse Exterior Tool Shed (Iron Crowbar + Empty Oil Can) --- */
    var shedBack = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.8, 0.3), mWood));
    shedBack.position.set(64.5, 1.4, 26.2);
    addColBox(64.5, 1.4, 26.2, 4.4, 2.8, 0.35, "gh_shed");
    var shedRoof = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.24, 3.4), mPlank));
    shedRoof.position.set(64.5, 2.85, 24.6);

    var crowbarMesh = trackMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.15, 6), mIron));
    crowbarMesh.position.set(63.6, 0.65, 24.8);
    crowbarMesh.rotation.z = 0.55;
    state.objects.crowbarMesh = crowbarMesh;
    world.interactables.push({
      id: "pickup_crowbar",
      kind: "pickup",
      label: "Iron Crowbar",
      prompt: "Take Iron Crowbar",
      mesh: crowbarMesh,
      range: 3.8,
      isAvailable: function () { return !hasItem("iron_crowbar"); },
      onInteract: function (self) {
        self.mesh.visible = false;
        addItem({
          id: "iron_crowbar",
          name: "Iron Crowbar",
          qty: 1,
          desc: "Heavy forged pry bar. Opens boarded Cabin windows and nailed supply crates.",
          meta: "Tool — Pry Open"
        });
        toast("Found Iron Crowbar!");
        saveSilentCheckpoint();
      }
    });

    var oilCanMesh = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.28), mBrass));
    oilCanMesh.position.set(65.4, 0.32, 24.8);
    state.objects.oilCanMesh = oilCanMesh;
    world.interactables.push({
      id: "pickup_empty_oil_can",
      kind: "pickup",
      label: "Empty Oil Can",
      prompt: "Take Empty Oil Can",
      mesh: oilCanMesh,
      range: 3.8,
      isAvailable: function () { return !hasItem("empty_oil_can") && !hasItem("filled_oil_can"); },
      onInteract: function (self) {
        self.mesh.visible = false;
        addItem({
          id: "empty_oil_can",
          name: "Empty Oil Can",
          qty: 1,
          desc: "An empty reserve kerosene can. Combine with a Fuel Drum inside your Satchel to refill.",
          meta: "Combine — Fuel Drum"
        });
        toast("Picked up Empty Oil Can.");
        saveSilentCheckpoint();
      }
    });

    // Damp Match + Matchbox Striker on Trailhead map post & Dry Well
    var matchMesh = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.2), mCopper));
    matchMesh.position.set(5.2, 1.1, 121.8);
    world.interactables.push({
      id: "pickup_damp_match",
      kind: "pickup",
      label: "Damp Matches",
      prompt: "Take Damp Matches",
      mesh: matchMesh,
      range: 3.8,
      isAvailable: function () { return !hasItem("damp_match") && !hasItem("dry_match_bundle"); },
      onInteract: function (self) {
        self.mesh.visible = false;
        addItem({
          id: "damp_match",
          name: "Damp Match",
          qty: 1,
          desc: "Moisture-worn matches. Use to relight your lantern via Skill Check, or combine with a Striker Strip.",
          meta: "Tool — Relight Lantern"
        });
        toast("Picked up Damp Matches.");
      }
    });

    var strikerMesh = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.24), mRedCan));
    strikerMesh.position.set(-1.6, 1.1, 49.4);
    world.interactables.push({
      id: "pickup_striker",
      kind: "pickup",
      label: "Matchbox Striker",
      prompt: "Take Striker Strip",
      mesh: strikerMesh,
      range: 3.8,
      isAvailable: function () { return !hasItem("matchbox_striker") && !hasItem("dry_match_bundle"); },
      onInteract: function (self) {
        self.mesh.visible = false;
        addItem({
          id: "matchbox_striker",
          name: "Matchbox Striker",
          qty: 1,
          desc: "Dry striker board. Combine with Damp Match for reliable lantern relights.",
          meta: "Combine — Damp Match"
        });
        toast("Picked up Matchbox Striker.");
      }
    });

    /* --- C. Ranger Cabin Enhancements (Crate, Skeleton Key, Closets, Planks) --- */
    // Reference world.js Cabin Door/Window interactables & enhance them
    world.interactables.forEach(function (it) {
      if (it.id === "cabin_boarded_window") {
        state.objects.winBoardMesh = it.mesh;
        it.onInteract = triggerCrowbarWindow;
        it.prompt = "Pry Boards (Crowbar)";
      } else if (it.id === "cabin_wall_safe") {
        var origSafe = it.onInteract;
        it.onInteract = function () {
          openDialModal(
            "RANGER WALL SAFE",
            "3-DIGIT SAFE DIAL",
            ["2", "9", "5"],
            ["0","1","2","3","4","5","6","7","8","9"],
            "Three heavy brass dials. Look on the radio desk downstairs for the ranger's memo.",
            function () {
              setFlag("safe_opened", true);
              addItem({
                id: "greenhouse_key",
                name: "Greenhouse Gate Key",
                qty: 1,
                desc: "Iron ring key stamped 'BOTANY GLASS — EAST'.",
                meta: "Key Item — Greenhouse"
              });
              addItem({
                id: "rusted_skeleton_key",
                name: "Rusted Skeleton Key",
                qty: 1,
                desc: "Ornate heavy iron key tagged 'OLD CEMETERY GATE — NE'.",
                meta: "Key Item — Cemetery Gate"
              });
              refillLanternSafe(35);
              if (ui()) ui().recordDiscovery("puzzle", "cabin_wall_safe");
              toast("Found Greenhouse Key + Rusted Skeleton Key (+35% oil)!");
              saveSilentCheckpoint();
            }
          );
        };
        void origSafe;
      } else if (it.id === "medallion_pedestal") {
        it.onInteract = triggerMedallionPedestal;
        it.prompt = "Insert Complete Medallion";
      } else if (it.id === "endgame_shrine") {
        it.onInteract = triggerEnding1AshenDeliverance;
        it.prompt = "Douse Altar (Ending I: Deliverance)";
      } else if (it.id === "mausoleum_altar") {
        it.onInteract = function () {
          openDialModal(
            "ASTRONOMICAL ALTAR",
            "FOUR CARVED RINGS",
            ["SEED", "MOON", "ANTLER", "SUN"],
            ["SEED", "MOON", "ANTLER", "SUN"],
            "Align the four rings in the order of the orchard year.",
            function () {
              setFlag("altar_solved", true);
              addItem({
                id: "brass_valve_wheel",
                name: "Brass Valve Wheel",
                qty: 1,
                desc: "Heavy spoked wheel fitting the Root Cellar subterranean floodgate.",
                meta: "Key Item — Cellar Floodgate"
              });
              addItem({
                id: "medallion_right",
                name: "Sun Medallion (Right Half)",
                qty: 1,
                desc: "The matching right half of the tarnished sun seal.",
                meta: "Combine — Left Medallion Half"
              });
              if (sfx() && sfx().playHingeCreak) sfx().playHingeCreak(1.5);
              if (ui()) ui().recordDiscovery("puzzle", "mausoleum_altar");
              toast("Altar opened! Received Right Medallion Half + Brass Valve Wheel!");
              saveSilentCheckpoint();
            }
          );
        };
      }
    });

    // Find world.js window collider so crowbar opens it cleanly
    world.colliders.forEach(function (c) {
      if (c.tag === "cabin_window_block") state.objects.winBoardCol = c;
    });

    // Locked Cabin Supply Crate (holds Fuel Drum + exposes Fresh Copper Fuse A)
    var crateBody = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.88, 1.0), mWood));
    crateBody.position.set(-76.5, 0.86, 16.5);
    addColBox(-76.5, 0.86, 16.5, 1.4, 0.9, 1.0, "cabin_crate");
    var crateLid = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.14, 1.08), mPlank));
    crateLid.position.set(-76.5, 1.36, 16.5);
    state.objects.cabinCrateLid = crateLid;
    world.interactables.push({
      id: "cabin_supply_crate",
      kind: "skillcheck",
      label: "Nailed Supply Crate",
      prompt: "Pry Crate (Crowbar)",
      mesh: crateLid,
      range: 3.5,
      isAvailable: function () { return !hasFlag("cabin_crate_opened"); },
      onInteract: triggerCabinCratePry
    });

    // 2 Cabin Hiding Closets (Silent Breathing Checks when stalkers are near)
    [
      { id: "closet_f1", x: -73.4, y: 1.55, z: 27.6, exitX: -75.0, exitZ: 27.6, label: "Cabin Coat Closet" },
      { id: "closet_f2", x: -73.4, y: 4.75, z: 20.0, exitX: -75.2, exitZ: 20.0, label: "Loft Linen Closet" }
    ].forEach(function (cl) {
      var cm = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.3, 1.5), mWood));
      cm.position.set(cl.x, cl.y, cl.z);
      addColBox(cl.x, cl.y, cl.z, 1.2, 2.3, 1.5, cl.id);
      world.interactables.push({
        id: cl.id,
        kind: "hide",
        label: cl.label,
        prompt: "Hide Inside Closet",
        mesh: cm,
        range: 3.4,
        onInteract: function () {
          var p = eng() && eng().getPlayer();
          if (!p) return;
          if (state.hidingSpot && state.hidingSpot.id === cl.id) {
            state.hidingSpot = null;
            p.x = cl.exitX; p.z = cl.exitZ;
            p.crouched = false;
            toast("Stepped out of the closet.");
          } else {
            state.hidingSpot = cl;
            p.crouched = true;
            p.lanternOn = false;
            toast("Hiding inside " + cl.label + ". Stay quiet if footsteps pause outside.");
            if (sfx() && sfx().playLanternSpark) sfx().playLanternSpark(false);
          }
        }
      });
    });

    // 2 Draggable Fallen Timber Planks inside Cabin -> barricade Front Door & East Window
    var plankFront = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.24, 0.36), mPlank));
    plankFront.position.set(-84.5, 0.56, 26.2);
    state.objects.plankFront = plankFront;
    world.draggables.push({
      id: "plank_front",
      kind: "draggable",
      label: "Heavy Timber Plank",
      prompt: "Hold to Drag Plank to Front Door",
      dragMaterial: "wood",
      mesh: plankFront,
      baseOffsetY: 0.14,
      range: 3.6,
      bounds: { minX: -90.5, maxX: -73.0, minZ: 15.0, maxZ: 29.8 },
      completed: false,
      onMove: function (self) {
        if (!self.completed && dist2D(self.mesh.position.x, self.mesh.position.z, -82.0, 29.2) < 1.9) {
          self.completed = true;
          self.mesh.position.set(-82.0, 1.45, 29.55);
          self.mesh.rotation.y = 0;
          state.barricades.front = true;
          setFlag("plank_front_placed", true);
          if (eng()) eng().releaseDrag();
          if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(true);
          toast("Cabin front door barricaded against stalkers!");
          saveSilentCheckpoint();
        }
      }
    });

    var plankWin = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.24, 0.36), mPlank));
    plankWin.position.set(-76.8, 0.56, 24.4);
    state.objects.plankWin = plankWin;
    world.draggables.push({
      id: "plank_window",
      kind: "draggable",
      label: "Oak Barricade Beam",
      prompt: "Hold to Drag Beam to East Window",
      dragMaterial: "wood",
      mesh: plankWin,
      baseOffsetY: 0.14,
      range: 3.6,
      bounds: { minX: -90.5, maxX: -72.4, minZ: 15.0, maxZ: 29.6 },
      completed: false,
      onMove: function (self) {
        if (!self.completed && dist2D(self.mesh.position.x, self.mesh.position.z, -72.8, 22.0) < 2.0) {
          self.completed = true;
          self.mesh.position.set(-72.55, 1.45, 22.0);
          self.mesh.rotation.y = Math.PI * 0.5;
          state.barricades.window = true;
          setFlag("plank_window_placed", true);
          if (eng()) eng().releaseDrag();
          if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(true);
          toast("Cabin east window barricaded!");
          saveSilentCheckpoint();
        }
      }
    });

    /* --- D. Greenhouse Fuse Box, Burnt/Fresh Copper Fuses, Floodlights & Car Battery --- */
    var genBox = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.6, 0.9), mIron));
    genBox.position.set(89.2, 0.88, 17.5);
    addColBox(89.2, 0.88, 17.5, 1.15, 1.6, 0.95, "gh_gen_box");

    // Draggable Burnt Fuse (must be pulled out first!)
    var burntFuse = trackMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.55, 6), new THREE.MeshStandardMaterial({ color: 0x2a2422, roughness: 0.95 })));
    burntFuse.position.set(88.4, 0.88, 17.5);
    burntFuse.rotation.z = Math.PI * 0.5;
    state.objects.burntFuse = burntFuse;
    world.draggables.push({
      id: "burnt_fuse",
      kind: "draggable",
      label: "Burnt Copper Fuse",
      prompt: "Hold to Pull Burnt Fuse Out",
      dragMaterial: "metal",
      mesh: burntFuse,
      baseOffsetY: 0.18,
      range: 3.5,
      bounds: { minX: 71.0, maxX: 93.0, minZ: 9.0, maxZ: 27.0 },
      completed: false,
      onMove: function (self) {
        if (!self.completed && dist2D(self.mesh.position.x, self.mesh.position.z, 89.2, 17.5) > 2.4) {
          self.completed = true;
          setFlag("burnt_fuse_removed", true);
          if (eng()) eng().releaseDrag();
          toast("Burnt fuse pulled clear! Now drag two Fresh Copper Fuses into the box.");
        }
      }
    });

    // Fresh Copper Fuse A (Greenhouse bench) & B (South planter)
    var freshFuseA = trackMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.55, 6), mCopper));
    freshFuseA.position.set(78.6, 1.18, 13.0);
    freshFuseA.rotation.z = Math.PI * 0.5;
    state.objects.freshFuseA = freshFuseA;

    var freshFuseB = trackMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.55, 6), mCopper));
    freshFuseB.position.set(82.4, 1.18, 23.0);
    freshFuseB.rotation.z = Math.PI * 0.5;
    state.objects.freshFuseB = freshFuseB;

    [
      { obj: freshFuseA, id: "fresh_fuse_a", flag: "fuse_slot_a_done", zSlot: 17.2, label: "Fresh Copper Fuse #1" },
      { obj: freshFuseB, id: "fresh_fuse_b", flag: "fuse_slot_b_done", zSlot: 17.8, label: "Fresh Copper Fuse #2" }
    ].forEach(function (fd) {
      world.draggables.push({
        id: fd.id,
        kind: "draggable",
        label: fd.label,
        prompt: "Hold to Drag Fuse to Generator Box",
        dragMaterial: "metal",
        mesh: fd.obj,
        baseOffsetY: 0.25,
        range: 3.6,
        bounds: { minX: 71.0, maxX: 93.0, minZ: 9.0, maxZ: 27.0 },
        completed: false,
        onMove: function (self) {
          if (!self.completed && dist2D(self.mesh.position.x, self.mesh.position.z, 88.8, 17.5) < 2.2) {
            if (!hasFlag("burnt_fuse_removed")) {
              toast("Pull the Burnt Copper Fuse out of the box first!");
              return;
            }
            self.completed = true;
            self.mesh.position.set(88.6, 1.0, fd.zSlot);
            setFlag(fd.flag, true);
            if (eng()) eng().releaseDrag();
            if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(true);
            toast(fd.label + " snapped into slot!");
            saveSilentCheckpoint();
          }
        }
      });
    });

    // Greenhouse Floodlights + Generator Hotwire Switch + Backup Car Battery
    var floodLight = new THREE.SpotLight(0xfff1c7, 0.0, 58, Math.PI * 0.4, 0.48, 1.15);
    floodLight.position.set(69.5, 4.2, 18.0);
    var flTarget = new THREE.Object3D();
    flTarget.position.set(40, 0, 18.0);
    scene.add(flTarget);
    floodLight.target = flTarget;
    scene.add(floodLight);
    state.objects.floodLight = floodLight;

    var switchBox = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.6, 0.25), mBrass));
    switchBox.position.set(88.55, 1.3, 17.5);
    world.interactables.push({
      id: "gh_hotwire_switch",
      kind: "skillcheck",
      label: "Generator Ignition Switch",
      prompt: "Hotwire Generator (Skill Check)",
      mesh: switchBox,
      range: 3.6,
      isAvailable: function () { return !hasFlag("gen_hotwired"); },
      onInteract: function () {
        if (!hasFlag("fuse_slot_a_done") || !hasFlag("fuse_slot_b_done")) {
          toast("Insert both Fresh Copper Fuses into the box first.");
          return;
        }
        startSkillCheck({
          label: "HOTWIRING GENERATOR",
          goodSize: 54,
          greatSize: 15,
          speed: 215,
          onSuccess: function () {
            setFlag("gen_hotwired", true);
            floodLight.intensity = 3.6;
            if (state.objects.carBatteryMesh) state.objects.carBatteryMesh.visible = true;
            toast("Floodlights blazing! Backup Car Battery unlocked beside the generator.");
            saveSilentCheckpoint();
          }
        });
      }
    });

    var carBat = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.42, 0.4), new THREE.MeshStandardMaterial({ color: 0x3b4d5a, roughness: 0.6, metalness: 0.5 })));
    carBat.position.set(89.2, 0.34, 19.6);
    carBat.visible = false;
    state.objects.carBatteryMesh = carBat;
    world.interactables.push({
      id: "pickup_car_battery",
      kind: "pickup",
      label: "12V Car Battery",
      prompt: "Take Backup Car Battery",
      mesh: carBat,
      range: 3.6,
      isAvailable: function () { return hasFlag("gen_hotwired") && !hasItem("car_battery"); },
      onInteract: function (self) {
        self.mesh.visible = false;
        addItem({
          id: "car_battery",
          name: "Greenhouse Car Battery",
          qty: 1,
          desc: "Charged 12-volt battery. Fits the abandoned station wagon back at the Trailhead (Ending III).",
          meta: "Ending Key — Station Wagon"
        });
        toast("Recovered charged Car Battery!");
        saveSilentCheckpoint();
      }
    });

    /* --- E. Cemetery Locked Iron Gate (at world.js fence gap x ∈ [63,69], z = -54) --- */
    var cemGateL = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(2.9, 2.8, 0.24), mIron));
    cemGateL.position.set(64.5, 1.4, -54);
    var cemGateR = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(2.9, 2.8, 0.24), mIron));
    cemGateR.position.set(67.5, 1.4, -54);
    var cemGateCol = addColBox(66.0, 1.5, -54, 6.2, 3.0, 0.55, "cem_iron_gate");
    state.objects.cemGateL = cemGateL;
    state.objects.cemGateR = cemGateR;
    state.objects.cemGateCol = cemGateCol;

    world.interactables.push({
      id: "cem_iron_gate_lock",
      kind: "door",
      label: "Cemetery Iron Gate",
      prompt: "Unlock Cemetery Gate",
      mesh: cemGateL,
      range: 4.5,
      isAvailable: function () { return !hasFlag("cem_gate_open"); },
      onInteract: function () {
        if (hasItem("rusted_skeleton_key")) {
          openCemeteryGate();
        } else {
          toast("Locked tight. Find the Rusted Skeleton Key in the Ranger Cabin safe—or try picking the lock.");
          startSkillCheck({
            label: "PICKING CEMETERY LOCK",
            goodSize: 40,
            greatSize: 12,
            speed: 240,
            onSuccess: openCemeteryGate
          });
        }
      }
    });

    /* --- F. Ritual Clearing: 2 Heavy Mossy Boulders + 2 Pressure Slabs --- */
    [
      { id: "boulder_west", flag: "boulder_west_placed", sx: -48.2, sz: -80.2, tx: -46.8, tz: -86.4, label: "West Mossy Boulder" },
      { id: "boulder_east", flag: "boulder_east_placed", sx: -35.8, sz: -80.2, tx: -37.2, tz: -86.4, label: "East Mossy Boulder" }
    ].forEach(function (bd) {
      var slab = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 2.2), mSlabGlow));
      slab.position.set(bd.tx, 0.08, bd.tz);

      var bGeo = new THREE.DodecahedronGeometry(0.72, 0);
      var bMesh = trackMesh(new THREE.Mesh(bGeo, mStone));
      bMesh.position.set(bd.sx, 0.65, bd.sz);
      state.objects[bd.id] = bMesh;

      world.draggables.push({
        id: bd.id,
        kind: "draggable",
        label: bd.label,
        prompt: "Hold to Drag Boulder onto Stone Slab",
        dragMaterial: "stone",
        mesh: bMesh,
        baseOffsetY: 0.62,
        range: 3.6,
        bounds: { minX: -54.0, maxX: -30.0, minZ: -90.0, maxZ: -70.0 },
        completed: false,
        onMove: function (self) {
          if (!self.completed && dist2D(self.mesh.position.x, self.mesh.position.z, bd.tx, bd.tz) < 1.75) {
            self.completed = true;
            self.mesh.position.set(bd.tx, 0.72, bd.tz);
            slab.position.y = 0.01;
            setFlag(bd.flag, true);
            if (eng()) eng().releaseDrag();
            if (sfx() && sfx().playHingeCreak) sfx().playHingeCreak(1.2);
            toast(bd.label + " locked down the pressure slab!");
            saveSilentCheckpoint();
          }
        }
      });
    });

    /* --- G. Subterranean Root Cellar: Floodgate, Cage (Clara), Hollow Effigy & Crusher --- */
    var floodDoor = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(6.8, 4.2, 0.55), mIron));
    floodDoor.position.set(-42, -2.0, -108.5);
    var floodCol = addColBox(-42, -2.0, -108.5, 6.8, 4.2, 0.65, "cellar_floodgate");
    var valveVisual = trackMesh(new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.08, 6, 12), mBrass));
    valveVisual.position.set(-42, -2.2, -108.0);
    valveVisual.visible = false;
    state.objects.floodgateDoor = floodDoor;
    state.objects.floodgateCol = floodCol;
    state.objects.valveVisual = valveVisual;

    world.interactables.push({
      id: "cellar_floodgate_lock",
      kind: "puzzle",
      label: "Cellar Floodgate Lock",
      prompt: "Attach Valve / Turn Dials",
      mesh: floodDoor,
      range: 4.5,
      isAvailable: function () { return !hasFlag("floodgate_open"); },
      onInteract: triggerFloodgatePuzzle
    });

    // Ritual Cage containing Clara's hooded silhouette (rescue unlocks Ending I)
    var cage = trackMesh(new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 3.0, 2.2),
      new THREE.MeshStandardMaterial({ color: 0x3f434a, wireframe: true })
    ));
    cage.position.set(-34.2, -2.7, -133.5);
    var claraFig = trackMesh(new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.42, 1.65, 7),
      new THREE.MeshStandardMaterial({ color: 0x6f7c8a, roughness: 0.9 })
    ));
    claraFig.position.set(-34.2, -3.35, -133.5);
    state.objects.claraCage = cage;
    state.objects.claraFig = claraFig;

    world.interactables.push({
      id: "clara_ritual_cage",
      kind: "interact",
      label: "Clara's Ritual Cage",
      prompt: "Unlatch Cage & Rescue Clara",
      mesh: cage,
      range: 4.0,
      isAvailable: function () { return !hasFlag("clara_rescued"); },
      onInteract: function () {
        setFlag("clara_rescued", true);
        cage.position.y = -0.3;
        if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(true);
        toast("Clara is free! Now douse & light the Central Wicker Shrine (Ending I).");
        subtitle("\"Stay close—the brass lantern still has enough oil to end the watch tonight.\"", 5200);
        saveSilentCheckpoint();
      }
    });

    // Ending II: Hollow Antlered Effigy Alcove
    var hollowMesh = trackMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.6, 3.4, 7), getMat("wicker_effigy", { repeatX: 2, repeatY: 2 }, 0x4b4032)));
    hollowMesh.position.set(-42, -2.5, -138.8);
    world.interactables.push({
      id: "ending_hollow_crown_shrine",
      kind: "ending",
      label: "Hollow Antlered Effigy",
      prompt: "Step Inside (Ending II: Hollow Crown)",
      mesh: hollowMesh,
      range: 4.0,
      onInteract: triggerEnding2HollowCrown
    });

    // Ending IV: Floodgate Crusher Mechanism
    var crusher = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.0, 1.4), mIron));
    crusher.position.set(-50.5, -3.2, -133.5);
    world.interactables.push({
      id: "ending_crusher_lever",
      kind: "ending",
      label: "Floodgate Crusher Gears",
      prompt: "Shatter Medallion (Ending IV: Collapse)",
      mesh: crusher,
      range: 4.0,
      onInteract: triggerEnding4ShatteredSun
    });

    // Ending III: Trailhead Station Wagon Battery Interaction
    var hoodZone = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.8, 1.2), new THREE.MeshBasicMaterial({ visible: false })));
    hoodZone.position.set(-4.5, 1.0, 119.5);
    world.interactables.push({
      id: "wagon_battery_escape",
      kind: "ending",
      label: "Station Wagon Hood",
      prompt: "Install Battery & Escape (Ending III)",
      mesh: hoodZone,
      range: 4.2,
      onInteract: triggerEnding3Abandonment
    });

    /* --- H. Build THE HARVESTER (Act 2 & Act 3 Towering Stalker AI) --- */
    var hGroup = new THREE.Group();
    var hBody = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 3.6, 7), getMat("pine_bark", { repeatX: 1, repeatY: 2 }, 0x1d1916));
    hBody.position.y = 2.0;
    var hCloak = new THREE.Mesh(new THREE.ConeGeometry(1.05, 2.8, 7), getMat("burlap_wicker", { repeatX: 2, repeatY: 2 }, 0x3b3328));
    hCloak.position.y = 1.65;
    var hSkull = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 1), new THREE.MeshStandardMaterial({ color: 0xc9c2b2, roughness: 0.8, flatShading: true }));
    hSkull.scale.set(0.8, 1.25, 0.95);
    hSkull.position.y = 4.05;
    var hEyeGlow = new THREE.PointLight(0xffb55a, 1.1, 10, 1.8);
    hEyeGlow.position.set(0, 3.2, 0.5);
    hGroup.add(hBody, hCloak, hSkull, hEyeGlow);

    [-1, 1].forEach(function (side) {
      var ant = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.09, 2.1, 5), new THREE.MeshStandardMaterial({ color: 0xc4bca8, flatShading: true }));
      ant.position.set(side * 0.78, 4.95, 0);
      ant.rotation.z = -side * 0.45;
      hGroup.add(ant);
    });

    hGroup.position.set(22, 0, -24);
    trackMesh(hGroup);
    state.harvester = {
      mesh: hGroup,
      active: false,
      mode: "patrol",
      wpIndex: 0,
      waypoints: [
        [24, -18], [52, -26], [30, 38], [-12, 42], [-40, 26], [-26, -34], [62, -64]
      ],
      speedPatrol: 2.35,
      speedHunt: 4.55,
      lastStep: 0
    };

    // Init Weeping-Angel Effigy tracking array
    state.effigyStates = (world.effigies || []).map(function (ef) {
      return {
        mesh: ef,
        homeX: ef.position.x,
        homeZ: ef.position.z,
        homeYaw: ef.rotation.y,
        speed: 4.75,
        stepTimer: 0
      };
    });
  }

  function syncWorldVisualsToFlags() {
    if (hasFlag("cabin_window_open") && state.objects.winBoardCol) {
      state.objects.winBoardCol.active = false;
      if (state.objects.winBoardMesh) state.objects.winBoardMesh.visible = false;
    }
    if (hasFlag("cabin_crate_opened") && state.objects.cabinCrateLid) {
      state.objects.cabinCrateLid.visible = false;
    }
    if (hasFlag("cem_gate_open")) {
      if (state.objects.cemGateCol) state.objects.cemGateCol.active = false;
      if (state.objects.cemGateL) {
        state.objects.cemGateL.position.set(62.2, 1.5, -52.2);
        state.objects.cemGateL.rotation.y = Math.PI * 0.44;
      }
      if (state.objects.cemGateR) {
        state.objects.cemGateR.position.set(69.8, 1.5, -52.2);
        state.objects.cemGateR.rotation.y = -Math.PI * 0.44;
      }
    }
    if (hasFlag("gen_hotwired") && state.objects.floodLight) {
      state.objects.floodLight.intensity = 3.6;
      if (state.objects.carBatteryMesh) state.objects.carBatteryMesh.visible = !hasItem("car_battery");
    }
    if (hasFlag("boulder_west_placed") && state.objects.boulder_west) {
      state.objects.boulder_west.position.set(-46.8, 0.72, -86.4);
    }
    if (hasFlag("boulder_east_placed") && state.objects.boulder_east) {
      state.objects.boulder_east.position.set(-37.2, 0.72, -86.4);
    }
    if (hasFlag("plank_front_placed") && state.objects.plankFront) {
      state.barricades.front = true;
      state.objects.plankFront.position.set(-82.0, 1.45, 29.55);
    }
    if (hasFlag("plank_window_placed") && state.objects.plankWin) {
      state.barricades.window = true;
      state.objects.plankWin.position.set(-72.55, 1.45, 22.0);
      state.objects.plankWin.rotation.y = Math.PI * 0.5;
    }
    if (hasFlag("floodgate_open") && state.objects.floodgateCol) {
      state.objects.floodgateCol.active = false;
      if (state.objects.floodgateDoor) state.objects.floodgateDoor.position.y = 2.6;
      if (state.objects.valveVisual) state.objects.valveVisual.visible = true;
    }
    if (hasFlag("clara_rescued") && state.objects.claraCage) {
      state.objects.claraCage.position.y = -0.3;
    }
  }

  function resetEntitiesToPatrol() {
    for (var i = 0; i < state.effigyStates.length; i++) {
      var es = state.effigyStates[i];
      es.mesh.position.x = es.homeX;
      es.mesh.position.z = es.homeZ;
      es.mesh.rotation.y = es.homeYaw;
    }
    if (state.harvester) {
      state.harvester.wpIndex = 0;
      state.harvester.mode = "patrol";
      state.harvester.mesh.position.set(22, 0, -24);
    }
  }

  /* ========================================================================
     WEEPING-ANGEL EFFIGY AI, HARVESTER STALKER & CAPTURE SEQUENCE
     ======================================================================== */
  var frustum = null;
  var projMatrix = null;

  function isObservedByPlayer(objPos, player, cam) {
    if (!window.THREE || !cam) return false;
    // If lantern is off and outside Greenhouse floodlight range, player can't freeze effigies
    var inFloodlight = hasFlag("gen_hotwired") && dist2D(objPos.x, objPos.z, 52, 18) < 28;
    if (!player.lanternOn && !inFloodlight) return false;
    if (state.lightningBlinkTimer > 0) return false;

    if (!frustum) {
      frustum = new window.THREE.Frustum();
      projMatrix = new window.THREE.Matrix4();
    }
    cam.updateMatrixWorld();
    projMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projMatrix);

    var d = dist2D(objPos.x, objPos.z, player.x, player.z);
    if (d > 38 && !inFloodlight) return false;
    return frustum.containsPoint(objPos);
  }

  function isInsideBarricadedCabin(px, pz) {
    return px > -92 && px < -72 && pz > 14 && pz < 30 && (state.barricades.front || state.barricades.window);
  }

  function triggerCaptureSequence(entityMesh) {
    if (state.dying || state.endingActive) return;
    state.dying = true;
    state.skillCheck = null;
    hideSkillCheckOverlay();
    closeInventory();

    var e = eng();
    var p = e && e.getPlayer ? e.getPlayer() : null;
    if (e && e.releaseDrag) e.releaseDrag();
    if (sfx() && sfx().playJumpScare) sfx().playJumpScare(1.0);

    ensureOverlays();
    dom.deathOverlay.classList.add("open");
    dom.deathOverlay.style.opacity = "0";

    var startTs = performance.now();
    var nc = dom.deathNoiseCanvas;
    var nctx = nc.getContext("2d");

    function animateCapture(now) {
      var elapsed = (now - startTs) / 1000;
      // Camera lunge/shake toward the stag mask silhouette (no gore/blood)
      if (p && entityMesh) {
        var ang = Math.atan2(p.x - entityMesh.position.x, p.z - entityMesh.position.z);
        p.yaw = lerp(p.yaw, ang, 0.28) + (Math.random() - 0.5) * 0.14;
        p.pitch = lerp(p.pitch, 0.18, 0.24) + (Math.random() - 0.5) * 0.08;
      }

      // Monochrome film-static flicker darkening into blackout
      var img = nctx.createImageData(nc.width, nc.height);
      var data = img.data;
      for (var i = 0; i < data.length; i += 4) {
        var v = Math.random() > 0.5 ? 210 : 18;
        data[i] = v; data[i + 1] = v; data[i + 2] = v + 10; data[i + 3] = 175;
      }
      nctx.putImageData(img, 0, 0);
      dom.deathOverlay.style.opacity = String(clamp(elapsed * 2.1, 0, 1));

      if (elapsed < 0.72) {
        window.requestAnimationFrame(animateCapture);
      } else {
        // Pure cut-to-black hold then silent checkpoint fade-in
        nctx.clearRect(0, 0, nc.width, nc.height);
        dom.deathOverlay.style.opacity = "1";
        window.setTimeout(function () {
          respawnAtSilentCheckpoint();
          state.dying = false;
          dom.deathOverlay.style.opacity = "0";
          window.setTimeout(function () {
            dom.deathOverlay.classList.remove("open");
          }, 420);
        }, 1050);
      }
    }
    window.requestAnimationFrame(animateCapture);
  }

  function updateEntities(dt, player, cam) {
    if (state.dying || state.endingActive) return;

    // Alert timer countdown
    if (state.alertTarget) {
      state.alertTarget.timer -= dt;
      if (state.alertTarget.timer <= 0) state.alertTarget = null;
    }

    // Track lightning blinks (brief darkness window where effigies snap forward)
    var lightObj = state.world && state.world.getTerrainY ? null : null;
    void lightObj;
    var hudFlash = document.body.style.filter && document.body.style.filter.length > 0;
    if (state.lightningBlinkTimer > 0) state.lightningBlinkTimer -= dt;
    if (!state.wasLightningHigh && hudFlash) state.lightningBlinkTimer = 0.22;
    state.wasLightningHigh = hudFlash;

    // Nearest threat tracker for Silent Breathing Checks
    var nearestThreat = 999;
    var cabinSafe = isInsideBarricadedCabin(player.x, player.z);
    var playerStealthed = !!state.hidingSpot || (player.crouched && player.inGrass && !player.lanternOn);

    // 1. Weeping-Angel Antlered Wicker Effigies
    for (var i = 0; i < state.effigyStates.length; i++) {
      var es = state.effigyStates[i];
      var m = es.mesh;
      var d = dist2D(m.position.x, m.position.z, player.x, player.z);
      if (d < nearestThreat) nearestThreat = d;

      // Keep inside valley north of North Gate while player hasn't opened it
      if (!hasFlag("gate_north_open") && player.z > 102) continue;

      // Only pursue within active terror radius or sound alert
      var shouldMove = d < 36 || (state.alertTarget && dist2D(m.position.x, m.position.z, state.alertTarget.x, state.alertTarget.z) < 42);
      if (!shouldMove) continue;
      if (playerStealthed && !state.alertTarget && d > 5.0) continue;

      var observed = isObservedByPlayer(m.position, player, cam);
      if (observed) {
        // Frozen solid like a statue when inside lit camera frustum
        continue;
      }

      // Move rapidly toward player or alert target
      var tx = state.alertTarget ? state.alertTarget.x : player.x;
      var tz = state.alertTarget ? state.alertTarget.z : player.z;
      if (cabinSafe && tx > -92 && tx < -72 && tz > 14 && tz < 30) {
        // Blocked by player-dragged timber barricade
        continue;
      }

      var dx = tx - m.position.x;
      var dz = tz - m.position.z;
      var len = Math.hypot(dx, dz) || 1;
      var step = es.speed * dt;
      m.position.x += (dx / len) * step;
      m.position.z += (dz / len) * step;
      m.position.y = state.world.getTerrainY(m.position.x, m.position.z);
      m.rotation.y = Math.atan2(dx, dz);

      es.stepTimer -= dt;
      if (es.stepTimer <= 0 && d < 24) {
        es.stepTimer = 0.42;
        if (sfx() && sfx().playPadlockClick) sfx().playPadlockClick(false);
      }

      if (d < 1.55 && !state.hidingSpot && Math.abs(player.y - m.position.y) < 2.2) {
        triggerCaptureSequence(m);
        return;
      }
    }

    // 2. The Harvester Active Stalker (Activates in Act 2 & Act 3)
    var h = state.harvester;
    if (h) {
      h.active = hasFlag("safe_opened") || hasFlag("gh_door_open") || hasFlag("cem_gate_open") || hasFlag("cellar_open");
      h.mesh.visible = h.active;
      if (h.active) {
        var hd = dist2D(h.mesh.position.x, h.mesh.position.z, player.x, player.z);
        if (hd < nearestThreat) nearestThreat = hd;

        var detectRadius = playerStealthed ? 5.5 : (player.sprinting ? 38 : (player.lanternOn ? 24 : 13));
        var htx, htz, hSpeed;
        if (state.alertTarget && dist2D(h.mesh.position.x, h.mesh.position.z, state.alertTarget.x, state.alertTarget.z) < 65) {
          htx = state.alertTarget.x; htz = state.alertTarget.z; hSpeed = h.speedHunt; h.mode = "hunt";
        } else if (hd < detectRadius && !cabinSafe && player.y > -1.5) {
          htx = player.x; htz = player.z; hSpeed = h.speedHunt; h.mode = "hunt";
        } else {
          var wp = h.waypoints[h.wpIndex];
          htx = wp[0]; htz = wp[1]; hSpeed = h.speedPatrol; h.mode = "patrol";
          if (dist2D(h.mesh.position.x, h.mesh.position.z, htx, htz) < 3.0) {
            h.wpIndex = (h.wpIndex + 1) % h.waypoints.length;
          }
        }

        var hdx = htx - h.mesh.position.x;
        var hdz = htz - h.mesh.position.z;
        var hlen = Math.hypot(hdx, hdz) || 1;
        h.mesh.position.x += (hdx / hlen) * hSpeed * dt;
        h.mesh.position.z += (hdz / hlen) * hSpeed * dt;
        h.mesh.position.y = state.world.getTerrainY(h.mesh.position.x, h.mesh.position.z);
        h.mesh.rotation.y = Math.atan2(hdx, hdz);

        if (hd < 1.7 && !state.hidingSpot && player.y > -1.5) {
          triggerCaptureSequence(h.mesh);
          return;
        }
      }
    }

    // 3. Automatic Silent Breathing Skill Check when hiding near a stalker
    if ((state.hidingSpot || (player.crouched && player.inGrass)) && nearestThreat < 14 && !state.skillCheck) {
      var nowSec = performance.now() / 1000;
      if (nowSec - state.lastBreathCheckTime > 9.5) {
        state.lastBreathCheckTime = nowSec;
        startSkillCheck({
          label: "SILENT BREATHING CHECK",
          goodSize: 56,
          greatSize: 16,
          speed: 195,
          onFail: function () {
            if (state.hidingSpot) toast("You gasped inside the closet!", "error");
          }
        });
      }
    }

    // 4. Ending V Trigger — Lost in the Tall Grass (dry lantern in Ritual Clearing w/o Medallion)
    if (player.oil <= 0.1 && !hasItem("complete_sun_medallion") && dist2D(player.x, player.z, -42, -78) < 22) {
      triggerEnding5LostInGrass();
    }
  }

  /* ========================================================================
     MAIN CAMPAIGN TICK LOOP & INPUT HOOKS
     ======================================================================== */
  function stepGameplay(ts) {
    if (!state.active) return;
    if (!state.sessionTickLast) state.sessionTickLast = ts;
    var dt = Math.min(0.05, (ts - state.sessionTickLast) / 1000);
    state.sessionTickLast = ts;

    var modalBlocking = state.inventoryOpen || state.endingActive || (ui() && ui().isModalOpen && ui().isModalOpen());
    if (!state.paused && !modalBlocking) {
      var e = eng();
      var p = e && e.getPlayer ? e.getPlayer() : null;
      var cam = e && e.getCamera ? e.getCamera() : null;

      // Track live playtime accurately
      var save = ui() && ui().getActiveSave ? ui().getActiveSave() : null;
      if (save) {
        save.playtimeSeconds = (Number(save.playtimeSeconds) || 0) + dt;
      }

      if (p && cam && state.world) {
        updateEntities(dt, p, cam);
        updateSkillCheck(dt);
      }

      state.syncTimer += dt;
      if (state.syncTimer >= SAVE_SYNC_INTERVAL) {
        state.syncTimer = 0;
        updateProgressAndSave(true);
      }
    }

    state.rafId = window.requestAnimationFrame(stepGameplay);
  }

  function bindGlobalKeys() {
    window.addEventListener("keydown", function (e) {
      if (!state.active) return;

      // Intercept Space first when a gameplay shrinking-ring Skill Check is live
      if (e.code === "Space" && state.skillCheck) {
        e.preventDefault();
        e.stopImmediatePropagation();
        triggerSkillCheckHit();
        return;
      }

      // Toggle Survivor Satchel (Tab or I)
      if (e.code === "Tab" || (e.code === "KeyI" && !state.paused)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleInventory();
        return;
      }

      // Match relight shortcut if lantern sputtered out with fuel remaining
      if (e.code === "KeyF" && !state.inventoryOpen && !state.paused && eng()) {
        var pl = eng().getPlayer();
        if (pl && !pl.lanternOn && pl.oil > 0.1 && (hasItem("damp_match") || hasItem("dry_match_bundle"))) {
          e.preventDefault();
          e.stopImmediatePropagation();
          triggerMatchRelight();
        }
      }
    }, true);

    window.addEventListener("paleorchard:touch-action", function (e) {
      if (!state.active || !e || !e.detail) return;
      if (e.detail.action === "inventory") toggleInventory();
      else if (e.detail.action === "skillcheck" && state.skillCheck) triggerSkillCheckHit();
    });
  }

  /* ========================================================================
     BOOTSTRAP HOOKS INTO window.GameEngine (ZERO EDITS TO engine.js)
     ======================================================================== */
  function waitForWorldAndMount(isNew, saveData) {
    var tries = 0;
    function poll() {
      tries++;
      var e = eng();
      var w = e && e.getWorld ? e.getWorld() : null;
      var s = e && e.getScene ? e.getScene() : null;
      if (!w || !s) {
        if (tries < 60) window.setTimeout(poll, 100);
        return;
      }

      state.world = w;
      state.scene = s;
      ensureOverlays();

      if (!state.mounted) {
        mountCampaignObjects(w, s);
        state.mounted = true;
      }

      // Load or reset state cleanly
      if (isNew) {
        state.flags = {};
        state.notesFound = {};
        state.occultRead = {};
        state.barricades = { front: false, window: false };
        state.hidingSpot = null;
        resetEntitiesToPatrol();
        saveSilentCheckpoint();
      } else {
        state.flags = Object.assign({}, (saveData && saveData.flags) || {});
        state.notesFound = Object.assign({}, (saveData && saveData.notesFound) || {});
        state.occultRead = Object.assign({}, (saveData && saveData.occultRead) || {});
        state.checkpoint = loadSilentCheckpointForSlot(getCurrentSlotId());
        syncWorldVisualsToFlags();
        resetEntitiesToPatrol();
      }

      state.active = true;
      state.paused = false;
      state.dying = false;
      state.endingActive = false;
      state.sessionTickLast = 0;
      if (dom.bagBtn) dom.bagBtn.classList.add("visible");

      updateProgressAndSave(true);

      if (state.rafId !== null) window.cancelAnimationFrame(state.rafId);
      state.rafId = window.requestAnimationFrame(stepGameplay);
    }
    poll();
  }

  function hookGameEngine() {
    if (!window.GameEngine || window.GameEngine._poGameplayHooked) return;
    window.GameEngine._poGameplayHooked = true;

    var origNew = window.GameEngine.startNewGame;
    var origLoad = window.GameEngine.loadGame;
    var origPause = window.GameEngine.pauseGame;
    var origResume = window.GameEngine.resumeGame;
    var origTitle = window.GameEngine.returnToTitle;

    window.GameEngine.startNewGame = function (saveData) {
      if (origNew) origNew(saveData);
      waitForWorldAndMount(true, saveData);
    };

    window.GameEngine.loadGame = function (saveData) {
      if (origLoad) origLoad(saveData);
      waitForWorldAndMount(false, saveData);
    };

    window.GameEngine.pauseGame = function () {
      state.paused = true;
      updateProgressAndSave(true);
      if (origPause) origPause();
    };

    window.GameEngine.resumeGame = function () {
      state.paused = false;
      state.sessionTickLast = 0;
      if (origResume) origResume();
    };

    window.GameEngine.returnToTitle = function () {
      state.active = false;
      state.paused = false;
      closeInventory();
      hideSkillCheckOverlay();
      if (dom.bagBtn) dom.bagBtn.classList.remove("visible");
      if (dom.endingOverlay) dom.endingOverlay.classList.remove("open");
      if (state.rafId !== null) {
        window.cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
      updateProgressAndSave(true);
      if (origTitle) origTitle();
    };
  }

  bindGlobalKeys();
  hookGameEngine();
  window.addEventListener("load", hookGameEngine);

  window.PaleOrchardGameplay = {
    openInventory: openInventory,
    closeInventory: closeInventory,
    toggleInventory: toggleInventory,
    startSkillCheck: startSkillCheck,
    saveSilentCheckpoint: saveSilentCheckpoint,
    respawnAtSilentCheckpoint: respawnAtSilentCheckpoint,
    computeCompletionPercent: computeCompletionPercent,
    computeCurrentObjective: computeCurrentObjective,
    alertEntitiesAt: alertEntitiesAt,
    getState: function () { return state; }
  };
})();
