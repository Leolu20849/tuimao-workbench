import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  detectSiteFromUrl,
  getChannelCheckinLabel,
  getWorkbenchCandidateUrl,
  getWorkbenchDemandUrl,
  getWorkbenchSettingsUrl,
  isNonProfileListingUrl,
  isRestrictedUrl,
  normalizeApiBase,
} from '../src/shared/sites.ts';

test('detectSiteFromUrl identifies recruiting platforms and channels accurately', () => {
  const boss = detectSiteFromUrl('https://www.zhipin.com/web/boss/recommend');
  assert.equal(boss.siteId, 'boss');
  assert.equal(boss.channel, 'boss');
  assert.equal(boss.label, 'BOSS直聘');

  const liepin = detectSiteFromUrl('https://lpt.liepin.com/resume/showresumedetail?res_id=123');
  assert.equal(liepin.siteId, 'liepin');
  assert.equal(liepin.channel, 'liepin');
  assert.equal(liepin.label, '猎聘');

  const maimai = detectSiteFromUrl('https://maimai.cn/contact/detail/123456');
  assert.equal(maimai.siteId, 'maimai');
  assert.equal(maimai.channel, 'maimai');
  assert.equal(maimai.label, '脉脉');

  const linkedin = detectSiteFromUrl('https://www.linkedin.com/in/jane-doe-phd/');
  assert.equal(linkedin.siteId, 'linkedin');
  assert.equal(linkedin.channel, 'linkedin');

  const localMock = detectSiteFromUrl('http://127.0.0.1:3888/mock-linkedin.html?profile=new');
  assert.equal(localMock.siteId, 'linkedin');
  assert.equal(localMock.channel, 'linkedin');
  assert.equal(localMock.label, '领英 LinkedIn');

  const localDatasetMock = detectSiteFromUrl('http://localhost:3888/custom-demo.html', 'linkedin');
  assert.equal(localDatasetMock.siteId, 'linkedin');
  assert.equal(localDatasetMock.channel, 'linkedin');

  // External origins must NOT be allowed to spoof mockSite
  const externalSpoof = detectSiteFromUrl('https://evil.example.com/mock-linkedin.html', 'linkedin');
  assert.equal(externalSpoof.siteId, 'generic');
});

test('detectSiteFromUrl identifies academic / scholar pages and maps to channel other', () => {
  const gscholar = detectSiteFromUrl('https://scholar.google.com.hk/citations?user=abc');
  assert.equal(gscholar.siteId, 'scholar');
  assert.equal(gscholar.channel, 'other');
  assert.equal(gscholar.label, 'Google Scholar');

  const thu = detectSiteFromUrl('https://www.cs.tsinghua.edu.cn/info/1117/3521.htm');
  assert.equal(thu.siteId, 'scholar');
  assert.equal(thu.channel, 'other');

  const stanford = detectSiteFromUrl('https://profiles.stanford.edu/alex-chen');
  assert.equal(stanford.siteId, 'scholar');
  assert.equal(stanford.channel, 'other');

  const cas = detectSiteFromUrl('https://people.ucas.ac.cn/~zhangsan');
  assert.equal(cas.siteId, 'scholar');
  assert.equal(cas.channel, 'other');
});

test('detectSiteFromUrl falls back to generic for ordinary websites', () => {
  const generic = detectSiteFromUrl('https://example.com/about');
  assert.equal(generic.siteId, 'generic');
  assert.equal(generic.channel, 'other');
  assert.equal(generic.source, 'example.com');
});

test('isRestrictedUrl blocks internal browser and Chrome Web Store URLs', () => {
  assert.equal(isRestrictedUrl('chrome://extensions/'), true);
  assert.equal(isRestrictedUrl('chrome-extension://abcdef/sidepanel.html'), true);
  assert.equal(isRestrictedUrl('about:blank'), true);
  assert.equal(isRestrictedUrl('https://chromewebstore.google.com/detail/xyz'), true);
  assert.equal(isRestrictedUrl(''), true);
  assert.equal(isRestrictedUrl('https://www.zhipin.com/web/boss/recommend'), false);
});

