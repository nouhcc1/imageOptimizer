const request = require('supertest');
// Go up one level to import the main Express app, not the local router file
const app = require('../server'); 

describe('Root HTML Route Specifications', () => {

  test('GET / should return the HTML documentation', async () => {
    const response = await request(app).get('/');
    
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('Image Optimizer API');
  });

});