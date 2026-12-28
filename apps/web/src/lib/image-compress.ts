export interface CompressedImage {
  blob: Blob;
  mimeType: 'image/jpeg' | 'image/webp';
  sizeBytes: number;
}

const MAX_DIMENSION = 1600;
const QUALITY = 0.8;

// Re-encoding via Canvas also strips EXIF GPS/device metadata before uploading to Storage.
export async function compressReceiptImage(file: File): Promise<CompressedImage> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Format file harus JPG, PNG, atau WebP.');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Perangkat tidak mendukung pemrosesan gambar.');
    }
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Gagal mengompresi gambar.'));
        },
        'image/jpeg',
        QUALITY,
      );
    });

    if (blob.size > 5 * 1024 * 1024) {
      throw new Error('Ukuran gambar masih melebihi 5 MB setelah kompresi.');
    }

    return {
      blob,
      mimeType: 'image/jpeg',
      sizeBytes: blob.size,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
