/**
 * PALE ORCHARD — assets-generator.js
 * ============================================================================
 * Deterministic PS1-era procedural texture, bump/normal/roughness map, and
 * geometry helper module + optional 45MB offline binary asset pack builder
 * (`pale_orchard_assets.bin`) for GitHub repository size targets.
 *
 * Features:
 * - Zero external links, zero CORS issues, 100% file:// compatible.
 * - Authentic 128x128 & 256x256 tileable textures with 4x4 Bayer dithering,
 *   5-bit RGB quantization, NearestFilter, and generateMipmaps = false.
 * - Matching Sobel tangent-space normal maps, bump/height maps, and wetness/
 *   roughness maps so the flickering oil lantern throws crisp deep shadows.
 * - Chunked async generation (<1.5s typical) with a live styled loading bar.
 * - Developer Asset Pack Exporter: window.exportOfflineAssetPack() or
 *   Ctrl+Shift+U (with confirmation modal) builds a ~45MB POAP archive with
 *   four uncompressed 44.1kHz stereo 16-bit PCM WAV horror stems plus two
 *   1024x1024 uncompressed 32-bit BMP texture/normal atlases.
 *
 * Public global API: window.PaleOrchardAssets
 * ============================================================================
 */

(function () {
  "use strict";

  /* ========================================================================
     DETERMINISTIC PRNG & MATH HELPERS
     ======================================================================== */
  function createRng(seed) {
    var s = seed >>> 0;
    return function next() {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash2D(ix, iy, seed) {
    var h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function clampByte(v) {
    return v < 0 ? 0 : (v > 255 ? 255 : (v + 0.5) | 0);
  }

  function smooth(t) {
    return t * t * (3 - 2 * t);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function wrapInt(v, mod) {
    var r = v % mod;
    return r < 0 ? r + mod : r;
  }

  /* 100% seamless tileable value noise + FBM */
  function tileNoise(x, y, size, period, seed) {
    var fx = (x / size) * period;
    var fy = (y / size) * period;
    var ix = Math.floor(fx);
    var iy = Math.floor(fy);
    var tx = smooth(fx - ix);
    var ty = smooth(fy - iy);

    var x0 = wrapInt(ix, period);
    var x1 = wrapInt(ix + 1, period);
    var y0 = wrapInt(iy, period);
    var y1 = wrapInt(iy + 1, period);

    var a = hash2D(x0, y0, seed);
    var b = hash2D(x1, y0, seed);
    var c = hash2D(x0, y1, seed);
    var d = hash2D(x1, y1, seed);

    return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
  }

  function tileFbm(x, y, size, basePeriod, octaves, seed) {
    var sum = 0;
    var amp = 0.5;
    var norm = 0;
    var p = basePeriod;
    for (var o = 0; o < octaves; o++) {
      sum += tileNoise(x, y, size, p, seed + o * 97) * amp;
      norm += amp;
      amp *= 0.5;
      p *= 2;
    }
    return sum / norm;
  }

  /* Classic 4x4 Bayer matrix for authentic PS1 ordered dithering */
  var BAYER_4X4 = [
    -0.5,   0.0,  -0.375,  0.125,
     0.25, -0.25,  0.375, -0.125,
    -0.3125, 0.1875, -0.4375, 0.0625,
     0.4375, -0.0625, 0.3125, -0.1875
  ];

  function quantizeChannel(val, bayerOffset, levels, ditherStrength) {
    var step = 255 / (levels - 1);
    var q = Math.round((val + bayerOffset * step * ditherStrength) / step) * step;
    return clampByte(q);
  }

  function makeCanvas(w, h) {
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  function createPixelPack(size, hasAlpha) {
    return {
      size: size,
      hasAlpha: !!hasAlpha,
      rgba: new Uint8ClampedArray(size * size * 4),
      height: new Float32Array(size * size),
      rough: new Float32Array(size * size)
    };
  }

  function setPx(pack, idx, r, g, b, a, h, rough) {
    var p = idx * 4;
    pack.rgba[p] = clampByte(r);
    pack.rgba[p + 1] = clampByte(g);
    pack.rgba[p + 2] = clampByte(b);
    pack.rgba[p + 3] = clampByte(a);
    pack.height[idx] = clamp(h, 0, 1);
    pack.rough[idx] = clamp(typeof rough === "number" ? rough : 0.85, 0, 1);
  }

  /* Applies crunchy PS1 5-bit color quantization + subtle Bayer dithering */
  function applyPs1Crunch(pack, levels, ditherStrength, preserveCutoutAlpha) {
    var size = pack.size;
    var lv = levels || 26;
    var ds = typeof ditherStrength === "number" ? ditherStrength : 0.65;
    for (var y = 0; y < size; y++) {
      var by = (y & 3) * 4;
      for (var x = 0; x < size; x++) {
        var i = y * size + x;
        var p = i * 4;
        var b = BAYER_4X4[by + (x & 3)];
        pack.rgba[p] = quantizeChannel(pack.rgba[p], b, lv, ds);
        pack.rgba[p + 1] = quantizeChannel(pack.rgba[p + 1], b, lv, ds);
        pack.rgba[p + 2] = quantizeChannel(pack.rgba[p + 2], b, lv, ds);
        if (preserveCutoutAlpha) {
          pack.rgba[p + 3] = pack.rgba[p + 3] >= 120 ? 255 : 0;
        }
      }
    }
  }

  /* Generates albedo, grayscale bump/height, Sobel normal, and roughness canvases */
  function bakeCanvases(pack, normalStrength) {
    var s = pack.size;
    var strength = typeof normalStrength === "number" ? normalStrength : 4.2;

    var albedoCanvas = makeCanvas(s, s);
    var aCtx = albedoCanvas.getContext("2d");
    var aImg = aCtx.createImageData(s, s);
    aImg.data.set(pack.rgba);
    aCtx.putImageData(aImg, 0, 0);

    var bumpCanvas = makeCanvas(s, s);
    var bCtx = bumpCanvas.getContext("2d");
    var bImg = bCtx.createImageData(s, s);

    var normalCanvas = makeCanvas(s, s);
    var nCtx = normalCanvas.getContext("2d");
    var nImg = nCtx.createImageData(s, s);

    var roughCanvas = makeCanvas(s, s);
    var rCtx = roughCanvas.getContext("2d");
    var rImg = rCtx.createImageData(s, s);

    var h = pack.height;
    var rg = pack.rough;

    for (var y = 0; y < s; y++) {
      var ym = wrapInt(y - 1, s) * s;
      var y0 = y * s;
      var yp = wrapInt(y + 1, s) * s;

      for (var x = 0; x < s; x++) {
        var xm = wrapInt(x - 1, s);
        var xp = wrapInt(x + 1, s);
        var idx = y0 + x;
        var p = idx * 4;

        // Height / bump byte
        var hv = clampByte(h[idx] * 255);
        bImg.data[p] = hv;
        bImg.data[p + 1] = hv;
        bImg.data[p + 2] = hv;
        bImg.data[p + 3] = 255;

        // Roughness byte
        var rv = clampByte(rg[idx] * 255);
        rImg.data[p] = rv;
        rImg.data[p + 1] = rv;
        rImg.data[p + 2] = rv;
        rImg.data[p + 3] = 255;

        // Seamless Sobel tangent-space normal map
        var tl = h[ym + xm];
        var t  = h[ym + x];
        var tr = h[ym + xp];
        var l  = h[y0 + xm];
        var r  = h[y0 + xp];
        var bl = h[yp + xm];
        var b  = h[yp + x];
        var br = h[yp + xp];

        var dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
        var dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
        var nx = -dx * strength;
        var ny = -dy * strength;
        var nz = 1.0;
        var inv = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);

        nImg.data[p]     = clampByte((nx * inv * 0.5 + 0.5) * 255);
        nImg.data[p + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
        nImg.data[p + 2] = clampByte((nz * inv * 0.5 + 0.5) * 255);
        nImg.data[p + 3] = 255;
      }
    }

    bCtx.putImageData(bImg, 0, 0);
    nCtx.putImageData(nImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    return {
      size: s,
      hasAlpha: pack.hasAlpha,
      albedoCanvas: albedoCanvas,
      heightCanvas: bumpCanvas,
      bumpCanvas: bumpCanvas,
      normalCanvas: normalCanvas,
      roughnessCanvas: roughCanvas,
      map: null,
      bumpMap: null,
      normalMap: null,
      roughnessMap: null
    };
  }

  /* ========================================================================
     INDIVIDUAL PS1 PROCEDURAL TEXTURE GENERATORS
     ======================================================================== */

  /* 1. Wet Black Pine Bark (256x256) */
  function genPineBark() {
    var s = 256;
    var pack = createPixelPack(s, false);
    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var warp = tileFbm(x, y, s, 6, 3, 101) * 18;
        var ridgeFreq = Math.sin(((x + warp) / s) * Math.PI * 2 * 14);
        var crack = tileFbm(x + warp * 0.4, y * 0.35, s, 12, 3, 211);
        var fine = tileNoise(x, y, s, 64, 307);

        var h = clamp(0.45 + ridgeFreq * 0.3 + (crack - 0.5) * 0.55 + (fine - 0.5) * 0.14, 0, 1);
        var crevice = h < 0.32 ? 1.0 : 0.0;
        var wetness = clamp((tileFbm(x * 0.6, y * 0.25, s, 4, 2, 419) - 0.42) * 2.1, 0, 1);
        var moss = clamp((tileFbm(x, y, s, 8, 3, 523) - 0.62) * 3.0, 0, 1) * (1 - crevice * 0.4);

        var base = 22 + h * 48;
        var r = base * 0.92 - crevice * 10 + moss * 12;
        var g = base * 0.88 - crevice * 9 + moss * 26;
        var b = base * 0.85 - crevice * 8 + moss * 10;

        // Rain sheen lifts specular edge slightly while deepening grooves
        if (wetness > 0.35 && h > 0.55) {
          r += 10 * wetness;
          g += 12 * wetness;
          b += 16 * wetness;
        }
        var rough = clamp(0.86 - wetness * 0.52 + moss * 0.12, 0.22, 0.96);
        setPx(pack, i, r, g, b, 255, h, rough);
      }
    }
    applyPs1Crunch(pack, 24, 0.6, false);
    return bakeCanvases(pack, 5.8);
  }

  /* 2. Twilight Dead Grass Turf (128x128) */
  function genDeadGrass() {
    var s = 128;
    var pack = createPixelPack(s, false);
    var rng = createRng(199801);

    // Dark soil base
    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var soil = tileFbm(x, y, s, 8, 3, 601);
        var patch = tileFbm(x, y, s, 4, 2, 643);
        var h = soil * 0.32;
        setPx(
          pack, i,
          24 + soil * 24 + patch * 10,
          26 + soil * 22 + patch * 14,
          19 + soil * 14 + patch * 8,
          255, h, 0.92
        );
      }
    }

    // Layered dead twilight grass blades wrapping seamlessly
    var bladeCount = 560;
    for (var b = 0; b < bladeCount; b++) {
      var bx = rng() * s;
      var by = rng() * s;
      var len = 7 + rng() * 14;
      var ang = rng() * Math.PI * 2;
      var bend = (rng() - 0.5) * 0.65;
      var dry = rng() > 0.42;
      var cr = dry ? 68 + rng() * 34 : 38 + rng() * 24;
      var cg = dry ? 66 + rng() * 28 : 48 + rng() * 26;
      var cb = dry ? 42 + rng() * 20 : 32 + rng() * 18;

      var steps = Math.ceil(len);
      for (var st = 0; st < steps; st++) {
        var t = st / steps;
        var px = wrapInt(Math.round(bx + Math.cos(ang + bend * t) * st), s);
        var py = wrapInt(Math.round(by + Math.sin(ang + bend * t) * st), s);
        var idx = py * s + px;
        var shade = 0.58 + t * 0.58;
        setPx(pack, idx, cr * shade, cg * shade, cb * shade, 255, clamp(0.32 + t * 0.62, 0, 1), 0.84 - t * 0.14);
      }
    }

    applyPs1Crunch(pack, 20, 0.72, false);
    return bakeCanvases(pack, 4.0);
  }

  /* 3. Muddy Forest Trail with Wet Ruts & Pebbles (256x256) */
  function genMudTrail() {
    var s = 256;
    var pack = createPixelPack(s, false);
    var rng = createRng(199802);

    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var warp = (tileFbm(x, y, s, 4, 2, 701) - 0.5) * 18;
        var rx = wrapInt(Math.round(x + warp), s) / s;
        // Twin shallow wheel/boot ruts running tileably along Y
        var rutA = Math.exp(-Math.pow((rx - 0.28) * 10, 2));
        var rutB = Math.exp(-Math.pow((rx - 0.72) * 10, 2));
        var rut = Math.max(rutA, rutB);

        var soil = tileFbm(x, y, s, 8, 4, 733);
        var grit = tileNoise(x, y, s, 64, 787);
        var h = clamp(0.56 + (soil - 0.5) * 0.42 - rut * 0.36 + (grit - 0.5) * 0.12, 0, 1);

        var puddle = h < 0.28 ? clamp((0.28 - h) * 6.5, 0, 1) : 0;
        var r = 46 + h * 42 - puddle * 22 + (grit - 0.5) * 12;
        var g = 37 + h * 34 - puddle * 16 + (grit - 0.5) * 10;
        var b = 28 + h * 26 - puddle * 6 + (grit - 0.5) * 8;

        // Wet twilight sheen in low ruts
        if (puddle > 0.05) {
          r += puddle * 6;
          g += puddle * 10;
          b += puddle * 18;
        }
        var rough = clamp(0.88 - rut * 0.35 - puddle * 0.62, 0.1, 0.96);
        setPx(pack, i, r, g, b, 255, h, rough);
      }
    }

    // Scattered damp pebbles & pine needles
    for (var k = 0; k < 210; k++) {
      var cx = Math.floor(rng() * s);
      var cy = Math.floor(rng() * s);
      var rad = 1 + Math.floor(rng() * 3);
      var shade = 64 + rng() * 52;
      for (var dy = -rad; dy <= rad; dy++) {
        for (var dx = -rad; dx <= rad; dx++) {
          if (dx * dx + dy * dy <= rad * rad + 0.5) {
            var idx = wrapInt(cy + dy, s) * s + wrapInt(cx + dx, s);
            setPx(pack, idx, shade * 0.94, shade * 0.9, shade * 0.86, 255, clamp(pack.height[idx] + 0.22, 0, 1), 0.72);
          }
        }
      }
    }
    for (var n = 0; n < 180; n++) {
      var nx = rng() * s;
      var ny = rng() * s;
      var ang = rng() * Math.PI * 2;
      for (var nl = 0; nl < 7; nl++) {
        var idxN = wrapInt(Math.round(ny + Math.sin(ang) * nl), s) * s + wrapInt(Math.round(nx + Math.cos(ang) * nl), s);
        setPx(pack, idxN, 58, 42, 26, 255, clamp(pack.height[idxN] + 0.08, 0, 1), 0.85);
      }
    }

    applyPs1Crunch(pack, 22, 0.65, false);
    return bakeCanvases(pack, 5.2);
  }

  /* 4. Mossy Stone Mausoleum Bricks (256x256) */
  function genMausoleumStone() {
    var s = 256;
    var pack = createPixelPack(s, false);
    var rows = 8;
    var cols = 4;
    var rowH = s / rows;
    var colW = s / cols;

    for (var y = 0; y < s; y++) {
      var rowIdx = Math.floor(y / rowH);
      var localY = y - rowIdx * rowH;
      var xOffset = (rowIdx & 1) ? colW * 0.5 : 0;

      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var sx = wrapInt(x + xOffset, s);
        var colIdx = Math.floor(sx / colW);
        var localX = sx - colIdx * colW;

        var mortarW = 2.6 + (tileNoise(x, y, s, 32, 811) - 0.5) * 1.4;
        var inMortar = localY < mortarW || localY > rowH - mortarW * 0.6 || localX < mortarW || localX > colW - mortarW * 0.6;

        var brickTint = hash2D(colIdx, rowIdx, 829);
        var stone = tileFbm(x, y, s, 8, 4, 853);
        var crack = tileFbm(x * 1.2, y * 1.2, s, 16, 2, 877);
        var crackLine = Math.abs(crack - 0.5) < 0.025 && stone > 0.48 ? 1.0 : 0.0;

        var bevelY = Math.min(localY, rowH - localY) / 6;
        var bevelX = Math.min(localX, colW - localX) / 6;
        var bevel = clamp(Math.min(bevelX, bevelY), 0, 1);

        var mossNoise = tileFbm(x, y, s, 6, 3, 907);
        var nearMortar = !inMortar && (localY < 7 || localY > rowH - 6 || localX < 6);
        var moss = clamp((mossNoise - (nearMortar ? 0.44 : 0.68)) * 3.4, 0, 1);

        var drip = clamp((tileFbm(x, y * 0.25, s, 12, 2, 929) - 0.56) * 2.4, 0, 1);

        if (inMortar) {
          var mr = 22 + stone * 18 + moss * 14;
          var mg = 24 + stone * 18 + moss * 34;
          var mb = 22 + stone * 15 + moss * 10;
          setPx(pack, i, mr, mg, mb, 255, 0.12 + stone * 0.08, 0.96);
        } else {
          var base = 54 + brickTint * 36 + stone * 32 - crackLine * 32 - drip * 16;
          var r = base * (0.94 + brickTint * 0.08) * (0.8 + bevel * 0.2) - moss * 18;
          var g = base * (0.96 + brickTint * 0.04) * (0.8 + bevel * 0.2) + moss * 18;
          var b = base * (0.92 + (1 - brickTint) * 0.06) * (0.8 + bevel * 0.2) - moss * 14;
          var h = clamp(0.45 + bevel * 0.34 + (stone - 0.5) * 0.28 - crackLine * 0.38, 0.18, 1);
          setPx(pack, i, r, g, b, 255, h, clamp(0.84 - drip * 0.35 + moss * 0.14, 0.35, 0.97));
        }
      }
    }

    applyPs1Crunch(pack, 24, 0.58, false);
    return bakeCanvases(pack, 6.2);
  }

  /* 5. Weathered Cabin Clapboard Wood (256x256) */
  function genCabinWood() {
    var s = 256;
    var pack = createPixelPack(s, false);
    var boards = 8;
    var bh = s / boards;

    for (var y = 0; y < s; y++) {
      var bIdx = Math.floor(y / bh);
      var ly = y - bIdx * bh;
      var lip = ly < 3 ? 0 : (ly < 6 ? 1 : 2);
      var boardTone = hash2D(bIdx, 7, 1009);

      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var gx = x + bIdx * 37;
        var grain = Math.sin((ly * 0.85 + tileFbm(gx, y, s, 8, 3, 1021) * 8) * 1.45) * 0.5 + 0.5;
        var fibers = tileNoise(gx, y * 4, s, 16, 1039);
        var age = tileFbm(gx, y * 0.4, s, 6, 3, 1061);

        // Dark overlap shadow under every clapboard lip
        var lipShade = lip === 0 ? 0.35 : (lip === 1 ? 0.72 : 1.0);
        var slopeH = (ly / bh) * 0.55;
        var base = (38 + boardTone * 22 + grain * 18 + fibers * 12 - age * 14) * lipShade;

        // Vertical board seam every 128px staggered per row
        var seamX = (x + (bIdx * 53)) & 127;
        var isSeam = seamX <= 1;
        if (isSeam) base *= 0.38;

        // Subtle rusted nail heads aligned vertically near edges
        var isNailCol = seamX === 6 || seamX === 121;
        var isNail = isNailCol && (Math.abs(ly - 10) < 2.1 || Math.abs(ly - (bh - 8)) < 2.1);

        if (isNail) {
          setPx(pack, i, 78, 46, 32, 255, 0.9, 0.78);
        } else {
          var r = base * 1.08;
          var g = base * 0.88;
          var b = base * 0.68;
          var h = clamp((isSeam ? 0.1 : 0.25 + slopeH + grain * 0.16) * (lip === 0 ? 0.5 : 1), 0, 1);
          setPx(pack, i, r, g, b, 255, h, clamp(0.82 + (1 - grain) * 0.12, 0.55, 0.96));
        }
      }
    }

    applyPs1Crunch(pack, 22, 0.62, false);
    return bakeCanvases(pack, 5.5);
  }

  /* 6. Shattered Greenhouse Glass (128x128, semi-transparent + missing shards) */
  function genGreenhouseGlass() {
    var s = 128;
    var pack = createPixelPack(s, true);
    var frame = 6;
    var mid = s * 0.5;

    // Seed fracture center in upper-left pane and edge shatter in bottom-right
    var impactX = 42;
    var impactY = 44;

    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var isFrame = x < frame || x >= s - frame || y < frame || y >= s - frame ||
          Math.abs(x - mid) < 3.5 || Math.abs(y - mid) < 3.5;

        if (isFrame) {
          var grime = tileFbm(x, y, s, 8, 2, 1103);
          var rust = clamp((tileFbm(x, y, s, 12, 2, 1129) - 0.58) * 3.0, 0, 1);
          setPx(
            pack, i,
            32 + grime * 18 + rust * 58,
            34 + grime * 16 + rust * 20,
            32 + grime * 16 + rust * 4,
            255, 0.9 + grime * 0.1, 0.72 + rust * 0.2
          );
          continue;
        }

        // Radial fracture lines from impact point
        var dx = x - impactX;
        var dy = y - impactY;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var ang = Math.atan2(dy, dx);
        var ray = Math.abs(Math.sin(ang * 7.0 + Math.sin(dist * 0.08) * 0.4));
        var isCrack = ray < 0.08 && dist < 56;
        var isRingCrack = Math.abs(dist - 16) < 1.1 || Math.abs(dist - 29) < 1.0;

        // Shattered open hole where shards fell away
        var holeDist = Math.sqrt((x - 94) * (x - 94) + (y - 90) * (y - 90));
        var jagged = (tileNoise(x, y, s, 16, 1151) - 0.5) * 14;
        var missingShard = (dist < 10.5) || (holeDist + jagged < 18 && x > mid + 2 && y > mid + 2);

        if (missingShard) {
          setPx(pack, i, 0, 0, 0, 0, 0.0, 1.0);
        } else {
          var dust = tileFbm(x, y, s, 6, 3, 1181);
          var rimEdge = (y > s - frame - 18 || x < frame + 10) ? 0.28 : 0.0;
          var sheen = clamp(Math.sin((x + y) * 0.09) * 0.5 + 0.5, 0, 1);

          if (isCrack || isRingCrack) {
            setPx(pack, i, 206, 222, 224, 232, 0.72, 0.28);
          } else {
            var r = 108 + dust * 44 + sheen * 26;
            var g = 128 + dust * 48 + sheen * 28;
            var b = 126 + dust * 42 + sheen * 32;
            var a = clampByte((0.28 + dust * 0.34 + rimEdge) * 255);
            setPx(pack, i, r, g, b, a, 0.34 + dust * 0.14, 0.16 + dust * 0.45);
          }
        }
      }
    }

    applyPs1Crunch(pack, 20, 0.45, false);
    return bakeCanvases(pack, 3.6);
  }

  /* 7. Rusted Iron Fence (128x128, crisp alpha cutout pickets & crossbars) */
  function genRustedIron() {
    var s = 128;
    var pack = createPixelPack(s, true);
    var spacing = 32;

    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var lx = wrapInt(x, spacing) - spacing * 0.5;
        var absLx = Math.abs(lx);

        // Horizontal rails
        var isRail = (y >= 22 && y <= 31) || (y >= 98 && y <= 107);
        // Vertical picket bar tapering to spear finial near top
        var isBar = absLx <= 3.6 && y >= 16;
        var spearT = clamp((18 - y) / 14, 0, 1);
        var isSpear = y >= 2 && y <= 20 && absLx <= (y < 14 ? (y - 2) * 0.58 : 7.0 - (y - 14) * 0.6);
        var isCollar = (y >= 20 && y <= 33 && absLx <= 5.2);

        if (isRail || isBar || isSpear || isCollar) {
          var pit = tileFbm(x, y, s, 16, 3, 1217);
          var rustMask = clamp((tileFbm(x * 1.4, y * 0.7, s, 8, 3, 1259) - 0.36) * 2.4, 0, 1);
          var cyl = isBar ? clamp(1 - Math.pow(absLx / 4.2, 2), 0.25, 1) : 0.78;
          var base = (24 + pit * 22) * (0.65 + cyl * 0.35);

          var r = lerp(base, 118 + pit * 52, rustMask);
          var g = lerp(base + 2, 54 + pit * 28, rustMask);
          var b = lerp(base + 5, 28 + pit * 14, rustMask);

          setPx(pack, i, r, g, b, 255, clamp(0.42 + cyl * 0.48 - pit * 0.14, 0, 1), clamp(0.46 + rustMask * 0.46, 0.35, 0.96));
        } else {
          setPx(pack, i, 0, 0, 0, 0, 0, 1.0);
        }
      }
    }

    applyPs1Crunch(pack, 22, 0.55, true);
    return bakeCanvases(pack, 5.0);
  }

  /* 8. Tarnished Brass Locks & Hardware (128x128) */
  function genTarnishedBrass() {
    var s = 128;
    var pack = createPixelPack(s, false);
    var cx = s * 0.5;
    var cy = s * 0.5;

    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var edgeDist = Math.min(x, y, s - 1 - x, s - 1 - y);
        var brushed = tileNoise(x * 0.35, y * 3.0, s, 32, 1301);
        var grime = tileFbm(x, y, s, 8, 3, 1327);
        var verdigris = clamp((tileFbm(x, y, s, 10, 3, 1361) - (edgeDist < 14 ? 0.38 : 0.66)) * 3.0, 0, 1);

        // Beveled rim + corner rivets
        var border = edgeDist < 8 ? 1 : 0;
        var rDist = Math.min(
          Math.hypot(x - 14, y - 14),
          Math.hypot(x - (s - 14), y - 14),
          Math.hypot(x - 14, y - (s - 14)),
          Math.hypot(x - (s - 14), y - (s - 14))
        );
        var rivet = rDist < 5.5;

        // Subtle recessed keyhole silhouette in center
        var keyTop = Math.hypot(x - cx, y - (cy - 10)) < 11;
        var keySlot = Math.abs(x - cx) < 5.2 && y >= cy - 6 && y <= cy + 24;
        var keyhole = keyTop || keySlot;

        if (keyhole) {
          setPx(pack, i, 12, 11, 9, 255, 0.05, 0.96);
        } else {
          var tone = 0.62 + brushed * 0.25 + (1 - grime) * 0.22;
          var r = lerp((156 * tone + border * 18 + (rivet ? 28 : 0)), 62, verdigris);
          var g = lerp((122 * tone + border * 12 + (rivet ? 22 : 0)), 108, verdigris);
          var b = lerp((56 * tone + border * 6), 92, verdigris);
          var h = rivet ? 0.96 : (border ? 0.78 : clamp(0.58 + brushed * 0.14 - grime * 0.12, 0.2, 0.85));
          setPx(pack, i, r, g, b, 255, h, clamp(0.28 + grime * 0.34 + verdigris * 0.36, 0.18, 0.94));
        }
      }
    }

    applyPs1Crunch(pack, 26, 0.55, false);
    return bakeCanvases(pack, 6.0);
  }

  /* 9. Weathered, Soot- & Moss-Stained Burlap / Wicker Weave (128x128) */
  function genBurlapWicker() {
    var s = 128;
    var pack = createPixelPack(s, false);

    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var cell = 8;
        var gx = Math.floor(x / cell);
        var gy = Math.floor(y / cell);
        var lx = (x % cell) / cell;
        var ly = (y % cell) / cell;

        var horizOver = ((gx + gy) & 1) === 0;
        var strandDist = horizOver ? Math.abs(ly - 0.5) * 2 : Math.abs(lx - 0.5) * 2;
        var crossCurve = horizOver ? Math.sin(lx * Math.PI) : Math.sin(ly * Math.PI);
        var gap = strandDist > 0.84;

        var fiber = tileNoise(x * (horizOver ? 0.5 : 3.0), y * (horizOver ? 3.0 : 0.5), s, 32, 1409);
        var stain = clamp((tileFbm(x, y, s, 4, 3, 1433) - 0.44) * 2.2, 0, 1);
        var soot = clamp((tileFbm(x, y, s, 6, 3, 1459) - 0.52) * 2.4, 0, 1);
        var moss = clamp((tileFbm(x, y, s, 8, 2, 1481) - 0.68) * 3.0, 0, 1);

        if (gap) {
          setPx(pack, i, 18, 15, 12, 255, 0.08, 0.98);
        } else {
          var relief = clamp((1 - strandDist * 0.65) * (0.45 + crossCurve * 0.55), 0.15, 1);
          var r = (108 + fiber * 28) * relief;
          var g = (89 + fiber * 24) * relief;
          var b = (62 + fiber * 16) * relief;

          // Mud, damp earth, soot, and moss weathering
          r = lerp(r, 42, stain * 0.58) * (1 - soot * 0.52) + moss * 6;
          g = lerp(g, 36, stain * 0.54) * (1 - soot * 0.52) + moss * 22;
          b = lerp(b, 26, stain * 0.52) * (1 - soot * 0.52) + moss * 6;

          setPx(pack, i, r, g, b, 255, relief, clamp(0.88 + fiber * 0.08, 0.78, 0.98));
        }
      }
    }

    applyPs1Crunch(pack, 22, 0.72, false);
    return bakeCanvases(pack, 6.2);
  }

  /* 10. Antlered Effigy Dark Willow Wicker Lattice (128x128) */
  function genWickerEffigy() {
    var s = 128;
    var pack = createPixelPack(s, false);

    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var diagA = Math.abs(Math.sin(((x + y) / s) * Math.PI * 10));
        var diagB = Math.abs(Math.sin(((x - y) / s) * Math.PI * 10));
        var vertTwig = Math.abs(Math.sin((x / s) * Math.PI * 8 + tileFbm(x, y, s, 4, 2, 1511) * 0.8));

        var strand = Math.max(
          diagA > 0.7 ? diagA : 0,
          diagB > 0.72 ? diagB : 0,
          vertTwig > 0.8 ? vertTwig : 0
        );
        var bark = tileNoise(x, y, s, 64, 1543);
        var bleached = clamp((tileFbm(x, y, s, 6, 2, 1571) - 0.62) * 2.8, 0, 1);

        if (strand < 0.1) {
          setPx(pack, i, 10, 9, 8, 255, 0.05, 0.98);
        } else {
          var base = 36 + strand * 42 + bark * 18;
          var r = lerp(base * 1.12, 156, bleached * 0.55);
          var g = lerp(base * 0.94, 148, bleached * 0.52);
          var b = lerp(base * 0.72, 132, bleached * 0.48);
          setPx(pack, i, r, g, b, 255, clamp(0.3 + strand * 0.68, 0, 1), 0.9);
        }
      }
    }

    applyPs1Crunch(pack, 20, 0.75, false);
    return bakeCanvases(pack, 6.4);
  }

  /* 11. Dead Orchard Twigs & Sparse Leaves (128x128 alpha cutout) */
  function genDeadFoliage() {
    var s = 128;
    var pack = createPixelPack(s, true);
    var rng = createRng(199811);

    function drawBranch(x0, y0, ang, len, thick, depth) {
      if (depth <= 0 || len < 4) return;
      var steps = Math.ceil(len * 1.4);
      var x = x0;
      var y = y0;
      for (var st = 0; st < steps; st++) {
        var t = st / steps;
        var w = Math.max(0.6, thick * (1 - t * 0.55));
        var rad = Math.ceil(w);
        for (var dy = -rad; dy <= rad; dy++) {
          for (var dx = -rad; dx <= rad; dx++) {
            if (dx * dx + dy * dy <= w * w + 0.25) {
              var px = Math.round(x + dx);
              var py = Math.round(y + dy);
              if (px >= 0 && px < s && py >= 0 && py < s) {
                var idx = py * s + px;
                var sh = 24 + t * 24 + rng() * 10;
                setPx(pack, idx, sh * 1.05, sh * 0.94, sh * 0.82, 255, 0.72 - t * 0.2, 0.92);
              }
            }
          }
        }
        x += Math.cos(ang) * (len / steps);
        y += Math.sin(ang) * (len / steps);
        ang += (rng() - 0.5) * 0.14;
      }

      // Sparse dead twilight leaves near outer twigs
      if (depth <= 2) {
        for (var lf = 0; lf < 3; lf++) {
          var lx = x + (rng() - 0.5) * 14;
          var ly = y + (rng() - 0.5) * 14;
          var lr = 2 + rng() * 3.5;
          for (var dy2 = -4; dy2 <= 4; dy2++) {
            for (var dx2 = -4; dx2 <= 4; dx2++) {
              if (dx2 * dx2 * 0.7 + dy2 * dy2 * 1.4 <= lr * lr) {
                var px2 = Math.round(lx + dx2);
                var py2 = Math.round(ly + dy2);
                if (px2 >= 0 && px2 < s && py2 >= 0 && py2 < s) {
                  var i2 = py2 * s + px2;
                  setPx(pack, i2, 56 + rng() * 28, 48 + rng() * 22, 30 + rng() * 16, 255, 0.45, 0.88);
                }
              }
            }
          }
        }
      }

      var spread = 0.42 + rng() * 0.36;
      drawBranch(x, y, ang - spread, len * (0.64 + rng() * 0.18), thick * 0.68, depth - 1);
      drawBranch(x, y, ang + spread, len * (0.64 + rng() * 0.18), thick * 0.68, depth - 1);
    }

    drawBranch(s * 0.5, s - 4, -Math.PI * 0.5, 38, 3.6, 4);
    applyPs1Crunch(pack, 18, 0.6, true);
    return bakeCanvases(pack, 3.5);
  }

  /* 12. Rotten Floorboard & Drag Plank (128x128) */
  function genRottenPlank() {
    var s = 128;
    var pack = createPixelPack(s, false);
    var planks = 4;
    var pw = s / planks;

    for (var y = 0; y < s; y++) {
      for (var x = 0; x < s; x++) {
        var i = y * s + x;
        var pIdx = Math.floor(x / pw);
        var lx = x - pIdx * pw;
        var seam = lx < 1.5 || lx > pw - 1.5;
        var tone = hash2D(pIdx, 3, 1609);
        var grain = Math.sin((lx * 1.1 + tileFbm(x, y, s, 8, 3, 1621) * 7) * 1.35) * 0.5 + 0.5;
        var rot = clamp((tileFbm(x, y, s, 6, 3, 1657) - 0.58) * 2.5, 0, 1);

        var base = (44 + tone * 26 + grain * 22 - rot * 22) * (seam ? 0.25 : 1.0);
        setPx(
          pack, i,
          base * 1.12,
          base * 0.88,
          base * 0.64 + rot * 6,
          255,
          seam ? 0.06 : clamp(0.45 + grain * 0.3 - rot * 0.24, 0.15, 0.92),
          clamp(0.84 + rot * 0.12, 0.62, 0.97)
        );
      }
    }

    applyPs1Crunch(pack, 22, 0.65, false);
    return bakeCanvases(pack, 5.2);
  }

  /* ========================================================================
     TEXTURE REGISTRY & THREE.JS BINDING
     ======================================================================== */
  var GENERATORS = {
    pine_bark: genPineBark,
    dead_grass: genDeadGrass,
    mud_trail: genMudTrail,
    mausoleum_stone: genMausoleumStone,
    cabin_wood: genCabinWood,
    greenhouse_glass: genGreenhouseGlass,
    rusted_iron: genRustedIron,
    tarnished_brass: genTarnishedBrass,
    burlap_wicker: genBurlapWicker,
    wicker_effigy: genWickerEffigy,
    dead_foliage: genDeadFoliage,
    rotten_plank: genRottenPlank
  };

  var TEXTURE_KEYS = Object.keys(GENERATORS);
  var bundles = {};
  var ready = false;
  var generating = false;

  function configureThreeTexture(canvas, isRepeat) {
    var tex = new window.THREE.CanvasTexture(canvas);
    tex.magFilter = window.THREE.NearestFilter;
    tex.minFilter = window.THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = isRepeat ? window.THREE.RepeatWrapping : window.THREE.ClampToEdgeWrapping;
    tex.wrapT = isRepeat ? window.THREE.RepeatWrapping : window.THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  function bindBundleToThree(key) {
    if (!window.THREE) return;
    var b = bundles[key];
    if (!b || b.map) return;
    var repeat = key !== "dead_foliage" && key !== "greenhouse_glass";
    b.map = configureThreeTexture(b.albedoCanvas, repeat);
    b.bumpMap = configureThreeTexture(b.bumpCanvas, repeat);
    b.normalMap = configureThreeTexture(b.normalCanvas, repeat);
    b.roughnessMap = configureThreeTexture(b.roughnessCanvas, repeat);
  }

  function bindThreeTextures() {
    if (!window.THREE) return false;
    for (var i = 0; i < TEXTURE_KEYS.length; i++) {
      bindBundleToThree(TEXTURE_KEYS[i]);
    }
    return true;
  }

  function createPS1Material(key, opts) {
    if (!window.THREE) return null;
    if (!bundles[key] && GENERATORS[key]) {
      bundles[key] = GENERATORS[key]();
    }
    bindBundleToThree(key);
    var b = bundles[key];
    if (!b) return null;

    var cfg = opts || {};
    var repeatX = typeof cfg.repeatX === "number" ? cfg.repeatX : 1;
    var repeatY = typeof cfg.repeatY === "number" ? cfg.repeatY : 1;

    function cloneIfScaled(tex) {
      if (!tex || (repeatX === 1 && repeatY === 1)) return tex;
      var cloned = tex.clone();
      cloned.repeat.set(repeatX, repeatY);
      cloned.wrapS = window.THREE.RepeatWrapping;
      cloned.wrapT = window.THREE.RepeatWrapping;
      cloned.magFilter = window.THREE.NearestFilter;
      cloned.minFilter = window.THREE.NearestFilter;
      cloned.generateMipmaps = false;
      cloned.needsUpdate = true;
      return cloned;
    }

    var map = cloneIfScaled(b.map);
    var normalMap = cloneIfScaled(b.normalMap);
    var bumpMap = cloneIfScaled(b.bumpMap);
    var roughnessMap = cloneIfScaled(b.roughnessMap);

    var useCutout = key === "rusted_iron" || key === "dead_foliage";
    var isGlass = key === "greenhouse_glass";

    var params = {
      map: map,
      color: typeof cfg.color !== "undefined" ? cfg.color : 0xffffff,
      roughness: typeof cfg.roughness === "number" ? cfg.roughness : (isGlass ? 0.25 : 0.88),
      metalness: typeof cfg.metalness === "number" ? cfg.metalness : (key === "tarnished_brass" ? 0.72 : (key === "rusted_iron" ? 0.58 : 0.04)),
      flatShading: typeof cfg.flatShading === "boolean" ? cfg.flatShading : true,
      side: cfg.doubleSided || useCutout || isGlass ? window.THREE.DoubleSide : window.THREE.FrontSide
    };

    if (cfg.useBumpOnly) {
      params.bumpMap = bumpMap;
      params.bumpScale = typeof cfg.bumpScale === "number" ? cfg.bumpScale : 0.08;
    } else {
      params.normalMap = normalMap;
      var ns = typeof cfg.normalScale === "number" ? cfg.normalScale : 1.15;
      params.normalScale = new window.THREE.Vector2(ns, ns);
      params.bumpMap = bumpMap;
      params.bumpScale = typeof cfg.bumpScale === "number" ? cfg.bumpScale : 0.04;
    }

    if (!isGlass) {
      params.roughnessMap = roughnessMap;
    }

    if (useCutout) {
      params.alphaTest = 0.45;
    } else if (isGlass) {
      params.transparent = true;
      params.opacity = typeof cfg.opacity === "number" ? cfg.opacity : 0.72;
      params.depthWrite = false;
    }

    return new window.THREE.MeshStandardMaterial(params);
  }

  /* ========================================================================
     STYLED LOADING OVERLAY (CHUNKED <1.5s STARTUP + DEV PACK PROGRESS)
     ======================================================================== */
  var loaderEl = null;

  function ensureLoaderOverlay() {
    if (loaderEl) return loaderEl;
    var wrap = document.createElement("div");
    wrap.id = "po-asset-loader";
    wrap.setAttribute("role", "status");
    wrap.setAttribute("aria-live", "polite");
    wrap.style.cssText = [
      "position:fixed",
      "inset:0",
      "z-index:95",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      "background:rgba(4,5,8,0.92)",
      "backdrop-filter:blur(6px)",
      "opacity:1",
      "transition:opacity 240ms ease",
      "font-family:'Cinzel','Playfair Display','Times New Roman',Georgia,serif",
      "color:#e8e2d5"
    ].join(";");

    var card = document.createElement("div");
    card.style.cssText = [
      "width:min(420px,88vw)",
      "padding:28px 26px",
      "background:rgba(10,12,16,0.96)",
      "border:1px solid rgba(232,226,213,0.28)",
      "box-shadow:0 24px 60px rgba(0,0,0,0.88)",
      "text-align:center"
    ].join(";");

    var title = document.createElement("div");
    title.id = "po-loader-title";
    title.textContent = "FORGING ORCHARD TEXTURES";
    title.style.cssText = "font-size:0.86rem;letter-spacing:0.26em;color:#f4f0e7;margin-bottom:8px;";

    var subtitle = document.createElement("div");
    subtitle.id = "po-loader-sub";
    subtitle.textContent = "Initializing offline assets...";
    subtitle.style.cssText = "font-size:0.74rem;letter-spacing:0.08em;color:#9ea3ab;margin-bottom:18px;font-family:'Segoe UI',system-ui,sans-serif;";

    var track = document.createElement("div");
    track.style.cssText = "width:100%;height:3px;background:rgba(232,226,213,0.14);overflow:hidden;";

    var fill = document.createElement("div");
    fill.id = "po-loader-fill";
    fill.style.cssText = "width:0%;height:100%;background:linear-gradient(90deg,#b89d68,#f4f0e7);transition:width 80ms linear;";
    track.appendChild(fill);

    var pct = document.createElement("div");
    pct.id = "po-loader-pct";
    pct.textContent = "0%";
    pct.style.cssText = "margin-top:10px;font-size:0.72rem;color:#b89d68;font-family:'Segoe UI',system-ui,sans-serif;font-variant-numeric:tabular-nums;";

    card.appendChild(title);
    card.appendChild(subtitle);
    card.appendChild(track);
    card.appendChild(pct);
    wrap.appendChild(card);
    document.body.appendChild(wrap);
    loaderEl = wrap;
    return wrap;
  }

  function updateLoader(pct, label, headline) {
    var root = ensureLoaderOverlay();
    root.style.display = "flex";
    root.style.opacity = "1";
    var fill = document.getElementById("po-loader-fill");
    var sub = document.getElementById("po-loader-sub");
    var pctEl = document.getElementById("po-loader-pct");
    var head = document.getElementById("po-loader-title");
    if (headline && head) head.textContent = headline;
    if (sub && label) sub.textContent = label;
    var p = Math.max(0, Math.min(100, Math.round(pct)));
    if (fill) fill.style.width = p + "%";
    if (pctEl) pctEl.textContent = p + "%";
  }

  function hideLoader() {
    if (!loaderEl) return;
    loaderEl.style.opacity = "0";
    window.setTimeout(function () {
      if (loaderEl) loaderEl.style.display = "none";
    }, 260);
  }

  function generateAll(opts) {
    var t0 = performance.now ? performance.now() : Date.now();
    for (var i = 0; i < TEXTURE_KEYS.length; i++) {
      var k = TEXTURE_KEYS[i];
      if (!bundles[k] || (opts && opts.force)) {
        bundles[k] = GENERATORS[k]();
      }
      bindBundleToThree(k);
    }
    ready = true;
    var elapsed = (performance.now ? performance.now() : Date.now()) - t0;
    try {
      window.dispatchEvent(new CustomEvent("paleorchard:assets-ready", {
        detail: { count: TEXTURE_KEYS.length, elapsedMs: Math.round(elapsed) }
      }));
    } catch (err) {}
    return bundles;
  }

  function generateAllAsync(opts) {
    var cfg = opts || {};
    var showProgress = cfg.showProgress !== false;
    if (ready && !cfg.force) {
      bindThreeTextures();
      return Promise.resolve(bundles);
    }
    if (generating) {
      return new Promise(function (resolve) {
        window.addEventListener("paleorchard:assets-ready", function onDone() {
          window.removeEventListener("paleorchard:assets-ready", onDone);
          resolve(bundles);
        });
      });
    }

    generating = true;
    var t0 = performance.now ? performance.now() : Date.now();
    if (showProgress) {
      updateLoader(0, "Preparing procedural textures...", "FORGING ORCHARD TEXTURES");
    }

    return new Promise(function (resolve) {
      var idx = 0;

      function step() {
        if (idx >= TEXTURE_KEYS.length) {
          bindThreeTextures();
          ready = true;
          generating = false;
          var elapsed = Math.round((performance.now ? performance.now() : Date.now()) - t0);
          if (showProgress) {
            updateLoader(100, "Complete in " + elapsed + " ms", "FORGING ORCHARD TEXTURES");
            window.setTimeout(hideLoader, 180);
          }
          try {
            window.dispatchEvent(new CustomEvent("paleorchard:assets-ready", {
              detail: { count: TEXTURE_KEYS.length, elapsedMs: elapsed }
            }));
          } catch (err) {}
          resolve(bundles);
          return;
        }

        var key = TEXTURE_KEYS[idx];
        var niceName = key.replace(/_/g, " ").toUpperCase();
        bundles[key] = GENERATORS[key]();
        bindBundleToThree(key);
        idx += 1;

        var pct = (idx / TEXTURE_KEYS.length) * 100;
        if (showProgress) {
          updateLoader(pct, "Baking " + niceName + " (" + idx + "/" + TEXTURE_KEYS.length + ")");
        }
        if (typeof cfg.onProgress === "function") {
          cfg.onProgress(pct / 100, key);
        }

        window.setTimeout(step, 0);
      }

      window.setTimeout(step, 0);
    });
  }

  /* ========================================================================
     DEVELOPER OFFLINE ASSET PACK EXPORTER (~45MB POAP BINARY)
     Contains:
     - 64-byte POAP header + JSON manifest
     - 4x uncompressed 44.1kHz stereo 16-bit PCM WAV atmospheric stems (~37.2MB)
     - 2x 1024x1024 uncompressed 32-bit BGRA BMP baked texture/normal atlases (~8.0MB)
     Total size: ~45.2 MiB (47.4 MB) — right inside 35MB–75MB / 25MB–100MB targets.
     ======================================================================== */
  var SINE_LUT_SIZE = 4096;
  var SINE_LUT = new Float32Array(SINE_LUT_SIZE);
  for (var si = 0; si < SINE_LUT_SIZE; si++) {
    SINE_LUT[si] = Math.sin((si / SINE_LUT_SIZE) * Math.PI * 2);
  }

  function fastSin(phase01) {
    var idx = Math.floor(phase01 * SINE_LUT_SIZE) & (SINE_LUT_SIZE - 1);
    return SINE_LUT[idx];
  }

  function writeAscii(view, offset, str) {
    for (var i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i) & 0xff);
    }
  }

  function fnv1a32(bytes) {
    var h = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function buildWavHeader(sampleRate, channels, dataBytes) {
    var buf = new ArrayBuffer(44);
    var dv = new DataView(buf);
    writeAscii(dv, 0, "RIFF");
    dv.setUint32(4, 36 + dataBytes, true);
    writeAscii(dv, 8, "WAVE");
    writeAscii(dv, 12, "fmt ");
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); // PCM
    dv.setUint16(22, channels, true);
    dv.setUint32(24, sampleRate, true);
    dv.setUint32(28, sampleRate * channels * 2, true);
    dv.setUint16(32, channels * 2, true);
    dv.setUint16(34, 16, true);
    writeAscii(dv, 36, "data");
    dv.setUint32(40, dataBytes, true);
    return new Uint8Array(buf);
  }

  function synthesizeWavStemAsync(stemDef, onSliceProgress) {
    var sr = 44100;
    var frames = Math.floor(sr * stemDef.seconds);
    var dataBytes = frames * 4; // stereo 16-bit
    var header = buildWavHeader(sr, 2, dataBytes);
    var pcm = new Int16Array(frames * 2);

    var rngState = stemDef.seed >>> 0;
    function fastNoise() {
      rngState ^= (rngState << 13);
      rngState ^= (rngState >>> 17);
      rngState ^= (rngState << 5);
      return ((rngState >>> 0) / 2147483648.0) - 1.0;
    }

    var lpL = 0, lpR = 0, lp2L = 0, lp2R = 0;
    var phA = 0, phB = 0, phLfo = 0;
    var nextEvent = Math.floor(sr * 1.5);
    var env = 0;
    var chunkSize = 262144; // ~5.9s per slice so UI stays silky responsive
    var cursor = 0;

    return new Promise(function (resolve) {
      function processChunk() {
        var end = Math.min(frames, cursor + chunkSize);
        var kind = stemDef.kind;

        for (var i = cursor; i < end; i++) {
          var l = 0;
          var r = 0;
          var nL = fastNoise();
          var nR = fastNoise();

          if (kind === "wind") {
            phLfo += 0.09 / sr;
            var gust = 0.45 + 0.55 * (0.5 + 0.5 * fastSin(phLfo));
            var cut = 0.015 + gust * 0.045;
            lpL += (nL - lpL) * cut;
            lpR += (nR - lpR) * cut;
            lp2L += (lpL - lp2L) * (cut * 0.7);
            lp2R += (lpR - lp2R) * (cut * 0.7);
            phA += (220 + gust * 140) / sr;
            var pineHowl = fastSin(phA) * 0.045 * gust * gust;
            l = (lp2L * 1.65 + pineHowl);
            r = (lp2R * 1.65 + pineHowl * 0.85);
          } else if (kind === "thunder") {
            if (i >= nextEvent) {
              env = 1.0;
              nextEvent = i + Math.floor(sr * (7 + ((rngState >>> 0) % 9)));
            } else {
              env *= 0.999972;
            }
            lpL += (nL - lpL) * 0.018;
            lpR += (nR - lpR) * 0.016;
            lp2L += (lpL - lp2L) * 0.008;
            lp2R += (lpR - lp2R) * 0.008;
            phA += 48 / sr;
            var sub = fastSin(phA) * 0.2 * env;
            l = lp2L * (0.35 + env * 2.8) + sub;
            r = lp2R * (0.35 + env * 2.6) + sub * 0.92;
          } else if (kind === "drone") {
            phLfo += 0.06 / sr;
            var sway = 0.5 + 0.5 * fastSin(phLfo);
            phA += (39.5 + sway * 5.0) / sr;
            phB += (44.0 + sway * 4.2) / sr;
            var dA = fastSin(phA);
            var dB = fastSin(phB);
            lpL += (nL - lpL) * 0.007;
            lpR += (nR - lpR) * 0.007;
            var rawL = dA * 0.34 + dB * 0.22 + lpL * 0.22;
            var rawR = dA * 0.28 + dB * 0.28 + lpR * 0.22;
            // Mild soft saturation adds warm audible upper harmonics
            l = rawL / (1 + Math.abs(rawL) * 0.6);
            r = rawR / (1 + Math.abs(rawR) * 0.6);
          } else {
            // Distant orchard wooden creaks & twig rustles
            if (i >= nextEvent) {
              env = 0.85;
              nextEvent = i + Math.floor(sr * (2.2 + ((rngState >>> 0) % 5) * 0.7));
            } else {
              env *= 0.9999;
            }
            phLfo += 2.6 / sr;
            phA += (115 + 45 * fastSin(phLfo)) / sr;
            lpL += (nL - lpL) * 0.06;
            lpR += (nR - lpR) * 0.06;
            var creak = fastSin(phA) * env * (0.4 + 0.6 * Math.abs(fastSin(phLfo * 3.1)));
            l = creak * 0.38 + lpL * 0.24;
            r = creak * 0.26 + lpR * 0.28;
          }

          var o = i * 2;
          pcm[o] = clamp((l * 26000) | 0, -32767, 32767);
          pcm[o + 1] = clamp((r * 26000) | 0, -32767, 32767);
        }

        cursor = end;
        if (onSliceProgress) onSliceProgress(cursor / frames);

        if (cursor < frames) {
          window.setTimeout(processChunk, 0);
        } else {
          resolve({
            header: header,
            body: new Uint8Array(pcm.buffer),
            byteLength: header.byteLength + dataBytes
          });
        }
      }

      window.setTimeout(processChunk, 0);
    });
  }

  function bakeAtlasCanvas(kind) {
    var size = 1024;
    var canvas = makeCanvas(size, size);
    var ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#08090c";
    ctx.fillRect(0, 0, size, size);

    // 4x3 grid of 256x256 texture tiles across top 768px
    for (var i = 0; i < TEXTURE_KEYS.length && i < 12; i++) {
      var k = TEXTURE_KEYS[i];
      var b = bundles[k];
      if (!b) continue;
      var src = kind === "normal" ? b.normalCanvas : b.albedoCanvas;
      var col = i & 3;
      var row = i >> 2;
      ctx.drawImage(src, col * 256, row * 256, 256, 256);
    }

    // Bottom 256px row: 4x seamless 2x2 double-tile strips for engine atlas lookup
    var stripKeys = ["pine_bark", "mausoleum_stone", "mud_trail", "burlap_wicker"];
    for (var sIdx = 0; sIdx < stripKeys.length; sIdx++) {
      var sb = bundles[stripKeys[sIdx]];
      if (!sb) continue;
      var srcStrip = kind === "normal" ? sb.normalCanvas : sb.albedoCanvas;
      var ox = sIdx * 256;
      ctx.drawImage(srcStrip, ox, 768, 128, 128);
      ctx.drawImage(srcStrip, ox + 128, 768, 128, 128);
      ctx.drawImage(srcStrip, ox, 896, 128, 128);
      ctx.drawImage(srcStrip, ox + 128, 896, 128, 128);
    }

    return canvas;
  }

  function canvasToBmpBytes(canvas) {
    var w = canvas.width;
    var h = canvas.height;
    var ctx = canvas.getContext("2d");
    var pixels = ctx.getImageData(0, 0, w, h).data;
    var pixelBytes = w * h * 4;
    var total = 54 + pixelBytes;
    var out = new Uint8Array(total);
    var dv = new DataView(out.buffer);

    // 14-byte BITMAPFILEHEADER
    writeAscii(dv, 0, "BM");
    dv.setUint32(2, total, true);
    dv.setUint32(6, 0, true);
    dv.setUint32(10, 54, true);

    // 40-byte BITMAPINFOHEADER
    dv.setUint32(14, 40, true);
    dv.setInt32(18, w, true);
    dv.setInt32(22, h, true); // bottom-up standard BMP
    dv.setUint16(26, 1, true);
    dv.setUint16(28, 32, true); // 32-bit BGRA
    dv.setUint32(30, 0, true);
    dv.setUint32(34, pixelBytes, true);
    dv.setInt32(38, 2835, true);
    dv.setInt32(42, 2835, true);
    dv.setUint32(46, 0, true);
    dv.setUint32(50, 0, true);

    var dst = 54;
    for (var y = h - 1; y >= 0; y--) {
      var rowOff = y * w * 4;
      for (var x = 0; x < w; x++) {
        var sp = rowOff + x * 4;
        out[dst++] = pixels[sp + 2]; // B
        out[dst++] = pixels[sp + 1]; // G
        out[dst++] = pixels[sp];     // R
        out[dst++] = pixels[sp + 3]; // A
      }
    }
    return out;
  }

  function exportOfflineAssetPack(opts) {
    var cfg = opts || {};
    var filename = cfg.filename || "pale_orchard_assets.bin";

    return generateAllAsync({ showProgress: false }).then(function () {
      updateLoader(2, "Initializing 45MB offline pack synthesis...", "DEVELOPER ASSET PACK BUILDER");

      var stems = [
        { name: "stems/twilight_wind.wav", kind: "wind", seconds: 71.0, seed: 0x1a2b3c4d },
        { name: "stems/storm_thunder_bed.wav", kind: "thunder", seconds: 62.0, seed: 0x2b3c4d5e },
        { name: "stems/dread_sub_drone.wav", kind: "drone", seconds: 56.0, seed: 0x3c4d5e6f },
        { name: "stems/orchard_creaks.wav", kind: "creaks", seconds: 32.0, seed: 0x4d5e6f70 }
      ];

      var entriesMeta = [];
      var blobParts = [];
      var runningOffset = 0;
      var i = 0;

      function nextStem() {
        if (i >= stems.length) {
          return bakeAtlases();
        }
        var def = stems[i];
        var basePct = 5 + (i / stems.length) * 70;
        var spanPct = 70 / stems.length;
        return synthesizeWavStemAsync(def, function (frac) {
          updateLoader(
            basePct + frac * spanPct,
            "Synthesizing " + def.name + " (" + def.seconds.toFixed(0) + "s stereo PCM)..."
          );
        }).then(function (wav) {
          entriesMeta.push({
            name: def.name,
            type: "audio/wav",
            relativeOffset: runningOffset,
            byteLength: wav.byteLength,
            sampleRate: 44100,
            channels: 2,
            bitDepth: 16
          });
          blobParts.push(wav.header, wav.body);
          runningOffset += wav.byteLength;
          i += 1;
          return nextStem();
        });
      }

      function bakeAtlases() {
        updateLoader(80, "Baking 1024x1024 albedo texture atlas (32-bit BMP)...");
        return new Promise(function (resolve) {
          window.setTimeout(function () {
            var albedoBmp = canvasToBmpBytes(bakeAtlasCanvas("albedo"));
            entriesMeta.push({
              name: "atlases/ps1_albedo_atlas.bmp",
              type: "image/bmp",
              relativeOffset: runningOffset,
              byteLength: albedoBmp.byteLength,
              width: 1024,
              height: 1024
            });
            blobParts.push(albedoBmp);
            runningOffset += albedoBmp.byteLength;

            updateLoader(90, "Baking 1024x1024 Sobel normal atlas (32-bit BMP)...");
            window.setTimeout(function () {
              var normalBmp = canvasToBmpBytes(bakeAtlasCanvas("normal"));
              entriesMeta.push({
                name: "atlases/ps1_normal_atlas.bmp",
                type: "image/bmp",
                relativeOffset: runningOffset,
                byteLength: normalBmp.byteLength,
                width: 1024,
                height: 1024
              });
              blobParts.push(normalBmp);
              runningOffset += normalBmp.byteLength;

              resolve(finalizePack());
            }, 0);
          }, 0);
        });
      }

      function finalizePack() {
        updateLoader(96, "Writing POAP manifest and packaging binary...");
        var manifestObj = {
          format: "POAP",
          version: 1,
          game: "PALE ORCHARD",
          createdAt: new Date().toISOString(),
          textures: TEXTURE_KEYS,
          entries: entriesMeta
        };
        var manifestStr = JSON.stringify(manifestObj);
        var manifestBytes = new Uint8Array(manifestStr.length);
        for (var m = 0; m < manifestStr.length; m++) {
          manifestBytes[m] = manifestStr.charCodeAt(m) & 0xff;
        }

        var headerBuf = new ArrayBuffer(64);
        var hdv = new DataView(headerBuf);
        var totalPackBytes = 64 + manifestBytes.byteLength + runningOffset;
        writeAscii(hdv, 0, "POAP");
        hdv.setUint32(4, 1, true);
        hdv.setUint32(8, entriesMeta.length, true);
        hdv.setUint32(12, manifestBytes.byteLength, true);
        hdv.setUint32(16, totalPackBytes, true);
        hdv.setUint32(20, fnv1a32(manifestBytes), true);

        var allParts = [new Uint8Array(headerBuf), manifestBytes].concat(blobParts);
        var blob = new Blob(allParts, { type: "application/octet-stream" });

        // Trigger clean local download (skip only if explicitly headless)
        if (!cfg.noDownload) {
          var url = URL.createObjectURL(blob);
          var link = document.createElement("a");
          link.href = url;
          link.download = filename;
          link.style.display = "none";
          document.body.appendChild(link);
          link.click();
          window.setTimeout(function () {
            if (link.parentNode) link.parentNode.removeChild(link);
            URL.revokeObjectURL(url);
          }, 2500);
        }

        var mb = (blob.size / (1024 * 1024)).toFixed(2);
        updateLoader(100, "Downloaded " + filename + " (" + mb + " MiB)", "ASSET PACK READY");
        window.setTimeout(hideLoader, 900);

        if (window.PaleOrchardUI && typeof window.PaleOrchardUI.showToast === "function") {
          window.PaleOrchardUI.showToast("Exported " + filename + " (" + mb + " MiB).");
        }

        return {
          filename: filename,
          bytes: blob.size,
          megabytes: Number(mb),
          entries: entriesMeta
        };
      }

      return nextStem();
    });
  }

  function parseOfflineAssetPackHeader(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 64) {
      throw new Error("Invalid POAP buffer: too small.");
    }
    var dv = new DataView(arrayBuffer);
    var magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== "POAP") {
      throw new Error("Invalid POAP magic header.");
    }
    var manifestLen = dv.getUint32(12, true);
    var manifestBytes = new Uint8Array(arrayBuffer, 64, manifestLen);
    var expectedHash = dv.getUint32(20, true);
    var actualHash = fnv1a32(manifestBytes);
    var text = "";
    for (var i = 0; i < manifestBytes.length; i++) {
      text += String.fromCharCode(manifestBytes[i]);
    }
    return {
      version: dv.getUint32(4, true),
      entryCount: dv.getUint32(8, true),
      totalBytes: dv.getUint32(16, true),
      checksumValid: expectedHash === actualHash,
      manifest: JSON.parse(text)
    };
  }

  /* ========================================================================
     PS1 GEOMETRY UTILITY
     ======================================================================== */
  function jitterGeometryVertices(geometry, amount, seed) {
    if (!geometry || !geometry.attributes || !geometry.attributes.position) return geometry;
    var rng = createRng(seed || 199899);
    var pos = geometry.attributes.position;
    var amt = typeof amount === "number" ? amount : 0.03;
    for (var i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) + (rng() - 0.5) * amt,
        pos.getY(i) + (rng() - 0.5) * amt,
        pos.getZ(i) + (rng() - 0.5) * amt
      );
    }
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
    return geometry;
  }

  /* ========================================================================
     DEV SHORTCUT (Ctrl+Shift+U) & THREE.JS AUTO-BIND
     ======================================================================== */
  document.addEventListener("keydown", function (e) {
    var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea") return;

    if (e.ctrlKey && e.shiftKey && String(e.key || "").toLowerCase() === "u") {
      e.preventDefault();
      var msg = "Generate and download pale_orchard_assets.bin (~45 MiB uncompressed WAV stems + 1024x1024 BMP texture/normal atlases)?";
      if (window.PaleOrchardUI && typeof window.PaleOrchardUI.openConfirm === "function") {
        window.PaleOrchardUI.openConfirm("EXPORT OFFLINE ASSET PACK", msg, "EXPORT ~45MB", function () {
          exportOfflineAssetPack();
        });
      } else {
        exportOfflineAssetPack();
      }
    }
  });

  window.addEventListener("paleorchard:three-ready", function () {
    bindThreeTextures();
  });

  /* Public API */
  window.exportOfflineAssetPack = exportOfflineAssetPack;
  window.PaleOrchardAssets = {
    TEXTURE_KEYS: TEXTURE_KEYS.slice(),
    generateAll: generateAll,
    generateAllAsync: generateAllAsync,
    bindThreeTextures: bindThreeTextures,
    getTextureBundle: function (key) {
      if (!bundles[key] && GENERATORS[key]) {
        bundles[key] = GENERATORS[key]();
      }
      bindBundleToThree(key);
      return bundles[key] || null;
    },
    getMaterial: createPS1Material,
    jitterGeometryVertices: jitterGeometryVertices,
    exportOfflineAssetPack: exportOfflineAssetPack,
    parseOfflineAssetPackHeader: parseOfflineAssetPackHeader,
    isReady: function () { return ready; }
  };

  /* Kick off fast non-blocking texture generation on load */
  document.addEventListener("DOMContentLoaded", function () {
    generateAllAsync({ showProgress: true });
  });
})();
