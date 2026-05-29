import { spawn } from 'node:child_process';

function timeoutMessage(timeoutMs) {
  const minutes = Math.max(1, Math.round(timeoutMs / 60000));
  return `Runtime error: 检测超过 ${minutes} 分钟，已自动停止。首次下载模型可能较慢，请确认模型已下载完成后重试，或调大 DETECTOR_TIMEOUT_MS。`;
}

function extractMissingModule(stderr) {
  const match = stderr.match(/No module named ['"]([^'"]+)['"]/i);
  return match?.[1] || '';
}

export function formatDetectorError(stderr, fallback = 'Runtime error: 检测程序运行失败。') {
  const text = String(stderr || '').trim();
  if (!text) {
    return fallback;
  }

  const lower = text.toLowerCase();
  if (lower.includes('unidentifiedimageerror') || lower.includes('cannot identify image file')) {
    return '格式不支持：当前文件不是有效图片，请确认检测类型和文件格式是否匹配。';
  }

  if (
    lower.includes('format not recognised') ||
    lower.includes('nobackenderror') ||
    lower.includes('unable to decode audio')
  ) {
    return '格式不支持：当前音频无法解码，请尝试转换为 wav 或 mp3 后重试。';
  }

  if (lower.includes('invalid docx') || lower.includes('unable to parse docx')) {
    return '格式不支持：无法解析该 docx，请确认文件未损坏且不是旧版 doc 格式。';
  }

  if (lower.includes('modulenotfounderror')) {
    const moduleName = extractMissingModule(text);
    return `Runtime error: Python 依赖缺失${moduleName ? `：${moduleName}` : ''}。请在启动器中点击“安装 Python 依赖”。`;
  }

  if (
    lower.includes('failed to import') ||
    lower.includes('from_pretrained') ||
    lower.includes('transformers') ||
    lower.includes('model type')
  ) {
    return 'Runtime error: 模型加载失败或模型不兼容，请确认模型已下载完成并重试。';
  }

  if (lower.includes('cuda out of memory') || lower.includes('outofmemoryerror')) {
    return 'Runtime error: 内存或显存不足，请换小一点的文件后重试。';
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith('File "') && !line.startsWith('Traceback '));
  const lastLine = lines.at(-1);
  if (!lastLine) {
    return fallback;
  }

  return `Runtime error: ${lastLine.slice(0, 180)}`;
}

export function runDetectorProcess({ command, args, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Process may already be closed.
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Runtime error: 无法启动检测程序：${error.message}`));
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(timeoutMessage(timeoutMs)));
        return;
      }

      if (code !== 0) {
        reject(new Error(formatDetectorError(stderr, `Runtime error: 检测程序异常退出，退出码 ${code}。`)));
        return;
      }

      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('Runtime error: 检测结果解析失败，请重试。'));
      }
    });
  });
}
