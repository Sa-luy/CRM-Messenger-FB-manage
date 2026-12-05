import { fold } from '../../../common/text.util';
import { findPhoneSpans } from './phone.extractor';
import { LeadExtractor } from './lead-extractor';
import { DISTRICT_TABLE, PROVINCES } from './vn-provinces';

/**
 * spec: FR-5.3 — address = canonical province only (for per-province stats);
 * anything more detailed (số nhà, thôn, xã, huyện…) is returned as `addressDetail` and lands in the lead's note.
 * Customers write however they like: "binhduong", "tp hcm", "hôcmôn", "t.bình dương", no accents… so names are
 * matched folded, with and without spaces, and a well-known district stands in for a missing province.
 */
const ADMIN = ['so nha','thon','xom','ap','to dan pho','khu pho','kp','ngo','ngach','hem','kiet','duong','pho','phuong','xa','thi tran','tt','quan','huyen','thi xa','tx','tinh','thanh pho','tp','khu cong nghiep','kcn','chung cu','khom'];
const CUES = ['dia chi','dc','d/c','o','tai','nha o','nha minh','nha em','nha anh','lap o','lap tai','giao ve','ship ve','gui ve','den'];
const esc = (w: string) => w.replace(/[/.]/g, '\\$&');
const wordRe = (w: string, flags = '') => new RegExp(`(^|[^a-z0-9])${esc(w)}(?=[^a-z0-9]|$)`, flags);
/** "binh duong" also matches "binhduong", "binh-duong", "binh.duong". */
const nameRe = (w: string) => new RegExp(`(^|[^a-z0-9])${w.split(' ').map(esc).join('[\\s.\\-_]*')}(?=[^a-z0-9]|$)`, 'g');
const ADMIN_RE = ADMIN.map((w) => wordRe(w));
const CUE_RE = CUES.map((w) => wordRe(w));
const PROVINCE_RE = PROVINCES.map((p) => ({ name: p.name, res: p.aliases.map(nameRe) }));
const DISTRICT_RE = DISTRICT_TABLE.map((d) => ({ name: d.name, res: d.aliases.map(nameRe) }));
const HOUSE_NO = /(^|\s)(so\s*)?\d+[a-z]?(\/\d+)*\s+(duong|pho|ngo|hem|kiet)\b/;

/** Words that label a phone number ("sdt 09…") — never part of an address. */
const PHONE_LABELS = [['so', 'dien', 'thoai'], ['so', 'dt'], ['dien', 'thoai'], ['sdt'], ['dt'], ['zalo'], ['phone'], ['lh'], ['lien', 'he']];
/** Leading filler before an address ("địa chỉ:", "nhà mình ở", "em ở"…). */
const LEADING = new Set(['dia', 'chi', 'dc', 'd/c', 'o', 'tai', 'nha', 'minh', 'em', 'anh', 'toi', 'giao', 'ship', 'gui', 've', 'lap', 'la', 'cua', 'den', 'va', 'con', 'thi']);

const tokenKey = (t: string) => fold(t).replace(/^[^a-z0-9/]+|[^a-z0-9/]+$/g, '');

type Hit = { name: string; end: number; len: number };
function lastHit(f: string, table: { name: string; res: RegExp[] }[]): Hit | null {
  let best: Hit | null = null;
  for (const p of table) for (const re of p.res) {
    re.lastIndex = 0;
    for (let m = re.exec(f); m; m = re.exec(f)) {
      const end = m.index + m[0].length, len = m[0].length;
      if (!best || end > best.end || (end === best.end && len > best.len)) best = { name: p.name, end, len };
    }
  }
  return best;
}

/** Province named in the text (the last one wins — it is usually written at the end); else one implied by a district. */
export function findProvince(text: string): { name: string; viaDistrict: boolean } | null {
  const f = fold(text);
  const p = lastHit(f, PROVINCE_RE);
  if (p) return { name: p.name, viaDistrict: false };
  const d = lastHit(f, DISTRICT_RE);
  return d ? { name: d.name, viaDistrict: true } : null;
}

function cleanDetail(seg: string): string {
  const toks = seg.split(/\s+/).filter(Boolean);
  for (let i = 0; i < toks.length; i++) {
    for (const lab of PHONE_LABELS) {
      if (lab.every((w, k) => tokenKey(toks[i + k] ?? '') === w)) { toks.splice(i, lab.length); i--; break; }
    }
  }
  while (toks.length && (LEADING.has(tokenKey(toks[0])) || !tokenKey(toks[0]))) toks.shift();
  while (toks.length && !tokenKey(toks[toks.length - 1])) toks.pop();
  return toks.join(' ').replace(/\s+([,.])/g, '$1').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').slice(0, 300);
}

/** True when the text says more than just a province name ("sdt Bình Dương" → false). */
function hasMoreThanProvince(d: string) {
  let f = fold(d);
  for (const p of PROVINCE_RE) for (const re of p.res) f = f.replace(re, ' ');
  return /[a-z0-9]/.test(f.replace(/(^|[^a-z0-9])(tinh|thanh pho|tp|t)(?=[^a-z0-9]|$)/g, ' '));
}

/**
 * The address part of a segment. When the segment also carries a phone number, the address is usually the
 * piece next to it that names a place ("mua pin sdt 09… hóc môn bình dương" → "hóc môn bình dương").
 */
function addressPart(seg: string): { text: string; split: boolean } {
  const spans = findPhoneSpans(seg);
  if (!spans.length) return { text: seg, split: false };
  const pieces: string[] = [];
  let at = 0;
  for (const s of spans) { pieces.push(seg.slice(at, s.start)); at = s.end; }
  pieces.push(seg.slice(at));
  const placey = pieces.filter((p) => findProvince(p) || ADMIN_RE.some((r) => r.test(fold(p))));
  if (placey.length) return { text: placey.join(' '), split: pieces.filter((p) => p.trim()).length > 1 };
  return { text: pieces.join(' '), split: false };
}

export function detectAddress(text: string): { province: string | null; detail: string | null } | null {
  const segments = text.split(/[\n;]+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  let province: string | null = null;
  let viaDistrict = true;
  const details: string[] = [];
  for (const seg of segments) {
    const { text: clean, split } = addressPart(seg);
    const f = fold(clean);
    const admin = ADMIN_RE.filter((r) => r.test(f)).length;
    const prov = findProvince(clean);
    const cue = CUE_RE.some((r) => r.test(f));
    const short = f.split(/\s+/).filter(Boolean).length <= 12;
    const house = HOUSE_NO.test(f);
    if (!(admin >= 2 || house || (prov && (admin >= 1 || cue || short || split)))) continue;
    // a province actually named beats one implied by a district; otherwise the latest message wins
    if (prov && (!prov.viaDistrict || viaDistrict)) { province = prov.name; viaDistrict = prov.viaDistrict; }
    const d = cleanDetail(clean);
    const district = !!lastHit(f, DISTRICT_RE); // "Đô Lương, Nghệ An" — the district is worth keeping in the note
    if (d && (admin >= 1 || house || split || district || /\d/.test(d)) && hasMoreThanProvince(d)) details.push(d);
  }
  if (!province && !details.length) return null;
  return { province, detail: details.length ? details.join(', ').slice(0, 300) : null };
}

export class AddressExtractor implements LeadExtractor {
  readonly name = 'address';
  extract(text: string) {
    const a = detectAddress(text);
    if (!a) return {};
    return { ...(a.province ? { address: a.province } : {}), ...(a.detail ? { addressDetail: a.detail } : {}) };
  }
}
