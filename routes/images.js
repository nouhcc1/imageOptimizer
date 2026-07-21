const express = require('express');
const router = express.Router();
const imageController = require('../controllers/imageController');

// All requests to this router are handled by the controller
router.get('/*imgUrl', imageController.handleImageRequest);

module.exports = router;