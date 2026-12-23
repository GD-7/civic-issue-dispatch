// Hybrid Computer Vision Civic Defect Detector, Real-vs-Fake Validator & Duplicate Image Hasher
// 1. Primary: Backend CLIP ViT-B/32 Zero-Shot Vision Classifier (differentiates real civic hazards vs trees/scenery/clean road/indoor objects)
// 2. Fallback: MobileNet v2 CNN + Green/Sky Scenery Gate (when backend CLIP is offline)
// 3. 64-bit Perceptual dHash -> catches exact and resized/recompressed duplicate pictures
// 4. Spatial Grid + Sobel Edge + HSV Water/Garbage Analysis -> localizes bounding box & visible severity

import * as tf from '@tensorflow/tfjs';
import * as mobilenet from '@tensorflow-models/mobilenet';
import { analyzePhotoWithClip } from '../services/api.js';

const GRID_W = 16;
const GRID_H = 12;

let cachedModelPromise = null;

export function preloadVisionModel() {
  if (!cachedModelPromise && typeof window !== 'undefined') {
    cachedModelPromise = tf
      .ready()
      .then(() => mobilenet.load({ version: 2, alpha: 1.0 }))
      .catch(() => null);
  }
  return cachedModelPromise;
}

// Non-civic / fake indoor/unrelated ImageNet classes observed from MobileNet v2
const NON_CIVIC_KEYWORDS = [
  'laptop', 'notebook', 'computer keyboard', 'space bar', 'typewriter keyboard',
  'keypad', 'mouse', 'monitor', 'screen', 'desktop computer', 'desk', 'printer',
  'cellular telephone', 'cellphone', 'ipod', 'remote control', 'joystick',
  'television', 'microwave', 'refrigerator', 'washer', 'toaster', 'stove',
  'studio couch', 'couch', 'sofa', 'bed', 'quilt', 'pillow', 'dining table',
  'bookcase', 'wardrobe', 'bathtub', 'toilet', 'washbasin',
  'pizza', 'cheeseburger', 'hamburger', 'hotdog', 'ice cream', 'cake', 'plate', 'cup', 'mug',
  'tabby', 'persian cat', 'siamese', 'golden retriever', 'labrador', 'poodle', 'pug',
  'suit', 'jersey', 'sweatshirt', 'trench coat', 'bowtie', 'sunglasses', 'lipstick',
  'comic book', 'book jacket', 'menu', 'web site', 'crossword puzzle', 'envelope',
  'guitar', 'violin', 'piano', 'microphone', 'headphones',
  'park', 'park bench', 'lakeside', 'promontory', 'valley', 'seashore', 'cliff', 'stupa',
  'palace', 'monastery', 'patio', 'picket fence', 'fountain', 'greenhouse', 'boathouse', 'palm'
];

// Legitimate outdoor / civic keywords that reinforce a real street/civic hazard photo
const CIVIC_OUTDOOR_KEYWORDS = [
  'manhole', 'ashcan', 'trash', 'garbage', 'wastebin', 'dustbin', 'barrow',
  'street', 'traffic light', 'spotlight', 'lamp', 'pole', 'pavement', 'stone wall'
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, v: max };
}

// Compute 64-bit Perceptual Difference Hash (dHash) from 9x8 downsampled grayscale image
export function computeDHashFromRgba(rgba, width, height) {
  if (!rgba || width < 9 || height < 8) return '';
  const gw = 9;
  const gh = 8;
  const gray = new Float32Array(gw * gh);

  for (let y = 0; y < gh; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * (height / gh)));
    for (let x = 0; x < gw; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * (width / gw)));
      const idx = (sy * width + sx) * 4;
      gray[y * gw + x] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    }
  }

  let hex = '';
  let nibble = 0;
  let bitCount = 0;

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw - 1; x++) {
      const bit = gray[y * gw + x] > gray[y * gw + x + 1] ? 1 : 0;
      nibble = (nibble << 1) | bit;
      bitCount++;
      if (bitCount === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bitCount = 0;
      }
    }
  }
  return hex;
}

export function hammingDistanceHex(hexA = '', hexB = '') {
  if (!hexA || !hexB || hexA.length !== hexB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    const xor = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    dist += (xor & 1) + ((xor >> 1) & 1) + ((xor >> 2) & 1) + ((xor >> 3) & 1);
  }
  return dist;
}

