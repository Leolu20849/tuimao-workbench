import type { WorkExperienceEntry } from './types.ts';

/**
 * Pure text normalization & field parsing utilities shared by all site adapters.
 * Safe to run in both browser content scripts and Node unit tests.
 */

export const MAX_RAW_TEXT_LENGTH = 12000;

export const NON_PROFILE_HINT =
  '未检测到单人简历详情，可划选正文后用「全文 AI 解析」或「截屏视觉解析」';

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g;

export function stripZeroWidth(input: string | null | undefined): string {
  if (!input) return '';
  return input.replace(ZERO_WIDTH_RE, '').replace(/[\u00A0\u3000]/g, ' ');
}

export function cleanText(input: string | null | undefined): string {
  if (!input) return '';
  return stripZeroWidth(input)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function cleanInline(input: string | null | undefined): string {
  return cleanText(input).replace(/\s*\n\s*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

export function cleanPunctuation(input: string | null | undefined): string {
  const inline = cleanInline(input);
  if (!inline) return '';
  return inline
    .replace(/([·•|｜/,:：，、;；—–-])(?:\s*\1)+/g, '$1')
    .replace(/^[·•|｜/,:：，、;；\-—–\s]+/, '')
    .replace(/[·•|｜/,:：，、;；\-—–\s]+$/, '')
    .trim();
}

const DATE_RANGE_NOISE_RE =
  /(?:\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+)?(?:19|20)\d{2}(?:[./年-]\d{1,2}月?)?\s*[-~～至—–]\s*(?:至今|现在|目前|Present|Current|Now|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+)?(?:19|20)\d{2}(?:[./年-]\d{1,2}月?)?)/gi;

const INLINE_DURATION_NOISE_RE =
  /(?:[·•|｜(（\s]*(?:\d{1,2}\s*(?:yrs?|years?|年)\s*)?(?:\d{1,2}\s*(?:mos?|months?|个月))[)）]?|\b\d{1,2}\s*(?:yrs?|years?)\b)/gi;

const TITLE_NOISE_SUFFIX_RE =
  /(?:\s*[·•|｜/—–-]\s*(?:Full[- ]?time|Part[- ]?time|Contract|Freelance|Internship|Self[- ]?employed|全职|兼职|实习|社招|校招|外包|在职|已认证|认证|活跃|在线))+$|\s*[（(](?:急聘|热招|全职|兼职|实习|在职|已认证|认证|可内推|高薪|双休|偏技术|偏管理)[）)]\s*$/gi;

const COMPANY_NOISE_SUFFIX_RE =
  /(?:\s*[·•|｜/—–-]\s*(?:Full[- ]?time|Part[- ]?time|Contract|Internship|Self[- ]?employed|全职|兼职|实习|已认证|未认证|已上市|上市公司|未融资|不需要融资|[A-E]轮(?:及以上)?))+$|\s*[（(](?:已认证|未认证|已上市|上市公司|全职|实习|外包)[）)]\s*$/gi;

export function cleanJobTitle(input: string | null | undefined): string {
  const base = cleanPunctuation(
    cleanInline(input)
      .replace(DATE_RANGE_NOISE_RE, ' ')
      .replace(INLINE_DURATION_NOISE_RE, ' ')
  );
  let prev = '';
  let curr = base;
  while (curr !== prev) {
    prev = curr;
    curr = cleanPunctuation(curr.replace(TITLE_NOISE_SUFFIX_RE, ''));
  }
  return curr.slice(0, 60);
}

export function cleanCompanyName(input: string | null | undefined): string {
  const base = cleanPunctuation(
    cleanInline(input)
      .replace(/^(?:现就职于|目前就职于|就职于|任职于|当前公司[:：\s]*|目前公司[:：\s]*|所在公司[:：\s]*)/, '')
      .replace(DATE_RANGE_NOISE_RE, ' ')
      .replace(INLINE_DURATION_NOISE_RE, ' ')
  );
  let prev = '';
  let curr = base;
  while (curr !== prev) {
    prev = curr;
    curr = cleanPunctuation(curr.replace(COMPANY_NOISE_SUFFIX_RE, ''));
  }
  return curr.slice(0, 60);
}

const KNOWN_COMPANY_RE =
  /\b(?:Google(?:\s+DeepMind|\s+Research)?|DeepMind|Alphabet|Meta(?:\s+AI|\s+Platforms|\s+Research)?|Facebook|Apple|Amazon|AWS|Microsoft(?:\s+Research)?|NVIDIA|OpenAI|Anthropic|Tesla|SpaceX|Waymo|Stripe|Databricks|Snowflake|Palantir|Uber|Airbnb|Netflix|Adobe|Salesforce|Oracle|IBM|Intel|AMD|Qualcomm|Samsung|TSMC|Broadcom|Arm|ASML|SAP|Shopify|LinkedIn|Twitter|ByteDance|TikTok|Tencent|Alibaba(?:\s+Cloud|\s+Group)?|Ant\s+Group|Baidu|Huawei|Xiaomi|JD\.?com|Meituan|NetEase|Pinduoduo|SenseTime|Megvii|DJI|Stanford\s+University|MIT|Massachusetts\s+Institute\s+of\s+Technology|Harvard(?:\s+University)?|ETH\s+Zurich|Carnegie\s+Mellon\s+University|UC\s+Berkeley|UCLA|Caltech|Princeton\s+University|Yale\s+University|Columbia\s+University|Cornell\s+University|Oxford\s+University|University\s+of\s+Oxford|University\s+of\s+Cambridge|Cambridge\s+University|Imperial\s+College(?:\s+London)?|UCL|University\s+College\s+London|National\s+University\s+of\s+Singapore|Nanyang\s+Technological\s+University|University\s+of\s+Toronto|University\s+of\s+Waterloo|McGill\s+University|University\s+of\s+Tokyo|Kyoto\s+University|KAIST|Technical\s+University\s+of\s+Munich|TU\s+Munich|EPFL|KTH|University\s+of\s+Melbourne|UNSW|University\s+of\s+Sydney)\b/i;

const KNOWN_COMPANY_SOURCE =
  'Google(?:\\s+DeepMind|\\s+Research)?|DeepMind|Alphabet|Meta(?:\\s+AI|\\s+Platforms|\\s+Research)?|Facebook|Apple|Amazon|AWS|Microsoft(?:\\s+Research)?|NVIDIA|OpenAI|Anthropic|Tesla|SpaceX|Waymo|Stripe|Databricks|Snowflake|Palantir|Uber|Airbnb|Netflix|Adobe|Salesforce|Oracle|IBM|Intel|AMD|Qualcomm|Samsung|TSMC|Broadcom|Arm|ASML|SAP|Shopify|LinkedIn|Twitter|ByteDance|TikTok|Tencent|Alibaba(?:\\s+Cloud|\\s+Group)?|Ant\\s+Group|Baidu|Huawei|Xiaomi|JD\\.?com|Meituan|NetEase|Pinduoduo|SenseTime|Megvii|DJI';

const CN_BRAND_RE =
  /(?:华为|腾讯|字节跳动|字节|阿里|阿里巴巴|阿里云|百度|美团|网易|京东|小米|商汤|旷视|微软|谷歌|蚂蚁|滴滴|快手|拼多多|大疆|比亚迪|宁德时代|中科院|智谱|月之暗面|MiniMax|深度求索|科大讯飞|浪潮|中兴|OPPO|vivo|荣耀|蔚来|理想|小鹏|吉利|平安|招商银行|工商银行|建设银行)/;

const CN_COMPANY_SUFFIX_RE =
  /(?:股份有限公司|有限责任公司|有限公司|公司|集团|有限合伙|研究院|研究所|实验室|工作室|银行|证券|基金|资本|控股|实业|科技|网络|信息技术|软件|智能|人工智能|半导体|芯片|医药|生物|新能源|电子|通信|传媒|咨询|事务所|大学|学院|医院|中心)$/;

const EN_COMPANY_SUFFIX_RE =
  /\b(?:Inc\.?|Ltd\.?|LLC|Limited|Corp\.?|Corporation|Company|Co\.|Group|Holdings?|Technologies?|Technology|Labs?|Laboratory|University|Institute|College|School|Bank|Capital|Partners|Solutions|Systems|Studio|Studios|Networks?|Enterprises?)\b\.?$/i;

const EN_JOB_TITLE_WORD_RE =
  /\b(?:Engineer|Engineering|Scientist|Researcher|Research|Developer|Designer|Manager|Director|Architect|Analyst|Consultant|Specialist|Lead|Leader|Head|Chief|Officer|President|Vice\s+President|VP|SVP|EVP|CTO|CEO|CFO|COO|CIO|CMO|Founder|Co-?Founder|Partner|Associate|Assistant|Intern|Fellow|Postdoc|Postdoctoral|Professor|Lecturer|Instructor|Teacher|Advisor|Coach|Coordinator|Administrator|Supervisor|Representative|Executive|Strategist|Technician|Editor|Writer|Accountant|Recruiter|Marketer|Product|Program|Project|Operations|Sales|Business|Data|Software|Hardware|Machine|AI|ML|Owner|Principal|Staff|Senior|Junior|Trainee|Apprentice|Member)\b/i;

const CN_JOB_TITLE_KEYWORD_RE =
  /(?:工程师|架构师|专家|经理|总监|主管|研究员|科学家|负责人|实习生|总裁|董事长|总经理|创始人|合伙人|顾问|分析师|设计师|产品经理|项目经理|运营|销售|市场|人力|财务|法务|编辑|记者|教师|教授|讲师|博士后|助理|专员|代表|秘书|技术员|运维|开发|测试|算法|研究|架构|主管)/;

export function looksLikeCompanyName(input: string | null | undefined): boolean {
  const text = cleanInline(
    cleanPunctuation(
      cleanInline(input)
        .replace(DATE_RANGE_NOISE_RE, ' ')
        .replace(INLINE_DURATION_NOISE_RE, ' ')
    )
  );
  if (!text || text.length > 96) return false;
  if (KNOWN_COMPANY_RE.test(text) || CN_BRAND_RE.test(text)) return true;
  if (CN_COMPANY_SUFFIX_RE.test(text)) return true;
  if (EN_COMPANY_SUFFIX_RE.test(text)) return true;
  return false;
}

const WHOLE_KNOWN_COMPANY_RE = new RegExp(`^(?:${KNOWN_COMPANY_RE.source})$`, 'i');

const CN_ORG_ONLY_SUFFIX_RE =
  /(?:股份有限公司|有限责任公司|有限公司|公司|集团|有限合伙|研究院|研究所|实验室|工作室|银行|证券|基金|资本|控股|实业|大学|学院|医院)$/;

export function looksLikeJobTitle(input: string | null | undefined): boolean {
  const text = cleanInline(
    cleanPunctuation(
      cleanInline(input)
        .replace(DATE_RANGE_NOISE_RE, ' ')
        .replace(INLINE_DURATION_NOISE_RE, ' ')
    )
  );
  if (!text || text.length > 96) return false;
  if (CN_ORG_ONLY_SUFFIX_RE.test(text)) return false;
  if (WHOLE_KNOWN_COMPANY_RE.test(text)) return false;
  if (EN_COMPANY_SUFFIX_RE.test(text)) return false;
  if (KNOWN_COMPANY_RE.test(text) && !EN_JOB_TITLE_WORD_RE.test(text) && !CN_JOB_TITLE_KEYWORD_RE.test(text)) {
    return false;
  }
  if (EN_JOB_TITLE_WORD_RE.test(text)) return true;
  if (CN_JOB_TITLE_KEYWORD_RE.test(text)) return true;
  return false;
}

const EMPLOYMENT_TYPE_LINE_RE =
  /^(?:Full[- ]?time|Part[- ]?time|Contract|Freelance|Internship|Self[- ]?employed|Temporary|Permanent|Remote|Hybrid|On-?site|全职|兼职|实习|社招|校招|外包)$/i;

const EMPLOYMENT_TYPE_TOKEN_RE =
  /\b(?:Full[- ]?time|Part[- ]?time|Contract|Freelance|Internship|Self[- ]?employed|Temporary|Permanent)\b|(?:全职|兼职|实习|社招|校招|外包)/gi;

function stripDateAndTypeNoise(text: string): string {
  return cleanInline(
    cleanText(text)
      .replace(DATE_RANGE_NOISE_RE, ' ')
      .replace(INLINE_DURATION_NOISE_RE, ' ')
      .replace(EMPLOYMENT_TYPE_TOKEN_RE, ' ')
      .replace(/[·•|｜/—–-]\s*(?:已认证|未认证|已上市|上市公司|不需要融资|未融资|[A-E]轮(?:及以上)?|急聘|热招|高薪)/g, ' ')
      .replace(/[（(]\s*[）)]/g, ' ')
      .replace(/(?:已认证|未认证|已上市|上市公司|不需要融资|未融资|[A-E]轮(?:及以上)?|急聘|热招|高薪)/g, ' ')
  );
}

function isNoiseOnlyBlockLine(line: string): boolean {
  const cleaned = cleanInline(line);
  if (!cleaned) return true;
  if (EMPLOYMENT_TYPE_LINE_RE.test(cleaned)) return true;
  const stripped = cleanPunctuation(
    cleanText(cleaned)
      .replace(DATE_RANGE_NOISE_RE, ' ')
      .replace(INLINE_DURATION_NOISE_RE, ' ')
      .replace(EMPLOYMENT_TYPE_TOKEN_RE, ' ')
      .replace(/[（(]?(?:已认证|未认证|已上市|上市公司|不需要融资|未融资|[A-E]轮(?:及以上)?|急聘|热招|高薪)[）)]?/g, ' ')
      .replace(/[（(]\s*[）)]/g, ' ')
  );
  return stripped.length === 0;
}

const WORK_META_HEADCOUNT_RE = /^\d+(?:\s*[-~～]\s*\d+)?\s*人(?:以上|以下)?$/;

const WORK_META_INDUSTRY_RE =
  /^(?:计算机软件|计算机硬件|互联网|移动互联网|人工智能|电子(?:技术)?|半导体|集成电路|通信|电信|金融|证券|银行|保险|基金|新能源|生物医药|制药|汽车|医疗健康|电子商务|电商|企业服务|游戏|咨询|教育培训|智能硬件|云计算|大数据|信息安全|物联网|新材料|航空航天|机械制造|科研)(?:[/·•,，、\s]*(?:计算机软件|计算机硬件|互联网|移动互联网|人工智能|电子(?:技术)?|半导体|集成电路|通信|电信|金融|证券|银行|保险|基金|新能源|生物医药|制药|汽车|医疗健康|电子商务|电商|企业服务|游戏|咨询|教育培训|智能硬件|云计算|大数据|信息安全|物联网|新材料|航空航天|机械制造|科研))*$/;

const WORK_DESC_PREFIX_RE =
  /^(?:工作内容|工作职责|主要职责|岗位职责|业绩描述|项目描述|核心成果|职责描述|个人职责|工作描述|Responsibilities|Key\s+achievements?|Achievements?)\s*[:：]?/i;

const WORK_DESC_SENTENCE_RE =
  /^(?:负责|主导|参与|完成|带领|协助|开发了?|设计了?|搭建了?|推动|实现|维护|管理团队|优化|Led|Built|Developed|Designed|Managed|Implemented|Architected|Spearheaded|Responsible\s+for)\b/i;

const WORK_LOCATION_ONLY_RE =
  /^(?:(?:中国|China|United\s+States|USA|US|United\s+Kingdom|UK|Germany|Switzerland|Singapore|Japan|Canada|Australia|France|Netherlands|Hong\s+Kong|Taiwan|California|New\s+York|Massachusetts|Washington|Texas|London|Berlin|Zurich|Tokyo|Toronto|Sydney|Melbourne|San\s+Francisco(?:\s+Bay\s+Area)?|Bay\s+Area|Mountain\s+View|Menlo\s+Park|Palo\s+Alto|Sunnyvale|Santa\s+Clara|Cupertino|Seattle|Redmond|Boston|Cambridge|Austin|Chicago|Los\s+Angeles|Greater\s+[A-Z][A-Za-z\s]+Area|北京|上海|深圳|广州|杭州|成都|南京|武汉|苏州|西安|厦门|长沙|重庆|天津|合肥|青岛|郑州|大连|宁波|无锡|珠海|香港|澳门|台湾|海外|远程|中国大陆)(?:[\s,，·•/\-]+(?:中国|China|United\s+States|USA|US|United\s+Kingdom|UK|Germany|Switzerland|Singapore|Japan|Canada|Australia|France|Netherlands|Hong\s+Kong|Taiwan|California|New\s+York|Massachusetts|Washington|Texas|CA|NY|MA|WA|TX|London|Berlin|Zurich|Tokyo|Toronto|Sydney|Melbourne|San\s+Francisco(?:\s+Bay\s+Area)?|Bay\s+Area|Mountain\s+View|Menlo\s+Park|Palo\s+Alto|Sunnyvale|Santa\s+Clara|Cupertino|Seattle|Redmond|Boston|Cambridge|Austin|Chicago|Los\s+Angeles|Remote|Hybrid|On-?site|北京|上海|深圳|广州|杭州|成都|南京|武汉|苏州|西安|厦门|长沙|重庆|天津|合肥|青岛|郑州|大连|宁波|无锡|珠海|香港|澳门|台湾|市|省|区))*)$/i;

function isWorkBlockMetaOrDescLine(text: string): boolean {
  const cleaned = cleanPunctuation(stripDateAndTypeNoise(text));
  if (!cleaned) return true;
  if (WORK_META_HEADCOUNT_RE.test(cleaned)) return true;
  if (WORK_META_INDUSTRY_RE.test(cleaned)) return true;
  if (WORK_DESC_PREFIX_RE.test(cleaned)) return true;
  if (WORK_DESC_SENTENCE_RE.test(cleaned) && cleaned.length >= 10) return true;
  if (cleaned.length > 56 && /[。！？;；]/.test(cleaned)) return true;
  if (WORK_LOCATION_ONLY_RE.test(cleaned) && !looksLikeCompanyName(cleaned) && !looksLikeJobTitle(cleaned)) {
    return true;
  }
  return false;
}

function splitSingleCompanyTitleLine(
  raw: string,
  defaultOrder: 'company-first' | 'title-first'
): { company: string; title: string } {
  const cleaned = cleanPunctuation(stripDateAndTypeNoise(raw));
  if (!cleaned) return { company: '', title: '' };
  if (WHOLE_KNOWN_COMPANY_RE.test(cleaned)) {
    return { company: cleanCompanyName(cleaned), title: '' };
  }

  // Chinese company suffix followed by a title: "华为技术有限公司 高级算法工程师"
  const cnCompanyFirst = cleaned.match(
    /^(.{2,48}(?:股份有限公司|有限责任公司|有限公司|公司|集团|有限合伙|研究院|研究所|实验室|工作室|银行|证券|基金|资本|控股|科技|网络|信息技术|软件|智能|人工智能|半导体|芯片|医药|生物|新能源|电子|通信|传媒|咨询|事务所|大学|学院|医院|中心))[\s,，|｜·•]+(.{2,80})$/
  );
  if (cnCompanyFirst && looksLikeJobTitle(cnCompanyFirst[2])) {
    return {
      company: cleanCompanyName(cnCompanyFirst[1]),
      title: cleanJobTitle(cnCompanyFirst[2]),
    };
  }

  // No-whitespace fallback for legal-suffix companies concatenated by inline/block spans
  const cnCompanyNoSpace = cleaned.match(
    /^(.{2,48}(?:股份有限公司|有限责任公司|有限公司|公司|集团))(.{2,80})$/
  );
  if (cnCompanyNoSpace && looksLikeJobTitle(cnCompanyNoSpace[2])) {
    return {
      company: cleanCompanyName(cnCompanyNoSpace[1]),
      title: cleanJobTitle(cnCompanyNoSpace[2]),
    };
  }

  // English legal suffix company first: "Acme Technologies Inc. Senior Engineer"
  const enCompanyFirst = cleaned.match(
    /^(.{2,80}?\b(?:Inc\.?|Ltd\.?|LLC|Limited|Corp\.?|Corporation|Company|Group|Holdings?|Technologies?|Technology|Labs?|Laboratory|University|Institute|College|Bank|Capital|Partners|Solutions|Systems|Studio|Studios))\s+(.{2,80})$/i
  );
  if (enCompanyFirst && looksLikeJobTitle(enCompanyFirst[2])) {
    return {
      company: cleanCompanyName(enCompanyFirst[1]),
      title: cleanJobTitle(enCompanyFirst[2]),
    };
  }

  // Known company at the end: "Staff AI Infra Architect NVIDIA"
  try {
    const knownAtEnd = cleaned.match(new RegExp(`^(.{2,80}?)\\s+(${KNOWN_COMPANY_SOURCE})$`, 'i'));
    if (knownAtEnd && looksLikeJobTitle(knownAtEnd[1])) {
      return {
        company: cleanCompanyName(knownAtEnd[2]),
        title: cleanJobTitle(knownAtEnd[1]),
      };
    }
    // Known company at the start: "Google Senior Software Engineer"
    const knownAtStart = cleaned.match(new RegExp(`^(${KNOWN_COMPANY_SOURCE})\\s+(.{2,80})$`, 'i'));
    if (knownAtStart && looksLikeJobTitle(knownAtStart[2])) {
      return {
        company: cleanCompanyName(knownAtStart[1]),
        title: cleanJobTitle(knownAtStart[2]),
      };
    }
  } catch {
    // Ignore regex construction failures
  }

  // Generic token boundary split using company/title heuristics
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    for (let i = 1; i < tokens.length; i++) {
      const left = tokens.slice(0, i).join(' ');
      const right = tokens.slice(i).join(' ');
      if (looksLikeCompanyName(left) && looksLikeJobTitle(right) && !looksLikeJobTitle(left)) {
        return { company: cleanCompanyName(left), title: cleanJobTitle(right) };
      }
      if (looksLikeJobTitle(left) && looksLikeCompanyName(right) && !looksLikeCompanyName(left)) {
        return { company: cleanCompanyName(right), title: cleanJobTitle(left) };
      }
    }
  }

  const isTitle = looksLikeJobTitle(cleaned);
  const isCompany = looksLikeCompanyName(cleaned);
  if (isTitle && !isCompany) {
    return { company: '', title: cleanJobTitle(cleaned) };
  }
  if (isCompany && !isTitle) {
    return { company: cleanCompanyName(cleaned), title: '' };
  }
  return defaultOrder === 'title-first'
    ? { company: '', title: cleanJobTitle(cleaned) }
    : { company: cleanCompanyName(cleaned), title: '' };
}

export function parseCompanyTitleBlock(
  raw: string | null | undefined,
  defaultOrder: 'company-first' | 'title-first' = 'company-first'
): { company: string; title: string } {
  const lines = cleanText(raw)
    .split('\n')
    .map((line) => cleanInline(line).replace(/^[·•|｜\-—–\s]+|[·•|｜\-—–\s]+$/g, '').trim())
    .filter((line) => line && !isNoiseOnlyBlockLine(line));
  if (lines.length === 0) return { company: '', title: '' };

  const candidates: string[] = [];
  for (const line of lines) {
    const segments = line
      .split(/\s*[|｜·•]\s*|\s+[—–]\s+|\s+\/\s+/)
      .map((seg) => seg.trim())
      .filter(Boolean);
    for (const segment of segments) {
      if (isNoiseOnlyBlockLine(segment)) continue;
      const cleanedSeg = cleanPunctuation(stripDateAndTypeNoise(segment));
      if (!cleanedSeg || isWorkBlockMetaOrDescLine(cleanedSeg)) continue;
      if (!candidates.includes(cleanedSeg)) {
        candidates.push(cleanedSeg);
      }
    }
  }
  if (candidates.length === 0) return { company: '', title: '' };

  if (candidates.length === 1) {
    return splitSingleCompanyTitleLine(candidates[0], defaultOrder);
  }

  // If the very first candidate already encodes BOTH company and title on one line
  // (e.g. "华为技术有限公司 高级算法工程师\n负责..."), split it before touching later lines.
  const firstSplit = splitSingleCompanyTitleLine(candidates[0], defaultOrder);
  if (firstSplit.company && firstSplit.title) {
    return firstSplit;
  }

  const pool = candidates.slice(0, 6);
  const scored = pool.map((text, idx) => ({
    text,
    idx,
    isCompany: looksLikeCompanyName(text),
    isTitle: looksLikeJobTitle(text),
  }));

  const pureCompany = scored.find((item) => item.isCompany && !item.isTitle);
  const pureTitle = scored.find((item) => item.isTitle && !item.isCompany);
  if (pureCompany && pureTitle) {
    return {
      company: cleanCompanyName(pureCompany.text),
      title: cleanJobTitle(pureTitle.text),
    };
  }

  const anyCompany = pureCompany || scored.find((item) => item.isCompany);
  const anyTitle =
    pureTitle || scored.find((item) => item.isTitle && item.idx !== anyCompany?.idx);
  if (anyCompany && anyTitle) {
    return {
      company: cleanCompanyName(anyCompany.text),
      title: cleanJobTitle(anyTitle.text),
    };
  }

  const a = pool[0];
  const b = pool[1];
  const aCompany = scored[0].isCompany;
  const aTitle = scored[0].isTitle;
  const bCompany = scored[1].isCompany;
  const bTitle = scored[1].isTitle;

  if (bCompany && !aCompany) {
    return { company: cleanCompanyName(b), title: cleanJobTitle(a) };
  }
  if (aCompany && !bCompany) {
    return { company: cleanCompanyName(a), title: cleanJobTitle(b) };
  }
  if (aTitle && !bTitle) {
    return { company: cleanCompanyName(b), title: cleanJobTitle(a) };
  }
  if (bTitle && !aTitle) {
    return { company: cleanCompanyName(a), title: cleanJobTitle(b) };
  }

  return defaultOrder === 'title-first'
    ? { company: cleanCompanyName(b), title: cleanJobTitle(a) }
    : { company: cleanCompanyName(a), title: cleanJobTitle(b) };
}

const WORK_SECTION_HEADING_RE =
  /^(?:最近)?(?:工作经历|工作经验|职业经历|工作履历|Work\s+Experience|Professional\s+Experience|Employment\s+History|Employment|Experience|Career\s+History)(?:\s*[（(][^）)]{1,20}[）)]|\s*\d+\s*年(?:\s*\d+\s*个?月)?|\s*共\s*\d+\s*段)?$/i;

