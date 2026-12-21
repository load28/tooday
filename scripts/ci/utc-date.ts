const dayMs = 24 * 60 * 60 * 1000;
const isoDatePattern = /^([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

export const utcDay = (year: number, monthIndex: number, day: number): number | undefined => {
  const date = new Date(Date.UTC(year, monthIndex, day));
  const exists = date.getUTCFullYear() === year && date.getUTCMonth() === monthIndex && date.getUTCDate() === day;
  return exists ? date.getTime() / dayMs : undefined;
};

export const weekdayOf = (day: number): number => new Date(day * dayMs).getUTCDay();

export const isoDate = (day: number): string => new Date(day * dayMs).toISOString().slice(0, 10);

export const parseIsoDate = (value: string): number | undefined => {
  const match = isoDatePattern.exec(value);
  return match === null ? undefined : utcDay(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};
