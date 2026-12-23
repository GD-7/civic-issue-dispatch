const express = require('express');
const router = express.Router();
const auth = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadMiddleware');
const {
  analyzeDescription,
  analyzePhoto,
  createIssue,
  getAllIssues,
  semanticSearchIssues,
  updateIssueStatus,
  deleteIssue
} = require('../controllers/issueController');

// Semantic analysis, CLIP Vision & search routes (defined before :id routes)
router.post('/analyze', analyzeDescription);                       // Live NLP semantic analysis preview
router.post('/analyze-photo', upload.single('image'), analyzePhoto); // CLIP zero-shot CV + duplicate check
router.get('/search', semanticSearchIssues);                       // Meaning-based semantic search

// Core CRUD routes
router.post('/', auth, createIssue);               // Protected: Report or merge semantic duplicate
router.get('/', getAllIssues);                     // Public: View all map pins & dashboard tickets
router.put('/:id/status', auth, updateIssueStatus); // Protected: Update status
router.delete('/:id', auth, deleteIssue);          // Protected: Delete complaint (Owner or Admin)

module.exports = router;
