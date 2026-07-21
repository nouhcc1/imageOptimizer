
const imageService = require('../services/imageService');

const handleImageRequest = async (req, res) => {
  try {
    const imgUrl = req.params.imgUrl.join('/');

    if (!imgUrl) return res.status(400).send('No image URL provided.');

    // Build our options object from the query parameters
    const options = {
      width: req.query.width ? parseInt(req.query.width, 10) : undefined,
      height: req.query.height ? parseInt(req.query.height, 10) : undefined,
      format: req.query.format || 'avif',
      filter: ['grayscale', 'blur'].includes(req.query.filter) ? req.query.filter : undefined,
      source: req.query.source === 'local' ? 'local' : 's3',
      job: req.query.job === 'remove-bg' ? 'remove-bg' : undefined,
      caption: req.query.caption === 'true' // Trigger AI captioning
    };

    // Pass everything to the service layer
    const result = await imageService.processAndCacheImage(imgUrl, options);

    // If a caption was generated, attach it as a custom header
    if (result.caption) {
      res.setHeader('X-Image-Caption', result.caption);
      console.log(`Caption generated: ${result.caption}`); 
    }

    if (result.isCached) {
      // If it's local, it might not be a URL we can redirect to, so we handle both
      if (options.source === 'local') {
        return res.sendFile(result.path); // Express method to serve local file
      }
      return res.redirect(302, result.url);
    } 
    
    // CACHE MISS: Send the fresh buffer
    res.type(result.contentType);
    return res.send(result.buffer);

  } catch (error) {
    console.error('Processing error:', error.message);
    if (error.message.includes('Could not fetch')) {
      return res.status(404).send(error.message);
    }
    res.status(500).send('Internal server error while processing image.');
  }
};

module.exports = { handleImageRequest };