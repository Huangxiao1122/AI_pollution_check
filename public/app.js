const API = '/api/v1';

const endpointByMode = {
  image: '/tasks/image-detect',
  face: '/tasks/face-detect',
  document_image: '/tasks/document-image-detect',
  audio: '/tasks/audio-detect',
  video: '/tasks/video-detect',
  text: '/tasks/text-detect',
  code: '/tasks/code-detect'
};

const fileHints = {
  image: '请选择 jpg、png 等图片文件。',
  face: '请选择包含人脸的图片文件。',
  document_image: '请选择文档截图、扫描件或证照图片。',
  audio: '请选择 wav、mp3、m4a 等音频文件。',
  video: '请选择 mp4、mov、avi 等视频文件。',
  text: '可直接粘贴文本，也可以上传 txt 文件。',
  code: '可直接粘贴代码，也可以上传源码文件。'
};

const fileAcceptByMode = {
  image: '.jpg,.jpeg,.png,.bmp,.webp,.tif,.tiff',
  face: '.jpg,.jpeg,.png,.bmp,.webp,.tif,.tiff',
  document_image: '.jpg,.jpeg,.png,.bmp,.webp,.tif,.tiff',
  audio: '.wav,.mp3,.m4a,.aac,.flac,.ogg,.wma',
  video: '.mp4,.mov,.avi,.mkv,.webm',
  text: '.txt,.md,.csv,.json,.html,.htm,.xml,.docx',
  code: '.js,.ts,.jsx,.tsx,.py,.java,.c,.cpp,.cs,.go,.rs,.php,.rb,.swift,.kt,.sql,.sh,.html,.css'
};

const typeLabels = {
  image: '图片篡改',
  face: '人脸伪造',
  document_image: '文档图片',
  audio: '音频检测',
  video: '视频检测',
  text: '文本检测',
  code: '代码检测'
};

const state = {
  activeTaskId: null,
  pollTimer: null,
  submitting: false,
  lastFailureTaskId: null
};

const els = {
  healthBadge: document.querySelector('#healthBadge'),
  modeGrid: document.querySelector('#modeGrid'),
  detectForm: document.querySelector('#detectForm'),
  fileField: document.querySelector('#fileField'),
  fileInput: document.querySelector('#fileInput'),
  fileHint: document.querySelector('#fileHint'),
  textField: document.querySelector('#textField'),
  inlineText: document.querySelector('#inlineText'),
  submitButton: document.querySelector('#submitButton'),
  clearButton: document.querySelector('#clearButton'),
  refreshTasksButton: document.querySelector('#refreshTasksButton'),
  statusPill: document.querySelector('#statusPill'),
  emptyState: document.querySelector('#emptyState'),
  resultContent: document.querySelector('#resultContent'),
  scoreRing: document.querySelector('#scoreRing'),
  scoreValue: document.querySelector('#scoreValue'),
  judgementText: document.querySelector('#judgementText'),
  summaryText: document.querySelector('#summaryText'),
  taskIdText: document.querySelector('#taskIdText'),
  typeText: document.querySelector('#typeText'),
  regionsText: document.querySelector('#regionsText'),
  updatedText: document.querySelector('#updatedText'),
  evidenceWrap: document.querySelector('#evidenceWrap'),
  evidenceImage: document.querySelector('#evidenceImage'),
  evidenceLink: document.querySelector('#evidenceLink'),
  rawJson: document.querySelector('#rawJson'),
  taskTableBody: document.querySelector('#taskTableBody'),
  taskCount: document.querySelector('#taskCount'),
  toast: document.querySelector('#toast')
};

function selectedMode() {
  return document.querySelector('input[name="mode"]:checked').value;
}

function isTextMode(mode) {
  return mode === 'text' || mode === 'code';
}

function getFileExtension(fileName) {
  const dotIndex = fileName.lastIndexOf('.');
  return dotIndex >= 0 ? fileName.slice(dotIndex).toLowerCase() : '';
}

function setLoading(isLoading) {
  state.submitting = isLoading;
  els.submitButton.disabled = isLoading;
  els.submitButton.querySelector('span').textContent = isLoading ? '提交中...' : '开始检测';
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

function showFailureDialog(message) {
  window.alert(message);
}

function formatDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value));
}

function toPercent(score) {
  if (typeof score !== 'number' || Number.isNaN(score)) return 0;
  return Math.max(0, Math.min(100, Math.round(score * 100)));
}

function riskColor(score) {
  if (score >= 0.5) return 'var(--danger)';
  if (score >= 0.2) return 'var(--warn)';
  return 'var(--ok)';
}

function statusText(status) {
  const map = {
    queued: '排队中',
    running: '检测中',
    succeeded: '已完成',
    failed: '失败'
  };
  return map[status] || status || '未知';
}

