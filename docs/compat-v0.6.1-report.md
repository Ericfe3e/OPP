# v0.6.1 同步与兼容性检查报告

**日期**：2026-11-15
**对象**：`upstream/main`（v0.6.1）与本项目 feature 分支 `feat/netease-playlist-import`

---

## 一、同步结果

| 项 | 值 |
| --- | --- |
| 本地 `main` | `0fd7eef` → `e3e3796`（v0.6.1），快进合并，无冲突 |
| 上游新增提交 | 18 个 |
| 上游改动规模 | 405 个文件，+23 757 / −7 696 行 |
| 回退点 | `backup/playlist-import-pre-v061`（旧 feature 分支末态 `7a488a1`） |

上游这批提交里有 5 个直接改写了我们踩过坑的区域，是本次兼容性问题的根源：

| 提交 | 内容 | 与本项目的关系 |
| --- | --- | --- |
| `95ccd72` | lazer 收藏夹本地直读 `client.realm`，**移除外部 CollectionManager 依赖** | 我方 `adapter.rs`（shim）随之消失 |
| `484f752` | 接入 osu!Collector 收藏集合浏览与一键导入 | 与「曲包导入收藏夹」功能相邻 |
| `ff78500` | **重做谱面导入 Stable 链路**：OPP 直接解压 `.osz` 进 `Songs`，移除 `open_collection_downloads` | 与我方 `3a35efd`/`8d97e0d` 方案冲突 |
| `75ef900` | collection.db **重名收藏夹合并写回**，修复导入后收藏夹丢失 | 找到我方 `3daba94` 所修问题的真根因 |
| `410e75c` | 合入累积的界面打磨与组件拆分存量 | 收藏夹页重构为 20+ 组件 |

另有 `3a04553` 引入 **React Compiler**（`babel-plugin-react-compiler`），ESLint 规则随之收紧。

---

## 二、冲突面

以旧分叉点 `174b854` 为基准，双方**都改过**的文件共 **61 个**。四处结构性变更导致逐提交 rebase 不可行：

1. **`src/shared/lib/tauri.ts`（1066 行变动）**：拆成 `src/shared/lib/tauri/` 下 27 个域模块 + barrel。我方新增的 `fetchNeteasePlaylist` 必须搬进 `onlineBeatmaps.ts`。
2. **`src/shared/types/osu.ts`**：拆成 `src/shared/types/osu/` 下 16 个模块 + barrel。我方 `NeteasePlaylist` 类型需独立成文件。
3. **`src-tauri/src/features/collections/`**：删除 `adapter.rs`（CollectionManager shim），新增 `lazer.rs`；`downloads.rs` 移除 `open_collection_downloads`。
4. **前端收藏夹页**：`CollectionsPage.tsx` 拆为 `CollectionExplorer` / `CollectionFolderTile` / `CollectionAddDialog` 等；新增 `StableWriteBackWatcher.tsx`。

> 逐提交 rebase 尝试在第一个提交就产生 3 处冲突，且每解决一处都会在下个提交重新出现。**结论：放弃 rebase，改为「v0.6.1 + 只挑独有功能」的策略。**

---

## 三、语义重叠判定（核心结论）

旧分支 26 个提交中，**19 个属于「收藏夹导入/写回链路」**，上游用完整的一套方案重做了同一区域。两套方案并存会导致写回互相覆盖，必须二选一——**采用上游方案**。

