// GPS Metadata Extractor powered by `exifr` + custom binary EXIF/XMP fallback
// Supports: JPEG, HEIC/HEIF (iPhone), PNG, WebP, TIFF, AVIF, EXIF & XMP GPS tags.
// Non-blocking: returns { lat, lng, source } if GPS metadata exists, or null if absent.

import exifr from 'exifr';

function readAscii(view, offset, length) {
  let out = '';
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    const code = view.getUint8(offset + i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readTextSlice(view, offset, length) {
  const end = Math.min(view.byteLength, offset + length);
  let out = '';
  for (let i = offset; i < end; i++) {
    out += String.fromCharCode(view.getUint8(i));
  }
  return out;
}

function readRational(view, offset, littleEndian, signed = false) {
  if (offset + 8 > view.byteLength) return NaN;
  const num = signed ? view.getInt32(offset, littleEndian) : view.getUint32(offset, littleEndian);
  const den = signed ? view.getInt32(offset + 4, littleEndian) : view.getUint32(offset + 4, littleEndian);
  return den === 0 ? 0 : num / den;
}

function dmsToDecimal(deg, min, sec, ref) {
  if (![deg, min, sec].every(Number.isFinite)) return NaN;
  let dec = Math.abs(deg) + Math.abs(min) / 60 + Math.abs(sec) / 3600;
  if (deg < 0 || ref === 'S' || ref === 'W') dec = -dec;
  return dec;
}

function isValidGps(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

// Parse XMP string coordinates like "26,8.67N" or "26,8,40.2N" or "26.1445"
function parseXmpCoord(raw) {
  if (!raw) return NaN;
  const s = raw.trim().toUpperCase();
  const dirMatch = s.match(/([NSEW])$/);
  const dir = dirMatch ? dirMatch[1] : '';
  const numPart = dir ? s.slice(0, -1) : s;
  const parts = numPart.split(',').map((p) => parseFloat(p.trim())).filter(Number.isFinite);
  if (parts.length === 0) return NaN;
  if (parts.length === 1) {
    let dec = parts[0];
    if (dir === 'S' || dir === 'W') dec = -Math.abs(dec);
    return dec;
  }
  if (parts.length === 2) {
    return dmsToDecimal(parts[0], parts[1], 0, dir);
  }
  return dmsToDecimal(parts[0], parts[1], parts[2], dir);
}

function parseXmpForGps(xmlText) {
  if (!xmlText || !xmlText.includes('GPS')) return null;
  const latMatch =
    xmlText.match(/exif:GPSLatitude=["']([^"']+)["']/i) ||
    xmlText.match(/<exif:GPSLatitude>\s*([^<]+)\s*<\/exif:GPSLatitude>/i);
  const lngMatch =
    xmlText.match(/exif:GPSLongitude=["']([^"']+)["']/i) ||
    xmlText.match(/<exif:GPSLongitude>\s*([^<]+)\s*<\/exif:GPSLongitude>/i);

  if (!latMatch || !lngMatch) return null;

  let lat = parseXmpCoord(latMatch[1]);
  let lng = parseXmpCoord(lngMatch[1]);

  const latRefMatch = xmlText.match(/exif:GPSLatitudeRef=["']?([NS])/i);
  const lngRefMatch = xmlText.match(/exif:GPSLongitudeRef=["']?([EW])/i);
  if (latRefMatch && latRefMatch[1].toUpperCase() === 'S') lat = -Math.abs(lat);
  if (lngRefMatch && lngRefMatch[1].toUpperCase() === 'W') lng = -Math.abs(lng);

  return isValidGps(lat, lng) ? { lat, lng, source: 'XMP' } : null;
}

function parseTiffForGps(view, tiffStart) {
  if (tiffStart + 8 > view.byteLength) return null;

  const byteOrder = view.getUint16(tiffStart, false);
  let littleEndian;
  if (byteOrder === 0x4949) littleEndian = true;       // 'II' Intel
  else if (byteOrder === 0x4d4d) littleEndian = false; // 'MM' Motorola
  else return null;

  const magic = view.getUint16(tiffStart + 2, littleEndian);
  if (magic !== 42) return null;

  const ifd0Offset = view.getUint32(tiffStart + 4, littleEndian);
  const ifd0Start = tiffStart + ifd0Offset;
  if (ifd0Start + 2 > view.byteLength) return null;

  const entries = view.getUint16(ifd0Start, littleEndian);
  let gpsIfdOffset = null;

  for (let i = 0; i < entries; i++) {
    const entryOffset = ifd0Start + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    if (tag === 0x8825) {
      gpsIfdOffset = view.getUint32(entryOffset + 8, littleEndian);
      break;
    }
  }

  if (gpsIfdOffset === null) return null;

  const gpsStart = tiffStart + gpsIfdOffset;
  if (gpsStart + 2 > view.byteLength) return null;

  const gpsEntries = view.getUint16(gpsStart, littleEndian);
  let latRef = 'N';
  let lngRef = 'E';
  let latDms = null;
  let lngDms = null;

  for (let i = 0; i < gpsEntries; i++) {
    const entryOffset = gpsStart + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const count = view.getUint32(entryOffset + 4, littleEndian);

    if (tag === 0x0001 && type === 2) {
      const val = count <= 4
        ? readAscii(view, entryOffset + 8, count)
        : readAscii(view, tiffStart + view.getUint32(entryOffset + 8, littleEndian), count);
      if (val) latRef = val.trim().toUpperCase().charAt(0);
    } else if (tag === 0x0003 && type === 2) {
      const val = count <= 4
        ? readAscii(view, entryOffset + 8, count)
        : readAscii(view, tiffStart + view.getUint32(entryOffset + 8, littleEndian), count);
      if (val) lngRef = val.trim().toUpperCase().charAt(0);
    } else if (tag === 0x0002 && (type === 5 || type === 10) && count >= 3) {
      const signed = type === 10;
      const dataOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
      latDms = [
        readRational(view, dataOffset, littleEndian, signed),
        readRational(view, dataOffset + 8, littleEndian, signed),
        readRational(view, dataOffset + 16, littleEndian, signed),
      ];
    } else if (tag === 0x0004 && (type === 5 || type === 10) && count >= 3) {
      const signed = type === 10;
      const dataOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
      lngDms = [
        readRational(view, dataOffset, littleEndian, signed),
        readRational(view, dataOffset + 8, littleEndian, signed),
        readRational(view, dataOffset + 16, littleEndian, signed),
      ];
    }
  }

  if (!latDms || !lngDms) return null;

  const lat = dmsToDecimal(latDms[0], latDms[1], latDms[2], latRef);
  const lng = dmsToDecimal(lngDms[0], lngDms[1], lngDms[2], lngRef);

  return isValidGps(lat, lng) ? { lat, lng, source: 'EXIF' } : null;
}

export function extractGpsFromArrayBuffer(buffer) {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12) return null;

    // 1. JPEG SOI (0xFFD8)
    if (view.getUint16(0, false) === 0xffd8) {
      let offset = 2;
      while (offset + 2 <= view.byteLength) {
        // Skip any extra 0xFF padding bytes per JPEG spec
        if (view.getUint8(offset) !== 0xff) break;
        while (offset < view.byteLength && view.getUint8(offset) === 0xff) {
          offset++;
        }
        if (offset >= view.byteLength) break;

        const marker = view.getUint8(offset);
        offset++;

        if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
        if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          continue;
        }

        if (offset + 2 > view.byteLength) break;
        const segLen = view.getUint16(offset, false);
        if (segLen < 2) break;

        // APP1 (0xE1) can be Exif\0\0 OR XMP ("http://ns.adobe.com/xap/1.0/\0")
        if (marker === 0xe1 && offset + 8 <= view.byteLength) {
          const exifSig = readAscii(view, offset + 2, 6);
          if (exifSig === 'Exif') {
            const tiffStart = offset + 8;
            const parsed = parseTiffForGps(view, tiffStart);
            if (parsed) return parsed;
          } else {
            const xmpHeader = readAscii(view, offset + 2, 29);
            if (xmpHeader.startsWith('http://ns.adobe.com/xap/1.0/')) {
              const xmlText = readTextSlice(view, offset + 2 + 29, segLen - 31);
              const parsedXmp = parseXmpForGps(xmlText);
              if (parsedXmp) return parsedXmp;
            }
          }
        }

        offset += segLen;
      }
      return null;
    }

    // 2. PNG signature (0x89504E47) -> eXIf or iTXt/tEXt XMP
    if (view.getUint32(0, false) === 0x89504e47) {
      let offset = 8;
      while (offset + 12 <= view.byteLength) {
        const chunkLen = view.getUint32(offset, false);
        const chunkType = readAscii(view, offset + 4, 4);
        if (chunkType === 'eXIf') {
          const parsed = parseTiffForGps(view, offset + 8);
          if (parsed) return parsed;
        } else if (chunkType === 'iTXt' || chunkType === 'tEXt') {
          const chunkText = readTextSlice(view, offset + 8, chunkLen);
          const parsedXmp = parseXmpForGps(chunkText);
          if (parsedXmp) return parsedXmp;
        }
        if (chunkType === 'IEND') break;
        offset += 12 + chunkLen;
      }
      return null;
    }

    // 3. WebP RIFF....WEBP -> EXIF or XMP chunk
    if (readAscii(view, 0, 4) === 'RIFF' && readAscii(view, 8, 4) === 'WEBP') {
      let offset = 12;
      while (offset + 8 <= view.byteLength) {
        const chunkId = readAscii(view, offset, 4);
        const chunkSize = view.getUint32(offset + 4, true);
        if (chunkId === 'EXIF') {
          const maybeExif = readAscii(view, offset + 8, 6);
          const tiffOffset = maybeExif === 'Exif' ? offset + 14 : offset + 8;
          const parsed = parseTiffForGps(view, tiffOffset);
          if (parsed) return parsed;
        } else if (chunkId === 'XMP ') {
          const xmlText = readTextSlice(view, offset + 8, chunkSize);
          const parsedXmp = parseXmpForGps(xmlText);
          if (parsedXmp) return parsedXmp;
        }
        offset += 8 + chunkSize + (chunkSize % 2);
      }
    }

    return null;
  } catch {
    return null;
  }
}

export async function extractGpsFromImage(file) {
  if (!file) return null;

  try {
    // 1. Primary: Battle-tested `exifr.gps()` (handles JPEG, HEIC, PNG, WebP, TIFF, multi-IFD)
    const gps = await exifr.gps(file).catch(() => null);
    if (gps && isValidGps(gps.latitude, gps.longitude)) {
      return { lat: gps.latitude, lng: gps.longitude, source: 'EXIF' };
    }

    // 2. Secondary: Full `exifr.parse()` including XMP metadata blocks
    const meta = await exifr.parse(file, {
      gps: true,
      xmp: true,
      exif: true,
      tiff: true,
      ifd0: true,
      reviveValues: true,
    }).catch(() => null);

    if (meta) {
      if (isValidGps(meta.latitude, meta.longitude)) {
        return { lat: meta.latitude, lng: meta.longitude, source: 'EXIF/XMP' };
      }
      if (meta.GPSLatitude != null && meta.GPSLongitude != null) {
        const lat = Array.isArray(meta.GPSLatitude)
          ? dmsToDecimal(meta.GPSLatitude[0], meta.GPSLatitude[1] || 0, meta.GPSLatitude[2] || 0, meta.GPSLatitudeRef || 'N')
          : parseXmpCoord(String(meta.GPSLatitude));
        const lng = Array.isArray(meta.GPSLongitude)
          ? dmsToDecimal(meta.GPSLongitude[0], meta.GPSLongitude[1] || 0, meta.GPSLongitude[2] || 0, meta.GPSLongitudeRef || 'E')
          : parseXmpCoord(String(meta.GPSLongitude));
        if (isValidGps(lat, lng)) {
          return { lat, lng, source: 'XMP' };
        }
      }
    }

    // 3. Fallback: Custom binary EXIF/XMP/WebP/PNG scanner over up to 4 MB
    if (typeof file.slice === 'function') {
      const slice = file.slice(0, Math.min(file.size || 4194304, 4194304));
      const buffer = await slice.arrayBuffer();
      return extractGpsFromArrayBuffer(buffer);
    }

    return null;
  } catch {
    return null;
  }
}
