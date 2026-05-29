import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createTask, getTask, listTasks, updateTask } from '../services/task-store.js';
import { runImageTask } from '../services/image-task-runner.js';
import {
  loadInlineTextFromFile,
  runAudioTask,
  runCodeTask,
  runDocumentImageTask,
  runFaceTask,
  runTextTask,
  runVideoTask
} from '../services/multimodal-task-runner.js';

function buildBaseTask({ taskId, dataType, detectMode, filePath, originalName, inlineText }) {
  return createTask({
    task_id: taskId,
    data_type: dataType,
    detect_mode: detectMode,
    status: 'queued',
    risk_score: null,
    tamper_region: null,
    evidence_path: null,
    report_path: null,
    file_path: filePath || null,
    inline_text: inlineText || null,
    original_name: originalName || (filePath ? path.basename(filePath) : `${dataType}.txt`),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  });
}

function queueTask(task, runner) {
  setImmediate(() => {
    runner(task);
  });
}

function requireFilePath(reply, filePath) {
  if (!filePath) {
    reply.code(400).send({ message: 'file_path is required.' });
    return false;
  }
  return true;
}

function requireAllowedFile(reply, { filePath, originalName, allowedExtensions, label }) {
  const sourceName = originalName || filePath || '';
  const ext = path.extname(sourceName).toLowerCase();
  if (!allowedExtensions.includes(ext)) {
    reply.code(400).send({
      message: `${label} file type is not supported. Allowed extensions: ${allowedExtensions.join(', ')}.`
    });
    return false;
  }
  return true;
}

function resolveInlineText(requestBody) {
  const directText = requestBody?.text || requestBody?.code || '';
  if (directText) {
    return directText;
  }
  if (requestBody?.file_path) {
    return loadInlineTextFromFile(requestBody.file_path);
  }
  return '';
}

function resolveDirectText(requestBody) {
  return requestBody?.text || '';
}

