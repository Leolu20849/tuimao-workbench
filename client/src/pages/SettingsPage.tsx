import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Plus,
  Trash2,
  Bell,
  Eye,
  EyeOff,
  Sparkles,
  HardDrive,
  RefreshCw,
  Database,
  Puzzle,
  Copy,
  Check,
  KeyRound,
  Mic,
  FileText,
  Upload,
  Terminal,
  BarChart3,
  Activity,
  Eraser,
  ChevronDown,
  ChevronUp,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../lib/api';
import { ENABLE_WHISPER_FEATURES } from '../lib/features';
import type {
  AsrStatus,
  BackupStatus,
  DownloadWatcherStatus,
  ExtensionTokenInfo,
  HealthStatus,
  LlmUsageResponse,
  ModelProvider,
  RebuildSearchIndexResult,
  ReportPlaceholderDoc,
  ReportTemplate,
} from '../types';
import { SkeletonBlock, useToast } from '../components/ui';

type SettingsTab = 'models' | 'rules' | 'tools' | 'data';

const SETTINGS_TABS: Array<{
  key: SettingsTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'models', label: 'AI 模型', icon: Sparkles },
  { key: 'rules', label: '提醒与规则', icon: Bell },
  { key: 'tools', label: '扩展与工具', icon: Puzzle },
  { key: 'data', label: '数据与用量', icon: BarChart3 },
];

const VALID_SETTINGS_TABS = new Set<SettingsTab>(['models', 'rules', 'tools', 'data']);
const TAB_STORAGE_KEY = 'tuimao_settings_active_tab';

function readInitialTab(): SettingsTab {
  try {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx !== -1) {
      const sp = new URLSearchParams(hash.slice(qIdx + 1));
      const t = sp.get('tab') as SettingsTab | null;
      if (t && VALID_SETTINGS_TABS.has(t)) return t;
    }
    const pathParts = hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
    if (pathParts[0] === 'settings' && pathParts[1] && VALID_SETTINGS_TABS.has(pathParts[1] as SettingsTab)) {
      return pathParts[1] as SettingsTab;
    }
    const saved = window.sessionStorage.getItem(TAB_STORAGE_KEY) as SettingsTab | null;
    if (saved && VALID_SETTINGS_TABS.has(saved)) return saved;
  } catch {
    // ignore storage/hash errors
  }
  return 'models';
}

const LLM_SCENE_LABELS: Record<string, string> = {
  resume_parse: '简历多模态解析',
  demand_parse: '职位需求 AI 提炼',
  demand_attachment: '职位附件提炼',
  matching: 'AI 人岗匹配',
  match_candidate: '人找岗（多岗匹配）',
  match_demand: '岗找人（人才库检索）',
  outreach: '触达话术生成',
  report: '推荐报告生成',
  wechat_update: '微信跟进解析',
  interview_summary: '电话访谈 6 维纪要',
  nl_search: '自然语言搜人',
  provider_test: '模型连通性测试',
  general: '通用推理调用',
};

