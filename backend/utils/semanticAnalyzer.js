// Pure-JS NLP Semantic Analysis & Vector Similarity Engine for Civic Issue Dispatch
// Combines Domain Semantic Concept Embeddings + Character Trigram Hashing + Priority Scoring

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'by', 'for', 'with', 'about', 'against', 'between',
  'into', 'through', 'during', 'before', 'after', 'above', 'below', 'to',
  'from', 'up', 'down', 'of', 'off', 'over', 'under', 'near', 'next',
  'and', 'but', 'or', 'if', 'because', 'as', 'until', 'while', 'this',
  'that', 'these', 'those', 'it', 'its', 'my', 'our', 'your', 'their',
  'there', 'here', 'very', 'just', 'some', 'please', 'help', 'area',
  'place', 'spot', 'side', 'right', 'left', 'front', 'back', 'causing'
]);

// 14 Semantic Concept Axes capturing meaning beyond exact words
const CONCEPT_AXES = [
  {
    name: 'road_surface',
    label: 'Road Surface Defect',
    isDomainCore: true,
    terms: [
      'pothole', 'crater', 'asphalt', 'tarmac', 'bitumen', 'pavement', 'road', 'roadway',
      'highway', 'lane', 'bump', 'uneven', 'crack', 'hole', 'cavity',
      'pit', 'ditch', 'tar', 'cobble', 'rut', 'sink', 'sunken', 'damaged'
    ]
  },
  {
    name: 'vehicle_risk',
    label: 'Traffic & Vehicle Risk',
    isDomainCore: true,
    terms: [
      'bike', 'twowheeler', 'scooter', 'motorcycle', 'car', 'tire', 'tyre',
      'skid', 'slip', 'crash', 'accident', 'wheel', 'traffic', 'jam',
      'commute', 'vehicle', 'bus', 'auto', 'rickshaw', 'cycle', 'pedestrian'
    ]
  },
  {
    name: 'water_pipe',
    label: 'Water Pipeline & Supply',
    isDomainCore: true,
    terms: [
      'water', 'pipe', 'pipeline', 'burst', 'leak', 'leakage',
      'dripping', 'gushing', 'tap', 'supply', 'drinking', 'valve', 'hydrant',
      'hose', 'fountain', 'wastage', 'rupture', 'spraying'
    ]
  },
  {
    name: 'drainage_sewer',
    label: 'Drainage & Sewer',
    isDomainCore: true,
    terms: [
      'drain', 'drainage', 'sewer', 'sewage', 'gutter', 'culvert', 'manhole',
      'clog', 'clogged', 'blocked', 'choked', 'overflow', 'overflowing',
      'stormwater', 'nala', 'sludge', 'silt', 'grate'
    ]
  },
  {
    name: 'flood_stagnation',
    label: 'Flooding & Waterlogging',
    isDomainCore: true,
    terms: [
      'flood', 'flooded', 'flooding', 'waterlog', 'waterlogged', 'stagnant',
      'pool', 'puddle', 'accumulat', 'kneedeep', 'submerged', 'rainwater',
      'mud', 'muddy', 'swamp', 'swamped', 'inundated'
    ]
  },
  {
    name: 'lighting_darkness',
    label: 'Street Lighting & Visibility',
    isDomainCore: true,
    terms: [
      'streetlight', 'light', 'lamp', 'lamppost', 'bulb', 'led', 'dark',
      'darkness', 'blackout', 'flicker', 'flickering', 'dim', 'unlit',
      'night', 'visibility', 'glow', 'fixture', 'illuminat'
    ]
  },
  {
    name: 'electrical_hazard',
    label: 'Electrical & Shock Hazard',
    isDomainCore: true,
    terms: [
      'wire', 'cable', 'electric', 'electrical', 'electricity', 'power', 'pole',
      'transformer', 'spark', 'sparking', 'shock', 'electrocution', 'short',
      'circuit', 'live', 'exposed', 'voltage', 'hanging', 'dangling', 'fuse'
    ]
  },
  {
    name: 'garbage_waste',
    label: 'Solid Waste & Litter',
    isDomainCore: true,
    terms: [
      'garbage', 'trash', 'waste', 'rubbish', 'litter', 'dump', 'dumping',
      'bin', 'dustbin', 'plastic', 'debris', 'pile', 'heap', 'scrap',
      'uncollected', 'refuse', 'compost', 'filth'
    ]
  },
  {
    name: 'hygiene_health',
    label: 'Sanitation & Health Risk',
    isDomainCore: true,
    terms: [
      'smell', 'stink', 'stinking', 'foul', 'odor', 'odour', 'rotten',
      'mosquito', 'flies', 'rats', 'disease', 'hygiene', 'sanitation',
      'unhealthy', 'toxic', 'contamination', 'breeding', 'stench'
    ]
  },
  {
    name: 'structural_collapse',
    label: 'Structural Collapse',
    isDomainCore: true,
    terms: [
      'collapse', 'collapsed', 'fallen', 'tilted', 'leaning', 'wall', 'bridge',
      'footpath', 'sidewalk', 'slab', 'railing', 'barrier', 'sinkhole', 'cave',
      'tree', 'branch', 'uprooted'
    ]
  },
  {
    name: 'sensitive_zone',
    label: 'Sensitive Zone Proximity',
    terms: [
      'school', 'college', 'university', 'hospital', 'clinic', 'ambulance',
      'temple', 'market', 'station', 'busstop', 'crossing', 'intersection',
      'junction', 'flyover', 'children', 'kids', 'elderly', 'patient', 'gate'
    ]
  },
  {
    name: 'critical_danger',
    label: 'Critical Safety Threat',
    terms: [
      'urgent', 'emergency', 'danger', 'dangerous', 'critical', 'severe',
      'fatal', 'life', 'threat', 'injured', 'injury', 'bleeding', 'fire',
      'burn', 'immediately', 'stuck', 'trapped', 'huge', 'deep', 'large', 'massive', 'major'
    ]
  },
  {
    name: 'moderate_impact',
    label: 'Moderate Civic Disruption',
    terms: [
      'annoying', 'inconvenient', 'slow', 'medium', 'delay', 'problem',
      'issue', 'damaged', 'bad', 'poor', 'messy', 'trouble', 'hard'
    ]
  },
  {
    name: 'low_impact',
    label: 'Minor / Low Impact',
    terms: [
      'minor', 'small', 'tiny', 'slight', 'cosmetic', 'little',
      'peeling', 'faded', 'dusty', 'occasional'
    ]
  }
];

