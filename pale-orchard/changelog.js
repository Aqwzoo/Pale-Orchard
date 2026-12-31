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
