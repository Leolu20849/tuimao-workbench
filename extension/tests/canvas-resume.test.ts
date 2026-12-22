import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  reconstructCanvasLines,
  selectResumeCanvasTokens,
  type CanvasToken,
} from '../src/content/canvasResume.ts';
import { parseBossCanvasLines } from '../src/content/adapters/boss.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadBossTokens(): CanvasToken[] {
  const raw = fs.readFileSync(path.join(__dirname, 'fixtures/boss-canvas-tokens.json'), 'utf8');
  return JSON.parse(raw) as CanvasToken[];
}

test('reconstructCanvasLines rebuilds wrapped lines and ignores small canvases', () => {
  const tokens: CanvasToken[] = [
    { t: '张', x: 130, y: 51, f: '600 20px "PingFang SC"', cw: 1410, ch: 1830 },
    { t: '三', x: 150, y: 51, f: '600 20px "PingFang SC"', cw: 1410, ch: 1830 },
    { t: '刚', x: 202, y: 48, f: '14px "PingFang SC"', cw: 1410, ch: 1830 },
    { t: '刚', x: 216, y: 48, f: '14px "PingFang SC"', cw: 1410, ch: 1830 },
    { t: '活', x: 230, y: 48, f: '14px "PingFang SC"', cw: 1410, ch: 1830 },
    { t: '跃', x: 244, y: 48, f: '14px "PingFang SC"', cw: 1410, ch: 1830 },
    { t: 'B', x: 0, y: 0, f: '14px "PingFang SC"', cw: 240, ch: 60 },
  ];
  const lines = reconstructCanvasLines(tokens);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, '张三 刚刚活跃');
  assert.equal(lines[0].bold, true);
  assert.equal(lines[0].fontSize, 20);
});

test('selectResumeCanvasTokens keeps all resume canvas groups and ignores tiny canvases', () => {
  const tokens: CanvasToken[] = [
    ...Array.from({ length: 6 }, (_, i) => ({
      t: '小',
      x: 10 + i * 14,
      y: 20,
      f: '14px "PingFang SC"',
      cw: 240,
      ch: 60,
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      t: '大',
      x: 10 + i * 14,
      y: 20,
      f: '14px "PingFang SC"',
      cw: 1410,
      ch: 1830,
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      t: '大',
      x: 10 + i * 14,
      y: 20,
      f: '14px "PingFang SC"',
      cw: 1402,
      ch: 1830,
    })),
  ];
  const selected = selectResumeCanvasTokens(tokens);
  assert.equal(selected.length, 12);
  assert.equal(selected[0].cw, 1410);
  assert.equal(selected[6].cw, 1402);
});

test('reconstructCanvasLines merges multiple canvas groups by render recency', () => {
  const makeTokens = (text: string, y: number, cw: number, ch: number): CanvasToken[] =>
    Array.from(text).map((ch2, i) => ({
      t: ch2,
      x: 50 + i * 14,
      y,
      f: '14px "PingFang SC"',
      cw,
      ch,
    }));
  const tokens: CanvasToken[] = [
    ...makeTokens('旧标题', 100, 1410, 1830),
    ...makeTokens('仅旧画布', 300, 1410, 1830),
    ...makeTokens('新标题', 100, 1402, 1830),
    ...makeTokens('项目经验', 500, 1402, 1830),
    ...makeTokens('教育经历一览', 600, 1402, 344),
  ];
  const lines = reconstructCanvasLines(tokens);
  assert.deepEqual(
    lines.map((line) => `${line.y}:${line.text}`),
    ['100:新标题', '300:仅旧画布', '500:项目经验', '600:教育经历一览']
  );
});

