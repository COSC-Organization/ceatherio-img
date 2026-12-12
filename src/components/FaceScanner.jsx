import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, RefreshCw, ScanFace, ShieldCheck, SwitchCamera } from 'lucide-react';
import { cosineSimilarity } from '../../lib/matcher.js';
import {
  FACE_EMBEDDING_DIM,
  averageNormalizedEmbeddings,
  detectFacesWithDescriptors,
  isFiniteNonZeroDescriptor,
  loadFaceEngine,
} from '../lib/faceEngine.js';

const SCAN_FRAMES = 2;
const FRAME_DELAY_MS = 100;
const MAX_SCAN_FACES = 5;
const MAX_SCAN_EDGE_PX = 640;
const MIN_SCAN_CONFIDENCE = 0.42;
const MIN_SCAN_FACE_PX = 24;
const MIN_SCAN_FACE_RATIO = 0.04;
const SAME_TRACK_COSINE = 0.45;
const MAX_TRACK_CENTER_SHIFT = 0.28;
const CAMERA_SWITCH_SETTLE_MS = 180;

async function acquireCameraStream(facingMode) {
  const attempts = [
    {
      video: {
        facingMode: { exact: facingMode },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    },
    {
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    },
    { video: true, audio: false },
  ];

  let lastErr = null;
  for (let i = 0; i < attempts.length; i++) {
    try {
      return await navigator.mediaDevices.getUserMedia(attempts[i]);
    } catch (err) {
      lastErr = err;
      const name = err?.name || '';
      // Do not keep retrying if camera permission was explicitly denied
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw err;
      }
    }
  }
  throw lastErr;
}


