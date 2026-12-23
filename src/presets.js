/**
 * Research-backed early-2000s Backrooms & Found-Footage Camera Profiles.
 *
 * Grounded in real hardware measurements:
 * - DSC00161.JPG (Original Backrooms photo, Oshkosh WI, June 12 2002):
 *   Sony Cyber-shot, 640x480, 1/30s, f/2.8, ISO 190, 6.1mm, Flash OFF, center-weighted.
 * - MiniDV (Sony DCR-TRV series, 1999-2003):
 *   720x480i NTSC, true 4:1:1 horizontal chroma subsampling, 240-line field aliasing,
 *   V-CCD vertical highlight smear, sharp Y-channel edge peaking.
 * - Hi8 / VHS Tape (Kane Pixels / Analog Found Footage, 1996-2001):
 *   NTSC YIQ asymmetric chroma low-pass (I ~1.3MHz, Q ~0.4MHz), rightward chroma lag,
 *   3.58MHz cross-color aliasing, horizontally streaked tape noise, TBC line wander.
 * - Mavica MVC-FD75 (2000 Floppy Disk Cam):
 *   640x480 early 1/4" CCD with harsh RGGB Bayer aliasing and heavy 4:2:0 JPEG crunch.
 * - Analog CCTV (2001 420-TVL 3.6mm Interlaced Security Cam):
 *   512x384 240-line interlaced composite video, heavy barrel distortion, blown linear CCD highs.
 */

