import {
  BrowserMultiFormatReader,
} from '@zxing/browser';
import {
  BarcodeFormat,
  DecodeHintType,
} from '@zxing/library';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Flashlight,
  ImagePlus,
  RefreshCw,
  SwitchCamera,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ContinuousScanGate } from '../../utils/offlineSaleCart';

interface NativeDetectedBarcode {
  rawValue?: string;
  format?: string;
}

interface NativeBarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<NativeDetectedBarcode[]>;
}

interface TorchMediaTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
}

export interface CameraScanFeedback {
  code: string;
  message: string;
  ok: boolean;
  seq: number;
}

interface CameraBarcodeScannerProps {
  active: boolean;
  onDetected: (code: string, format?: string) => void;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  continuous?: boolean;
  cooldownMs?: number;
  interScanDelayMs?: number;
  scanFeedback?: CameraScanFeedback | null;
  scannedCountLabel?: string;
}

function playScanFeedbackSound(ok = true): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(ok ? 1180 : 340, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 180);
  } catch {
    // WebAudio optional
  }
}

const SUPPORTED_ZXING_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.ITF,
  BarcodeFormat.QR_CODE,
];

const NATIVE_DETECTOR_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'qr_code',
];

function buildZxingReader(): BrowserMultiFormatReader {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_ZXING_FORMATS);
  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}

function pickPreferredRearCameraId(devices: MediaDeviceInfo[]): string | undefined {
  const videoDevices = devices.filter((d) => d.kind === 'videoinput');
  if (videoDevices.length === 0) return undefined;
  const rearKeywords = ['back', 'rear', 'environment', 'main', 'triple', 'dual', 'wide'];
  const nonFront = videoDevices.filter((d) => !/front|user|facetime|selfie/i.test(d.label));
  const rearMatch = nonFront.find((d) =>
    rearKeywords.some((kw) => d.label.toLowerCase().includes(kw))
  );
  return rearMatch?.deviceId || nonFront[nonFront.length - 1]?.deviceId || videoDevices[0].deviceId;
}

function formatZxingBarcodeFormat(fmt: BarcodeFormat | undefined): string {
  switch (fmt) {
    case BarcodeFormat.EAN_13:
      return 'EAN-13';
    case BarcodeFormat.EAN_8:
      return 'EAN-8';
    case BarcodeFormat.UPC_A:
      return 'UPC-A';
    case BarcodeFormat.UPC_E:
      return 'UPC-E';
    case BarcodeFormat.CODE_128:
      return 'Code 128';
    case BarcodeFormat.CODE_39:
      return 'Code 39';
    case BarcodeFormat.ITF:
      return 'ITF';
    case BarcodeFormat.QR_CODE:
      return 'QR Code';
    default:
      return 'Barcode';
  }
}

function describeCameraError(err: unknown): { title: string; detail: string } {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err || '');

  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      title: 'HTTPS Required for Camera Access',
      detail:
        'Mobile browsers only allow camera access over HTTPS. Open the HTTPS site URL or use Scan Photo / USB scanner.',
    };
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission/i.test(msg)) {
    return {
      title: 'Camera Permission Denied',
      detail:
        'Allow camera access in your browser site settings (Safari / Chrome lock icon -> Camera -> Allow), then tap Retry Camera.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      title: 'No Camera Found',
      detail:
        'No usable rear or built-in camera was detected on this device. You can upload a barcode photo or use a USB scanner.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      title: 'Camera Busy',
      detail:
        'Another app or browser tab is currently using the camera. Close it and tap Retry Camera.',
    };
  }
  return {
    title: 'Unable to Start Camera',
    detail:
      msg ||
      'Check camera permissions in your browser or use Scan Photo / USB barcode scanner.',
  };
}

