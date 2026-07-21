const request = require('supertest');
const app = require('../server'); 
const imageController = require('../controllers/imageController');

// 1. Intercept the controller so it doesn't run the real Cloudflare/Sharp logic
jest.mock('../controllers/imageController', () => ({
  handleImageRequest: jest.fn((req, res) => {
    // We just send back a fake response to prove the router successfully reached here
    res.status(200).send('Mocked Controller Response');
  })
}));

describe('Image Router Specifications', () => {

  afterEach(() => {
    // Reset the mock counts after every test
    jest.clearAllMocks();
  });

  test('GET /img/* should successfully route to handleImageRequest', async () => {
    const testImageUrl = 'https://example.com/test-image.jpg';
    
    // Simulate a user hitting the /img route
    const response = await request(app).get(`/img/${testImageUrl}?width=300&format=webp`);
    
    // 2. Verify the server responded with our fake response
    expect(response.status).toBe(200);
    expect(response.text).toBe('Mocked Controller Response');

    // 3. Verify the controller was actually called by the router
    expect(imageController.handleImageRequest).toHaveBeenCalled();
  });

});