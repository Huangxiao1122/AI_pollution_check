import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import { config } from './config/index.js';
import { ensureDir } from './utils/fs.js';
import { fileRoutes } from './routes/files.js';
import { taskRoutes } from './routes/tasks.js';
import { placeholderRoutes } from './routes/placeholders.js';

const app = Fastify({ logger: false });

ensureDir(config.storageDir);
ensureDir(config.uploadDir);
ensureDir(config.evidenceDir);
ensureDir(config.reportDir);
ensureDir(config.publicDir);

await app.register(cors, { origin: true });
await app.register(multipart);
await app.register(fastifyStatic, {
  root: config.publicDir,
  prefix: '/'
});
await app.register(fastifyStatic, {
  root: config.storageDir,
  prefix: '/static/',
  decorateReply: false
});

app.get('/api/v1/health', async function () {
  return {
    status: 'ok',
    image_provider: config.imageProvider,
    python_bin: config.pythonBin,
    detector_timeout_ms: config.detectorTimeoutMs
  };
});

await app.register(fileRoutes);
await app.register(taskRoutes);
await app.register(placeholderRoutes);

app.listen({ host: config.host, port: config.port }).then(() => {
  console.log(`Server started at http://${config.host}:${config.port}`);
});
