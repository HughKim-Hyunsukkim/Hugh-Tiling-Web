(function () {
  'use strict';

  /* =========================================================
     Canvas stack — Photoshop-style layer architecture
     ─────────────────────────────────────────────────────────
     bgCanvas       — original photo buffer (never modified)
     furnitureCanvas— pre-extracted furniture pixels (offscreen)
     compositeCanvas— final blended result (guide-free)
     simCanvas      — display: shows compositeCanvas or bgCanvas
     overlayCanvas  — ephemeral guides only (pointer-events:none)
  ========================================================= */
  const simCanvas     = document.getElementById('simCanvas');
  const simCtx        = simCanvas.getContext('2d');
  const overlayCanvas = document.getElementById('overlayCanvas');
  const oCtx          = overlayCanvas.getContext('2d');

  const MAX_CW = 1000, MAX_CH = 700;
  let CW = 900, CH = 560;

  // Offscreen buffers
  const bgCanvas = document.createElement('canvas');
  const bgCtx    = bgCanvas.getContext('2d');
  let furnitureCanvas = null;   // Layer: furniture pixels, pre-extracted

  function resizeCanvases(w, h) {
    CW = w; CH = h;
    simCanvas.width     = CW; simCanvas.height     = CH;
    overlayCanvas.width = CW; overlayCanvas.height = CH;
    bgCanvas.width      = CW; bgCanvas.height      = CH;
  }
  resizeCanvases(CW, CH);

  /* =========================================================
     Application state
  ========================================================= */
  let bgImage = null, bgLoaded = false;

  let tileOffCanvas  = null;   // tile texture buffer
  let stoneOffCanvas = null;   // 2×2 stone texture (wrap-safe)
  let tileNatW = 0, tileNatH = 0;

  // Tile ROI polygon
  let pts             = [];
  let isPolygonClosed = false;
  let compositeCanvas = null;

  // Furniture foreground polygon
  let fgPts    = [];
  let fgClosed = false;
  let fgMode   = false;

  // Snap indicator (mousemove → overlayCanvas only)
  let snapPos = null;

  // Tile / pattern parameters
  let tileWidthMm     = 600;
  let tileHeightMm    = 600;
  let wallRealWidthMm = 3000;
  let groutMm         = 2;
  let groutColor      = '#666666';
  let materialMode    = 'tile';
  let stoneOffX       = Math.random();
  let stoneOffY       = Math.random();

  /* =========================================================
     Coordinate helper — mouse & touch unified
  ========================================================= */
  function getCanvasPos(e) {
    const rect = simCanvas.getBoundingClientRect();
    const src  = e.touches        ? e.touches[0]
               : e.changedTouches ? e.changedTouches[0]
               : e;
    return [
      (src.clientX - rect.left) * (CW / rect.width),
      (src.clientY - rect.top)  * (CH / rect.height),
    ];
  }

  /* =========================================================
     UI helpers
  ========================================================= */
  function toggleTileControls() {
    const wrap  = document.getElementById('tileOnlyControls');
    const label = document.getElementById('tileInputLabel');
    if (!wrap) return;
    wrap.style.display = materialMode === 'stone' ? 'none' : '';
    if (label) label.textContent =
      materialMode === 'stone' ? '2. Stone 텍스처 사진' : '2. 타일 사진 (샘플)';
  }

  function setFgMode(on) {
    fgMode  = on;
    snapPos = null;
    document.getElementById('fgMaskBtn')?.classList.toggle('btn--fg-active', on);
    document.getElementById('fgMaskHint')?.classList.toggle('sim-erase-hint--on', on);
    draw();
  }

  /* =========================================================
     Furniture canvas — pre-extracted layer
     ─────────────────────────────────────────────────────────
     Built ONCE when the furniture polygon is closed.
     Stores only the bgCanvas pixels inside fgPts, clipped.
     In compositeCanvas this layer is drawn source-over
     so it always sits above the tile layer (Layer 2 > Layer 1).
  ========================================================= */
  function buildFurnitureCanvas() {
    if (!bgLoaded || !fgClosed || fgPts.length < 3) {
      furnitureCanvas = null;
      return;
    }

    furnitureCanvas        = document.createElement('canvas');
    furnitureCanvas.width  = CW;
    furnitureCanvas.height = CH;
    const fc = furnitureCanvas.getContext('2d');

    // Clip to furniture polygon, draw original background pixels
    fc.save();
    fc.beginPath();
    fc.moveTo(fgPts[0][0], fgPts[0][1]);
    for (let i = 1; i < fgPts.length; i++) fc.lineTo(fgPts[i][0], fgPts[i][1]);
    fc.closePath();
    fc.clip();
    fc.drawImage(bgCanvas, 0, 0);   // GPU path: no pixel loops
    fc.restore();
  }

  /* =========================================================
     Polygon management
  ========================================================= */
  function closePolygon() {
    if (pts.length < 3) return;
    isPolygonClosed = true;
    snapPos = null;
    computeComposite();
    draw();
  }

  function clearPolygon() {
    pts = []; isPolygonClosed = false; compositeCanvas = null; snapPos = null;
    draw(); updateTileCount();
  }

  function paramChanged() {
    if (isPolygonClosed) { computeComposite(); draw(); }
    else                 { updateTileCount(); }
  }

  function closeFgPolygon() {
    if (fgPts.length < 3) return;
    fgClosed = true;
    snapPos  = null;
    buildFurnitureCanvas();        // pre-extract furniture pixels into buffer
    setFgMode(false);              // deactivate fg draw mode
    if (isPolygonClosed) computeComposite();
    draw();
  }

  function clearFgPolygon() {
    fgPts = []; fgClosed = false; furnitureCanvas = null; snapPos = null;
    if (isPolygonClosed) computeComposite();
    draw();
  }

  /* =========================================================
     Composite computation  (runs ONCE per polygon finalize)
     ─────────────────────────────────────────────────────────
     Layer 0 — bgCanvas          (original photo: lighting & shadows)
     Layer 1 — maskedTile        (tile pattern × multiply blend)
                                  Auto-perspective when exactly 4 pts.
     Layer 2 — furnitureCanvas   (pre-extracted furniture, source-over)
                                  ALWAYS drawn on top → tiles recede behind.

     ZERO getImageData calls. GPU compositing only.
     compositeCanvas is architecturally impossible to contain guide data.
  ========================================================= */
  function buildComposite() {
    if (!bgLoaded || pts.length < 3) return null;

    // ── Layer 0 setup: tile/stone pattern ─────────────────
    let patCanvas = materialMode === 'stone'
      ? buildStonePattern()
      : buildTilePatternGPU();

    // ── Auto-perspective for 4-point quads ────────────────
    // Exactly 4 pts → sort TL/TR/BR/BL → apply homography warp.
    // 3 pts or 5+ pts → standard flat fill (no perspective).
    if (pts.length === 4) {
      patCanvas = warpPerspective(patCanvas, sortQuad(pts), pts);
    }

    // ── destination-in mask: cut pattern to polygon shape ─
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = CW; maskCanvas.height = CH;
    const mc = maskCanvas.getContext('2d');
    mc.fillStyle = '#fff';
    mc.beginPath();
    mc.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) mc.lineTo(pts[i][0], pts[i][1]);
    mc.closePath();
    mc.fill();

    const maskedTile = document.createElement('canvas');
    maskedTile.width = CW; maskedTile.height = CH;
    const mt = maskedTile.getContext('2d');
    mt.drawImage(patCanvas, 0, 0);
    mt.globalCompositeOperation = 'destination-in';
    mt.drawImage(maskCanvas, 0, 0);

    // ── Assemble layers ───────────────────────────────────
    const out = document.createElement('canvas');
    out.width = CW; out.height = CH;
    const oc  = out.getContext('2d');

    // Layer 0: original background (preserves room lighting & shadows)
    oc.drawImage(bgCanvas, 0, 0);

    // Layer 1: tile pattern — multiply blend so tiles absorb room lighting
    oc.globalCompositeOperation = 'multiply';
    oc.drawImage(maskedTile, 0, 0);
    oc.globalCompositeOperation = 'source-over';

    // Layer 2: furniture — source-over on top, tiles recede behind naturally
    if (furnitureCanvas) {
      oc.drawImage(furnitureCanvas, 0, 0);
    }

    return out;
  }

  function computeComposite() {
    compositeCanvas = buildComposite();
    updateTileCount();
  }

  /* =========================================================
     buildResultCanvas — called by Save button ONLY.
     Rebuilds composite from scratch → 100% guide-free export.
     Saved as JPEG quality 1.0 (maximum).
  ========================================================= */
  function buildResultCanvas() {
    if (!bgLoaded) return null;
    if (pts.length < 3) return bgCanvas;
    return buildComposite();
  }

  /* =========================================================
     buildTilePatternGPU
     ─────────────────────────────────────────────────────────
     Uses ctx.createPattern() so the browser tiles the texture
     on the GPU. One cell canvas + one fillRect = zero JS loops.
     All 4 input values (tileW, tileH, groutMm, groutColor)
     are read fresh on every call → instant UI reflection.
  ========================================================= */
  function buildTilePatternGPU() {
    const patCanvas = document.createElement('canvas');
    patCanvas.width = CW; patCanvas.height = CH;
    const pc = patCanvas.getContext('2d');

    if (!tileOffCanvas) {
      // Checkerboard placeholder when no tile image is loaded
      pc.fillStyle = '#d0d0d0';
      for (let y = 0; y < CH; y += 40)
        for (let x = 0; x < CW; x += 40)
          if ((Math.floor(x/40) + Math.floor(y/40)) % 2 === 0)
            pc.fillRect(x, y, 40, 40);
      return patCanvas;
    }

    // Scale from real-world mm to canvas pixels
    const xs       = pts.map(p => p[0]);
    const polyW    = Math.max(...xs) - Math.min(...xs) || CW;
    const pixPerMm = polyW / wallRealWidthMm;        // ← wallRealWidth input
    const tileW    = Math.max(4, Math.round(tileWidthMm  * pixPerMm));  // ← tileWidth input
    const tileH    = Math.max(4, Math.round(tileHeightMm * pixPerMm));  // ← tileHeight input
    const gFlat    = Math.max(0, Math.round(groutMm * pixPerMm));       // ← groutInput

    // One tile cell = grout background + texture on top
    const cell = document.createElement('canvas');
    cell.width  = tileW + gFlat;
    cell.height = tileH + gFlat;
    const cc = cell.getContext('2d');
    cc.fillStyle = groutColor;                       // ← groutColorInput
    cc.fillRect(0, 0, cell.width, cell.height);
    cc.drawImage(tileOffCanvas, 0, 0, tileW, tileH);

    // GPU-native tiling: browser handles all repetition internally
    const pat = pc.createPattern(cell, 'repeat');
    if (pat) { pc.fillStyle = pat; pc.fillRect(0, 0, CW, CH); }
    return patCanvas;
  }

  /* =========================================================
     buildStonePattern
  ========================================================= */
  function buildStonePattern() {
    const patCanvas = document.createElement('canvas');
    patCanvas.width = CW; patCanvas.height = CH;
    const pc = patCanvas.getContext('2d');

    if (!stoneOffCanvas || tileNatW === 0) {
      pc.fillStyle = '#9a9a9a'; pc.fillRect(0, 0, CW, CH);
      return patCanvas;
    }

    const xs   = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const minX = Math.min(...xs),    minY = Math.min(...ys);
    const polyW = (Math.max(...xs) - minX) || CW;
    const polyH = (Math.max(...ys) - minY) || CH;
    pc.drawImage(stoneOffCanvas,
      stoneOffX * tileNatW, stoneOffY * tileNatH,
      tileNatW,             tileNatH,
      minX,                 minY,
      polyW,                polyH);
    return patCanvas;
  }

  /* =========================================================
     Perspective helpers
  ========================================================= */
  // Sort 4 arbitrary pts into [TL, TR, BR, BL] regardless of click order
  function sortQuad(p4) {
    let tl = p4[0], tr = p4[0], br = p4[0], bl = p4[0];
    for (const p of p4) {
      if (p[0]+p[1] < tl[0]+tl[1]) tl = p;
      if (p[0]-p[1] > tr[0]-tr[1]) tr = p;
      if (p[0]+p[1] > br[0]+br[1]) br = p;
      if (p[0]-p[1] < bl[0]-bl[1]) bl = p;
    }
    return [tl, tr, br, bl];
  }

  function warpPerspective(patCanvas, dstQuad, clipPoly) {
    const res = document.createElement('canvas');
    res.width = CW; res.height = CH;
    const rc  = res.getContext('2d');
    const H   = computeHomography([[0,0],[CW,0],[CW,CH],[0,CH]], dstQuad);
    const N   = 10;   // 10×10 grid = 200 triangles — smooth quality, fast

    rc.save();
    rc.beginPath();
    rc.moveTo(clipPoly[0][0], clipPoly[0][1]);
    for (let i = 1; i < clipPoly.length; i++) rc.lineTo(clipPoly[i][0], clipPoly[i][1]);
    rc.closePath(); rc.clip();

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const u0=(i/N)*CW, u1=((i+1)/N)*CW;
        const v0=(j/N)*CH, v1=((j+1)/N)*CH;
        const ctl=applyH(H,u0,v0), ctr=applyH(H,u1,v0);
        const cbr=applyH(H,u1,v1), cbl=applyH(H,u0,v1);
        drawTri(rc,patCanvas,[[u0,v0],[u1,v0],[u0,v1]],[ctl,ctr,cbl]);
        drawTri(rc,patCanvas,[[u1,v0],[u1,v1],[u0,v1]],[ctr,cbr,cbl]);
      }
    }
    rc.restore();
    return res;
  }

  function computeHomography(src, dst) {
    const A=[], b=[];
    for (let i=0; i<4; i++) {
      const [sx,sy]=src[i], [dx,dy]=dst[i];
      A.push([sx,sy,1,0,0,0,-dx*sx,-dx*sy]); b.push(dx);
      A.push([0,0,0,sx,sy,1,-dy*sx,-dy*sy]); b.push(dy);
    }
    const h = gaussElim(A, b);
    return [[h[0],h[1],h[2]],[h[3],h[4],h[5]],[h[6],h[7],1]];
  }

  function applyH(H, x, y) {
    const d = H[2][0]*x + H[2][1]*y + H[2][2];
    return [(H[0][0]*x+H[0][1]*y+H[0][2])/d, (H[1][0]*x+H[1][1]*y+H[1][2])/d];
  }

  function affine3(s, d) {
    const [x1,y1]=s[0],[x2,y2]=s[1],[x3,y3]=s[2];
    const [X1,Y1]=d[0],[X2,Y2]=d[1],[X3,Y3]=d[2];
    const dn=(x1-x3)*(y2-y3)-(x2-x3)*(y1-y3);
    if (Math.abs(dn)<1e-10) return null;
    const a=((X1-X3)*(y2-y3)-(X2-X3)*(y1-y3))/dn;
    const b=((Y1-Y3)*(y2-y3)-(Y2-Y3)*(y1-y3))/dn;
    const c=((X2-X3)*(x1-x3)-(X1-X3)*(x2-x3))/dn;
    const dd=((Y2-Y3)*(x1-x3)-(Y1-Y3)*(x2-x3))/dn;
    return {a,b,c,d:dd,e:X1-a*x1-c*y1,f:Y1-b*x1-dd*y1};
  }

  function drawTri(ctx, src, sp, dp) {
    const T = affine3(sp, dp); if (!T) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dp[0][0],dp[0][1]);
    ctx.lineTo(dp[1][0],dp[1][1]);
    ctx.lineTo(dp[2][0],dp[2][1]);
    ctx.closePath(); ctx.clip();
    ctx.setTransform(T.a,T.b,T.c,T.d,T.e,T.f);
    ctx.drawImage(src,0,0);
    ctx.restore();
  }

  /* =========================================================
     Event listeners — all inputs wired to paramChanged()
     so tile pattern updates immediately on every keystroke.
  ========================================================= */

  // Background image upload
  document.getElementById('bgInput').addEventListener('change', (e) => {
    const file = e.target.files[0]; if (!file) return;
    const img  = new Image();
    img.onload = () => {
      const ratio = img.width / img.height;
      let w = Math.min(img.width, MAX_CW), h = Math.round(w / ratio);
      if (h > MAX_CH) { h = MAX_CH; w = Math.round(h * ratio); }
      resizeCanvases(w, h);
      clearPolygon(); clearFgPolygon();
      bgImage = img; bgLoaded = true;
      bgCtx.clearRect(0, 0, CW, CH);
      bgCtx.drawImage(img, 0, 0, CW, CH);
      draw();
    };
    img.src = URL.createObjectURL(file);
  });

  // Tile / stone texture upload
  document.getElementById('tileInput').addEventListener('change', (e) => {
    const file = e.target.files[0]; if (!file) return;
    const img  = new Image();
    img.onload = () => {
      tileNatW = img.width; tileNatH = img.height;

      tileOffCanvas = document.createElement('canvas');
      tileOffCanvas.width  = tileNatW;
      tileOffCanvas.height = tileNatH;
      tileOffCanvas.getContext('2d').drawImage(img, 0, 0);

      stoneOffCanvas = document.createElement('canvas');
      stoneOffCanvas.width  = tileNatW * 2;
      stoneOffCanvas.height = tileNatH * 2;
      const soc = stoneOffCanvas.getContext('2d');
      soc.drawImage(img, 0,        0       );
      soc.drawImage(img, tileNatW, 0       );
      soc.drawImage(img, 0,        tileNatH);
      soc.drawImage(img, tileNatW, tileNatH);

      stoneOffX = Math.random(); stoneOffY = Math.random();
      paramChanged();
    };
    img.src = URL.createObjectURL(file);
  });

  // Tile size inputs → immediate pattern refresh
  document.getElementById('tileWidth').addEventListener('input', (e) => {
    tileWidthMm = Math.max(1, parseFloat(e.target.value) || 600);
    paramChanged();
  });
  document.getElementById('tileHeight').addEventListener('input', (e) => {
    tileHeightMm = Math.max(1, parseFloat(e.target.value) || 600);
    paramChanged();
  });

  // Wall real-world width → recalculates pixel-per-mm scale
  document.getElementById('wallRealWidth').addEventListener('input', (e) => {
    wallRealWidthMm = Math.max(1, parseFloat(e.target.value) || 3000);
    paramChanged();
  });

  // Grout gap → immediate pattern refresh
  document.getElementById('groutInput').addEventListener('input', (e) => {
    groutMm = Math.max(0, parseFloat(e.target.value) || 0);
    paramChanged();
  });

  // Grout color picker → immediate pattern refresh
  const groutColorEl = document.getElementById('groutColorInput');
  if (groutColorEl) {
    groutColorEl.addEventListener('input', (e) => {
      groutColor = e.target.value;
      const lbl = document.getElementById('groutColorHex');
      if (lbl) lbl.textContent = groutColor;
      paramChanged();
    });
  }

  // Material type
  document.getElementById('materialType').addEventListener('change', (e) => {
    materialMode = e.target.value;
    toggleTileControls();
    paramChanged();
  });

  // Furniture mask button
  document.getElementById('fgMaskBtn')?.addEventListener('click', () => {
    if (!bgLoaded) { alert('먼저 공간 사진(배경)을 업로드해주세요.'); return; }
    if (fgClosed) {
      if (confirm('가구 마스크를 초기화하시겠습니까?')) clearFgPolygon();
    } else {
      setFgMode(!fgMode);
    }
  });

  // Save — buildResultCanvas() is architecturally 100% guide-free
  document.getElementById('saveBtn').addEventListener('click', () => {
    if (!bgLoaded) { alert('저장할 시뮬레이션이 없습니다.'); return; }
    const result = buildResultCanvas();
    if (!result) return;
    const link = document.createElement('a');
    link.download = 'HUGH-Tiling-Simulation.jpg';
    link.href     = result.toDataURL('image/jpeg', 1.0);
    link.click();
  });

  // Reset
  document.getElementById('resetBtn').addEventListener('click', () => {
    stoneOffX = Math.random(); stoneOffY = Math.random();
    if (bgImage) {
      bgCtx.clearRect(0, 0, CW, CH);
      bgCtx.drawImage(bgImage, 0, 0, CW, CH);
    }
    setFgMode(false);
    clearPolygon();
    clearFgPolygon();
  });

  /* =========================================================
     Pointer / touch events
  ========================================================= */
  function onPointerDown(cx, cy) {
    // ── Furniture polygon drawing mode ────────────────────
    if (fgMode) {
      if (!fgClosed) {
        if (fgPts.length >= 3 && Math.hypot(cx-fgPts[0][0], cy-fgPts[0][1]) < 20) {
          closeFgPolygon(); return;
        }
        fgPts.push([cx, cy]); draw();
      }
      return;
    }

    // ── Tile polygon drawing mode ─────────────────────────
    if (!bgLoaded) { alert('먼저 공간 사진(배경)을 업로드해주세요!'); return; }
    if (isPolygonClosed) return;

    if (pts.length >= 3 && Math.hypot(cx-pts[0][0], cy-pts[0][1]) < 20) {
      closePolygon(); return;
    }
    pts.push([cx, cy]); draw();
  }

  simCanvas.addEventListener('click', (e) => {
    const [cx, cy] = getCanvasPos(e);
    onPointerDown(cx, cy);
  });

  simCanvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const [cx, cy] = getCanvasPos(e);
    onPointerDown(cx, cy);
  }, { passive: false });

  // Mousemove: snap indicator on overlayCanvas only (no simCanvas touch)
  simCanvas.addEventListener('mousemove', (e) => {
    const [cx, cy]  = getCanvasPos(e);
    const activePts = fgMode ? fgPts : pts;
    const isClosed  = fgMode ? fgClosed : isPolygonClosed;

    if (activePts.length >= 3 && !isClosed) {
      const [fx, fy] = activePts[0];
      const newSnap  = Math.hypot(cx-fx, cy-fy) < 20
        ? { x: fx, y: fy, fg: fgMode } : null;
      if (JSON.stringify(newSnap) !== JSON.stringify(snapPos)) {
        snapPos = newSnap;
        drawGuides();
      }
    } else if (snapPos !== null) {
      snapPos = null;
      drawGuides();
    }
  });

  /* =========================================================
     Keyboard shortcuts
  ========================================================= */
  document.addEventListener('keydown', (e) => {
    if (fgMode) {
      if (e.key === 'Enter'     && fgPts.length >= 3) closeFgPolygon();
      if (e.key === 'Escape')                         setFgMode(false);
      if (e.key === 'Backspace' && fgPts.length > 0)  { fgPts.pop(); draw(); }
      return;
    }
    if (e.key === 'Enter'     && !isPolygonClosed && pts.length >= 3) closePolygon();
    if (e.key === 'Escape')                                           clearPolygon();
    if (e.key === 'Backspace' && !isPolygonClosed && pts.length > 0) { pts.pop(); draw(); }
  });

  /* =========================================================
     drawMain — simCanvas receives ONLY clean pixels.
     Guide geometry cannot exist here by design.
  ========================================================= */
  function drawMain() {
    simCtx.clearRect(0, 0, CW, CH);
    if (bgLoaded) {
      simCtx.drawImage(compositeCanvas || bgCanvas, 0, 0);
    } else {
      simCtx.fillStyle = '#e8edf2';
      simCtx.fillRect(0, 0, CW, CH);
      simCtx.fillStyle = '#8a9ab0';
      simCtx.font = '16px sans-serif';
      simCtx.textAlign = 'center'; simCtx.textBaseline = 'middle';
      simCtx.fillText('공간 사진을 업로드하면 여기에 표시됩니다', CW/2, CH/2 - 20);
      simCtx.font = '13px sans-serif'; simCtx.fillStyle = '#b0bec5';
      simCtx.fillText('← Upload a room photo to begin', CW/2, CH/2 + 10);
      simCtx.textBaseline = 'alphabetic';
    }
  }

  /* =========================================================
     drawGuides — overlayCanvas ONLY.
     oCtx.clearRect() is called first on every invocation,
     so guide residue is architecturally impossible.
  ========================================================= */
  function drawGuides() {
    oCtx.clearRect(0, 0, CW, CH);   // total pixel wipe

    // Tile polygon
    if (!isPolygonClosed && pts.length > 0) {
      drawPolyOpen(pts, '#1A6FBF', 'rgba(220,50,50,0.9)', false);
    } else if (isPolygonClosed && pts.length > 0) {
      drawPolyClosed(pts, 'rgba(26,111,191,0.35)');
    }

    // Furniture polygon
    if (!fgClosed && fgPts.length > 0) {
      drawPolyOpen(fgPts, 'rgba(255,140,0,0.9)', 'rgba(255,140,0,0.9)', true);
    } else if (fgClosed && fgPts.length > 0) {
      drawPolyClosed(fgPts, 'rgba(255,140,0,0.35)');
    }

    // Snap circle
    if (snapPos) {
      oCtx.save();
      oCtx.strokeStyle = snapPos.fg ? 'rgba(255,140,0,0.95)' : '#1A6FBF';
      oCtx.lineWidth = 2.5; oCtx.setLineDash([]);
      oCtx.beginPath(); oCtx.arc(snapPos.x, snapPos.y, 22, 0, Math.PI*2);
      oCtx.stroke();
      oCtx.restore();
    }
  }

  function drawPolyOpen(points, firstColor, lineColor, isFg) {
    oCtx.save();

    // Dashed connector line
    if (points.length > 1) {
      oCtx.strokeStyle = lineColor; oCtx.lineWidth = 1.8; oCtx.setLineDash([7,4]);
      oCtx.beginPath(); oCtx.moveTo(points[0][0], points[0][1]);
      for (let i=1;i<points.length;i++) oCtx.lineTo(points[i][0], points[i][1]);
      oCtx.stroke();
    }

    // Numbered vertex dots
    oCtx.setLineDash([]);
    points.forEach(([x,y], i) => {
      oCtx.beginPath(); oCtx.arc(x, y, i===0?9:7, 0, Math.PI*2);
      oCtx.fillStyle = i===0 ? firstColor : lineColor; oCtx.fill();
      oCtx.strokeStyle='#fff'; oCtx.lineWidth=2; oCtx.stroke();
      oCtx.fillStyle='#fff';
      oCtx.font=`bold ${i===0?11:10}px sans-serif`;
      oCtx.textAlign='center'; oCtx.textBaseline='middle';
      oCtx.fillText(i===0 ? '●' : i+1, x, y);
    });
    oCtx.textBaseline = 'alphabetic';

    // "4 pts detected" badge for auto-perspective hint
    if (!isFg && points.length === 4) {
      const label = '✦ 4점 감지 — 원근감 자동 적용';
      oCtx.font = 'bold 12px sans-serif'; oCtx.textAlign = 'center';
      const tw = oCtx.measureText(label).width;
      oCtx.fillStyle = 'rgba(26,111,191,0.88)';
      roundRect(oCtx, CW/2-tw/2-14, 12, tw+28, 28, 7);
      oCtx.fill();
      oCtx.fillStyle='#fff'; oCtx.textBaseline='middle';
      oCtx.fillText(label, CW/2, 26);
      oCtx.textBaseline='alphabetic';
    }

    // Bottom hint bar
    const hint = isFg
      ? `가구 꼭짓점 ${points.length}개 — Enter: 완료  /  Backspace: 되돌리기  /  Esc: 취소`
      : `꼭짓점 ${points.length}개 — Enter: 완료  /  Backspace: 되돌리기  /  Esc: 초기화`;
    oCtx.font='12px sans-serif'; oCtx.textAlign='center';
    const tw2 = oCtx.measureText(hint).width;
    oCtx.fillStyle='rgba(0,0,0,0.55)';
    oCtx.fillRect(CW/2-tw2/2-10, CH-32, tw2+20, 24);
    oCtx.fillStyle='rgba(255,255,255,0.92)';
    oCtx.textBaseline='bottom';
    oCtx.fillText(hint, CW/2, CH-10);
    oCtx.textBaseline='alphabetic';
    oCtx.restore();
  }

  function drawPolyClosed(points, color) {
    oCtx.save();
    oCtx.strokeStyle=color; oCtx.lineWidth=1.5; oCtx.setLineDash([5,4]);
    oCtx.beginPath(); oCtx.moveTo(points[0][0], points[0][1]);
    for (let i=1;i<points.length;i++) oCtx.lineTo(points[i][0], points[i][1]);
    oCtx.closePath(); oCtx.stroke();
    oCtx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x+r,y);
    ctx.lineTo(x+w-r,y); ctx.arcTo(x+w,y,  x+w,y+r,  r);
    ctx.lineTo(x+w,y+h-r); ctx.arcTo(x+w,y+h,x+w-r,y+h,r);
    ctx.lineTo(x+r,y+h); ctx.arcTo(x,y+h,x,y+h-r,r);
    ctx.lineTo(x,y+r);   ctx.arcTo(x,y,  x+r,y,  r);
    ctx.closePath();
  }

  /* =========================================================
     Main render
  ========================================================= */
  function draw() {
    drawMain();     // simCanvas: clean composite / bg only
    drawGuides();   // overlayCanvas: guides only (always wiped first)
    updateTileCount();
  }

  /* =========================================================
     Tile / area count — Shoelace formula
  ========================================================= */
  function updateTileCount() {
    const el = document.getElementById('tileCountDisplay');
    if (!el) return;
    if (pts.length < 3) { el.textContent = ''; return; }

    const px2      = polygonArea(pts);
    const xs       = pts.map(p => p[0]);
    const polyW    = Math.max(...xs) - Math.min(...xs) || 1;
    const pixPerMm = polyW / wallRealWidthMm;
    const areaM2   = px2 / (pixPerMm * pixPerMm) / 1e6;

    if (materialMode === 'stone') {
      el.textContent = `필요한 면적: 약 ${(areaM2*1.1).toFixed(2)} m² (여유 10% 포함)`;
    } else {
      if (tileWidthMm < 1 || tileHeightMm < 1) { el.textContent = ''; return; }
      const tileAreaM2 = (tileWidthMm/1000) * (tileHeightMm/1000);
      el.textContent   = `필요한 타일: 약 ${Math.ceil((areaM2/tileAreaM2)*1.1)}장 (여유 10% 포함)`;
    }
  }

  function polygonArea(pts) {
    let a = 0;
    for (let i=0; i<pts.length; i++) {
      const j = (i+1) % pts.length;
      a += pts[i][0]*pts[j][1] - pts[j][0]*pts[i][1];
    }
    return Math.abs(a) / 2;
  }

  /* =========================================================
     Gaussian elimination (used by computeHomography)
  ========================================================= */
  function gaussElim(A, b) {
    const n = b.length, M = A.map((r,i) => [...r, b[i]]);
    for (let col=0; col<n; col++) {
      let mx = col;
      for (let r=col+1;r<n;r++) if (Math.abs(M[r][col])>Math.abs(M[mx][col])) mx=r;
      [M[col],M[mx]]=[M[mx],M[col]];
      for (let r=col+1;r<n;r++) {
        const f=M[r][col]/M[col][col];
        for (let j=col;j<=n;j++) M[r][j]-=f*M[col][j];
      }
    }
    const x=new Array(n).fill(0);
    for (let i=n-1;i>=0;i--) {
      x[i]=M[i][n]/M[i][i];
      for (let j=i+1;j<n;j++) x[i]-=(M[i][j]/M[i][i])*x[j];
    }
    return x;
  }

  /* =========================================================
     Boot
  ========================================================= */
  toggleTileControls();
  draw();
})();