test('normalizeApiBase trims trailing slashes and defaults to 127.0.0.1:3888', () => {
  assert.equal(normalizeApiBase('http://127.0.0.1:3888///'), 'http://127.0.0.1:3888');
  assert.equal(normalizeApiBase('  '), 'http://127.0.0.1:3888');
  assert.equal(getChannelCheckinLabel('boss'), 'BOSS直聘');
  assert.equal(getChannelCheckinLabel('linkedin'), '领英');
});

test('workbench deep-link builders generate hash URLs for settings, candidates, and demands', () => {
  assert.equal(
    getWorkbenchSettingsUrl('http://127.0.0.1:3888/'),
    'http://127.0.0.1:3888/#/settings'
  );
  assert.equal(
    getWorkbenchSettingsUrl(''),
    'http://127.0.0.1:3888/#/settings'
  );
  assert.equal(
    getWorkbenchCandidateUrl('http://127.0.0.1:3888///', 42),
    'http://127.0.0.1:3888/#/candidates/42'
  );
  assert.equal(
    getWorkbenchDemandUrl('http://localhost:3888', 7),
    'http://localhost:3888/#/demands/7'
  );
});

test('isNonProfileListingUrl distinguishes feed/search pages from single-profile pages', () => {
  assert.equal(isNonProfileListingUrl('https://www.linkedin.com/feed/', 'linkedin'), true);
  assert.equal(isNonProfileListingUrl('https://www.linkedin.com/search/results/people/', 'linkedin'), true);
  assert.equal(
    isNonProfileListingUrl(
      'https://www.linkedin.com/search/results/people/?keywords=(Data%20Scientist)&start=25&trk=SEARCH_GLOBAL&uiOrigin=PAGINATION',
      'linkedin'
    ),
    true
  );
  assert.equal(isNonProfileListingUrl('https://www.linkedin.com/in/wei-zhang/', 'linkedin'), false);
  assert.equal(
    isNonProfileListingUrl(
      'https://www.linkedin.com/talent/hire/1244749338/manage/all/profile/AEMAACRe8I4BUO40PdWTaBDIzzlu_YWEG5Wonk8?project=1244749338',
      'linkedin'
    ),
    false
  );
  assert.equal(isNonProfileListingUrl('https://www.linkedin.com/talent/hire/1244749338/manage/all', 'linkedin'), true);
  assert.equal(isNonProfileListingUrl('https://www.linkedin.com/talent/profile/abc123/', 'linkedin'), false);
  assert.equal(isNonProfileListingUrl('http://127.0.0.1:3888/mock-linkedin.html?profile=new', 'linkedin'), false);

  assert.equal(isNonProfileListingUrl('https://www.zhipin.com/web/boss/index', 'boss'), true);
  assert.equal(isNonProfileListingUrl('https://www.zhipin.com/web/boss/recommend', 'boss'), false);

  assert.equal(isNonProfileListingUrl('https://lpt.liepin.com/search/resume', 'liepin'), true);
  assert.equal(isNonProfileListingUrl('https://lpt.liepin.com/resume/showresumedetail?res_id=1', 'liepin'), false);

  assert.equal(isNonProfileListingUrl('https://maimai.cn/feed', 'maimai'), true);
  assert.equal(isNonProfileListingUrl('https://maimai.cn/contact/detail/123', 'maimai'), false);

  assert.equal(isNonProfileListingUrl('https://scholar.google.com/scholar?q=llm', 'scholar'), true);
  assert.equal(isNonProfileListingUrl('https://scholar.google.com/citations?user=xyz', 'scholar'), false);
});

test('manifest host_permissions cover supported recruiting sites for dynamic content-script injection', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8')
  ) as { host_permissions?: string[]; content_scripts?: Array<{ matches?: string[] }> };
  const hosts = manifest.host_permissions || [];
  for (const required of [
    '*://*.linkedin.com/*',
    '*://*.zhipin.com/*',
    '*://*.liepin.com/*',
    '*://*.maimai.cn/*',
    '*://scholar.google.com/*',
  ]) {
    assert.ok(hosts.includes(required), `Missing host_permissions entry: ${required}`);
  }
});