const VENDOR_MODEL_HINTS: Record<string, string[]> = {
  minimax: ['MiniMax-M4', 'MiniMax-M2.5', 'MiniMax-M2.5-highspeed', 'MiniMax-Text-01'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  qwen: ['qwen-vl-max', 'qwen-plus', 'qwen-max'],
  openai: ['gpt-4o-mini', 'gpt-4o'],
  claude: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'],
};

const CUSTOM_PROVIDER_PRESETS: Array<{
  label: string;
  name: string;
  vendor: string;
  base_url: string;
  model_name: string;
  supports_vision: boolean;
}> = [
  {
    label: 'MiniMax',
    name: 'MiniMax（国内站）',
    vendor: 'minimax',
    base_url: 'https://api.minimaxi.com/v1',
    model_name: 'MiniMax-M4',
    supports_vision: true,
  },
  {
    label: 'DeepSeek',
    name: 'DeepSeek',
    vendor: 'deepseek',
    base_url: 'https://api.deepseek.com/v1',
    model_name: 'deepseek-chat',
    supports_vision: false,
  },
  {
    label: '通义千问',
    name: '通义千问 Qwen',
    vendor: 'qwen',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model_name: 'qwen-plus',
    supports_vision: true,
  },
  {
    label: 'OpenAI',
    name: 'OpenAI',
    vendor: 'openai',
    base_url: 'https://api.openai.com/v1',
    model_name: 'gpt-4o-mini',
    supports_vision: true,
  },
  {
    label: 'Claude',
    name: 'Anthropic Claude',
    vendor: 'claude',
    base_url: 'https://api.anthropic.com/v1',
    model_name: 'claude-sonnet-4-20250514',
    supports_vision: true,
  },
  {
    label: 'Gemini',
    name: 'Google Gemini',
    vendor: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model_name: 'gemini-2.5-flash',
    supports_vision: true,
  },
];

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString('zh-CN');
}

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${sec % 60}s`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface ProviderDraft {
  api_key: string;
  base_url: string;
  model_name: string;
  is_default_text: boolean;
  is_default_vision: boolean;
}

export function SettingsPage() {
  const { toast, confirm } = useToast();
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => readInitialTab());

  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [usageDays, setUsageDays] = useState<7 | 30>(30);
  const [llmUsage, setLlmUsage] = useState<LlmUsageResponse | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [refreshingHealth, setRefreshingHealth] = useState(false);
  const [savingApp, setSavingApp] = useState(false);
  const [savingProviderId, setSavingProviderId] = useState<string | null>(null);
  const [switchingDefault, setSwitchingDefault] = useState<'text' | 'vision' | null>(null);

  // Tab 1 UI collapse states (all collapsed by default!)
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(null);
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [embeddingExpanded, setEmbeddingExpanded] = useState(false);

  // Tab 3 UI collapse states
  const [asrExpanded, setAsrExpanded] = useState(false);
  const [uploadTplOpen, setUploadTplOpen] = useState(false);
  const [placeholdersOpen, setPlaceholdersOpen] = useState(false);

  const [appSettings, setAppSettings] = useState({
    daily_outreach_target: 50,
    reminder_enabled: true,
    reminder_times: ['09:30', '14:30', '17:30'],
    stale_demand_days: 5,
    client_nudge_days: 3,
    backup_dir: '',
    backup_keep_days: 14,
    embedding_base_url: '',
    embedding_model: 'bge-m3',
    embedding_enabled: false,
    has_embedding_api_key: false,
    embedding_api_key_masked: '',
    embedding_vector_count: 0,
    asr_provider: 'auto',
    asr_local_bin: '',
    asr_local_model: 'small',
    asr_base_url: '',
    asr_model: 'whisper-1',
    has_asr_api_key: false,
    asr_api_key_masked: '',
    resume_parse_provider_id: '',
    watch_download_enabled: false,
    watch_download_dir: '',
    watch_download_resume_only: true,
  });
  const [watcherStatus, setWatcherStatus] = useState<DownloadWatcherStatus | null>(null);
  const [pairingExtension, setPairingExtension] = useState(false);

  const [embeddingApiKeyInput, setEmbeddingApiKeyInput] = useState('');
  const [showEmbeddingKey, setShowEmbeddingKey] = useState(false);
  const [testingEmbedding, setTestingEmbedding] = useState(false);
  const [embeddingTestRes, setEmbeddingTestRes] = useState<{ ok: boolean; text: string } | null>(null);
  const [rebuildingIndex, setRebuildingIndex] = useState(false);
  const [rebuildRes, setRebuildRes] = useState<RebuildSearchIndexResult | null>(null);

  // Whisper / ASR state
  const [asrStatus, setAsrStatus] = useState<AsrStatus | null>(null);
  const [asrApiKeyInput, setAsrApiKeyInput] = useState('');
  const [showAsrKey, setShowAsrKey] = useState(false);
  const [refreshingAsr, setRefreshingAsr] = useState(false);

  // Report Templates state
  const [reportTemplates, setReportTemplates] = useState<ReportTemplate[]>([]);
  const [reportPlaceholders, setReportPlaceholders] = useState<ReportPlaceholderDoc[]>([]);
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplFile, setTplFile] = useState<File | null>(null);
  const [uploadingTpl, setUploadingTpl] = useState(false);

  // Chrome Extension pairing state
  const [extTokenInfo, setExtTokenInfo] = useState<ExtensionTokenInfo | null>(null);
  const [showExtToken, setShowExtToken] = useState(false);
  const [regeneratingToken, setRegeneratingToken] = useState(false);
  const [copiedField, setCopiedField] = useState('');

  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [drafts, setDrafts] = useState<Record<string, ProviderDraft>>({});
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});

  const [newProvider, setNewProvider] = useState({
    name: '',
    vendor: 'custom',
    base_url: '',
    api_key: '',
    model_name: '',
    supports_vision: true,
    is_default_text: false,
  });
  const [addingProvider, setAddingProvider] = useState(false);
  const [newTimeInput, setNewTimeInput] = useState('');

  const handleSelectTab = (tab: SettingsTab) => {
    setActiveTab(tab);
    try {
      window.sessionStorage.setItem(TAB_STORAGE_KEY, tab);
      const nextHash = tab === 'models' ? '#/settings' : `#/settings?tab=${tab}`;
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
    } catch {
      // ignore
    }
  };

  const loadUsage = async (days: 7 | 30 = usageDays) => {
    setLoadingUsage(true);
    try {
      const res = await api.getLlmUsage(days);
      setLlmUsage(res);
    } catch {
      // non-fatal
    } finally {
      setLoadingUsage(false);
    }
  };

  const refreshHealth = async () => {
    setRefreshingHealth(true);
    try {
      const h = await api.getHealth();
      setHealth(h);
    } catch {
      // non-fatal
    } finally {
      setRefreshingHealth(false);
    }
  };

  const load = async () => {
    setLoadError('');
    try {
      const [res, tokenRes, asrRes, tplRes, healthRes, usageRes] = await Promise.all([
        api.getSettings(),
        api.getExtensionToken(),
        ENABLE_WHISPER_FEATURES ? api.getAsrStatus() : Promise.resolve(null),
        api.getReportTemplates(),
        api.getHealth().catch(() => null),
        api.getLlmUsage(usageDays).catch(() => null),
      ]);
      setProviders(res.providers);
      setAppSettings({
        ...res.app,
        embedding_enabled: Boolean(res.app.embedding_enabled ?? (res.app.embedding_base_url && res.app.embedding_model)),
        resume_parse_provider_id: res.app.resume_parse_provider_id || '',
        watch_download_enabled: Boolean(res.app.watch_download_enabled),
        watch_download_dir: res.app.watch_download_dir || '',
        watch_download_resume_only: res.app.watch_download_resume_only !== false,
      });
      setBackupStatus(res.backup);
      if (res.downloadWatcher) setWatcherStatus(res.downloadWatcher);
      setExtTokenInfo(tokenRes);
      setAsrStatus(asrRes);
      setReportTemplates(tplRes.templates || []);
      setReportPlaceholders(tplRes.placeholders || []);
      if (healthRes) setHealth(healthRes);
      if (usageRes) setLlmUsage(usageRes);
      const nextDrafts: Record<string, ProviderDraft> = {};
      for (const p of res.providers) {
        nextDrafts[p.id] = {
          api_key: '',
          base_url: p.base_url,
          model_name: p.model_name,
          is_default_text: Boolean(p.is_default_text),
          is_default_vision: Boolean(p.is_default_vision),
        };
      }
      setDrafts(nextDrafts);
    } catch (e: any) {
      setLoadError(e.message || '配置加载失败');
      toast('error', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  // Sort providers: configured & default first, then configured, then enabled, then unconfigured presets
  const sortedProviders = useMemo(() => {
    const score = (p: ModelProvider) => {
      if (p.has_api_key && (p.is_default_text || p.is_default_vision)) return 0;
      if (p.has_api_key) return 1;
      if (p.enabled) return 2;
      return 3;
    };
    return [...providers].sort((a, b) => score(a) - score(b));
  }, [providers]);

  const activeTextProvider = useMemo(() => {
    return (
      providers.find((p) => p.is_default_text && p.has_api_key) ||
      providers.find((p) => p.has_api_key && p.enabled) ||
      providers.find((p) => p.is_default_text) ||
      null
    );
  }, [providers]);

  const activeVisionProvider = useMemo(() => {
    return (
      providers.find((p) => p.is_default_vision && p.has_api_key) ||
      providers.find((p) => p.has_api_key && p.supports_vision && p.enabled) ||
      providers.find((p) => p.is_default_vision) ||
      null
    );
  }, [providers]);

  const visionCandidates = useMemo(
    () => sortedProviders.filter((p) => p.supports_vision === 1 || p.is_default_vision === 1),
    [sortedProviders]
  );

  const handleQuickSwitchDefault = async (mode: 'text' | 'vision', providerId: string) => {
    if (!providerId) return;
    const target = providers.find((p) => p.id === providerId);
    if (!target) return;
    setSwitchingDefault(mode);
    try {
      await api.updateProvider(
        providerId,
        mode === 'text'
          ? { is_default_text: 1, enabled: 1 }
          : { is_default_vision: 1, supports_vision: 1, enabled: 1 }
      );
      toast('success', `已将「${target.name}」设为默认${mode === 'text' ? '文本' : '视觉'}模型`);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setSwitchingDefault(null);
    }
  };

  const handleSaveProvider = async (
    p: ModelProvider,
    extra?: Partial<ModelProvider> & { clear_api_key?: boolean },
    closeOnSuccess = false
  ) => {
    const d = drafts[p.id];
    setSavingProviderId(p.id);
    try {
      const nextKey = extra?.clear_api_key ? undefined : d?.api_key.trim() || undefined;
      await api.updateProvider(p.id, {
        base_url: d?.base_url.trim() || p.base_url,
        model_name: d?.model_name.trim() || p.model_name,
        api_key: nextKey,
        is_default_text:
          extra?.is_default_text !== undefined
            ? extra.is_default_text
            : d?.is_default_text
              ? 1
              : 0,
        is_default_vision:
          extra?.is_default_vision !== undefined
            ? extra.is_default_vision
            : d?.is_default_vision
              ? 1
              : 0,
        enabled:
          extra?.enabled !== undefined
            ? extra.enabled
            : nextKey || p.has_api_key || d?.is_default_text || d?.is_default_vision
              ? 1
              : p.enabled,
        ...extra,
      });
      toast('success', extra?.clear_api_key ? `已清除「${p.name}」的 API Key` : `已保存「${p.name}」配置`);
      if (closeOnSuccess) {
        setExpandedProviderId(null);
      }
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setSavingProviderId(null);
    }
  };

  const handleClearProviderKey = async (p: ModelProvider) => {
    const ok = await confirm({
      title: `清除「${p.name}」已保存的 API Key？`,
      description: '清除后该模型将恢复为未配置状态，需重新填写密钥后方可继续调用。',
      confirmLabel: '确认清除密钥',
      danger: true,
    });
    if (!ok) return;
    await handleSaveProvider(p, { clear_api_key: true });
  };

  const handleDeleteCustomProvider = async (p: ModelProvider) => {
    const ok = await confirm({
      title: `删除自定义模型「${p.name}」？`,
      description: '删除后该配置及其保存的密钥将从本机移除。',
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteProvider(p.id);
      if (expandedProviderId === p.id) setExpandedProviderId(null);
      toast('info', `已删除「${p.name}」`);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const handleClearAppSecret = async (target: 'embedding' | 'asr') => {
    const label = target === 'embedding' ? 'Embedding 向量接口' : '云端 ASR 语音转写';
    const ok = await confirm({
      title: `清除「${label}」已配置的 API Key？`,
      description: '清除后该密钥将从本机 SQLite 彻底移除。',
      confirmLabel: '确认清除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.updateAppSettings(
        target === 'embedding' ? { clear_embedding_api_key: true } : { clear_asr_api_key: true }
      );
      toast('info', `已清除${label} API Key`);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const handleTest = async (p: ModelProvider) => {
    if (testingId) return;
    const d = drafts[p.id];
    setTestingId(p.id);
    setTestResults((prev) => ({ ...prev, [p.id]: { ok: true, text: '正在测试连通性...' } }));
    try {
      const res = await api.testProvider(p.id, {
        base_url: d?.base_url || p.base_url,
        model_name: d?.model_name || p.model_name,
        api_key: d?.api_key.trim() || undefined,
      });
      if (res.ok) {
        setTestResults((prev) => ({
          ...prev,
          [p.id]: { ok: true, text: `连通成功 · ${res.latencyMs}ms · 回复：${res.reply}` },
        }));
        toast('success', `${p.name} 连通成功 (${res.latencyMs}ms)`);
      } else {
        const msg = res.error || '连通性测试失败';
        setTestResults((prev) => ({
          ...prev,
          [p.id]: { ok: false, text: msg },
        }));
        toast('error', `${p.name} 连通失败：${msg}`);
      }
    } catch (e: any) {
      setTestResults((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e.message || '连通性测试失败' },
      }));
      toast('error', `${p.name} 连通失败`);
    } finally {
      setTestingId((prev) => (prev === p.id ? null : prev));
    }
  };

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingProvider(true);
    try {
      await api.addProvider(newProvider);
      setAddFormOpen(false);
      setNewProvider({
        name: '',
        vendor: 'custom',
        base_url: '',
        api_key: '',
        model_name: '',
        supports_vision: true,
        is_default_text: false,
      });
      toast('success', '已添加自定义模型配置');
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setAddingProvider(false);
    }
  };

  const handleSaveAppSettings = async (successMsg = '设置已保存') => {
    const target = Number(appSettings.daily_outreach_target);
    if (!Number.isInteger(target) || target < 5 || target > 500) {
      toast('error', '每日寻访消息目标需为 5 至 500 之间的整数');
      return;
    }
    if (appSettings.reminder_enabled && appSettings.reminder_times.length === 0) {
      toast('error', '已开启定时提醒，请至少添加一个提醒时间点');
      return;
    }
    setSavingApp(true);
    try {
      const res = await api.updateAppSettings({
        daily_outreach_target: target,
        reminder_enabled: appSettings.reminder_enabled,
        reminder_times: appSettings.reminder_times,
        stale_demand_days: appSettings.stale_demand_days,
        client_nudge_days: appSettings.client_nudge_days,
        backup_dir: appSettings.backup_dir,
        backup_keep_days: appSettings.backup_keep_days,
        embedding_base_url: appSettings.embedding_base_url,
        embedding_model: appSettings.embedding_model,
        embedding_api_key: embeddingApiKeyInput.trim() || undefined,
        asr_provider: appSettings.asr_provider,
        asr_local_bin: appSettings.asr_local_bin,
        asr_local_model: appSettings.asr_local_model,
        asr_base_url: appSettings.asr_base_url,
        asr_model: appSettings.asr_model,
        asr_api_key: asrApiKeyInput.trim() || undefined,
        resume_parse_provider_id: appSettings.resume_parse_provider_id,
        watch_download_enabled: appSettings.watch_download_enabled,
        watch_download_dir: appSettings.watch_download_dir,
        watch_download_resume_only: appSettings.watch_download_resume_only,
      });
      if (res.backup) setBackupStatus(res.backup);
      if (res.asr) setAsrStatus(res.asr);
      if (res.downloadWatcher) setWatcherStatus(res.downloadWatcher);
      setEmbeddingApiKeyInput('');
      setAsrApiKeyInput('');
      toast('success', successMsg);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setSavingApp(false);
    }
  };

  const handleRefreshAsr = async () => {
    setRefreshingAsr(true);
    try {
      const res = await api.getAsrStatus();
      setAsrStatus(res);
      toast('info', `本机语音引擎探测完成：${res.activeBackendLabel}`);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setRefreshingAsr(false);
    }
  };

  const handleUploadTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplFile) {
      toast('info', '请先选择 .docx 模板文件');
      return;
    }
    setUploadingTpl(true);
    try {
      await api.uploadReportTemplate({
        file: tplFile,
        name: tplName.trim() || undefined,
        description: tplDesc.trim() || undefined,
      });
      setTplFile(null);
      setTplName('');
      setTplDesc('');
      setUploadTplOpen(false);
      toast('success', '自定义 Word 推荐报告模板已上传');
      const tplRes = await api.getReportTemplates();
      setReportTemplates(tplRes.templates || []);
    } catch (err: any) {
      toast('error', err.message || '上传模板失败');
    } finally {
      setUploadingTpl(false);
    }
  };

  const handleDeleteTemplate = async (tpl: ReportTemplate) => {
    const ok = await confirm({
      title: `删除自定义模板「${tpl.name}」？`,
      description: '删除后该 .docx 模板文件将从本机移除，已导出的报告不受影响。',
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteReportTemplate(tpl.id);
      toast('info', `已删除模板「${tpl.name}」`);
      setReportTemplates((prev) => prev.filter((x) => x.id !== tpl.id));
    } catch (err: any) {
      toast('error', err.message);
    }
  };

  const handleTestEmbedding = async () => {
    setTestingEmbedding(true);
    setEmbeddingTestRes({ ok: true, text: '正在测试 Embedding 接口连通性...' });
    try {
      const res = await api.testEmbedding({
        embedding_base_url: appSettings.embedding_base_url,
        embedding_model: appSettings.embedding_model,
        embedding_api_key: embeddingApiKeyInput.trim() || undefined,
      });
      setEmbeddingTestRes({
        ok: true,
        text: `连通成功 · 模型 ${res.model} · 维度 ${res.dims}d · 耗时 ${res.latencyMs}ms`,
      });
      toast('success', `Embedding 测试通过 (${res.dims}维 · ${res.latencyMs}ms)`);
    } catch (e: any) {
      setEmbeddingTestRes({ ok: false, text: e.message || 'Embedding 测试失败' });
      toast('error', 'Embedding 连通性测试失败');
    } finally {
      setTestingEmbedding(false);
    }
  };

  const handleRebuildIndex = async () => {
    setRebuildingIndex(true);
    try {
      await api.updateAppSettings({
        embedding_base_url: appSettings.embedding_base_url,
        embedding_model: appSettings.embedding_model,
        embedding_api_key: embeddingApiKeyInput.trim() || undefined,
      });
      const res = await api.rebuildSearchIndex();
      setRebuildRes(res);
      toast(
        'success',
        `索引重建完成：全文索引 ${res.ftsCandidates} 候选人 / ${res.ftsDemands} 职位（${res.durationMs}ms）`
      );
      await load();
    } catch (e: any) {
      toast('error', e.message || '索引重建失败');
    } finally {
      setRebuildingIndex(false);
    }
  };

  const handleCopy = (val: string, field: string, label: string) => {
    if (!val) return;
    navigator.clipboard.writeText(val);
    setCopiedField(field);
    setTimeout(() => setCopiedField((prev) => (prev === field ? '' : prev)), 1600);
    toast('success', `已复制${label}`);
  };

  const handleRegenerateToken = async () => {
    const ok = await confirm({
      title: '重新生成 Chrome 伴侣插件配对 Token？',
      description: '重新生成后，旧的配对 Token 将立即失效，需要在浏览器伴侣插件中更新新 Token。',
      confirmLabel: '重新生成',
      danger: true,
    });
    if (!ok) return;
    setRegeneratingToken(true);
    try {
      const next = await api.regenerateExtensionToken();
      setExtTokenInfo(next);
      toast('success', '已重新生成 Chrome 插件配对 Token');
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setRegeneratingToken(false);
    }
  };

  const handleTriggerBackup = async () => {
    setBackingUp(true);
    try {
      await api.updateAppSettings({
        backup_dir: appSettings.backup_dir,
        backup_keep_days: appSettings.backup_keep_days,
      });
      const res = await api.triggerBackup();
      if (res.status) setBackupStatus(res.status);
      toast('success', `快照备份已完成：${res.backup.file_name} (${formatFileSize(res.backup.size_bytes)})`);
    } catch (e: any) {
      toast('error', e.message || '备份失败');
    } finally {
      setBackingUp(false);
    }
  };

  const handleTestNotify = async () => {
    try {
      const res = await api.testNotification();
      if (res.ok) toast('success', '已发送 macOS 系统桌面通知，请留意屏幕右上角');
      else toast('info', '当前环境未触发系统通知，请检查 macOS 通知权限');
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  if (loading) {
    return (
      <div className="p-6 lg:p-8 max-w-[920px] mx-auto space-y-5">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-40" />
          <SkeletonBlock className="h-9 w-96 rounded-xl" />
        </div>
        <SkeletonBlock className="h-14 w-full rounded-2xl" />
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonBlock key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  const embeddingConfigured = Boolean(appSettings.embedding_base_url.trim());

  return (
    <div className="p-6 lg:p-8 max-w-[920px] mx-auto space-y-5">
      {/* Compact Header & Segmented Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">设置</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            配好一个大模型即可开箱使用，其余工具与运维能力按需展开
          </p>
        </div>

        {/* Apple / Linear Segmented Tabs */}
        <div
          role="tablist"
          aria-label="设置分类"
          className="inline-flex p-1 rounded-xl bg-slate-200/65 border border-slate-200/80"
        >
          {SETTINGS_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`settings-tab-${tab.key}`}
                onClick={() => handleSelectTab(tab.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {loadError && (
        <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex flex-wrap items-center justify-between gap-3">
          <span>模型配置加载失败：{loadError}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void load();
            }}
            className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 font-medium hover:bg-rose-100"
          >
            重新加载
          </button>
        </div>
      )}

      {/* ==================== TAB 1: AI 模型 ==================== */}
      {activeTab === 'models' && (
        <div className="space-y-4" data-testid="settings-panel-models">
          {/* 1. Compact Active Model Summary Bar */}
          <div
            data-testid="active-model-summary"
            className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 flex-1 min-w-0">
              {/* Active Text Model */}
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    activeTextProvider?.has_api_key ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                />
                <span className="text-xs font-medium text-slate-500 shrink-0">文本模型</span>
                <select
                  aria-label="切换默认文本模型"
                  disabled={switchingDefault === 'text'}
                  value={activeTextProvider?.id || ''}
                  onChange={(e) => void handleQuickSwitchDefault('text', e.target.value)}
                  className="text-xs font-semibold text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/90 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-blue-500 max-w-[260px]"
                >
                  {sortedProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model_name} ({p.has_api_key ? '已配置' : '未配置'})
                    </option>
                  ))}
                </select>
              </div>

              <span className="hidden sm:inline-block h-4 w-px bg-slate-200" />

              {/* Active Vision Model */}
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    activeVisionProvider?.has_api_key ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                />
                <span className="text-xs font-medium text-slate-500 shrink-0">视觉模型</span>
                <select
                  aria-label="切换默认视觉模型"
                  disabled={switchingDefault === 'vision'}
                  value={activeVisionProvider?.id || ''}
                  onChange={(e) => void handleQuickSwitchDefault('vision', e.target.value)}
                  className="text-xs font-semibold text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/90 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-blue-500 max-w-[260px]"
                >
                  {visionCandidates.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model_name} ({p.has_api_key ? '已配置' : '未配置'})
                    </option>
                  ))}
                </select>
              </div>

              <span className="hidden sm:inline-block h-4 w-px bg-slate-200" />

              {/* Fast Resume Parse Model (Non-reasoning recommended for 3-6s background enrichment) */}
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full shrink-0 bg-blue-500" />
                <span className="text-xs font-medium text-slate-500 shrink-0">简历快解析</span>
                <select
                  aria-label="选择简历快速解析模型"
                  value={appSettings.resume_parse_provider_id}
                  onChange={async (e) => {
                    const nextId = e.target.value;
                    setAppSettings((prev) => ({ ...prev, resume_parse_provider_id: nextId }));
                    try {
                      await api.updateAppSettings({ resume_parse_provider_id: nextId });
                      toast(
                        'success',
                        nextId ? '已为简历解析单独绑定快模型' : '已恢复跟随默认文本模型'
                      );
                    } catch (err: any) {
                      toast('error', err.message || '保存失败');
                    }
                  }}
                  title="建议选择非推理快模型（如 DeepSeek-V3 / Gemini Flash / MiniMax-M2.5），后台补全可从 ~50s 压到 3~6s"
                  className="text-xs font-semibold text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/90 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-blue-500 max-w-[260px]"
                >
                  <option value="">跟随默认文本模型</option>
                  {sortedProviders
                    .filter((p) => p.has_api_key)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.model_name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {activeTextProvider?.has_api_key && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[11px] font-medium shrink-0">
                <ShieldCheck className="w-3 h-3" />
                密钥本地安全存储
              </span>
            )}
          </div>

          {/* 2. Compact "我的模型" Collapsible List */}
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold text-slate-900">我的模型</h2>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {providers.filter((p) => p.has_api_key).length} / {providers.length} 已配置
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                点击「配置」展开编辑 · 留空 API Key 不会覆盖已有密钥
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              {sortedProviders.map((p) => {
                const d = drafts[p.id] || {
                  api_key: '',
                  base_url: p.base_url,
                  model_name: p.model_name,
                  is_default_text: Boolean(p.is_default_text),
                  is_default_vision: Boolean(p.is_default_vision),
                };
                const isExpanded = expandedProviderId === p.id;
                const hints = VENDOR_MODEL_HINTS[p.vendor] || [];
                const testRes = testResults[p.id];

                return (
                  <div key={p.id} data-testid={`provider-row-${p.id}`}>
                    {/* Compact Single Row */}
                    <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/60 transition-colors">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            p.has_api_key ? 'bg-emerald-500' : 'bg-slate-300'
                          }`}
                          title={p.has_api_key ? '已配置' : '未配置'}
                        />
                        <span className="text-sm font-medium text-slate-900 truncate">{p.name}</span>
                        <code className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-mono text-slate-600 truncate max-w-[200px]">
                          {p.model_name}
                        </code>
                        {p.has_api_key ? (
                          <span className="text-[11px] text-emerald-700 font-medium shrink-0">
                            已配置
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400 shrink-0">未配置</span>
                        )}
                        {Boolean(p.is_default_text) && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-medium shrink-0">
                            默认文本
                          </span>
                        )}
                        {Boolean(p.is_default_vision) && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[10px] font-medium shrink-0">
                            默认视觉
                          </span>
                        )}
                      </div>

                      {/* Only 2 clean buttons */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={testingId !== null || (!p.has_api_key && !d.api_key.trim())}
                          onClick={() => void handleTest(p)}
                          title={!p.has_api_key && !d.api_key.trim() ? '请先配置 API Key' : '发送轻量连通性测试'}
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1 transition-colors"
                        >
                          {testingId === p.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-slate-400" />
                          )}
                          测试连通
                        </button>
                        <button
                          type="button"
                          data-testid={`provider-config-btn-${p.id}`}
                          onClick={() => setExpandedProviderId(isExpanded ? null : p.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1 transition-colors ${
                            isExpanded
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Settings2 className="w-3 h-3" />
                          {isExpanded ? '收起' : '配置'}
                        </button>
                      </div>
                    </div>

                    {/* Inline Test Result */}
                    {testRes && (
                      <div className="px-4 pb-3">
                        <div
                          className={`flex items-start gap-2 px-3 py-2 rounded-xl text-[11px] ${
                            testRes.ok
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-rose-50 text-rose-800 border border-rose-200'
                          }`}
                        >
                          {testRes.ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                          )}
                          <span className="break-all">{testRes.text}</span>
                        </div>
                      </div>
                    )}

                    {/* Collapsible Config Form */}
                    {isExpanded && (
                      <div
                        data-testid={`provider-form-${p.id}`}
                        className="px-4 py-4 bg-slate-50/75 border-t border-slate-100 space-y-3.5"
                      >
                        {/* Saved API Key Banner (clearly prevents "key disappeared" illusion) */}
                        {p.has_api_key && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-xs text-emerald-900">
                            <span className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>
                                已保存密钥{' '}
                                <code className="font-mono font-semibold">({p.api_key_masked})</code>
                                ，留空不修改
                              </span>
                            </span>
                            <button
                              type="button"
                              disabled={savingProviderId === p.id}
                              onClick={() => void handleClearProviderKey(p)}
                              className="text-[11px] font-medium text-rose-600 hover:text-rose-700 hover:underline inline-flex items-center gap-1"
                            >
                              <Eraser className="w-3 h-3" /> 清除密钥
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Base URL
                            </label>
                            <input
                              type="text"
                              value={d.base_url}
                              onChange={(e) =>
                                setDrafts((prev) => ({ ...prev, [p.id]: { ...d, base_url: e.target.value } }))
                              }
                              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500 font-mono"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              模型名称 (Model ID)
                            </label>
                            <input
                              type="text"
                              value={d.model_name}
                              onChange={(e) =>
                                setDrafts((prev) => ({ ...prev, [p.id]: { ...d, model_name: e.target.value } }))
                              }
                              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500 font-mono"
                            />
                            {hints.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                                {hints.map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() =>
                                      setDrafts((prev) => ({ ...prev, [p.id]: { ...d, model_name: m } }))
                                    }
                                    className={`px-2 py-0.5 text-[10px] rounded-md border transition-colors ${
                                      d.model_name === m
                                        ? 'bg-blue-50 border-blue-300 text-blue-700 font-medium'
                                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                    }`}
                                  >
                                    {m}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {p.has_api_key ? '更换 API Key（可选，留空保持原密钥）' : 'API Key'}
                          </label>
                          <div className="relative">
                            <input
                              type={showKey[p.id] ? 'text' : 'password'}
                              value={d.api_key}
                              onChange={(e) =>
                                setDrafts((prev) => ({ ...prev, [p.id]: { ...d, api_key: e.target.value } }))
                              }
                              placeholder={
                                p.has_api_key
                                  ? `已保存密钥 (${p.api_key_masked})，留空不修改`
                                  : '粘贴你的 API Key...'
                              }
                              className="w-full px-3 py-2 pr-9 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500 font-mono"
                            />
                            {d.api_key.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowKey((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                title={showKey[p.id] ? '隐藏输入' : '显示输入'}
                              >
                                {showKey[p.id] ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/70">
                          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={d.is_default_text}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [p.id]: { ...d, is_default_text: e.target.checked },
                                  }))
                                }
                                className="rounded border-slate-300 text-blue-600"
                              />
                              设为默认文本模型
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={d.is_default_vision}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [p.id]: { ...d, is_default_vision: e.target.checked },
                                  }))
                                }
                                className="rounded border-slate-300 text-blue-600"
                              />
                              设为默认视觉模型
                            </label>
                            {p.id.startsWith('custom-') && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteCustomProvider(p)}
                                className="text-[11px] text-rose-600 hover:text-rose-700 inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" /> 删除模型
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: {
                                    api_key: '',
                                    base_url: p.base_url,
                                    model_name: p.model_name,
                                    is_default_text: Boolean(p.is_default_text),
                                    is_default_vision: Boolean(p.is_default_vision),
                                  },
                                }));
                                setExpandedProviderId(null);
                              }}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={savingProviderId === p.id}
                              onClick={() => void handleSaveProvider(p, undefined, true)}
                              className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
                            >
                              {savingProviderId === p.id ? '保存中...' : '保存'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Footer: Collapsible "+ 添加自定义模型" */}
            <div className="border-t border-slate-100 bg-slate-50/40">
              {!addFormOpen ? (
                <button
                  type="button"
                  data-testid="add-custom-model-toggle"
                  onClick={() => setAddFormOpen(true)}
                  className="w-full px-4 py-2.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100/60 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加自定义模型
                </button>
              ) : (
                <form onSubmit={handleAddProvider} className="p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">添加自定义模型 / 中转接口</span>
                    <button
                      type="button"
                      onClick={() => setAddFormOpen(false)}
                      className="text-[11px] text-slate-400 hover:text-slate-600"
                    >
                      收起
                    </button>
                  </div>

                  {/* Quick Presets (MiniMax, DeepSeek, Qwen, OpenAI, Claude, Gemini) */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 mr-1">常用预设：</span>
                    {CUSTOM_PROVIDER_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setNewProvider((prev) => ({
                            ...prev,
                            name: preset.name,
                            vendor: preset.vendor,
                            base_url: preset.base_url,
                            model_name: preset.model_name,
                            supports_vision: preset.supports_vision,
                          }))
                        }
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 text-[11px] font-medium text-slate-700 transition-colors"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">配置名称 *</label>
                      <input
                        required
                        value={newProvider.name}
                        onChange={(e) => setNewProvider({ ...newProvider, name: e.target.value })}
                        placeholder="如：Claude / OpenRouter / 公司中转"
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">协议类型</label>
                      <select
                        value={newProvider.vendor}
                        onChange={(e) => setNewProvider({ ...newProvider, vendor: e.target.value })}
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                      >
                        <option value="custom">OpenAI 兼容协议</option>
                        <option value="minimax">MiniMax</option>
                        <option value="deepseek">DeepSeek</option>
                        <option value="qwen">通义千问 Qwen</option>
                        <option value="openai">OpenAI</option>
                        <option value="claude">Anthropic Claude 原生</option>
                        <option value="gemini">Google Gemini</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Base URL *</label>
                      <input
                        required
                        value={newProvider.base_url}
                        onChange={(e) => setNewProvider({ ...newProvider, base_url: e.target.value })}
                        placeholder="https://api.example.com/v1"
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">模型名 *</label>
                      <input
                        required
                        value={newProvider.model_name}
                        onChange={(e) => setNewProvider({ ...newProvider, model_name: e.target.value })}
                        placeholder="如：MiniMax-M4 / claude-sonnet-4"
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">API Key</label>
                      <input
                        type="password"
                        value={newProvider.api_key}
                        onChange={(e) => setNewProvider({ ...newProvider, api_key: e.target.value })}
                        placeholder="sk-..."
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newProvider.supports_vision}
                          onChange={(e) =>
                            setNewProvider({ ...newProvider, supports_vision: e.target.checked })
                          }
                          className="rounded border-slate-300"
                        />
                        支持图片/截图识别
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newProvider.is_default_text}
                          onChange={(e) =>
                            setNewProvider({ ...newProvider, is_default_text: e.target.checked })
                          }
                          className="rounded border-slate-300"
                        />
                        添加后设为默认文本模型
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAddFormOpen(false)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={addingProvider}
                        className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                      >
                        {addingProvider ? '添加中...' : '确认添加'}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* 3. Optional Embedding Collapsible Neutral Gray Bar (Default Collapsed, Zero Red/Anxiety) */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/90 overflow-hidden">
            <button
              type="button"
              data-testid="embedding-collapse-toggle"
              aria-expanded={embeddingExpanded}
              onClick={() => setEmbeddingExpanded((v) => !v)}
              className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-100/70 transition-colors"
            >
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                <Database className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="text-xs font-medium text-slate-700 shrink-0">
                  高级：语义向量 Embedding（完全可选）
                </span>
                <span className="text-[11px] text-slate-500">
                  {embeddingConfigured
                    ? `已配置 · ${appSettings.embedding_model}（已缓存 ${appSettings.embedding_vector_count} 条向量）`
                    : '未配置（当前自动使用内置本地全文检索，零额外成本、完全不影响匹配与搜人）'}
                </span>
              </div>
              {embeddingExpanded ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>

            {embeddingExpanded && (
              <div
                data-testid="embedding-collapse-body"
                className="px-4 py-4 bg-white border-t border-slate-200/70 space-y-3.5"
              >
                <p className="text-[11px] text-slate-500">
                  如未来需要增强近义词语义召回，可接入本机 Ollama（如 <code className="text-slate-700">bge-m3</code>）或 OpenAI 兼容 Embedding 接口；不配置时默认使用 SQLite FTS5 中文全文检索，稳定零成本。
                </p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Embedding Base URL
                    </label>
                    <input
                      type="text"
                      value={appSettings.embedding_base_url}
                      onChange={(e) =>
                        setAppSettings((prev) => ({ ...prev, embedding_base_url: e.target.value }))
                      }
                      placeholder="如：http://127.0.0.1:11434/v1"
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 font-mono"
                    />
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setAppSettings((prev) => ({
                            ...prev,
                            embedding_base_url: 'http://127.0.0.1:11434/v1',
                            embedding_model: 'bge-m3',
                          }))
                        }
                        className="px-2 py-0.5 text-[10px] rounded-md bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100"
                      >
                        本机 Ollama
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setAppSettings((prev) => ({
                            ...prev,
                            embedding_base_url: 'https://api.openai.com/v1',
                            embedding_model: 'text-embedding-3-small',
                          }))
                        }
                        className="px-2 py-0.5 text-[10px] rounded-md bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100"
                      >
                        OpenAI
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">模型名称</label>
                    <input
                      type="text"
                      value={appSettings.embedding_model}
                      onChange={(e) =>
                        setAppSettings((prev) => ({ ...prev, embedding_model: e.target.value }))
                      }
                      placeholder="bge-m3"
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 font-mono"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] font-medium text-slate-600">
                        API Key（本地可留空）
                      </label>
                      {appSettings.has_embedding_api_key && (
                        <button
                          type="button"
                          onClick={() => void handleClearAppSecret('embedding')}
                          className="text-[10px] font-medium text-rose-600 hover:underline inline-flex items-center gap-0.5"
                        >
                          <Eraser className="w-3 h-3" /> 清除
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showEmbeddingKey ? 'text' : 'password'}
                        value={embeddingApiKeyInput}
                        onChange={(e) => setEmbeddingApiKeyInput(e.target.value)}
                        placeholder={
                          appSettings.has_embedding_api_key
                            ? `已保存 (${appSettings.embedding_api_key_masked})，留空不修改`
                            : 'sk-...（可选）'
                        }
                        className="w-full px-3 py-1.5 pr-8 text-xs rounded-xl border border-slate-200 font-mono"
                      />
                      {embeddingApiKeyInput.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowEmbeddingKey((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        >
                          {showEmbeddingKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {embeddingTestRes && (
                  <div
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] ${
                      embeddingTestRes.ok
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-slate-100 text-slate-700 border border-slate-200'
                    }`}
                  >
                    {embeddingTestRes.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    <span>{embeddingTestRes.text}</span>
                  </div>
                )}

                {rebuildRes && (
                  <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      索引已更新：全文 {rebuildRes.ftsCandidates} 候选人 / {rebuildRes.ftsDemands} 职位
                      {rebuildRes.embeddingEnabled
                        ? ` · 向量 ${rebuildRes.embeddedCandidates} 候选人 / ${rebuildRes.embeddedDemands} 职位`
                        : ' · 纯本地全文检索模式'}
                    </span>
                    <span className="tabular-nums text-slate-400">{rebuildRes.durationMs}ms</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={testingEmbedding || !appSettings.embedding_base_url.trim()}
                      onClick={() => void handleTestEmbedding()}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1"
                    >
                      {testingEmbedding ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                      测试连通
                    </button>
                    <button
                      type="button"
                      disabled={rebuildingIndex}
                      onClick={() => void handleRebuildIndex()}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1"
                    >
                      {rebuildingIndex ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                      重建索引
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={savingApp}
                    onClick={() => void handleSaveAppSettings('Embedding 配置已保存')}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    保存
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: 提醒与规则 ==================== */}
      {activeTab === 'rules' && (
        <div
          data-testid="settings-panel-rules"
          className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-5"
        >
          {/* Daily Check-in Reminder */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">定时寻访提醒</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  未达每日寻访目标时，按设定时间点通过 macOS 桌面通知提醒
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleTestNotify()}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium transition-colors"
              >
                发送测试通知
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">定时提醒开关</label>
                <button
                  type="button"
                  onClick={() =>
                    setAppSettings((prev) => ({ ...prev, reminder_enabled: !prev.reminder_enabled }))
                  }
                  className={`w-full px-3 py-2 text-xs font-medium rounded-xl border text-left transition-colors ${
                    appSettings.reminder_enabled
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  {appSettings.reminder_enabled ? '已开启' : '已关闭'}
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">每日寻访目标（条）</label>
                <input
                  type="number"
                  min={5}
                  max={500}
                  value={appSettings.daily_outreach_target}
                  onChange={(e) =>
                    setAppSettings((prev) => ({
                      ...prev,
                      daily_outreach_target: Math.max(1, Number(e.target.value) || 50),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">提醒时间点</label>
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {appSettings.reminder_times.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-xs font-medium text-slate-700 tabular-nums"
                    >
                      {t}
                      <button
                        type="button"
                        onClick={() =>
                          setAppSettings((prev) => ({
                            ...prev,
                            reminder_times: prev.reminder_times.filter((x) => x !== t),
                          }))
                        }
                        className="text-slate-400 hover:text-rose-600"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="time"
                    value={newTimeInput}
                    onChange={(e) => setNewTimeInput(e.target.value)}
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newTimeInput && !appSettings.reminder_times.includes(newTimeInput)) {
                        setAppSettings((prev) => ({
                          ...prev,
                          reminder_times: [...prev.reminder_times, newTimeInput].sort(),
                        }));
                        setNewTimeInput('');
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white"
                  >
                    添加
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Workflow Alert Rules */}
          <div className="pt-5 border-t border-slate-100 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">跟进预警规则</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                超期自动在工作总览「今日待办」生成提醒
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  重点职位停滞预警天数（天）
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={appSettings.stale_demand_days}
                  onChange={(e) =>
                    setAppSettings((prev) => ({
                      ...prev,
                      stale_demand_days: Math.max(1, Number(e.target.value) || 5),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 tabular-nums"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  重点关注职位超过该天数无新推荐时自动预警
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  已推荐未反馈催促天数（天）
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={appSettings.client_nudge_days}
                  onChange={(e) =>
                    setAppSettings((prev) => ({
                      ...prev,
                      client_nudge_days: Math.max(1, Number(e.target.value) || 3),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 tabular-nums"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  推荐记录停留在「已推荐」超期后自动提示催客户反馈
                </p>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex justify-end">
            <button
              type="button"
              disabled={savingApp}
              onClick={() => void handleSaveAppSettings('提醒与规则设置已保存')}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {savingApp ? '保存中...' : '保存设置'}
            </button>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: 扩展与工具 ==================== */}
      {activeTab === 'tools' && (
        <div className="space-y-4" data-testid="settings-panel-tools">
          {/* 1. Chrome Companion Extension Pairing */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Puzzle className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Chrome 伴侣插件配对</h2>
                  <p className="text-[11px] text-slate-500">
                    在 BOSS / 猎聘 / 脉脉 / LinkedIn 实时查重、重复推荐预警与一键入库
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pairingExtension || !extTokenInfo?.token}
                  onClick={() => {
                    if (!extTokenInfo?.token) return;
                    setPairingExtension(true);
                    let settled = false;
                    const onAck = (event: MessageEvent) => {
                      if (event.origin !== window.location.origin) return;
                      const d = event.data as { type?: string; ok?: boolean; error?: string } | null;
                      if (!d || d.type !== 'TUIMAO_PAIR_EXTENSION_ACK') return;
                      settled = true;
                      window.removeEventListener('message', onAck);
                      setPairingExtension(false);
                      if (d.ok) {
                        toast('success', '已自动连接当前浏览器插件，无需复制 Token！');
                      } else {
                        toast('error', d.error || '插件连接失败，请确认已在 Chrome 加载最新 extension/dist');
                      }
                    };
                    window.addEventListener('message', onAck);
                    window.postMessage(
                      {
                        type: 'TUIMAO_PAIR_EXTENSION',
                        apiBase: extTokenInfo.apiBase || window.location.origin,
                        token: extTokenInfo.token,
                      },
                      window.location.origin
                    );
                    setTimeout(() => {
                      if (settled) return;
                      window.removeEventListener('message', onAck);
                      setPairingExtension(false);
                      toast('info', '未检测到插件响应：请确认已在 chrome://extensions 加载最新 extension/dist 并刷新本页');
                    }, 1800);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {pairingExtension ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Puzzle className="w-3.5 h-3.5" />}
                  一键连接插件
                </button>
                <button
                  type="button"
                  disabled={regeneratingToken}
                  onClick={() => void handleRegenerateToken()}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {regeneratingToken ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  刷新 Token
                </button>
              </div>
            </div>

            {extTokenInfo && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">本地服务地址</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      readOnly
                      value={extTokenInfo.apiBase}
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono text-slate-800 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopy(extTokenInfo.apiBase, 'apiBase', '本地服务地址')}
                      className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
                      title="复制地址"
                    >
                      {copiedField === 'apiBase' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="md:col-span-8">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    配对 Token（<code className="text-slate-600">X-Workbench-Token</code>）
                  </label>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <input
                        readOnly
                        type={showExtToken ? 'text' : 'password'}
                        value={extTokenInfo.token}
                        className="w-full px-3 py-2 pr-9 rounded-xl border border-slate-200 bg-slate-50 font-mono text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() => setShowExtToken((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        {showExtToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(extTokenInfo.token, 'extToken', '配对 Token')}
                      className="px-3 py-2 rounded-xl bg-slate-900 text-white font-medium hover:bg-slate-800 flex items-center gap-1 shrink-0"
                    >
                      {copiedField === 'extToken' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      复制 Token
                    </button>
                  </div>
                </div>
              </div>
            )}

            <p className="text-[11px] text-slate-400">
              安装最新 <code className="text-slate-600">extension/dist</code> 后，打开本工作台会自动握手配对；网页右下角会弹出悬浮胶囊（全局快捷键 <code className="text-slate-600">Alt+S</code> 一键入库，后台自动补全）。
            </p>
          </div>

          {/* 1.5. Zero-click Download Folder Auto-Ingest Watcher */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    下载简历自动入库（0 点击）
                    <span
                      className={`px-1.5 py-0.5 text-[10px] rounded-full font-medium ${
                        watcherStatus?.running
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      {watcherStatus?.running
                        ? `监听中 · 已入库 ${watcherStatus.ingestedCount} 份`
                        : '未开启'}
                    </span>
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    在猎聘 / BOSS / 领英下载 PDF 或 Word 简历后自动解析存档入库，并弹出 macOS 桌面通知
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={appSettings.watch_download_enabled}
                  onChange={(e) =>
                    setAppSettings((prev) => ({
                      ...prev,
                      watch_download_enabled: e.target.checked,
                    }))
                  }
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                启用监听
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs items-end">
              <div className="md:col-span-7">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  监听目录（留空默认 <code className="text-slate-600">~/Downloads</code>）
                </label>
                <input
                  type="text"
                  value={appSettings.watch_download_dir}
                  onChange={(e) =>
                    setAppSettings((prev) => ({ ...prev, watch_download_dir: e.target.value }))
                  }
                  placeholder="~/Downloads"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono text-slate-800"
                />
              </div>
              <div className="md:col-span-3 flex items-center h-[36px]">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={appSettings.watch_download_resume_only}
                    onChange={(e) =>
                      setAppSettings((prev) => ({
                        ...prev,
                        watch_download_resume_only: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  智能过滤非简历文件
                </label>
              </div>
              <div className="md:col-span-2 flex justify-end">
                <button
                  type="button"
                  disabled={savingApp}
                  onClick={() => void handleSaveAppSettings('下载自动入库设置已保存')}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                >
                  保存并生效
                </button>
              </div>
            </div>

            {watcherStatus?.error && (
              <p className="text-[11px] text-rose-600">监听异常：{watcherStatus.error}</p>
            )}
          </div>

          {/* 2. Word Recommendation Report Templates */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">推荐报告 Word 模板</h2>
                  <p className="text-[11px] text-slate-500">
                    内置 3 套标准版式，支持上传自定义 <code className="text-slate-600">.docx</code> 客户模板
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUploadTplOpen((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                {uploadTplOpen ? '收起上传' : '上传自定义模板'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {reportTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className={`p-3 rounded-xl border text-xs flex flex-col justify-between gap-2 ${
                    tpl.template_type === 'custom_docx'
                      ? 'bg-indigo-50/30 border-indigo-200/80'
                      : 'bg-slate-50/70 border-slate-200/80'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="font-semibold text-slate-900 leading-snug">{tpl.name}</span>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] rounded font-medium shrink-0 ${
                          tpl.template_type === 'custom_docx'
                            ? 'bg-indigo-100 text-indigo-700'
                            : tpl.template_type === 'builtin_blind'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-200/80 text-slate-700'
                        }`}
                      >
                        {tpl.template_type === 'custom_docx'
                          ? '自定义'
                          : tpl.template_type === 'builtin_blind'
                            ? '盲推'
                            : '内置'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                      {tpl.description || '—'}
                    </p>
                  </div>
                  {tpl.template_type === 'custom_docx' && (
                    <div className="flex items-center justify-end pt-1.5 border-t border-indigo-100">
                      <button
                        type="button"
                        onClick={() => void handleDeleteTemplate(tpl)}
                        className="text-[11px] text-rose-600 hover:underline inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> 删除
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {uploadTplOpen && (
              <form
                onSubmit={handleUploadTemplate}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                  <input
                    type="text"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="模板名称（如：南网专项定制表）"
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  />
                  <input
                    type="text"
                    value={tplDesc}
                    onChange={(e) => setTplDesc(e.target.value)}
                    placeholder="用途说明（选填）"
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  />
                  <input
                    type="file"
                    accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setTplFile(f);
                      if (f && !tplName) setTplName(f.name.replace(/\.docx$/i, ''));
                    }}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setPlaceholdersOpen((v) => !v)}
                    className="text-[11px] text-blue-600 hover:underline"
                  >
                    {placeholdersOpen ? '隐藏可用占位符' : '查看可复制占位符列表'}
                  </button>
                  <button
                    type="submit"
                    disabled={uploadingTpl || !tplFile}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1.5"
                  >
                    {uploadingTpl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    确认上传
                  </button>
                </div>

                {placeholdersOpen && reportPlaceholders.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200/70">
                    {reportPlaceholders.map((ph) => (
                      <button
                        key={ph.key}
                        type="button"
                        onClick={() => handleCopy(ph.key, `ph-${ph.key}`, `占位符 ${ph.key}`)}
                        title={`${ph.label} · 示例：${ph.example}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:border-blue-300 text-[11px] text-slate-700"
                      >
                        <code className="font-mono text-blue-700">{ph.key}</code>
                        <span className="text-slate-400">{ph.label.split('（')[0]}</span>
                        {copiedField === `ph-${ph.key}` && <Check className="w-3 h-3 text-emerald-600" />}
                      </button>
                    ))}
                  </div>
                )}
              </form>
            )}
          </div>

          {/* 3. Phone Recording Transcription (Whisper / ASR, Optional — Hidden via feature flag) */}
          {ENABLE_WHISPER_FEATURES && (
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                  <Mic className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">电话录音转写（Whisper / ASR，可选）</h2>
                    {asrStatus && asrStatus.activeBackend !== 'unavailable' ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-medium">
                        已就绪 · {asrStatus.activeBackendLabel}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-medium">
                        未配置
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    无 Whisper 时，直接在候选人详情粘贴文字纪要照常可用 AI 提炼 6 维访谈总结
                  </p>
                </div>
              </div>

              <button
                type="button"
                data-testid="asr-expand-toggle"
                onClick={() => setAsrExpanded((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1 shrink-0"
              >
                {asrExpanded ? '收起' : '展开配置'}
                {asrExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {asrExpanded && (
              <div className="px-5 py-4 bg-slate-50/60 border-t border-slate-100 space-y-4">
                {asrStatus && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {[
                        { label: 'mlx_whisper', info: asrStatus.detected.mlx_whisper },
                        { label: 'whisper-cpp', info: asrStatus.detected.whisper_cpp },
                        { label: 'whisper CLI', info: asrStatus.detected.whisper },
                        { label: 'ffmpeg', info: asrStatus.detected.ffmpeg },
                      ].map((tool) => (
                        <span
                          key={tool.label}
                          title={tool.info.path || '未检测到'}
                          className={`px-2 py-0.5 rounded-md border font-mono ${
                            tool.info.installed
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : 'bg-white border-slate-200 text-slate-400'
                          }`}
                        >
                          {tool.info.installed ? '✓' : '·'} {tool.label}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={refreshingAsr}
                      onClick={() => void handleRefreshAsr()}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                    >
                      {refreshingAsr ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                      重新探测
                    </button>
                  </div>
                )}

                {asrStatus && asrStatus.activeBackend === 'unavailable' && asrStatus.installGuides.length > 0 && (
                  <div className="rounded-xl bg-white border border-slate-200/80 p-3 space-y-2 text-[11px]">
                    <div className="font-medium text-slate-700 flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-slate-500" />
                      本机离线安装参考（可选）：
                    </div>
                    {asrStatus.installGuides.slice(0, 2).map((g, idx) => (
                      <div key={idx} className="flex flex-wrap items-center justify-between gap-2">
                        <code className="px-2 py-1 rounded bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto">
                          {g.command}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(g.command, `asr-cmd-${idx}`, '安装命令')}
                          className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] flex items-center gap-1 shrink-0"
                        >
                          {copiedField === `asr-cmd-${idx}` ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          复制
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">优先转写后端</label>
                    <select
                      value={appSettings.asr_provider}
                      onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_provider: e.target.value }))}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white"
                    >
                      <option value="auto">自动探测</option>
                      <option value="local_mlx">本机 MLX-Whisper</option>
                      <option value="local_whisper_cpp">本机 whisper-cpp</option>
                      <option value="local_whisper">本机 Whisper CLI</option>
                      <option value="cloud_asr">云端 Whisper 接口</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">本机模型名</label>
                    <input
                      type="text"
                      value={appSettings.asr_local_model}
                      onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_local_model: e.target.value }))}
                      placeholder="small / medium / large-v3"
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">自定义可执行路径</label>
                    <input
                      type="text"
                      value={appSettings.asr_local_bin}
                      onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_local_bin: e.target.value }))}
                      placeholder="留空自动探测"
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">云端 ASR Base URL</label>
                    <input
                      type="text"
                      value={appSettings.asr_base_url}
                      onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_base_url: e.target.value }))}
                      placeholder="https://api.openai.com/v1"
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">云端 ASR 模型</label>
                    <input
                      type="text"
                      value={appSettings.asr_model}
                      onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_model: e.target.value }))}
                      placeholder="whisper-1"
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] font-medium text-slate-600">云端 ASR Key</label>
                      {appSettings.has_asr_api_key && (
                        <button
                          type="button"
                          onClick={() => void handleClearAppSecret('asr')}
                          className="text-[10px] font-medium text-rose-600 hover:underline inline-flex items-center gap-0.5"
                        >
                          <Eraser className="w-3 h-3" /> 清除
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showAsrKey ? 'text' : 'password'}
                        value={asrApiKeyInput}
                        onChange={(e) => setAsrApiKeyInput(e.target.value)}
                        placeholder={
                          appSettings.has_asr_api_key
                            ? `已保存 (${appSettings.asr_api_key_masked})，留空不修改`
                            : 'sk-...'
                        }
                        className="w-full px-3 py-1.5 pr-8 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                      {asrApiKeyInput.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowAsrKey((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        >
                          {showAsrKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-2 border-t border-slate-200/70">
                  <button
                    type="button"
                    disabled={savingApp}
                    onClick={() => void handleSaveAppSettings('语音转写配置已保存')}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    保存语音转写配置
                  </button>
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {/* ==================== TAB 4: 数据与用量 ==================== */}
      {activeTab === 'data' && (
        <div className="space-y-4" data-testid="settings-panel-data">
          {/* 1. Local Data Backup */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">本地数据备份</h2>
                  <p className="text-[11px] text-slate-500">
                    SQLite 一致性热备，每日自动快照并滚动保留最近 {appSettings.backup_keep_days || 14} 份
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingApp}
                  onClick={() => void handleSaveAppSettings('备份目录设置已保存')}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 transition-colors"
                >
                  保存目录
                </button>
                <button
                  type="button"
                  disabled={backingUp}
                  onClick={() => void handleTriggerBackup()}
                  className="px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
                >
                  {backingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  {backingUp ? '正在备份...' : '立即备份'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div className="md:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  备份目录（留空使用默认 <code className="text-slate-500">data/backups/</code>）
                </label>
                <input
                  type="text"
                  value={appSettings.backup_dir}
                  onChange={(e) => setAppSettings((prev) => ({ ...prev, backup_dir: e.target.value }))}
                  placeholder={backupStatus?.default_backup_dir || 'data/backups'}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">保留份数（天）</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={appSettings.backup_keep_days}
                  onChange={(e) =>
                    setAppSettings((prev) => ({
                      ...prev,
                      backup_keep_days: Math.max(1, Number(e.target.value) || 14),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-200 tabular-nums"
                />
              </div>
            </div>

            {backupStatus && (
              <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 truncate">
                    目录：<code className="text-slate-700">{backupStatus.backup_dir}</code>
                  </span>
                  {backupStatus.latest_backup ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      最近：{backupStatus.latest_backup.file_name}（{formatFileSize(backupStatus.latest_backup.size_bytes)}）
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400">尚未生成快照</span>
                  )}
                </div>
                {backupStatus.backups.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {backupStatus.backups.slice(0, 6).map((b) => (
                      <span
                        key={b.file_name}
                        className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] text-slate-600 tabular-nums"
                      >
                        {b.file_name} · {formatFileSize(b.size_bytes)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. LLM Token & Latency Statistics */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <BarChart3 className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">LLM Token 与耗时统计</h2>
                  <p className="text-[11px] text-slate-500">
                    统计本地模型调用次数、成功率、Token 消耗与平均响应耗时
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-[11px] font-medium">
                  {([7, 30] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setUsageDays(d);
                        void loadUsage(d);
                      }}
                      className={`px-2.5 py-1 rounded-md transition-all tabular-nums ${
                        usageDays === d ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      近 {d} 天
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={loadingUsage}
                  onClick={() => void loadUsage(usageDays)}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 disabled:opacity-50"
                  title="刷新统计"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingUsage ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70">
                <div className="text-[11px] text-slate-500">总调用次数</div>
                <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                  {(llmUsage?.summary.totalCalls ?? 0).toLocaleString('zh-CN')}
                </div>
                <div className="text-[10px] text-slate-400 tabular-nums">
                  成功 {llmUsage?.summary.successCalls ?? 0} · 失败 {llmUsage?.summary.errorCalls ?? 0}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70">
                <div className="text-[11px] text-slate-500">调用成功率</div>
                <div className="text-lg font-bold text-emerald-600 tabular-nums mt-0.5">
                  {(llmUsage?.summary.successRate ?? 100).toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-400">含自动退避重试</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70">
                <div className="text-[11px] text-slate-500">累计 Token</div>
                <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                  {formatCompactTokens(llmUsage?.summary.totalTokens ?? 0)}
                </div>
                <div className="text-[10px] text-slate-400 tabular-nums">
                  入 {formatCompactTokens(llmUsage?.summary.totalPromptTokens ?? 0)} / 出{' '}
                  {formatCompactTokens(llmUsage?.summary.totalCompletionTokens ?? 0)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70">
                <div className="text-[11px] text-slate-500">平均耗时</div>
                <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                  {((llmUsage?.summary.avgDurationMs ?? 0) / 1000).toFixed(2)}s
                </div>
                <div className="text-[10px] text-slate-400 tabular-nums">
                  {(llmUsage?.summary.avgDurationMs ?? 0).toLocaleString('zh-CN')} ms / 次
                </div>
              </div>
            </div>

            {!llmUsage || llmUsage.summary.totalCalls === 0 ? (
              <div className="py-5 text-center rounded-xl bg-slate-50/70 border border-dashed border-slate-200 text-xs text-slate-400">
                近 {usageDays} 天暂无大模型调用记录
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800">按模型分布</div>
                  {(() => {
                    const maxVal = Math.max(
                      1,
                      ...llmUsage.byModel.map((m) => Math.max(m.total_tokens, m.calls))
                    );
                    return llmUsage.byModel.slice(0, 5).map((m, idx) => {
                      const metric = m.total_tokens > 0 ? m.total_tokens : m.calls;
                      const pct = Math.max(6, Math.round((metric / maxVal) * 100));
                      return (
                        <div key={`${m.provider_name}-${m.model}-${idx}`} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-medium text-slate-700 truncate">
                              {m.provider_name || '未知'} · <code className="text-slate-500">{m.model}</code>
                            </span>
                            <span className="text-slate-500 tabular-nums shrink-0">
                              {m.calls}次 · {formatCompactTokens(m.total_tokens)}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-200/80 overflow-hidden">
                            <div className="h-full rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800">按场景分布</div>
                  {(() => {
                    const maxCalls = Math.max(1, ...llmUsage.byScene.map((s) => s.calls));
                    return llmUsage.byScene.slice(0, 5).map((s) => {
                      const pct = Math.max(6, Math.round((s.calls / maxCalls) * 100));
                      return (
                        <div key={s.scene} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-medium text-slate-700 truncate">
                              {LLM_SCENE_LABELS[s.scene] || s.scene || '其他'}
                            </span>
                            <span className="text-slate-500 tabular-nums shrink-0">
                              {s.calls}次 · {formatCompactTokens(s.total_tokens)} · {s.avg_duration_ms}ms
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-200/80 overflow-hidden">
                            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </div>

          {/* 3. System Health Compact Status Row */}
          <div className="bg-white rounded-2xl border border-slate-200/80 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600 tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <span className={`w-2 h-2 rounded-full ${health?.ok ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                <Activity className="w-3.5 h-3.5 text-slate-400" />
                系统运行状态
              </span>
              {health ? (
                <>
                  <span className="text-slate-300">·</span>
                  <span>版本 v{health.version}</span>
                  <span className="text-slate-300">·</span>
                  <span className={health.dbOk ? 'text-emerald-700 font-medium' : 'text-rose-600'}>
                    SQLite {health.dbOk ? '正常' : '异常'}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className={health.fts5Ok ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                    FTS5 全文索引 {health.fts5Ok ? '就绪' : '降级'}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span>运行 {formatUptime(health.uptimeSec)}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-400">Node {health.nodeVersion}</span>
                </>
              ) : (
                <span className="text-slate-400">状态暂不可用</span>
              )}
            </div>
            <button
              type="button"
              disabled={refreshingHealth}
              onClick={() => void refreshHealth()}
              className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${refreshingHealth ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
