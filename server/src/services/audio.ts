import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getSetting } from '../db/database.js';
import { callLLMJson, getActiveProvider } from './llm.js';
import { buildSuggestedTaskFromAction, SuggestedFollowUpTask } from './parser.js';
import { maskApiKey } from '../utils/validate.js';

const execFileAsync = promisify(execFile);

export type AsrBackendType = 'local_mlx' | 'local_whisper_cpp' | 'local_whisper' | 'cloud_asr' | 'unavailable';

export interface DetectedBinary {
  installed: boolean;
  path: string;
}

export interface AsrConfig {
  asr_provider: 'auto' | 'local_mlx' | 'local_whisper_cpp' | 'local_whisper' | 'cloud_asr';
  asr_local_bin: string;
  asr_local_model: string;
  asr_base_url: string;
  asr_api_key: string;
  asr_model: string;
}

export interface AsrStatusResult {
  detected: {
    mlx_whisper: DetectedBinary;
    whisper_cpp: DetectedBinary;
    whisper: DetectedBinary;
    ffmpeg: DetectedBinary;
  };
  cloudConfigured: boolean;
  activeBackend: AsrBackendType;
  activeBackendLabel: string;
  config: {
    asr_provider: string;
    asr_local_bin: string;
    asr_local_model: string;
    asr_base_url: string;
    asr_model: string;
    has_asr_api_key: boolean;
    asr_api_key_masked: string;
  };
  installGuides: Array<{
    title: string;
    recommended?: boolean;
    command: string;
    note: string;
  }>;
}

export interface InterviewSummary6D {
  motivation: string;
  compensation: string;
  location_constraints: string;
  competing_processes: string;
  key_achievements: string;
  risks_and_next_action: string;
  extracted_salary_min: number | null;
  extracted_salary_max: number | null;
  extracted_salary_text: string;
  extracted_location: string;
  extracted_highlights: string;
  suggested_status: string;
  suggested_task: SuggestedFollowUpTask | null;
}

function maskKey(key: string): string {
  return maskApiKey(key);
}

export function getAsrConfig(): AsrConfig {
  const rawProvider = getSetting('asr_provider', 'auto').trim();
  const validProviders = new Set(['auto', 'local_mlx', 'local_whisper_cpp', 'local_whisper', 'cloud_asr']);
  return {
    asr_provider: (validProviders.has(rawProvider) ? rawProvider : 'auto') as AsrConfig['asr_provider'],
    asr_local_bin: getSetting('asr_local_bin', '').trim(),
    asr_local_model: getSetting('asr_local_model', 'small').trim() || 'small',
    asr_base_url: getSetting('asr_base_url', '').trim(),
    asr_api_key: getSetting('asr_api_key', '').trim(),
    asr_model: getSetting('asr_model', 'whisper-1').trim() || 'whisper-1',
  };
}

