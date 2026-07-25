// imageController.spec.js

// 1. Tell Jest to auto-mock these packages immediately
jest.mock('bullmq');
jest.mock('ioredis');

// 2. Mock Internal Services
jest.mock('../services/imageService', () => ({
  checkCache: jest.fn(),
  processAndCacheImage: jest.fn()
}));

jest.mock('../services/queueService', () => ({
  addImageJob: jest.fn()
}));

const imageService = require('../services/imageService');
const queueService = require('../services/queueService');
const { Queue } = require('bullmq');

// 3. 🚀 THE FIX: Setup the BullMQ Queue mock BEFORE requiring the controller
const mockGetJob = jest.fn();
Queue.mockImplementation(() => ({
  getJob: mockGetJob
}));

// 4. NOW require the controller (it will safely use the mock we just built)
const { handleImageRequest, checkJobStatus } = require('./imageController');

// Setup Express Mock Objects
const mockResponse = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn().mockReturnValue(res);
  res.sendFile = jest.fn().mockReturnValue(res);
  res.redirect = jest.fn().mockReturnValue(res);
  res.type = jest.fn().mockReturnValue(res);
  return res;
};

describe('Image Controller Spec', () => {
  let req, res;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {}); // Suppress error logs in test output
    res = mockResponse();
  });

  describe('handleImageRequest', () => {
    test('should return 400 if no image URL is provided', async () => {
      req = { method: 'POST', query: {}, body: {} };
      
      await handleImageRequest(req, res);
      
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith('No image URL provided.');
    });

    describe('GET Requests (Direct Browser/Image Tag)', () => {
      const mockImgUrl = 'https://example.com/img.jpg';

      beforeEach(() => {
        req = { method: 'GET', query: { imgUrl: mockImgUrl }, body: {} };
      });

      test('Cache Hit: Should serve local file directly with sendFile', async () => {
        imageService.checkCache.mockResolvedValueOnce({ 
          localPath: '/tmp/cached.avif', 
          caption: 'Cached caption' 
        });

        await handleImageRequest(req, res);

        expect(res.setHeader).toHaveBeenCalledWith('X-Image-Caption', 'Cached caption');
        expect(res.sendFile).toHaveBeenCalledWith('/tmp/cached.avif');
        expect(res.json).not.toHaveBeenCalled();
      });

      test('Cache Hit: Should redirect if stored in S3', async () => {
        imageService.checkCache.mockResolvedValueOnce({ 
          url: 'https://s3.example.com/cached.avif'
        });

        await handleImageRequest(req, res);

        expect(res.redirect).toHaveBeenCalledWith(302, 'https://s3.example.com/cached.avif');
      });

      test('Cache Miss: Should process synchronously and return file', async () => {
        imageService.checkCache.mockResolvedValueOnce(null);
        imageService.processAndCacheImage.mockResolvedValueOnce({
          path: '/tmp/new.avif',
          caption: 'New caption'
        });

        await handleImageRequest(req, res);

        expect(imageService.processAndCacheImage).toHaveBeenCalledTimes(1);
        expect(res.setHeader).toHaveBeenCalledWith('X-Image-Caption', 'New caption');
        expect(res.sendFile).toHaveBeenCalledWith('/tmp/new.avif');
      });
    });

    describe('POST Requests (Frontend UI / Queueing)', () => {
      const mockImgUrl = 'https://example.com/img.jpg';

      beforeEach(() => {
        req = { method: 'POST', body: { imgUrl: mockImgUrl }, query: {} };
      });

      test('Cache Hit: Should return 200 JSON instantly', async () => {
        imageService.checkCache.mockResolvedValueOnce({ 
          localPath: '/tmp/cached.avif',
          caption: 'Nice image'
        });

        await handleImageRequest(req, res);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({
          message: 'Cache hit! Image retrieved instantly.',
          isCached: true,
          url: '/tmp/cached.avif',
          caption: 'Nice image'
        });
      });

      test('Cache Miss: Should queue job and return 202 JSON ticket', async () => {
        imageService.checkCache.mockResolvedValueOnce(null);
        queueService.addImageJob.mockResolvedValueOnce('job-123');

        await handleImageRequest(req, res);

        expect(queueService.addImageJob).toHaveBeenCalledTimes(1);
        expect(res.status).toHaveBeenCalledWith(202);
        expect(res.json).toHaveBeenCalledWith({
          message: 'Image processing added to queue',
          jobId: 'job-123',
          statusUrl: '/status/job-123'
        });
      });
    });

    test('should catch internal errors and return 500', async () => {
      req = { method: 'POST', body: { imgUrl: 'http://test.com' }, query: {} };
      imageService.checkCache.mockRejectedValueOnce(new Error('Database explosion'));

      await handleImageRequest(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.send).toHaveBeenCalledWith('Internal server error while processing image.');
    });
  });

  describe('checkJobStatus', () => {
    beforeEach(() => {
      req = { params: { jobId: 'job-123' } };
    });

    test('should return 404 if job does not exist', async () => {
      mockGetJob.mockResolvedValueOnce(null);

      await checkJobStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Job not found' });
    });

    test('should return 500 if job failed', async () => {
      mockGetJob.mockResolvedValueOnce({
        getState: jest.fn().mockResolvedValue('failed'),
        failedReason: 'Out of memory'
      });

      await checkJobStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ 
        error: 'Image processing failed', 
        details: 'Out of memory' 
      });
    });

    test('should serve local file directly if job completed (Local)', async () => {
      mockGetJob.mockResolvedValueOnce({
        getState: jest.fn().mockResolvedValue('completed'),
        returnvalue: { path: '/tmp/done.avif', caption: 'Done!' }
      });

      await checkJobStatus(req, res);

      expect(res.setHeader).toHaveBeenCalledWith('X-Image-Caption', 'Done!');
      expect(res.sendFile).toHaveBeenCalledWith('/tmp/done.avif');
    });

    test('should redirect if job completed (S3)', async () => {
      mockGetJob.mockResolvedValueOnce({
        getState: jest.fn().mockResolvedValue('completed'),
        returnvalue: { url: 'https://s3.example.com/done.avif' }
      });

      await checkJobStatus(req, res);

      expect(res.redirect).toHaveBeenCalledWith(302, 'https://s3.example.com/done.avif');
    });

    test('should return 200 JSON if job is still active/waiting', async () => {
      mockGetJob.mockResolvedValueOnce({
        getState: jest.fn().mockResolvedValue('active')
      });

      await checkJobStatus(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ 
        status: 'active', 
        message: 'Image is still in the queue' 
      });
    });
  });
});