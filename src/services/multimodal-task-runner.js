import path from 'node:path';
import fs from 'node:fs';
import { config } from '../config/index.js';
import { ensureDir, writeJson } from '../utils/fs.js';
import { updateTask } from './task-store.js';
import { runLocalDetector } from './image-detector-local.js';
import { runMultimodalLocalDetector } from './multimodal-detector-local.js';

function normalizeResult(task, rawResult) {
  return {
    task_id: task.task_id,
    data_type: rawResult.data_type,
    detect_mode: rawResult.detect_mode,
    status: 'succeeded',
    summary: rawResult.summary,
    risk_score: rawResult.risk_score,
    is_tampered: rawResult.is_tampered,
    tamper_regions: rawResult.tamper_regions || [],
    evidence: rawResult.evidence || [],
    evidence_path: rawResult.evidence_path || null,
    report_path: null,
    details: rawResult.details || null,
    created_at: new Date().toISOString()
  };
}

async function finalizeSuccessfulTask(task, result) {
  const reportPath = path.join(config.reportDir, `${task.task_id}.json`);
  writeJson(reportPath, result);

  updateTask(task.task_id, {
    status: 'succeeded',
    risk_score: result.risk_score,
    result_path: reportPath,
    result,
    report_path: reportPath
  });
}

function buildDocumentImageResult(task, rawResult) {
  return {
    task_id: task.task_id,
    data_type: 'document_image',
    detect_mode: 'document_tamper_localization',
    status: 'succeeded',
    summary: 'The current implementation reuses the local ELA-based localization engine on document images to estimate suspicious edited regions.',
    risk_score: rawResult.risk_score,
    is_tampered: rawResult.is_tampered,
    tamper_regions: rawResult.tamper_regions || [],
    evidence: rawResult.evidence || [],
    evidence_path: rawResult.evidence_path || null,
    report_path: null,
    details: {
      engine: 'local-ela-document'
    },
    created_at: new Date().toISOString()
  };
}

async function runGenericTask(task, mode) {
  updateTask(task.task_id, { status: 'running' });

  const taskEvidenceDir = path.join(config.evidenceDir, task.task_id);
  ensureDir(taskEvidenceDir);

  try {
    const rawResult = await runMultimodalLocalDetector({
      pythonBin: config.pythonBin,
      pythonScript: config.multimodalPythonScript,
      mode,
      inputPath: task.file_path || null,
      taskId: task.task_id,
      outputDir: taskEvidenceDir,
      inlineText: task.inline_text || '',
      timeoutMs: config.detectorTimeoutMs
    });

    await finalizeSuccessfulTask(task, normalizeResult(task, rawResult));
  } catch (error) {
    updateTask(task.task_id, {
      status: 'failed',
      error_message: error.message
    });
  }
}

export async function runFaceTask(task) {
  return runGenericTask(task, 'face');
}

export async function runAudioTask(task) {
  return runGenericTask(task, 'audio');
}

export async function runVideoTask(task) {
  return runGenericTask(task, 'video');
}

export async function runTextTask(task) {
  return runGenericTask(task, 'text');
}

export async function runCodeTask(task) {
  return runGenericTask(task, 'code');
}

export async function runDocumentImageTask(task) {
  updateTask(task.task_id, { status: 'running' });

  const taskEvidenceDir = path.join(config.evidenceDir, task.task_id);
  ensureDir(taskEvidenceDir);

  try {
    const rawResult = await runLocalDetector({
      pythonBin: config.pythonBin,
      pythonScript: config.pythonScript,
      inputPath: task.file_path,
      taskId: task.task_id,
      outputDir: taskEvidenceDir,
      timeoutMs: config.detectorTimeoutMs
    });

    await finalizeSuccessfulTask(task, buildDocumentImageResult(task, rawResult));
  } catch (error) {
    updateTask(task.task_id, {
      status: 'failed',
      error_message: error.message
    });
  }
}

export function loadInlineTextFromFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  return buffer.toString('utf-8');
}
