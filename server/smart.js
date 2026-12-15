import crypto from 'node:crypto';
import fs from 'node:fs';
import exifr from 'exifr';
import { Jimp } from 'jimp';

export function computeFileSha256(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function extractExifMetadata(filePath) {
  try {
    const data = await exifr.parse(filePath, {
      tiff: true,
      exif: true,
      gps: true,
    });
    if (!data) return {};
    const out = {};
    if (data.Make || data.Model) {
      out.camera = [data.Make, data.Model].filter(Boolean).join(' ').trim();
    }
    if (data.DateTimeOriginal || data.CreateDate) {
      const dt = data.DateTimeOriginal || data.CreateDate;
      out.dateTaken = dt instanceof Date ? dt.toISOString() : String(dt);
    }
    if (data.ExifImageWidth && data.ExifImageHeight) {
      out.resolution = `${data.ExifImageWidth} × ${data.ExifImageHeight}`;
    }
    if (data.FNumber) out.aperture = `f/${data.FNumber}`;
    if (data.ISO) out.iso = `ISO ${data.ISO}`;
    if (data.ExposureTime) {
      out.shutter = data.ExposureTime < 1
        ? `1/${Math.round(1 / data.ExposureTime)}s`
        : `${data.ExposureTime}s`;
    }
    if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
      out.gps = `${data.latitude.toFixed(5)}, ${data.longitude.toFixed(5)}`;
    }
    return out;
  } catch {
    return {};
  }
}

export async function analyzeImageSmart(filePath, filename, exif = {}) {
  const autoTags = new Set();
  const lowerName = (filename || '').toLowerCase();

  // Filename keyword heuristics
  const keywordMap = [
    ['beach', 'beach'], ['sea', 'beach'], ['ocean', 'beach'],
    ['receipt', 'receipt'], ['invoice', 'document'], ['bill', 'receipt'],
    ['doc', 'document'], ['scan', 'document'], ['pdf', 'document'],
    ['night', 'night'], ['sunset', 'sunset'], ['sunrise', 'sunrise'],
    ['selfie', 'portrait'], ['portrait', 'portrait'], ['group', 'group'],
    ['food', 'food'], ['dinner', 'food'], ['trip', 'travel'], ['mountain', 'nature'],
  ];
  for (const [kw, tag] of keywordMap) {
    if (lowerName.includes(kw)) autoTags.add(tag);
  }

  let phash = null;
  let width = 0;
  let height = 0;

  try {
    const img = await Jimp.read(filePath);
    width = img.width;
    height = img.height;

    if (!exif.resolution && width && height) {
      exif.resolution = `${width} × ${height}`;
    }
    if (width > height * 1.45) autoTags.add('landscape');
    else if (height > width * 1.25) autoTags.add('portrait');

    // Compute 8x8 grayscale average hash (aHash) + brightness/color heuristics
    const small = img.clone().resize({ w: 8, h: 8 }).greyscale();
    const pixels = [];
    let sum = 0;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const rgba = small.getPixelColor(x, y);
        const lum = (rgba >>> 24) & 0xff;
        pixels.push(lum);
        sum += lum;
      }
    }
    const avg = sum / 64;
    phash = pixels.map((p) => (p >= avg ? '1' : '0')).join('');

    if (avg < 60) autoTags.add('night');
    else if (avg > 195) autoTags.add('bright');

    // Dominant sky/water blue check on 8x8 color sample
    const tiny = img.clone().resize({ w: 8, h: 8 });
    let blueCount = 0;
    let greenCount = 0;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const c = tiny.getPixelColor(x, y);
        const r = (c >>> 24) & 0xff;
        const g = (c >>> 16) & 0xff;
        const b = (c >>> 8) & 0xff;
        if (b > r + 25 && b > g + 10) blueCount++;
        if (g > r + 20 && g > b + 15) greenCount++;
      }
    }
    if (blueCount > 18) autoTags.add('sky-water');
    if (greenCount > 18) autoTags.add('nature');
  } catch {
    // Non-raster (e.g. SVG) or unsupported format
  }

  // Optional Gemini Vision API auto-tagging if GEMINI_API_KEY is set
  if (process.env.GEMINI_API_KEY && /\.(png|jpe?g|webp)$/i.test(filename)) {
    try {
      const b64 = fs.readFileSync(filePath).toString('base64');
      const mime = lowerName.endsWith('.png') ? 'image/png' : lowerName.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: 'Return 3 to 5 short lowercase single-word tags for this photo separated by commas (e.g. beach, sunset, travel). Only output the comma-separated tags.' },
                { inlineData: { mimeType: mime, data: b64 } },
              ],
            }],
          }),
        }
      );
      if (resp.ok) {
        const json = await resp.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        for (const t of text.split(',')) {
          const clean = t.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
          if (clean) autoTags.add(clean);
        }
      }
    } catch {
      // Ignore Gemini API errors and keep local tags
    }
  }

  if (autoTags.size === 0) autoTags.add('photo');
  return {
    tags: Array.from(autoTags).slice(0, 6),
    phash,
    exif,
  };
}

export function hammingDistance(a, b) {
  if (!a || !b || a.length !== b.length) return 999;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) dist++;
  }
  return dist;
}