| 我方提交 | 上游对应改动 | 判定 | 理由 |
| --- | --- | --- | --- |
| `3a35efd` stable 补齐直接落盘 Songs | `ff78500` 同思路，且加了 `enclosed_name` 防 zip-slip、同前缀已装跳过 | 丢弃 | 被吸收且更完善 |
| `0fbebcb` 落盘环境依赖加固 | `ff78500` | 丢弃 | 同上 |
| `3daba94` 写回前校验 MD5 | `75ef900` 定位到真根因（重名收藏夹让 osu! 解析中断） | 丢弃 | 上游根因修复优于防御式校验 |
| `8d97e0d` 曲包交给用户手动导入 | `ff78500` 相反路线：程序解压 + 退出后自动写回 | 丢弃 | 上游免去手动步骤 |
| `1bf887d` 「外部修改」提示可解 | `StableWriteBackWatcher`：游戏退出自动合并写回 | 丢弃 | 上游直接消除该提示 |
| `637ad88` 七按钮收敛为六 | `410e75c` 组件拆分 + 新 UI | 丢弃 | 工具栏已不存在 |
| `9ad4b40` 工具栏「导出给 stable」 | `StableWriteBackWatcher` 自动写回 | 丢弃 | 语义被覆盖 |
| `11b0a43` 删除写回离场拦截 | 同上 | 丢弃 | 同上 |
| `fc12e12` stable 目标不被文件关联带走 | `ff78500` 重做 `open_beatmap_files` 链路 | 丢弃 | 原调用点已不存在 |
| `547c6a2` 缺失谱面提示指向新按钮名 | UI 已重做 | 丢弃 | 文案上下文消失 |
| `0f5cf71` 下载失败中文说明 | 上游已有「{source} 请求失败（状态码）」 | 丢弃 | 上游已中文化，细分文案非必要 |
| `97569fa` 压缩比检查误判 | 上游重写后**无压缩比检查**（仅 `MAX_ARCHIVE_FILES`） | 丢弃 | 问题在 v0.6.1 不存在 |
| `7907ed7` 部分失败不清空进度 | 下载链路重做 | 丢弃 | 原进度模型已换 |
| `e92761a` 补齐前选下载源/位置/客户端 | 上游重做下载链路 | 丢弃 | 依赖我方独有对话框 |
| `9ec62fe` lazer 导出带谱面 + 批量入口选收藏夹 | 上游无 | **未移植** | 依赖我方 `CollectionPickerDialog` 等独有组件 |
| `6a65eee` `e8e5f4b` 导出给 lazer | 上游无 | **已按导出目录路线重做** | 去掉 `write_lazer_collections`（依赖已删的 shim），保留 `export_lazer_collections` |

### 迁移进新分支的 6 个提交

| 提交 | 内容 | 冲突情况 |
| --- | --- | --- |
| `f092e28` | 网易云歌单后端（`netease_playlist` 模块 + `fetch_netease_playlist` 命令） | 3 处（模块声明 / 两个 barrel） |
| `2a56a71` | 歌单导入完整流程（试听、筛选、难度范围、写入） | 无 |
| `9471381` | 目标收藏夹下拉点不开 | 无 |
| `4a14bca` | 取消 600 次硬上限 → 限流冷却 + 继续导入 | 1 处（文档章节） |
| `f7fb965` | 路由页化 + P1（切页丢状态）/ P2（搜索中可写入）修复 | 无 |
| `07ef7bb` | E2E 报告状态标注 | 无 |

外加一处新修：`8abc7a1` 把 `buffer.truncate(0)` 改为 `clear()`——`ff78500` 在 MP 聊天读取循环引入的写法触发本机 clippy（rust 1.99）的 `manual_clear`，`-D warnings` 下必挂。

---

## 四、整合分支与门禁

