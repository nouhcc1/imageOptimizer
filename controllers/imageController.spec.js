const { handleImageRequest } = require('./imageController'); // Update path if needed
const imageService = require('../services/imageService');

// ==========================================
// 1. MOCKING DEPENDENCIES
// ==========================================

// Mock the service layer so we don't actually process anything
jest.mock('../services/imageService', () => ({
  processAndCacheImage: jest.fn()
}));

// ==========================================
// 2. TEST SUITE
// ==========================================

describe('Image Controller Specifications', () => {
  // We define reusable mock request and response objects
  let mockReq;
  let mockRes;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});

    // Reset the request object before every test
    mockReq = {
      params: { 
        // Simulating how Express parses wildcard URLs into an array
        imgUrl: ['https:', '', 'example.com', 'image.jpg'] 
      },
      query: {}
    };

    // Reset the response object with chainable Express methods
    mockRes = {
      status: jest.fn().mockReturnThis(),
      send: jest.fn(),
      setHeader: jest.fn(),
      redirect: jest.fn(),
      sendFile: jest.fn(),
      type: jest.fn()
    };
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // --- VALIDATION TESTS ---

  test('should return 400 if no image URL is provided', async () => {
    mockReq.params.imgUrl = []; // Empty URL array

    await handleImageRequest(mockReq, mockRes);

    expect(mockRes.status).toHaveBeenCalledWith(400);
    expect(mockRes.send).toHaveBeenCalledWith('No image URL provided.');
    expect(imageService.processAndCacheImage).not.toHaveBeenCalled();
  });

  // --- OPTION PARSING & CACHE MISS LOGIC ---

  test('should parse query options correctly and return a fresh buffer on cache miss', async () => {
    // 1. Setup a complex query string
    mockReq.query = {
      width: '300',
      format: 'webp',
      filter: 'grayscale',
      job: 'remove-bg',
      caption: 'true'
    };

    // 2. Mock a cache miss from the service
    const mockServiceResult = {
      isCached: false,
      buffer: Buffer.from('fresh-image-data'),
      contentType: 'image/webp',
      caption: null
    };
    imageService.processAndCacheImage.mockResolvedValueOnce(mockServiceResult);

    await handleImageRequest(mockReq, mockRes);

    // 3. Verify it passed perfectly parsed options to the service
    expect(imageService.processAndCacheImage).toHaveBeenCalledWith(
      'https://example.com/image.jpg', // It should join the array back together
      {
        width: 300,             // Converted to integer
        height: undefined,      // Omitted
        format: 'webp',         // Kept
        filter: 'grayscale',    // Validated against allowed list
        source: 's3',           // Defaulted to s3
        job: 'remove-bg',       // Kept
        caption: true           // Converted to boolean
      }
    );

    // 4. Verify Express responded with the raw image buffer
    expect(mockRes.type).toHaveBeenCalledWith('image/webp');
    expect(mockRes.send).toHaveBeenCalledWith(mockServiceResult.buffer);
  });

  // --- CACHE HIT LOGIC ---

  test('should redirect to public S3 URL on a cache hit (S3 source)', async () => {
    mockReq.query = { source: 's3' }; // Default behavior
    
    imageService.processAndCacheImage.mockResolvedValueOnce({
      isCached: true,
      url: 'https://pub-test.r2.dev/cached.jpg',
      caption: null
    });

    await handleImageRequest(mockReq, mockRes);

    expect(mockRes.redirect).toHaveBeenCalledWith(302, 'https://pub-test.r2.dev/cached.jpg');
    expect(mockRes.send).not.toHaveBeenCalled(); // Make sure it didn't send a buffer
  });

  test('should serve the file directly on a cache hit (Local source)', async () => {
    mockReq.query = { source: 'local' };
    
    imageService.processAndCacheImage.mockResolvedValueOnce({
      isCached: true,
      path: '/local/uploads/cached.jpg',
      caption: null
    });

    await handleImageRequest(mockReq, mockRes);

    expect(mockRes.sendFile).toHaveBeenCalledWith('/local/uploads/cached.jpg');
    expect(mockRes.redirect).not.toHaveBeenCalled();
  });

  // --- AI HEADERS ---

  test('should append a custom header if a caption is generated', async () => {
    imageService.processAndCacheImage.mockResolvedValueOnce({
      isCached: false,
      buffer: Buffer.from('data'),
      contentType: 'image/avif',
      caption: 'A sunny beach day'
    });

    await handleImageRequest(mockReq, mockRes);

    // Verify it set the custom HTTP header
    expect(mockRes.setHeader).toHaveBeenCalledWith('X-Image-Caption', 'A sunny beach day');
  });

  // --- ERROR HANDLING LOGIC ---

  test('should return 404 if the original image could not be fetched', async () => {
    // Force the service to throw a specific error
    imageService.processAndCacheImage.mockRejectedValueOnce(new Error('Could not fetch the original image.'));

    await handleImageRequest(mockReq, mockRes);

    expect(mockRes.status).toHaveBeenCalledWith(404);
    expect(mockRes.send).toHaveBeenCalledWith('Could not fetch the original image.');
  });

  test('should return 500 for any other unexpected internal errors', async () => {
    // Force the service to crash randomly
    imageService.processAndCacheImage.mockRejectedValueOnce(new Error('Sharp pipeline crashed out of memory'));

    await handleImageRequest(mockReq, mockRes);

    expect(mockRes.status).toHaveBeenCalledWith(500);
    expect(mockRes.send).toHaveBeenCalledWith('Internal server error while processing image.');
    expect(console.error).toHaveBeenCalled();
  });

});