const WORK_SECTION_INLINE_HEADING_RE =
  /^(?:最近)?(?:工作经历|工作经验|职业经历|工作履历|Work\s+Experience|Professional\s+Experience|Employment\s+History)\s*[:：]\s*(.+)$/i;

const OTHER_SECTION_HEADING_RE =
  /^(?:项目经历|项目经验|教育经历|教育背景|教育|自我评价|自我描述|个人优势|个人评价|专业技能|技能特长|技能清单|求职意向|期望职位|期望工作|荣誉奖项|获奖经历|资格证书|语言能力|培训经历|实习经历|附加信息|基本信息|个人信息|Projects?|Project\s+Experience|Education|Education\s+Background|Skills|Technical\s+Skills|Summary|About|Certifications|Awards|Honors|Languages|Publications|Volunteer(?:\s+Experience)?|Interests|References|Courses|Licenses?\s*(?:&|and)\s*Certifications?|Open\s+to\s+Work)/i;

export function extractSectionLines(
  text: string | null | undefined,
  headingRe: RegExp,
  stopRe: RegExp,
  limit = 10
): string[] {
  const lines = cleanText(text)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean);
  const out: string[] = [];
  let collecting = false;
  for (const line of lines) {
    if (!collecting) {
      if (headingRe.test(line)) {
        collecting = true;
        continue;
      }
      const inlineMatch = line.match(headingRe);
      if (inlineMatch && inlineMatch.index === 0 && line.length > inlineMatch[0].length) {
        const rest = line.slice(inlineMatch[0].length).replace(/^[:：\s]+/, '');
        if (rest && !stopRe.test(rest)) {
          out.push(rest);
          collecting = true;
        }
      }
      continue;
    }
    if (stopRe.test(line)) break;
    out.push(line);
    if (out.length >= limit) break;
  }
  return out;
}

