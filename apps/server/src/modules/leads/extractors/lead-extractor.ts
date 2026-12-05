/** spec: FR-5.10 — pluggable extractor. Register extra ones (e.g. AI) under LEAD_EXTRACTORS. */
/** address = province only; addressDetail = số nhà/thôn/xã… (goes to the lead note). */
export interface ExtractedFields { phone?: string; address?: string; addressDetail?: string; need?: string }
export interface ExtractContext { needKeywords: string[] }
export interface LeadExtractor {
  readonly name: string;
  extract(text: string, ctx: ExtractContext): ExtractedFields | Promise<ExtractedFields>;
}
export const LEAD_EXTRACTORS = Symbol('LEAD_EXTRACTORS');
