const express = require('express');
const router = express.Router();
const upload = require('../middleware/uploadMiddleware');
const cloudinary = require('../config/cloudinary');
const auth = require('../middleware/authMiddleware');

// @route   POST /api/upload
// @desc    Upload an image to Cloudinary
// @access  Protected (Requires JWT)
router.post('/', auth, upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'No image file provided' });
  }

  const uploadStream = cloudinary.uploader.upload_stream(
    {
      folder: 'civic_issue_dispatch',
      resource_type: 'image',
    },
    (error, result) => {
      if (error) {
        console.error('Cloudinary upload error:', error);
        return res.status(500).json({ 
          message: 'Failed to upload image to Cloudinary', 
          error: error.message 
        });
      }

      res.status(200).json({
        message: 'Image uploaded successfully',
        url: result.secure_url,
        public_id: result.public_id,
      });
    }
  );

  uploadStream.end(req.file.buffer);
});

module.exports = router;
