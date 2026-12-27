import { readFileSync } from 'node:fs';
import type { Lang } from './agent/types.ts';

export interface BrandRules { tone: 'warm' | 'formal'; languages: Lang[]; allowed_actions: ('reattempt' | 'address' | 'prepaid' | 'rto')[] }
const file = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8')) as { default: BrandRules; brands: Record<string, Partial<BrandRules>> };
export const brandRules = (brand: string): BrandRules => ({ ...file.default, ...file.brands[brand] });
export const allBrandRules = () => file;
