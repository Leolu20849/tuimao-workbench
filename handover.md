# 腿毛工作台 · 项目交接文档 (Handover)

> 最后更新：2026-12-19 16:25

## 1. 项目背景与目标
专为央国企高层次人才引进（海外引才专项 CC / BSH / 应届博士 + 非专项高端社招）个人猎头打造的 **100% 本地化部署 AI 工作台**，运行于 Mac Mini，实现：
- 客户需求台账（非专项 / 新专项）统一归档、Excel 一键导入、附件文档 AI 提炼与保密红线标红
- 人才库 8 大核心字段（跟进状态、最高学历、毕业院校、QS/985/211 院校属性、工作年限、性别、年龄、期望薪酬区间）及专项字段追踪
- 简历多模态批量解析与院校属性自动打标
- 微信沟通截图/文字 `Cmd+V` 粘贴自动更新跟进进度
- 双层人岗匹配引擎（硬门槛确定性校验 + AI 语义深度匹配，支持“一鱼多吃”人找岗 & “库内捞人”岗找人）
- 每日 50 条寻访消息打卡（BOSS/猎聘/领英）、重点缺口岗位联动提醒、macOS 原生桌面通知、全流程工作量转化漏斗
- AI 破冰话术（自动保密脱敏）与候选人推荐报告（自动遵守“评述不可 AI”红线）
- 多模型厂商配置中心（内置 MiniMax 国内/国际站、Gemini、DeepSeek、通义千问、OpenAI 及自定义中转）

## 2. 技术栈与文件结构
- **后端**：Node.js v26 (`node:sqlite` 原生零编译 SQLite) + Express 5 + TypeScript + `xlsx` + `mammoth` + `pdf-parse` + `multer`
- **前端**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Lucide Icons（支持 PWA 安装为独立桌面应用）
- **核心目录**：
  - `start.command`：Mac 双击启动器（自动启动并打开浏览器 `http://127.0.0.1:3888`）
  - `data/workbench.db`：本地 SQLite 数据库（已加入 `.gitignore`，100% 本地存储）
  - `data/uploads/`：原始简历、客户 JD 附件与微信截图存档
  - `server/src/db/database.ts`：Schema 初始化、向后兼容列迁移（`min_overseas_years` / `birth_year` / `education_history` / `deleted_at` / `maimai_count` / `wechat_count`）、FTS5 虚拟表（`candidates_fts` / `demands_fts` 中文 2-gram 预处理同步）、`embeddings` / `match_alerts` / `follow_up_tasks` 建表、历史院校标签刷新与 `extension_token` 自动初始化
  - `server/src/app.ts`：Express 应用工厂、本地白名单 CORS 跨站护栏与 `/api/extension/*` 受控 `chrome-extension://*` 放行策略
  - `server/src/services/search.ts`：SQLite FTS5 中文 2-gram 全文检索 + OpenAI/Ollama 兼容 Embedding 向量余弦相似度混合检索引擎、自然语言搜人解析（LLM + 本地正则降级）与一键索引重建
  - `server/src/services/taskEngine.ts`：猎头每日动作规则引擎（已推荐超期自动催反馈 `client_nudge`、重点需求停滞告警 `stale_demand`、高优到期任务 macOS 通知联动）
  - `server/src/routes/tasks.ts`：`follow_up_tasks` 完整 REST API（含完成自动写跟进记录、一键延后与分桶查询）
  - `server/src/routes/extension.ts`：Chrome 伴侣插件后端契约（`X-Workbench-Token` 鉴权、`/ping`、`/radar` 毫秒级查重/防撞单/Top 3 岗位雷达、`/capture` 三模式采集与自动打卡 `+1`、`/outreach` 保密脱敏破冰话术）
  - `server/src/services/dedup.ts`：候选人多因子查重（手机/邮箱/微信高置信 + 姓名/院校/公司疑似）、无损合并更新与 180 天同公司/同集团防撞单校验
  - `server/src/services/backup.ts`：基于 SQLite 原生 `VACUUM INTO` 的每日一致性热备份（默认保留 14 份）与孤立临时文件清理
  - `server/tests/`：基于 Node 原生 `node:test` 的核心规则单元测试、P0 API 集成测试与 Phase 2A 全链路测试套件（`npm test`）
  - `server/src/db/seed.ts`：初始台账与示例候选人脚本
  - `server/src/services/llm.ts`：统一多模型网关（OpenAI 兼容协议 + Anthropic Claude 原生协议，自动剥离 `<think>` 推理标签）
  - `server/src/services/universities.ts`：内置 QS50/QS100/QS200/C9/985/211/海外高校权威打标库
  - `server/src/services/parser.ts`：Excel 双表台账解析器（含合并单元格展开与 CC/BSH/博士复选框识别）+ PDF/Word/图片多模态解析器
  - `server/src/services/matcher.ts`：双层人岗匹配引擎 + 破冰话术 + 推荐报告生成器
  - `server/src/services/notifier.ts`：macOS `osascript` 原生系统定时提醒服务
  - `client/src/pages/`：5 大核心页面（`DashboardPage`、`DemandsPage`、`CandidatesPage`、`MatchingPage`、`SettingsPage`）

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
   - 进入「客户需求台账」→ 点击「导入 Excel 台账」直接上传你现有的完整 Excel 文件。
   - 进入「人才库」→ 点击「批量上传 / 解析简历」拖入 PDF/Word/图片简历即可开始「一鱼多吃」匹配。

