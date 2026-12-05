/**
 * Vietnamese provinces (63, pre-2025 — customers still name them this way) with folded aliases.
 * `name` is the canonical display name stored as the lead's address (province-level stats, FR-5.3).
 */
export const PROVINCES: { name: string; aliases: string[] }[] = [
  { name: 'Hà Nội', aliases: ['ha noi', 'hn', 'hanoi'] },
  { name: 'TP. Hồ Chí Minh', aliases: ['ho chi minh', 'hcm', 'tphcm', 'tp hcm', 'sai gon', 'saigon', 'sg'] },
  { name: 'Hải Phòng', aliases: ['hai phong'] },
  { name: 'Đà Nẵng', aliases: ['da nang'] },
  { name: 'Cần Thơ', aliases: ['can tho'] },
  { name: 'An Giang', aliases: ['an giang'] },
  { name: 'Bà Rịa - Vũng Tàu', aliases: ['ba ria', 'vung tau', 'brvt'] },
  { name: 'Bắc Giang', aliases: ['bac giang'] },
  { name: 'Bắc Kạn', aliases: ['bac kan', 'bac can'] },
  { name: 'Bạc Liêu', aliases: ['bac lieu'] },
  { name: 'Bắc Ninh', aliases: ['bac ninh'] },
  { name: 'Bến Tre', aliases: ['ben tre'] },
  { name: 'Bình Định', aliases: ['binh dinh'] },
  { name: 'Bình Dương', aliases: ['binh duong'] },
  { name: 'Bình Phước', aliases: ['binh phuoc'] },
  { name: 'Bình Thuận', aliases: ['binh thuan'] },
  { name: 'Cà Mau', aliases: ['ca mau'] },
  { name: 'Cao Bằng', aliases: ['cao bang'] },
  { name: 'Đắk Lắk', aliases: ['dak lak', 'dac lac', 'daklak'] },
  { name: 'Đắk Nông', aliases: ['dak nong', 'daknong'] },
  { name: 'Điện Biên', aliases: ['dien bien'] },
  { name: 'Đồng Nai', aliases: ['dong nai'] },
  { name: 'Đồng Tháp', aliases: ['dong thap'] },
  { name: 'Gia Lai', aliases: ['gia lai'] },
  { name: 'Hà Giang', aliases: ['ha giang'] },
  { name: 'Hà Nam', aliases: ['ha nam'] },
  { name: 'Hà Tĩnh', aliases: ['ha tinh'] },
  { name: 'Hải Dương', aliases: ['hai duong'] },
  { name: 'Hậu Giang', aliases: ['hau giang'] },
  { name: 'Hòa Bình', aliases: ['hoa binh'] },
  { name: 'Hưng Yên', aliases: ['hung yen'] },
  { name: 'Khánh Hòa', aliases: ['khanh hoa'] },
  { name: 'Kiên Giang', aliases: ['kien giang'] },
  { name: 'Kon Tum', aliases: ['kon tum', 'kontum'] },
  { name: 'Lai Châu', aliases: ['lai chau'] },
  { name: 'Lâm Đồng', aliases: ['lam dong'] },
  { name: 'Lạng Sơn', aliases: ['lang son'] },
  { name: 'Lào Cai', aliases: ['lao cai'] },
  { name: 'Long An', aliases: ['long an'] },
  { name: 'Nam Định', aliases: ['nam dinh'] },
  { name: 'Nghệ An', aliases: ['nghe an'] },
  { name: 'Ninh Bình', aliases: ['ninh binh'] },
  { name: 'Ninh Thuận', aliases: ['ninh thuan'] },
  { name: 'Phú Thọ', aliases: ['phu tho'] },
  { name: 'Phú Yên', aliases: ['phu yen'] },
  { name: 'Quảng Bình', aliases: ['quang binh'] },
  { name: 'Quảng Nam', aliases: ['quang nam'] },
  { name: 'Quảng Ngãi', aliases: ['quang ngai'] },
  { name: 'Quảng Ninh', aliases: ['quang ninh'] },
  { name: 'Quảng Trị', aliases: ['quang tri'] },
  { name: 'Sóc Trăng', aliases: ['soc trang'] },
  { name: 'Sơn La', aliases: ['son la'] },
  { name: 'Tây Ninh', aliases: ['tay ninh'] },
  { name: 'Thái Bình', aliases: ['thai binh'] },
  { name: 'Thái Nguyên', aliases: ['thai nguyen'] },
  { name: 'Thanh Hóa', aliases: ['thanh hoa'] },
  { name: 'Thừa Thiên Huế', aliases: ['thua thien hue', 'hue'] },
  { name: 'Tiền Giang', aliases: ['tien giang'] },
  { name: 'Trà Vinh', aliases: ['tra vinh'] },
  { name: 'Tuyên Quang', aliases: ['tuyen quang'] },
  { name: 'Vĩnh Long', aliases: ['vinh long'] },
  { name: 'Vĩnh Phúc', aliases: ['vinh phuc'] },
  { name: 'Yên Bái', aliases: ['yen bai'] },
];