const PHRASE_RULES = [
  { phrase: 'street light', axis: 'lighting_darkness', weight: 2.2 },
  { phrase: 'live wire', axis: 'electrical_hazard', weight: 2.6 },
  { phrase: 'short circuit', axis: 'electrical_hazard', weight: 2.5 },
  { phrase: 'water leak', axis: 'water_pipe', weight: 2.4 },
  { phrase: 'water main', axis: 'water_pipe', weight: 2.4 },
  { phrase: 'broken pipe', axis: 'water_pipe', weight: 2.4 },
  { phrase: 'pipe burst', axis: 'water_pipe', weight: 2.5 },
  { phrase: 'manhole cover', axis: 'drainage_sewer', weight: 2.4 },
  { phrase: 'storm drain', axis: 'drainage_sewer', weight: 2.3 },
  { phrase: 'water logging', axis: 'flood_stagnation', weight: 2.4 },
  { phrase: 'knee deep', axis: 'flood_stagnation', weight: 2.3 },
  { phrase: 'road damage', axis: 'road_surface', weight: 2.3 },
  { phrase: 'broken asphalt', axis: 'road_surface', weight: 2.4 },
  { phrase: 'school gate', axis: 'sensitive_zone', weight: 2.0 },
  { phrase: 'garbage dump', axis: 'garbage_waste', weight: 2.4 },
  { phrase: 'traffic jam', axis: 'vehicle_risk', weight: 1.8 }
];

