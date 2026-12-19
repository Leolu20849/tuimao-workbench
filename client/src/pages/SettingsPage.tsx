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
} from 'lucide-react';
import { api } from '../lib/api';
import type { BackupStatus, ModelProvider } from '../types';
import { Modal } from '../components/ui';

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

export function SettingsPage({
  toast,
}: {
  toast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [appSettings, setAppSettings] = useState({
    daily_outreach_target: 50,
    reminder_enabled: true,
    reminder_times: ['09:30', '14:30', '17:30'],
    stale_demand_days: 5,
    backup_dir: '',
    backup_keep_days: 14,
  });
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

  const load = async () => {
    try {
      const res = await api.getSettings();
      setProviders(res.providers);
      setAppSettings(res.app);
      setBackupStatus(res.backup);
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

  const handleSaveProvider = async (p: ModelProvider, extra?: Partial<ModelProvider>) => {
    const d = drafts[p.id];
    try {
      await api.updateProvider(p.id, {
        base_url: d?.base_url ?? p.base_url,
        model_name: d?.model_name ?? p.model_name,
        api_key: d?.api_key || undefined,
        enabled: extra?.enabled !== undefined ? extra.enabled : d?.api_key ? 1 : p.enabled,
        ...extra,
      });
      toast('success', `已保存「${p.name}」配置`);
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
    try {
      const res = await api.updateAppSettings(appSettings);
      if (res.backup) setBackupStatus(res.backup);
      toast('success', '提醒、打卡与备份设置已保存');
    } catch (e: any) {
      toast('error', e.message);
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

  if (loading) return <div className="p-8 text-xs text-slate-400">加载配置中...</div>;

  return (
    <div className="p-6 lg:p-8 max-w-[1200px] mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">模型厂商与系统配置</h1>
          <p className="text-xs text-slate-500 mt-1">
            支持多厂商并行配置与分场景路由（文本推理 / 多模态看图），API Key 仅保存在本机 SQLite 数据库中
          </p>
        </div>
        <button
          onClick={() => setAddModalOpen(true)}
          className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          添加自定义厂商 / 中转
        </button>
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
                      <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        已填 Key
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
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    API Key {p.has_api_key && <span className="text-slate-400">（当前：{p.api_key_masked}，留空保持不变）</span>}
                  </label>
                  <div className="relative">
                    <input
                      type={showKey[p.id] ? 'text' : 'password'}
                      value={d.api_key}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [p.id]: { ...d, api_key: e.target.value } }))
                      }
                      placeholder={p.has_api_key ? '输入新 Key 以覆盖，或留空' : '粘贴你的 API Key...'}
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
        </div>

        <div className="mt-4 pt-4 border-t border-slate-100 flex justify-end">
          <button
            onClick={handleSaveAppSettings}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors"
          >
            保存系统设置
          </button>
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