export function CameraBarcodeScanner({
  active,
  onDetected,
  onClose,
  title = 'Mobile Camera Barcode Scanner',
  subtitle = 'Point rear camera at EAN-13, EAN-8, UPC-A/E, or Code 128 barcode',
  continuous = false,
  cooldownMs = 1800,
  interScanDelayMs = 400,
  scanFeedback = null,
  scannedCountLabel,
}: CameraBarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const completedRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;
  const scanGateRef = useRef(new ContinuousScanGate(cooldownMs, interScanDelayMs));

  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [errorInfo, setErrorInfo] = useState<{ title: string; detail: string } | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | undefined>(undefined);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [restartNonce, setRestartNonce] = useState(0);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [flashActive, setFlashActive] = useState(false);

  useEffect(() => {
    scanGateRef.current = new ContinuousScanGate(cooldownMs, interScanDelayMs);
  }, [cooldownMs, interScanDelayMs]);

  const stopCameraResources = useCallback(() => {
    const track = activeTrackRef.current;
    if (track) {
      try {
        const caps = track.getCapabilities?.() as TorchMediaTrackCapabilities | undefined;
        if (caps?.torch) {
          void track.applyConstraints({
            advanced: [{ torch: false } as MediaTrackConstraintSet],
          }).catch(() => {});
        }
      } catch {
        // ignore torch cleanup errors
      }
      activeTrackRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }

    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // ignore
      }
      videoRef.current.srcObject = null;
    }

    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  useEffect(() => {
    if (!active) {
      stopCameraResources();
      completedRef.current = false;
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let lastDecodeAt = 0;
    let frameCounter = 0;
    completedRef.current = false;
    setStatus('starting');
    setErrorInfo(null);

    const zxingReader = buildZxingReader();
    const NativeDetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => NativeBarcodeDetectorLike;
      }
    ).BarcodeDetector;
    let nativeDetector: NativeBarcodeDetectorLike | null = null;
    if (NativeDetectorCtor) {
      try {
        nativeDetector = new NativeDetectorCtor({ formats: NATIVE_DETECTOR_FORMATS });
      } catch {
        try {
          nativeDetector = new NativeDetectorCtor();
        } catch {
          nativeDetector = null;
        }
      }
    }

    const requestRearStream = async (explicitDeviceId?: string): Promise<MediaStream> => {
      const candidates: MediaStreamConstraints[] = explicitDeviceId
        ? [
            {
              video: {
                deviceId: { exact: explicitDeviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            },
            {
              video: { deviceId: { exact: explicitDeviceId } },
              audio: false,
            },
          ]
        : [
            {
              video: {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            },
            {
              video: { facingMode: 'environment' },
              audio: false,
            },
            {
              video: true,
              audio: false,
            },
          ];

      let lastErr: unknown;
      for (const constraints of candidates) {
        try {
          return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
          lastErr = err;
          const errName = err instanceof Error ? err.name : '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            throw err;
          }
        }
      }
      throw lastErr || new Error('Camera initialization failed.');
    };

    scanGateRef.current.reset();

    const finishWithDetection = (rawCode: string, formatName?: string): boolean => {
      if (completedRef.current || cancelled) return false;
      const clean = rawCode.trim();
      if (!clean) return false;

      if (continuousRef.current) {
        if (!scanGateRef.current.shouldAccept(clean)) {
          return false;
        }
        setFlashActive(true);
        setTimeout(() => setFlashActive(false), 380);
        try {
          navigator.vibrate?.(50);
        } catch {
          // ignore vibrate unsupported
        }
        playScanFeedbackSound(true);
        onDetectedRef.current(clean, formatName);
        return false; // keep camera stream active for continuous scanning
      }

      completedRef.current = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCameraResources();
      playScanFeedbackSound(true);
      onDetectedRef.current(clean, formatName);
      return true;
    };

    const start = async () => {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        setStatus('error');
        setErrorInfo(describeCameraError(new Error('insecure context')));
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorInfo({
          title: 'Live Camera Not Supported',
          detail:
            'This browser does not expose camera streaming. Use Scan Photo below, a USB barcode scanner, or manual SKU entry.',
        });
        return;
      }

      try {
        let stream = await requestRearStream(selectedDeviceId);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        // After permission grant, inspect devices; if no explicit camera chosen and we landed on front camera when rear exists, switch to rear
        if (navigator.mediaDevices.enumerateDevices) {
          try {
            const allDevices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
            if (!cancelled) setDevices(videoInputs);

            if (!selectedDeviceId && videoInputs.length > 1) {
              const currentTrack = stream.getVideoTracks()[0];
              const currentSettings = currentTrack?.getSettings?.();
              const preferredRearId = pickPreferredRearCameraId(videoInputs);
              const isAlreadyRear =
                currentSettings?.facingMode === 'environment' ||
                /back|rear|environment/i.test(currentTrack?.label || '');

              if (preferredRearId && !isAlreadyRear && preferredRearId !== currentSettings?.deviceId) {
                stream.getTracks().forEach((t) => t.stop());
                stream = await requestRearStream(preferredRearId);
                if (cancelled) {
                  stream.getTracks().forEach((t) => t.stop());
                  return;
                }
              }
            }
          } catch {
            // device enumeration optional
          }
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0] || null;
        activeTrackRef.current = track;

        if (track) {
          try {
            const caps = track.getCapabilities?.() as TorchMediaTrackCapabilities | undefined;
            setTorchSupported(Boolean(caps?.torch));
          } catch {
            setTorchSupported(false);
          }
        }

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
        if (cancelled) return;

        setStatus('scanning');

        const decodeCanvasFrame = (): { text: string; format: string } | null => {
          if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return null;
          let canvas = canvasRef.current;
          if (!canvas) {
            canvas = document.createElement('canvas');
            canvasRef.current = canvas;
          }

          frameCounter += 1;
          const vw = video.videoWidth;
          const vh = video.videoHeight;

          // Alternate between centered barcode crop (fast, high-res on 1D labels) and full frame
          const useCenterCrop = frameCounter % 3 !== 0;
          const sx = useCenterCrop ? Math.floor(vw * 0.08) : 0;
          const sy = useCenterCrop ? Math.floor(vh * 0.22) : 0;
          const sw = useCenterCrop ? Math.max(1, Math.floor(vw * 0.84)) : vw;
          const sh = useCenterCrop ? Math.max(1, Math.floor(vh * 0.56)) : vh;

          const targetWidth = Math.min(960, sw);
          const scale = targetWidth / sw;
          const targetHeight = Math.max(1, Math.round(sh * scale));

          if (canvas.width !== targetWidth) canvas.width = targetWidth;
          if (canvas.height !== targetHeight) canvas.height = targetHeight;

          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return null;
          ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);

          try {
            const result = zxingReader.decodeFromCanvas(canvas);
            const rawText = result?.getText?.();
            if (rawText && rawText.trim().length > 0) {
              return {
                text: rawText.trim(),
                format: formatZxingBarcodeFormat(result.getBarcodeFormat?.()),
              };
            }
          } catch {
            // NotFoundException on normal non-barcode frames
          }
          return null;
        };

        const tick = async (ts: number) => {
          if (cancelled || completedRef.current) return;
          const currentVideo = videoRef.current;
          if (!currentVideo) return;

          if (currentVideo.readyState >= 2 && ts - lastDecodeAt >= 120) {
            lastDecodeAt = ts;

            if (nativeDetector) {
              try {
                const found = await nativeDetector.detect(currentVideo);
                const hit = found.find((c) => c.rawValue && c.rawValue.trim().length > 0);
                if (hit?.rawValue) {
                  const shouldStop = finishWithDetection(
                    hit.rawValue,
                    hit.format?.toUpperCase() || 'Barcode'
                  );
                  if (shouldStop) return;
                }
              } catch {
                // fall back to ZXing canvas scan on this frame
              }
            }

            if (!cancelled && !completedRef.current) {
              const zxingHit = decodeCanvasFrame();
              if (zxingHit) {
                const shouldStop = finishWithDetection(zxingHit.text, zxingHit.format);
                if (shouldStop) return;
              }
            }
          }

          if (!cancelled && !completedRef.current) {
            rafId = requestAnimationFrame((nextTs) => {
              void tick(nextTs);
            });
          }
        };

        rafId = requestAnimationFrame((ts) => {
          void tick(ts);
        });
      } catch (err) {
        if (!cancelled) {
          stopCameraResources();
          setStatus('error');
          setErrorInfo(describeCameraError(err));
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCameraResources();
    };
  }, [active, selectedDeviceId, restartNonce, stopCameraResources]);

  const handleToggleTorch = async () => {
    const track = activeTrackRef.current;
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleCycleCamera = () => {
    if (devices.length < 2) return;
    const currentId =
      selectedDeviceId || activeTrackRef.current?.getSettings?.().deviceId || devices[0].deviceId;
    const idx = devices.findIndex((d) => d.deviceId === currentId);
    const nextDevice = devices[(idx + 1) % devices.length];
    if (nextDevice?.deviceId) {
      setSelectedDeviceId(nextDevice.deviceId);
    }
  };

  const handlePhotoCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    const objectUrl = URL.createObjectURL(file);
    try {
      const reader = buildZxingReader();
      const result = await reader.decodeFromImageUrl(objectUrl);
      const text = result?.getText?.()?.trim();
      if (!text) {
        setErrorInfo({
          title: 'No Barcode Detected in Photo',
          detail: 'Ensure the barcode is in sharp focus and well lit, then try again.',
        });
        setStatus('error');
        return;
      }
      const fmt = formatZxingBarcodeFormat(result.getBarcodeFormat?.());
      playScanFeedbackSound(true);
      if (continuousRef.current) {
        setErrorInfo(null);
        if (streamRef.current) setStatus('scanning');
        onDetectedRef.current(text, fmt);
        return;
      }
      stopCameraResources();
      completedRef.current = true;
      onDetectedRef.current(text, fmt);
    } catch {
      setErrorInfo({
        title: 'No Barcode Detected in Photo',
        detail:
          'Could not read EAN-13, EAN-8, UPC-A/E, or Code 128 from that photo. Hold steady and avoid glare.',
      });
      setStatus('error');
    } finally {
      URL.revokeObjectURL(objectUrl);
      setPhotoBusy(false);
    }
  };

  if (!active) return null;

  return (
    <div className="rounded-2xl overflow-hidden border border-cyan-400/50 dark:border-cyan-700 bg-slate-950 text-white shadow-lg">
      {/* Scanner Top Control Bar */}
      <div className="px-3.5 py-2.5 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5 truncate">
            <Camera className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="truncate">{title}</span>
            {continuous && (
              <span className="shrink-0 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-semibold uppercase">
                Continuous
              </span>
            )}
            {scannedCountLabel && (
              <span className="shrink-0 px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 text-[10px] font-mono">
                {scannedCountLabel}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-300 truncate">{subtitle}</div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {torchSupported && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                torchOn
                  ? 'bg-amber-400 text-slate-950 border-amber-300'
                  : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Flashlight className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{torchOn ? 'Torch On' : 'Torch'}</span>
            </button>
          )}
          {devices.length > 1 && (
            <button
              type="button"
              onClick={handleCycleCamera}
              aria-label="Switch camera"
              title="Switch camera"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 cursor-pointer"
            >
              <SwitchCamera className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Switch</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              stopCameraResources();
              onClose();
            }}
            aria-label={continuous ? 'Stop camera scanner' : 'Close camera scanner'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-600/90 hover:bg-rose-600 text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>{continuous ? 'Stop' : 'Close'}</span>
          </button>
        </div>
      </div>

      {/* Live Video + Scanning Frame Overlay */}
      <div className="relative w-full aspect-[4/3] sm:aspect-[16/9] min-h-[250px] max-h-[380px] bg-slate-950 overflow-hidden flex items-center justify-center">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className={`w-full h-full object-cover ${status === 'error' ? 'opacity-20' : 'opacity-100'}`}
        />

        {/* Clear Viewfinder Overlay while scanning */}
        {status !== 'error' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6">
            <div
              className={`relative w-full max-w-[300px] sm:max-w-[360px] h-[145px] sm:h-[175px] rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.52)] border transition-colors ${
                flashActive
                  ? 'border-emerald-400 ring-4 ring-emerald-400/50'
                  : 'border-white/25'
              }`}
            >
              {/* Four High-Contrast Viewfinder Corners */}
              <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-[3px] border-l-[3px] border-cyan-400 rounded-tl-xl" />
              <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-[3px] border-r-[3px] border-cyan-400 rounded-tr-xl" />
              <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-[3px] border-l-[3px] border-cyan-400 rounded-bl-xl" />
              <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-[3px] border-r-[3px] border-cyan-400 rounded-br-xl" />
              {/* Center Aim Line */}
              <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-cyan-400/90 shadow-[0_0_10px_rgba(34,211,238,0.85)] animate-pulse" />
            </div>
            {scanFeedback ? (
              <div
                className={`mt-3 px-3 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 max-w-[92%] shadow ${
                  scanFeedback.ok
                    ? 'bg-emerald-950/90 border-emerald-400/60 text-emerald-200'
                    : 'bg-rose-950/90 border-rose-400/60 text-rose-200'
                }`}
              >
                {scanFeedback.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                )}
                <span className="truncate">{scanFeedback.message}</span>
              </div>
            ) : (
              <div className="mt-3 px-3 py-1 rounded-full bg-slate-950/80 border border-white/15 text-[11px] font-medium text-cyan-200">
                {status === 'starting'
                  ? 'Requesting rear camera permission...'
                  : continuous
                  ? 'Continuous scan active — scan next item or tap Stop'
                  : 'Align barcode inside the frame'}
              </div>
            )}
          </div>
        )}

        {/* Camera Error / Permission Denied Overlay */}
        {status === 'error' && errorInfo && (
          <div className="absolute inset-0 p-5 flex flex-col items-center justify-center text-center bg-slate-950/90 space-y-3">
            <div className="w-10 h-10 rounded-full bg-amber-500/20 text-amber-300 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1 max-w-sm">
              <div className="text-sm font-bold text-white">{errorInfo.title}</div>
              <p className="text-xs text-slate-300 leading-relaxed">{errorInfo.detail}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRestartNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Camera
              </button>
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={photoBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                {photoBusy ? 'Reading Photo...' : 'Scan Photo'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Format Strip & Photo Capture Fallback */}
      <div className="px-3.5 py-2 bg-slate-900/95 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
        <span>Formats: EAN-13 · EAN-8 · UPC-A · UPC-E · Code 128</span>
        <div className="flex items-center gap-2">
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handlePhotoCapture(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            disabled={photoBusy}
            className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 font-medium cursor-pointer disabled:opacity-50"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            {photoBusy ? 'Scanning...' : 'Scan Photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
