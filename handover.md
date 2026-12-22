# 腿毛工作台 · 项目交接文档 (Handover)

> 最后更新：2026-12-22 13:45

## 1. 项目背景与目标
专为央国企高层次人才引进（海外引才专项 CC / BSH / 应届博士 + 非专项高端社招）个人猎头打造的 **100% 本地化部署 AI 工作台**，运行于 Mac Mini，实现：
- 职位管理（非专项 / 新专项）统一归档、Excel 一键导入、附件文档 AI 提炼与保密红线标红
- 人才库 8 大核心字段（跟进状态、最高学历、毕业院校、QS/985/211 院校属性、工作年限、性别、年龄、期望薪酬区间）及专项字段追踪
- 简历多模态批量解析与院校属性自动打标
- 微信沟通截图/文字 `Cmd+V` 粘贴自动更新跟进进度
- 双层人岗匹配引擎（硬性条件确定性校验 + AI 语义深度匹配，支持“多岗匹配”人找岗 & “人才库检索”岗找人）
- 每日 50 条寻访消息记录（BOSS/猎聘/领英）、重点缺口岗位联动提醒、macOS 原生桌面通知、全流程工作量转化漏斗
- AI 触达话术（自动保密脱敏）与候选人推荐报告（自动遵守“评述不可 AI”红线）
- 多模型厂商配置中心（内置 MiniMax 国内/国际站、Gemini、DeepSeek、通义千问、OpenAI 及自定义中转）

## 2. 技术栈与文件结构
- **后端**：Node.js v26 (`node:sqlite` 原生零编译 SQLite) + Express 5 + TypeScript + `xlsx` + `mammoth` + `pdf-parse` + `multer` + `docx` + `docxtemplater` + `pizzip`
- **前端**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Lucide Icons（支持 PWA 安装为独立桌面应用）
- **核心目录**：
  - `start.command`：Mac 双击启动器（自动启动并打开浏览器 `http://127.0.0.1:3888`）
  - `data/workbench.db`：本地 SQLite 数据库（已加入 `.gitignore`，100% 本地存储）
  - `data/uploads/`：原始简历、客户 JD 附件、微信多图截图（`screenshots/`）、自定义 `.docx` 模板（`templates/`）与电话录音文件（`audio/`）存档
  - `server/src/db/database.ts`：Schema 初始化、向后兼容列迁移（`min_overseas_years` / `birth_year` / `education_history` / `deleted_at` / `maimai_count` / `wechat_count` / `audio_path` / `transcript` / `structured_summary` / `screenshots_json`）、FTS5 虚拟表（`candidates_fts` / `demands_fts` 中文 2-gram 预处理同步）、`embeddings` / `match_alerts` / `follow_up_tasks` / `report_templates`（内置 3 套标准模板）建表、历史院校标签刷新与 `extension_token` / ASR 默认设置初始化
  - `server/src/services/reportExport.ts`：一键盲推脱敏引擎（`anonymizeCandidateForBlindReport`：复姓/性别/博士智能称呼、联系方式清零、现公司泛化与正文全脱敏）、Word `.docx` 交付引擎（3 套内置版式 + `docxtemplater` 自定义占位符模板渲染 + `no_ai_comment` 原始自评红线保护 + RFC 5987 中文文件名编码）
  - `server/src/routes/reports.ts`：`/api/reports/templates`（列表/上传校验/删除清理）与 `/api/reports/export-docx`（支持同步归档与二进制下载）
  - `server/src/services/audio.ts`：Mac 本地 Whisper 环境探测（`mlx_whisper` / `whisper-cpp` / `whisper` / `ffmpeg`）+ 云端 Whisper 兼容 ASR 接口 + 6 维猎头电话访谈纪要提炼（LLM + 无 Key 本地规则降级）
  - `server/src/app.ts`：Express 应用工厂、本地白名单 CORS 跨站护栏与 `/api/extension/*` 受控 `chrome-extension://*` 放行策略
  - `server/src/services/search.ts`：SQLite FTS5 中文 2-gram 全文检索 + OpenAI/Ollama 兼容 Embedding 向量余弦相似度混合检索引擎、自然语言搜人解析（LLM + 本地正则降级）与一键索引重建
  - `server/src/services/taskEngine.ts`：猎头每日动作规则引擎（已推荐超期自动催反馈 `client_nudge`、重点需求停滞告警 `stale_demand`、高优到期任务 macOS 通知联动）
  - `server/src/routes/tasks.ts`：`follow_up_tasks` 完整 REST API（含完成自动写跟进记录、一键延后与分桶查询）
  - `server/src/routes/extension.ts`：Chrome 伴侣插件后端契约（`X-Workbench-Token` 鉴权、`/ping`、`/radar` 毫秒级查重、重复推荐预警与 Top 3 岗位匹配、`/capture` 三模式采集与自动记录寻访 `+1`、`/outreach` 保密脱敏触达话术）
  - `server/src/services/dedup.ts`：候选人多因子查重（手机/邮箱/微信高置信 + 姓名/院校/公司疑似）、无损合并更新与 180 天同公司/同集团重复推荐校验
  - `server/src/services/backup.ts`：基于 SQLite 原生 `VACUUM INTO` 的每日一致性热备份（默认保留 14 份）与孤立临时文件清理
  - `server/tests/`：基于 Node 原生 `node:test` 的核心规则单元测试、P0/Phase 2A/Phase 2C、后端极致打磨、AI 匹配真取消、推进看板未绑定在途候选人、设置页/MiniMax 密钥保护及 MiniMax 思考关闭与超长上下文裁剪回归测试套件（`npm test`，共 40 项全部通过）
  - `server/src/db/seed.ts`：初始台账与示例候选人脚本
  - `server/src/services/llm.ts`：统一多模型网关（OpenAI 兼容协议 + Anthropic Claude 原生协议，MiniMax 按模型精准抑制/关闭思考参数与 400 自动降级重试，流式/非流式 `<think>` 推理标签剥离兜底）
  - `server/src/services/universities.ts`：内置 QS50/QS100/QS200/C9/985/211/海外高校权威打标库
  - `server/src/services/parser.ts`：Excel 双表台账解析器（含合并单元格展开与 CC/BSH/博士复选框识别）+ PDF/Word/图片多模态解析器
  - `server/src/services/matcher.ts`：双层人岗匹配引擎 + 触达话术 + 推荐报告生成器
  - `server/src/services/notifier.ts`：macOS `osascript` 原生系统定时提醒服务
  - `client/src/pages/`：6 大核心页面（`DashboardPage`、`PipelinePage`、`DemandsPage`、`CandidatesPage`、`MatchingPage`、`SettingsPage`），搭配全局 `ToastProvider`/`ConfirmDialog`、全局 `MatchingContext`（双 Tab 状态隔离 + `${mode}:${targetId}` 会话缓存 + 真实时间戳后台任务管理 + 任务互斥保护）、URL Hash 深链接路由、`Cmd+K` 命令面板（`CommandPalette`）、可模糊搜索下拉（`SearchableSelect`）及 192px/512px PWA 桌面图标
  - `client/public/mock-linkedin.html`：零外链高仿真 LinkedIn 静态人才信息测试页（部署后直接通过 `http://127.0.0.1:3888/mock-linkedin.html` 访问，内置 `?profile=new|existing|exec` 3 套测试场景一键切换，开箱验收 Chrome 伴侣插件全链路能力）
  - `extension/`：Chrome MV3 猎头伴侣插件（React 19 + TypeScript + Vite 6 + Tailwind v4，支持 BOSS直聘 / 猎聘 / 脉脉 / LinkedIn / Google Scholar / 本地 `mock-linkedin.html` 仿真测试页及通用网页采集、SPA 防抖监听与指纹去重、实时三级重复推荐预警、深链接与一键入库并记录寻访，`extension/dist` 为可直接加载产物，含 28 项 `node:test` 测试）