export function extractFirstExperienceFromText(
  text: string | null | undefined,
  defaultOrder: 'company-first' | 'title-first' = 'company-first'
): { company: string; title: string } {
  const lines = cleanText(text)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let collecting = false;
    const inlineRest = line.match(WORK_SECTION_INLINE_HEADING_RE)?.[1] || '';
    if (WORK_SECTION_HEADING_RE.test(line)) {
      collecting = true;
    } else if (inlineRest) {
      collecting = true;
    }
    if (!collecting) continue;

    const block: string[] = [];
    if (inlineRest && !OTHER_SECTION_HEADING_RE.test(inlineRest) && !isWorkBlockMetaOrDescLine(inlineRest)) {
      block.push(inlineRest);
      const parsedInline = parseCompanyTitleBlock(block[0], defaultOrder);
      if (parsedInline.company && parsedInline.title) {
        return parsedInline;
      }
    }
    for (let j = i + 1; j < lines.length && block.length < 6; j++) {
      const next = lines[j];
      if (OTHER_SECTION_HEADING_RE.test(next) || WORK_SECTION_HEADING_RE.test(next)) break;
      if (isNoiseOnlyBlockLine(next) || isWorkBlockMetaOrDescLine(next)) continue;
      block.push(next);
      const parsedNow = parseCompanyTitleBlock(block.join('\n'), defaultOrder);
      if (parsedNow.company && parsedNow.title) {
        return parsedNow;
      }
    }
    if (block.length > 0) {
      const parsed = parseCompanyTitleBlock(block.join('\n'), defaultOrder);
      if (parsed.company || parsed.title) return parsed;
    }
  }
  return { company: '', title: '' };
}

