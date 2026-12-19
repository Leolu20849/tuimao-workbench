// Built-in university attribute tagger for Chinese 985/211/C9 and QS Top 50/100/200 institutions

export interface EducationEntry {
  degree?: string;
  school?: string;
  major?: string;
  start_year?: number | null;
  end_year?: number | null;
}

const C9_SCHOOLS = [
  '清华大学', '北京大学', '复旦大学', '上海交通大学', '浙江大学',
  '中国科学技术大学', '南京大学', '哈尔滨工业大学', '西安交通大学',
];

const C9_ALIASES: Array<string | RegExp> = [
  '清华',
  '北大',
  '复旦',
  '上交大',
  '上交',
  '浙大',
  '中科大',
  '哈工大',
  '西交大',
  '西交',
  // Avoid matching 河南大学/海南大学/湖南大学/江南大学/中南大学/东南大学/西南大学/云南大学/暨南大学
  /(?<![\u4e00-\u9fff])南大(?![\u4e00-\u9fff])/,
  // Domestic English names for C9
  /\btsinghua\b/i,
  /\bpeking\s+university\b/i,
  /\bpku\b/i,
  /\bfudan\b/i,
  /\bshanghai\s+jiao\s*tong\b/i,
  /\bsjtu\b/i,
  /\bzhejiang\s+university\b/i,
  /\bzju\b/i,
  /\bustc\b/i,
  /\buniversity\s+of\s+science\s+and\s+technology\s+of\s+china\b/i,
  /\bnanjing\s+university\b/i,
  /\bnju\b/i,
  /\bharbin\s+institute\s+of\s+technology\b/i,
  /\bxi'?an\s+jiao\s*tong\b/i,
  /\bxjtu\b/i,
];

const SCHOOLS_985 = [
  ...C9_SCHOOLS,
  '中国人民大学', '北京航空航天大学', '北京理工大学', '中国农业大学', '北京师范大学',
  '中央民族大学', '南开大学', '天津大学', '大连理工大学', '东北大学', '吉林大学',
  '同济大学', '华东师范大学', '东南大学', '厦门大学', '山东大学', '中国海洋大学',
  '武汉大学', '华中科技大学', '中南大学', '湖南大学', '国防科技大学', '中山大学',
  '华南理工大学', '四川大学', '电子科技大学', '重庆大学', '西北工业大学',
  '西北农林科技大学', '兰州大学',
];

const SCHOOLS_985_ALIASES: Array<string | RegExp> = [
  '北航',
  '北理工',
  '北理',
  '北师大',
  '南开',
  '天大',
  '大连理工',
  '同济',
  '华东师大',
  '厦大',
  '武大',
  '华科',
  '华中科大',
  '国防科大',
  '华南理工',
  '川大',
  '电子科大',
  '成电',
  '西工大',
  '西农',
  '兰大',
  /(?<![\u4e00-\u9fff])人大(?![\u4e00-\u9fff])/,
  /(?<![\u4e00-\u9fff])山大(?![\u4e00-\u9fff])/,
  /(?<![\u4e00-\u9fff])吉大(?![\u4e00-\u9fff])/,
  /(?<![\u4e00-\u9fff])重大(?![\u4e00-\u9fff])/,
  /\bbeihang\b/i,
  /\btongji\b/i,
  /\bwuhan\s+university\b/i,
  /\bhuazhong\s+university\b/i,
  /\bhust\b/i,
  /\bsun\s+yat[- ]sen\b/i,
  /\bsysu\b/i,
  /\bnankai\b/i,
  /\btianjin\s+university\b/i,
  /\bxiamen\s+university\b/i,
  /\bsichuan\s+university\b/i,
  /\buestc\b/i,
  /\bnorthwestern\s+polytechnical\b/i,
];

