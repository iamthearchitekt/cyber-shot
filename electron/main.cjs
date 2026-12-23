const { app, BrowserWindow, ipcMain, dialog, session, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

// Resolve bundled ffmpeg-static binary first (works out-of-the-box on friends' PCs without system ffmpeg!)
function resolveFfmpegPath() {
  try {
    const bundled = require('ffmpeg-static');
    if (bundled) {
      const unpacked = bundled.replace('app.asar', 'app.asar.unpacked');
      if (fs.existsSync(unpacked)) return unpacked;
      if (fs.existsSync(bundled)) return bundled;
    }
  } catch {
    // fallback to system PATH ffmpeg
  }
  return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegPath();

/**
 * Probes whether a media file actually contains an audio stream (prevents
 * ffmpeg filtergraph errors on silent Blender renders or mic-less recordings).
 */
function fileHasAudioStream(filePath) {
  return new Promise((resolve) => {
    if (!filePath || !fs.existsSync(filePath)) {
      resolve(false);
      return;
    }
    const proc = spawn(FFMPEG_BIN, ['-i', filePath], { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', () => resolve(false));
    proc.on('close', () => {
      resolve(/Stream\s+#\d+:\d+.*Audio:/i.test(stderr));
    });
  });
}

/**
 * Builds authentic early-2000s ffmpeg audio arguments for a given input index
 * (`audioInputIdx` = 1 for video export, 0 for live webcam recording),
 * scaled smoothly by `audioCrunch` (0..1, 0.5 = authentic baseline, 1.0 = blown-out distortion).
 */
function appendEraAudioArgs(args, audioMode, audioInputIdx, audioCrunch = 0.5) {
  const c = Math.max(0, Math.min(1, Number.isFinite(Number(audioCrunch)) ? Number(audioCrunch) : 0.5));

  if (audioMode === 'digicam02') {
    // 2002 Cyber-shot MPEG Movie: scalable sample-rate aliasing + 8-bit/5-bit crunch + clipping drive
    const sr = Math.round(16000 - c * 9000);         // 16k -> 11.5k (at 0.5) -> 7k
    const bits = Math.max(5, Math.round(10 - c * 5)); // 10-bit -> 8-bit (at 0.5) -> 5-bit
    const lp = Math.round(5100 - c * 2100);          // 5.1k -> 4.05k -> 3.0k
    const makeup = (2.5 + c * 8.5).toFixed(1);       // 2.5dB -> 6.8dB -> 11dB
    const preDrive = (0.9 + c * 1.9).toFixed(2);     // pushes harder into crusher/softclip
    const bitrate = c > 0.72 ? '32k' : '48k';
    args.push(
      '-map', `${audioInputIdx}:a:0`,
      '-af', `aformat=channel_layouts=mono,aresample=${sr},highpass=f=280,lowpass=f=${lp},equalizer=f=1850:t=q:w=1.4:g=${(3 + c * 5).toFixed(1)},acompressor=threshold=-20dB:ratio=${(4 + c * 8).toFixed(1)}:attack=5:release=170:makeup=${makeup},volume=${preDrive},acrusher=bits=${bits}:mode=log:aa=0,asoftclip=type=tanh,alimiter=limit=0.88,aresample=44100`,
      '-ac', '1',
      '-c:a', 'aac',
      '-b:a', bitrate
    );
  } else if (audioMode === 'handycam') {
    // MiniDV / NightShot Handycam: electret mic + scalable preamp hiss + aggressive AGC pumping
    const hiss = (0.002 + c * 0.011).toFixed(4);
    const maxGain = Math.round(7 + c * 15);          // 7 -> 15 -> 22
    const lp = Math.round(6800 - c * 1600);
    const drive = (0.95 + c * 1.35).toFixed(2);
    args.push(
      '-filter_complex', `anoisesrc=color=pink:amplitude=${hiss}[n];[${audioInputIdx}:a:0][n]amix=inputs=2:duration=first:normalize=0,aformat=channel_layouts=mono,highpass=f=220,lowpass=f=${lp},equalizer=f=2100:t=q:w=1.2:g=${(2.5 + c * 3.5).toFixed(1)},dynaudnorm=f=150:g=15:m=${maxGain}:r=0.9,volume=${drive},asoftclip=type=tanh,alimiter=limit=0.92[aout]`,
      '-map', '[aout]',
      '-ac', '1',
      '-c:a', 'aac',
      '-b:a', '96k'
    );
  } else if (audioMode === 'hi8tape') {
    // 1999 Blair Witch RCA Hi8 / VHS: scalable tape hiss + 60Hz hum + frantic AGC + tape saturation + wow/flutter
    const hiss = (0.0035 + c * 0.014).toFixed(4);
    const hum = (0.002 + c * 0.007).toFixed(4);
    const maxGain = Math.round(9 + c * 16);
    const lp = Math.round(5400 - c * 1600);
    const drive = (1.0 + c * 2.0).toFixed(2);
    const vib = (0.03 + c * 0.11).toFixed(3);
    args.push(
      '-filter_complex', `anoisesrc=color=pink:amplitude=${hiss}[n];sine=frequency=60,volume=${hum}[h];[${audioInputIdx}:a:0][n][h]amix=inputs=3:duration=first:normalize=0,aformat=channel_layouts=mono,highpass=f=180,lowpass=f=${lp},equalizer=f=1400:t=q:w=1.1:g=${(3 + c * 4).toFixed(1)},dynaudnorm=f=120:g=11:m=${maxGain}:r=0.92,volume=${drive},asoftclip=type=tanh,vibrato=f=3.2:d=${vib},alimiter=limit=0.9[aout]`,
      '-map', '[aout]',
      '-ac', '1',
      '-c:a', 'aac',
      '-b:a', '64k'
    );
  } else {
    // Clean original audio passthrough
    args.push(
      '-map', `${audioInputIdx}:a:0`,
      '-c:a', 'aac',
      '-b:a', '192k'
    );
  }
}

const APP_ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

let localServer = null;
let localServerBaseUrl = null;
let mainWindow = null;
let lastExportDir = null;

// Token -> absolute local media path map for secure 206 byte-range video streaming
const registeredMediaFiles = new Map();

// Active ffmpeg export state
let activeExport = null;

function registerLocalMedia(filePath) {
  const token = crypto.randomBytes(12).toString('hex');
  registeredMediaFiles.set(token, filePath);
  return `${localServerBaseUrl}/__local_media?id=${token}`;
}

function serveMediaRange(req, res, filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Media not found');
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : Math.min(start + 2 * 1024 * 1024, fileSize - 1);
    if (Number.isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

/**
 * Starts an embedded loopback-only HTTP server on fixed port 48161 (fallback 0)
 * so ES modules, local TTF fonts, getUserMedia webcam permissions, localStorage,
 * and 206 byte-range video streaming all work natively.
 */
function startEmbeddedServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');

      // Secure local video byte-range streaming endpoint
      if (parsed.pathname === '/__local_media') {
        const token = parsed.searchParams.get('id');
        const mediaPath = token ? registeredMediaFiles.get(token) : null;
        serveMediaRange(req, res, mediaPath);
        return;
      }

      const urlPath = decodeURIComponent(parsed.pathname);
      const safePath = path
        .normalize(urlPath === '/' ? '/index.html' : urlPath)
        .replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(APP_ROOT, safePath);

      if (!filePath.startsWith(APP_ROOT)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(err.code === 'ENOENT' ? 404 : 500, {
            'Content-Type': 'text/plain; charset=utf-8',
          });
          res.end(err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        res.end(data);
      });
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && !server._fallbackAttempted) {
        server._fallbackAttempted = true;
        server.listen(0, '127.0.0.1');
      } else {
        reject(err);
      }
    });

    server.on('listening', () => {
      const addr = server.address();
      localServer = server;
      localServerBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve(localServerBaseUrl);
    });

    // Prefer fixed loopback port so localStorage Memory Stick persists across app restarts
    server.listen(48161, '127.0.0.1');
  });
}

function createWindow(appUrl) {
  const iconPath = path.join(APP_ROOT, 'assets', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 960,
    minHeight: 650,
    title: 'Cyber-shot',
    backgroundColor: '#13161c',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    frame: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    console.log(`Cyber-shot Desktop Window ready (${appUrl})`);
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error(`Desktop load error (${code}): ${desc}`);
  });

  mainWindow.loadURL(appUrl);

  mainWindow.on('closed', () => {
    cancelActiveExport();
    mainWindow = null;
  });
}

