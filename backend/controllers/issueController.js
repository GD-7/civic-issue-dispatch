const mongoose = require('mongoose');
const Issue = require('../models/Issue');
const User = require('../models/User');
const {
  analyzeIssueSemantics,
  computeSemanticEmbedding,
  cosineSimilarity
} = require('../utils/semanticAnalyzer');
const { classifyCivicImageBuffer } = require('../utils/clipVisionAnalyzer');
const { computeSentenceEmbedding } = require('../utils/sentenceTransformer');

// Fast in-memory issues cache (invalidated immediately on create / update / delete)
let cachedIssues = null;
let cacheUpdatedAt = 0;
const CACHE_TTL_MS = 25000;

function invalidateIssuesCache() {
  cachedIssues = null;
  cacheUpdatedAt = 0;
}

// Wait briefly if MongoDB is still finishing initial Atlas handshake on startup
async function ensureDbConnected(maxWaitMs = 8000) {
  if (mongoose.connection.readyState === 1) return true;
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    await new Promise((res) => setTimeout(res, 250));
    if (mongoose.connection.readyState === 1) return true;
  }
  return mongoose.connection.readyState === 1;
}

// Haversine distance in meters (safe fallback if geospatial index query is unavailable)
function getDistanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 64-bit hex Hamming distance for perceptual duplicate image detection (dHash)
function hammingDistanceHex(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== hexB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    let x = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    while (x) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

// Find nearby open/in-progress issues within maxMeters
async function findNearbyActiveIssues(lng, lat, maxMeters = 75) {
  try {
    return await Issue.find({
      status: { $ne: 'Resolved' },
      location: {
        $near: {
          $geometry: { type: 'Point', coordinates: [lng, lat] },
          $maxDistance: maxMeters
        }
      }
    }).populate('reportedBy', 'name role');
  } catch (geoErr) {
    // Safe fallback using Haversine formula over active issues
    const activeIssues = await Issue.find({ status: { $ne: 'Resolved' } }).populate('reportedBy', 'name role');
    return activeIssues.filter((doc) => {
      const coords = doc.location?.coordinates;
      if (!coords || coords.length < 2) return false;
      return getDistanceMeters(lat, lng, coords[1], coords[0]) <= maxMeters;
    });
  }
}

// Collective Public Impact estimation (0-100) fusing hazard severity + citizen support volume + photo evidence
function computePublicImpact({
  reportCount = 1,
  uniqueReporters = 1,
  priorityScore = 50,
  visionSeverityScore = 0,
  photoCount = 0,
  urgency = 'MEDIUM'
}) {
  const baseHazard = Math.max(priorityScore || 45, visionSeverityScore || 0);
  const supportBoost = Math.min(36, Math.max(0, reportCount - 1) * 14 + Math.max(0, uniqueReporters - 1) * 6);
  const photoBoost = Math.min(12, Math.max(0, photoCount) * 4);
  const urgencyBonus = urgency === 'HIGH' ? 8 : urgency === 'MEDIUM' ? 3 : 0;

  const publicImpactScore = Math.min(
    100,
    Math.max(18, Math.round(baseHazard * 0.48 + supportBoost + photoBoost + urgencyBonus))
  );
  const publicImpactLevel =
    publicImpactScore >= 78
      ? 'CRITICAL'
      : publicImpactScore >= 58
        ? 'HIGH'
        : publicImpactScore >= 38
          ? 'MODERATE'
          : 'LOW';

  return { publicImpactScore, publicImpactLevel };
}

// Compute best 64-bit dHash match across a candidate master issue and its merged supporting photos
function computePhotoSimilarityAgainstIssue(newHash, candidate) {
  if (!newHash || typeof newHash !== 'string' || newHash.length !== 16) return null;
  let minDist = 64;
  let compared = false;

  const hashes = [];
  if (candidate.imageHash && candidate.imageHash.length === 16) hashes.push(candidate.imageHash);
  if (Array.isArray(candidate.mergedReports)) {
    for (const m of candidate.mergedReports) {
      if (m.imageHash && m.imageHash.length === 16) hashes.push(m.imageHash);
    }
  }

  for (const h of hashes) {
    compared = true;
    const d = hammingDistanceHex(newHash, h);
    if (d < minDist) minDist = d;
  }

  if (!compared) return null;
  return {
    distance: minDist,
    photoSimilarity: Math.round(((64 - minDist) / 64) * 100),
  };
}

// Multimodal Duplicate Matcher combining GPS Proximity + Sentence Transformer Text Meaning + Photograph Similarity
function findBestMultimodalDuplicate(candidates, { lat, lng, newAnalysis, sentenceVec, newCategory, imageHash }) {
  let best = null;

  for (const candidate of candidates) {
    const coords = candidate.location?.coordinates;
    const distMeters =
      Array.isArray(coords) && coords.length === 2
        ? Math.round(getDistanceMeters(lat, lng, coords[1], coords[0]))
        : 75;

    const gpsSimilarity = Math.max(0, Math.round((1 - distMeters / 80) * 100));

    // 1. Domain Concept Similarity + Sentence Transformer (all-MiniLM-L6-v2) Cosine Similarity
    const candidateConceptVec =
      Array.isArray(candidate.embedding) && candidate.embedding.length === newAnalysis.embedding.length
        ? candidate.embedding
        : computeSemanticEmbedding(candidate.description, candidate.category).embedding;
    const conceptSim = cosineSimilarity(newAnalysis.embedding, candidateConceptVec);

    let stSim = null;
    if (
      Array.isArray(sentenceVec) &&
      sentenceVec.length > 0 &&
      Array.isArray(candidate.sentenceEmbedding) &&
      candidate.sentenceEmbedding.length === sentenceVec.length
    ) {
      stSim = Math.max(0, cosineSimilarity(sentenceVec, candidate.sentenceEmbedding));
    }

    const blendedTextSim = stSim !== null ? stSim * 0.72 + conceptSim * 0.28 : conceptSim;
    const semanticSimilarity = Math.min(99, Math.round(blendedTextSim * 100));

    // 2. Perceptual Hash (dHash) Photograph Similarity
    const photoCheck = computePhotoSimilarityAgainstIssue(imageHash, candidate);
    const photoSimilarity = photoCheck ? photoCheck.photoSimilarity : null;

    // 3. Weighted Multimodal Duplicate Fusion
    const combinedSimilarity = Math.round(
      photoSimilarity !== null
        ? gpsSimilarity * 0.25 + semanticSimilarity * 0.45 + photoSimilarity * 0.30
        : gpsSimilarity * 0.30 + semanticSimilarity * 0.70
    );

    const sameCategory = candidate.category === newCategory;
    const strongTextMatch = sameCategory ? semanticSimilarity >= 48 : semanticSimilarity >= 68;
    const strongPhotoGpsMatch = distMeters <= 55 && photoSimilarity !== null && photoSimilarity >= 78;
    const strongCombined = sameCategory && combinedSimilarity >= 54;

    if (strongTextMatch || strongPhotoGpsMatch || strongCombined) {
      if (!best || combinedSimilarity > best.combinedSimilarity) {
        const matchSignals = [
          `GPS ${distMeters}m`,
          `Meaning ${semanticSimilarity}%${stSim !== null ? ' (MiniLM)' : ''}`,
        ];
        if (photoSimilarity !== null) {
          matchSignals.push(`Photo ${photoSimilarity}%`);
        }

        best = {
          issue: candidate,
          gpsDistanceMeters: distMeters,
          gpsSimilarity,
          semanticSimilarity,
          photoSimilarity,
          combinedSimilarity,
          usedSentenceTransformer: stSim !== null,
          matchSignals,
        };
      }
    }
  }

  return best;
}

// @route   POST /api/issues/analyze
// @desc    Live Multimodal Duplicate Check (GPS + Sentence Transformer + Photo Hash)
exports.analyzeDescription = async (req, res) => {
  try {
    const { description = '', category = '', urgency = '', lat, lng, imageHash = '' } = req.body;
    const analysis = analyzeIssueSemantics(description, category, urgency);

    let nearbyDuplicate = null;
    const hasCoords = typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng);
    const hasTextOrPhoto = description.trim().length >= 6 || (typeof imageHash === 'string' && imageHash.length === 16);

    if (mongoose.connection.readyState === 1 && hasCoords && hasTextOrPhoto) {
      const [nearby, sentenceVec] = await Promise.all([
        findNearbyActiveIssues(lng, lat, 75),
        description.trim().length >= 6 ? computeSentenceEmbedding(`${category} ${description}`, 2500) : Promise.resolve(null),
      ]);

      const match = findBestMultimodalDuplicate(nearby, {
        lat,
        lng,
        newAnalysis: analysis,
        sentenceVec,
        newCategory: category || analysis.semanticCategory,
        imageHash,
      });

      if (match) {
        nearbyDuplicate = {
          id: match.issue._id,
          category: match.issue.category,
          description: match.issue.description,
          address: match.issue.address,
          reportCount: match.issue.reportCount || 1,
          publicImpactScore: match.issue.publicImpactScore ?? match.issue.priorityScore ?? 50,
          publicImpactLevel: match.issue.publicImpactLevel || 'MODERATE',
          gpsDistanceMeters: match.gpsDistanceMeters,
          semanticSimilarity: match.semanticSimilarity,
          photoSimilarity: match.photoSimilarity,
          similarityPercent: match.combinedSimilarity,
          matchSignals: match.matchSignals,
          usedSentenceTransformer: match.usedSentenceTransformer,
        };
      }
    }

    res.json({
      semanticCategory: analysis.semanticCategory,
      semanticConfidence: analysis.semanticConfidence,
      semanticUrgency: analysis.semanticUrgency,
      priorityScore: analysis.priorityScore,
      semanticTags: analysis.semanticTags,
      nearbyDuplicate
    });
  } catch (err) {
    console.error('Semantic analyze error:', err.message);
    res.status(500).json({ message: 'Failed to analyze description' });
  }
};

