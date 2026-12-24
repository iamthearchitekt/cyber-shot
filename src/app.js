import { CAMERA_PRESETS, PRESET_ORDER, DATE_MODES } from './presets.js';
import { DigicamFilterEngine, computeSensorDimensions, formatDateStamp, loadImage } from './filterEngine.js';
import { digicamAudio, eraAudioProcessor, buildDegradedMicStream } from './audio.js';

const STORAGE_KEY = 'digicam2000s_memory_stick_v2';
const MAX_STORED_PHOTOS = 24;

const ASPECT_MODES = [
  { id: '4:3', label: '4:3', ratio: 4 / 3, cssClass: '', forceWidth: null },
  { id: '16:9', label: '16:9', ratio: 16 / 9, cssClass: 'wide-16-9', forceWidth: null },
  { id: '1080p', label: '1920×1080', ratio: 16 / 9, cssClass: 'wide-16-9', forceWidth: 1920 },
  { id: '3:2', label: '3:2', ratio: 3 / 2, cssClass: 'photo-3-2', forceWidth: null },
  { id: '1:1', label: '1:1', ratio: 1, cssClass: 'square-1-1', forceWidth: null },
  { id: '9:16', label: '9:16', ratio: 9 / 16, cssClass: 'tall-9-16', forceWidth: null },
];
const AR_CLASSES = ['wide-16-9', 'photo-3-2', 'square-1-1', 'tall-9-16'];

const VIDEO_FPS_MODES = [
  { label: '29.97', fps: 29.97 },
  { label: '24', fps: 24 },
  { label: '15 MPEG', fps: 15 },
  { label: '30', fps: 30 },
];

const VIDEO_AUDIO_MODES = [
  { id: 'original', label: 'ORIG' },
  { id: 'digicam02', label: "DIGICAM '02" },
  { id: 'handycam', label: 'HANDYCAM AGC' },
  { id: 'hi8tape', label: "HI8 TAPE '99" },
  { id: 'mute', label: 'MUTE' },
];

function formatTimecode(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00.0';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

function isMobilePhone() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (window.matchMedia && window.matchMedia('(max-width: 860px)').matches && navigator.maxTouchPoints > 0);
}

function pickBestRecordingMime() {
  if (typeof MediaRecorder === 'undefined') return { mimeType: '', ext: 'mp4' };
  const candidates = [
    // Native MP4 first — iPhone Safari & modern Chrome record true MP4 directly!
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: '', ext: 'webm' };
}

// Live camera cadence and preview size. If a phone can't keep up at 640px, the preview
// steps down; saved photos always render at full resolution.
const CAM_FPS = 30;
const LIVE_PREVIEW_STEPS = [640, 560, 480];
const LIVE_FRAME_BUDGET_MS = 30;

/**
 * Says when a <video> has a new frame worth rendering. A fixed timer drifts against the
 * video's own clock, repeating some frames and skipping others, which looks like jitter.
 */
class FrameGate {
  constructor(video) {
    this.video = video;
    this.fresh = false;
    this.lastEvent = -Infinity;
    this.lastRender = -Infinity;
    this.cbId = null;
    if (typeof video.requestVideoFrameCallback === 'function') {
      const onFrame = () => {
        this.fresh = true;
        this.lastEvent = performance.now();
        this.cbId = video.requestVideoFrameCallback(onFrame);
      };
      this.cbId = video.requestVideoFrameCallback(onFrame);
    }
  }

  take() {
    const now = performance.now();
    const since = now - this.lastRender;
    // Some browsers don't report frames for a hidden <video>; fall back to a timer there
    const reporting = now - this.lastEvent < 250;
    if (reporting ? !this.fresh || since < 20 : since < 1000 / CAM_FPS - 4) return false;
    this.fresh = false;
    this.lastRender = now;
    return true;
  }

  stop() {
    if (this.cbId !== null) this.video.cancelVideoFrameCallback?.(this.cbId);
    this.cbId = null;
  }
}

