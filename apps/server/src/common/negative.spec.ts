import { DEFAULT_NEGATIVE_KEYWORDS, findNegative } from './negative';

describe('findNegative (FR-2.17)', () => {
  const K = DEFAULT_NEGATIVE_KEYWORDS;
  it('matches with or without accents, any case', () => {
    expect(findNegative('Bên em LỪA ĐẢO à? Thất vọng quá', K)).toEqual(['lua dao', 'that vong']);
    expect(findNegative('tra loi cham the, dat qua', K)).toEqual(['tra loi cham', 'dat qua']);
  });
  it('whole words only — no false alarms', () => {
    expect(findNegative('Mình đi ngủ đây, gửi kèm báo giá giúp mình', K)).toEqual([]);
    expect(findNegative('chuyên đề kiểm tra', K)).toEqual([]); // "dm" not inside other words
  });
  it('custom keywords are folded too', () => {
    expect(findNegative('Hàng kém chất lượng', ['Kém chất lượng'])).toEqual(['kem chat luong']);
  });
});
