const queueService = require('../services/queueService');
const imageService = require('../services/imageService');
const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const config = require('../config');

const connection = new IORedis(config.redis.REDIS_URL, { maxRetriesPerRequest: null });
const imageQueue = new Queue('ImageProcessingQueue', { connection });

// --- 1. TAKE THE ORDER OR RETURN INSTANTLY ---
const handleImageRequest = async (req, res) => {
  try {
    const query = req.query || {};
    const body = req.body || {};
    const imgUrl = query.imgUrl || body.imgUrl; 

    if (!imgUrl) {
      return res.status(400).send('No image URL provided.');
    }

    const safeParseInt = (val) => {
      if (!val || val === 'undefined' || val === 'null' || val === '') return undefined;
      const parsed = parseInt(val, 10);
      return isNaN(parsed) || parsed <= 0 ? undefined : parsed;
    };

    const options = {
      width: safeParseInt(query.width || body.width),
      height: safeParseInt(query.height || body.height),
      format: query.format || body.format || 'avif',
      filter: ['grayscale', 'blur'].includes(query.filter || body.filter) ? (query.filter || body.filter) : undefined,
      source: (query.source || body.source) === 's3' ? 's3' : 'local',
      job: (query.job || body.job) === 'remove-bg' ? 'remove-bg' : undefined,
      caption: (query.caption || body.caption) === 'true'
    };

    const isGetRequest = req.method.toUpperCase() === 'GET';

    // 🚀 1. CHECK CACHE FIRST
    const cached = await imageService.checkCache(imgUrl, options);
    
    if (cached) {
      if (isGetRequest) {
        if (cached.caption) res.setHeader('X-Image-Caption', cached.caption);
        const filePath = cached.localPath || cached.path;
        if (filePath) return res.sendFile(filePath);
        if (cached.url) return res.redirect(302, cached.url);
      }

      return res.status(200).json({
        message: 'Cache hit! Image retrieved instantly.',
        isCached: true,
        url: cached.url || cached.localPath || cached.path,
        caption: cached.caption
      });
    }

    // 🐢 2. CACHE MISS
    if (isGetRequest) {
      const result = await imageService.processAndCacheImage(imgUrl, options);
      
      if (result.caption) res.setHeader('X-Image-Caption', result.caption);
      
      if (result.path) return res.sendFile(result.path);
      if (result.url) return res.redirect(302, result.url); 
      
      res.type(result.contentType);
      return res.send(result.buffer);
    }

    const jobId = await queueService.addImageJob(imgUrl, options);

    res.status(202).json({
      message: 'Image processing added to queue',
      jobId: jobId,
      statusUrl: `/status/${jobId}` 
    });

  } catch (error) {
    console.error('Queue/Processing error:', error.message);
    res.status(500).send('Internal server error while processing image.');
  }
};

// --- 2. CHECK THE TICKET (No Buffers Allowed!) ---
const checkJobStatus = async (req, res) => {
  try {
    const job = await imageQueue.getJob(req.params.jobId);

    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    const state = await job.getState();

    if (state === 'failed') {
      return res.status(500).json({ error: 'Image processing failed', details: job.failedReason });
    }

    if (state === 'completed') {
      // result now only contains text/urls, NO image buffers
      const result = job.returnvalue;

      if (result.caption) {
        res.setHeader('X-Image-Caption', result.caption);
      }

      // If saved locally, serve the file directly to the browser
      if (result.path) {
        return res.sendFile(result.path);
      }

      // If saved to S3, redirect the browser to the public URL
      if (result.url) {
        return res.redirect(302, result.url);
      }
    }

    // If still actively processing in the background
    return res.status(200).json({ 
      status: state, 
      message: 'Image is still in the queue' 
    });

  } catch (error) {
    console.error('Status check error:', error.message);
    res.status(500).json({ error: 'Error checking job status' });
  }
};

module.exports = { handleImageRequest, checkJobStatus };