function normalizeEvidenceUrl(path) {
  if (!path) return '';
  const clean = String(path).replaceAll('\\', '/');
  if (clean.startsWith('/static/')) return clean;
  const storageIndex = clean.toLowerCase().lastIndexOf('/storage/');
  if (storageIndex >= 0) {
    return `/static/${clean.slice(storageIndex + '/storage/'.length)}`;
  }
  return clean;
}

function setModeUi() {
  const mode = selectedMode();
  els.fileHint.textContent = fileHints[mode];
  els.fileInput.accept = fileAcceptByMode[mode] || '';
  els.textField.classList.toggle('hidden', !isTextMode(mode));
  els.fileField.querySelector('label').textContent = isTextMode(mode) ? '可选文件' : '检测文件';
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(data?.message || `请求失败：${response.status}`);
  }
  return data;
}

async function uploadSelectedFile() {
  const file = els.fileInput.files?.[0];
  if (!file) return null;
  const formData = new FormData();
  formData.append('file', file);
  return requestJson(`${API}/files/upload`, {
    method: 'POST',
    body: formData
  });
}

function shouldUploadFile(mode) {
  if (!isTextMode(mode)) {
    return true;
  }
  return !els.inlineText.value.trim() && Boolean(els.fileInput.files?.[0]);
}

