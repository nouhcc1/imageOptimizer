// queueService.js
const { Queue, Worker } = require('bullmq');
const IORedis = require('ioredis');
const { processAndCacheImage } = require('./imageService');
const config = require('../config');

// 1. Connect BullMQ to your existing Docker Redis setup
const connection = new IORedis(config.redis.REDIS_URL, {
  maxRetriesPerRequest: null // Required by BullMQ
});

// 2. Create the Queue (This is the waiting room for jobs)
const imageQueue = new Queue('ImageProcessingQueue', { connection });

// 3. Create a helper function to add jobs to the queue
const addImageJob = async (imgUrl, options) => {
  // 'image-job' is just a label. We pass the URL and options as the job data.
  const job = await imageQueue.add('image-job', { imgUrl, options });
  console.log(`📥 Added job ${job.id} to the queue`);
  return job.id;
};

// 4. Create the Worker (This is the factory worker taking jobs one by one)
const imageWorker = new Worker('ImageProcessingQueue', async (job) => {
  console.log(`⚙️ Processing job ${job.id}...`);
  
  const { imgUrl, options } = job.data;
  
  // Call your exact imageService logic here
  const result = await processAndCacheImage(imgUrl, options);
  
  // 🚀 CRITICAL FIX: We strip out the `buffer` before returning!
  // BullMQ saves whatever is returned here into Redis. 
  // By returning only text paths/URLs, Redis stays tiny and fast.
  return {
    path: result.path,
    url: result.url,
    caption: result.caption,
    contentType: result.contentType
  };

}, { 
  connection,
  concurrency: 1 
});

// 5. Log success and failures
imageWorker.on('completed', (job, returnvalue) => {
  console.log(`✅ Job ${job.id} finished successfully!`);
});

imageWorker.on('failed', (job, err) => {
  console.error(`❌ Job ${job.id} failed with error:`, err.message);
});

module.exports = { addImageJob };