function isExecutableFile(p: string): boolean {
  try {
    const stat = fs.statSync(p);
    if (!stat.isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findBinary(names: string[], extraBinPath = ''): DetectedBinary {
  if (extraBinPath && isExecutableFile(extraBinPath)) {
    const base = path.basename(extraBinPath).toLowerCase();
    if (names.some((n) => base === n.toLowerCase() || base.includes(n.toLowerCase()))) {
      return { installed: true, path: extraBinPath };
    }
  }

  const home = os.homedir();
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidateDirs = Array.from(
    new Set([
      '/opt/homebrew/bin',
      '/usr/local/bin',
      path.join(home, '.local', 'bin'),
      path.join(home, 'Library', 'Python', '3.12', 'bin'),
      path.join(home, 'Library', 'Python', '3.11', 'bin'),
      path.join(home, 'miniforge3', 'bin'),
      path.join(home, 'miniconda3', 'bin'),
      '/opt/anaconda3/bin',
      ...pathDirs,
    ])
  );

  for (const dir of candidateDirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (isExecutableFile(full)) {
        return { installed: true, path: full };
      }
    }
  }

  return { installed: false, path: '' };
}

const BACKEND_LABELS: Record<AsrBackendType, string> = {
  local_mlx: 'Mac 本机 MLX-Whisper（Apple Silicon 高效离线）',
  local_whisper_cpp: 'Mac 本机 whisper.cpp（离线本地转写）',
  local_whisper: '本机 OpenAI Whisper Python CLI（离线转写）',
  cloud_asr: '云端 Whisper 兼容 ASR 接口',
  unavailable: '未检测到本地 Whisper 且未配置云端 ASR（支持直接粘贴通话文本提炼 6 维纪要）',
};

export function detectAsrEnvironment(): AsrStatusResult {
  const cfg = getAsrConfig();
  const mlx = findBinary(['mlx_whisper'], cfg.asr_local_bin);
  const whisperCpp = findBinary(['whisper-cli', 'whisper-cpp'], cfg.asr_local_bin);
  const whisperPy = findBinary(['whisper'], cfg.asr_local_bin);
  const ffmpeg = findBinary(['ffmpeg']);
  const cloudConfigured = Boolean(cfg.asr_base_url && cfg.asr_api_key);

  let activeBackend: AsrBackendType = 'unavailable';

  if (cfg.asr_provider === 'local_mlx' && mlx.installed) {
    activeBackend = 'local_mlx';
  } else if (cfg.asr_provider === 'local_whisper_cpp' && whisperCpp.installed) {
    activeBackend = 'local_whisper_cpp';
  } else if (cfg.asr_provider === 'local_whisper' && whisperPy.installed) {
    activeBackend = 'local_whisper';
  } else if (cfg.asr_provider === 'cloud_asr' && cloudConfigured) {
    activeBackend = 'cloud_asr';
  } else if (cfg.asr_provider === 'auto') {
    if (mlx.installed) activeBackend = 'local_mlx';
    else if (whisperCpp.installed) activeBackend = 'local_whisper_cpp';
    else if (whisperPy.installed) activeBackend = 'local_whisper';
    else if (cloudConfigured) activeBackend = 'cloud_asr';
  }

  return {
    detected: {
      mlx_whisper: mlx,
      whisper_cpp: whisperCpp,
      whisper: whisperPy,
      ffmpeg,
    },
    cloudConfigured,
    activeBackend,
    activeBackendLabel: BACKEND_LABELS[activeBackend],
    config: {
      asr_provider: cfg.asr_provider,
      asr_local_bin: cfg.asr_local_bin,
      asr_local_model: cfg.asr_local_model,
      asr_base_url: cfg.asr_base_url,
      asr_model: cfg.asr_model,
      has_asr_api_key: Boolean(cfg.asr_api_key),
      asr_api_key_masked: maskKey(cfg.asr_api_key),
    },
    installGuides: [
      {
        title: 'Apple Silicon (M1–M4) 推荐：安装 mlx-whisper（高效 GPU 加速）',
        recommended: true,
        command: 'brew install ffmpeg pipx && pipx install mlx-whisper',
        note: '原生利用 Mac Mini 统一内存与 Metal 加速，10 分钟中文电话录音约 15 秒完成离线转写，隐私不出本机。',
      },
      {
        title: '轻量 C++ 方案：安装 Homebrew whisper-cpp',
        command: 'brew install whisper-cpp ffmpeg',
        note: '零 Python 依赖，安装后下载 ggml-small.bin 模型并在下方指定模型路径即可离线转写。',
      },
      {
        title: '或直接配置云端 OpenAI / SiliconFlow / Groq Whisper 兼容接口',
        command: 'Base URL: https://api.openai.com/v1  |  Model: whisper-1',
        note: '无需本机安装任何命令行工具，填写兼容 /v1/audio/transcriptions 的地址与 API Key 即可使用。',
      },
    ],
  };
}

function resolveMlxModel(modelName: string): string {
  const m = modelName.trim();
  if (!m) return 'mlx-community/whisper-small-mlx';
  if (m.includes('/')) return m;
  const map: Record<string, string> = {
    tiny: 'mlx-community/whisper-tiny-mlx',
    base: 'mlx-community/whisper-base-mlx',
    small: 'mlx-community/whisper-small-mlx',
    medium: 'mlx-community/whisper-medium-mlx',
    large: 'mlx-community/whisper-large-v3-mlx',
    'large-v3': 'mlx-community/whisper-large-v3-mlx',
    turbo: 'mlx-community/whisper-large-v3-turbo',
  };
  return map[m.toLowerCase()] || m;
}

function findWhisperCppModelFile(configuredModel: string): string | null {
  if (configuredModel && fs.existsSync(configuredModel) && fs.statSync(configuredModel).isFile()) {
    return configuredModel;
  }
  const home = os.homedir();
  const baseName = configuredModel.endsWith('.bin')
    ? configuredModel
    : `ggml-${configuredModel || 'small'}.bin`;
  const searchDirs = [
    path.join(home, '.cache', 'whisper'),
    path.join(home, '.cache', 'whisper-cpp'),
    path.join(home, 'models'),
    '/opt/homebrew/share/whisper-cpp',
    '/usr/local/share/whisper-cpp',
  ];
  for (const dir of searchDirs) {
    const candidate = path.join(dir, baseName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export async function transcribeAudioFile(
  filePath: string,
  originalName = 'recording.m4a'
): Promise<{ transcript: string; backend: AsrBackendType; durationMs: number }> {
  const start = Date.now();
  const status = detectAsrEnvironment();
  const cfg = getAsrConfig();

  if (status.activeBackend === 'unavailable') {
    throw new Error(
      '本机尚未检测到 Whisper 命令行工具（mlx_whisper / whisper-cpp / whisper），且未配置云端 ASR 接口。请先在「系统设置 → 语音转写配置」按指引安装，或直接粘贴通话文字生成 6 维访谈纪要。'
    );
  }

  const tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-asr-'));
  try {
    if (status.activeBackend === 'local_mlx') {
      const bin = status.detected.mlx_whisper.path;
      const model = resolveMlxModel(cfg.asr_local_model);
      await execFileAsync(
        bin,
        [filePath, '--language', 'zh', '--model', model, '--output-format', 'txt', '--output-dir', tmpOutDir],
        { timeout: 10 * 60_000, maxBuffer: 20 * 1024 * 1024 }
      );
      const txtFile = fs.readdirSync(tmpOutDir).find((f) => f.endsWith('.txt'));
      if (!txtFile) throw new Error('mlx_whisper 执行完成但未产出转写文本文件');
      const transcript = fs.readFileSync(path.join(tmpOutDir, txtFile), 'utf-8').trim();
      return { transcript, backend: 'local_mlx', durationMs: Date.now() - start };
    }

    if (status.activeBackend === 'local_whisper_cpp') {
      const bin = status.detected.whisper_cpp.path;
      const modelFile = findWhisperCppModelFile(cfg.asr_local_model);
      if (!modelFile) {
        throw new Error(
          `检测到 whisper-cpp (${bin})，但未找到 ggml 模型文件（当前配置：${cfg.asr_local_model}）。请下载 ggml-small.bin 并在设置页填写完整模型路径。`
        );
      }

      let targetAudio = filePath;
      if (path.extname(filePath).toLowerCase() !== '.wav') {
        if (!status.detected.ffmpeg.installed) {
          throw new Error('whisper-cpp 处理非 .wav 录音需要 ffmpeg 转码，请先执行 brew install ffmpeg');
        }
        targetAudio = path.join(tmpOutDir, 'converted.wav');
        await execFileAsync(
          status.detected.ffmpeg.path,
          ['-y', '-i', filePath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', targetAudio],
          { timeout: 120_000 }
        );
      }

      const outBase = path.join(tmpOutDir, 'out');
      const { stdout } = await execFileAsync(
        bin,
        ['-m', modelFile, '-l', 'zh', '-nt', '-otxt', '-of', outBase, '-f', targetAudio],
        { timeout: 10 * 60_000, maxBuffer: 20 * 1024 * 1024 }
      );
      const txtPath = `${outBase}.txt`;
      const transcript = fs.existsSync(txtPath)
        ? fs.readFileSync(txtPath, 'utf-8').trim()
        : String(stdout || '').trim();
      return { transcript, backend: 'local_whisper_cpp', durationMs: Date.now() - start };
    }

    if (status.activeBackend === 'local_whisper') {
      const bin = status.detected.whisper.path;
      await execFileAsync(
        bin,
        [
          filePath,
          '--language',
          'Chinese',
          '--model',
          cfg.asr_local_model || 'small',
          '--output_format',
          'txt',
          '--output_dir',
          tmpOutDir,
        ],
        { timeout: 10 * 60_000, maxBuffer: 20 * 1024 * 1024 }
      );
      const txtFile = fs.readdirSync(tmpOutDir).find((f) => f.endsWith('.txt'));
      if (!txtFile) throw new Error('whisper CLI 执行完成但未产出转写文本文件');
      const transcript = fs.readFileSync(path.join(tmpOutDir, txtFile), 'utf-8').trim();
      return { transcript, backend: 'local_whisper', durationMs: Date.now() - start };
    }

    // cloud_asr: OpenAI-compatible /v1/audio/transcriptions
    const baseUrl = cfg.asr_base_url.replace(/\/+$/, '');
    const endpoint = baseUrl.endsWith('/audio/transcriptions')
      ? baseUrl
      : `${baseUrl}/audio/transcriptions`;
    const buf = fs.readFileSync(filePath);
    const fd = new FormData();
    fd.append('file', new Blob([buf]), originalName);
    fd.append('model', cfg.asr_model || 'whisper-1');
    fd.append('language', 'zh');
    fd.append('response_format', 'json');

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.asr_api_key}`,
      },
      body: fd,
      signal: AbortSignal.timeout(180_000),
    });

    const data = (await resp.json().catch(() => ({}))) as any;
    if (!resp.ok) {
      throw new Error(`云端 ASR 转写失败 (${resp.status}): ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);
    }
    const transcript = String(data.text || '').trim();
    if (!transcript) {
      throw new Error('云端 ASR 返回空转写文本');
    }
    return { transcript, backend: 'cloud_asr', durationMs: Date.now() - start };
  } finally {
    fs.rmSync(tmpOutDir, { recursive: true, force: true });
  }
}

const KNOWN_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '成都', '武汉', '西安', '天津',
  '重庆', '苏州', '珠海', '雄安', '合肥', '青岛', '大连', '厦门', '长沙', '济南',
  '香港', '新加坡', '海外',
];

function splitSentences(text: string): string[] {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/[。！？!?\n；;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

function collectMatchingSentences(sentences: string[], regex: RegExp, maxCount = 3): string {
  const hits = sentences.filter((s) => regex.test(s));
  if (hits.length === 0) return '';
  return hits.slice(0, maxCount).join('；');
}

/**
 * Deterministic local rule-based 6-dimension interview extractor (graceful fallback when no LLM API key).
 */
export function extractInterviewSummaryLocally(
  transcript: string,
  candidateName = ''
): InterviewSummary6D {
  const clean = String(transcript || '').trim();
  const sentences = splitSentences(clean);

  const motivation =
    collectMatchingSentences(
      sentences,
      /(看机会|动因|原因|离职|跳槽|回国|发展|瓶颈|平台|团队|晋升|空间|稳定|央企|国企|研究院|项目停|裁员|变动)/
    ) || '待补充（通话中未明确提及核心动因）';

  const compensation =
    collectMatchingSentences(
      sentences,
      /(薪资|薪酬|年包|总包|底薪|期望|底线|涨幅|股票|期权|\d+\s*[-~至到]\s*\d+\s*[万wW]|目前.*\d+[万wW]|\d+[万wW])/
    ) || '待确认薪资包与底线期望';

  const location_constraints =
    collectMatchingSentences(
      sentences,
      /(城市|北京|上海|深圳|广州|杭州|南京|成都|武汉|西安|珠海|苏州|雄安|落户|户口|配偶|爱人|老婆|老公|孩子|子女|上学|教育|家人|定居|买房|不考虑外地|只考虑)/
    ) || '暂无明显城市或家庭强约束（待进一步核实）';

  const competing_processes =
    collectMatchingSentences(
      sentences,
      /(流程|面试|终面|复面|初面|offer|Offer|OFFER|竞品|对比|在聊|在面|华为|字节|腾讯|阿里|百度|高校|研究所|另一家|手头)/
    ) || '暂未提及在谈竞品流程或 Offer';

  const key_achievements =
    collectMatchingSentences(
      sentences,
      /(论文|顶会|SCI|Nature|Science|NeurIPS|ICML|CVPR|IEEE|专利|负责|带领|团队|主导|架构|上线|量产|提升|优化|降低|性能|营收|千万|百万|项目|科研|基金)/
    ) || (sentences[0] ? sentences.slice(0, 2).join('；') : '待补充核心业绩指标');

  const risks_and_next_action =
    collectMatchingSentences(
      sentences,
      /(风险|顾虑|担心|卡点|问题|下一步|下周|明天|后天|周[一二三四五六日天]|发简历|发JD|约面|推进|跟进|确认|补充材料|核实)/
    ) || '建议 24 小时内跟进补充最新简历并确认可约面时间';

  // Extract structured salary range
  let extracted_salary_min: number | null = null;
  let extracted_salary_max: number | null = null;
  let extracted_salary_text = '';

  const rangeMatch = clean.match(/(?:期望|底线|年包|薪资|薪酬|总包)[^。；\n]{0,12}?(\d{2,3})\s*[-~至到]\s*(\d{2,3})\s*[万wW]/)
    || clean.match(/(\d{2,3})\s*[-~至到]\s*(\d{2,3})\s*[万wW]/);
  if (rangeMatch) {
    extracted_salary_min = parseInt(rangeMatch[1], 10);
    extracted_salary_max = parseInt(rangeMatch[2], 10);
    extracted_salary_text = `${extracted_salary_min}-${extracted_salary_max}万/年`;
  } else {
    const singleMatch = clean.match(/(?:期望|底线|至少|不低于)[^。；\n]{0,8}?(\d{2,3})\s*[万wW]/);
    if (singleMatch) {
      extracted_salary_min = parseInt(singleMatch[1], 10);
      extracted_salary_text = `${extracted_salary_min}万+/年`;
    }
  }

  // Extract city preference
  const cityHits = KNOWN_CITIES.filter((c) => clean.includes(c));
  const extracted_location = cityHits.slice(0, 2).join(' / ');

  // Suggest status
  let suggested_status = '沟通中';
  if (/(已发Offer|拿到Offer|谈薪|定薪)/i.test(clean)) suggested_status = '谈薪中';
  else if (/(约面|初面|复面|终面|安排面试)/.test(clean)) suggested_status = '面试中';
  else if (/(暂不考虑|目前不看|不考虑跳槽|放弃)/.test(clean)) suggested_status = '暂不考虑';

  const suggested_task = buildSuggestedTaskFromAction(risks_and_next_action, candidateName);

  return {
    motivation,
    compensation,
    location_constraints,
    competing_processes,
    key_achievements,
    risks_and_next_action,
    extracted_salary_min,
    extracted_salary_max,
    extracted_salary_text,
    extracted_location,
    extracted_highlights: key_achievements !== '待补充核心业绩指标' ? key_achievements.slice(0, 160) : '',
    suggested_status,
    suggested_task,
  };
}

export async function summarizeInterviewTranscript(
  transcript: string,
  candidate?: { name?: string; current_company?: string; current_title?: string; status?: string }
): Promise<{ summary: InterviewSummary6D; mode: 'ai' | 'local_rules' }> {
  const clean = String(transcript || '').trim();
  if (!clean) {
    throw new Error('请先上传录音转写或粘贴电话访谈文本');
  }

  const provider = getActiveProvider('text');
  if (!provider) {
    return {
      summary: extractInterviewSummaryLocally(clean, candidate?.name || ''),
      mode: 'local_rules',
    };
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const systemPrompt = `你是资深央国企高层次人才猎头顾问助理。当前日期：${todayStr}。
请将以下候选人电话访谈录音转写稿，精准提炼为「猎头 6 维访谈纪要」JSON 对象，严格忠实于原文，严禁编造数字：
{
  "motivation": "1. 核心动因：为什么看机会、当前痛点、对目标平台的诉求",
  "compensation": "2. 当前薪资包与底线期望：现有结构、期望涨幅/总包底线",
  "location_constraints": "3. 家庭/配偶/落户/子女教育等城市约束与回国意向",
  "competing_processes": "4. 手头其他面试流程/竞品 Offer 及时间节点",
  "key_achievements": "5. 学术/项目核心业绩数字（论文、专利、带队规模、核心技术指标）",
  "risks_and_next_action": "6. 核心风险点与下一步推进动作",
  "extracted_salary_min": 数字或null（期望年薪下限，单位万/年）,
  "extracted_salary_max": 数字或null（期望年薪上限，单位万/年）,
  "extracted_salary_text": "如 60-80万/年，未提及填空字符串",
  "extracted_location": "明确提到的意向/所在城市，如 北京 / 深圳，未提及填空字符串",
  "extracted_highlights": "100字以内可直接补充到候选人档案的核心亮点",
  "suggested_status": "沟通中 | 已推荐 | 面试中 | 谈薪中 | Offer | 暂不考虑",
  "suggested_task": {
    "title": "下一步跟进待办标题（简短可执行）",
    "task_type": "follow_up | client_nudge | interview_prep | guarantee_check | custom",
    "due_at": "YYYY-MM-DD HH:mm",
    "priority": "high | normal | low",
    "note": "待办详情"
  }
}`;

  try {
    const { data } = await callLLMJson<any>({
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `候选人：${candidate?.name || '未知'}（现职：${candidate?.current_company || ''} ${candidate?.current_title || ''}，当前状态：${candidate?.status || ''}）\n\n【通话转写原文】\n${clean.slice(0, 20000)}`,
        },
      ],
      mode: 'text',
      temperature: 0.15,
      scene: 'interview_summary',
    });

    const fallback = extractInterviewSummaryLocally(clean, candidate?.name || '');
    const risksNext = String(data.risks_and_next_action || fallback.risks_and_next_action).trim();

    let suggestedTask: SuggestedFollowUpTask | null = fallback.suggested_task;
    if (data.suggested_task && typeof data.suggested_task === 'object' && data.suggested_task.title) {
      const validTypes = new Set(['follow_up', 'client_nudge', 'interview_prep', 'stale_demand', 'guarantee_check', 'custom']);
      const rawType = String(data.suggested_task.task_type || 'follow_up');
      const rawPrio = String(data.suggested_task.priority || 'normal');
      suggestedTask = {
        title: String(data.suggested_task.title).trim(),
        task_type: (validTypes.has(rawType) ? rawType : 'follow_up') as SuggestedFollowUpTask['task_type'],
        due_at: String(data.suggested_task.due_at || fallback.suggested_task?.due_at || '').trim(),
        priority: (['high', 'normal', 'low'].includes(rawPrio) ? rawPrio : 'normal') as SuggestedFollowUpTask['priority'],
        note: String(data.suggested_task.note || risksNext).trim(),
      };
    }

    return {
      mode: 'ai',
      summary: {
        motivation: String(data.motivation || fallback.motivation).trim(),
        compensation: String(data.compensation || fallback.compensation).trim(),
        location_constraints: String(data.location_constraints || fallback.location_constraints).trim(),
        competing_processes: String(data.competing_processes || fallback.competing_processes).trim(),
        key_achievements: String(data.key_achievements || fallback.key_achievements).trim(),
        risks_and_next_action: risksNext,
        extracted_salary_min:
          typeof data.extracted_salary_min === 'number' ? data.extracted_salary_min : fallback.extracted_salary_min,
        extracted_salary_max:
          typeof data.extracted_salary_max === 'number' ? data.extracted_salary_max : fallback.extracted_salary_max,
        extracted_salary_text: String(data.extracted_salary_text || fallback.extracted_salary_text || '').trim(),
        extracted_location: String(data.extracted_location || fallback.extracted_location || '').trim(),
        extracted_highlights: String(data.extracted_highlights || fallback.extracted_highlights || '').trim(),
        suggested_status: String(data.suggested_status || candidate?.status || '沟通中').trim(),
        suggested_task: suggestedTask,
      },
    };
  } catch {
    return {
      summary: extractInterviewSummaryLocally(clean, candidate?.name || ''),
      mode: 'local_rules',
    };
  }
}

export function formatInterviewSummaryForActivity(summary: InterviewSummary6D): string {
  return [
    '【6 维电话访谈纪要】',
    `1. 核心动因：${summary.motivation || '—'}`,
    `2. 薪酬期望：${summary.compensation || '—'}`,
    `3. 城市/家庭约束：${summary.location_constraints || '—'}`,
    `4. 竞品/其他流程：${summary.competing_processes || '—'}`,
    `5. 核心业绩亮点：${summary.key_achievements || '—'}`,
    `6. 风险与下一步：${summary.risks_and_next_action || '—'}`,
  ].join('\n');
}
