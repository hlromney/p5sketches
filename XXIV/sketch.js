// Field of irregular balls with tilt gravity — p5.js v2
// The field is a fixed 1262 x 1000 "design space", scaled to fit any device.
//
// - On load the balls are scattered across the whole field, at rest.
// - Desktop: drag the Rotate handle; the field turns and the balls fall "down".
// - Phone: tap "Enable tilt", then tilt the phone; the balls follow real gravity.

const SKETCH_VERSION = "2026-12-27c"; // shown in the browser console, to check which version is live
const SHOW_VERSION_LABEL = false;       // temporary: small label in the corner with version + embedded status

const DESIGN_W = 1262;
const DESIGN_H = 1000;

// ---------- Balls ----------
const MIN_SIZE = 5;          // diameter, design pixels
const MAX_SIZE = 30;
const START_COUNT = 1600;     // balls on screen at the start
const KEEP_FRACTION = 0.5;    // share that stays once they fall (0.5 = half)
const BALL_COUNT = Math.round(START_COUNT * KEEP_FRACTION); // these fall and pile up
const FILLER_COUNT = START_COUNT - BALL_COUNT;              // these vanish when gravity starts
const FILLER_GAP = -2;       // how much fillers may overlap other balls (negative = overlap)
const FADE_FRAMES = 12;       // how long each filler takes to shrink away (60 = 1 second)
const FADE_STAGGER = 15;      // fillers start vanishing at random times within this many frames
const COLLIDE_SCALE = 0.85;   // collision size vs drawn size; < 1 lets edges overlap visually
const LUMPINESS = 0.4;       // 0 = perfect circles, 0.4 = very blobby
const SEED = null;            // null = new random layout every load; a number (e.g. 7) = same layout every time

// ---------- Physics ----------
const GRAVITY = 0.08;         // pull strength
const DAMPING = 0.985;        // 1 = slippery/bouncy, lower = more like sand or honey
const SUBSTEPS = 4;           // more = more stable piles, more CPU
const MAX_SPEED = 6;          // per substep, prevents balls passing through each other
const TILT_START = 0.2;       // phone tilt needed before the balls first start to fall
const SHOW_TEST_BUTTONS = false; // true = show the ← ↙ ↓ ↘ → test row
const SLIDER_COLOR = "#635707";  // color of the rotate slider's line and handle
const SLIDER_GAP = 6;             // space (px) between the bottom of the field and the slider
const CONTROLS_H = 70;           // height reserved for the slider + Reset / tilt row
const BOTTOM_MARGIN = 16;        // minimum space below the controls
const BOTTOM_MARGIN_PHONE = 56;  // same on phones, to stay clear of Safari's address bar
const IS_PHONE = matchMedia("(pointer: coarse)").matches;
// Embedded mode: switches on by itself when the sketch runs inside another page
// (e.g. a Wix embed), so phone visitors can scroll the page past the sketch.
const EMBEDDED = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
const MAX_TILT_DEG = 75;      // gravity never leans more than this from straight down,
                              // so balls can reach the sides but always slide along
                              // the bottom to get there, never straight across the middle
const SETTLE_FRAMES = 90;     // after gravity starts, balls drop straight down this long
                              // (about 1.5 s) before tilt can push them sideways

// ---------- Overlay image (drawn on top of the balls) ----------
const OVERLAY_FILE = "rollrocks-mountains.png"; // stretched to fill the 1262 x 1000 field
// At the start the image covers the balls; once they fall it moves underneath them.
const OVERLAY_SWAP_FRAMES = 30; // how long the swap takes (0 = instant)

// ---------- Look ----------
const BORDER_COLOR = "#776005";
const BORDER_WEIGHT = 1.2;
const PALETTE = ["#977d20", "#828775", "#bfb295", "#bcd2cf", "#98989d", "#dad3b2", "#bac8d0", "#453a09", "#278eff"];
const COLOR_WEIGHTS = [1, 1, 1, 1, 1,1,0.3,0.3, 0.2];
const FIELD_COLOR = "#afa88c";
const BG_COLOR = "#ffffff";

