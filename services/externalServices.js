const fs = require('fs').promises;
const path = require('path');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
//const sharp = require('sharp');
const config = require('../config');


const s3Client = new S3Client({
  region: 'auto',
  endpoint: `https://${config.cloudflare.CF_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: config.cloudflare.R2_ACCESS_KEY_ID,
    secretAccessKey: config.cloudflare.R2_SECRET_ACCESS_KEY,
  },
});

// --- STORAGE SERVICES ---

const saveToLocal = async (buffer, fileName) => {

  const uploadDir = path.join(__dirname, '../public/uploads');
  const filePath = path.join(uploadDir, fileName);
  
  await fs.writeFile(filePath, buffer);
  return filePath; 
};

const saveToS3 = async (buffer, fileName, format) => {
  await s3Client.send(new PutObjectCommand({
    Bucket: config.cloudflare.R2_BUCKET_NAME,
    Key: fileName,
    Body: buffer,
    ContentType: `image/${format}`,
  }));
  return `${config.cloudflare.R2_PUBLIC_URL}/${fileName}`;
};

// --- AI SERVICES ---

const generateImageCaption = async (image) => {
  try {
    const accountId = config.cloudflare.CF_ACCOUNT_ID;

    if (!accountId || accountId.length !== 32) {
      console.error("CRITICAL ERROR: Invalid CF_ACCOUNT_ID. Must be 32 characters.");
      return null;
    }

    // 1. Create a tiny thumbnail JUST for the AI. 
    // Moondream is natively trained on 378px images. This shrinks the JSON payload
    // by over 95%, completely preventing the Cloudflare gateway from crashing.
    /*
    const tinyAiBuffer = await sharp(imageBuffer)
      .resize({ width: 384, height: 384, fit: 'inside' }) 
      .jpeg({ quality: 80 })
      .toBuffer();

    // 2. Safely convert the lightweight buffer to an array
    const imageArray = Array.from(new Uint8Array(tinyAiBuffer));
    */
    // 3. Define the Moondream endpoint
    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/moondream/moondream3.1-9B-A2B`;
    
    const payload = {
      image: image,
      prompt: "Generate a detailed caption for this image.",
      max_tokens: 512
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 
        'Authorization': `Bearer ${config.cloudflare.CF_API_TOKEN}`,
        'Content-Type': 'application/json' 
      },
      body: JSON.stringify(payload) 
    });

    const data = await response.json();
    
    if (data.success) {
        console.log("Cloudflare AI API success:", data.result);
      // Moondream returns the text in different keys depending on the internal wrapper
      return data.result.caption || data.result.response || data.result.description;
    } else {
      console.error("Cloudflare AI API Error:", data.errors);
      return null;
    }
  } catch (error) {
    console.error("Cloudflare AI Network/Fetch Error:", error.message);
    return null; 
  }
};


// --- KV DATABASE SERVICES ---

const checkKV = async (fileName) => {
  const kvApiUrl = `https://api.cloudflare.com/client/v4/accounts/${config.cloudflare.CF_ACCOUNT_ID}/storage/kv/namespaces/${config.cloudflare.KV_NAMESPACE_ID}/values/${fileName}`;
  
  const response = await fetch(kvApiUrl, {
    method: 'GET',
    headers: { 'Authorization': `Bearer ${config.cloudflare.CF_API_TOKEN}` }
  });

  if (response.ok) {
    console.log(`[CACHE HIT] Found mapping in KV for ${fileName}`);
    // We parse the JSON we saved earlier
    return await response.json();
  }
  
  return null; // Cache miss
};

const saveToKV = async (fileName, data) => {
  const kvApiUrl = `https://api.cloudflare.com/client/v4/accounts/${config.cloudflare.CF_ACCOUNT_ID}/storage/kv/namespaces/${config.cloudflare.KV_NAMESPACE_ID}/values/${fileName}`;
  
  // Add a timestamp to the data
  const payload = {
    ...data,
    created_at: new Date().toISOString()
  };

  const response = await fetch(kvApiUrl, {
    method: 'PUT',
    headers: {
      'Authorization': `Bearer ${config.cloudflare.CF_API_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    // We log the error but don't crash the whole app just because cache saving failed
    console.error(`KV Insertion Failed for ${fileName}: ${response.statusText}`);
  } else {
    console.log(`✅ KV Insertion Verified for ${fileName}`);
  }
};
// Note: You would also place your Cloudflare KV fetch/put logic in this file 
// (checkKV and saveToKV) following the same pattern as above.

module.exports = {
  saveToLocal,
  saveToS3,
  generateImageCaption,
  checkKV,
  saveToKV
};