**分支**：`feat/playlist-on-v061`，基于 `upstream/main` 的 `e3e3796`，7 个提交。

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | ✅ 无错误 |
| `pnpm lint`（`--max-warnings 0`，含 React Compiler 规则） | ✅ |
| `pnpm test` | ✅ 93 个文件 / **468 项**通过 |
| `cargo fmt --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅（修掉 `irc.rs` 一处后） |
| `cargo test --all-targets` | ✅ **372 项**通过，15 ignored |
| `pnpm build` | ✅ 37.0s |

功能面确认：`/playlist-import` 路由、侧边栏「歌单导入」入口、页面引导条目均在位；页面调用的 5 个后端命令（`fetch_netease_playlist`、`create_collection`、`add_collection_entries`、`search_online_beatmapsets`、`open_external`）在 v0.6.1 全部存在。

### 顺带补回的能力：导出给 lazer

上游没有任何「送收藏夹进 lazer」的通道（lazer 只能读 `client.realm`，不能写）。本次在 v0.6.1 的新工具栏上加回「导出给 lazer」，流程为：

**选收藏夹 → 选目录 → 自动复制谱面 → 引导打开设置向导**

- 后端 `export_lazer_bundle(directory, folder_ids)`：只导出所选收藏夹，目录结构对齐一个 stable 安装：
  ```
  <导出目录>/
  ├── collection.db          # 所选收藏夹
  ├── osu!.import.cfg        # 空文件
  ├── osu!.user.cfg          # 空文件
  └── Songs/<setID artist - title>/   # 谱面（.osu + 音频 + 背景）
  ```
- 谱面来源：`local_analysis` 按 MD5 命中的物理路径（新增 `beatmap_paths_by_md5`），取其所在谱面集目录整目录复制；索引里查不到的计入 `missing_maps` 由界面提示。
- 两个空 cfg 都写：社区实现分别用 `osu!.import.cfg` 与 `osu!.user.cfg` 通过 lazer 的目录检查，覆盖两种。
- lazer 的设置向导会**先导入 `Songs/` 里的谱面、再按名称合并 `collection.db`**，因此用户只需一次向导，不需要为谱面单独操作。
- 旧的 `export_lazer_collections`（只写收藏夹、不选收藏夹、不带谱面）已删除；`write_lazer_collections`（走 CollectionManager shim）随上游依赖一起不存在。
- 测试 4 项：只导出所选收藏夹、目录内 cfg 契约（两个都必须存在且为空）、空目录参数报 `INVALID_DIRECTORY`、`Songs` 复制保留相对结构。

---

## 五、兼容性风险清单

| 风险 | 影响 | 处置 |
| --- | --- | --- |
| `tauri.ts` / `osu.ts` 拆分为 barrel | 任何新 API 绑定写到旧单体文件会被静默丢弃 | 已迁移；后续新增走 `tauri/<域>.ts` |
| 依赖变动 | 缺 `babel-plugin-react-compiler` 会导致 `pnpm build` 直接失败 | 已 `pnpm install`（新增 1、移除 `@radix-ui/react-scroll-area`） |
| React Compiler 收紧 hooks 规则 | 新增代码易触发 `set-state-in-effect` / `purity` | 本次未触发；写代码时沿用「倒计时写秒数 + 递归 setTimeout」等已有范式 |
| `open_collection_downloads` 已删除 | 旧代码引用即编译失败 | 旧分支相关实现不迁移 |
| CollectionManager shim 已删除 | `write_lazer_collections` 无实现基础 | lazer 侧只保留「导出目录」路线（需重新对接） |
| 上游 clippy 未过本机工具链 | `cargo clippy -D warnings` 必挂 | 已修 `irc.rs`；上游后续新增代码需留意 `manual_clear` 类新规则 |
| 上游导入链路继承 2026-10-28 记录的真机缺陷 | 若 stable 增量扫描不收录程序解压的目录，写回时这些 MD5 在 `osu!.db` 里查不到，stable 载入即判空 → 收藏夹丢失 | 上游没有等价闸门，只能靠真机复测确认「运行中解压 + F5」这条组合 |

### 与 2026-10-28 真机结论的交叉核对

上游 `install_collection_downloads` 的注释写着「解压进 Songs 在 osu! 运行时也是安全的（游戏 F5/重启时自动发现新谱面）」，用户提示也写着「未运行时启动 osu! 会自动扫描」。而 `2026-10-28.md` 的记录是相反的：

> osu!.db folderCount=72（扫到 72 个文件夹），真正入库只有 47 个（244 张图）。OPP 09:02 落盘的 25 个文件夹一条都没进库……把 osu!.db 备份移走强制全量重建后，316/316 张图全部入库。
> → 结论：stable 启动的增量扫描不认「程序直接解压进 Songs」的目录，只有全量重建才收。

逐项核对后可以排除「上游实现不同所以不受影响」：

| 核对项 | 我方旧实现（`3a35efd`） | 上游 v0.6.1（`ff78500`） | 是否相同 |
| --- | --- | --- | --- |
| 落盘位置 | `Songs/<setID> <artist> - <title>/` | 同左 | 相同 |
| 目录命名 | 以 `setID` 数字前缀开头 | 同左（注释明确「沿用 stable 约定」） | 相同 |
| 是否检查游戏运行 | 不检查 | 不检查（注释称运行中也安全） | 相同 |
| 写回前的 MD5 闸门 | 有（`ensure_checksums_resolvable`） | **无**（全仓只有 trainer 提到 `osu!.db`） | 不同，上游缺失 |
| 减轻手段 | 改为把 `.osz` 交给用户手动拖拽 | 提示 F5 / 启动自动扫描 + 退出后延迟写回 | 不同，但未验证 |

结论：**上游换了一套写法，但没有换结果——当年的失败条件（程序解压 → 游戏启动扫描）在新实现里依然成立，且少了一道写回前校验。** `StableWriteBackWatcher` 的合并策略写明「游戏内删除会被尊重」，因此游戏侧判定 MD5 不存在后的删除，会被原样合并回 OPP，救不了收藏夹。

当前机器状态不能作为反证：`osu!.db` 的 `folderCount = 101`，Songs 下目录数也是 101，但那次一致是 2026-10-28 手动移走 `osu!.db` 全量重建的结果，只能证明「重建能收全」，不能证明「增量扫描能收」。

下次真机验证的判据（两个数字，不需要看界面也能判断）：

1. 导入前记录 `osu!.db` 的 `folderCount` / `beatmapCount`，以及 Songs 目录数；
2. 导入后按 F5 或重启 stable，再读一次；
3. 若 `folderCount` 增加而 `beatmapCount` 不增，就是历史上「扫到但不入库」的复现，此时写回 collection.db 必然丢收藏；
4. 只有两者同步增加，才说明「运行中解压 + F5」这条路径确实绕开了当年的缺陷。

用于比对的读取脚本思路：`osu!.db` 前 8 字节是 `version` 与 `folderCount`（小端 int32），`beatmapCount` 在 `playerName` 之后（`playerName` 为 `0x00` 空值或 `0x0b + ULEB128 长度 + UTF-8`）。

---

## 六、遗留事项

1. **收藏夹下载/补齐四件套**（`CollectionDownloadDialog`、`CollectionPickerDialog`、`downloadOptions`、`CollectionDownloadProgressPanel`）未移植，与上游新下载链路重叠，需重新评估是否还需要。
2. E2E 报告中的 **P3（歌单名重复显示）、P4（待定行「不收录」占位文案）** 仍未修。
3. **P5：限流「继续导入」分支**仍未在真机触发验证（需超大歌单或低速率环境）。
4. 「导出给 lazer」只回补了目录导出，**没有**带谱面（旧 `9ec62fe` 会把缺失谱面一起解压进导出目录）。当前假设用户曲库已与收藏夹匹配；如需带谱面，要在导出前跑一遍补齐流程。
5. 旧分支 `feat/netease-playlist-import` 与 `backup/playlist-import-pre-v061` 均保留，未删除。
6. **上游导入链路与 2026-10-28 真机结论冲突**（见第五节交叉核对）：若真机复测确认「扫到但不入库」，需要在整合分支上补回 MD5 闸门（`ensure_checksums_resolvable` 可从 `backup/playlist-import-pre-v061` 取），或改回 `.osz` 交接。
