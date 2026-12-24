/**
 * Authentic Backrooms & Early-2000s Signal/Sensor Processing Engine
 *
 * Designed for 1:1 technical fidelity — ZERO fake gimmicks:
 * 1. Optical wide-angle radial barrel distortion (6.1mm / 3.6mm CCD lenses)
 * 2. True point-sampled spatial aliasing + RGGB Bayer CFA Mosaic & Bilinear Demosaic
 *    (reproduces genuine early-2000s stair-stepping, zipper edges, & color moire)
 * 3. Linear-light CCD physics:
 *    - Independent RGB full-well clipping (authentic fluorescent blowout color twist)
 *    - Interline-transfer V-CCD vertical charge smear running from saturated light peaks
 *    - Subtle uncoated-lens veiling glare (NOT cheesy radial Instagram bloom)
 * 4. T8/T12 Fluorescent Mercury-Vapor CRI Color Matrix (546nm green-yellow spike,
 *    recessed deep reds/blues, compressed 8-bit CCD tone curve, olive-slate shadow floor)
 * 5. Sony-style Y-channel Luma Peaking/Coring DSP (horizontal+vertical edge overshoot halos)
 * 6. Authentic NTSC YIQ Signal Processor (MiniDV / Hi8 / VHS / CCTV):
 *    - True RGB <-> YIQ matrix transform
 *    - Asymmetric horizontal chroma low-pass filtering (I ~1.3MHz, Q ~0.4MHz) + rightward chroma lag
 *    - True 4:1:1 horizontal chroma decimation (MiniDV)
 *    - 3.58MHz composite luma-to-chroma cross-color aliasing on high-frequency edges
 *    - 480i interlaced field-line sampling (240-line bob/comb vertical aliasing)
 *    - Horizontally correlated magnetic tape streaks & per-scanline TBC timing wander
 *    - Subtle bottom VCR head-switching band (VHS/CCTV only)
 * 7. Genuine browser libjpeg 4:2:0 8x8 DCT quantization pass
 */

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// Fast sRGB <-> Linear-light lookup tables (exact gamma ~2.2)
const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  SRGB_TO_LIN[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

const LIN_LUT_SIZE = 4096;
const LIN_TO_SRGB = new Uint8Array(LIN_LUT_SIZE + 1);
for (let i = 0; i <= LIN_LUT_SIZE; i++) {
  const l = i / LIN_LUT_SIZE;
  const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
  LIN_TO_SRGB[i] = clampByte(Math.round(s * 255));
}

// Same table normalized to 0..1, so hot loops skip a divide per channel
const LIN_TO_UNIT = new Float64Array(LIN_LUT_SIZE + 1);
for (let i = 0; i <= LIN_LUT_SIZE; i++) LIN_TO_UNIT[i] = LIN_TO_SRGB[i] / 255;

function linToUnit(l) {
  if (l <= 0) return 0;
  if (l >= 1) return 1;
  return LIN_TO_UNIT[(l * LIN_LUT_SIZE + 0.5) | 0];
}

// Fast deterministic PRNG
// (state lives in a typed array: a plain module variable gets heap-boxed on every call)
const rng = new Int32Array([0x5f3759df]);
function fastRand() {
  const state = (rng[0] + 0x6d2b79f5) | 0;
  rng[0] = state;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Prebuilt triangular noise (rand + rand - 1) for live video. Rolling fresh random numbers for
// every pixel was the single biggest cost per frame. Each scanline starts at a random offset,
// so no repeating pattern shows. Stills still use the full generator.
const NOISE_MASK = (1 << 18) - 1;
let noiseTable = null;
function getNoiseTable() {
  if (!noiseTable) {
    const saved = rng[0];
    noiseTable = new Float32Array(NOISE_MASK + 1);
    for (let i = 0; i <= NOISE_MASK; i++) noiseTable[i] = fastRand() + fastRand() - 1;
    rng[0] = saved;
  }
  return noiseTable;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function formatDateStamp(dateMode, presetYear, customDate = new Date()) {
  if (dateMode === 'off') return '';

  const now = customDate;
  // For the iconic 2002 DSC00161 preset in era mode, use today's month/day or preset year
  const monthIdx = now.getMonth();
  const mm = String(monthIdx + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');

  const yrFull = dateMode === 'today' ? now.getFullYear() : presetYear;
  const yrShort = String(yrFull).slice(-2);

  switch (dateMode) {
    case 'vcr_full':
      return `${MONTHS[monthIdx]} ${dd} ${yrFull}`;
    case 'era_short':
      return `'${yrShort} ${mm} ${dd}`;
    case 'era_time':
      return `${mm}/${dd}/${yrShort}  ${hh}:${min}`;
    case 'today':
      return `${MONTHS[monthIdx]} ${dd} ${yrFull}`;
    default:
      return '';
  }
}

export function computeSensorDimensions(longEdge, aspectRatio = 4 / 3, previewMaxLongEdge = null) {
  let edge = Math.round(longEdge);
  if (previewMaxLongEdge && edge > previewMaxLongEdge) {
    edge = previewMaxLongEdge;
  }
  edge = Math.max(256, Math.min(1920, (edge >> 1) << 1));

  let w, h;
  if (aspectRatio >= 1) {
    w = edge;
    h = (((Math.round(edge / aspectRatio)) >> 1) << 1);
  } else {
    h = edge;
    w = (((Math.round(edge * aspectRatio)) >> 1) << 1);
  }
  return {
    w: Math.max(180, w),
    h: Math.max(180, h),
  };
}

export class DigicamFilterEngine {
  constructor() {
    this.srcCanvas = document.createElement('canvas');
    this.srcCtx = this.srcCanvas.getContext('2d', { willReadFrequently: true });

    this.workCanvas = document.createElement('canvas');
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });

    this.glareCanvas = document.createElement('canvas');
    this.glareCtx = this.glareCanvas.getContext('2d', { willReadFrequently: true });

    // Temporal frame memory for authentic 480i inter-field motion combing in Video mode
    this.prevFrameR = null;
    this.prevFrameG = null;
    this.prevFrameB = null;
    this.prevW = 0;
    this.prevH = 0;

    // Working buffers and geometry tables are reused between frames. Allocating them
    // per frame made the garbage collector stall the live camera.
    this._pool = new Map();
    this._lens = null;
    this._light = null;
    this._outImg = null;
  }

  /** Reusable scratch buffer. Contents are whatever the last frame left behind. */
  _buf(name, length, Type = Float32Array) {
    let b = this._pool.get(name);
    if (!b || b.length !== length) {
      b = new Type(length);
      this._pool.set(name, b);
    }
    return b;
  }

  /** Drop large buffers after a big still so phones don't hold on to the memory. */
  _releaseBuffers() {
    this._pool.clear();
    this._lens = null;
    this._light = null;
    this._outImg = null;
  }

  /** Per-pixel source lookups for barrel distortion + lateral CA; rebuilt only when geometry changes. */
  _getLensMap(w, h, bufW, bufH, barrel, hardPoint) {
    const key = `${w}|${h}|${bufW}|${bufH}|${barrel}|${hardPoint}`;
    if (this._lens && this._lens.key === key) return this._lens;

    const n = w * h;
    const iR = new Int32Array(n);
    const iG = new Int32Array(n);
    const iB = new Int32Array(n);
    const fX = hardPoint ? null : new Float64Array(n);
    const fY = hardPoint ? null : new Float64Array(n);

    const k1 = barrel * 0.11; // Realistic 6.1mm - 3.6mm radial bow
    const barrelScale = 1 / (1 + k1 * 0.72); // Slight scale-in so corners stay filled
    const caRad = barrel * 0.0085; // Subtle real glass lateral CA tied to lens distortion
    const cx = (w - 1) * 0.5;
    const cy = (h - 1) * 0.5;
    const invCx = 1 / cx;
    const invCy = 1 / cy;
    const maxX = bufW - 1;
    const maxY = bufH - 1;
    const pick = (px, py) =>
      Math.max(0, Math.min(maxY, py | 0)) * bufW + Math.max(0, Math.min(maxX, px | 0));

    for (let y = 0, i = 0; y < h; y++) {
      const ny = (y - cy) * invCy;
      const ny2 = ny * ny;
      for (let x = 0; x < w; x++, i++) {
        const nx = (x - cx) * invCx;
        const r2 = nx * nx + ny2;
        const warp = (1 + k1 * r2) * barrelScale;
        // Red & Blue sample slightly different radial magnification (real chromatic aberration)
        const warpR = warp * (1 + caRad * r2);
        const warpB = warp * (1 - caRad * r2);

        const gx = (nx * warp * 0.5 + 0.5) * maxX;
        const gy = (ny * warp * 0.5 + 0.5) * maxY;
        iR[i] = pick((nx * warpR * 0.5 + 0.5) * maxX, (ny * warpR * 0.5 + 0.5) * maxY) << 2;
        iB[i] = (pick((nx * warpB * 0.5 + 0.5) * maxX, (ny * warpB * 0.5 + 0.5) * maxY) << 2) + 2;

        if (hardPoint) {
          iG[i] = (pick(gx, gy) << 2) + 1;
        } else {
          const gxi = Math.max(0, Math.min(bufW - 2, gx | 0));
          const gyi = Math.max(0, Math.min(bufH - 2, gy | 0));
          iG[i] = ((gyi * bufW + gxi) << 2) + 1;
          fX[i] = gx - gxi;
          fY[i] = gy - gyi;
        }
      }
    }
    this._lens = { key, iR, iG, iB, fX, fY };
    return this._lens;
  }

  /** Per-pixel lens falloff + IR torch + flash gain; rebuilt only when those settings change. */
  _getLightMap(w, h, falloff, irTorch, flashStr, clipKnee) {
    const key = `${w}|${h}|${falloff}|${irTorch}|${flashStr}|${clipKnee}`;
    if (this._light && this._light.key === key) return this._light.gain;

    const gain = new Float64Array(w * h);
    const cx = (w - 1) * 0.5;
    const cy = (h - 1) * 0.5;
    const invCx = 1 / cx;
    const invCy = 1 / cy;
    for (let y = 0, i = 0; y < h; y++) {
      const ny = (y - cy) * invCy;
      const ny2 = ny * ny;
      for (let x = 0; x < w; x++, i++) {
        const nx = (x - cx) * invCx;
        const r2 = nx * nx + ny2;
        // Natural optical cos^4 lens light falloff (+ optional IR/flashlight center beam)
        let expMul = 1.0 / (1.0 + r2 * falloff * 0.45);
        if (irTorch > 0.01) {
          const irBeam = Math.exp(-r2 * 1.65) * irTorch * 1.18;
          const darkEdge = Math.max(0.22, 1.0 - r2 * irTorch * 0.38);
          expMul = (expMul + irBeam) * darkEdge;
        }
        if (flashStr > 0.01) expMul += Math.exp(-r2 * 1.4) * flashStr * 0.65;
        gain[i] = expMul * clipKnee;
      }
    }
    this._light = { key, gain };
    return gain;
  }

  resetTemporalState() {
    this.prevFrameR = null;
    this.prevFrameG = null;
    this.prevFrameB = null;
    this.prevW = 0;
    this.prevH = 0;
  }

  _computeCrop(srcW, srcH, zoom = 1.0, aspectRatio = 4 / 3) {
    const srcAspect = srcW / srcH;
    let baseW = srcW;
    let baseH = srcH;
    if (srcAspect > aspectRatio) {
      baseW = srcH * aspectRatio;
    } else {
      baseH = srcW / aspectRatio;
    }
    const safeZoom = Math.max(1.0, Math.min(4.0, zoom));
    const cropW = baseW / safeZoom;
    const cropH = baseH / safeZoom;
    return {
      sx: (srcW - cropW) * 0.5,
      sy: (srcH - cropH) * 0.5,
      sw: cropW,
      sh: cropH,
    };
  }

  /**
   * Core synchronous sensor + NTSC signal DSP pipeline.
   */
  renderSensorFrame(source, options) {
    const {
      params,
      zoom = 1.0,
      aspectRatio = 4 / 3,
      flashActive = false,
      mirror = false,
      dateText = '',
      previewMaxWidth = null,
      frameIndex = 0,
      isVideo = false,
    } = options;

    // Seed PRNG deterministically per video frame so tape noise & TBC wander move organically
    if (isVideo) {
      rng[0] = (0x5f3759df ^ Math.imul(frameIndex + 1, 0x9e3779b1)) | 0;
    }

    const srcW = source.videoWidth || source.naturalWidth || source.width;
    const srcH = source.videoHeight || source.naturalHeight || source.height;
    if (!srcW || !srcH) return null;

    const { w, h } = computeSensorDimensions(params.width, aspectRatio, previewMaxWidth);

    if (this.workCanvas.width !== w || this.workCanvas.height !== h) {
      this.workCanvas.width = w;
      this.workCanvas.height = h;
    }

    // Step 1: Capture source crop at crisp oversampled buffer (or direct point-sample)
    // Keeping a high-frequency source buffer lets our barrel warp + point-sampling
    // produce REAL spatial aliasing instead of browser-blurred bilinear downsampling!
    const { sx, sy, sw, sh } = this._computeCrop(srcW, srcH, zoom, aspectRatio);
    const gateWeave = (isVideo && params.gateWeave > 0.02) ? params.gateWeave : 0;
    const weaveX = gateWeave ? (fastRand() - 0.5) * gateWeave * (sw * 0.0022) : 0;
    const weaveY = gateWeave ? (fastRand() - 0.5) * gateWeave * (sh * 0.0032) : 0;
    const sampleScale = (params.bayerAliasing > 0.15 && Math.max(w, h) <= 960) ? 2 : 1;
    const rawW = Math.min(Math.round(sw), w * sampleScale);
    const rawH = Math.min(Math.round(sh), h * sampleScale);
    const bufW = Math.max(w, rawW);
    const bufH = Math.max(h, rawH);

    if (this.srcCanvas.width !== bufW || this.srcCanvas.height !== bufH) {
      this.srcCanvas.width = bufW;
      this.srcCanvas.height = bufH;
    }

    const sctx = this.srcCtx;
    sctx.save();
    // CRITICAL FOR AUTHENTIC ALIASING: Disable smooth downsampling when Bayer aliasing is active!
    sctx.imageSmoothingEnabled = params.bayerAliasing < 0.2;
    if (mirror) {
      sctx.translate(bufW, 0);
      sctx.scale(-1, 1);
    }
    sctx.drawImage(source, sx + weaveX, sy + weaveY, sw, sh, 0, 0, bufW, bufH);
    sctx.restore();

    const rawPixels = sctx.getImageData(0, 0, bufW, bufH).data;
    const totalPx = w * h;

    // Linear-light working buffers (R, G, B in [0..~2.0])
    const linR = this._buf('linR', totalPx);
    const linG = this._buf('linG', totalPx);
    const linB = this._buf('linB', totalPx);

    // Step 2: Optical Barrel Distortion + Point-Sampled Sensor Capture (with lateral CA)
    // For point sampling (real spatial aliasing) vs mild box sampling
    const hardPoint = params.bayerAliasing > 0.35;
    const { iR, iG, iB, fX, fY } = this._getLensMap(w, h, bufW, bufH, params.barrelDistortion, hardPoint);

    if (hardPoint) {
      // Nearest-neighbor point sampling -> authentic sensor spatial aliasing!
      for (let i = 0; i < totalPx; i++) {
        linR[i] = SRGB_TO_LIN[rawPixels[iR[i]]];
        linG[i] = SRGB_TO_LIN[rawPixels[iG[i]]];
        linB[i] = SRGB_TO_LIN[rawPixels[iB[i]]];
      }
    } else {
      // Bilinear sample for softer analog lens modes
      const stride = bufW << 2;
      for (let i = 0; i < totalPx; i++) {
        const fx = fX[i];
        const fy = fY[i];
        const g = iG[i];
        linR[i] = SRGB_TO_LIN[rawPixels[iR[i]]];
        linG[i] =
          SRGB_TO_LIN[rawPixels[g]] * ((1 - fx) * (1 - fy)) +
          SRGB_TO_LIN[rawPixels[g + 4]] * (fx * (1 - fy)) +
          SRGB_TO_LIN[rawPixels[g + stride]] * ((1 - fx) * fy) +
          SRGB_TO_LIN[rawPixels[g + stride + 4]] * (fx * fy);
        linB[i] = SRGB_TO_LIN[rawPixels[iB[i]]];
      }
    }

    // Step 3: Authentic RGGB Bayer Color Filter Array Mosaic + Early Bilinear Demosaicing!
    // (Skipped for pure monochrome B&W Exview sensors and 16mm celluloid film!)
    const colorMode = params.colorMode || 'color';
    const bayerAmt = (colorMode === 'bw' || colorMode === 'film16mm') ? 0 : params.bayerAliasing;
    if (bayerAmt > 0.05) {
      const cfa = this._buf('cfa', totalPx);
      // Sample RGGB mosaic
      for (let y = 0; y < h; y++) {
        const yOdd = y & 1;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const i = row + x;
          const xOdd = x & 1;
          if (!yOdd && !xOdd) cfa[i] = linR[i];
          else if (yOdd && xOdd) cfa[i] = linB[i];
          else cfa[i] = linG[i];
        }
      }

      const invMix = 1 - bayerAmt;
      for (let y = 1; y < h - 1; y++) {
        const yOdd = y & 1;
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const i = row + x;
          const xOdd = x & 1;
          let dr, dg, db;

          if (!yOdd && !xOdd) {
            // R site
            dr = cfa[i];
            dg = 0.25 * (cfa[i - 1] + cfa[i + 1] + cfa[i - w] + cfa[i + w]);
            db = 0.25 * (cfa[i - w - 1] + cfa[i - w + 1] + cfa[i + w - 1] + cfa[i + w + 1]);
          } else if (yOdd && xOdd) {
            // B site
            db = cfa[i];
            dg = 0.25 * (cfa[i - 1] + cfa[i + 1] + cfa[i - w] + cfa[i + w]);
            dr = 0.25 * (cfa[i - w - 1] + cfa[i - w + 1] + cfa[i + w - 1] + cfa[i + w + 1]);
          } else if (!yOdd && xOdd) {
            // G site on R row
            dg = cfa[i];
            dr = 0.5 * (cfa[i - 1] + cfa[i + 1]);
            db = 0.5 * (cfa[i - w] + cfa[i + w]);
          } else {
            // G site on B row
            dg = cfa[i];
            dr = 0.5 * (cfa[i - w] + cfa[i + w]);
            db = 0.5 * (cfa[i - 1] + cfa[i + 1]);
          }

          linR[i] = linR[i] * invMix + dr * bayerAmt;
          linG[i] = linG[i] * invMix + dg * bayerAmt;
          linB[i] = linB[i] * invMix + db * bayerAmt;
        }
      }
    }

    // Step 4: Interline-Transfer V-CCD Vertical Charge Smear (in linear light!)
    // (Skipped on 16mm celluloid film — film gets optical halation/glare instead of electronic CCD streaks!)
    const smearAmt = params.ccdSmear;
    if (smearAmt > 0.04 && colorMode !== 'film16mm') {
      const colExcessR = new Float32Array(w);
      const colExcessG = new Float32Array(w);
      const colExcessB = new Float32Array(w);
      const thresh = 0.78 - smearAmt * 0.18;

      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const i = row + x;
          const lum = 0.299 * linR[i] + 0.587 * linG[i] + 0.114 * linB[i];
          if (lum > thresh) {
            const ex = (lum - thresh) * (lum - thresh);
            colExcessR[x] += ex * linR[i];
            colExcessG[x] += ex * linG[i];
            colExcessB[x] += ex * linB[i];
          }
        }
      }

      // Normalize & add faint sharp column smear (characteristic pink/white/cyan CCD streak)
      const smearGain = (smearAmt * 0.95) / h;
      let anySmear = false;
      for (let x = 0; x < w; x++) {
        const sr = Math.min(0.32, colExcessR[x] * smearGain);
        const sg = Math.min(0.28, colExcessG[x] * smearGain);
        const sb = Math.min(0.34, colExcessB[x] * smearGain);
        const on = sr + sg + sb > 0.002;
        colExcessR[x] = on ? sr : 0;
        colExcessG[x] = on ? sg : 0;
        colExcessB[x] = on ? sb : 0;
        if (on) anySmear = true;
      }
      if (anySmear) {
        // Row by row, so memory is walked in order
        for (let y = 0, i = 0; y < h; y++) {
          for (let x = 0; x < w; x++, i++) {
            linR[i] += colExcessR[x];
            linG[i] += colExcessG[x];
            linB[i] += colExcessB[x];
          }
        }
      }
    }

    // Step 5: Linear-Light Color Science (Fluorescent CRI / B&W IR / Sony NightShot / Eastman Double-X 16mm / Blair Hi8)
    const cri = params.fluorescentCri;
    const coolBleak = params.coolBleak || 0;
    const filmGrain = params.filmGrain || 0;
    const flashStr = flashActive ? params.flashStrength : 0;
    const irTorch = params.irTorch || 0;
    const falloff = params.opticalFalloff + (flashActive ? 0.26 * params.flashStrength : 0) + irTorch * 0.62;
    const clipKnee = colorMode === 'film16mm' ? 1.08 : (1.0 + smearAmt * 0.42);
    const contrast = params.contrast;
    const shadowLift = params.shadowLift;
    const noiseAmp = params.sensorNoise * 0.055;

    const noise = isVideo ? getNoiseTable() : null;
    let np = isVideo ? (fastRand() * NOISE_MASK) | 0 : 0; // read position in the noise table

    // Precompute coarse 2x2 silver-halide grain clump map for authentic 16mm Double-X 7222 / 35mm blowup
    const cw = (w + 1) >> 1;
    const ch = (h + 1) >> 1;
    const filmClump = this._buf('filmClump', cw * ch);
    if (filmGrain > 0.02) {
      for (let i = 0; i < filmClump.length; i++) {
        const n = noise
          ? noise[np++ & NOISE_MASK] + noise[np++ & NOISE_MASK] * Math.SQRT1_2
          : fastRand() + fastRand() + fastRand() - 1.5;
        filmClump[i] = n * filmGrain * 0.095;
      }
    }

    // 3x3 Fluorescent CRI + Early 2000s AWB Color Response Matrix
    const mRR = 1.0 - cri * 0.06;
    const mRG = cri * 0.11;
    const mRB = -cri * 0.05;

    const mGR = cri * 0.04;
    const mGG = 1.0 + cri * 0.07;
    const mGB = -cri * 0.04;

    const mBR = -cri * 0.04;
    const mBG = cri * 0.06;
    const mBB = 1.0 - cri * 0.24;

    // Coarse 2x2 shadow chroma readout noise (only for color sensors)
    const cNoiseR = this._buf('cNoiseR', cw * ch);
    const cNoiseB = this._buf('cNoiseB', cw * ch);
    if (noiseAmp > 0.002 && colorMode === 'color') {
      for (let i = 0; i < cNoiseR.length; i++) {
        cNoiseR[i] = (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * noiseAmp * 1.15;
        cNoiseB[i] = (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * noiseAmp * 1.35;
      }
    }

    // Output sRGB float arrays [0..255] for signal DSP stages
    const bufR = this._buf('bufR', totalPx);
    const bufG = this._buf('bufG', totalPx);
    const bufB = this._buf('bufB', totalPx);

    const gain = this._getLightMap(w, h, falloff, irTorch, flashStr, clipKnee);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      const cRow = (y >> 1) * cw;
      if (noise) np = (fastRand() * NOISE_MASK) | 0;

      for (let x = 0; x < w; x++) {
        const i = row + x;
        const lightGain = gain[i];

        let r = linR[i];
        let g = linG[i];
        let b = linB[i];

        if (flashStr > 0.01) {
          // Slight cool tint from the flash tube
          const nx = (x - (w - 1) * 0.5) / ((w - 1) * 0.5);
          const ny = (y - (h - 1) * 0.5) / ((h - 1) * 0.5);
          b += Math.exp(-(nx * nx + ny * ny) * 1.4) * flashStr * 0.65 * 0.04;
        }

        r *= lightGain;
        g *= lightGain;
        b *= lightGain;

        let sr, sg, sb;

        if (colorMode === 'film16mm') {
          // Eastman Double-X 7222 Panchromatic 16mm B&W Film:
          // Rich toe/shoulder soft highlight rolloff (Reinhard-like silver shoulder, NOT digital hard clip!)
          const panLin = 0.30 * r + 0.59 * g + 0.11 * b;
          const rolled = panLin / (1.0 + panLin * 0.22); // Gentle film highlight shoulder
          let v = linToUnit(clamp01(rolled * 1.16));

          // Classic Eastman Double-X punchy S-curve (crushed toe + luminous mid-highs)
          const centered = (v - 0.48) * contrast + 0.48;
          v = clamp01(centered);
          v = v * v * (3 - 2 * v) * 0.32 + v * 0.68; // Smooth celluloid S-curve inflection
          v = clamp01(v + shadowLift * 0.05 * (1 - v));

          // Organic 16mm silver-halide grain: strongest in MIDTONES (4*v*(1-v)), clumped 2x2 + fine crystal!
          if (filmGrain > 0.02) {
            const midWeight = 0.28 + 3.1 * v * (1 - v);
            const clump = filmClump[cRow + (x >> 1)];
            const fine = (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * filmGrain * 0.075;
            v = clamp01(v + (clump + fine) * midWeight);
          }

          // Subtle warm-silver selenium/gelatin print neutrality
          sr = clamp01(v * 1.01);
          sg = v;
          sb = clamp01(v * 0.975);
        } else if (colorMode === 'nightshot') {
          // Sony 0-Lux 850nm Near-IR Sensitivity: heavily red-weighted
          const irLin = clamp01(0.66 * r + 0.25 * g + 0.09 * b);
          let irSrgb = linToUnit(irLin);
          irSrgb = clamp01((irSrgb - 0.5) * contrast + 0.5);

          if (noiseAmp > 0.002) {
            const swt = 1.38 - irSrgb * 0.68;
            const n = (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * noiseAmp * 1.35 * swt;
            irSrgb = clamp01(irSrgb + n);
          }

          // Authentic Sony NightShot pale seafoam-mint phosphor mapping
          const hiBleach = irSrgb > 0.72 ? (irSrgb - 0.72) / 0.28 : 0;
          const lift = shadowLift * 0.09 * (1 - irSrgb);
          sr = clamp01(irSrgb * 0.44 + hiBleach * hiBleach * 0.54 + lift * 0.35);
          sg = clamp01(irSrgb * 0.96 + hiBleach * 0.08 + lift * 1.05);
          sb = clamp01(irSrgb * 0.62 + hiBleach * hiBleach * 0.38 + lift * 0.65);
        } else if (colorMode === 'bw') {
          // 2001 Low-Light Monochrome IR CCD
          const monoLin = irTorch > 0.1
            ? clamp01(0.62 * r + 0.28 * g + 0.10 * b)
            : clamp01(0.36 * r + 0.56 * g + 0.08 * b);
          let mono = linToUnit(monoLin);
          mono = clamp01((mono - 0.5) * contrast + 0.5);

          const darkFactor = Math.max(0, 1 - mono * 2.6);
          mono = clamp01(mono + shadowLift * 0.09 * darkFactor);

          if (noiseAmp > 0.002) {
            const swt = 1.40 - mono * 0.72;
            const n = (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * noiseAmp * 1.35 * swt;
            mono = clamp01(mono + n);
          }

          sr = mono * 0.985;
          sg = mono;
          sb = clamp01(mono * 1.015);
        } else {
          // Standard Color CCD + Fluorescent CRI Matrix (or Blair Witch Cold Bleak Woods AWB)
          const fr = r * mRR + g * mRG + b * mRB;
          const fg = r * mGR + g * mGG + b * mGB;
          const fb = r * mBR + g * mBG + b * mBB;

          r = clamp01(fr);
          g = clamp01(fg);
          b = clamp01(fb);

          sr = linToUnit(r);
          sg = linToUnit(g);
          sb = linToUnit(b);

          sr = (sr - 0.5) * contrast + 0.5;
          sg = (sg - 0.5) * contrast + 0.5;
          sb = (sb - 0.5) * contrast + 0.5;

          const luma0 = 0.299 * sr + 0.587 * sg + 0.114 * sb;
          const darkFactor = Math.max(0, 1 - luma0 * 2.8);

          if (coolBleak > 0.05) {
            // Heather's RCA Hi8 -> Betacam SP -> 35mm blowup:
            // Cold slate-cyan shadows, muted desaturated autumn greens, harsh pale highlights
            sr += -coolBleak * 0.045 * darkFactor + shadowLift * 0.05 * darkFactor;
            sg += coolBleak * 0.015 * darkFactor + shadowLift * 0.07 * darkFactor;
            sb += coolBleak * 0.075 * darkFactor + shadowLift * 0.09 * darkFactor;

            const satMul = 1 - coolBleak * 0.34;
            const lm = 0.299 * sr + 0.587 * sg + 0.114 * sb;
            sr = lm + (sr - lm) * satMul;
            sg = lm + (sg - lm) * satMul;
            sb = lm + (sb - lm) * satMul;
          } else {
            sr += shadowLift * 0.09 * darkFactor;
            sg += shadowLift * (0.11 + cri * 0.06) * darkFactor;
            sb += shadowLift * (0.08 - cri * 0.02) * darkFactor;

            if (cri > 0.05) {
              const satMul = 1 - cri * 0.18;
              const lm = 0.299 * sr + 0.587 * sg + 0.114 * sb;
              sr = lm + (sr - lm) * satMul;
              sg = lm + (sg - lm) * satMul;
              sb = lm + (sb - lm) * satMul;
            }
          }

          if (noiseAmp > 0.002) {
            const swt = 1.25 - clamp01(luma0) * 0.75;
            const ln = (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * noiseAmp * 0.75 * swt;
            const ci = cRow + (x >> 1);
            sr += ln + cNoiseR[ci] * swt;
            sg += ln - (cNoiseR[ci] + cNoiseB[ci]) * 0.28 * swt;
            sb += ln + cNoiseB[ci] * swt;
          }

          // Optional 35mm theatrical blowup print grain overlay (Blair Witch RCA Hi8)
          if (filmGrain > 0.02) {
            const midW = 0.3 + 2.6 * clamp01(luma0) * (1 - clamp01(luma0));
            const fgN = (filmClump[cRow + (x >> 1)] + (noise ? noise[np++ & NOISE_MASK] * Math.SQRT1_2 : fastRand() - 0.5) * filmGrain * 0.05) * midW;
            sr += fgN;
            sg += fgN;
            sb += fgN;
          }
        }

        bufR[i] = clamp01(sr) * 255;
        bufG[i] = clamp01(sg) * 255;
        bufB[i] = clamp01(sb) * 255;
      }
    }

    // Step 5b: Authentic Super NightShot Slow-Shutter Temporal Ghost Trail (Video & Live Cam!)
    const ghostAmt = (isVideo && params.shutterGhost > 0.02 && this.prevFrameR && this.prevW === w && this.prevH === h)
      ? params.shutterGhost
      : 0;
    if (ghostAmt > 0.02) {
      const invG = 1 - ghostAmt;
      for (let i = 0; i < totalPx; i++) {
        bufR[i] = bufR[i] * invG + this.prevFrameR[i] * ghostAmt;
        bufG[i] = bufG[i] * invG + this.prevFrameG[i] * ghostAmt;
        bufB[i] = bufB[i] * invG + this.prevFrameB[i] * ghostAmt;
      }
    }

    // Step 6: Authentic 480i Interlaced Field Aliasing
    // In Video mode, odd scanlines combine with the PREVIOUS frame's pixels for real 29.97i motion combing!
    const interlace = params.interlace;
    const hasPrevFrame = isVideo && this.prevFrameR && this.prevW === w && this.prevH === h;

    // Snapshot clean current frame before field blending (saved for next frame's odd field)
    // Two sets of history buffers alternate, so nothing is allocated per frame.
    // Presets that use neither interlacing nor ghosting skip the copy.
    let nextPrevR = null;
    let nextPrevG = null;
    let nextPrevB = null;
    if (isVideo && (interlace > 0.05 || params.shutterGhost > 0.02)) {
      const slot = this.prevFrameR && this.prevFrameR === this._pool.get('histR0') ? 1 : 0;
      nextPrevR = this._buf(`histR${slot}`, totalPx);
      nextPrevG = this._buf(`histG${slot}`, totalPx);
      nextPrevB = this._buf(`histB${slot}`, totalPx);
      nextPrevR.set(bufR);
      nextPrevG.set(bufG);
      nextPrevB.set(bufB);
    }

    if (interlace > 0.05) {
      const combShift = interlace > 0.5 ? 1 : 0;
      // Without a previous frame only even lines are read and only odd lines written, so no copy is needed
      const srcOddR = hasPrevFrame ? this.prevFrameR : bufR;
      const srcOddG = hasPrevFrame ? this.prevFrameG : bufG;
      const srcOddB = hasPrevFrame ? this.prevFrameB : bufB;

      for (let y = 1; y < h - 1; y += 2) {
        const row = y * w;
        const prev = (y - 1) * w;
        const next = (y + 1) * w;
        for (let x = 0; x < w; x++) {
          const sxPos = Math.min(w - 1, x + combShift);
          let fieldR, fieldG, fieldB;
          if (hasPrevFrame) {
            // True two-field weave combing: odd lines come from previous temporal field!
            fieldR = 0.72 * srcOddR[row + x] + 0.14 * (srcOddR[prev + x] + srcOddR[next + x]);
            fieldG = 0.72 * srcOddG[row + x] + 0.14 * (srcOddG[prev + x] + srcOddG[next + x]);
            fieldB = 0.72 * srcOddB[row + x] + 0.14 * (srcOddB[prev + x] + srcOddB[next + x]);
          } else {
            // Single-frame 240-line bob field interpolation
            fieldR = 0.5 * (srcOddR[prev + sxPos] + srcOddR[next + sxPos]);
            fieldG = 0.5 * (srcOddG[prev + sxPos] + srcOddG[next + sxPos]);
            fieldB = 0.5 * (srcOddB[prev + sxPos] + srcOddB[next + sxPos]);
          }

          const fieldDim = 1 - interlace * 0.035;
          const i = row + x;
          bufR[i] = (bufR[i] * (1 - interlace) + fieldR * interlace) * fieldDim;
          bufG[i] = (bufG[i] * (1 - interlace) + fieldG * interlace) * fieldDim;
          bufB[i] = (bufB[i] * (1 - interlace) + fieldB * interlace) * fieldDim;
        }
      }
    }

    if (isVideo) {
      this.prevFrameR = nextPrevR;
      this.prevFrameG = nextPrevG;
      this.prevFrameB = nextPrevB;
      this.prevW = w;
      this.prevH = h;
    }

    // Step 7: True NTSC YIQ Signal Processor (Luma Peaking + 4:1:1 / Analog Chroma Bleed + Cross-Color + Tape Streaks)
    const Y = this._buf('Y', totalPx);
    const I = this._buf('I', totalPx);
    const Q = this._buf('Q', totalPx);

    for (let i = 0; i < totalPx; i++) {
      const r = bufR[i];
      const g = bufG[i];
      const b = bufB[i];
      Y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      I[i] = 0.5959 * r - 0.2744 * g - 0.3216 * b;
      Q[i] = 0.2115 * r - 0.5227 * g + 0.3112 * b;
    }

    // 7a. Sony-style Y-channel Luma Peaking/Coring DSP (authentic dark/light edge overshoot halos)
    const peaking = params.lumaPeaking;
    if (peaking > 0.04) {
      const Ysrc = this._buf('Ysrc', totalPx);
      Ysrc.set(Y);
      const gainH = peaking * 1.15;
      const gainV = peaking * 0.55;
      const coring = 6.5; // Ignores tiny noise, aggressively rings real edges

      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 2; x < w - 2; x++) {
          const i = row + x;
          const c = Ysrc[i];
          // Asymmetric horizontal analog/DSP peaking (slight trailing overshoot on right!)
          const hAvg = 0.35 * Ysrc[i - 1] + 0.35 * Ysrc[i + 1] + 0.15 * Ysrc[i - 2] + 0.15 * Ysrc[i + 2];
          const vAvg = 0.5 * (Ysrc[i - w] + Ysrc[i + w]);
          const dh = c - hAvg;
          const dv = c - vAvg;
          let delta = 0;
          if (Math.abs(dh) > coring) delta += dh * gainH;
          if (Math.abs(dv) > coring) delta += dv * gainV;
          Y[i] = Math.max(0, Math.min(255, c + delta));
        }
      }
    }

    // 7b. True MiniDV 4:1:1 Horizontal Chroma Decimation OR Analog NTSC YIQ Asymmetric Low-Pass + Phase Lag
    const bleed = params.ntscChromaBleed;
    if (params.chroma411 && bleed > 0.05) {
      // Exact NTSC MiniDV 4:1:1: 1 chroma sample per 4 horizontal pixels, full vertical res!
      const mix = Math.min(1, bleed * 1.25);
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x += 4) {
          const end = Math.min(w, x + 4);
          let sumI = 0;
          let sumQ = 0;
          const cnt = end - x;
          for (let k = x; k < end; k++) {
            sumI += I[row + k];
            sumQ += Q[row + k];
          }
          const avgI = sumI / cnt;
          const avgQ = sumQ / cnt;
          for (let k = x; k < end; k++) {
            const idx = row + k;
            I[idx] = I[idx] * (1 - mix) + avgI * mix;
            Q[idx] = Q[idx] * (1 - mix) + avgQ * mix;
          }
        }
      }
    } else if (bleed > 0.05) {
      // Analog VHS / Hi8 / Composite NTSC:
      // I channel has ~1.3MHz horizontal bandwidth; Q channel is EVEN narrower (~0.4MHz)
      // Plus subtle rightward chroma delay relative to Luma!
      const radI = Math.max(1, Math.round(bleed * 4));
      const radQ = Math.max(2, Math.round(bleed * 7));
      const chromaDelay = Math.round(bleed * 2.2); // Rightward analog chroma lag
      const Isrc = this._buf('Isrc', totalPx);
      Isrc.set(I);
      const Qsrc = this._buf('Qsrc', totalPx);
      Qsrc.set(Q);

      this._laggedBoxBlur(Isrc, I, w, h, radI, chromaDelay);
      this._laggedBoxBlur(Qsrc, Q, w, h, radQ, chromaDelay);
    }

    // 7c. Subtle NTSC 3.58MHz Composite Cross-Color Aliasing (dot-crawl phase flips each frame!)
    const crossColor = params.crossColor || 0;
    if (crossColor > 0.04) {
      const framePhase = frameIndex & 1;
      const carrier = this._getSubcarrierTables(w);
      for (let y = 0; y < h; y++) {
        const row = y * w;
        const { cos, sin } = carrier[(y & 1) + framePhase];
        for (let x = 2; x < w - 2; x++) {
          const i = row + x;
          // High-frequency horizontal luma energy near subcarrier frequency
          const hf = Y[i] - 0.5 * (Y[i - 2] + Y[i + 2]);
          if (Math.abs(hf) > 16) {
            const mod = hf * crossColor * 0.26;
            I[i] += mod * cos[x];
            Q[i] += mod * sin[x];
          }
        }
      }
    }

    // 7d. Horizontally Correlated Analog Tape Luma/Chroma Streaks (real VHS/Hi8 noise physics)
    const tapeStreaks = params.tapeStreaks || 0;
    if (tapeStreaks > 0.04) {
      const lumaStr = tapeStreaks * 11;
      const chromaStr = (colorMode === 'bw' || colorMode === 'film16mm') ? 0 : colorMode === 'nightshot' ? tapeStreaks * 3 : tapeStreaks * 14;
      for (let y = 0; y < h; y++) {
        const row = y * w;
        if (noise) np = (fastRand() * NOISE_MASK) | 0;
        let streakY = 0;
        let streakI = 0;
        let streakQ = 0;
        for (let x = 0; x < w; x++) {
          // 1st-order AR filter along scanline -> realistic 3-6px horizontal magnetic streaks
          streakY = streakY * 0.72 + (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * lumaStr;
          const i = row + x;
          Y[i] += streakY;
          if (chromaStr > 0) {
            streakI = streakI * 0.84 + (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * chromaStr;
            streakQ = streakQ * 0.86 + (noise ? noise[np++ & NOISE_MASK] : fastRand() + fastRand() - 1) * chromaStr;
            I[i] += streakI;
            Q[i] += streakQ;
          }
        }
      }
    }

    // Step 8: Reconstruct RGB from YIQ + Optional Subtle TBC Scanline Wander & Bottom Head-Switch
    if (!this._outImg || this._outImg.width !== w || this._outImg.height !== h) {
      this._outImg = this.workCtx.createImageData(w, h);
    }
    const outImg = this._outImg;
    const out = outImg.data;

    const tbc = params.tbcJitter || 0;
    const headSwitch = params.headSwitching || 0;
    const headBandStart = h - Math.max(4, Math.round(h * 0.015));

    let wander = 0;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let lineShift = 0;
      if (tbc > 0.04) {
        wander = wander * 0.78 + (fastRand() - 0.5) * tbc * 2.4;
        lineShift = Math.round(wander);
      }
      if (headSwitch > 0.05 && y >= headBandStart) {
        const depth = (y - headBandStart + 1) / (h - headBandStart);
        lineShift += Math.round((fastRand() * 8 + 3) * headSwitch * depth);
      }

      for (let x = 0; x < w; x++) {
        const si = lineShift === 0 ? row + x : row + Math.max(0, Math.min(w - 1, x + lineShift));
        const di = (row + x) << 2;

        const yv = Y[si];
        const iv = I[si];
        const qv = Q[si];

        out[di] = clampByte(yv + 0.9563 * iv + 0.6210 * qv);
        out[di + 1] = clampByte(yv - 0.2721 * iv - 0.6474 * qv);
        out[di + 2] = clampByte(yv - 1.1070 * iv + 1.7046 * qv);
        out[di + 3] = 255;
      }
    }

    this.workCtx.putImageData(outImg, 0, 0);

    // Step 9: Subtle Uncoated-Glass Veiling Glare on Saturated Ceiling Lights (physical optical haze, NOT neon bloom)
    if (smearAmt > 0.1) {
      this._applyOpticalVeilingGlare(this.workCtx, w, h, smearAmt);
    }

    // Step 10: Optional Timestamp (OFF by default — authentic DSC00161 had NO burned-in date!)
    if (dateText) {
      this._drawTimestamp(this.workCtx, w, h, dateText);
    }

    if (!isVideo && totalPx > 640 * 640) this._releaseBuffers();

    return this.workCanvas;
  }

  /** Horizontal box blur with a rightward lag, edges clamped. Cost doesn't grow with radius. */
  _laggedBoxBlur(src, dst, w, h, radius, lag) {
    const count = radius * 2 + 1;
    const last = w - 1;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += src[row + (k < 0 ? 0 : k > last ? last : k)];
      }
      const start = sum / count;
      for (let x = 0; x <= lag && x < w; x++) dst[row + x] = start;
      for (let x = lag + 1; x < w; x++) {
        const c = x - lag;
        const add = c + radius;
        const drop = c - radius - 1;
        sum += src[row + (add > last ? last : add)] - src[row + (drop < 0 ? 0 : drop)];
        dst[row + x] = sum / count;
      }
    }
  }

  /** cos/sin of the 3.58MHz carrier (~4 pixels per cycle) for each possible line + frame phase. */
  _getSubcarrierTables(w) {
    if (this._carrier && this._carrier[0].cos.length === w) return this._carrier;
    this._carrier = [0, 1, 2].map((halfTurns) => {
      const cos = new Float64Array(w);
      const sin = new Float64Array(w);
      for (let x = 0; x < w; x++) {
        const phase = x * 1.5707963 + halfTurns * Math.PI;
        cos[x] = Math.cos(phase);
        sin[x] = Math.sin(phase);
      }
      return { cos, sin };
    });
    return this._carrier;
  }

  _applyOpticalVeilingGlare(ctx, w, h, strength) {
    const gw = Math.max(64, w >> 2);
    const gh = Math.max(48, h >> 2);
    if (this.glareCanvas.width !== gw || this.glareCanvas.height !== gh) {
      this.glareCanvas.width = gw;
      this.glareCanvas.height = gh;
    }

    const gctx = this.glareCtx;
    gctx.clearRect(0, 0, gw, gh);
    gctx.drawImage(this.workCanvas, 0, 0, gw, gh);

    const gData = gctx.getImageData(0, 0, gw, gh);
    const d = gData.data;
    const threshold = 222;
    const invRange = 1 / (255 - threshold);

    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (lum > threshold) {
        const f = Math.min(1, (lum - threshold) * invRange);
        const f2 = f * f;
        d[i] = clampByte(d[i] * f2);
        d[i + 1] = clampByte(d[i + 1] * f2);
        d[i + 2] = clampByte(d[i + 2] * f2);
        d[i + 3] = 255;
      } else {
        d[i] = 0;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = 255;
      }
    }
    gctx.putImageData(gData, 0, 0);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.filter = `blur(${Math.max(4, Math.round(w / 72))}px)`;
    ctx.globalAlpha = Math.min(0.42, strength * 0.38);
    ctx.drawImage(this.glareCanvas, 0, 0, w, h);
    ctx.restore();
  }

  _drawTimestamp(ctx, w, h, text) {
    // Unified authentic lower-third VCR OSD Mono burn-in with crisp thin black stroke
    // Classic NTSC safe-title lower-third margin (~6% from bottom, ~5.5% from left)
    const fontSize = Math.max(13, Math.round(h * 0.044));
    const padX = Math.round(w * 0.055);
    const padY = Math.round(h * 0.06);

    ctx.save();
    ctx.font = `400 ${fontSize}px "VCR OSD Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    const x = padX;
    const y = h - padY;

    // Thin black stroke + pure white fill (authentic Backrooms / VCR lower-third look)
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(1.2, fontSize * 0.085);
    ctx.strokeText(text, x, y);

    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  /**
   * Full native-resolution sensor + NTSC signal pass followed by real browser
   * 4:2:0 JPEG encoding so the output file has genuine 8x8 DCT quantization.
   */
  async captureAuthenticJpeg(source, options) {
    const canvas = this.renderSensorFrame(source, {
      ...options,
      previewMaxWidth: null,
    });
    if (!canvas) return null;

    const quality = Math.max(0.14, Math.min(0.92, options.params.jpegQuality));
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64Len = dataUrl.length - dataUrl.indexOf(',') - 1;
    const byteSize = Math.round((base64Len * 3) / 4);

    return {
      dataUrl,
      width: canvas.width,
      height: canvas.height,
      byteSize,
    };
  }

  /**
   * Renders one video frame at full selected resolution and returns raw JPEG
   * binary bytes (Uint8Array) directly for zero-base64 piping into ffmpeg.
   */
  async captureJpegBytes(source, options) {
    const canvas = this.renderSensorFrame(source, {
      ...options,
      previewMaxWidth: null,
      isVideo: true,
    });
    if (!canvas) return null;

    const quality = Math.max(0.14, Math.min(0.92, options.params.jpegQuality));
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) return null;
    const buf = await blob.arrayBuffer();
    return {
      bytes: new Uint8Array(buf),
      canvas,
      width: canvas.width,
      height: canvas.height,
    };
  }
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
