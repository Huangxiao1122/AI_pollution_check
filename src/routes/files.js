import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config/index.js';
import { ensureDir } from '../utils/fs.js';

export async function fileRoutes(fastify) {
  fastify.post('/api/v1/files/upload', async function (request, reply) {
    const part = await request.file();
    if (!part) {
      return reply.code(400).send({ message: 'No file uploaded.' });
    }

    const fileId = randomUUID();
    const ext = path.extname(part.filename || '') || '.bin';
    const safeName = `${fileId}${ext}`;
    ensureDir(config.uploadDir);
    const targetPath = path.join(config.uploadDir, safeName);

    await new Promise((resolve, reject) => {
      const writeStream = fs.createWriteStream(targetPath);
      part.file.pipe(writeStream);
      part.file.on('error', reject);
      writeStream.on('error', reject);
      writeStream.on('finish', resolve);
    });

    return {
      file_id: fileId,
      original_name: part.filename,
      mime_type: part.mimetype,
      file_path: targetPath,
      public_url: `/static/uploads/${safeName}`
    };
  });
}