## 3. 运行与使用方式
1. **一键启动（推荐）**：在 Finder 中双击 `start.command`，或在终端执行：
   ```bash
   npm start
   ```
   浏览器打开 `http://127.0.0.1:3888`（在 Chrome 地址栏右侧点击「安装」图标可固定为 Mac 独立桌面应用）。
2. **开发模式（热更新）**：
   ```bash
   npm run dev
   ```
3. **首次使用建议顺序**：
   - 进入「模型与提醒」→ 在 **MiniMax（国内站）** 卡片填入你的 API Key → 点击「测试连通」→「保存」。
   - 进入「职位管理」→ 点击「导入 Excel 职位列表」直接上传你现有的完整 Excel 文件。
   - 进入「人才库」→ 点击「批量上传 / 解析简历」拖入 PDF/Word/图片简历即可开始多岗匹配。

## 4. 关键决策与注意事项
- **SQLite 零编译方案**：利用本机 Node v26 内置的 `node:sqlite` (`DatabaseSync`)，彻底避免 `better-sqlite3` 在新版 Node 下的原生 C++ 编译问题。注意 `node:sqlite` 禁用双引号字符串字面量，SQL 常量一律使用单引号 `''`。
- **推理模型 JSON 稳定性**：`llm.ts` 内置 `<think>...</think>` 清洗与多层 JSON 边界提取，兼容 MiniMax-M2.5 / DeepSeek-R1 等带思考过程的模型。
- **保密与红线保护**：解析台账与需求时自动抽取 `is_confidential`（保密/脱敏/禁转发）与 `no_ai_comment`（评述不可 AI），并在匹配卡片、触达话术、推荐报告中自动触发脱敏或留白警告。
- **P0 核心修复与闭环补齐（分支 `Leolu20849/p0-fixes`）**：
  - **P0-1 查重与重复推荐预警**：新增 `POST /api/candidates/dedup-check`、建档/批量简历查重策略（`warn/merge/skip/create`）与无损合并更新（保留历史跟进与推荐）；新增 `GET /api/matching/conflict-check` 及推荐前同需求/同公司/同集团重复推荐预警弹窗。
  - **P0-2 召回排序与中文分词**：修复 `matcher.ts` 人找岗/岗找人截断前未按 `localScore DESC` 排序的漏召回 Bug；默认排除已推荐/已淘汰与软删除记录；升级 `computeLocalKeywordScore` 支持英文词 + 中文 2-gram + 领域短语混合打分。
  - **P0-3 院校打标与硬性条件**：`universities.ts` 按分隔符逐段独立判定国内 C9/985/211 与 `海外高校`，英文短缩写改为词边界正则防误伤 `Smith`/`Summit`/`南通大学`，补充国内简称；`evaluateHardRules` 拆开院校 `if/else if` 短路链并新增 `overseas_years` 与 `location` 校验；消除 `parser.ts` 年份硬编码，新增 `birth_year` 与 `education_history`。
  - **P0-4 编辑闭环与报告留档**：需求和候选人详情抽屉均补全编辑/保存/取消闭环，候选人抽屉补齐联系方式（一键复制）、城市、技能、专项类型、本硕博教育经历、出生年份与顾问备注；推荐报告支持在线编辑并持久化写入 `recommendations.report_content`。
  - **P0-5 安全与数据一致性**：收紧 CORS 白名单并为 `/api` 和 `/uploads` 增加跨站拦截；修复 `PUT /api/demands/:id` 切换优先级覆写人工硬规则；删除附件立即重算 `doc_summary`；微信 `imageDataUrl` 保存至 `data/uploads/screenshots/` 并在时间轴支持缩略图与大图预览；需求与候选人支持软删除与回收站恢复；新增每日 SQLite `VACUUM INTO` 自动热备份与设置页一键快照。
- **Phase 2A 核心能力落地（分支 `Leolu20849/phase2a-core`）**：
  - **混合检索引擎 & 自然语言搜人 & 后台预匹配**：新增 `candidates_fts` / `demands_fts`（中文 2-gram + 英文词项预处理，增删改/软删除/恢复自动同步）、`embeddings`（`Float32Array` BLOB 存储，支持本地 Ollama `bge-m3` / OpenAI 兼容接口，未配置或异常时优雅降级为 FTS5 本地混合打分）与 `match_alerts`；升级 `matcher.ts` 召回池融合 FTS5 + 向量相似度 + 硬性条件；新增 `POST /api/candidates/nl-search` 与 `CandidatesPage` AI 自然语言搜人栏（支持可微调解析条件标签）；候选人建档/重点需求创建异步写入 `>=80` 分 Top 3 预警并在侧边栏/工作总览/匹配页展示未读红点。
  - **猎头每日动作引擎（待办清单）**：新增 `follow_up_tasks` 与 `/api/tasks` REST API，工作总览新增「今日待办清单」卡片（已逾期/今日必做/即将到期、一键完成记跟进/延后/忽略/新建）；服务端自动扫描「已推荐超 3 天催反馈」与「重点关注需求超 `stale_demand_days` 天停滞告警」（`source_key` 防重复），高优到期任务联动 macOS 系统通知并加固 `osascript` AppleScript 字符串转义；微信 AI 解析新增 `suggested_task` 与确认框一键勾选创建待办；寻访渠道扩展支持脉脉与微信/转介绍。
  - **Chrome 伴侣插件后端契约**：`app_settings` 首次启动自动生成 32 字节 hex `extension_token`，设置页新增「Chrome 伴侣插件配对」卡片（遮罩展示/一键复制/重新生成）；`app.ts` 仅对 `/api/extension/*` 放行 `chrome-extension://*` CORS 预检与请求，仍严格 403 拒绝恶意外部网页 Origin 与插件越权访问其他 `/api/*`；实现 `/api/extension/ping`、`/radar`（绿/黄/红灯 + 180 天重复推荐 + `<100ms` 零 LLM Top 3 岗位匹配）、`/capture`（`structured`/`text`/`screenshot` + P0 查重合并 + 自动记录寻访 `+1` + 可选话术生成）、`/outreach`（自动保密脱敏）。
