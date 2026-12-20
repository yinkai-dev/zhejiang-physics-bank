export const WEB_IMAGE_QUALITY: number;
export const WEB_IMAGE_EFFORT: number;
export const WEB_IMAGE_GRAYSCALE: boolean;

export interface WebImageStats {
  images: number;
  jpeg_bytes?: number;
  png_bytes: number;
  webp_bytes: number;
  encoded: number;
  cached: number;
}

export function encoderKey(): string;
export function encodeWebImage(png: Buffer): Promise<Buffer>;
export function convertDistImages(distDir: string, options: { cacheDir: string; concurrency?: number }): Promise<WebImageStats>;
