# 网易云歌单 → osu! 谱面匹配：谱面特征量可行性研究

> 状态：结论性调研，**未改动任何代码**
> 读者：未来想提升歌单导入准确度的贡献者。如果你正准备"用 BPM / 物件数据提高匹配准确度"，请先读完第六节。
> 结论：在**当前数据条件下**，谱面特征量（v4 数据集、`.osu` 物件）对"歌名→谱面"匹配没有可用增量。能提升准确度的只有文本别名。

---

## TL;DR

1. **v4 数据集的 12 个标量特征里，0 个能提供增量。** 唯一能与歌侧对齐的 `length_seconds` 与 osu! API 的 `hit_length` 重复。
2. **网易云 API 没有 BPM。** 歌侧拿不到 BPM，BPM 判别就只能单向否决，而 BPM 不具备唯一性（174 BPM 有上万张谱面）。
3. **两侧可用特征集的交集只有「文本 + 时长」。** 所有数值型特征都是各平台内部属性，不描述"同一段声音"。
4. **真正的杠杆是 `alia` / `tns` / `ar[].alias`**——网易云已经返回、而本项目当前**整个丢弃**的别名字段。这是唯一还没被榨干的召回通道。

---

## 一、问题与现状

`docs/netease-playlist-import.md` 描述的是"把歌单翻译成谱面集"这件事。当前实现的完整链路是：

```text
歌单条目（title + artist + duration_ms）
  → buildPlaylistSearchPlans  三级降级：title+artist → title_unicode → title
  → osu! 官方 /beatmapsets/search
  → matchScore                 title 0.75 + artist 0.25，时长四档衰减
  → pickBestCandidate          阈值 0.6，容差带 0.15 内按收藏量择优
```

一次真实歌单的实测分布（`.workbuddy/memory/2026-11-05.md`）：

| 状态 | 数量 | 占比 |
| --- | --- | --- |
| 已匹配 `matched` | 73 | 29% |
| 待定 `uncertain` | 64 | 26% |
| 未找到 `unmatched` | 113 | 45% |

**关键判断：最大的问题是"根本没找到"（45%），不是"找到了但选错"。**

这个分布直接决定了优化方向——召回问题用判别特征解决不了，无论特征多准，都不会让 osu! 多返回一条结果。

---

## 二、判定标准：什么叫"可用的特征量"

本文采用一条标准，后面所有判定都基于它：

> **跨侧匹配要求双方共有同一个物理量。**

设歌侧字段集合为 `E`，谱面侧字段集合为 `C`。一个特征 `f` 可用于匹配，当且仅当 `f ∈ E ∩ C`，且 `f` 在候选集中有区分度。

这条标准可以挡掉绝大多数"看起来能用"的字段。举两个例子：

- 谱面的 `ar = 9.3` 是精确数值，但歌侧没有"读图难度"这个概念，`ar ∉ E`，不可用。
- 网易云的 `pop = 95` 是平台热度，谱面侧的 `favourite_count` 是收藏量，两者都叫"热度"但测量对象不同，不构成同一个物理量。

**没有共有的量，就没有可比的维度。这不是算法问题，是数据问题。**

---

## 三、谱面侧：v4 数据集能提供什么

### 3.1 可用内容

`BaseFeatures`（`src-tauri/crates/osu-difficulty-runtime/src/types.rs`）共 12 个标量：

```rust
pub struct BaseFeatures {
    pub bpm: f32,  pub ar: f32,  pub od: f32,  pub cs: f32,  pub hp: f32,
    pub length_seconds: f32,
    pub object_count: f32,
    pub object_density: f32,
    pub circle_ratio: f32,
    pub slider_ratio: f32,
    pub spinner_ratio: f32,
    pub max_combo: f32,
}
```

`BeatmapMetadata` 另有 `beatmap_id / beatmapset_id / checksum / artist / title / version / creator / online_url / star_rating`。

### 3.2 逐个判定

| 字段 | 歌侧对应量 | 结论 |
| --- | --- | --- |
| `bpm` | 无 | ❌ 只能单向否决 |
| `length_seconds` | `duration_ms` | ⚠️ 唯一能对齐，但 ≈ API 的 `hit_length`，与现有数据重复，**零增量** |
| `object_count` | 无 | ❌ |
| `object_density` | 无 | ❌ |
| `circle_ratio` / `slider_ratio` / `spinner_ratio` | 无 | ❌ |
| `max_combo` | 无 | ❌ |
| `ar` / `od` / `cs` / `hp` | 无 | ❌ |
| `star_rating` | 无 | ❌ |

