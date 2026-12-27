import type { Db } from './db.ts';
import { atLeast } from './agent/claims.ts';

/** Below this many answers a share is only noise, so it is not shown. */
export const ENOUGH = 5;
export interface Group { name: string; spoke: number; disputed: number; share: number | null; at_least: number | null }

const group = (r: { name: string; spoke: number; disputed: number }): Group =>
  ({ ...r, share: r.spoke >= ENOUGH ? r.disputed / r.spoke : null, at_least: r.spoke >= ENOUGH ? atLeast(r.disputed, r.spoke) : null });

/** The courier's reason next to what customers said, for everyone who replied. */
export async function twoSides(db: Db, channel: 'live' | 'eval') {
  const from = `from cases where channel = '${channel}' and last_customer_at is not null`;
  const by = async (col: string) => (await db.q(`select ${col} as name, count(*)::int as spoke, count(*) filter (where story = 'disputes')::int as disputed ${from} group by 1`)).map(group);
  const order = (a: Group, b: Group) => (b.at_least ?? -1) - (a.at_least ?? -1) || b.disputed - a.disputed || b.spoke - a.spoke;
  const [t] = await db.q(`select count(*)::int as spoke, count(*) filter (where story = 'disputes')::int as disputed, count(*) filter (where story = 'agrees')::int as agreed,
    count(*) filter (where story = 'disputes' and outcome = 'reattempt')::int as disputed_rescued ${from}`);
  const claims = await db.q(`select x as name, count(*)::int as n from cases, jsonb_array_elements_text(claims) x where channel = '${channel}' and story = 'disputes' group by 1 order by 2 desc`);
  const recent = await db.q(`select id, awb, brand, reason_code, courier_remark, attempted_at, claims, story_text, story_at, outcome, status, address->>'city' as city from cases
    where channel = '${channel}' and story = 'disputes' order by story_at desc limit 30`);
  return { ...t, enough: ENOUGH, claims, recent, by_area: (await by(`address->>'city' || ' ' || left(address->>'pincode', 3)`)).sort(order).slice(0, 12), by_reason: (await by('reason_code')).sort(order) };
}