export const CAMERA_PRESETS = {
  dsc00161: {
    id: 'dsc00161',
    shortName: "DSC00161 '02",
    modelName: 'DSC-0161',
    brandLabel: 'CYBER-SHOT',
    year: 2002,
    filePrefix: 'DSC',
    fileStartNum: 160,
    resolutionLabel: '640×480',
    qualityBadge: 'VGA STD',
    exposureLabel: '1/30 F2.8 ISO190 6.1mm',
    stampStyle: 'digicam',
    tagline: 'Original Backrooms EXIF (June 2002) · 640×480 RGGB Bayer aliasing, T12 fluorescent cast, flat CCD mids',
    params: {
      width: 640,
      bayerAliasing: 0.78,      // Point-sampled RGGB Bayer mosaic + bilinear demosaic
      interlace: 0.0,           // Progressive CCD still frame
      ntscChromaBleed: 0.12,    // Subtle 4:2:0-like chroma softness before real JPEG
      chroma411: false,
      crossColor: 0.0,
      tbcJitter: 0.0,
      headSwitching: 0.0,
      fluorescentCri: 0.74,     // Real 546nm green-yellow mercury spike + low-CRI red/blue loss
      lumaPeaking: 0.62,        // Sony Y-channel coring/peaking halos
      ccdSmear: 0.36,           // Linear-light clipping + V-CCD vertical streak + veiling glare
      barrelDistortion: 0.28,   // 6.1mm compact wide-angle barrel bow
      sensorNoise: 0.34,        // Tight ISO 190 CCD readout/chroma grit
      tapeStreaks: 0.0,
      contrast: 0.96,           // Slightly flat, compressed 8-bit CCD midtones (NOT crushed cinema)
      shadowLift: 0.14,         // Muddy olive-slate shadow floor
      opticalFalloff: 0.16,     // Natural cos^4 lens falloff (no fake dark vignette ring)
      jpegQuality: 0.62,        // Authentic ~45-75KB 640x480 Cyber-shot JPEG
      flashStrength: 0.52,
    },
  },
  minidv99: {
    id: 'minidv99',
    shortName: "MINIDV '99",
    modelName: 'DCR-TRV17',
    brandLabel: 'HANDYCAM',
    year: 1999,
    filePrefix: 'DV_',
    fileStartNum: 1,
    resolutionLabel: '720×480i',
    qualityBadge: '4:1:1 DV',
    exposureLabel: '1/60 F2.0 GAIN+6dB',
    stampStyle: 'vcr',
    tagline: 'NTSC MiniDV Camcorder · True 4:1:1 chroma decimation, 480i field aliasing, V-CCD light smear',
    params: {
      width: 640,               // 4:3 square-pixel equivalent of 720x480 NTSC
      bayerAliasing: 0.42,
      interlace: 0.72,          // Authentic 240-line field aliasing + subtle inter-field comb
      ntscChromaBleed: 0.56,    // Sharp 4:1:1 horizontal chroma stepping
      chroma411: true,
      crossColor: 0.12,
      tbcJitter: 0.08,
      headSwitching: 0.0,
      fluorescentCri: 0.64,
      lumaPeaking: 0.78,        // Classic Handycam crisp-ringing edge enhancement
      ccdSmear: 0.68,           // Prominent interline-CCD vertical streaks from ceiling lights
      barrelDistortion: 0.34,
      sensorNoise: 0.38,
      tapeStreaks: 0.18,
      contrast: 1.06,
      shadowLift: 0.11,
      opticalFalloff: 0.18,
      jpegQuality: 0.58,
      flashStrength: 0.44,
    },
  },
  vhshi8: {
    id: 'vhshi8',
    shortName: "VHS / HI8 '96",
    modelName: 'CCD-TRV65',
    brandLabel: 'HI8 HANDYCAM',
    year: 1996,
    filePrefix: 'TAPE_',
    fileStartNum: 1,
    resolutionLabel: '480i NTSC',
    qualityBadge: 'SP ANALOG',
    exposureLabel: 'SP · CH03 · NTSC-M',
    stampStyle: 'vcr',
    tagline: 'Kane Pixels / Analog Tape · Asymmetric YIQ chroma bleed & lag, 3.58MHz cross-color, TBC wander',
    params: {
      width: 560,               // Narrower analog luma resolution (~250-330 TVL effective)
      bayerAliasing: 0.25,
      interlace: 0.84,          // Strong 240-line field aliasing
      ntscChromaBleed: 0.92,    // Heavy asymmetric I/Q horizontal smear + rightward phase lag
      chroma411: false,
      crossColor: 0.58,         // 3.58MHz subcarrier dot-crawl / luma-to-chroma aliasing
      tbcJitter: 0.52,          // Per-scanline horizontal time-base wander
      headSwitching: 0.65,      // Authentic ragged bottom 6px VCR head-switch band
      fluorescentCri: 0.68,
      lumaPeaking: 0.66,        // Analog coax ringing/overshoot
      ccdSmear: 0.56,
      barrelDistortion: 0.38,
      sensorNoise: 0.32,
      tapeStreaks: 0.76,        // Horizontally correlated magnetic tape luma/chroma streaks
      contrast: 1.04,
      shadowLift: 0.18,
      opticalFalloff: 0.22,
      jpegQuality: 0.52,
      flashStrength: 0.40,
    },
  },
  mavica00: {
    id: 'mavica00',
    shortName: "MAVICA '00",
    modelName: 'MVC-FD75',
    brandLabel: 'MAVICA',
    year: 2000,
    filePrefix: 'MVC-',
    fileStartNum: 1,
    resolutionLabel: '640×480',
    qualityBadge: '1.44MB FD',
    exposureLabel: '1/30 F1.8 ISO100',
    stampStyle: 'digicam',
    tagline: '2000 Floppy Disk CCD · Hard spatial & Bayer aliasing, olive shadows, authentic heavy JPEG DCT',
    params: {
      width: 640,
      bayerAliasing: 0.92,      // Very crude early 1/4" CCD point sampling + Bayer zippering
      interlace: 0.15,
      ntscChromaBleed: 0.24,
      chroma411: false,
      crossColor: 0.0,
      tbcJitter: 0.0,
      headSwitching: 0.0,
      fluorescentCri: 0.60,
      lumaPeaking: 0.86,        // Aggressive early DSP ringing
      ccdSmear: 0.48,
      barrelDistortion: 0.24,
      sensorNoise: 0.46,
      tapeStreaks: 0.0,
      contrast: 1.12,
      shadowLift: 0.12,
      opticalFalloff: 0.20,
      jpegQuality: 0.28,        // Had to fit 20-40 photos on a 1.44MB floppy disk
      flashStrength: 0.58,
    },
  },
  cctv01: {
    id: 'cctv01',
    shortName: "CCTV '01",
    modelName: 'SSC-DC374',
    brandLabel: 'ANALOG CCTV',
    year: 2001,
    filePrefix: 'CAM04_',
    fileStartNum: 1,
    resolutionLabel: '512×384i',
    qualityBadge: '420 TVL',
    exposureLabel: 'CAM 04 · 3.6mm · AGC',
    stampStyle: 'vcr',
    tagline: '420 TVL Interlaced Surveillance · Wide 3.6mm barrel bow, harsh AGC blowout, composite ringing',
    params: {
      width: 512,
      bayerAliasing: 0.60,
      interlace: 0.92,          // Harsh single-field security capture aliasing
      ntscChromaBleed: 0.68,
      chroma411: false,
      crossColor: 0.45,
      tbcJitter: 0.28,
      headSwitching: 0.25,
      fluorescentCri: 0.82,     // Sterile sickly desaturated fluorescent CCTV cast
      lumaPeaking: 0.90,        // Heavy coax detail enhancement overshoot
      ccdSmear: 0.82,           // Blown ceiling lights with strong vertical V-CCD bleed
      barrelDistortion: 0.78,   // Wide 3.6mm security lens bow
      sensorNoise: 0.56,        // High AGC gain noise in dim corridors
      tapeStreaks: 0.45,
      contrast: 1.16,
      shadowLift: 0.16,
      opticalFalloff: 0.26,
      jpegQuality: 0.42,
      flashStrength: 0.30,
      colorMode: 'color',
      irTorch: 0.0,
      shutterGhost: 0.0,
    },
  },
  bw01: {
    id: 'bw01',
    shortName: "B&W NIGHT '01",
    modelName: 'IR MONO 0-LUX',
    brandLabel: 'LOW-LIGHT B&W IR',
    year: 2001,
    filePrefix: 'BWIR_',
    fileStartNum: 1,
    resolutionLabel: '576×432i',
    qualityBadge: '0-LUX B&W',
    exposureLabel: 'NIGHT B&W · IR · +18dB',
    stampStyle: 'vcr',
    tagline: '2001 B&W Nighttime IR Cam · 850nm IR torch falloff, stark mono highlights, +18dB low-light grit, 480i aliasing',
    params: {
      width: 576,
      bayerAliasing: 0.48,      // Crisp spatial stair-stepping (monochrome IR CCD)
      interlace: 0.82,          // 480i interlaced scanlines & temporal motion combing
      ntscChromaBleed: 0.0,     // Pure monochrome luminance signal
      chroma411: false,
      crossColor: 0.0,
      tbcJitter: 0.22,
      headSwitching: 0.18,
      fluorescentCri: 0.0,
      lumaPeaking: 0.90,        // Harsh low-light monochrome edge peaking halos
      ccdSmear: 0.82,           // Blown IR reflections & V-CCD vertical streaks
      barrelDistortion: 0.56,   // Wide nighttime security / camcorder barrel bow
      sensorNoise: 0.86,        // Heavy +18dB low-light nighttime CCD amplifier grit
      tapeStreaks: 0.44,        // Horizontal high-gain scanline streaks in shadows
      contrast: 1.28,           // Stark nighttime IR B&W contrast (hot foreground, deep darks)
      shadowLift: 0.09,         // Subtle lifted noisy CRT dark floor
      opticalFalloff: 0.34,
      jpegQuality: 0.46,
      flashStrength: 0.0,
      colorMode: 'bw',
      irTorch: 0.82,            // On-axis 850nm IR illuminator beam + dark corridor dropoff
      shutterGhost: 0.28,       // Low-light slow-shutter ghost trail in Video mode
    },
  },
  nightshot00: {
    id: 'nightshot00',
    shortName: "NIGHTSHOT '00",
    modelName: '0-LUX IR',
    brandLabel: 'NIGHTSHOT',
    year: 2000,
    filePrefix: 'IR_',
    fileStartNum: 1,
    resolutionLabel: '640×480i',
    qualityBadge: 'IR +18dB',
    exposureLabel: 'NIGHTSHOT · 0 LUX · IR',
    stampStyle: 'vcr',
    tagline: '2000 0-Lux IR NightShot · 850nm IR torch falloff, pale seafoam-mint phosphor, +18dB AGC, slow-shutter ghost',
    params: {
      width: 640,
      bayerAliasing: 0.52,
      interlace: 0.82,          // Interlaced Handycam NightShot field structure
      ntscChromaBleed: 0.38,
      chroma411: true,
      crossColor: 0.0,
      tbcJitter: 0.22,
      headSwitching: 0.20,
      fluorescentCri: 0.0,
      lumaPeaking: 0.74,        // Ghostly bright outlines on close objects
      ccdSmear: 0.86,           // Heavy V-CCD streak + blown pale IR reflections
      barrelDistortion: 0.42,
      sensorNoise: 0.84,        // Heavy +18dB Sony NightShot low-light amplifier noise
      tapeStreaks: 0.46,        // Horizontal high-gain scanline streaks
      contrast: 1.18,
      shadowLift: 0.14,         // Lifted murky dark-teal shadow floor
      opticalFalloff: 0.34,
      jpegQuality: 0.46,
      flashStrength: 0.0,
      colorMode: 'nightshot',
      irTorch: 0.88,            // On-axis 850nm IR LED center beam + rapid dark corridor dropoff
      shutterGhost: 0.38,       // Authentic Super NightShot 1/15s slow-shutter temporal ghosting in Video
      filmGrain: 0.0,
      gateWeave: 0.0,
      coolBleak: 0.0,
    },
  },
  blair16mm: {
    id: 'blair16mm',
    shortName: "CP-16R 16MM",
    modelName: 'DOUBLE-X 7222',
    brandLabel: 'BLAIR WITCH 16MM',
    year: 1999,
    filePrefix: '16MM_',
    fileStartNum: 1,
    resolutionLabel: '720×540p',
    qualityBadge: '7222 B&W',
    exposureLabel: '24fps · CP-16R · EI 250',
    stampStyle: 'vcr',
    tagline: 'Blair Witch 16mm (CP-16R · Eastman Double-X 7222) · Panchromatic B&W S-curve, clumped silver grain, 16mm gate weave',
    params: {
      width: 720,
      bayerAliasing: 0.0,       // True optical celluloid — NO digital Bayer aliasing
      interlace: 0.0,           // Progressive 24fps film — NO video interlacing
      ntscChromaBleed: 0.0,
      chroma411: false,
      crossColor: 0.0,
      tbcJitter: 0.0,
      headSwitching: 0.0,
      fluorescentCri: 0.0,
      lumaPeaking: 0.22,        // Natural crisp optical acutance, not digital video halos
      ccdSmear: 0.34,           // Soft 16mm lens halation/glare (no vertical CCD streak)
      barrelDistortion: 0.18,   // Subtle vintage 16mm Angenieux zoom curvature
      sensorNoise: 0.0,         // Uses silver-halide filmGrain instead of digital CCD noise
      tapeStreaks: 0.0,
      contrast: 1.34,           // Classic punchy Eastman Double-X 7222 contrast & deep blacks
      shadowLift: 0.03,         // Rich crushed celluloid shadows
      opticalFalloff: 0.42,     // Vintage 16mm lens corner falloff
      jpegQuality: 0.70,        // Clean telecine transfer without chunky video blocks
      flashStrength: 0.0,
      colorMode: 'film16mm',
      irTorch: 0.0,
      shutterGhost: 0.0,
      filmGrain: 0.88,          // Organic midtone-weighted 16mm clumped silver-halide grain
      gateWeave: 0.65,          // Authentic mechanical 16mm film gate micro-weave in Video
      coolBleak: 0.0,
    },
  },
  blairHi8: {
    id: 'blairHi8',
    shortName: "RCA HI8 '99",
    modelName: 'PRO884HB HI8',
    brandLabel: 'BLAIR WITCH HI8',
    year: 1999,
    filePrefix: 'HI8_',
    fileStartNum: 1,
    resolutionLabel: '480×360i',
    qualityBadge: 'BETA-SP',
    exposureLabel: 'HI8 · 29.97i · 35MM BLOWUP',
    stampStyle: 'vcr',
    tagline: "Blair Witch Hi8 (Heather's RCA Camcorder) · Cold bleak woods AWB, soft ~380 TVL luma, heavy Hi8→35mm chroma bleed",
    params: {
      width: 480,               // Soft ~380-400 TVL consumer RCA Hi8 + Betacam SP transfer
      bayerAliasing: 0.28,
      interlace: 0.88,          // Heavy 29.97i analog Hi8 combing
      ntscChromaBleed: 0.96,    // Heavy consumer Hi8 asymmetric YIQ smear & rightward lag
      chroma411: false,
      crossColor: 0.48,
      tbcJitter: 0.62,          // Raw handheld consumer tape time-base jitter
      headSwitching: 0.72,      // Ragged Hi8/Betacam bottom head-switching line
      fluorescentCri: 0.0,
      lumaPeaking: 0.56,        // Soft analog ringing
      ccdSmear: 0.64,           // Blown halogen flashlight hotspots + V-CCD smear
      barrelDistortion: 0.36,
      sensorNoise: 0.68,        // Murky consumer Hi8 low-light woods AGC noise
      tapeStreaks: 0.84,        // Heavy multi-generation Hi8 → Betacam SP magnetic streaks
      contrast: 1.20,           // Harsh contrasty 35mm blowup print feel
      shadowLift: 0.06,         // Crushed dark Maryland woods shadows
      opticalFalloff: 0.44,     // Flashlight-in-the-dark corner dropoff
      jpegQuality: 0.48,
      flashStrength: 0.0,
      colorMode: 'color',
      irTorch: 0.32,            // Subtle single-bulb flashlight center hot-spot
      shutterGhost: 0.14,
      filmGrain: 0.28,          // Subtle 35mm theatrical blowup print grain over the Hi8 video!
      gateWeave: 0.25,
      coolBleak: 0.82,          // Signature cold desaturated bleak cyan-slate woods AWB
    },
  },
};

export const PRESET_ORDER = [
  'dsc00161',
  'minidv99',
  'vhshi8',
  'mavica00',
  'cctv01',
  'bw01',
  'nightshot00',
  'blair16mm',
  'blairHi8',
];

export const DATE_MODES = [
  { id: 'off', label: 'OFF' },
  { id: 'vcr_full', label: 'JUN 12 2002' },
  { id: 'era_short', label: "'02 06 12" },
  { id: 'era_time', label: '06/12/02 08:21' },
  { id: 'today', label: 'REAL DATE' },
];