// ---------- State ----------
let balls = [];               // physics balls (the ones that fall)
let fillers = [];             // extra balls that only exist at the start
let drawList = [];            // everything, in a mixed drawing order
let placing = true;           // still scattering balls in
let placeTries = 0;
let fillerTries = 0;
let gravityOn = false;        // stays false until the first rotate / tilt
let gravityFrames = 0;        // frames since gravity started (for the settle-first drop)
let angle = 0;                // current field rotation (radians), eased
let targetAngle = 0;
let tiltG = null;             // gravity from the phone, in screen coordinates
let grid = [], gridCols, gridRows, gridCell;
let placeGrid = [], pgCols, pgRows, pgCell; // used while scattering, so each try only checks neighbours
let overlayImg = null;
let overlayFront = 1;         // 1 = image fully on top of the balls, 0 = fully underneath

// ================================================================

// p5.js v2 has no preload(); images are loaded with await in an async setup()
async function setup() {
  createCanvas(windowWidth, windowHeight);
  console.log("Ball field sketch, version " + SKETCH_VERSION + (EMBEDDED ? " (embedded)" : " (full page)"));
  if (SHOW_VERSION_LABEL) {
    const tag = document.createElement("div");
    tag.textContent = SKETCH_VERSION + " · " + (EMBEDDED ? "embedded" : "full page");
    tag.style.cssText = "position:fixed;left:6px;top:4px;z-index:20;font:11px system-ui,sans-serif;" +
                        "color:#000;opacity:0.5;pointer-events:none;";
    document.body.appendChild(tag);
  }

  try {
    overlayImg = await loadImage(OVERLAY_FILE);
  } catch (e) {
    console.warn("Could not load " + OVERLAY_FILE + " — check the file name and that it's uploaded.");
  }
  if (SEED !== null) {
    randomSeed(SEED);
    noiseSeed(SEED);
  }

  gridCell = MAX_SIZE * COLLIDE_SCALE;           // ≥ largest collision diameter
  gridCols = ceil(DESIGN_W / gridCell);
  gridRows = ceil(DESIGN_H / gridCell);
  for (let i = 0; i < gridCols * gridRows; i++) { grid.push([]); }

  // Scatter grid: a cell is as wide as the biggest possible clash distance
  pgCell = MAX_SIZE + max(FILLER_GAP, 0);
  pgCols = ceil(DESIGN_W / pgCell);
  pgRows = ceil(DESIGN_H / pgCell);
  for (let i = 0; i < pgCols * pgRows; i++) { placeGrid.push([]); }

  setupControls();
}

// ---------- Scattering (spread over a few frames to keep loops short) ----------

function scatter() {
  balls = [];
  fillers = [];
  drawList = [];
  placing = true;
  placeTries = 0;
  fillerTries = 0;
  gravityOn = false;
  gravityFrames = 0;
  overlayFront = 1;
  for (const cellList of placeGrid) { cellList.length = 0; }
}

// Weighted random color: colors with a bigger weight in COLOR_WEIGHTS show up more often
function pickColor() {
  let total = 0;
  for (let i = 0; i < PALETTE.length; i++) { total += COLOR_WEIGHTS[i] ?? 1; }
  let p = random(total);
  for (let i = 0; i < PALETTE.length; i++) {
    p -= COLOR_WEIGHTS[i] ?? 1;
    if (p < 0) return PALETTE[i];
  }
  return PALETTE[0];
}

function makeBall(x, y, r, cr) {
  return {
    x, y, px: x, py: y,         // current and previous position (Verlet)
    r, cr,
    scale: 1,
    col: pickColor(),
    noiseOff: random(1000),
    rot: random(TWO_PI)
  };
}

// Phase 1: physics balls, no real overlap (so they don't explode apart)
// Phase 2: fillers, which may overlap anything
function placeSome(n) {
  if (balls.length < BALL_COUNT && placeTries < 40000) placeBalls(n);
  else if (fillers.length < FILLER_COUNT && fillerTries < 40000) placeFillers(n);
  else {
    placing = false;
    drawList = shuffle(balls.concat(fillers)); // mix them so fillers aren't all on top
  }
  if (placing) drawList = balls.concat(fillers);
}

function placeFillers(n) {
  for (let t = 0; t < n && fillers.length < FILLER_COUNT && fillerTries < 40000; t++, fillerTries++) {
    const r = random(MIN_SIZE, MAX_SIZE) / 2;
    const x = random(r, DESIGN_W - r);
    const y = random(r, DESIGN_H - r);
    if (nearbyClash(x, y, r, true)) continue;
    const f = makeBall(x, y, r, 0);
    f.delay = random(FADE_STAGGER);
    fillers.push(f);
    addToPlaceGrid(f);
  }
}

