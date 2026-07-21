const sharp = require('sharp');
const { removeBackground } = require('@imgly/background-removal-node');
const path = require('path');
const fs = require('fs').promises;
const os = require('os'); 

// Helper function to safely convert Windows/Mac paths to valid file:// URLs
const toFileUrl = (filePath) => {
  // Replace Windows backslashes with forward slashes and ensure it starts with a slash
  const cleanPath = filePath.replace(/\\/g, '/').replace(/^\/?/, '');
  return `file:///${cleanPath}`;
};

const executeBackgroundRemoval = async (imageBuffer) => {
  console.log('Running local AI background removal...');
  
  // Create a temporary file path on your hard drive
  const tempFileName = `temp-bg-${Date.now()}.png`;
  const tempFilePath = path.join(os.tmpdir(), tempFileName);

  try {
    // 1. Write the pre-processed PNG buffer directly to the hard drive
    await fs.writeFile(tempFilePath, imageBuffer);

    // 2. Set up the local models path using our safe string builder
    const modelDir = path.resolve(process.cwd(), 'node_modules/@imgly/background-removal-node/dist/');
    const safePublicPath = toFileUrl(modelDir) + '/'; 

    const config = {
      publicPath: safePublicPath
    };

    // 3. Pass the safe file URL to the AI
    const fileUrl = toFileUrl(tempFilePath);
    const resultBlob = await removeBackground(fileUrl, config);
    
    // 4. Convert AI result back to Buffer
    const arrayBuffer = await resultBlob.arrayBuffer();
    const finalBuffer = Buffer.from(arrayBuffer);

    // 5. Delete the temporary file to keep your server clean
    await fs.unlink(tempFilePath).catch(() => {});

    return finalBuffer;

  } catch (error) {
    // Ensure we clean up the temp file even if the AI fails
    await fs.unlink(tempFilePath).catch(() => {});
    
    console.error("❌ Background Removal Error Details:", error);
    throw new Error(`Local AI failure: ${error.message}`);
  }
};

const applyTransformations = async (buffer, options) => {
  let pipeline = sharp(buffer);
  let processedBuffer = buffer;

  // Apply job: Background removal BEFORE filters
  if (options.job === 'remove-bg') {
    processedBuffer = await executeBackgroundRemoval(buffer);
    
    // We have to re-initialize Sharp with the new transparent buffer
    pipeline = sharp(processedBuffer);
  }
    console.log('Running local AI resizing...');
  // Apply resizing
  if (options.width || options.height) {
    pipeline = pipeline.resize({ 
      width: options.width, 
      height: options.height, 
      fit: 'cover', 
      withoutEnlargement: true 
    });
  }

  // Apply visual filters
  if (options.filter === 'grayscale') {
    pipeline = pipeline.grayscale();
  } else if (options.filter === 'blur') {
    pipeline = pipeline.blur(5); 
  }

  // IMPORTANT: Ensure the format supports transparency (like avif, webp, or png)
  const format = options.format === 'jpeg' || options.format === 'jpg' ? 'png' : options.format;
    console.log('Running local AI success...');
  return await pipeline.toFormat(format, { quality: 80 }).toBuffer();
};

module.exports = { applyTransformations };