- **Phase 2C 核心能力落地（分支 `Leolu20849/phase2c-docx-whisper`）**：
  - **专业推荐报告 Word `.docx` 交付引擎 & 一键盲推脱敏**：新增 `report_templates` 表并自动预置 3 套模板（`builtin_soe` 央国企高层次专项标准表、`builtin_blind` 精简盲推版、`builtin_exec` 通用专业版），支持在设置页上传带占位符（`{candidate_name}` / `{university}` / `{report_content}` / `{candidate_self_comment}` 等）的自定义 `.docx` 模板；实现纯函数 `anonymizeCandidateForBlindReport` 与 `POST /api/reports/export-docx`，支持一键盲推脱敏（保密需求或盲推模板自动默认勾选）、严格保护 `no_ai_comment` 候选人原始自评、同步保存归档及打印/另存 PDF；在 `CandidatesPage` 与 `MatchingPage` 均打通完整交付流水线。
  - **Mac 本地 Whisper 电话录音转写 & 6 维猎头访谈纪要**：新增 `GET /api/settings/asr-status`（探测 `mlx_whisper` / `whisper-cpp` / `whisper` / `ffmpeg` 与云端 ASR，提供 Mac Mini 一键安装命令）、`POST /api/candidates/:id/transcribe-audio`（录音保存 `data/uploads/audio/`，继承 `/uploads` 跨站保护）、`POST /api/candidates/:id/summarize-interview`（支持直接贴文本无 Whisper 使用，无 LLM Key 优雅降级为本地规则提炼 6 维纪要）及 `POST /api/candidates/:id/apply-interview-summary`（落库时间轴带 `<audio controls>` 播放条与折叠原文，支持一键回填薪酬/城市/亮点/备注并创建待办）。
  - **微信多图批量解析 & 客户推荐阶段同步**：升级 `/wechat-update`、`/wechat-commit` 与 `/activities` 兼容单图与最多 6 张 `imageDataUrls` / 多文件批量上传，保存路径写入 `screenshots_json`（兼容 `screenshot_path`），时间轴支持多图网格与灯箱左右切换；Prompt 注入候选人当前关联推荐列表，支持识别并勾选同步更新 `recommendations.stage` 与联动建待办；彻底删除候选人同步清理全部多图截图与电话录音文件。

- **Phase 2B Chrome MV3 伴侣插件（分支 `Leolu20849/phase2b-extension`）**：
  - 完整实现 `extension/`（`manifest.json` + Side Panel + Background Service Worker + 6 大站点 Content Script 适配器），使用 `X-Workbench-Token` 与本地 `http://127.0.0.1:3888/api/extension/*` 配对互通；打包产物位于 `extension/dist`，通过 16 项自动化测试。
- **Phase 2 全量合入与本地发布（2026-12-19）**：
  - 已将 `Leolu20849/phase2c-docx-whisper`（含 2A + 2C）与 `Leolu20849/phase2b-extension` 零冲突合并至本地 `main`（未推送远程）；
  - 完成 `server` / `client` / `extension` 三端依赖安装与生产构建，全量测试 `22 + 16 = 38` 项全部通过；
  - 已重启本地生产服务 `http://127.0.0.1:3888` 并通过 HTTP 联调（首页、Dashboard、Extension Token 配对与 `/ping`、3 套内置 Word 模板、SQLite FTS5/迁移/热备份均正常）；本机 Mac Mini 当前已装 `ffmpeg`，尚未安装 `mlx_whisper` / `whisper-cpp` / `whisper`。
- **高仿真 LinkedIn 本地测试页与伴侣插件联调优化（2026-12-19）**：
  - 新增零外链自包含静态测试页 `client/public/mock-linkedin.html`（构建后通过 `http://127.0.0.1:3888/mock-linkedin.html` 访问），严格命中 `linkedin.ts` 全部 DOM 选择器，内置 3 个一键切换场景：`?profile=new`（沈明轩，Stanford PhD + 清华本科 + NVIDIA，🟢绿灯高分匹配央国企专项）、`?profile=existing`（林致远，与人才库中「林致远（示例）」一致，🟡黄灯查重/合并更新，建推荐后升级🔴红灯重复推荐预警）、`?profile=exec`（周承宇，浙大硕士 + 华为云研发总监，非专项社招高管对比与全文/截屏 AI 解析）；
  - 安全扩展 `extension/src/shared/sites.ts`、`extractor.ts`、`App.tsx` 与 `manifest.json`，仅在 `127.0.0.1` / `localhost` 的 `mock-linkedin` 页面或 `data-mock-site="linkedin"` 时路由至 `linkedin` 适配器；优化 `linkedin.ts` 教育经历多院校拼接（如 `Stanford University / 清华大学`）；修复 `server/src/services/dedup.ts` `normalizeName` 忽略括号备注（如 `（示例）`）确保真实姓名准确命中人才库中带标注档案；
  - 已完成 `extension`（17 项）、`server`（22 项）共 39 项全量单测、三端构建、服务重启与 Chrome Headless DOM + 实时 `/api/extension/radar` 三场景全部通过验证（如已在 Chrome 加载插件，请前往 `chrome://extensions/` 点击刷新图标加载最新 `extension/dist`）。