function addToPlaceGrid(b) {
  const cx = min(floor(b.x / pgCell), pgCols - 1);
  const cy = min(floor(b.y / pgCell), pgRows - 1);
  placeGrid[cy * pgCols + cx].push(b);
}

// Does a new ball at (x, y) clash with anything already placed nearby?
// Fillers may overlap by FILLER_GAP; physics balls must not truly overlap.
function nearbyClash(x, y, r, isFiller) {
  const cr = r * COLLIDE_SCALE;
  const cx = min(floor(x / pgCell), pgCols - 1);
  const cy = min(floor(y / pgCell), pgRows - 1);
  for (let gy = max(cy - 1, 0); gy <= min(cy + 1, pgRows - 1); gy++) {
    for (let gx = max(cx - 1, 0); gx <= min(cx + 1, pgCols - 1); gx++) {
      const list = placeGrid[gy * pgCols + gx];
      for (let k = 0; k < list.length; k++) {
        const b = list[k];
        const m = isFiller ? max(r + b.r + FILLER_GAP, 0) : cr + b.cr;
        const dx = x - b.x, dy = y - b.y;
        if (dx * dx + dy * dy < m * m) return true;
      }
    }
  }
  return false;
}

function placeBalls(n) {
  for (let t = 0; t < n && balls.length < BALL_COUNT && placeTries < 40000; t++, placeTries++) {
    const r = random(MIN_SIZE, MAX_SIZE) / 2;
    const cr = r * COLLIDE_SCALE;
    const x = random(cr, DESIGN_W - cr);
    const y = random(cr, DESIGN_H - cr);

    if (nearbyClash(x, y, r, false)) continue;

    const b = makeBall(x, y, r, cr);
    balls.push(b);
    addToPlaceGrid(b);
  }
}

// Shrink fillers away once gravity has started; drop them when gone
function updateFillers() {
  if (!gravityOn || fillers.length === 0) return;
  for (const f of fillers) {
    if (f.delay > 0) f.delay--;
    else f.scale -= 1 / FADE_FRAMES;
  }
  if (fillers.some(f => f.scale <= 0)) {
    fillers = fillers.filter(f => f.scale > 0);
    drawList = drawList.filter(b => b.scale > 0);
  }
}

// ---------- Gravity direction ----------

// Returns gravity in field coordinates (before rotation), or null if off
function fieldGravity() {
  // Gravity on the screen: from the phone if available, else straight down
  let gx = 0, gy = 1;
  if (tiltG) { gx = tiltG.x; gy = tiltG.y; }

  if (!gravityOn) {
    if (tiltG && Math.hypot(gx, gy) > TILT_START) gravityOn = true;
    else return null;
  }

  // Settle first: drop straight down before any sideways pull
  gravityFrames++;
  if (gravityFrames < SETTLE_FRAMES) {
    return { x: 0, y: max(Math.hypot(gx, gy), 0.5) };
  }

  // The field is drawn rotated by `angle`, so turn screen-down into field space
  const c = cos(angle), s = sin(angle);
  const fx = gx * c + gy * s;
  const fy = -gx * s + gy * c;

  // Limit the lean: measure the angle from the field's "down", cap it, keep the strength
  const strength = Math.hypot(fx, fy);
  const limit = radians(MAX_TILT_DEG);
  const lean = constrain(Math.atan2(fx, fy), -limit, limit);
  return { x: strength * Math.sin(lean), y: strength * Math.cos(lean) };
}

// ---------- Physics ----------

