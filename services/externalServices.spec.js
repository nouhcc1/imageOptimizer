const fs = require('fs').promises;
const { S3Client } = require('@aws-sdk/client-s3');
const services = require('./externalServices'); 
const config = require('../config');

// ==========================================
// 1. MOCKING DEPENDENCIES
// ==========================================

// Mock the configuration so we have predictable test data
jest.mock('../config', () => ({
  cloudflare: {
    CF_ACCOUNT_ID: '12345678901234567890123456789012', 
    R2_ACCESS_KEY_ID: 'test-access-key',
    R2_SECRET_ACCESS_KEY: 'test-secret-key',
    R2_BUCKET_NAME: 'test-bucket',
    R2_PUBLIC_URL: 'https://pub-test.r2.dev',
    CF_API_TOKEN: 'test-token',
    KV_NAMESPACE_ID: 'test-kv-namespace'
  }
}));

// Mock the AWS S3 Client safely to avoid Jest hoisting errors
jest.mock('@aws-sdk/client-s3', () => {
  // 1. Create the mock function INSIDE the factory
  const mockSend = jest.fn().mockResolvedValue({ ETag: '"12345"' });
  
  // 2. Build the fake S3 class
  const MockS3Client = jest.fn(() => ({
    send: mockSend
  }));
  
  // 3. Attach the mock directly to the class so we can assert on it later
  MockS3Client._mockSend = mockSend; 

  return {
    S3Client: MockS3Client,
    PutObjectCommand: jest.fn((args) => args)
  };
});

// ==========================================
// 2. TEST SUITE
// ==========================================

describe('Service Logic Specifications', () => {
  
  beforeEach(() => {
    // Clear all mocks and hide console logs to keep test output clean
    jest.clearAllMocks();
    global.fetch = jest.fn();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    
    // Safely intercept the file system here to prevent real files from saving
    jest.spyOn(fs, 'writeFile').mockResolvedValue(true);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // --- STORAGE TESTS ---
  describe('Storage Services', () => {
    
    test('saveToLocal should write a file to the correct directory', async () => {
      const dummyBuffer = Buffer.from('fake-image-data');
      const fileName = 'test.jpg';

      const filePath = await services.saveToLocal(dummyBuffer, fileName);

      expect(fs.writeFile).toHaveBeenCalledTimes(1);
      // We check that the path ends with our filename
      expect(filePath.endsWith('public\\uploads\\test.jpg') || filePath.endsWith('public/uploads/test.jpg')).toBeTruthy();
    });

    test('saveToS3 should upload buffer to Cloudflare R2 and return the public URL', async () => {
      const dummyBuffer = Buffer.from('fake-image-data');
      
      const result = await services.saveToS3(dummyBuffer, 'test.webp', 'webp');

      expect(S3Client._mockSend).toHaveBeenCalledTimes(1);
      
      // Use the dynamic config variable so it matches our mocked config
      expect(result).toBe(`${config.cloudflare.R2_PUBLIC_URL}/test.webp`);
    });

  });

  // --- AI TESTS ---
  describe('AI Services (Moondream)', () => {

    test('generateImageCaption should return caption on successful API call', async () => {
      // Mock a successful Cloudflare AI response
      global.fetch.mockResolvedValueOnce({
        json: jest.fn().mockResolvedValue({
          success: true,
          result: { caption: 'A beautiful sunset over the mountains.' }
        })
      });

      const result = await services.generateImageCaption([1, 2, 3]); // Dummy array

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(result).toBe('A beautiful sunset over the mountains.');
    });

    test('generateImageCaption should return null if the API returns an error', async () => {
      // Mock an API failure (e.g., bad token)
      global.fetch.mockResolvedValueOnce({
        json: jest.fn().mockResolvedValue({
          success: false,
          errors: ['Authentication failed']
        })
      });

      const result = await services.generateImageCaption([1, 2, 3]);

      expect(result).toBeNull();
      expect(console.error).toHaveBeenCalled();
    });
  });

  // --- KV DATABASE TESTS ---
  describe('KV Database Services', () => {

    test('checkKV should return parsed JSON on cache hit', async () => {
      const mockData = { original_url: 'http://example.com/img.jpg', optimized_link: '...' };
      
      global.fetch.mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue(mockData)
      });

      const result = await services.checkKV('test-file.jpg');

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(result).toEqual(mockData);
    });

    test('checkKV should return null on cache miss', async () => {
      global.fetch.mockResolvedValueOnce({ ok: false }); // e.g., 404 Not Found

      const result = await services.checkKV('missing-file.jpg');

      expect(result).toBeNull();
    });

    test('saveToKV should inject a timestamp and PUT data to Cloudflare', async () => {
      global.fetch.mockResolvedValueOnce({ ok: true });

      const dummyData = { url: 'http://example.com/img.jpg' };
      await services.saveToKV('test-file.jpg', dummyData);

      expect(global.fetch).toHaveBeenCalledTimes(1);
      
      // Extract the body sent to fetch to ensure created_at was appended
      const fetchArgs = global.fetch.mock.calls[0];
      const requestBody = JSON.parse(fetchArgs[1].body);

      expect(requestBody.url).toBe('http://example.com/img.jpg');
      expect(requestBody).toHaveProperty('created_at');
      expect(console.log).toHaveBeenCalledWith(expect.stringContaining('✅ KV Insertion Verified'));
    });
  });

});