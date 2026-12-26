import type { Task } from '../../types/domain';

export function compareTaskPins(a: { isPinned?: boolean }, b: { isPinned?: boolean }): number {
  return Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
}

export function compareTaskStatusAndPins(a: Task, b: Task): number {
  return Number(a.status !== 'todo') - Number(b.status !== 'todo')
    || (a.status === 'todo' && b.status === 'todo' ? compareTaskPins(a, b) : 0);
}
