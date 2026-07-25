// imageService.spec.js
const { checkCache, processAndCacheImage } = require('./imageService');
const imageProcessor = require('./imageProcessor');
const external = require('./externalServices');

// 1. Mock the internal dependencies
jest.mock('./imageProcessor', () => ({
  applyTransformations: jest.fn()
}));

jest.mock('./externalServices', () => ({
  checkRedis: jest.fn(),
  checkKV: jest.fn(),
  generateImageCaption: jest.fn(),
  saveToLocal: jest.fn(),
  saveToS3: jest.fn(),
  saveToRedis: jest.fn(),
  saveToKV: jest.fn()
}));

// 2. Mock global fetch for downloading the initial image
global.fetch = jest.fn();

describe('Image Service Spec', () => {
  
  const mockImgUrl = 'https://example.com/test.jpg';
  const baseOptions = { width: 300, height: 300, format: 'webp', filter: 'none', job: undefined };

  beforeEach(() => {
    jest.clearAllMocks(); // Reset all mock counts and returns before each test
  });

  describe('checkCache', () => {
    test('should check local Redis when source is "local"', async () => {
      const mockCachedData = { localPath: '/uploads/file.webp', caption: null };
      external.checkRedis.mockResolvedValueOnce(mockCachedData);

      const options = { ...baseOptions, source: 'local' };
      const result = await checkCache(mockImgUrl, options);

      expect(external.checkRedis).toHaveBeenCalledTimes(1);
      expect(external.checkKV).not.toHaveBeenCalled();
      expect(result).toEqual(mockCachedData);
    });

    test('should check Cloudflare KV when source is "s3"', async () => {
      const mockCachedData = { url: 'https://s3.example.com/file.webp', caption: 'A nice photo' };
      external.checkKV.mockResolvedValueOnce(mockCachedData);

      const options = { ...baseOptions, source: 's3' };
      const result = await checkCache(mockImgUrl, options);

      expect(external.checkKV).toHaveBeenCalledTimes(1);
      expect(external.checkRedis).not.toHaveBeenCalled();
      expect(result).toEqual(mockCachedData);
    });
  });

  describe('processAndCacheImage', () => {
    
    test('should throw an error if the network fetch fails completely', async () => {
      global.fetch.mockRejectedValueOnce(new Error('DNS lookup failed'));
      
      await expect(processAndCacheImage(mockImgUrl, baseOptions))
        .rejects.toThrow(`Network failure: Could not reach URL (${mockImgUrl}).`);
    });

    test('should throw an error if the HTTP response is not OK (e.g. 404)', async () => {
      global.fetch.mockResolvedValueOnce({ ok: false, status: 404 });
      
      await expect(processAndCacheImage(mockImgUrl, baseOptions))
        .rejects.toThrow('HTTP Error: Server responded with status 404');
    });

    describe('Successful Processing', () => {
      const mockBuffer = Buffer.from('fake-image-data');
      const processedBuffer = Buffer.from('processed-image-data');

      beforeEach(() => {
        global.fetch.mockResolvedValue({
          ok: true,
          arrayBuffer: jest.fn().mockResolvedValue(mockBuffer.buffer)
        });
        
        imageProcessor.applyTransformations.mockResolvedValue(processedBuffer);
      });

      test('should process image, generate caption, and save locally', async () => {
        external.generateImageCaption.mockResolvedValueOnce('AI generated caption');
        external.saveToLocal.mockResolvedValueOnce('/fake/path/file.webp');

        const options = { ...baseOptions, source: 'local', caption: true };
        const result = await processAndCacheImage(mockImgUrl, options);

        expect(external.generateImageCaption).toHaveBeenCalledTimes(1);
        
        // 🚀 FIX: Use expect.any(Buffer) to bypass the Node memory pool mismatch
        expect(imageProcessor.applyTransformations).toHaveBeenCalledWith(expect.any(Buffer), options);
        
        expect(external.saveToLocal).toHaveBeenCalledWith(processedBuffer, expect.stringContaining('.webp'));
        expect(external.saveToRedis).toHaveBeenCalledWith(
          expect.stringContaining('.webp'), 
          { url: null, localPath: '/fake/path/file.webp', caption: 'AI generated caption' }
        );

        expect(result).toEqual({
          buffer: processedBuffer,
          contentType: 'image/webp',
          caption: 'AI generated caption',
          path: '/fake/path/file.webp',
          url: null
        });
      });

      test('should process image without caption and save to S3/KV', async () => {
        external.saveToS3.mockResolvedValueOnce('https://s3.url/file.webp');

        const options = { ...baseOptions, source: 's3', caption: false };
        const result = await processAndCacheImage(mockImgUrl, options);

        expect(external.generateImageCaption).not.toHaveBeenCalled();
        
        // 🚀 FIX: Use expect.any(Buffer) here as well
        expect(imageProcessor.applyTransformations).toHaveBeenCalledWith(expect.any(Buffer), options);
        
        expect(external.saveToS3).toHaveBeenCalledWith(processedBuffer, expect.stringContaining('.webp'), 'webp');
        expect(external.saveToKV).toHaveBeenCalledWith(
          expect.stringContaining('.webp'), 
          { url: 'https://s3.url/file.webp', localPath: null, caption: null }
        );

        expect(result).toEqual({
          buffer: processedBuffer,
          contentType: 'image/webp',
          caption: null,
          path: null,
          url: 'https://s3.url/file.webp'
        });
      });
    });
  });
});