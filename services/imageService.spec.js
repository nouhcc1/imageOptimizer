const crypto = require('crypto');
const imageProcessor = require('./imageProcessor');
const external = require('./externalServices');
const { processAndCacheImage } = require('./imageService'); 

// ==========================================
// 1. MOCKING DEPENDENCIES
// ==========================================

// Mock the image processor
jest.mock('./imageProcessor', () => ({
  applyTransformations: jest.fn().mockResolvedValue(Buffer.from('processed-image'))
}));

// Mock the external services (KV, S3, Local, AI)
jest.mock('./externalServices', () => ({
  generateImageCaption: jest.fn().mockResolvedValue('A mocked AI caption'),
  checkKV: jest.fn(),
  saveToLocal: jest.fn().mockResolvedValue('/mock/path/file.jpg'),
  saveToS3: jest.fn().mockResolvedValue('https://pub-test.r2.dev/file.jpg'),
  saveToKV: jest.fn().mockResolvedValue(true)
}));

// Mock crypto so we don't have to guess the hash in our tests
jest.mock('crypto', () => ({
  createHash: jest.fn(() => ({
    update: jest.fn().mockReturnThis(),
    digest: jest.fn().mockReturnValue('fakehash123') // Always return this predictable string
  }))
}));

// ==========================================
// 2. TEST SUITE
// ==========================================

describe('Image Processing Orchestrator Specifications', () => {
  const dummyImgUrl = 'https://example.com/test.jpg';
  
  beforeEach(() => {
    jest.clearAllMocks();
    
    // Setup a default successful fetch mock
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: jest.fn().mockResolvedValue(new ArrayBuffer(8))
    });
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // --- CACHE LOGIC ---

  test('should return cached data immediately if found in KV', async () => {
    // 1. Force a cache hit
    const mockCachedData = { url: 'https://cached.com/img.webp', localPath: null, caption: null };
    external.checkKV.mockResolvedValueOnce(mockCachedData);

    const options = { format: 'webp', width: 300 };
    const result = await processAndCacheImage(dummyImgUrl, options);

    // 2. Verify it built the filename correctly using our mocked hash
    expect(external.checkKV).toHaveBeenCalledWith('fakehash123.webp');

    // 3. Verify it returned the cached object
    expect(result.isCached).toBe(true);
    expect(result.url).toBe(mockCachedData.url);

    // 4. CRITICAL: Verify it skipped fetching and processing to save bandwidth
    expect(global.fetch).not.toHaveBeenCalled();
    expect(imageProcessor.applyTransformations).not.toHaveBeenCalled();
  });

  // --- ROUTING & SAVING LOGIC (CACHE MISS) ---

  test('should process and save to S3 when source is NOT local', async () => {
    // Force a cache miss
    external.checkKV.mockResolvedValueOnce(null);

    const options = { format: 'webp', source: 's3' };
    const result = await processAndCacheImage(dummyImgUrl, options);

    // Verify it processed the image
    expect(global.fetch).toHaveBeenCalledWith(dummyImgUrl);
    expect(imageProcessor.applyTransformations).toHaveBeenCalled();

    // Verify it routed to S3, not Local
    expect(external.saveToS3).toHaveBeenCalledWith(expect.any(Buffer), 'fakehash123.webp', 'webp');
    expect(external.saveToLocal).not.toHaveBeenCalled();

    // Verify it saved the final data to the KV Database
    expect(external.saveToKV).toHaveBeenCalledWith('fakehash123.webp', {
      url: 'https://pub-test.r2.dev/file.jpg', // from our saveToS3 mock
      localPath: null,
      caption: null
    });

    // Verify the return object
    expect(result.isCached).toBe(false);
    expect(result.contentType).toBe('image/webp');
  });

  test('should process and save to local disk when source IS local', async () => {
    external.checkKV.mockResolvedValueOnce(null);

    const options = { format: 'png', source: 'local' };
    await processAndCacheImage(dummyImgUrl, options);

    // Verify it routed to Local, not S3
    expect(external.saveToLocal).toHaveBeenCalledWith(expect.any(Buffer), 'fakehash123.png');
    expect(external.saveToS3).not.toHaveBeenCalled();

    // Verify KV saved the localPath
    expect(external.saveToKV).toHaveBeenCalledWith('fakehash123.png', {
      url: null,
      localPath: '/mock/path/file.jpg', // from our saveToLocal mock
      caption: null
    });
  });

  // --- AI CAPTION LOGIC ---

  test('should fetch and save an AI caption if options.caption is true', async () => {
    external.checkKV.mockResolvedValueOnce(null);

    const options = { format: 'avif', caption: true };
    const result = await processAndCacheImage(dummyImgUrl, options);

    // Verify the external AI service was called
    expect(external.generateImageCaption).toHaveBeenCalledWith(dummyImgUrl);

    // Verify it attached the caption to the KV save
    expect(external.saveToKV).toHaveBeenCalledWith('fakehash123.avif', expect.objectContaining({
      caption: 'A mocked AI caption'
    }));

    // Verify the caption is in the final return payload
    expect(result.caption).toBe('A mocked AI caption');
  });

  // --- ERROR HANDLING ---

  test('should throw an error if fetching the original image fails', async () => {
    external.checkKV.mockResolvedValueOnce(null);
    
    // Simulate a 404 Not Found from the original image server
    global.fetch.mockResolvedValueOnce({ ok: false });

    await expect(
      processAndCacheImage(dummyImgUrl, { format: 'webp' })
    ).rejects.toThrow('Could not fetch the original image.');

    // Verify it stopped executing immediately and didn't process or save anything
    expect(imageProcessor.applyTransformations).not.toHaveBeenCalled();
    expect(external.saveToS3).not.toHaveBeenCalled();
  });

});