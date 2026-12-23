const mongoose = require('mongoose');

const issueSchema = new mongoose.Schema({
  category: {
    type: String,
    required: true,
    enum: ['Pothole', 'Water Leak', 'Streetlight', 'Garbage', 'Drainage', 'Other']
  },
  description: {
    type: String,
    required: true
  },
  urgency: {
    type: String,
    required: true,
    enum: ['LOW', 'MEDIUM', 'HIGH']
  },
  status: {
    type: String,
    enum: ['Open', 'In Progress', 'Resolved'],
    default: 'Open'
  },
  // GeoJSON for Map plotting and spatial queries
  location: {
    type: {
      type: String,
      enum: ['Point'],
      required: true
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      required: true
    }
  },
  address: {
    type: String, // Human-readable street address (e.g., "NH-27, Jalukbari, Guwahati")
    default: ''
  },
  photoUrl: {
    type: String, // Will hold the Cloudinary/S3 URL
    default: null
  },
  // --- Computer Vision Defect & Severity Detection Fields ---
  visionCategory: {
    type: String,
    default: ''
  },
  visionConfidence: {
    type: Number,
    default: 0
  },
  visionSeverity: {
    type: String,
    default: ''
  },
  visionSeverityScore: {
    type: Number,
    default: 0
  },
  visionAreaPercent: {
    type: Number,
    default: 0
  },
  visionBBox: {
    x: Number,
    y: Number,
    w: Number,
    h: Number
  },
  imageHash: {
    type: String,
    default: ''
  },
  visionLabels: {
    type: [String],
    default: []
  },
  // --- Semantic Analysis & Duplicate Merging Fields ---
  semanticCategory: {
    type: String,
    default: ''
  },
  semanticConfidence: {
    type: Number,
    default: 0
  },
  priorityScore: {
    type: Number,
    default: 50
  },
  semanticTags: {
    type: [String],
    default: []
  },
  embedding: {
    type: [Number],
    default: []
  },
  // 384-dim Sentence Transformer (all-MiniLM-L6-v2) embedding for true meaning similarity
  sentenceEmbedding: {
    type: [Number],
    default: []
  },
  reportCount: {
    type: Number,
    default: 1
  },
  // Collective Public Impact estimation derived from supporting citizen reports & visual/semantic severity
  publicImpactScore: {
    type: Number,
    default: 40
  },
  publicImpactLevel: {
    type: String,
    enum: ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'],
    default: 'MODERATE'
  },
  duplicatesPrevented: {
    type: Number,
    default: 0
  },
  mergedReports: [
    {
      reportedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      },
      reporterName: {
        type: String,
        default: 'Citizen'
      },
      description: String,
      photoUrl: String,
      imageHash: {
        type: String,
        default: ''
      },
      gpsDistanceMeters: Number,
      similarityScore: Number,
      semanticSimilarity: Number,
      photoSimilarity: Number,
      matchSignals: {
        type: [String],
        default: []
      },
      createdAt: {
        type: Date,
        default: Date.now
      }
    }
  ],
  reportedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  }
}, { timestamps: true });

// Indexes for geospatial duplicate matching, fast timeline sorting & image hash lookups
issueSchema.index({ location: '2dsphere' });
issueSchema.index({ createdAt: -1 });
issueSchema.index({ status: 1, createdAt: -1 });
issueSchema.index({ imageHash: 1 }, { sparse: true });

module.exports = mongoose.model('Issue', issueSchema);