export default function FaceScanner({
  indexedPhotos,
  onMatchComplete,
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [modelStage, setModelStage] = useState('LOADING MODELS');
  const [modelsReady, setModelsReady] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [scanError, setScanError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanPhase, setScanPhase] = useState('');
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [facingMode, setFacingMode] = useState('user');
  const [matchMode, setMatchMode] = useState('any');

  const stopCameraTracks = useCallback(() => {
    const activeStream = streamRef.current;
    if (activeStream) {
      activeStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors during cleanup
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  // Load & warm up ResNet-34 face recognition models once on mount
  useEffect(() => {
    let active = true;

    async function initEngine() {
      try {
        await loadFaceEngine((stage) => {
          if (active) setModelStage(stage);
        });
        if (!active) return;

        setModelsReady(true);
        setModelStage('MODELS READY');
      } catch (err) {
        if (!active) return;
        console.error('[FaceScanner] Model initialization failed:', err);
        setModelStage('MODEL ERROR');
        setScanError(
          'Could not load face recognition models. Check your internet connection and reload.'
        );
      }
    }

    initEngine();

    return () => {
      active = false;
    };
  }, []);

  const hasMountedCameraRef = useRef(false);

  // Request camera and bind stream to <video>
  useEffect(() => {
    let active = true;
    let readyTimer = null;

    async function startCamera() {
      stopCameraTracks();
      setCameraError('');
      setCameraReady(false);
      setScanError('');

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'Camera access is unavailable. Open this site over HTTPS (or localhost) in a modern browser.'
        );
        return;
      }

      // Give mobile camera HAL time to release the previous lens when flipping or retrying
      if (hasMountedCameraRef.current) {
        await new Promise((resolve) => setTimeout(resolve, CAMERA_SWITCH_SETTLE_MS));
        if (!active) return;
      }
      hasMountedCameraRef.current = true;

      try {
        const stream = await acquireCameraStream(facingMode);

        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          const checkReady = () => {
            if (!active || !videoEl) return false;
            if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
              setCameraReady(true);
              if (readyTimer) {
                clearInterval(readyTimer);
                readyTimer = null;
              }
              return true;
            }
            return false;
          };

          videoEl.play().then(checkReady).catch(() => {});
          if (!checkReady()) {
            readyTimer = setInterval(() => {
              if (!active) {
                clearInterval(readyTimer);
                readyTimer = null;
                return;
              }
              if (videoEl.paused) {
                videoEl.play().catch(() => {});
              }
              checkReady();
            }, 100);
          }
        }
      } catch (err) {
        if (!active) return;
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser settings and tap Retry Camera.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('No camera was detected on this device.');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setCameraError(
            'Your camera is currently in use by another app. Close the other app and tap Retry Camera.'
          );
        } else {
          setCameraError(
            'Unable to access camera. Ensure camera permissions are enabled over HTTPS.'
          );
        }
      }
    }

    startCamera();

    return () => {
      active = false;
      if (readyTimer) {
        clearInterval(readyTimer);
        readyTimer = null;
      }
      stopCameraTracks();
    };
  }, [cameraAttempt, facingMode, stopCameraTracks]);

  const handleVideoReady = () => {
    const videoEl = videoRef.current;
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      setCameraReady(true);
    }
  };

  async function handleScan() {
    if (!modelsReady || !cameraReady || scanning) {
      return;
    }

    const videoEl = videoRef.current;
    if (videoEl && videoEl.paused) {
      await videoEl.play().catch(() => {});
    }
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
      setScanError('Camera feed is not ready yet. Wait a moment and try again.');
      return;
    }

    setScanning(true);
    setScanPhase('Detecting face...');
    setScanError('');

    try {
      let canvas = canvasRef.current;
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvasRef.current = canvas;
      }

      const scale = Math.min(
        1,
        MAX_SCAN_EDGE_PX / Math.max(videoEl.videoWidth, videoEl.videoHeight)
      );
      canvas.width = Math.max(1, Math.round(videoEl.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(videoEl.videoHeight * scale));

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Could not acquire 2D canvas context');
      }

      // Capture multiple frames, track foreground faces by position + similarity, and average per person
      const minFacePx = Math.max(
        MIN_SCAN_FACE_PX,
        Math.round(Math.min(canvas.width, canvas.height) * MIN_SCAN_FACE_RATIO)
      );
      const tracks = [];
      for (let frameIdx = 0; frameIdx < SCAN_FRAMES; frameIdx++) {
        // Draw unmirrored frame for accurate facial landmark geometry
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

        const rawFaces = await detectFacesWithDescriptors(canvas, {
          minConfidence: MIN_SCAN_CONFIDENCE,
          maxResults: MAX_SCAN_FACES,
        });

        const foregroundFaces = (Array.isArray(rawFaces) ? rawFaces : [])
          .filter((det) => {
            const box = det?.detection?.box;
            return (
              box &&
              box.width >= minFacePx &&
              box.height >= minFacePx &&
              isFiniteNonZeroDescriptor(det?.descriptor)
            );
          })
          .sort(
            (a, b) =>
              b.detection.box.width * b.detection.box.height -
              a.detection.box.width * a.detection.box.height
          );

        const usedTracks = new Set();
        for (let fIdx = 0; fIdx < foregroundFaces.length; fIdx++) {
          const det = foregroundFaces[fIdx];
          const box = det.detection.box;
          const detScore = det.detection?.score || 0;
          const cx = box.x + box.width / 2;
          const cy = box.y + box.height / 2;
          const area = box.width * box.height;
          const descriptor = det.descriptor;

          let bestTrackIdx = -1;
          let bestSim = -Infinity;
          for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
            if (usedTracks.has(tIdx)) continue;
            const track = tracks[tIdx];
            const centerShift = Math.hypot(
              (cx - track.cx) / canvas.width,
              (cy - track.cy) / canvas.height
            );
            if (centerShift > MAX_TRACK_CENTER_SHIFT) continue;

            const lastVector = track.vectors[track.vectors.length - 1];
            const sim = cosineSimilarity(lastVector, descriptor);
            if (sim >= SAME_TRACK_COSINE && sim > bestSim) {
              bestSim = sim;
              bestTrackIdx = tIdx;
            }
          }

          if (bestTrackIdx !== -1) {
            const track = tracks[bestTrackIdx];
            track.vectors.push(descriptor);
            track.cx = cx;
            track.cy = cy;
            if (area > track.maxArea) track.maxArea = area;
            if (detScore > track.maxScore) track.maxScore = detScore;
            usedTracks.add(bestTrackIdx);
          } else if (tracks.length < MAX_SCAN_FACES) {
            tracks.push({ vectors: [descriptor], cx, cy, maxArea: area, maxScore: detScore });
            usedTracks.add(tracks.length - 1);
          }
        }

        if (frameIdx < SCAN_FRAMES - 1) {
          await new Promise((resolve) => setTimeout(resolve, FRAME_DELAY_MS));
        }
      }

      // Prefer multi-frame tracks; fall back to high-confidence tracks or the largest detected face
      const stableTracks = tracks
        .filter((t) => t.vectors.length >= 2)
        .sort((a, b) => b.maxArea - a.maxArea);
      const confidentSingleTracks = tracks
        .filter((t) => t.maxScore >= 0.48)
        .sort((a, b) => b.maxArea - a.maxArea);
      const selectedTracks =
        stableTracks.length > 0
          ? stableTracks
          : confidentSingleTracks.length > 0
            ? confidentSingleTracks
            : tracks.length > 0
              ? [[...tracks].sort((a, b) => b.maxArea - a.maxArea)[0]]
              : [];

      const embeddings = selectedTracks
        .map((track) => averageNormalizedEmbeddings(track.vectors))
        .filter((vec) => vec.length === FACE_EMBEDDING_DIM);

      if (embeddings.length === 0) {
        setScanError('No face detected. Face the light and center your face(s) in the frame.');
        setScanning(false);
        setScanPhase('');
        return;
      }

      setScanPhase('Matching photos...');
      const response = await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'match',
          embeddings,
          matchMode,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setScanError(data.error || 'Matching request failed. Please try again.');
        setScanning(false);
        setScanPhase('');
        return;
      }

      stopCameraTracks();
      onMatchComplete(
        Array.isArray(data.matches) ? data.matches : [],
        typeof data.totalIndexed === 'number' ? data.totalIndexed : indexedPhotos,
        {
          scannedFaces:
            typeof data.scannedFaces === 'number' ? data.scannedFaces : embeddings.length,
          matchMode: data.matchMode === 'all' ? 'all' : matchMode,
        }
      );
    } catch (err) {
      console.error('[FaceScanner] Scan failed:', err);
      setScanError('Scan failed. Keep still in clear lighting and try again.');
      setScanning(false);
      setScanPhase('');
    }
  }

  const isReadyToScan = modelsReady && cameraReady && !cameraError && !scanning;
  const statusLabel = cameraError
    ? 'CAMERA BLOCKED'
    : !modelsReady
      ? modelStage
      : !cameraReady
        ? 'STARTING CAMERA'
        : scanning
          ? 'ANALYZING FACE'
          : 'CAMERA READY';

  return (
    <div className="min-h-dvh w-full bg-[#000000] text-[#FFFFFF] flex flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-6">
      {/* Header */}
      <header className="max-w-md w-full mx-auto pb-4 sm:pb-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold uppercase tracking-[-0.02em] leading-none text-white truncate">
              Ceatherion 2026
            </h1>
            <p className="font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#A1A1AA] mt-1 truncate">
              Photo Finder · Built by COSC
            </p>
          </div>

          {indexedPhotos > 0 && (
            <div className="shrink-0 px-2.5 py-1 rounded-full bg-[#121212] border border-white/12 font-mono text-[10px] uppercase tracking-[0.14em] text-[#D4D4D8]">
              <span className="text-[#D96B27] font-semibold">{indexedPhotos}</span> Photos
            </div>
          )}
        </div>
      </header>

      {/* Main Scanner Card */}
      <main className="max-w-md w-full mx-auto flex-1 flex flex-col justify-center">
        <div className="bg-[#0D0D0D] border border-white/12 rounded-2xl p-3.5 sm:p-5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)]">
          {/* Top bar */}
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-[11px] text-[#666666] select-none">01</span>
              <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#D4D4D8] truncate">
                Face Scan
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))}
                disabled={scanning}
                aria-label="Switch front or back camera"
                className="min-h-[38px] px-3 rounded-lg bg-[#161616] hover:bg-[#1F1F1F] active:bg-[#262626] disabled:opacity-45 border border-white/12 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <SwitchCamera className="w-3.5 h-3.5 text-[#D96B27]" />
                <span>Flip</span>
              </button>

              <span
                className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] px-2.5 py-1.5 rounded-lg border ${
                  isReadyToScan
                    ? 'border-[#D96B27]/40 text-[#F3A16B] bg-[#D96B27]/12'
                    : cameraError
                      ? 'border-red-500/40 text-red-300 bg-red-500/10'
                      : 'border-white/12 text-[#A1A1AA] bg-[#141414]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isReadyToScan
                      ? 'bg-[#D96B27]'
                      : cameraError
                        ? 'bg-red-400'
                        : 'bg-[#71717A] animate-pulse'
                  }`}
                  aria-hidden="true"
                />
                <span>{statusLabel}</span>
              </span>
            </div>
          </div>

          {/* Camera viewport */}
          <div className="relative w-full aspect-square max-h-[44dvh] sm:max-h-[380px] mx-auto bg-[#060606] border border-white/12 rounded-xl overflow-hidden">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={handleVideoReady}
              onLoadedData={handleVideoReady}
              onCanPlay={handleVideoReady}
              onPlaying={handleVideoReady}
              onTimeUpdate={handleVideoReady}
              style={{ transform: facingMode === 'user' ? 'scaleX(-1)' : 'none' }}
              className={`w-full h-full object-cover transition-opacity duration-300 ${
                cameraReady && !cameraError ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {/* Minimal corner viewfinder brackets */}
            {!cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-5 sm:p-6">
                <div className="relative w-full h-full">
                  <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-white/85 rounded-tl-md" />
                  <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-white/85 rounded-tr-md" />
                  <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-white/85 rounded-bl-md" />
                  <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-white/85 rounded-br-md" />
                </div>
              </div>
            )}

            {/* Loading overlay while camera or models warm up */}
            {!cameraError && (!cameraReady || !modelsReady) && (
              <div className="absolute inset-0 bg-[#0A0A0A]/92 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center">
                <div className="w-12 h-12 rounded-full bg-[#161616] border border-white/12 flex items-center justify-center mb-3 text-[#D96B27]">
                  <Camera className="w-5 h-5" />
                </div>
                <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-white">
                  {!modelsReady ? modelStage : 'CONNECTING CAMERA'}
                </p>
                <p className="text-xs text-[#A1A1AA] mt-2 max-w-[240px] leading-relaxed">
                  First visit caches compact AI models locally in your browser.
                </p>
              </div>
            )}

            {/* Camera permission / hardware error state */}
            {cameraError && (
              <div className="absolute inset-0 bg-[#0A0A0A] flex flex-col items-center justify-center p-6 text-center">
                <div className="w-12 h-12 rounded-full bg-red-500/12 border border-red-500/30 flex items-center justify-center mb-3 text-red-400">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-white mb-1.5">Camera unavailable</p>
                <p className="text-xs text-[#A1A1AA] leading-relaxed max-w-xs mb-5">
                  {cameraError}
                </p>
                <button
                  type="button"
                  onClick={() => setCameraAttempt((n) => n + 1)}
                  className="min-h-[44px] px-5 bg-[#D96B27] hover:bg-[#E67B36] text-white font-semibold text-xs uppercase tracking-[0.14em] rounded-lg flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Camera</span>
                </button>
              </div>
            )}
          </div>

          {scanError && (
            <div
              role="alert"
              className="mt-3 bg-red-500/10 border border-red-500/30 text-red-200 text-xs px-3.5 py-2.5 rounded-xl leading-relaxed"
            >
              {scanError}
            </div>
          )}

          {/* Controls */}
          <div className="mt-3.5 space-y-3">
            {/* Multi-face mode toggle */}
            <div className="grid grid-cols-2 rounded-xl border border-white/12 bg-[#141414] p-1 gap-1">
              <button
                type="button"
                onClick={() => setMatchMode('any')}
                aria-pressed={matchMode === 'any'}
                className={`min-h-[42px] sm:min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  matchMode === 'any'
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                Anyone in frame
              </button>
              <button
                type="button"
                onClick={() => setMatchMode('all')}
                aria-pressed={matchMode === 'all'}
                className={`min-h-[42px] sm:min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  matchMode === 'all'
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                Together only
              </button>
            </div>

            {/* Primary Scan CTA */}
            <button
              type="button"
              onClick={handleScan}
              disabled={!isReadyToScan}
              className="w-full min-h-[52px] bg-[#D96B27] hover:bg-[#E67B36] active:bg-[#C25C1E] disabled:bg-[#1E1E1E] disabled:text-[#666666] text-white font-semibold text-sm uppercase tracking-[0.14em] rounded-xl transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:cursor-not-allowed"
            >
              <ScanFace className="w-4 h-4" />
              <span>{scanning ? scanPhase || 'Scanning...' : 'Scan Face'}</span>
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#8E8E93] text-center pt-0.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#D96B27] shrink-0" aria-hidden="true" />
              <span>On-device AI · Your selfie never leaves this device</span>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="max-w-md w-full mx-auto pt-4 text-center">
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#666666]">
          Canara Open Source Community · Learn · Build · Share
        </p>
      </footer>
    </div>
  );
}
