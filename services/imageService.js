const crypto = require('crypto');
const imageProcessor = require('./imageProcessor');
const external = require('./externalServices');
const config = require('../config');

const processAndCacheImage = async (imgUrl, options) => {
  // Cloudflare AI Captioning (Runs in parallel with storage to save time)
  let caption = null;
  if (options.caption) {
    caption = await external.generateImageCaption(imgUrl);
  }

  // 1. Generate unique hash based on ALL options so different filters cache differently
  const hashString = `${imgUrl}-${options.width}-${options.height}-${options.format}-${options.filter}-${options.job}`;
  const uniqueHash = crypto.createHash('sha256').update(hashString).digest('hex');
  const fileName = `${uniqueHash}.${options.format}`;

  // 2. Check Cache (Simplified for brevity - you can adapt your KV logic here)
  const cachedData = await external.checkKV(fileName);
  if (cachedData) {
    return { 
      isCached: true, 
      url: cachedData.url, 
      path: cachedData.localPath, 
      caption: cachedData.caption 
    };
  }

  // 3. Fetch original image
  const response = await fetch(imgUrl);
  if (!response.ok) throw new Error('Could not fetch the original image.');
  const arrayBuffer = await response.arrayBuffer();
  let buffer = Buffer.from(arrayBuffer);

  // 4. Process the image (Sharp logic + Filters + Remove BG)
  buffer = await imageProcessor.applyTransformations(buffer, options);

  // 6. Save the image (Local vs S3 routing)
  let finalUrl = null;
  let localPath = null;
  
  if (options.source === 'local') {
    localPath = await external.saveToLocal(buffer, fileName);
  } else {
    finalUrl = await external.saveToS3(buffer, fileName, options.format);
  }

  
  // 7. Save metadata to KV
  await external.saveToKV(fileName, { 
    url: finalUrl, 
    localPath: localPath,
    caption: caption 
  });

  return {
    isCached: false,
    buffer,
    contentType: `image/${options.format}`,
    caption
  };
};

module.exports = { processAndCacheImage };