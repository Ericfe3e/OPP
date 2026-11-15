# 任务：给谱面导入流程增加模式（ruleset）筛选

> 这是一份可直接执行的任务说明。项目为 OPP（Tauri 2 + React 19 + TypeScript + Rust），
> 工作目录即仓库根目录，分支现状见 `git log --oneline -3`。

## 一、背景

OPP 的收藏夹与歌单都按「难度（beatmap）」粒度保存条目，条目上带 `ruleset` 字段
（`osu` / `taiko` / `fruits` / `mania`）。当前所有「导入 / 补齐」流程都不区分模式：
一个收藏夹里同时存在 osu! 与 mania 难度时，点一次补齐会把四种模式的缺失谱面全部拉下来。

需求是给这些流程一个模式范围，让用户只处理自己玩的那几种。

## 二、要改的入口

按优先级从高到低，三处都要覆盖：

1. **收藏夹页的补齐流程**
   - `src/features/collections/CollectionsPage.tsx`
   - 关键函数：`downloadFoldersToGame`、`downloadMissingBeatmapsToGame`、`writeWithAutoDownload`
   - 这条链路最终调用后端 `get_collection_download_items` 与 `install_collection_downloads`
2. **歌单导入的写入阶段**
   - `src/features/online-beatmaps/PlaylistImportPage.tsx`（底部「加入收藏夹」）
   - 候选在 `src/features/online-beatmaps/usePlaylistImport.ts` 里累积，每行都有谱面集的模式信息
3. **曲包 / 分享码导入**
   - `CollectionsPage.tsx` 的 `importArchive`、`confirmImport`
   - 只筛选「补齐缺失谱面」这一步，导入收藏夹条目本身不受模式限制

## 三、交互要求

- **控件形态**：分段多选（4 个模式各一个可切换项），标签直接用
  `src/shared/lib/format.ts` 里已有的 `rulesetLabels`（`osu!` / `taiko` / `catch` / `mania`）。
  视觉参考项目里已有的分段控件：`src/features/collections/CollectionExplorer.tsx` 的
  `collection-browser-toolbar`，以及 `CollectionsPage.tsx` 里 Radix Dialog 的
  `collection-modal` 表单排布。不要新造一套按钮样式。
- **默认值**：四项全选。默认行为必须与现在一致，避免用户升级后突然少导了谱面。
- **持久化**：写入 `localStorage["opp.import-rulesets"]`（JSON 字符串数组）。
  **不要**复用或改写 `ModeContext` 的 `opp.global-ruleset`——那是全局浏览模式，
  两者语义不同（第 3 节：`src/app/ModeContext.tsx`）。
- **空选择**：四项全部取消时，主按钮禁用，并显示「请至少选择一种模式」。
- **筛选结果为空**：例如所选模式下没有任何缺失谱面，提示「所选模式下没有需要补齐的谱面」，
  不要静默跳到成功。

## 四、实现要点

### 4.1 过滤逻辑必须是纯函数 + 单测

新建 `src/features/collections/importRuleset.ts`：

```ts
import type { CollectionEntry, Ruleset } from "../../shared/types/osu";

/** 按模式筛选条目；ruleset 为 null 的条目一律保留（老数据无法判定，不能误删）。 */
export function filterEntriesByRuleset(
  entries: CollectionEntry[],
  rulesets: Ruleset[],
): CollectionEntry[] { /* ... */ }
```

单测 `src/features/collections/importRuleset.test.ts` 至少覆盖：

- `ruleset === null` 的条目在选择任意子集时都保留；
- 选中单一模式只返回该模式 + null；
- 空数组返回空结果（由上层禁用按钮，不在这里兜底）。

若歌单侧需要同样的筛选（候选结构是 `PlaylistImportRow` 而不是 `CollectionEntry`），
把判据抽成 `matchesRuleset(value: Ruleset | null, selected: Ruleset[])`，
两边各自映射到它，避免复制两份比较逻辑。

### 4.2 不要改后端契约

`get_collection_download_items`、`install_collection_downloads` 的参数与返回结构
（`CollectionDownloadItem`、`CollectionInstallResult`）保持不动。筛选在前端完成，
把过滤后的子集传给现有命令即可。

除非出现「后端必须知道模式才能决定下载镜像」的硬性理由——当前不存在。

### 4.3 状态与组件边界

- 把「选中的模式集合」放在页面级 state，与已有 `busy` / `notice` 同级；
- 复用 `src/app/ModeContext.tsx` 的读写范式（`useState` 惰性初始化 + 写入时同步 localStorage），
  但 key 用 `opp.import-rulesets`；
- 不要用 `useEffect` 同步 state（项目 ESLint 规则 `react-hooks/set-state-in-effect` 会报错，
  React Compiler 已启用）。

## 五、验收标准

1. `npx tsc --noEmit` 无错误；
2. `pnpm lint`（`--max-warnings 0`）通过；
3. `pnpm test` 全绿，新增单测至少 3 条；
4. `pnpm build` 通过；
5. 手动检查：默认全选时行为与改动前完全一致；取消 mania 后补齐只下载非 mania 难度；
6. 不改动任何 Tauri 命令名或序列化字段。

## 六、明确不要做的事

- 不要改全局规则集（`ModeContext`）的语义；
- 不要在收藏夹条目里写入或修改 `ruleset` 字段；
- 不要为这个需求新增后端命令；
- 不要把筛选逻辑写在 JSX 里或散落在多个 `useMemo` 中。