function physicsStep(g) {
  const ax = g.x * GRAVITY, ay = g.y * GRAVITY;
  const gl = Math.hypot(g.x, g.y) || 1;
  const gnx = g.x / gl, gny = g.y / gl;

  // 1. Move (Verlet integration)
  for (const b of balls) {
    let vx = (b.x - b.px) * DAMPING;
    let vy = (b.y - b.py) * DAMPING;
    const sp = Math.hypot(vx, vy);
    if (sp > MAX_SPEED) { vx *= MAX_SPEED / sp; vy *= MAX_SPEED / sp; }
    b.px = b.x; b.py = b.y;
    b.x += vx + ax;
    b.y += vy + ay;
    // Rolling: spin according to movement across the "floor"
    b.rot += (vx * gny - vy * gnx) / b.r;
  }

  // 2. Push overlapping balls apart (grid keeps this fast)
  for (const cellList of grid) { cellList.length = 0; }
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    const cx = constrain(floor(b.x / gridCell), 0, gridCols - 1);
    const cy = constrain(floor(b.y / gridCell), 0, gridRows - 1);
    b.cx = cx; b.cy = cy; b.i = i;
    grid[cy * gridCols + cx].push(b);
  }
  for (const a of balls) {
    for (let gy = max(a.cy - 1, 0); gy <= min(a.cy + 1, gridRows - 1); gy++) {
      for (let gx = max(a.cx - 1, 0); gx <= min(a.cx + 1, gridCols - 1); gx++) {
        const list = grid[gy * gridCols + gx];
        for (let k = 0; k < list.length; k++) {
          const b = list[k];
          if (b.i <= a.i) continue;
          const dx = b.x - a.x, dy = b.y - a.y;
          const minD = a.cr + b.cr;
          const d2 = dx * dx + dy * dy;
          if (d2 >= minD * minD || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const overlap = (minD - d) / d;
          // Heavier (bigger) balls move less
          const ma = a.cr * a.cr, mb = b.cr * b.cr, mt = ma + mb;
          a.x -= dx * overlap * (mb / mt); a.y -= dy * overlap * (mb / mt);
          b.x += dx * overlap * (ma / mt); b.y += dy * overlap * (ma / mt);
        }
      }
    }
  }

  // 3. Keep everything inside the field
  for (const b of balls) {
    if (b.x < b.cr) b.x = b.cr;
    else if (b.x > DESIGN_W - b.cr) b.x = DESIGN_W - b.cr;
    if (b.y < b.cr) b.y = b.cr;
    else if (b.y > DESIGN_H - b.cr) b.y = DESIGN_H - b.cr;
  }
}

// ---------- Drawing ----------

function draw() {
  if (EMBEDDED) allowPageScroll();
  if (placing) placeSome(800);  // small batches keep each frame quick

  // Ease the rotation toward the handle value
  angle += (targetAngle - angle) * 0.15;

  const g = placing ? null : fieldGravity();
  if (g) {
    for (let s = 0; s < SUBSTEPS; s++) {
      physicsStep(g);
    }
  }
  updateFillers();

  background(BG_COLOR);

  // Scale so the rotated field always fits on screen
  const ca = abs(cos(angle)), sa = abs(sin(angle));
  const bw = DESIGN_W * ca + DESIGN_H * sa;
  const bh = DESIGN_W * sa + DESIGN_H * ca;
  // Layout: the field box and the controls sit together as one centered group,
  // with the slider just under the field
  const L = layout();
  const sc = min(width / bw, L.boxH / bh) * 0.96;

  push();
  translate(width / 2, L.top + L.boxH / 2);
  rotate(angle);
  scale(sc);
  translate(-DESIGN_W / 2, -DESIGN_H / 2);

  noStroke();
  fill(FIELD_COLOR);
  rect(0, 0, DESIGN_W, DESIGN_H);

  stroke(BORDER_COLOR);
  strokeWeight(BORDER_WEIGHT);
  strokeJoin(ROUND);
  // Once gravity starts, the image moves from above the balls to below them
  if (gravityOn && overlayFront > 0) {
    overlayFront = OVERLAY_SWAP_FRAMES > 0 ? max(overlayFront - 1 / OVERLAY_SWAP_FRAMES, 0) : 0;
  }

  // Image underneath (after the balls start falling)
  if (overlayImg && gravityOn) image(overlayImg, 0, 0, DESIGN_W, DESIGN_H);

  for (const b of drawList) { drawBlob(b); }

  // Image on top (at the start), fading out during the swap
  if (overlayImg && overlayFront > 0) {
    push();
    tint(255, 255 * overlayFront);
    image(overlayImg, 0, 0, DESIGN_W, DESIGN_H);
    pop();
  }
  pop();
}

