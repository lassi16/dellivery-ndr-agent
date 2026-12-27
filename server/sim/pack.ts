// The client's pilot pack as a cast for the live run: 300 sample chats, each played by a customer from the 2,000 failed deliveries.
import { existsSync, readFileSync } from 'node:fs';
import type { Lang } from '../agent/types.ts';
import type { Gold } from './gold.ts';

export interface PackEvent { reason_code: string; courier_remark: string; attempt_no: number; attempted_at: string; brand: string; cod_amount: number; customer: { name: string; preferred_language: string | null }; address: { line1: string; city: string; pincode: string }; items: { sku: string; name: string; qty: number }[] }
export interface PackChat { conversation_id: string; reason_code: string; language: Lang; city: string; brand: string; customer_turns: string[]; gold: Gold }

const lines = <T>(name: string): T[] => {
  const file = new URL(`../../data/${name}.jsonl`, import.meta.url);
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
};
export const packEvents = () => lines<PackEvent>('ndr_events');
export const packChats = () => lines<PackChat>('sample_conversations');

/** Gives every chat its own delivery: the same failure reason and language, and the same brand and city where the pack has one. */
export function castPack(): { chat: PackChat; event: PackEvent }[] {
  const free = new Set(packEvents());
  return packChats().map((chat) => {
    let best: PackEvent | null = null, top = -1;
    for (const e of free) {
      if (e.reason_code !== chat.reason_code) continue;
      // The events have no code for Hinglish; those customers have no preferred language.
      const score = 4 * Number((e.customer.preferred_language ?? 'hinglish') === chat.language) + 2 * Number(e.address.city === chat.city) + Number(e.brand === chat.brand);
      if (score > top) { best = e; top = score; }
      if (score === 7) break;
    }
    if (!best) throw new Error(`no delivery in the pack for ${chat.conversation_id}`);
    free.delete(best);
    return { chat, event: best };
  });
}