**12 个全部不可用或零增量。**

### 3.3 三条硬约束（决定了"能不能补"）

1. **格式不能扩展**：`BeatmapFeatureRecord` 是 `#[repr(C)]` + bincode，固定 124 字节，且有测试锁死布局（`dataset.rs` 的 `feature_record_binary_layout_remains_unchanged`，断言值 `124`）。加字段会让所有既有数据集失效。
2. **没有全量遍历 API**：`Dataset` 的 `offsets` / `star_ratings` 是私有字段，公开接口只有 `contains / target_for_id / analyze_target / query`。想做"按 BPM 排序全库"必须先改这个 crate。
3. **拿不到物件时间轴**：v4 运行包不含 `beatmaps/`，查询时不重算 `.osu`（`docs/similarity-dataset.md`）。物件时间轴只存在于本地 `.osu` 文件里。

**结论：v4 在歌单匹配这条链上，只能当"离线元数据库"，不能当"特征来源"。**

### 3.4 当元数据库用，也有一个致命限制

`metadata.sqlite` 的 `beatmaps` 表读取语句（`dataset.rs` 的 `metadata_for_id`）：

```sql
SELECT beatmap_id,beatmapset_id,checksum,artist,title,version,creator,online_url,star_rating
FROM beatmaps WHERE beatmap_id=?1
```

只有 `title` / `artist`，**没有 `title_unicode` / `artist_unicode`**。

这意味着即使用它做本地模糊检索，**中文、日文标题也基本对不上**——而这类恰恰是官方搜索失败的主要部分。它只能救"英文标题 + 官方漏召回"的窄场景。

> 待验证：实际数据集的表结构可能有 SELECT 未使用的列，需要 `PRAGMA table_info(beatmaps)` 实测确认。

---

## 四、歌侧：网易云 API 能提供什么

### 4.1 已使用的字段

`RawSong`（`src-tauri/src/features/netease_playlist/service.rs`）当前只解析：

```rust
id, name, ar / artists（艺人列表）, al / album（专辑）, dt / duration（时长）
```

其中真正进入匹配的只有 `name`、`ar[].name`、`dt`。

### 4.2 被丢弃但可用的字段

| 字段 | 含义 | 状态 |
| --- | --- | --- |
| `alia` | 曲目别名列表，**第一个别名会作为副标题显示** | **未解析** |
| `tns` | 译名 | 未解析（待探测实际返回） |
| `ar[].alias` | 艺人别名（如 `米津玄師` → `Kenshi Yonezu`） | 未解析（待探测实际返回） |

`alia` 的存在已由 NeteaseCloudMusicApi 的字段文档确认（`alia: Vec, 别名列表, 第一个别名会被显示作副标题`）。这是零成本的召回增量，见第七节。

### 4.3 逐个判定

| 字段 | 能否与谱面对齐 | 结论 |
| --- | --- | --- |
| `name` | ✅ | 召回（已用） |
| `alia` | ✅ | **召回增量，最大杠杆** |
| `tns` | ✅ | 召回增量，待探测 |
| `ar[].name` | ✅ | 召回（已用） |
| `ar[].alias` | ✅ | 召回增量，待探测 |
| `al.name` | ⚠️ | osu! 的 `source` 偶尔是专辑/游戏名，弱 |
| `dt` | ✅ | 时长判别（已用，作用有限） |
| `chorusMeta` | ❓ | 副歌起止时间，唯一可能的新数值维度 |
| **`bpm`** | — | **不存在** |
| `pop` / `fee` / `mv` / `al.pic` / `language` / `songTag` / 码率 | ❌ | 谱面侧无对应物 |

> **关于 `bpm` 不存在的证据等级**：网易云开放平台"获取歌曲详情"的字段清单中没有 bpm（已核对文档）。本项目使用的是非官方接口 `/api/song/detail`，其实际返回**尚未做过字段并集探测**——如果将来要下最终结论，应当先探测一次。

### 4.4 唯一值得单独探测的数值特征：`chorusMeta`

网易云提供副歌区间（`startTime` / `endTime`，毫秒）。谱面侧可以从物件密度峰值推断"高潮段"。两者都是**时间区间**，理论上可比，这是唯一一个"有可能成立"的数值对齐方案。

但它有三个前置问题：

- 需要额外接口（`/api/song/chorus`），项目现在没调
- 覆盖率未知（AI 识别副歌，大量歌曲没有）
- 谱面高密度段未必等于副歌，全程高密度的谱面没有区分度

