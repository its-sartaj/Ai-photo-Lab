import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useLanguage } from '../../i18n/LanguageContext';
import { DropZone } from '../DropZone';
import {
  loadImageFromFile,
  loadCanvasFromFile,
  scaleMask,
  autoDetectBackgroundMask,
  applyWandToMask,
  brushOnMask,
  renderMaskCompositeToCanvas,
  exportMaskResult,
  triggerDownload,
  generateSampleCutoutBlob,
  generateSampleProductBlob,
  CutoutBackgroundType,
} from '../../utils/imageEngine';
import {
  runAiSegmentation,
  AiStatus,
  AiModelMode,
} from '../../utils/aiSegmenter';
import { runHdBackgroundRemoval } from '../../utils/hdBgRemover';
import {
  getRemoveBgApiKey,
  setRemoveBgApiKey,
  resetRemoveBgApiKey,
  fetchRemoveBgAccount,
  removeBackgroundWithRemoveBg,
  RemoveBgAccountInfo,
} from '../../utils/removeBgService';
import {
  Download,
  RefreshCw,
  Sliders,
  Eraser,
  Pipette,
  Undo2,
  Sparkles,
  ShieldCheck,
  Check,
  Bot,
  AlertCircle,
  Loader2,
  Info,
  Layers,
  Eye,
  EyeOff,
  Columns,
  Paintbrush,
  ShoppingBag,
  User,
  Key,
  Cloud,
  Cpu,
  Settings,
  X,
  Zap,
} from 'lucide-react';
import confetti from 'canvas-confetti';

const MAX_WORK_DIMENSION = 1080;

