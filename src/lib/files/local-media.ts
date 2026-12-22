export function isSvg(file: File) {
 return file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
}

// Keep SVG documents out of navigable blob URLs. Only the detached image decoder
// sees the original. The caller owns the returned URL and must revoke it.
export async function localMediaUrl(file: File, maxDim = 2048): Promise<string> {
 if (!isSvg(file)) return URL.createObjectURL(file);

 const image = document.createElement('img');
 const source = URL.createObjectURL(file.slice(0, file.size, 'image/svg+xml'));
 try {
  await new Promise<void>((resolve, reject) => {
   image.onload = () => resolve();
   image.onerror = () => reject(new Error('Could not decode the SVG image.'));
   image.src = source;
  });
 } finally {
  URL.revokeObjectURL(source);
 }

 const { naturalWidth: width, naturalHeight: height } = image;
 if (!width || !height) throw new Error('Invalid SVG dimensions.');
 const scale = Math.min(1, maxDim / Math.max(width, height));
 const canvas = document.createElement('canvas');
 canvas.width = Math.max(1, Math.round(width * scale));
 canvas.height = Math.max(1, Math.round(height * scale));
 const context = canvas.getContext('2d');
 if (!context) throw new Error('Could not render the SVG image.');
 context.drawImage(image, 0, 0, canvas.width, canvas.height);
 const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
 if (!png) throw new Error('Could not export the SVG preview.');
 return URL.createObjectURL(png);
}
