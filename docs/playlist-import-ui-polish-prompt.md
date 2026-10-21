# 任务：美化「歌单导入」复核面板

你接手的是 OPP（Tauri 2 + React 19 + TypeScript）里一个已完工的功能，功能正确、有 26 项测试保护，  
但**视觉质量不过关**。你的任务只有一件事：把它做得像这个应用里其他页面一样精致。  
**不要改功能、不要改状态机、不要动数据流。**

---

## 一、先看这些文件

| 文件                                                      | 职责                               | 你要动的                            |
| ------------------------------------------------------- | -------------------------------- | ------------------------------- |
| `src/features/online-beatmaps/playlistImport.css`       | 面板全部样式（约 330 行）                  | ✅ 主要战场                          |
| `src/features/online-beatmaps/PlaylistImportDialog.tsx` | 面板结构（约 220 行）                    | ✅ 允许调整 DOM 结构与 class，**不允许改逻辑** |
| `src/features/online-beatmaps/playlistImportModel.ts`   | 纯状态逻辑                            | ❌ 一个字都别动                        |
| `src/features/online-beatmaps/usePlaylistImport.ts`     | 搜索编排                             | ❌ 别动                            |
| `src/features/online-beatmaps/onlineStage.css`          | 同目录的基础样式，`.online-dialog` 等类在此定义 | 👀 只读，用于对齐风格                    |

跑起来看：

```bash
pnpm tauri dev      # 左侧栏 → 在线谱面 → 右上角「歌单导入」
```

无需登录也能看到界面；匹配需要登录 osu! 账号。若只想看布局，粘贴任意几行文本即可。

---

## 二、必须修复的具体问题（按严重程度）

### 1. 长文本把布局撑爆（最严重）

搜索失败时，错误信息里带有完整请求 URL：

```
error sending request for url (https://osu.ppy.sh/api/v2/beatmapsets/search?q=title%3D%22...&m=0&s=ranked...)
```

这是一条**不换行的超长字符串**，它会把 grid 的中间列撑开，右侧「重试/排除」按钮被挤到视口外，  
整行文字挤成一条竖线，完全无法阅读。

已做：`.pl-error` 加了 `overflow-wrap: anywhere` + 两行截断。  
**你要做**：验证在 900px / 700px 宽度下都不破版；确认被截断时有 `title` 属性可看全文（目前没有，  
需要加上或改成点击展开）。

### 2. 右侧控件高度与基线不齐

同一行里 `select`（换选下拉）与三个图标按钮，默认高度不同、垂直中心不齐，看起来像随手摆放。

已做：`.pl-actions` 内统一 `height: 32px`。**你要做**：验证 `select` 文本截断时不影响高度；  
图标在 32px 容器里视觉居中（不是简单的几何居中，必要时微调 padding）。

### 3. 网格列宽分配不合理

当前列定义（`.pl-row`）：

```css
grid-template-columns: 26px minmax(150px, 1fr) minmax(230px, 1.5fr) auto;
```

问题：中间"匹配结果"列比左侧"歌单原条目"列宽很多，但内容长度常常反过来——  
原条目可能很长（`ΩΩPARTS - かめらあ / 某位客串艺人`），匹配结果却很短。  
结果是左侧被截断成 `ΩΩPAR…`，右侧留一堆空白。

**你要做**：重新考虑列宽策略。允许改成两行布局（原条目一行、匹配结果一行 + 右侧操作悬浮），  
只要能读、能扫。**不要**为了对齐牺牲可读性。

### 4. 状态色语义混乱

「已匹配」用绿色、「未找到」用黄色、「搜索失败」用红色——但同一行里，  
状态标签是彩色的，下面的错误文字也是红色的，右侧按钮却是中性的。三种强调等级同时出现，  
用户不知道先看哪。

**你要做**：建立清晰的层级——状态标签是"结果"，错误详情是"解释"（应该更弱），  
操作按钮是"动作"。颜色只用来标结果，不要三段都抢。

### 5. 空状态与加载态

- 未开始：`还没有解析任何曲目。粘贴链接或列表后点「解析并匹配」。`
- 筛选后为空：`当前筛选下没有曲目。`
- 搜索中每行的状态是「搜索中」+ 旋转图标

**你要做**：让这三种状态看起来像"设计过的空状态"，而不是一句灰色文字。

---

## 三、视觉规范（必须遵守）

### 颜色

面板自动继承 `.online-dialog` 的外观，**只允许用变量，不要写死颜色**：

```css
var(--online-line)       /* 边框，深浅主题自动切换 */
var(--surface-panel)     /* 面板底色 */
var(--text)              /* 主文字 */
var(--text-muted)        /* 次要文字 */
var(--theme-primary)     /* 主色 */
var(--theme-primary-light)
```

例外：状态语义色目前是写死的（`#6ee7b7` / `#fbbf24` / `#f87171`），  
**浅色主题下需要单独检查对比度**（`playlistImport.css` 末尾已有  
`:root[data-theme-mode="light"]` 覆盖块，往那里加）。

### 尺寸

- 面板宽 `min(980px, calc(100vw - 36px))`，高 `max-height: 92vh`
- 行内控件高度 32px
- 卡片式圆角：8px（小元素）/ 12px（面板）
- 字号：正文 13px，次要 11px，**不要小于 11px**

### 必须保留

- `aria-label` / `aria-pressed` / `role="status"` / `role="alert"` 等可访问性属性
- `data-status` / `data-skipped` / `data-active` 等状态属性（逻辑和测试依赖它们）
- `@media (prefers-reduced-motion: reduce)` 下动画归零
- 浅色主题（`[data-theme-mode="light"]`）可读

---

## 四、硬约束（违反任何一条即视为失败）

1. **不改变任何交互行为**：筛选五档、换选下拉、排除开关、试听、提交，行为必须一模一样。
2. **不修改** `playlistImportModel.ts` / `usePlaylistImport.ts` / `playlistModel.ts`。
3. **不新增依赖**（不要装 UI 库、不要引入 Tailwind 之外的样式方案）。
4. **不改文案语义**：可以改措辞让它更清楚，但不能改变信息（比如不能把「未找到」和「搜索失败」合并）。
5. **不碰其他页面**：只改这两个文件 + 必要时在 `playlistImport.css` 加样式。

---

## 五、验收（必须全部通过）

```bash
pnpm lint                          # max-warnings 0
pnpm exec tsc --noEmit
pnpm test                          # 403 项，一个都不能红
```

测试里有几条直接断言 UI：

- `filters the review list down to a single kind of result`
- `previews the selected beatmap and marks the row as playing`
- `keeps the review list when the panel is closed and reopened`

它们按 `aria-label` 和文本查元素。**改 DOM 结构时如果动了 aria-label，  
测试会红——那就说明你改坏了可访问性，不是测试过时。**

### 自查清单

- [ ] 900px、760px、640px 三个宽度下都不出现横向滚动
- [ ] 造一条超长错误信息（可临时把 URL 改长），确认不破版
- [ ] 深浅两个主题下，三种状态色都能分辨
- [ ] 键盘 Tab 能走完：输入框 → 解析 → 筛选按钮 → 每行的下拉/按钮
- [ ] 关闭再打开面板，布局不塌
- [ ] 窄窗口下下拉框不把按钮挤出去

---

## 六、交付

1. 只提交改动（`playlistImport.css` / `PlaylistImportDialog.tsx`）。
2. 提交信息说明**改了什么视觉问题**，不要写"优化样式"这种废话。
3. 如果某条问题你判断不该按上面的方式修，先说明理由再动手——需求方更怕"看起来改了"而不是"改对了"。
