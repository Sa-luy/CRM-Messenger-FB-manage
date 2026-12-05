/** Lowercase + strip Vietnamese diacritics so "Phường" and "phuong" match the same rules. */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function preview(text: string | null | undefined, attachments?: { type: string }[]): string {
  if (text && text.trim()) return text.trim().slice(0, 120);
  const a = attachments?.[0];
  if (!a) return '';
  const names: Record<string, string> = { image: '[Hình ảnh]', video: '[Video]', audio: '[Âm thanh]', file: '[Tệp]' };
  return names[a.type] ?? '[Tệp đính kèm]';
}
