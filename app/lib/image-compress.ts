"use client";

/**
 * Client-side image compression before upload using Canvas.
 * Keeps avatars <= 256x256 (<= 150KB WebP/JPEG) and cover images <= 1280px so
 * uploads are fast on mobile networks even before server-side compression.
 */
export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  maxBytes?: number;
}

export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<File> {
  const {
    maxDimension = 256,
    quality = 0.8,
    maxBytes = 150 * 1024,
  } = options;

  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    !file.type.startsWith("image/")
  ) {
    return file;
  }

  // Skip already-tiny files of acceptable type to save CPU.
  if (file.size <= maxBytes && (file.type === "image/webp" || file.type === "image/jpeg")) {
    return file;
  }

  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;
  try {
    let sourceWidth = 0;
    let sourceHeight = 0;
    let drawSource: CanvasImageSource;

    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file);
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
      drawSource = bitmap;
    } else {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image decode failed"));
        el.src = objectUrl!;
      });
      sourceWidth = img.naturalWidth || img.width;
      sourceHeight = img.naturalHeight || img.height;
      drawSource = img;
    }

    if (!sourceWidth || !sourceHeight) return file;

    const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    ctx.drawImage(drawSource, 0, 0, targetWidth, targetHeight);

    const qualities = [quality, Math.max(0.45, quality - 0.15), 0.45];
    let bestBlob: Blob | null = null;
    for (const mime of ["image/webp", "image/jpeg"] as const) {
      for (const q of qualities) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, mime, q),
        );
        if (!blob || blob.size === 0) continue;
        if (!bestBlob || blob.size < bestBlob.size) bestBlob = blob;
        if (blob.size <= maxBytes) {
          const ext = mime === "image/webp" ? "webp" : "jpg";
          const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
          return new File([blob], `${baseName}.${ext}`, {
            type: mime,
            lastModified: Date.now(),
          });
        }
      }
      if (bestBlob && bestBlob.type === "image/webp") break;
    }

    if (bestBlob && bestBlob.size < file.size) {
      const ext = bestBlob.type === "image/webp" ? "webp" : "jpg";
      const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
      return new File([bestBlob], `${baseName}.${ext}`, {
        type: bestBlob.type,
        lastModified: Date.now(),
      });
    }
    return file;
  } catch {
    return file;
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