export function findDuplicateIssueByHash(newHash, existingIssues = [], maxHamming = 6) {
  if (!newHash) return null;
  let best = null;
  for (const issue of existingIssues) {
    if (!issue.imageHash) continue;
    const dist = hammingDistanceHex(newHash, issue.imageHash);
    if (dist <= maxHamming && (!best || dist < best.distance)) {
      best = {
        issue,
        distance: dist,
        similarityPercent: Math.round(((64 - dist) / 64) * 100),
      };
    }
  }
  return best;
}

// Validate MobileNet top-5 predictions to differentiate real civic photos from fake/unrelated images
export function evaluatePredictionsForCivicValidity(predictions = [], pixelResult = null) {
  const isBlank = pixelResult && pixelResult.metrics.edgeDensity < 2 && pixelResult.metrics.lumaStd < 8;
  if (isBlank) {
    return {
      isValid: false,
      reason: 'Blank or featureless image detected. Please upload a clear outdoor photo of the civic issue.',
      detectedObject: 'Blank / Solid Image',
    };
  }

  let nonCivicScore = 0;
  let topNonCivicLabel = '';
  let topNonCivicProb = 0;
  let civicOutdoorBoost = 0;

  if (Array.isArray(predictions)) {
    for (const pred of predictions) {
      const label = (pred.className || '').toLowerCase();
      const prob = pred.probability || 0;

      const isNonCivic = NON_CIVIC_KEYWORDS.some((kw) => label.includes(kw));
      const isCivic = CIVIC_OUTDOOR_KEYWORDS.some((kw) => label.includes(kw));

      if (isNonCivic) {
        nonCivicScore += prob;
        if (prob > topNonCivicProb) {
          topNonCivicProb = prob;
          topNonCivicLabel = pred.className.split(',')[0];
        }
      }
      if (isCivic) {
        civicOutdoorBoost += prob;
      }
    }
  }

  // Reject if a clear indoor/fake/unrelated object is detected (e.g., laptop, keyboard, sofa, pizza, cat, park/trees)
  if ((topNonCivicProb >= 0.16 || nonCivicScore >= 0.24) && civicOutdoorBoost < nonCivicScore) {
    return {
      isValid: false,
      reason: `Wrong or fake picture detected: AI identified "${topNonCivicLabel}" (${Math.round(Math.max(topNonCivicProb, nonCivicScore) * 100)}% confidence), which is not a civic street/infrastructure issue.`,
      detectedObject: topNonCivicLabel,
    };
  }

  // Offline greenery/sky guard: if MobileNet did not see an explicit civic hazard and trees/sky dominate, reject as scenery
  if (pixelResult && civicOutdoorBoost < 0.08 && (pixelResult.metrics.sceneryRatio || 0) >= 38) {
    return {
      isValid: false,
      reason: 'Non-civic park, trees, or landscape photo detected without an active street defect. Please upload an actual issue photo.',
      detectedObject: 'Trees / Scenery',
    };
  }

  return {
    isValid: true,
    reason: '',
    detectedObject: (Array.isArray(predictions) && predictions[0]?.className?.split(',')[0]) || '',
  };
}

