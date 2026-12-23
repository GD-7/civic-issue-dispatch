const path = require('path');

const CLIP_MODEL_ID = 'Xenova/clip-vit-base-patch32';

const CLIP_PROMPTS = [
  // Positive Civic Hazard Classes (must match Fixpoint category enum)
  {
    prompt: 'a closeup photo of a pothole, deep hole, or cracked broken asphalt road surface',
    isCivic: true,
    category: 'Pothole',
  },
  {
    prompt: 'a photo of leaking water pipe, burst main, or water flooding across a street',
    isCivic: true,
    category: 'Water Leak',
  },
  {
    prompt: 'a photo of overflowing garbage dump, trash bags, or pile of litter on a roadside',
    isCivic: true,
    category: 'Garbage',
  },
  {
    prompt: 'a photo of a clogged drain, overflowing storm gutter, muddy sewage, or open manhole',
    isCivic: true,
    category: 'Drainage',
  },
  {
    prompt: 'a photo of a broken, tilted, or unlit street light lamp post along a road',
    isCivic: true,
    category: 'Streetlight',
  },

  // Negative / Fake / Unrelated Rejection Classes
  {
    prompt: 'scenic trees, green park garden, plants, flowerbeds, river, or sky landscape without road damage',
    isCivic: false,
    shortLabel: 'Trees / Park Scenery',
  },
  {
    prompt: 'a clean paved road, smooth sidewalk, or normal street with no potholes or garbage',
    isCivic: false,
    shortLabel: 'Clean Street (No Hazard Detected)',
  },
  {
    prompt: 'a building exterior, temple, house, wall, bridge, or monument without street damage',
    isCivic: false,
    shortLabel: 'Building / Landscape (Not a Civic Defect)',
  },
  {
    prompt: 'indoor laptop, computer keyboard, smartphone, desk, room, or household object',
    isCivic: false,
    shortLabel: 'Indoor Device / Object',
  },
  {
    prompt: 'portrait selfie of a person, crowd, animal, food dish, or digital screenshot',
    isCivic: false,
    shortLabel: 'Person / Unrelated Photo',
  },
];

let pipelinePromise = null;
let transformersModulePromise = null;

async function loadTransformers() {
  if (!transformersModulePromise) {
    transformersModulePromise = import('@huggingface/transformers').then((mod) => {
      mod.env.cacheDir = path.resolve(__dirname, '..', '.cache');
      return mod;
    });
  }
  return transformersModulePromise;
}

function preloadClipVisionModel() {
  if (!pipelinePromise) {
    pipelinePromise = loadTransformers()
      .then(({ pipeline }) =>
        pipeline('zero-shot-image-classification', CLIP_MODEL_ID, { dtype: 'q8' })
      )
      .catch((err) => {
        console.warn('CLIP Vision preload warning:', err.message);
        pipelinePromise = null;
        return null;
      });
  }
  return pipelinePromise;
}

/**
 * Classify an image Buffer (or file path) using CLIP zero-shot classification.
 * Returns whether the photo depicts a genuine civic hazard or an unrelated/clean/fake scene.
 */
async function classifyCivicImageBuffer(input, mimetype = 'image/jpeg') {
  const classifier = await preloadClipVisionModel();
  if (!classifier) {
    throw new Error('CLIP vision model could not be initialized on the server.');
  }

  const { RawImage } = await loadTransformers();
  let imageInput = input;
  if (Buffer.isBuffer(input)) {
    const blob = new Blob([input], { type: mimetype || 'image/jpeg' });
    imageInput = await RawImage.fromBlob(blob);
  }

  const candidateLabels = CLIP_PROMPTS.map((item) => item.prompt);
  const rawResults = await classifier(imageInput, candidateLabels);

  const byPrompt = new Map(CLIP_PROMPTS.map((item) => [item.prompt, item]));
  const scored = rawResults
    .map((entry) => {
      const meta = byPrompt.get(entry.label) || { isCivic: false, shortLabel: entry.label };
      return {
        ...meta,
        prompt: entry.label,
        score: entry.score,
      };
    })
    .sort((a, b) => b.score - a.score);

  const top = scored[0];
  const bestCivic = scored.find((s) => s.isCivic);
  const bestNegative = scored.find((s) => !s.isCivic);

  const civicScore = bestCivic ? bestCivic.score : 0;
  const negativeScore = bestNegative ? bestNegative.score : 0;

  // Civic photo is accepted ONLY when a civic hazard prompt clearly wins over all non-civic prompts
  const isValidCivicPhoto =
    Boolean(top && top.isCivic) &&
    civicScore >= 0.34 &&
    civicScore >= negativeScore + 0.06;

  const detectedObject = isValidCivicPhoto
    ? bestCivic.category
    : bestNegative?.shortLabel || 'Non-Civic Scene';

  const confidence = Math.round((isValidCivicPhoto ? civicScore : negativeScore) * 100);

  let validationError = '';
  if (!isValidCivicPhoto) {
    validationError = `Wrong or non-civic photo detected: AI identified "${detectedObject}" (${confidence}% match) instead of an active civic hazard (Pothole, Water Leak, Garbage, Drainage, or Streetlight). Please upload an actual issue photo.`;
  }

  const topLabels = scored.slice(0, 3).map((s) => {
    const tag = s.isCivic ? s.category : s.shortLabel;
    return `${tag} (${Math.round(s.score * 100)}%)`;
  });

  return {
    isValidCivicPhoto,
    category: isValidCivicPhoto ? bestCivic.category : null,
    confidence: isValidCivicPhoto ? Math.round(civicScore * 100) : 0,
    rejectionConfidence: !isValidCivicPhoto ? Math.round(negativeScore * 100) : 0,
    detectedObject,
    validationError,
    visionLabels: topLabels,
    breakdown: scored.map((s) => ({
      label: s.isCivic ? s.category : s.shortLabel,
      isCivic: s.isCivic,
      percent: Math.round(s.score * 1000) / 10,
    })),
  };
}

module.exports = {
  preloadClipVisionModel,
  classifyCivicImageBuffer,
};
