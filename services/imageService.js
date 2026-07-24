const crypto = require('crypto');
const imageProcessor = require('./imageProcessor');
const external = require('./externalServices');
const config = require('../config');

// 1. Helper to generate consistent filenames
const generateFileName = (imgUrl, options) => {
  const hashString = `${imgUrl}-${options.width}-${options.height}-${options.format}-${options.filter}-${options.job}`;
  const uniqueHash = crypto.createHash('sha256').update(hashString).digest('hex');
  return `${uniqueHash}.${options.format}`;
};

// 2. NEW: Standalone Cache Checker
const checkCache = async (imgUrl, options) => {
  const fileName = generateFileName(imgUrl, options);
  
  let cachedData = null;
  if (options.source === 'local') {
    cachedData = await external.checkRedis(fileName);
  } else {
    cachedData = await external.checkKV(fileName);
  }
  
  return cachedData; // Returns { url, localPath, caption } or null
};

// 3. Process image (Now ONLY runs on a cache miss)
const processAndCacheImage = async (imgUrl, options) => {
  const fileName = generateFileName(imgUrl, options);

  // Fetch original image
  let response;
  try {
    response = await fetch(imgUrl);
  } catch (error) {
    throw new Error(`Network failure: Could not reach URL (${imgUrl}).`);
  }

  if (!response.ok) throw new Error(`HTTP Error: Server responded with status ${response.status}`);

  const arrayBuffer = await response.arrayBuffer();
  let buffer = Buffer.from(arrayBuffer);

  // Cloudflare AI Captioning
  let caption = null;
  if (options.caption) {
    const imageArray = Array.from(new Uint8Array(buffer));
    caption = await external.generateImageCaption(imageArray);
  }

  // Process the image
  buffer = await imageProcessor.applyTransformations(buffer, options);

  // Save the image
  let finalUrl = null;
  let localPath = null;
  
  if (options.source === 'local') {
    localPath = await external.saveToLocal(buffer, fileName);
  } else {
    finalUrl = await external.saveToS3(buffer, fileName, options.format);
  }

  // Save metadata to cache
  const cachePayload = { url: finalUrl, localPath, caption };

  if (options.source === 'local') {
    await external.saveToRedis(fileName, cachePayload);
  } else {
    await external.saveToKV(fileName, cachePayload);
  }

  return {
    buffer,
    contentType: `image/${options.format}`,
    caption,
    path: localPath,
    url: finalUrl
  };
};

module.exports = { checkCache, processAndCacheImage };