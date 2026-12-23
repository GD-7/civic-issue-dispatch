const path = require('path');

const ST_MODEL_ID = 'Xenova/all-MiniLM-L6-v2';

let extractorPromise = null;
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

function preloadSentenceTransformer() {
  if (!extractorPromise) {
    extractorPromise = loadTransformers()
      .then(({ pipeline }) =>
        pipeline('feature-extraction', ST_MODEL_ID, { dtype: 'q8' })
      )
      .catch((err) => {
        console.warn('Sentence Transformer preload warning:', err.message);
        extractorPromise = null;
        return null;
      });
  }
  return extractorPromise;
}

/**
 * Computes a 384-dimensional L2-normalized Sentence Transformer embedding
 * using Xenova/all-MiniLM-L6-v2. Returns null quickly if model isn't ready
 * or offline so fallback heuristics take over cleanly without blocking.
 */
async function computeSentenceEmbedding(text = '', waitTimeoutMs = 4500) {
  const clean = String(text || '').trim();
  if (!clean) return null;

  try {
    const extractor = await Promise.race([
      preloadSentenceTransformer(),
      new Promise((res) => setTimeout(() => res(null), waitTimeoutMs)),
    ]);
    if (!extractor) return null;

    const output = await extractor(clean, { pooling: 'mean', normalize: true });
    if (!output || !output.data) return null;

    return Array.from(output.data, (v) => Number(Number(v).toFixed(5)));
  } catch (err) {
    console.warn('Sentence embedding fallback:', err.message);
    return null;
  }
}

module.exports = {
  preloadSentenceTransformer,
  computeSentenceEmbedding,
};