export async function taskRoutes(fastify) {
  fastify.get('/api/v1/tasks', async function () {
    return { items: listTasks() };
  });

  fastify.post('/api/v1/tasks/image-detect', async function (request, reply) {
    const { file_path, original_name, detect_mode = 'tamper_localization' } = request.body || {};
    if (!requireFilePath(reply, file_path)) {
      return;
    }
    if (!requireAllowedFile(reply, {
      filePath: file_path,
      originalName: original_name,
      allowedExtensions: ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tif', '.tiff'],
      label: 'Image'
    })) {
      return;
    }

    const taskId = randomUUID();
    const task = createTask({
      task_id: taskId,
      data_type: 'image',
      detect_mode,
      status: 'queued',
      risk_score: null,
      tamper_region: null,
      evidence_path: null,
      report_path: null,
      file_path,
      original_name: original_name || path.basename(file_path),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });

    queueTask(task, runImageTask);
    return reply.code(202).send(task);
  });

  fastify.post('/api/v1/tasks/face-detect', async function (request, reply) {
    const { file_path, original_name } = request.body || {};
    if (!requireFilePath(reply, file_path)) {
      return;
    }
    if (!requireAllowedFile(reply, {
      filePath: file_path,
      originalName: original_name,
      allowedExtensions: ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tif', '.tiff'],
      label: 'Face image'
    })) {
      return;
    }
    const task = buildBaseTask({
      taskId: randomUUID(),
      dataType: 'face',
      detectMode: 'face_ai_tamper_detection',
      filePath: file_path,
      originalName: original_name
    });
    queueTask(task, runFaceTask);
    return reply.code(202).send(task);
  });

  fastify.post('/api/v1/tasks/audio-detect', async function (request, reply) {
    const { file_path, original_name } = request.body || {};
    if (!requireFilePath(reply, file_path)) {
      return;
    }
    if (!requireAllowedFile(reply, {
      filePath: file_path,
      originalName: original_name,
      allowedExtensions: ['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.wma'],
      label: 'Audio'
    })) {
      return;
    }
    const task = buildBaseTask({
      taskId: randomUUID(),
      dataType: 'audio',
      detectMode: 'audio_ai_tamper_detection',
      filePath: file_path,
      originalName: original_name
    });
    queueTask(task, runAudioTask);
    return reply.code(202).send(task);
  });

  fastify.post('/api/v1/tasks/video-detect', async function (request, reply) {
    const { file_path, original_name } = request.body || {};
    if (!requireFilePath(reply, file_path)) {
      return;
    }
    if (!requireAllowedFile(reply, {
      filePath: file_path,
      originalName: original_name,
      allowedExtensions: ['.mp4', '.mov', '.avi', '.mkv', '.webm'],
      label: 'Video'
    })) {
      return;
    }
    const task = buildBaseTask({
      taskId: randomUUID(),
      dataType: 'video',
      detectMode: 'video_ai_tamper_detection',
      filePath: file_path,
      originalName: original_name
    });
    queueTask(task, runVideoTask);
    return reply.code(202).send(task);
  });

  fastify.post('/api/v1/tasks/document-image-detect', async function (request, reply) {
    const { file_path, original_name } = request.body || {};
    if (!requireFilePath(reply, file_path)) {
      return;
    }
    if (!requireAllowedFile(reply, {
      filePath: file_path,
      originalName: original_name,
      allowedExtensions: ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tif', '.tiff'],
      label: 'Document image'
    })) {
      return;
    }
    const task = buildBaseTask({
      taskId: randomUUID(),
      dataType: 'document_image',
      detectMode: 'document_tamper_localization',
      filePath: file_path,
      originalName: original_name
    });
    queueTask(task, runDocumentImageTask);
    return reply.code(202).send(task);
  });

  fastify.post('/api/v1/tasks/text-detect', async function (request, reply) {
    const inlineText = resolveDirectText(request.body || {});
    const filePath = request.body?.file_path || null;
    if (!inlineText && !filePath) {
      return reply.code(400).send({ message: 'text or file_path is required.' });
    }
    if (filePath && !requireAllowedFile(reply, {
      filePath,
      originalName: request.body?.original_name,
      allowedExtensions: ['.txt', '.md', '.csv', '.json', '.html', '.htm', '.xml', '.docx'],
      label: 'Text'
    })) {
      return;
    }
    const task = buildBaseTask({
      taskId: randomUUID(),
      dataType: 'text',
      detectMode: 'text_ai_tamper_detection',
      filePath,
      originalName: request.body?.original_name,
      inlineText
    });
    queueTask(task, runTextTask);
    return reply.code(202).send(task);
  });

  fastify.post('/api/v1/tasks/code-detect', async function (request, reply) {
    const inlineText = resolveInlineText(request.body || {});
    if (!inlineText) {
      return reply.code(400).send({ message: 'code or file_path is required.' });
    }
    const task = buildBaseTask({
      taskId: randomUUID(),
      dataType: 'code',
      detectMode: 'code_ai_tamper_detection',
      filePath: request.body?.file_path || null,
      originalName: request.body?.original_name,
      inlineText
    });
    queueTask(task, runCodeTask);
    return reply.code(202).send(task);
  });

  fastify.get('/api/v1/tasks/:taskId', async function (request, reply) {
    const task = getTask(request.params.taskId);
    if (!task) {
      return reply.code(404).send({ message: 'Task not found.' });
    }
    return task;
  });

  fastify.get('/api/v1/tasks/:taskId/result', async function (request, reply) {
    const task = getTask(request.params.taskId);
    if (!task) {
      return reply.code(404).send({ message: 'Task not found.' });
    }
    return {
      task_id: task.task_id,
      status: task.status,
      result: task.result || null,
      error_message: task.error_message || null
    };
  });

  fastify.post('/api/v1/tasks/:taskId/review', async function (request, reply) {
    const task = getTask(request.params.taskId);
    if (!task) {
      return reply.code(404).send({ message: 'Task not found.' });
    }
    const { review_status, review_comment } = request.body || {};
    const next = updateTask(task.task_id, {
      review_status: review_status || 'reviewed',
      review_comment: review_comment || ''
    });
    return next;
  });
}
