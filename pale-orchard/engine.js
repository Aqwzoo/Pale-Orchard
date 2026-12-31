/**
 * PALE ORCHARD — engine.js
 * ============================================================================
 * Three.js r128 PS1 Rendering Pipeline, Live TitleScene, Fixed 60Hz Swept
 * AABB + Cylinder Collision Solver, Flickering Oil Lantern, Physical Drag
 * System, Heartbeat Skill Checks, and Universal Desktop / Dual-Thumbstick
 * Touch Controls.
 *
 * Zero ES modules, zero build step, 100% file:// compatible.
 * Registers:
 *   - window.TitleScene (picked up automatically by ui.js)
 *   - window.GameEngine (called by ui.js Start/Load/Pause/Resume/Title)
 *   - window.PaleOrchardEngine (diagnostics & future entities.js/puzzles.js API)
 * ============================================================================
 */

(function () {
  "use strict";

  /* ========================================================================
     SHARED PS1 SHADER JITTER UNIFORMS (ZERO RECOMPILES ON TOGGLE)
     ======================================================================== */
  var ps1Uniforms = {
    uPs1Jitter: { value: 1.0 },
    uPs1Grid: { value: null } // initialized to THREE.Vector2 once Three loads
  };

  function injectPs1VertexSnap(material) {
    if (!material || material._poPs1Injected) return material;
    material._poPs1Injected = true;
    material.customProgramCacheKey = function () {
      return "po_ps1_snap_v1";
    };
    material.onBeforeCompile = function (shader) {
      if (!ps1Uniforms.uPs1Grid.value && window.THREE) {
        ps1Uniforms.uPs1Grid.value = new window.THREE.Vector2(160, 120);
      }
      shader.uniforms.uPs1Jitter = ps1Uniforms.uPs1Jitter;
      shader.uniforms.uPs1Grid = ps1Uniforms.uPs1Grid;

      if (shader.vertexShader.indexOf("uniform float uPs1Jitter;") === -1) {
        shader.vertexShader =
          "uniform float uPs1Jitter;\nuniform vec2 uPs1Grid;\n" +
          shader.vertexShader;
      }

      if (shader.vertexShader.indexOf("#include <project_vertex>") !== -1) {
        shader.vertexShader = shader.vertexShader.replace(
          "#include <project_vertex>",
          [
            "#include <project_vertex>",
            "if (uPs1Jitter > 0.5) {",
            "  float poW = max(abs(gl_Position.w), 0.0001);",
            "  vec2 poNdc = gl_Position.xy / poW;",
            "  poNdc = floor(poNdc * uPs1Grid + 0.5) / uPs1Grid;",
            "  gl_Position.xy = poNdc * poW;",
            "}"
          ].join("\n")
        );
      }
    };
    material.needsUpdate = true;
    return material;
  }

  function applyPs1ToScene(root) {
    if (!root || !root.traverse) return;
    root.traverse(function (obj) {
      if (!obj.isMesh || !obj.material) return;
      if (Array.isArray(obj.material)) {
        for (var i = 0; i < obj.material.length; i++) {
          if (!obj.material[i].userData || !obj.material[i].userData.skipPs1Snap) {
            injectPs1VertexSnap(obj.material[i]);
          }
        }
      } else {
        if (!obj.material.userData || !obj.material.userData.skipPs1Snap) {
          injectPs1VertexSnap(obj.material);
        }
      }
    });
  }

  /* ========================================================================
     CONSTANTS & HELPERS
     ======================================================================== */
  var FIXED_DT = 1 / 60;
  var PLAYER_RADIUS = 0.42;
  var STAND_HEIGHT = 1.72;
  var CROUCH_HEIGHT = 1.05;
  var EYE_OFFSET_STAND = 1.56;
  var EYE_OFFSET_CROUCH = 0.94;
  var STEP_UP_MAX = 0.92;
  var WALK_SPEED = 4.2;
  var SPRINT_SPEED = 7.1;
  var CROUCH_SPEED = 2.15;
  var DRAG_SPEED = 2.0;
  var GRAVITY = 20.0;
  var VALLEY_HALF_BOUND = 165.4;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function ui() {
    return window.PaleOrchardUI || null;
  }

  function sfx() {
    return window.PaleOrchardAudio || null;
  }

  function assets() {
    return window.PaleOrchardAssets || null;
  }

  function getSettings() {
    var u = ui();
    if (u && typeof u.getSettings === "function") return u.getSettings();
    return {
      resolution: "0.5",
      ps1Jitter: true,
      crtMode: "subtle",
      shadowQuality: "medium",
      brightness: 1.0,
      fov: 75,
      sensitivity: 1.0,
      invertY: false,
      controlMode: "auto"
    };
  }

  /* ========================================================================
     SHARED WEBGL RENDERER (ONE CONTEXT FOR TITLE + GAMEPLAY)
     ======================================================================== */
  var renderer = null;
  var canvasEl = null;
  var currentSettings = getSettings();
  var internalW = 640;
  var internalH = 360;

  function ensureRenderer(canvas) {
    if (!window.THREE) return null;
    var targetCanvas = canvas || document.getElementById("game-canvas");
    if (!targetCanvas) return null;

    if (renderer && canvasEl === targetCanvas) {
      return renderer;
    }

    canvasEl = targetCanvas;
    if (!ps1Uniforms.uPs1Grid.value) {
      ps1Uniforms.uPs1Grid.value = new window.THREE.Vector2(160, 120);
    }

    renderer = new window.THREE.WebGLRenderer({
      canvas: canvasEl,
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false
    });
    renderer.setPixelRatio(1);
    renderer.autoClear = true;
    renderer.sortObjects = true;
    renderer.shadowMap.type = window.THREE.PCFSoftShadowMap;
    renderer.toneMapping = window.THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;

    applyRendererSettings(currentSettings);
    return renderer;
  }

  function applyRendererSettings(s) {
    if (!s) return;
    currentSettings = Object.assign({}, currentSettings, s);

    if (!window.THREE) return;
    if (!ps1Uniforms.uPs1Grid.value) {
      ps1Uniforms.uPs1Grid.value = new window.THREE.Vector2(160, 120);
    }

    var res = clamp(parseFloat(currentSettings.resolution) || 0.5, 0.2, 1.0);
    internalW = Math.max(160, Math.floor(window.innerWidth * res));
    internalH = Math.max(90, Math.floor(window.innerHeight * res));

    if (renderer) {
      renderer.setSize(internalW, internalH, false);
      var sq = currentSettings.shadowQuality || "medium";
      var enableShadows = sq !== "off";
      if (renderer.shadowMap.enabled !== enableShadows) {
        renderer.shadowMap.enabled = enableShadows;
        renderer.shadowMap.needsUpdate = true;
      }
      // Adjust exposure gently so brightness slider feels responsive even on dark frames
      renderer.toneMappingExposure = 1.15 + (Number(currentSettings.brightness) - 1.0) * 0.25;
    }

    // Update PS1 vertex jitter uniforms immediately
    ps1Uniforms.uPs1Jitter.value = currentSettings.ps1Jitter ? 1.0 : 0.0;
    var gx = Math.max(76, Math.min(260, Math.round(internalW * 0.34)));
    var gy = Math.max(52, Math.min(180, Math.round(internalH * 0.34)));
    ps1Uniforms.uPs1Grid.value.set(gx, gy);

    // Update cameras
    var aspect = window.innerWidth / Math.max(1, window.innerHeight);
    var fov = clamp(Number(currentSettings.fov) || 75, 60, 105);
    if (gameCamera) {
      gameCamera.aspect = aspect;
      gameCamera.fov = fov;
      gameCamera.updateProjectionMatrix();
    }
    if (titleCamera) {
      titleCamera.aspect = aspect;
      titleCamera.updateProjectionMatrix();
    }

    // Shadow map resolution scaling
    updateShadowMapSizes(currentSettings.shadowQuality || "medium");
  }

  function updateShadowMapSizes(quality) {
    var sz = quality === "high" ? 1024 : (quality === "medium" ? 512 : 256);
    var enabled = quality !== "off";
    if (gameMoonLight) {
      gameMoonLight.castShadow = enabled;
      if (enabled && gameMoonLight.shadow.mapSize.x !== sz) {
        gameMoonLight.shadow.mapSize.set(sz, sz);
        if (gameMoonLight.shadow.map) {
          gameMoonLight.shadow.map.dispose();
          gameMoonLight.shadow.map = null;
        }
      }
    }
    if (lanternSpot) {
      lanternSpot.castShadow = enabled && quality !== "low";
      var lSz = quality === "high" ? 512 : 256;
      if (lanternSpot.castShadow && lanternSpot.shadow.mapSize.x !== lSz) {
        lanternSpot.shadow.mapSize.set(lSz, lSz);
        if (lanternSpot.shadow.map) {
          lanternSpot.shadow.map.dispose();
          lanternSpot.shadow.map = null;
        }
      }
    }
  }

  /* ========================================================================
     SHARED PROCEDURAL WICKER EFFIGY BUILDER (USED BY TITLE + WORLD)
     ======================================================================== */
  function buildEffigyMesh(THREE, opts) {
    var cfg = opts || {};
    var scale = cfg.scale || 1.0;
    var seed = cfg.seed || 101;
    var group = new THREE.Group();
    group.name = "AntleredWickerEffigy";

    var barkMat = (assets() && assets().getMaterial("pine_bark", { repeatX: 1, repeatY: 2 })) ||
      new THREE.MeshStandardMaterial({ color: 0x26221e, roughness: 0.95, flatShading: true });
    var wickerMat = (assets() && assets().getMaterial("wicker_effigy", { repeatX: 2, repeatY: 2 })) ||
      new THREE.MeshStandardMaterial({ color: 0x4b4032, roughness: 0.92, flatShading: true });
    var burlapMat = (assets() && assets().getMaterial("burlap_wicker", { repeatX: 1, repeatY: 2 })) ||
      new THREE.MeshStandardMaterial({ color: 0x5c4f3d, roughness: 0.95, flatShading: true });
    var boneMat = new THREE.MeshStandardMaterial({ color: 0xc8c0ae, roughness: 0.78, flatShading: true });

    // Central timber stake
    var stakeGeo = new THREE.CylinderGeometry(0.11 * scale, 0.16 * scale, 5.2 * scale, 6);
    var stake = new THREE.Mesh(stakeGeo, barkMat);
    stake.position.y = 2.6 * scale;
    stake.castShadow = !!cfg.castShadow;
    group.add(stake);

    // Tilted crossbar arms
    var crossGeo = new THREE.CylinderGeometry(0.08 * scale, 0.1 * scale, 3.3 * scale, 6);
    var cross = new THREE.Mesh(crossGeo, barkMat);
    cross.position.y = 3.55 * scale;
    cross.rotation.z = Math.PI * 0.5 + ((seed % 7) - 3) * 0.025;
    cross.castShadow = !!cfg.castShadow;
    group.add(cross);

    // Woven wicker ribcage torso
    var torsoGeo = new THREE.CylinderGeometry(0.76 * scale, 0.34 * scale, 2.25 * scale, 7);
    if (assets()) assets().jitterGeometryVertices(torsoGeo, 0.06 * scale, seed);
    var torso = new THREE.Mesh(torsoGeo, wickerMat);
    torso.position.y = 2.9 * scale;
    torso.castShadow = !!cfg.castShadow;
    group.add(torso);

    // Draping burlap shroud strips
    for (var s = 0; s < 4; s++) {
      var angle = (s / 4) * Math.PI * 2 + 0.4;
      var stripGeo = new THREE.PlaneGeometry(0.36 * scale, 1.45 * scale, 1, 2);
      var stripMat = burlapMat.clone();
      stripMat.side = THREE.DoubleSide;
      var strip = new THREE.Mesh(stripGeo, stripMat);
      strip.position.set(
        Math.cos(angle) * 0.52 * scale,
        2.0 * scale,
        Math.sin(angle) * 0.52 * scale
      );
      strip.rotation.y = -angle + Math.PI * 0.5;
      strip.rotation.x = 0.09;
      group.add(strip);
    }

    // Hanging wicker chimes on crossbar
    for (var h = -1; h <= 1; h += 2) {
      for (var c = 1; c <= 2; c++) {
        var chimeGeo = new THREE.ConeGeometry(0.11 * scale, 0.65 * scale, 5);
        var chime = new THREE.Mesh(chimeGeo, wickerMat);
        chime.position.set(h * (0.7 + c * 0.38) * scale, (3.15 - c * 0.08) * scale, 0.06 * scale);
        chime.rotation.x = Math.PI;
        chime.userData.swayPhase = seed + h * 1.4 + c * 0.7;
        group.add(chime);
      }
    }

    // Pale carved stag-mask skull
    var headGroup = new THREE.Group();
    headGroup.position.set(0, 4.35 * scale, 0.08 * scale);

    var skullGeo = new THREE.OctahedronGeometry(0.42 * scale, 1);
    skullGeo.scale(0.84, 1.25, 0.96);
    var skull = new THREE.Mesh(skullGeo, boneMat);
    skull.castShadow = !!cfg.castShadow;
    headGroup.add(skull);

    var snoutGeo = new THREE.ConeGeometry(0.2 * scale, 0.62 * scale, 5);
    var snout = new THREE.Mesh(snoutGeo, boneMat);
    snout.rotation.x = Math.PI * 0.58;
    snout.position.set(0, -0.18 * scale, 0.38 * scale);
    headGroup.add(snout);

    // Towering branching bone antlers
    for (var side = -1; side <= 1; side += 2) {
      var a1 = new THREE.Mesh(new THREE.CylinderGeometry(0.035 * scale, 0.075 * scale, 1.65 * scale, 5), boneMat);
      a1.position.set(side * 0.56 * scale, 0.72 * scale, -0.04 * scale);
      a1.rotation.z = -side * 0.56;
      a1.rotation.x = -0.12;
      a1.castShadow = !!cfg.castShadow;
      headGroup.add(a1);

      var a2 = new THREE.Mesh(new THREE.CylinderGeometry(0.024 * scale, 0.048 * scale, 1.45 * scale, 5), boneMat);
      a2.position.set(side * 1.15 * scale, 1.68 * scale, -0.12 * scale);
      a2.rotation.z = -side * 0.24;
      headGroup.add(a2);

      var tineA = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * scale, 0.036 * scale, 0.85 * scale, 5), boneMat);
      tineA.position.set(side * 0.88 * scale, 1.38 * scale, 0.14 * scale);
      tineA.rotation.z = -side * 0.92;
      tineA.rotation.x = 0.28;
      headGroup.add(tineA);

      var tineB = new THREE.Mesh(new THREE.CylinderGeometry(0.016 * scale, 0.03 * scale, 0.78 * scale, 5), boneMat);
      tineB.position.set(side * 1.48 * scale, 1.98 * scale, -0.08 * scale);
      tineB.rotation.z = -side * 0.88;
      headGroup.add(tineB);
    }

    group.add(headGroup);
    group.userData.headGroup = headGroup;
    return group;
  }

  /* ========================================================================
     SHARED TWISTED DEAD ORCHARD TREE BUILDER
     ======================================================================== */
  function buildDeadTreeMesh(THREE, opts) {
    var cfg = opts || {};
    var seed = cfg.seed || 7;
    var scale = cfg.scale || 1.0;
    var group = new THREE.Group();

    var barkMat = (assets() && assets().getMaterial("pine_bark", { repeatX: 1, repeatY: 2 })) ||
      new THREE.MeshStandardMaterial({ color: 0x22201d, roughness: 0.94, flatShading: true });
    var foliageMat = (assets() && assets().getMaterial("dead_foliage", { doubleSided: true })) || null;

    var trunkH = (4.2 + (seed % 5) * 0.55) * scale;
    var trunkGeo = new THREE.CylinderGeometry(0.18 * scale, 0.42 * scale, trunkH, 6, 3);
    if (assets()) assets().jitterGeometryVertices(trunkGeo, 0.12 * scale, seed);
    var trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.position.y = trunkH * 0.5 - 0.1;
    trunk.rotation.z = ((seed % 9) - 4) * 0.04;
    trunk.castShadow = !!cfg.castShadow;
    trunk.receiveShadow = true;
    group.add(trunk);

    var branchCount = cfg.detailed ? 6 : 4;
    for (var b = 0; b < branchCount; b++) {
      var ang = (b / branchCount) * Math.PI * 2 + (seed * 0.73);
      var bLen = (2.2 + ((seed + b * 3) % 4) * 0.5) * scale;
      var bGeo = new THREE.CylinderGeometry(0.05 * scale, 0.14 * scale, bLen, 5);
      var bMesh = new THREE.Mesh(bGeo, barkMat);
      var attachY = trunkH * (0.58 + (b % 3) * 0.14);
      bMesh.position.set(
        Math.cos(ang) * bLen * 0.34,
        attachY + bLen * 0.28,
        Math.sin(ang) * bLen * 0.34
      );
      bMesh.rotation.y = -ang;
      bMesh.rotation.z = -0.82 - (b % 2) * 0.24;
      bMesh.castShadow = !!cfg.castShadow;
      group.add(bMesh);

      if (foliageMat) {
        var card = new THREE.Mesh(new THREE.PlaneGeometry(2.6 * scale, 2.4 * scale), foliageMat);
        card.position.set(
          Math.cos(ang) * bLen * 0.72,
          attachY + bLen * 0.55,
          Math.sin(ang) * bLen * 0.72
        );
        card.rotation.y = ang + 0.6;
        group.add(card);
      }
    }

    return group;
  }

  /* ========================================================================
     SHARED STORM SKY DOME (SHADER WITH DRIFTING CLOUDS & LIGHTNING FLASH)
     ======================================================================== */
  function createStormSkyDome(THREE) {
    var uniforms = {
      uTime: { value: 0 },
      uFlash: { value: 0 }
    };
    var mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: uniforms,
      vertexShader: [
        "varying vec3 vDir;",
        "void main() {",
        "  vDir = normalize(position);",
        "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
        "}"
      ].join("\n"),
      fragmentShader: [
        "uniform float uTime;",
        "uniform float uFlash;",
        "varying vec3 vDir;",
        "float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
        "float noise(vec2 p) {",
        "  vec2 i = floor(p); vec2 f = fract(p);",
        "  f = f * f * (3.0 - 2.0 * f);",
        "  float a = hash(i);",
        "  float b = hash(i + vec2(1.0, 0.0));",
        "  float c = hash(i + vec2(0.0, 1.0));",
        "  float d = hash(i + vec2(1.0, 1.0));",
        "  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);",
        "}",
        "float fbm(vec2 p) {",
        "  float v = 0.0; float a = 0.5;",
        "  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }",
        "  return v;",
        "}",
        "void main() {",
        "  float h = clamp(vDir.y, 0.0, 1.0);",
        "  vec3 horizon = vec3(0.11, 0.13, 0.17);",
        "  vec3 zenith = vec3(0.025, 0.032, 0.055);",
        "  vec3 base = mix(horizon, zenith, pow(h, 0.55));",
        "  vec2 uv = vDir.xz / max(h + 0.18, 0.18);",
        "  float c1 = fbm(uv * 1.45 + vec2(uTime * 0.018, uTime * 0.009));",
        "  float c2 = fbm(uv * 2.9 - vec2(uTime * 0.012, -uTime * 0.014));",
        "  float cloud = smoothstep(0.32, 0.78, c1 * 0.7 + c2 * 0.45);",
        "  base = mix(base, vec3(0.04, 0.046, 0.068), cloud * 0.78);",
        "  float boltBand = smoothstep(0.12, 0.78, 1.0 - abs(vDir.y - 0.18) * 2.6);",
        "  vec3 flashCol = vec3(0.62, 0.72, 0.9) * uFlash * (0.35 + cloud * 0.65) * boltBand;",
        "  float moon = smoothstep(0.996, 0.9992, dot(normalize(vDir), normalize(vec3(-0.35, 0.42, -0.84))));",
        "  base += vec3(0.76, 0.8, 0.88) * moon * (1.0 - cloud * 0.75);",
        "  gl_FragColor = vec4(base + flashCol, 1.0);",
        "}"
      ].join("\n")
    });
    mat.userData.skipPs1Snap = true;
    var dome = new THREE.Mesh(new THREE.SphereGeometry(260, 18, 12), mat);
    dome.name = "StormSkyDome";
    return { mesh: dome, uniforms: uniforms };
  }

  /* ========================================================================
     LIVE 3D TITLE SCENE (window.TitleScene)
     ======================================================================== */
  var titleScene = null;
  var titleCamera = null;
  var titleSky = null;
  var titleMoon = null;
  var titleGrass = [];
  var titleEffigy = null;
  var titleRunning = false;
  var titleRafId = null;
  var titleTime = 0;
  var titleLastTs = 0;
  var titleFlash = 0;
  var titleNextFlash = 3.0;

  function buildTitleScene() {
    if (titleScene || !window.THREE) return;
    var THREE = window.THREE;

    titleScene = new THREE.Scene();
    titleScene.background = new THREE.Color(0x0c0f16);
    titleScene.fog = new THREE.FogExp2(0x10141c, 0.044);

    var aspect = window.innerWidth / Math.max(1, window.innerHeight);
    titleCamera = new THREE.PerspectiveCamera(62, aspect, 0.1, 320);
    titleCamera.position.set(0, 1.05, 8.8);

    titleSky = createStormSkyDome(THREE);
    titleScene.add(titleSky.mesh);

    var hemi = new THREE.HemisphereLight(0x6e7e98, 0x161412, 0.85);
    titleScene.add(hemi);

    titleMoon = new THREE.DirectionalLight(0xaec0dc, 0.95);
    titleMoon.position.set(-10, 14, -22);
    titleScene.add(titleMoon);

    var groundMat = (assets() && assets().getMaterial("dead_grass", { repeatX: 14, repeatY: 14 })) ||
      new THREE.MeshStandardMaterial({ color: 0x1b1e19, roughness: 0.95, flatShading: true });
    var groundGeo = new THREE.PlaneGeometry(80, 80, 14, 14);
    groundGeo.rotateX(-Math.PI * 0.5);
    // Gentle rolling slope behind effigy
    var gPos = groundGeo.attributes.position;
    for (var gi = 0; gi < gPos.count; gi++) {
      var gz = gPos.getZ(gi);
      var gx = gPos.getX(gi);
      gPos.setY(gi, Math.sin(gx * 0.09) * 0.45 + (gz < -8 ? (-gz - 8) * 0.06 : 0));
    }
    groundGeo.computeVertexNormals();
    var ground = new THREE.Mesh(groundGeo, groundMat);
    titleScene.add(ground);

    // Towering antlered wicker effigy silhouetted against distant lightning
    titleEffigy = buildEffigyMesh(THREE, { scale: 1.55, seed: 42 });
    titleEffigy.position.set(-0.35, 0.0, -7.8);
    titleEffigy.rotation.y = 0.18;
    titleScene.add(titleEffigy);

    // Iconic twisted dead orchard tree on the right
    var heroTree = buildDeadTreeMesh(THREE, { scale: 1.45, seed: 13, detailed: true });
    heroTree.position.set(5.6, 0.0, -8.5);
    titleScene.add(heroTree);

    // Background treeline silhouettes
    for (var bt = 0; bt < 10; bt++) {
      var bTree = buildDeadTreeMesh(THREE, { scale: 1.1 + (bt % 3) * 0.35, seed: 30 + bt * 5 });
      var angle = (bt / 9) * Math.PI * 0.95 - Math.PI * 0.97;
      bTree.position.set(Math.cos(angle) * 21, 0.3, -12 + Math.sin(angle) * 14);
      titleScene.add(bTree);
    }

    // Wind-swaying foreground twilight grass blades
    var bladeGeo = new THREE.ConeGeometry(0.055, 1.35, 3);
    bladeGeo.translate(0, 0.65, 0);
    var bladeMatDark = new THREE.MeshStandardMaterial({ color: 0x161914, roughness: 0.92, flatShading: true });
    var bladeMatLight = new THREE.MeshStandardMaterial({ color: 0x26291f, roughness: 0.92, flatShading: true });

    titleGrass = [];
    for (var i = 0; i < 160; i++) {
      var gx2 = (Math.random() - 0.5) * 16;
      var gz2 = -2.5 + Math.random() * 11.5;
      var hScale = 0.55 + Math.random() * 0.95;
      var blade = new THREE.Mesh(bladeGeo, i % 3 === 0 ? bladeMatLight : bladeMatDark);
      blade.position.set(gx2, -0.06, gz2);
      blade.scale.set(0.9, hScale, 0.9);
      blade.rotation.y = Math.random() * Math.PI;
      blade.userData.phase = Math.random() * Math.PI * 2;
      blade.userData.lean = (Math.random() - 0.5) * 0.14;
      titleScene.add(blade);
      titleGrass.push(blade);
    }

    applyPs1ToScene(titleScene);
  }

  function stepTitleScene(ts) {
    if (!titleRunning) return;
    if (!titleLastTs) titleLastTs = ts;
    var dt = Math.min(0.05, (ts - titleLastTs) / 1000);
    titleLastTs = ts;
    titleTime += dt;

    // Distant storm lightning cycle
    titleNextFlash -= dt;
    if (titleNextFlash <= 0) {
      titleFlash = 0.9 + Math.random() * 0.25;
      titleNextFlash = 5.2 + Math.random() * 6.8;
      if (sfx() && sfx().isUnlocked()) sfx().triggerThunder(0.45, 0.65);
    } else {
      titleFlash = Math.max(0, titleFlash - dt * 2.2);
    }

    if (titleSky) {
      titleSky.uniforms.uTime.value = titleTime;
      titleSky.uniforms.uFlash.value = titleFlash;
    }
    if (titleMoon) {
      titleMoon.intensity = 0.92 + titleFlash * 2.9;
    }
    if (ui()) {
      ui().updateHud({ lightning: titleFlash * 0.5 });
    }

    // Slow camera drift low through swaying grass looking upward at effigy
    var driftX = Math.sin(titleTime * 0.17) * 1.45;
    var driftY = 0.92 + Math.sin(titleTime * 0.29) * 0.08;
    var driftZ = 8.4 + Math.cos(titleTime * 0.13) * 0.7;
    titleCamera.position.set(driftX, driftY, driftZ);
    titleCamera.lookAt(-0.2 + Math.sin(titleTime * 0.11) * 0.35, 3.85, -7.8);

    // Wind sway on tall grass
    for (var i = 0; i < titleGrass.length; i++) {
      var b = titleGrass[i];
      b.rotation.z = b.userData.lean + Math.sin(titleTime * 1.9 + b.userData.phase) * 0.22;
    }
    // Subtle creak sway on effigy head/chimes
    if (titleEffigy && titleEffigy.userData.headGroup) {
      titleEffigy.userData.headGroup.rotation.z = Math.sin(titleTime * 0.8) * 0.03;
    }

    if (renderer) {
      renderer.render(titleScene, titleCamera);
    }

    titleRafId = window.requestAnimationFrame(stepTitleScene);
  }

  window.TitleScene = {
    init: function (canvas) {
      if (!window.THREE) throw new Error("Three.js not loaded yet");
      ensureRenderer(canvas);
      buildTitleScene();
    },
    start: function () {
      if (!window.THREE) throw new Error("Three.js not loaded yet");
      ensureRenderer();
      buildTitleScene();
      if (titleRunning) return;
      titleRunning = true;
      titleLastTs = 0;
      if (sfx()) sfx().setMode("title");
      titleRafId = window.requestAnimationFrame(stepTitleScene);
    },
    pause: function () {
      titleRunning = false;
      if (titleRafId !== null) {
        window.cancelAnimationFrame(titleRafId);
        titleRafId = null;
      }
    },
    onSettingsChange: function (s) {
      applyRendererSettings(s);
    }
  };

  /* ========================================================================
     GAMEPLAY SCENE, PLAYER STATE & LANTERN
     ======================================================================== */
  var gameScene = null;
  var gameCamera = null;
  var gameSky = null;
  var gameMoonLight = null;
  var gameHemi = null;
  var lanternGroup = null;
  var lanternPoint = null;
  var lanternSpot = null;
  var lanternTarget = null;
  var lanternFlameMesh = null;
  var worldInstance = null;

  var gameRunning = false;
  var gamePaused = false;
  var gameRafId = null;
  var gameLastTs = 0;
  var accumulator = 0;
  var simTime = 0;
  var lightningFlash = 0;
  var nextLightning = 8.0;

  var player = {
    x: 0,
    y: 0,
    z: 134,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,    // 0 faces -Z (north toward North Orchard Gate)
    pitch: 0,
    grounded: true,
    crouched: false,
    sprinting: false,
    height: STAND_HEIGHT,
    eyeY: EYE_OFFSET_STAND,
    stamina: 100,
    composure: 100,
    oil: 100,
    lanternOn: true,
    headBobPhase: 0,
    surface: "mud",
    inGrass: false,
    lastSafeX: 0,
    lastSafeY: 0,
    lastSafeZ: 134,
    draggingObj: null,
    dragDistance: 2.2,
    focusedInteractable: null
  };

  var keys = {
    w: false,
    a: false,
    s: false,
    d: false,
    shift: false
  };

  var pointerLocked = false;
  var mouseLookActive = false;
  var lastMouseX = 0;
  var lastMouseY = 0;
  var activeSkillCheck = null;

  function buildGameScene() {
    if (gameScene || !window.THREE) return;
    var THREE = window.THREE;

    gameScene = new THREE.Scene();
    gameScene.background = new THREE.Color(0x0c0f16);
    gameScene.fog = new THREE.FogExp2(0x10141c, 0.028);

    var aspect = window.innerWidth / Math.max(1, window.innerHeight);
    gameCamera = new THREE.PerspectiveCamera(clamp(Number(currentSettings.fov) || 75, 60, 105), aspect, 0.08, 320);
    gameScene.add(gameCamera);

    // Storm sky dome
    gameSky = createStormSkyDome(THREE);
    gameScene.add(gameSky.mesh);

    // Base twilight lighting
    gameHemi = new THREE.HemisphereLight(0x6c7c96, 0x1a1714, 0.72);
    gameScene.add(gameHemi);

    gameMoonLight = new THREE.DirectionalLight(0xaabed8, 0.68);
    gameMoonLight.position.set(-42, 68, -58);
    gameMoonLight.shadow.camera.near = 5;
    gameMoonLight.shadow.camera.far = 190;
    gameMoonLight.shadow.camera.left = -48;
    gameMoonLight.shadow.camera.right = 48;
    gameMoonLight.shadow.camera.top = 48;
    gameMoonLight.shadow.camera.bottom = -48;
    gameMoonLight.shadow.bias = -0.0009;
    gameScene.add(gameMoonLight);
    gameScene.add(gameMoonLight.target);

    // Hand-held Brass Oil Lantern attached to camera
    lanternGroup = new THREE.Group();
    lanternGroup.position.set(0.32, -0.28, -0.46);

    var brassMat = (assets() && assets().getMaterial("tarnished_brass", { roughness: 0.42, metalness: 0.75 })) ||
      new THREE.MeshStandardMaterial({ color: 0x9b7e48, roughness: 0.45, metalness: 0.75 });
    var lBase = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 0.06, 6), brassMat);
    var lCap = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.08, 6), brassMat);
    lCap.position.y = 0.22;
    var lCage = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.16, 6), new THREE.MeshBasicMaterial({
      color: 0xffd088,
      wireframe: true
    }));
    lCage.position.y = 0.11;
    lanternFlameMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.032, 0),
      new THREE.MeshBasicMaterial({ color: 0xffca78 })
    );
    lanternFlameMesh.position.y = 0.11;
    lanternGroup.add(lBase, lCap, lCage, lanternFlameMesh);
    gameCamera.add(lanternGroup);

    lanternPoint = new THREE.PointLight(0xffbe6e, 2.35, 19, 1.7);
    lanternPoint.position.set(0.28, -0.14, -0.58);
    gameCamera.add(lanternPoint);

    lanternSpot = new THREE.SpotLight(0xffd086, 2.8, 34, Math.PI * 0.28, 0.62, 1.35);
    lanternSpot.position.set(0.22, -0.12, -0.32);
    lanternSpot.shadow.camera.near = 0.35;
    lanternSpot.shadow.camera.far = 30;
    lanternSpot.shadow.bias = -0.0007;
    lanternTarget = new THREE.Object3D();
    lanternTarget.position.set(0.0, -0.25, -8.5);
    gameCamera.add(lanternTarget);
    lanternSpot.target = lanternTarget;
    gameCamera.add(lanternSpot);

    updateShadowMapSizes(currentSettings.shadowQuality || "medium");

    // Build interconnected 350m x 350m valley from world.js
    if (window.PaleOrchardWorld && typeof window.PaleOrchardWorld.build === "function") {
      worldInstance = window.PaleOrchardWorld.build(THREE, gameScene, {
        buildEffigyMesh: buildEffigyMesh,
        buildDeadTreeMesh: buildDeadTreeMesh,
        assets: assets(),
        engine: window.PaleOrchardEngine
      });
    }

    applyPs1ToScene(gameScene);
  }

  /* ========================================================================
     SWEPT 60Hz AABB + CYLINDER COLLISION SOLVER (ZERO CLIPPING)
     ======================================================================== */
  function resolveHorizontalSinglePass(px, pz, py, pHeight, radius) {
    var colList = worldInstance ? worldInstance.colliders : [];
    var stepBottom = py + 0.32;
    var stepTop = py + pHeight;

    for (var i = 0; i < colList.length; i++) {
      var c = colList[i];
      if (c.active === false) continue;

      // Skip colliders completely above or below the player's body
      if (c.maxY <= stepBottom || c.minY >= stepTop) continue;

      if (c.type === "aabb") {
        var cx = clamp(px, c.minX, c.maxX);
        var cz = clamp(pz, c.minZ, c.maxZ);
        var dx = px - cx;
        var dz = pz - cz;
        var d2 = dx * dx + dz * dz;

        if (d2 < radius * radius) {
          if (d2 > 1e-8) {
            var d = Math.sqrt(d2);
            var push = radius - d;
            px += (dx / d) * push;
            pz += (dz / d) * push;
          } else {
            // Player center is strictly inside box — push out nearest face
            var dl = Math.abs(px - c.minX);
            var dr = Math.abs(c.maxX - px);
            var df = Math.abs(pz - c.minZ);
            var db = Math.abs(c.maxZ - pz);
            var m = Math.min(dl, dr, df, db);
            if (m === dl) px = c.minX - radius;
            else if (m === dr) px = c.maxX + radius;
            else if (m === df) pz = c.minZ - radius;
            else pz = c.maxZ + radius;
          }
        }
      } else if (c.type === "cyl") {
        var cdx = px - c.x;
        var cdz = pz - c.z;
        var sumR = radius + c.r;
        var cd2 = cdx * cdx + cdz * cdz;
        if (cd2 < sumR * sumR) {
          if (cd2 > 1e-8) {
            var cd = Math.sqrt(cd2);
            var cPush = sumR - cd;
            px += (cdx / cd) * cPush;
            pz += (cdz / cd) * cPush;
          } else {
            px += sumR;
          }
        }
      }
    }

    // Outer valley cliff hard safety clamp
    px = clamp(px, -VALLEY_HALF_BOUND, VALLEY_HALF_BOUND);
    pz = clamp(pz, -VALLEY_HALF_BOUND, VALLEY_HALF_BOUND);

    return { x: px, z: pz };
  }