class DigicamApp {
  constructor() {
    this.engine = new DigicamFilterEngine();
    this.isMobile = isMobilePhone();

    // On phones open directly into live rear camera; on desktop start with default photo
    this.sourceMode = this.isMobile ? 'camera' : 'upload';
    this.presetId = 'dsc00161';
    this.params = { ...CAMERA_PRESETS[this.presetId].params };
    this.dateYear = CAMERA_PRESETS[this.presetId].year;
    this.aspectModeIdx = 0; // '4:3' | '16:9' | '1080p' | '3:2' | '1:1' | '9:16'
    this.dateModeIdx = 0;   // 'off'
    this.audioCrunch = 0.5; // 0..1 (50% = baseline authentic era audio, 100% = heavy clipping/AGC)
    this.zoom = 1.0;

    // Streams & photo state
    this.stream = null;
    this.cameraReady = false;
    this.facingMode = this.isMobile ? 'environment' : 'user';
    this.uploadedSource = null;
    this.uploadedOriginalUrl = null;
    this.rafId = null;
    this.uploadRenderPending = false;
    this.liveStepIdx = 0;
    this.liveCostAvg = 0;
    this.liveCostSamples = 0;

    // Video mode state
    this.videoLoaded = false;
    this.videoFilePath = null;
    this.videoFileName = '';
    this.videoObjectUrl = null;
    this.videoFpsIdx = 0;   // 29.97 NTSC
    this.videoAudioIdx = 0; // original audio
    this.videoRafId = null;
    this.videoFrameCounter = 0;
    this.isExportingVideo = false;
    this.exportCancelRequested = false;

    // Live camera video recording & auto-detected microphone state
    this.isRecordingCam = false;
    this.camRecorder = null;
    this.camRecordedChunks = [];
    this.camLiveAudioCleanup = null;
    this.camMicStream = null;
    this.camMicDevices = [];
    this.camMicDeviceIdx = 0;
    this.camMicAudioCtx = null;
    this.camMicAnalyser = null;
    this.camMicVuRaf = null;
    this.camRecHasAudio = false;
    this.camRecStartTime = 0;
    this.camRecTimerId = null;
    this.camMicIdx = 2; // default 'handycam' (HANDYCAM AGC)

    // Playback / gallery
    this.gallery = this._loadGallery();
    this.shotCounter = this._initShotCounter();
    this.playbackPhotoId = null;
    this.mobileRollOpen = false;

    this._cacheDom();
    this._buildPresetButtons();
    this._bindEvents();
    this._syncAllUI();

    if (document.fonts && document.fonts.load) {
      document.fonts.load('20px "VCR OSD Mono"').then(() => this._refreshCurrentView()).catch(() => {});
    }

    // Register offline PWA Service Worker and auto-refresh saved Home Screen app on update
    if (!window.desktopApi?.isDesktop && 'serviceWorker' in navigator && location.protocol === 'https:') {
      let swReloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swReloading) return;
        swReloading = true;
        window.location.reload();
      });
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
        reg.update().catch(() => {});
      }).catch(() => {});
    }

    if (this.isMobile) {
      this.setSourceMode('camera');
    } else {
      this.setSourceMode('upload');
    }
  }

  _cacheDom() {
    this.el = {
      tabCamera: document.getElementById('tabCamera'),
      tabUpload: document.getElementById('tabUpload'),
      tabVideo: document.getElementById('tabVideo'),
      winControls: document.getElementById('winControls'),
      winMinBtn: document.getElementById('winMinBtn'),
      winMaxBtn: document.getElementById('winMaxBtn'),
      winCloseBtn: document.getElementById('winCloseBtn'),
      engravedBrand: document.getElementById('engravedBrand'),
      engravedModel: document.getElementById('engravedModel'),
      engravedSpec: document.getElementById('engravedSpec'),
      ledAf: document.getElementById('ledAf'),
      shutterBtn: document.getElementById('shutterBtn'),
      bigShutterBtn: document.getElementById('bigShutterBtn'),
      bigShutterLabel: document.getElementById('bigShutterLabel'),

      lcdScreen: document.getElementById('lcdScreen'),
      lcdModePill: document.getElementById('lcdModePill'),
      lcdTftGrid: document.getElementById('lcdTftGrid'),
      cameraVideo: document.getElementById('cameraVideo'),
      sourceVideo: document.getElementById('sourceVideo'),
      previewCanvas: document.getElementById('previewCanvas'),
      playbackImage: document.getElementById('playbackImage'),
      compareOriginalImg: document.getElementById('compareOriginalImg'),

      lcdPrompt: document.getElementById('lcdPrompt'),
      promptTitle: document.getElementById('promptTitle'),
      promptSub: document.getElementById('promptSub'),
      startCamBtn: document.getElementById('startCamBtn'),
      switchToUploadBtn: document.getElementById('switchToUploadBtn'),
      dropOverlay: document.getElementById('dropOverlay'),

      exportOverlay: document.getElementById('exportOverlay'),
      exportTitle: document.getElementById('exportTitle'),
      exportBarFill: document.getElementById('exportBarFill'),
      exportMeta: document.getElementById('exportMeta'),
      cancelExportBtn: document.getElementById('cancelExportBtn'),

      playbackBar: document.getElementById('playbackBar'),
      playbackMeta: document.getElementById('playbackMeta'),
      pbDownloadBtn: document.getElementById('pbDownloadBtn'),
      pbDeleteBtn: document.getElementById('pbDeleteBtn'),
      pbBackBtn: document.getElementById('pbBackBtn'),

      camToolbar: document.getElementById('camToolbar'),
      camRecBtn: document.getElementById('camRecBtn'),
      camRecLabel: document.getElementById('camRecLabel'),
      camFlipBtn: document.getElementById('camFlipBtn'),
      camMicBtn: document.getElementById('camMicBtn'),
      camMicDeviceBtn: document.getElementById('camMicDeviceBtn'),
      camMicDot: document.getElementById('camMicDot'),
      camMicVuFill: document.getElementById('camMicVuFill'),
      camMicLabel: document.getElementById('camMicLabel'),
      camRecTimer: document.getElementById('camRecTimer'),
      mobileRollBtn: document.getElementById('mobileRollBtn'),
      mobileRollCount: document.getElementById('mobileRollCount'),
      closeRollBtn: document.getElementById('closeRollBtn'),
      bottomBay: document.getElementById('bottomBay'),

      importToolbar: document.getElementById('importToolbar'),
      fileInput: document.getElementById('fileInput'),
      pickFileBtn: document.getElementById('pickFileBtn'),
      compareBtn: document.getElementById('compareBtn'),

      videoToolbar: document.getElementById('videoToolbar'),
      videoFileInput: document.getElementById('videoFileInput'),
      videoPlayBtn: document.getElementById('videoPlayBtn'),
      videoScrubber: document.getElementById('videoScrubber'),
      videoTimecode: document.getElementById('videoTimecode'),
      pickVideoBtn: document.getElementById('pickVideoBtn'),
      videoFpsBtn: document.getElementById('videoFpsBtn'),
      videoAudioBtn: document.getElementById('videoAudioBtn'),
      videoCompareBtn: document.getElementById('videoCompareBtn'),
      videoFileName: document.getElementById('videoFileName'),

      zoomOutBtn: document.getElementById('zoomOutBtn'),
      zoomInBtn: document.getElementById('zoomInBtn'),
      zoomReadout: document.getElementById('zoomReadout'),
      presetGrid: document.getElementById('presetGrid'),
      presetYearTag: document.getElementById('presetYearTag'),
      presetTagline: document.getElementById('presetTagline'),

      aspectBtn: document.getElementById('aspectBtn'),
      aspectBtnLed: document.getElementById('aspectBtnLed'),
      aspectBtnState: document.getElementById('aspectBtnState'),
      dateBtn: document.getElementById('dateBtn'),
      dateBtnLed: document.getElementById('dateBtnLed'),
      dateBtnState: document.getElementById('dateBtnState'),
      menuToggleBtn: document.getElementById('menuToggleBtn'),
      menuBtnState: document.getElementById('menuBtnState'),

      tuneDrawer: document.getElementById('tuneDrawer'),
      memoryTray: document.getElementById('memoryTray'),
      closeMenuBtn: document.getElementById('closeMenuBtn'),
      resetPresetBtn: document.getElementById('resetPresetBtn'),

      slWidth: document.getElementById('slWidth'),
      slBayer: document.getElementById('slBayer'),
      slInterlace: document.getElementById('slInterlace'),
      slChroma: document.getElementById('slChroma'),
      slCri: document.getElementById('slCri'),
      slPeaking: document.getElementById('slPeaking'),
      slSmear: document.getElementById('slSmear'),
      slBarrel: document.getElementById('slBarrel'),
      slJpeg: document.getElementById('slJpeg'),
      slAudioCrunch: document.getElementById('slAudioCrunch'),

      valWidth: document.getElementById('valWidth'),
      valBayer: document.getElementById('valBayer'),
      valInterlace: document.getElementById('valInterlace'),
      valChroma: document.getElementById('valChroma'),
      valCri: document.getElementById('valCri'),
      valPeaking: document.getElementById('valPeaking'),
      valSmear: document.getElementById('valSmear'),
      valBarrel: document.getElementById('valBarrel'),
      valJpeg: document.getElementById('valJpeg'),
      valAudioCrunch: document.getElementById('valAudioCrunch'),

      memoryCount: document.getElementById('memoryCount'),
      memoryStrip: document.getElementById('memoryStrip'),
      memoryEmpty: document.getElementById('memoryEmpty'),
      exportAllBtn: document.getElementById('exportAllBtn'),
      clearGalleryBtn: document.getElementById('clearGalleryBtn'),
    };
    this.previewCtx = this.el.previewCanvas.getContext('2d');
  }

  _buildPresetButtons() {
    this.el.presetGrid.innerHTML = '';
    PRESET_ORDER.forEach((id) => {
      const p = CAMERA_PRESETS[id];
      const btn = document.createElement('button');
      btn.className = 'preset-btn';
      btn.dataset.presetId = id;
      btn.innerHTML = `
        <span class="preset-btn-name">${p.shortName}</span>
        <span class="preset-btn-sub">${p.modelName}</span>
      `;
      btn.addEventListener('click', () => {
        if (this.isExportingVideo) return;
        digicamAudio.playButtonClick(1950);
        this.selectPreset(id);
      });
      this.el.presetGrid.appendChild(btn);
    });
  }

  _bindEvents() {
    // Show & bind Winamp-style frameless window controls when running in Desktop app
    if (window.desktopApi?.isDesktop) {
      this.el.winControls.hidden = false;
      this.el.winMinBtn.addEventListener('click', () => window.desktopApi.winMinimize());
      this.el.winMaxBtn.addEventListener('click', () => window.desktopApi.winMaximize());
      this.el.winCloseBtn.addEventListener('click', () => window.desktopApi.winClose());
    }

    // Source Tabs (LIVE CAM / PHOTO / VIDEO)
    this.el.tabCamera.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick();
      this.setSourceMode('camera');
    });
    this.el.tabUpload.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick();
      this.setSourceMode('upload');
    });
    this.el.tabVideo.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick();
      this.setSourceMode('video');
    });

    // Prompt buttons
    this.el.startCamBtn.addEventListener('click', () => {
      digicamAudio.playButtonClick();
      if (this.sourceMode === 'upload') {
        this._openImagePicker();
      } else if (this.sourceMode === 'video') {
        this._openVideoPicker();
      } else {
        this.startCamera();
      }
    });
    this.el.switchToUploadBtn.addEventListener('click', () => {
      digicamAudio.playButtonClick();
      if (this.sourceMode === 'video') {
        this.setSourceMode('upload');
      } else if (this.sourceMode === 'upload') {
        this.setSourceMode('video');
      } else {
        this.setSourceMode('upload');
      }
    });

    // Top SNAP button always captures a still frame to the Memory Stick (even from Video!)
    this.el.shutterBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      this.capturePhoto();
    });

    // Big orange CTA button: exports MP4 in Video mode, snaps/saves still in Camera/Photo mode
    this.el.bigShutterBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      if (this.sourceMode === 'video' && !this.playbackPhotoId) {
        this.exportFilteredVideo();
      } else {
        this.capturePhoto();
      }
    });

    // Zoom rocker
    this.el.zoomInBtn.addEventListener('click', () => this.adjustZoom(0.25));
    this.el.zoomOutBtn.addEventListener('click', () => this.adjustZoom(-0.25));

    // Hardware function buttons
    this.el.aspectBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick(1840);
      this.aspectModeIdx = (this.aspectModeIdx + 1) % ASPECT_MODES.length;
      const mode = ASPECT_MODES[this.aspectModeIdx];
      if (mode.forceWidth) {
        this.params.width = mode.forceWidth;
      } else {
        this.params.width = CAMERA_PRESETS[this.presetId].params.width;
      }
      this.el.slWidth.value = Math.round(this.params.width);
      this._syncSliderReadouts();
      this._syncControlStates();
      if (this.sourceMode === 'camera' && this.cameraReady) {
        this.startCamera();
      } else {
        this._refreshCurrentView();
      }
    });

    this.el.dateBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick(1760);
      this.dateModeIdx = (this.dateModeIdx + 1) % DATE_MODES.length;
      this._syncControlStates();
      this._refreshCurrentView();
    });

    const toggleMenuDrawer = (open) => {
      this.el.tuneDrawer.hidden = !open;
      this.el.memoryTray.hidden = open;
      this.el.menuToggleBtn.classList.toggle('open', open);
      this.el.menuBtnState.textContent = open ? 'OPEN' : 'TUNE';
      if (open) {
        this.mobileRollOpen = false;
        this.el.bottomBay.classList.add('mobile-open');
      } else if (!this.mobileRollOpen) {
        this.el.bottomBay.classList.remove('mobile-open');
      }
    };

    this.el.menuToggleBtn.addEventListener('click', () => {
      digicamAudio.playButtonClick(1500);
      toggleMenuDrawer(this.el.tuneDrawer.hidden);
    });

    this.el.closeMenuBtn.addEventListener('click', () => {
      digicamAudio.playButtonClick(1500);
      toggleMenuDrawer(false);
    });

    if (this.el.mobileRollBtn) {
      this.el.mobileRollBtn.addEventListener('click', () => {
        digicamAudio.playButtonClick(1640);
        this.mobileRollOpen = !this.mobileRollOpen;
        this.el.tuneDrawer.hidden = true;
        this.el.memoryTray.hidden = false;
        this.el.menuToggleBtn.classList.remove('open');
        this.el.menuBtnState.textContent = 'TUNE';
        this.el.bottomBay.classList.toggle('mobile-open', this.mobileRollOpen);
      });
    }

    if (this.el.closeRollBtn) {
      this.el.closeRollBtn.addEventListener('click', () => {
        digicamAudio.playButtonClick(1500);
        this.mobileRollOpen = false;
        this.el.bottomBay.classList.remove('mobile-open');
      });
    }

    // Rear / Front lens switcher for phones
    if (this.el.camFlipBtn) {
      this.el.camFlipBtn.addEventListener('click', () => {
        if (this.isRecordingCam) return;
        digicamAudio.playButtonClick(1780);
        this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
        this.startCamera();
      });
    }

    this.el.resetPresetBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick(2050);
      this.audioCrunch = 0.5;
      eraAudioProcessor.setCrunch(this.audioCrunch);
      this.selectPreset(this.presetId);
    });

    this._bindSliders();

    // Photo Import
    this.el.pickFileBtn.addEventListener('click', () => this._openImagePicker());
    this.el.fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this.loadUploadedFile(file);
      e.target.value = '';
    });

    // Live Camera Video Recording & Mic Detection controls
    this.el.camRecBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      if (this.isRecordingCam) {
        this.stopCameraRecording();
      } else {
        this.startCameraRecording();
      }
    });

    this.el.camMicBtn.addEventListener('click', () => {
      if (this.isRecordingCam) return;
      digicamAudio.playButtonClick(1680);
      this.camMicIdx = (this.camMicIdx + 1) % VIDEO_AUDIO_MODES.length;
      this._syncVideoControls();
      this._updateMicMuteIndicator();
    });

    this.el.camMicDeviceBtn.addEventListener('click', async () => {
      if (this.isRecordingCam) return;
      digicamAudio.playButtonClick(1740);
      if (this.camMicDevices.length > 1) {
        this.camMicDeviceIdx = (this.camMicDeviceIdx + 1) % this.camMicDevices.length;
        await this._initLiveMicrophone(this.camMicDevices[this.camMicDeviceIdx].deviceId);
      } else {
        await this._initLiveMicrophone(null);
      }
    });

    // Attach live Web Audio era degradation processor to Video playback element
    eraAudioProcessor.attach(this.el.sourceVideo);

    // Video Import & Transport
    this.el.pickVideoBtn.addEventListener('click', () => this._openVideoPicker());
    this.el.videoFileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this.loadDroppedVideoFile(file);
      e.target.value = '';
    });

    this.el.videoPlayBtn.addEventListener('click', () => {
      if (!this.videoLoaded || this.isExportingVideo) return;
      digicamAudio.playButtonClick(1880);
      const vid = this.el.sourceVideo;
      if (vid.paused) {
        vid.play().catch(() => {});
      } else {
        vid.pause();
      }
    });

    this.el.videoScrubber.addEventListener('input', () => {
      if (!this.videoLoaded || this.isExportingVideo) return;
      const vid = this.el.sourceVideo;
      if (vid.duration > 0) {
        const t = (Number(this.el.videoScrubber.value) / 1000) * vid.duration;
        vid.currentTime = t;
      }
    });

    this.el.videoFpsBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick(1720);
      this.videoFpsIdx = (this.videoFpsIdx + 1) % VIDEO_FPS_MODES.length;
      this._syncVideoControls();
    });

    this.el.videoAudioBtn.addEventListener('click', () => {
      if (this.isExportingVideo) return;
      digicamAudio.playButtonClick(1680);
      this.videoAudioIdx = (this.videoAudioIdx + 1) % VIDEO_AUDIO_MODES.length;
      this._syncVideoControls();
      eraAudioProcessor.setMode(VIDEO_AUDIO_MODES[this.videoAudioIdx].id);
    });

    this.el.cancelExportBtn.addEventListener('click', () => {
      this.exportCancelRequested = true;
      if (window.desktopApi?.videoExportCancel) {
        window.desktopApi.videoExportCancel();
      }
    });

    // Source <video> events
    const vid = this.el.sourceVideo;
    vid.addEventListener('play', () => {
      this.el.videoPlayBtn.textContent = '❚❚';
      eraAudioProcessor.setMode(VIDEO_AUDIO_MODES[this.videoAudioIdx].id);
      eraAudioProcessor.setPlaying(true);
      this._startVideoPreviewLoop();
    });
    vid.addEventListener('pause', () => {
      this.el.videoPlayBtn.textContent = '▶';
      eraAudioProcessor.setPlaying(false);
      this._stopVideoPreviewLoop();
      if (!this.isExportingVideo) {
        this._renderSingleVideoFrame(false);
      }
    });
    vid.addEventListener('seeked', () => {
      if (!this.isExportingVideo && vid.paused) {
        this._updateVideoScrubberUI();
        this._renderSingleVideoFrame(false);
      }
    });
    vid.addEventListener('timeupdate', () => {
      if (!this.isExportingVideo) {
        this._updateVideoScrubberUI();
      }
    });

    // Hold to compare Original (Photo & Video)
    const showOrigPhoto = () => {
      if (this.sourceMode === 'upload' && this.uploadedOriginalUrl && !this.playbackPhotoId) {
        this.el.compareOriginalImg.src = this.uploadedOriginalUrl;
        this.el.compareOriginalImg.hidden = false;
      }
    };
    const showOrigVideo = () => {
      if (this.sourceMode === 'video' && this.videoLoaded && !this.playbackPhotoId && !this.isExportingVideo) {
        this.el.sourceVideo.hidden = false;
      }
    };
    const hideOrigAll = () => {
      this.el.compareOriginalImg.hidden = true;
      this.el.sourceVideo.hidden = true;
    };
    this.el.compareBtn.addEventListener('pointerdown', showOrigPhoto);
    this.el.videoCompareBtn.addEventListener('pointerdown', showOrigVideo);
    window.addEventListener('pointerup', hideOrigAll);
    this.el.compareBtn.addEventListener('pointerleave', hideOrigAll);
    this.el.videoCompareBtn.addEventListener('pointerleave', hideOrigAll);

    // Drag & Drop onto LCD screen (supports both photos AND videos!)
    const lcd = this.el.lcdScreen;
    ['dragenter', 'dragover'].forEach((evt) => {
      lcd.addEventListener(evt, (e) => {
        if (this.isExportingVideo) return;
        e.preventDefault();
        this.el.dropOverlay.hidden = false;
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      lcd.addEventListener(evt, (e) => {
        e.preventDefault();
        this.el.dropOverlay.hidden = true;
      });
    });
    lcd.addEventListener('drop', (e) => {
      if (this.isExportingVideo) return;
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (file.type.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi)$/i.test(file.name)) {
        this.loadDroppedVideoFile(file);
      } else if (file.type.startsWith('image/')) {
        this.loadUploadedFile(file);
      }
    });

    // Paste image from clipboard anywhere
    window.addEventListener('paste', (e) => {
      if (this.isExportingVideo) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) this.loadUploadedFile(file);
          break;
        }
      }
    });

    // Playback actions
    this.el.pbBackBtn.addEventListener('click', () => {
      digicamAudio.playButtonClick();
      this.exitPlayback();
    });
    this.el.pbDownloadBtn.addEventListener('click', () => {
      digicamAudio.playButtonClick(2100);
      const photo = this.gallery.find((p) => p.id === this.playbackPhotoId);
      if (photo) this._downloadPhoto(photo);
    });
    this.el.pbDeleteBtn.addEventListener('click', () => {
      digicamAudio.playButtonClick(1300);
      if (this.playbackPhotoId) this.deletePhoto(this.playbackPhotoId);
    });

    this.el.exportAllBtn.addEventListener('click', async () => {
      if (this.gallery.length === 0) return;
      digicamAudio.playButtonClick(2100);
      if (window.desktopApi?.isDesktop) {
        const res = await window.desktopApi.saveAllJpgs(
          this.gallery.map((p) => ({ filename: p.filename, dataUrl: p.dataUrl }))
        );
        if (res && !res.canceled) {
          this.el.lcdModePill.textContent = `EXPORTED ${res.count} JPG`;
          window.desktopApi.revealPath(res.folderPath);
          setTimeout(() => {
            if (!this.playbackPhotoId) {
              this.el.lcdModePill.textContent = this._getModePillText();
            }
          }, 1600);
        }
      } else {
        this.gallery.forEach((p) => this._downloadPhoto(p));
      }
    });

    this.el.clearGalleryBtn.addEventListener('click', () => {
      if (confirm('Format Memory Stick? This removes all saved photos from browser storage.')) {
        digicamAudio.playButtonClick(1200);
        this.gallery = [];
        this._saveGallery();
        this.exitPlayback();
        this._renderGallery();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (this.isExportingVideo) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (this.playbackPhotoId) {
          this.exitPlayback();
        } else if (this.sourceMode === 'video' && this.videoLoaded) {
          const v = this.el.sourceVideo;
          if (v.paused) v.play().catch(() => {});
          else v.pause();
        } else {
          this.capturePhoto();
        }
      } else if (e.key === '+' || e.key === '=') {
        this.adjustZoom(0.25);
      } else if (e.key === '-' || e.key === '_') {
        this.adjustZoom(-0.25);
      } else if (e.key === 'Escape' && this.playbackPhotoId) {
        this.exitPlayback();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.playbackPhotoId) {
        e.preventDefault();
        digicamAudio.playButtonClick(1250);
        this.deletePhoto(this.playbackPhotoId);
      }
    });
  }

  _bindSliders() {
    const updateFromSlider = (fn) => () => {
      if (this.isExportingVideo) return;
      fn();
      this._syncSliderReadouts();
      this._refreshCurrentView();
    };

    this.el.slWidth.addEventListener('input', updateFromSlider(() => {
      this.params.width = Number(this.el.slWidth.value);
    }));
    this.el.slBayer.addEventListener('input', updateFromSlider(() => {
      this.params.bayerAliasing = Number(this.el.slBayer.value) / 100;
    }));
    this.el.slInterlace.addEventListener('input', updateFromSlider(() => {
      this.params.interlace = Number(this.el.slInterlace.value) / 100;
    }));
    this.el.slChroma.addEventListener('input', updateFromSlider(() => {
      this.params.ntscChromaBleed = Number(this.el.slChroma.value) / 100;
    }));
    this.el.slCri.addEventListener('input', updateFromSlider(() => {
      this.params.fluorescentCri = Number(this.el.slCri.value) / 100;
    }));
    this.el.slPeaking.addEventListener('input', updateFromSlider(() => {
      this.params.lumaPeaking = Number(this.el.slPeaking.value) / 100;
    }));
    this.el.slSmear.addEventListener('input', updateFromSlider(() => {
      this.params.ccdSmear = Number(this.el.slSmear.value) / 100;
    }));
    this.el.slBarrel.addEventListener('input', updateFromSlider(() => {
      this.params.barrelDistortion = Number(this.el.slBarrel.value) / 100;
    }));
    this.el.slJpeg.addEventListener('input', updateFromSlider(() => {
      const crunch = Number(this.el.slJpeg.value);
      this.params.jpegQuality = Math.max(0.14, Math.min(0.92, (100 - crunch) / 100));
    }));
    this.el.slAudioCrunch.addEventListener('input', () => {
      this.audioCrunch = Number(this.el.slAudioCrunch.value) / 100;
      eraAudioProcessor.setCrunch(this.audioCrunch);
      this._syncSliderReadouts();
    });
  }

  _updateModeTabs(mode) {
    this.el.tabCamera.classList.toggle('active', mode === 'camera');
    this.el.tabUpload.classList.toggle('active', mode === 'upload');
    this.el.tabVideo.classList.toggle('active', mode === 'video');
    this.el.tabCamera.setAttribute('aria-selected', String(mode === 'camera'));
    this.el.tabUpload.setAttribute('aria-selected', String(mode === 'upload'));
    this.el.tabVideo.setAttribute('aria-selected', String(mode === 'video'));
  }

  selectPreset(id) {
    const preset = CAMERA_PRESETS[id];
    if (!preset) return;
    this.presetId = id;
    this.params = { ...preset.params };
    const mode = ASPECT_MODES[this.aspectModeIdx];
    if (mode.forceWidth) {
      this.params.width = mode.forceWidth;
    }
    this.dateYear = preset.year;
    this._syncAllUI();
    this._refreshCurrentView();
  }

  setSourceMode(mode) {
    if (this.isRecordingCam) {
      this.stopCameraRecording();
    }
    if (this.playbackPhotoId) this.exitPlayback();
    this.sourceMode = mode;
    this._updateModeTabs(mode);

    this.el.camToolbar.hidden = mode !== 'camera';
    this.el.camRecBtn.hidden = mode !== 'camera';
    this.el.importToolbar.hidden = mode !== 'upload';
    this.el.videoToolbar.hidden = mode !== 'video';

    if (mode !== 'camera') {
      this._stopLiveLoop();
      this._stopLiveMicrophone();
    }
    if (mode !== 'video') {
      this.el.sourceVideo.pause();
      eraAudioProcessor.setPlaying(false);
      this._stopVideoPreviewLoop();
    }

    if (mode === 'camera') {
      this.el.bigShutterLabel.textContent = 'TAKE PHOTO';
      if (!this.cameraReady) {
        this.startCamera();
      } else {
        this.el.lcdPrompt.hidden = true;
        this._startLiveLoop();
        this._initLiveMicrophone(this.camMicDevices[this.camMicDeviceIdx]?.deviceId || null);
      }
    } else if (mode === 'upload') {
      this.el.bigShutterLabel.textContent = this.isMobile ? 'SAVE PHOTO' : 'PROCESS & SAVE TO CARD';
      if (!this.uploadedSource) {
        this.previewCtx.clearRect(0, 0, this.el.previewCanvas.width, this.el.previewCanvas.height);
        this._showUploadPrompt();
      } else {
        this.el.lcdPrompt.hidden = true;
        this._refreshStaticPreview();
      }
    } else if (mode === 'video') {
      this.el.bigShutterLabel.textContent = this.isMobile ? 'EXPORT VIDEO' : 'EXPORT MP4 VIDEO';
      if (!this.videoLoaded) {
        this.previewCtx.clearRect(0, 0, this.el.previewCanvas.width, this.el.previewCanvas.height);
        this._showVideoPrompt();
      } else {
        this.el.lcdPrompt.hidden = true;
        this._renderSingleVideoFrame(false);
      }
    }

    this._syncControlStates();
    this._syncVideoControls();
  }

  async startCamera() {
    this._stopCameraStream();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this._showCameraPrompt(
        'NO WEBCAM DETECTED',
        'Camera API is unavailable in this context. Switch to PHOTO or VIDEO to import a file.'
      );
      return;
    }

    try {
      const mode = ASPECT_MODES[this.aspectModeIdx];
      const isWide = mode.ratio > 1.5;
      const videoConstraints = {
        width: { ideal: isWide ? 1920 : 1280 },
        height: { ideal: isWide ? 1080 : 960 },
        frameRate: { ideal: CAM_FPS },
      };
      if (this.isMobile) {
        videoConstraints.facingMode = { ideal: this.facingMode };
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });

      this.stream = stream;
      this.el.cameraVideo.srcObject = stream;
      await this.el.cameraVideo.play();
      this.cameraReady = true;

      if (this.sourceMode === 'camera') {
        this.el.lcdPrompt.hidden = true;
        this._startLiveLoop();
        // Auto-detect active system microphone immediately when entering CAM mode
        this._initLiveMicrophone(this.camMicDevices[this.camMicDeviceIdx]?.deviceId || null);
      }
    } catch {
      this.cameraReady = false;
      this._showCameraPrompt(
        'CAMERA ACCESS BLOCKED',
        'Allow webcam access to shoot live, or switch to PHOTO or VIDEO to import a file.'
      );
    }
  }

  _stopCameraStream() {
    this._stopLiveLoop();
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.cameraReady = false;
  }

  _showCameraPrompt(title, sub) {
    this.el.promptTitle.textContent = title;
    this.el.promptSub.textContent = sub;
    this.el.startCamBtn.textContent = 'START CAMERA';
    this.el.switchToUploadBtn.textContent = 'PHOTO MODE';
    this.el.lcdPrompt.hidden = false;
  }

  _showUploadPrompt() {
    this.el.promptTitle.textContent = this.isMobile ? 'CHOOSE A PHOTO' : 'DROP OR CHOOSE A PHOTO';
    this.el.promptSub.textContent = this.isMobile
      ? 'Pick a photo from your library to process through the Cyber-shot sensor.'
      : 'Select an image file, drag & drop it onto the LCD screen, or paste from your clipboard (Ctrl+V).';
    this.el.startCamBtn.textContent = 'CHOOSE PHOTO';
    this.el.switchToUploadBtn.textContent = 'VIDEO MODE';
    this.el.lcdPrompt.hidden = false;
  }

  _showVideoPrompt() {
    this.el.promptTitle.textContent = this.isMobile ? 'CHOOSE A VIDEO' : 'DROP OR CHOOSE A VIDEO';
    this.el.promptSub.textContent = this.isMobile
      ? 'Pick a video from your library to preview live and export with early-2000s video & audio.'
      : 'Import an MP4, MOV, MKV, or WEBM clip (e.g. a Blender render) to preview live and export frame-accurate MP4 video.';
    this.el.startCamBtn.textContent = 'CHOOSE VIDEO';
    this.el.switchToUploadBtn.textContent = 'PHOTO MODE';
    this.el.lcdPrompt.hidden = false;
  }

  async _openImagePicker() {
    if (window.desktopApi?.isDesktop) {
      const res = await window.desktopApi.openImageDialog();
      if (res && !res.canceled && res.dataUrl) {
        await this._applyDataUrlImage(res.dataUrl);
      }
      return;
    }
    this.el.fileInput.click();
  }

  async _openVideoPicker() {
    if (window.desktopApi?.isDesktop) {
      const res = await window.desktopApi.openVideoDialog();
      if (res && !res.canceled && res.streamUrl) {
        await this._loadVideoUrl(res.streamUrl, res.filePath, res.fileName);
      }
      return;
    }
    this.el.videoFileInput.click();
  }

  async loadDroppedVideoFile(file) {
    if (window.desktopApi?.isDesktop) {
      const localPath = window.desktopApi.getPathForFile(file);
      if (localPath) {
        const res = await window.desktopApi.registerVideoPath(localPath);
        if (res?.ok) {
          await this._loadVideoUrl(res.streamUrl, res.filePath, res.fileName);
          return;
        }
      }
    }
    if (this.videoObjectUrl) {
      URL.revokeObjectURL(this.videoObjectUrl);
    }
    this.videoObjectUrl = URL.createObjectURL(file);
    await this._loadVideoUrl(this.videoObjectUrl, null, file.name);
  }

  async _loadVideoUrl(url, filePath, fileName) {
    this.engine.resetTemporalState();
    this.sourceMode = 'video';
    this._updateModeTabs('video');
    this.el.camToolbar.hidden = true;
    this.el.camRecBtn.hidden = true;
    this.el.importToolbar.hidden = true;
    this.el.videoToolbar.hidden = false;
    this.el.bigShutterLabel.textContent = this.isMobile ? 'EXPORT VIDEO' : 'EXPORT MP4 VIDEO';
    this._stopLiveLoop();

    const vid = this.el.sourceVideo;
    vid.pause();
    vid.src = url;
    vid.load();

    try {
      await new Promise((resolve, reject) => {
        const onLoaded = () => { cleanup(); resolve(); };
        const onErr = () => { cleanup(); reject(new Error('Could not decode video')); };
        const cleanup = () => {
          vid.removeEventListener('loadeddata', onLoaded);
          vid.removeEventListener('error', onErr);
        };
        vid.addEventListener('loadeddata', onLoaded);
        vid.addEventListener('error', onErr);
      });

      this.videoLoaded = true;
      this.videoFilePath = filePath || null;
      this.videoFileName = fileName || 'VIDEO.MP4';
      this.videoFrameCounter = 0;

      // Auto-match 16:9 if the imported video is widescreen and user is still on default 4:3
      const vidAspect = vid.videoWidth / Math.max(1, vid.videoHeight);
      if (vidAspect > 1.55 && this.aspectModeIdx === 0) {
        this.aspectModeIdx = 1; // 16:9 aliased widescreen
      }

      this.el.videoPlayBtn.disabled = false;
      this.el.videoScrubber.disabled = false;
      this.el.videoCompareBtn.disabled = false;
      this.el.videoFileName.textContent = this.videoFileName;
      this.el.lcdPrompt.hidden = true;
      this.exitPlayback();
      this._syncSliderReadouts();
      this._syncControlStates();
      this._syncVideoControls();
      this._updateVideoScrubberUI();
      this._renderSingleVideoFrame(false);
    } catch {
      this.videoLoaded = false;
      alert('Could not decode that video file. Try MP4 (H.264), MOV, or WEBM.');
      this._showVideoPrompt();
    }
  }

  async _applyDataUrlImage(dataUrl) {
    try {
      const img = await loadImage(dataUrl);
      this.sourceMode = 'upload';
      this._updateModeTabs('upload');
      this.el.camToolbar.hidden = true;
      this.el.camRecBtn.hidden = true;
      this.el.importToolbar.hidden = false;
      this.el.videoToolbar.hidden = true;
      this.el.bigShutterLabel.textContent = this.isMobile ? 'SAVE PHOTO' : 'PROCESS & SAVE TO CARD';
      this._stopLiveLoop();
      this.el.sourceVideo.pause();
      this._stopVideoPreviewLoop();

      this.uploadedSource = img;
      this.uploadedOriginalUrl = dataUrl;
      this.el.compareBtn.disabled = false;
      this.zoom = 1.0;
      this.el.lcdPrompt.hidden = true;
      this.exitPlayback();
      this._syncControlStates();
      this._refreshStaticPreview();
    } catch {
      alert('Could not decode that image file.');
    }
  }

  async loadUploadedFile(file) {
    const reader = new FileReader();
    reader.onload = async () => {
      await this._applyDataUrlImage(reader.result);
    };
    reader.readAsDataURL(file);
  }

  adjustZoom(delta) {
    if (this.isExportingVideo) return;
    const next = Math.max(1.0, Math.min(3.5, Math.round((this.zoom + delta) * 4) / 4));
    if (next !== this.zoom) {
      digicamAudio.playZoomStep(delta > 0);
      this.zoom = next;
      this._syncControlStates();
      this._refreshCurrentView();
    }
  }

  _getActiveAspectRatio() {
    return ASPECT_MODES[this.aspectModeIdx].ratio;
  }

  _getModePillText() {
    const arLabel = ASPECT_MODES[this.aspectModeIdx].label;
    const prefix = this.sourceMode === 'camera' ? 'REC' : this.sourceMode === 'video' ? 'VIDEO' : 'PHOTO';
    return `${prefix} · ${arLabel}`;
  }

  _getCurrentDateText() {
    const mode = DATE_MODES[this.dateModeIdx].id;
    return formatDateStamp(mode, this.dateYear);
  }

  _refreshCurrentView() {
    if (this.sourceMode === 'upload') {
      this._refreshStaticPreview();
    } else if (this.sourceMode === 'video' && this.videoLoaded && this.el.sourceVideo.paused) {
      this._renderSingleVideoFrame(false);
    }
  }

  _startLiveLoop() {
    if (this.rafId) return;
    const video = this.el.cameraVideo;
    this.liveCostAvg = 0;
    this.liveCostSamples = 0;

    this.camFrameGate = new FrameGate(video);

    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      if (this.sourceMode !== 'camera' || !this.cameraReady || this.playbackPhotoId) return;
      if (!this.camFrameGate.take()) return;

      const t0 = performance.now();
      const rendered = this.engine.renderSensorFrame(video, {
        params: this.params,
        zoom: this.zoom,
        aspectRatio: this._getActiveAspectRatio(),
        mirror: false,
        dateText: this._getCurrentDateText(),
        previewMaxWidth: LIVE_PREVIEW_STEPS[this.liveStepIdx],
        frameIndex: ++this.videoFrameCounter,
        isVideo: true,
      });

      if (rendered) {
        this._blitToLcd(rendered);
        this._trackLiveCost(performance.now() - t0);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /** Step the live preview down when frames keep missing the camera's cadence. */
  _trackLiveCost(ms) {
    this.liveCostSamples++;
    if (this.liveCostSamples <= 10) return; // ignore JIT warm-up
    this.liveCostAvg = this.liveCostAvg ? this.liveCostAvg * 0.9 + ms * 0.1 : ms;
    // Never resize mid-recording: the recorder is capturing this canvas
    if (this.isRecordingCam || this.liveCostSamples < 40) return;
    if (this.liveCostAvg > LIVE_FRAME_BUDGET_MS && this.liveStepIdx < LIVE_PREVIEW_STEPS.length - 1) {
      this.liveStepIdx++;
      this.liveCostAvg = 0;
      this.liveCostSamples = 0;
    }
  }

  _stopLiveLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.camFrameGate?.stop();
    this.camFrameGate = null;
  }

  _startVideoPreviewLoop() {
    if (this.videoRafId) return;
    this.liveCostAvg = 0;
    this.liveCostSamples = 0;
    this.videoFrameGate = new FrameGate(this.el.sourceVideo);
    const tick = () => {
      this.videoRafId = requestAnimationFrame(tick);
      if (this.sourceMode !== 'video' || !this.videoLoaded || this.el.sourceVideo.paused || this.isExportingVideo || this.playbackPhotoId) {
        return;
      }
      if (!this.videoFrameGate.take()) return;

      const t0 = performance.now();
      const fps = VIDEO_FPS_MODES[this.videoFpsIdx].fps;
      const frameIdx = Math.floor(this.el.sourceVideo.currentTime * fps);
      const rendered = this.engine.renderSensorFrame(this.el.sourceVideo, {
        params: this.params,
        zoom: this.zoom,
        aspectRatio: this._getActiveAspectRatio(),
        mirror: false,
        dateText: this._getCurrentDateText(),
        previewMaxWidth: LIVE_PREVIEW_STEPS[this.liveStepIdx],
        frameIndex: frameIdx,
        isVideo: true,
      });
      if (rendered) {
        this._blitToLcd(rendered);
        this._trackLiveCost(performance.now() - t0);
      }
    };
    this.videoRafId = requestAnimationFrame(tick);
  }

  _stopVideoPreviewLoop() {
    if (this.videoRafId) {
      cancelAnimationFrame(this.videoRafId);
      this.videoRafId = null;
    }
    this.videoFrameGate?.stop();
    this.videoFrameGate = null;
  }

  async _renderSingleVideoFrame(fastPreview = false) {
    if (!this.videoLoaded || this.playbackPhotoId || this.isExportingVideo) return;
    const vid = this.el.sourceVideo;
    if (vid.readyState < 2) return;

    const fps = VIDEO_FPS_MODES[this.videoFpsIdx].fps;
    const frameIdx = Math.floor(vid.currentTime * fps);

    if (fastPreview) {
      const rendered = this.engine.renderSensorFrame(vid, {
        params: this.params,
        zoom: this.zoom,
        aspectRatio: this._getActiveAspectRatio(),
        mirror: false,
        dateText: this._getCurrentDateText(),
        previewMaxWidth: 640,
        frameIndex: frameIdx,
        isVideo: true,
      });
      if (rendered) this._blitToLcd(rendered);
      return;
    }

    const result = await this.engine.captureAuthenticJpeg(vid, {
      params: this.params,
      zoom: this.zoom,
      aspectRatio: this._getActiveAspectRatio(),
      mirror: false,
      dateText: this._getCurrentDateText(),
      frameIndex: frameIdx,
      isVideo: true,
    });
    if (result) {
      const decoded = await loadImage(result.dataUrl);
      this._blitToLcd(decoded, result.width, result.height);
    }
  }

  _updateVideoScrubberUI() {
    const vid = this.el.sourceVideo;
    const dur = vid.duration || 0;
    const cur = vid.currentTime || 0;
    if (dur > 0) {
      this.el.videoScrubber.value = String(Math.round((cur / dur) * 1000));
    }
    this.el.videoTimecode.textContent = `${formatTimecode(cur)} / ${formatTimecode(dur)}`;
  }

  async _refreshStaticPreview() {
    if (this.sourceMode !== 'upload' || !this.uploadedSource || this.playbackPhotoId) return;
    if (this.uploadRenderPending) return;
    this.uploadRenderPending = true;

    requestAnimationFrame(async () => {
      try {
        const result = await this.engine.captureAuthenticJpeg(this.uploadedSource, {
          params: this.params,
          zoom: this.zoom,
          aspectRatio: this._getActiveAspectRatio(),
          mirror: false,
          dateText: this._getCurrentDateText(),
        });
        if (result) {
          const decoded = await loadImage(result.dataUrl);
          this._blitToLcd(decoded, result.width, result.height);
        }
      } finally {
        this.uploadRenderPending = false;
      }
    });
  }

  _blitToLcd(source, customW, customH) {
    const canvas = this.el.previewCanvas;
    const targetW = customW || source.width;
    const targetH = customH || source.height;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    this.previewCtx.imageSmoothingEnabled = false;
    this.previewCtx.drawImage(source, 0, 0, targetW, targetH);
  }

  async _initLiveMicrophone(preferredDeviceId = null) {
    this._stopLiveMicrophone();
    if (this.sourceMode !== 'camera' || !navigator.mediaDevices?.getUserMedia) return;

    try {
      // Request raw un-beautified mic audio (disable modern Zoom/WebRTC DSP so real room + 2000s degradation shine!)
      const audioConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (preferredDeviceId) {
        audioConstraints.deviceId = { exact: preferredDeviceId };
      }

      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      });

      this.camMicStream = micStream;

      // Enumerate all available microphones so user sees exact auto-detected input & can cycle if multiple exist
      if (navigator.mediaDevices.enumerateDevices) {
        const all = await navigator.mediaDevices.enumerateDevices();
        this.camMicDevices = all.filter((d) => d.kind === 'audioinput');
      }

      const activeTrack = micStream.getAudioTracks()[0];
      const activeSettings = activeTrack?.getSettings?.() || {};
      const matchedIdx = this.camMicDevices.findIndex((d) => d.deviceId === activeSettings.deviceId);
      if (matchedIdx >= 0) this.camMicDeviceIdx = matchedIdx;

      const rawLabel = activeTrack?.label || this.camMicDevices[this.camMicDeviceIdx]?.label || 'Default Mic';
      const shortLabel = rawLabel.replace(/^Default\s*-\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'Mic Ready';

      this.el.camMicLabel.textContent = shortLabel;
      this.el.camMicDeviceBtn.title = `Active Mic: ${rawLabel}${this.camMicDevices.length > 1 ? ' (click to switch)' : ''}`;
      this._updateMicMuteIndicator();
      this._startMicVuMeter(micStream);
    } catch {
      this.camMicStream = null;
      this.el.camMicLabel.textContent = 'NO MIC';
      this.el.camMicDot.className = 'mic-dot';
      this.el.camMicVuFill.style.width = '0%';
      this.el.camMicDeviceBtn.title = 'No microphone detected (click to retry)';
    }
  }

  _updateMicMuteIndicator() {
    const isMuted = VIDEO_AUDIO_MODES[this.camMicIdx].id === 'mute';
    if (!this.camMicStream) {
      this.el.camMicDot.className = 'mic-dot';
      return;
    }
    this.el.camMicDot.className = 'mic-dot ' + (isMuted ? 'muted' : 'live');
    if (isMuted) {
      this.el.camMicVuFill.style.width = '0%';
    }
  }

  _startMicVuMeter(stream) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.camMicAudioCtx = new AudioCtx();
      const src = this.camMicAudioCtx.createMediaStreamSource(stream);
      const analyser = this.camMicAudioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.camMicAnalyser = analyser;

      const data = new Uint8Array(analyser.fftSize);
      let lastVu = 0;
      const tick = (now) => {
        if (!this.camMicAnalyser) return;
        this.camMicVuRaf = requestAnimationFrame(tick);
        if (now - lastVu < 80) return; // the meter doesn't need to redraw every display frame
        lastVu = now;
        if (VIDEO_AUDIO_MODES[this.camMicIdx].id === 'mute') {
          this.el.camMicVuFill.style.width = '0%';
          return;
        }
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const pct = Math.min(100, Math.round(rms * 380));
        this.el.camMicVuFill.style.width = `${pct}%`;
      };
      this.camMicVuRaf = requestAnimationFrame(tick);
    } catch {
      // ignore VU setup issues
    }
  }

  _stopLiveMicrophone() {
    if (this.camMicVuRaf) {
      cancelAnimationFrame(this.camMicVuRaf);
      this.camMicVuRaf = null;
    }
    this.camMicAnalyser = null;
    if (this.camMicAudioCtx) {
      this.camMicAudioCtx.close().catch(() => {});
      this.camMicAudioCtx = null;
    }
    if (this.camMicStream) {
      this.camMicStream.getTracks().forEach((t) => t.stop());
      this.camMicStream = null;
    }
    if (this.el?.camMicVuFill) {
      this.el.camMicVuFill.style.width = '0%';
    }
  }

  async startCameraRecording() {
    if (this.sourceMode !== 'camera' || !this.cameraReady || this.isRecordingCam) {
      if (!this.cameraReady) {
        this.startCamera();
      }
      return;
    }

    const canvasStream = this.el.previewCanvas.captureStream(CAM_FPS);
    const tracks = [...canvasStream.getVideoTracks()];
    const audioMode = VIDEO_AUDIO_MODES[this.camMicIdx].id;

    // Ensure auto-detected mic is live before starting if audio isn't muted
    if (this.camLiveAudioCleanup) {
      this.camLiveAudioCleanup();
      this.camLiveAudioCleanup = null;
    }

    if (audioMode !== 'mute') {
      if (!this.camMicStream) {
        await this._initLiveMicrophone(this.camMicDevices[this.camMicDeviceIdx]?.deviceId || null);
      }
      if (this.camMicStream) {
        // On phones/web (no local ffmpeg), run live Web Audio degradation right into MediaRecorder!
        if (!window.desktopApi?.isDesktop && audioMode !== 'original') {
          const deg = buildDegradedMicStream(this.camMicStream, audioMode, this.audioCrunch);
          this.camLiveAudioCleanup = deg.cleanup;
          deg.stream.getAudioTracks().forEach((t) => tracks.push(t));
        } else {
          this.camMicStream.getAudioTracks().forEach((t) => tracks.push(t));
        }
      }
    }

    this.camRecHasAudio = tracks.some((t) => t.kind === 'audio');
    const combinedStream = new MediaStream(tracks);
    const chosenRec = pickBestRecordingMime();
    const mimeType = chosenRec.mimeType;
    this.camRecExt = chosenRec.ext;

    this.camRecordedChunks = [];
    try {
      this.camRecorder = mimeType
        ? new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: 4500000 })
        : new MediaRecorder(combinedStream);
    } catch (err) {
      alert(`Could not start camera recording: ${err.message}`);
      return;
    }

    this.camRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.camRecordedChunks.push(e.data);
      }
    };

    this.camRecorder.onstop = async () => {
      const blob = new Blob(this.camRecordedChunks, { type: mimeType || 'video/mp4' });
      this.camRecordedChunks = [];
      if (this.camLiveAudioCleanup) {
        this.camLiveAudioCleanup();
        this.camLiveAudioCleanup = null;
      }
      await this._finalizeCameraRecording(blob);
    };

    digicamAudio.playFocusBeep();
    this.isRecordingCam = true;
    this.camRecStartTime = performance.now();
    this.camRecorder.start(250);

    this.el.camRecLabel.textContent = 'STOP 00:00';
    this.el.camRecBtn.classList.add('recording');
    this.el.camRecTimer.hidden = false;
    this.el.ledAf.classList.add('lit');
    this.el.lcdModePill.textContent = '● REC · LIVE';

    this.camRecTimerId = setInterval(() => {
      const elapsed = (performance.now() - this.camRecStartTime) / 1000;
      const tc = formatTimecode(elapsed);
      this.el.camRecTimer.textContent = `● REC ${tc}`;
      this.el.camRecLabel.textContent = `STOP ${tc.slice(0, 5)}`;
    }, 100);
  }

  stopCameraRecording() {
    if (!this.isRecordingCam) return;
    this.isRecordingCam = false;
    if (this.camRecTimerId) {
      clearInterval(this.camRecTimerId);
      this.camRecTimerId = null;
    }
    this.el.camRecLabel.textContent = 'REC VIDEO';
    this.el.camRecBtn.classList.remove('recording');
    this.el.camRecTimer.hidden = true;
    this.el.ledAf.classList.remove('lit');

    digicamAudio.playButtonClick(1450);
    if (this.camRecorder && this.camRecorder.state !== 'inactive') {
      this.camRecorder.stop();
    }
  }

  async _finalizeCameraRecording(blob) {
    if (!blob || blob.size === 0) return;
    const preset = CAMERA_PRESETS[this.presetId];
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    const defaultFilename = `${preset.filePrefix}REC_${stamp}.mp4`;

    if (window.desktopApi?.isDesktop && window.desktopApi.camSaveRecording) {
      this.el.lcdModePill.textContent = 'SAVING MP4...';
      const arr = new Uint8Array(await blob.arrayBuffer());
      const audioMode = VIDEO_AUDIO_MODES[this.camMicIdx].id;
      const res = await window.desktopApi.camSaveRecording({
        webmBytes: arr,
        defaultFilename,
        fps: CAM_FPS,
        audioMode,
        audioCrunch: this.audioCrunch,
        hasAudio: this.camRecHasAudio,
      });
      if (res && !res.canceled) {
        if (res.ok) {
          digicamAudio.playShutter(false);
          this.el.lcdModePill.textContent = 'SAVED REC MP4';
          window.desktopApi.revealPath(res.outputPath);
        } else {
          alert(`Could not save MP4: ${res.error || 'Unknown error'}`);
        }
      }
      setTimeout(() => {
        if (!this.playbackPhotoId && !this.isRecordingCam) {
          this.el.lcdModePill.textContent = this._getModePillText();
        }
      }, 1600);
      return;
    }

    // Mobile / Web PWA save: use native iOS/Android Share Sheet (Save Video to Photos) or direct download
    const ext = this.camRecExt || (blob.type.includes('mp4') ? 'mp4' : 'webm');
    const finalName = defaultFilename.replace(/\.mp4$/i, `.${ext}`);
    await this._saveBlobOnWebOrMobile(blob, finalName, blob.type || `video/${ext}`);
  }

  async _saveBlobOnWebOrMobile(blob, filename, mimeType) {
    if (this.isMobile && navigator.share && navigator.canShare) {
      try {
        const file = new File([blob], filename, { type: mimeType });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: filename });
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /**
   * Browser / Mobile real-time Video Export via Canvas captureStream + live EraAudioProcessor
   * (used on iPhone/Android/Web where desktop ffmpeg isn't present).
   */
  async _exportVideoInBrowser() {
    const vid = this.el.sourceVideo;
    const duration = vid.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const preset = CAMERA_PRESETS[this.presetId];
    const fps = VIDEO_FPS_MODES[this.videoFpsIdx].fps;
    const audioMode = VIDEO_AUDIO_MODES[this.videoAudioIdx].id;
    const chosen = pickBestRecordingMime();
    const baseStem = (this.videoFileName || 'MOVIE').replace(/\.[^/.]+$/, '');
    const outName = `${preset.filePrefix}${baseStem}_${preset.year}.${chosen.ext}`;

    vid.pause();
    this._stopVideoPreviewLoop();
    this.isExportingVideo = true;
    this.exportCancelRequested = false;
    this.engine.resetTemporalState();

    // Export runs in real time, so use the size this phone has shown it can keep up with
    const exportMaxWidth = this.isMobile ? LIVE_PREVIEW_STEPS[this.liveStepIdx] : null;

    // Render first frame so previewCanvas has exact export dimensions
    await this._seekVideoExact(vid, 0);
    const first = this.engine.renderSensorFrame(vid, {
      params: this.params,
      zoom: this.zoom,
      aspectRatio: this._getActiveAspectRatio(),
      mirror: false,
      dateText: this._getCurrentDateText(),
      previewMaxWidth: exportMaxWidth,
      frameIndex: 0,
      isVideo: true,
    });
    if (first) this._blitToLcd(first);

    const canvasStream = this.el.previewCanvas.captureStream(fps);
    const tracks = [...canvasStream.getVideoTracks()];

    if (audioMode !== 'mute') {
      eraAudioProcessor.setMode(audioMode);
      eraAudioProcessor.setCrunch(this.audioCrunch);
      const audioStream = eraAudioProcessor.getCaptureStream();
      if (audioStream) {
        audioStream.getAudioTracks().forEach((t) => tracks.push(t));
      }
    } else {
      eraAudioProcessor.setMode('mute');
    }

    const combined = new MediaStream(tracks);
    const chunks = [];
    let recorder;
    try {
      recorder = chosen.mimeType
        ? new MediaRecorder(combined, { mimeType: chosen.mimeType, videoBitsPerSecond: 4500000 })
        : new MediaRecorder(combined);
    } catch (err) {
      this.isExportingVideo = false;
      alert(`Video export is not supported in this browser: ${err.message}`);
      return;
    }

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: chosen.mimeType || `video/${chosen.ext}` }));
    });

    this.el.exportOverlay.hidden = false;
    this.el.exportTitle.textContent = `RECORDING ${chosen.ext.toUpperCase()}...`;
    this.el.exportBarFill.style.width = '0%';
    this.el.exportMeta.textContent = '0%';
    this.el.ledAf.classList.add('lit');

    const prevLoop = vid.loop;
    vid.loop = false;
    let exportRaf = null;
    const frameGate = new FrameGate(vid);
    let frameIdx = 0;

    const renderTick = () => {
      if (this.exportCancelRequested || vid.ended || vid.paused) return;
      exportRaf = requestAnimationFrame(renderTick);
      if (!frameGate.take()) return;
      const rendered = this.engine.renderSensorFrame(vid, {
        params: this.params,
        zoom: this.zoom,
        aspectRatio: this._getActiveAspectRatio(),
        mirror: false,
        dateText: this._getCurrentDateText(),
        previewMaxWidth: exportMaxWidth,
        frameIndex: frameIdx++,
        isVideo: true,
      });
      if (rendered) this._blitToLcd(rendered);
      const pct = Math.min(100, Math.round((vid.currentTime / duration) * 100));
      this.el.exportBarFill.style.width = `${pct}%`;
      this.el.exportMeta.textContent = `${formatTimecode(vid.currentTime)} / ${formatTimecode(duration)} · ${pct}%`;
    };

    try {
      recorder.start(250);
      await vid.play();
      eraAudioProcessor.setPlaying(true);
      exportRaf = requestAnimationFrame(renderTick);

      await new Promise((resolve) => {
        const check = setInterval(() => {
          if (this.exportCancelRequested || vid.ended) {
            clearInterval(check);
            resolve();
          }
        }, 80);
      });

      if (exportRaf) cancelAnimationFrame(exportRaf);
      vid.pause();
      eraAudioProcessor.setPlaying(false);
      if (recorder.state !== 'inactive') recorder.stop();
      const blob = await donePromise;

      if (!this.exportCancelRequested && blob.size > 0) {
        digicamAudio.playShutter(false);
        this.el.lcdModePill.textContent = `SAVED ${chosen.ext.toUpperCase()}`;
        await this._saveBlobOnWebOrMobile(blob, outName, blob.type);
      }
    } finally {
      if (exportRaf) cancelAnimationFrame(exportRaf);
      frameGate.stop();
      this.isExportingVideo = false;
      this.exportCancelRequested = false;
      this.el.exportOverlay.hidden = true;
      this.el.ledAf.classList.remove('lit');
      vid.loop = prevLoop;
      vid.currentTime = 0;
      setTimeout(() => {
        if (!this.playbackPhotoId) this.el.lcdModePill.textContent = this._getModePillText();
      }, 1600);
    }
  }

  /**
   * Frame-accurate offline MP4 export: steps every frame of the loaded video,
   * runs the full temporal Bayer/CCD/NTSC YIQ + 4:2:0 JPEG pipeline, and pipes
   * raw JPEG frames directly into ffmpeg with audio preservation.
   */
  async exportFilteredVideo() {
    if (!this.videoLoaded) {
      this._openVideoPicker();
      return;
    }
    if (!window.desktopApi?.isDesktop) {
      await this._exportVideoInBrowser();
      return;
    }

    const vid = this.el.sourceVideo;
    const duration = vid.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      alert('Video duration could not be read.');
      return;
    }

    vid.pause();
    this._stopVideoPreviewLoop();

    const preset = CAMERA_PRESETS[this.presetId];
    const fps = VIDEO_FPS_MODES[this.videoFpsIdx].fps;
    const audioMode = VIDEO_AUDIO_MODES[this.videoAudioIdx].id;
    const totalFrames = Math.max(1, Math.floor(duration * fps));
    const baseStem = (this.videoFileName || 'MOVIE').replace(/\.[^/.]+$/, '');
    const defaultFilename = `${preset.filePrefix}${baseStem}_${preset.year}.mp4`;

    const startRes = await window.desktopApi.videoExportStart({
      defaultFilename,
      sourceVideoPath: this.videoFilePath,
      fps,
      audioMode,
      audioCrunch: this.audioCrunch,
    });

    if (!startRes || startRes.canceled) return;
    if (!startRes.ok) {
      alert(startRes.error || 'Could not start ffmpeg export. Make sure ffmpeg is installed in PATH.');
      return;
    }

    digicamAudio.playFocusBeep();
    this.isExportingVideo = true;
    this.exportCancelRequested = false;
    this.engine.resetTemporalState();

    const { w, h } = computeSensorDimensions(this.params.width, this._getActiveAspectRatio());
    this.el.exportOverlay.hidden = false;
    this.el.exportTitle.textContent = `ENCODING ${w}×${h} @ ${VIDEO_FPS_MODES[this.videoFpsIdx].label} FPS`;
    this.el.exportBarFill.style.width = '0%';
    this.el.exportMeta.textContent = `FRAME 0 / ${totalFrames} · 0%`;
    this.el.ledAf.classList.add('lit');

    const prevTime = vid.currentTime;
    const prevLoop = vid.loop;
    vid.loop = false;

    try {
      for (let i = 0; i < totalFrames; i++) {
        if (this.exportCancelRequested) break;

        const targetTime = Math.min(duration - 0.002, i / fps);
        await this._seekVideoExact(vid, targetTime);
        if (this.exportCancelRequested) break;

        const frame = await this.engine.captureJpegBytes(vid, {
          params: this.params,
          zoom: this.zoom,
          aspectRatio: this._getActiveAspectRatio(),
          mirror: false,
          dateText: this._getCurrentDateText(),
          frameIndex: i,
        });

        if (!frame) break;

        // Live preview of the exact frame being encoded
        this._blitToLcd(frame.canvas, frame.width, frame.height);

        const writeRes = await window.desktopApi.videoExportFrame(frame.bytes);
        if (!writeRes?.ok) {
          throw new Error('ffmpeg pipe closed unexpectedly during export');
        }

        const pct = Math.round(((i + 1) / totalFrames) * 100);
        this.el.exportBarFill.style.width = `${pct}%`;
        this.el.exportMeta.textContent = `FRAME ${i + 1} / ${totalFrames} · ${pct}%`;

        // Yield periodically so UI & Cancel stay responsive
        if (i % 2 === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      if (this.exportCancelRequested) {
        await window.desktopApi.videoExportCancel();
        this.el.lcdModePill.textContent = 'EXPORT CANCELED';
      } else {
        this.el.exportTitle.textContent = 'MUXING MP4 AUDIO & FINALIZING...';
        const finRes = await window.desktopApi.videoExportFinish();
        if (finRes?.ok) {
          digicamAudio.playShutter(false);
          this.el.lcdModePill.textContent = 'EXPORTED MP4';
          window.desktopApi.revealPath(finRes.outputPath);
        } else {
          alert(`Export failed: ${finRes?.error || 'Unknown ffmpeg error'}`);
        }
      }
    } catch (err) {
      await window.desktopApi.videoExportCancel();
      alert(`Video export error: ${err.message}`);
    } finally {
      this.isExportingVideo = false;
      this.exportCancelRequested = false;
      this.el.exportOverlay.hidden = true;
      this.el.ledAf.classList.remove('lit');
      vid.loop = prevLoop;
      vid.currentTime = prevTime;
      setTimeout(() => {
        if (!this.playbackPhotoId) {
          this.el.lcdModePill.textContent = this._getModePillText();
        }
      }, 1800);
    }
  }

  _seekVideoExact(video, timeSec) {
    return new Promise((resolve) => {
      if (Math.abs(video.currentTime - timeSec) < 0.001 && video.readyState >= 2) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', done);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 1500);
      video.addEventListener('seeked', done, { once: true });
      video.currentTime = timeSec;
    });
  }

  async capturePhoto() {
    if (this.playbackPhotoId) {
      this.exitPlayback();
      return;
    }

    let activeSource = null;
    if (this.sourceMode === 'camera' && this.cameraReady) {
      activeSource = this.el.cameraVideo;
    } else if (this.sourceMode === 'upload' && this.uploadedSource) {
      activeSource = this.uploadedSource;
    } else if (this.sourceMode === 'video' && this.videoLoaded) {
      activeSource = this.el.sourceVideo;
    }
    if (!activeSource) return;

    const preset = CAMERA_PRESETS[this.presetId];

    // 1. Access LED blink + piezo double-beep
    this.el.ledAf.classList.add('lit');
    digicamAudio.playFocusBeep();

    await this._sleep(110);

    // 2. Shutter release sound
    digicamAudio.playShutter(false);

    // 3. Full native-res sensor/NTSC pass + genuine 4:2:0 JPEG encoding
    const result = await this.engine.captureAuthenticJpeg(activeSource, {
      params: this.params,
      zoom: this.zoom,
      aspectRatio: this._getActiveAspectRatio(),
      mirror: false,
      dateText: this._getCurrentDateText(),
      frameIndex: this.videoFrameCounter,
      isVideo: this.sourceMode === 'video',
    });

    setTimeout(() => {
      this.el.ledAf.classList.remove('lit');
    }, 240);

    if (!result) return;

    this.shotCounter = Math.max(this.shotCounter + 1, preset.fileStartNum || 1);
    const numStr = String(this.shotCounter).padStart(5, '0');
    const filename = `${preset.filePrefix}${numStr}.JPG`;

    const photoRecord = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      filename,
      presetName: preset.shortName,
      modelName: preset.modelName,
      width: result.width,
      height: result.height,
      byteSize: result.byteSize,
      dataUrl: result.dataUrl,
      createdAt: Date.now(),
    };

    this.gallery.unshift(photoRecord);
    if (this.gallery.length > MAX_STORED_PHOTOS) {
      this.gallery = this.gallery.slice(0, MAX_STORED_PHOTOS);
    }
    this._saveGallery();
    this._renderGallery();

    const decoded = await loadImage(result.dataUrl);
    this._blitToLcd(decoded, result.width, result.height);
    this.el.lcdModePill.textContent = `SAVED · ${filename}`;
    setTimeout(() => {
      if (!this.playbackPhotoId) {
        this.el.lcdModePill.textContent = this._getModePillText();
      }
    }, 1100);
  }

  openPlayback(photoId) {
    const photo = this.gallery.find((p) => p.id === photoId);
    if (!photo) return;
    digicamAudio.playButtonClick(1800);
    this.el.sourceVideo.pause();
    this.playbackPhotoId = photo.id;

    this.el.playbackImage.src = photo.dataUrl;
    this.el.playbackImage.hidden = false;
    this.el.playbackBar.hidden = false;
    this.el.lcdTftGrid.hidden = true;
    this.el.lcdPrompt.hidden = true;
    this.el.compareOriginalImg.hidden = true;
    this.el.sourceVideo.hidden = true;
    this._applyLcdAspectClass(photo.width / photo.height);

    const kb = Math.max(1, Math.round(photo.byteSize / 1024));
    this.el.playbackMeta.textContent = `${photo.filename} · ${photo.width}×${photo.height} · ${kb}KB · ${photo.presetName}`;
    this.el.lcdModePill.textContent = 'PLAYBACK · 1:1';
    this._renderGallery();
  }

  exitPlayback() {
    this.playbackPhotoId = null;
    this.el.playbackImage.hidden = true;
    this.el.playbackBar.hidden = true;
    this.el.lcdTftGrid.hidden = false;
    this._applyLcdAspectClass(this._getActiveAspectRatio());
    this.el.lcdModePill.textContent = this._getModePillText();
    if (this.sourceMode === 'camera' && !this.cameraReady) {
      this.el.lcdPrompt.hidden = false;
    } else if (this.sourceMode === 'upload' && !this.uploadedSource) {
      this._showUploadPrompt();
    } else if (this.sourceMode === 'video' && !this.videoLoaded) {
      this._showVideoPrompt();
    }
    this._renderGallery();
    this._refreshCurrentView();
  }

  deletePhoto(photoId) {
    this.gallery = this.gallery.filter((p) => p.id !== photoId);
    this._saveGallery();
    if (this.playbackPhotoId === photoId) {
      this.exitPlayback();
    } else {
      this._renderGallery();
    }
  }

  async _downloadPhoto(photo) {
    if (window.desktopApi?.isDesktop) {
      const res = await window.desktopApi.saveJpg(photo.filename, photo.dataUrl);
      if (res && !res.canceled) {
        this.el.lcdModePill.textContent = `EXPORTED · ${photo.filename}`;
        setTimeout(() => {
          this.el.lcdModePill.textContent = this.playbackPhotoId
            ? 'PLAYBACK · 1:1'
            : this._getModePillText();
        }, 1400);
      }
      return;
    }

    // On phones, open native iOS/Android Share Sheet so user can tap "Save Image" right to Photos!
    if (this.isMobile && navigator.share) {
      try {
        const res = await fetch(photo.dataUrl);
        const blob = await res.blob();
        await this._saveBlobOnWebOrMobile(blob, photo.filename, 'image/jpeg');
        return;
      } catch {
        // fallback to direct download
      }
    }

    const a = document.createElement('a');
    a.href = photo.dataUrl;
    a.download = photo.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  _syncAllUI() {
    const preset = CAMERA_PRESETS[this.presetId];
    this.el.engravedBrand.textContent = preset.brandLabel;
    this.el.engravedModel.textContent = preset.modelName;
    this.el.engravedSpec.textContent = `${preset.resolutionLabel} · ${preset.qualityBadge} · ${preset.exposureLabel}`;
    this.el.presetYearTag.textContent = String(this.dateYear);
    this.el.presetTagline.textContent = preset.tagline;

    this.el.presetGrid.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.presetId === this.presetId);
    });

    this.el.slWidth.value = Math.round(this.params.width);
    this.el.slBayer.value = Math.round(this.params.bayerAliasing * 100);
    this.el.slInterlace.value = Math.round(this.params.interlace * 100);
    this.el.slChroma.value = Math.round(this.params.ntscChromaBleed * 100);
    this.el.slCri.value = Math.round(this.params.fluorescentCri * 100);
    this.el.slPeaking.value = Math.round(this.params.lumaPeaking * 100);
    this.el.slSmear.value = Math.round(this.params.ccdSmear * 100);
    this.el.slBarrel.value = Math.round(this.params.barrelDistortion * 100);
    this.el.slJpeg.value = Math.round((1 - this.params.jpegQuality) * 100);
    this.el.slAudioCrunch.value = Math.round(this.audioCrunch * 100);

    this._syncSliderReadouts();
    this._syncControlStates();
    this._syncVideoControls();
    this._renderGallery();
  }

  _applyLcdAspectClass(ratio) {
    this.el.lcdScreen.classList.remove(...AR_CLASSES);
    if (ratio > 1.65) {
      this.el.lcdScreen.classList.add('wide-16-9');
    } else if (ratio > 1.42) {
      this.el.lcdScreen.classList.add('photo-3-2');
    } else if (ratio < 0.8) {
      this.el.lcdScreen.classList.add('tall-9-16');
    } else if (ratio < 1.15) {
      this.el.lcdScreen.classList.add('square-1-1');
    }
  }

  _syncSliderReadouts() {
    const { w, h } = computeSensorDimensions(this.params.width, this._getActiveAspectRatio());
    this.el.valWidth.textContent = `${w}×${h}`;
    this.el.valBayer.textContent = `${Math.round(this.params.bayerAliasing * 100)}%`;
    this.el.valInterlace.textContent = `${Math.round(this.params.interlace * 100)}%`;
    this.el.valChroma.textContent = `${Math.round(this.params.ntscChromaBleed * 100)}%`;
    this.el.valCri.textContent = `${Math.round(this.params.fluorescentCri * 100)}%`;
    this.el.valPeaking.textContent = `${Math.round(this.params.lumaPeaking * 100)}%`;
    this.el.valSmear.textContent = `${Math.round(this.params.ccdSmear * 100)}%`;
    this.el.valBarrel.textContent = `${Math.round(this.params.barrelDistortion * 100)}%`;
    this.el.valJpeg.textContent = `${Math.round((1 - this.params.jpegQuality) * 100)}%`;
    this.el.valAudioCrunch.textContent = `${Math.round(this.audioCrunch * 100)}%`;
  }

  _syncControlStates() {
    const arMode = ASPECT_MODES[this.aspectModeIdx];
    this.el.aspectBtnState.textContent = arMode.label;
    this.el.aspectBtnLed.className = 'hw-led' + (arMode.id === '1080p' ? ' amber' : ' active');
    if (!this.playbackPhotoId) {
      this._applyLcdAspectClass(arMode.ratio);
      this.el.lcdModePill.textContent = this._getModePillText();
    }

    const dateMode = DATE_MODES[this.dateModeIdx];
    const datePreview = dateMode.id === 'off' ? 'OFF' : formatDateStamp(dateMode.id, this.dateYear);
    this.el.dateBtnState.textContent = datePreview.slice(0, 11);
    this.el.dateBtnLed.className = 'hw-led' + (dateMode.id !== 'off' ? ' amber' : '');

    this.el.zoomReadout.textContent = `${this.zoom.toFixed(1)}×`;
  }

  _syncVideoControls() {
    this.el.videoFpsBtn.textContent = `FPS: ${VIDEO_FPS_MODES[this.videoFpsIdx].label}`;
    this.el.videoAudioBtn.textContent = `AUDIO: ${VIDEO_AUDIO_MODES[this.videoAudioIdx].label}`;
    this.el.camMicBtn.textContent = `AUDIO: ${VIDEO_AUDIO_MODES[this.camMicIdx].label}`;
    if (!this.isRecordingCam && this.el.camRecLabel) {
      this.el.camRecLabel.textContent = 'REC VIDEO';
    }
  }

  _renderGallery() {
    const count = this.gallery.length;
    this.el.memoryCount.textContent = `${count} PHOTO${count === 1 ? '' : 'S'} SAVED`;
    if (this.el.mobileRollCount) {
      this.el.mobileRollCount.textContent = String(count);
    }
    this.el.exportAllBtn.hidden = count === 0;
    this.el.clearGalleryBtn.hidden = count === 0;

    this.el.memoryStrip.querySelectorAll('.photo-card').forEach((n) => n.remove());
    this.el.memoryEmpty.hidden = count > 0;

    this.gallery.forEach((photo) => {
      const card = document.createElement('div');
      card.className = 'photo-card' + (photo.id === this.playbackPhotoId ? ' selected' : '');
      const kb = Math.max(1, Math.round(photo.byteSize / 1024));

      card.innerHTML = `
        <div class="photo-thumb-wrap">
          <img src="${photo.dataUrl}" alt="${photo.filename}" loading="lazy" />
        </div>
        <div class="photo-card-info">
          <div class="photo-meta-text">
            <span class="photo-filename">${photo.filename}</span>
            <span class="photo-specs">${photo.width}×${photo.height} · ${kb}KB</span>
          </div>
          <div class="photo-card-actions">
            <button class="photo-dl-icon" title="Save ${photo.filename}">↓</button>
            <button class="photo-del-icon" title="Trash ${photo.filename}">×</button>
          </div>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.photo-card-actions')) return;
        this.openPlayback(photo.id);
      });

      card.querySelector('.photo-dl-icon').addEventListener('click', (e) => {
        e.stopPropagation();
        digicamAudio.playButtonClick(2100);
        this._downloadPhoto(photo);
      });

      card.querySelector('.photo-del-icon').addEventListener('click', (e) => {
        e.stopPropagation();
        digicamAudio.playButtonClick(1250);
        this.deletePhoto(photo.id);
      });

      this.el.memoryStrip.appendChild(card);
    });
  }

  _loadGallery() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _saveGallery() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.gallery));
    } catch {
      while (this.gallery.length > 4) {
        this.gallery.pop();
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(this.gallery));
          return;
        } catch {
          // continue trimming
        }
      }
    }
  }

  _initShotCounter() {
    let maxNum = 160;
    this.gallery.forEach((p) => {
      const m = p.filename?.match(/(\d+)/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    });
    return maxNum;
  }

  _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.digicamApp = new DigicamApp();
});
