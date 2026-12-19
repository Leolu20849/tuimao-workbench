import React, { useEffect, useState } from 'react';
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
  Image as ImageIcon,
  Cpu,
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
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  AsrStatus,
  BackupStatus,
  ExtensionTokenInfo,
  HealthStatus,
  LlmUsageResponse,
  ModelProvider,
  RebuildSearchIndexResult,
  ReportPlaceholderDoc,
  ReportTemplate,
} from '../types';
import { Modal, SkeletonBlock, useToast } from '../components/ui';

const LLM_SCENE_LABELS: Record<string, string> = {
  resume_parse: '简历多模态解析',
  demand_parse: '职位需求 AI 提炼',
  demand_attachment: '职位附件提炼',
  match_candidate: '人找岗（一鱼多吃）',
  match_demand: '岗找人（库内捞人）',
  outreach: '破冰话术生成',
  report: '推荐报告生成',
  wechat_update: '微信跟进解析',
  interview_summary: '电话访谈 6 维纪要',
  nl_search: '自然语言搜人',
  provider_test: '模型连通性测试',
  general: '通用推理调用',
};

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

const VENDOR_MODEL_HINTS: Record<string, string[]> = {
  minimax: ['MiniMax-M4', 'MiniMax-M2.5', 'MiniMax-M2.5-highspeed', 'MiniMax-Text-01'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  qwen: ['qwen-vl-max', 'qwen-plus', 'qwen-max'],
  openai: ['gpt-4o-mini', 'gpt-4o'],
  claude: ['claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsPage() {
  const { toast, confirm } = useToast();
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [usageDays, setUsageDays] = useState<7 | 30 | 90>(30);
  const [llmUsage, setLlmUsage] = useState<LlmUsageResponse | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [savingApp, setSavingApp] = useState(false);
  const [savingProviderId, setSavingProviderId] = useState<string | null>(null);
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
  });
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
  const [drafts, setDrafts] = useState<Record<string, { api_key: string; base_url: string; model_name: string }>>({});
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newProvider, setNewProvider] = useState({
    name: '',
    vendor: 'custom',
    base_url: '',
    api_key: '',
    model_name: '',
    supports_vision: true,
  });
  const [newTimeInput, setNewTimeInput] = useState('');

  const loadUsage = async (days: 7 | 30 | 90 = usageDays) => {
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

  const load = async () => {
    try {
      const [res, tokenRes, asrRes, tplRes, healthRes, usageRes] = await Promise.all([
        api.getSettings(),
        api.getExtensionToken(),
        api.getAsrStatus(),
        api.getReportTemplates(),
        api.getHealth().catch(() => null),
        api.getLlmUsage(usageDays).catch(() => null),
      ]);
      setProviders(res.providers);
      setAppSettings(res.app);
      setBackupStatus(res.backup);
      setExtTokenInfo(tokenRes);
      setAsrStatus(asrRes);
      setReportTemplates(tplRes.templates || []);
      setReportPlaceholders(tplRes.placeholders || []);
      if (healthRes) setHealth(healthRes);
      if (usageRes) setLlmUsage(usageRes);
      const nextDrafts: Record<string, { api_key: string; base_url: string; model_name: string }> = {};
      for (const p of res.providers) {
        nextDrafts[p.id] = { api_key: '', base_url: p.base_url, model_name: p.model_name };
      }
      setDrafts(nextDrafts);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSaveProvider = async (
    p: ModelProvider,
    extra?: Partial<ModelProvider> & { clear_api_key?: boolean }
  ) => {
    const d = drafts[p.id];
    setSavingProviderId(p.id);
    try {
      await api.updateProvider(p.id, {
        base_url: d?.base_url ?? p.base_url,
        model_name: d?.model_name ?? p.model_name,
        api_key: extra?.clear_api_key ? undefined : d?.api_key.trim() || undefined,
        enabled: extra?.enabled !== undefined ? extra.enabled : d?.api_key ? 1 : p.enabled,
        ...extra,
      });
      toast('success', extra?.clear_api_key ? `已清除「${p.name}」的 API Key` : `已保存「${p.name}」配置`);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setSavingProviderId(null);
    }
  };

  const handleClearProviderKey = async (p: ModelProvider) => {
    const ok = await confirm({
      title: `清除「${p.name}」已配置的 API Key？`,
      description: '清除后该模型厂商将恢复为未配置状态，需重新填写密钥后方可继续调用。',
      confirmLabel: '确认清除密钥',
      danger: true,
    });
    if (!ok) return;
    await handleSaveProvider(p, { clear_api_key: true });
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
    const d = drafts[p.id];
    setTestingId(p.id);
    setTestResults((prev) => ({ ...prev, [p.id]: { ok: true, text: '正在连接模型接口...' } }));
    try {
      const res = await api.testProvider(p.id, {
        base_url: d?.base_url,
        model_name: d?.model_name,
        api_key: d?.api_key || undefined,
      });
      if (res.ok) {
        setTestResults((prev) => ({
          ...prev,
          [p.id]: { ok: true, text: `连通成功 · ${res.latencyMs}ms · 回复：${res.reply}` },
        }));
        toast('success', `${p.name} 测试通过 (${res.latencyMs}ms)`);
      }
    } catch (e: any) {
      setTestResults((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e.message },
      }));
      toast('error', `${p.name} 连通失败`);
    } finally {
      setTestingId(null);
    }
  };

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.addProvider(newProvider);
      setAddModalOpen(false);
      setNewProvider({ name: '', vendor: 'custom', base_url: '', api_key: '', model_name: '', supports_vision: true });
      toast('success', '已添加自定义模型厂商');
      await load();
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const handleSaveAppSettings = async () => {
    setSavingApp(true);
    try {
      const res = await api.updateAppSettings({
        daily_outreach_target: appSettings.daily_outreach_target,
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
      });
      if (res.backup) setBackupStatus(res.backup);
      if (res.asr) setAsrStatus(res.asr);
      setEmbeddingApiKeyInput('');
      setAsrApiKeyInput('');
      toast('success', '系统、提醒、检索、语音转写与备份设置已保存');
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
    setEmbeddingTestRes({ ok: true, text: '正在测试 Embedding 向量接口连通性...' });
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
        `索引重建完成：FTS5 候选人 ${res.ftsCandidates} / 需求 ${res.ftsDemands}（${res.durationMs}ms）`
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
      description: '重新生成后，旧的配对 Token 将立即失效，需要在浏览器伴侣插件设置页更新新 Token。',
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
      // Save backup_dir first if modified
      await api.updateAppSettings({
        backup_dir: appSettings.backup_dir,
        backup_keep_days: appSettings.backup_keep_days,
      });
      const res = await api.triggerBackup();
      if (res.status) setBackupStatus(res.status);
      toast('success', `SQLite 快照备份已完成：${res.backup.file_name} (${formatFileSize(res.backup.size_bytes)})`);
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
      <div className="p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <SkeletonBlock className="h-7 w-56" />
            <SkeletonBlock className="h-3.5 w-96" />
          </div>
          <SkeletonBlock className="h-9 w-36" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
              <SkeletonBlock className="h-5 w-40" />
              <SkeletonBlock className="h-9 w-full" />
              <div className="grid grid-cols-2 gap-2.5">
                <SkeletonBlock className="h-8 w-full" />
                <SkeletonBlock className="h-8 w-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">模型厂商与系统配置</h1>
          <p className="text-xs text-slate-500 mt-1">
            支持多厂商并行配置与分场景路由（文本推理 / 多模态看图），API Key 脱敏存储于本机 SQLite
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {health && (
            <div className="px-3 py-1.5 rounded-xl bg-white border border-slate-200/80 text-[11px] text-slate-600 flex items-center gap-2 tabular-nums">
              <span className={`w-2 h-2 rounded-full ${health.ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
              <Activity className="w-3.5 h-3.5 text-slate-400" />
              <span>v{health.version}</span>
              <span className="text-slate-300">·</span>
              <span>DB {health.dbOk ? '正常' : '异常'}</span>
              <span className="text-slate-300">·</span>
              <span>FTS5 {health.fts5Ok ? '就绪' : '降级'}</span>
              <span className="text-slate-300">·</span>
              <span>运行 {formatUptime(health.uptimeSec)}</span>
            </div>
          )}
          <button
            onClick={() => setAddModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            添加自定义厂商 / 中转
          </button>
        </div>
      </div>

      {/* Model Providers Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {providers.map((p) => {
          const d = drafts[p.id] || { api_key: '', base_url: p.base_url, model_name: p.model_name };
          const hints = VENDOR_MODEL_HINTS[p.vendor] || [];
          const testRes = testResults[p.id];
          const isMiniMax = p.vendor === 'minimax';

          return (
            <div
              key={p.id}
              className={`bg-white rounded-2xl border p-5 transition-all ${
                p.is_default_text || p.is_default_vision
                  ? 'border-blue-300/90 ring-1 ring-blue-100'
                  : 'border-slate-200/80'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{p.name}</h3>
                    {isMiniMax && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-50 text-blue-700 border border-blue-200">
                        推荐预设
                      </span>
                    )}
                    {p.has_api_key ? (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        已配置
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 text-slate-500">
                        未配置
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    {Boolean(p.is_default_text) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-md bg-slate-900 text-white">
                        <Cpu className="w-2.5 h-2.5" /> 默认文本/匹配模型
                      </span>
                    )}
                    {Boolean(p.is_default_vision) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-md bg-indigo-600 text-white">
                        <ImageIcon className="w-2.5 h-2.5" /> 默认多模态/看图模型
                      </span>
                    )}
                  </div>
                </div>

                {p.id.startsWith('custom-') && (
                  <button
                    onClick={async () => {
                      await api.deleteProvider(p.id);
                      toast('info', `已删除 ${p.name}`);
                      await load();
                    }}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[11px] font-medium text-slate-500">
                      API Key{' '}
                      {p.has_api_key && (
                        <span className="text-slate-400 font-mono">（{p.api_key_masked} · 留空保持原密钥）</span>
                      )}
                    </label>
                    {p.has_api_key && (
                      <button
                        type="button"
                        disabled={savingProviderId === p.id}
                        onClick={() => handleClearProviderKey(p)}
                        className="text-[10px] font-medium text-rose-600 hover:text-rose-700 hover:underline inline-flex items-center gap-0.5"
                      >
                        <Eraser className="w-3 h-3" /> 清除密钥
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showKey[p.id] ? 'text' : 'password'}
                      value={d.api_key}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [p.id]: { ...d, api_key: e.target.value } }))
                      }
                      placeholder={
                        p.has_api_key
                          ? `${p.api_key_masked || '已配置'}（留空不覆盖，输入新 Key 即替换）`
                          : '粘贴你的 API Key...'
                      }
                      className="w-full px-3 py-2 pr-9 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 bg-slate-50/50 focus:bg-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showKey[p.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Base URL</label>
                    <input
                      type="text"
                      value={d.base_url}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [p.id]: { ...d, base_url: e.target.value } }))
                      }
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">模型名称 (Model ID)</label>
                    <input
                      type="text"
                      value={d.model_name}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [p.id]: { ...d, model_name: e.target.value } }))
                      }
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 font-mono"
                    />
                  </div>
                </div>

                {hints.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-slate-400 mr-1">常用模型：</span>
                    {hints.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setDrafts((prev) => ({ ...prev, [p.id]: { ...d, model_name: m } }))}
                        className={`px-2 py-0.5 text-[10px] rounded-md border transition-colors ${
                          d.model_name === m
                            ? 'bg-blue-50 border-blue-300 text-blue-700 font-medium'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}

                {testRes && (
                  <div
                    className={`flex items-start gap-2 px-3 py-2 rounded-xl text-[11px] ${
                      testRes.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
                    }`}
                  >
                    {testRes.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <span className="break-all">{testRes.text}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSaveProvider(p, { is_default_text: 1, enabled: 1 })}
                      className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors ${
                        p.is_default_text
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      设为默认文本
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveProvider(p, { is_default_vision: 1, supports_vision: 1, enabled: 1 })}
                      className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors ${
                        p.is_default_vision
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      设为默认多模态
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={testingId === p.id}
                      onClick={() => handleTest(p)}
                      className="px-3 py-1.5 text-[11px] font-medium rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1 disabled:opacity-50"
                    >
                      {testingId === p.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                      测试连通
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveProvider(p)}
                      className="px-3 py-1.5 text-[11px] font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                    >
                      保存
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* LLM Calls & Token Usage Analytics Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">LLM 调用与 Token 用量统计</h2>
              <p className="text-[11px] text-slate-500">
                自动记录本地全部模型调用成功率、Token 消耗与响应耗时，按模型与业务场景精准洞察成本
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 text-[11px] font-medium">
              {([7, 30, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setUsageDays(d);
                    void loadUsage(d);
                  }}
                  className={`px-2.5 py-1 rounded-lg transition-all tabular-nums ${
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
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              title="刷新统计"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingUsage ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* 4 Summary KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
            <div className="text-[11px] text-slate-500">总调用次数</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
              {(llmUsage?.summary.totalCalls ?? 0).toLocaleString('zh-CN')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
              成功 {llmUsage?.summary.successCalls ?? 0} · 失败 {llmUsage?.summary.errorCalls ?? 0}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
            <div className="text-[11px] text-slate-500">调用成功率</div>
            <div
              className={`text-xl font-bold tabular-nums mt-1 ${
                (llmUsage?.summary.successRate ?? 100) >= 95
                  ? 'text-emerald-600'
                  : (llmUsage?.summary.successRate ?? 100) >= 80
                    ? 'text-amber-600'
                    : 'text-rose-600'
              }`}
            >
              {(llmUsage?.summary.successRate ?? 100).toFixed(1)}%
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">含指数退避自动重试保护</div>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
            <div className="text-[11px] text-slate-500">累计 Token 消耗</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
              {formatCompactTokens(llmUsage?.summary.totalTokens ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
              输入 {formatCompactTokens(llmUsage?.summary.totalPromptTokens ?? 0)} / 输出{' '}
              {formatCompactTokens(llmUsage?.summary.totalCompletionTokens ?? 0)}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/70">
            <div className="text-[11px] text-slate-500">平均响应耗时</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
              {((llmUsage?.summary.avgDurationMs ?? 0) / 1000).toFixed(2)}s
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
              {(llmUsage?.summary.avgDurationMs ?? 0).toLocaleString('zh-CN')} ms / 次
            </div>
          </div>
        </div>

        {/* Distribution Bar Charts: By Model & By Scene */}
        {!llmUsage || llmUsage.summary.totalCalls === 0 ? (
          <div className="py-7 text-center rounded-xl bg-slate-50/70 border border-dashed border-slate-200 text-xs text-slate-400">
            近 {usageDays} 天暂无大模型调用记录；配置上方任意模型 Key 并执行简历解析、匹配或连通测试后将自动统计
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* By Model */}
            <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-3">
              <div className="text-xs font-semibold text-slate-800">按模型分布（Token / 调用次数）</div>
              <div className="space-y-2.5">
                {(() => {
                  const maxVal = Math.max(
                    1,
                    ...llmUsage.byModel.map((m) => Math.max(m.total_tokens, m.calls))
                  );
                  return llmUsage.byModel.slice(0, 6).map((m, idx) => {
                    const metric = m.total_tokens > 0 ? m.total_tokens : m.calls;
                    const pct = Math.max(6, Math.round((metric / maxVal) * 100));
                    return (
                      <div key={`${m.provider_name}-${m.model}-${idx}`} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-slate-700 truncate">
                            {m.provider_name || '未知厂商'} · <code className="text-slate-500">{m.model}</code>
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {m.calls}次 · {formatCompactTokens(m.total_tokens)} tok · {m.avg_duration_ms}ms
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200/80 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-600 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>

            {/* By Scene */}
            <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-3">
              <div className="text-xs font-semibold text-slate-800">按业务场景分布</div>
              <div className="space-y-2.5">
                {(() => {
                  const maxCalls = Math.max(1, ...llmUsage.byScene.map((s) => s.calls));
                  return llmUsage.byScene.slice(0, 6).map((s) => {
                    const pct = Math.max(6, Math.round((s.calls / maxCalls) * 100));
                    return (
                      <div key={s.scene} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-slate-700 truncate">
                            {LLM_SCENE_LABELS[s.scene] || s.scene || '其他场景'}
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {s.calls}次 · {formatCompactTokens(s.total_tokens)} tok · {s.avg_duration_ms}ms
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200/80 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Daily Reminder & macOS Notification Settings */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">每日打卡目标与 macOS 桌面定时提醒</h2>
              <p className="text-[11px] text-slate-500">
                在设定时间点若今日触达未达标，自动通过 Mac 系统通知中心弹窗提醒缺口岗位
              </p>
            </div>
          </div>
          <button
            onClick={handleTestNotify}
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium transition-colors"
          >
            发送 macOS 测试通知
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">每日寻访消息目标（条）</label>
            <input
              type="number"
              min={5}
              max={500}
              value={appSettings.daily_outreach_target}
              onChange={(e) =>
                setAppSettings((prev) => ({ ...prev, daily_outreach_target: Number(e.target.value) || 50 }))
              }
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 tabular-nums"
            />
          </div>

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
              {appSettings.reminder_enabled ? '已开启（按下方时间点自动提醒）' : '已关闭'}
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">提醒时间点（24小时制）</label>
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              {appSettings.reminder_times.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-medium text-slate-700 tabular-nums"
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
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">重点需求停滞告警阈值（天）</label>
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
            <p className="text-[10px] text-slate-400 mt-1">重点关注岗位超期无新推荐时自动生成停滞告警待办</p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">已推荐催客户反馈阈值（天）</label>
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
            <p className="text-[10px] text-slate-400 mt-1">推荐记录停留在「已推荐」超期自动生成催反馈待办</p>
          </div>

          <div className="hidden md:block" />
        </div>

        <div className="mt-4 pt-4 border-t border-slate-100 flex justify-end">
          <button
            disabled={savingApp}
            onClick={handleSaveAppSettings}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {savingApp ? '保存中...' : '保存系统设置'}
          </button>
        </div>
      </div>

      {/* Semantic Embedding & Hybrid Search Engine Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Database className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">语义向量 Embedding 与混合检索引擎</h2>
              <p className="text-[11px] text-slate-500">
                支持本地 Mac Mini Ollama（如 <code className="text-slate-700">bge-m3</code>）或 OpenAI 兼容接口；未配置时自动降级为 SQLite FTS5 中文 2-gram 混合检索
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={testingEmbedding}
              onClick={handleTestEmbedding}
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
            >
              {testingEmbedding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              测试连通
            </button>
            <button
              type="button"
              disabled={rebuildingIndex}
              onClick={handleRebuildIndex}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5"
            >
              {rebuildingIndex ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {rebuildingIndex ? '正在重建...' : '重建全文与向量索引'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Embedding Base URL
            </label>
            <input
              type="text"
              value={appSettings.embedding_base_url}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, embedding_base_url: e.target.value }))}
              placeholder="如：http://127.0.0.1:11434/v1 或 https://api.openai.com/v1"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 font-mono"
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
                填入本机 Ollama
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
                OpenAI Embedding
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Embedding 模型名</label>
            <input
              type="text"
              value={appSettings.embedding_model}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, embedding_model: e.target.value }))}
              placeholder="bge-m3"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 font-mono"
            />
            <div className="flex flex-wrap gap-1 mt-1.5">
              {['bge-m3', 'text-embedding-3-small', 'nomic-embed-text'].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAppSettings((prev) => ({ ...prev, embedding_model: m }))}
                  className={`px-2 py-0.5 text-[10px] rounded-md border ${
                    appSettings.embedding_model === m
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-700 font-medium'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                API Key
                {appSettings.has_embedding_api_key ? (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    已配置
                  </span>
                ) : (
                  <span className="text-slate-400 font-normal">（本地 Ollama 可留空）</span>
                )}
              </label>
              {appSettings.has_embedding_api_key && (
                <button
                  type="button"
                  onClick={() => handleClearAppSecret('embedding')}
                  className="text-[10px] font-medium text-rose-600 hover:underline inline-flex items-center gap-0.5"
                >
                  <Eraser className="w-3 h-3" /> 清除密钥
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
                    ? `${appSettings.embedding_api_key_masked}（留空保持不变）`
                    : 'sk-...（本地 Ollama 可不填）'
                }
                className="w-full px-3 py-2 pr-9 text-xs rounded-xl border border-slate-200 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowEmbeddingKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showEmbeddingKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="text-[10px] text-slate-400 mt-1.5 tabular-nums">
              当前已缓存语义向量：{appSettings.embedding_vector_count} 条
            </div>
          </div>
        </div>

        {embeddingTestRes && (
          <div
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] ${
              embeddingTestRes.ok
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {embeddingTestRes.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ) : (
              <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            )}
            <span>{embeddingTestRes.text}</span>
          </div>
        )}

        {rebuildRes && (
          <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <span>
              最近重建完成：FTS5 全文索引 <strong>{rebuildRes.ftsCandidates}</strong> 候选人 /{' '}
              <strong>{rebuildRes.ftsDemands}</strong> 需求；语义向量{' '}
              <strong>{rebuildRes.embeddedCandidates}</strong> 候选人 /{' '}
              <strong>{rebuildRes.embeddedDemands}</strong> 需求
              {rebuildRes.embeddingError ? `（向量降级原因：${rebuildRes.embeddingError}）` : ''}
            </span>
            <span className="tabular-nums text-slate-500">耗时 {rebuildRes.durationMs}ms</span>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            onClick={handleSaveAppSettings}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
          >
            保存 Embedding 配置
          </button>
        </div>
      </div>

      {/* Report Templates Management Card (Phase 2C) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">推荐报告模板管理（Word .docx 交付引擎）</h2>
              <p className="text-[11px] text-slate-500">
                内置 3 套央国企/盲推/通用专业 Word 模板，支持上传带占位符的自定义客户 `.docx` 模板
              </p>
            </div>
          </div>
          <span className="text-[11px] text-slate-500 tabular-nums">
            共 {reportTemplates.length} 套模板
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {reportTemplates.map((tpl) => (
            <div
              key={tpl.id}
              className={`p-3.5 rounded-xl border text-xs flex flex-col justify-between gap-2 ${
                tpl.template_type === 'custom_docx'
                  ? 'bg-indigo-50/30 border-indigo-200/80'
                  : 'bg-slate-50/70 border-slate-200/80'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-slate-900 leading-snug">{tpl.name}</div>
                  <div className="flex items-center gap-1 shrink-0">
                    {tpl.is_default === 1 && (
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-blue-600 text-white font-medium">
                        默认
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 text-[10px] rounded font-medium ${
                        tpl.template_type === 'custom_docx'
                          ? 'bg-indigo-100 text-indigo-700'
                          : tpl.template_type === 'builtin_blind'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {tpl.template_type === 'custom_docx'
                        ? '自定义'
                        : tpl.template_type === 'builtin_blind'
                          ? '盲推内置'
                          : '标准内置'}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">{tpl.description || '—'}</p>
              </div>

              {tpl.template_type === 'custom_docx' && (
                <div className="flex items-center justify-between pt-2 border-t border-indigo-100">
                  <span className="text-[10px] text-slate-400 truncate max-w-[180px]">{tpl.file_path}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteTemplate(tpl)}
                    className="px-2 py-1 rounded-lg text-[11px] text-rose-600 hover:bg-rose-50 flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" /> 删除
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Upload custom .docx template form */}
        <form
          onSubmit={handleUploadTemplate}
          className="p-4 rounded-xl bg-slate-50/80 border border-slate-200/70 space-y-3"
        >
          <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
            <Upload className="w-3.5 h-3.5 text-blue-600" />
            上传自定义客户 `.docx` 模板
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs">
            <input
              type="text"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="模板名称（如：南网高层次专项定制表）"
              className="md:col-span-4 px-3 py-2 rounded-xl border border-slate-200 bg-white"
            />
            <input
              type="text"
              value={tplDesc}
              onChange={(e) => setTplDesc(e.target.value)}
              placeholder="模板用途说明（选填）"
              className="md:col-span-4 px-3 py-2 rounded-xl border border-slate-200 bg-white"
            />
            <input
              type="file"
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setTplFile(f);
                if (f && !tplName) setTplName(f.name.replace(/\.docx$/i, ''));
              }}
              className="md:col-span-4 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              在 Word 中写入下方任意占位符（如 <code className="text-slate-700">{'{candidate_name}'}</code>），导出时自动填充并支持一键盲推脱敏
            </span>
            <button
              type="submit"
              disabled={uploadingTpl || !tplFile}
              className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1.5"
            >
              {uploadingTpl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              上传 .docx 模板
            </button>
          </div>
        </form>

        {/* Clickable Copyable Placeholders */}
        {reportPlaceholders.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-600">
              自定义 Word 模板可用占位符（点击即可复制粘贴到你的 `.docx` 中）：
            </div>
            <div className="flex flex-wrap gap-1.5">
              {reportPlaceholders.map((ph) => (
                <button
                  key={ph.key}
                  type="button"
                  onClick={() => handleCopy(ph.key, `ph-${ph.key}`, `占位符 ${ph.key}`)}
                  title={`${ph.label} · 示例：${ph.example}`}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/60 text-[11px] text-slate-700 transition-colors"
                >
                  <code className="font-mono text-blue-700">{ph.key}</code>
                  <span className="text-slate-400">{ph.label.split('（')[0]}</span>
                  {copiedField === `ph-${ph.key}` && <Check className="w-3 h-3 text-emerald-600" />}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Whisper / ASR Audio Transcription Settings Card (Phase 2C) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center">
              <Mic className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">语音转写（Mac 本地 Whisper / 云端 ASR）配置</h2>
              <p className="text-[11px] text-slate-500">
                支持 Mac Mini 本机离线 <code className="text-slate-700">mlx-whisper</code> / <code className="text-slate-700">whisper-cpp</code> / OpenAI Whisper CLI，或云端 Whisper 兼容接口；自动提炼 6 维猎头电话访谈纪要
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={refreshingAsr}
            onClick={handleRefreshAsr}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            {refreshingAsr ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            重新探测本机 Whisper
          </button>
        </div>

        {/* Live Detection Strip */}
        {asrStatus && (
          <div className="space-y-3">
            <div
              className={`px-3.5 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                asrStatus.activeBackend === 'unavailable'
                  ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              }`}
            >
              <span className="font-medium flex items-center gap-1.5">
                {asrStatus.activeBackend === 'unavailable' ? (
                  <XCircle className="w-4 h-4 text-amber-600 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
                当前生效转写引擎：{asrStatus.activeBackendLabel}
              </span>
              <div className="flex flex-wrap gap-1.5 text-[10px]">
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
                        ? 'bg-emerald-100/80 border-emerald-300 text-emerald-800'
                        : 'bg-white/80 border-slate-200 text-slate-400'
                    }`}
                  >
                    {tool.info.installed ? '✓' : '✗'} {tool.label}
                  </span>
                ))}
              </div>
            </div>

            {asrStatus.activeBackend === 'unavailable' && (
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-[11px]">
                <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-slate-600" />
                  Mac Mini 一键开启本机离线 Whisper 指引（安装后点右上角「重新探测」即可生效）：
                </div>
                <div className="space-y-2">
                  {asrStatus.installGuides.map((g, idx) => (
                    <div key={idx} className="p-2.5 rounded-lg bg-white border border-slate-200/70 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800">
                          {g.title}
                          {g.recommended && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px]">
                              推荐
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(g.command, `asr-cmd-${idx}`, '安装命令')}
                          className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] flex items-center gap-1 shrink-0"
                        >
                          {copiedField === `asr-cmd-${idx}` ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          复制命令
                        </button>
                      </div>
                      <code className="block px-2.5 py-1.5 rounded bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto">
                        {g.command}
                      </code>
                      <div className="text-slate-500">{g.note}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1.5">优先转写后端</label>
            <select
              value={appSettings.asr_provider}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_provider: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
            >
              <option value="auto">自动探测（优先本机 Whisper，次选云端）</option>
              <option value="local_mlx">本机 MLX-Whisper (Apple Silicon)</option>
              <option value="local_whisper_cpp">本机 whisper-cpp</option>
              <option value="local_whisper">本机 OpenAI Whisper CLI</option>
              <option value="cloud_asr">云端 Whisper 兼容接口</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1.5">本机 Whisper 模型名 / ggml 路径</label>
            <input
              type="text"
              value={appSettings.asr_local_model}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_local_model: e.target.value }))}
              placeholder="small / medium / large-v3 或 ggml-.bin 路径"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1.5">自定义本机可执行路径（选填）</label>
            <input
              type="text"
              value={appSettings.asr_local_bin}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_local_bin: e.target.value }))}
              placeholder="留空自动从 /opt/homebrew/bin 探测"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1.5">云端 ASR Base URL（选填）</label>
            <input
              type="text"
              value={appSettings.asr_base_url}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_base_url: e.target.value }))}
              placeholder="如：https://api.openai.com/v1"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1.5">云端 ASR 模型名</label>
            <input
              type="text"
              value={appSettings.asr_model}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, asr_model: e.target.value }))}
              placeholder="whisper-1"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="font-medium text-slate-700 flex items-center gap-1.5">
                云端 ASR API Key
                {appSettings.has_asr_api_key && (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    已配置
                  </span>
                )}
              </label>
              {appSettings.has_asr_api_key && (
                <button
                  type="button"
                  onClick={() => handleClearAppSecret('asr')}
                  className="text-[10px] font-medium text-rose-600 hover:underline inline-flex items-center gap-0.5"
                >
                  <Eraser className="w-3 h-3" /> 清除密钥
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
                    ? `${appSettings.asr_api_key_masked}（留空保持不变）`
                    : 'sk-...'
                }
                className="w-full px-3 py-2 pr-9 rounded-xl border border-slate-200 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowAsrKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showAsrKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            onClick={handleSaveAppSettings}
            className="px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 transition-colors"
          >
            保存语音转写配置
          </button>
        </div>
      </div>

      {/* Chrome Companion Extension Pairing Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center">
              <Puzzle className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Chrome 伴侣插件配对</h2>
              <p className="text-[11px] text-slate-500">
                在 BOSS 直聘 / 猎聘 / 脉脉 / LinkedIn 浏览候选人时毫秒级查重、防撞单红绿灯、Top 3 岗位雷达与一键入库
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={regeneratingToken}
            onClick={handleRegenerateToken}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            {regeneratingToken ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
            重新生成 Token
          </button>
        </div>

        {extTokenInfo && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">本地服务地址 (API Base)</label>
              <div className="flex items-center gap-1.5">
                <input
                  readOnly
                  value={extTokenInfo.apiBase}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono text-slate-800"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(extTokenInfo.apiBase, 'apiBase', '本地服务地址')}
                  className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1 shrink-0"
                >
                  {copiedField === 'apiBase' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  复制
                </button>
              </div>
            </div>

            <div className="md:col-span-8">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                本地配对 Token（请求头 <code className="text-slate-700">X-Workbench-Token</code>）
              </label>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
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
                    title={showExtToken ? '隐藏 Token' : '显示 Token'}
                  >
                    {showExtToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(extTokenInfo.token, 'extToken', '配对 Token')}
                  className="px-3 py-2 rounded-xl bg-slate-900 text-white font-medium hover:bg-slate-800 flex items-center gap-1 shrink-0"
                >
                  {copiedField === 'extToken' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  一键复制 Token
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-xl bg-slate-50/80 border border-slate-200/70 p-3.5 text-[11px] text-slate-600 space-y-1">
          <div className="font-semibold text-slate-800">快速加载与配对步骤：</div>
          <ol className="list-decimal list-inside space-y-0.5 text-slate-500">
            <li>在 Chrome 地址栏打开 <code className="text-slate-700">chrome://extensions</code>，开启右上角「开发者模式」。</li>
            <li>点击「加载已解压的扩展程序」，选择项目根目录下的 <code className="text-slate-700">extension/</code> 文件夹。</li>
            <li>点击插件图标进入设置页，粘贴上方服务地址与配对 Token，点击「测试连通」显示已连接即可使用。</li>
          </ol>
        </div>
      </div>

      {/* SQLite Automatic Daily Backup Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">SQLite 每日自动快照备份（VACUUM INTO 热备）</h2>
              <p className="text-[11px] text-slate-500">
                服务启动及每日自动生成一致性快照，默认滚动保留最近 {appSettings.backup_keep_days || 14} 份，防止误删或磁盘异常
              </p>
            </div>
          </div>
          <button
            disabled={backingUp}
            onClick={handleTriggerBackup}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
          >
            {backingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            {backingUp ? '正在备份...' : '立即备份快照'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              备份目录（留空使用默认 <code className="text-[11px] text-slate-500">data/backups/</code>，也可填 iCloud Drive 路径）
            </label>
            <input
              type="text"
              value={appSettings.backup_dir}
              onChange={(e) => setAppSettings((prev) => ({ ...prev, backup_dir: e.target.value }))}
              placeholder={backupStatus?.default_backup_dir || 'data/backups'}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">滚动保留份数（天）</label>
            <input
              type="number"
              min={1}
              max={90}
              value={appSettings.backup_keep_days}
              onChange={(e) =>
                setAppSettings((prev) => ({ ...prev, backup_keep_days: Math.max(1, Number(e.target.value) || 14) }))
              }
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 tabular-nums"
            />
          </div>
        </div>

        {backupStatus && (
          <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-600">
                当前备份目录：<code className="text-[11px] text-slate-800">{backupStatus.backup_dir}</code>
              </span>
              {backupStatus.latest_backup ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  最近备份：{backupStatus.latest_backup.file_name}（{formatFileSize(backupStatus.latest_backup.size_bytes)} ·{' '}
                  {new Date(backupStatus.latest_backup.created_at).toLocaleString('zh-CN')}）
                </span>
              ) : (
                <span className="text-slate-400">尚未生成快照，点击右上角「立即备份快照」即可创建</span>
              )}
            </div>
            {backupStatus.backups.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {backupStatus.backups.slice(0, 7).map((b) => (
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

      {/* Add Custom Provider Modal */}
      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="添加自定义模型厂商 / 中转接口"
        subtitle="兼容所有标准 OpenAI Chat Completions 协议或 Anthropic Claude 接口"
      >
        <form onSubmit={handleAddProvider} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">配置名称 *</label>
              <input
                required
                value={newProvider.name}
                onChange={(e) => setNewProvider({ ...newProvider, name: e.target.value })}
                placeholder="如：OpenRouter / 公司中转"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">协议类型</label>
              <select
                value={newProvider.vendor}
                onChange={(e) => setNewProvider({ ...newProvider, vendor: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="custom">OpenAI 兼容协议</option>
                <option value="minimax">MiniMax</option>
                <option value="claude">Anthropic Claude 原生</option>
                <option value="gemini">Google Gemini</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Base URL *</label>
            <input
              required
              value={newProvider.base_url}
              onChange={(e) => setNewProvider({ ...newProvider, base_url: e.target.value })}
              placeholder="https://api.example.com/v1"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 font-mono"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Model ID *</label>
              <input
                required
                value={newProvider.model_name}
                onChange={(e) => setNewProvider({ ...newProvider, model_name: e.target.value })}
                placeholder="如：gpt-4o / MiniMax-M2.5"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">API Key</label>
              <input
                type="password"
                value={newProvider.api_key}
                onChange={(e) => setNewProvider({ ...newProvider, api_key: e.target.value })}
                placeholder="sk-..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 font-mono"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={newProvider.supports_vision}
              onChange={(e) => setNewProvider({ ...newProvider, supports_vision: e.target.checked })}
              className="rounded border-slate-300"
            />
            支持多模态图片识别（看微信截图 / 图片简历）
          </label>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              确认添加
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
