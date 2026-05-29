import { runDetectorProcess } from './detector-process.js';

export function runLocalDetector({ pythonBin, pythonScript, inputPath, taskId, outputDir, timeoutMs }) {
  return runDetectorProcess({
    command: pythonBin,
    args: [pythonScript, '--input', inputPath, '--task-id', taskId, '--output-dir', outputDir],
    timeoutMs
  });
}
