/**
 * PALE ORCHARD — world.js
 * ============================================================================
 * 40-Minute Interconnected 350m x 350m 3D Valley Map with 6 Landmarks:
 *   1. Trailhead & Idling Car (Start Zone)
 *   2. Overgrown Apple Orchard & Tall Grass Maze (8 Antlered Wicker Effigies)
 *   3. Decaying Ranger Cabin (2 Floors + Porch + Stairs + Safe + Lore Notes)
 *   4. Collapsed Glass Greenhouse (Water Pump + Fuel Can + Left Medallion)
 *   5. Stone Mausoleum & Old Cemetery (4-Dial Altar + Right Medallion)
 *   6. Subterranean Root Cellar & Ritual Clearing (Medallion Pedestal + Ending)
 *
 * Every wall, fence, trunk, boulder, pillar, and valley cliff has exact
 * AABB/Cylinder collision bounds synced with floor elevation pads so the
 * player cannot clip through walls or fall off the map.
 *
 * Public global API: window.PaleOrchardWorld
 * ============================================================================
 */

(function () {
  "use strict";

  var VALLEY_HALF = 175;
  var INNER_WALL = 166;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smoothstep(e0, e1, x) {
    var t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function createRng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Flat pads blended smoothly into gently rolling orchard hills */
  var FLAT_PADS = [
    { x: 0,   z: 120, r: 24, y: 0.0 },  // Trailhead
    { x: 0,   z: 48,  r: 14, y: 0.0 },  // Central Well Crossroads
    { x: -82, z: 22,  r: 22, y: 0.0 },  // Ranger Cabin
    { x: 82,  z: 18,  r: 22, y: 0.0 },  // Greenhouse
    { x: 66,  z: -80, r: 30, y: 0.0 },  // Cemetery & Mausoleum
    { x: -42, z: -84, r: 20, y: 0.0 }   // Ritual Clearing & Cellar Entrance
  ];

  function getTerrainY(x, z) {
    var h =
      Math.sin(x * 0.032) * Math.cos(z * 0.028) * 1.15 +
      Math.sin(x * 0.075 + z * 0.055) * 0.35;

    // Gentle valley bowl rise near outer cliffs
    var edgeDist = Math.max(Math.abs(x), Math.abs(z));
    if (edgeDist > 136) {
      h += smoothstep(136, 168, edgeDist) * 4.2;
    }

    // Flatten around major landmark pads for zero floating seams
    for (var i = 0; i < FLAT_PADS.length; i++) {
      var p = FLAT_PADS[i];
      var d = Math.hypot(x - p.x, z - p.z);
      if (d < p.r + 12) {
        var blend = 1 - smoothstep(p.r, p.r + 12, d);
        h = h * (1 - blend) + p.y * blend;
      }
    }

    // Creek gully under the cabin bridge at x ≈ -44, z ∈ [28, 52]
    if (Math.abs(x + 44) < 5.2 && z > 20 && z < 60) {
      var creekFade = 1 - smoothstep(2.0, 5.2, Math.abs(x + 44));
      h -= creekFade * 0.9;
    }

    return h;
  }

  /* ========================================================================
     WORLD BUILDER
     ======================================================================== */
  function build(THREE, scene, ctx) {
    var assets = ctx.assets;
    var engine = ctx.engine;
    var buildEffigyMesh = ctx.buildEffigyMesh;
    var buildDeadTreeMesh = ctx.buildDeadTreeMesh;

    var colliders = [];
    var floors = [];
    var ceilings = [];
    var interactables = [];
    var draggables = [];
    var grassZones = [];
    var effigies = [];
    var swayGrassMeshes = [];
    var sectorDefs = [];
    var namedObjects = {};
    var flickeringLights = [];

    function mat(key, opts, fallbackHex) {
      if (assets && assets.getMaterial) {
        var m = assets.getMaterial(key, opts);
        if (m) return m;
      }
      return new THREE.MeshStandardMaterial({
        color: fallbackHex || 0x555555,
        roughness: 0.9,
        flatShading: true
      });
    }

    function addAabbCollider(cx, cy, cz, w, h, d, tag) {
      var col = {
        type: "aabb",
        minX: cx - w * 0.5,
        maxX: cx + w * 0.5,
        minY: cy - h * 0.5,
        maxY: cy + h * 0.5,
        minZ: cz - d * 0.5,
        maxZ: cz + d * 0.5,
        tag: tag || "solid",
        active: true
      };
      colliders.push(col);
      return col;
    }

    function addCylCollider(x, z, r, minY, maxY, tag) {
      var col = {
        type: "cyl",
        x: x,
        z: z,
        r: r,
        minY: minY,
        maxY: maxY,
        tag: tag || "solid",
        active: true
      };
      colliders.push(col);
      return col;
    }

    function addFloor(minX, maxX, minZ, maxZ, y, surface, priority, yAtFn) {
      floors.push({
        minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ,
        y: y, surface: surface || "mud", priority: priority || 1,
        yAt: yAtFn || null
      });
    }

    function addCeiling(minX, maxX, minZ, maxZ, y, minBaseY) {
      ceilings.push({ minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ, y: y, minBaseY: minBaseY });
    }

    function addBox(w, h, d, x, y, z, material, tag, noCollide, castShadow) {
      var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      mesh.castShadow = !!castShadow;
      scene.add(mesh);
      var col = noCollide ? null : addAabbCollider(x, y, z, w, h, d, tag);
      return { mesh: mesh, col: col };
    }

    function showNote(title, subtitle, lines) {
      if (window.PaleOrchardAudio) window.PaleOrchardAudio.playNoteRustle();
      var wrap = document.createElement("div");
      wrap.style.cssText = "text-align:left;line-height:1.6;color:#e8e2d5;font-size:0.94rem;";
      for (var i = 0; i < lines.length; i++) {
        var p = document.createElement("p");
        p.style.margin = "0 0 10px";
        p.textContent = lines[i];
        wrap.appendChild(p);
      }
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-secondary";
      btn.textContent = "PUT AWAY";
      btn.style.marginTop = "8px";
      btn.addEventListener("click", function () {
        if (window.PaleOrchardUI) window.PaleOrchardUI.closePuzzleModal();
      });
      wrap.appendChild(btn);

      if (window.PaleOrchardUI) {
        window.PaleOrchardUI.openPuzzleModal({
          title: title,
          subtitle: subtitle || "WEATHERED NOTE",
          contentNode: wrap
        });
      }
    }

    function openDialLock(title, subtitle, solution, options, onSolve) {
      var wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:14px;";
      var desc = document.createElement("p");
      desc.textContent = options.hint || "Align each tarnished dial to release the latch.";
      desc.style.cssText = "margin:0;color:#9ea3ab;font-size:0.86rem;text-align:center;";
      wrap.appendChild(desc);

      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap;";
      var values = [];
      var labels = options.symbols || ["0","1","2","3","4","5","6","7","8","9"];

      function makeDial(idx) {
        values[idx] = 0;
        var box = document.createElement("div");
        box.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;";
        var up = document.createElement("button");
        up.type = "button"; up.className = "btn-secondary"; up.textContent = "▲";
        up.style.padding = "6px 14px";
        var face = document.createElement("div");
        face.textContent = labels[0];
        face.style.cssText = "min-width:68px;padding:12px 8px;text-align:center;border:1px solid #b89d68;background:#0a0c10;font-family:'Cinzel',serif;font-size:0.95rem;color:#f4f0e7;";
        var down = document.createElement("button");
        down.type = "button"; down.className = "btn-secondary"; down.textContent = "▼";
        down.style.padding = "6px 14px";

        up.addEventListener("click", function () {
          values[idx] = (values[idx] + 1) % labels.length;
          face.textContent = labels[values[idx]];
          if (window.PaleOrchardAudio) window.PaleOrchardAudio.playPadlockClick(false);
        });
        down.addEventListener("click", function () {
          values[idx] = (values[idx] - 1 + labels.length) % labels.length;
          face.textContent = labels[values[idx]];
          if (window.PaleOrchardAudio) window.PaleOrchardAudio.playPadlockClick(false);
        });
        box.append(up, face, down);
        return box;
      }

      for (var i = 0; i < solution.length; i++) row.appendChild(makeDial(i));
      wrap.appendChild(row);

      var status = document.createElement("p");
      status.style.cssText = "margin:0;min-height:18px;font-size:0.82rem;color:#d4a657;";
      wrap.appendChild(status);

      var submit = document.createElement("button");
      submit.type = "button";
      submit.className = "btn-primary";
      submit.textContent = "TEST LOCK";
      submit.addEventListener("click", function () {
        var ok = true;
        for (var j = 0; j < solution.length; j++) {
          if (labels[values[j]] !== String(solution[j])) { ok = false; break; }
        }
        if (ok) {
          if (window.PaleOrchardAudio) window.PaleOrchardAudio.playPadlockClick(true);
          if (window.PaleOrchardUI) window.PaleOrchardUI.closePuzzleModal();
          onSolve();
        } else {
          if (window.PaleOrchardAudio) window.PaleOrchardAudio.playPadlockClick(false);
          status.textContent = "The latch refuses to budge.";
        }
      });
      wrap.appendChild(submit);

      if (window.PaleOrchardUI) {
        window.PaleOrchardUI.openPuzzleModal({ title: title, subtitle: subtitle, contentNode: wrap });
      }
    }

    function addOilFlask(id, x, y, z) {
      var mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.13, 0.34, 6),
        mat("tarnished_brass", { roughness: 0.38, metalness: 0.7 }, 0xb89550)
      );
      mesh.position.set(x, y + 0.18, z);
      scene.add(mesh);

      interactables.push({
        id: id,
        kind: "pickup",
        label: "Lantern Oil Flask",
        prompt: "Refill Lantern (+45% Oil)",
        mesh: mesh,
        aimOffsetY: 0.1,
        range: 3.4,
        completed: false,
        onInteract: function (self) {
          if (self.completed) return;
          self.completed = true;
          self.mesh.visible = false;
          engine.refillLantern(45);
          engine.setFlag("picked_" + id, true);
          if (window.PaleOrchardUI) {
            window.PaleOrchardUI.recordDiscovery("item", id);
            window.PaleOrchardUI.showToast("Lantern refilled (+45% oil).");
          }
        }
      });
    }

    /* ======================================================================
       SHARED MATERIALS
       ====================================================================== */
    var mGrass = mat("dead_grass", { repeatX: 34, repeatY: 34 }, 0x22261d);
    var mMud = mat("mud_trail", { repeatX: 2, repeatY: 16 }, 0x382d22);
    var mMudWide = mat("mud_trail", { repeatX: 4, repeatY: 4 }, 0x382d22);
    var mBark = mat("pine_bark", { repeatX: 1, repeatY: 2 }, 0x241f1c);
    var mStone = mat("mausoleum_stone", { repeatX: 3, repeatY: 2 }, 0x4c4f4c);
    var mStoneTile = mat("mausoleum_stone", { repeatX: 4, repeatY: 4 }, 0x454846);
    var mWood = mat("cabin_wood", { repeatX: 3, repeatY: 2 }, 0x4d3c2b);
    var mPlank = mat("rotten_plank", { repeatX: 2, repeatY: 3 }, 0x4a3b2a);
    var mGlass = mat("greenhouse_glass", { opacity: 0.65, doubleSided: true }, 0x7a908c);
    var mIron = mat("rusted_iron", { repeatX: 2, repeatY: 1, doubleSided: true }, 0x4a3c36);
    var mBrass = mat("tarnished_brass", { roughness: 0.4, metalness: 0.78 }, 0xaa8a4e);
    var mBurlap = mat("burlap_wicker", { repeatX: 2, repeatY: 2 }, 0x62523d);

    /* ======================================================================
       TERRAIN, OUTER VALLEY CLIFF WALLS & CONNECTING MUDDY TRAILS
       ====================================================================== */
    var terrainGeo = new THREE.PlaneGeometry(VALLEY_HALF * 2, VALLEY_HALF * 2, 72, 72);
    terrainGeo.rotateX(-Math.PI * 0.5);
    var tPos = terrainGeo.attributes.position;
    for (var ti = 0; ti < tPos.count; ti++) {
      var tx = tPos.getX(ti);
      var tz = tPos.getZ(ti);
      tPos.setY(ti, getTerrainY(tx, tz));
    }
    terrainGeo.computeVertexNormals();
    var terrainMesh = new THREE.Mesh(terrainGeo, mGrass);
    terrainMesh.receiveShadow = true;
    scene.add(terrainMesh);

    // Continuous outer valley cliff wall colliders + jagged PS1 ridge rock faces
    var wallThick = 6;
    addAabbCollider(0, 12, -INNER_WALL - 3, VALLEY_HALF * 2, 36, wallThick, "cliff");
    addAabbCollider(0, 12, INNER_WALL + 3, VALLEY_HALF * 2, 36, wallThick, "cliff");
    addAabbCollider(-INNER_WALL - 3, 12, 0, wallThick, 36, VALLEY_HALF * 2, "cliff");
    addAabbCollider(INNER_WALL + 3, 12, 0, wallThick, 36, VALLEY_HALF * 2, "cliff");

    var cliffRng = createRng(9911);
    for (var ci = -168; ci <= 168; ci += 24) {
      var sides = [
        [ci, -171, 26, 20 + cliffRng() * 14, 14],
        [ci,  171, 26, 20 + cliffRng() * 14, 14],
        [-171, ci, 14, 20 + cliffRng() * 14, 26],
        [ 171, ci, 14, 20 + cliffRng() * 14, 26]
      ];
      for (var cs = 0; cs < sides.length; cs++) {
        var sd = sides[cs];
        var cliffGeo = new THREE.BoxGeometry(sd[2], sd[3], sd[4], 2, 2, 2);
        if (assets()) assets().jitterGeometryVertices(cliffGeo, 2.2, Math.abs(ci) + cs * 31);
        var cliff = new THREE.Mesh(cliffGeo, mStone);
        cliff.position.set(sd[0], sd[3] * 0.42, sd[1]);
        scene.add(cliff);
      }
    }

    function layTrailSegment(x1, z1, x2, z2, width) {
      var dx = x2 - x1;
      var dz = z2 - z1;
      var len = Math.hypot(dx, dz);
      var steps = Math.ceil(len / 4);
      var ang = Math.atan2(dx, dz);
      for (var s = 0; s < steps; s++) {
        var t0 = s / steps;
        var t1 = (s + 1) / steps;
        var mx = x1 + dx * (t0 + t1) * 0.5;
        var mz = z1 + dz * (t0 + t1) * 0.5;
        var my = getTerrainY(mx, mz) + 0.05;
        var seg = new THREE.Mesh(new THREE.PlaneGeometry(width, len / steps + 0.4), mMud);
        seg.rotation.x = -Math.PI * 0.5;
        seg.rotation.z = -ang;
        seg.position.set(mx, my, mz);
        seg.receiveShadow = true;
        scene.add(seg);
      }
    }

    // Winding muddy trails linking all 6 landmarks
    layTrailSegment(0, 140, 0, 102, 5.2);   // Trailhead -> North Gate
    layTrailSegment(0, 102, 0, 48, 4.8);    // North Gate -> Well Crossroads
    layTrailSegment(0, 48, -38, 40, 4.2);   // Crossroads -> Creek Bridge East
    layTrailSegment(-50, 40, -78, 34, 4.2); // Bridge West -> Cabin Porch
    layTrailSegment(0, 48, 42, 34, 4.2);    // Crossroads -> Greenhouse Trail
    layTrailSegment(42, 34, 70, 18, 4.2);   // Greenhouse Trail -> Door
    layTrailSegment(0, 48, 0, 8, 4.4);      // Crossroads -> North Orchard
    layTrailSegment(0, 8, 36, -34, 4.0);    // North Orchard -> Cemetery Path
    layTrailSegment(36, -34, 66, -54, 4.0); // Cemetery Path -> Gate
    layTrailSegment(0, 8, -28, -36, 4.0);   // North Orchard -> Briar Path
    layTrailSegment(-28, -36, -42, -74, 4.2);// Briar Path -> Ritual Clearing

    /* ======================================================================
       LANDMARK 1: TRAILHEAD & IDLING STATION WAGON (0, 122)
       ====================================================================== */
    sectorDefs.push({ id: "north_gate", label: "North Orchard Gate", chapter: "Prologue — The Trailhead", x: 0, z: 122, r: 28 });

    // Abandoned Station Wagon (flickering headlights pointing at chained gate)
    var carGroup = new THREE.Group();
    carGroup.position.set(-4.5, 0, 121.5);
    carGroup.rotation.y = -0.22;
    var carPaint = new THREE.MeshStandardMaterial({ color: 0x3b4846, roughness: 0.62, metalness: 0.35, flatShading: true });
    var carLower = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.85, 4.8), carPaint);
    carLower.position.y = 0.72;
    carLower.castShadow = true;
    var carCabin = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 2.9), carPaint);
    carCabin.position.set(0, 1.48, 0.45);
    var carGlass = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.56, 2.65), mGlass);
    carGlass.position.set(0, 1.48, 0.45);
    carGroup.add(carLower, carCabin, carGlass);

    var wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 8);
    wheelGeo.rotateZ(Math.PI * 0.5);
    var wheelMat = new THREE.MeshStandardMaterial({ color: 0x161618, roughness: 0.95 });
    [[-1.02, -1.45], [1.02, -1.45], [-1.02, 1.45], [1.02, 1.45]].forEach(function (wp) {
      var wh = new THREE.Mesh(wheelGeo, wheelMat);
      wh.position.set(wp[0], 0.36, wp[1]);
      carGroup.add(wh);
    });

    // Twin flickering headlights illuminating the trail & chained gate
    var hlSpots = [];
    [-0.72, 0.72].forEach(function (hx) {
      var lens = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.08), new THREE.MeshBasicMaterial({ color: 0xffebb8 }));
      lens.position.set(hx, 0.76, -2.42);
      carGroup.add(lens);
      var sp = new THREE.SpotLight(0xffe4ad, 2.6, 32, Math.PI * 0.24, 0.55, 1.3);
      sp.position.set(hx, 0.76, -2.48);
      var t = new THREE.Object3D();
      t.position.set(hx * 0.6, 0.2, -16);
      carGroup.add(t);
      sp.target = t;
      carGroup.add(sp);
      hlSpots.push(sp);
    });
    scene.add(carGroup);
    addAabbCollider(-4.5, 1.0, 121.5, 2.4, 2.2, 5.1, "station_wagon");
    flickeringLights.push({ lights: hlSpots, base: 2.4, freq: 14, car: true });

    // Note on wagon driver side
    var carNoteMesh = addBox(0.34, 0.04, 0.42, -2.6, 0.95, 121.2, mBurlap, "note", true);
    interactables.push({
      id: "note_clara_map",
      kind: "note",
      label: "Clara's Windshield Note",
      prompt: "Read Note",
      mesh: carNoteMesh.mesh,
      range: 3.5,
      onInteract: function () {
        engine.addInventoryItem({
          id: "note_clara_map",
          name: "Clara's Arrival Note",
          qty: 1,
          desc: "Mentions the North Gate chain combination '4-1-7' scratched behind the orchard map board.",
          meta: "Clue — North Orchard Gate"
        });
        showNote("CLARA'S NOTE", "FOUND ON THE STATION WAGON", [
          "If the battery dies, don't wait inside the wagon. Keep your brass lantern dimmed near the rows.",
          "The caretaker changed the North Gate brass lock to 4 - 1 - 7 before the storm rolled in.",
          "I took the spare keys toward the Ranger Cabin west of the dry well. Meet me before midnight."
        ]);
      }
    });

    // Trailhead Wooden Map Board
    addBox(0.18, 2.4, 0.18, 4.1, 1.2, 122.5, mBark, "post");
    addBox(0.18, 2.4, 0.18, 6.3, 1.2, 122.5, mBark, "post");
    var boardMesh = addBox(2.4, 1.4, 0.16, 5.2, 1.85, 122.5, mWood, "map_board");
    interactables.push({
      id: "map_board",
      kind: "inspect",
      label: "Pale Orchard Survey Board",
      prompt: "Inspect Map Board",
      mesh: boardMesh.mesh,
      range: 3.6,
      onInteract: function () {
        showNote("PALE ORCHARD SURVEY MAP", "TRAILHEAD DIRECTORY", [
          "NORTH — Overgrown Apple Rows & Dry Well Crossroads.",
          "WEST across the creek bridge — Decaying Ranger Cabin (2 Floors).",
          "EAST down the mud lane — Collapsed Glass Greenhouse.",
          "NORTHEAST — Stone Mausoleum & Old Cemetery.",
          "NORTHWEST past the briar arch — Subterranean Root Cellar (requires two Silver Sun Medallion halves).",
          "Scratched into the lower corner in pale chalk:  4  ·  1  ·  7"
        ]);
      }
    });

    // Chained North Orchard Gate & Solid Boundary Fence at z = 102
    addBox(162, 3.6, 0.65, -84, 1.8, 102, mIron, "north_fence");
    addBox(162, 3.6, 0.65, 84, 1.8, 102, mIron, "north_fence");
    addBox(0.8, 4.2, 0.8, -3.2, 2.1, 102, mStone, "gate_pillar");
    addBox(0.8, 4.2, 0.8, 3.2, 2.1, 102, mStone, "gate_pillar");

    var northGateDoorL = addBox(2.9, 3.1, 0.25, -1.5, 1.55, 102, mIron, "north_gate", true);
    var northGateDoorR = addBox(2.9, 3.1, 0.25, 1.5, 1.55, 102, mIron, "north_gate", true);
    var northGateCol = addAabbCollider(0, 1.6, 102, 6.2, 3.4, 0.6, "north_gate_lock");
    var northPadlock = addBox(0.28, 0.36, 0.22, 0, 1.45, 102.35, mBrass, "padlock", true);

    function openNorthGate() {
      northGateCol.active = false;
      northGateDoorL.mesh.position.set(-2.9, 1.55, 100.7);
      northGateDoorL.mesh.rotation.y = Math.PI * 0.44;
      northGateDoorR.mesh.position.set(2.9, 1.55, 100.7);
      northGateDoorR.mesh.rotation.y = -Math.PI * 0.44;
      northPadlock.mesh.visible = false;
      namedObjects.northGateOpen = true;
      engine.setFlag("gate_north_open", true);
      if (window.PaleOrchardAudio) window.PaleOrchardAudio.playHingeCreak(1.6);
      if (window.PaleOrchardUI) {
        window.PaleOrchardUI.recordDiscovery("gate", "north_orchard_gate");
        window.PaleOrchardUI.recordDiscovery("puzzle", "north_gate_padlock");
        window.PaleOrchardUI.showToast("North Orchard Gate unlocked.");
      }
    }

    interactables.push({
      id: "north_gate_padlock",
      kind: "puzzle",
      label: "Chained North Orchard Gate",
      prompt: "Unlock Padlock",
      mesh: northPadlock.mesh,
      range: 3.8,
      isAvailable: function () { return northGateCol.active; },
      onInteract: function () {
        openDialLock("NORTH GATE PADLOCK", "THREE-DIGIT COMBINATION", ["4", "1", "7"], {
          hint: "Three brass rollers gleam under the wagon headlights. Check Clara's note or the map board."
        }, openNorthGate);
      }
    });

    /* ======================================================================
       LANDMARK 2: OVERGROWN APPLE ORCHARD, DRY WELL & 8 EFFIGIES
       ====================================================================== */
    sectorDefs.push({ id: "outer_grove", label: "Overgrown Apple Orchard", chapter: "Act I — The Pale Rows", x: 0, z: 54, r: 44 });

    // Central Dry Well at (0, 48)
    var wellRim = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.72, 1.05, 8), mStone);
    wellRim.position.set(0, 0.52, 48);
    scene.add(wellRim);
    addCylCollider(0, 48, 1.78, 0, 2.2, "dry_well");
    addBox(0.18, 2.6, 0.18, -1.4, 2.1, 48, mBark, "well_post", true);
    addBox(0.18, 2.6, 0.18, 1.4, 2.1, 48, mBark, "well_post", true);
    addBox(3.4, 0.25, 1.9, 0, 3.3, 48, mWood, "well_roof", true);
    addOilFlask("oil_well", 1.95, 0, 48.2);

    // Twisted dead orchard tree rows (clear corridors along x=0, z=48, cabin & greenhouse paths)
    var orchardRng = createRng(199822);
    for (var rx = -62; rx <= 62; rx += 14) {
      for (var rz = 12; rz <= 92; rz += 13) {
        if (Math.abs(rx) < 8) continue;          // Keep main N-S trail open
        if (Math.abs(rz - 48) < 9) continue;     // Keep E-W crossroads open
        var tx2 = rx + (orchardRng() - 0.5) * 4.2;
        var tz2 = rz + (orchardRng() - 0.5) * 4.2;
        if (Math.hypot(tx2, tz2 - 48) < 8.5) continue;
        var ty2 = getTerrainY(tx2, tz2);
        var tree = buildDeadTreeMesh(THREE, { scale: 0.9 + orchardRng() * 0.45, seed: Math.abs(rx * 13 + rz * 7) });
        tree.position.set(tx2, ty2, tz2);
        scene.add(tree);
        addCylCollider(tx2, tz2, 0.55, ty2 - 0.5, ty2 + 5.0, "orchard_tree");
      }
    }

    // Perimeter deep pine forest filler across outer valley (avoiding all 6 landmark pads)
    var forestRng = createRng(774422);
    for (var f = 0; f < 165; f++) {
      var fx = (forestRng() - 0.5) * 310;
      var fz = (forestRng() - 0.5) * 310;
      if (Math.abs(fx) > 158 || Math.abs(fz) > 158) continue;
      if (Math.abs(fz - 102) < 6) continue;
      // Avoid landmark clearings and connecting trail bands
      if (Math.abs(fx) < 9 && fz > 4 && fz < 145) continue;
      if (Math.abs(fz - 44) < 9 && fx > -86 && fx < 86) continue;
      var blocked = false;
      for (var pi = 0; pi < FLAT_PADS.length; pi++) {
        if (Math.hypot(fx - FLAT_PADS[pi].x, fz - FLAT_PADS[pi].z) < FLAT_PADS[pi].r + 5) {
          blocked = true; break;
        }
      }
      if (blocked || (fx > -66 && fx < -20 && fz < -68 && fz > -150)) continue;
      var fy = getTerrainY(fx, fz);
      var fTree = buildDeadTreeMesh(THREE, { scale: 1.05 + forestRng() * 0.75, seed: f + 200 });
      fTree.position.set(fx, fy, fz);
      scene.add(fTree);
      addCylCollider(fx, fz, 0.62, fy - 0.5, fy + 6.0, "pine_tree");
    }

    // Wind-swaying tall grass maze clusters (stealth zones)
    var bladeGeo = new THREE.ConeGeometry(0.18, 1.48, 3);
    bladeGeo.translate(0, 0.72, 0);
    var gMatDark = new THREE.MeshStandardMaterial({ color: 0x1b2017, roughness: 0.94, flatShading: true });
    var gMatPale = new THREE.MeshStandardMaterial({ color: 0x2d3222, roughness: 0.94, flatShading: true });

    var grassCenters = [
      [-14, 82], [15, 78], [-26, 66], [24, 64], [-18, 34], [20, 32],
      [-32, 22], [32, 20], [-14, 14], [14, 14], [-34, -18], [26, -24]
    ];
    grassCenters.forEach(function (gc, idx) {
      grassZones.push({ x: gc[0], z: gc[1], r: 7.5 });
      for (var b = 0; b < 14; b++) {
        var ang = (b / 14) * Math.PI * 2 + orchardRng() * 0.5;
        var rad = 1.2 + orchardRng() * 5.8;
        var bx = gc[0] + Math.cos(ang) * rad;
        var bz = gc[1] + Math.sin(ang) * rad;
        var by = getTerrainY(bx, bz);
        var tuft = new THREE.Mesh(bladeGeo, b % 2 === 0 ? gMatDark : gMatPale);
        tuft.position.set(bx, by - 0.04, bz);
        tuft.scale.set(1.6 + orchardRng(), 0.8 + orchardRng() * 0.55, 1.6);
        tuft.rotation.y = orchardRng() * Math.PI;
        tuft.userData.phase = orchardRng() * Math.PI * 2 + idx;
        scene.add(tuft);
        swayGrassMeshes.push(tuft);
      }
    });

    // 8 Towering Antlered Wicker Effigies standing silently in the mist
    var effigyCoords = [
      [-11, 86, 0.35],
      [ 16, 70, -0.5],
      [-28, 56, 0.9],
      [ 34, 48, -1.1],
      [-19, 26, 0.25],
      [ 24, 18, -0.4],
      [-26, -28, 0.7],
      [ 38, -42, -0.65]
    ];
    effigyCoords.forEach(function (ec, idx) {
      var ey = getTerrainY(ec[0], ec[1]);
      var ef = buildEffigyMesh(THREE, { scale: 1.22 + (idx % 3) * 0.14, seed: 500 + idx * 17, castShadow: true });
      ef.position.set(ec[0], ey, ec[1]);
      ef.rotation.y = ec[2];
      scene.add(ef);
      effigies.push(ef);
      addCylCollider(ec[0], ec[1], 0.52, ey - 0.4, ey + 5.6, "effigy_" + idx);
    });

    // Creek Bridge at x = -44, z ∈ [36, 44]
    addFloor(-50, -38, 36.5, 43.5, 0.22, "wood", 2);
    addBox(12.2, 0.26, 7.0, -44, 0.09, 40, mPlank, "bridge_deck", true);
    addBox(12.2, 0.95, 0.28, -44, 0.72, 36.6, mWood, "bridge_rail");
    addBox(12.2, 0.95, 0.28, -44, 0.72, 43.4, mWood, "bridge_rail");

    /* ======================================================================
       LANDMARK 3: DECAYING RANGER CABIN (2 FLOORS + PORCH) AT (-82, 22)
       ====================================================================== */
    sectorDefs.push({ id: "caretaker_shed", label: "Decaying Ranger Cabin", chapter: "Act I — The Watchman's Post", x: -82, z: 22, r: 18 });

    // Solid Foundation & Floor 1 (y = 0.42) + Porch Steps (z ∈ [34, 36.5])
    addFloor(-92.2, -71.8, 13.8, 34.2, 0.42, "wood", 2);
    addFloor(-84.5, -79.5, 34.0, 36.8, 0.0, "wood", 3, function (x, z) {
      return clamp(((36.8 - z) / 2.8) * 0.42, 0, 0.42);
    });
    addBox(20.4, 0.46, 20.4, -82, 0.19, 24.0, mPlank, "cabin_foundation", true);
    addBox(5.2, 0.2, 3.0, -82, 0.18, 35.3, mPlank, "cabin_steps", true).mesh.rotation.x = 0.14;

    // Exterior Floor 1 + Floor 2 Walls (ceiling at y = 6.9)
    // West Wall (solid)
    addBox(0.5, 6.6, 16.4, -92, 3.72, 22, mWood, "cabin_wall");
    // North Wall (solid)
    addBox(20.4, 6.6, 0.5, -82, 3.72, 14, mWood, "cabin_wall");
    // East Wall with Boarded Window opening at z ∈ [20.5, 23.5], y ∈ [0.42, 3.1]
    addBox(0.5, 6.6, 6.7, -72, 3.72, 17.15, mWood, "cabin_wall");
    addBox(0.5, 6.6, 6.7, -72, 3.72, 26.85, mWood, "cabin_wall");
    addBox(0.5, 3.8, 3.4, -72, 5.1, 22.0, mWood, "cabin_wall");

    var winBoardMesh = addBox(0.28, 2.3, 3.0, -71.95, 1.55, 22.0, mPlank, "window_boards", true);
    var winBoardCol = addAabbCollider(-72, 1.6, 22.0, 0.65, 2.6, 3.1, "cabin_window_block");

    interactables.push({
      id: "cabin_boarded_window",
      kind: "skillcheck",
      label: "Boarded Side Window",
      prompt: "Pry Boards (Skill Check)",
      mesh: winBoardMesh.mesh,
      range: 3.6,
      isAvailable: function () { return winBoardCol.active; },
      onInteract: function () {
        engine.startSkillCheck({
          label: "PRYING RUSTED NAILS",
          targetSize: 62,
          speed: 195,
          onSuccess: function () {
            winBoardCol.active = false;
            winBoardMesh.mesh.visible = false;
            engine.setFlag("cabin_window_open", true);
            if (window.PaleOrchardAudio) window.PaleOrchardAudio.playHingeCreak(0.9);
            if (window.PaleOrchardUI) {
              window.PaleOrchardUI.recordDiscovery("gate", "cabin_side_window");
              window.PaleOrchardUI.showToast("Window boards pried clear — climb inside.");
            }
          }
        });
      }
    });

    // South Front Wall with Locked Front Door at x ∈ [-83.3, -80.7]
    addBox(8.7, 6.6, 0.5, -87.65, 3.72, 30, mWood, "cabin_wall");
    addBox(8.7, 6.6, 0.5, -76.35, 3.72, 30, mWood, "cabin_wall");
    addBox(2.9, 3.6, 0.5, -82.0, 5.2, 30, mWood, "cabin_wall");

    var cabinDoorMesh = addBox(2.55, 2.85, 0.24, -82.0, 1.85, 30, mPlank, "cabin_door", true);
    var cabinDoorCol = addAabbCollider(-82.0, 1.85, 30, 2.65, 3.0, 0.55, "cabin_door_lock");

    // Porch Roof & Columns
    addBox(0.28, 3.2, 0.28, -91.5, 2.02, 33.8, mBark, "porch_post");
    addBox(0.28, 3.2, 0.28, -72.5, 2.02, 33.8, mBark, "porch_post");
    addBox(20.6, 0.3, 4.8, -82, 3.65, 32.1, mWood, "porch_roof", true);

    // Porch Key tucked on east porch crate
    addBox(1.1, 0.72, 1.1, -74.0, 0.78, 32.2, mPlank, "porch_crate");
    var porchKeyMesh = addBox(0.26, 0.08, 0.42, -74.0, 1.18, 32.2, mBrass, "porch_key", true);
    interactables.push({
      id: "porch_brass_key",
      kind: "pickup",
      label: "Porch Brass Key",
      prompt: "Take Porch Key",
      mesh: porchKeyMesh.mesh,
      range: 3.4,
      completed: false,
      onInteract: function (self) {
        self.completed = true;
        self.mesh.visible = false;
        engine.addInventoryItem({
          id: "porch_brass_key",
          name: "Porch Brass Key",
          qty: 1,
          desc: "A worn key marked 'RANGER POST — FRONT DOOR'.",
          meta: "Key Item — Ranger Cabin"
        });
        if (window.PaleOrchardUI) window.PaleOrchardUI.showToast("Collected Porch Brass Key.");
      }
    });

    interactables.push({
      id: "cabin_front_door",
      kind: "door",
      label: "Ranger Cabin Front Door",
      prompt: "Unlock Front Door",
      mesh: cabinDoorMesh.mesh,
      range: 3.6,
      isAvailable: function () { return cabinDoorCol.active; },
      onInteract: function () {
        if (engine.hasItem("porch_brass_key")) {
          cabinDoorCol.active = false;
          cabinDoorMesh.mesh.position.set(-83.2, 1.85, 28.8);
          cabinDoorMesh.mesh.rotation.y = Math.PI * 0.46;
          engine.setFlag("cabin_door_open", true);
          if (window.PaleOrchardAudio) {
            window.PaleOrchardAudio.playPadlockClick(true);
            window.PaleOrchardAudio.playHingeCreak(1.2);
          }
          if (window.PaleOrchardUI) {
            window.PaleOrchardUI.recordDiscovery("gate", "cabin_front_door");
            window.PaleOrchardUI.showToast("Ranger Cabin door unlocked.");
          }
        } else {
          if (window.PaleOrchardAudio) window.PaleOrchardAudio.playPadlockClick(false);
          if (window.PaleOrchardUI) window.PaleOrchardUI.showToast("Locked. Search the porch crate or pry the boarded east window.");
        }
      }
    });

    // Floor 1 Interior: Fireplace, Radio Desk, Fuse Box, Stairs
    addBox(1.8, 3.2, 3.8, -90.9, 2.02, 22, mStone, "cabin_fireplace");
    var emberLight = new THREE.PointLight(0xff7d3c, 1.4, 11, 1.8);
    emberLight.position.set(-89.4, 1.05, 22);
    scene.add(emberLight);
    flickeringLights.push({ lights: [emberLight], base: 1.4, freq: 9 });

    var radioDesk = addBox(3.4, 0.92, 1.4, -84.0, 0.88, 16.2, mWood, "radio_desk");
    var deskNote = addBox(0.32, 0.04, 0.42, -83.4, 1.38, 16.2, mBurlap, "note", true);
    interactables.push({
      id: "note_ranger_log",
      kind: "note",
      label: "Ranger's Safe Memo",
      prompt: "Read Safe Memo",
      mesh: deskNote.mesh,
      range: 3.4,
      onInteract: function () {
        engine.addInventoryItem({
          id: "note_ranger_log",
          name: "Ranger's Safe Memo",
          qty: 1,
          desc: "Notes the upstairs wall safe code: '2-9-5' and mentions the Greenhouse Gate Key inside.",
          meta: "Clue — Upstairs Wall Safe"
        });
        showNote("RANGER'S LOG — NOV 14", "RADIO DESK", [
          "Locked the Greenhouse Key inside the upstairs wall safe before the storm snapped the line.",
          "Combination:  2  -  9  -  5.",
          "Keep extra oil by the well. The effigies stand still in lightning, never when you turn back."
        ]);
      }
    });

    // Fuse Box & Draggable Crate near stairs
    addBox(1.0, 1.4, 0.35, -75.0, 1.8, 14.4, mIron, "fuse_box");
    addOilFlask("oil_cabin_f1", -73.8, 0.42, 16.2);

    // Interior Staircase ascending along West interior (x ∈ [-91.4, -87.8], z from 27 down to 19)
    addFloor(-91.6, -87.6, 19.0, 27.2, 0.42, "wood", 4, function (x, z) {
      return 0.42 + clamp((27.0 - z) / 8.0, 0, 1) * 3.20;
    });
    var stairVisual = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.25, 8.6), mPlank);
    stairVisual.position.set(-89.6, 1.92, 23.0);
    stairVisual.rotation.x = 0.38;
    scene.add(stairVisual);

    // Floor 2 Deck (y = 3.62) split neatly around the stairwell cutout
    addFloor(-87.7, -72.1, 14.1, 29.9, 3.62, "wood", 3);
    addFloor(-91.9, -87.6, 14.1, 19.3, 3.62, "wood", 3);
    addFloor(-91.9, -87.6, 26.8, 29.9, 3.62, "wood", 3);
    addBox(15.6, 0.24, 15.8, -79.9, 3.5, 22.0, mPlank, "f2_deck_main", true);
    addBox(4.3, 0.24, 5.2, -89.8, 3.5, 16.6, mPlank, "f2_deck_north", true);
    addBox(4.3, 0.24, 3.2, -89.8, 3.5, 28.4, mPlank, "f2_deck_south", true);
    // Stairwell protective railing
    addBox(0.24, 1.05, 7.6, -87.6, 4.18, 23.2, mWood, "stair_rail");

    // Ceiling & Pitched Roof above Floor 2
    addCeiling(-92, -72, 14, 30, 6.8, 2.5);
    var roofGeo = new THREE.ConeGeometry(16.2, 4.2, 4);
    roofGeo.rotateY(Math.PI * 0.25);
    var roofMesh = new THREE.Mesh(roofGeo, mPlank);
    roofMesh.position.set(-82, 9.0, 22);
    roofMesh.scale.set(1.1, 0.85, 0.92);
    scene.add(roofMesh);

    // Floor 2: Clara's Journal + Brass Wall Safe holding Greenhouse Gate Key
    var claraJournal = addBox(0.32, 0.06, 0.42, -77.5, 4.55, 26.2, mBurlap, "note", true);
    addBox(2.2, 0.85, 1.2, -77.5, 4.05, 26.2, mWood, "f2_table");
    interactables.push({
      id: "note_clara_journal",
      kind: "note",
      label: "Clara's Field Journal",
      prompt: "Read Journal",
      mesh: claraJournal.mesh,
      range: 3.4,
      onInteract: function () {
        engine.addInventoryItem({
          id: "note_clara_journal",
          name: "Clara's Field Journal",
          qty: 1,
          desc: "Records that the two halves of the Silver Sun Medallion are kept in the Greenhouse and Mausoleum.",
          meta: "Lore — Main Objective"
        });
        showNote("CLARA'S FIELD JOURNAL", "CABIN UPPER LOFT", [
          "The Silver Sun Medallion was split in two decades ago to keep the Root Cellar sealed.",
          "One half sits beneath the pump grate inside the Collapsed Greenhouse to the east.",
          "The other sleeps behind the Four-Dial Stone Altar inside the Mausoleum to the northeast.",
          "Once both halves join at the Ritual Clearing pedestal, I'll finally know what my voice kept hearing beneath the orchard."
        ]);
      }
    });

    var wallSafeMesh = addBox(1.1, 1.25, 0.55, -78.0, 5.05, 14.55, mBrass, "wall_safe");
    interactables.push({
      id: "cabin_wall_safe",
      kind: "puzzle",
      label: "Brass Wall Safe",
      prompt: "Open Safe (Code)",
      mesh: wallSafeMesh.mesh,
      range: 3.4,
      isAvailable: function () { return !engine.hasFlag("safe_opened"); },
      onInteract: function () {
        openDialLock("RANGER WALL SAFE", "3-DIGIT SAFE DIAL", ["2", "9", "5"], {
          hint: "Three heavy brass dials. Look on the radio desk downstairs for the ranger's memo."
        }, function () {
          engine.setFlag("safe_opened", true);
          engine.addInventoryItem({
            id: "greenhouse_key",
            name: "Greenhouse Gate Key",
            qty: 1,
            desc: "An iron ring key stamped 'BOTANY GLASS — EAST'.",
            meta: "Key Item — Greenhouse"
          });
          engine.refillLantern(35);
          if (window.PaleOrchardUI) {
            window.PaleOrchardUI.recordDiscovery("puzzle", "cabin_wall_safe");
            window.PaleOrchardUI.showToast("Found Greenhouse Gate Key (+35% lantern oil)!");
          }
        });
      }
    });

    /* ======================================================================
       LANDMARK 4: COLLAPSED GLASS GREENHOUSE AT (82, 18)
       ====================================================================== */
    sectorDefs.push({ id: "press_barn", label: "Collapsed Glass Greenhouse", chapter: "Act II — Broken Glass", x: 82, z: 18, r: 20 });

    addFloor(70, 94, 8, 28, 0.08, "gravel", 2);
    addBox(24, 0.16, 20, 82, 0.0, 18, mStoneTile, "gh_floor", true);

    // Greenhouse Brick/Glass Perimeter with West Door Opening (z ∈ [15.5, 20.5])
    addBox(24.4, 3.6, 0.4, 82, 1.8, 8, mGlass, "gh_wall");
    addBox(24.4, 3.6, 0.4, 82, 1.8, 28, mGlass, "gh_wall");
    addBox(0.4, 3.6, 20.4, 94, 1.8, 18, mGlass, "gh_wall");
    addBox(0.4, 3.6, 7.6, 70, 1.8, 11.7, mGlass, "gh_wall");
    addBox(0.4, 3.6, 7.6, 70, 1.8, 24.3, mGlass, "gh_wall");
    addBox(24.6, 0.28, 20.6, 82, 3.7, 18, mGlass, "gh_roof", true);

    // Locked Greenhouse Iron Door
    var ghDoorMesh = addBox(0.26, 3.1, 5.0, 70, 1.55, 18, mIron, "gh_door", true);
    var ghDoorCol = addAabbCollider(70, 1.6, 18, 0.65, 3.3, 5.2, "gh_door_lock");

    interactables.push({
      id: "greenhouse_door",
      kind: "door",
      label: "Greenhouse Iron Gate",
      prompt: "Unlock Greenhouse",
      mesh: ghDoorMesh.mesh,
      range: 3.8,
      isAvailable: function () { return ghDoorCol.active; },
      onInteract: function () {
        if (engine.hasItem("greenhouse_key")) {
          ghDoorCol.active = false;
          ghDoorMesh.mesh.position.set(68.4, 1.55, 15.8);
          ghDoorMesh.mesh.rotation.y = Math.PI * 0.45;
          engine.setFlag("gh_door_open", true);
          if (window.PaleOrchardAudio) window.PaleOrchardAudio.playHingeCreak(1.3);
          if (window.PaleOrchardUI) {
            window.PaleOrchardUI.recordDiscovery("gate", "greenhouse_gate");
            window.PaleOrchardUI.showToast("Greenhouse unlocked.");
          }
        } else {
          if (window.PaleOrchardUI) window.PaleOrchardUI.showToast("Locked. Search the Ranger Cabin upstairs safe, or try prying.");
          engine.startSkillCheck({
            label: "FORCING RUSTED LATCH",
            targetSize: 42,
            speed: 235,
            onSuccess: function () {
              ghDoorCol.active = false;
              ghDoorMesh.mesh.position.set(68.4, 1.55, 15.8);
              ghDoorMesh.mesh.rotation.y = Math.PI * 0.45;
              engine.setFlag("gh_door_open", true);
              if (window.PaleOrchardUI) {
                window.PaleOrchardUI.recordDiscovery("gate", "greenhouse_gate");
                window.PaleOrchardUI.showToast("Forced the rusted Greenhouse latch!");
              }
            }
          });
        }
      }
    });

    // Overgrown wooden raised planters with wide walkable aisles
    addBox(6.8, 1.0, 2.2, 79, 0.58, 13.0, mWood, "planter");
    addBox(6.8, 1.0, 2.2, 79, 0.58, 23.0, mWood, "planter");
    addOilFlask("oil_greenhouse", 73.2, 0.08, 25.0);

    // Draggable Fuel Can inside greenhouse
    var fuelCan = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.72, 0.34),
      new THREE.MeshStandardMaterial({ color: 0x8b3528, roughness: 0.65, metalness: 0.3, flatShading: true })
    );
    fuelCan.position.set(74.0, 0.44, 12.2);
    scene.add(fuelCan);
    var fuelCol = addAabbCollider(74.0, 0.44, 12.2, 0.58, 0.72, 0.38, "fuel_can");

    var fuelObj = {
      id: "gh_fuel_can",
      kind: "draggable",
      label: "Heavy Fuel Can",
      prompt: "Hold to Drag Fuel Can to Pump",
      dragMaterial: "fuel",
      mesh: fuelCan,
      collider: fuelCol,
      halfW: 0.3,
      halfD: 0.2,
      baseOffsetY: 0.36,
      range: 3.4,
      bounds: { minX: 71.0, maxX: 92.8, minZ: 9.0, maxZ: 27.0 },
      completed: false,
      onMove: function (self) {
        if (Math.hypot(self.mesh.position.x - 88.5, self.mesh.position.z - 12.2) < 2.8) {
          self.completed = true;
          engine.releaseDrag();
          engine.setFlag("gh_pump_fueled", true);
          if (window.PaleOrchardAudio) {
            window.PaleOrchardAudio.playFuelSlosh(1.0);
            window.PaleOrchardAudio.playSkillCheckSuccess();
          }
          if (window.PaleOrchardUI) {
            window.PaleOrchardUI.recordDiscovery("puzzle", "greenhouse_pump");
            window.PaleOrchardUI.showToast("Generator fueled! The grate slid open — claim the Medallion Half.");
          }
          if (namedObjects.medallionLeftMesh) namedObjects.medallionLeftMesh.visible = true;
        }
      }
    };
    draggables.push(fuelObj);

    // Rusted Water Pump Generator & Left Silver Sun Medallion Half
    addBox(1.8, 1.55, 1.8, 89.2, 0.85, 12.0, mIron, "water_pump");
    var medLeft = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.1, 6, 1, false, 0, Math.PI), mBrass);
    medLeft.position.set(88.2, 0.95, 15.2);
    medLeft.rotation.x = Math.PI * 0.5;
    medLeft.visible = false;
    scene.add(medLeft);
    namedObjects.medallionLeftMesh = medLeft;

    interactables.push({
      id: "medallion_left",
      kind: "pickup",
      label: "Silver Sun Medallion (Left)",
      prompt: "Take Left Medallion Half",
      mesh: medLeft,
      range: 3.6,
      isAvailable: function () { return engine.hasFlag("gh_pump_fueled") && !engine.hasItem("medallion_left"); },
      onInteract: function (self) {
        self.mesh.visible = false;
        self.completed = true;
        engine.addInventoryItem({
          id: "medallion_left",
          name: "Sun Medallion (Left Half)",
          qty: 1,
          desc: "One half of a heavy tarnished sun seal bearing carved apple blossoms.",
          meta: "Relic — Root Cellar Pedestal"
        });
        if (window.PaleOrchardUI) window.PaleOrchardUI.showToast("Obtained Left Half of the Silver Sun Medallion!");
      }
    });

    /* ======================================================================
       LANDMARK 5: STONE MAUSOLEUM & OLD CEMETERY AT (66, -80)
       ====================================================================== */
    sectorDefs.push({ id: "well_court", label: "Stone Mausoleum & Cemetery", chapter: "Act II — Quiet Crypts", x: 66, z: -78, r: 28 });

    // Crooked iron cemetery perimeter fences (South gate opening at x ∈ [63, 69])
    addBox(21, 2.8, 0.4, 52.5, 1.4, -54, mIron, "cem_fence");
    addBox(23, 2.8, 0.4, 80.5, 1.4, -54, mIron, "cem_fence");
    addBox(0.4, 2.8, 52, 42, 1.4, -80, mIron, "cem_fence");
    addBox(0.4, 2.8, 52, 92, 1.4, -80, mIron, "cem_fence");
    addBox(50, 2.8, 0.4, 67, 1.4, -106, mIron, "cem_fence");

    // Scattered mossy gravestones
    var gRng = createRng(5521);
    for (var gs = 0; gs < 14; gs++) {
      var gx = 46 + (gs % 4) * 11 + (gRng() - 0.5) * 2.5;
      var gz = -58 - Math.floor(gs / 4) * 7.5;
      if (gx > 52 && gx < 80 && gz < -72) continue;
      if (Math.abs(gx - 66) < 4.5) continue;
      var st = addBox(1.1, 1.45, 0.32, gx, 0.72, gz, mStone, "headstone");
      st.mesh.rotation.z = (gRng() - 0.5) * 0.18;
    }

    // Cemetery Ledger Note containing Astronomical Dial Sequence
    var ledgerNote = addBox(0.36, 0.08, 0.48, 57.5, 0.92, -66.5, mBurlap, "note", true);
    addBox(1.6, 0.85, 1.6, 57.5, 0.42, -66.5, mStone, "crypt_plinth");
    interactables.push({
      id: "note_cemetery_ledger",
      kind: "note",
      label: "Mausoleum Ledger",
      prompt: "Read Ledger",
      mesh: ledgerNote.mesh,
      range: 3.6,
      onInteract: function () {
        engine.addInventoryItem({
          id: "note_cemetery_ledger",
          name: "Mausoleum Altar Inscription",
          qty: 1,
          desc: "Reads: 'First the SEED, then the MOON, then the ANTLER, and at last the SUN.'",
          meta: "Clue — Astronomical Stone Altar"
        });
        showNote("MAUSOLEUM LEDGER", "CARVED STONE TABLET", [
          "To open the altar resting inside the crypt, turn the four astronomical rings in the order of the orchard year:",
          "1. SEED   →   2. MOON   →   3. ANTLER   →   4. SUN."
        ]);
      }
    });

    // Stone Mausoleum Building (x ∈ [54, 78], z ∈ [-96, -76])
    addFloor(54, 78, -96, -76, 0.35, "stone", 2);
    addBox(24, 0.35, 20, 66, 0.17, -86, mStoneTile, "maus_floor", true);
    addBox(24.4, 6.2, 0.8, 66, 3.3, -96, mStone, "maus_wall");
    addBox(0.8, 6.2, 20.4, 54, 3.3, -86, mStone, "maus_wall");
    addBox(0.8, 6.2, 20.4, 78, 3.3, -86, mStone, "maus_wall");
    addBox(9.2, 6.2, 0.8, 58.6, 3.3, -76, mStone, "maus_wall");
    addBox(9.2, 6.2, 0.8, 73.4, 3.3, -76, mStone, "maus_wall");
    addBox(6.0, 2.2, 0.8, 66, 5.3, -76, mStone, "maus_lintel");
    addBox(25.2, 0.6, 21.2, 66, 6.6, -86, mStone, "maus_roof", true);

    // 4 Interior Mausoleum Pillars
    [[59, -81], [73, -81], [59, -91], [73, -91]].forEach(function (pp) {
      var pMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.64, 5.9, 8), mStone);
      pMesh.position.set(pp[0], 3.3, pp[1]);
      scene.add(pMesh);
      addCylCollider(pp[0], pp[1], 0.68, 0.2, 6.2, "maus_pillar");
    });

    // Four-Dial Astronomical Stone Altar + Right Silver Sun Medallion Half
    var altarMesh = addBox(2.8, 1.35, 1.8, 66, 1.02, -90, mStone, "stone_altar");
    var medRight = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.1, 6, 1, false, Math.PI, Math.PI), mBrass);
    medRight.position.set(66, 1.95, -90);
    medRight.rotation.x = Math.PI * 0.5;
    medRight.visible = false;
    scene.add(medRight);
    namedObjects.medallionRightMesh = medRight;

    interactables.push({
      id: "mausoleum_altar",
      kind: "puzzle",
      label: "Four-Dial Astronomical Altar",
      prompt: "Turn Altar Dials",
      mesh: altarMesh.mesh,
      range: 3.9,
      isAvailable: function () { return !engine.hasFlag("altar_solved"); },
      onInteract: function () {
        openDialLock("ASTRONOMICAL ALTAR", "FOUR CARVED RINGS", ["SEED", "MOON", "ANTLER", "SUN"], {
          symbols: ["SEED", "MOON", "ANTLER", "SUN"],
          hint: "Align the four rings in the order of the orchard year."
        }, function () {
          engine.setFlag("altar_solved", true);
          medRight.visible = true;
          if (window.PaleOrchardAudio) window.PaleOrchardAudio.playHingeCreak(1.5);
          if (window.PaleOrchardUI) {
            window.PaleOrchardUI.recordDiscovery("puzzle", "mausoleum_altar");
            window.PaleOrchardUI.showToast("Stone lid receded — claim the Right Medallion Half!");
          }
        });
      }
    });

    interactables.push({
      id: "medallion_right",
      kind: "pickup",
      label: "Silver Sun Medallion (Right)",
      prompt: "Take Right Medallion Half",
      mesh: medRight,
      range: 3.6,
      isAvailable: function () { return engine.hasFlag("altar_solved") && !engine.hasItem("medallion_right"); },
      onInteract: function (self) {
        self.mesh.visible = false;
        self.completed = true;
        engine.addInventoryItem({
          id: "medallion_right",
          name: "Sun Medallion (Right Half)",
          qty: 1,
          desc: "The matching half of the sun seal. Both pieces lock cleanly together.",
          meta: "Relic — Root Cellar Pedestal"
        });
        if (window.PaleOrchardUI) window.PaleOrchardUI.showToast("Obtained Right Half of the Silver Sun Medallion!");
      }
    });

    /* ======================================================================
       LANDMARK 6: SUBTERRANEAN ROOT CELLAR & RITUAL CLEARING (-42, -88..-142)
       ====================================================================== */
    sectorDefs.push({ id: "effigy_clear", label: "Ritual Clearing", chapter: "Act III — Beneath the Roots", x: -42, z: -78, r: 18 });
    sectorDefs.push({ id: "cellar_crypt", label: "Subterranean Root Cellar", chapter: "Finale — The Pale Vigil", x: -42, z: -124, r: 22 });

    // Standing monolith ring framing the Ritual Clearing
    for (var m = 0; m < 6; m++) {
      var ma = (m / 6) * Math.PI * 2;
      if (Math.abs(Math.sin(ma)) > 0.7 && Math.cos(ma) < 0) continue; // Keep south path & cellar mouth open
      var mx = -42 + Math.cos(ma) * 14;
      var mz = -78 + Math.sin(ma) * 11;
      if (mz < -88) continue;
      addBox(1.5, 4.4, 1.3, mx, 2.1, mz, mStone, "monolith");
    }

    // Medallion Pedestal directly in front of Heavy Stone Slab Doors
    var pedMesh = addBox(1.25, 1.55, 1.25, -42, 0.78, -86.5, mBrass, "medallion_pedestal");

    // Cellar Entry Mound Framing Walls & Twin Stone Slab Doors
    addBox(6.8, 5.2, 1.2, -49.0, 2.6, -92, mStone, "cellar_facade");
    addBox(6.8, 5.2, 1.2, -35.0, 2.6, -92, mStone, "cellar_facade");
    addBox(18.0, 2.2, 1.6, -42, 4.6, -92, mStone, "cellar_lintel");
    var slabL = addBox(3.45, 3.8, 0.9, -43.75, 1.9, -92, mStone, "slab_door_l", true);
    var slabR = addBox(3.45, 3.8, 0.9, -40.25, 1.9, -92, mStone, "slab_door_r", true);
    var cellarGateCol = addAabbCollider(-42, 2.0, -92, 7.2, 4.0, 1.2, "cellar_slab_gate");

    function openCellarDoors() {
      cellarGateCol.active = false;
      slabL.mesh.position.x = -47.2;
      slabR.mesh.position.x = -36.8;
      engine.setFlag("cellar_open", true);
      if (window.PaleOrchardAudio) {
        window.PaleOrchardAudio.triggerThunder(0.95, 0);
        window.PaleOrchardAudio.playHingeCreak(2.2);
      }
      if (window.PaleOrchardUI) {
        window.PaleOrchardUI.recordDiscovery("gate", "root_cellar_slabs");
        window.PaleOrchardUI.recordDiscovery("puzzle", "medallion_pedestal");
        window.PaleOrchardUI.showToast("The Silver Sun Medallion unlocked the Subterranean Root Cellar.");
      }
    }

    interactables.push({
      id: "medallion_pedestal",
      kind: "puzzle",
      label: "Silver Sun Medallion Pedestal",
      prompt: "Place Medallion Halves",
      mesh: pedMesh.mesh,
      range: 3.8,
      isAvailable: function () { return cellarGateCol.active; },
      onInteract: function () {
        if (engine.hasItem("medallion_left") && engine.hasItem("medallion_right")) {
          openCellarDoors();
        } else {
          var haveL = engine.hasItem("medallion_left") ? "Left ✓" : "Left ✗";
          var haveR = engine.hasItem("medallion_right") ? "Right ✓" : "Right ✗";
          if (window.PaleOrchardUI) {
            window.PaleOrchardUI.showToast("Requires both Silver Sun Medallion halves (" + haveL + ", " + haveR + ").");
          }
        }
      }
    });

    // Descent Timber Tunnel (z from -92 down to -108, y from 0 to -4.2)
    addFloor(-45.5, -38.5, -108.4, -91.8, 0.0, "stone", 5, function (x, z) {
      return -clamp((-92 - z) / 16.0, 0, 1) * 4.2;
    });
    var rampMesh = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.35, 16.8), mStoneTile);
    rampMesh.position.set(-42, -2.25, -100);
    rampMesh.rotation.x = 0.256;
    scene.add(rampMesh);

    // Side retaining walls of the tunnel
    addBox(0.8, 8.2, 16.8, -45.9, -0.5, -100, mStone, "tunnel_wall");
    addBox(0.8, 8.2, 16.8, -38.1, -0.5, -100, mStone, "tunnel_wall");
    // Timber ceiling beams down the ramp
    for (var tb = 0; tb < 5; tb++) {
      var bz = -94 - tb * 3.2;
      var by = -tb * 0.8 + 3.4;
      addBox(7.8, 0.42, 0.45, -42, by, bz, mWood, "tunnel_beam", true);
    }

    // Subterranean Root Chamber (x ∈ [-58, -26], z ∈ [-142, -108], floor y = -4.2)
    addFloor(-58, -26, -142, -108, -4.2, "stone", 5);
    addCeiling(-58, -26, -142, -108, 0.1, -5.0);
    addBox(32.8, 0.4, 34.8, -42, -4.4, -125, mStoneTile, "chamber_floor", true);
    addBox(32.8, 0.5, 34.8, -42, 0.35, -125, mStoneTile, "chamber_roof", true);
    addBox(0.8, 5.2, 34.8, -58.4, -1.9, -125, mStone, "chamber_wall");
    addBox(0.8, 5.2, 34.8, -25.6, -1.9, -125, mStone, "chamber_wall");
    addBox(32.8, 5.2, 0.8, -42, -1.9, -142.4, mStone, "chamber_wall");
    addBox(12.6, 5.2, 0.8, -52.1, -1.9, -108, mStone, "chamber_wall");
    addBox(12.6, 5.2, 0.8, -31.9, -1.9, -108, mStone, "chamber_wall");

    // 2 Warm Torch Lights framing underground Root Chamber
    var torchL = new THREE.PointLight(0xff9f45, 2.1, 20, 1.4);
    torchL.position.set(-49, -1.6, -118);
    var torchR = new THREE.PointLight(0xff9f45, 2.1, 20, 1.4);
    torchR.position.set(-35, -1.6, -118);
    scene.add(torchL, torchR);
    flickeringLights.push({ lights: [torchL, torchR], base: 2.1, freq: 11 });

    // Pale Root Shrine + Clara's Final Lantern & Audio Tape (Ending!)
    var shrine = addBox(2.8, 1.1, 2.8, -42, -3.65, -130, mStone, "end_shrine");
    var claraLantern = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.55, 6), mBrass);
    claraLantern.position.set(-42, -2.82, -130);
    scene.add(claraLantern);
    var finalGlow = new THREE.PointLight(0xd9e8ff, 1.6, 14, 1.6);
    finalGlow.position.set(-42, -2.0, -130);
    scene.add(finalGlow);

    interactables.push({
      id: "endgame_shrine",
      kind: "ending",
      label: "Clara's Lantern & Recording",
      prompt: "Play Clara's Final Recording",
      mesh: claraLantern,
      range: 4.0,
      onInteract: function () {
        if (window.PaleOrchardAudio) window.PaleOrchardAudio.playJumpScare(0.55);
        if (window.PaleOrchardUI) {
          var pct = window.PaleOrchardUI.recordDiscovery("ending", "the_pale_vigil");
          var save = window.PaleOrchardUI.getActiveSave();
          var wrap = document.createElement("div");
          wrap.style.cssText = "text-align:left;line-height:1.65;color:#e8e2d5;";
          [
            "\"If you're hearing this, you kept the lantern lit all the way under the orchard. I left before the winter storm collapsed the ridge—the effigies were never monsters. They were the old markers keeping the cellar air and roots mapped out.\"",
            "\"Follow the northern drainage tunnel past the ridge road to reach the highway station. Bring my brass lamp back home.\"",
            "Completion: " + pct + "%  ·  Time Played: " + (save ? window.PaleOrchardUI.formatPlaytime(save.playtimeSeconds) : "00:00:00")
          ].forEach(function (txt) {
            var p = document.createElement("p");
            p.textContent = txt;
            p.style.margin = "0 0 12px";
            wrap.appendChild(p);
          });
          var actions = document.createElement("div");
          actions.style.cssText = "display:flex;gap:10px;justify-content:flex-end;margin-top:12px;";
          var keepBtn = document.createElement("button");
          keepBtn.type = "button"; keepBtn.className = "btn-secondary"; keepBtn.textContent = "KEEP EXPLORING";
          keepBtn.addEventListener("click", function () { window.PaleOrchardUI.closePuzzleModal(); });
          var exitBtn = document.createElement("button");
          exitBtn.type = "button"; exitBtn.className = "btn-primary"; exitBtn.textContent = "RETURN TO TITLE";
          exitBtn.addEventListener("click", function () {
            window.PaleOrchardUI.closePuzzleModal();
            window.PaleOrchardUI.returnToTitle();
          });
          actions.append(keepBtn, exitBtn);
          wrap.appendChild(actions);

          window.PaleOrchardUI.openPuzzleModal({
            title: "ENDING — THE PALE VIGIL",
            subtitle: "TRUTH BENEATH THE ORCHARD",
            contentNode: wrap
          });
        }
      }
    });

    /* ======================================================================
       ELEVATION, CEILING, GRASS & SECTOR QUERIES
       ====================================================================== */
    function getFloorAt(x, z, playerY, stepUpMax) {
      var bestY = getTerrainY(x, z);
      var bestSurface = (Math.abs(x) < 3.2 && z > 8 && z < 140) || (Math.abs(z - 44) < 3.4 && x > -78 && x < 72)
        ? "mud"
        : "grass";
      var bestPriority = 0;

      for (var i = 0; i < floors.length; i++) {
        var fl = floors[i];
        if (x < fl.minX || x > fl.maxX || z < fl.minZ || z > fl.maxZ) continue;
        var yVal = fl.yAt ? fl.yAt(x, z) : fl.y;
        // Classic multi-story / tunnel safety rule: only snap onto floors near or below player's knees
        if (yVal <= playerY + (stepUpMax || 0.92)) {
          if (fl.priority >= bestPriority) {
            bestPriority = fl.priority;
            bestY = yVal;
            bestSurface = fl.surface;
          }
        }
      }
      return { y: bestY, surface: bestSurface };
    }

    function getCeilingAt(x, z, playerY) {
      for (var i = 0; i < ceilings.length; i++) {
        var c = ceilings[i];
        if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && playerY >= c.minBaseY && playerY < c.y) {
          return c.y;
        }
      }
      return null;
    }

    function isInTallGrass(x, z) {
      for (var i = 0; i < grassZones.length; i++) {
        var g = grassZones[i];
        if (Math.hypot(x - g.x, z - g.z) < g.r) return true;
      }
      return false;
    }

    var lastSectorId = "";
    function update(dt, simTime, player) {
      // Wind-sway orchard tall grass near player (fast culling > 48m)
      for (var i = 0; i < swayGrassMeshes.length; i++) {
        var gm = swayGrassMeshes[i];
        if (Math.abs(gm.position.x - player.x) + Math.abs(gm.position.z - player.z) > 48) continue;
        gm.rotation.z = Math.sin(simTime * 1.9 + gm.userData.phase) * 0.2;
      }

      // Subtle headlight / torch / ember flicker
      for (var l = 0; l < flickeringLights.length; l++) {
        var fl = flickeringLights[l];
        var wave = fl.base * (0.86 + Math.sin(simTime * fl.freq + l) * 0.1 + (Math.random() > 0.97 ? -0.35 : 0));
        for (var j = 0; j < fl.lights.length; j++) {
          if (fl.car) {
            fl.lights[j].intensity = player.z > 65 ? wave : 0;
          } else {
            fl.lights[j].intensity = wave;
          }
        }
      }

      // Auto-update sector banner & map exploration
      for (var s = 0; s < sectorDefs.length; s++) {
        var sec = sectorDefs[s];
        if (Math.hypot(player.x - sec.x, player.z - sec.z) < sec.r) {
          if (sec.id !== lastSectorId) {
            lastSectorId = sec.id;
            engine.unlockSector(sec.id, sec.label, sec.chapter);
          }
          break;
        }
      }
    }

    function applySaveFlags(saveData) {
      var flags = (saveData && saveData.flags) || {};
      if (flags.gate_north_open) openNorthGate();
      if (flags.cabin_window_open) {
        winBoardCol.active = false;
        winBoardMesh.mesh.visible = false;
      }
      if (flags.cabin_door_open) {
        cabinDoorCol.active = false;
        cabinDoorMesh.mesh.position.set(-83.2, 1.85, 28.8);
        cabinDoorMesh.mesh.rotation.y = Math.PI * 0.46;
      }
      if (flags.gh_door_open) {
        ghDoorCol.active = false;
        ghDoorMesh.mesh.position.set(68.4, 1.55, 15.8);
        ghDoorMesh.mesh.rotation.y = Math.PI * 0.45;
      }
      if (flags.gh_pump_fueled) {
        fuelObj.completed = true;
        fuelCan.position.set(88.3, 0.44, 12.2);
        medLeft.visible = !engine.hasItem("medallion_left");
      }
      if (flags.altar_solved) {
        medRight.visible = !engine.hasItem("medallion_right");
      }
      if (flags.cellar_open) openCellarDoors();
    }

    function resetState() {
      northGateCol.active = true;
      northGateDoorL.mesh.position.set(-1.5, 1.55, 102);
      northGateDoorL.mesh.rotation.y = 0;
      northGateDoorR.mesh.position.set(1.5, 1.55, 102);
      northGateDoorR.mesh.rotation.y = 0;
      northPadlock.mesh.visible = true;

      winBoardCol.active = true;
      winBoardMesh.mesh.visible = true;
      cabinDoorCol.active = true;
      cabinDoorMesh.mesh.position.set(-82.0, 1.85, 30);
      cabinDoorMesh.mesh.rotation.y = 0;

      ghDoorCol.active = true;
      ghDoorMesh.mesh.position.set(70, 1.55, 18);
      ghDoorMesh.mesh.rotation.y = 0;

      fuelObj.completed = false;
      fuelCan.position.set(74.0, 0.44, 12.2);
      fuelCol.minX = 73.7; fuelCol.maxX = 74.3; fuelCol.minZ = 12.0; fuelCol.maxZ = 12.4;

      medLeft.visible = false;
      medRight.visible = false;
      cellarGateCol.active = true;
      slabL.mesh.position.x = -43.75;
      slabR.mesh.position.x = -40.25;
      lastSectorId = "";

      for (var i = 0; i < interactables.length; i++) {
        interactables[i].completed = false;
        if (interactables[i].kind === "pickup" && interactables[i].id !== "medallion_left" && interactables[i].id !== "medallion_right") {
          interactables[i].mesh.visible = true;
        }
      }
    }

    return {
      colliders: colliders,
      floors: floors,
      interactables: interactables,
      draggables: draggables,
      effigies: effigies,
      getTerrainY: getTerrainY,
      getFloorAt: getFloorAt,
      getCeilingAt: getCeilingAt,
      isInTallGrass: isInTallGrass,
      update: update,
      applySaveFlags: applySaveFlags,
      resetState: resetState
    };
  }

  window.PaleOrchardWorld = {
    build: build,
    getTerrainY: getTerrainY
  };
})();