## 4. 关键决策与避坑记录
- **SQLite 零编译方案**：利用本机 Node v26 内置的 `node:sqlite` (`DatabaseSync`)，彻底避免 `better-sqlite3` 在新版 Node 下的原生 C++ 编译问题。注意 `node:sqlite` 禁用双引号字符串字面量，SQL 常量一律使用单引号 `''`。
- **推理模型 JSON 稳定性**：`llm.ts` 内置 `<think>...</think>` 清洗与多层 JSON 边界提取，兼容 MiniMax-M2.5 / DeepSeek-R1 等带思考过程的模型。
- **保密与红线保护**：解析台账与需求时自动抽取 `is_confidential`（保密/脱敏/禁转发）与 `no_ai_comment`（评述不可 AI），并在匹配卡片、破冰话术、推荐报告中自动触发脱敏或留白警告。
- **P0 核心修复与闭环补齐（分支 `Leolu20849/p0-fixes`）**：
  - **P0-1 查重与防撞单**：新增 `POST /api/candidates/dedup-check`、建档/批量简历查重策略（`warn/merge/skip/create`）与无损合并更新（保留历史跟进与推荐）；新增 `GET /api/matching/conflict-check` 及推荐前同需求/同公司/同集团防撞单预警弹窗。
  - **P0-2 召回排序与中文分词**：修复 `matcher.ts` 人找岗/岗找人截断前未按 `localScore DESC` 排序的漏召回 Bug；默认排除已推荐/已淘汰与软删除记录；升级 `computeLocalKeywordScore` 支持英文词 + 中文 2-gram + 领域短语混合打分。
  - **P0-3 院校打标与硬门槛**：`universities.ts` 按分隔符逐段独立判定国内 C9/985/211 与 `海外高校`，英文短缩写改为词边界正则防误伤 `Smith`/`Summit`/`南通大学`，补充国内简称；`evaluateHardRules` 拆开院校 `if/else if` 短路链并新增 `overseas_years` 与 `location` 校验；消除 `parser.ts` 年份硬编码，新增 `birth_year` 与 `education_history`。
  - **P0-4 编辑闭环与报告留档**：需求和候选人详情抽屉均补全编辑/保存/取消闭环，候选人抽屉补齐联系方式（一键复制）、城市、技能、专项类型、本硕博教育经历、出生年份与顾问备注；推荐报告支持在线编辑并持久化写入 `recommendations.report_content`。
  - **P0-5 安全与数据一致性**：收紧 CORS 白名单并为 `/api` 和 `/uploads` 增加跨站拦截；修复 `PUT /api/demands/:id` 切换优先级覆写人工硬规则；删除附件立即重算 `doc_summary`；微信 `imageDataUrl` 落盘至 `data/uploads/screenshots/` 并在时间轴支持缩略图与大图预览；需求与候选人支持软删除与回收站恢复；新增每日 SQLite `VACUUM INTO` 自动热备份与设置页一键快照。
- **Phase 2A 核心能力落地（分支 `Leolu20849/phase2a-core`）**：
  - **混合检索引擎 & 自然语言搜人 & 后台预匹配**：新增 `candidates_fts` / `demands_fts`（中文 2-gram + 英文词项预处理，增删改/软删除/恢复自动同步）、`embeddings`（`Float32Array` BLOB 存储，支持本地 Ollama `bge-m3` / OpenAI 兼容接口，未配置或异常时优雅降级为 FTS5 本地混合打分）与 `match_alerts`；升级 `matcher.ts` 召回池融合 FTS5 + 向量相似度 + 硬门槛；新增 `POST /api/candidates/nl-search` 与 `CandidatesPage` AI 自然语言搜人栏（支持可微调解析条件标签）；候选人建档/重点需求创建异步写入 `>=80` 分 Top 3 预警并在侧边栏/作战台/匹配页展示未读红点。
  - **猎头每日动作引擎（Call List）**：新增 `follow_up_tasks` 与 `/api/tasks` REST API，作战台新增「今日待办动作流（Call List）」卡片（已逾期/今日必做/即将到期、一键完成记跟进/延后/忽略/新建）；服务端自动扫描「已推荐超 3 天催反馈」与「重点关注需求超 `stale_demand_days` 天停滞告警」（`source_key` 防重复），高优到期任务联动 macOS 系统通知并加固 `osascript` AppleScript 字符串转义；微信 AI 解析新增 `suggested_task` 与确认框一键勾选创建待办；打卡渠道扩展支持脉脉与微信/转介绍。
  - **Chrome 伴侣插件后端契约**：`app_settings` 首次启动自动生成 32 字节 hex `extension_token`，设置页新增「Chrome 伴侣插件配对」卡片（遮罩展示/一键复制/重新生成）；`app.ts` 仅对 `/api/extension/*` 放行 `chrome-extension://*` CORS 预检与请求，仍严格 403 拒绝恶意外部网页 Origin 与插件越权访问其他 `/api/*`；实现 `/api/extension/ping`、`/radar`（绿/黄/红灯 + 180 天撞单 + `<100ms` 零 LLM Top 3 岗位匹配）、`/capture`（`structured`/`text`/`screenshot` + P0 查重合并 + 自动打卡 `+1` + 可选话术生成）、`/outreach`（自动保密脱敏）。

## 5. 下一步待办 / 可选扩展
- 将 `Leolu20849/phase2a-core` 与并行开发的 `Leolu20849/phase2b-extension`（Chrome MV3 伴侣插件）联调测试并合并发布。
- 后续按审查报告推进：全局 Pipeline 推荐看板、扫描 PDF 转图 / `.doc` 解析及 Word `.docx` 定制模板导出。
