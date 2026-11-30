// Sample photos shipped with the Lab (small JPEGs in public/samples), with the
// architectural style each one shows.

export interface Sample {
  file: string;
  name: string;
  style: string;
}

export const SAMPLES: Sample[] = [
  { file: 'beaux-arts-cornice-detail.jpg', style: 'beaux-arts', name: 'Cornice detail' },
  { file: 'caucasian-vernacular-balconies.jpg', style: 'vernacular', name: 'Wooden balconies' },
  { file: 'gothic-revival-tibidabo-spires.jpg', style: 'gothic revival', name: 'Tibidabo spires' },
  { file: 'mudejar-revival-seville-dome.jpg', style: 'mudejar revival', name: 'Seville dome' },
  { file: 'neoclassical-corinthian-facade.jpg', style: 'neoclassical', name: 'Corinthian facade' },
  { file: 'ottoman-ribbed-dome.jpg', style: 'ottoman', name: 'Ribbed dome' },
  { file: 'second-empire-mansard-paris.jpg', style: 'second empire', name: 'Paris mansard' },
];

export const sampleUrl = (s: Sample) => `/samples/${s.file}`;

/**
 * Downscale a user's photo so its longest side is at most `maxSide` pixels and
 * return a blob URL. Keeps model inputs and masks small on every device.
 */
export async function fitImage(file: Blob, maxSide = 1024): Promise<{ url: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob>((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode image'))), 'image/jpeg', 0.92),
  );
  return { url: URL.createObjectURL(blob), width, height };
}