- **全栈极致打磨与端到端 Headless Chrome 验收（分支 `Leolu20849/polish-backend` + `Leolu20849/polish-frontend-e2e`，2026-12-19）**：
  - **后端极致打磨（`Leolu20849/polish-backend`）**：新增 `/api/health`、API Key 脱敏返回与 `clear_*_api_key` 显式清除、LLM 指数退避重试与 `llm_usage_logs` 用量统计接口（`/api/settings/llm-usage`）、SQLite 复合索引与推荐双向状态机（`/api/matching/pipeline`、`PUT/DELETE /recommendations/:id`）、周期漏斗与精准口径修正（`/api/dashboard?period=all|7d|30d|90d`）、人才库多维组合筛选/批量状态变更/Excel 导出（`/api/candidates/batch-status` & `/export`）、`.doc` 原生 `textutil` 与扫描 PDF 视觉 OCR + 并发 3 实时 SSE 解析进度流（`/api/candidates/parse-resume?stream=1`）、以及动态表头 Excel 预览与事务 Upsert 导入（`/api/demands/import/preview` & `/import`）；全量后端测试扩展至 29/29 项全部通过。
  - **前端全面打磨（`Leolu20849/polish-frontend-e2e`）**：
    - 全局基础设施：彻底清零全站 `window.alert/confirm`，落地统一右上角堆叠 `ToastProvider`/`useToast` 与支持 `Esc`/危险红主按钮的 `ConfirmDialog`；落地完整 URL Hash 深链接路由（`#/dashboard`、`#/pipeline`、`#/demands/:id`、`#/candidates/:id`、`#/matching`、`#/settings`）确保刷新/前进后退与 Chrome 插件跳转自动打开对应详情抽屉；新增全局 `Cmd+K` 命令面板（`CommandPalette.tsx`）实时检索候选人/需求与快捷操作；补齐 192px/512px/180px PWA 图标与 `manifest.json`；配置 Vite 分块构建实现零警告打包。
    - 新增「全局推进看板（`PipelinePage.tsx`）」：6 列在途看板（待推荐/已推荐/面试中/谈薪中/Offer/已入职）+ 已淘汰归档视图、HTML5 跨列拖拽乐观更新与失败回滚、`days_in_stage` 停滞预警、预约面试时间与客户反馈编辑弹窗、撤回推荐二次确认及侧边栏在途徽章联动。
    - 5 大核心页面全面升级：`CandidatesPage` 落地 300ms 防抖搜索、可折叠多维高级筛选条、表格多选 + 悬浮批量改状态栏、一键导出 Excel 及实时 SSE 逐份解析进度条（含扫描 PDF 视觉 OCR 徽标）；`DemandsPage` 落地 300ms 防抖搜索与两步预览确认 Excel 导入流（skip/upsert），并将面向用户的「客户需求台账」及配套「需求台账」文案全站统一更名为书面化的「职位管理」/「职位列表」（不改动数据库表名、API 路由与代码变量名）；`MatchingPage` 封装键盘友好 `SearchableSelect` 模糊搜索下拉替代原生 `<select>`，匹配卡片一键直达加入待推荐/标记已推荐/触达话术弹窗/Word 报告/详情抽屉；`DashboardPage` 新增周期漏斗切换胶囊并修复快捷记录后 14 天趋势柱状图实时同步；`SettingsPage` 适配脱敏密钥与显式清除密钥，新增「LLM 调用与 Token 用量统计」可视化卡片与 `/api/health` 运行状态条。
  - **端到端验收**：`client`（`tsc` + Vite 零错误零警告）、`server`（`tsc` + 29/29 单测全部通过）；在独立临时端口 `3899`（不影响 `3888`）使用真实 Headless Chrome + CDP 依次验收 `#/dashboard`、`#/pipeline`、`#/demands`、`#/candidates`、`#/candidates/1`（深链接自动打开抽屉）、`#/demands/1`、`#/matching`、`#/settings`、⌘K 命令面板及 PWA 静态资源，实现 **0 console error、0 uncaught exception、0 失败的 4xx/5xx API 请求**。
- **Chrome 伴侣插件打磨与全栈合并本地发布（分支 `Leolu20849/polish-extension` + 本地 `main` 合并，2026-12-19）**：
  - **伴侣插件打磨（`Leolu20849/polish-extension`）**：新增防抖 SPA 页面监听与指纹去重（`spaMonitor.ts`），加固 6 大站点适配器文本清洗、非简历页拦截与海外工作年限估算，优化侧边栏骨架屏、深链接跳转、快捷键与入库成功反馈卡片；扩展单测至 28/28 项全部通过。
  - **本地 `main` 合并与发布**：已将 `Leolu20849/polish-frontend-e2e`（快进合并，含后端打磨 + 前端打磨 +「职位管理」更名）与 `Leolu20849/polish-extension`（零冲突合并）全部合入本地 `main`（严格未执行 `git push`）；三端构建零错误零警告，`29 + 28 = 57` 项全量自动化测试全部通过；已重新打包 `extension/dist` 并优雅重启本地生产服务 `http://127.0.0.1:3888`（5 项实时 HTTP 检查全 200，`/api/health` 返回 `ok/dbOk/fts5Ok` 均为 `true`）。
- **AI 岗位匹配页面 3 大体验与 Token 浪费问题根治（分支 `Leolu20849/fix-matching-ux`，2026-12-19）**：
  - **根因定位**：① `MatchingPage` 原将「人找岗 / 岗找人」共用同一份 `results`/`engineInfo` 且切换按钮显式 `setResults([])` 导致切 Tab 即丢详情；② `MatchingPage` 存在 `useEffect([initialCandidateId/initialDemandId])` 自动触发 `runMatch`，点「人才库检索」即自动消耗 Token，且 `App.tsx` 条件卸载重建导致每次切回匹配页再次触发二次匹配；③ 计时器与 `AbortController` 放在组件局部状态，切菜单卸载即丢进度、重算倒计时，且后端未监听客户端断开透传 `AbortSignal` 至 LLM 请求。
  - **后端真取消与元信息增强**：`server/src/services/llm.ts`（`callLLM`/`callSpecificProvider`/`callLLMJson`）与 `matcher.ts` 全面支持 `AbortSignal` 透传（含退避重试期间立即中止，区分取消与超时）并返回准确 `hardPassCount`；`server/src/routes/matching.ts` 正确监听 `res.on('close')`（规避 Node 18+ `req 'close'` 在 POST body 读完即触发的陷阱）并透传 `signal` 中止上游 LLM 请求；新增 `server/tests/matching-abort.test.mjs`（3 项回归测试，全套扩展至 32/32 全部通过）。
  - **前端全局任务中心与零隐式 Token 铁律**：新增全局 `client/src/components/MatchingContext.tsx` 挂载于 `App.tsx` 顶层，彻底隔离 `candidate` 与 `demand` 两套任务/选中目标/结果/元信息/筛选/展开卡片状态，内置 `${mode}:${targetId}` 会话内存缓存（命中即零 Token 展示「缓存结果 · HH:MM 生成」+「重新 AI 匹配」按钮）、任务互斥保护、基于真实 `Date.now()` 时间戳的连续计时、以及左侧菜单栏「AI 人岗匹配」实时运行转圈秒数与后台完成绿点「结果就绪」提示；彻底移除所有 `useEffect` 自动匹配逻辑，点「人才库检索」或「多岗匹配」仅 0-Token 预选并展示目标摘要卡与本地预检，需手动点击「开始 AI 匹配」才调用大模型。
  - **构建与实际浏览器 Headless Chrome CDP 验收**：`server` (`tsc` + 32/32 测试全部通过)、`client` (`tsc --noEmit` + Vite 零警告构建)；在独立临时端口 `3898`（隔离数据库 + 4.5s Mock LLM）经 Headless Chrome CDP 网络拦截实测证明：① 点「人才库检索」跳转匹配页 AI 匹配请求严格为 `0` 次且正确预选；② 手动点击「开始 AI 匹配」后切去「人才库」停留 2s 再切回，AI 匹配请求总数严格为 `1` 次、耗时由 `1s → 3s` 连续递增不归零并完整展示结果；③ 「岗找人 → 人找岗 → 岗找人」切换 100% 保留结果与元信息；④ 复访已匹配职位命中会话缓存（0 额外请求）、点「取消匹配」上游 LLM 立即中止（`mockLlmAborts=1`）、后台跑完侧边栏亮起「结果就绪」，全程 0 console error / 0 uncaught exception。
  - **本地 `main` 快进合并与生产发布（2026-12-19）**：已将 `Leolu20849/fix-matching-ux` 快进合入本地 `main`（严格未执行 `git push`）；重编 `server` (`tsc`) 与 `client` (`tsc --noEmit` + Vite 零错误零警告)，`server` 32/32 `node:test` 全部通过；已优雅停止旧服务并以独立会话（`PPID=1`）重启本地生产服务 `http://127.0.0.1:3888`，`/`、`/api/health`、`/api/demands`、`/api/matching/pipeline` 均返回 HTTP 200 且日志零报错。
