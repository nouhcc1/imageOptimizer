require('dotenv').config({ override: true }); // Loads the variables from the .env file

const config = {
  cloudflare: {
    CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
    R2_PUBLIC_URL: process.env.R2_PUBLIC_URL,
    CF_API_TOKEN: process.env.CF_API_TOKEN,
    KV_NAMESPACE_ID: process.env.KV_NAMESPACE_ID,
  },
  redis: {
    REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379', // Default to localhost if not set
  },
  server: {
    port: process.env.PORT || 3000
  }
};

module.exports = config;