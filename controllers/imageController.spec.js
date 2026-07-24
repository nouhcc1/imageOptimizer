// imageController.spec.js

// 1. Setup Mocks FIRST before requiring the controller
const mockGetJob = jest.fn();

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => ({
    // Mock any ioredis methods here if needed
  }));
});

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({
    getJob: mockGetJob
  }))
}));

jest.mock('../services/queueService', () => ({
  addImageJob: jest.fn()
}));

jest.mock('../config', () => ({
  redis: { REDIS_URL: 'redis://mocked-url:6379' }
}));

// 2. Require dependencies after mocking
const { handleImageRequest, checkJobStatus } = require('./imageController');
const queueService = require('../services/queueService');

// 3. Helper to create a fresh Express mock Response object
const createMockRes = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  res.sendFile = jest.fn().mockReturnValue(res);
  res.redirect = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn().mockReturnValue(res);
  res.type = jest.fn().mockReturnValue(res);
  return res;
};

describe('Image Controller', () => {
  let res;

  beforeEach(() => {
    jest.clearAllMocks();
    res = createMockRes();
    jest.spyOn(console, 'error').mockImplementation(() => {}); // Suppress error logs during tests
  });

  // ==========================================
  // handleImageRequest Tests
  // ==========================================
  describe('handleImageRequest (Queue Job)', () => {
    
    test('should return 400 if no imgUrl is provided', async () => {
      const req = { query: {}, body: {} };

      await handleImageRequest(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'No image URL provided.' });
      expect(queueService.addImageJob).not.toHaveBeenCalled();
    });

    test('should extract parameters from query and default to local source', async () => {
      const req = {
        query: { imgUrl: 'http://test.com/img.jpg', width: '200', format: 'webp' },
        body: {}
      };

      queueService.addImageJob.mockResolvedValue('job-123');

      await handleImageRequest(req, res);

      // Verify defaults and parsed options
      expect(queueService.addImageJob).toHaveBeenCalledWith('http://test.com/img.jpg', {
        width: 200,
        height: undefined,
        format: 'webp',
        filter: undefined,
        source: 'local', // Defaults to local
        job: undefined,
        caption: false
      });

      expect(res.status).toHaveBeenCalledWith(202);
      expect(res.json).toHaveBeenCalledWith({
        message: 'Image processing added to queue',
        jobId: 'job-123',
        statusUrl: '/status/job-123'
      });
    });

    test('should extract parameters from body and handle specific filters/jobs', async () => {
      const req = {
        query: {},
        body: { imgUrl: 'http://test.com/img2.jpg', filter: 'blur', source: 's3', job: 'remove-bg', caption: 'true' }
      };

      queueService.addImageJob.mockResolvedValue('job-456');

      await handleImageRequest(req, res);

      expect(queueService.addImageJob).toHaveBeenCalledWith('http://test.com/img2.jpg', {
        width: undefined,
        height: undefined,
        format: 'avif', // Default format
        filter: 'blur',
        source: 's3',
        job: 'remove-bg',
        caption: true
      });
    });

    test('should return 500 if queueService throws an error', async () => {
      const req = { query: { imgUrl: 'http://test.com/img.jpg' }, body: {} };
      queueService.addImageJob.mockRejectedValue(new Error('Redis connection down'));

      await handleImageRequest(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error while queueing image.' });
    });
  });

  // ==========================================
  // checkJobStatus Tests
  // ==========================================
  describe('checkJobStatus (Poll Status)', () => {
    
    test('should return 404 if job does not exist', async () => {
      const req = { params: { jobId: 'invalid-job' } };
      mockGetJob.mockResolvedValue(null);

      await checkJobStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Job not found' });
    });

    test('should return 200 with status if job is active or waiting', async () => {
      const req = { params: { jobId: 'job-123' } };
      const mockJob = { getState: jest.fn().mockResolvedValue('active') };
      mockGetJob.mockResolvedValue(mockJob);

      await checkJobStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ status: 'active', message: 'Image is still in the queue' });
    });

    test('should return 500 if job failed', async () => {
      const req = { params: { jobId: 'job-123' } };
      const mockJob = { 
        getState: jest.fn().mockResolvedValue('failed'),
        failedReason: 'AI model crashed'
      };
      mockGetJob.mockResolvedValue(mockJob);

      await checkJobStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Image processing failed', details: 'AI model crashed' });
    });

    test('should serve local file (sendFile) and attach caption on success', async () => {
      const req = { params: { jobId: 'job-123' } };
      const mockJob = { 
        getState: jest.fn().mockResolvedValue('completed'),
        returnvalue: { path: '/tmp/local-file.jpg', caption: 'A cool dog' }
      };
      mockGetJob.mockResolvedValue(mockJob);

      await checkJobStatus(req, res);

      expect(res.setHeader).toHaveBeenCalledWith('X-Image-Caption', 'A cool dog');
      expect(res.sendFile).toHaveBeenCalledWith('/tmp/local-file.jpg');
      expect(res.redirect).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
    });

    test('should redirect to S3 URL on success', async () => {
      const req = { params: { jobId: 'job-123' } };
      const mockJob = { 
        getState: jest.fn().mockResolvedValue('completed'),
        returnvalue: { url: 'https://cloudflare.s3/img.webp' }
      };
      mockGetJob.mockResolvedValue(mockJob);

      await checkJobStatus(req, res);

      expect(res.redirect).toHaveBeenCalledWith(302, 'https://cloudflare.s3/img.webp');
    });

    test('should fallback to raw buffer send if no url or path exists', async () => {
      const req = { params: { jobId: 'job-123' } };
      const mockJob = { 
        getState: jest.fn().mockResolvedValue('completed'),
        returnvalue: { 
          contentType: 'image/png', 
          buffer: { data: [137, 80, 78, 71] } // Mock serialized buffer
        }
      };
      mockGetJob.mockResolvedValue(mockJob);

      await checkJobStatus(req, res);

      expect(res.type).toHaveBeenCalledWith('image/png');
      expect(res.send).toHaveBeenCalled(); // Should be called with Buffer.from([137, 80, 78, 71])
    });

    test('should return 500 on internal exception', async () => {
      const req = { params: { jobId: 'job-123' } };
      mockGetJob.mockRejectedValue(new Error('BullMQ connection lost'));

      await checkJobStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Error checking job status' });
    });
  });
});