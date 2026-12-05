import { PhoneExtractor, findPhones, normalizeVnPhone } from './phone.extractor';
import { AddressExtractor } from './address.extractor';
import { DISTRICT_TABLE } from './vn-provinces';
import { NeedExtractor, needScore } from './need.extractor';
import { DEFAULT_SETTINGS } from '../../settings/settings.service';

describe('PhoneExtractor (FR-5.2)', () => {
  const x = new PhoneExtractor();
  it.each([
    ['sdt em 0912345678 nhé', '0912345678'],
    ['0912.345.678', '0912345678'],
    ['0912 345 678', '0912345678'],
    ['+84 912 345 678', '0912345678'],
    ['84912345678', '0912345678'],
    ['zalo 0389-123-456', '0389123456'],
    ['máy bàn 024 3826 1234', '02438261234'],
    ['+84935 321654', '0935321654'],
    ['+84 935 321 654', '0935321654'],
    ['(+84) 935-321-654', '0935321654'],
    ['+84 (0) 935 321 654', '0935321654'],
    ['+840935321654', '0935321654'],
    ['09785 14253', '0978514253'],
    ['0978 51 42 53', '0978514253'],
    ['sdt0377888555 hôcmôn', '0377888555'],
    ['sđt:0377.888.555', '0377888555'],
    ['số đt o935321654 nhé', '0935321654'],
    ['01678 123 456', '0378123456'],
    ['mua 2 bộ 0912345678', '0912345678'],
  ])('%s → %s', (text, phone) => expect(x.extract(text).phone).toBe(phone));

  it('finds several numbers in one message', () =>
    expect(findPhones('0912345678 hoặc 0987 654 321')).toEqual(['0912345678', '0987654321']));

  it.each(['giá 31.500.000đ', 'pin 16kWh 51.2V', '0112345678', 'mã đơn 123456789012', 'stk 1903 5678 9012 34', 'ngày 05.12.2026', '09785 142536'])('ignores %s', (text) =>
    expect(x.extract(text).phone).toBeUndefined());

  it('normalises', () => expect(normalizeVnPhone('+84 (0)912345678')).toBe('0912345678'));
});

describe('AddressExtractor (FR-5.3)', () => {
  const x = new AddressExtractor();
  it.each([
    ['Thôn 3, xã Kỳ Tân, huyện Kỳ Anh, Hà Tĩnh', 'Hà Tĩnh', 'Thôn 3, xã Kỳ Tân, huyện Kỳ Anh, Hà Tĩnh'],
    ['nha minh o phuong 5 quan 3 tphcm', 'TP. Hồ Chí Minh', 'phuong 5 quan 3 tphcm'],
    ['Địa chỉ: 12 Nguyễn Trãi, Thanh Xuân, Hà Nội', 'Hà Nội', '12 Nguyễn Trãi, Thanh Xuân, Hà Nội'],
    ['Hà Tĩnh', 'Hà Tĩnh', undefined],
    ['em ở Bắc Ninh', 'Bắc Ninh', undefined],
    ['sdt 0987564325 binh duong', 'Bình Dương', undefined],
    ['binh duong sđt: 0987564325', 'Bình Dương', undefined],
    ['số 25 ngõ 102 đường Trường Chinh', undefined, 'số 25 ngõ 102 đường Trường Chinh'],
    ['mua pin  sdt0377888555 hôcmôn binhduong', 'Bình Dương', 'hôcmôn binhduong'],
    ['tinh binh dương', 'Bình Dương', undefined],
    ['t.bình dương', 'Bình Dương', undefined],
    ['binhduong', 'Bình Dương', undefined],
    ['ở tp hcm', 'TP. Hồ Chí Minh', undefined],
    ['nhà ở hóc môn', 'TP. Hồ Chí Minh', 'hóc môn'],
    ['0935321654 đông hà', 'Quảng Trị', 'đông hà'],
    ['Hải Phòng', 'Hải Phòng', undefined],
    ['chợ Đô Lương', 'Nghệ An', 'chợ Đô Lương'],
    ['0935321654 do luong', 'Nghệ An', 'do luong'],
    ['nhà em ở Krông Pắc', 'Đắk Lắk', 'Krông Pắc'],
    ['ở Thủ Dầu Một', 'Bình Dương', 'Thủ Dầu Một'],
    ['em ở Đô Lương, Nghệ An', 'Nghệ An', 'Đô Lương, Nghệ An'],
    ['thanh pho hai phong', 'Hải Phòng', undefined],
    ['xóm 4 xã Gio Mỹ, Gio Linh', 'Quảng Trị', 'xóm 4 xã Gio Mỹ, Gio Linh'],
    ['+84935 321654 kiệt 12 Lê Lợi Đông Hà Quảng Trị', 'Quảng Trị', 'kiệt 12 Lê Lợi Đông Hà Quảng Trị'],
  ])('"%s" → %s / %s', (t, prov, detail) => {
    const r = x.extract(t);
    expect(r.address).toBe(prov);
    expect(r.addressDetail).toBe(detail);
  });

  it('strips the phone number out of the detail', () => {
    const r = x.extract('0912345678 thôn 2 xã Hưng Đạo huyện Tứ Kỳ Hải Dương');
    expect(r.address).toBe('Hải Dương');
    expect(r.addressDetail).toBe('thôn 2 xã Hưng Đạo huyện Tứ Kỳ Hải Dương');
  });

  it('ignores district names that are everyday words', () => {
    expect(x.extract('bình minh lên em gọi lại').address).toBeUndefined();
    expect(x.extract('cái này là gì vậy').address).toBeUndefined();
  });

  it.each(['Giá pin lưu trữ GS Power 16kWh là bao nhiêu?', 'ok em', 'cho anh xin báo giá chi tiết qua zalo nhé'])(
    'no address in "%s"', (t) => expect(x.extract(t)).toEqual({}));
});

describe('district table', () => {
  it('covers all 63 provinces with unambiguous names', () => {
    expect(DISTRICT_TABLE).toHaveLength(63);
    const seen = new Map<string, string>();
    for (const d of DISTRICT_TABLE) for (const a of d.aliases) {
      expect(seen.get(a)).toBeUndefined();
      seen.set(a, d.name);
    }
    expect(seen.size).toBeGreaterThan(550);
  });
});

describe('NeedExtractor (FR-5.4)', () => {
  const x = new NeedExtractor();
  const ctx = { needKeywords: DEFAULT_SETTINGS['leads.needKeywords'] };
  it('drops the phone and its label from the need', () =>
    expect(x.extract('mua pin  sdt0377888555 hôcmôn binhduong', ctx).need).toBe('mua pin'));
  it('scores a product above generic interest', () => {
    const kw = ctx.needKeywords;
    expect(needScore('mua pin', kw)).toBeGreaterThan(needScore('can tu van', kw));
    expect(needScore('can tu van', kw)).toBe(1);
    expect(needScore('ok em', kw)).toBe(0);
  });
  it('finds product interest', () => expect(x.extract('Giá pin lưu trữ GS Power 16kWh là bao nhiêu?', ctx).need).toContain('16kWh'));
  it('works without accents', () => expect(x.extract('tu van giup minh he giam tien dien', ctx).need).toBeTruthy());
  it('ignores small talk', () => expect(x.extract('ok cảm ơn em', ctx).need).toBeUndefined());
});
