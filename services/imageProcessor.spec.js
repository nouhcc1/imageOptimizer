// imageProcessor.spec.js
const fs = require('fs').promises;
const os = require('os');
const { removeBackground } = require('@imgly/background-removal-node');

// ==========================================
// 1. SETUP MOCKS BEFORE IMPORTING
// ==========================================

// A. Create a chainable mock for Sharp
const mockSharpInstance = {
  resize: jest.fn().mockReturnThis(),
  grayscale: jest.fn().mockReturnThis(),
  blur: jest.fn().mockReturnThis(),
  toFormat: jest.fn().mockReturnThis(),
  toBuffer: jest.fn().mockResolvedValue(Buffer.from('processed-image-buffer'))
};
const mockSharp = jest.fn(() => mockSharpInstance);

jest.mock('sharp', () => mockSharp);

// B. Mock the File System & OS to prevent actual file writing
jest.mock('fs', () => ({
  promises: {
    writeFile: jest.fn().mockResolvedValue(true),
    unlink: jest.fn().mockResolvedValue(true)
  }
}));

jest.mock('os', () => ({
  tmpdir: jest.fn().mockReturnValue('/mock/tmp/dir')
}));

// C. Mock Img.ly Background Removal AI (Defined safely inside the factory)
const mockArrayBuffer = jest.fn().mockResolvedValue(new ArrayBuffer(8));
jest.mock('@imgly/background-removal-node', () => {
  return {
    removeBackground: jest.fn().mockResolvedValue({
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) // Safe inline mock
    })
  };
});

// ==========================================
// 2. IMPORT MODULE AFTER MOCKING
// ==========================================
const { applyTransformations } = require('./imageProcessor');

describe('Image Processor (Sharp & Img.ly)', () => {
  let dummyBuffer;

  beforeEach(() => {
    jest.clearAllMocks();
    dummyBuffer = Buffer.from('original-image-data');
    
    // Silence console outputs for clean test logs
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('Standard Sharp Transformations', () => {
    
    test('should apply resizing when width or height is provided', async () => {
      const options = { width: 400, format: 'webp' };
      
      const result = await applyTransformations(dummyBuffer, options);
      
      expect(mockSharp).toHaveBeenCalledWith(dummyBuffer);
      expect(mockSharpInstance.resize).toHaveBeenCalledWith({
        width: 400,
        height: undefined,
        fit: 'cover',
        withoutEnlargement: true
      });
      expect(mockSharpInstance.toFormat).toHaveBeenCalledWith('webp', { quality: 80 });
      expect(result.toString()).toBe('processed-image-buffer');
    });

    test('should apply grayscale filter', async () => {
      const options = { filter: 'grayscale', format: 'avif' };
      
      await applyTransformations(dummyBuffer, options);
      
      expect(mockSharpInstance.grayscale).toHaveBeenCalledTimes(1);
      expect(mockSharpInstance.blur).not.toHaveBeenCalled();
    });

    test('should apply blur filter', async () => {
      const options = { filter: 'blur', format: 'avif' };
      
      await applyTransformations(dummyBuffer, options);
      
      expect(mockSharpInstance.blur).toHaveBeenCalledWith(5);
      expect(mockSharpInstance.grayscale).not.toHaveBeenCalled();
    });

    test('should forcefully convert jpegs to png (per the provided code logic)', async () => {
      const options = { format: 'jpeg' };
      
      await applyTransformations(dummyBuffer, options);
      
      expect(mockSharpInstance.toFormat).toHaveBeenCalledWith('png', { quality: 80 });
    });
  });

  describe('Background Removal AI Pipeline', () => {

    test('should successfully execute background removal and cleanup temp files', async () => {
      const options = { job: 'remove-bg', format: 'webp' };
      
      await applyTransformations(dummyBuffer, options);
      // 1. Verify file was temporarily written to disk (Normalized for Windows/Linux backslashes)
      expect(fs.writeFile).toHaveBeenCalledTimes(1);
      const normalizedPath = fs.writeFile.mock.calls[0][0].replace(/\\/g, '/');
      expect(normalizedPath).toContain('/mock/tmp/dir');
      
      // 2. Verify AI was called with the local file URL
      expect(removeBackground).toHaveBeenCalledTimes(1);
      const fileUrlArg = removeBackground.mock.calls[0][0];
      expect(fileUrlArg).toContain('file:///mock/tmp/dir/temp-bg-');

      // 3. Verify Sharp was re-initialized with the NEW buffer from the AI
      expect(mockSharp).toHaveBeenCalledTimes(2);

      // 4. Verify cleanup occurred
      expect(fs.unlink).toHaveBeenCalledTimes(1);
    });

    test('should cleanup temp file and throw error if AI crashes', async () => {
      const options = { job: 'remove-bg', format: 'webp' };
      
      // Force the AI model to throw an error for this specific test
      removeBackground.mockRejectedValueOnce(new Error('AI model missing'));

      await expect(applyTransformations(dummyBuffer, options)).rejects.toThrow('Local AI failure: AI model missing');

      expect(fs.unlink).toHaveBeenCalledTimes(1);
      expect(console.error).toHaveBeenCalledWith(
        "❌ Background Removal Error Details:", 
        expect.any(Error)
      );
    });
  });
});