/**
 * Compresses an uploaded image file (from phone gallery or desktop) into a portable
 * Data URL sized safely for permanent Cloud Firestore storage across all devices.
 */
export async function compressImageFile(
  file: File,
  options: { maxWidth: number; maxChars: number; preserveAlpha?: boolean }
): Promise<string> {
  const { maxWidth, maxChars, preserveAlpha = false } = options;

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  // If SVG or already compact, check size
  if (file.type === 'image/svg+xml' && dataUrl.length <= maxChars) {
    return dataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid image file.'));
    image.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas compression unavailable.');
  }

  let targetWidth = Math.min(maxWidth, img.naturalWidth || maxWidth);
  let targetHeight = Math.round(
    ((img.naturalHeight || maxWidth) / (img.naturalWidth || maxWidth)) * targetWidth
  );

  // Iteratively scale/compress until safely within Firestore field cap
  let quality = 0.84;
  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = Math.max(1, targetWidth);
    canvas.height = Math.max(1, targetHeight);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const mime = preserveAlpha ? 'image/png' : 'image/jpeg';
    const output = canvas.toDataURL(mime, quality);
    if (output.length <= maxChars) {
      return output;
    }

    // Try WebP if PNG logo is still large, or reduce dimensions/quality
    if (preserveAlpha) {
      const webpOutput = canvas.toDataURL('image/webp', quality);
      if (webpOutput.length <= maxChars) {
        return webpOutput;
      }
    }

    targetWidth = Math.round(targetWidth * 0.78);
    targetHeight = Math.round(targetHeight * 0.78);
    quality = Math.max(0.5, quality - 0.1);
  }

  throw new Error('Image is too large even after compression. Please use a smaller file.');
}