// In embedded mode, let vertical swipes on the sketch scroll the surrounding page.
// p5 v2 turns scrolling off on its canvas once setup() finishes, so this re-checks each frame.
function allowPageScroll() {
  for (const c of document.getElementsByTagName("canvas")) {
    if (c.style.touchAction !== "pan-y") c.style.touchAction = "pan-y";
  }
}

// Works out where the field box and the controls go, and moves the controls there
let lastControlsTop = -1;
function layout() {
  const bottomMargin = (IS_PHONE && !EMBEDDED) ? BOTTOM_MARGIN_PHONE : BOTTOM_MARGIN; // no address bar inside an embed
  // Box for the field: as wide as the screen allows (at the field's shape),
  // but short enough to leave room for the controls
  const boxH = max(min(width * DESIGN_H / DESIGN_W, height - CONTROLS_H - SLIDER_GAP - bottomMargin - 8), 50);
  const groupH = boxH + SLIDER_GAP + CONTROLS_H;
  const top = max((height - bottomMargin - groupH) / 2, 8);
  // The unrotated field fills 96% of the box, so its bottom edge is here:
  const fieldBottom = top + boxH / 2 + (boxH * 0.96) / 2;
  const controlsTop = Math.round(fieldBottom + SLIDER_GAP);
  if (controlsTop !== lastControlsTop) {
    const c = document.getElementById("controls");
    if (c) c.style.top = controlsTop + "px";
    lastControlsTop = controlsTop;
  }
  return { top, boxH };
}

// An irregular ball: a circle whose radius is pushed in and out by noise
function drawBlob(b) {
  push();
  translate(b.x, b.y);
  rotate(b.rot);
  if (b.scale < 1) {
    const s = b.scale * b.scale * (3 - 2 * b.scale); // smooth ease
    scale(s);
    strokeWeight(BORDER_WEIGHT / max(s, 0.05));     // keep the border thin while shrinking
  }
  fill(b.col);

  // Work out the outline once, then reuse it every frame
  if (!b.outline) {
    const steps = 40;
    b.outline = [];
    for (let i = 0; i < steps; i++) {
      const a = (TWO_PI * i) / steps;
      const n = noise(b.noiseOff + cos(a) * 0.9, b.noiseOff + sin(a) * 0.9);
      const rr = b.r * (1 - LUMPINESS + n * LUMPINESS * 2);
      b.outline.push(cos(a) * rr, sin(a) * rr);
    }
  }

  beginShape();
  for (let i = 0; i < b.outline.length; i += 2) { vertex(b.outline[i], b.outline[i + 1]); }
  endShape(CLOSE);
  pop();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}

// ---------- Controls: rotate slider and phone tilt ----------

