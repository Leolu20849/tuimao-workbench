function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openPrintableReportWindow(params: {
  title: string;
  candidateName: string;
  demandTitle: string;
  blindMode: boolean;
  noAiComment?: boolean;
  reportContent: string;
  candidateSelfComment?: string;
}): void {
  const win = window.open('', '_blank', 'width=900,height=1000');
  if (!win) return;

  const formattedBody = escapeHtml(params.reportContent || '（暂无正文内容）')
    .replace(/^###\s+(.+)$/gm, '<h3>$1</h3>')
    .replace(/^##\s+(.+)$/gm, '<h2>$1</h2>')
    .replace(/^#\s+(.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br/>');

  const selfBlock =
    params.noAiComment || params.candidateSelfComment?.trim()
      ? `<div class="self-box">
          <div class="self-title">${
            params.noAiComment
              ? '候选人原始自评（客户红线：严格保留原话，禁止 AI 改写）'
              : '候选人自评补充'
          }</div>
          <div>${escapeHtml(
            params.candidateSelfComment?.trim() || '【请填入候选人原始自评，本客户明确禁止 AI 生成或改写评述】'
          ).replace(/\n/g, '<br/>')}</div>
        </div>`
      : '';

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    @page { margin: 18mm 16mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      color: #0f172a;
      line-height: 1.7;
      font-size: 13px;
      margin: 0;
      padding: 24px 32px;
      background: #fff;
    }
    .header {
      background: #0f294a;
      color: #fff;
      padding: 18px 22px;
      border-radius: 10px;
      margin-bottom: 18px;
    }
    .header h1 { margin: 0 0 6px; font-size: 20px; letter-spacing: 0.5px; }
    .meta { font-size: 12px; color: #cbd5e1; }
    .blind-banner {
      background: #fef3c7;
      border-left: 4px solid #d97706;
      color: #92400e;
      padding: 10px 14px;
      border-radius: 6px;
      font-size: 12px;
      margin-bottom: 16px;
      font-weight: 600;
    }
    .content h1, .content h2 {
      color: #0f294a;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 4px;
      margin: 18px 0 8px;
      font-size: 15px;
    }
    .content h3 { color: #1e293b; margin: 14px 0 6px; font-size: 13.5px; }
    .self-box {
      margin-top: 20px;
      background: #fffbeb;
      border: 1px solid #fcd34d;
      border-left: 4px solid #d97706;
      padding: 12px 16px;
      border-radius: 8px;
    }
    .self-title { font-weight: 700; color: #92400e; margin-bottom: 6px; }
    .footer {
      margin-top: 28px;
      padding-top: 10px;
      border-top: 1px solid #e2e8f0;
      color: #94a3b8;
      font-size: 11px;
      text-align: center;
    }
    @media print {
      body { padding: 0; }
      .header { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .blind-banner, .self-box { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(params.title)}</h1>
    <div class="meta">推荐目标：${escapeHtml(params.demandTitle)} &nbsp;|&nbsp; 候选人：${escapeHtml(params.candidateName)} &nbsp;|&nbsp; ${params.blindMode ? '盲推脱敏版' : '实名推荐版'} &nbsp;|&nbsp; ${new Date().toISOString().slice(0, 10)}</div>
  </div>
  ${
    params.blindMode
      ? '<div class="blind-banner">盲推脱敏提示：请确认已隐去候选人真实姓名、联系方式及现任职公司全称（如需完全自动化脱敏，请直接使用「一键导出 Word (.docx)」）。</div>'
      : ''
  }
  <div class="content">${formattedBody}</div>
  ${selfBlock}
  <div class="footer">仅供本次招聘评估使用，请勿对外转发 · 腿毛工作台专业交付引擎</div>
  <script>window.onload = function() { setTimeout(function() { window.print(); }, 250); };</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
