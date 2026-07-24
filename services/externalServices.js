const fs = require('fs').promises;
const path = require('path');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { createClient } = require('redis');
const config = require('../config');

// --- INITIALIZE REDIS CLIENT ---
const redisClient = createClient({
  // Format: redis://username:password@host:port
  url: config.redis.REDIS_URL 
});

redisClient.on('error', (err) => console.error('Redis Client Error', err));

// Connect the client immediately upon file load
redisClient.connect().catch(err => console.error('Failed to connect to Redis:', err));


// --- INITIALIZE S3 CLIENT ---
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


// --- CLOUDFLARE KV DATABASE SERVICES ---

const checkKV = async (fileName) => {
  const kvApiUrl = `https://api.cloudflare.com/client/v4/accounts/${config.cloudflare.CF_ACCOUNT_ID}/storage/kv/namespaces/${config.cloudflare.KV_NAMESPACE_ID}/values/${fileName}`;
  
  const response = await fetch(kvApiUrl, {
    method: 'GET',
    headers: { 'Authorization': `Bearer ${config.cloudflare.CF_API_TOKEN}` }
  });

  if (response.ok) {
    console.log(`[CACHE HIT] Found mapping in Cloudflare KV for ${fileName}`);
    return await response.json();
  }
  
  return null; 
};

const saveToKV = async (fileName, data) => {
  const kvApiUrl = `https://api.cloudflare.com/client/v4/accounts/${config.cloudflare.CF_ACCOUNT_ID}/storage/kv/namespaces/${config.cloudflare.KV_NAMESPACE_ID}/values/${fileName}`;
  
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
    console.error(`KV Insertion Failed for ${fileName}: ${response.statusText}`);
  } else {
    console.log(`✅ KV Insertion Verified for ${fileName}`);
  }
};


// --- REDIS DATABASE SERVICES (LOCAL) ---

const checkRedis = async (fileName) => {
  try {
    const data = await redisClient.get(fileName);
    if (data) {
      console.log(`[CACHE HIT] Found mapping in local Redis for ${fileName}`);
      // Redis stores strings, so we parse the JSON back into a JavaScript object
      return JSON.parse(data);
    }
    return null;
  } catch (error) {
    console.error(`Redis Fetch Error for ${fileName}:`, error.message);
    return null;
  }
};

const saveToRedis = async (fileName, data) => {
  try {
    const payload = {
      ...data,
      created_at: new Date().toISOString()
    };
    // Redis expects a string, so we stringify our JSON payload
    await redisClient.set(fileName, JSON.stringify(payload));
    console.log(`✅ Redis Insertion Verified for ${fileName}`);
  } catch (error) {
    console.error(`Redis Save Error for ${fileName}:`, error.message);
  }
};

module.exports = {
  saveToLocal,
  saveToS3,
  generateImageCaption,
  checkKV,
  saveToKV,
  checkRedis,
  saveToRedis
};