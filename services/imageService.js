const crypto = require('crypto');
const imageProcessor = require('./imageProcessor');
const external = require('./externalServices');
const config = require('../config');

const processAndCacheImage = async (imgUrl, options) => {
  // 1. Generate unique hash based on ALL options
  const hashString = `${imgUrl}-${options.width}-${options.height}-${options.format}-${options.filter}-${options.job}`;
  const uniqueHash = crypto.createHash('sha256').update(hashString).digest('hex');
  const fileName = `${uniqueHash}.${options.format}`;

  // 2. Check Cache
  let cachedData = null;
  if (options.source === 'local') {
    cachedData = await external.checkRedis(fileName);
  } else {
    cachedData = await external.checkKV(fileName);
  }

  if (cachedData) {
    return { 
      isCached: true, 
      url: cachedData.url, 
      path: cachedData.localPath, 
      caption: cachedData.caption 
    };
  }

  // 3. Fetch original image FIRST
  let response;
  try {
    response = await fetch(imgUrl);
  } catch (error) {
    // This catches the 'fetch failed' network error and tells you exactly what URL broke it
    throw new Error(`Network failure: Could not reach URL (${imgUrl}). Make sure it includes http:// or https://`);
  }

  if (!response.ok) {
    throw new Error(`HTTP Error: Server responded with status ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  let buffer = Buffer.from(arrayBuffer);

  // 4. Cloudflare AI Captioning
  // Now that we have the actual image buffer, we can pass it to the AI.
  let caption = null;
  if (options.caption) {
    // Note: If you uncommented your Sharp resizing logic in externalServices.js, 
    // you can just pass 'buffer' directly here. If not, you must convert it to an array first:
    const imageArray = Array.from(new Uint8Array(buffer));
    caption = await external.generateImageCaption(imageArray);
  }

  // 5. Process the image (Sharp logic + Filters + Remove BG)
  buffer = await imageProcessor.applyTransformations(buffer, options);

  // 6. Save the image (Local vs S3 routing)
  let finalUrl = null;
  let localPath = null;
  
  if (options.source === 'local') {
    localPath = await external.saveToLocal(buffer, fileName);
  } else {
    finalUrl = await external.saveToS3(buffer, fileName, options.format);
  }

  // 7. Save metadata to the correct Cache
  const cachePayload = { 
    url: finalUrl, 
    localPath: localPath,
    caption: caption 
  };

  if (options.source === 'local') {
    await external.saveToRedis(fileName, cachePayload);
  } else {
    await external.saveToKV(fileName, cachePayload);
  }

  return {
    isCached: false,
    buffer,
    contentType: `image/${options.format}`,
    caption
  };
};

module.exports = { processAndCacheImage };