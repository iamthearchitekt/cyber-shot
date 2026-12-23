# Cyber-shot — Early-2000s & Backrooms CCD / NTSC Desktop Camera

A browser-based camera and photo processor engineered to reproduce the actual hardware optics, sensor aliasing, and NTSC signal degradation behind the original Backrooms photo (`DSC00161.JPG`, June 12, 2002 — Sony Cyber-shot, 640×480, 1/30s, f/2.8, ISO 190, 6.1mm, no flash) and late-90s/early-2000s found-footage camcorders (MiniDV, Hi8/VHS, Analog CCTV).

## Signal & Sensor Pipeline (No Gimmick Overlays)
1. **Optical Radial Barrel Distortion & Lateral CA**: Reproduces the subtle outward bow and radial red/blue magnification mismatch of compact 6.1mm / 3.6mm CCD lenses.
2. **True Spatial Aliasing & RGGB Bayer Demosaicing**: Disables browser bilinear smoothing, point-samples at native sensor resolution, encodes an RGGB Bayer Color Filter Array mosaic, and runs an early bilinear Bayer demosaic kernel—generating real stair-stepping, zipper edges, and color moiré on fine architectural grids.
3. **Linear-Light Interline CCD Physics**: Converts sRGB to linear light for per-channel full-well highlight clipping, column-integrated **V-CCD vertical charge smear** from blown ceiling fixtures, and subtle uncoated-glass veiling glare.
4. **T8/T12 Fluorescent CRI Matrix**: Models discontinuous mercury-vapor 546nm green/yellow spikes and low-CRI red/blue recession with a compressed 8-bit CCD tone curve and muddy olive-slate shadow floor (no flat yellow wash or fake dark vignette).
5. **480i Interlaced Field Aliasing**: Real 240-line field interpolation + inter-field horizontal comb offset for NTSC camcorder/CCTV profiles.
6. **True RGB ↔ YIQ NTSC Signal Processor**:
   - Sony-style Y-channel luma peaking/coring DSP (edge overshoot halos)
   - True MiniDV **4:1:1 horizontal chroma decimation** (1 chroma sample per 4 horizontal pixels)
   - Analog VHS/Hi8 asymmetric horizontal low-pass filtering (`I` ~1.3 MHz, `Q` ~0.4 MHz) + rightward chroma phase lag
   - Subtle 3.58 MHz composite cross-color aliasing, horizontally correlated magnetic tape streaks, and TBC scanline wander
7. **Real 4:2:0 JPEG Quantization**: Encodes captures through the browser's genuine JPEG encoder for authentic 8×8 DCT blocks and period-accurate file sizes.

## Camera Profiles
- `DSC00161 '02` — Original Backrooms EXIF (Sony Cyber-shot, 640×480, Flash OFF, Date OFF)
- `MINIDV '99` — Sony Handycam DCR-TRV17 (720×480i, true 4:1:1 chroma stepping, V-CCD smear)
- `VHS / HI8 '96` — Kane Pixels / Analog Tape (asymmetric YIQ chroma bleed & lag, 3.58 MHz cross-color, TBC wander)
- `MAVICA '00` — Sony MVC-FD75 (harsh Bayer aliasing + 1.44MB floppy JPEG compression)
- `CCTV '01` — 420 TVL Interlaced Surveillance (wide 3.6mm barrel bow, harsh AGC blowout)
- `B&W NIGHT '01` — 2001 Low-Light B&W Nighttime IR Cam (850nm IR torch center falloff, red-weighted mono luminance, +18dB AGC grit, 480i aliasing, slow-shutter ghosting in Video)
- `NIGHTSHOT '00` — 2000 Sony 0-Lux IR NightShot (850nm IR beam, authentic pale seafoam-mint phosphor palette, +18dB AGC noise, Super NightShot ghost trails in Video)
- `CP-16R 16MM` — *The Blair Witch Project* (1999) 16mm camera (Cinema Products CP-16R · Eastman Double-X 7222 panchromatic B&W S-curve, midtone-weighted clumped silver-halide grain, subtle mechanical 16mm gate weave in Video)
- `RCA HI8 '99` — *The Blair Witch Project* (1999) Hi8 camcorder (Heather's RCA PRO884HB → Betacam SP → 35mm blowup: ~380 TVL soft luma, bleak cold cyan-slate woods AWB, heavy chroma bleed, flashlight center cone, subtle 35mm blowup print grain)

- **Aspect Ratios & Resolutions**: Cycle between `4:3` (classic 2002 Cyber-shot / NTSC), `16:9` (low-res aliased widescreen), `1920×1080` (full 16:9 HD), `3:2` (35mm / early DSLR / native DV pixel grid), `1:1` (square), and `9:16` (vertical Shorts/Reels up to `1080×1920`) via the `AR` control and Sensor Resolution slider (`320`–`1920` long edge).
- **Photo, Video & Live Cam Recording (`● CAM` / `▣ PHOTO` / `▶ VIDEO`)**: Shoot still photos or record live filtered webcam video straight to `.mp4` (with optional camcorder mono mic EQ) in **CAM** mode, process still renders in **PHOTO** mode, or import `.mp4`/`.mov`/`.mkv`/`.webm` renders in **VIDEO** mode for scrubbable temporal preview and frame-accurate `ffmpeg` `.mp4` export.

## Run as a Local Desktop App
Install dependencies and run locally:
```powershell
npm install
npm start
```

### Build a Standalone Windows App (`Cyber-shot.exe`)
```powershell
npm run build:win
```
The built executable is output to `dist/win-unpacked/Cyber-shot.exe`.

### Or Run in a Web Browser
```powershell
node server.mjs
```
Then open `http://localhost:8765` in your browser.
