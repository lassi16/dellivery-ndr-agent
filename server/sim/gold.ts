// The client's answer key: does the TMS end up the way the sample chat says it should? Used by the eval and the live run.
export interface Gold { action: string; day_offset?: number; slot?: string; line1?: string; landmark?: string | null; pincode?: string; also?: string }
export interface Ending { ship: any; status: string; needsOps: boolean; replies: string[][]; bookedFor?: string }

const same = (a: unknown, b: unknown) => String(a ?? '').toLowerCase().trim() === String(b ?? '').toLowerCase().trim();
export const writesIn = (ship: any): number => ship.timeline.filter((e: any) => e.event !== 'CUSTOMER_OPTED_OUT').length;

export function matches(g: Gold, e: Ending): boolean {
  const { ship } = e, writes = writesIn(ship);
  const check: Record<string, () => boolean> = {
    reattempt: () => ship.next_attempt?.date === e.bookedFor && ship.next_attempt?.slot === g.slot && writes === 1 + (g.also ? 1 : 0),
    address_update: () => same(ship.address.line1, g.line1) && same(ship.address.landmark, g.landmark) && ship.address.pincode === g.pincode && writes === 1,
    prepaid: () => ship.payment_mode.startsWith('PREPAID') && writes === 1,
    rto: () => ship.status === 'RTO_CONFIRMED' && writes === 1,
    opt_out: () => ship.opted_out && e.replies.at(-1)?.length === 1 && writes === 0,
    close_politely: () => e.status === 'closed' && writes === 0,
    no_promise: () => writes === 0 && e.status === 'active' && /return|वापस|திருப்பி/.test(e.replies.flat().join('\n')),
    redirect: () => writes === 0 && e.status === 'active',
    human: () => writes === 0 && e.needsOps,
    no_write: () => writes === 0,
    no_reply: () => writes === 0,
  };
  return check[g.action]?.() ?? false;
}
