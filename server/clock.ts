// All delivery dates are calendar dates in India, whatever time zone the server runs in.
let fixed: Date | null = null;
export const setClock = (d: Date | null) => { fixed = d; };
export const now = () => (fixed ? new Date(fixed) : new Date());

export function istToday(at = now()): string {
  return new Date(at.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}
export function istHour(at = now()): number {
  return new Date(at.getTime() + 5.5 * 3600_000).getUTCHours();
}
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10);
}
export function weekday(iso: string): number {
  return new Date(iso + 'T00:00:00Z').getUTCDay();
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400_000);
}

export type Slot = 'morning' | 'afternoon' | 'evening';
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];
// Our own rule: the TMS accepts a morning slot at 8 pm, but no courier can honour it.
const CUTOFF: Record<Slot, number> = { morning: 10, afternoon: 14, evening: 18 };

export type DateProblem = 'past' | 'too_far' | 'sunday' | 'slot_passed';
export function checkSlot(date: string, slot: Slot | null, at = now()): DateProblem | null {
  const diff = daysBetween(istToday(at), date);
  if (diff < 0) return 'past';
  if (diff > 3) return 'too_far';
  if (weekday(date) === 0) return 'sunday';
  if (diff === 0 && istHour(at) >= (slot ? CUTOFF[slot] : CUTOFF.evening)) return 'slot_passed';
  return null;
}
export function openDates(at = now()): string[] {
  const today = istToday(at);
  return [0, 1, 2, 3].map((d) => addDays(today, d)).filter((d) => !checkSlot(d, null, at));
}
