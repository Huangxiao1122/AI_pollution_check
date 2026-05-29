import { runDetectorProcess } from './detector-process.js';

export function runMultimodalLocalDetector({ pythonBin, pythonScript, mode, inputPath, taskId, outputDir, inlineText, timeoutMs }) {
  const args = [pythonScript, '--mode', mode, '--task-id', taskId, '--output-dir', outputDir];

  if (inputPath) {
    args.push('--input', inputPath);
  }

  if (inlineText) {
    args.push('--inline-text', inlineText);
  }

  return runDetectorProcess({
    command: pythonBin,
    args,
    timeoutMs
  });
}