**结论：列入待探测，预期低，不要作为主线。**

---

## 五、为什么两边对不上

把两侧的可用集合画出来，交集非常窄：

```text
歌侧 E = { 文本（name/alia/tns/ar[].name/ar[].alias）, 时长, [副歌区间?] }
谱面侧 C = { 文本（title/artist/creator/version）, 时长, BPM, 难度参数, 物件统计, 星级 }

E ∩ C = { 文本, 时长 }
```

数值特征的处境完全对称：

- v4 有 12 个数值，歌侧**一个都没有对应量**
- 网易云有 `pop / fee / 码率 / 曲风`，谱面侧**一个都没有对应概念**

原因是这些数值都是**平台内部属性**，描述的是"这个平台怎么组织这条内容"，而不是"这段声音是什么样"。唯一描述声音本身的量是 BPM 和音频时长，而 BPM 在歌侧缺失。

**所以准确度的天花板压在文本上。这也解释了为什么下一步应该做别名，而不是做特征。**

---

## 六、已排除的路线

每条都写清"为什么看似可行、实际不行"，避免重复试错。

### 6.1 BPM 判别 ❌

- **看似可行**：BPM 是客观物理量，同一首歌 BPM 唯一。
- **实际问题**：唯一性是反的。174 BPM 的谱面有上万张，BPM 相同完全不能证明同曲（见 `docs/netease-playlist-import.md` 的 `REFLECTION` 案例）。
- **更致命**：歌侧没有 BPM。单向否决要求"取值唯一"，而 BPM 不唯一，所以否决会把正确匹配一起砍掉。
- **唯一合法的 BPM 用法**是在"音频 ↔ 谱面"场景（验证这张谱是否为这段音频写的），与"歌名→谱面"无关。

### 6.2 物件时间轴 ❌

- v4 不持久化时间轴（见 3.3），只有本地 `.osu` 能算。
- 而本地谱面的音频本来就来自**已下载的谱面**，用它去判断"这首歌对应哪张谱"没有增量信息。

### 6.3 本地音频估计 BPM ❌（循环论证）

这是最容易重新被提出来的方案，务必看清问题：

> 磁盘上的 osu! 音频文件，来自你**已经下载的某个谱面**。
> 拿它的 BPM 去给在线候选打分，等于"候选和自己比"。

它只有两种合法用途：

1. **同曲代理**：本地库已有某张同曲谱面 → 用它的 BPM 去比**在线候选**（真证据，但覆盖率受"用户本地有没有这首"限制）
2. **口径校验器**：发现本地谱面的 timing BPM 与实际节拍不符（错拍、变速、双倍速写谱）

### 6.4 音频指纹 / onset 对齐 ❌（问题不对）

音频 ↔ 物件时间轴互相关能回答的是"这张谱是否为这段音频写的"，**回答不了"这首歌的谱面是哪张"**。前者是验证，后者是检索。工程成本高，且不解决 45% 的未找到问题。

### 6.5 `chorusMeta` 结构对齐 ⚠️

见 4.4。覆盖率与区分度都不确定，列为待探测而非方案。

---

## 七、仍然可行的方向

按性价比排序，前两条是真正该做的。

### 7.1 别名召回（最大杠杆，成本最低）

`alia` / `tns` / `ar[].alias` 三个字段已经在接口返回里，只是没解析。

它直接命中 `docs/netease-playlist-import.md` 记录的核心痛点：

> 歌单写中文艺人名、osu! 存罗马字时，歌手零匹配被压到阈值以下。

典型收益：

| 歌单写法 | 别名 | 换词后可检索 |
| --- | --- | --- |
| `打上花火` | `Uchiage Hanabi` | ✅ |
| `リフレクション` | `Reflection` | ✅ |
| `米津玄師` | `Kenshi Yonezu` | ✅ |

实现要点（**动代码前先做离线验证**）：

- 原文 `title+artist` 优先，别名只在前面全部失败后才试
- 总搜索计划数 ≤5，别名取前 2~3 条，避免请求数失控
- 剔除噪声：纯括号版本标记、纯数字、归一化后与原文相同的条目
- 一次只替换一个变量（换 title 就保留 artist，反之亦然）

### 7.2 多源召回

`providers.rs` 中 `sayobot` / `nerinyan` 都标记了 `supports_search: true`，但**搜索链路从不走 provider**，官方返回 0 结果就是终局。这是与别名正交的第二条召回通道。

### 7.3 v4 本地兜底（有条件）