// @route   POST /api/issues
// @desc    Create Master Issue OR merge supporting report (GPS + Sentence Transformer + Photo Similarity)
exports.createIssue = async (req, res) => {
  try {
    const {
      category,
      description,
      urgency,
      lat,
      lng,
      photoUrl,
      address,
      visionCategory,
      visionConfidence,
      visionSeverity,
      visionSeverityScore,
      visionAreaPercent,
      visionBBox,
      imageHash,
      visionLabels
    } = req.body;

    // 0. Perceptual Image Hash (dHash) spam guard — reject exact duplicate photos reused far (>75m) from original ticket
    if (imageHash && typeof imageHash === 'string' && imageHash.length === 16) {
      const hashedIssues = await Issue.find({ imageHash: { $exists: true, $ne: '' } })
        .select('_id category address imageHash location reportedBy mergedReports');
      for (const existingDoc of hashedIssues) {
        const dist = hammingDistanceHex(imageHash, existingDoc.imageHash);
        if (dist <= 5) {
          const coords = existingDoc.location?.coordinates;
          const metersAway =
            Array.isArray(coords) && coords.length === 2
              ? getDistanceMeters(lat, lng, coords[1], coords[0])
              : 9999;

          if (metersAway > 75) {
            const similarityPercent = Math.round(((64 - dist) / 64) * 100);
            return res.status(409).json({
              duplicateImage: true,
              message: `Duplicate photo rejected (${similarityPercent}% visual match with ticket #${existingDoc._id.toString().slice(-5)} at ${existingDoc.address || 'another location'}). Please upload a photo from this site.`
            });
          }
        }
      }
    }

    const analysis = analyzeIssueSemantics(description, category, urgency);
    const [sentenceVec, nearby, userDoc] = await Promise.all([
      computeSentenceEmbedding(`${category}: ${description}`, 4000),
      findNearbyActiveIssues(lng, lat, 75),
      User.findById(req.user.id).select('name').lean(),
    ]);
    const reporterName = userDoc?.name || 'Citizen';

    // Multimodal Priority Fusion: blend Semantic NLP priority + Computer Vision visual severity
    const hasVisionScore = typeof visionSeverityScore === 'number' && visionSeverityScore > 0;
    const fusedPriority = hasVisionScore
      ? Math.min(99, Math.round(analysis.priorityScore * 0.55 + visionSeverityScore * 0.45))
      : analysis.priorityScore;

    // 1. Check nearby active issues (within 75m) using GPS + Sentence Transformer + Photo Hash
    const match = findBestMultimodalDuplicate(nearby, {
      lat,
      lng,
      newAnalysis: analysis,
      sentenceVec,
      newCategory: category,
      imageHash,
    });

    if (match) {
      const existing = match.issue;
      const similarityPercent = match.combinedSimilarity;

      existing.reportCount = (existing.reportCount || 1) + 1;
      existing.duplicatesPrevented = (existing.duplicatesPrevented || 0) + 1;
      existing.mergedReports = existing.mergedReports || [];
      existing.mergedReports.push({
        reportedBy: req.user.id,
        reporterName,
        description,
        photoUrl: photoUrl || null,
        imageHash: imageHash || '',
        gpsDistanceMeters: match.gpsDistanceMeters,
        similarityScore: similarityPercent,
        semanticSimilarity: match.semanticSimilarity,
        photoSimilarity: match.photoSimilarity,
        matchSignals: match.matchSignals,
        createdAt: new Date()
      });

      // Boost priority & escalate urgency on repeated supporting citizen reports
      const basePriority = Math.max(existing.priorityScore || 50, fusedPriority);
      existing.priorityScore = Math.min(99, basePriority + 8);
      if (existing.reportCount >= 3 || existing.priorityScore >= 72) {
        existing.urgency = 'HIGH';
      } else if (existing.urgency === 'LOW' && existing.reportCount >= 2) {
        existing.urgency = 'MEDIUM';
      }

      if (!existing.photoUrl && photoUrl) {
        existing.photoUrl = photoUrl;
      }
      if (!existing.visionCategory && visionCategory) {
        existing.visionCategory = visionCategory;
        existing.visionConfidence = visionConfidence || 0;
        existing.visionSeverity = visionSeverity || '';
        existing.visionSeverityScore = visionSeverityScore || 0;
        existing.visionAreaPercent = visionAreaPercent || 0;
        existing.visionBBox = visionBBox || undefined;
      }
      if (!existing.imageHash && imageHash) {
        existing.imageHash = imageHash;
      }
      if ((!existing.visionLabels || existing.visionLabels.length === 0) && Array.isArray(visionLabels)) {
        existing.visionLabels = visionLabels;
      }
      if (!existing.embedding || existing.embedding.length === 0) {
        existing.embedding = computeSemanticEmbedding(existing.description, existing.category).embedding;
      }
      if ((!existing.sentenceEmbedding || existing.sentenceEmbedding.length === 0) && sentenceVec) {
        existing.sentenceEmbedding = sentenceVec;
      }

      // Recalculate collective Public Impact Score across supporting citizens & photos
      const reporterIds = new Set([
        existing.reportedBy?._id?.toString() || existing.reportedBy?.toString(),
        ...existing.mergedReports.map((m) => m.reportedBy?.toString()).filter(Boolean)
      ]);
      const photoCount =
        (existing.photoUrl ? 1 : 0) +
        existing.mergedReports.filter((m) => Boolean(m.photoUrl)).length;

      const impact = computePublicImpact({
        reportCount: existing.reportCount,
        uniqueReporters: reporterIds.size,
        priorityScore: existing.priorityScore,
        visionSeverityScore: existing.visionSeverityScore || visionSeverityScore || 0,
        photoCount,
        urgency: existing.urgency,
      });
      existing.publicImpactScore = impact.publicImpactScore;
      existing.publicImpactLevel = impact.publicImpactLevel;

      const updatedIssue = await existing.save();
      invalidateIssuesCache();
      const populated = await Issue.findById(updatedIssue._id)
        .select('-embedding -sentenceEmbedding')
        .populate('reportedBy', 'name role');

      return res.status(200).json({
        merged: true,
        similarityPercent,
        matchSignals: match.matchSignals,
        publicImpactScore: existing.publicImpactScore,
        publicImpactLevel: existing.publicImpactLevel,
        message: `Merged into Master Issue #${existing._id.toString().slice(-5)} (${similarityPercent}% multimodal match: ${match.matchSignals.join(' • ')}). Supporting reports: ${existing.reportCount}, Public Impact: ${existing.publicImpactScore}/100 (${existing.publicImpactLevel}).`,
        issue: populated
      });
    }

    // 2. No duplicate found -> create fresh Master Issue with Sentence Transformer + CV + Public Impact
    const initialImpact = computePublicImpact({
      reportCount: 1,
      uniqueReporters: 1,
      priorityScore: fusedPriority,
      visionSeverityScore: visionSeverityScore || 0,
      photoCount: photoUrl ? 1 : 0,
      urgency,
    });

    const newIssue = new Issue({
      category,
      description,
      urgency,
      location: {
        type: 'Point',
        coordinates: [lng, lat] // MongoDB GeoJSON requires [Longitude, Latitude]
      },
      address: address || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      photoUrl,
      visionCategory: visionCategory || '',
      visionConfidence: visionConfidence || 0,
      visionSeverity: visionSeverity || '',
      visionSeverityScore: visionSeverityScore || 0,
      visionAreaPercent: visionAreaPercent || 0,
      visionBBox: visionBBox || undefined,
      imageHash: imageHash || '',
      visionLabels: Array.isArray(visionLabels) ? visionLabels : [],
      semanticCategory: analysis.semanticCategory,
      semanticConfidence: analysis.semanticConfidence,
      priorityScore: fusedPriority,
      semanticTags: analysis.semanticTags,
      embedding: analysis.embedding,
      sentenceEmbedding: Array.isArray(sentenceVec) ? sentenceVec : [],
      reportCount: 1,
      duplicatesPrevented: 0,
      publicImpactScore: initialImpact.publicImpactScore,
      publicImpactLevel: initialImpact.publicImpactLevel,
      reportedBy: req.user.id
    });

    const savedIssue = await newIssue.save();
    invalidateIssuesCache();
    const populated = await Issue.findById(savedIssue._id)
      .select('-embedding -sentenceEmbedding')
      .populate('reportedBy', 'name role');

    res.status(201).json({
      merged: false,
      message: 'New master civic issue logged and dispatched.',
      issue: populated
    });
  } catch (err) {
    console.error('Create issue error:', err.message);
    res.status(500).json({ message: 'Server error saving issue' });
  }
};

