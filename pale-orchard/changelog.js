/**
 * PALE ORCHARD — changelog.js
 * ============================================================================
 * Developer Update Log Archive (newest-first).
 *
 * Schema for every entry:
 * {
 *   version: "vX.X.X",
 *   date: "Month DD, YYYY",
 *   title: "Short release headline",
 *   changes: [
 *     "Detailed bullet describing a change, feature, balance tweak, or fix."
 *   ]
 * }
 *
 * Always prepend new releases to the top of UPDATE_LOGS so the newest build
 * renders first inside the in-game UPDATE LOGS modal.
 * Works natively over file:// with zero ES modules or server requirements.
 * ============================================================================
 */

var UPDATE_LOGS = [
  {
    version: "v1.2.0",
    date: "December 30, 2026",
    title: "3D PS1 Rendering Pipeline, Collision Physics & 6-Landmark Valley World",
    changes: [
      "Added engine.js powered by a single shared Three.js r128 WebGLRenderer driving both the live window.TitleScene backdrop and gameplay without exceeding mobile WebGL context limits.",
      "Implemented internal pixel-resolution scaling (100% / 50% / 35% / 25%) upscaled cleanly with nearest-neighbor crisp edges, plus custom onBeforeCompile PS1 clip-space vertex-snapping shader injection controlled live from Settings.",
      "Built the exponential twilight fog system, animated storm sky dome shader with drifting clouds and lightning flashes, and the flickering hand-held brass Oil Lantern (PointLight + SpotLight cone, hand sway, fuel drain, and F/touch toggle).",
      "Engineered a fixed 60Hz sub-stepped AABB + Cylinder collision solver with multi-story floor height filtering, ramp/stair hugging, ceiling clamps, outer cliff boundaries, and NaN/fall recovery safeguards.",
      "Wired universal desktop controls (Pointer Lock or drag-look fallback, WASD/Arrows, Shift sprint with stamina, C crouch/stealth, E/LMB interact, Hold LMB physical dragging, Space Skill Checks, F lantern, Tab satchel) and mobile touch controls including auto-sprint on full left-stick tilt and a floating translucent right-side virtual thumbstick indicator.",
      "Added world.js constructing the interconnected 350m x 350m valley with gently rolling flattened landmark pads, muddy linking trails, a creek bridge, 8 towering Antlered Wicker Effigies, dead orchard rows, swaying tall grass stealth zones, and continuous outer cliff walls.",
      "Implemented all 6 landmarks end-to-end: (1) Trailhead with flickering station wagon headlights, map board, and chained North Gate dial lock (4-1-7); (2) Overgrown Apple Orchard & Dry Well; (3) 2-story Decaying Ranger Cabin with stairs, porch key, pryable boarded window skill check, safe (2-9-5), and lore notes; (4) Collapsed Glass Greenhouse with draggable fuel can pump puzzle and Left Silver Sun Medallion; (5) Stone Mausoleum & Old Cemetery with 4-dial astronomical altar (SEED-MOON-ANTLER-SUN) and Right Silver Sun Medallion; and (6) Ritual Clearing & Subterranean Root Cellar slab doors leading down torch-lit timber tunnels to Clara's final lantern & tape ending."
    ]
  },
  {
    version: "v1.1.0",
    date: "December 30, 2026",
    title: "Procedural PS1 Assets, Offline 45MB Pack Builder & Horror Soundscape",
    changes: [
      "Added assets-generator.js with deterministic, seamlessly tileable 128x128 and 256x256 PS1 procedural textures using 4x4 Bayer ordered dithering, 5-bit color quantization, NearestFilter, and generateMipmaps = false.",
      "Generated 12 full texture sets with paired grayscale bump/height maps, Sobel tangent-space normal maps, and wetness/roughness maps: pine_bark, dead_grass, mud_trail, mausoleum_stone, cabin_wood, greenhouse_glass (alpha cracks), rusted_iron (alpha pickets), tarnished_brass, burlap_wicker (soot, mud, and moss weathered), wicker_effigy, dead_foliage, and rotten_plank.",
      "Added chunked async texture generation (<1.5s typical) with a styled loading progress bar overlay and automatic THREE.CanvasTexture binding when Three.js finishes loading.",
      "Added the Developer Asset Pack Exporter (window.exportOfflineAssetPack() and Ctrl+Shift+U confirmation shortcut) building a ~45 MiB POAP binary (pale_orchard_assets.bin) containing four 44.1kHz stereo 16-bit PCM WAV atmospheric horror stems and two 1024x1024 uncompressed 32-bit BMP albedo/normal atlases, plus a manifest header validator.",
      "Added audio.js featuring a pure Web Audio API sound engine with zero external links, Safari/iOS autoplay unlock, limiter protection, outdoor orchard impulse-response reverb, and live sub-mix sync across Master, Ambience, SFX, and Heartbeat settings sliders.",
      "Implemented continuous howling pine wind, distant rolling thunder, randomized fence creaks, velocity-synced tall grass rustles, and procedural footsteps across gravel, grass, wet mud, wooden cabin floorboards, and mausoleum stone.",
      "Built the proximity dread engine with a 38Hz–55Hz sub-bass drone (with subtle soft-clip harmonics for mobile speakers), dry wicker twig rattles, a dynamic 65–165 BPM lub-dub heartbeat, and a claustrophobic low-pass auditory tunnel filter.",
      "Added jump-scare dissonant brass/string stingers, teleport branch snaps, tape-stop capture distortion, continuous stone/wood/metal drag scrapes, fuel can sloshes, padlock clicks, rusted hinge creaks, flint lantern ignition sparks, skill-check ticks/chimes, metallic fail snaps, and echoing crow screeches."
    ]
  },
  {
    version: "v1.0.0",
    date: "December 30, 2026",
    title: "Initial Foundation — Offline Shell, Title Scene & Archive Systems",
    changes: [
      "Launched the core zero-server, file:// compatible frontend architecture across index.html, style.css, changelog.js, and ui.js with zero build steps or external sign-in requirements.",
      "Added local-first Three.js r128 loader checking vendor/three.min.js before falling back to reliable CDN mirrors, enabling 100% offline execution when bundled locally.",
      "Built the First-Launch Local Storage & Survivor Name Gate explaining device-only persistence with graceful in-memory fallback for restricted browsing modes.",
      "Implemented the Resident Evil Village-style Title Screen layout with high-contrast serif typography, mist drift overlays, lower-left menu navigation, bottom copyright bar, and a window.TitleScene hook backed by a live atmospheric Canvas 2D twilight orchard fallback.",
      "Engineered the 3-slot Save System supporting slot creation, overwrite confirmations, per-slot Survivor Names, dynamic completion % calculation (items, gates, puzzles, endings), live HH:MM:SS playtime tracking, timestamps, loading, and deletion.",
      "Added the comprehensive 4-tab Settings Menu (Graphics & Display, Audio, Controls & Gameplay, and How to Play) with instant live CSS/UI preview, pixel-crunch scaling, CRT/grain modes, brightness/gamma calibration, FOV control, audio mix sliders, and persistent localStorage saving.",
      "Created the complete desktop keyboard/mouse and mobile multi-touch virtual control HUD scaffolding, including virtual thumbstick, drag-look zone, context-sensitive action buttons, lantern oil & composure meters, rotating Heartbeat Skill Check ring overlay, inventory/map drawer, lock-puzzle modal shell, and custom confirmation dialogs.",
      "Established the dynamic UPDATE LOGS modal wired directly to window.UPDATE_LOGS so every future patch renders cleanly with version badges, dates, and detailed bullet lists."
    ]
  }
];

window.UPDATE_LOGS = UPDATE_LOGS;

if (typeof module !== "undefined" && module.exports) {
  module.exports = { UPDATE_LOGS: UPDATE_LOGS };
}
