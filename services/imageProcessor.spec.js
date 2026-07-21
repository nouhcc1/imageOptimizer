const fs = require('fs').promises;
const os = require('os');
const { removeBackground } = require('@imgly/background-removal-node');
const sharp = require('sharp');
const { applyTransformations } = require('./imageProcessor'); 

// ==========================================
// 1. MOCKING HEAVY DEPENDENCIES
// ==========================================

// Mock File System and OS to prevent actual hard drive writes
jest.mock('fs', () => ({
  promises: {
    writeFile: jest.fn().mockResolvedValue(true),
    unlink: jest.fn().mockResolvedValue(true)
  }
}));

jest.mock('os', () => ({
  tmpdir: jest.fn().mockReturnValue('/mock/tmp')
}));

// Mock @imgly AI tool. It expects a Blob-like object to be returned with an arrayBuffer() method
jest.mock('@imgly/background-removal-node', () => ({
  removeBackground: jest.fn().mockResolvedValue({
    arrayBuffer: jest.fn().mockResolvedValue(new ArrayBuffer(8)) 
  })
}));

// Mock Sharp's chainable API
// We create fake methods that return 'this' to mimic how pipeline.resize().grayscale() works
const mockToBuffer = jest.fn().mockResolvedValue(Buffer.from('processed-image'));
const mockToFormat = jest.fn().mockReturnThis();
const mockBlur = jest.fn().mockReturnThis();
const mockGrayscale = jest.fn().mockReturnThis();
const mockResize = jest.fn().mockReturnThis();

jest.mock('sharp', () => {
  return jest.fn(() => ({
    resize: mockResize,
    grayscale: mockGrayscale,
    blur: mockBlur,
    toFormat: mockToFormat,
    toBuffer: mockToBuffer
  }));
});

// ==========================================
// 2. TEST SUITE
// ==========================================

describe('Image Transformations Specifications', () => {
  const dummyBuffer = Buffer.from('original-image');

  beforeEach(() => {
    jest.clearAllMocks();
    // Hide logs/errors to keep terminal clean during tests
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // --- BASIC TRANSFORMATIONS ---

  test('should apply resizing when width/height are provided', async () => {
    await applyTransformations(dummyBuffer, { width: 300, height: 400, format: 'webp' });

    expect(mockResize).toHaveBeenCalledWith({
      width: 300,
      height: 400,
      fit: 'cover',
      withoutEnlargement: true
    });
    expect(mockToFormat).toHaveBeenCalledWith('webp', { quality: 80 });
  });

  test('should apply grayscale filter', async () => {
    await applyTransformations(dummyBuffer, { filter: 'grayscale', format: 'avif' });
    expect(mockGrayscale).toHaveBeenCalledTimes(1);
  });

  test('should apply blur filter', async () => {
    await applyTransformations(dummyBuffer, { filter: 'blur', format: 'avif' });
    expect(mockBlur).toHaveBeenCalledWith(5);
  });

  // --- FORMAT FALLBACK LOGIC ---

  test('should force jpeg/jpg format to png to preserve transparency', async () => {
    await applyTransformations(dummyBuffer, { format: 'jpeg' });
    
    // Even though user asked for jpeg, it should call toFormat with 'png'
    expect(mockToFormat).toHaveBeenCalledWith('png', { quality: 80 });
  });

  // --- BACKGROUND REMOVAL (AI) ---

  describe('Background Removal Logic', () => {
    
    test('should write a temp file, call the AI, and delete the temp file on success', async () => {
      await applyTransformations(dummyBuffer, { job: 'remove-bg', format: 'png' });

      // 1. Did it write the temp file?
      expect(fs.writeFile).toHaveBeenCalledTimes(1);
      
      // 2. Did it call the imgly API?
      expect(removeBackground).toHaveBeenCalledTimes(1);

      // 3. Did it call Sharp a SECOND time? (Once initially, once after BG removal)
      expect(sharp).toHaveBeenCalledTimes(2);

      // 4. Did it clean up the temp file?
      expect(fs.unlink).toHaveBeenCalledTimes(1);
    });

    test('should safely clean up the temp file even if the AI throws an error', async () => {
      // Force the AI to fail
      removeBackground.mockRejectedValueOnce(new Error('AI Model crashed'));

      // Expect the function to throw an error up the chain
      await expect(
        applyTransformations(dummyBuffer, { job: 'remove-bg', format: 'png' })
      ).rejects.toThrow('Local AI failure: AI Model crashed');

      // Crucially, expect that the temp file was STILL deleted despite the crash
      expect(fs.writeFile).toHaveBeenCalledTimes(1);
      expect(fs.unlink).toHaveBeenCalledTimes(1);
      expect(console.error).toHaveBeenCalled(); // Ensure the error was logged
    });

  });

});