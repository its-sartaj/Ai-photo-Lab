/**
 * AI Photo Lab - High-Precision Studio On-Device Background Removal
 * Powered by @imgly/background-removal (ISNet 1024×1024 ONNX Segmentation & Alpha Matting).
 *
 * Runs 100% client-side in WebAssembly:
 * - Zero image uploads to any server (100% private)
 * - Zero API keys or credits required
 * - Studio-grade hair strands, arm/leg gaps, shoes, glasses, and e-commerce products
 * - Uses isnet_quint8 by default (~42 MB one-time download, permanently cached in browser)
 */

export interface HdBgRemovalResult {
  mask: Uint8Array;
  foregroundCanvas: HTMLCanvasElement;
  width: number;
  height: number;
  resultBlob: Blob;
  modelName: string;
}

export interface HdBgRemovalOptions {
  /** 'fast' uses isnet_quint8 (~42 MB, 1024×1024); 'hd' uses isnet_fp16 (~84 MB). */
  quality?: 'hd' | 'fast';
  signal?: AbortSignal;
  onProgress?: (status: string, percent?: number) => void;
}

const IMGLY_PUBLIC_PATH = 'https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/';

function formatProgressLabel(key: string, current: number, total: number): string {
  const lower = key.toLowerCase();
  if (lower.includes('fetch')) {
    if (total > 1024 * 1024) {
      const doneMb = (current / (1024 * 1024)).toFixed(1);
      const totalMb = (total / (1024 * 1024)).toFixed(1);
      return `Downloading HD AI model (${doneMb} / ${totalMb} MB, one-time cache)...`;
    }
    return 'Downloading HD AI model (one-time, cached in browser)...';
  }
  if (lower.includes('compute') || lower.includes('inference')) {
    return 'Cutting out subject with studio precision...';
  }
  if (lower.includes('decode')) {
    return 'Preparing high-resolution image...';
  }
  if (lower.includes('encode')) {
    return 'Finalizing clean cutout mask...';
  }
  return 'Running HD Studio AI...';
}

async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode canvas to PNG blob.'));
    }, 'image/png');
  });
}

async function extractMaskAndForegroundFromPngBlob(
  blob: Blob
): Promise<{ mask: Uint8Array; foregroundCanvas: HTMLCanvasElement; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);

    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas 2D context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, width, height);
        const data = imgData.data;
        const total = width * height;
        const mask = new Uint8Array(total);
        for (let i = 0; i < total; i++) {
          mask[i] = data[i * 4 + 3];
        }
        URL.revokeObjectURL(url);
        resolve({ mask, foregroundCanvas: canvas, width, height });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode HD AI cutout output.'));
    };

    img.src = url;
  });
}

/**
 * Runs ISNet 1024×1024 client-side background removal and extracts the full alpha mask.
 */
export async function runHdBackgroundRemoval(
  source: HTMLCanvasElement | Blob | File,
  options?: HdBgRemovalOptions
): Promise<HdBgRemovalResult> {
  // Default to isnet_quint8: same 1024×1024 ISNet architecture, half the download & RAM of fp16.
  const quality = options?.quality || 'fast';
  const model: 'isnet_fp16' | 'isnet_quint8' = quality === 'hd' ? 'isnet_fp16' : 'isnet_quint8';
  const onProgress = options?.onProgress;

  if (onProgress) {
    onProgress('Loading HD Studio AI engine...', 2);
  }

  const inputBlob: Blob =
    source instanceof HTMLCanvasElement ? await canvasToPngBlob(source) : source;

  const { removeBackground } = await import('@imgly/background-removal');

  const progressHandler = (key: string, current: number, total: number) => {
    if (!onProgress) return;
    if (options?.signal?.aborted) return;
    const pct = total > 0 ? Math.min(99, Math.max(5, Math.round((current / total) * 100))) : undefined;
    onProgress(formatProgressLabel(key, current, total), pct);
  };

  // Run with WASM CPU delegate directly to avoid headless/driver WebGPU hangs.
  // force-cache reuses permanently cached ONNX/WASM chunks on repeat runs.
  const resultBlob = await removeBackground(inputBlob, {
    publicPath: IMGLY_PUBLIC_PATH,
    model,
    device: 'cpu',
    proxyToWorker: false,
    fetchArgs: { cache: 'force-cache' },
    output: { format: 'image/png', quality: 1 },
    progress: progressHandler,
  });

  if (options?.signal?.aborted) {
    throw new DOMException('HD AI background removal cancelled', 'AbortError');
  }

  if (onProgress) {
    onProgress('Applying clean cutout mask...', 99);
  }

  const { mask, foregroundCanvas, width, height } = await extractMaskAndForegroundFromPngBlob(resultBlob);

  return {
    mask,
    foregroundCanvas,
    width,
    height,
    resultBlob,
    modelName:
      quality === 'hd'
        ? 'ISNet FP16 Studio AI (100% On-Device)'
        : 'ISNet 1024px Studio AI (100% On-Device)',
  };
}
