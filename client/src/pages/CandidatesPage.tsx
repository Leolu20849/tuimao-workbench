import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Plus,
  Sparkles,
  MessageSquare,
  FileText,
  Send,
  Trash2,
  Loader2,
  Copy,
  Check,
  Image as ImageIcon,
  ShieldAlert,
  FileWarning,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  CANDIDATE_STATUSES,
  DEGREES,
  REC_STAGES,
  SCHOOL_TAG_OPTIONS,
  TALENT_TYPE_OPTIONS,
  type Candidate,
  type Demand,
} from '../types';
import { Modal, SchoolTag, SlideOver, StatusBadge } from '../components/ui';

export function CandidatesPage({
  onOpenMatchCandidate,
  toast,
}: {
  onOpenMatchCandidate: (candidateId: number) => void;
  toast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [demands, setDemands] = useState<Demand[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [degreeFilter, setDegreeFilter] = useState('all');
  const [schoolTagFilter, setSchoolTagFilter] = useState('all');
  const [query, setQuery] = useState('');

  // Modals & SlideOver
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [parsingResumes, setParsingResumes] = useState(false);
  const [pasteResumeText, setPasteResumeText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // WeChat quick update inside drawer
  const [wxText, setWxText] = useState('');
  const [wxImage, setWxImage] = useState('');
  const [wxChannel, setWxChannel] = useState('微信');
  const [wxLoading, setWxLoading] = useState(false);

  // Outreach & Report tools inside drawer
  const [toolDemandId, setToolDemandId] = useState<number | ''>('');
  const [toolHintError, setToolHintError] = useState('');
  const [generatedOutput, setGeneratedOutput] = useState<{
    title: string;
    content: string;
    warning?: string;
  } | null>(null);
  const [toolLoading, setToolLoading] = useState(false);
  const [toolPhase, setToolPhase] = useState<'connecting' | 'thinking' | 'streaming'>('connecting');
  const [toolElapsed, setToolElapsed] = useState(0);
  const streamAbortRef = useRef<AbortController | null>(null);
  const [copied, setCopied] = useState(false);

  const emptyForm: Partial<Candidate> = {
    name: '',
    status: '新入库',
    highest_degree: '博士',
    university: '',
    school_tags: [],
    work_years: null,
    overseas_years: null,
    gender: '',
    age: null,
    expected_salary_min: null,
    expected_salary_max: null,
    expected_salary_text: '',
    talent_types: [],
    current_company: '',
    current_title: '',
    location: '',
    phone: '',
    wechat: '',
    summary: '',
  };
  const [form, setForm] = useState<Partial<Candidate>>(emptyForm);

  const load = async () => {
    setLoading(true);
    try {
      const list = await api.getCandidates({
        status: statusFilter,
        degree: degreeFilter,
        school_tag: schoolTagFilter,
        q: query,
      });
      setCandidates(list);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [statusFilter, degreeFilter, schoolTagFilter]);

  useEffect(() => {
    api.getDemands().then((d) => setDemands(d.filter((x) => x.priority !== '已停止'))).catch(() => {});
  }, []);

  const openDetail = async (id: number) => {
    try {
      const detail = await api.getCandidateDetail(id);
      setSelected(detail);
      setGeneratedOutput(null);
      setWxText('');
      setWxImage('');
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const handleResumeFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setParsingResumes(true);
    try {
      const res = await api.parseResumes({ files: Array.from(files) });
      toast(
        'success',
        `成功入库 ${res.created.length} 份简历${res.usedAI ? '（已完成 AI 提取与院校打标）' : '（本地建档）'}${
          res.errors.length > 0 ? `，${res.errors.length} 份失败` : ''
        }`
      );
      setUploadModalOpen(false);
      await load();
      if (res.created.length === 1) {
        await openDetail(res.created[0].id);
      }
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setParsingResumes(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleResumeTextParse = async () => {
    if (!pasteResumeText.trim()) return;
    setParsingResumes(true);
    try {
      const res = await api.parseResumes({ text: pasteResumeText });
      toast('success', `已解析入库「${res.created[0]?.name}」`);
      setPasteResumeText('');
      setUploadModalOpen(false);
      await load();
      if (res.created[0]) await openDetail(res.created[0].id);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setParsingResumes(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createCandidate(form);
      setCreateModalOpen(false);
      setForm(emptyForm);
      toast('success', `候选人「${created.name}」已建档`);
      await load();
    } catch (err: any) {
      toast('error', err.message);
    }
  };

  const handleWxPaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = () => setWxImage(String(reader.result || ''));
        reader.readAsDataURL(file);
        toast('info', '已捕获微信截图，点击「AI 识别并更新进度」即可');
        return;
      }
    }
  };

  const handleWechatAIUpdate = async () => {
    if (!selected || (!wxText.trim() && !wxImage)) return;
    setWxLoading(true);
    try {
      const res = await api.parseWechatUpdate(selected.id, {
        text: wxText.trim() || undefined,
        imageDataUrl: wxImage || undefined,
        channel: wxChannel,
        autoApply: true,
      });
      toast('success', `AI 已更新跟进进度：${res.parsed.suggested_status}`);
      setWxText('');
      setWxImage('');
      await openDetail(selected.id);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setWxLoading(false);
    }
  };

  const handleManualActivity = async () => {
    if (!selected || !wxText.trim()) return;
    try {
      await api.addActivity(selected.id, { channel: wxChannel, content: wxText.trim() });
      setWxText('');
      toast('success', '跟进记录已保存');
      await openDetail(selected.id);
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const runStreamTool = async (
    url: string,
    body: Record<string, any>,
    title: string
  ) => {
    streamAbortRef.current?.abort();
    const ac = new AbortController();
    streamAbortRef.current = ac;

    setToolHintError('');
    setToolLoading(true);
    setToolPhase('connecting');
    setToolElapsed(0);
    setGeneratedOutput({ title, content: '' });

    const startTs = Date.now();
    const timer = window.setInterval(() => {
      setToolElapsed(Math.round((Date.now() - startTs) / 100) / 10);
    }, 200);

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ac.signal,
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `请求失败 (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const raw = trimmed.slice(5).trim();
          if (!raw) continue;
          const ev = JSON.parse(raw);

          if (ev.type === 'meta') {
            let warning: string | undefined;
            if (ev.confidentialMasked) {
              warning = '已触发保密红线保护：自动隐藏了客户真实公司名称';
            } else if (ev.noAiCommentWarning) {
              warning = '注意：该客户要求「评述部分不可 AI 生成」，报告中评述栏已自动留白，请填入候选人原始自评！';
            }
            setGeneratedOutput((prev) => (prev ? { ...prev, warning } : prev));
          } else if (ev.type === 'thinking') {
            setToolPhase('thinking');
          } else if (ev.type === 'chunk' && ev.chunk) {
            setToolPhase('streaming');
            setGeneratedOutput((prev) =>
              prev ? { ...prev, content: prev.content + ev.chunk } : { title, content: ev.chunk }
            );
          } else if (ev.type === 'error') {
            throw new Error(ev.error || '生成失败');
          }
        }
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        toast('info', '已停止生成');
      } else {
        toast('error', e.message || '生成失败');
        setGeneratedOutput((prev) =>
          prev && prev.content ? prev : null
        );
      }
    } finally {
      window.clearInterval(timer);
      setToolLoading(false);
      streamAbortRef.current = null;
    }
  };

  const handleGenerateOutreach = () => {
    if (!selected) return;
    void runStreamTool(
      `/api/candidates/${selected.id}/outreach/stream`,
      { demandId: toolDemandId ? Number(toolDemandId) : undefined },
      'AI 定制破冰话术'
    );
  };

  const handleGenerateReport = () => {
    if (!selected) return;
    if (!toolDemandId) {
      setToolHintError('请先在上方下拉框选择一个目标客户需求，再生成推荐报告');
      toast('info', '请先选择目标客户需求');
      return;
    }
    void runStreamTool(
      `/api/candidates/${selected.id}/report/stream`,
      { demandId: Number(toolDemandId) },
      '候选人推荐报告 (Markdown)'
    );
  };

  return (
    <div className="p-6 lg:p-8 max-w-[1440px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">人才库与跟进中枢</h1>
          <p className="text-xs text-slate-500 mt-1">
            完整追踪 8 大核心字段（状态、学历、院校与 QS/985/211 属性、年限、性别、年龄、期望薪酬），支持批量多模态简历入库与微信贴图更新
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setUploadModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1.5 transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            批量上传 / 解析简历
          </button>
          <button
            onClick={() => {
              setForm(emptyForm);
              setCreateModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            手动建档
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            <option value="all">全部跟进状态</option>
            {CANDIDATE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={degreeFilter}
            onChange={(e) => setDegreeFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            <option value="all">全部最高学历</option>
            {DEGREES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1">
            {(['all', 'QS50', 'QS100', '985', '211', '海外高校'] as const).map((tag) => (
              <button
                key={tag}
                onClick={() => setSchoolTagFilter(tag)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  schoolTagFilter === tag
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tag === 'all' ? '不限院校' : tag}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
          className="relative min-w-[230px]"
        >
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜姓名、院校、技术方向、公司..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
          />
        </form>
      </div>

      {/* Table with all 8 core fields */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400">加载人才库中...</div>
        ) : candidates.length === 0 ? (
          <div className="p-14 text-center">
            <Upload className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
            <p className="text-sm font-medium text-slate-700">人才库暂无匹配人选</p>
            <p className="text-xs text-slate-400 mt-1">支持批量拖入 PDF / Word / 图片简历，AI 自动提取 8 大核心字段并打标 QS/985/211</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">候选人 / 现职</th>
                  <th className="py-3 px-3">跟进状态</th>
                  <th className="py-3 px-3">最高学历</th>
                  <th className="py-3 px-3">毕业院校 & 院校属性</th>
                  <th className="py-3 px-3">工作年限</th>
                  <th className="py-3 px-3">性别 / 年龄</th>
                  <th className="py-3 px-3">期望薪酬区间</th>
                  <th className="py-3 px-4 text-right">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {candidates.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => openDetail(c.id)}
                    className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        {c.name}
                        {(c.rec_count || 0) > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] rounded bg-violet-50 text-violet-700 font-medium tabular-nums">
                            推{c.rec_count}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[200px]">
                        {[c.current_company, c.current_title].filter(Boolean).join(' · ') || c.summary.slice(0, 28) || '—'}
                      </div>
                    </td>

                    <td className="py-3 px-3" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={c.status}
                        onChange={async (e) => {
                          await api.updateCandidate(c.id, { status: e.target.value });
                          toast('success', `${c.name} 状态已更新为「${e.target.value}」`);
                          await load();
                        }}
                        className="px-2 py-1 text-[11px] font-medium rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
                      >
                        {CANDIDATE_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-3 px-3 font-medium text-slate-700">{c.highest_degree || '—'}</td>

                    <td className="py-3 px-3">
                      <div className="text-slate-800 font-medium truncate max-w-[210px]">{c.university || '—'}</div>
                      {c.school_tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {c.school_tags.slice(0, 4).map((t) => (
                            <SchoolTag key={t} tag={t} />
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 tabular-nums text-slate-700">
                      {c.work_years != null ? `${c.work_years} 年` : '—'}
                      {c.overseas_years ? (
                        <span className="block text-[10px] text-blue-600">海外 {c.overseas_years}年</span>
                      ) : null}
                    </td>

                    <td className="py-3 px-3 tabular-nums text-slate-700">
                      {[c.gender, c.age ? `${c.age}岁` : ''].filter(Boolean).join(' / ') || '—'}
                    </td>

                    <td className="py-3 px-3 tabular-nums font-medium text-slate-800">
                      {c.expected_salary_text ||
                        (c.expected_salary_min || c.expected_salary_max
                          ? `${c.expected_salary_min ?? '?'}~${c.expected_salary_max ?? '?'}W`
                          : '—')}
                    </td>

                    <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => onOpenMatchCandidate(c.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
                      >
                        <Sparkles className="w-3 h-3" />
                        一鱼多吃
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Batch Upload Resume Modal */}
      <Modal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        title="批量上传与 AI 多模态解析简历"
        subtitle="支持 PDF、Word (.docx)、图片简历（最多一次 20 份），自动提取 8 大核心字段与 QS/985/211 属性"
      >
        <div className="space-y-5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"
            onChange={(e) => handleResumeFiles(e.target.files)}
            className="hidden"
          />
          <div
            onClick={() => !parsingResumes && fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!parsingResumes) void handleResumeFiles(e.dataTransfer.files);
            }}
            className="border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50/70 hover:bg-blue-50/30 rounded-2xl p-8 text-center cursor-pointer transition-all"
          >
            {parsingResumes ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
                <p className="text-xs font-medium text-slate-700">正在提取简历内容并识别院校属性，请稍候...</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <Upload className="w-7 h-7 text-slate-400" />
                <p className="text-xs font-semibold text-slate-800">点击选择或拖拽简历文件到此处（支持批量）</p>
                <p className="text-[11px] text-slate-400">支持 .pdf / .docx / .png / .jpg / .txt</p>
              </div>
            )}
          </div>

          <div className="relative flex items-center justify-center">
            <div className="border-t border-slate-200 w-full" />
            <span className="bg-white px-3 text-[11px] text-slate-400 shrink-0">或者直接粘贴简历文本</span>
            <div className="border-t border-slate-200 w-full" />
          </div>

          <div className="space-y-2.5">
            <textarea
              rows={5}
              value={pasteResumeText}
              onChange={(e) => setPasteResumeText(e.target.value)}
              placeholder="从 BOSS / 猎聘 / 领英复制的候选人简介或完整简历文本粘贴到此处..."
              className="w-full p-3 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
            />
            <div className="flex justify-end">
              <button
                disabled={parsingResumes || !pasteResumeText.trim()}
                onClick={handleResumeTextParse}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
              >
                解析文本入库
              </button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Manual Create Candidate Modal */}
      <Modal open={createModalOpen} onClose={() => setCreateModalOpen(false)} title="手动建档候选人">
        <form onSubmit={handleCreateSubmit} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">姓名 *</label>
              <input
                required
                value={form.name || ''}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">跟进状态</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                {CANDIDATE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">最高学历</label>
              <select
                value={form.highest_degree}
                onChange={(e) => setForm({ ...form, highest_degree: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                {DEGREES.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">毕业院校（自动推断 QS/985/211）</label>
              <input
                value={form.university || ''}
                onChange={(e) => setForm({ ...form, university: e.target.value })}
                placeholder="如 清华大学 / ETH Zurich"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">期望薪酬区间（如 50-70万）</label>
              <input
                value={form.expected_salary_text || ''}
                onChange={(e) => setForm({ ...form, expected_salary_text: e.target.value })}
                placeholder="如 50-70W/年"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">性别</label>
              <select
                value={form.gender || ''}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="">未知</option>
                <option value="男">男</option>
                <option value="女">女</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">年龄</label>
              <input
                type="number"
                value={form.age ?? ''}
                onChange={(e) => setForm({ ...form, age: e.target.value ? Number(e.target.value) : null })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">工作年限</label>
              <input
                type="number"
                step="0.5"
                value={form.work_years ?? ''}
                onChange={(e) => setForm({ ...form, work_years: e.target.value ? Number(e.target.value) : null })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">海外年限</label>
              <input
                type="number"
                step="0.5"
                value={form.overseas_years ?? ''}
                onChange={(e) => setForm({ ...form, overseas_years: e.target.value ? Number(e.target.value) : null })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1.5">院校属性标签（可补充勾选）</label>
            <div className="flex flex-wrap gap-1.5">
              {SCHOOL_TAG_OPTIONS.map((tag) => {
                const active = (form.school_tags || []).includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        school_tags: active
                          ? (form.school_tags || []).filter((t) => t !== tag)
                          : [...(form.school_tags || []), tag],
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                      active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1.5">适配专项类型</label>
            <div className="flex flex-wrap gap-1.5">
              {TALENT_TYPE_OPTIONS.map((tp) => {
                const active = (form.talent_types || []).includes(tp);
                return (
                  <button
                    key={tp}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        talent_types: active
                          ? (form.talent_types || []).filter((t) => t !== tp)
                          : [...(form.talent_types || []), tp],
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                      active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {tp}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">当前单位 / 院校</label>
              <input
                value={form.current_company || ''}
                onChange={(e) => setForm({ ...form, current_company: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">当前职位</label>
              <input
                value={form.current_title || ''}
                onChange={(e) => setForm({ ...form, current_title: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">核心亮点与研究方向</label>
            <textarea
              rows={3}
              value={form.summary || ''}
              onChange={(e) => setForm({ ...form, summary: e.target.value })}
              className="w-full p-3 text-xs rounded-xl border border-slate-200"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCreateModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              保存建档
            </button>
          </div>
        </form>
      </Modal>

      {/* Candidate Detail SlideOver */}
      <SlideOver
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        width="max-w-3xl"
        title={selected ? `${selected.name} · ${selected.highest_degree || '学历待补'}` : ''}
        subtitle={
          selected
            ? `${selected.university || '院校待补'} · ${selected.current_company || ''} ${selected.current_title || ''}`
            : ''
        }
        headerRight={
          selected && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  const id = selected.id;
                  setSelected(null);
                  onOpenMatchCandidate(id);
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1"
              >
                <Sparkles className="w-3.5 h-3.5" />
                一鱼多吃匹配
              </button>
              <button
                onClick={async () => {
                  if (!confirm(`确定删除候选人「${selected.name}」吗？`)) return;
                  await api.deleteCandidate(selected.id);
                  setSelected(null);
                  toast('info', '候选人已删除');
                  await load();
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )
        }
      >
        {selected && (
          <div className="space-y-6">
            {/* 8 Core Fields Snapshot Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-slate-50/80 p-4 rounded-2xl border border-slate-100 text-xs">
              <div>
                <span className="text-[10px] text-slate-400 block">跟进状态</span>
                <div className="mt-1">
                  <StatusBadge status={selected.status} />
                </div>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">最高学历</span>
                <span className="font-semibold text-slate-900 mt-1 block">{selected.highest_degree || '—'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">性别 / 年龄</span>
                <span className="font-semibold text-slate-900 mt-1 block tabular-nums">
                  {[selected.gender, selected.age ? `${selected.age}岁` : ''].filter(Boolean).join(' / ') || '—'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">工作 / 海外年限</span>
                <span className="font-semibold text-slate-900 mt-1 block tabular-nums">
                  {selected.work_years != null ? `${selected.work_years}年` : '—'}
                  {selected.overseas_years ? ` (海外${selected.overseas_years}年)` : ''}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-[10px] text-slate-400 block">毕业院校 & 属性</span>
                <div className="font-semibold text-slate-900 mt-1">{selected.university || '—'}</div>
                <div className="flex flex-wrap gap-1 mt-1">
                  {selected.school_tags.map((t) => (
                    <SchoolTag key={t} tag={t} />
                  ))}
                </div>
              </div>
              <div className="col-span-2">
                <span className="text-[10px] text-slate-400 block">期望薪酬区间</span>
                <span className="font-semibold text-slate-900 mt-1 block tabular-nums">
                  {selected.expected_salary_text || '待确认'}
                </span>
                {selected.resume_stored_path && (
                  <a
                    href={`/uploads/${selected.resume_stored_path}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-blue-600 hover:underline inline-block mt-1"
                  >
                    查看原始简历：{selected.resume_file_name}
                  </a>
                )}
              </div>
            </div>

            {selected.summary && (
              <div className="text-xs text-slate-700 leading-relaxed bg-white p-3.5 rounded-xl border border-slate-200/80">
                <span className="text-[11px] font-semibold text-slate-900 block mb-1">画像亮点</span>
                {selected.summary}
              </div>
            )}

            {/* WeChat Screenshot / Text Quick Progress Updater */}
            <div
              onPaste={handleWxPaste}
              className="p-4 rounded-2xl border border-blue-200/80 bg-blue-50/30 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <MessageSquare className="w-4 h-4 text-blue-600" />
                  微信沟通快录（支持直接 Cmd+V 贴微信截图，AI 自动更新状态与期望薪酬）
                </div>
                <select
                  value={wxChannel}
                  onChange={(e) => setWxChannel(e.target.value)}
                  className="px-2 py-1 text-[11px] rounded-lg border border-slate-200 bg-white"
                >
                  <option value="微信">微信</option>
                  <option value="电话">电话</option>
                  <option value="邮件">邮件</option>
                </select>
              </div>

              <textarea
                rows={3}
                value={wxText}
                onChange={(e) => setWxText(e.target.value)}
                placeholder="输入沟通纪要，或直接在此按 Cmd+V 粘贴微信聊天截图..."
                className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
              />

              {wxImage && (
                <div className="relative rounded-xl border border-slate-200 bg-white p-2">
                  <img src={wxImage} alt="微信截图" className="max-h-40 mx-auto rounded object-contain" />
                  <button
                    onClick={() => setWxImage('')}
                    className="absolute top-2 right-2 px-2 py-0.5 rounded bg-slate-900/80 text-white text-[10px]"
                  >
                    移除
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <ImageIcon className="w-3.5 h-3.5" /> 截图后 Cmd+V 即可识别
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={!wxText.trim()}
                    onClick={handleManualActivity}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    仅记录文字
                  </button>
                  <button
                    disabled={wxLoading || (!wxText.trim() && !wxImage)}
                    onClick={handleWechatAIUpdate}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1.5"
                  >
                    {wxLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    AI 识别并更新进度
                  </button>
                </div>
              </div>
            </div>

            {/* AI Assistant Tools: Outreach + Recommendation Report */}
            <div className="p-4 rounded-2xl border border-slate-200/80 bg-white space-y-3">
              <div className="text-xs font-semibold text-slate-900">AI 交付提效工具</div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={toolDemandId}
                  onChange={(e) => {
                    setToolDemandId(e.target.value ? Number(e.target.value) : '');
                    setToolHintError('');
                  }}
                  className={`flex-1 min-w-[200px] px-3 py-2 text-xs rounded-xl border bg-slate-50/50 ${
                    toolHintError ? 'border-rose-400 ring-1 ring-rose-200' : 'border-slate-200'
                  }`}
                >
                  <option value="">选择目标客户需求（生成破冰话术或推荐报告）...</option>
                  {demands.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.group_name ? `${d.group_name}-` : ''}
                      {d.company_name} {d.is_confidential ? '[保密脱敏]' : ''} {d.no_ai_comment ? '[评述禁AI]' : ''}
                    </option>
                  ))}
                </select>
                <button
                  disabled={toolLoading}
                  onClick={handleGenerateOutreach}
                  className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  生成破冰话术
                </button>
                <button
                  disabled={toolLoading}
                  onClick={handleGenerateReport}
                  className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" />
                  生成推荐报告
                </button>
              </div>

              {toolHintError && (
                <div className="text-[11px] text-rose-600 font-medium">{toolHintError}</div>
              )}

              {generatedOutput && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900">{generatedOutput.title}</span>
                      {toolLoading && (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-medium tabular-nums">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          {toolPhase === 'connecting'
                            ? '连接模型中...'
                            : toolPhase === 'thinking'
                              ? '模型深度思考中...'
                              : '正在流式输出...'}
                          <span>{toolElapsed.toFixed(1)}s</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {toolLoading ? (
                        <button
                          onClick={() => streamAbortRef.current?.abort()}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                        >
                          停止生成
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(generatedOutput.content);
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1800);
                            toast('success', '已复制到剪贴板');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1"
                        >
                          {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          {copied ? '已复制' : '一键复制'}
                        </button>
                      )}
                    </div>
                  </div>
                  {generatedOutput.warning && (
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                      <FileWarning className="w-3.5 h-3.5 shrink-0" />
                      {generatedOutput.warning}
                    </div>
                  )}
                  <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed max-h-80 overflow-y-auto">
                    {generatedOutput.content || (toolLoading ? '等待模型吐出首字...' : '')}
                  </pre>
                </div>
              )}
            </div>

            {/* Recommendations Pipeline */}
            {(selected.recommendations || []).length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-900">已推荐客户与进展</h4>
                <div className="space-y-2">
                  {(selected.recommendations || []).map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3 rounded-xl border border-slate-200/80 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          {rec.group_name ? `${rec.group_name} · ` : ''}
                          {rec.company_name}
                          {Boolean(rec.is_confidential) && <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />}
                        </div>
                        {rec.match_reason && <p className="text-[11px] text-slate-500 mt-0.5">{rec.match_reason}</p>}
                      </div>
                      <select
                        value={rec.stage}
                        onChange={async (e) => {
                          await api.updateRecommendationStage(rec.id, e.target.value);
                          toast('success', `推荐进展已更新为「${e.target.value}」`);
                          await openDetail(selected.id);
                          await load();
                        }}
                        className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 bg-white"
                      >
                        {REC_STAGES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Activity Timeline */}
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-900">跟进时间轴</h4>
              <div className="space-y-2.5">
                {(selected.activities || []).map((act) => (
                  <div key={act.id} className="p-3 rounded-xl bg-slate-50/70 border border-slate-100 text-xs">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span className="font-medium text-slate-600">
                        {act.channel} · {act.activity_type}
                        {act.new_status ? ` → ${act.new_status}` : ''}
                      </span>
                      <span className="tabular-nums">{act.created_at}</span>
                    </div>
                    <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{act.content}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </SlideOver>
    </div>
  );
}
