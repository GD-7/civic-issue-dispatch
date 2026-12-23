const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dns = require('dns');
const dotenv = require('dotenv');
const path = require('path');
const { preloadClipVisionModel } = require('./utils/clipVisionAnalyzer');
const { preloadSentenceTransformer } = require('./utils/sentenceTransformer');

// Prefer IPv4 DNS resolution immediately on Windows so Atlas SRV lookups stay fast
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

// Load environment variables reliably from backend directory
dotenv.config({ path: path.resolve(__dirname, '.env') });

const app = express();

// Middleware
app.use(cors());
app.use(express.json()); // Allows us to accept JSON data in the body

// Load AI models sequentially AFTER MongoDB connects so ONNX initialization
// does not block Node's event loop during the initial Atlas TLS handshake.
let aiWarmupStarted = false;
function scheduleAiWarmup(delayMs = 500) {
  if (aiWarmupStarted) return;
  aiWarmupStarted = true;
  setTimeout(async () => {
    try {
      const st = await preloadSentenceTransformer();
      if (st) console.log(' Sentence Transformer (all-MiniLM-L6-v2) ready');
    } catch (e) {
      console.warn(' Sentence Transformer warmup skipped:', e.message);
    }
    // Small yield keeps HTTP and MongoDB heartbeats responsive between heavy model loads
    await new Promise((resolve) => setTimeout(resolve, 400));
    try {
      const clip = await preloadClipVisionModel();
      if (clip) console.log(' CLIP Computer Vision model ready');
    } catch (e) {
      console.warn(' CLIP model warmup skipped:', e.message);
    }
  }, delayMs);
}

// Database Connection with fast Atlas pooling, IPv4 preference, overlap guard & retry backoff
let isConnectingMongo = false;
let mongoRetryCount = 0;

async function connectMongoWithRetry() {
  if (isConnectingMongo) return;
  if (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2) return;
  isConnectingMongo = true;
  try {
    await mongoose.connect(process.env.MONGO_URI, {
      family: 4, // Force IPv4 sockets for reliable MongoDB Atlas connects on Windows
      maxPoolSize: 10,
      minPoolSize: 2,
      connectTimeoutMS: 20000,
      serverSelectionTimeoutMS: 20000,
      socketTimeoutMS: 30000,
      heartbeatFrequencyMS: 10000,
    });
    mongoRetryCount = 0;
    console.log(' MongoDB Connected Successfully');
    scheduleAiWarmup(400);
  } catch (err) {
    mongoRetryCount += 1;
    const delayMs = Math.min(10000, 2000 * mongoRetryCount);
    if (mongoRetryCount <= 2) {
      console.warn(
        ` MongoDB Connecting... (attempt ${mongoRetryCount}, retrying in ${delayMs / 1000}s): ${err.message}`
      );
    } else {
      console.warn(
        ` MongoDB Connection Warning (attempt ${mongoRetryCount}, retrying in ${delayMs / 1000}s): ${err.message}`
      );
      console.warn(
        ' Tip: If this keeps repeating, check your internet/hotspot or confirm your current IP is allowed in MongoDB Atlas Network Access.'
      );
    }
    setTimeout(connectMongoWithRetry, delayMs);
  } finally {
    isConnectingMongo = false;
  }
}

connectMongoWithRetry();

// Basic Test Route
app.get('/', (req, res) => {
  res.send('Fixpoint Backend API is running perfectly!');
});

// API Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/issues', require('./routes/issueRoutes'));
app.use('/api/upload', require('./routes/uploadRoutes'));

// Start Server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(` Server running on port ${PORT}`);
  // Fallback warmup only if MongoDB is still unreachable after 18s (e.g. offline demo)
  setTimeout(() => scheduleAiWarmup(0), 18000);
});
