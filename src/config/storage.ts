import { v2 as cloudinary } from 'cloudinary';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { env } from './env.js';

const hasCloudinary = Boolean(
  env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret
);

if (hasCloudinary) {
  cloudinary.config({
    cloud_name: env.cloudinaryCloudName,
    api_key: env.cloudinaryApiKey,
    api_secret: env.cloudinaryApiSecret,
  });
  console.log('[Storage] Cloudinary configured.');
} else {
  console.log('[Storage] Cloudinary not configured — using local /uploads fallback.');
}

export const uploadsDir = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
});

export async function uploadFile(file: Express.Multer.File): Promise<{ url: string; fileName: string; mimeType: string }> {
  if (hasCloudinary) {
    const result = await new Promise<{ secure_url: string }>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: 'promopartners', resource_type: 'auto' },
        (error, res) => {
          if (error || !res) return reject(error || new Error('Upload failed'));
          resolve(res);
        }
      );
      stream.end(file.buffer);
    });

    return {
      url: result.secure_url,
      fileName: file.originalname,
      mimeType: file.mimetype,
    };
  }

  // Local disk fallback for development
  const safeName = `${Date.now()}-${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const targetPath = path.join(uploadsDir, safeName);
  await fs.promises.writeFile(targetPath, file.buffer);

  return {
    url: `/uploads/${safeName}`,
    fileName: file.originalname,
    mimeType: file.mimetype,
  };
}