// Pure-array CV analyzer (works in both browser Canvas ImageData and Node unit tests)
export function analyzeRgbaPixels(rgba, width, height) {
  if (!rgba || width < 16 || height < 16) return null;

  const totalPixels = width * height;
  const luma = new Float32Array(totalPixels);
  const sat = new Float32Array(totalPixels);
  const hue = new Float32Array(totalPixels);

  let sumLuma = 0;
  let darkPixels = 0;
  let brightSpots = 0;
  let waterHuePixels = 0;
  let colorfulPixels = 0;
  let vegetationSkyPixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];

    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = y;
    sumLuma += y;

    const hsv = rgbToHsv(r, g, b);
    sat[i] = hsv.s;
    hue[i] = hsv.h;

    if (y < 68) darkPixels++;
    if (y > 225) brightSpots++;
    if ((hsv.h >= 175 && hsv.h <= 245 && hsv.s > 0.14) || (b > r + 14 && b > g + 4 && y > 75)) {
      waterHuePixels++;
    }
    if (hsv.s > 0.38 && y > 55 && y < 235) {
      colorfulPixels++;
    }
    // Track green foliage/plants & clear blue sky for scenery detection
    const isGreenLeaf = hsv.h >= 62 && hsv.h <= 165 && hsv.s > 0.18 && y > 40;
    const isClearSky = hsv.h >= 195 && hsv.h <= 235 && hsv.s > 0.22 && y > 130;
    if (isGreenLeaf || isClearSky) {
      vegetationSkyPixels++;
    }
  }

  const meanLuma = sumLuma / totalPixels;
  let varianceSum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const diff = luma[i] - meanLuma;
    varianceSum += diff * diff;
  }
  const lumaStd = Math.sqrt(varianceSum / totalPixels);

  // Sobel Edge Magnitude
  const edge = new Float32Array(totalPixels);
  let sumEdge = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx =
        -luma[i - width - 1] + luma[i - width + 1] +
        -2 * luma[i - 1] + 2 * luma[i + 1] +
        -luma[i + width - 1] + luma[i + width + 1];
      const gy =
        -luma[i - width - 1] - 2 * luma[i - width] - luma[i - width + 1] +
        luma[i + width - 1] + 2 * luma[i + width] + luma[i + width + 1];
      const mag = Math.min(255, Math.sqrt(gx * gx + gy * gy) / 4);
      edge[i] = mag;
      sumEdge += mag;
    }
  }
  const meanEdge = sumEdge / totalPixels;

  const cellW = width / GRID_W;
  const cellH = height / GRID_H;
  const cellAnomaly = new Float32Array(GRID_W * GRID_H);
  const cellEdge = new Float32Array(GRID_W * GRID_H);
  const cellDark = new Float32Array(GRID_W * GRID_H);

  let maxAnomaly = 0;
  let peakCellX = Math.floor(GRID_W / 2);
  let peakCellY = Math.floor(GRID_H / 2);

  for (let gy = 0; gy < GRID_H; gy++) {
    for (let gx = 0; gx < GRID_W; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.min(width, Math.floor((gx + 1) * cellW));
      const y0 = Math.floor(gy * cellH);
      const y1 = Math.min(height, Math.floor((gy + 1) * cellH));

      let cCount = 0;
      let cLuma = 0;
      let cEdge = 0;
      let cColor = 0;
      let cDarkHole = 0;

      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = py * width + px;
          cCount++;
          cLuma += luma[idx];
          cEdge += edge[idx];
          if (luma[idx] < meanLuma * 0.72) cDarkHole++;
          if (sat[idx] > 0.36 && luma[idx] > 55) cColor++;
        }
      }

      if (cCount === 0) continue;
      const avgCellLuma = cLuma / cCount;
      const avgCellEdge = cEdge / cCount;
      const darkRatio = cDarkHole / cCount;
      const colorRatio = cColor / cCount;

      const groundWeight = gy >= 3 ? 1.15 : 0.75;
      const contrastDrop = Math.max(0, (meanLuma - avgCellLuma) / Math.max(meanLuma, 30));
      const edgeSpike = avgCellEdge / Math.max(meanEdge, 8);

      const anomalyScore =
        (contrastDrop * 1.45 + darkRatio * 1.2 + Math.min(2.2, edgeSpike) * 0.9 + colorRatio * 0.8) *
        groundWeight;

      const cIdx = gy * GRID_W + gx;
      cellAnomaly[cIdx] = anomalyScore;
      cellEdge[cIdx] = avgCellEdge;
      cellDark[cIdx] = darkRatio;

      if (anomalyScore > maxAnomaly) {
        maxAnomaly = anomalyScore;
        peakCellX = gx;
        peakCellY = gy;
      }
    }
  }

  const threshold = Math.max(0.95, maxAnomaly * 0.56);
  let minGX = peakCellX;
  let maxGX = peakCellX;
  let minGY = peakCellY;
  let maxGY = peakCellY;
  let activeCells = 0;
  let activeEdgeSum = 0;
  let activeDarkSum = 0;

  for (let gy = 0; gy < GRID_H; gy++) {
    for (let gx = 0; gx < GRID_W; gx++) {
      const cIdx = gy * GRID_W + gx;
      const dist = Math.hypot(gx - peakCellX, gy - peakCellY);
      if (cellAnomaly[cIdx] >= threshold && dist <= 5.5) {
        activeCells++;
        activeEdgeSum += cellEdge[cIdx];
        activeDarkSum += cellDark[cIdx];
        if (gx < minGX) minGX = gx;
        if (gx > maxGX) maxGX = gx;
        if (gy < minGY) minGY = gy;
        if (gy > maxGY) maxGY = gy;
      }
    }
  }

  const bx = clamp((minGX - 0.35) / GRID_W, 0.04, 0.80);
  const by = clamp((minGY - 0.25) / GRID_H, 0.13, 0.80);
  const bw = clamp((maxGX - minGX + 1.7) / GRID_W, 0.18, 0.92 - bx);
  const bh = clamp((maxGY - minGY + 1.5) / GRID_H, 0.16, 0.92 - by);

  const darkSceneRatio = darkPixels / totalPixels;
  const brightSpotRatio = brightSpots / totalPixels;
  const waterRatioGlobal = waterHuePixels / totalPixels;
  const colorGlobal = colorfulPixels / totalPixels;
  const avgActiveEdge = activeCells > 0 ? activeEdgeSum / activeCells : meanEdge;
  const avgActiveDark = activeCells > 0 ? activeDarkSum / activeCells : 0.2;

  const scores = {
    Pothole:
      avgActiveDark * 2.4 +
      Math.min(2.0, avgActiveEdge / 18) * 1.4 +
      (peakCellY >= 4 ? 0.65 : 0.15) -
      colorGlobal * 1.5,
    'Water Leak':
      waterRatioGlobal * 4.2 +
      (brightSpotRatio > 0.03 && meanEdge < 16 ? 0.8 : 0) +
      (avgActiveEdge < 18 ? 0.45 : 0),
    Drainage:
      waterRatioGlobal * 2.6 +
      avgActiveDark * 1.4 +
      (meanLuma < 115 && waterRatioGlobal > 0.08 ? 0.9 : 0),
    Garbage:
      colorGlobal * 5.0 +
      Math.min(1.6, meanEdge / 16) * 0.85,
    Streetlight:
      (darkSceneRatio > 0.42 ? 2.1 : 0) +
      (brightSpotRatio > 0.008 && darkSceneRatio > 0.3 ? 1.5 : 0) +
      (peakCellY <= 5 ? 0.8 : 0),
  };

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [bestCategory, bestRaw] = ranked[0];
  const secondRaw = ranked[1][1];
  const margin = Math.max(0, bestRaw - secondRaw);
  const confidence = Math.round(clamp(68 + margin * 18 + Math.min(10, avgActiveEdge / 4), 64, 96));

  const areaPercent = Math.round(clamp((activeCells / (GRID_W * GRID_H)) * 100, 6, 68));
  const rawSeverity =
    28 +
    areaPercent * 0.85 +
    Math.min(22, avgActiveEdge * 0.7) +
    avgActiveDark * 24 +
    (waterRatioGlobal > 0.14 ? 10 : 0);

  const severityScore = Math.round(clamp(rawSeverity, 22, 97));
  const severity = severityScore >= 68 ? 'HIGH' : severityScore >= 44 ? 'MEDIUM' : 'LOW';

  const imageHash = computeDHashFromRgba(rgba, width, height);

  return {
    category: bestCategory,
    confidence,
    severity,
    severityScore,
    areaPercent,
    imageHash,
    bbox: {
      x: Number(bx.toFixed(3)),
      y: Number(by.toFixed(3)),
      w: Number(bw.toFixed(3)),
      h: Number(bh.toFixed(3)),
    },
    metrics: {
      edgeDensity: Math.round(avgActiveEdge),
      cavityContrast: Math.round(avgActiveDark * 100),
      waterPresence: Math.round(waterRatioGlobal * 100),
      lumaStd: Math.round(lumaStd),
      sceneryRatio: Math.round((vegetationSkyPixels / totalPixels) * 100),
    },
  };
}