export function findLabeledValue(text: string | null | undefined, labels: string[]): string {
  const cleaned = cleanText(text);
  if (!cleaned || labels.length === 0) return '';
  const escaped = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const lineRe = new RegExp(`^(?:${escaped})\\s*[:：]\\s*(.{2,80})$`);
  const inlineRe = new RegExp(`(?:^|[\\s|｜·•])(${escaped})\\s*[:：]\\s*([^\\n|｜]{2,60})`);
  const spaceLineRe = new RegExp(`^(?:${escaped})\\s+(.{2,80})$`);
  const lines = cleaned
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean);
  for (const line of lines) {
    const m = line.match(lineRe);
    if (m && m[1]) return m[1].trim();
  }
  for (const line of lines) {
    const m = line.match(inlineRe);
    if (m && m[2]) return m[2].trim();
  }
  for (const line of lines) {
    const m = line.match(spaceLineRe);
    if (m && m[1]) return m[1].trim();
  }
  return '';
}

export function truncateRawText(input: string, maxLen = MAX_RAW_TEXT_LENGTH): string {
  const cleaned = cleanText(input);
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim();
}

/**
 * Detects Private Use Area (PUA) characters commonly injected by BOSS/Maimai font-obfuscation anti-scraping.
 */
export function hasFontObfuscation(text: string): boolean {
  if (!text) return false;
  const matches = text.match(/[\uE000-\uF8FF]/g);
  return Boolean(matches && matches.length >= 2);
}

export function parseDegree(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  if (/博士后|\bpost[\s-]?doc(?:toral)?\b/i.test(cleaned)) return '博士后';
  if (
    /(?:工学|理学|医学|法学|哲学|经济学|管理学|统招|在读|全日制)?博士|\bph\.?\s*d\.?\b|\bd\.?\s*phil\.?\b|\bdr\.?-?ing\.?\b|\bdoctorate\b|\bdoctor\s+of\s+[a-z]+\b/i.test(
      cleaned
    )
  ) {
    return '博士';
  }
  if (
    /(?:工学|理学|医学|法学|经济学|管理学|统招|全日制|双一流|专业|学术)?硕士|研究生|\bmaster(?:'s|\s+(?:of|in|degree))\b|\bm\.?\s*s\.?\s*c?\.?\b(?=\s|$|[,.;，。/·|])|\bmsc\b|\bm\.?\s*eng\.?\b|\bm\.?\s*phil\.?\b|\bm\.?\s*tech\.?\b|\bm\.a\.?\b(?=\s|$|[,.;，。/·|])|\be?mba\b|\bmpa\b/i.test(
      cleaned
    )
  ) {
    return '硕士';
  }
  if (
    /(?:统招|全日制|重点|双一流)?本科|学士|\bbachelor(?:'s|\s+(?:of|in|degree))\b|\bb\.?\s*s\.?\s*c?\.?\b(?=\s|$|[,.;，。/·|])|\bbsc\b|\bb\.?\s*eng\.?\b|\bb\.?\s*tech\.?\b|\bb\.a\.?\b(?=\s|$|[,.;，。/·|])/i.test(
      cleaned
    )
  ) {
    return '本科';
  }
  if (/大专|专科|\bassociate\s+degree\b/i.test(cleaned)) return '大专';
  return '';
}

export function parseAge(text: string, referenceYear = new Date().getFullYear()): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const explicit = cleaned.match(/(?:年龄[:：\s]*)?([2-6]\d)\s*周?岁/);
  if (explicit) {
    const val = Number(explicit[1]);
    if (val >= 20 && val <= 68) return val;
  }

  const labelAge = cleaned.match(/年龄[:：\s]+([2-6]\d)(?!\d)/);
  if (labelAge) {
    const val = Number(labelAge[1]);
    if (val >= 20 && val <= 68) return val;
  }

  // Only treat YYYY.MM as birth date when accompanied by explicit birth / gender context
  const birthContextPatterns = [
    /(?:出生(?:年月|日期)?|生于|生日|born|dob)[^\n\d]{0,8}(19[5-9]\d|200[0-5])(?:\s*[年./-]\s*(?:0?[1-9]|1[0-2]))?/i,
    /(?:男|女)\s*[|｜/·•,，\s]+\s*(19[5-9]\d|200[0-5])\s*[年./-]\s*(?:0?[1-9]|1[0-2])(?![\s]*[-~～至])/,
    /(19[5-9]\d|200[0-5])\s*年(?:\s*(?:0?[1-9]|1[0-2])\s*月)?\s*(?:出生|生)(?!产|活|态)/,
  ];
  for (const re of birthContextPatterns) {
    const m = cleaned.match(re);
    if (m) {
      const approxAge = referenceYear - Number(m[1]);
      if (approxAge >= 20 && approxAge <= 68) return approxAge;
    }
  }
  return null;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

interface MonthInterval {
  start: number;
  end: number;
}

function toMonthIndex(year: number, month = 1): number {
  const clampedMonth = Math.min(12, Math.max(1, month));
  return year * 12 + (clampedMonth - 1);
}