test('parseBossCanvasLines parses header fields and full work descriptions', () => {
  const tokens = loadBossTokens();
  const lines = reconstructCanvasLines(tokens);
  const result = parseBossCanvasLines(lines, { url: 'https://www.zhipin.com/web/chat/recommend' });

  assert.ok(result);
  assert.equal(result.name, '舒柏衡');
  assert.equal(result.age, 27);
  assert.equal(result.degree, '硕士');
  assert.equal(result.work_years, 6);
  assert.equal(result.university, '东北师范大学');
  assert.equal(result.current_company, '中国电力工程顾问集团东北电力设计院');
  assert.equal(result.current_title, '项目专员/...');
  assert.equal(result.location, '广州');
  assert.match(result.summary || '', /有俄语区国家项目开发以及项目执行经验/);
  assert.equal(result.isProfileDetected, true);

  assert.equal(result.work_experience?.length, 2);
  const [first, second] = result.work_experience || [];
  assert.equal(first.company, '中国电力工程顾问集团东北电力设计院');
  assert.equal(first.title, '项目专员/...');
  assert.equal(first.start_date, '2024-07');
  assert.equal(first.end_date, '2026-12');
  assert.match(first?.description || '', /收集市场与项目信息。/);
  assert.match(first?.description || '', /使用p6软件对项目总体进度进行监控。/);
  assert.match(first?.description || '', /2\.5：乌兹别克斯坦撒马尔罕风电项目/);
  assert.doesNotMatch(first?.description || '', /工作描述：/);

  assert.equal(second.company, '佛山市顺德区龙江中学');
  assert.equal(second.title, '高中教师 · 高三学科教学组');
  assert.equal(second.start_date, '2023-08');
  assert.equal(second.end_date, '2024-02');
  assert.match(second?.description || '', /毕业前的俄语教师实习/);
  assert.match(second?.description || '', /的障碍，同时适应新高考的俄语题型改革。/);
});


test('parseBossCanvasLines handles expect section, expand noise, and non-university summaries', () => {
  const lines = [
    { text: '袁立新 刚刚活跃', x: 50, y: 48, bold: true, fontSize: 20 },
    { text: '32岁 本科 10年以上 离职-随时到岗', x: 50, y: 79, bold: false, fontSize: 14 },
    { text: '具备丰富的社会阅历与多语言实战能力。读大学前曾从事两年保险销售工作，锻炼', x: 50, y: 121, bold: false, fontSize: 14 },
    { text: '了出色的沟通表达与抗压能力，曾为当地法庭提供翻译服务。', x: 50, y: 147, bold: false, fontSize: 14 },
    { text: '在课外有去机构上给学生补课，对于人教版的教材非常熟悉 查看全部', x: 50, y: 173, bold: false, fontSize: 14 },
    { text: '期望职位 广州 俄语翻译 行业不限 15-20K', x: 50, y: 278, bold: true, fontSize: 14 },
    { text: '工作经历 流溪中学 教师 2024.10 - 2026.06', x: 50, y: 332, bold: true, fontSize: 14 },
    { text: '业绩：', x: 50, y: 367, bold: false, fontSize: 14 },
    { text: '在课外有去机构上给学生补课，对于人教版的教材非常熟悉 查看全部', x: 50, y: 419, bold: false, fontSize: 14 },
    { text: '高中教育', x: 50, y: 802, bold: false, fontSize: 12 },
    { text: '东莞市箭冠汽车配件制造有限公司 外贸业务员 · 外贸 2023.09 - 2024.05', x: 50, y: 850, bold: true, fontSize: 14 },
    { text: '商务接待与协同：完成海外大客户来华验厂接待。', x: 50, y: 885, bold: false, fontSize: 14 },
  ];
  const result = parseBossCanvasLines(lines, { url: 'https://www.zhipin.com/web/chat/recommend' });
  assert.ok(result);
  assert.equal(result.name, '袁立新');
  assert.equal(result.location, '广州');
  assert.equal(result.expected_salary, '15-20K');
  assert.match(result.summary || '', /^具备丰富的社会阅历与多语言实战能力/);
  assert.doesNotMatch(result.summary || '', /查看全部/);
  assert.equal(result.work_experience?.length, 2);
  assert.equal(result.work_experience?.[0].company, '流溪中学');
  assert.equal(result.work_experience?.[0].title, '教师');
  assert.match(result.work_experience?.[0].description || '', /非常熟悉$/);
  assert.doesNotMatch(result.work_experience?.[0].description || '', /高中教育/);
  assert.equal(result.work_experience?.[1].company, '东莞市箭冠汽车配件制造有限公司');
});

