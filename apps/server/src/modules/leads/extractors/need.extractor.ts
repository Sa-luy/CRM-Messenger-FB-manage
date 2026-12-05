import { fold } from '../../../common/text.util';
import { findPhoneSpans } from './phone.extractor';
import { ExtractContext, LeadExtractor } from './lead-extractor';

/** Keywords that only say "the customer is interested", not in what ("cần tư vấn", "mua", "giá"…). */
const GENERIC = new Set(['tu van', 'mua', 'gia', 'bao gia', 'lap', 'lap dat', 'dat hang', 'combo', 'can', 'quan tam']);
/** Words written right before a phone number ("sđt:", "số điện thoại", "zalo", "lh"). */
const PHONE_LABEL_WORDS = new Set(['so', 'dien', 'thoai', 'dt', 'sdt', 'zalo', 'lh', 'lien', 'he', 'phone']);
const tokenKey = (t: string) => fold(t).replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
const dropPhoneLabels = (p: string) => {
  const toks = p.split(/\s+/).filter(Boolean);
  while (toks.length && (PHONE_LABEL_WORDS.has(tokenKey(toks[toks.length - 1])) || !tokenKey(toks[toks.length - 1]))) toks.pop();
  return toks.join(' ');
};
const reOf = (k: string) => new RegExp(`(^|[^a-z0-9])${fold(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);

/** 0 = no need keyword; 1 = generic interest only; 2+ = names a product / solution (more matches → more specific). */
export function needScore(text: string, keywords: string[]): number {
  const f = fold(text);
  const hits = keywords.filter((k) => reOf(k).test(f));
  if (!hits.length) return 0;
  const specific = hits.filter((k) => !GENERIC.has(fold(k))).length;
  return specific ? 1 + specific : 1;
}

/** Drop phone numbers (and the "sdt" in front of them): the need is the piece of the sentence that asks for something. */
function needPart(sentence: string, keywords: string[]): string {
  const spans = findPhoneSpans(sentence);
  const pieces: string[] = [];
  let at = 0;
  for (const s of spans) { pieces.push(sentence.slice(at, s.start)); at = s.end; }
  pieces.push(sentence.slice(at));
  const best = pieces
    .map(dropPhoneLabels)
    .map((p) => p.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, ''))
    .filter(Boolean)
    .sort((a, b) => needScore(b, keywords) - needScore(a, keywords))[0];
  return best ?? sentence.trim();
}

/** spec: FR-5.4 — keyword match (folded); returns the most specific sentence part as the need. */
export class NeedExtractor implements LeadExtractor {
  readonly name = 'need';
  extract(text: string, ctx: ExtractContext) {
    const sentences = text.split(/[\n]+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    let best: { need: string; score: number } | null = null;
    for (const s of sentences) {
      const need = needPart(s, ctx.needKeywords);
      const score = needScore(need, ctx.needKeywords);
      if (score && (!best || score > best.score)) best = { need: need.slice(0, 300), score };
    }
    return best ? { need: best.need } : {};
  }
}