const SCHOOLS_211_EXTRA = [
  '北京交通大学', '北京工业大学', '北京科技大学', '北京化工大学', '北京邮电大学',
  '北京林业大学', '北京中医药大学', '北京外国语大学', '中国传媒大学', '对外经济贸易大学',
  '中央财经大学', '中国政法大学', '华北电力大学', '中国石油大学', '中国矿业大学',
  '中国地质大学', '河北工业大学', '太原理工大学', '内蒙古大学', '辽宁大学', '大连海事大学',
  '延边大学', '东北师范大学', '哈尔滨工程大学', '东北农业大学', '东北林业大学',
  '华东理工大学', '东华大学', '上海财经大学', '上海外国语大学', '上海大学',
  '苏州大学', '南京航空航天大学', '南京理工大学', '河海大学', '江南大学', '南京农业大学',
  '中国药科大学', '南京师范大学', '安徽大学', '合肥工业大学', '福州大学', '南昌大学',
  '郑州大学', '武汉理工大学', '华中农业大学', '华中师范大学', '中南财经政法大学',
  '湖南师范大学', '暨南大学', '华南师范大学', '广西大学', '海南大学', '西南交通大学',
  '西南财经大学', '四川农业大学', '西南大学', '贵州大学', '云南大学', '西藏大学',
  '西北大学', '西安电子科技大学', '长安大学', '陕西师范大学', '青海大学', '宁夏大学',
  '新疆大学', '石河子大学', '中国科学院大学', '南方科技大学', '上海科技大学',
];

const SCHOOLS_211_ALIASES: Array<string | RegExp> = [
  '中科院',
  '中国科学院',
  '国科大',
  '南科大',
  '上科大',
  '北邮',
  '北交大',
  '北科大',
  '北化',
  '央财',
  '对外经贸',
  '华电',
  '哈工程',
  '华理',
  '上财',
  '南航',
  '南理工',
  '合工大',
  '武理',
  '西南交大',
  '西电',
  '陕师大',
  /\bucas\b/i,
  /\bchinese\s+academy\s+of\s+sciences\b/i,
  /\bsustech\b/i,
  /\bshanghaitech\b/i,
  /\bbupt\b/i,
  /\bxidian\b/i,
];

// Domestic mainland China markers that are NOT 985/211 (prevents false overseas / NTU matches like 南通大学)
const DOMESTIC_NON_211_MARKERS: Array<string | RegExp> = [
  '南通大学',
  '深圳大学',
  '杭州电子科技大学',
  '南京邮电大学',
  '重庆邮电大学',
  '燕山大学',
  '湘潭大学',
  '山西大学',
  '西湖大学',
  '鹏城实验室',
  '之江实验室',
];

const QS50_PATTERNS: Array<string> = [
  'mit', 'massachusetts institute of technology', '麻省理工',
  'imperial college', '帝国理工',
  'oxford', '牛津',
  'harvard', '哈佛',
  'cambridge', '剑桥',
  'stanford', '斯坦福',
  'eth zurich', 'eth', '苏黎世联邦理工',
  'national university of singapore', 'nus', '新加坡国立',
  'ucl', 'university college london', '伦敦大学学院',
  'caltech', 'california institute of technology', '加州理工',
  'upenn', 'university of pennsylvania', '宾夕法尼亚大学',
  'uc berkeley', 'ucb', 'berkeley', '伯克利',
  'university of melbourne', '墨尔本大学',
  'peking university', '北京大学',
  'nanyang technological', 'ntu', '南洋理工',
  'cornell', '康奈尔',
  'university of hong kong', 'hku', '香港大学',
  'university of sydney', '悉尼大学',
  'unsw', 'new south wales', '新南威尔士',
  'tsinghua', '清华大学',
  'university of chicago', '芝加哥大学',
  'princeton', '普林斯顿',
  'yale', '耶鲁',
  'psl', '巴黎文理',
  'university of toronto', '多伦多大学',
  'epfl', '洛桑联邦理工',
  'edinburgh', '爱丁堡大学',
  'tum', 'technical university of munich', '慕尼黑工业',
  'mcgill', '麦吉尔',
  'anu', 'australian national', '澳大利亚国立',
  'seoul national', '首尔大学',
  'johns hopkins', '约翰霍普金斯',
  'university of tokyo', '东京大学',
  'columbia university', '哥伦比亚大学',
  'university of manchester', '曼彻斯特大学',
  'chinese university of hong kong', 'cuhk', '香港中文大学',
  'monash', '莫纳什',
  'ubc', 'british columbia', '英属哥伦比亚',
  'fudan', '复旦大学',
  "king's college london", 'kcl', '伦敦国王学院',
  'university of queensland', '昆士兰大学',
  'ucla', '加州大学洛杉矶',
  'nyu', 'new york university', '纽约大学',
  'university of michigan', '密歇根大学',
  'shanghai jiao tong', '上海交通大学',
  'hkust', '香港科技大学',
  'zhejiang university', '浙江大学',
  'delft', 'tu delft', '代尔夫特理工',
  'kyoto university', '京都大学',
  'northwestern university', '西北大学(美)',
  'cmu', 'carnegie mellon', '卡内基梅隆',
];