- **推进看板大数量可读性与顶级交互重构（分支 `Leolu20849/polish-pipeline-ux`，2026-12-19）**：
  - **后端联动增强（`server/src/routes/matching.ts`）**：`GET /api/matching/pipeline` 在 100% 兼容原有 `{ items, total, stageCounts }` 契约基础上新增 `unlinkedCandidates`，自动识别 `deleted_at IS NULL`、处于在途状态（`已推荐`/`面试中`/`谈薪中`/`Offer`/`已入职`）且当前无任何未淘汰活跃推荐的候选人；新增 `server/tests/pipeline-unlinked.test.mjs`（2 项回归测试，全套服务端单测扩展至 34/34 全部通过）。
  - **前端 Linear / Raycast / Vincere 级看板与高密度列表重构（`client/src/pages/PipelinePage.tsx` + `client/src/components/pipeline/`）**：
    - **双行极简指挥栏 + 视口锁定**：主界面采用 `h-screen flex flex-col overflow-hidden` 锁定视口，将 85%+ 视口空间归还给数据区；第一行提供可点击阶段快览药丸（单列聚焦/取消聚焦）、「已淘汰」归档开关、持久化到 `localStorage` 的视图切换（看板/列表）、卡片密度（紧凑/标准）、列内分组（平铺/按职位分组）、折叠空列开关及「+ 新建推进」弹窗（含 180 天重复推荐校验 409 预警确认）；第二行提供 300ms 防抖搜索、支持按集团/职位双维度检索的 `SearchableSelect` 筛选、智能排序（默认停滞超时优先，兼支持重点关注优先/最新动态/预约面试临近）及停滞超时/重点关注/保密职位快捷胶囊。
    - **看板大数量保护与极简卡片**：0 卡空列自动折叠为 `44px` 竖排窄条且依然保留 HTML5 拖拽高亮落点；单列独立纵向滚动、吸顶列头（含超时红点、单列折叠与聚焦放大）；默认紧凑模式 2 行卡（实测 ~52px，单屏一列可读 10+ 条），移除卡片内嵌下拉框，改为悬停浮现「推进 →」一键推进；单列超出 15 条默认渐进截断并展示「展开剩余 N 条 / 全部 / 收起」；开启「按职位分组」后列内按 `demand_id` 自动折叠归组。
    - **高密度列表视图 & 右侧滑出详情抽屉 & 未绑定在途提醒**：列表视图按阶段可折叠分块，单行 44px `tabular-nums` 对齐并支持行内改阶段与快捷推进；以右侧滑出详情抽屉（`PipelineDetailDrawer.tsx`）替代居中弹窗，支持阶段步进条、`datetime-local` 预约面试时间、客户反馈/淘汰原因高亮、推荐报告直达、撤回确认，并支持键盘 `↑ / ↓` 与顶部按钮连续快速过单及 `Esc` 关闭；当存在 `unlinkedCandidates` 时在顶部展示可折叠浅琥珀色提示条，支持直接选职位一键「绑定上看板」。
  - **38 卡片大数量 Headless Chrome CDP 压力实测**：`server`（`tsc` + 34/34 测试全部通过）与 `client`（`tsc --noEmit` + Vite 零错误零警告）；在独立临时端口 `3897` + 临时隔离 SQLite 库注入 38 条推进记录（其中「已推荐」26 条含 6~12 天超期卡、3 个空列为 0）+ 2 位未绑定在途候选人实测验证：视口锁定 `scrollHeight === innerHeight (900px)`、3 个空列均折为 `44px`、「已推荐」首屏截断 15 条并出现「展开剩余 11 条」、超时卡片按 12d→10d→9d 置顶、按职位分组与 44px 列表视图无溢出、右侧抽屉 `↑/↓` 切换与阶段推进保存正常，全程 **0 console error、0 uncaught exception、0 4xx/5xx 失败请求**，测试后已清理临时端口与临时库。
