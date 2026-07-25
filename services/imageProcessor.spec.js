// imageProcessor.spec.js
const { applyTransformations } = require('./imageProcessor');
const sharp = require('sharp');
const { removeBackground } = require('@imgly/background-removal-node');
const fs = require('fs').promises;
const os = require('os');

// 1. Mock 'sharp' with a chainable API
const mockSharpPipeline = {
  resize: jest.fn().mockReturnThis(),
  grayscale: jest.fn().mockReturnThis(),
  blur: jest.fn().mockReturnThis(),
  toFormat: jest.fn().mockReturnThis(),
  toBuffer: jest.fn().mockResolvedValue(Buffer.from('mock-processed-buffer'))
};
jest.mock('sharp', () => jest.fn(() => mockSharpPipeline));

// 2. Mock '@imgly/background-removal-node'
jest.mock('@imgly/background-removal-node', () => ({
  removeBackground: jest.fn()
}));

// 3. Mock Node Core Modules (fs, os, path)
jest.mock('fs', () => ({
  promises: {
    writeFile: jest.fn().mockResolvedValue(),
    unlink: jest.fn().mockResolvedValue()
  }
}));

jest.mock('os', () => ({
  tmpdir: jest.fn(() => '/mock/tmpdir')
}));

describe('Image Processor Spec', () => {
  const initialBuffer = Buffer.from('mock-initial-buffer');

  beforeEach(() => {
    jest.clearAllMocks();
    // Suppress console logs/errors to keep the test output clean
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('Standard Transformations', () => {
    test('should apply default format (avif) if no filters or resizes are provided', async () => {
      const options = { format: 'avif' };
      
      const result = await applyTransformations(initialBuffer, options);

      expect(sharp).toHaveBeenCalledWith(initialBuffer);
      expect(mockSharpPipeline.toFormat).toHaveBeenCalledWith('avif', { quality: 80 });
      expect(mockSharpPipeline.toBuffer).toHaveBeenCalledTimes(1);
      expect(result).toEqual(Buffer.from('mock-processed-buffer'));
    });

    test('should force format to "png" if "jpeg" or "jpg" is requested (transparency protection)', async () => {
      const options = { format: 'jpeg' };
      await applyTransformations(initialBuffer, options);
      expect(mockSharpPipeline.toFormat).toHaveBeenCalledWith('png', { quality: 80 });

      const optionsJpg = { format: 'jpg' };
      await applyTransformations(initialBuffer, optionsJpg);
      expect(mockSharpPipeline.toFormat).toHaveBeenCalledWith('png', { quality: 80 });
    });

    test('should apply resizing if width or height is provided', async () => {
      const options = { width: 500, height: 500, format: 'webp' };
      await applyTransformations(initialBuffer, options);

      expect(mockSharpPipeline.resize).toHaveBeenCalledWith({
        width: 500,
        height: 500,
        fit: 'cover',
        withoutEnlargement: true
      });
    });

    test('should apply grayscale filter', async () => {
      const options = { filter: 'grayscale', format: 'webp' };
      await applyTransformations(initialBuffer, options);
      expect(mockSharpPipeline.grayscale).toHaveBeenCalledTimes(1);
      expect(mockSharpPipeline.blur).not.toHaveBeenCalled();
    });

    test('should apply blur filter', async () => {
      const options = { filter: 'blur', format: 'webp' };
      await applyTransformations(initialBuffer, options);
      expect(mockSharpPipeline.blur).toHaveBeenCalledWith(5);
      expect(mockSharpPipeline.grayscale).not.toHaveBeenCalled();
    });
  });

  describe('Background Removal (executeBackgroundRemoval)', () => {
    // Helper to create a fake ArrayBuffer for the Blob mock
    const createFakeArrayBuffer = () => {
      const buffer = Buffer.from('transparent-bg-image');
      return Promise.resolve(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    };

    beforeEach(() => {
      removeBackground.mockResolvedValue({
        arrayBuffer: jest.fn().mockImplementation(createFakeArrayBuffer)
      });
    });

    test('should successfully remove background and clean up temp files', async () => {
      const options = { job: 'remove-bg', format: 'png' };
      
      await applyTransformations(initialBuffer, options);

      // 1. Verify sharp was called twice (once initially, once after AI processing)
      expect(sharp).toHaveBeenCalledTimes(2);

      // 2. Verify file was written to the OS temp directory
      expect(fs.writeFile).toHaveBeenCalledWith(
        expect.stringContaining('/mock/tmpdir/temp-bg-'), 
        initialBuffer
      );

      // 3. Verify the AI model was called with a file:// protocol URL
      expect(removeBackground).toHaveBeenCalledWith(
        expect.stringMatching(/^file:\/\/\/.*temp-bg-.*\.png$/),
        expect.objectContaining({
          publicPath: expect.stringMatching(/^file:\/\/\/.*dist\/$/)
        })
      );

      // 4. Verify the temp file was safely deleted
      expect(fs.unlink).toHaveBeenCalledWith(expect.stringContaining('temp-bg-'));
    });

    test('should delete temp file and throw error if AI processing fails', async () => {
      removeBackground.mockRejectedValueOnce(new Error('CUDA Out of Memory'));
      const options = { job: 'remove-bg', format: 'png' };

      await expect(applyTransformations(initialBuffer, options)).rejects.toThrow('Local AI failure: CUDA Out of Memory');

      // Verify fs.unlink was STILL called even though the AI crashed (cleanup protection)
      expect(fs.unlink).toHaveBeenCalledWith(expect.stringContaining('temp-bg-'));
      expect(console.error).toHaveBeenCalledWith('❌ Background Removal Error Details:', expect.any(Error));
    });
  });
});