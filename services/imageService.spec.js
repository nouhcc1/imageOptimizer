// imageService.spec.js
const crypto = require('crypto');
const imageProcessor = require('./imageProcessor');
const external = require('./externalServices');
const { processAndCacheImage } = require('./imageService');

// ==========================================
// 1. SETUP MOCKS
// ==========================================

// A. Mock Crypto so we get predictable filenames instead of random hashes
jest.mock('crypto', () => ({
  createHash: jest.fn(() => ({
    update: jest.fn().mockReturnThis(),
    digest: jest.fn().mockReturnValue('mocked-hash-123')
  }))
}));

// B. Mock Image Processor
jest.mock('./imageProcessor', () => ({
  applyTransformations: jest.fn()
}));

// C. Mock External Services (Databases, AI, and Storage)
jest.mock('./externalServices', () => ({
  checkRedis: jest.fn(),
  checkKV: jest.fn(),
  saveToLocal: jest.fn(),
  saveToS3: jest.fn(),
  saveToRedis: jest.fn(),
  saveToKV: jest.fn(),
  generateImageCaption: jest.fn()
}));

describe('Image Orchestration Service', () => {
  const dummyImgUrl = 'https://example.com/image.jpg';
  const dummyBuffer = Buffer.from('original-downloaded-image');
  const processedBuffer = Buffer.from('processed-image');

  beforeEach(() => {
    jest.clearAllMocks();

    // 1. Mock global fetch to pretend we successfully downloaded an image
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: jest.fn().mockResolvedValue(dummyBuffer.buffer)
    });

    // 2. Mock processor to return our fake processed buffer
    imageProcessor.applyTransformations.mockResolvedValue(processedBuffer);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // --- 1. CACHE HIT TESTS ---
  describe('Cache Hit Scenarios', () => {
    
    test('should return immediately if image exists in Local Redis cache', async () => {
      const options = { source: 'local', format: 'webp' };
      const cachedPayload = { url: null, localPath: '/uploads/img.webp', caption: 'A dog' };
      
      external.checkRedis.mockResolvedValueOnce(cachedPayload);

      const result = await processAndCacheImage(dummyImgUrl, options);

      // Verify it checked Redis and NOT Cloudflare KV
      expect(external.checkRedis).toHaveBeenCalledWith('mocked-hash-123.webp');
      expect(external.checkKV).not.toHaveBeenCalled();
      
      // Verify it skipped downloading and processing entirely!
      expect(global.fetch).not.toHaveBeenCalled();
      expect(imageProcessor.applyTransformations).not.toHaveBeenCalled();
      
      // Verify the final return object
      expect(result).toEqual({
        isCached: true,
        url: null,
        path: '/uploads/img.webp',
        caption: 'A dog'
      });
    });

    test('should return immediately if image exists in Cloudflare KV cache', async () => {
      const options = { source: 's3', format: 'avif' };
      const cachedPayload = { url: 'https://r2.dev/img.avif', localPath: null, caption: null };
      
      external.checkKV.mockResolvedValueOnce(cachedPayload);

      const result = await processAndCacheImage(dummyImgUrl, options);

      expect(external.checkKV).toHaveBeenCalledWith('mocked-hash-123.avif');
      expect(external.checkRedis).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
      expect(result.isCached).toBe(true);
      expect(result.url).toBe('https://r2.dev/img.avif');
    });
  });

  // --- 2. FETCH FAILURE TESTS ---
  describe('Download Failure Scenarios', () => {
    
    test('should throw a Network Failure error if the URL is unreachable', async () => {
      const options = { source: 'local', format: 'png' };
      external.checkRedis.mockResolvedValueOnce(null); // Force cache miss
      
      // Simulate a fetch crash (e.g. bad domain, offline)
      global.fetch.mockRejectedValueOnce(new Error('fetch failed'));

      await expect(processAndCacheImage(dummyImgUrl, options))
        .rejects
        .toThrow(`Network failure: Could not reach URL (${dummyImgUrl})`);
    });

    test('should throw an HTTP Error if the server returns a 404 or 500', async () => {
      const options = { source: 'local', format: 'png' };
      external.checkRedis.mockResolvedValueOnce(null); 
      
      // Simulate a successful connection, but a 404 Not Found response
      global.fetch.mockResolvedValueOnce({ ok: false, status: 404 });

      await expect(processAndCacheImage(dummyImgUrl, options))
        .rejects
        .toThrow('HTTP Error: Server responded with status 404');
    });
  });

  // --- 3. FULL PIPELINE (CACHE MISS) TESTS ---
  describe('Full Processing Pipeline (Cache Miss)', () => {

    test('should run local pipeline: fetch, process, save local, save redis', async () => {
      const options = { source: 'local', format: 'webp', width: 500 };
      external.checkRedis.mockResolvedValueOnce(null); // Cache miss
      external.saveToLocal.mockResolvedValueOnce('/uploads/mocked-hash-123.webp');

      const result = await processAndCacheImage(dummyImgUrl, options);

      // 1. Verify it downloaded the image
      expect(global.fetch).toHaveBeenCalledWith(dummyImgUrl);
      
      // 2. Verify no captioning was triggered
      expect(external.generateImageCaption).not.toHaveBeenCalled();

      // 3. Verify it processed the image
      expect(imageProcessor.applyTransformations).toHaveBeenCalledWith(expect.any(Buffer), options);

      // 4. Verify it saved to Local Storage and Redis
      expect(external.saveToLocal).toHaveBeenCalledWith(processedBuffer, 'mocked-hash-123.webp');
      expect(external.saveToRedis).toHaveBeenCalledWith('mocked-hash-123.webp', {
        url: null,
        localPath: '/uploads/mocked-hash-123.webp',
        caption: null
      });

      // 5. Verify the final result
      expect(result).toEqual({
        isCached: false,
        buffer: processedBuffer,
        contentType: 'image/webp',
        caption: null
      });
    });

    test('should run S3 pipeline: fetch, caption AI, process, save S3, save KV', async () => {
      const options = { source: 's3', format: 'avif', caption: true };
      external.checkKV.mockResolvedValueOnce(null); // Cache miss
      
      external.generateImageCaption.mockResolvedValueOnce('An AI generated description');
      external.saveToS3.mockResolvedValueOnce('https://r2.dev/mocked-hash-123.avif');

      const result = await processAndCacheImage(dummyImgUrl, options);

      // 1. Verify Cloudflare AI Captioning was called
      expect(external.generateImageCaption).toHaveBeenCalledTimes(1);

      // 2. Verify it saved to S3 and Cloudflare KV
      expect(external.saveToS3).toHaveBeenCalledWith(processedBuffer, 'mocked-hash-123.avif', 'avif');
      expect(external.saveToKV).toHaveBeenCalledWith('mocked-hash-123.avif', {
        url: 'https://r2.dev/mocked-hash-123.avif',
        localPath: null,
        caption: 'An AI generated description'
      });

      // 3. Verify the final result includes the generated caption
      expect(result).toEqual({
        isCached: false,
        buffer: processedBuffer,
        contentType: 'image/avif',
        caption: 'An AI generated description'
      });
    });
  });

});