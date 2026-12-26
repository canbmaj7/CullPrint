// JPEG içindeki hazır önizleme (MPF, Sony'de 1616×1080 ~260 KB): karttaki 20+ MB'lık dosya baştan sona okunmaz.
import fs from 'node:fs';
import exifr from 'exifr';

const MAX_SEGMENTS = 64;
const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;

export interface EmbeddedPreview {
  data: Buffer;
  orientation: number; // asıl fotoğrafın EXIF yönü; önizlemenin kendisi döndürülmemiştir
}

/** MPF dizinindeki ek görüntüler: dosya içindeki yer ve uzunluk */
function parseMpf(mpf: Buffer, mpfStart: number): { offset: number; size: number }[] {
  const order = mpf.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return [];
  const u16 = (o: number) => (order === 'II' ? mpf.readUInt16LE(o) : mpf.readUInt16BE(o));
  const u32 = (o: number) => (order === 'II' ? mpf.readUInt32LE(o) : mpf.readUInt32BE(o));
  const ifd = u32(4);
  const images: { offset: number; size: number }[] = [];
  for (let i = 0, n = u16(ifd); i < n; i++) {
    const entry = ifd + 2 + i * 12;
    if (u16(entry) !== 0xb002) continue;
    const table = u32(entry + 8);
    // İlk kayıt fotoğrafın kendisidir (offset 0)
    for (let k = 1; k < u32(entry + 4) / 16; k++) {
      images.push({ size: u32(table + k * 16 + 4), offset: mpfStart + u32(table + k * 16 + 8) });
    }
  }
  return images;
}

export async function readEmbeddedPreview(filePath: string): Promise<EmbeddedPreview | null> {
  const fd = await fs.promises.open(filePath, 'r');
  try {
    const head = Buffer.alloc(65536);
    const { bytesRead } = await fd.read(head, 0, head.length, 0);
    if (bytesRead < 4 || head.readUInt16BE(0) !== 0xffd8) return null;
    const marker = Buffer.alloc(8);
    let offset = 2;
    for (let i = 0; i < MAX_SEGMENTS; i++) {
      if ((await fd.read(marker, 0, 8, offset)).bytesRead < 8 || marker[0] !== 0xff) return null;
      if (marker[1] === 0xda || marker[1] === 0xd9) return null; // görüntü verisi başladı
      const length = marker.readUInt16BE(2);
      if (marker[1] === 0xe2 && marker.toString('latin1', 4, 8) === 'MPF\0') {
        const mpf = Buffer.alloc(length - 6);
        const start = offset + 8;
        await fd.read(mpf, 0, mpf.length, start);
        const image = parseMpf(mpf, start)
          .filter((m) => m.size > 0 && m.size <= MAX_PREVIEW_BYTES)
          .sort((a, b) => a.size - b.size)[0];
        if (!image) return null;
        const data = Buffer.alloc(image.size);
        const read = await fd.read(data, 0, image.size, image.offset);
        if (read.bytesRead !== image.size || data.readUInt16BE(0) !== 0xffd8) return null;
        const orientation = (await exifr.orientation(head.subarray(0, bytesRead)).catch(() => undefined)) ?? 1;
        return { data, orientation };
      }
      offset += 2 + length;
    }
    return null;
  } catch (err) {
    if (err instanceof RangeError) return null; // bozuk MPF dizini
    throw err;
  } finally {
    await fd.close();
  }
}

/** EXIF yönü → sharp.rotate açısı */
export const orientationAngle = (orientation: number) => ({ 3: 180, 6: 90, 8: 270 })[orientation] ?? 0;
