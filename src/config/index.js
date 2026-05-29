import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../..');
const bundledPython = process.platform === 'win32'
  ? path.join(rootDir, 'runtime', 'python', 'python.exe')
  : path.join(rootDir, 'runtime', 'python', 'bin', 'python');
const venvPython = process.platform === 'win32'
  ? path.join(rootDir, '.venv', 'Scripts', 'python.exe')
  : path.join(rootDir, '.venv', 'bin', 'python');

function resolvePythonBin() {
  if (process.env.PYTHON_BIN) {
    return process.env.PYTHON_BIN;
  }

  if (fs.existsSync(bundledPython)) {
    return bundledPython;
  }

  if (fs.existsSync(venvPython)) {
    return venvPython;
  }

  return 'python';
}

export const config = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 3000),
  imageProvider: process.env.IMAGE_PROVIDER || 'local',
  textinAppId: process.env.TEXTIN_APP_ID || '',
  textinSecretCode: process.env.TEXTIN_SECRET_CODE || '',
  faceModelId: process.env.FACE_MODEL_ID || 'prithivMLmods/deepfake-detector-model-v1',
  audioModelId: process.env.AUDIO_MODEL_ID || 'Hemgg/Deepfake-audio-detection',
  textEnModelId: process.env.TEXT_EN_MODEL_ID || 'fakespot-ai/roberta-base-ai-text-detection-v1',
  textZhModelId: process.env.TEXT_ZH_MODEL_ID || 'Hello-SimpleAI/chatgpt-detector-roberta-chinese',
  codeModelId: process.env.CODE_MODEL_ID || 'project-droid/DroidDetect-Base',
  hfCacheDir: process.env.HF_CACHE_DIR || path.join(rootDir, '.hf_cache'),
  detectorTimeoutMs: Number(process.env.DETECTOR_TIMEOUT_MS || 300000),
  rootDir,
  publicDir: path.join(rootDir, 'public'),
  storageDir: path.join(rootDir, 'storage'),
  uploadDir: path.join(rootDir, 'storage', 'uploads'),
  evidenceDir: path.join(rootDir, 'storage', 'evidence'),
  reportDir: path.join(rootDir, 'storage', 'reports'),
  bundledPython,
  venvPython,
  pythonBin: resolvePythonBin(),
  pythonScript: path.join(rootDir, 'python', 'image_tamper_detector.py'),
  multimodalPythonScript: path.join(rootDir, 'python', 'multimodal_tamper_detector.py')
};