function mergeIntervals(intervals: MonthInterval[]): MonthInterval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: MonthInterval[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end + 1) {
      last.end = Math.max(last.end, cur.end);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function extractDateIntervalsFromText(text: string, referenceDate = new Date()): MonthInterval[] {
  const cleaned = cleanText(text);
  if (!cleaned) return [];
  const nowYear = referenceDate.getFullYear();
  const nowMonth = referenceDate.getMonth() + 1;
  const nowIdx = toMonthIndex(nowYear, nowMonth);
  const intervals: MonthInterval[] = [];

  // 1. Numeric YYYY.MM - YYYY.MM / 至今 / Present
  const numMonthRe =
    /(19[7-9]\d|20[0-2]\d)\s*[./年-]\s*(1[0-2]|0?[1-9])月?\s*[-~～至—–]+\s*(?:(至今|现在|目前|Present|Current|Now)|(19[7-9]\d|20[0-2]\d)\s*[./年-]\s*(1[0-2]|0?[1-9])月?)/gi;
  for (const m of cleaned.matchAll(numMonthRe)) {
    const startIdx = toMonthIndex(Number(m[1]), Number(m[2]));
    const endIdx = m[3] ? nowIdx : toMonthIndex(Number(m[4]), Number(m[5]));
    if (endIdx > startIdx && endIdx - startIdx <= 45 * 12) {
      intervals.push({ start: startIdx, end: endIdx });
    }
  }

  // 2. English Month YYYY - Month YYYY / Present (e.g., Jul 2020 - Present, Sep 2018 - Jun 2022)
  const enMonthRe =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(19[7-9]\d|20[0-2]\d)\s*[-~～至—–]+\s*(?:(Present|Current|Now|至今)|(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(19[7-9]\d|20[0-2]\d))/gi;
  for (const m of cleaned.matchAll(enMonthRe)) {
    const sMon = MONTH_MAP[m[1].toLowerCase()] ?? 1;
    const startIdx = toMonthIndex(Number(m[2]), sMon);
    let endIdx = nowIdx;
    if (!m[3] && m[4] && m[5]) {
      const eMon = MONTH_MAP[m[4].toLowerCase()] ?? 12;
      endIdx = toMonthIndex(Number(m[5]), eMon);
    }
    if (endIdx > startIdx && endIdx - startIdx <= 45 * 12) {
      intervals.push({ start: startIdx, end: endIdx });
    }
  }

  // 3. Year-only ranges YYYY - YYYY / Present / 至今 (only when not already matched with month)
  const yearOnlyRe =
    /(?<![./\d-])(19[7-9]\d|20[0-2]\d)年?\s*[-~～至—–]+\s*(?:(至今|现在|目前|Present|Current|Now)|(19[7-9]\d|20[0-2]\d)年?(?![./\d-]))/gi;
  for (const m of cleaned.matchAll(yearOnlyRe)) {
    const startYear = Number(m[1]);
    const startIdx = toMonthIndex(startYear, 1);
    const endIdx = m[2] ? nowIdx : toMonthIndex(Number(m[3]), 1);
    if (endIdx > startIdx && endIdx - startIdx <= 45 * 12) {
      // Skip if an existing month-precise interval already covers nearly the same years
      const alreadyCovered = intervals.some(
        (iv) => Math.abs(iv.start - startIdx) < 12 && Math.abs(iv.end - endIdx) < 12
      );
      if (!alreadyCovered) {
        intervals.push({ start: startIdx, end: endIdx });
      }
    }
  }

  return intervals;
}

export function estimateYearsFromDateRanges(
  entries: string[],
  referenceDate = new Date()
): number | null {
  const intervals: MonthInterval[] = [];
  for (const entry of entries) {
    intervals.push(...extractDateIntervalsFromText(entry, referenceDate));
  }
  if (intervals.length === 0) return null;

  const merged = mergeIntervals(intervals);
  const totalMonths = merged.reduce((sum, iv) => sum + Math.max(0, iv.end - iv.start), 0);
  if (totalMonths <= 0) return null;

  const years = Math.min(45, Math.round((totalMonths / 12) * 10) / 10);
  return years > 0 ? years : null;
}

export function parseWorkYears(text: string): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const cnMatch = cleaned.match(/(\d{1,2}(?:\.\d)?)\s*年(?:以上)?(?:工作)?(?:经验|工龄|从业|工作年限|研发经验)/);
  if (cnMatch) {
    const val = Number(cnMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }

  const labelMatch = cleaned.match(/(?:工作年限|工作经验|从业年限|工龄)[:：\s]*(\d{1,2}(?:\.\d)?)\s*年?/);
  if (labelMatch) {
    const val = Number(labelMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }

  // Short tag pattern like "8年 | 硕士" or "10年以上"
  const shortMatch = cleaned.match(/(?:^|[\s|/·•])(\d{1,2})\s*年(?:以上)?(?=$|[\s|/·•])/);
  if (shortMatch) {
    const val = Number(shortMatch[1]);
    if (val >= 1 && val <= 40) return val;
  }

  const enMatch = cleaned.match(
    /(?:over\s+)?(\d{1,2}(?:\.\d)?)\+?\s*(?:yrs?|years?)\s+(?:of\s+)?(?:work\s+|industry\s+|professional\s+|R&D\s+|research\s+)?experience/i
  );
  if (enMatch) {
    const val = Number(enMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }

  if (/应届生|应届毕业|在校生|202[5-9]届/.test(cleaned)) {
    return 0;
  }
  return null;
}

const OVERSEAS_UNIVERSITY_RE =
  /\b(?:Stanford|MIT|Massachusetts Institute of Technology|Harvard|CMU|Carnegie Mellon|UC Berkeley|Berkeley|Caltech|Princeton|Yale|Columbia University|Cornell|UCLA|UCSD|University of Washington|University of Michigan|Georgia Tech|UIUC|UT Austin|NYU|UPenn|University of Pennsylvania|Oxford|Cambridge|Imperial College|UCL|University College London|ETH\s+Zurich|EPFL|NUS|National University of Singapore|NTU|Nanyang Technological|University of Toronto|Waterloo|McGill|University of Tokyo|Kyoto University|KAIST|TU Munich|Technical University of Munich|RWTH Aachen|Max Planck|Delft|TU Delft|KTH|University of Melbourne|UNSW|University of Sydney)\b|斯坦福大学|麻省理工|哈佛大学|卡内基梅隆|加州大学|加州理工|普林斯顿|耶鲁大学|哥伦比亚大学|康奈尔大学|牛津大学|剑桥大学|帝国理工|伦敦大学学院|苏黎世联邦理工|洛桑联邦理工|新加坡国立大学|南洋理工大学|多伦多大学|滑铁卢大学|东京大学|京都大学|慕尼黑工业大学|墨尔本大学|悉尼大学/i;

const OVERSEAS_BIGTECH_RE =
  /\b(?:Google DeepMind|DeepMind|OpenAI|Anthropic|Waymo|SpaceX|Stripe|Databricks|Snowflake|Palantir|ASML|Jane Street|Two Sigma|Citadel|CERN|Bell Labs|Meta AI|FAIR|xAI|Scale AI|NVIDIA|Google|Apple|Amazon|Microsoft Research|Meta)\b/i;

const OVERSEAS_LOCATION_RE =
  /\b(?:United States|USA|California|Silicon Valley|Bay Area|San Francisco|San Jose|Mountain View|Palo Alto|Menlo Park|Santa Clara|Cupertino|Seattle|Redmond|New York|Boston|Austin|London|United Kingdom|UK|Cambridge,\s*UK|Zurich|Switzerland|Lausanne|Munich|Berlin|Germany|Singapore|Tokyo|Japan|Toronto|Vancouver|Canada|Sydney|Melbourne|Australia|Paris|France|Amsterdam|Netherlands|Stockholm|Sweden)\b|美国|英国|德国|瑞士|新加坡|日本|加拿大|澳大利亚|法国|荷兰|瑞典|硅谷|湾区|旧金山|圣何塞|纽约|波士顿|西雅图|伦敦|苏黎世|慕尼黑|东京/i;

const MAINLAND_CHINA_CITY_RE =
  /北京|上海|深圳|广州|杭州|苏州|成都|南京|武汉|西安|天津|重庆|合肥|长沙|厦门|青岛|大连|宁波|无锡|珠海|中关村|张江|中国大陆|\b(?:Beijing|Shanghai|Shenzhen|Guangzhou|Hangzhou|Suzhou|Chengdu|Nanjing|Wuhan|Xi'?an|China)\b/i;

function isOverseasEntry(line: string): boolean {
  if (!line || line.length < 4) return false;
  const hasOverseasUni = OVERSEAS_UNIVERSITY_RE.test(line);
  const hasOverseasLoc = OVERSEAS_LOCATION_RE.test(line);
  const hasOverseasTech = OVERSEAS_BIGTECH_RE.test(line);
  const hasDomesticCity = MAINLAND_CHINA_CITY_RE.test(line);

  if (hasOverseasUni || hasOverseasLoc) {
    // Allow if overseas university or explicit overseas location appears (even if note says "拟回国 · 北京")
    return true;
  }
  if (hasOverseasTech && !hasDomesticCity) {
    // Exclude domestic branches like "微软亚洲研究院 北京" or "Microsoft China"
    if (/亚洲研究院|中国|亚太研发|北京|上海|深圳/.test(line)) return false;
    return true;
  }
  return false;
}

export function estimateOverseasYearsFromRanges(
  text: string,
  referenceDate = new Date()
): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const lines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const intervals: MonthInterval[] = [];
  let fallbackDurationMonths = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineHasDate = extractDateIntervalsFromText(line, referenceDate).length > 0;
    const nextLine = lines[i + 1] || '';
    const nextLooksLikeStandaloneDateLine =
      !lineHasDate &&
      nextLine.length <= 48 &&
      !MAINLAND_CHINA_CITY_RE.test(nextLine) &&
      extractDateIntervalsFromText(nextLine, referenceDate).length > 0 &&
      !/[\u4e00-\u9fa5]{3,}(?:公司|研究院|大学|学院|实验室)/.test(nextLine);
    const windowLine = nextLooksLikeStandaloneDateLine ? `${line} ${nextLine}` : line;

    if (!isOverseasEntry(windowLine)) continue;

    const lineIntervals = extractDateIntervalsFromText(windowLine, referenceDate);
    if (lineIntervals.length > 0) {
      intervals.push(...lineIntervals);
    } else {
      // Fallback: explicit duration tag on an overseas line, e.g. "Google DeepMind · 4 yrs 6 mos"
      const durMatch = windowLine.match(
        /(?:(\d{1,2})\s*(?:yrs?|years?|年))?\s*(?:(\d{1,2})\s*(?:mos?|months?|个月))?/i
      );
      if (durMatch && (durMatch[1] || durMatch[2])) {
        const yrs = durMatch[1] ? Number(durMatch[1]) : 0;
        const mos = durMatch[2] ? Number(durMatch[2]) : 0;
        if (yrs > 0 || mos > 0) {
          fallbackDurationMonths += yrs * 12 + mos;
        }
      }
    }
  }

  if (intervals.length > 0) {
    const merged = mergeIntervals(intervals);
    const totalMonths = merged.reduce((sum, iv) => sum + Math.max(0, iv.end - iv.start), 0);
    if (totalMonths > 0) {
      return Math.min(40, Math.round((totalMonths / 12) * 10) / 10);
    }
  }

  if (fallbackDurationMonths > 0) {
    return Math.min(40, Math.round((fallbackDurationMonths / 12) * 10) / 10);
  }

  return null;
}

export function parseOverseasYears(text: string, referenceDate = new Date()): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const m = cleaned.match(/海外(?:工作|科研|留学|学习|从业|经历|背景)?[^\d\n]{0,8}(\d{1,2}(?:\.\d)?)\s*年/);
  if (m) {
    const val = Number(m[1]);
    if (val >= 0 && val <= 40) return val;
  }

  const rev = cleaned.match(/(\d{1,2}(?:\.\d)?)\s*年(?:以上)?海外(?:工作|科研|留学|学习|经历|背景)/);
  if (rev) {
    const val = Number(rev[1]);
    if (val >= 0 && val <= 40) return val;
  }

  const en = cleaned.match(
    /(\d{1,2}(?:\.\d)?)\+?\s*(?:yrs?|years?)\s+(?:of\s+)?(?:overseas|international|abroad|US|UK|Europe|Singapore)\s+(?:work\s+|research\s+)?experience/i
  );
  if (en) {
    const val = Number(en[1]);
    if (val >= 0 && val <= 40) return val;
  }

  return estimateOverseasYearsFromRanges(cleaned, referenceDate);
}

export function parseSalary(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const patterns: RegExp[] = [
    /(\d{1,3}(?:\.\d)?\s*[-~～至]\s*\d{1,3}(?:\.\d)?\s*[kKwW万](?:\s*[·*×]\s*\d{2}薪)?(?:\s*\/\s*[年月])?)/,
    /(年薪\s*\d{1,3}(?:\.\d)?(?:\s*[-~～至]\s*\d{1,3}(?:\.\d)?)?\s*[wW万]\+?)/,
    /(?:期望薪资|目前年薪|薪资要求)[:：\s]*(\d{1,3}(?:\.\d)?(?:\s*[-~～至]\s*\d{1,3}(?:\.\d)?)?\s*[kKwW万]\+?(?:\s*[·*×]\s*\d{2}薪)?(?:\s*\/\s*[年月])?)/,
    /(月薪\s*\d{1,3}(?:\.\d)?(?:\s*[-~～至]\s*\d{1,3}(?:\.\d)?)?\s*[kK万])/,
    /((?:\$|USD\s*)\d{2,3}[kK](?:\s*[-~]\s*(?:\$|USD\s*)?\d{2,3}[kK])?)/i,
  ];
  for (const re of patterns) {
    const m = cleaned.match(re);
    if (m) return cleanInline(m[1]).replace(/^(?:期望薪资|目前年薪|薪资要求)[:：\s]*/, '');
  }
  return '';
}

export function parsePhone(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const m = cleaned.match(/(?<!\d)(?:\+?86[\s-]?)?(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})(?!\d)/);
  if (!m) return '';
  return m[1].replace(/[\s-]/g, '');
}

const NON_EMAIL_TLDS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'css', 'js', 'map', 'woff', 'woff2']);

