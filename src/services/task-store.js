const tasks = new Map();

export function createTask(task) {
  tasks.set(task.task_id, task);
  return task;
}

export function getTask(taskId) {
  return tasks.get(taskId) || null;
}

export function updateTask(taskId, patch) {
  const current = tasks.get(taskId);
  if (!current) {
    return null;
  }
  const next = { ...current, ...patch, updated_at: new Date().toISOString() };
  tasks.set(taskId, next);
  return next;
}

export function listTasks() {
  return Array.from(tasks.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
}