- **MiniMax 模型配置排查与设置页极致轻量化重构（分支 `Leolu20849/fix-settings-minimax`，2026-12-20）**：
  - **MiniMax 配置核查结论（数据 100% 完好，无需覆写数据库）**：只读核查 `/Users/a1-6/Projects/腿毛工作台/data/workbench.db` 与 `data/backups/workbench-2026-12-19.db` 确认 `minimax-cn`（`MiniMax（国内站）`、`https://api.minimaxi.com/v1`、`MiniMax-M4`、`enabled=1`、`is_default_text=1`、`is_default_vision=1`，125 字符密钥脱敏形式 `sk-c****5MdI`）与全部业务数据（9 条需求、3 名候选人、5 条推荐）均完整保留，`llm_usage_logs` 亦记录到 6 次成功调用；此前造成“密钥仿佛丢失”的根因是旧版脱敏改造后密码输入框 `value=""` 仅显示浅灰 placeholder 且点小眼睛无任何内容。
  - **后端设置接口加固与回归测试**：加固 `server/src/routes/settings.ts`（`PUT /api/settings/providers/:id` 留空/空白/掩码 `api_key` 严格保留原密钥、空 `base_url`/`model_name` 不覆盖既有值、切默认模型自动 `enabled=1`；`POST /api/settings/providers` 支持创建时指定默认；`GET /api/settings` 补充 `embedding_enabled`）与 `server/src/db/database.ts`（默认预设补齐 Anthropic Claude）；新增 `server/tests/settings-regression.test.mjs`（3 项回归测试，覆盖原密钥零丢失、常用预设创建及无 Embedding 优雅降级，全量扩展至 35/35 全部通过）。
  - **设置页 Apple / Linear 风格 4 分段轻量化重构（`client/src/pages/SettingsPage.tsx`）**：由 1,917 行 8 卡堆叠重构为 4 个清晰分段 Tab（支持 `#/settings` 与 `?tab=`/`sessionStorage` 子 Tab 记忆）：① **AI 模型**（默认一屏内完成，整页高 817px：顶部「当前生效」文本/视觉快捷切换摘要条 + 「我的模型」已配置置顶且默认折叠单行列表，点「配置」展开后以绿条醒目展示 `已保存密钥 (sk-****xxxx)，留空不修改` + 底部收起式 `+ 添加自定义模型` 含 MiniMax/DeepSeek/通义千问/OpenAI/Claude/Gemini 一键预设 + 「高级：语义向量 Embedding（完全可选）」默认单行中性灰折叠条零红字）；② **提醒与规则**（定时寻访提醒开关/目标/时间点 + 重点职位停滞预警天数 + 已推荐未反馈催促天数）；③ **扩展与工具**（Chrome 伴侣插件配对 + 推荐报告 Word 模板 + 默认单行收起式电话录音转写 Whisper/ASR）；④ **数据与用量**（本地备份 + 近 7/30 天 LLM Token/耗时统计 + `/api/health` 系统运行状态行）。
  - **构建与独立端口 CDP 验收**：`server` (`tsc` + 35/35 测试全部通过)、`client` (`tsc --noEmit` + Vite 零警告构建)；在独立临时端口 `3896`（隔离临时 DB，未动 `3888` 与主库）经 Headless Chrome CDP 验证全部 4 个 Tab 切换、MiniMax 折叠展开与改模型名保存后密钥 100% 保留、Embedding 默认折叠零红字、重载子 Tab 记忆，全程 **0 console error、0 uncaught exception、0 失败请求**。
- **推进看板与轻量化设置页双分支合并及本地生产发布（2026-12-20）**：
  - 已将 `Leolu20849/polish-pipeline-ux`（`--ff-only`）与 `Leolu20849/fix-settings-minimax`（仅 `handover.md` 文档增量合并解决冲突）全部合并至本地 `main`（严格未执行 `git push`）；
  - 完成 `server`（`tsc`）与 `client`（`tsc --noEmit` + Vite）零报错零警告构建，全部 `server` `node:test` 回归测试 **37/37 全部通过**；
  - 已以独立会话（`PPID=1`）重启本地生产服务 `http://127.0.0.1:3888`，实测 `/`、`/api/health`（`ok/dbOk/fts5Ok` 全 `true`）、`/api/matching/pipeline`（含 `unlinkedCandidates`）与 `/api/settings/providers`（`minimax-cn` 正常返回且 `has_api_key: true`）均返回 HTTP 200，日志 `/tmp/tuimao-workbench.log` 零报错。
- **MiniMax 思考过程抑制/关闭与触达话术防超限修复（分支 `Leolu20849/fix-minimax-thinking`，2026-12-20）**：
  - **真实根因定位**：只读排查 `/Users/a1-6/Projects/腿毛工作台/data/workbench.db` 确认默认模型为 `minimax-cn`（`https://api.minimaxi.com/v1` / `MiniMax-M4`），`llm_usage_logs` 第 9 条（`outreach`）实际耗时 `75,162ms` 并报 `MiniMax（国内站） 思考过程耗尽了输出上限，未生成正文内容，请重试或调大 max_tokens`（此前 `matching` 单次 `completion_tokens` 亦高达 2,043~6,763）；实测 `api.minimaxi.com` 确认 `MiniMax-M4` 强制开启自适应思考（传 `thinking: { type: 'disabled' }` 或 `reasoning_effort: 'none'` 返回 HTTP 400 错误码 2013），且未传 `reasoning_effort` 时默认按最高档 `max` 推理，直接吃光 8,192 输出额度；而 `MiniMax-M4` 接受 `reasoning_effort: 'minimal'` 将思考压至最低档，`MiniMax-M2.5` 接受 `thinking: { type: 'disabled' }`（实测 `0 reasoning_tokens`），`MiniMax-M2.7` 接受 `reasoning_effort: 'low'`（实测 `0 reasoning_tokens`）。
  - **后端网关与 Prompt 全面修复**：
    - `server/src/services/llm.ts`：新增 `isMiniMaxProvider`（匹配 `vendor`/`id`/`name`/`base_url`/`model_name` 含 `minimax`/`minimaxi`）、`getMiniMaxThinkingParamCandidates`、`buildOpenAICompatibleRequestBody` 与 `resolveMaxTokens`（安全钳制 `[16, 16384]`）；对 `MiniMax-M4`/`M3.1` 首选 `reasoning_effort: 'minimal'`（400/422 自动降级 `low` → 去除该字段），对 `MiniMax-M2.7` 首选 `reasoning_effort: 'low'`，对 `MiniMax-M2.5` 等首选 `thinking: { type: 'disabled' }`（Anthropic 兼容协议亦同步支持 `output_config.effort` / `thinking.disabled` 自动降级）；非流式与流式 `callLLMStream` 均落地 400 自动降级，非 MiniMax 模型零侵入；加固 `stripThinkTags` 兼处理未闭合截断 `<think>...` 与大小写标签，并在输出耗尽报错时保留真实 `usage` 落库。
    - `server/src/services/matcher.ts` & `server/src/routes/candidates.ts`：为 `buildOutreachPrompt`、`buildReportPrompt` 全部变长字段（`summary`/`raw_resume_text`/`directions`/`requirements`/`notes`/`doc_summary`/沟通记录）增加长度裁剪保护；在 `outreach`/`report`/`matching` 的 System/User Prompt 双重明确「直接输出最终结果，禁止输出思考分析过程」并显式传入充裕 `maxTokens`（`outreach`/`matching` 4096、`report` 6144）；同时将 `candidates.ts` 流式接口的 `req.on('close')` 修正为 `res.on('close')` 防 Node 26 误中止。
  - **测试与真实 MiniMax-M4 冒烟验证**：新增 `server/tests/minimax-thinking.test.mjs`（3 项回归测试，覆盖 MiniMax/非 MiniMax 构造、非流式/流式/Anthropic 400 自动降级与超长简历摘要裁剪），`server` (`tsc`) 与全量 `node:test` **40/40 全部通过**；在隔离临时库使用本机已配置真实 `minimax-cn`（`MiniMax-M4`）实测 `generateOutreachMessage`（HTTP 200，`18.9s`，`prompt=499 / completion=1796 / total=2295`，247 字无 `<think>`）与 `streamOutreachMessage`（HTTP 200，**`5.1s`**，213 字无 `<think>`），较修复前 `75.2s` 耗尽输出报错显著提速且稳定成功（若希望完全零思考 `<1s`，亦可在设置页将模型名切换为 `MiniMax-M2.5`）。
  - **本地 `main` 快进合并与生产发布（2026-12-20）**：已将 `Leolu20849/fix-minimax-thinking` 以 `--ff-only` 合并至本地 `main`（严格未执行 `git push`）；重编 `server`（`tsc`）并运行全量 `server` `node:test` **40/40 全部通过**；已通过 `SIGTERM` 优雅停止 3888 端口旧进程并以独立会话（`PPID=1`）重启 `NODE_ENV=production node server/dist/index.js`，实测 `GET /` 与 `GET /api/health`（`ok/dbOk/fts5Ok` 全 `true`）均返回 HTTP 200，日志 `/tmp/tuimao-workbench.log` 零报错。