export function parseEmail(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  for (const m of cleaned.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    const candidate = m[0].replace(/[.,;:!?)]+$/, '').toLowerCase();
    const tld = candidate.split('.').pop() || '';
    if (!NON_EMAIL_TLDS.has(tld)) {
      return candidate;
    }
  }
  return '';
}

export function parseWechat(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const m = cleaned.match(/(?:微信(?:号)?|WeChat|VX|vx)[:：\s]*([A-Za-z][-_A-Za-z0-9]{5,24})/);
  return m ? m[1] : '';
}

const MAJOR_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '苏州', '成都', '武汉', '西安',
  '天津', '重庆', '合肥', '长沙', '厦门', '青岛', '大连', '宁波', '无锡', '珠海',
  '济南', '郑州', '沈阳', '哈尔滨', '长春', '福州', '香港', '澳门', '台北',
  'Singapore', 'London', 'New York', 'San Francisco', 'San Jose', 'Boston', 'Seattle',
  'Zurich', 'Munich', 'Tokyo', 'Cambridge', 'Oxford', 'Stanford', 'Bay Area',
];

export function parseLocation(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const explicit = cleaned.match(/(?:所在地|现居|期望城市|工作地点|城市|Location)[:：\s]*([^\n|,，/·]{2,24})/i);
  if (explicit) {
    return cleanPunctuation(explicit[1]);
  }
  for (const city of MAJOR_CITIES) {
    if (cleaned.includes(city)) return city;
  }
  return '';
}

export function parseUniversity(text: string): string {
  const base = cleanText(text);
  if (!base) return '';
  const cleaned = base
    .replace(/(?:本科|硕士|博士|研究生)?(?:毕业于|就读于|曾就读于|任职于|来自于|来自)/g, ' ')
    .replace(/(?:学院路|大学路|大学城|高校园|科技园)/g, ' ');

  // Prefer explicit Chinese universities before colleges/departments
  const cnUnivMatch = cleaned.match(/([\u4e00-\u9fa5]{2,16}?大学(?:[\u4e00-\u9fa5]{1,8}?分校)?)/);
  if (cnUnivMatch) {
    return cnUnivMatch[1];
  }
  const cnInstMatch = cleaned.match(
    /([\u4e00-\u9fa5]{2,12}?(?:科学院|研究院|学院|理工|科大|清华|北大|复旦|交大|浙大|南大|中科大|哈工大))/
  );
  if (cnInstMatch && !/^(?:有限公司|科技学院|商学院)$/.test(cnInstMatch[1])) {
    return cnInstMatch[1];
  }
  // English university / institute pattern
  const enPatterns = [
    /\b((?:University|Institute|College|School)[ \t]+of[ \t]+[A-Z][A-Za-z&.,'\- \t]{2,48})/,
    /\b([A-Z][A-Za-z&.'\-]+(?:[ \t]+[A-Z][A-Za-z&.'\-]+){0,4}[ \t]+(?:University|Institute of Technology|College|ETH|EPFL|MIT|Caltech|Stanford|Harvard|Oxford|Cambridge))/,
    /\b(ETH[ \t]+Zurich|EPFL|MIT|Caltech|Stanford|Harvard|Oxford|Cambridge)\b/,
  ];
  for (const re of enPatterns) {
    const m = cleaned.match(re);
    if (m) return cleanPunctuation(m[1]);
  }
  return '';
}

const NON_PERSON_EXACT_SET = new Set([
  'boss直聘',
  '直聘',
  '推荐牛人',
  '搜索牛人',
  '牛人列表',
  '牛人',
  '沟通',
  '职位管理',
  '全部职位',
  '热招职位',
  '猎聘',
  '猎聘通',
  '人才搜索',
  '简历搜索',
  '简历管理',
  '简历详情',
  '人才详情',
  '候选人详情',
  '牛人详情',
  '基本信息',
  '个人信息',
  '工作经历',
  '工作经验',
  '教育经历',
  '教育背景',
  '项目经历',
  '项目经验',
  '求职意向',
  '自我评价',
  '个人优势',
  '专业技能',
  '期望职位',
  '脉脉',
  '人脉',
  '职言',
  '动态',
  '首页',
  '主页',
  '工作台',
  '腿毛工作台',
  '登录',
  '注册',
  '消息',
  '通知',
  '个人中心',
  '个人简介',
  '个人主页',
  '个人简历',
  '设置',
  '关于我们',
  '帮助中心',
  '师资队伍',
  '教师名录',
  '师资力量',
  '人才招聘',
  '新闻公告',
  '新闻动态',
  '搜索结果',
  '无标题',
  '新标签页',
  'linkedin',
  'feed',
  'home',
  'search',
  'people',
  'jobs',
  'messaging',
  'notifications',
  'my network',
  'google scholar',
  'sign in',
  'log in',
  'faculty directory',
  'people directory',
  'faculty',
  'about us',
  'experience',
  'education',
  'about',
  'activity',
  'skills',
  'interests',
  'recommendations',
  'certifications',
  'licenses',
  'publications',
  'projects',
  'volunteer',
  'languages',
  'honors',
  'awards',
  'contact info',
  'people also viewed',
  'dashboard',
  'resume',
  'cv',
  'curriculum vitae',
  'profile',
  'bio',
  'biography',
  'untitled',
  'new tab',
  '404',
  'not found',
]);

const NON_PERSON_PATTERN =
  /(?:首页\s+职位|推荐牛人|搜索牛人|搜索结果|职位列表|简历列表|师资队伍|教师名录|版权所有|登录\s*[/|]\s*注册|Copyright|All Rights Reserved|https?:\/\/|\.com\b|\.cn\b|菜单|导航)/i;

const NON_PERSON_TITLE_OR_ORG_RE =
  /(?:工程师|架构师|产品经理|项目经理|研发经理|技术经理|部门经理|总经理|副总经理|总监|主管|研究员|科学家|专家|负责人|实习生|顾问|分析师|设计师|程序员|开发|测试|算法|有限公司|股份有限公司|有限责任公司|集团|研究院|研究所|实验室|大学|学院)$/;

export function isNonPersonName(name: string): boolean {
  const trimmed = cleanPunctuation(name);
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (NON_PERSON_EXACT_SET.has(lower)) return true;
  if (NON_PERSON_PATTERN.test(trimmed)) return true;
  if (NON_PERSON_TITLE_OR_ORG_RE.test(trimmed)) return true;
  if (/^\d+$/.test(trimmed)) return true;
  if (trimmed.length > 28) return true;

  // Pure CJK string longer than 8 chars is almost never a personal name
  if (/^[\u4e00-\u9fa5]+$/.test(trimmed) && trimmed.length > 8) return true;

  // Multiple space-separated Chinese tokens look like a nav bar ("首页 职位 公司 校园")
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length >= 4 && tokens.every((t) => /[\u4e00-\u9fa5]/.test(t))) return true;
  if (tokens.length > 5) return true;

  return false;
}

