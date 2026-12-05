import { fold } from './text.util';

/**
 * spec: FR-2.17 — words that show a customer is upset / angry / about to leave. Written without accents;
 * matched on whole words of the folded message ("lừa đảo", "lua dao", "LỪA ĐẢO" all match "lua dao").
 * Short ambiguous words (ngu = "ngủ", kem = "kèm", cho = "chó"/"cho") are left out on purpose.
 */
export const DEFAULT_NEGATIVE_KEYWORDS = [
  'lua dao', 'lua dao khach', 'bom hang', 'phot', 'boc phot', 'that vong', 'buc minh', 'buc qua', 'chan qua', 'chan that',
  'te qua', 'kem qua', 'qua te', 'vo ly', 'khieu nai', 'to cao', 'bao cong an', 'kien ra toa', 'di kien', 'hoan tien',
  'tra lai tien', 'doi tra', 'khong mua nua', 'thoi khoi mua', 'huy don', 'dat qua', 'cat co', 'lam an kieu gi',
  'lam an chan', 'thai do', 'tra loi cham', 'khong ai tra loi', 'sao khong tra loi', 'lam phien', 'dung nhan nua',
  'dung goi nua', 'block', 'chan so', 'mat day', 'vo hoc', 'do lua dao', 'dm', 'dmm', 'dcm', 'vcl', 'vkl', 'clgt', 'dit',
];

export function normalKeywords(list: string[]): string[] {
  return [...new Set(list.map((k) => fold(String(k)).replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

/** The keywords found in `text` (as configured), in the order they appear. */
export function findNegative(text: string | null | undefined, keywords: string[]): string[] {
  if (!text) return [];
  const f = ` ${fold(text).replace(/[^a-z0-9]+/g, ' ')} `;
  const hits: { k: string; at: number }[] = [];
  for (const k of normalKeywords(keywords)) {
    const w = ` ${k.replace(/[^a-z0-9]+/g, ' ').trim()} `;
    const at = f.indexOf(w);
    if (w.trim() && at >= 0) hits.push({ k, at });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.k);
}
