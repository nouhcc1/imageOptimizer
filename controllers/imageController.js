const queueService = require('../services/queueService');
const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const config = require('../config');

// Connect to Redis so the controller can look up job statuses
const connection = new IORedis(config.redis.REDIS_URL, {
  maxRetriesPerRequest: null
});
const imageQueue = new Queue('ImageProcessingQueue', { connection });

// --- 1. TAKE THE ORDER AND GIVE A TICKET ---
const handleImageRequest = async (req, res) => {
  try {
    // 1. Create safe fallbacks so Node never crashes on undefined objects
    const query = req.query || {};
    const body = req.body || {};

    // 2. Safely grab the URL
    const imgUrl = query.imgUrl || body.imgUrl; 

    if (!imgUrl) {
      return res.status(400).json({ error: 'No image URL provided.' });
    }

    // 3. Build options using our safe variables!
    const options = {
      width: query.width || body.width ? parseInt(query.width || body.width, 10) : undefined,
      height: query.height || body.height ? parseInt(query.height || body.height, 10) : undefined,
      format: query.format || body.format || 'avif',
      filter: ['grayscale', 'blur'].includes(query.filter || body.filter) ? (query.filter || body.filter) : undefined,
      source: (query.source || body.source) === 's3' ? 's3' : 'local',
      job: (query.job || body.job) === 'remove-bg' ? 'remove-bg' : undefined,
      caption: (query.caption || body.caption) === 'true'
    };

    // Send the job to the Redis worker
    const jobId = await queueService.addImageJob(imgUrl, options);

    // Reply instantly with the ticket
    res.status(202).json({
      message: 'Image processing added to queue',
      jobId: jobId,
      statusUrl: `/status/${jobId}` 
    });

  } catch (error) {
    console.error('Queue error:', error.message);
    res.status(500).json({ error: 'Internal server error while queueing image.' });
  }
};

// --- 2. CHECK THE TICKET AND SERVE THE IMAGE ---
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
      const result = job.returnvalue;

      // If a caption was generated, attach it as a custom header
      if (result.caption) {
        res.setHeader('X-Image-Caption', result.caption);
      }

      // If the image was saved locally, serve the file directly
      if (result.path) {
        return res.sendFile(result.path);
      }

      // If the image was saved to S3/Cloudflare, redirect to the URL
      if (result.url) {
        return res.redirect(302, result.url);
      }

      // Fallback: If it returns a raw buffer (BullMQ converts Buffers to JSON objects)
      if (result.buffer && result.buffer.data) {
        res.type(result.contentType);
        return res.send(Buffer.from(result.buffer.data));
      }
    }

    // If it's still waiting or actively processing
    return res.status(200).json({ 
      status: state, 
      message: 'Image is still in the queue' 
    });

  } catch (error) {
    console.error('Status check error:', error.message);
    res.status(500).json({ error: 'Error checking job status' });
  }
};

// Make absolutely sure this is at the very bottom!
module.exports = { handleImageRequest, checkJobStatus };