test('parseBossCanvasLines parses project and education sections', () => {
  const lines = [
    { text: '袁宇青 刚刚活跃', x: 50, y: 48, bold: true, fontSize: 20 },
    { text: '32岁 本科 8年 离职-随时到岗', x: 50, y: 79, bold: false, fontSize: 14 },
    {
      text: '项目经验 4个国家，超8个海外项目 工程部经理，采购主管 2018.07 - 2026.09',
      x: 50,
      y: 400,
      bold: true,
      fontSize: 14,
    },
    { text: '详见工作经验', x: 50, y: 430, bold: false, fontSize: 14 },
    { text: '教育经历 大连理工大学 2013 - 2018', x: 50, y: 500, bold: true, fontSize: 14 },
    { text: '港口航道与海岸工程 本科', x: 50, y: 530, bold: false, fontSize: 14 },
    { text: '985院校 QS世界大学排名TOP500', x: 50, y: 560, bold: false, fontSize: 12 },
    { text: '在校经历：', x: 50, y: 590, bold: false, fontSize: 14 },
    { text: '1. 曾任校社联外联部副部长；', x: 50, y: 620, bold: false, fontSize: 14 },
    { text: '资格证书 大学英语六级', x: 50, y: 680, bold: true, fontSize: 14 },
  ];
  const result = parseBossCanvasLines(lines, { url: 'https://www.zhipin.com/web/chat/recommend' });
  assert.ok(result);
  assert.equal(result.university, '大连理工大学');
  assert.equal(result.degree, '本科');
  assert.deepEqual(result.education_history, [
    {
      degree: '本科',
      school: '大连理工大学',
      major: '港口航道与海岸工程',
      start_year: 2013,
      end_year: 2018,
    },
  ]);
  assert.equal(result.project_experience?.length, 1);
  const project = result.project_experience?.[0];
  assert.equal(project?.name, '4个国家，超8个海外项目');
  assert.equal(project?.role, '工程部经理，采购主管');
  assert.equal(project?.start_date, '2018-07');
  assert.equal(project?.end_date, '2026-09');
  assert.equal(project?.description, '详见工作经验');
});

test('parseBossCanvasLines parses multiple education entries', () => {
  const lines = [
    { text: '李四 刚刚活跃', x: 50, y: 48, bold: true, fontSize: 20 },
    { text: '30岁 硕士 6年 在职-考虑机会', x: 50, y: 79, bold: false, fontSize: 14 },
    { text: '教育经历 大连理工大学 2013 - 2018', x: 50, y: 300, bold: true, fontSize: 14 },
    { text: '港口航道与海岸工程 本科', x: 50, y: 330, bold: false, fontSize: 14 },
    { text: '在校经历：', x: 50, y: 360, bold: false, fontSize: 14 },
    { text: '1. 曾任校社联外联部副部长；', x: 50, y: 390, bold: false, fontSize: 14 },
    { text: '北京大学 2018 - 2021', x: 50, y: 420, bold: false, fontSize: 14 },
    { text: '金融 硕士', x: 50, y: 450, bold: false, fontSize: 14 },
  ];
  const result = parseBossCanvasLines(lines, { url: 'https://www.zhipin.com/web/chat/recommend' });
  assert.ok(result);
  assert.equal(result.education_history?.length, 2);
  assert.equal(result.education_history?.[0].school, '大连理工大学');
  assert.equal(result.education_history?.[0].major, '港口航道与海岸工程');
  assert.equal(result.education_history?.[0].degree, '本科');
  assert.equal(result.education_history?.[1].school, '北京大学');
  assert.equal(result.education_history?.[1].major, '金融');
  assert.equal(result.education_history?.[1].degree, '硕士');
  assert.equal(result.education_history?.[1].start_year, 2018);
  assert.equal(result.education_history?.[1].end_year, 2021);
});