const QS100_EXTRA_PATTERNS: Array<string> = [
  'kaist', '韩国科学技术院',
  'university of amsterdam', '阿姆斯特丹大学',
  'lse', 'london school of economics', '伦敦政治经济',
  'duke university', '杜克大学',
  'university of bristol', '布里斯托大学',
  'polyu', 'hong kong polytechnic', '香港理工大学',
  'cityu', 'city university of hong kong', '香港城市大学',
  'lmu munich', '慕尼黑大学',
  'university of warwick', '华威大学',
  'university of texas at austin', 'ut austin', '德克萨斯大学奥斯汀',
  'uiuc', 'illinois urbana', '伊利诺伊大学厄巴纳',
  'ucsd', 'san diego', '加州大学圣地亚哥',
  'university of washington', '华盛顿大学',
  'kth', '皇家理工',
  'ku leuven', '鲁汶大学',
  'university of glasgow', '格拉斯哥大学',
  'university of southampton', '南安普顿大学',
  'university of leeds', '利兹大学',
  'university of birmingham', '伯明翰大学',
  'durham university', '杜伦大学',
  'osaka university', '大阪大学',
  'tokyo institute of technology', '东京工业大学',
  'georgia tech', 'georgia institute of technology', '佐治亚理工',
  'purdue', '普渡大学',
  'brown university', '布朗大学',
  'university of auckland', '奥克兰大学',
  'university of western australia', '西澳大学',
  'university of adelaide', '阿德莱德大学',
  'university of alberta', '阿尔伯塔大学',
  'heidelberg', '海德堡大学',
  'rwth aachen', 'rwth', '亚琛工业大学',
  'sorbonne', '索邦大学',
  'lund university', '隆德大学',
  'uppsala', '乌普萨拉大学',
  'university of copenhagen', '哥本哈根大学',
  'university of zurich', '苏黎世大学',
  'ustc', '中国科学技术大学',
  'nanjing university', '南京大学',
];

const QS200_EXTRA_PATTERNS: Array<string> = [
  'university of sheffield', '谢菲尔德大学',
  'university of nottingham', '诺丁汉大学',
  'queen mary', '伦敦玛丽女王',
  'newcastle university', '纽卡斯尔大学',
  'lancaster university', '兰卡斯特大学',
  'university of waterloo', '滑铁卢大学',
  'rice university', '莱斯大学',
  'usc', 'southern california', '南加州大学',
  'uc davis', 'uc irvine', 'uc santa barbara',
  'penn state', '宾夕法尼亚州立',
  'ohio state', '俄亥俄州立',
  'boston university', '波士顿大学',
  'wisconsin-madison', '威斯康星大学麦迪逊',
  'maryland', '马里兰大学',
  'kit', 'karlsruhe', '卡尔斯鲁厄理工',
  'tu berlin', '柏林工业大学',
  'eindhoven', '埃因霍温理工',
  'aalto', '阿尔托大学',
  'dtu', '丹麦技术大学',
  'tohoku university', '东北大学(日)',
  'nagoya university', '名古屋大学',
  'postech', '浦项工科',
  'yonsei', '延世大学',
  'korea university', '高丽大学',
  'wuhan university', '武汉大学',
  'tongji', '同济大学',
  'harbin institute of technology', '哈尔滨工业大学',
];