仅当实测确认 `metadata.sqlite` 中存在非 ASCII 标题、且占比可观时才值得做。否则放弃。

### 7.4 时长改非对称（小收益）

现有 `durationPenalty` 对"歌比谱长"和"歌比谱短"用同一套分档，但两者语义完全不同：

- `entry > map`：正常，谱面是剪辑版 / TV Size
- `entry < map`：反常，等于"用 90 秒的音频做了 240 秒的铺面"

后者应该衰减得更陡。收益有限，但改动小、风险低。

---

## 八、如果继续做，先测这 5 个数

在改动任何代码之前，用离线脚本（复用 `.workbuddy/scratch/netease-import/probe-one.py` 的结构，**不要重写打分函数**）测出：

| # | 指标 | 达标线 | 不达标的后果 |
| --- | --- | --- | --- |
| N1 | `alia` / `tns` / `ar[].alias` 非空率 | ≥50% | 别名路线收益有限 |
| N2 | 113 首未找到中，别名重搜的**救回率** | ≥20% | 放弃别名主线 |
| N3 | 别名重搜带来的**新增误召回率** | ≤5% | 需要更严的别名过滤 |
| N4 | `metadata.sqlite` 的 `PRAGMA table_info(beatmaps)` 与总行数 | 有 unicode 列或非 ASCII 标题 ≥30% | 放弃 v4 兜底 |
| N5 | `/api/song/chorus` 非空率 | ≥30% | 放弃结构对齐 |

**N2 是最关键的一个数。** 它直接决定这件事值不值得做。

---

## 九、什么条件下这条路会重新可行

留给后来人的路标：

| 条件 | 解锁什么 |
| --- | --- |
| v4 数据集加入 `title_unicode` / `artist_unicode` | 本地召回对中日文标题生效，官方搜索失效时有独立兜底 |
| Analyzer 升级到 v5 格式（124 字节在 v4 内无法扩展） | 可携带物件时间轴、BPM 序列等更强特征 |
| 网易云开放 BPM 字段 | BPM 判别才具备双向条件，可用于否决 remix |
| 愿意承担音频分析成本 | 可用"音频 ↔ 物件时间轴互相关"验证谱面归属（仍是验证，不是检索） |

**如果以上都不成立，就不要再用"谱面特征量"这个思路解决歌单匹配问题。** 用力方向应该在文本归一化与召回通道上。

---

## 十、复现方法与参考坐标

### 数据集与实测

- 相似度数据集要求：`docs/similarity-dataset.md`
- 真实歌单匹配结果：`.workbuddy/memory/2026-11-05.md`
- 历史跑批输出：`.workbuddy/scratch/netease-import/run-full.txt`、`run-wc.txt`
- 可复用脚本结构：`.workbuddy/scratch/netease-import/probe-one.py`（**打分逻辑不可复用**，已与 TS 版分叉）

### 代码坐标

| 用途 | 位置 |
| --- | --- |
| 匹配打分内核 | `src/features/online-beatmaps/playlistModel.ts`：`matchScore`、`durationPenalty`、`pickBestCandidate`、`buildPlaylistSearchPlans` |
| 导入编排 | `src/features/online-beatmaps/usePlaylistImport.ts`：`searchOne` 三级降级与 break |
| 歌单数据契约 | `src/features/online-beatmaps/playlistImportModel.ts`：`entriesFromTracks` |
| 网易云字段解析 | `src-tauri/src/features/netease_playlist/service.rs`：`RawSong`、`RawArtist`、`track_from_song` |
| 歌单类型 | `src-tauri/src/features/netease_playlist/models.rs`：`NeteaseTrack` |
| 在线候选类型 | `src/shared/types/osu.ts`：`OnlineBeatmap`（含 `bpm` / `hit_length` / `count_*`）、`OnlineBeatmapset` |
| v4 特征定义 | `src-tauri/crates/osu-difficulty-runtime/src/types.rs`：`BaseFeatures`、`BeatmapFeatureRecord` |
| v4 元数据读取 | `src-tauri/crates/osu-difficulty-runtime/src/dataset.rs`：`metadata_for_id`、`feature_record_binary_layout_remains_unchanged` |
| 镜像 provider 能力 | `src-tauri/src/features/online_beatmaps/providers.rs`：`ProviderStatus.supports_search` |
| 本地谱面 BPM | `src-tauri/src/features/local_analysis/parser.rs`：`rosu_pp::Beatmap::bpm()` |
| 痛点与既有决策 | `docs/netease-playlist-import.md`（罗马字代价、阈值从 0.45 提到 0.6 的教训） |
