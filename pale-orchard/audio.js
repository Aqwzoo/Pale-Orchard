/**
 * PALE ORCHARD — audio.js
 * ============================================================================
 * Pure Web Audio API psychological horror soundscape & tactile foley engine.
 * Zero external audio files, zero CORS errors, 100% offline via file:// in
 * Chrome, Safari (iOS/macOS), Edge, Firefox, Chromebook, and Android.
 *
 * Sub-mix architecture wired live to PaleOrchardUI settings:
 *   ambienceBus ┐
 *   sfxBus      ├──► tunnelFilter (LPF) ──► masterGain ──► limiter ──► out
 *   reverbBus   ┘                               ▲
 *   heartbeatBus (bypasses tunnel muffle) ──────┘
 *
 * Public global API: window.PaleOrchardAudio
 * ============================================================================
 */

(function () {
  "use strict";

  var ctx = null;
  var masterGain = null;
  var limiter = null;
  var tunnelFilter = null;
  var ambienceGain = null;
  var sfxGain = null;
  var heartbeatGain = null;
  var reverbNode = null;
  var reverbSend = null;

  var noiseBuffers = { white: null, pink: null, brown: null };
  var softClipCurve = null;

  // Persistent ambient & dread nodes
  var windNodes = null;
  var grassNodes = null;
  var droneNodes = null;
  var dragNodes = null;

  // Runtime state
  var state = {
    initialized: false,
    unlocked: false,
    ambienceRunning: false,
    paused: false,
    mode: "title", // "title" | "gameplay" | "paused"
    settings: {
      masterVolume: 80,
      ambienceVolume: 70,
      sfxVolume: 85,
      heartbeatVolume: 90
    },
    time: 0,
    proximity: 0,       // 0 (far/safe) .. 1 (right beside player)
    stress: 0,          // 0..1
    effigyVisible: false,
    currentBpm: 65,
    heartbeatTimer: 0.4,
    pendingDubTimer: -1,
    nextThunderTimer: 8.5,
    nextCreakTimer: 5.5,
    nextTwigTimer: 3.0,
    footstepTimer: 0.2,
    motion: {
      speed: 0,
      maxSpeed: 5.5,
      surface: "mud",
      crouched: false,
      sprinting: false,
      inGrass: true,
      moving: false
    },
    activeDragMaterial: null
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function safeTime(offset) {
    return ctx ? ctx.currentTime + (offset || 0) : 0;
  }

  function createPanner(panValue) {
    if (!ctx) return null;
    if (typeof ctx.createStereoPanner === "function") {
      var sp = ctx.createStereoPanner();
      sp.pan.value = clamp(panValue || 0, -1, 1);
      return sp;
    }
    return ctx.createGain();
  }

  function connectOutput(node, busGain, sendReverbAmount) {
    node.connect(busGain);
    if (reverbSend && sendReverbAmount > 0) {
      var send = ctx.createGain();
      send.gain.value = sendReverbAmount;
      node.connect(send);
      send.connect(reverbSend);
    }
  }

  /* ========================================================================
     NOISE BUFFERS, WAVESHAPER & DARK ORCHARD IMPULSE RESPONSE
     ======================================================================== */
  function buildNoiseBuffers() {
    var sr = ctx.sampleRate;
    var len = sr * 3; // 3-second seamless noise pools

    // White
    var wBuf = ctx.createBuffer(1, len, sr);
    var wd = wBuf.getChannelData(0);
    for (var i = 0; i < len; i++) {
      wd[i] = Math.random() * 2 - 1;
    }
    noiseBuffers.white = wBuf;

    // Pink (Paul Kellet fast approximation)
    var pBuf = ctx.createBuffer(1, len, sr);
    var pd = pBuf.getChannelData(0);
    var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (var j = 0; j < len; j++) {
      var w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      pd[j] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11, -1, 1);
      b6 = w * 0.115926;
    }
    noiseBuffers.pink = pBuf;

    // Brown
    var brBuf = ctx.createBuffer(1, len, sr);
    var brd = brBuf.getChannelData(0);
    var last = 0;
    for (var k = 0; k < len; k++) {
      var w2 = Math.random() * 2 - 1;
      last = (last + 0.025 * w2) / 1.025;
      brd[k] = clamp(last * 3.2, -1, 1);
    }
    noiseBuffers.brown = brBuf;
  }

  function buildSoftClipCurve(amount) {
    var samples = 512;
    var curve = new Float32Array(samples);
    var k = typeof amount === "number" ? amount : 3.2;
    for (var i = 0; i < samples; i++) {
      var x = (i / (samples - 1)) * 2 - 1;
      curve[i] = Math.tanh ? Math.tanh(x * k) : (x * (1 + k * 0.25)) / (1 + Math.abs(x * k));
    }
    return curve;
  }

  function buildImpulseResponse(seconds, decay) {
    var sr = ctx.sampleRate;
    var len = Math.floor(sr * seconds);
    var ir = ctx.createBuffer(2, len, sr);
    for (var ch = 0; ch < 2; ch++) {
      var data = ir.getChannelData(ch);
      var lp = 0;
      for (var i = 0; i < len; i++) {
        var env = Math.pow(1 - i / len, decay);
        var white = Math.random() * 2 - 1;
        // Darken tail smoothly like dense fog-dampened orchard trees
        lp += (white - lp) * (0.28 + 0.45 * (1 - i / len));
        data[i] = lp * env;
      }
    }
    return ir;
  }

  function loopNoiseSource(type) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffers[type] || noiseBuffers.pink;
    src.loop = true;
    src.start(safeTime(0));
    return src;
  }

  /* ========================================================================
     AUDIO CONTEXT INITIALIZATION & SETTINGS SYNC
     ======================================================================== */
  function init() {
    if (state.initialized) return true;
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      ctx = new AudioCtx();
    } catch (err) {
      return false;
    }

    buildNoiseBuffers();
    softClipCurve = buildSoftClipCurve(3.4);

    // Master limiter keeps overlapping scares from digitally clipping speakers
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 12;
    limiter.ratio.value = 10;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.14;
    limiter.connect(ctx.destination);

    masterGain = ctx.createGain();
    masterGain.connect(limiter);

    // Auditory dread tunnel low-pass filter (muffles world as pulse hits 165 BPM)
    tunnelFilter = ctx.createBiquadFilter();
    tunnelFilter.type = "lowpass";
    tunnelFilter.frequency.value = 20000;
    tunnelFilter.Q.value = 0.7;
    tunnelFilter.connect(masterGain);

    ambienceGain = ctx.createGain();
    ambienceGain.connect(tunnelFilter);

    sfxGain = ctx.createGain();
    sfxGain.connect(tunnelFilter);

    heartbeatGain = ctx.createGain();
    heartbeatGain.connect(masterGain); // stays clear and pounding under tunnel effect

    // Procedural outdoor orchard reverb bus
    reverbNode = ctx.createConvolver();
    reverbNode.buffer = buildImpulseResponse(2.1, 2.4);
    reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.45;
    reverbSend.connect(reverbNode);
    reverbNode.connect(tunnelFilter);

    state.initialized = true;

    if (window.PaleOrchardUI && typeof window.PaleOrchardUI.getSettings === "function") {
      applySettings(window.PaleOrchardUI.getSettings());
    } else {
      applySettings(state.settings);
    }

    return true;
  }

  function unlock() {
    if (!state.initialized && !init()) return false;
    if (ctx.state === "suspended") {
      try {
        ctx.resume();
      } catch (err) {}
    }
    state.unlocked = ctx.state !== "closed";
    if (!state.ambienceRunning && !state.paused) {
      startAmbience();
    }
    return state.unlocked;
  }

  function applySettings(s) {
    if (!s) return;
    state.settings.masterVolume = clamp(Number(s.masterVolume), 0, 100);
    state.settings.ambienceVolume = clamp(Number(s.ambienceVolume), 0, 100);
    state.settings.sfxVolume = clamp(Number(s.sfxVolume), 0, 100);
    state.settings.heartbeatVolume = clamp(Number(s.heartbeatVolume), 0, 100);

    if (!ctx) return;
    var now = safeTime(0);
    var m = state.paused ? 0 : (state.settings.masterVolume / 100);
    masterGain.gain.setTargetAtTime(m, now, 0.04);
    ambienceGain.gain.setTargetAtTime(state.settings.ambienceVolume / 100, now, 0.05);
    sfxGain.gain.setTargetAtTime(state.settings.sfxVolume / 100, now, 0.04);
    heartbeatGain.gain.setTargetAtTime(state.settings.heartbeatVolume / 100, now, 0.04);
  }

  /* ========================================================================
     CONTINUOUS ENVIRONMENTAL BED (WIND, GRASS RUSTLE, SUB-BASS DRONE)
     ======================================================================== */
  function startAmbience() {
    if (!state.initialized && !init()) return;
    if (state.ambienceRunning) return;

    // 1. Howling Twilight Wind through Pine Needles (dual band + whistle)
    var windSrcA = loopNoiseSource("pink");
    var windFilterA = ctx.createBiquadFilter();
    windFilterA.type = "bandpass";
    windFilterA.frequency.value = 340;
    windFilterA.Q.value = 2.4;
    var windGainA = ctx.createGain();
    windGainA.gain.value = 0.24;
    windSrcA.connect(windFilterA);
    windFilterA.connect(windGainA);
    connectOutput(windGainA, ambienceGain, 0.18);

    var windSrcB = loopNoiseSource("white");
    var windFilterB = ctx.createBiquadFilter();
    windFilterB.type = "bandpass";
    windFilterB.frequency.value = 1150;
    windFilterB.Q.value = 5.5;
    var windGainB = ctx.createGain();
    windGainB.gain.value = 0.05;
    var windPanB = createPanner(0.2);
    windSrcB.connect(windFilterB);
    windFilterB.connect(windGainB);
    windGainB.connect(windPanB);
    windPanB.connect(ambienceGain);

    var windBedSrc = loopNoiseSource("brown");
    var windBedGain = ctx.createGain();
    windBedGain.gain.value = 0.22;
    windBedSrc.connect(windBedGain);
    windBedGain.connect(ambienceGain);

    windNodes = {
      srcA: windSrcA,
      srcB: windSrcB,
      bedSrc: windBedSrc,
      filterA: windFilterA,
      filterB: windFilterB,
      gainA: windGainA,
      gainB: windGainB,
      panB: windPanB
    };

    // 2. Movement-Synced Rustling Tall Grass
    var gSrc = loopNoiseSource("white");
    var gFilter = ctx.createBiquadFilter();
    gFilter.type = "bandpass";
    gFilter.frequency.value = 2400;
    gFilter.Q.value = 1.6;
    var gGain = ctx.createGain();
    gGain.gain.value = 0.0;
    gSrc.connect(gFilter);
    gFilter.connect(gGain);
    gGain.connect(sfxGain);

    grassNodes = { src: gSrc, filter: gFilter, gain: gGain };

    // 3. Proximity Sub-Bass Dread Drone (38Hz–55Hz + gentle harmonic warmth)
    var oscA = ctx.createOscillator();
    oscA.type = "sine";
    oscA.frequency.value = 39;

    var oscB = ctx.createOscillator();
    oscB.type = "triangle";
    oscB.frequency.value = 43.5;

    var shaper = ctx.createWaveShaper();
    shaper.curve = softClipCurve;

    var dFilter = ctx.createBiquadFilter();
    dFilter.type = "lowpass";
    dFilter.frequency.value = 120;
    dFilter.Q.value = 1.2;

    var dGain = ctx.createGain();
    dGain.gain.value = 0.0001;

    oscA.connect(shaper);
    oscB.connect(shaper);
    shaper.connect(dFilter);
    dFilter.connect(dGain);
    dGain.connect(heartbeatGain);

    oscA.start(safeTime(0));
    oscB.start(safeTime(0));

    droneNodes = { oscA: oscA, oscB: oscB, filter: dFilter, gain: dGain };
    state.ambienceRunning = true;
  }

  function stopAmbience() {
    if (!state.ambienceRunning) return;
    function kill(node) {
      try { if (node && typeof node.stop === "function") node.stop(); } catch (err) {}
      try { if (node && typeof node.disconnect === "function") node.disconnect(); } catch (err) {}
    }
    if (windNodes) {
      kill(windNodes.srcA); kill(windNodes.srcB); kill(windNodes.bedSrc);
      windNodes = null;
    }
    if (grassNodes) {
      kill(grassNodes.src);
      grassNodes = null;
    }
    if (droneNodes) {
      kill(droneNodes.oscA); kill(droneNodes.oscB);
      droneNodes = null;
    }
    stopDragScrape();
    state.ambienceRunning = false;
  }

  /* ========================================================================
     AMBIENT EVENTS: THUNDER, FENCE CREAKS, DRY TWIG RATTLES, HEARTBEAT
     ======================================================================== */
  function triggerThunder(intensity, delaySec) {
    if (!ctx || state.paused) return;
    var inten = clamp(typeof intensity === "number" ? intensity : 0.75, 0.15, 1.0);
    var t0 = safeTime(delaySec || 0);

    // Low-pass distant rolling rumble
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffers.brown;
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(160 + inten * 180, t0);
    filter.frequency.exponentialRampToValueAtTime(48, t0 + 3.4 + inten * 1.4);

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.55 * inten, t0 + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.24 * inten, t0 + 0.85);
    gain.gain.linearRampToValueAtTime(0.32 * inten, t0 + 1.4);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 4.4);

    var pan = createPanner((Math.random() - 0.5) * 1.2);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    connectOutput(pan, ambienceGain, 0.42);
    src.start(t0);
    src.stop(t0 + 4.5);

    // High atmospheric snap crackle for close bolts
    if (inten > 0.55) {
      var crack = ctx.createBufferSource();
      crack.buffer = noiseBuffers.white;
      var cf = ctx.createBiquadFilter();
      cf.type = "bandpass";
      cf.frequency.setValueAtTime(980, t0);
      cf.Q.value = 1.2;
      var cg = ctx.createGain();
      cg.gain.setValueAtTime(0.0001, t0);
      cg.gain.linearRampToValueAtTime(0.22 * inten, t0 + 0.015);
      cg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.38);
      crack.connect(cf);
      cf.connect(cg);
      connectOutput(cg, ambienceGain, 0.35);
      crack.start(t0);
      crack.stop(t0 + 0.42);
    }
  }

  function playFenceCreak(panVal) {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var dur = 0.55 + Math.random() * 0.75;
    var baseFreq = 92 + Math.random() * 68;

    var osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(baseFreq, t0);
    osc.frequency.linearRampToValueAtTime(baseFreq * (0.82 + Math.random() * 0.44), t0 + dur);

    // Stick-slip wooden stutter modulation
    var lfo = ctx.createOscillator();
    lfo.frequency.setValueAtTime(14 + Math.random() * 14, t0);
    var lfoGain = ctx.createGain();
    lfoGain.gain.value = 18;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(420 + Math.random() * 260, t0);
    bp.Q.value = 4.8;

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.055, t0 + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    var pan = createPanner(typeof panVal === "number" ? panVal : (Math.random() - 0.5) * 1.4);
    osc.connect(bp);
    bp.connect(gain);
    gain.connect(pan);
    connectOutput(pan, ambienceGain, 0.35);

    osc.start(t0); lfo.start(t0);
    osc.stop(t0 + dur + 0.05); lfo.stop(t0 + dur + 0.05);
  }

  /* Dry rattling wicker twigs when effigy stalks closer */
  function playTwigRattle(intensity, panVal) {
    if (!ctx || state.paused) return;
    var count = 2 + Math.floor(Math.random() * 4);
    var inten = clamp(intensity || 0.5, 0.1, 1.0);
    var basePan = typeof panVal === "number" ? panVal : (Math.random() - 0.5) * 1.5;

    for (var k = 0; k < count; k++) {
      var t = safeTime(k * (0.045 + Math.random() * 0.075));
      var src = ctx.createBufferSource();
      src.buffer = noiseBuffers.white;
      var bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1100 + Math.random() * 1400, t);
      bp.Q.value = 8.5;

      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11 * inten, t + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);

      var pan = createPanner(clamp(basePan + (Math.random() - 0.5) * 0.25, -1, 1));
      src.connect(bp); bp.connect(gain); gain.connect(pan);
      connectOutput(pan, sfxGain, 0.22);
      src.start(t);
      src.stop(t + 0.06);
    }
  }

  function triggerHeartBeatThump(isDub, level) {
    if (!ctx || state.paused || level <= 0.02) return;
    var t0 = safeTime(0);

    var osc = ctx.createOscillator();
    osc.type = "sine";
    var fStart = isDub ? 112 : 92;
    var fEnd = isDub ? 52 : 40;
    osc.frequency.setValueAtTime(fStart, t0);
    osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + (isDub ? 0.085 : 0.12));

    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = isDub ? 175 : 145;

    var gain = ctx.createGain();
    var peak = clamp(level * (isDub ? 0.42 : 0.62), 0.001, 0.85);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + (isDub ? 0.12 : 0.17));

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(heartbeatGain);
    osc.start(t0);
    osc.stop(t0 + 0.2);
  }

  /* ========================================================================
     DYNAMIC FOOTSTEPS (GRAVEL, MUD, WOOD, STONE, GRASS)
     ======================================================================== */
  function playFootstep(surface, intensity, panVal) {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var surf = surface || state.motion.surface || "mud";
    var vol = clamp(typeof intensity === "number" ? intensity : 0.6, 0.1, 1.0);
    var pan = createPanner(typeof panVal === "number" ? panVal : (Math.random() - 0.5) * 0.18);
    var jitter = 0.88 + Math.random() * 0.24;

    if (surf === "gravel" || surf === "grass") {
      var n = ctx.createBufferSource();
      n.buffer = noiseBuffers.white;
      var bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime((surf === "gravel" ? 1900 : 2800) * jitter, t0);
      bp.Q.value = surf === "gravel" ? 1.4 : 2.1;

      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime((surf === "gravel" ? 0.22 : 0.12) * vol, t0 + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + (surf === "gravel" ? 0.11 : 0.14));

      n.connect(bp); bp.connect(g); g.connect(pan);
      connectOutput(pan, sfxGain, 0.08);
      n.start(t0); n.stop(t0 + 0.16);
    } else if (surf === "wood") {
      // Hollow cabin floorboard thud + brief creak whisper
      var osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(145 * jitter, t0);
      osc.frequency.exponentialRampToValueAtTime(52, t0 + 0.09);

      var wg = ctx.createGain();
      wg.gain.setValueAtTime(0.0001, t0);
      wg.gain.linearRampToValueAtTime(0.32 * vol, t0 + 0.008);
      wg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);

      osc.connect(wg); wg.connect(pan);
      connectOutput(pan, sfxGain, 0.22);
      osc.start(t0); osc.stop(t0 + 0.12);

      if (Math.random() < 0.28) {
        var sq = ctx.createOscillator();
        sq.type = "sawtooth";
        sq.frequency.setValueAtTime(290 * jitter, t0 + 0.03);
        sq.frequency.linearRampToValueAtTime(240 * jitter, t0 + 0.16);
        var sf = ctx.createBiquadFilter();
        sf.type = "bandpass"; sf.frequency.value = 620; sf.Q.value = 5.5;
        var sg = ctx.createGain();
        sg.gain.setValueAtTime(0.0001, t0 + 0.03);
        sg.gain.linearRampToValueAtTime(0.035 * vol, t0 + 0.06);
        sg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        sq.connect(sf); sf.connect(sg); sg.connect(sfxGain);
        sq.start(t0 + 0.03); sq.stop(t0 + 0.2);
      }
    } else if (surf === "stone") {
      // Crisp mausoleum heel tap with subtle reverb echo
      var stOsc = ctx.createOscillator();
      stOsc.type = "sine";
      stOsc.frequency.setValueAtTime(240 * jitter, t0);
      stOsc.frequency.exponentialRampToValueAtTime(84, t0 + 0.06);
      var stG = ctx.createGain();
      stG.gain.setValueAtTime(0.0001, t0);
      stG.gain.linearRampToValueAtTime(0.24 * vol, t0 + 0.004);
      stG.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.075);

      var stNoise = ctx.createBufferSource();
      stNoise.buffer = noiseBuffers.white;
      var stF = ctx.createBiquadFilter();
      stF.type = "highpass"; stF.frequency.value = 1800;
      var stNg = ctx.createGain();
      stNg.gain.setValueAtTime(0.0001, t0);
      stNg.gain.linearRampToValueAtTime(0.11 * vol, t0 + 0.003);
      stNg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);

      stOsc.connect(stG); stG.connect(pan);
      stNoise.connect(stF); stF.connect(stNg); stNg.connect(pan);
      connectOutput(pan, sfxGain, 0.36);
      stOsc.start(t0); stOsc.stop(t0 + 0.09);
      stNoise.start(t0); stNoise.stop(t0 + 0.06);
    } else {
      // Wet Mud squelch + soft boot thud
      var mNoise = ctx.createBufferSource();
      mNoise.buffer = noiseBuffers.pink;
      var mBp = ctx.createBiquadFilter();
      mBp.type = "bandpass";
      mBp.frequency.setValueAtTime(520 * jitter, t0);
      mBp.frequency.exponentialRampToValueAtTime(1250 * jitter, t0 + 0.09);
      mBp.Q.value = 2.6;

      var mg = ctx.createGain();
      mg.gain.setValueAtTime(0.0001, t0);
      mg.gain.linearRampToValueAtTime(0.24 * vol, t0 + 0.02);
      mg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13);

      var thud = ctx.createOscillator();
      thud.type = "sine";
      thud.frequency.setValueAtTime(98 * jitter, t0);
      thud.frequency.exponentialRampToValueAtTime(42, t0 + 0.07);
      var tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, t0);
      tg.gain.linearRampToValueAtTime(0.22 * vol, t0 + 0.01);
      tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);

      mNoise.connect(mBp); mBp.connect(mg); mg.connect(pan);
      thud.connect(tg); tg.connect(pan);
      connectOutput(pan, sfxGain, 0.1);
      mNoise.start(t0); mNoise.stop(t0 + 0.15);
      thud.start(t0); thud.stop(t0 + 0.1);
    }
  }

  /* ========================================================================
     JUMP-SCARE STINGERS, TELEPORT SNAP & GAME-OVER DISTORTION
     ======================================================================== */
  function playJumpScare(intensity) {
    if (!ctx) return;
    unlock();
    var inten = clamp(typeof intensity === "number" ? intensity : 1.0, 0.3, 1.0);
    var t0 = safeTime(0);

    // Dissonant bowed brass/string cluster (tritone + minor 2nd beating)
    var freqs = [110, 155.56, 164.81, 311.13, 329.63, 466.16];
    var bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, t0);
    bus.gain.linearRampToValueAtTime(0.42 * inten, t0 + 0.02);
    bus.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.85);

    var shaper = ctx.createWaveShaper();
    shaper.curve = softClipCurve;
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(3400, t0);
    lp.frequency.exponentialRampToValueAtTime(420, t0 + 1.7);

    shaper.connect(lp);
    lp.connect(bus);
    connectOutput(bus, heartbeatGain, 0.65);

    for (var i = 0; i < freqs.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(freqs[i], t0);
      osc.frequency.linearRampToValueAtTime(freqs[i] * (0.96 + Math.random() * 0.08), t0 + 1.8);
      osc.connect(shaper);
      osc.start(t0);
      osc.stop(t0 + 1.9);
    }

    // Sub impact boom
    var sub = ctx.createOscillator();
    sub.type = "sine";
    sub.frequency.setValueAtTime(118, t0);
    sub.frequency.exponentialRampToValueAtTime(28, t0 + 0.48);
    var sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, t0);
    sg.gain.linearRampToValueAtTime(0.65 * inten, t0 + 0.01);
    sg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
    sub.connect(sg); sg.connect(heartbeatGain);
    sub.start(t0); sub.stop(t0 + 0.6);
  }

  function playTeleportSnap(panVal) {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var pan = createPanner(typeof panVal === "number" ? panVal : (Math.random() > 0.5 ? 0.75 : -0.75));

    // Sudden dry wooden crack behind player
    var noise = ctx.createBufferSource();
    noise.buffer = noiseBuffers.white;
    var hp = ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.setValueAtTime(1650, t0);
    hp.Q.value = 1.6;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.58, t0 + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.095);

    var pop = ctx.createOscillator();
    pop.type = "triangle";
    pop.frequency.setValueAtTime(360, t0);
    pop.frequency.exponentialRampToValueAtTime(74, t0 + 0.08);
    var pg = ctx.createGain();
    pg.gain.setValueAtTime(0.0001, t0);
    pg.gain.linearRampToValueAtTime(0.42, t0 + 0.004);
    pg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.1);

    noise.connect(hp); hp.connect(g); g.connect(pan);
    pop.connect(pg); pg.connect(pan);
    connectOutput(pan, sfxGain, 0.45);
    noise.start(t0); noise.stop(t0 + 0.12);
    pop.start(t0); pop.stop(t0 + 0.12);
  }

  /* Tape-stop static distortion on capture / game-over */
  function playCaptureDistortion() {
    if (!ctx) return;
    unlock();
    var t0 = safeTime(0);

    var staticSrc = ctx.createBufferSource();
    staticSrc.buffer = noiseBuffers.white;
    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(2200, t0);
    bp.frequency.exponentialRampToValueAtTime(140, t0 + 1.6);
    bp.Q.value = 2.4;

    var shaper = ctx.createWaveShaper();
    shaper.curve = buildSoftClipCurve(7.5);

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.55, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.0);

    staticSrc.connect(shaper);
    shaper.connect(bp);
    bp.connect(g);
    g.connect(heartbeatGain);
    staticSrc.start(t0);
    staticSrc.stop(t0 + 2.1);

    // Pitch-plunging analog tape stop tone
    var osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(220, t0);
    osc.frequency.exponentialRampToValueAtTime(22, t0 + 1.85);
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(1400, t0);
    lp.frequency.exponentialRampToValueAtTime(85, t0 + 1.8);
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.linearRampToValueAtTime(0.38, t0 + 0.02);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.95);
    osc.connect(lp); lp.connect(og); og.connect(heartbeatGain);
    osc.start(t0); osc.stop(t0 + 2.0);
  }

  /* ========================================================================
     TACTILE INTERACTION FOLEY
     ======================================================================== */
  function startDragScrape(material) {
    if (!ctx || state.paused) return;
    if (dragNodes && state.activeDragMaterial === material) return;
    stopDragScrape();

    var mat = material || "stone";
    var src = loopNoiseSource(mat === "metal" ? "white" : "brown");
    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = mat === "metal" ? 960 : (mat === "wood" ? 390 : 250);
    bp.Q.value = mat === "metal" ? 3.8 : 1.7;

    var grit = ctx.createBiquadFilter();
    grit.type = "peaking";
    grit.frequency.value = mat === "stone" ? 720 : 1200;
    grit.gain.value = 6;

    var gain = ctx.createGain();
    gain.gain.value = 0.0001;

    src.connect(bp); bp.connect(grit); grit.connect(gain);
    connectOutput(gain, sfxGain, 0.14);

    dragNodes = { src: src, bp: bp, gain: gain };
    state.activeDragMaterial = mat;
  }

  function updateDragScrape(speed01) {
    if (!dragNodes || !ctx) return;
    var sp = clamp(speed01 || 0, 0, 1);
    var now = safeTime(0);
    var baseFreq = state.activeDragMaterial === "metal" ? 900 : (state.activeDragMaterial === "wood" ? 360 : 220);
    dragNodes.bp.frequency.setTargetAtTime(baseFreq + sp * 280, now, 0.05);
    dragNodes.gain.gain.setTargetAtTime(sp > 0.02 ? (0.04 + sp * 0.24) : 0.0001, now, 0.05);
  }

  function stopDragScrape() {
    if (!dragNodes) return;
    try { dragNodes.src.stop(); } catch (err) {}
    try { dragNodes.src.disconnect(); } catch (err) {}
    dragNodes = null;
    state.activeDragMaterial = null;
  }

  function playFuelSlosh(intensity) {
    if (!ctx || state.paused) return;
    var inten = clamp(intensity || 0.7, 0.2, 1.0);
    for (var i = 0; i < 3; i++) {
      var t = safeTime(i * 0.11 + Math.random() * 0.03);
      var src = ctx.createBufferSource();
      src.buffer = noiseBuffers.pink;
      var bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(320 + i * 110, t);
      bp.frequency.exponentialRampToValueAtTime(640 + i * 90, t + 0.09);
      bp.Q.value = 4.2;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.18 * inten * (1 - i * 0.2), t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      src.connect(bp); bp.connect(g); g.connect(sfxGain);
      src.start(t); src.stop(t + 0.14);
    }
  }

  function playPadlockClick(isUnlock) {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var clicks = isUnlock ? [0, 0.085] : [0];

    for (var c = 0; c < clicks.length; c++) {
      var t = t0 + clicks[c];
      var osc = ctx.createOscillator();
      osc.type = "square";
      osc.frequency.setValueAtTime(isUnlock && c === 1 ? 620 : 1240, t);
      osc.frequency.exponentialRampToValueAtTime(isUnlock && c === 1 ? 180 : 420, t + 0.045);

      var bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = isUnlock && c === 1 ? 1100 : 2100;
      bp.Q.value = 3.2;

      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(isUnlock && c === 1 ? 0.3 : 0.18, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);

      osc.connect(bp); bp.connect(g);
      connectOutput(g, sfxGain, 0.25);
      osc.start(t); osc.stop(t + 0.08);
    }
  }

  function playHingeCreak(duration) {
    if (!ctx || state.paused) return;
    var dur = clamp(duration || 1.25, 0.4, 2.8);
    var t0 = safeTime(0);

    var osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(210, t0);
    osc.frequency.linearRampToValueAtTime(145, t0 + dur * 0.45);
    osc.frequency.linearRampToValueAtTime(280, t0 + dur);

    var lfo = ctx.createOscillator();
    lfo.frequency.value = 26;
    var lfoG = ctx.createGain();
    lfoG.gain.value = 34;
    lfo.connect(lfoG);
    lfoG.connect(osc.frequency);

    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(840, t0);
    bp.Q.value = 6.2;

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.11, t0 + 0.08);
    g.gain.linearRampToValueAtTime(0.08, t0 + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(bp); bp.connect(g);
    connectOutput(g, sfxGain, 0.4);
    osc.start(t0); lfo.start(t0);
    osc.stop(t0 + dur + 0.05); lfo.stop(t0 + dur + 0.05);
  }

  function playLanternSpark(isTurningOn) {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);

    if (isTurningOn) {
      // Flint scratch
      var flint = ctx.createBufferSource();
      flint.buffer = noiseBuffers.white;
      var hp = ctx.createBiquadFilter();
      hp.type = "highpass"; hp.frequency.value = 3200;
      var fg = ctx.createGain();
      fg.gain.setValueAtTime(0.0001, t0);
      fg.gain.linearRampToValueAtTime(0.26, t0 + 0.008);
      fg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.06);
      flint.connect(hp); hp.connect(fg); fg.connect(sfxGain);
      flint.start(t0); flint.stop(t0 + 0.08);

      // Soft warm ignition puff
      var puff = ctx.createBufferSource();
      puff.buffer = noiseBuffers.pink;
      var lp = ctx.createBiquadFilter();
      lp.type = "bandpass";
      lp.frequency.setValueAtTime(240, t0 + 0.04);
      lp.frequency.exponentialRampToValueAtTime(520, t0 + 0.24);
      var pg = ctx.createGain();
      pg.gain.setValueAtTime(0.0001, t0 + 0.04);
      pg.gain.linearRampToValueAtTime(0.18, t0 + 0.09);
      pg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      puff.connect(lp); lp.connect(pg); pg.connect(sfxGain);
      puff.start(t0 + 0.04); puff.stop(t0 + 0.32);
    } else {
      // Dousing brass latch puff
      var off = ctx.createBufferSource();
      off.buffer = noiseBuffers.pink;
      var lp2 = ctx.createBiquadFilter();
      lp2.type = "lowpass"; lp2.frequency.value = 460;
      var og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t0);
      og.gain.linearRampToValueAtTime(0.14, t0 + 0.015);
      og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      off.connect(lp2); lp2.connect(og); og.connect(sfxGain);
      off.start(t0); off.stop(t0 + 0.16);
      playPadlockClick(false);
    }
  }

  function playSkillCheckTick(progress01) {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var p = clamp(progress01 || 0, 0, 1);
    var osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880 + p * 540, t0);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.16, t0 + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
    osc.connect(g); g.connect(heartbeatGain);
    osc.start(t0); osc.stop(t0 + 0.06);
  }

  function playSkillCheckSuccess() {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var notes = [587.33, 880.0]; // D5 + A5 tarnished brass chime
    for (var i = 0; i < notes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(notes[i], t0 + i * 0.06);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0 + i * 0.06);
      g.gain.linearRampToValueAtTime(0.24, t0 + i * 0.06 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.06 + 0.65);
      osc.connect(g);
      connectOutput(g, sfxGain, 0.35);
      osc.start(t0 + i * 0.06);
      osc.stop(t0 + i * 0.06 + 0.7);
    }
  }

  function playCrowScreech(panVal) {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var pan = createPanner(typeof panVal === "number" ? panVal : (Math.random() - 0.5) * 1.4);

    for (var c = 0; c < 2; c++) {
      var t = t0 + c * 0.24;
      var osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(920 - c * 110, t);
      osc.frequency.exponentialRampToValueAtTime(510 - c * 60, t + 0.22);

      var rasp = ctx.createOscillator();
      rasp.type = "square";
      rasp.frequency.value = 88;
      var rg = ctx.createGain();
      rg.gain.value = 185;
      rasp.connect(rg);
      rg.connect(osc.frequency);

      var bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1450, t);
      bp.Q.value = 2.8;

      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.23);

      osc.connect(bp); bp.connect(g); g.connect(pan);
      osc.start(t); rasp.start(t);
      osc.stop(t + 0.25); rasp.stop(t + 0.25);
    }
    connectOutput(pan, sfxGain, 0.55);
  }

  function playSkillCheckFail() {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    // Loud metallic snap
    var snap = ctx.createBufferSource();
    snap.buffer = noiseBuffers.white;
    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = 2400; bp.Q.value = 2.0;
    var sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, t0);
    sg.gain.linearRampToValueAtTime(0.55, t0 + 0.003);
    sg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);

    var ring = ctx.createOscillator();
    ring.type = "square";
    ring.frequency.setValueAtTime(760, t0);
    ring.frequency.exponentialRampToValueAtTime(210, t0 + 0.18);
    var rg = ctx.createGain();
    rg.gain.setValueAtTime(0.0001, t0);
    rg.gain.linearRampToValueAtTime(0.26, t0 + 0.004);
    rg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);

    snap.connect(bp); bp.connect(sg); connectOutput(sg, sfxGain, 0.45);
    ring.connect(rg); connectOutput(rg, sfxGain, 0.35);
    snap.start(t0); snap.stop(t0 + 0.16);
    ring.start(t0); ring.stop(t0 + 0.22);

    // Startled crow screech echoing off orchard canopy
    window.setTimeout(function () {
      playCrowScreech((Math.random() - 0.5) * 1.4);
    }, 80);
  }

  function playNoteRustle() {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffers.white;
    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.setValueAtTime(2900, t0); bp.Q.value = 1.8;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.11, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    src.connect(bp); bp.connect(g); g.connect(sfxGain);
    src.start(t0); src.stop(t0 + 0.2);
  }

  function playPickup() {
    if (!ctx || state.paused) return;
    var t0 = safeTime(0);
    var osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(340, t0);
    osc.frequency.exponentialRampToValueAtTime(510, t0 + 0.09);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.16, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    osc.connect(g); g.connect(sfxGain);
    osc.start(t0); osc.stop(t0 + 0.18);
  }

  function playUiHover() {
    if (!ctx || !state.unlocked) return;
    var t0 = safeTime(0);
    var osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(620, t0);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.028, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.04);
    osc.connect(g); g.connect(masterGain);
    osc.start(t0); osc.stop(t0 + 0.05);
  }

  function playUiClick() {
    if (!ctx || !state.unlocked) return;
    var t0 = safeTime(0);
    var osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(420, t0);
    osc.frequency.exponentialRampToValueAtTime(190, t0 + 0.055);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.085, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);
    osc.connect(g); g.connect(masterGain);
    osc.start(t0); osc.stop(t0 + 0.08);
  }

  /* ========================================================================
     REAL-TIME UPDATE LOOP (CALLED BY engine.js OR INTERNAL FALLBACK TIMER)
     ======================================================================== */
  function updatePlayerMotion(opts) {
    if (!opts) return;
    if (typeof opts.speed === "number") state.motion.speed = opts.speed;
    if (typeof opts.maxSpeed === "number") state.motion.maxSpeed = Math.max(0.5, opts.maxSpeed);
    if (typeof opts.surface === "string") state.motion.surface = opts.surface;
    if (typeof opts.crouched === "boolean") state.motion.crouched = opts.crouched;
    if (typeof opts.sprinting === "boolean") state.motion.sprinting = opts.sprinting;
    if (typeof opts.inGrass === "boolean") state.motion.inGrass = opts.inGrass;
    state.motion.moving = state.motion.speed > 0.25;
  }

  function setThreatState(opts) {
    if (!opts) return;
    if (typeof opts.proximity === "number") {
      state.proximity = clamp(opts.proximity, 0, 1);
    } else if (typeof opts.distance === "number" && typeof opts.maxDistance === "number") {
      state.proximity = clamp(1 - opts.distance / Math.max(1, opts.maxDistance), 0, 1);
    }
    if (typeof opts.stress === "number") state.stress = clamp(opts.stress, 0, 1);
    if (typeof opts.effigyVisible === "boolean") state.effigyVisible = opts.effigyVisible;
  }

  function update(dt) {
    if (!ctx || state.paused || !state.ambienceRunning) return;
    var stepDt = clamp(dt || 0.016, 0, 0.1);
    state.time += stepDt;
    var now = safeTime(0);

    // 1. Modulate howling twilight wind gusts
    if (windNodes) {
      var gust = 0.5 + 0.5 * Math.sin(state.time * 0.24) * Math.sin(state.time * 0.11 + 1.1);
      windNodes.filterA.frequency.setTargetAtTime(240 + gust * 460, now, 0.25);
      windNodes.gainA.gain.setTargetAtTime(0.14 + gust * 0.22, now, 0.25);
      windNodes.filterB.frequency.setTargetAtTime(860 + gust * 680, now, 0.3);
      windNodes.gainB.gain.setTargetAtTime(0.02 + gust * 0.075, now, 0.3);
      if (windNodes.panB && windNodes.panB.pan) {
        windNodes.panB.pan.setTargetAtTime(Math.sin(state.time * 0.18) * 0.7, now, 0.2);
      }
    }

    // 2. Movement-synced tall grass rustling + footsteps
    var speedNorm = clamp(state.motion.speed / state.motion.maxSpeed, 0, 1.4);
    if (grassNodes) {
      var rustleTarget = (state.mode === "gameplay" && state.motion.inGrass && state.motion.moving)
        ? clamp(speedNorm * (state.motion.crouched ? 0.06 : 0.18), 0, 0.22)
        : 0.0001;
      grassNodes.gain.gain.setTargetAtTime(rustleTarget, now, 0.08);
      grassNodes.filter.frequency.setTargetAtTime(1900 + speedNorm * 1400, now, 0.08);
    }

    if (state.mode === "gameplay" && state.motion.moving) {
      state.footstepTimer -= stepDt;
      if (state.footstepTimer <= 0) {
        var stepVol = state.motion.crouched ? 0.3 : (state.motion.sprinting ? 0.92 : 0.62);
        playFootstep(state.motion.surface, stepVol);
        state.footstepTimer = state.motion.sprinting ? 0.31 : (state.motion.crouched ? 0.76 : 0.52);
      }
    } else {
      state.footstepTimer = Math.min(state.footstepTimer, 0.12);
    }

    // 3. Proximity Dread Engine: 38Hz-55Hz sub-bass drone + tunnel LPF + 65-165 BPM lub-dub
    var dread = state.mode === "gameplay"
      ? clamp(Math.max(state.proximity, state.stress * 0.88) + (state.effigyVisible ? 0.16 : 0), 0, 1)
      : 0;

    if (droneNodes) {
      var baseFreq = 38 + dread * 11;
      droneNodes.oscA.frequency.setTargetAtTime(baseFreq, now, 0.2);
      droneNodes.oscB.frequency.setTargetAtTime(baseFreq + 4.2 + dread * 1.8, now, 0.2);
      droneNodes.filter.frequency.setTargetAtTime(110 + dread * 125, now, 0.2);
      droneNodes.gain.gain.setTargetAtTime(dread > 0.05 ? (0.04 + dread * 0.38) : 0.0001, now, 0.25);
    }

    // Subtle low-pass auditory tunnel muffling ambient/sfx as dread peaks
    if (tunnelFilter) {
      var tunnelCutoff = 20000 - Math.pow(dread, 1.35) * 19540;
      tunnelFilter.frequency.setTargetAtTime(clamp(tunnelCutoff, 460, 20000), now, 0.22);
      tunnelFilter.Q.setTargetAtTime(0.7 + dread * 1.1, now, 0.25);
    }

    // Heartbeat scheduler (65 BPM calm -> 165 BPM panic)
    var targetBpm = 65 + dread * 100;
    state.currentBpm += (targetBpm - state.currentBpm) * Math.min(1, stepDt * 3.0);
    var hbLevel = state.mode === "gameplay" ? (dread > 0.06 ? (0.14 + dread * 0.72) : 0) : 0;

    if (hbLevel > 0.02) {
      state.heartbeatTimer -= stepDt;
      if (state.heartbeatTimer <= 0) {
        var period = 60 / state.currentBpm;
        triggerHeartBeatThump(false, hbLevel);
        state.pendingDubTimer = clamp(period * 0.24, 0.11, 0.22);
        state.heartbeatTimer = period;
      }
      if (state.pendingDubTimer > 0) {
        state.pendingDubTimer -= stepDt;
        if (state.pendingDubTimer <= 0) {
          triggerHeartBeatThump(true, hbLevel);
          state.pendingDubTimer = -1;
        }
      }
    }

    // 4. Random dry twig rattles scaled by proximity
    if (state.mode === "gameplay" && state.proximity > 0.18) {
      state.nextTwigTimer -= stepDt;
      if (state.nextTwigTimer <= 0) {
        playTwigRattle(0.25 + state.proximity * 0.75);
        state.nextTwigTimer = lerp(4.8, 0.9, state.proximity) + Math.random() * 1.2;
      }
    }

    // 5. Occasional wooden fence creaks
    state.nextCreakTimer -= stepDt;
    if (state.nextCreakTimer <= 0) {
      playFenceCreak();
      state.nextCreakTimer = 8.0 + Math.random() * 12.0;
    }

    // 6. Distant randomized rolling thunder
    state.nextThunderTimer -= stepDt;
    if (state.nextThunderTimer <= 0) {
      triggerThunder(0.35 + Math.random() * 0.5, 0);
      state.nextThunderTimer = 11.0 + Math.random() * 14.0;
    }
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function setPaused(paused) {
    state.paused = !!paused;
    if (state.paused) stopDragScrape();
    applySettings(state.settings);
  }

  function setMode(mode) {
    state.mode = mode || "title";
    if (mode !== "gameplay") {
      state.proximity = 0;
      state.stress = 0;
      state.effigyVisible = false;
      state.motion.moving = false;
      state.motion.speed = 0;
      stopDragScrape();
    }
  }

  /* ========================================================================
     GLOBAL LIFECYCLE & GESTURE UNLOCK WIRING
     ======================================================================== */
  var internalTickLast = 0;
  var engineOwnsTick = false;

  function internalTick(ts) {
    if (!engineOwnsTick) {
      if (!internalTickLast) internalTickLast = ts;
      var dt = (ts - internalTickLast) / 1000;
      internalTickLast = ts;
      update(dt);
    }
    window.requestAnimationFrame(internalTick);
  }

  function handleFirstGesture() {
    unlock();
  }

  document.addEventListener("pointerdown", handleFirstGesture, { passive: true });
  document.addEventListener("touchstart", handleFirstGesture, { passive: true });
  document.addEventListener("keydown", handleFirstGesture, { passive: true });

  window.addEventListener("paleorchard:settingschange", function (e) {
    if (e && e.detail) applySettings(e.detail);
  });

  document.addEventListener("visibilitychange", function () {
    if (!ctx) return;
    if (document.hidden) {
      masterGain.gain.setTargetAtTime(0, safeTime(0), 0.05);
    } else {
      applySettings(state.settings);
    }
  });

  document.addEventListener("DOMContentLoaded", function () {
    // Subtle tactile audio feedback on primary UI buttons once unlocked
    var uiButtons = document.querySelectorAll(".menu-btn, .btn-primary, .btn-secondary, .btn-danger, .btn-danger-outline, .tab-btn");
    for (var i = 0; i < uiButtons.length; i++) {
      uiButtons[i].addEventListener("mouseenter", playUiHover);
      uiButtons[i].addEventListener("click", playUiClick);
    }
    window.requestAnimationFrame(internalTick);
  });

  window.PaleOrchardAudio = {
    init: init,
    unlock: unlock,
    isUnlocked: function () { return state.unlocked; },
    startAmbience: startAmbience,
    stopAmbience: stopAmbience,
    setPaused: setPaused,
    setMode: setMode,
    applySettings: applySettings,
    update: function (dt) {
      engineOwnsTick = true;
      update(dt);
    },
    updatePlayerMotion: updatePlayerMotion,
    setThreatState: setThreatState,
    getBpm: function () { return Math.round(state.currentBpm); },

    // Environmental & Scare triggers
    triggerThunder: triggerThunder,
    playFenceCreak: playFenceCreak,
    playTwigRattle: playTwigRattle,
    playFootstep: playFootstep,
    playJumpScare: playJumpScare,
    playTeleportSnap: playTeleportSnap,
    playCaptureDistortion: playCaptureDistortion,
    playGameOverDistortion: playCaptureDistortion,

    // Tactile Foley
    startDragScrape: startDragScrape,
    updateDragScrape: updateDragScrape,
    stopDragScrape: stopDragScrape,
    playFuelSlosh: playFuelSlosh,
    playPadlockClick: playPadlockClick,
    playHingeCreak: playHingeCreak,
    playLanternSpark: playLanternSpark,
    playSkillCheckTick: playSkillCheckTick,
    playSkillCheckSuccess: playSkillCheckSuccess,
    playSkillCheckFail: playSkillCheckFail,
    playCrowScreech: playCrowScreech,
    playNoteRustle: playNoteRustle,
    playPickup: playPickup,
    playUiHover: playUiHover,
    playUiClick: playUiClick
  };
})();