export async function analyzeCivicPhoto(file, existingIssues = []) {
  if (!file || typeof document === 'undefined') return null;

  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = async () => {
      try {
        // 1. Pixel defect, bbox, severity & perceptual dHash
        const w = 160;
        const h = 120;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const pixelResult = analyzeRgbaPixels(imageData.data, w, h);

        if (!pixelResult) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }

        // 2. Check for duplicate photo against existing loaded reports (instant local dHash)
        const duplicateMatch = findDuplicateIssueByHash(pixelResult.imageHash, existingIssues, 6);
        if (duplicateMatch) {
          URL.revokeObjectURL(url);
          resolve({
            ...pixelResult,
            isValidCivicPhoto: false,
            isDuplicateImage: true,
            duplicateInfo: {
              id: duplicateMatch.issue._id || duplicateMatch.issue.id,
              address: duplicateMatch.issue.address || 'existing location',
              category: duplicateMatch.issue.category,
              similarityPercent: duplicateMatch.similarityPercent,
            },
            validationError: `Duplicate photo detected (${duplicateMatch.similarityPercent}% visual match with ticket #${(duplicateMatch.issue._id || duplicateMatch.issue.id).toString().slice(-5)} at ${duplicateMatch.issue.address || 'previous report'}). Please upload a fresh photo.`,
            visionLabels: [],
          });
          return;
        }

        // 3. Create lightweight resized JPEG blob (max 384px) for rapid backend CLIP classification
        const clipBlob = await new Promise((resBlob) => {
          const maxDim = 384;
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || w, img.naturalHeight || h));
          const cw = Math.max(120, Math.round((img.naturalWidth || w) * scale));
          const ch = Math.max(120, Math.round((img.naturalHeight || h) * scale));
          const clipCanvas = document.createElement('canvas');
          clipCanvas.width = cw;
          clipCanvas.height = ch;
          clipCanvas.getContext('2d').drawImage(img, 0, 0, cw, ch);
          clipCanvas.toBlob((blob) => resBlob(blob), 'image/jpeg', 0.85);
        });

        // 4. Primary Real-vs-Fake Check & Issue Classification via Backend CLIP ViT-B/32
        if (clipBlob) {
          try {
            const clipRes = await analyzePhotoWithClip(clipBlob, pixelResult.imageHash);
            if (clipRes) {
              if (clipRes.isDuplicateImage) {
                URL.revokeObjectURL(url);
                resolve({
                  ...pixelResult,
                  isValidCivicPhoto: false,
                  isDuplicateImage: true,
                  duplicateInfo: clipRes.duplicateInfo,
                  validationError: clipRes.validationError,
                  detectedObject: clipRes.detectedObject || 'Duplicate Photo',
                  visionLabels: clipRes.visionLabels || [],
                  engine: 'CLIP-ViT-B32',
                });
                return;
              }

              if (!clipRes.isValidCivicPhoto) {
                URL.revokeObjectURL(url);
                resolve({
                  ...pixelResult,
                  isValidCivicPhoto: false,
                  isDuplicateImage: false,
                  detectedObject: clipRes.detectedObject || 'Non-Civic Scene',
                  validationError: clipRes.validationError,
                  visionLabels: clipRes.visionLabels || [],
                  engine: 'CLIP-ViT-B32',
                });
                return;
              }

              // Verified genuine civic hazard! Combine CLIP category & confidence with localized severity & bounding box
              URL.revokeObjectURL(url);
              resolve({
                ...pixelResult,
                category: clipRes.category || pixelResult.category,
                confidence: Math.max(clipRes.confidence || 0, 50),
                isValidCivicPhoto: true,
                isDuplicateImage: false,
                detectedObject: clipRes.detectedObject || clipRes.category,
                validationError: '',
                visionLabels: clipRes.visionLabels || [],
                engine: 'CLIP-ViT-B32',
              });
              return;
            }
          } catch (clipErr) {
            console.warn('CLIP backend check unavailable, falling back to local CNN check:', clipErr.message);
          }
        }

        // 5. Fallback Real vs Fake Check using MobileNet v2 + Scenery Gate (only if backend CLIP is offline)
        let predictions = [];
        try {
          const modelPromise = preloadVisionModel();
          const model = await Promise.race([
            modelPromise,
            new Promise((res) => setTimeout(() => res(null), 5000)),
          ]);
          if (model) {
            predictions = await model.classify(img, 5);
          }
        } catch {
          predictions = [];
        }

        const validity = evaluatePredictionsForCivicValidity(predictions, pixelResult);
        const visionLabels = predictions.slice(0, 3).map((p) => p.className.split(',')[0]);

        URL.revokeObjectURL(url);
        resolve({
          ...pixelResult,
          isValidCivicPhoto: validity.isValid,
          isDuplicateImage: false,
          detectedObject: validity.detectedObject,
          validationError: validity.reason,
          visionLabels,
          engine: 'MobileNet-Fallback',
        });
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };

    img.src = url;
  });
}

// Compress large phone camera images (>350KB) to max 1280px JPEG (~150-220KB) for fast Cloudinary upload
export async function compressImageForUpload(file, maxEdge = 1280, quality = 0.82) {
  if (!file || typeof document === 'undefined' || file.size <= 350 * 1024) {
    return file;
  }

  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      try {
        const w = img.naturalWidth || maxEdge;
        const h = img.naturalHeight || maxEdge;
        const scale = Math.min(1, maxEdge / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        canvas.getContext('2d').drawImage(img, 0, 0, cw, ch);

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(url);
            if (!blob || blob.size >= file.size) {
              resolve(file);
            } else {
              resolve(blob);
            }
          },
          'image/jpeg',
          quality
        );
      } catch {
        URL.revokeObjectURL(url);
        resolve(file);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };

    img.src = url;
  });
}