// @route   GET /api/issues
// @desc    Get all issues for map and dashboard (uses lean query + short hot cache)
exports.getAllIssues = async (req, res) => {
  if (cachedIssues && Date.now() - cacheUpdatedAt < CACHE_TTL_MS) {
    return res.json(cachedIssues);
  }

  const ready = await ensureDbConnected(8000);
  if (!ready) {
    if (cachedIssues) return res.json(cachedIssues);
    return res.status(503).json({
      message: 'Database is still connecting to MongoDB Atlas. Retrying shortly...'
    });
  }

  try {
    const issues = await Issue.find()
      .select('-embedding -sentenceEmbedding')
      .populate('reportedBy', 'name role')
      .sort({ createdAt: -1 })
      .lean();
    cachedIssues = issues;
    cacheUpdatedAt = Date.now();
    res.json(issues);
  } catch (err) {
    console.error(err.message);
    if (cachedIssues) return res.json(cachedIssues);
    res.status(500).json({ message: 'Server error fetching issues' });
  }
};

// @route   GET /api/issues/search?q=...
// @desc    Sentence Transformer + Semantic concept search across all complaints
exports.semanticSearchIssues = async (req, res) => {
  try {
    const query = (req.query.q || '').trim();
    if (!query) {
      const all = await Issue.find()
        .select('-embedding -sentenceEmbedding')
        .populate('reportedBy', 'name role')
        .sort({ createdAt: -1 })
        .lean();
      return res.json(all);
    }

    const { embedding: queryVec, normalized: queryNorm, tokens: queryTokens } = computeSemanticEmbedding(query);
    const [queryStVec, allIssues] = await Promise.all([
      computeSentenceEmbedding(query, 2500),
      Issue.find().populate('reportedBy', 'name role').lean(),
    ]);

    const scored = allIssues
      .map((doc) => {
        const docVec =
          Array.isArray(doc.embedding) && doc.embedding.length === queryVec.length
            ? doc.embedding
            : computeSemanticEmbedding(doc.description, doc.category).embedding;

        let sim = cosineSimilarity(queryVec, docVec);
        if (
          Array.isArray(queryStVec) &&
          queryStVec.length > 0 &&
          Array.isArray(doc.sentenceEmbedding) &&
          doc.sentenceEmbedding.length === queryStVec.length
        ) {
          const stSim = Math.max(0, cosineSimilarity(queryStVec, doc.sentenceEmbedding));
          sim = stSim * 0.72 + sim * 0.28;
        }

        const textBlob = `${doc.category} ${doc.description} ${doc.address || ''} ${(doc.semanticTags || []).join(' ')}`.toLowerCase();

        // Combine vector similarity with direct token match boost
        if (textBlob.includes(queryNorm)) {
          sim = Math.max(sim, 0.85);
        } else {
          const hits = queryTokens.filter((t) => textBlob.includes(t.raw) || textBlob.includes(t.stem)).length;
          if (hits > 0 && queryTokens.length > 0) {
            sim = Math.max(sim, 0.35 + (hits / queryTokens.length) * 0.45);
          }
        }

        const obj = { ...doc };
        delete obj.embedding;
        delete obj.sentenceEmbedding;
        obj.semanticMatchPercent = Math.round(sim * 100);
        return { obj, sim };
      })
      .filter((item) => item.sim >= 0.28)
      .sort((a, b) => b.sim - a.sim)
      .map((item) => item.obj);

    res.json(scored);
  } catch (err) {
    console.error('Semantic search error:', err.message);
    res.status(500).json({ message: 'Server error during semantic search' });
  }
};

