import type { Channel, SiteId, SiteInfo } from './types.ts';

const RESTRICTED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'about:',
  'devtools://',
  'view-source:',
  'https://chrome.google.com/webstore',
  'https://chromewebstore.google.com',
];

export function isRestrictedUrl(url: string | undefined | null): boolean {
  if (!url || !url.trim()) return true;
  const lower = url.trim().toLowerCase();
  return RESTRICTED_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function normalizeApiBase(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'http://127.0.0.1:3888';
  return trimmed.replace(/\/+$/, '');
}

export function getWorkbenchSettingsUrl(apiBase: string): string {
  return `${normalizeApiBase(apiBase)}/#/settings`;
}

export function getWorkbenchCandidateUrl(apiBase: string, candidateId: number | string): string {
  return `${normalizeApiBase(apiBase)}/#/candidates/${encodeURIComponent(String(candidateId))}`;
}

export function getWorkbenchDemandUrl(apiBase: string, demandId: number | string): string {
  return `${normalizeApiBase(apiBase)}/#/demands/${encodeURIComponent(String(demandId))}`;
}

export function isNonProfileListingUrl(url: string | undefined | null, siteId: SiteId): boolean {
  if (!url) return false;
  let pathname = '';
  let search = '';
  try {
    const parsed = new URL(url);
    pathname = parsed.pathname.toLowerCase();
    search = parsed.search.toLowerCase();
  } catch {
    return false;
  }

  const trimmedPath = pathname.replace(/\/+$/, '') || '/';

  if (siteId === 'linkedin') {
    if (pathname.includes('mock-linkedin')) return false;
    if (/^\/in\/[^/]+/i.test(pathname) || /^\/talent\/(?:.*\/)?profile\/[^/]+/i.test(pathname)) return false;
    return (
      trimmedPath === '/' ||
      /^\/(feed|jobs|mynetwork|messaging|notifications|search|company|school|learning|talent)\b/i.test(pathname)
    );
  }

  if (siteId === 'boss') {
    return (
      trimmedPath === '/' ||
      /^\/web\/boss\/(index|job|data|setting|message)\b/i.test(pathname) ||
      /^\/web\/geek\/(jobs|recommend|chat)\b/i.test(pathname)
    );
  }

  if (siteId === 'liepin') {
    return (
      trimmedPath === '/' ||
      /^\/(zhaopin|search|home|jobs|message|company)\b/i.test(pathname)
    );
  }

  if (siteId === 'maimai') {
    return (
      trimmedPath === '/' ||
      /^\/(feed|gossip|jobs|company|web\/feed|web\/search)\b/i.test(pathname)
    );
  }

  if (siteId === 'scholar') {
    if (pathname.includes('/citations') && search.includes('user=')) return false;
    if (pathname === '/scholar' || (trimmedPath === '/' && url.includes('scholar.google.'))) {
      return true;
    }
    return false;
  }

  return false;
}

const ACADEMIC_HOST_PATTERNS: RegExp[] = [
  /(^|\.)scholar\.google\.[a-z.]+$/i,
  /\.edu$/i,
  /\.edu\.[a-z]{2}$/i,
  /\.ac\.[a-z]{2}$/i,
  /(^|\.)cas\.cn$/i,
  /(^|\.)orcid\.org$/i,
  /(^|\.)researchgate\.net$/i,
  /(^|\.)aminer\.cn$/i,
  /(^|\.)semanticscholar\.org$/i,
];

const ACADEMIC_PATH_KEYWORDS = /\/(faculty|people|profile|professor|staff|teacher|scholar|researcher|jsml|szdw|yjsds|teachers?)\b/i;

export function detectSiteFromUrl(
  url: string | undefined | null,
  mockSite?: string | null
): SiteInfo {
  if (!url) {
    return {
      siteId: 'generic',
      channel: 'other',
      label: '通用网页',
      shortLabel: '网页',
      source: '网页采集',
      badgeTone: 'slate',
    };
  }

  let hostname = '';
  let pathname = '';
  try {
    const parsed = new URL(url);
    hostname = parsed.hostname.toLowerCase();
    pathname = parsed.pathname;
  } catch {
    return {
      siteId: 'generic',
      channel: 'other',
      label: '通用网页',
      shortLabel: '网页',
      source: '网页采集',
      badgeTone: 'slate',
    };
  }

  const isLocalHost = hostname === '127.0.0.1' || hostname === 'localhost';
  const normalizedMockSite = (mockSite || '').trim().toLowerCase();
  const isLocalMockLinkedin =
    isLocalHost &&
    (normalizedMockSite === 'linkedin' || /\/mock-linkedin(?:[/.?]|$)/i.test(pathname) || pathname.toLowerCase().includes('mock-linkedin'));

  if (hostname === 'zhipin.com' || hostname.endsWith('.zhipin.com')) {
    return {
      siteId: 'boss',
      channel: 'boss',
      label: 'BOSS直聘',
      shortLabel: 'BOSS',
      source: 'BOSS直聘',
      badgeTone: 'teal',
    };
  }

  if (hostname === 'liepin.com' || hostname.endsWith('.liepin.com')) {
    return {
      siteId: 'liepin',
      channel: 'liepin',
      label: '猎聘',
      shortLabel: '猎聘',
      source: '猎聘',
      badgeTone: 'orange',
    };
  }

  if (hostname === 'maimai.cn' || hostname.endsWith('.maimai.cn')) {
    return {
      siteId: 'maimai',
      channel: 'maimai',
      label: '脉脉',
      shortLabel: '脉脉',
      source: '脉脉',
      badgeTone: 'blue',
    };
  }

  if (hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com') || isLocalMockLinkedin) {
    return {
      siteId: 'linkedin',
      channel: 'linkedin',
      label: '领英 LinkedIn',
      shortLabel: '领英',
      source: '领英',
      badgeTone: 'sky',
    };
  }

  if (hostname.includes('scholar.google.')) {
    return {
      siteId: 'scholar',
      channel: 'other',
      label: 'Google Scholar',
      shortLabel: '学者',
      source: 'Google Scholar',
      badgeTone: 'indigo',
    };
  }

  if (
    ACADEMIC_HOST_PATTERNS.some((re) => re.test(hostname)) ||
    (ACADEMIC_PATH_KEYWORDS.test(pathname) && (hostname.includes('univ') || hostname.includes('lab') || hostname.includes('inst')))
  ) {
    return {
      siteId: 'scholar',
      channel: 'other',
      label: '高校/学者主页',
      shortLabel: '高校主页',
      source: '高校/学者主页',
      badgeTone: 'indigo',
    };
  }

  return {
    siteId: 'generic',
    channel: 'other',
    label: hostname || '通用网页',
    shortLabel: '网页',
    source: hostname || '网页采集',
    badgeTone: 'slate',
  };
}

export function getChannelCheckinLabel(channel: Channel): string {
  switch (channel) {
    case 'boss':
      return 'BOSS直聘';
    case 'liepin':
      return '猎聘';
    case 'linkedin':
      return '领英';
    case 'maimai':
      return '脉脉';
    case 'wechat':
      return '微信';
    default:
      return '其他渠道';
  }
}
