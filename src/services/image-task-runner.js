import path from 'node:path';
import { config } from '../config/index.js';
import { ensureDir, writeJson } from '../utils/fs.js';
import { updateTask } from './task-store.js';
import { runLocalDetector } from './image-detector-local.js';
import { runTextinDetector } from './image-detector-textin.js';

export async function runImageTask(task) {
  updateTask(task.task_id, { status: 'running' });

  const taskEvidenceDir = path.join(config.evidenceDir, task.task_id);
  ensureDir(taskEvidenceDir);

  try {
    let result;
    if (config.imageProvider === 'textin' && config.textinAppId && config.textinSecretCode) {
      const textinResult = await runTextinDetector({
        inputPath: task.file_path,
        appId: config.textinAppId,
        secretCode: config.textinSecretCode
      });

      result = {
        task_id: task.task_id,
        data_type: 'image',
        detect_mode: task.detect_mode,
        engine: 'textin',
        status: 'succeeded',
        summary: 'The request was executed by the TextIn manipulation detection API.',
        raw_provider_result: textinResult,
        risk_score: null,
        is_tampered: null,
        tamper_regions: [],
        evidence: [],
        report_path: null,
        created_at: new Date().toISOString()
      };
    } else {
      result = await runLocalDetector({
        pythonBin: config.pythonBin,
        pythonScript: config.pythonScript,
        inputPath: task.file_path,
        taskId: task.task_id,
        outputDir: taskEvidenceDir,
        timeoutMs: config.detectorTimeoutMs
      });
      result.engine = 'local-ela';
    }

    const reportPath = path.join(config.reportDir, `${task.task_id}.json`);
    writeJson(reportPath, result);

    updateTask(task.task_id, {
      status: 'succeeded',
      risk_score: result.risk_score,
      result_path: reportPath,
      result,
      report_path: reportPath
    });
  } catch (error) {
    updateTask(task.task_id, {
      status: 'failed',
      error_message: error.message
    });
  }
}
