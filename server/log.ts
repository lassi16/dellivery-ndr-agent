import { maskForLog } from './safety/mask.ts';

type Level = 'info' | 'warn' | 'error';
// Every log line goes through the masker. Message text is never passed in on purpose.
export function log(level: Level, event: string, fields: Record<string, unknown> = {}) {
  const line = maskForLog(JSON.stringify({ at: new Date().toISOString(), level, event, ...fields }));
  if (process.env.LOG_SILENT !== '1') (level === 'error' ? console.error : console.log)(line);
  sink?.(line);
}
let sink: ((line: string) => void) | null = null;
export const captureLogs = (fn: ((line: string) => void) | null) => { sink = fn; };