// Category classification weights mapped over CONCEPT_AXES
const CATEGORY_AXIS_MAP = {
  Pothole: { road_surface: 1.5, vehicle_risk: 0.7, structural_collapse: 0.4 },
  'Water Leak': { water_pipe: 1.6, flood_stagnation: 0.5 },
  Streetlight: { lighting_darkness: 1.5, electrical_hazard: 1.2 },
  Garbage: { garbage_waste: 1.6, hygiene_health: 0.8 },
  Drainage: { drainage_sewer: 1.5, flood_stagnation: 1.1, hygiene_health: 0.4 },
  Other: { structural_collapse: 0.9, electrical_hazard: 0.6, vehicle_risk: 0.4 }
};

const CONCEPT_DIM = CONCEPT_AXES.length; // 14
const TRIGRAM_DIM = 34; // Hashed sub-word trigram dimensions
const TOTAL_DIM = CONCEPT_DIM + TRIGRAM_DIM; // 48-dimensional vector

// Lightweight suffix stemmer to unify morphological variants (flooding/flooded -> flood)
function stemWord(word) {
  let w = word;
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ied')) w = w.slice(0, -3) + 'y';
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

// Build lookup map from stemmed/exact terms -> concept index
const TERM_TO_AXIS = new Map();
CONCEPT_AXES.forEach((axis, idx) => {
  axis.terms.forEach((term) => {
    const clean = term.toLowerCase();
    const stemmed = stemWord(clean);
    if (!TERM_TO_AXIS.has(clean)) TERM_TO_AXIS.set(clean, []);
    TERM_TO_AXIS.get(clean).push(idx);
    if (!TERM_TO_AXIS.has(stemmed)) TERM_TO_AXIS.set(stemmed, []);
    if (!TERM_TO_AXIS.get(stemmed).includes(idx)) {
      TERM_TO_AXIS.get(stemmed).push(idx);
    }
  });
});

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function preprocessText(text = '') {
  const normalized = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = normalized ? normalized.split(' ') : [];
  const tokens = rawTokens
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    .map((t) => ({ raw: t, stem: stemWord(t) }));

  return { normalized, tokens };
}

function computeSemanticEmbedding(text = '', categoryHint = '') {
  const { normalized, tokens } = preprocessText(text);
  const vector = new Array(TOTAL_DIM).fill(0);
  const axisScores = {};
  CONCEPT_AXES.forEach((a) => {
    axisScores[a.name] = 0;
  });

  // 1. Project domain tokens onto Semantic Concept Axes (domain core axes weighted 3.0 vs modifiers 1.1)
  for (const tok of tokens) {
    const matchedAxes = TERM_TO_AXIS.get(tok.raw) || TERM_TO_AXIS.get(tok.stem);
    if (matchedAxes) {
      for (const idx of matchedAxes) {
        const axis = CONCEPT_AXES[idx];
        const w = axis.isDomainCore ? 3.0 : 1.1;
        vector[idx] += w;
        axisScores[axis.name] += w;
      }
    }

    // 2. Character trigrams capture lexical/compound word similarity (e.g. waterlog vs waterlogged)
    const padded = `_${tok.stem}_`;
    for (let i = 0; i <= padded.length - 3; i++) {
      const tri = padded.slice(i, i + 3);
      const bucket = CONCEPT_DIM + (hashString(tri) % TRIGRAM_DIM);
      vector[bucket] += 0.25;
    }
  }

  // 3. Apply multi-word phrase boosts
  for (const rule of PHRASE_RULES) {
    if (normalized.includes(rule.phrase)) {
      const idx = CONCEPT_AXES.findIndex((a) => a.name === rule.axis);
      if (idx !== -1) {
        const axis = CONCEPT_AXES[idx];
        const w = axis.isDomainCore ? rule.weight : rule.weight * 0.5;
        vector[idx] += w;
        axisScores[rule.axis] += w;
      }
    }
  }

  // 4. Optional soft category prior if provided (helps tie-break short descriptions)
  if (categoryHint && CATEGORY_AXIS_MAP[categoryHint]) {
    for (const [axisName, weight] of Object.entries(CATEGORY_AXIS_MAP[categoryHint])) {
      const idx = CONCEPT_AXES.findIndex((a) => a.name === axisName);
      if (idx !== -1) {
        vector[idx] += weight * 0.45;
      }
    }
  }

  // 5. L2 Normalize into unit vector for true Cosine Similarity
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
  const embedding = norm > 0 ? vector.map((v) => Number((v / norm).toFixed(5))) : vector;

  return { embedding, axisScores, tokens, normalized };
}

function cosineSimilarity(vecA = [], vecB = []) {
  if (!vecA.length || !vecB.length || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

// Compute semantic category prediction, urgency prediction, priority score (0-100), and insight tags
function analyzeIssueSemantics(description = '', selectedCategory = '', selectedUrgency = '') {
  const { embedding, axisScores, tokens, normalized } = computeSemanticEmbedding(description);

  // Predict category from semantic concept activation
  let bestCategory = 'Other';
  let bestScore = 0;
  let totalCategoryScore = 0;

  for (const [cat, weights] of Object.entries(CATEGORY_AXIS_MAP)) {
    let score = 0;
    for (const [axisName, w] of Object.entries(weights)) {
      score += (axisScores[axisName] || 0) * w;
    }
    totalCategoryScore += score;
    if (score > bestScore) {
      bestScore = score;
      bestCategory = cat;
    }
  }

  const semanticCategory = bestScore > 0 ? bestCategory : (selectedCategory || 'Other');
  const semanticConfidence = totalCategoryScore > 0
    ? Math.min(98, Math.max(55, Math.round((bestScore / Math.max(totalCategoryScore, 1)) * 100 + 28)))
    : 50;

  // Compute Priority Score (0-100) using semantic severity, sensitive zone & impact
  let priorityScore = 34;
  priorityScore += Math.min(30, (axisScores.critical_danger || 0) * 11);
  priorityScore += Math.min(36, (axisScores.electrical_hazard || 0) * 4.5);
  priorityScore += Math.min(20, (axisScores.sensitive_zone || 0) * 8);
  priorityScore += Math.min(16, (axisScores.vehicle_risk || 0) * 3.5);
  priorityScore += Math.min(18, (axisScores.flood_stagnation || 0) * 3.5);
  priorityScore += Math.min(16, (axisScores.structural_collapse || 0) * 4.5);
  priorityScore += Math.min(12, (axisScores.hygiene_health || 0) * 2.5);
  priorityScore += Math.min(10, (axisScores.road_surface || 0) * 2.0);
  priorityScore -= Math.min(15, (axisScores.low_impact || 0) * 5);

  if (selectedUrgency === 'HIGH') priorityScore = Math.max(priorityScore, 68);
  else if (selectedUrgency === 'MEDIUM') priorityScore = Math.max(priorityScore, 45);

  priorityScore = Math.max(15, Math.min(99, Math.round(priorityScore)));

  let semanticUrgency = 'LOW';
  if (priorityScore >= 68) semanticUrgency = 'HIGH';
  else if (priorityScore >= 42) semanticUrgency = 'MEDIUM';

  // Extract readable semantic insight tags for UI display
  const semanticTags = [];
  for (const axis of CONCEPT_AXES) {
    if (
      (axisScores[axis.name] || 0) >= 2 &&
      axis.name !== 'moderate_impact' &&
      axis.name !== 'low_impact'
    ) {
      semanticTags.push(axis.label);
    }
  }
  if (semanticTags.length === 0 && tokens.length > 0) {
    semanticTags.push('General Civic Report');
  }

  return {
    semanticCategory,
    semanticConfidence,
    semanticUrgency,
    priorityScore,
    semanticTags: semanticTags.slice(0, 4),
    embedding,
    normalized
  };
}

module.exports = {
  analyzeIssueSemantics,
  computeSemanticEmbedding,
  cosineSimilarity,
  preprocessText
};
