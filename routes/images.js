const express = require('express');
const router = express.Router();

// Destructuring pulls the functions out directly.
// If the path is wrong, Node will warn you immediately.
const { handleImageRequest, checkJobStatus } = require('../controllers/imageController');

// 1. Submit a job via POST
router.post('/process', handleImageRequest);

// 1b. Submit a job via GET
router.get('/process', handleImageRequest);

// 2. Check job status
router.get('/status/:jobId', checkJobStatus);

module.exports = router;