function cancelActiveExport() {
  if (!activeExport) return;
  try {
    activeExport.canceled = true;
    if (activeExport.proc && !activeExport.proc.killed) {
      activeExport.proc.kill('SIGKILL');
    }
    if (activeExport.outputPath && fs.existsSync(activeExport.outputPath)) {
      fs.unlinkSync(activeExport.outputPath);
    }
  } catch {
    // ignore cleanup errors
  }
  activeExport = null;
}

function registerIpcHandlers() {
  // Custom frameless Winamp-style window controls
  ipcMain.handle('digicam:win-minimize', () => {
    if (mainWindow) mainWindow.minimize();
  });
  ipcMain.handle('digicam:win-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('digicam:win-close', () => {
    if (mainWindow) mainWindow.close();
  });

  // Native Save As JPG dialog
  ipcMain.handle('digicam:save-jpg', async (_event, { filename, dataUrl }) => {
    if (!mainWindow || !dataUrl) return { canceled: true };
    const defaultPath = path.join(lastExportDir, filename || 'DSC00161.JPG');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Early-2000s JPEG',
      defaultPath,
      filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
    fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'));
    lastExportDir = path.dirname(result.filePath);
    return { canceled: false, filePath: result.filePath };
  });

  // Batch export all Memory Stick photos into a chosen folder
  ipcMain.handle('digicam:save-all', async (_event, photos) => {
    if (!mainWindow || !Array.isArray(photos) || photos.length === 0) {
      return { canceled: true };
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Export All Memory Stick Photos to Folder',
      defaultPath: lastExportDir,
      properties: ['openDirectory', 'createDirectory'],
    });

    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true };
    }

    const outDir = result.filePaths[0];
    lastExportDir = outDir;
    let savedCount = 0;

    for (const p of photos) {
      if (!p.dataUrl || !p.filename) continue;
      const base64 = p.dataUrl.replace(/^data:image\/\w+;base64,/, '');
      const dest = path.join(outDir, path.basename(p.filename));
      fs.writeFileSync(dest, Buffer.from(base64, 'base64'));
      savedCount++;
    }

    return { canceled: false, folderPath: outDir, count: savedCount };
  });

  // Native Open Image dialog
  ipcMain.handle('digicam:open-image', async () => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Photo or Render',
      properties: ['openFile'],
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] },
      ],
    });

    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true };
    }

    const filePath = result.filePaths[0];
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'image/png';
    const data = fs.readFileSync(filePath);
    return {
      canceled: false,
      fileName: path.basename(filePath),
      dataUrl: `data:${mime};base64,${data.toString('base64')}`,
    };
  });

  // Native Open Video dialog -> returns byte-range stream URL + source path for ffmpeg audio muxing
  ipcMain.handle('digicam:open-video', async () => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Video or Blender Render',
      properties: ['openFile'],
      filters: [
        { name: 'Video Files', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi'] },
      ],
    });

    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true };
    }

    const filePath = result.filePaths[0];
    const streamUrl = registerLocalMedia(filePath);
    return {
      canceled: false,
      filePath,
      fileName: path.basename(filePath),
      streamUrl,
    };
  });

  // Register a dropped local video file path for byte-range streaming + audio muxing
  ipcMain.handle('digicam:register-video-path', async (_event, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false };
    return {
      ok: true,
      filePath,
      fileName: path.basename(filePath),
      streamUrl: registerLocalMedia(filePath),
    };
  });

  // Start frame-accurate ffmpeg MP4 export session
  ipcMain.handle('digicam:video-export-start', async (_event, opts) => {
    if (!mainWindow) return { canceled: true };
    cancelActiveExport();

    const { defaultFilename, sourceVideoPath, fps, audioMode, audioCrunch } = opts;
    const defaultPath = path.join(lastExportDir, defaultFilename || 'DSC00161_MOVIE.MP4');
    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Filtered MP4 Video',
      defaultPath,
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { canceled: true };
    }

    const outputPath = saveRes.filePath;
    lastExportDir = path.dirname(outputPath);

    const safeFps = Math.max(5, Math.min(60, Number(fps) || 29.97));
    const hasAudioInput =
      audioMode !== 'mute' &&
      Boolean(sourceVideoPath && fs.existsSync(sourceVideoPath)) &&
      (await fileHasAudioStream(sourceVideoPath));

    const args = [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(safeFps),
      '-i', 'pipe:0',
    ];

    if (hasAudioInput) {
      args.push('-i', sourceVideoPath);
    }

    args.push(
      '-map', '0:v:0',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-preset', 'fast',
      '-crf', '18',
      '-movflags', '+faststart'
    );

    if (hasAudioInput) {
      appendEraAudioArgs(args, audioMode, 1, audioCrunch);
      args.push('-shortest');
    } else {
      args.push('-an');
    }

    args.push(outputPath);

    try {
      const proc = spawn(FFMPEG_BIN, args, { windowsHide: true });
      let stderrLog = '';

      proc.stderr.on('data', (chunk) => {
        stderrLog += chunk.toString();
        if (stderrLog.length > 6000) stderrLog = stderrLog.slice(-6000);
      });

      const exitPromise = new Promise((resolve) => {
        proc.on('error', (err) => resolve({ code: -1, error: err.message }));
        proc.on('close', (code) => resolve({ code, stderr: stderrLog }));
      });

      activeExport = {
        proc,
        outputPath,
        exitPromise,
        canceled: false,
      };

      return { canceled: false, ok: true, outputPath };
    } catch (err) {
      return { canceled: false, ok: false, error: `Could not start ffmpeg: ${err.message}` };
    }
  });

  // Write one rendered JPEG frame Buffer into ffmpeg.stdin with proper backpressure
  ipcMain.handle('digicam:video-export-frame', async (_event, frameBytes) => {
    if (!activeExport || activeExport.canceled || !activeExport.proc?.stdin?.writable) {
      return { ok: false };
    }
    const buf = Buffer.from(frameBytes);
    const stdin = activeExport.proc.stdin;
    if (!stdin.write(buf)) {
      await new Promise((resolve) => stdin.once('drain', resolve));
    }
    return { ok: true };
  });

  // Finalize ffmpeg MP4 encoding and wait for clean mux
  ipcMain.handle('digicam:video-export-finish', async () => {
    if (!activeExport) return { ok: false, error: 'No active export' };
    const exp = activeExport;
    activeExport = null;

    if (exp.canceled) {
      return { ok: false, canceled: true };
    }

    try {
      exp.proc.stdin.end();
    } catch {
      // ignore if already closed
    }

    const result = await exp.exitPromise;
    if (result.code === 0) {
      return { ok: true, outputPath: exp.outputPath };
    }
    return {
      ok: false,
      error: result.error || `ffmpeg exited with code ${result.code}`,
      stderr: result.stderr,
    };
  });

  // Cancel in-progress video export
  ipcMain.handle('digicam:video-export-cancel', async () => {
    cancelActiveExport();
    return { ok: true };
  });

  // Save live webcam MediaRecorder buffer (WebM) -> real MP4 via local ffmpeg
  ipcMain.handle('digicam:cam-save-recording', async (_event, { webmBytes, defaultFilename, fps, audioMode, audioCrunch, hasAudio }) => {
    if (!mainWindow || !webmBytes) return { canceled: true };

    const defaultPath = path.join(lastExportDir, defaultFilename || 'CYBERSHOT_REC.mp4');
    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Recorded Camera Video (MP4)',
      defaultPath,
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { canceled: true };
    }

    const outputPath = saveRes.filePath;
    lastExportDir = path.dirname(outputPath);

    const tmpWebm = path.join(app.getPath('temp'), `cybershot_rec_${Date.now()}.webm`);
    fs.writeFileSync(tmpWebm, Buffer.from(webmBytes));

    const safeFps = Math.max(10, Math.min(60, Number(fps) || 24));
    const webmHasAudio =
      audioMode !== 'mute' &&
      (hasAudio !== false) &&
      (await fileHasAudioStream(tmpWebm));

    const args = [
      '-y',
      '-i', tmpWebm,
      '-map', '0:v:0',
      '-r', String(safeFps),
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-preset', 'fast',
      '-crf', '18',
      '-movflags', '+faststart',
    ];

    if (webmHasAudio) {
      appendEraAudioArgs(args, audioMode, 0, audioCrunch);
    } else {
      args.push('-an');
    }

    args.push(outputPath);

    return new Promise((resolve) => {
      const proc = spawn(FFMPEG_BIN, args, { windowsHide: true });
      let stderrLog = '';
      proc.stderr.on('data', (chunk) => {
        stderrLog += chunk.toString();
        if (stderrLog.length > 4000) stderrLog = stderrLog.slice(-4000);
      });
      proc.on('error', (err) => {
        try { fs.unlinkSync(tmpWebm); } catch {}
        resolve({ ok: false, error: `Could not start ffmpeg: ${err.message}` });
      });
      proc.on('close', (code) => {
        try { fs.unlinkSync(tmpWebm); } catch {}
        if (code === 0) {
          resolve({ ok: true, outputPath });
        } else {
          resolve({ ok: false, error: `ffmpeg exited with code ${code}`, stderr: stderrLog });
        }
      });
    });
  });

  // Reveal exported file or folder in Windows Explorer
  ipcMain.handle('digicam:reveal-path', async (_event, targetPath) => {
    if (!targetPath) return;
    if (fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      if (stat.isDirectory()) {
        await shell.openPath(targetPath);
      } else {
        shell.showItemInFolder(targetPath);
      }
    }
  });
}

app.whenReady().then(async () => {
  lastExportDir = app.getPath('pictures');

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media' || permission === 'camera' || permission === 'microphone' || permission === 'audioCapture') {
      callback(true);
    } else {
      callback(false);
    }
  });

  registerIpcHandlers();
  const appUrl = await startEmbeddedServer();
  createWindow(appUrl);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(appUrl);
    }
  });
});

app.on('window-all-closed', () => {
  cancelActiveExport();
  if (localServer) {
    localServer.close();
    localServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