// Builds the controls. Any older controls in index.html are replaced,
// so the sketch always shows just the minimal slider.
function ensureControls() {
  const old = document.getElementById("controls");
  if (old) old.remove();
  const controlsBox = document.createElement("div");
  controlsBox.id = "controls";
  controlsBox.innerHTML =
    '<input id="rotate" type="range" min="-75" max="75" value="0" step="0.5" aria-label="Rotate">' +
    '<div id="links">' +
      '<button id="tilt" hidden>Tap to enable tilt</button>' +
      '<button id="reset">Reset</button>' +
    '</div>';
  document.body.appendChild(controlsBox);

  // Test buttons: simulate phone tilt without a phone
  if (SHOW_TEST_BUTTONS && !document.getElementById("testbar")) {
    const testBar = document.createElement("div");
    testBar.id = "testbar";
    testBar.innerHTML =
      '<span>Test gravity</span>' +
      '<button data-g="-1,0" title="Left side">←</button>' +
      '<button data-g="-1,1" title="Bottom-left corner">↙</button>' +
      '<button data-g="0,1" title="Down">↓</button>' +
      '<button data-g="1,1" title="Bottom-right corner">↘</button>' +
      '<button data-g="1,0" title="Right side">→</button>';

    document.body.appendChild(testBar);
  }
  if (!document.getElementById("controls-style")) {
    const css = document.createElement("style");
    css.id = "controls-style";
    css.textContent = `
      #controls {
        position: fixed; left: 50%; top: 0; bottom: auto;   /* top is set by layout() */
        transform: translateX(-50%); z-index: 10;
        display: flex; flex-direction: column; align-items: center; gap: 2px;
        background: none; padding: 0; border-radius: 0;   /* override older styles */
        touch-action: none; user-select: none; -webkit-user-select: none;
        -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent;
      }
      #links { display: flex; gap: 18px; }
      #controls #tilt, #controls #reset {
        font: 12px system-ui, sans-serif; letter-spacing: 0.04em;
        color: ${SLIDER_COLOR}; opacity: 0.7;
        background: none; border: 0; padding: 2px 6px; cursor: pointer;
      }
      #controls #tilt[hidden] { display: none; }

      /* Minimal slider: hairline track, small round handle */
      #rotate {
        -webkit-appearance: none; appearance: none;
        width: min(64vw, 320px); height: 44px;   /* tall, finger-sized hit area; thin look */
        touch-action: none;
        background: transparent; margin: 0; cursor: pointer;
      }
      #rotate:focus { outline: none; }
      #rotate::-webkit-slider-runnable-track {
        height: 1px; background: color-mix(in srgb, ${SLIDER_COLOR} 45%, transparent);
      }
      #rotate::-moz-range-track {
        height: 1px; background: color-mix(in srgb, ${SLIDER_COLOR} 45%, transparent);
      }
      #rotate::-webkit-slider-thumb {
        -webkit-appearance: none; appearance: none;
        width: 13px; height: 13px; margin-top: -6px;
        border-radius: 50%; background: ${SLIDER_COLOR}; border: 0;
        transition: transform 0.15s ease;
      }
      #rotate::-moz-range-thumb {
        width: 13px; height: 13px;
        border-radius: 50%; background: ${SLIDER_COLOR}; border: 0;
        transition: transform 0.15s ease;
      }
      @media (hover: hover) {
        #rotate:hover::-webkit-slider-thumb { transform: scale(1.3); }
        #rotate:hover::-moz-range-thumb { transform: scale(1.3); }
      }
      #rotate.dragging::-webkit-slider-thumb { transform: scale(1.4); }
      #rotate.dragging::-moz-range-thumb { transform: scale(1.4); }
      #rotate:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px rgba(0,0,0,0.15); }

      #testbar {
        position: fixed; left: 50%; bottom: calc(72px + env(safe-area-inset-bottom));
        transform: translateX(-50%); z-index: 10;
        display: flex; align-items: center; gap: 6px;
        padding: 6px 12px; border-radius: 999px;
        background: rgba(20, 20, 20, 0.7); color: #eee;
        font: 13px system-ui, sans-serif;
        touch-action: manipulation; user-select: none;
      }
      #testbar span { margin-right: 4px; }
      #testbar button {
        font: 18px system-ui, sans-serif; line-height: 1;
        width: 36px; height: 32px; color: #111; background: #eee;
        border: 0; border-radius: 8px; cursor: pointer;
      }
      #testbar button.on { background: #f2c14e; }`;
    document.head.appendChild(css);
  }
}

function setupControls() {
  ensureControls();
  for (const el of [document.documentElement, document.body]) {
    if (EMBEDDED) {
      el.style.overscrollBehavior = "auto"; // let swipes carry on to the page around the embed
      el.style.touchAction = "pan-y";       // vertical swipes scroll the page
    } else {
      el.style.overscrollBehavior = "none"; // no rubber-band bounce or pull-to-refresh
      el.style.touchAction = "none";
    }
  }
  const slider = document.getElementById("rotate");
  const tiltBtn = document.getElementById("tilt");

  if (slider) {
    // Match the slider's range to the gravity limit (also fixes older index.html files)
    slider.min = -MAX_TILT_DEG;
    slider.max = MAX_TILT_DEG;
    makeSliderTouchFriendly(slider);
    slider.addEventListener("input", () => {
      targetAngle = radians(Number(slider.value));
      if (!placing) gravityOn = true;
      document.querySelectorAll("#testbar button").forEach(b => b.classList.remove("on"));
    });
  }

  // Reset: fresh scattered field, slider back to level
  const resetBtn = document.getElementById("reset");
  if (resetBtn) {
    resetBtn.addEventListener("click", (e) => {
      e.stopPropagation(); // don't also trigger the "tap to enable tilt" prompt
      scatter();
      targetAngle = 0;
      if (slider) slider.value = 0;
      document.querySelectorAll("#testbar button").forEach(b => b.classList.remove("on"));
    });
  }

  // Test gravity buttons: set the same gravity a phone tilt would
  document.querySelectorAll("#testbar button").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation(); // don't also trigger the "tap to enable tilt" prompt
      const [x, y] = btn.dataset.g.split(",").map(Number);
      const len = Math.hypot(x, y);
      tiltG = { x: x / len, y: y / len };
      if (!placing) gravityOn = true;
      document.querySelectorAll("#testbar button").forEach(b => b.classList.toggle("on", b === btn));
    });
  });

  // Tilt: on touch devices, the button OR any tap on the page turns it on
  // (iPhone only shares motion data after a tap and a permission prompt)
  // Not inside an embed (e.g. Wix): tilt can't work there, so the prompt stays hidden
  // and taps don't trigger the motion-permission request.
  const isTouch = matchMedia("(pointer: coarse)").matches;
  if (!EMBEDDED && isTouch && "DeviceOrientationEvent" in window) {
    if (tiltBtn) tiltBtn.hidden = false;
    document.addEventListener("click", enableTilt);
  }
}