function resolveCollisions(moveDX, moveDZ, dt) {
    var dist = Math.hypot(moveDX, moveDZ);
    var subSteps = Math.max(1, Math.ceil(dist / 0.12));
    var stepX = moveDX / subSteps;
    var stepZ = moveDZ / subSteps;

    var px = player.x;
    var pz = player.z;
    var pHeight = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;

    for (var s = 0; s < subSteps; s++) {
      var res = resolveHorizontalSinglePass(px + stepX, pz + stepZ, player.y, pHeight, PLAYER_RADIUS);
      px = res.x;
      pz = res.z;
    }

    var floorY = sampleFloorY(px, pz, player.y);

    if (player.y > floorY + 0.02 || player.vy > 0) {
      player.vy -= GRAVITY * dt;
      player.y += player.vy * dt;
      player.grounded = false;
    }

    if (player.y <= floorY) {
      player.y = floorY;
      player.vy = 0;
      player.grounded = true;
    } else if (player.grounded && (player.y - floorY) <= STEP_UP_MAX && player.vy <= 0) {
      // Smoothly hug downward ramps and cabin stairs
      player.y = lerp(player.y, floorY, clamp(dt * 18, 0, 1));
      if (Math.abs(player.y - floorY) < 0.03) player.y = floorY;
      player.vy = 0;
    }

    // Optional ceiling clamp for interiors / subterranean cellar
    if (worldInstance && Array.isArray(worldInstance.ceilings)) {
      for (var ci = 0; ci < worldInstance.ceilings.length; ci++) {
        var ceil = worldInstance.ceilings[ci];
        if (ceil.active === false) continue;
        if (px >= ceil.minX && px <= ceil.maxX && pz >= ceil.minZ && pz <= ceil.maxZ) {
          if (player.y < ceil.y && (player.y + pHeight) > ceil.y && player.y >= (ceil.minY !== undefined ? ceil.minY : ceil.y - 6)) {
            player.y = ceil.y - pHeight;
            if (player.vy > 0) player.vy = 0;
          }
        }
      }
    }

    // Safety recovery against NaN / out-of-world falls
    if (!isFinite(px) || !isFinite(pz) || !isFinite(player.y) || player.y < -30) {
      player.x = player.lastSafeX;
      player.y = player.lastSafeY;
      player.z = player.lastSafeZ;
      player.vy = 0;
      return;
    }

    player.x = px;
    player.z = pz;
    if (player.grounded) {
      player.lastSafeX = px;
      player.lastSafeY = player.y;
      player.lastSafeZ = pz;
    }
  }

  /* ========================================================================
     MULTI-FLOOR / RAMP / TERRAIN HEIGHT SAMPLING
     ======================================================================== */
  var engineFlags = {};
  var footstepTimer = 0;
  var inputsBound = false;
  var touchState = { moveX: 0, moveY: 0, sprint: false };
  var tmpCamPos = null;
  var tmpCamDir = null;
  var tmpTgtPos = null;

  function sampleFloorY(px, pz, py) {
    var terrainY = 0;
    if (worldInstance && typeof worldInstance.getTerrainY === "function") {
      terrainY = worldInstance.getTerrainY(px, pz);
      if (!isFinite(terrainY)) terrainY = 0;
    }

    if (worldInstance && typeof worldInstance.getFloorHeight === "function") {
      var fh = worldInstance.getFloorHeight(px, py, pz);
      if (typeof fh === "number" && isFinite(fh)) return fh;
    }

    var bestY = -Infinity;

    // Check explicit ramps if world.js provides them
    if (worldInstance && Array.isArray(worldInstance.ramps)) {
      for (var ri = 0; ri < worldInstance.ramps.length; ri++) {
        var r = worldInstance.ramps[ri];
        if (r.active === false) continue;
        if (px >= r.minX && px <= r.maxX && pz >= r.minZ && pz <= r.maxZ) {
          var t = r.axis === "x"
            ? clamp((px - r.minX) / Math.max(0.001, r.maxX - r.minX), 0, 1)
            : clamp((pz - r.minZ) / Math.max(0.001, r.maxZ - r.minZ), 0, 1);
          var ry = lerp(r.y0, r.y1, t);
          if (ry <= py + STEP_UP_MAX && ry > bestY) bestY = ry;
        }
      }
    }

    // Check explicit flat floors if world.js provides them
    if (worldInstance && Array.isArray(worldInstance.floors)) {
      for (var fi = 0; fi < worldInstance.floors.length; fi++) {
        var f = worldInstance.floors[fi];
        if (f.active === false) continue;
        if (px >= f.minX && px <= f.maxX && pz >= f.minZ && pz <= f.maxZ) {
          if (f.y <= py + STEP_UP_MAX && f.y > bestY) bestY = f.y;
        }
      }
    }

    // Check walkable AABB colliders (porch, cabin floors, stairs, bridge)
    if (worldInstance && Array.isArray(worldInstance.colliders)) {
      for (var ci = 0; ci < worldInstance.colliders.length; ci++) {
        var c = worldInstance.colliders[ci];
        if (c.active === false || c.type !== "aabb" || !c.walkable) continue;
        if (px >= c.minX - 0.1 && px <= c.maxX + 0.1 && pz >= c.minZ - 0.1 && pz <= c.maxZ + 0.1) {
          if (c.maxY <= py + STEP_UP_MAX && c.maxY > bestY) bestY = c.maxY;
        }
      }
    }

    // Keep player on underground cellar floor instead of popping above terrain
    if (bestY > -Infinity && (py < terrainY - 1.2 || bestY >= terrainY - 0.2)) {
      return bestY;
    }
    return bestY > terrainY ? bestY : terrainY;
  }

  /* ========================================================================
     INTERACTION & TACTILE DRAG SYSTEM
     ======================================================================== */
  function findFocusedTarget() {
    if (!worldInstance || !gameCamera || !window.THREE) {
      player.focusedInteractable = null;
      return null;
    }
    if (!tmpCamPos) {
      tmpCamPos = new window.THREE.Vector3();
      tmpCamDir = new window.THREE.Vector3();
      tmpTgtPos = new window.THREE.Vector3();
    }

    gameCamera.getWorldPosition(tmpCamPos);
    gameCamera.getWorldDirection(tmpCamDir);

    var best = null;
    var bestScore = -Infinity;
    var lists = [];
    if (Array.isArray(worldInstance.interactables)) lists.push(worldInstance.interactables);
    if (Array.isArray(worldInstance.draggables)) lists.push(worldInstance.draggables);

    for (var li = 0; li < lists.length; li++) {
      var list = lists[li];
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it || !it.mesh || it.mesh.visible === false || it.completed) continue;
        if (typeof it.isAvailable === "function" && !it.isAvailable()) continue;

        it.mesh.getWorldPosition(tmpTgtPos);
        var dx = tmpTgtPos.x - tmpCamPos.x;
        var dy = tmpTgtPos.y - tmpCamPos.y;
        var dz = tmpTgtPos.z - tmpCamPos.z;
        var dist = Math.hypot(dx, dy, dz);
        var maxRange = it.range || 3.6;
        if (dist > maxRange) continue;

        var dot = (dx * tmpCamDir.x + dy * tmpCamDir.y + dz * tmpCamDir.z) / Math.max(dist, 0.001);
        if (dot < 0.5 && !(dist < 1.5 && dot > 0.12)) continue;

        var score = dot * 2.0 - dist * 0.25;
        if (score > bestScore) {
          bestScore = score;
          best = it;
        }
      }
    }

    player.focusedInteractable = best;
    return best;
  }

  function startDrag(obj) {
    if (!obj || !obj.mesh || obj.completed) return;
    player.draggingObj = obj;
    var dist = Math.hypot(obj.mesh.position.x - player.x, obj.mesh.position.z - player.z);
    player.dragDistance = clamp(dist, 1.45, 2.85);
    if (sfx() && typeof sfx().setDragAudio === "function") {
      sfx().setDragAudio(true, obj.dragMaterial || "stone");
    }
  }

  function releaseDrag() {
    if (!player.draggingObj) return;
    player.draggingObj = null;
    if (sfx() && typeof sfx().setDragAudio === "function") {
      sfx().setDragAudio(false);
    }
  }

  function updateDraggedObject(dt) {
    var dObj = player.draggingObj;
    if (!dObj) return;
    if (!dObj.mesh || dObj.completed) {
      releaseDrag();
      return;
    }

    var fx = -Math.sin(player.yaw);
    var fz = -Math.cos(player.yaw);
    var tx = player.x + fx * player.dragDistance;
    var tz = player.z + fz * player.dragDistance;

    if (dObj.bounds) {
      tx = clamp(tx, dObj.bounds.minX, dObj.bounds.maxX);
      tz = clamp(tz, dObj.bounds.minZ, dObj.bounds.maxZ);
    }

    var pull = clamp(dt * 5.2, 0, 1);
    var nx = lerp(dObj.mesh.position.x, tx, pull);
    var nz = lerp(dObj.mesh.position.z, tz, pull);
    var ny = sampleFloorY(nx, nz, player.y) + (dObj.baseOffsetY !== undefined ? dObj.baseOffsetY : 0.16);

    dObj.mesh.position.set(nx, ny, nz);

    if (Math.hypot(nx - player.x, nz - player.z) > 5.0) {
      releaseDrag();
      return;
    }
    if (typeof dObj.onMove === "function") {
      dObj.onMove(dObj);
    }
  }

  function interactWithFocused() {
    if (gamePaused || !gameRunning) return;
    var target = player.focusedInteractable || findFocusedTarget();
    if (!target) return;
    if (target.kind === "draggable") {
      if (player.draggingObj === target) releaseDrag();
      else startDrag(target);
      return;
    }
    if (typeof target.onInteract === "function") {
      target.onInteract(target);
    }
  }

  /* ========================================================================
     PLAYER, LANTERN & ATMOSPHERE SIMULATION
     ======================================================================== */
  function toggleLantern() {
    if (!gameRunning || gamePaused) return;
    if (player.lanternOn) {
      player.lanternOn = false;
      if (sfx() && typeof sfx().playLanternSpark === "function") sfx().playLanternSpark(false);
    } else if (player.oil > 0.1) {
      player.lanternOn = true;
      if (sfx() && typeof sfx().playLanternSpark === "function") sfx().playLanternSpark(true);
    } else if (ui() && typeof ui().showToast === "function") {
      ui().showToast("Your lantern oil is empty.", "error");
    }
  }

  function toggleCrouch() {
    if (!gameRunning || gamePaused) return;
    player.crouched = !player.crouched;
  }

  function updateLantern(dt) {
    if (player.lanternOn) {
      player.oil = Math.max(0, player.oil - dt * 0.42);
      if (player.oil <= 0.01) {
        player.oil = 0;
        player.lanternOn = false;
        if (sfx() && typeof sfx().playLanternSpark === "function") sfx().playLanternSpark(false);
      }
    }

    var flicker = 1.0;
    if (player.lanternOn) {
      var lowBoost = player.oil < 18 ? 0.25 : 0.06;
      flicker = 0.94 + Math.sin(simTime * 13.7) * lowBoost + Math.sin(simTime * 29.3) * 0.03;
    } else {
      flicker = 0;
    }

    if (lanternPoint) lanternPoint.intensity = 2.35 * flicker;
    if (lanternSpot) lanternSpot.intensity = 2.8 * flicker;
    if (lanternFlameMesh) lanternFlameMesh.visible = player.lanternOn;

    if (lanternGroup) {
      var bob = Math.sin(player.headBobPhase) * 0.015;
      var crouchDrop = player.crouched ? -0.05 : 0;
      lanternGroup.position.set(
        0.32 + Math.cos(player.headBobPhase * 0.5) * 0.012,
        -0.28 + bob + crouchDrop,
        -0.46
      );
      lanternGroup.rotation.z = Math.cos(player.headBobPhase * 0.5) * 0.04;
    }
  }

  function updatePlayer(dt) {
    var moveForward = (keys.w ? 1 : 0) - (keys.s ? 1 : 0) + touchState.moveY;
    var moveRight = (keys.d ? 1 : 0) - (keys.a ? 1 : 0) + touchState.moveX;
    var inputLen = Math.hypot(moveForward, moveRight);
    if (inputLen > 1) {
      moveForward /= inputLen;
      moveRight /= inputLen;
      inputLen = 1;
    }

    var wantsSprint = (keys.shift || touchState.sprint) && moveForward > 0.15 && !player.crouched && !player.draggingObj;
    if (wantsSprint && player.stamina > 2) {
      player.sprinting = true;
      player.stamina = Math.max(0, player.stamina - dt * 22);
    } else {
      player.sprinting = false;
      player.stamina = Math.min(100, player.stamina + dt * 13);
    }

    var speed = WALK_SPEED;
    if (player.draggingObj) speed = DRAG_SPEED;
    else if (player.crouched) speed = CROUCH_SPEED;
    else if (player.sprinting) speed = SPRINT_SPEED;

    var fx = -Math.sin(player.yaw);
    var fz = -Math.cos(player.yaw);
    var rx = Math.cos(player.yaw);
    var rz = -Math.sin(player.yaw);

    player.vx = (fx * moveForward + rx * moveRight) * speed;
    player.vz = (fz * moveForward + rz * moveRight) * speed;

    resolveCollisions(player.vx * dt, player.vz * dt, dt);

    // Smooth crouch height & eye offset
    var targetH = player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
    var targetEye = player.crouched ? EYE_OFFSET_CROUCH : EYE_OFFSET_STAND;
    player.height = lerp(player.height, targetH, clamp(dt * 12, 0, 1));
    player.eyeY = lerp(player.eyeY, targetEye, clamp(dt * 12, 0, 1));

    // Surface & tall grass stealth detection
    if (worldInstance && typeof worldInstance.getSurfaceType === "function") {
      player.surface = worldInstance.getSurfaceType(player.x, player.z) || "mud";
    }
    if (worldInstance && typeof worldInstance.isInGrass === "function") {
      player.inGrass = !!worldInstance.isInGrass(player.x, player.z);
    } else {
      player.inGrass = false;
    }

    // Head bob + footsteps
    var horizSpeed = Math.hypot(player.vx, player.vz);
    var bobY = 0;
    if (inputLen > 0.05 && player.grounded) {
      player.headBobPhase += dt * (player.sprinting ? 12.5 : (player.crouched ? 5.8 : 8.5));
      bobY = Math.sin(player.headBobPhase) * (player.sprinting ? 0.06 : 0.032);
      footstepTimer -= dt;
      if (footstepTimer <= 0) {
        footstepTimer = player.sprinting ? 0.32 : (player.crouched ? 0.62 : 0.46);
        if (sfx() && typeof sfx().playFootstep === "function") {
          sfx().playFootstep(player.surface, player.sprinting, player.crouched);
        }
      }
    } else {
      bobY = Math.sin(simTime * 1.4) * 0.008;
    }

    if (gameCamera) {
      gameCamera.position.set(player.x, player.y + player.eyeY + bobY, player.z);
      gameCamera.rotation.order = "YXZ";
      gameCamera.rotation.set(player.pitch, player.yaw, 0);
    }

    if (gameMoonLight) {
      gameMoonLight.position.set(player.x - 36, player.y + 58, player.z - 46);
      gameMoonLight.target.position.set(player.x, player.y, player.z);
      gameMoonLight.target.updateMatrixWorld();
    }

    updateDraggedObject(dt);
    findFocusedTarget();
  }

  function updateAtmosphere(dt) {
    nextLightning -= dt;
    if (nextLightning <= 0) {
      lightningFlash = 0.85 + Math.random() * 0.3;
      nextLightning = 11.0 + Math.random() * 14.0;
      if (sfx() && sfx().isUnlocked && sfx().isUnlocked()) {
        sfx().triggerThunder(0.55, 0.55);
      }
    } else {
      lightningFlash = Math.max(0, lightningFlash - dt * 2.4);
    }

    if (gameSky) {
      gameSky.uniforms.uTime.value = simTime;
      gameSky.uniforms.uFlash.value = lightningFlash;
    }
    if (gameMoonLight) {
      gameMoonLight.intensity = 0.68 + lightningFlash * 2.6;
    }
    if (worldInstance && typeof worldInstance.update === "function") {
      worldInstance.update(dt, simTime, player);
    }

    var u = ui();
    if (u && typeof u.updateHud === "function") {
      var focused = player.draggingObj || player.focusedInteractable;
      u.updateHud({
        oil: player.oil,
        stamina: player.stamina,
        composure: player.composure,
        lanternOn: player.lanternOn,
        crouched: player.crouched,
        inGrass: player.inGrass,
        lightning: lightningFlash * 0.45,
        prompt: focused ? (focused.prompt || focused.label || "Interact") : "",
        promptLabel: focused ? (focused.label || "") : "",
        dragging: !!player.draggingObj
      });
    }
  }

  function fixedUpdate(dt) {
    simTime += dt;
    updatePlayer(dt);
    updateLantern(dt);
    updateAtmosphere(dt);
  }

  function stepGame(ts) {
    if (!gameRunning) return;
    if (!gameLastTs) gameLastTs = ts;
    var rawDt = Math.min(0.05, (ts - gameLastTs) / 1000);
    gameLastTs = ts;

    var modalOpen = ui() && typeof ui().isModalOpen === "function" && ui().isModalOpen();
    if (!gamePaused && !modalOpen) {
      accumulator += rawDt;
      var steps = 0;
      while (accumulator >= FIXED_DT && steps < 4) {
        fixedUpdate(FIXED_DT);
        accumulator -= FIXED_DT;
        steps++;
      }
    }

    if (renderer && gameScene && gameCamera) {
      renderer.render(gameScene, gameCamera);
    }

    gameRafId = window.requestAnimationFrame(stepGame);
  }

  /* ========================================================================
     INPUT HANDLING (KEYBOARD, MOUSE / POINTER LOCK, TOUCH EVENTS)
     ======================================================================== */
  function clearKeys() {
    keys.w = false;
    keys.a = false;
    keys.s = false;
    keys.d = false;
    keys.shift = false;
    touchState.moveX = 0;
    touchState.moveY = 0;
    touchState.sprint = false;
    mouseLookActive = false;
  }

  function safeExitPointerLock() {
    if (document.pointerLockElement && document.exitPointerLock) {
      try { document.exitPointerLock(); } catch (err) {}
    }
    pointerLocked = false;
  }

  function bindInputs() {
    if (inputsBound) return;
    inputsBound = true;

    window.addEventListener("keydown", function (e) {
      if (!gameRunning) return;
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      if (e.code === "KeyW" || e.code === "ArrowUp") keys.w = true;
      else if (e.code === "KeyS" || e.code === "ArrowDown") keys.s = true;
      else if (e.code === "KeyA" || e.code === "ArrowLeft") keys.a = true;
      else if (e.code === "KeyD" || e.code === "ArrowRight") keys.d = true;
      else if (e.code === "ShiftLeft" || e.code === "ShiftRight") keys.shift = true;
      else if (e.code === "KeyC" || e.code === "ControlLeft") toggleCrouch();
      else if (e.code === "KeyF") toggleLantern();
      else if (e.code === "KeyE") interactWithFocused();
      else if (e.code === "KeyP" || e.code === "Escape") {
        var modalOpen = ui() && typeof ui().isModalOpen === "function" && ui().isModalOpen();
        if (!modalOpen && window.GameEngine) {
          if (gamePaused) window.GameEngine.resumeGame();
          else window.GameEngine.pauseGame();
        }
      }
    });

    window.addEventListener("keyup", function (e) {
      if (e.code === "KeyW" || e.code === "ArrowUp") keys.w = false;
      else if (e.code === "KeyS" || e.code === "ArrowDown") keys.s = false;
      else if (e.code === "KeyA" || e.code === "ArrowLeft") keys.a = false;
      else if (e.code === "KeyD" || e.code === "ArrowRight") keys.d = false;
      else if (e.code === "ShiftLeft" || e.code === "ShiftRight") keys.shift = false;
    });

    document.addEventListener("pointerlockchange", function () {
      pointerLocked = document.pointerLockElement === canvasEl;
    });

    window.addEventListener("mousemove", function (e) {
      if (!gameRunning || gamePaused) return;
      if (ui() && typeof ui().isModalOpen === "function" && ui().isModalOpen()) return;
      if (!pointerLocked && !mouseLookActive) return;

      var dx = pointerLocked ? (e.movementX || 0) : (e.clientX - lastMouseX);
      var dy = pointerLocked ? (e.movementY || 0) : (e.clientY - lastMouseY);
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;

      var sens = 0.0023 * (Number(currentSettings.sensitivity) || 1.0);
      var ySign = currentSettings.invertY ? -1 : 1;
      player.yaw -= dx * sens;
      player.pitch = clamp(player.pitch - dy * sens * ySign, -1.42, 1.42);
    });

    window.addEventListener("mousedown", function (e) {
      if (!gameRunning || gamePaused) return;
      if (ui() && typeof ui().isModalOpen === "function" && ui().isModalOpen()) return;
      if (!canvasEl || e.target !== canvasEl) return;

      lastMouseX = e.clientX;
      lastMouseY = e.clientY;

      if (e.button === 0) {
        var target = findFocusedTarget();
        if (target && target.kind === "draggable") {
          startDrag(target);
          return;
        }
        mouseLookActive = true;
        if (canvasEl.requestPointerLock && !pointerLocked) {
          try {
            var lockRes = canvasEl.requestPointerLock();
            if (lockRes && typeof lockRes.catch === "function") {
              lockRes.catch(function () {});
            }
          } catch (err) {}
        }
      } else if (e.button === 2) {
        mouseLookActive = true;
      }
    });

    window.addEventListener("mouseup", function () {
      mouseLookActive = false;
      releaseDrag();
    });

    window.addEventListener("resize", function () {
      applyRendererSettings(currentSettings);
    });

    window.addEventListener("paleorchard:touch-move", function (e) {
      if (!e || !e.detail) return;
      touchState.moveX = clamp(Number(e.detail.x) || 0, -1, 1);
      touchState.moveY = clamp(Number(e.detail.y) || 0, -1, 1);
      if (typeof e.detail.sprint === "boolean") touchState.sprint = e.detail.sprint;
    });

    window.addEventListener("paleorchard:touch-look", function (e) {
      if (!gameRunning || gamePaused || !e || !e.detail) return;
      var sens = 0.004 * (Number(currentSettings.sensitivity) || 1.0);
      var ySign = currentSettings.invertY ? -1 : 1;
      player.yaw -= (Number(e.detail.dx) || 0) * sens;
      player.pitch = clamp(player.pitch - (Number(e.detail.dy) || 0) * sens * ySign, -1.42, 1.42);
    });

    window.addEventListener("paleorchard:touch-action", function (e) {
      if (!gameRunning || !e || !e.detail) return;
      var act = e.detail.action;
      if (act === "interact") interactWithFocused();
      else if (act === "lantern") toggleLantern();
      else if (act === "crouch") toggleCrouch();
      else if (act === "pause" && window.GameEngine) {
        if (gamePaused) window.GameEngine.resumeGame();
        else window.GameEngine.pauseGame();
      }
    });
  }

  /* ========================================================================
     SAVE / INVENTORY / FLAG HELPERS (USED BY gameplay.js)
     ======================================================================== */
  function syncSaveState() {
    var u = ui();
    var save = u && typeof u.getActiveSave === "function" ? u.getActiveSave() : null;
    if (!save) return;
    save.flags = Object.assign({}, save.flags || {}, engineFlags);
    save.playerState = {
      x: Number(player.x.toFixed(2)),
      y: Number(player.y.toFixed(2)),
      z: Number(player.z.toFixed(2)),
      yaw: Number(player.yaw.toFixed(3)),
      pitch: Number(player.pitch.toFixed(3)),
      oil: Math.round(player.oil),
      composure: Math.round(player.composure),
      stamina: Math.round(player.stamina),
      lanternOn: !!player.lanternOn
    };
    if (typeof u.saveActiveSlot === "function") u.saveActiveSlot();
  }

  function addInventoryItem(item) {
    if (!item || !item.id) return;
    var u = ui();
    var save = u && typeof u.getActiveSave === "function" ? u.getActiveSave() : null;
    if (!save) return;
    if (!Array.isArray(save.inventory)) save.inventory = [];

    var existing = null;
    for (var i = 0; i < save.inventory.length; i++) {
      if (save.inventory[i].id === item.id) {
        existing = save.inventory[i];
        break;
      }
    }
    if (existing) {
      existing.qty = (Number(existing.qty) || 1) + (Number(item.qty) || 1);
    } else {
      save.inventory.push(Object.assign({ qty: 1 }, item));
    }

    if (typeof u.updateInventory === "function") u.updateInventory(save.inventory, save.mapState);
    if (typeof u.saveActiveSlot === "function") u.saveActiveSlot();
  }

  function hasItem(id) {
    var u = ui();
    var save = u && typeof u.getActiveSave === "function" ? u.getActiveSave() : null;
    if (!save || !Array.isArray(save.inventory)) return false;
    for (var i = 0; i < save.inventory.length; i++) {
      if (save.inventory[i].id === id) return true;
    }
    return false;
  }

  function setFlag(key, val) {
    engineFlags[key] = (typeof val === "undefined") ? true : val;
    var u = ui();
    var save = u && typeof u.getActiveSave === "function" ? u.getActiveSave() : null;
    if (save) {
      save.flags = Object.assign({}, save.flags || {}, engineFlags);
    }
  }

  function hasFlag(key) {
    var u = ui();
    var save = u && typeof u.getActiveSave === "function" ? u.getActiveSave() : null;
    return !!(engineFlags[key] || (save && save.flags && save.flags[key]));
  }

  function refillLantern(amount) {
    player.oil = clamp(player.oil + (Number(amount) || 0), 0, 100);
  }

  /* ========================================================================
     LIFECYCLE (window.GameEngine & window.PaleOrchardEngine)
     ======================================================================== */
  function resetPlayerToSpawn(spawnObj) {
    var sx = (spawnObj && isFinite(spawnObj.x)) ? Number(spawnObj.x) : 0;
    var sz = (spawnObj && isFinite(spawnObj.z)) ? Number(spawnObj.z) : 134;
    var sy = (spawnObj && isFinite(spawnObj.y)) ? Number(spawnObj.y) : sampleFloorY(sx, sz, 0);

    player.x = sx;
    player.y = sy;
    player.z = sz;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.yaw = (spawnObj && isFinite(spawnObj.yaw)) ? Number(spawnObj.yaw) : 0;
    player.pitch = (spawnObj && isFinite(spawnObj.pitch)) ? Number(spawnObj.pitch) : 0;
    player.grounded = true;
    player.crouched = false;
    player.sprinting = false;
    player.height = STAND_HEIGHT;
    player.eyeY = EYE_OFFSET_STAND;
    player.stamina = (spawnObj && isFinite(spawnObj.stamina)) ? clamp(Number(spawnObj.stamina), 0, 100) : 100;
    player.composure = (spawnObj && isFinite(spawnObj.composure)) ? clamp(Number(spawnObj.composure), 0, 100) : 100;
    player.oil = (spawnObj && isFinite(spawnObj.oil)) ? clamp(Number(spawnObj.oil), 0, 100) : 100;
    player.lanternOn = (spawnObj && typeof spawnObj.lanternOn === "boolean") ? spawnObj.lanternOn : true;
    player.lastSafeX = sx;
    player.lastSafeY = sy;
    player.lastSafeZ = sz;
    player.draggingObj = null;
    player.focusedInteractable = null;
  }

  function startSession(saveData, isNew) {
    if (!window.THREE) {
      if (ui() && typeof ui().showToast === "function") {
        ui().showToast("Three.js failed to load. Check vendor/three.min.js.", "error");
      }
      return;
    }

    if (window.TitleScene && typeof window.TitleScene.pause === "function") {
      window.TitleScene.pause();
    }

    ensureRenderer();
    buildGameScene();
    clearKeys();
    releaseDrag();

    var sv = saveData || (ui() && typeof ui().getActiveSave === "function" ? ui().getActiveSave() : null);
    if (isNew) {
      engineFlags = {};
      resetPlayerToSpawn(worldInstance && worldInstance.spawn ? worldInstance.spawn : null);
    } else {
      engineFlags = Object.assign({}, (sv && sv.flags) || {});
      var ps = (sv && (sv.playerState || sv.checkpointState)) || (worldInstance && worldInstance.spawn) || null;
      resetPlayerToSpawn(ps);
    }

    if (worldInstance && typeof worldInstance.applySaveFlags === "function") {
      worldInstance.applySaveFlags({ flags: engineFlags });
    }

    gameRunning = true;
    gamePaused = false;
    gameLastTs = 0;
    accumulator = 0;

    if (sfx() && typeof sfx().setMode === "function") sfx().setMode("game");
    if (gameRafId !== null) window.cancelAnimationFrame(gameRafId);
    gameRafId = window.requestAnimationFrame(stepGame);
  }

  bindInputs();

  window.GameEngine = {
    startNewGame: function (saveData) { startSession(saveData, true); },
    loadGame: function (saveData) { startSession(saveData, false); },
    pauseGame: function () {
      gamePaused = true;
      releaseDrag();
      clearKeys();
      safeExitPointerLock();
      syncSaveState();
    },
    resumeGame: function () {
      gamePaused = false;
      gameLastTs = 0;
    },
    returnToTitle: function () {
      gameRunning = false;
      gamePaused = false;
      releaseDrag();
      clearKeys();
      safeExitPointerLock();
      if (gameRafId !== null) {
        window.cancelAnimationFrame(gameRafId);
        gameRafId = null;
      }
      syncSaveState();
      if (window.TitleScene && typeof window.TitleScene.start === "function") {
        window.TitleScene.start();
      }
    },
    onSettingsChange: function (s) {
      applyRendererSettings(s);
    },
    isRunning: function () { return gameRunning; },
    isPaused: function () { return gamePaused; }
  };

  window.PaleOrchardEngine = {
    getPlayer: function () { return player; },
    getScene: function () { return gameScene; },
    getCamera: function () { return gameCamera; },
    getWorld: function () { return worldInstance; },
    getRenderer: function () { return renderer; },
    applyPs1ToScene: applyPs1ToScene,
    injectPs1VertexSnap: injectPs1VertexSnap,
    refillLantern: refillLantern,
    addInventoryItem: addInventoryItem,
    hasItem: hasItem,
    setFlag: setFlag,
    hasFlag: hasFlag,
    syncSaveState: syncSaveState,
    releaseDrag: releaseDrag,
    interactWithFocused: interactWithFocused,
    toggleLantern: toggleLantern,
    toggleCrouch: toggleCrouch,
    resolveCollisions: resolveCollisions,
    setTouchInput: function (moveX, moveY, sprint) {
      touchState.moveX = clamp(Number(moveX) || 0, -1, 1);
      touchState.moveY = clamp(Number(moveY) || 0, -1, 1);
      if (typeof sprint === "boolean") touchState.sprint = sprint;
    },
    onSettingsChange: function (s) {
      applyRendererSettings(s);
    }
  };
})();