// @route   POST /api/issues/analyze-photo
// @desc    Verify evidence photo via CLIP zero-shot classifier + dHash duplicate check
exports.analyzePhoto = async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ message: 'No evidence photo provided for analysis.' });
    }

    const imageHash = typeof req.body?.imageHash === 'string' ? req.body.imageHash.trim() : '';
    if (imageHash.length === 16) {
      const hashedIssues = await Issue.find({ imageHash: { $exists: true, $ne: '' } })
        .select('_id category address imageHash');
      for (const existingDoc of hashedIssues) {
        const dist = hammingDistanceHex(imageHash, existingDoc.imageHash);
        if (dist <= 6) {
          const similarityPercent = Math.round(((64 - dist) / 64) * 100);
          return res.status(200).json({
            isValidCivicPhoto: false,
            isDuplicateImage: true,
            duplicateInfo: {
              id: existingDoc._id,
              address: existingDoc.address || 'previous location',
              category: existingDoc.category,
              similarityPercent,
            },
            detectedObject: 'Duplicate Photo',
            validationError: `Duplicate photo detected (${similarityPercent}% visual match with ticket #${existingDoc._id.toString().slice(-5)} at ${existingDoc.address || 'previous report'}). Please upload a fresh photo.`,
            visionLabels: [],
          });
        }
      }
    }

    const clipResult = await classifyCivicImageBuffer(req.file.buffer, req.file.mimetype);
    return res.status(200).json({
      ...clipResult,
      isDuplicateImage: false,
    });
  } catch (err) {
    console.error('CLIP photo analysis error:', err.message);
    return res.status(500).json({ message: 'Failed to analyze photo on server.' });
  }
};

