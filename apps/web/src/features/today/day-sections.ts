import type { Task } from '@tooday/shared';
import { timeToMin } from '@/shared/time';

export type DaySection = 'morning' | 'afternoon' | 'evening';
export const SECTION_ORDER: readonly DaySection[] = ['morning', 'afternoon', 'evening'];

function sectionOf(startAt: string): DaySection {
  const hour = Math.floor(timeToMin(startAt) / 60);
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

export function groupBySection(tasks: readonly Task[]): Record<DaySection, Task[]> {
  const groups: Record<DaySection, Task[]> = { morning: [], afternoon: [], evening: [] };
  for (const task of tasks) groups[sectionOf(task.startAt)].push(task);
  return groups;
}