/** Folded aliases only (kept for callers that just need "is there a province here?"). */
export const VN_PROVINCES = PROVINCES.flatMap((p) => p.aliases);

/**
 * Well-known districts / cities → province, used only when the customer names no province
 * ("hóc môn", "thủ đức", "biên hòa", "đông hà"…). Folded; names that are also everyday words are left out.
 */
/**
 * District-level units (quận/huyện/thị xã/TP thuộc tỉnh, pre-2025) → province, folded.
 * Used only when the customer names no province ("chợ Đô Lương" → Nghệ An).
 * Names shared by two provinces, equal to a province name, single words or everyday phrases are dropped
 * automatically in DISTRICT_TABLE below, so this list can stay a plain copy of the official one.
 */
export const DISTRICTS: Record<string, string[]> = {
  'Hà Nội': ['ba dinh', 'hoan kiem', 'tay ho', 'long bien', 'cau giay', 'dong da', 'hai ba trung', 'hoang mai', 'thanh xuan', 'nam tu liem', 'bac tu liem', 'tu liem', 'ha dong', 'son tay', 'soc son', 'dong anh', 'gia lam', 'me linh', 'thanh tri', 'ba vi', 'phuc tho', 'dan phuong', 'hoai duc', 'quoc oai', 'thach that', 'chuong my', 'thanh oai', 'thuong tin', 'phu xuyen', 'ung hoa', 'my duc'],
  'TP. Hồ Chí Minh': ['thu duc', 'go vap', 'tan binh', 'tan phu', 'binh tan', 'binh thanh', 'phu nhuan', 'binh chanh', 'hoc mon', 'cu chi', 'nha be', 'can gio', 'cho lon'],
  'Hải Phòng': ['hong bang', 'ngo quyen', 'le chan', 'hai an', 'kien an', 'do son', 'duong kinh', 'thuy nguyen', 'an duong', 'an lao', 'kien thuy', 'tien lang', 'vinh bao', 'cat hai', 'cat ba', 'bach long vi'],
  'Đà Nẵng': ['hai chau', 'thanh khe', 'son tra', 'ngu hanh son', 'lien chieu', 'cam le', 'hoa vang'],
  'Cần Thơ': ['ninh kieu', 'binh thuy', 'cai rang', 'thot not', 'phong dien', 'thoi lai', 'vinh thanh'],
  'An Giang': ['long xuyen', 'chau doc', 'tan chau', 'an phu', 'phu tan', 'chau phu', 'tinh bien', 'tri ton', 'chau thanh', 'cho moi', 'thoai son'],
  'Bà Rịa - Vũng Tàu': ['phu my', 'long dien', 'dat do', 'xuyen moc', 'chau duc', 'con dao'],
  'Bắc Giang': ['viet yen', 'hiep hoa', 'tan yen', 'yen the', 'lang giang', 'luc nam', 'luc ngan', 'son dong', 'yen dung'],
  'Bắc Kạn': ['bach thong', 'cho don', 'cho moi', 'na ri', 'ngan son', 'ba be', 'pac nam'],
  'Bạc Liêu': ['gia rai', 'dong hai', 'hong dan', 'phuoc long', 'vinh loi'],
  'Bắc Ninh': ['tu son', 'que vo', 'thuan thanh', 'gia binh', 'luong tai', 'tien du', 'yen phong'],
  'Bến Tre': ['ba tri', 'binh dai', 'chau thanh', 'cho lach', 'giong trom', 'mo cay', 'mo cay bac', 'mo cay nam', 'thanh phu'],
  'Bình Định': ['quy nhon', 'an nhon', 'hoai nhon', 'an lao', 'hoai an', 'phu cat', 'phu my', 'tay son', 'tuy phuoc', 'van canh', 'vinh thanh'],
  'Bình Dương': ['thu dau mot', 'di an', 'thuan an', 'ben cat', 'tan uyen', 'bac tan uyen', 'bau bang', 'dau tieng', 'phu giao'],
  'Bình Phước': ['dong xoai', 'binh long', 'phuoc long', 'chon thanh', 'bu dang', 'bu dop', 'bu gia map', 'dong phu', 'hon quan', 'loc ninh', 'phu rieng'],
  'Bình Thuận': ['phan thiet', 'tuy phong', 'bac binh', 'ham thuan bac', 'ham thuan nam', 'ham tan', 'duc linh', 'tanh linh', 'phu quy', 'mui ne'],
  'Cà Mau': ['cai nuoc', 'dam doi', 'ngoc hien', 'phu tan', 'thoi binh', 'tran van thoi', 'u minh'],
  'Cao Bằng': ['bao lac', 'bao lam', 'ha quang', 'ha lang', 'hoa an', 'nguyen binh', 'quang hoa', 'thach an', 'trung khanh'],
  'Đắk Lắk': ['buon ma thuot', 'buon me thuot', 'buon ho', 'ea hleo', 'ea sup', 'krong nang', 'krong buk', 'krong pac', 'krong bong', 'krong ana', 'cu mgar', 'cu kuin', 'buon don', 'ea kar'],
  'Đắk Nông': ['gia nghia', 'cu jut', 'dak glong', 'dak mil', 'dak rlap', 'dak song', 'krong no', 'tuy duc'],
  'Điện Biên': ['dien bien phu', 'muong lay', 'muong nhe', 'muong cha', 'tua chua', 'tuan giao', 'muong ang', 'nam po', 'dien bien dong'],
  'Đồng Nai': ['bien hoa', 'long khanh', 'long thanh', 'nhon trach', 'trang bom', 'vinh cuu', 'xuan loc', 'cam my', 'dinh quan', 'tan phu', 'thong nhat'],
  'Đồng Tháp': ['cao lanh', 'sa dec', 'hong ngu', 'tam nong', 'tan hong', 'thanh binh', 'thap muoi', 'lap vo', 'lai vung', 'chau thanh'],
  'Gia Lai': ['pleiku', 'an khe', 'ayun pa', 'chu pah', 'chu prong', 'chu se', 'chu puh', 'dak doa', 'dak po', 'duc co', 'ia grai', 'ia pa', 'kong chro', 'krong pa', 'mang yang', 'phu thien'],
  'Hà Giang': ['bac me', 'bac quang', 'dong van', 'hoang su phi', 'meo vac', 'quan ba', 'vi xuyen', 'xin man', 'yen minh'],
  'Hà Nam': ['phu ly', 'duy tien', 'kim bang', 'ly nhan', 'thanh liem', 'binh luc'],
  'Hà Tĩnh': ['hong linh', 'ky anh', 'can loc', 'cam xuyen', 'duc tho', 'huong khe', 'huong son', 'loc ha', 'nghi xuan', 'thach ha', 'vu quang'],
  'Hải Dương': ['chi linh', 'kinh mon', 'binh giang', 'cam giang', 'gia loc', 'kim thanh', 'nam sach', 'ninh giang', 'thanh ha', 'thanh mien', 'tu ky'],
  'Hậu Giang': ['vi thanh', 'nga bay', 'long my', 'chau thanh', 'chau thanh a', 'phung hiep', 'vi thuy'],
  'Hòa Bình': ['cao phong', 'da bac', 'kim boi', 'lac son', 'lac thuy', 'luong son', 'mai chau', 'tan lac', 'yen thuy'],
  'Hưng Yên': ['my hao', 'an thi', 'khoai chau', 'kim dong', 'phu cu', 'tien lu', 'van giang', 'van lam', 'yen my'],
  'Khánh Hòa': ['nha trang', 'cam ranh', 'ninh hoa', 'van ninh', 'dien khanh', 'khanh vinh', 'khanh son', 'cam lam', 'truong sa'],
  'Kiên Giang': ['rach gia', 'ha tien', 'phu quoc', 'an bien', 'an minh', 'chau thanh', 'giang thanh', 'giong rieng', 'go quao', 'hon dat', 'kien hai', 'kien luong', 'tan hiep', 'u minh thuong', 'vinh thuan'],
  'Kon Tum': ['dak glei', 'dak ha', 'dak to', 'ia hdrai', 'kon plong', 'kon ray', 'ngoc hoi', 'sa thay', 'tu mo rong'],
  'Lai Châu': ['muong te', 'nam nhun', 'phong tho', 'sin ho', 'tam duong', 'tan uyen', 'than uyen'],
  'Lâm Đồng': ['da lat', 'dalat', 'bao loc', 'bao lam', 'cat tien', 'da huoai', 'da teh', 'di linh', 'don duong', 'duc trong', 'lac duong', 'lam ha'],
  'Lạng Sơn': ['bac son', 'binh gia', 'cao loc', 'chi lang', 'dinh lap', 'huu lung', 'loc binh', 'trang dinh', 'van lang', 'van quan'],
  'Lào Cai': ['sa pa', 'sapa', 'bat xat', 'bao thang', 'bao yen', 'bac ha', 'muong khuong', 'si ma cai', 'van ban'],
  'Long An': ['tan an', 'kien tuong', 'ben luc', 'can duoc', 'can giuoc', 'chau thanh', 'duc hoa', 'duc hue', 'moc hoa', 'tan hung', 'tan thanh', 'tan tru', 'thu thua', 'vinh hung'],
  'Nam Định': ['giao thuy', 'hai hau', 'my loc', 'nam truc', 'nghia hung', 'truc ninh', 'vu ban', 'xuan truong', 'y yen'],
  'Nghệ An': ['tp vinh', 'thanh pho vinh', 'cua lo', 'thai hoa', 'hoang mai', 'do luong', 'dien chau', 'quynh luu', 'nghi loc', 'nam dan', 'hung nguyen', 'thanh chuong', 'anh son', 'con cuong', 'tan ky', 'nghia dan', 'quy hop', 'quy chau', 'que phong', 'ky son', 'tuong duong', 'yen thanh'],
  'Ninh Bình': ['tam diep', 'gia vien', 'hoa lu', 'kim son', 'nho quan', 'yen khanh', 'yen mo'],
  'Ninh Thuận': ['phan rang', 'thap cham', 'bac ai', 'ninh hai', 'ninh phuoc', 'ninh son', 'thuan bac', 'thuan nam'],
  'Phú Thọ': ['viet tri', 'cam khe', 'doan hung', 'ha hoa', 'lam thao', 'phu ninh', 'tam nong', 'tan son', 'thanh ba', 'thanh son', 'thanh thuy', 'yen lap'],
  'Phú Yên': ['tuy hoa', 'song cau', 'dong hoa', 'dong xuan', 'phu hoa', 'son hoa', 'song hinh', 'tay hoa', 'tuy an'],
  'Quảng Bình': ['dong hoi', 'ba don', 'bo trach', 'le thuy', 'minh hoa', 'quang trach', 'tuyen hoa'],
  'Quảng Nam': ['tam ky', 'hoi an', 'dien ban', 'bac tra my', 'nam tra my', 'dai loc', 'duy xuyen', 'dong giang', 'hiep duc', 'nam giang', 'nong son', 'nui thanh', 'phu ninh', 'phuoc son', 'que son', 'tay giang', 'thang binh', 'tien phuoc'],
  'Quảng Ngãi': ['duc pho', 'ba to', 'binh son', 'minh long', 'mo duc', 'nghia hanh', 'son ha', 'son tay', 'son tinh', 'tra bong', 'tu nghia', 'ly son'],
  'Quảng Ninh': ['ha long', 'cam pha', 'mong cai', 'uong bi', 'dong trieu', 'quang yen', 'ba che', 'binh lieu', 'co to', 'dam ha', 'hai ha', 'tien yen', 'van don'],
  'Quảng Trị': ['dong ha', 'gio linh', 'vinh linh', 'hai lang', 'trieu phong', 'cam lo', 'huong hoa', 'khe sanh', 'lao bao', 'dakrong', 'da krong', 'con co'],
  'Sóc Trăng': ['nga nam', 'vinh chau', 'chau thanh', 'cu lao dung', 'ke sach', 'long phu', 'my tu', 'my xuyen', 'thanh tri', 'tran de'],
  'Sơn La': ['moc chau', 'mai son', 'muong la', 'quynh nhai', 'song ma', 'sop cop', 'thuan chau', 'van ho', 'yen chau', 'bac yen'],
  'Tây Ninh': ['hoa thanh', 'trang bang', 'ben cau', 'chau thanh', 'duong minh chau', 'go dau', 'tan bien', 'tan chau'],
  'Thái Bình': ['dong hung', 'hung ha', 'kien xuong', 'quynh phu', 'thai thuy', 'tien hai', 'vu thu'],
  'Thái Nguyên': ['song cong', 'pho yen', 'dai tu', 'dinh hoa', 'dong hy', 'phu binh', 'phu luong', 'vo nhai'],
  'Thanh Hóa': ['sam son', 'bim son', 'nghi son', 'ba thuoc', 'cam thuy', 'dong son', 'ha trung', 'hau loc', 'hoang hoa', 'lang chanh', 'muong lat', 'nga son', 'ngoc lac', 'nhu thanh', 'nhu xuan', 'nong cong', 'quan hoa', 'quan son', 'quang xuong', 'thach thanh', 'thieu hoa', 'tho xuan', 'thuong xuan', 'trieu son', 'vinh loc', 'yen dinh'],
  'Thừa Thiên Huế': ['huong thuy', 'huong tra', 'phong dien', 'quang dien', 'phu vang', 'phu loc', 'a luoi', 'nam dong'],
  'Tiền Giang': ['my tho', 'go cong', 'cai lay', 'cai be', 'chau thanh', 'cho gao', 'go cong dong', 'go cong tay', 'tan phu dong', 'tan phuoc'],
  'Trà Vinh': ['duyen hai', 'cang long', 'cau ke', 'cau ngang', 'chau thanh', 'tieu can', 'tra cu'],
  'Tuyên Quang': ['chiem hoa', 'ham yen', 'lam binh', 'na hang', 'son duong', 'yen son'],
  'Vĩnh Long': ['binh minh', 'binh tan', 'long ho', 'mang thit', 'tam binh', 'tra on', 'vung liem'],
  'Vĩnh Phúc': ['vinh yen', 'phuc yen', 'binh xuyen', 'lap thach', 'song lo', 'tam dao', 'tam duong', 'vinh tuong', 'yen lac'],
  'Yên Bái': ['nghia lo', 'luc yen', 'mu cang chai', 'tram tau', 'tran yen', 'van chan', 'van yen', 'yen binh'],
};

/** Everyday phrases that happen to be district names ("bình minh", "thống nhất", "tra cứu"…) — never treated as places. */
const COMMON_PHRASES = new Set(['binh minh', 'thong nhat', 'thanh binh', 'yen binh', 'tra cu', 'la gi', 'co do', 'o mon', 'nam can', 'dong hai', 'duyen hai']);

/** DISTRICTS minus ambiguous names: in two provinces, equal to a province alias, one word, or an everyday phrase. */
export const DISTRICT_TABLE: { name: string; aliases: string[] }[] = (() => {
  const owners = new Map<string, Set<string>>();
  for (const [prov, ds] of Object.entries(DISTRICTS)) for (const d of ds) owners.set(d, (owners.get(d) ?? new Set()).add(prov));
  const provinceAliases = new Set(VN_PROVINCES);
  const keep = (d: string) => owners.get(d)!.size === 1 && !provinceAliases.has(d) && d.includes(' ') && !COMMON_PHRASES.has(d)
    || ['pleiku', 'dalat', 'sapa', 'dakrong'].includes(d);
  return Object.entries(DISTRICTS).map(([name, ds]) => ({ name, aliases: [...new Set(ds.filter(keep))] }));
})();
