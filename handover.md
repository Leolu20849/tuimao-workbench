# 腿毛工作台 · 项目交接文档 (Handover)

> 最后更新：2026-12-18 21:35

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
  - `server/src/db/database.ts`：Schema 初始化与默认模型预设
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
- **SQLite 零编译方案**：利用本机 Node v26 内置的 `node:sqlite` (`DatabaseSync`)，彻底避免 `better-sqlite3` 在新版 Node 下的原生 C++ 编译问题。
- **推理模型 JSON 稳定性**：`llm.ts` 内置 `<think>...</think>` 清洗与多层 JSON 边界提取，兼容 MiniMax-M2.5 / DeepSeek-R1 等带思考过程的模型。
- **保密与红线保护**：解析台账与需求时自动抽取 `is_confidential`（保密/脱敏/禁转发）与 `no_ai_comment`（评述不可 AI），并在匹配卡片、破冰话术、推荐报告中自动触发脱敏或留白警告。

## 5. 下一步待办 / 可选扩展
- 用户填入 MiniMax API Key 并实测导入完整 Excel 台账与真实 PDF 简历。
- 如后续需要导出“按客户定制格式（如 6 页内 Word 模板）”的推荐报告 `.docx` 文件，可在 `matcher.ts` 基础上扩展 `docx` 导出器。