function validateSelectedFile(mode) {
  const file = els.fileInput.files?.[0];
  if (!file) {
    return;
  }

  const allowed = (fileAcceptByMode[mode] || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const ext = getFileExtension(file.name);
  if (allowed.length && !allowed.includes(ext)) {
    throw new Error(`${typeLabels[mode]}不支持 ${ext || '无扩展名'} 文件，请选择：${allowed.join('、')}`);
  }
}

function buildTaskPayload(mode, uploadInfo) {
  if (isTextMode(mode)) {
    const inline = els.inlineText.value.trim();
    if (inline) {
      return mode === 'code' ? { code: inline } : { text: inline };
    }
  }

  if (!uploadInfo?.file_path) {
    throw new Error(isTextMode(mode) ? '请粘贴内容或上传文件。' : '请选择要检测的文件。');
  }

  return {
    file_path: uploadInfo.file_path,
    original_name: uploadInfo.original_name
  };
}

function showPendingTask(task) {
  els.emptyState.classList.add('hidden');
  els.resultContent.classList.remove('hidden');
  els.statusPill.textContent = statusText(task.status);
  els.statusPill.className = `status-pill ${task.status || ''}`;
  els.scoreRing.style.setProperty('--score', 0);
  els.scoreRing.style.setProperty('--risk-color', 'var(--accent)');
  els.scoreValue.textContent = '0%';
  els.judgementText.textContent = '任务已提交';
  els.summaryText.textContent = '检测正在后台运行，完成后会自动刷新结果。';
  els.taskIdText.textContent = task.task_id;
  els.typeText.textContent = typeLabels[task.data_type] || task.data_type || '-';
  els.regionsText.textContent = '-';
  els.updatedText.textContent = formatDate(task.updated_at || task.created_at);
  els.evidenceWrap.classList.add('hidden');
  els.rawJson.textContent = JSON.stringify(task, null, 2);
}

function renderResult(taskResult) {
  const result = taskResult.result;
  const status = taskResult.status;
  els.emptyState.classList.add('hidden');
  els.resultContent.classList.remove('hidden');
  els.statusPill.textContent = statusText(status);
  els.statusPill.className = `status-pill ${status || ''}`;

  if (!result) {
    els.scoreRing.style.setProperty('--score', 0);
    els.scoreRing.style.setProperty('--risk-color', status === 'failed' ? 'var(--danger)' : 'var(--accent)');
    els.scoreValue.textContent = '0%';
    els.judgementText.textContent = status === 'failed' ? '检测失败' : '检测中';
    const errorMessage = taskResult.error_message || '检测任务尚未完成。';
    els.summaryText.textContent = errorMessage;
    els.taskIdText.textContent = taskResult.task_id || '-';
    els.typeText.textContent = '-';
    els.regionsText.textContent = '-';
    els.updatedText.textContent = formatDate(new Date().toISOString());
    els.evidenceWrap.classList.add('hidden');
    els.rawJson.textContent = JSON.stringify(taskResult, null, 2);
    if (status === 'failed' && state.lastFailureTaskId !== taskResult.task_id) {
      state.lastFailureTaskId = taskResult.task_id;
      showFailureDialog(errorMessage);
    }
    return;
  }

  const score = typeof result.risk_score === 'number' ? result.risk_score : 0;
  const percent = toPercent(score);
  const regions = Array.isArray(result.tamper_regions) ? result.tamper_regions : [];
  const evidence = Array.isArray(result.evidence) ? result.evidence : [];
  const primaryEvidence = result.evidence_path || evidence.find((item) => item?.path)?.path;
  const evidenceUrl = normalizeEvidenceUrl(primaryEvidence);

  els.scoreRing.style.setProperty('--score', percent);
  els.scoreRing.style.setProperty('--risk-color', riskColor(score));
  els.scoreValue.textContent = `${percent}%`;
  els.judgementText.textContent = result.is_tampered ? '疑似存在风险' : '未发现明显风险';
  els.summaryText.textContent = result.summary || '检测已完成。';
  els.taskIdText.textContent = result.task_id || taskResult.task_id || '-';
  els.typeText.textContent = typeLabels[result.data_type] || result.data_type || '-';
  els.regionsText.textContent = regions.length ? `${regions.length} 个` : '无';
  els.updatedText.textContent = formatDate(result.created_at || new Date().toISOString());
  els.rawJson.textContent = JSON.stringify(result, null, 2);

  if (evidenceUrl) {
    els.evidenceImage.src = evidenceUrl;
    els.evidenceLink.href = evidenceUrl;
    els.evidenceWrap.classList.remove('hidden');
  } else {
    els.evidenceWrap.classList.add('hidden');
  }
}

async function pollTask(taskId) {
  state.activeTaskId = taskId;
  window.clearInterval(state.pollTimer);

  const tick = async () => {
    try {
      const data = await requestJson(`${API}/tasks/${taskId}/result`);
      renderResult(data);
      await loadTasks();
      if (data.status === 'succeeded' || data.status === 'failed') {
        window.clearInterval(state.pollTimer);
      }
    } catch (error) {
      window.clearInterval(state.pollTimer);
      showToast(error.message);
    }
  };

  await tick();
  state.pollTimer = window.setInterval(tick, 1800);
}

async function submitTask(event) {
  event.preventDefault();
  if (state.submitting) return;

  const mode = selectedMode();
  setLoading(true);
  try {
    validateSelectedFile(mode);
    const uploadInfo = shouldUploadFile(mode) ? await uploadSelectedFile() : null;
    const payload = buildTaskPayload(mode, uploadInfo);
    const task = await requestJson(`${API}${endpointByMode[mode]}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    showPendingTask(task);
    await loadTasks();
    await pollTask(task.task_id);
    showToast('任务已提交，正在检测。');
  } catch (error) {
    showToast(error.message);
  } finally {
    setLoading(false);
  }
}

async function loadHealth() {
  try {
    const data = await requestJson(`${API}/health`);
    els.healthBadge.classList.remove('bad');
    els.healthBadge.classList.add('ok');
    els.healthBadge.querySelector('span:last-child').textContent = `服务正常 · ${data.image_provider}`;
  } catch {
    els.healthBadge.classList.remove('ok');
    els.healthBadge.classList.add('bad');
    els.healthBadge.querySelector('span:last-child').textContent = '服务异常';
  }
}

function taskRiskText(task) {
  if (typeof task.risk_score !== 'number') return '-';
  return `${toPercent(task.risk_score)}%`;
}

function renderTasks(items) {
  els.taskCount.textContent = `${items.length} 个任务`;
  if (!items.length) {
    els.taskTableBody.innerHTML = '<tr><td colspan="6" class="muted-cell">暂无任务</td></tr>';
    return;
  }

  els.taskTableBody.innerHTML = items.map((task) => `
    <tr>
      <td>${formatDate(task.created_at)}</td>
      <td>${typeLabels[task.data_type] || task.data_type || '-'}</td>
      <td>${escapeHtml(task.original_name || task.inline_text || '-')}</td>
      <td><span class="badge ${task.status || ''}">${statusText(task.status)}</span></td>
      <td>${taskRiskText(task)}</td>
      <td><button class="row-button" type="button" data-task-id="${task.task_id}">查看</button></td>
    </tr>
  `).join('');
}

async function loadTasks() {
  const data = await requestJson(`${API}/tasks`);
  renderTasks(data.items || []);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function clearForm() {
  els.fileInput.value = '';
  els.inlineText.value = '';
  els.emptyState.classList.remove('hidden');
  els.resultContent.classList.add('hidden');
  els.statusPill.textContent = '待提交';
  window.clearInterval(state.pollTimer);
}

els.modeGrid.addEventListener('change', setModeUi);
els.detectForm.addEventListener('submit', submitTask);
els.clearButton.addEventListener('click', clearForm);
els.refreshTasksButton.addEventListener('click', () => {
  loadTasks().catch((error) => showToast(error.message));
});
els.taskTableBody.addEventListener('click', (event) => {
  const button = event.target.closest('[data-task-id]');
  if (!button) return;
  pollTask(button.dataset.taskId);
});

setModeUi();
loadHealth();
loadTasks().catch((error) => showToast(error.message));
