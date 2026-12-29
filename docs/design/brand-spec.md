# catendar 界面延展依据

本次属于现有界面的 Extension / Preserve。视觉方案由 OpenRouter Claude Opus 5.5 生成，实施以 [graph-kanban-ui.md](graph-kanban-ui.md) 为准。

- Logo：使用现有 [catendar.png](../../frontend/public/catendar.png)，保留现有工具栏品牌及原生窗口操作区域。
- 现有界面参考：[每日看板](../daily-board.png)。Trash 位于工作区右下角。
- 样式来源：[main.css](../../frontend/src/styles/main.css)；明暗背景、文字、边框、主色、焦点及阴影统一使用已有 CSS 变量。
- 字体：沿用 Avenir Next、Segoe UI Variable、PingFang SC、Microsoft YaHei UI 字体栈；正文基础字号为现有 14px，不新增网络字体。
- 明暗主色：浅色 `#7663b5`，深色 `#b3a2df`；保持低饱和暖灰界面及任务颜色表达。
- 现有 Board 卡片的描述、结果、截止日期、阶段操作和优先级层级属于保留项。HTML 稿中的简化示例卡片只说明新功能的位置和交互，不替代实际任务卡组件。
- 新增动效仅用于视图切换、面板、投放和恢复反馈，使用 150–240ms 的 CSS 过渡，响应 `prefers-reduced-motion`。
- HTML 设计稿明确标注 sample tasks；示例任务与运行模拟不进入正式应用。

Codex 审阅对设计稿做了有限修正：保留小窗口与快捷键约定，使用真实 Logo 和现有图标语言，修正隐藏按钮的展示规则、当前日期及取消文案；不引入对话历史或产品版本概念。
