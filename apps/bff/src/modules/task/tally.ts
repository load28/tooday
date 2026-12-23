import type { Task } from '@tooday/shared';

export interface Tally {
  planned: number;
  done: number;
}

export function tally(tasks: readonly Task[]): Tally {
  let done = 0;
  for (const task of tasks) if (task.status === 'done') done += 1;
  return { planned: tasks.length, done };
}

export function rateOf({ planned, done }: Tally): number | null {
  return planned === 0 ? null : done / planned;
}

/** 두 비율의 차이를 퍼센트포인트로 — 부동소수 오차로 경계(20, 10)가 어긋나지 않게 소수 1자리로 반올림 */
export function pointsBetween(a: number, b: number): number {
  return Math.round((a - b) * 1000) / 10;
}
