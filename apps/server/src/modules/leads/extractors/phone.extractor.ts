import { LeadExtractor } from './lead-extractor';

/** Old 11-digit mobile prefixes (before 2018) → current 10-digit ones. */
const OLD_PREFIX: Record<string, string> = {
  '0162': '032', '0163': '033', '0164': '034', '0165': '035', '0166': '036', '0167': '037', '0168': '038', '0169': '039',
  '0120': '070', '0121': '079', '0122': '077', '0126': '076', '0128': '078',
  '0123': '083', '0124': '084', '0125': '085', '0127': '081', '0129': '082',
  '0186': '056', '0188': '058', '0199': '059',
};

/** Normalise to 0xxxxxxxxx; accept VN mobile (03/05/07/08/09), landline (02x) and old 01xx mobiles. spec: FR-5.2 */
export function normalizeVnPhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('840') && (d.length === 12 || d.length === 13)) d = d.slice(2); // +84 (0) 912…
  else if (d.startsWith('84') && (d.length === 11 || d.length === 12)) d = '0' + d.slice(2);
  if (/^0[35789]\d{8}$/.test(d)) return d;
  if (/^02\d{9}$/.test(d)) return d;
  if (/^01\d{9}$/.test(d) && OLD_PREFIX[d.slice(0, 4)]) return OLD_PREFIX[d.slice(0, 4)] + d.slice(4);
  return null;
}

export interface PhoneSpan { phone: string; start: number; end: number }

/** Candidate lengths (in digits) for a phone starting at this point of a digit string. */
const LENGTHS = [13, 12, 11, 10];

/**
 * Finds phone numbers however they are typed: 0912345678, 0912.345.678, 0912 345 678, 09785 14253,
 * +84 912 345 678, +84912345678, (+84) 912-345-678, +84 (0) 912 345 678, 84912345678, sdt0912345678,
 * o912345678 (letter o for zero), several numbers in a row. A number must start and end on a digit-group
 * boundary, so it is never cut out of a longer number (order codes, bank accounts, prices).
 */
export function findPhoneSpans(text: string): PhoneSpan[] {
  const src = text.replace(/(^|[^\p{L}\d])[oO](?=(?:[\s.\-]?\d){9}(?!\d))/gu, '$10'); // "o912…" → "0912…" (same length)
  const out: PhoneSpan[] = [];
  const runRe = /\(?\+?\(?\d(?:[\s.\-()]{1,3}\d|\d)*/g;
  for (let m = runRe.exec(src); m; m = runRe.exec(src)) {
    // digit groups of this run with their positions in the text
    const groups: { digits: string; start: number; end: number }[] = [];
    const gRe = /\d+/g;
    for (let g = gRe.exec(m[0]); g; g = gRe.exec(m[0])) groups.push({ digits: g[0], start: m.index + g.index, end: m.index + g.index + g[0].length });
    const plus = /^\(?\+/.test(m[0]);
    let gi = 0;
    while (gi < groups.length) {
      let taken = 0;
      for (const len of LENGTHS) {
        let digits = '', gj = gi;
        while (gj < groups.length && digits.length < len) digits += groups[gj++].digits;
        if (digits.length !== len) continue; // must end on a group boundary
        if (len >= 12 && !digits.startsWith('84')) continue;
        if (plus && gi === 0 && !digits.startsWith('84')) continue;
        const phone = normalizeVnPhone(digits);
        if (!phone) continue;
        const start = gi === 0 ? m.index : groups[gi].start;
        out.push({ phone, start, end: groups[gj - 1].end });
        taken = gj - gi;
        break;
      }
      gi += taken || 1;
    }
  }
  return out;
}

export function findPhones(text: string): string[] {
  return [...new Set(findPhoneSpans(text).map((s) => s.phone))];
}

/** Text with every phone number blanked out (positions kept). */
export function withoutPhones(text: string): string {
  let s = text;
  for (const p of findPhoneSpans(text).reverse()) s = s.slice(0, p.start) + ' '.repeat(p.end - p.start) + s.slice(p.end);
  return s;
}

export class PhoneExtractor implements LeadExtractor {
  readonly name = 'phone';
  extract(text: string) {
    const phones = findPhones(text);
    return phones.length ? { phone: phones[phones.length - 1] } : {};
  }
}