// @route   PUT /api/issues/:id/status
// @desc    Update issue status (e.g. from Open to Resolved) — Municipal Official (admin) only
exports.updateIssueStatus = async (req, res) => {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({
        message: 'Access denied: Only a signed-in Municipal Official can dispatch crews or mark complaints Done.'
      });
    }

    const { status } = req.body;
    if (!['Open', 'In Progress', 'Resolved'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status value.' });
    }

    let issue = await Issue.findById(req.params.id);
    if (!issue) {
      return res.status(404).json({ message: 'Issue not found' });
    }

    issue.status = status;
    await issue.save();
    invalidateIssuesCache();

    res.json(issue);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: 'Server error updating status' });
  }
};

// @route   DELETE /api/issues/:id
// @desc    Delete an issue report (Owner or Official/Admin)
exports.deleteIssue = async (req, res) => {
  try {
    const issue = await Issue.findById(req.params.id);
    if (!issue) {
      return res.status(404).json({ message: 'Issue not found' });
    }

    const isOwner = issue.reportedBy && issue.reportedBy.toString() === req.user.id;
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        message: 'Only the original reporter or a Municipal Official/Admin can delete this complaint.'
      });
    }

    await Issue.findByIdAndDelete(req.params.id);
    invalidateIssuesCache();
    res.json({ message: 'Complaint deleted successfully', id: req.params.id });
  } catch (err) {
    console.error('Delete issue error:', err.message);
    res.status(500).json({ message: 'Server error deleting issue' });
  }
};