export const CutoutTool: React.FC = () => {
  const { t, language } = useLanguage();
  const [file, setFile] = useState<File | null>(null);

  // AI model, engine & status (defaults to 100% private HD Studio ISNet 1024×1024 AI)
  const [aiEngine, setAiEngine] = useState<'hd-ai' | 'mediapipe' | 'removebg'>('hd-ai');
  const [aiProgressPct, setAiProgressPct] = useState<number | null>(null);
  const [apiQualityMode, setApiQualityMode] = useState<'preview' | 'auto'>('preview');
  const [modelMode, setModelMode] = useState<AiModelMode>('auto');
  const [aiStatus, setAiStatus] = useState<AiStatus>('idle');
  const [aiStatusMsg, setAiStatusMsg] = useState<string>('');
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiConfidence, setAiConfidence] = useState<number | null>(null);
  const [detectedModelName, setDetectedModelName] = useState<string>('');

  // Remove.bg API Key modal & account status
  const [isApiModalOpen, setIsApiModalOpen] = useState<boolean>(false);
  const [currentApiKey, setCurrentApiKey] = useState<string>(getRemoveBgApiKey());
  const [inputApiKey, setInputApiKey] = useState<string>(getRemoveBgApiKey());
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [accountInfo, setAccountInfo] = useState<RemoveBgAccountInfo | null>(null);
  const [isCheckingAccount, setIsCheckingAccount] = useState<boolean>(false);
  const [apiSaveSuccess, setApiSaveSuccess] = useState<boolean>(false);

  // View mode: 'slider' (before/after split), 'cutout' (processed), 'original'
  const [viewMode, setViewMode] = useState<'slider' | 'cutout' | 'original'>('slider');
  const [sliderPos, setSliderPos] = useState<number>(50); // 0 to 100%
  const isDraggingSliderRef = useRef<boolean>(false);

  // Manual refinement tools
  const [toolMode, setToolMode] = useState<'sample' | 'erase' | 'restore'>('sample');
  const [brushSize, setBrushSize] = useState<number>(24);
  const [tolerance, setTolerance] = useState<number>(25);
  const [contiguous, setContiguous] = useState<boolean>(true);
  const [sampledColor, setSampledColor] = useState<{ r: number; g: number; b: number } | null>(null);

  // Background replacement options
  const [replacementBg, setReplacementBg] = useState<CutoutBackgroundType>('transparent');
  const [darkGrid, setDarkGrid] = useState<boolean>(true);
  const [customBgHex, setCustomBgHex] = useState<string>('#fde047');
  const [blurRadius, setBlurRadius] = useState<number>(16);

  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Core canvas & mask refs
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mattedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalDisplayCanvasRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<Uint8Array | null>(null);
  const aiRunIdRef = useRef<number>(0);
  const historyRef = useRef<Uint8Array[]>([]);
  const isPaintingRef = useRef<boolean>(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const animFrameRef = useRef<number | null>(null);

  // Sync original display canvas (used in slider & original views)
  const syncOriginalCanvas = useCallback(() => {
    const orig = workingCanvasRef.current || originalCanvasRef.current;
    if (!orig || !originalDisplayCanvasRef.current) return;
    const target = originalDisplayCanvasRef.current;
    if (target.width !== orig.width || target.height !== orig.height) {
      target.width = orig.width;
      target.height = orig.height;
    }
    const ctx = target.getContext('2d');
    if (ctx) {
      ctx.drawImage(orig, 0, 0);
    }
  }, []);

  // Update visible cutout canvas with current mask & background
  // Prefers decontaminated matted foreground canvas when available from HD AI
  const updateDisplayCanvas = useCallback(() => {
    const srcCanvas = mattedCanvasRef.current || workingCanvasRef.current || originalCanvasRef.current;
    if (!srcCanvas || !maskRef.current || !canvasRef.current) return;
    renderMaskCompositeToCanvas(
      srcCanvas,
      maskRef.current,
      canvasRef.current,
      replacementBg,
      customBgHex,
      blurRadius
    );
    syncOriginalCanvas();
  }, [replacementBg, customBgHex, blurRadius, syncOriginalCanvas]);

  // Push mask snapshot to undo stack
  const pushHistory = useCallback(() => {
    if (!maskRef.current) return;
    historyRef.current.push(new Uint8Array(maskRef.current));
    if (historyRef.current.length > 25) {
      historyRef.current.shift();
    }
    setCanUndo(historyRef.current.length > 1);
  }, []);

  // Check Remove.bg account credits on mount only if a user key is configured
  useEffect(() => {
    const key = getRemoveBgApiKey();
    if (!key) return;
    let isMounted = true;
    fetchRemoveBgAccount(key).then((info) => {
      if (isMounted) setAccountInfo(info);
    });
    return () => {
      isMounted = false;
    };
  }, []);

  // API modal handlers
  const handleOpenApiModal = () => {
    const key = getRemoveBgApiKey();
    setCurrentApiKey(key);
    setInputApiKey(key);
    setIsApiModalOpen(true);
    setApiSaveSuccess(false);
    setIsCheckingAccount(true);
    fetchRemoveBgAccount(key)
      .then((info) => setAccountInfo(info))
      .finally(() => setIsCheckingAccount(false));
  };

  const handleSaveApiKey = async () => {
    setRemoveBgApiKey(inputApiKey);
    setCurrentApiKey(inputApiKey);
    setApiSaveSuccess(true);
    setIsCheckingAccount(true);
    const info = await fetchRemoveBgAccount(inputApiKey);
    setAccountInfo(info);
    setIsCheckingAccount(false);
    setTimeout(() => setApiSaveSuccess(false), 3000);
  };

  const handleResetApiKey = async () => {
    resetRemoveBgApiKey();
    const def = getRemoveBgApiKey();
    setInputApiKey(def);
    setCurrentApiKey(def);
    setApiSaveSuccess(true);
    setIsCheckingAccount(true);
    const info = await fetchRemoveBgAccount(def);
    setAccountInfo(info);
    setIsCheckingAccount(false);
    setTimeout(() => setApiSaveSuccess(false), 3000);
  };

  // Run AI segmentation on loaded image (HD Studio ISNet AI, MediaPipe Fast AI, or optional BYOK Remove.bg)
  const processWithAi = async (
    origCanvas: HTMLCanvasElement,
    forcedMode?: AiModelMode,
    forcedEngine?: 'hd-ai' | 'mediapipe' | 'removebg'
  ) => {
    const runId = ++aiRunIdRef.current;
    mattedCanvasRef.current = null;
    setAiStatus('loading-model');
    setAiProgressPct(null);
    setAiError(null);
    const activeMode = forcedMode || modelMode;
    const activeEngine = forcedEngine || aiEngine;

    // 0. Primary Default: 100% Private HD Studio AI (ISNet 1024×1024 ONNX Alpha Matting)
    if (activeEngine === 'hd-ai') {
      try {
        setAiStatusMsg(
          language === 'hi'
            ? 'HD स्टूडियो AI इंजन लोड हो रहा है (100% प्राइवेट)...'
            : 'Loading HD Studio AI engine (100% Private)...'
        );
        const res = await runHdBackgroundRemoval(origCanvas, {
          quality: 'fast',
          onProgress: (msg, pct) => {
            if (aiRunIdRef.current !== runId) return;
            setAiStatusMsg(msg);
            if (typeof pct === 'number') setAiProgressPct(pct);
          },
        });

        if (aiRunIdRef.current !== runId) return;

        let mask = res.mask;
        let fgCanvas = res.foregroundCanvas;
        if (res.width !== origCanvas.width || res.height !== origCanvas.height) {
          mask = scaleMask(res.mask, res.width, res.height, origCanvas.width, origCanvas.height);
          const scaled = document.createElement('canvas');
          scaled.width = origCanvas.width;
          scaled.height = origCanvas.height;
          const sCtx = scaled.getContext('2d');
          if (sCtx) {
            sCtx.drawImage(res.foregroundCanvas, 0, 0, origCanvas.width, origCanvas.height);
            fgCanvas = scaled;
          }
        }

        // Preserve decontaminated alpha-matted RGB from ISNet for halo-free studio edges
        mattedCanvasRef.current = fgCanvas;
        maskRef.current = mask;
        setAiConfidence(99);
        setDetectedModelName(res.modelName);
        setAiStatus('ready');
        setAiStatusMsg('');
        setAiProgressPct(null);
        historyRef.current = [new Uint8Array(mask)];
        setCanUndo(false);
        updateDisplayCanvas();
        return;
      } catch (hdErr) {
        if (aiRunIdRef.current !== runId) return;
        console.warn('HD Studio AI unavailable, falling back to local MediaPipe:', hdErr);
        setAiProgressPct(null);
        setAiStatusMsg(
          language === 'hi'
            ? 'फास्ट ऑन-डिवाइस AI पर स्विच हो रहा है...'
            : 'Switching to fast local MediaPipe AI...'
        );
        // Fall through cleanly to local MediaPipe fallback below
      }
    }

    // 1. If Remove.bg Cloud API is chosen (optional BYOK)
    if (activeEngine === 'removebg') {
      try {
        setAiStatusMsg(
          language === 'hi'
            ? 'Remove.bg क्लाउड AI से कनेक्ट कर रहे हैं...'
            : 'Connecting to Remove.bg Cloud AI...'
        );
        const apiKey = getRemoveBgApiKey();
        if (!apiKey) {
          throw new Error(
            language === 'hi'
              ? 'Remove.bg API Key उपलब्ध नहीं है। कृपया API सेटिंग्स में कुंजी दर्ज करें।'
              : 'Remove.bg API Key is missing. Please configure it in API settings.'
          );
        }

        const res = await removeBackgroundWithRemoveBg(origCanvas, {
          apiKey,
          size: apiQualityMode,
          type: activeMode === 'portrait' ? 'person' : activeMode === 'general' ? 'product' : 'auto',
          onProgress: (msg) => setAiStatusMsg(msg),
        });

        // Scale mask if dimensions differ from working canvas
        let mask = res.mask;
        if (res.width !== origCanvas.width || res.height !== origCanvas.height) {
          mask = scaleMask(res.mask, res.width, res.height, origCanvas.width, origCanvas.height);
        }

        maskRef.current = mask;
        setAiConfidence(99);
        setDetectedModelName(
          res.detectedType && res.detectedType !== 'auto'
            ? `Remove.bg Cloud AI (${res.detectedType.toUpperCase()})`
            : 'Remove.bg Cloud AI'
        );
        setAiStatus('ready');
        setAiStatusMsg('');
        historyRef.current = [new Uint8Array(mask)];
        setCanUndo(false);
        updateDisplayCanvas();

        // Refresh account credits quietly
        fetchRemoveBgAccount(apiKey).then((info) => setAccountInfo(info));
        return;
      } catch (err: any) {
        console.warn('Remove.bg API failed:', err);
        setAiStatus('error');
        const errMessage = err?.message || 'Remove.bg API request failed.';
        setAiError(
          `${errMessage} ${
            language === 'hi'
              ? '(आप चाहें तो नीचे दिए बटन से ऑन-डिवाइस MediaPipe AI का उपयोग कर सकते हैं)'
              : '(You can also switch to on-device MediaPipe AI below)'
          }`
        );

        // Fallback mask so user is not blocked
        const { mask: fallbackMask, detectedColor } = autoDetectBackgroundMask(
          origCanvas,
          tolerance,
          3
        );
        maskRef.current = fallbackMask;
        setSampledColor(detectedColor);
        setDetectedModelName('Intelligent Edge & Saliency Detector');
        historyRef.current = [new Uint8Array(fallbackMask)];
        setCanUndo(false);
        updateDisplayCanvas();
        return;
      }
    }

    // 2. Google MediaPipe In-Browser Vision Models
    try {
      const { mask, confidenceScore, modelName } = await runAiSegmentation(
        origCanvas,
        origCanvas.width,
        origCanvas.height,
        (msg) => {
          if (aiRunIdRef.current === runId) setAiStatusMsg(msg);
        },
        { mode: activeMode }
      );

      if (aiRunIdRef.current !== runId) return;

      maskRef.current = mask;
      setAiConfidence(confidenceScore);
      setDetectedModelName(modelName);
      setAiStatus('ready');
      setAiStatusMsg('');
      historyRef.current = [new Uint8Array(mask)];
      setCanUndo(false);
      updateDisplayCanvas();
    } catch (err) {
      console.warn('AI segmentation fallback needed:', err);
      setAiStatus('error');
      setAiError(
        err instanceof Error
          ? err.message
          : 'Could not initialize neural network. Switched to smart edge-detection.'
      );

      // Intelligent fallback so the user is never stuck
      const { mask: fallbackMask, detectedColor } = autoDetectBackgroundMask(
        origCanvas,
        tolerance,
        3
      );
      maskRef.current = fallbackMask;
      setSampledColor(detectedColor);
      setDetectedModelName('Intelligent Edge & Saliency Detector');
      historyRef.current = [new Uint8Array(fallbackMask)];
      setCanUndo(false);
      updateDisplayCanvas();
    }
  };

  // Process a new uploaded image
  const processNewImage = async (canvas: HTMLCanvasElement, initialFile: File) => {
    setFile(initialFile);
    setAiConfidence(null);
    setAiError(null);
    setViewMode('slider');
    setSliderPos(50);

    // 1. Store pristine original full-resolution canvas (never modified; used for HD export)
    originalCanvasRef.current = canvas;

    // 2. Prepare optimized working canvas (capped at 1440px for mobile 60fps & 0-lag processing)
    const maxDim = Math.max(canvas.width, canvas.height);
    let workCanvas: HTMLCanvasElement;

    if (maxDim > MAX_WORK_DIMENSION) {
      const scale = MAX_WORK_DIMENSION / maxDim;
      workCanvas = document.createElement('canvas');
      workCanvas.width = Math.round(canvas.width * scale);
      workCanvas.height = Math.round(canvas.height * scale);
      const wCtx = workCanvas.getContext('2d');
      if (wCtx) {
        wCtx.drawImage(canvas, 0, 0, workCanvas.width, workCanvas.height);
      }
    } else {
      workCanvas = canvas;
    }
    workingCanvasRef.current = workCanvas;

    // 3. Automatically run AI background removal on working canvas
    await processWithAi(workCanvas);
  };

  const handleImageSelected = async (selectedFile: File) => {
    try {
      const canvas = await loadCanvasFromFile(selectedFile);
      await processNewImage(canvas, selectedFile);
    } catch (err) {
      console.error(err);
    }
  };

  // Sample photo 1: Portrait / Person
  const handleLoadSamplePortrait = async () => {
    try {
      const { file: sampleFile } = await generateSampleCutoutBlob();
      const canvas = await loadCanvasFromFile(sampleFile);
      await processNewImage(canvas, sampleFile);
    } catch (err) {
      console.error(err);
    }
  };

  // Sample photo 2: E-commerce Product (Sneaker)
  const handleLoadSampleProduct = async () => {
    try {
      const { file: sampleFile } = await generateSampleProductBlob();
      const canvas = await loadCanvasFromFile(sampleFile);
      await processNewImage(canvas, sampleFile);
    } catch (err) {
      console.error(err);
    }
  };

  // Re-render display canvas whenever background styling or file changes
  useEffect(() => {
    updateDisplayCanvas();
  }, [updateDisplayCanvas, file]);

  // Accurately map client pointer coordinates to internal canvas pixel coordinates
  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const x = Math.max(0, Math.min(canvas.width - 1, Math.round((e.clientX - rect.left) * scaleX)));
    const y = Math.max(0, Math.min(canvas.height - 1, Math.round((e.clientY - rect.top) * scaleY)));

    return { x, y };
  };

  // Manual Color Wand
  const applyWandAt = (x: number, y: number) => {
    const work = workingCanvasRef.current || originalCanvasRef.current;
    if (!work || !maskRef.current) return;

    const { newMask, sampledColor: color } = applyWandToMask(
      work,
      maskRef.current,
      x,
      y,
      tolerance,
      3,
      contiguous
    );

    maskRef.current = newMask;
    setSampledColor(color);
    pushHistory();
    updateDisplayCanvas();
  };

  // Pointer down: Wand sample OR Brush (Erase / Restore)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // If in slider view, don't paint; user can switch to cutout view or drag slider
    if (viewMode === 'slider') return;

    const coords = getCanvasCoords(e);
    if (!coords) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    if (toolMode === 'sample') {
      applyWandAt(coords.x, coords.y);
    } else {
      // Erase or Restore
      isPaintingRef.current = true;
      lastPointRef.current = coords;
      const work = workingCanvasRef.current || originalCanvasRef.current;
      if (work && maskRef.current) {
        brushOnMask(
          maskRef.current,
          work.width,
          work.height,
          coords.x,
          coords.y,
          coords.x,
          coords.y,
          brushSize / 2,
          toolMode
        );
        updateDisplayCanvas();
      }
    }
  };

  // Pointer move: Brush drag
  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (viewMode === 'slider') return;
    if (!isPaintingRef.current || (toolMode !== 'erase' && toolMode !== 'restore')) return;
    const coords = getCanvasCoords(e);
    if (!coords || !lastPointRef.current) return;

    const work = workingCanvasRef.current || originalCanvasRef.current;
    if (work && maskRef.current) {
      brushOnMask(
        maskRef.current,
        work.width,
        work.height,
        lastPointRef.current.x,
        lastPointRef.current.y,
        coords.x,
        coords.y,
        brushSize / 2,
        toolMode
      );
      if (!animFrameRef.current) {
        animFrameRef.current = requestAnimationFrame(() => {
          updateDisplayCanvas();
          animFrameRef.current = null;
        });
      }
    }
    lastPointRef.current = coords;
  };

  // Pointer up: End brush stroke
  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    if (isPaintingRef.current && (toolMode === 'erase' || toolMode === 'restore')) {
      isPaintingRef.current = false;
      lastPointRef.current = null;
      pushHistory();
      updateDisplayCanvas();
    }
  };

  // Slider dragging handlers
  const handleSliderMove = (clientX: number, containerRect: DOMRect) => {
    const rawPos = ((clientX - containerRect.left) / containerRect.width) * 100;
    const clamped = Math.max(0, Math.min(100, Math.round(rawPos)));
    setSliderPos(clamped);
  };

  const handleSliderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingSliderRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    const rect = e.currentTarget.getBoundingClientRect();
    handleSliderMove(e.clientX, rect);
  };

  const handleSliderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSliderRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    handleSliderMove(e.clientX, rect);
  };

  const handleSliderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingSliderRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  // Undo last action
  const handleUndo = () => {
    if (historyRef.current.length > 1) {
      historyRef.current.pop();
      const prevState = historyRef.current[historyRef.current.length - 1];
      if (prevState) {
        maskRef.current = new Uint8Array(prevState);
        updateDisplayCanvas();
      }
      setCanUndo(historyRef.current.length > 1);
    }
  };

  // Re-run AI segmentation
  const handleRetryAi = async (forcedMode?: AiModelMode, forcedEngine?: 'hd-ai' | 'removebg' | 'mediapipe') => {
    const work = workingCanvasRef.current || originalCanvasRef.current;
    if (!work) return;
    if (forcedEngine) {
      setAiEngine(forcedEngine);
    }
    await processWithAi(work, forcedMode, forcedEngine);
  };

  // Download final processed image
  const handleDownload = async (targetFormat?: 'png' | 'jpg') => {
    const origCanvas = originalCanvasRef.current;
    if (!origCanvas || !maskRef.current || !file) return;

    try {
      setIsExporting(true);
      // If user specifically requested 'png', force transparent or export PNG
      const exportBg = targetFormat === 'png' ? 'transparent' : targetFormat === 'jpg' && replacementBg === 'transparent' ? 'white' : replacementBg;

      const workCanvas = workingCanvasRef.current || origCanvas;
      let exportMask = maskRef.current;

      // If working canvas was downscaled for phone performance, scale mask up to pristine original resolution
      if (origCanvas.width !== workCanvas.width || origCanvas.height !== workCanvas.height) {
        exportMask = scaleMask(
          maskRef.current,
          workCanvas.width,
          workCanvas.height,
          origCanvas.width,
          origCanvas.height
        );
      }

      const result = await exportMaskResult(
        mattedCanvasRef.current && origCanvas.width === workCanvas.width && origCanvas.height === workCanvas.height
          ? mattedCanvasRef.current
          : origCanvas,
        exportMask,
        exportBg,
        customBgHex,
        0.95,
        blurRadius
      );

      const baseName = file.name.substring(0, file.name.lastIndexOf('.')) || 'removebg';
      const suffix = exportBg === 'transparent' ? 'removebg' : exportBg === 'white' ? 'white' : exportBg;
      triggerDownload(result.blob, `${baseName}-${suffix}.${result.extension}`);

      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
      } catch {}
    } catch (err) {
      console.error('Download export failed:', err);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 py-6">
      {/* Header */}
      <div className="text-center mb-6">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold mb-3">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
          <span>{language === 'hi' ? '100% प्राइवेट HD स्टूडियो AI • कोई सर्वर अपलोड नहीं' : '100% Private HD Studio AI • Zero Server Upload'}</span>
        </div>
        <h1 className="text-2xl md:text-4xl font-extrabold text-slate-900 tracking-tight">
          {language === 'hi' ? 'AI बैकग्राउंड रिमूवर (HD Studio Quality)' : 'AI Background Remover (HD Studio Quality)'}
        </h1>
        <p className="mt-2 text-sm md:text-base text-slate-600 max-w-2xl mx-auto">
          {language === 'hi'
            ? 'बाल, हाथ-पैर के गैप, जूते और प्रोडक्ट्स का बैकग्राउंड remove.bg जैसी सटीकता से हटाएं — 100% ब्राउज़र में, बिना API Key और बिल्कुल मुफ्त।'
            : 'Remove backgrounds with studio-grade hair, arm/leg gap, shoe, and product precision — 100% in your browser, zero uploads, free forever.'}
        </p>
      </div>

      {/* Private AI Status Banner & Optional BYOK Cloud Config */}
      <div className="max-w-2xl mx-auto mb-6 p-3 rounded-2xl bg-gradient-to-r from-emerald-50 via-white to-purple-50 border border-emerald-200/80 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
            {aiEngine === 'hd-ai' ? <Sparkles className="w-4 h-4 text-emerald-700" /> : aiEngine === 'mediapipe' ? <Cpu className="w-4 h-4 text-emerald-700" /> : <Key className="w-4 h-4 text-purple-600" />}
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>
                {aiEngine === 'hd-ai'
                  ? (language === 'hi' ? 'HD Studio AI (ISNet 1024px) सक्रिय है' : 'HD Studio AI (ISNet 1024px) Active')
                  : aiEngine === 'mediapipe'
                  ? (language === 'hi' ? 'फास्ट ऑन-डिवाइस AI (MediaPipe) सक्रिय है' : 'Fast On-Device AI (MediaPipe) Active')
                  : (language === 'hi' ? 'Remove.bg क्लाउड API (कस्टम की)' : 'Remove.bg Cloud API (Custom Key)')}
              </span>
            </div>
            <span className="text-[11px] text-slate-500">
              {aiEngine === 'hd-ai'
                ? (language === 'hi'
                    ? '100% प्राइवेट ऑन-डिवाइस अल्फा मैटिंग • पहली बार मॉडल कैश होता है, फिर सेकंडों में चलता है'
                    : '100% private on-device alpha matting • model caches once in browser for instant repeat runs')
                : aiEngine === 'mediapipe'
                ? (language === 'hi'
                    ? 'आपकी फोटो आपके डिवाइस से कभी बाहर नहीं जाती • Google MediaPipe (मुफ्त)'
                    : 'Your photos never leave your device • Google MediaPipe (Free)')
                : accountInfo?.success
                ? `${accountInfo.freeCalls} ${language === 'hi' ? 'फ्री कॉल्स उपलब्ध' : 'free API calls remaining'} • ${accountInfo.credits.payg} ${language === 'hi' ? 'HD क्रेडिट' : 'PAYG credit'}`
                : (language === 'hi'
                    ? 'अपनी Remove.bg API कुंजी सेटिंग्स में दर्ज करें'
                    : 'Optional: use your own Remove.bg API key')}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleOpenApiModal}
          className="text-xs font-bold text-purple-700 hover:text-purple-900 bg-white hover:bg-purple-50 px-3 py-1.5 rounded-xl border border-purple-200 shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer ml-auto"
        >
          <Settings className="w-3.5 h-3.5 text-purple-600" />
          <span>{language === 'hi' ? 'API सेटिंग्स' : 'API Settings'}</span>
        </button>
      </div>

      {!file ? (
        <div className="max-w-2xl mx-auto space-y-6">
          <DropZone onImageSelected={handleImageSelected} />

          {/* Quick Demo Sample Photos */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs text-center space-y-3">
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {language === 'hi' ? 'नमूना फोटो टेस्ट करें (Try Demo Samples)' : 'Try Demo Sample Photos'}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleLoadSamplePortrait}
                className="inline-flex items-center gap-2 text-xs font-bold text-purple-700 hover:text-purple-900 bg-purple-50 hover:bg-purple-100 px-4 py-2.5 rounded-xl transition-all cursor-pointer border border-purple-200 shadow-2xs"
              >
                <User className="w-4 h-4 text-purple-600" />
                <span>
                  {language === 'hi'
                    ? 'व्यक्ति व पोर्ट्रेट (Portrait Sample)'
                    : 'Portrait (Person & Hair)'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleLoadSampleProduct}
                className="inline-flex items-center gap-2 text-xs font-bold text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 px-4 py-2.5 rounded-xl transition-all cursor-pointer border border-amber-200 shadow-2xs"
              >
                <ShoppingBag className="w-4 h-4 text-amber-600" />
                <span>
                  {language === 'hi'
                    ? 'प्रोडक्ट व वस्तु (Product / Sneaker)'
                    : 'Product (E-commerce Sneaker)'}
                </span>
              </button>
            </div>
            <p className="text-[11px] text-slate-400">
              {language === 'hi'
                ? 'पोर्ट्रेट और ई-कॉमर्स प्रोडक्ट दोनों के लिए ऑटोमैटिक न्यूरल सेगमेंटेशन उपलब्ध है।'
                : 'Supports people, hair, clothes, and e-commerce product cutout.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Controls Column */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-purple-100 shadow-sm p-6 space-y-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2 text-slate-800 font-bold">
                <Sliders className="w-4 h-4 text-purple-600" />
                <span>{language === 'hi' ? 'Remove.bg स्टाइल कंट्रोल्स' : 'Remove.bg Controls'}</span>
              </div>
              <button
                onClick={() => {
                  setFile(null);
                  originalCanvasRef.current = null;
                  workingCanvasRef.current = null;
                  mattedCanvasRef.current = null;
                  maskRef.current = null;
                  historyRef.current = [];
                  setSampledColor(null);
                  setCanUndo(false);
                  setAiConfidence(null);
                  setAiError(null);
                  setAiStatus('idle');
                }}
                className="text-xs text-slate-500 hover:text-purple-600 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t.actions.reset}</span>
              </button>
            </div>

            {/* AI Status / Notification banner */}
            {(aiStatus === 'loading-model' || aiStatus === 'processing') && (
              <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 text-xs text-purple-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 animate-spin text-purple-600 shrink-0" />
                    <span className="font-semibold truncate">
                      {aiStatusMsg || (language === 'hi' ? 'AI मॉडल बैकग्राउंड स्कैन कर रहा है...' : 'Scanning background with AI...')}
                    </span>
                  </div>
                  {aiProgressPct !== null && (
                    <span className="font-bold text-purple-700 shrink-0">{aiProgressPct}%</span>
                  )}
                </div>
                {aiProgressPct !== null && (
                  <div className="w-full h-1.5 bg-purple-200/80 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-purple-600 rounded-full transition-all duration-200"
                      style={{ width: `${aiProgressPct}%` }}
                    />
                  </div>
                )}
                {aiEngine === 'hd-ai' && (
                  <div className="flex items-center justify-between pt-0.5 text-[11px] text-purple-700/90">
                    <span>
                      {language === 'hi'
                        ? 'धीमा इंटरनेट है?'
                        : 'Slow connection?'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRetryAi(undefined, 'mediapipe')}
                      className="font-bold underline hover:text-purple-950 cursor-pointer"
                    >
                      {language === 'hi' ? 'Fast AI उपयोग करें' : 'Use Fast AI instead'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {aiStatus === 'ready' && aiConfidence !== null && (
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                <div className="flex items-center gap-1.5 font-bold">
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span>{language === 'hi' ? 'AI बैकग्राउंड रिमूवल सफल' : 'AI Cutout Complete'}</span>
                </div>
                <span className="text-[11px] font-semibold bg-emerald-100 px-2 py-0.5 rounded-md text-emerald-700">
                  {detectedModelName || 'MediaPipe Vision'} ({aiConfidence}%)
                </span>
              </div>
            )}

            {aiError && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-2">
                <div className="flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{aiError}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleRetryAi(undefined, 'removebg')}
                    className="px-2.5 py-1 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-bold text-[11px] transition-colors cursor-pointer flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>{language === 'hi' ? 'Remove.bg API से पुनः प्रयास' : 'Retry Remove.bg'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRetryAi(undefined, 'mediapipe')}
                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] transition-colors cursor-pointer flex items-center gap-1"
                  >
                    <Cpu className="w-3 h-3" />
                    <span>{language === 'hi' ? 'ऑन-डिवाइस AI पर स्विच करें' : 'Switch to In-Browser AI'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* AI Engine Switcher: Remove.bg API vs MediaPipe On-Device */}
            <div className="p-3 bg-purple-50/50 rounded-2xl border border-purple-100 space-y-2">
              <div className="flex justify-between items-center">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-purple-600" />
                  <span>{language === 'hi' ? 'AI प्रोसेसिंग इंजन' : 'AI Processing Engine'}</span>
                </label>
                <button
                  type="button"
                  onClick={handleOpenApiModal}
                  className="text-[11px] text-purple-700 hover:text-purple-900 font-bold flex items-center gap-1 bg-white hover:bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-200 transition-colors cursor-pointer"
                >
                  <Key className="w-3 h-3 text-purple-600" />
                  <span>{language === 'hi' ? 'API सेटिंग्स' : 'API Key'}</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 bg-white rounded-xl border border-purple-100">
                <button
                  type="button"
                  onClick={() => {
                    setAiEngine('hd-ai');
                    handleRetryAi(undefined, 'hd-ai');
                  }}
                  className={`py-2 px-1.5 rounded-lg text-[11px] font-bold transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                    aiEngine === 'hd-ai'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'HD AI' : 'HD AI'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiEngine('mediapipe');
                    handleRetryAi(undefined, 'mediapipe');
                  }}
                  className={`py-2 px-1.5 rounded-lg text-[11px] font-bold transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                    aiEngine === 'mediapipe'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'Fast AI' : 'Fast AI'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiEngine('removebg');
                    handleRetryAi(undefined, 'removebg');
                  }}
                  className={`py-2 px-1.5 rounded-lg text-[11px] font-bold transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                    aiEngine === 'removebg'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'API Key' : 'API Key'}</span>
                </button>
              </div>

              {aiEngine === 'hd-ai' ? (
                <div className="text-[11px] text-emerald-700 font-medium pt-1 border-t border-purple-100/60">
                  {language === 'hi'
                    ? 'ISNet 1024×1024 अल्फा मैटिंग — बाल, हाथ-पैर के गैप और प्रोडक्ट्स के लिए बेस्ट (100% प्राइवेट)'
                    : 'ISNet 1024×1024 alpha matting — sharp hair, arm/leg gaps & products (100% private)'}
                </div>
              ) : aiEngine === 'removebg' ? (
                <div className="flex items-center justify-between text-[11px] text-purple-800 pt-1 border-t border-purple-100/60">
                  <span className="flex items-center gap-1">
                    <span className={`w-2 h-2 rounded-full ${currentApiKey ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'}`} />
                    <span>
                      {currentApiKey
                        ? <>Key: <code className="font-mono">{`${currentApiKey.slice(0, 4)}...${currentApiKey.slice(-4)}`}</code></>
                        : (language === 'hi' ? 'कोई कस्टम की सेट नहीं' : 'No custom key set')}
                    </span>
                  </span>
                  {accountInfo?.success && (
                    <span className="font-semibold text-purple-700">
                      {accountInfo.freeCalls} free calls left
                    </span>
                  )}
                </div>
              ) : (
                <div className="text-[11px] text-slate-500 pt-1 border-t border-purple-100/60">
                  {language === 'hi'
                    ? '100% फ्री, ऑफलाइन, बिना सर्वर अपलोड के ब्राउज़र में प्रोसेस होता है'
                    : '100% Free, offline, processed inside browser via WebAssembly'}
                </div>
              )}
            </div>

            {/* AI Model Target Switcher */}
            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  {language === 'hi' ? 'AI डिटेक्शन मोड' : 'AI Detection Mode'}
                </label>
                <span className="text-[10px] text-purple-600 font-medium">
                  {aiEngine === 'hd-ai'
                    ? 'ISNet 1024px On-Device'
                    : aiEngine === 'removebg'
                    ? 'Remove.bg Neural Cloud'
                    : 'Google MediaPipe On-Device'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setModelMode('auto');
                    handleRetryAi('auto');
                  }}
                  className={`py-1.5 px-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    modelMode === 'auto'
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {language === 'hi' ? '⚡ ऑटो' : '⚡ Auto'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModelMode('portrait');
                    handleRetryAi('portrait');
                  }}
                  className={`py-1.5 px-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    modelMode === 'portrait'
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {language === 'hi' ? '👤 पोर्ट्रेट' : '👤 Portrait'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModelMode('general');
                    handleRetryAi('general');
                  }}
                  className={`py-1.5 px-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    modelMode === 'general'
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {language === 'hi' ? '📦 प्रोडक्ट' : '📦 Products'}
                </button>
              </div>
            </div>

            {/* Remove.bg Style Background Replacement Palette */}
            <div>
              <div className="flex justify-between items-center mb-2">
                <label className="text-xs font-semibold text-slate-700">
                  {language === 'hi' ? 'नया बैकग्राउंड चुनें (Remove.bg स्टाइल)' : 'Change Background (Remove.bg Style)'}
                </label>
                <span className="text-[10px] text-slate-400">
                  {replacementBg.toUpperCase()}
                </span>
              </div>

              {/* Quick Primary Choices */}
              <div className="grid grid-cols-3 gap-2 mb-2">
                {/* Transparent (PNG) */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('transparent')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    replacementBg === 'transparent'
                      ? 'border-purple-600 bg-purple-50 text-purple-700 shadow-xs ring-1 ring-purple-600'
                      : 'border-slate-200 text-slate-700 hover:border-slate-300 bg-white'
                  }`}
                >
                  <span className="w-3.5 h-3.5 rounded-full border border-slate-300 checkerboard-bg" />
                  <span>{t.toolLabels.transparent}</span>
                </button>

                {/* Clean White (JPG) */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('white')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    replacementBg === 'white'
                      ? 'border-purple-600 bg-purple-50 text-purple-700 shadow-xs ring-1 ring-purple-600'
                      : 'border-slate-200 text-slate-700 hover:border-slate-300 bg-white'
                  }`}
                >
                  <span className="w-3.5 h-3.5 rounded-full border border-slate-300 bg-white" />
                  <span>{t.toolLabels.white}</span>
                </button>

                {/* DSLR Bokeh Blur */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('blur')}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    replacementBg === 'blur'
                      ? 'border-purple-600 bg-purple-50 text-purple-700 shadow-xs ring-1 ring-purple-600'
                      : 'border-slate-200 text-slate-700 hover:border-slate-300 bg-white'
                  }`}
                >
                  <span className="w-3.5 h-3.5 rounded-full border border-purple-300 bg-purple-200/80" />
                  <span>{language === 'hi' ? 'DSLR ब्लर' : 'DSLR Blur'}</span>
                </button>
              </div>

              {/* Popular Color Swatches */}
              <div className="flex flex-wrap items-center gap-2 p-2 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[11px] font-bold text-slate-500 mr-1">
                  {language === 'hi' ? 'कलर पैलेट:' : 'Colors:'}
                </span>

                {/* Visa Light Blue */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('lightblue')}
                  title="Visa Light Blue (#D0E6F8)"
                  className={`w-6 h-6 rounded-full border transition-all cursor-pointer ${
                    replacementBg === 'lightblue' ? 'ring-2 ring-purple-600 scale-110' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: '#d0e6f8' }}
                />

                {/* Studio Gray */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('softgray')}
                  title="Studio Gray (#F1F5F9)"
                  className={`w-6 h-6 rounded-full border transition-all cursor-pointer ${
                    replacementBg === 'softgray' ? 'ring-2 ring-purple-600 scale-110' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: '#f1f5f9' }}
                />

                {/* Slate Dark */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('dark')}
                  title="Slate Dark (#0F172A)"
                  className={`w-6 h-6 rounded-full border transition-all cursor-pointer ${
                    replacementBg === 'dark' ? 'ring-2 ring-purple-600 scale-110' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: '#0f172a' }}
                />

                {/* Warm Amber */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('warm')}
                  title="Warm Amber (#FEF3C7)"
                  className={`w-6 h-6 rounded-full border transition-all cursor-pointer ${
                    replacementBg === 'warm' ? 'ring-2 ring-purple-600 scale-110' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: '#fef3c7' }}
                />

                {/* Soft Rose */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('rose')}
                  title="Soft Rose (#FFE4E6)"
                  className={`w-6 h-6 rounded-full border transition-all cursor-pointer ${
                    replacementBg === 'rose' ? 'ring-2 ring-purple-600 scale-110' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: '#ffe4e6' }}
                />

                {/* Mint Green */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('mint')}
                  title="Mint Green (#ECFDF5)"
                  className={`w-6 h-6 rounded-full border transition-all cursor-pointer ${
                    replacementBg === 'mint' ? 'ring-2 ring-purple-600 scale-110' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: '#ecfdf5' }}
                />

                {/* Royal Blue */}
                <button
                  type="button"
                  onClick={() => setReplacementBg('royal')}
                  title="Royal Blue (#1D4ED8)"
                  className={`w-6 h-6 rounded-full border transition-all cursor-pointer ${
                    replacementBg === 'royal' ? 'ring-2 ring-purple-600 scale-110' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: '#1d4ed8' }}
                />

                {/* Custom Color Input */}
                <div className="flex items-center gap-1.5 ml-auto">
                  <input
                    type="color"
                    value={customBgHex}
                    onChange={(e) => {
                      setCustomBgHex(e.target.value);
                      setReplacementBg('custom');
                    }}
                    className="w-6 h-6 rounded-full cursor-pointer border border-slate-300 p-0"
                    title="Pick custom color"
                  />
                  <span className="text-[11px] font-bold text-slate-600">
                    {replacementBg === 'custom' ? customBgHex.toUpperCase() : t.toolLabels.custom}
                  </span>
                </div>
              </div>

              {/* Blur Slider (if blur is active) */}
              {replacementBg === 'blur' && (
                <div className="mt-2 p-2.5 bg-purple-50/70 rounded-xl border border-purple-100 space-y-1.5">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-semibold text-purple-900">
                      {language === 'hi' ? 'ब्लर की तीव्रता (Blur Radius)' : 'Bokeh Blur Intensity'}
                    </span>
                    <span className="font-bold text-purple-700">{blurRadius}px</span>
                  </div>
                  <input
                    type="range"
                    min="4"
                    max="36"
                    value={blurRadius}
                    onChange={(e) => setBlurRadius(Number(e.target.value))}
                    className="w-full h-1.5 bg-purple-200 rounded-lg appearance-none cursor-pointer accent-purple-600"
                  />
                </div>
              )}
            </div>

            {/* Remove.bg Style Erase / Restore / Wand Editor */}
            <div className="pt-2 border-t border-slate-100 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  {language === 'hi' ? 'बारीक सुधार टूल्स (Erase & Restore)' : 'Erase & Restore Manual Brush'}
                </span>
                <span className="text-[10px] text-slate-400">
                  {language === 'hi' ? 'Remove.bg स्टाइल एडिटर' : 'Remove.bg Style Editor'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {/* Erase */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode('erase');
                    setViewMode('cutout');
                  }}
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    toolMode === 'erase' && viewMode === 'cutout'
                      ? 'border-purple-600 bg-purple-50 text-purple-700 shadow-xs ring-1 ring-purple-600'
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>{t.toolLabels.eraseBrush}</span>
                </button>

                {/* Restore */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode('restore');
                    setViewMode('cutout');
                  }}
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    toolMode === 'restore' && viewMode === 'cutout'
                      ? 'border-purple-600 bg-purple-50 text-purple-700 shadow-xs ring-1 ring-purple-600'
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Paintbrush className="w-3.5 h-3.5" />
                  <span>{t.toolLabels.restoreBrush}</span>
                </button>

                {/* Color Wand */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode('sample');
                    setViewMode('cutout');
                  }}
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    toolMode === 'sample' && viewMode === 'cutout'
                      ? 'border-purple-600 bg-purple-50 text-purple-700 shadow-xs ring-1 ring-purple-600'
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Pipette className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'कलर वैंड' : 'Color Wand'}</span>
                </button>
              </div>

              {/* Brush Size / Tolerance Controls */}
              {(toolMode === 'erase' || toolMode === 'restore') && (
                <div className="space-y-3">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-semibold text-slate-700">{t.toolLabels.brushSize}</span>
                    <span className="font-bold text-purple-700">{brushSize}px</span>
                  </div>
                  <input
                    type="range"
                    min="6"
                    max="80"
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-purple-600"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={!canUndo}
                      className={`w-full py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        canUndo
                          ? 'border-slate-300 hover:bg-slate-50 text-slate-700'
                          : 'border-slate-200 text-slate-300 cursor-not-allowed'
                      }`}
                    >
                      <Undo2 className="w-4 h-4" />
                      <span>{language === 'hi' ? 'वापस लाएं (Undo)' : 'Undo'}</span>
                    </button>
                  </div>
                </div>
              )}

              {toolMode === 'sample' && (
                <div className="space-y-3">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-semibold text-slate-700">{t.toolLabels.tolerance}</span>
                    <span className="font-bold text-purple-700">{tolerance}%</span>
                  </div>
                  <input
                    type="range"
                    min="5"
                    max="80"
                    value={tolerance}
                    onChange={(e) => setTolerance(Number(e.target.value))}
                    className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-purple-600"
                  />
                  <label className="flex items-center gap-2 p-2 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={contiguous}
                      onChange={(e) => setContiguous(e.target.checked)}
                      className="w-4 h-4 text-purple-600 rounded border-slate-300 accent-purple-600 cursor-pointer"
                    />
                    <div className="flex flex-col">
                      <span className="font-bold flex items-center gap-1 text-slate-800">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                        {language === 'hi' ? 'सबजेक्ट सुरक्षा (Contiguous Flood Fill)' : 'Protect Subject Interior (Contiguous)'}
                      </span>
                    </div>
                  </label>
                </div>
              )}
            </div>

            {/* Download Buttons Suite */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => handleDownload()}
                disabled={isExporting}
                className="w-full py-3.5 px-4 bg-purple-600 hover:bg-purple-700 disabled:bg-purple-400 text-white font-bold rounded-xl shadow-lg shadow-purple-200 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <Download className="w-5 h-5" />
                <span>
                  {replacementBg === 'transparent'
                    ? `${t.actions.download} (Transparent PNG)`
                    : replacementBg === 'white'
                    ? `${t.actions.download} (Clean White JPG)`
                    : `${t.actions.download} (${replacementBg.toUpperCase()})`}
                </span>
              </button>

              {/* Secondary quick format button */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => handleDownload('png')}
                  disabled={isExporting}
                  className="py-2 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors cursor-pointer text-center"
                >
                  {language === 'hi' ? 'पारदर्शी PNG डाउनलोड' : 'Download PNG'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('jpg')}
                  disabled={isExporting}
                  className="py-2 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors cursor-pointer text-center"
                >
                  {language === 'hi' ? 'Clean White JPG' : 'Clean White JPG'}
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Canvas & Remove.bg Comparison Slider Area */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col items-center">
            {/* View Mode Toggle Tabs (Remove.bg signature) */}
            <div className="w-full flex flex-wrap justify-between items-center gap-2 mb-4">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setViewMode('slider')}
                  className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                    viewMode === 'slider'
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Columns className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? '⇄ Before / After तुलना' : '⇄ Comparison Slider'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('cutout')}
                  className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                    viewMode === 'cutout'
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'रिमूव्ड बैकग्राउंड' : 'Removed Background'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('original')}
                  className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                    viewMode === 'original'
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'मूल फोटो' : 'Original Photo'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {replacementBg === 'transparent' && (
                  <button
                    type="button"
                    onClick={() => setDarkGrid((d) => !d)}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                    title={language === 'hi' ? 'बैकग्राउंड ग्रिड बदलें' : 'Toggle transparency grid contrast'}
                  >
                    {darkGrid
                      ? (language === 'hi' ? 'लाइट ग्रिड' : 'Light Grid')
                      : (language === 'hi' ? 'डार्क ग्रिड' : 'Dark Grid')}
                  </button>
                )}
                <span className="text-[10px] bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full font-bold">
                  {detectedModelName || (aiEngine === 'hd-ai' ? 'ISNet 1024px AI' : aiEngine === 'mediapipe' ? 'MediaPipe AI' : 'Remove.bg AI')}
                </span>
              </div>
            </div>

            {/* Remove.bg Interactive Split Slider Container */}
            <div
              className={`relative w-full min-h-[360px] max-h-[540px] rounded-2xl overflow-hidden flex items-center justify-center border border-slate-200 select-none p-3 ${
                replacementBg === 'transparent'
                  ? (darkGrid ? 'checkerboard-dark-bg' : 'checkerboard-bg')
                  : 'bg-slate-50'
              }`}
            >
              {/* Inner wrapper that tightly hugs the canvases */}
              <div
                onPointerDown={viewMode === 'slider' ? handleSliderPointerDown : undefined}
                onPointerMove={viewMode === 'slider' ? handleSliderPointerMove : undefined}
                onPointerUp={viewMode === 'slider' ? handleSliderPointerUp : undefined}
                className={`relative inline-block max-h-[500px] max-w-full rounded-lg overflow-hidden shadow-md ${
                  viewMode === 'slider' ? 'cursor-ew-resize' : ''
                }`}
              >
                {/* Processed Cutout Canvas Layer */}
                <canvas
                  ref={canvasRef}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerLeave={handleCanvasPointerUp}
                  className="max-h-[500px] max-w-full block pointer-events-auto"
                  style={{
                    display: viewMode === 'original' ? 'none' : 'block',
                    maxWidth: '100%',
                    maxHeight: '500px',
                    width: 'auto',
                    height: 'auto',
                    touchAction: 'none',
                    cursor: viewMode === 'slider' ? 'ew-resize' : 'crosshair',
                  }}
                />

                {/* Original Canvas Layer (Used in Slider split or Original view) */}
                <canvas
                  ref={originalDisplayCanvasRef}
                  className="max-h-[500px] max-w-full block pointer-events-none"
                  style={{
                    display: viewMode === 'cutout' ? 'none' : 'block',
                    position: viewMode === 'slider' ? 'absolute' : 'relative',
                    top: 0,
                    left: 0,
                    maxWidth: '100%',
                    maxHeight: '500px',
                    width: 'auto',
                    height: 'auto',
                    clipPath: viewMode === 'slider' ? `inset(0 ${100 - sliderPos}% 0 0)` : 'none',
                  }}
                />

                {/* Slider Split Divider & Circular Pill Handle (Remove.bg Signature) */}
                {viewMode === 'slider' && (
                  <div
                    className="absolute top-0 bottom-0 pointer-events-none flex items-center justify-center z-10"
                    style={{ left: `${sliderPos}%`, transform: 'translateX(-50%)' }}
                  >
                    {/* Vertical line */}
                    <div className="w-0.5 h-full bg-white shadow-md" />

                    {/* Circular draggable button */}
                    <div className="absolute w-8 h-8 rounded-full bg-white shadow-xl border-2 border-purple-600 flex items-center justify-center text-purple-700 text-xs font-bold">
                      ⇄
                    </div>
                  </div>
                )}

                {/* On-screen Badges for Split Slider */}
                {viewMode === 'slider' && (
                  <>
                    <div className="absolute top-3 left-3 bg-black/60 backdrop-blur-xs text-white text-[10px] font-bold px-2 py-0.5 rounded-md pointer-events-none z-10">
                      {language === 'hi' ? 'मूल फोटो (Original)' : 'Original'}
                    </div>
                    <div className="absolute top-3 right-3 bg-purple-600/80 backdrop-blur-xs text-white text-[10px] font-bold px-2 py-0.5 rounded-md pointer-events-none z-10">
                      {language === 'hi' ? 'रिमूव्ड बैकग्राउंड' : 'Background Removed'}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Footer Status & Privacy Assurance */}
            <div className="w-full mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>
                  {language === 'hi'
                    ? '100% ब्राउज़र AI — ज़ीरो सर्वर अपलोड / सुरक्षित'
                    : '100% In-Browser AI — Zero Server Upload / 100% Private'}
                </span>
              </div>
              <span className="font-semibold text-purple-700">
                {viewMode === 'slider'
                  ? (language === 'hi' ? 'हैंडल को बाएं/दाएं खींचकर तुलना करें' : 'Drag slider ⇄ to compare')
                  : (language === 'hi' ? 'क्लिक करके टच-अप करें' : 'Click/Drag on photo to touch up')}
              </span>
            </div>
          </div>
        </div>
      )}
      {/* Remove.bg API Configuration Modal */}
      {isApiModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-gradient-to-r from-purple-50 via-indigo-50 to-purple-50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-purple-600 text-white flex items-center justify-center shadow-xs">
                  <Key className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {language === 'hi' ? 'Remove.bg API सेटिंग्स' : 'Remove.bg API Configuration'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {language === 'hi' ? 'ऑफिशियल Remove.bg क्लाउड AI' : 'Official Remove.bg Cloud AI'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsApiModalOpen(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              {/* Account Status Badge */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600">
                    {language === 'hi' ? 'खाता स्थिति (Account Status):' : 'Account Status:'}
                  </span>
                  {isCheckingAccount ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-purple-600 font-semibold">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>{language === 'hi' ? 'जाँच हो रही है...' : 'Checking...'}</span>
                    </span>
                  ) : accountInfo?.success ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md">
                      <Check className="w-3 h-3" />
                      <span>{language === 'hi' ? 'कनेक्टेड व सक्रिय' : 'Connected & Active'}</span>
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-md">
                      {accountInfo?.error || (language === 'hi' ? 'वेरिफाई नहीं हुआ' : 'Not Verified')}
                    </span>
                  )}
                </div>

                {accountInfo?.success && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/60 text-xs">
                    <div className="bg-white p-2.5 rounded-xl border border-slate-200 text-center shadow-2xs">
                      <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                        {language === 'hi' ? 'फ्री कॉल्स' : 'Free Calls Left'}
                      </div>
                      <div className="text-lg font-extrabold text-purple-700 mt-0.5">
                        {accountInfo.freeCalls}
                      </div>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-slate-200 text-center shadow-2xs">
                      <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                        {language === 'hi' ? 'कुल पेड क्रेडिट्स' : 'Paid Credits'}
                      </div>
                      <div className="text-lg font-extrabold text-slate-800 mt-0.5">
                        {accountInfo.credits.total}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* API Key Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 flex justify-between items-center">
                  <span>{language === 'hi' ? 'Remove.bg API Key:' : 'Remove.bg API Key:'}</span>
                  <span className="text-[10px] text-slate-400 font-normal">
                    {language === 'hi' ? 'ब्राउज़र में स्थानीय रूप से सहेजा जाता है' : 'Stored safely in browser'}
                  </span>
                </label>
                <div className="relative">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    value={inputApiKey}
                    onChange={(e) => setInputApiKey(e.target.value)}
                    placeholder={language === 'hi' ? 'अपनी remove.bg API कुंजी दर्ज करें' : 'Enter your remove.bg API key'}
                    className="w-full text-xs font-mono py-2.5 pl-3 pr-10 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Resolution / Quality Mode */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  {language === 'hi' ? 'क्वालिटी मोड:' : 'Quality Mode:'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setApiQualityMode('preview')}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      apiQualityMode === 'preview'
                        ? 'border-purple-600 bg-purple-50 ring-1 ring-purple-600'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="text-xs font-bold text-purple-900 flex items-center justify-between">
                      <span>{language === 'hi' ? 'फ्री प्रीव्यू' : 'Free Preview'}</span>
                      <span className="text-[9px] bg-purple-200 text-purple-800 px-1.5 py-0.2 rounded font-bold">50 Free</span>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      {language === 'hi' ? '50 फ्री कॉल्स/माह का उपयोग करता है (अनुशंसित)' : 'Uses 50 free calls/month (Recommended)'}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setApiQualityMode('auto')}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      apiQualityMode === 'auto'
                        ? 'border-purple-600 bg-purple-50 ring-1 ring-purple-600'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-800 flex items-center justify-between">
                      <span>{language === 'hi' ? 'फुल HD' : 'Full HD (Auto)'}</span>
                      <span className="text-[9px] bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded font-bold">1 Credit</span>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      {language === 'hi' ? 'फुल ओरिजिनल रिज़ॉल्यूशन (क्रेडिट का उपयोग)' : 'Full original resolution (uses credit)'}
                    </p>
                  </button>
                </div>
              </div>

              {/* Success message */}
              {apiSaveSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-1.5">
                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold">
                    {language === 'hi' ? 'API Key सफलतापूर्वक सहेजी गई!' : 'API Key successfully updated!'}
                  </span>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleResetApiKey}
                className="text-xs text-slate-500 hover:text-slate-800 underline cursor-pointer"
              >
                {language === 'hi' ? 'डिफ़ॉल्ट पर रीसेट करें' : 'Reset to Default'}
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setIsApiModalOpen(false)}
                  className="px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                >
                  {language === 'hi' ? 'बंद करें' : 'Close'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveApiKey}
                  className="px-4 py-2 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-xl shadow-xs transition-colors cursor-pointer"
                >
                  {language === 'hi' ? 'सेव करें' : 'Save Key'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
