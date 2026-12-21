/**
 * Clean-room in-memory DAG cycle check mirroring PostgreSQL recursive CTE trigger (MF-136).
 * Inspired by Plane (AGPL-3.0) & OpenProject (GPL-3.0) — zero code copied.
 */
export function wouldCreateCycle(existingEdges, newTaskId, dependsOnTaskId) {
  if (newTaskId === dependsOnTaskId) return true;
  const adj = new Map();
  for (const edge of existingEdges) {
    const list = adj.get(edge.taskId) ?? [];
    list.push(edge.dependsOnTaskId);
    adj.set(edge.taskId, list);
  }
  const stack = [dependsOnTaskId];
  const seen = new Set();
  while (stack.length) {
    const cur = stack.pop();
    if (cur === newTaskId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of adj.get(cur) ?? []) stack.push(next);
  }
  return false;
}

export function validateTaskInput(input) {
  const title = String(input?.title || '').trim();
  if (title.length < 1 || title.length > 160) throw new Error('INVALID_TASK_TITLE');
  const department = String(input?.department || '').trim();
  if (department.length < 1 || department.length > 80) throw new Error('INVALID_DEPARTMENT');
  const description = String(input?.description || '').trim().slice(0, 2000);
  const dueDate = input?.dueDate ? String(input.dueDate).trim() : null;
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new Error('INVALID_DUE_DATE');
  return {
    title,
    department,
    description,
    dueDate,
    isFirstResponsibility: Boolean(input?.isFirstResponsibility),
  };
}
