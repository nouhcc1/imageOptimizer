// externalServices.spec.js
const fs = require('fs');

// ==========================================
// 1. MOCK ALL EXTERNAL DEPENDENCIES FIRST
// ==========================================

// Mock Config
jest.mock('../config', () => ({
  redis: { REDIS_URL: 'redis://mocked-url:6379' },
  cloudflare: {
    CF_ACCOUNT_ID: '12345678901234567890123456789012', // Exactly 32 chars
    R2_ACCESS_KEY_ID: 'test-r2-key',
    R2_SECRET_ACCESS_KEY: 'test-r2-secret',
    R2_BUCKET_NAME: 'test-bucket',
    R2_PUBLIC_URL: 'https://pub-test.r2.dev',
    CF_API_TOKEN: 'test-cf-token',
    KV_NAMESPACE_ID: 'test-kv-id'
  }
}));

// Mock FS to prevent writing actual files to disk
jest.mock('fs', () => ({
  promises: { writeFile: jest.fn().mockResolvedValue(true) }
}));

// Mock AWS S3
const mockS3Send = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn(() => ({ send: mockS3Send })),
  PutObjectCommand: jest.fn((args) => args)
}));

// Mock Redis
const mockRedisGet = jest.fn();
const mockRedisSet = jest.fn();
const mockRedisConnect = jest.fn().mockResolvedValue(true);
const mockRedisOn = jest.fn();

jest.mock('redis', () => ({
  createClient: jest.fn(() => ({
    on: mockRedisOn,
    connect: mockRedisConnect,
    get: mockRedisGet,
    set: mockRedisSet
  }))
}));

// Mock Global Fetch for Cloudflare APIs
global.fetch = jest.fn();

// ==========================================
// 2. REQUIRE SERVICE AFTER MOCKING
// ==========================================
const externalServices = require('./externalServices');
const fsPromises = require('fs').promises;
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const config = require('../config');

describe('External Services Specifications', () => {

  beforeEach(() => {
    jest.clearAllMocks();
    // Silence console logs and errors to keep the test terminal clean
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // --- STORAGE TESTS ---
  describe('Storage Methods', () => {
    test('saveToLocal should write buffer to disk and return path', async () => {
      const dummyBuffer = Buffer.from('fake-image-data');
      const fileName = 'test.jpg';

      const filePath = await externalServices.saveToLocal(dummyBuffer, fileName);

      expect(fsPromises.writeFile).toHaveBeenCalledTimes(1);
      // Ensure the path ends with our filename (OS agnostic check)
      expect(filePath.replace(/\\/g, '/').endsWith('public/uploads/test.jpg')).toBeTruthy();
    });

    test('saveToS3 should upload to R2 and return the public URL', async () => {
      const dummyBuffer = Buffer.from('fake-image-data');
      
      const result = await externalServices.saveToS3(dummyBuffer, 'test.webp', 'webp');

      expect(mockS3Send).toHaveBeenCalledTimes(1);
      
      // Verify PutObjectCommand was constructed properly
      const callArgs = PutObjectCommand.mock.calls[0][0];
      expect(callArgs.Bucket).toBe(config.cloudflare.R2_BUCKET_NAME);
      expect(callArgs.ContentType).toBe('image/webp');
      
      expect(result).toBe(`${config.cloudflare.R2_PUBLIC_URL}/test.webp`);
    });
  });

  // --- CLOUDFLARE AI TESTS ---
  describe('AI Services', () => {
    test('generateImageCaption should return caption on success', async () => {
      global.fetch.mockResolvedValueOnce({
        json: jest.fn().mockResolvedValue({
          success: true,
          result: { caption: 'A majestic mountain landscape.' }
        })
      });

      const result = await externalServices.generateImageCaption([255, 216, 255]); // Fake array

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(result).toBe('A majestic mountain landscape.');
    });

    test('generateImageCaption should handle API errors gracefully', async () => {
      global.fetch.mockResolvedValueOnce({
        json: jest.fn().mockResolvedValue({ success: false, errors: ['Unauthorized'] })
      });

      const result = await externalServices.generateImageCaption([]);

      expect(result).toBeNull();
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Cloudflare AI API Error'), ['Unauthorized']);
    });

    test('generateImageCaption should catch network exceptions', async () => {
      global.fetch.mockRejectedValueOnce(new Error('Network offline'));

      const result = await externalServices.generateImageCaption([]);

      expect(result).toBeNull();
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Network/Fetch Error'), 'Network offline');
    });
  });

  // --- KV DATABASE TESTS ---
  describe('Cloudflare KV Database', () => {
    test('checkKV should return JSON object on cache hit (200 OK)', async () => {
      const mockData = { url: 'https://r2.dev/img.jpg', caption: 'test' };
      global.fetch.mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue(mockData)
      });

      const result = await externalServices.checkKV('test-file.avif');

      expect(result).toEqual(mockData);
    });

    test('checkKV should return null on cache miss (404)', async () => {
      global.fetch.mockResolvedValueOnce({ ok: false });

      const result = await externalServices.checkKV('missing.avif');

      expect(result).toBeNull();
    });

    test('saveToKV should append timestamp and make PUT request', async () => {
      global.fetch.mockResolvedValueOnce({ ok: true });

      await externalServices.saveToKV('new-file.jpg', { url: 'https://test.com/img.jpg' });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const fetchArgs = global.fetch.mock.calls[0];
      
      expect(fetchArgs[1].method).toBe('PUT');
      
      const requestBody = JSON.parse(fetchArgs[1].body);
      expect(requestBody.url).toBe('https://test.com/img.jpg');
      expect(requestBody).toHaveProperty('created_at'); // Verifies timestamp injection
    });
  });

  // --- REDIS TESTS ---
  describe('Local Redis Cache', () => {
    test('checkRedis should parse and return data on cache hit', async () => {
      const mockData = { url: 'local-path.jpg', caption: 'dog' };
      // Redis returns strings!
      mockRedisGet.mockResolvedValueOnce(JSON.stringify(mockData));

      const result = await externalServices.checkRedis('redis-test.jpg');

      expect(mockRedisGet).toHaveBeenCalledWith('redis-test.jpg');
      expect(result).toEqual(mockData); // Should be parsed back to an object
    });

    test('checkRedis should return null on cache miss', async () => {
      mockRedisGet.mockResolvedValueOnce(null);

      const result = await externalServices.checkRedis('missing-redis.jpg');

      expect(result).toBeNull();
    });

    test('saveToRedis should stringify payload with timestamp and save', async () => {
      mockRedisSet.mockResolvedValueOnce('OK');

      await externalServices.saveToRedis('save-test.jpg', { url: 'local.jpg' });

      expect(mockRedisSet).toHaveBeenCalledTimes(1);
      
      const callArgs = mockRedisSet.mock.calls[0];
      expect(callArgs[0]).toBe('save-test.jpg');
      
      // Parse the saved string to verify contents
      const savedPayload = JSON.parse(callArgs[1]);
      expect(savedPayload.url).toBe('local.jpg');
      expect(savedPayload).toHaveProperty('created_at');
    });

    test('saveToRedis should handle database failures safely', async () => {
      mockRedisSet.mockRejectedValueOnce(new Error('Redis connection lost'));

      await externalServices.saveToRedis('fail-test.jpg', { url: 'local.jpg' });

      // Code shouldn't crash, it should just log the error
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Redis Save Error'), 'Redis connection lost');
    });
  });
});