- **全站文案书面化合并与本地生产发布（分支 `Leolu20849/fix-formal-copy`，2026-12-20）**：
  - **本地 `main` 快进合并**：先确认工作区干净，再将 `Leolu20849/fix-formal-copy`（提交 `24f7e64`，基于 `e00f940`，覆盖 client / extension / server / README / handover 共 39 个文件）以 `--ff-only` 无冲突快进合并至本地 `main`（严格未执行 `git push`、未强推），合并后主分支 HEAD 为 `24f7e64`（本次 handover 记录随后以独立 docs 提交落库）。
  - **三端构建与全量测试**：`server` `tsc` 构建通过、`node --test tests/*.test.mjs` **40/40 全部通过**；`client` `tsc --noEmit` 零错误、Vite 生产打包成功；`extension` `tsc --noEmit` 零错误、MV3 三入口生产构建成功、`node --test` **28/28 全部通过**。
  - **文案验证与生产发布**：检索 `client/dist`、`extension/dist`、`server/dist` 及三端源码确认已不存在「一鱼多吃」「库内捞人」等旧文案；已以 `SIGTERM` 优雅停止 3888 端口旧进程并以独立会话（`PPID=1`）重启 `NODE_ENV=production node server/dist/index.js`（监听 `127.0.0.1:3888`），`GET /` 与 `GET /api/health`（`ok/dbOk/fts5Ok` 全 `true`）均返回 HTTP 200，日志 `/tmp/tuimao-workbench.log` 无报错。
- **全面体检审计修复三分支合并与本地生产发布（2026-12-20）**：
  - **本地 `main` 合并**：确认工作区干净且当前 HEAD 为 `d1a075e`，三条审计分支均以 `d1a075e` 为共同基点且改动目录互不重叠（`server/`、`client/`、`extension/`）：先将 `Leolu20849/audit-server`（`1c21efd`）以 `--ff-only` 快进合并，再以普通 merge 无冲突合并 `Leolu20849/audit-client`（`6c3d547`，合并提交 `e341425`）与 `Leolu20849/audit-extension`（`e1eb506`，合并提交 `f4b6727`），严格未执行 `git push`、未强推；合并后主分支 HEAD 为 `f4b6727`（本次 handover 记录随后以独立 docs 提交落库）。
  - **审计修复范围**：`server` 加固接口入参校验、上传处理、LLM/匹配/通知等逻辑并新增 `server/tests/hardening.test.mjs`（全量测试扩展至 **45/45**）；`client` 修复请求竞态、流式清理、错误态与交互健壮性；`extension` 加固 API 契约解析、雷达竞态与 SPA 状态并补充 `tests/spa.test.ts`、`tests/workflow.test.ts`（全量测试扩展至 **33/33**）。
  - **三端构建与全量验证**：`server` `npm run build` 通过、`npm test` **45/45 全部通过**；`client` `npx tsc --noEmit` 零错误、`npx vite build` 生产构建成功；`extension` `npm run typecheck` 零错误、`npm test` **33/33 全部通过**、`npm run build` 产出完整 MV3 产物（`manifest.json`、`background.js`、`content.js`、`sidepanel.html`、`assets/`、`icons/`）。
  - **文案验证与生产发布**：检索三端源码与构建产物确认无「一鱼多吃」「库内捞人」旧文案；已以 `SIGTERM` 优雅停止 3888 端口旧进程并以独立会话重启 `NODE_ENV=production node server/dist/index.js`（监听 `127.0.0.1:3888`），`GET /` 与 `GET /api/health`（`ok/dbOk/fts5Ok` 全 `true`）均返回 HTTP 200，日志 `/tmp/tuimao-workbench.log` 无报错。
