/**
 * PALE ORCHARD — changelog.js
 * ============================================================================
 * Developer Update Log Archive (newest-first).
 * Always prepend new releases to the top of UPDATE_LOGS.
 * ============================================================================
 */

var UPDATE_LOGS = [
  {
    version: "v1.3.0",
    date: "December 30, 2026",
    title: "Full 40-Minute Campaign Loop, Hybrid Stalker AI, Skill Checks & 5 Endings",
    changes: [
      "Added gameplay.js integrating engine.js, world.js, audio.js, and ui.js seamlessly without modifying existing files.",
      "Implemented the full RE-style Survivor Satchel Inventory (Tab / I / Bag button) with procedural item previews, Inspect descriptions, Combine recipes (Left + Right Sun Medallion -> Complete Silver Sun Medallion, Empty Oil Can + Fuel Drum -> Filled Oil Can, Damp Match + Striker -> Waxed Match Bundle), Use actions, Lore/Tapes archive, and Valley Map objective tracker.",
      "Added the complete multi-stage lock & key loop: Greenhouse Tool Shed (Iron Crowbar + Empty Oil Can), Ranger Cabin Window & Supply Crate prying, Cabin Safe (Greenhouse Gate Key + Rusted Skeleton Key), Cemetery Iron Gate, 4-Dial Astronomical Altar (+ Brass Valve Wheel), Subterranean Floodgate Dial Lock (MOON-SUN-SEED-ANTLER), and all 14 readable Lore Notes & Cassette Transcripts.",
      "Implemented tactile world dragging mechanics: two mossy boulders dragged onto Ritual Clearing pressure slabs, two timber planks dragged to barricade the Ranger Cabin front door and east window against stalkers, burnt fuse extraction, two fresh copper fuses loaded into the Greenhouse generator, and floodlight activation revealing the backup 12V Car Battery.",
      "Built the dedicated shrinking-ring Skill Check overlay with a Good amber zone and crisp white Great sliver for lockpicking, crate prying, generator hotwiring, match relights, and automatic Silent Breathing Checks while crouched in tall grass or hiding inside Cabin closets.",
      "Added Weeping-Angel Antlered Wicker Effigy AI (freezing inside lit camera frustums or floodlights, sprinting behind your back or during lightning blinks) plus The Harvester active stalker patrolling Acts 2 & 3 by sound and lantern beam.",
      "Implemented the psychological shadow-static capture/blackout sequence paired with invisible localStorage auto-checkpoints (zero on-screen save indicators) that smoothly restore entities and state on respawn.",
      "Added all 5 playable/cinematic endings with unique epilogue cards and live save-slot stat syncing (playtimeSeconds, completionPercent, unlockedEndings, currentObjective): I — The Ashen Deliverance, II — The Hollow Crown, III — Midnight Abandonment, IV — The Shattered Sun, and V — Lost in the Tall Grass."
    ]
  },
  {
    version: "v1.2.0",
    date: "December 30, 2026",
    title: "3D PS1 Rendering Pipeline, Collision Physics & 6-Landmark Valley World",
    changes: [
      "Added engine.js powered by a single shared Three.js r128 WebGLRenderer driving both the live window.TitleScene backdrop and gameplay without exceeding mobile WebGL context limits.",
      "Implemented internal pixel-resolution scaling upscaled cleanly with nearest-neighbor crisp edges, plus custom onBeforeCompile PS1 vertex-snapping shader injection controlled live from Settings.",
      "Built exponential twilight fog, animated storm sky dome shader with lightning flashes, and the flickering brass Oil Lantern (PointLight + SpotLight cone, sway, fuel drain, toggle).",
      "Engineered a fixed 60Hz sub-stepped AABB + Cylinder collision solver with multi-story floor filtering, ramp/stair hugging, ceiling clamps, outer cliff boundaries, and recovery safeguards.",
      "Added world.js constructing the interconnected 350m x 350m valley with all 6 landmarks, muddy trails, creek bridge, 8 Antlered Wicker Effigies, dead orchard rows, and tall grass stealth zones."
    ]
  },
  {
    version: "v1.1.0",
    date: "December 30, 2026",
    title: "Procedural PS1 Assets, Offline 45MB Pack Builder & Horror Soundscape",
    changes: [
      "Added assets-generator.js with deterministic, seamlessly tileable 128x128 and 256x256 PS1 procedural textures using 4x4 Bayer ordered dithering, 5-bit color quantization, paired normal/bump/roughness maps, and the optional ~45 MiB POAP binary exporter.",
      "Added audio.js featuring pure Web Audio API ambience, surface-synced footsteps, proximity sub-bass/heartbeat dread engine, drag scrapes, fuel sloshes, padlock clicks, and skill-check stingers."
    ]
  },
  {
    version: "v1.0.0",
    date: "December 30, 2026",
    title: "Initial Foundation — Offline Shell, Title Scene & Archive Systems",
    changes: [
      "Launched index.html, style.css, changelog.js, and ui.js with local-first Three.js r128 loading, 3-slot Save System, 4-tab Settings Menu, desktop/touch HUD scaffolding, and dynamic Update Logs modal."
    ]
  }
];

window.UPDATE_LOGS = UPDATE_LOGS;

if (typeof module !== "undefined" && module.exports) {
  module.exports = { UPDATE_LOGS: UPDATE_LOGS };
}