export function stripCandidateNameNoise(raw: string): string {
  if (!raw) return '';
  let cleaned = cleanInline(raw)
    .replace(/[（(][^）)]{0,32}[）)]/g, '')
    .replace(
      /(?:在线|刚刚活跃|今日活跃|本周活跃|本月活跃|近半年活跃|离职[-—–]?随时到岗|在职[-—–]?考虑机会|在职[-—–]?暂不考虑|在职[-—–]?月内到岗|已认证|实名认证|VIP|牛人)/g,
      ''
    )
    .trim()
    .replace(/\s*[|｜·•].*$/, '')
    .replace(/\s+[-—–]\s+.*$/, '')
    .replace(/^([\u4e00-\u9fa5]{2,4}(?:先生|女士|同学|博士)?)\s*[-—–]\s*.+$/, '$1')
    .trim();
  // Strip common English credentials suffix without touching hyphenated given/family names
  cleaned = cleaned
    .replace(/,\s*(?:Ph\.?D\.?|MBA|MD|PMP|CPA|Esq\.?)(?:\s*,\s*[A-Za-z.]+)*$/i, '')
    .trim();
  const normalized = cleanPunctuation(cleaned);
  return isNonPersonName(normalized) ? '' : normalized;
}

/**
 * Collapses duplicated text caused by LinkedIn/template markup rendering the same label twice
 * (aria-hidden visible node + visually-hidden screen-reader node).
 */
export function dedupeRepeatedText(input: string | null | undefined): string {
  const cleaned = cleanText(input);
  if (!cleaned) return '';
  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const line of lines) {
    let normalized = line;
    const spacedDup = normalized.match(/^(.{2,})\s+\1$/);
    if (spacedDup) {
      normalized = spacedDup[1].trim();
    } else if (normalized.length % 2 === 0) {
      const half = normalized.length / 2;
      if (half >= 2 && normalized.slice(0, half).trim() === normalized.slice(half).trim()) {
        normalized = normalized.slice(0, half).trim();
      }
    }
    if (out[out.length - 1] === normalized) continue;
    out.push(normalized);
  }
  return out.join('\n');
}


const EN_MONTH_SRC =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const WORK_NUM_MONTH_DATE_RE =
  /(19[7-9]\d|20[0-2]\d)\s*[./年-]\s*(1[0-2]|0?[1-9])\s*月?\s*[-~～至—–]+\s*(?:(至今|现在|目前|Present|Current|Now)|(19[7-9]\d|20[0-2]\d)\s*[./年-]\s*(1[0-2]|0?[1-9])\s*月?)/i;
const WORK_EN_MONTH_DATE_RE = new RegExp(
  `\\b(${EN_MONTH_SRC})\\.?\\s+(19[7-9]\\d|20[0-2]\\d)\\s*[-~～至—–]+\\s*(?:(Present|Current|Now|至今)|(${EN_MONTH_SRC})\\.?\\s+(19[7-9]\\d|20[0-2]\\d))`,
  'i'
);
const WORK_YEAR_DATE_RE =
  /(?<![./\d-])(19[7-9]\d|20[0-2]\d)\s*年?\s*[-~～至—–]+\s*(?:(至今|现在|目前|Present|Current|Now)|(19[7-9]\d|20[0-2]\d)\s*年?)(?![./\d-])/i;

export interface WorkDateRange {
  start_date: string;
  end_date: string;
  matchText: string;
}

function formatWorkYearMonth(year: number, month?: number): string {
  return month ? `${year}-${String(month).padStart(2, '0')}` : String(year);
}

export function findWorkDateRange(text: string): WorkDateRange | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;
  const num = cleaned.match(WORK_NUM_MONTH_DATE_RE);
  if (num) {
    return {
      start_date: formatWorkYearMonth(Number(num[1]), Number(num[2])),
      end_date: num[3] ? '至今' : formatWorkYearMonth(Number(num[4]), Number(num[5])),
      matchText: num[0],
    };
  }
  const en = cleaned.match(WORK_EN_MONTH_DATE_RE);
  if (en) {
    const startMonth = MONTH_MAP[(en[1] || '').toLowerCase().replace(/\.$/, '')] ?? 1;
    const endMonth = en[4] ? MONTH_MAP[en[4].toLowerCase().replace(/\.$/, '')] ?? 12 : 12;
    return {
      start_date: formatWorkYearMonth(Number(en[2]), startMonth),
      end_date: en[3] ? '至今' : formatWorkYearMonth(Number(en[5]), endMonth),
      matchText: en[0],
    };
  }
  const yr = cleaned.match(WORK_YEAR_DATE_RE);
  if (yr) {
    return {
      start_date: formatWorkYearMonth(Number(yr[1])),
      end_date: yr[2] ? '至今' : formatWorkYearMonth(Number(yr[3])),
      matchText: yr[0],
    };
  }
  return null;
}

const RECRUITER_LABEL_BOUNDARY =
  '(?=\\s*(?:职位招聘状况|职位名称|职位简介|职位描述|招聘状况|公司名称|招聘日期|工作地点)\\s*|$)';

function matchRecruiterSection(text: string, label: string): string[] {
  const re = new RegExp(`${label}\\s*([\\s\\S]*?)${RECRUITER_LABEL_BOUNDARY}`, 'g');
  return Array.from(text.matchAll(re)).map((m) => cleanInline(m[1]));
}

function parseRecruiterLabeledExperience(text: string): WorkExperienceEntry[] {
  const titles = matchRecruiterSection(text, '职位名称')
    .map((value) => cleanJobTitle(value))
    .filter(Boolean);
  if (titles.length === 0) return [];

  const companies = matchRecruiterSection(text, '公司名称');
  const dates = matchRecruiterSection(text, '招聘日期');
  const locations = matchRecruiterSection(text, '工作地点');
  const descriptions = matchRecruiterSection(text, '职位简介');

  const prefix = text.split(/职位名称/)[0] || '';
  const prefixCompany = cleanCompanyName(prefix);

  const entries: WorkExperienceEntry[] = [];
  for (let i = 0; i < titles.length; i++) {
    const rawCompany = companies[i] ?? companies[0] ?? '';
    let company = '';
    let extra = '';
    if (rawCompany) {
      const segs = rawCompany
        .split(/\s*[·•]\s*/)
        .map((seg) => seg.trim())
        .filter(Boolean);
      company = cleanCompanyName(segs[0] || '');
      extra = segs.slice(1).join(' · ');
    }
    if (!company) company = prefixCompany;
    const range = findWorkDateRange(dates[i] ?? dates[0] ?? '');
    const location = cleanInline(locations[i] ?? locations[0] ?? '');
    const summary = cleanInline(descriptions[i] ?? '');
    const descriptionParts = [
      extra.slice(0, 80),
      location ? `工作地点：${location.slice(0, 120)}` : '',
      summary ? summary.slice(0, 240) : '',
    ].filter(Boolean);
    entries.push({
      company: company.slice(0, 200),
      title: titles[i].slice(0, 120),
      start_date: range?.start_date || '',
      end_date: range?.end_date || '',
      description: descriptionParts.join('；'),
    });
  }
  return entries;
}

function normalizeExperienceHeaderLine(line: string): string {
  const segments = line
    .split(/\s*[·•|｜]\s*/)
    .map((seg) => seg.trim())
    .filter(Boolean);
  if (
    segments.length >= 2 &&
    /(?:Full[- ]?time|Part[- ]?time|Contract|Intern(?:ship)?|Freelance|Self[- ]?employed|Temporary|Research Fellow|全职|兼职|实习|合同)/i.test(
      segments.slice(1).join(' ')
    )
  ) {
    return segments[0];
  }
  return line;
}

