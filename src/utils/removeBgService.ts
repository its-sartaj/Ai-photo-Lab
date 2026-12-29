/**
 * AI Photo Lab - Remove.bg Cloud API Integration Service
 * Connects directly to official remove.bg API (v1.0) with CORS support.
 * Provides high-precision studio cutout quality for portraits, products, and objects.
 */

export const DEFAULT_REMOVE_BG_API_KEY =
  import.meta.env.VITE_REMOVE_BG_API_KEY || '';

const STORAGE_KEY = 'ai_photo_lab_removebg_api_key';

export interface RemoveBgAccountInfo {
  success: boolean;
  credits: {
    total: number;
    payg: number;
    subscription: number;
  };
  freeCalls: number;
  sizes: string;
  error?: string;
}

export interface RemoveBgResult {
  mask: Uint8Array;
  width: number;
  height: number;
  cutoutBlob: Blob;
  cutoutDataUrl: string;
  creditsCharged: number;
  detectedType: string;
}

export interface RemoveBgOptions {
  apiKey?: string;
  size?: 'preview' | 'auto' | 'full';
  type?: 'auto' | 'person' | 'product' | 'car';
  onProgress?: (status: string) => void;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {}
  return null;
}

/**
 * Get active Remove.bg API key (prefers localStorage user override, then .env, then default).
 */
export function getRemoveBgApiKey(): string {
  try {
    const storage = getStorage();
    const saved = storage?.getItem(STORAGE_KEY);
    if (saved && saved.trim().length > 0) {
      return saved.trim();
    }
  } catch {}
  return DEFAULT_REMOVE_BG_API_KEY.trim();
}

/**
 * Save user custom API key to localStorage.
 */
export function setRemoveBgApiKey(key: string): void {
  try {
    const storage = getStorage();
    if (!key || !key.trim()) {
      storage?.removeItem(STORAGE_KEY);
    } else {
      storage?.setItem(STORAGE_KEY, key.trim());
    }
  } catch {}
}

/**
 * Reset API key to default.
 */
export function resetRemoveBgApiKey(): void {
  try {
    const storage = getStorage();
    storage?.removeItem(STORAGE_KEY);
  } catch {}
}

/**
 * Fetch account credits and free calls status from remove.bg API.
 */
export async function fetchRemoveBgAccount(customKey?: string): Promise<RemoveBgAccountInfo> {
  const apiKey = (customKey || getRemoveBgApiKey()).trim();
  if (!apiKey) {
    return {
      success: false,
      credits: { total: 0, payg: 0, subscription: 0 },
      freeCalls: 0,
      sizes: '',
      error: 'No API key provided',
    };
  }

  try {
    const res = await fetch('https://api.remove.bg/v1.0/account', {
      method: 'GET',
      headers: {
        'X-Api-Key': apiKey,
      },
    });

    if (!res.ok) {
      let errMsg = `Error ${res.status}: ${res.statusText}`;
      try {
        const errJson = await res.json();
        if (errJson?.errors?.[0]?.title) {
          errMsg = errJson.errors[0].title;
        }
      } catch {}
      return {
        success: false,
        credits: { total: 0, payg: 0, subscription: 0 },
        freeCalls: 0,
        sizes: '',
        error: errMsg,
      };
    }

    const data = await res.json();
    const attr = data?.data?.attributes || {};
    return {
      success: true,
      credits: {
        total: attr.credits?.total ?? 0,
        payg: attr.credits?.payg ?? 0,
        subscription: attr.credits?.subscription ?? 0,
      },
      freeCalls: attr.api?.free_calls ?? 0,
      sizes: attr.api?.sizes ?? 'all',
    };
  } catch (err: any) {
    return {
      success: false,
      credits: { total: 0, payg: 0, subscription: 0 },
      freeCalls: 0,
      sizes: '',
      error: err?.message || 'Failed to connect to remove.bg API',
    };
  }
}

/**
 * Extract alpha mask (0-255) from a transparent RGBA image blob.
 */
export async function extractAlphaMaskFromBlob(
  blob: Blob
): Promise<{ mask: Uint8Array; width: number; height: number; img: HTMLImageElement }> {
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
          reject(new Error('Canvas 2D context unavailable'));
          return;
        }

        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, width, height);
        const data = imgData.data;
        const totalPixels = width * height;
        const mask = new Uint8Array(totalPixels);

        // Alpha channel is at index i * 4 + 3
        for (let i = 0; i < totalPixels; i++) {
          mask[i] = data[i * 4 + 3];
        }

        resolve({ mask, width, height, img });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load cutout image from Remove.bg API response'));
    };

    img.src = url;
  });
}

/**
 * Calls Remove.bg official API to remove background and extract the precise alpha mask.
 */
export async function removeBackgroundWithRemoveBg(
  source: HTMLCanvasElement | Blob | File,
  options?: RemoveBgOptions
): Promise<RemoveBgResult> {
  const apiKey = (options?.apiKey || getRemoveBgApiKey()).trim();
  if (!apiKey) {
    throw new Error('Remove.bg API Key is missing. Please configure your API key.');
  }

  const onProgress = options?.onProgress;
  if (onProgress) onProgress('Preparing image for Remove.bg Cloud AI...');

  // Convert source to Blob if it is a canvas
  let imageBlob: Blob;
  if (source instanceof HTMLCanvasElement) {
    imageBlob = await new Promise<Blob>((resolve, reject) => {
      source.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to convert canvas to blob'));
      }, 'image/png');
    });
  } else {
    imageBlob = source;
  }

  const formData = new FormData();
  formData.append('image_file', imageBlob, 'photo.png');
  // 'preview' uses the 50 free monthly API calls; 'auto' / 'full' uses credits
  formData.append('size', options?.size || 'preview');

  if (options?.type && options.type !== 'auto') {
    formData.append('type', options.type);
  }

  if (onProgress) onProgress('Calling Remove.bg Neural Cloud Engine...');

  const response = await fetch('https://api.remove.bg/v1.0/removebg', {
    method: 'POST',
    headers: {
      'X-Api-Key': apiKey,
    },
    body: formData,
  });

  if (!response.ok) {
    let errorMessage = `Remove.bg API error (${response.status})`;
    try {
      const errJson = await response.json();
      if (errJson?.errors?.[0]?.title) {
        errorMessage = errJson.errors[0].title;
        if (errJson.errors[0]?.detail) {
          errorMessage += `: ${errJson.errors[0].detail}`;
        }
      }
    } catch {}

    if (response.status === 402) {
      errorMessage =
        'Remove.bg API: Insufficient credits or monthly free call limit reached.';
    } else if (response.status === 403) {
      errorMessage = 'Remove.bg API: Invalid API Key. Please verify your API key in settings.';
    }

    throw new Error(errorMessage);
  }

  if (onProgress) onProgress('Downloading high-precision cutout mask...');

  const creditsCharged = parseFloat(response.headers.get('X-Credits-Charged') || '0');
  const detectedType = response.headers.get('X-Type') || 'auto';
  const cutoutBlob = await response.blob();
  const cutoutDataUrl = URL.createObjectURL(cutoutBlob);

  const { mask, width, height } = await extractAlphaMaskFromBlob(cutoutBlob);

  return {
    mask,
    width,
    height,
    cutoutBlob,
    cutoutDataUrl,
    creditsCharged,
    detectedType,
  };
}