// Chinese domestic aliases that also imply QS tiers
const DOMESTIC_ALIAS_QS50 = ['清华', '北大', '复旦', '上交', '浙大'];
const DOMESTIC_ALIAS_QS100 = ['中科大', /(?:(?<![\u4e00-\u9fff])南大(?![\u4e00-\u9fff]))/];
const DOMESTIC_ALIAS_QS200 = ['武大', '同济', '哈工大'];

const OVERSEAS_CHINESE_REGEX =
  /(美国|英国|德国|法国|日本|新加坡|香港|瑞士|荷兰|澳洲|澳大利亚|加拿大|瑞典|韩国|帝国|剑桥|牛津|哈佛|斯坦福|麻省|伯克利|卡内基|慕尼黑|代尔夫特|苏黎世|洛桑|墨尔本|悉尼|南洋|新加坡国立|芝加哥|普林斯顿|耶鲁|哥伦比亚|康奈尔|宾夕法尼亚|多伦多|爱丁堡|麦吉尔|东京|京都|首尔|约翰霍普金斯|曼彻斯特|莫纳什|昆士兰|纽约大学|密歇根|西北大学\(美\)|杜克|布里斯托|华威|德克萨斯|伊利诺伊|华盛顿大学|鲁汶|佐治亚理工|普渡|布朗|海德堡|亚琛|索邦|滑铁卢|卡尔斯鲁厄|柏林工业|埃因霍温|阿尔托|丹麦技术|浦项|延世|高丽|伦敦|巴黎文理|阿姆斯特丹|格拉斯哥|南安普顿|利兹|伯明翰|杜伦|大阪|奥克兰|西澳|阿德莱德|阿尔伯塔|隆德|乌普萨拉|哥本哈根|谢菲尔德|诺丁汉|纽卡斯尔|兰卡斯特|莱斯|南加州|波士顿|威斯康星|马里兰|名古屋)/;

