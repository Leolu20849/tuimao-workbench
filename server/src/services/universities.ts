// Built-in university attribute tagger for Chinese 985/211/C9 and QS Top 50/100/200 institutions

const C9_SCHOOLS = [
  '清华大学', '北京大学', '复旦大学', '上海交通大学', '浙江大学',
  '中国科学技术大学', '南京大学', '哈尔滨工业大学', '西安交通大学',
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

const QS50_PATTERNS: Array<string> = [
  'mit', 'massachusetts institute of technology', '麻省理工',
  'imperial college', '帝国理工',
  'oxford', '牛津',
  'harvard', '哈佛',
  'cambridge', '剑桥',
  'stanford', '斯坦福',
  'eth zurich', '苏黎世联邦理工',
  'national university of singapore', 'nus', '新加坡国立',
  'ucl', 'university college london', '伦敦大学学院',
  'caltech', 'california institute of technology', '加州理工',
  'upenn', 'university of pennsylvania', '宾夕法尼亚大学',
  'uc berkeley', 'berkeley', '伯克利',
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
  'king\'s college london', 'kcl', '伦敦国王学院',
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
  'rwth aachen', '亚琛工业大学',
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

export function inferSchoolTags(universityRaw: string, existingTags: string[] = []): string[] {
  const tags = new Set<string>(existingTags.filter(Boolean));
  const raw = (universityRaw || '').trim();
  if (!raw) return Array.from(tags);

  const lower = raw.toLowerCase();

  let isDomestic = false;
  if (C9_SCHOOLS.some((s) => raw.includes(s))) {
    tags.add('C9');
    tags.add('985');
    tags.add('211');
    isDomestic = true;
  } else if (SCHOOLS_985.some((s) => raw.includes(s))) {
    tags.add('985');
    tags.add('211');
    isDomestic = true;
  } else if (SCHOOLS_211_EXTRA.some((s) => raw.includes(s))) {
    tags.add('211');
    isDomestic = true;
  }

  if (QS50_PATTERNS.some((p) => lower.includes(p))) {
    tags.add('QS50');
    tags.add('QS100');
  } else if (QS100_EXTRA_PATTERNS.some((p) => lower.includes(p))) {
    tags.add('QS100');
  } else if (QS200_EXTRA_PATTERNS.some((p) => lower.includes(p))) {
    tags.add('QS200');
  }

  // Heuristic for overseas university: contains English words or known foreign country/city markers and not domestic 985/211
  const looksOverseas =
    !isDomestic &&
    (/[a-zA-Z]{4,}/.test(raw) ||
      /(美国|英国|德国|法国|日本|新加坡|香港|瑞士|荷兰|澳洲|澳大利亚|加拿大|瑞典|韩国|帝国|剑桥|牛津|哈佛|斯坦福|麻省|伯克利|卡内基|慕尼黑|代尔夫特|苏黎世|洛桑|墨尔本|悉尼|南洋|新加坡国立)/.test(
        raw
      ));

  if (looksOverseas) {
    tags.add('海外高校');
  }

  // Keep canonical order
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
