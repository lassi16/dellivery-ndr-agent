import type { Slot } from '../clock.ts';
export type Lang = 'en' | 'hinglish' | 'hi' | 'ta';
export type Intent =
  | 'yes' | 'no' | 'reattempt' | 'address' | 'prepaid' | 'cancel' | 'opt_out' | 'abuse' | 'discount' | 'human'
  | 'ask_order' | 'ask_amount' | 'ask_status' | 'greeting' | 'thanks' | 'off_topic' | 'other_issue' | 'unclear';
export interface AddressParts { line1?: string; landmark?: string; city?: string; pincode?: string }
export interface Understanding {
  intents: Intent[];
  date?: string | null;
  slot?: Slot | null;
  address?: AddressParts;
  lang?: Lang;
  sure: boolean;
  by: 'rules' | 'llm';
}
export interface Context {
  reason: string; remark: string; stage: 'open' | 'confirm'; asking: Asking; lang: Lang | null; today: string;
  customerName?: string | null; brand: string; pendingSummary?: string; pending?: { rto?: boolean; prepaid?: boolean; date?: string; slot?: Slot; address?: AddressParts };
}
export type Asking = 'slot' | 'address' | 'landmark' | 'house' | 'pincode' | 'want' | 'pay' | null;