const OVERSEAS_SHORT_ACRONYM_REGEX =
  /(?<![a-z0-9])(mit|eth|nus|ntu|cmu|ucl|lse|nyu|ucla|ucb|epfl|kth|tum|rwth|kit|dtu|anu|ubc|kcl|usc|psl|hku|cuhk|hkust|uiuc|ucsd|kaist|lmu|unsw|upenn|caltech|cityu|polyu|postech)(?![a-z0-9])/i;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePattern(pattern: string): RegExp | string {
  // Use ASCII word-boundary matching for pure Latin/English patterns to prevent substring false positives (e.g. mit in Smith/Summit)
  if (/^[a-z0-9\s'.-]+$/i.test(pattern)) {
    return new RegExp(`(?<![a-z0-9])${escapeRegex(pattern)}(?![a-z0-9])`, 'i');
  }
  return pattern;
}

const QS50_COMPILED = QS50_PATTERNS.map((p) => ({ raw: p, matcher: compilePattern(p) }));
const QS100_COMPILED = QS100_EXTRA_PATTERNS.map((p) => ({ raw: p, matcher: compilePattern(p) }));
const QS200_COMPILED = QS200_EXTRA_PATTERNS.map((p) => ({ raw: p, matcher: compilePattern(p) }));

function matchesAny(text: string, patterns: Array<string | RegExp>): boolean {
  return patterns.some((p) => (typeof p === 'string' ? text.includes(p) : p.test(text)));
}

function matchesCompiledQS(
  segment: string,
  compiled: Array<{ raw: string; matcher: RegExp | string }>,
  isMainlandDomestic: boolean
): boolean {
  return compiled.some(({ raw, matcher }) => {
    // Prevent "南通大学 (NTU)" from falsely matching Nanyang Technological University
    if (raw === 'ntu' && isMainlandDomestic) return false;
    if (typeof matcher === 'string') return segment.includes(matcher);
    return matcher.test(segment);
  });
}

function splitUniversitySegments(raw: string): string[] {
  return raw
    .split(/[\/,，、;；|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function evaluateSegment(segment: string, tags: Set<string>): void {
  // Explicitly detect foreign homonyms like 美国西北大学 / 西北大学(美) / 日本东北大学 / 东北大学(日)
  const isForeignHomonym =
    /(美国.*西北大学|西北大学\s*[\(（]美[\)）]|northwestern\s+university|日本.*东北大学|东北大学\s*[\(（]日[\)）]|tohoku\s+university)/i.test(
      segment
    );

  // Check domestic mainland China tiers
  const isC9 = !isForeignHomonym && (matchesAny(segment, C9_SCHOOLS) || matchesAny(segment, C9_ALIASES));
  const is985 =
    !isForeignHomonym &&
    (isC9 || matchesAny(segment, SCHOOLS_985) || matchesAny(segment, SCHOOLS_985_ALIASES));
  const is211 =
    !isForeignHomonym &&
    (is985 || matchesAny(segment, SCHOOLS_211_EXTRA) || matchesAny(segment, SCHOOLS_211_ALIASES));
  const isOtherDomestic =
    !isForeignHomonym &&
    (matchesAny(segment, DOMESTIC_NON_211_MARKERS) ||
      // Generic mainland Chinese school name without overseas hints (e.g. 某某大学/学院/研究院)
      (/[\u4e00-\u9fff]{2,}(?:大学|学院|研究院|实验室|科学院)/.test(segment) && !OVERSEAS_CHINESE_REGEX.test(segment)));

  const isMainlandDomestic = is211 || isOtherDomestic;

  if (isC9) {
    tags.add('C9');
    tags.add('985');
    tags.add('211');
  } else if (is985) {
    tags.add('985');
    tags.add('211');
  } else if (is211) {
    tags.add('211');
  }

  // Check QS tiers independently per segment
  const isQs50 =
    matchesCompiledQS(segment, QS50_COMPILED, isMainlandDomestic) ||
    matchesAny(segment, DOMESTIC_ALIAS_QS50);
  const isQs100 =
    !isQs50 &&
    (matchesCompiledQS(segment, QS100_COMPILED, isMainlandDomestic) ||
      matchesAny(segment, DOMESTIC_ALIAS_QS100));
  const isQs200 =
    !isQs50 &&
    !isQs100 &&
    (matchesCompiledQS(segment, QS200_COMPILED, isMainlandDomestic) ||
      matchesAny(segment, DOMESTIC_ALIAS_QS200));

  if (isQs50) {
    tags.add('QS50');
    tags.add('QS100');
  } else if (isQs100) {
    tags.add('QS100');
  } else if (isQs200) {
    tags.add('QS200');
  }

  // Determine whether this specific segment is an overseas/HK/foreign university
  const looksOverseasSegment =
    !isMainlandDomestic &&
    (OVERSEAS_CHINESE_REGEX.test(segment) ||
      OVERSEAS_SHORT_ACRONYM_REGEX.test(segment) ||
      /[a-zA-Z]{4,}/.test(segment));

  if (looksOverseasSegment) {
    tags.add('海外高校');
  }
}

export function inferSchoolTags(universityRaw: string, existingTags: string[] = []): string[] {
  const tags = new Set<string>(existingTags.filter(Boolean));
  const raw = (universityRaw || '').trim();
  if (!raw) return sortSchoolTags(tags);

  const segments = splitUniversitySegments(raw);
  for (const seg of segments) {
    evaluateSegment(seg, tags);
  }

  return sortSchoolTags(tags);
}

export function inferSchoolTagsFromProfile(
  universityRaw: string,
  educationHistory: EducationEntry[] = [],
  existingTags: string[] = []
): string[] {
  const schools = [
    universityRaw,
    ...(Array.isArray(educationHistory) ? educationHistory.map((e) => e?.school || '') : []),
  ]
    .filter(Boolean)
    .join(' / ');
  return inferSchoolTags(schools, existingTags);
}

function sortSchoolTags(tags: Set<string>): string[] {
  const order = ['QS50', 'QS100', 'QS200', 'C9', '985', '211', '海外高校', '双一流'];
  return Array.from(tags).sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}