- **标准岗位表优化、简历工作/项目经历、三站点插件修复与全面代码审计加固（分支 `Leolu20849/brill`，2026-12-21）**：
  - **标准岗位展示、新建表单与 Excel 模板（`8fa7d08`、`13a06e9`）**：按《岗位详情》标准表补齐直属单位、岗位名称、职位层级、业务领域、省份/城市、学历、年龄上下限、需求人数等字段，新增 `/api/demands/import/template` 标准模板下载、新专项单选 `talent_type`（`CC/BSH/应届博士/卓越工程师`）与职位单条/批量软删除（`POST /api/demands/batch-delete`）。
  - **简历工作/项目经历与截断提示（`babcf49`、`1d266cd`）**：支持多段 `work_experience`/`project_experience` AI 提取、多页扫描 PDF（最多 4 页）、博士后统一迁出教育经历并幂等迁入工作经历、详情页展示与编辑、报告导出及 `maxTokens=16384`/`timeoutMs=240s` 截断明确报错。
  - **浏览器插件三站点识别修复（`630db55`、`3d2e772`）**：修复领英全英文连字符姓名与现代 DOM/标题/正文兜底，补齐猎聘/BOSS 姓名与当前公司/职位选择器、无空格中文公司职位拆分及正文标签兜底。
  - **全量审计 Bug 一次性修复与回归测试加固**：
    - 插件端：修复 `querySectionItemTexts` 仅在锚点无命中（`results.length === 0`）时才执行回退，并移除领英全局 `li.pvs-list__paged-list-item`/`li.artdeco-list__item` 回退选择器防经历与教育跨区污染；加固 `parseCompanyTitleBlock` 与 `extractFirstExperienceFromText` 优先拆分首行同排公司+职位、过滤行业/人数/地点/职责描述行并避免误拆 `Microsoft Research`/`中科院自动化研究所` 等科研机构；移除猎聘/BOSS 过宽的 `user-name`/`h1` 姓名选择器并在 `isNonPersonName` 过滤岗位/机构名；领英正文姓名兜底兼容 `Guido van Rossum` 等小写介词姓氏（扩展单测至 **40/40**）。
    - 职位与匹配端：修复 Excel `upsert` 漏检 `min_age`/`max_age`/`min_degree` 单独变更且优先采用显式列值；标准表支持向下继承缺省 `direct_unit` 且无优先级列默认「重点关注」；新增 `min_age > max_age` 交叉校验；人才库 `TALENT_TYPE_OPTIONS` 与简历解析 Prompt 补齐「卓越工程师」；`computeLocalKeywordScore` 与「岗找人」匹配同步纳入岗位新字段与候选人工作/项目经历。
    - 简历与脱敏端：`llm.ts` 同步识别 Anthropic `stop_reason: 'max_tokens'` 与 OpenAI `finish_reason: 'length'` 截断并打日志报错；`reportExport.ts` 盲推脱敏扩展至全部 `work_experience` 过往任职公司；前端「新建候选人」弹窗补齐工作/项目经历录入（服务端单测 **56/56** 全部通过）。
  - **三端构建与本地生产发布**：`server`（`tsc` + 56/56）、`client`（`tsc --noEmit` + Vite 生产打包）、`extension`（`tsc --noEmit` + 40/40 + MV3 三入口构建）全部通过，合入 `/Users/a1-6/Projects/腿毛工作台` 本地 `main`（未推送远程）并启动 `http://127.0.0.1:3888` 验证 `/api/health` 与首页均 200 正常。
  - **Whisper / ASR 前端入口暂时隐藏**：新增 `client/src/lib/features.ts`（`ENABLE_WHISPER_FEATURES = false`），在设置页「扩展与工具」与候选人详情抽屉中隐藏电话录音转写（Whisper / ASR）面板并跳过 `/api/settings/asr-status` 探测请求，保留后端接口与历史录音时间轴展示以便后续随时开启。
  - **人才库列表单条删除与批量删除**：后端新增 `POST /api/candidates/batch-delete`（单事务批量软删除并同步 FTS 索引，含回归测试，全量服务端测试增至 **57/57**），前端 `CandidatesPage` 列表每行补齐删除按钮、底部浮动批量栏新增「批量删除」（移入回收站，可随时恢复）。
- **职位管理最新双表导入/一键导出与中智 CIIC 标准推荐报告模板（2026-12-22）**：
  - **职位管理表头优化与双向 Excel 闭环**：对照《岗位需求表头.xlsx》（专项 14 列 / 非专项 12 列），在 `demands` 表向后兼容新增 `demand_year`（所属年份）、`job_responsibilities`（职责描述）、`salary_text`（岗位薪酬）、`hard_requirements_text`（硬性要求原文）4 列并同步 FTS5 索引；`VALID_DEMAND_TALENT_TYPES` 细化升级为 `BSH`、`CC青年`、`CC创新`、`应届博士`、`卓越工程师`（兼容历史 `CC`）；重构 `GET /api/demands/import/template` 生成「专项 / 非专项」标准双 Sheet 模板；新增 `GET /api/demands/export` 一键导出全部/筛选岗位为标准双 Sheet Excel（与导入模板列顺序 100% 一致，支持 Round-Trip 修改后再导入）；前端 `DemandsPage` 新增「一键导出 Excel」按钮并同步更新新建/编辑表单与详情抽屉字段。
  - **中智 CIIC 标准推荐候选人报告模板与后台生成保护**：清洗并内置官方母版 `server/assets/ciic-template.docx`（100% 保留 CIIC Logo 页眉、商业资料标注、CIIC 大水印、蓝色双线边框与中智页脚地址/页码，已于 `.gitignore` 放行且零个人隐私）；在 `report_templates` 预置 `builtin_ciic`（`中智 CIIC 标准推荐候选人报告`）并自动设为默认模板；升级 `matcher.ts` `buildReportPrompt` 与 `reportExport.ts` `renderCiicDocx`，支持按中智官方结构一键生成与像素级原版 Word 导出（文件名遵循 `{姓名}{Ref}_{方向}_中智CIIC推荐报告.docx`，同时严格支持盲推脱敏与 `no_ai_comment` 原始自评红线）；新增全局 `client/src/components/ReportTaskContext.tsx` 挂载于 `App.tsx`，在匹配页弹窗与人才详情抽屉双入口均支持**关弹窗/切页面后后台继续流式生成、结果自动缓存（关联推荐记录自动落盘归档）、侧边栏进度条提醒与手动「取消生成」真中止**。
  - **BOSS 直聘工作经历识别深度修复（`extension`）**：修复了 5 处 BOSS 招聘端真实排版导致工作经历识别失败的根因——① `parsers.ts` `parseSingleExperienceItem` 修复日期独占首行（`2021.03-至今\n公司\n职位`）时 `headerLines` 为空导致整段经历被丢弃的致命 Bug；② `parseWorkExperienceFromText` 自动识别日期前置时间轴布局，不再错误向前跨段偷行；③ `WORK_SECTION_HEADING_RE` 兼容 `工作经历（共3段）`、`工作经历 5年`、`最近工作经历` 等带后缀标题；④ `extractor.ts` 新增同源 `iframe` 安全穿透（兼容 BOSS 推荐牛人/搜索牛人 `recommendFrame` 等 iframe 简历弹窗）；⑤ `boss.ts` 扩充新版时间轴选择器并新增「工作经历」章节标题 DOM 锚点提取兜底；扩展插件单测至 **46/46 全部通过**并重建 `extension/dist`。
  - **验证与发布**：新增 `server/tests/demand-excel-ciic-report.test.mjs`，全量服务端测试 **59/59 全部通过**，插件测试 **46/46 全部通过**，前后端生产构建零错误零警告，已重启 `http://127.0.0.1:3888` 生产服务并通过健康检查与新接口实测。

## 5. 下一步待办 / 可选扩展
- 前往 Chrome `chrome://extensions/` 点击刷新图标加载最新 `/Users/a1-6/Projects/腿毛工作台/extension/dist`（如尚未加载则加载该解压目录），并从设置页复制配对 Token 完成日常试用验收。
- 本地试用验收满意、待主人明确确认后再将本地 `main` 推送至 `origin/main`。
- 如需离线电话录音转写，可在 Mac Mini 安装 `mlx-whisper`（`brew install pipx && pipx install mlx-whisper`）或在设置页配置云端 Whisper 兼容接口。
