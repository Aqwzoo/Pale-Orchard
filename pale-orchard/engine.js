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
      px += stepX;
      pz += stepZ;
      for (var iter = 0; iter < 4; iter++) {
        var res = resolveHorizontalSinglePass(px, pz, player.y, pHeight, PLAYER_RADIUS);
        px = res.x;
        pz = res.z;
      }
    }

    player.x = px;
    player.z = pz;

    // Ground & multi-story floor / subterranean ramp query
    var floorInfo = worldInstance && worldInstance.getFloorAt
      ? worldInstance.getFloorAt(player.x, player.z, player.y, STEP_UP_MAX)
      : { y: 0, surface: "mud" };

    player.surface = floorInfo.surface || "mud";

    // Gravity & smooth ramp/stair hugging
    if (player.y > floorInfo.y + 0.05) {
      player.vy -= GRAVITY * dt;
      player.y += player.vy * dt;
      if (player.y <= floorInfo.y) {
        player.y = floorInfo.y;
        player.vy = 0;
        player.grounded = true;
      } else {
        player.grounded = false;
      }
    } else {
      player.y = floorInfo.y;
      player.vy = 0;
      player.grounded = true;
    }

    // Ceiling clamp inside cabin & subterranean cellar tunnels
    if (worldInstance && worldInstance.getCeilingAt) {
      var ceilY = worldInstance.getCeilingAt(player.x, player.z, player.y);
      if (ceilY !== null && player.y + pHeight > ceilY) {
        player.y = Math.min(player.y, ceilY - pHeight);
      }
    }

    // Failsafe NaN/out-of-world guard
    if (!isFinite(player.x) || !isFinite(player.y) || !isFinite(player.z) || player.y < -7.5) {
      player.x = player.lastSafeX;
      player.y = player.lastSafeY;
      player.z = player.lastSafeZ;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
    } else if (player.grounded) {
      player.lastSafeX = player.x;
      player.lastSafeY = player.y;
      player.lastSafeZ = player.z;
    }
  }

  /* ========================================================================
     INTERACTION, DRAGGING & SKILL CHECK SYSTEM
     ======================================================================== */
  var raycaster = null;
  var centerNdc = null;

  function updateFocusTarget() {
    if (!worldInstance || !gameCamera) return;
    if (player.draggingObj) {
      var du = ui();
      if (du) du.setInteractionPrompt("Dragging " + player.draggingObj.label, "drag", du.isTouchActive() ? "RELEASE" : "RELEASE LMB");
      return;
    }

    if (!raycaster) {
      raycaster = new window.THREE.Raycaster();
      centerNdc = new window.THREE.Vector2(0, 0);
    }

    var best = null;
    var bestDist = 4.2;
    var forward = new window.THREE.Vector3(0, 0, -1).applyQuaternion(gameCamera.quaternion);
    var camPos = gameCamera.position;

    // Combine interactables & draggables with fast cone+distance check
    var pools = (worldInstance.interactables || []).concat(worldInstance.draggables || []);
    for (var i = 0; i < pools.length; i++) {
      var item = pools[i];
      if (!item || item.completed || !item.mesh || !item.mesh.visible) continue;
      if (typeof item.isAvailable === "function" && !item.isAvailable()) continue;

      var targetPos = new window.THREE.Vector3();
      item.mesh.getWorldPosition(targetPos);
      if (item.aimOffsetY) targetPos.y += item.aimOffsetY;

      var toObj = targetPos.sub(camPos);
      var dist = toObj.length();
      var maxDist = item.range || 3.8;
      if (dist > maxDist || dist < 0.05) continue;

      var dot = toObj.normalize().dot(forward);
      if (dot < 0.8) continue;

      if (dist < bestDist) {
        bestDist = dist;
        best = item;
      }
    }

    player.focusedInteractable = best;
    var u = ui();
    if (!u) return;
    if (!best) {
      u.setInteractionPrompt("", null);
    } else if (best.kind === "draggable") {
      u.setInteractionPrompt(best.prompt || ("Drag " + best.label), "draggable", u.isTouchActive() ? "DRAG" : "HOLD LMB");
    } else {
      u.setInteractionPrompt(best.prompt || best.label || "Inspect", "interact", u.isTouchActive() ? "TAP" : "E");
    }
  }

  function startDragFocused() {
    if (player.draggingObj) return;
    var target = player.focusedInteractable;
    if (!target || target.kind !== "draggable") return;
    player.draggingObj = target;
    player.dragDistance = clamp(
      Math.hypot(target.mesh.position.x - player.x, target.mesh.position.z - player.z),
      1.6,
      2.6
    );
    if (sfx()) {
      if (target.dragMaterial === "fuel") {
        sfx().playFuelSlosh(0.8);
        sfx().startDragScrape("metal");
      } else {
        sfx().startDragScrape(target.dragMaterial || "stone");
      }
    }
  }

  function releaseDrag() {
    if (!player.draggingObj) return;
    var obj = player.draggingObj;
    player.draggingObj = null;
    if (sfx()) sfx().stopDragScrape();

    if (typeof obj.onDrop === "function") {
      obj.onDrop(obj, worldInstance, window.PaleOrchardEngine);
    }
  }

  function updateDraggedObject(dt) {
    if (!player.draggingObj || !gameCamera) return;
    var obj = player.draggingObj;
    var flatDir = new window.THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    var tx = clamp(player.x + flatDir.x * player.dragDistance, -VALLEY_HALF_BOUND + 1, VALLEY_HALF_BOUND - 1);
    var tz = clamp(player.z + flatDir.z * player.dragDistance, -VALLEY_HALF_BOUND + 1, VALLEY_HALF_BOUND - 1);

    // Constrain to optional allowed bounds (e.g. porch, greenhouse floor)
    if (obj.bounds) {
      tx = clamp(tx, obj.bounds.minX, obj.bounds.maxX);
      tz = clamp(tz, obj.bounds.minZ, obj.bounds.maxZ);
    }

    var oldX = obj.mesh.position.x;
    var oldZ = obj.mesh.position.z;
    var nx = lerp(oldX, tx, Math.min(1, dt * 8.5));
    var nz = lerp(oldZ, tz, Math.min(1, dt * 8.5));

    var floorInfo = worldInstance && worldInstance.getFloorAt
      ? worldInstance.getFloorAt(nx, nz, obj.mesh.position.y, 1.0)
      : { y: 0 };

    obj.mesh.position.set(nx, floorInfo.y + (obj.baseOffsetY || 0), nz);
    if (obj.collider) {
      obj.collider.x = nx;
      obj.collider.z = nz;
      if (obj.collider.type === "aabb") {
        var hw = obj.halfW || 0.45;
        var hd = obj.halfD || 0.45;
        obj.collider.minX = nx - hw;
        obj.collider.maxX = nx + hw;
        obj.collider.minZ = nz - hd;
        obj.collider.maxZ = nz + hd;
      }
    }

    var speed = Math.hypot(nx - oldX, nz - oldZ) / Math.max(dt, 0.001);
    if (sfx()) sfx().updateDragScrape(clamp(speed / 2.2, 0, 1));
    if (typeof obj.onMove === "function") {
      obj.onMove(obj, worldInstance, window.PaleOrchardEngine);
    }
  }

  function triggerInteract() {
    if (activeSkillCheck) {
      attemptSkillCheck();
      return;
    }
    var target = player.focusedInteractable;
    if (!target) return;
    if (target.kind === "draggable") {
      if (ui()) ui().showToast("Hold Left Click (or DRAG) to haul " + target.label + ".");
      return;
    }
    if (typeof target.onInteract === "function") {
      target.onInteract(target, worldInstance, window.PaleOrchardEngine);
    }
  }

  function startSkillCheck(config) {
    if (activeSkillCheck) return;
    var targetStart = 120 + Math.random() * 145;
    var targetSize = (config && config.targetSize) || 54;
    activeSkillCheck = {
      angle: 0,
      speed: (config && config.speed) || 215, // deg/sec
      targetStart: targetStart,
      targetSize: targetSize,
      lastTickBucket: -1,
      feedback: (config && config.label) || "STEADY YOUR BREATH",
      onSuccess: config && config.onSuccess,
      onFail: config && config.onFail
    };
    if (ui()) {
      ui().setSkillCheckUI({
        visible: true,
        angle: 0,
        targetStart: targetStart,
        targetSize: targetSize,
        feedback: activeSkillCheck.feedback
      });
    }
  }

  function attemptSkillCheck() {
    if (!activeSkillCheck) return;
    var sc = activeSkillCheck;
    var a = sc.angle % 360;
    var hit = a >= sc.targetStart && a <= sc.targetStart + sc.targetSize;
    activeSkillCheck = null;

    if (ui()) ui().setSkillCheckUI({ visible: false });
    if (hit) {
      if (sfx()) sfx().playSkillCheckSuccess();
      if (ui()) ui().showToast("Lock yielded quietly.");
      if (typeof sc.onSuccess === "function") sc.onSuccess();
    } else {
      if (sfx()) sfx().playSkillCheckFail();
      player.composure = Math.max(0, player.composure - 12);
      if (ui()) ui().showToast("The snap echoed through the trees!", "error");
      if (typeof sc.onFail === "function") sc.onFail();
    }
  }

  function updateSkillCheck(dt) {
    if (!activeSkillCheck) return;
    var sc = activeSkillCheck;
    sc.angle += sc.speed * dt;
    var bucket = Math.floor(sc.angle / 60);
    if (bucket !== sc.lastTickBucket) {
      sc.lastTickBucket = bucket;
      if (sfx()) sfx().playSkillCheckTick(clamp(sc.angle / 360, 0, 1));
    }
    if (ui()) {
      ui().setSkillCheckUI({
        visible: true,
        angle: sc.angle % 360,
        targetStart: sc.targetStart,
        targetSize: sc.targetSize,
        feedback: sc.feedback
      });
    }
    if (sc.angle >= 360) {
      attemptSkillCheck(); // timed out = missed
    }
  }

  /* ========================================================================
     FLOATING RIGHT VIRTUAL THUMBSTICK (ENHANCES ui.js TOUCH LOOK)
     ======================================================================== */
  var rightStickEl = null;
  var rightStickKnob = null;
  var rightStickActive = false;
  var rightStickOriginX = 0;
  var rightStickOriginY = 0;

  function setupRightTouchStickVisual() {
    var lookZone = document.getElementById("touch-look-zone");
    if (!lookZone || rightStickEl) return;

    rightStickEl = document.createElement("div");
    rightStickEl.style.cssText = [
      "position:fixed",
      "width:96px",
      "height:96px",
      "margin:-48px 0 0 -48px",
      "border-radius:50%",
      "background:rgba(8,10,14,0.28)",
      "border:1px solid rgba(232,226,213,0.28)",
      "pointer-events:none",
      "display:none",
      "align-items:center",
      "justify-content:center",
      "z-index:26"
    ].join(";");
    rightStickKnob = document.createElement("div");
    rightStickKnob.style.cssText = [
      "width:38px",
      "height:38px",
      "border-radius:50%",
      "background:rgba(184,157,104,0.4)",
      "border:1px solid rgba(244,240,231,0.85)",
      "transform:translate3d(0,0,0)"
    ].join(";");
    rightStickEl.appendChild(rightStickKnob);
    document.body.appendChild(rightStickEl);

    lookZone.addEventListener("touchstart", function (e) {
      var t = e.changedTouches[0];
      if (!t || rightStickActive) return;
      rightStickActive = true;
      rightStickOriginX = t.clientX;
      rightStickOriginY = t.clientY;
      rightStickEl.style.left = t.clientX + "px";
      rightStickEl.style.top = t.clientY + "px";
      rightStickEl.style.display = "flex";
      rightStickKnob.style.transform = "translate3d(0,0,0)";
    }, { passive: true });

    lookZone.addEventListener("touchmove", function (e) {
      if (!rightStickActive) return;
      var t = e.changedTouches[0];
      if (!t) return;
      var dx = t.clientX - rightStickOriginX;
      var dy = t.clientY - rightStickOriginY;
      var dist = Math.hypot(dx, dy);
      var maxR = 34;
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      rightStickKnob.style.transform = "translate3d(" + dx.toFixed(1) + "px," + dy.toFixed(1) + "px,0)";
    }, { passive: true });

    function hideRightStick() {
      rightStickActive = false;
      if (rightStickEl) rightStickEl.style.display = "none";
    }
    lookZone.addEventListener("touchend", hideRightStick, { passive: true });
    lookZone.addEventListener("touchcancel", hideRightStick, { passive: true });
  }

  /* ========================================================================
     FIXED-TIMESTEP SIMULATION TICK (60Hz)
     ======================================================================== */
  function fixedStep(dt) {
    simTime += dt;
    var u = ui();
    var touch = u && u.getTouchState ? u.getTouchState() : { moveX: 0, moveY: 0, sprinting: false, crouched: false, dragging: false };

    // Apply touch drag look delta smoothly
    if (u && u.consumeTouchLook) {
      var lk = u.consumeTouchLook();
      if (lk.dx || lk.dy) {
        var sens = Number(currentSettings.sensitivity) || 1.0;
        var inv = currentSettings.invertY ? -1 : 1;
        player.yaw -= lk.dx * 0.0046 * sens;
        player.pitch = clamp(player.pitch - lk.dy * 0.004 * sens * inv, -1.32, 1.32);
      }
    }

    // Input axes (WASD + Arrow keys + left virtual thumbstick)
    var inX = (keys.d ? 1 : 0) - (keys.a ? 1 : 0) + (touch.moveX || 0);
    var inZ = (keys.s ? 1 : 0) - (keys.w ? 1 : 0) + (touch.moveY || 0);
    var mag = Math.hypot(inX, inZ);
    var fullTiltSprint = u && u.isTouchActive && u.isTouchActive() && Math.hypot(touch.moveX || 0, touch.moveY || 0) > 0.9;
    if (mag > 1) {
      inX /= mag;
      inZ /= mag;
    }

    // Stamina & movement speed
    var wantsSprint = (keys.shift || touch.sprinting || fullTiltSprint) && !player.crouched && !player.draggingObj && mag > 0.25;
    if (wantsSprint && player.stamina > 2) {
      player.sprinting = true;
      player.stamina = Math.max(0, player.stamina - dt * 21);
    } else {
      player.sprinting = false;
      player.stamina = Math.min(100, player.stamina + dt * (mag > 0.1 ? 9 : 17));
    }

    var moveSpeed = player.draggingObj
      ? DRAG_SPEED
      : (player.crouched ? CROUCH_SPEED : (player.sprinting ? SPRINT_SPEED : WALK_SPEED));

    // Local camera-yaw basis on XZ plane
    var forwardX = -Math.sin(player.yaw);
    var forwardZ = -Math.cos(player.yaw);
    var rightX = Math.cos(player.yaw);
    var rightZ = -Math.sin(player.yaw);

    var targetVX = (rightX * inX - forwardX * inZ) * moveSpeed;
    var targetVZ = (rightZ * inX - forwardZ * inZ) * moveSpeed;
    var accel = player.grounded ? 14 : 6;
    player.vx = lerp(player.vx, targetVX, Math.min(1, dt * accel));
    player.vz = lerp(player.vz, targetVZ, Math.min(1, dt * accel));

    resolveCollisions(player.vx * dt, player.vz * dt, dt);
    updateDraggedObject(dt);

    // Smooth camera height & subtle head bob
    var targetEye = player.crouched ? EYE_OFFSET_CROUCH : EYE_OFFSET_STAND;
    player.eyeY = lerp(player.eyeY, targetEye, Math.min(1, dt * 10));
    var hSpeed = Math.hypot(player.vx, player.vz);
    if (hSpeed > 0.3 && player.grounded) {
      player.headBobPhase += dt * (player.sprinting ? 11.2 : (player.crouched ? 5.6 : 7.8));
    }
    var bobY = hSpeed > 0.3 ? Math.sin(player.headBobPhase) * (player.sprinting ? 0.06 : 0.032) : 0;
    var bobX = hSpeed > 0.3 ? Math.cos(player.headBobPhase * 0.5) * 0.02 : 0;

    gameCamera.position.set(player.x, player.y + player.eyeY + bobY, player.z);
    var euler = new window.THREE.Euler(player.pitch, player.yaw, 0, "YXZ");
    gameCamera.quaternion.setFromEuler(euler);

    // Keep sky dome & shadow frustum centered on player
    if (gameSky) gameSky.mesh.position.set(player.x, 0, player.z);
    if (gameMoonLight) {
      gameMoonLight.position.set(player.x - 36, 62, player.z - 48);
      gameMoonLight.target.position.set(player.x, player.y, player.z);
      gameMoonLight.target.updateMatrixWorld();
    }

    // Lantern fuel consumption & organic flame flicker
    if (player.lanternOn && player.oil > 0) {
      player.oil = Math.max(0, player.oil - dt * 0.14); // ~12 min continuous per full tank, refill flasks scattered
      if (player.oil <= 0) {
        player.lanternOn = false;
        if (sfx()) sfx().playLanternSpark(false);
        if (u) u.showToast("The oil lantern sputtered dry.", "error");
      }
    }

    var flicker = 1.0;
    if (player.lanternOn && player.oil > 0) {
      var lowBoost = player.oil < 15 ? Math.sin(simTime * 27) * 0.25 : 0;
      flicker = clamp(0.92 + Math.sin(simTime * 9.3) * 0.06 + Math.sin(simTime * 21.7) * 0.035 + lowBoost, 0.35, 1.15);
      lanternPoint.intensity = 2.35 * flicker;
      lanternSpot.intensity = 2.9 * flicker;
      lanternFlameMesh.visible = true;
      lanternFlameMesh.scale.setScalar(0.85 + flicker * 0.25);
    } else {
      lanternPoint.intensity = 0;
      lanternSpot.intensity = 0;
      lanternFlameMesh.visible = false;
    }

    // Subtle hand sway for lantern model
    lanternGroup.position.set(
      0.31 + bobX * 0.75 + Math.sin(simTime * 1.4) * 0.008,
      -0.28 + bobY * 0.65 + Math.cos(simTime * 1.8) * 0.008,
      -0.46
    );
    lanternGroup.rotation.z = -bobX * 1.1;

    // Storm lightning cycle
    nextLightning -= dt;
    if (nextLightning <= 0) {
      lightningFlash = 0.85 + Math.random() * 0.3;
      nextLightning = 10.5 + Math.random() * 14.0;
      if (sfx()) sfx().triggerThunder(0.7, 0.45 + Math.random() * 0.6);
    } else {
      lightningFlash = Math.max(0, lightningFlash - dt * 2.1);
    }

    var inUnderground = player.y < -1.5;
    if (gameSky) {
      gameSky.uniforms.uTime.value = simTime;
      gameSky.uniforms.uFlash.value = inUnderground ? 0 : lightningFlash;
    }
    if (gameMoonLight) {
      gameMoonLight.intensity = inUnderground ? 0.08 : (0.64 + lightningFlash * 2.8);
    }
    if (gameHemi) {
      gameHemi.intensity = inUnderground ? 0.24 : (0.72 + lightningFlash * 0.55);
    }
    if (gameScene && gameScene.fog) {
      gameScene.fog.density = inUnderground ? 0.068 : 0.028;
    }

    // Dynamic sector tracking & ambient dread from nearest wicker effigy
    player.inGrass = worldInstance && worldInstance.isInTallGrass
      ? worldInstance.isInTallGrass(player.x, player.z)
      : false;

    var nearestEffigyDist = 999;
    if (worldInstance && worldInstance.effigies) {
      for (var ei = 0; ei < worldInstance.effigies.length; ei++) {
        var ef = worldInstance.effigies[ei];
        var d = Math.hypot(ef.position.x - player.x, ef.position.z - player.z);
        if (d < nearestEffigyDist) nearestEffigyDist = d;
      }
    }
    var prox = clamp(1 - nearestEffigyDist / 26, 0, 1);
    if (player.crouched && !player.lanternOn) prox *= 0.65;
    var stressTarget = clamp((player.lanternOn ? 0.0 : 0.14) + prox * 0.72, 0, 1);
    player.composure = lerp(player.composure, 100 - stressTarget * 62, dt * 0.45);

    if (sfx()) {
      sfx().updatePlayerMotion({
        speed: hSpeed,
        maxSpeed: SPRINT_SPEED,
        surface: player.surface,
        crouched: player.crouched,
        sprinting: player.sprinting,
        inGrass: player.inGrass
      });
      sfx().setThreatState({
        proximity: prox * 0.85,
        stress: clamp((100 - player.composure) / 100, 0, 1),
        effigyVisible: nearestEffigyDist < 16
      });
      sfx().update(dt);
    }

    if (worldInstance && typeof worldInstance.update === "function") {
      worldInstance.update(dt, simTime, player, lightningFlash);
    }

    updateFocusTarget();
    updateSkillCheck(dt);

    // Push live HUD metrics
    if (u) {
      u.updateHud({
        oil: player.oil,
        composure: player.composure,
        stamina: player.stamina,
        crouched: player.crouched,
        lanternOn: player.lanternOn,
        lightning: inUnderground ? 0 : lightningFlash * 0.42
      });
    }
  }

  function gameLoop(ts) {
    if (!gameRunning) return;
    if (!gameLastTs) gameLastTs = ts;
    var frameDt = Math.min(0.05, (ts - gameLastTs) / 1000);
    gameLastTs = ts;

    var modalBlocking = ui() && ui().isModalOpen && ui().isModalOpen();
    if (!gamePaused && !modalBlocking) {
      accumulator += frameDt;
      var maxTicks = 4;
      while (accumulator >= FIXED_DT && maxTicks-- > 0) {
        fixedStep(FIXED_DT);
        accumulator -= FIXED_DT;
      }
    }

    if (renderer && gameScene && gameCamera) {
      renderer.render(gameScene, gameCamera);
    }

    gameRafId = window.requestAnimationFrame(gameLoop);
  }

  /* ========================================================================
     INPUT EVENT HANDLERS
     ======================================================================== */
  function toggleLantern() {
    if (!player.lanternOn && player.oil <= 0.1) {
      if (ui()) ui().showToast("No lantern oil remaining. Find a refill flask.", "error");
      return;
    }
    player.lanternOn = !player.lanternOn;
    if (sfx()) sfx().playLanternSpark(player.lanternOn);
  }

  function bindInput() {
    document.addEventListener("keydown", function (e) {
      if (!gameRunning || gamePaused || (ui() && ui().isModalOpen())) return;
      var code = e.code;
      if (code === "KeyW" || code === "ArrowUp") keys.w = true;
      else if (code === "KeyS" || code === "ArrowDown") keys.s = true;
      else if (code === "KeyA" || code === "ArrowLeft") keys.a = true;
      else if (code === "KeyD" || code === "ArrowRight") keys.d = true;
      else if (code === "ShiftLeft" || code === "ShiftRight") keys.shift = true;
      else if (code === "KeyC") {
        player.crouched = !player.crouched;
      } else if (code === "KeyF") {
        toggleLantern();
      } else if (code === "KeyE") {
        triggerInteract();
      } else if (code === "Space") {
        if (activeSkillCheck) {
          e.preventDefault();
          attemptSkillCheck();
        }
      }
    });

    document.addEventListener("keyup", function (e) {
      var code = e.code;
      if (code === "KeyW" || code === "ArrowUp") keys.w = false;
      else if (code === "KeyS" || code === "ArrowDown") keys.s = false;
      else if (code === "KeyA" || code === "ArrowLeft") keys.a = false;
      else if (code === "KeyD" || code === "ArrowRight") keys.d = false;
      else if (code === "ShiftLeft" || code === "ShiftRight") keys.shift = false;
    });

    document.addEventListener("pointerlockchange", function () {
      pointerLocked = document.pointerLockElement === canvasEl;
    });

    document.addEventListener("mousemove", function (e) {
      if (!gameRunning || gamePaused || (ui() && ui().isModalOpen())) return;
      var sens = Number(currentSettings.sensitivity) || 1.0;
      var inv = currentSettings.invertY ? -1 : 1;

      if (pointerLocked) {
        player.yaw -= e.movementX * 0.0024 * sens;
        player.pitch = clamp(player.pitch - e.movementY * 0.0022 * sens * inv, -1.32, 1.32);
      } else if (mouseLookActive) {
        var dx = e.clientX - lastMouseX;
        var dy = e.clientY - lastMouseY;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        player.yaw -= dx * 0.0038 * sens;
        player.pitch = clamp(player.pitch - dy * 0.0034 * sens * inv, -1.32, 1.32);
      }
    });

    document.addEventListener("mousedown", function (e) {
      if (!gameRunning || gamePaused || (ui() && ui().isModalOpen())) return;
      if (e.target !== canvasEl) return;
      if (e.button === 0) {
        if (player.focusedInteractable && player.focusedInteractable.kind === "draggable") {
          startDragFocused();
        } else if (pointerLocked) {
          triggerInteract();
        } else {
          // Request pointer lock on desktop, or fall back to drag-look
          if (canvasEl && canvasEl.requestPointerLock && (!ui() || !ui().isTouchActive())) {
            try { canvasEl.requestPointerLock(); } catch (err) {}
          }
          mouseLookActive = true;
          lastMouseX = e.clientX;
          lastMouseY = e.clientY;
          triggerInteract();
        }
      }
    });

    document.addEventListener("mouseup", function (e) {
      if (e.button === 0) {
        mouseLookActive = false;
        releaseDrag();
      }
    });

    window.addEventListener("paleorchard:touch-action", function (e) {
      if (!gameRunning || gamePaused || !e || !e.detail) return;
      var a = e.detail.action;
      var active = e.detail.active;
      if (a === "interact") triggerInteract();
      else if (a === "lantern") toggleLantern();
      else if (a === "skillcheck") attemptSkillCheck();
      else if (a === "crouch") player.crouched = !!active;
      else if (a === "drag") {
        if (active) startDragFocused();
        else releaseDrag();
      }
    });

    window.addEventListener("blur", function () {
      keys.w = keys.a = keys.s = keys.d = keys.shift = false;
      mouseLookActive = false;
      releaseDrag();
    });

    window.addEventListener("resize", function () {
      applyRendererSettings(currentSettings);
    });
  }

  /* ========================================================================
     SAVE / RESTORE HELPERS & PUBLIC ENGINE INTERFACE
     ======================================================================== */
  function syncSaveState() {
    var u = ui();
    if (!u) return;
    var active = u.getActiveSave();
    if (!active) return;
    active.playerState = {
      x: Number(player.x.toFixed(2)),
      y: Number(player.y.toFixed(2)),
      z: Number(player.z.toFixed(2)),
      yaw: Number(player.yaw.toFixed(3)),
      pitch: Number(player.pitch.toFixed(3))
    };
    active.lanternOil = Math.round(player.oil);
    active.composure = Math.round(player.composure);
    u.saveActiveSlot();
  }

  function startSession(saveData, isNew) {
    if (!window.THREE) {
      if (ui()) ui().showToast("Three.js library missing. Check vendor/three.min.js.", "error");
      return;
    }

    var bootAssets = assets() && assets().generateAllAsync
      ? assets().generateAllAsync({ showProgress: false })
      : Promise.resolve();

    bootAssets.then(function () {
      window.TitleScene.pause();
      ensureRenderer();
      buildGameScene();
      setupRightTouchStickVisual();

      if (isNew && worldInstance && worldInstance.resetState) {
        worldInstance.resetState();
      } else if (worldInstance && worldInstance.applySaveFlags) {
        worldInstance.applySaveFlags(saveData);
      }

      // Restore player transform
      var ps = (!isNew && saveData && saveData.playerState) ? saveData.playerState : { x: 0, y: 0, z: 134, yaw: 0, pitch: 0 };
      player.x = typeof ps.x === "number" ? ps.x : 0;
      player.y = typeof ps.y === "number" ? ps.y : 0;
      player.z = typeof ps.z === "number" ? ps.z : 134;
      player.yaw = typeof ps.yaw === "number" ? ps.yaw : 0;
      player.pitch = typeof ps.pitch === "number" ? ps.pitch : 0;
      player.vx = player.vy = player.vz = 0;
      player.oil = typeof saveData.lanternOil === "number" ? saveData.lanternOil : 100;
      player.composure = typeof saveData.composure === "number" ? saveData.composure : 100;
      player.stamina = 100;
      player.lanternOn = player.oil > 0;
      player.crouched = false;
      player.draggingObj = null;

      applyRendererSettings(getSettings());

      gameRunning = true;
      gamePaused = false;
      gameLastTs = 0;
      accumulator = 0;

      if (sfx()) {
        sfx().unlock();
        sfx().setMode("gameplay");
        sfx().setPaused(false);
      }

      if (isNew && ui()) {
        ui().showSubtitle("The wagon died near the gate. Clara's notes said the lantern keeps the path clear.", 5800);
      }

      if (gameRafId !== null) window.cancelAnimationFrame(gameRafId);
      gameRafId = window.requestAnimationFrame(gameLoop);
    });
  }

  window.GameEngine = {
    startNewGame: function (saveData) {
      startSession(saveData, true);
    },
    loadGame: function (saveData) {
      startSession(saveData, false);
    },
    pauseGame: function () {
      gamePaused = true;
      syncSaveState();
      if (sfx()) sfx().setPaused(true);
      releaseDrag();
    },
    resumeGame: function () {
      gamePaused = false;
      gameLastTs = 0;
      if (sfx()) sfx().setPaused(false);
    },
    returnToTitle: function () {
      syncSaveState();
      gameRunning = false;
      gamePaused = false;
      if (gameRafId !== null) {
        window.cancelAnimationFrame(gameRafId);
        gameRafId = null;
      }
      if (sfx()) {
        sfx().setPaused(false);
        sfx().setMode("title");
      }
      releaseDrag();
    },
    onSettingsChange: function (s) {
      applyRendererSettings(s);
    }
  };

  window.PaleOrchardEngine = {
    getPlayer: function () { return player; },
    getScene: function () { return gameScene; },
    getCamera: function () { return gameCamera; },
    getWorld: function () { return worldInstance; },
    refillLantern: function (amount) {
      player.oil = Math.min(100, player.oil + (amount || 45));
      if (sfx()) sfx().playFuelSlosh(0.65);
    },
    startSkillCheck: startSkillCheck,
    releaseDrag: releaseDrag,
    syncSaveState: syncSaveState,
    injectPs1VertexSnap: injectPs1VertexSnap,
    applyPs1ToScene: applyPs1ToScene,
    addInventoryItem: function (item) {
      var u = ui();
      if (!u) return;
      var active = u.getActiveSave();
      if (!active) return;
      active.inventory = Array.isArray(active.inventory) ? active.inventory : [];
      var exists = active.inventory.some(function (it) { return it.id === item.id; });
      if (!exists) active.inventory.push(item);
      u.updateInventory(active.inventory, active.mapState);
      u.recordDiscovery("item", item.id);
      if (sfx()) sfx().playPickup();
    },
    hasItem: function (id) {
      var u = ui();
      var active = u && u.getActiveSave();
      if (!active || !Array.isArray(active.inventory)) return false;
      return active.inventory.some(function (it) { return it.id === id; });
    },
    setFlag: function (flag, val) {
      var u = ui();
      var active = u && u.getActiveSave();
      if (!active) return;
      active.flags = active.flags || {};
      active.flags[flag] = typeof val === "undefined" ? true : val;
      u.saveActiveSlot();
    },
    hasFlag: function (flag) {
      var u = ui();
      var active = u && u.getActiveSave();
      return !!(active && active.flags && active.flags[flag]);
    },
    unlockSector: function (sectorId, label, chapter) {
      var u = ui();
      var active = u && u.getActiveSave();
      if (!active) return;
      active.mapState = active.mapState || { current: sectorId, visited: [], locked: [] };
      active.mapState.current = sectorId;
      if (active.mapState.visited.indexOf(sectorId) === -1) active.mapState.visited.push(sectorId);
      active.mapState.locked = (active.mapState.locked || []).filter(function (id) { return id !== sectorId; });
      if (label) active.location = label;
      if (chapter) active.chapter = chapter;
      u.setChapterBanner(active.chapter, active.location);
      u.updateInventory(active.inventory, active.mapState);
      u.saveActiveSlot();
    }
  };

  bindInput();

  /* Notify ui.js that window.TitleScene is ready once Three.js arrives */
  function announceTitleReady() {
    try {
      window.dispatchEvent(new CustomEvent("paleorchard:titlescene-ready"));
    } catch (err) {}
  }

  window.addEventListener("paleorchard:three-ready", function (e) {
    if (e && e.detail && e.detail.loaded) {
      announceTitleReady();
    }
  });

  if (window.THREE) {
    announceTitleReady();
  }
})();
