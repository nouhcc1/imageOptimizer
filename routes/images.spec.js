// routes/images.spec.js
const request = require('supertest');
const express = require('express');

// 1. Mock the controller BEFORE requiring the router.
// We provide fake implementations so we don't actually trigger BullMQ or Redis.
jest.mock('../controllers/imageController', () => ({
  handleImageRequest: jest.fn((req, res) => {
    res.status(200).json({ routeHit: 'handleImageRequest' });
  }),
  checkJobStatus: jest.fn((req, res) => {
    res.status(200).json({ routeHit: 'checkJobStatus', capturedJobId: req.params.jobId });
  })
}));

// Require the mocked controller so we can assert against it
const { handleImageRequest, checkJobStatus } = require('../controllers/imageController');

// Require the actual router file
const imageRoutes = require('./images');

// 2. Create a minimal Express app purely for testing the router
const app = express();
app.use(express.json()); // Needed to parse POST bodies
app.use('/', imageRoutes); // Mount the router

describe('Image Routes Configuration', () => {
  
  beforeEach(() => {
    jest.clearAllMocks(); // Clear call counts before each test
  });

  test('POST /process should route to handleImageRequest controller', async () => {
    const response = await request(app)
      .post('/process')
      .send({ imgUrl: 'https://example.com/test.jpg' }); // Send fake POST data

    expect(response.status).toBe(200);
    expect(response.body.routeHit).toBe('handleImageRequest');
    expect(handleImageRequest).toHaveBeenCalledTimes(1);
  });

  test('GET /process should route to handleImageRequest controller', async () => {
    const response = await request(app)
      .get('/process?imgUrl=https://example.com/test.jpg'); // Send fake GET query

    expect(response.status).toBe(200);
    expect(response.body.routeHit).toBe('handleImageRequest');
    expect(handleImageRequest).toHaveBeenCalledTimes(1);
  });

  test('GET /status/:jobId should route to checkJobStatus and capture the URL parameter', async () => {
    const testJobId = 'job-12345';
    const response = await request(app)
      .get(`/status/${testJobId}`);

    expect(response.status).toBe(200);
    expect(response.body.routeHit).toBe('checkJobStatus');
    // Verify that Express correctly parsed the wildcard param and passed it to the controller
    expect(response.body.capturedJobId).toBe(testJobId);
    expect(checkJobStatus).toHaveBeenCalledTimes(1);
  });

  test('should return 404 for undefined routes', async () => {
    const response = await request(app)
      .get('/process/something-else'); 

    // Because we removed the '/*' wildcard in the real router, this should now correctly 404
    expect(response.status).toBe(404);
    expect(handleImageRequest).not.toHaveBeenCalled();
    expect(checkJobStatus).not.toHaveBeenCalled();
  });
});