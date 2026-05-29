import fs from 'node:fs';

export async function runTextinDetector({ inputPath, appId, secretCode }) {
  const buffer = fs.readFileSync(inputPath);
  const response = await fetch('https://api.textin.com/ai/service/v1/manipulation_detection', {
    method: 'POST',
    headers: {
      'x-ti-app-id': appId,
      'x-ti-secret-code': secretCode,
      'Content-Type': 'application/octet-stream'
    },
    body: buffer
  });

  if (!response.ok) {
    throw new Error(`TextIn request failed with status ${response.status}`);
  }

  return response.json();
}