// On phones a native slider only moves if you hit its tiny handle exactly;
// anywhere else, Safari treats the touch as a swipe. Here a finger anywhere
// on the slider moves it, and the browser's own swipe gestures are blocked.
function makeSliderTouchFriendly(slider) {
  const thumbR = 7;                    // half the handle width, so the ends line up
  let dragging = false;

  function setFromPointer(e) {
    const r = slider.getBoundingClientRect();
    const t = constrain((e.clientX - r.left - thumbR) / (r.width - 2 * thumbR), 0, 1);
    const lo = Number(slider.min), hi = Number(slider.max);
    slider.value = lo + t * (hi - lo);
    slider.dispatchEvent(new Event("input"));
  }

  slider.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;   // mouse already works natively
    e.preventDefault();
    dragging = true;
    slider.classList.add("dragging");
    slider.setPointerCapture(e.pointerId);
    setFromPointer(e);
  });
  slider.addEventListener("pointermove", (e) => {
    if (dragging) { e.preventDefault(); setFromPointer(e); }
  });
  const stop = () => { dragging = false; slider.classList.remove("dragging"); };
  slider.addEventListener("pointerup", stop);
  slider.addEventListener("pointercancel", stop);

  // Extra guard for iPhone Safari: stop touches on the slider from scrolling or swiping
  slider.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
  slider.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
}

let tiltState = "off"; // off → asking → waiting → on, or blocked / unavailable

function tiltMessage(text) {
  const tiltBtn = document.getElementById("tilt");
  if (!tiltBtn) { console.log("Tilt: " + text); return; }
  tiltBtn.hidden = !text;
  if (text) tiltBtn.textContent = text;
}

async function enableTilt() {
  if (tiltState !== "off") return;
  tiltState = "asking";

  if (!window.isSecureContext) {
    tiltState = "unavailable";
    tiltMessage("Tilt needs https://");
    return;
  }

  // iPhone/iPad: must ask permission, from a tap
  if (typeof DeviceOrientationEvent.requestPermission === "function") {
    try {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res !== "granted") {
        tiltState = "blocked";
        tiltMessage("Tilt blocked – see Settings");
        return;
      }
    } catch (e) {
      tiltState = "unavailable";
      tiltMessage("Tilt unavailable here");
      console.warn(e);
      return;
    }
  }

  tiltState = "waiting";
  tiltMessage("Tilt on – waiting for motion…");
  window.addEventListener("deviceorientation", onTilt);

  // If no motion data arrives, say so instead of failing silently
  setTimeout(() => {
    if (tiltState === "waiting") tiltMessage("No motion data from this device");
  }, 2000);
}

// Convert phone orientation into a gravity direction on the screen
function onTilt(e) {
  if (e.beta == null || e.gamma == null) return;
  if (tiltState !== "on") { tiltState = "on"; tiltMessage(""); } // data arriving: hide the button
  const b = radians(e.beta), g = radians(e.gamma);
  // Gravity across the face of the phone (portrait, y pointing down the screen)
  const dx = Math.cos(b) * Math.sin(g);
  const dy = Math.sin(b);
  // Adjust if the screen has auto-rotated to landscape
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  const a = radians(so);
  tiltG = {
    x: dx * Math.cos(a) + dy * Math.sin(a),
    y: -dx * Math.sin(a) + dy * Math.cos(a)
  };
}