function parseSingleExperienceItem(
  item: string,
  order: 'company-first' | 'title-first'
): WorkExperienceEntry[] {
  const cleaned = dedupeRepeatedText(item);
  if (!cleaned) return [];

  if (/职位名称/.test(cleaned) && /(?:招聘日期|公司名称)/.test(cleaned)) {
    const labeled = parseRecruiterLabeledExperience(cleaned);
    if (labeled.length > 0) return labeled;
  }

  const lines = cleaned
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean);
  if (lines.length === 0) return [];

  const dateLineIdx = lines.findIndex((line) => findWorkDateRange(line) !== null);
  const dateRange =
    dateLineIdx >= 0 ? findWorkDateRange(lines[dateLineIdx]) : findWorkDateRange(cleaned);

  let headerLines: string[] = [];
  let descLines: string[] = [];
  let leftoverMeta = '';

  if (dateLineIdx >= 0) {
    const dateLine = lines[dateLineIdx];
    const range = findWorkDateRange(dateLine);
    leftoverMeta = cleanInline(
      dateLine
        .replace(range?.matchText || '', ' ')
        .replace(/[·•|｜]/g, ' ')
        .replace(/\b\d+(?:\.\d+)?\s*(?:yrs?|years?|mos?|months?)\b/gi, ' ')
        .replace(/\d{1,2}\s*年(?:\s*\d{1,2}\s*个月)?/g, ' ')
        .replace(/\d{1,2}\s*个月/g, ' ')
    );
    headerLines = lines.slice(0, dateLineIdx);
    descLines = lines.slice(dateLineIdx + 1);
    if (headerLines.length === 0) {
      if (leftoverMeta && !isNoiseOnlyBlockLine(leftoverMeta)) {
        headerLines = [leftoverMeta];
        leftoverMeta = '';
      } else {
        // Date-first layout (very common in BOSS Zhipin timeline cards):
        // e.g. "2021.03-至今\n华为技术有限公司\n高级算法工程师\n工作内容：..."
        const promoted: string[] = [];
        let consumed = 0;
        while (consumed < descLines.length && promoted.length < 2) {
          const candidateLine = cleanInline(descLines[consumed]);
          if (!candidateLine || isNoiseOnlyBlockLine(candidateLine)) {
            consumed++;
            continue;
          }
          if (
            isWorkBlockMetaOrDescLine(candidateLine) ||
            WORK_DESC_PREFIX_RE.test(candidateLine) ||
            WORK_DESC_SENTENCE_RE.test(candidateLine) ||
            candidateLine.length > 64
          ) {
            break;
          }
          promoted.push(candidateLine);
          consumed++;
          // If the first promoted line already contains both company and title, stop promoting
          if (promoted.length === 1) {
            const probe = parseCompanyTitleBlock(candidateLine, order);
            if (probe.company && probe.title) break;
          }
        }
        headerLines = promoted;
        descLines = descLines.slice(consumed);
      }
    }
  } else if (
    lines.length >= 2 &&
    lines[1].length <= 60 &&
    !/[。！？]/.test(lines[1]) &&
    (looksLikeCompanyName(lines[1]) || !looksLikeJobTitle(lines[1]))
  ) {
    headerLines = lines.slice(0, 2);
    descLines = lines.slice(2);
  } else {
    headerLines = [lines[0]];
    descLines = lines.slice(1);
  }

  const cleanedHeaders = headerLines.map((line) => cleanInline(line)).filter(Boolean);
  let company = '';
  let title = '';

  if (cleanedHeaders.length >= 2) {
    const first = normalizeExperienceHeaderLine(cleanedHeaders[0]);
    const second = normalizeExperienceHeaderLine(cleanedHeaders[1]);
    const firstLooksCompany = looksLikeCompanyName(first);
    const secondLooksCompany = looksLikeCompanyName(second);
    if (secondLooksCompany && !firstLooksCompany) {
      company = cleanCompanyName(second);
      title = cleanJobTitle(first);
    } else if (firstLooksCompany && !secondLooksCompany) {
      company = cleanCompanyName(first);
      title = cleanJobTitle(second);
    } else if (order === 'company-first') {
      const parsed = parseCompanyTitleBlock(cleanedHeaders.join('\n'), 'company-first');
      company = parsed.company || cleanCompanyName(first);
      title = parsed.title || cleanJobTitle(second);
    } else {
      const parsed = parseCompanyTitleBlock(cleanedHeaders.join('\n'), 'title-first');
      company = parsed.company || cleanCompanyName(second);
      title = parsed.title || cleanJobTitle(first);
    }
  } else if (cleanedHeaders.length === 1) {
    const parsed = parseCompanyTitleBlock(cleanedHeaders[0], order);
    company = parsed.company;
    title = parsed.title;
  }

  if (!company && !title) return [];

  const finalDescLines = [...descLines];
  if (leftoverMeta) finalDescLines.push(`工作地点：${leftoverMeta.slice(0, 120)}`);
  const description = cleanText(finalDescLines.join('\n')).slice(0, 1000);

  return [
    {
      company: company.slice(0, 200),
      title: title.slice(0, 120),
      start_date: dateRange?.start_date || '',
      end_date: dateRange?.end_date || '',
      description,
    },
  ];
}

function extractWorkSectionLines(text: string, limit = 80): string[] {
  const lines = cleanText(text)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean);
  const out: string[] = [];
  let collecting = false;
  for (const line of lines) {
    if (!collecting) {
      if (WORK_SECTION_HEADING_RE.test(line)) {
        collecting = true;
        continue;
      }
      const inlineRest = line.match(WORK_SECTION_INLINE_HEADING_RE)?.[1];
      if (inlineRest) {
        const rest = cleanInline(inlineRest);
        if (rest && !OTHER_SECTION_HEADING_RE.test(rest)) {
          out.push(rest);
          collecting = true;
        }
      }
      continue;
    }
    if (
      OTHER_SECTION_HEADING_RE.test(line) ||
      WORK_SECTION_HEADING_RE.test(line) ||
      WORK_SECTION_INLINE_HEADING_RE.test(line)
    ) {
      break;
    }
    out.push(line);
    if (out.length >= limit) break;
  }
  return out;
}

export function parseWorkExperienceFromText(
  text: string | null | undefined,
  opts: { order?: 'company-first' | 'title-first'; limit?: number } = {}
): WorkExperienceEntry[] {
  const order = opts.order || 'company-first';
  const lines = extractWorkSectionLines(text || '', 80);
  if (lines.length === 0) return [];

  const dateIdxs: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (findWorkDateRange(lines[i])) dateIdxs.push(i);
  }

  const items: string[] = [];
  if (dateIdxs.length === 0) {
    items.push(lines.join('\n'));
  } else {
    // Detect date-first timeline layout (e.g. BOSS Zhipin: first line of work section is a date range)
    const firstDateMeta = cleanInline(
      lines[dateIdxs[0]]
        .replace(findWorkDateRange(lines[dateIdxs[0]])?.matchText || '', ' ')
        .replace(/[·•|｜]/g, ' ')
    );
    const isDateFirstLayout = dateIdxs[0] === 0 && (!firstDateMeta || isNoiseOnlyBlockLine(firstDateMeta));

    const starts: number[] = [];
    for (let k = 0; k < dateIdxs.length; k++) {
      const dateIdx = dateIdxs[k];
      if (isDateFirstLayout) {
        starts.push(dateIdx);
        continue;
      }
      const prevDateIdx = k > 0 ? dateIdxs[k - 1] : -1;
      let start = dateIdx;
      let taken = 0;
      for (let j = dateIdx - 1; j > prevDateIdx && taken < 2; j--) {
        const line = lines[j];
        const cleanedLine = cleanInline(line);
        const descLike =
          isWorkBlockMetaOrDescLine(line) ||
          WORK_DESC_PREFIX_RE.test(cleanedLine) ||
          WORK_DESC_SENTENCE_RE.test(cleanedLine) ||
          cleanedLine.length > 56;
        if (descLike) break;
        start = j;
        taken++;
      }
      starts.push(start);
    }
    for (let k = 0; k < dateIdxs.length; k++) {
      const itemStart = starts[k];
      const itemEnd = k + 1 < dateIdxs.length ? starts[k + 1] : lines.length;
      const block = lines.slice(itemStart, itemEnd);
      if (block.length > 0) items.push(block.join('\n'));
    }
  }

  return parseWorkExperienceItems(items, { order, limit: opts.limit });
}

export function parseWorkExperienceItems(
  items: string[],
  opts: { order?: 'company-first' | 'title-first'; limit?: number } = {}
): WorkExperienceEntry[] {
  const order = opts.order || 'title-first';
  const limit = opts.limit ?? 12;
  const out: WorkExperienceEntry[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    for (const entry of parseSingleExperienceItem(item, order)) {
      const key = `${entry.company.toLowerCase()}|${entry.title.toLowerCase()}|${entry.start_date}|${entry.end_date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
      if (out.length >= limit) return out;
    }
  }
  return out;
}
