// externalServices.spec.js
const fs = require('fs').promises;
const path = require('path');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { createClient } = require('redis');

// 1. Mock the Config
jest.mock('../config', () => ({
  redis: { REDIS_URL: 'redis://localhost:6379' },
  cloudflare: {
    CF_ACCOUNT_ID: '12345678901234567890123456789012', // 32 chars required
    R2_ACCESS_KEY_ID: 'fake-access',
    R2_SECRET_ACCESS_KEY: 'fake-secret',
    R2_BUCKET_NAME: 'test-bucket',
    R2_PUBLIC_URL: 'https://cdn.example.com',
    CF_API_TOKEN: 'fake-token',
    KV_NAMESPACE_ID: 'fake-kv-namespace'
  }
}));

const config = require('../config');

// 2. Mock File System
jest.mock('fs', () => ({
  promises: { writeFile: jest.fn() }
}));

// 3. Mock AWS S3
const mockS3Send = jest.fn();
jest.mock('@aws-sdk/client-s3', () => {
  return {
    S3Client: jest.fn(() => ({ send: mockS3Send })),
    PutObjectCommand: jest.fn((args) => args) // Just return the args for easy inspection
  };
});

// 4. Mock Redis
const mockRedisGet = jest.fn();
const mockRedisSet = jest.fn();
const mockRedisClient = {
  on: jest.fn(),
  connect: jest.fn().mockResolvedValue(),
  get: mockRedisGet,
  set: mockRedisSet
};
jest.mock('redis', () => ({
  createClient: jest.fn(() => mockRedisClient)
}));

// 5. Mock Global Fetch
global.fetch = jest.fn();

// Require the service AFTER setting up the mocks
const externalServices = require('./externalServices');

describe('External Services Spec', () => {
  
  beforeEach(() => {
    jest.clearAllMocks();
    // Suppress console logs/errors in the test output to keep it clean
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('saveToLocal', () => {
    test('should save buffer to local file system and return file path', async () => {
      const mockBuffer = Buffer.from('image-data');
      const fileName = 'test.webp';
      
      const result = await externalServices.saveToLocal(mockBuffer, fileName);
      
      const expectedPath = path.join(__dirname, '../public/uploads', fileName);
      expect(fs.writeFile).toHaveBeenCalledWith(expectedPath, mockBuffer);
      expect(result).toBe(expectedPath);
    });
  });

  describe('saveToS3', () => {
    test('should send PutObjectCommand to S3 and return public URL', async () => {
      const mockBuffer = Buffer.from('image-data');
      const fileName = 'test.webp';
      const format = 'webp';

      const result = await externalServices.saveToS3(mockBuffer, fileName, format);

      expect(PutObjectCommand).toHaveBeenCalledWith({
        Bucket: 'test-bucket',
        Key: fileName,
        Body: mockBuffer,
        ContentType: 'image/webp'
      });
      expect(mockS3Send).toHaveBeenCalledTimes(1);
      expect(result).toBe(`https://cdn.example.com/${fileName}`);
    });
  });

  describe('generateImageCaption', () => {
    const mockImageArray = [255, 216, 255]; // Fake byte array

    test('should return null if CF_ACCOUNT_ID is invalid/missing', async () => {
      const originalId = config.cloudflare.CF_ACCOUNT_ID;
      config.cloudflare.CF_ACCOUNT_ID = 'too-short'; // Invalid length

      const result = await externalServices.generateImageCaption(mockImageArray);

      expect(result).toBeNull();
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Invalid CF_ACCOUNT_ID'));
      expect(global.fetch).not.toHaveBeenCalled();

      config.cloudflare.CF_ACCOUNT_ID = originalId; // Restore
    });

    test('should successfully call Cloudflare AI and return caption', async () => {
      global.fetch.mockResolvedValueOnce({
        json: jest.fn().mockResolvedValue({
          success: true,
          result: { caption: 'A beautiful sunset over the mountains.' }
        })
      });

      const result = await externalServices.generateImageCaption(mockImageArray);

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining(config.cloudflare.CF_ACCOUNT_ID),
        expect.objectContaining({ method: 'POST' })
      );
      expect(result).toBe('A beautiful sunset over the mountains.');
    });

    test('should return null if AI API request fails', async () => {
      global.fetch.mockResolvedValueOnce({
        json: jest.fn().mockResolvedValue({
          success: false,
          errors: ['Model timeout']
        })
      });

      const result = await externalServices.generateImageCaption(mockImageArray);

      expect(result).toBeNull();
      expect(console.error).toHaveBeenCalledWith('Cloudflare AI API Error:', ['Model timeout']);
    });
  });

  describe('Cloudflare KV Services', () => {
    const fileName = 'hash123.webp';

    describe('checkKV', () => {
      test('should return parsed JSON on cache hit', async () => {
        const mockData = { url: 'https://cdn...', caption: 'Test' };
        global.fetch.mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue(mockData)
        });

        const result = await externalServices.checkKV(fileName);

        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining(fileName),
          expect.objectContaining({ method: 'GET' })
        );
        expect(result).toEqual(mockData);
      });

      test('should return null on cache miss', async () => {
        global.fetch.mockResolvedValueOnce({ ok: false });
        const result = await externalServices.checkKV(fileName);
        expect(result).toBeNull();
      });
    });

    describe('saveToKV', () => {
      test('should send PUT request to save metadata', async () => {
        global.fetch.mockResolvedValueOnce({ ok: true });
        const payloadData = { url: 'https://cdn.example.com/hash123.webp' };

        await externalServices.saveToKV(fileName, payloadData);

        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining(fileName),
          expect.objectContaining({
            method: 'PUT',
            body: expect.stringContaining('"url":"https://cdn.example.com/hash123.webp"')
          })
        );
        
        // Ensure created_at was appended
        const callArgs = global.fetch.mock.calls[0][1];
        const sentBody = JSON.parse(callArgs.body);
        expect(sentBody).toHaveProperty('created_at');
      });
    });
  });

  describe('Redis Services (Local)', () => {
    const fileName = 'hash123.webp';

    describe('checkRedis', () => {
      test('should return parsed JSON on cache hit', async () => {
        const mockData = { localPath: '/uploads/file.webp' };
        mockRedisGet.mockResolvedValueOnce(JSON.stringify(mockData));

        const result = await externalServices.checkRedis(fileName);

        expect(mockRedisGet).toHaveBeenCalledWith(fileName);
        expect(result).toEqual(mockData);
      });

      test('should return null on cache miss', async () => {
        mockRedisGet.mockResolvedValueOnce(null);
        const result = await externalServices.checkRedis(fileName);
        expect(result).toBeNull();
      });
    });

    describe('saveToRedis', () => {
      test('should save stringified JSON to Redis', async () => {
        const payloadData = { localPath: '/uploads/file.webp' };

        await externalServices.saveToRedis(fileName, payloadData);

        expect(mockRedisSet).toHaveBeenCalledTimes(1);
        const [key, valueString] = mockRedisSet.mock.calls[0];
        
        expect(key).toBe(fileName);
        const savedObject = JSON.parse(valueString);
        expect(savedObject).toHaveProperty('localPath', '/uploads/file.webp');
        expect(savedObject).toHaveProperty('created_at'); // Asserts date was appended
      });
    });
  });
});