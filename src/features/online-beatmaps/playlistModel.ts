import type {
  OnlineBeatmapSearchQuery,
  OnlineBeatmapset,
  Ruleset,
} from "../../shared/types/osu";
import { createDefaultSearchQuery } from "./filters";

/**
 * 网易云歌单与 osu! 谱面搜索之间的纯转换逻辑。
 *
 * 这里刻意不依赖 React、Tauri 与网络：歌单解析、歌单链接识别、查询构造与匹配打分
 * 都可以直接单元测试。读取歌单、发起搜索与下载编排由调用方负责。
 */

/** 歌单里的一首歌。 */
export interface PlaylistEntry {
  /** 歌名。歌单按「歌名 - 歌手」书写时取分隔符左侧。 */
  title: string;
  /** 歌手。歌单只写歌名时为空字符串。 */
  artist: string;
  /** 原始行号，从 1 开始，用于在界面上定位到具体某一行。 */
  line: number;
  /**
   * 歌单给出的时长（毫秒）。来自网易云接口，手动粘贴的列表没有这个值。
   *
   * 这是唯一无法伪造的身份特征：同名不同曲的名字可以完全一样，时长不会。
   */
  durationMs?: number;
}

/** 一首歌与某个候选谱面集的匹配结果。 */
export interface PlaylistCandidate {
  entry: PlaylistEntry;
  beatmapset: OnlineBeatmapset;
  /** 0~1 的匹配度，越大越可能是同一首歌。 */
  score: number;
}

/** 行首的「1.」「2、」「3)」等序号，从歌单页面复制时很常见。 */
const LEADING_INDEX = /^\s*\d+\s*[.、)．:：]\s*/;

/** 歌名与歌手之间的分隔符，兼容全角横线与制表符。 */
const ENTRY_SEPARATOR = /\s*[-–—－]\s+|\t+|\s+[|｜]\s+/;

/** 括号内的版本标记（TV Size、Short Ver. 等），比较标题时忽略。 */
const BRACKETS = /[([（【][^)\]）】]*[)\]）】]/g;

/** 标题相同时歌手不同仍可能是同一首歌，所以歌手只作为辅助判据。 */
const TITLE_WEIGHT = 0.75;
const ARTIST_WEIGHT = 0.25;

/**
 * 标题下限。
 *
 * 标题是这首歌的主键，歌手只是辅助：标题只对上一半时，哪怕歌手完全一致也不该
 * 认为匹配。没有这道闸门时，「RPG / Yooh」对上「RPG Something Else / Yooh」
 * 会得到 0.5 分左右并被当作有效匹配——实测这类结果绝大多数是错的。
 *
 * 0.7 对应打分函数里的「一方包含另一方」，即标题必须构成全等或包含关系；
 * 单纯靠词重合拼出来的相似度不算音乐层面的同一首歌。
 */
const TITLE_FLOOR = 0.7;

/**
 * 低于该匹配度视为「歌单里的这首歌没有找到对应谱面」。
 *
 * 原值 0.45 过于宽松：标题包含关系（0.7）× 标题权重（0.75）就能拿到 0.525，
 * 而实测显示这一档的匹配几乎都是错的。提高到 0.6 后，能通过的组合只剩
 * 「标题全等」或「标题包含 + 歌手对得上」两类。
 */
export const MATCH_CONFIDENCE_THRESHOLD = 0.6;

/**
 * 分数接近带。同一首歌常同时存在多个谱面集，它们的标题往往完全一致，
 * 分数差异极小；相差不超过该值的候选视为「同样像」，交给收藏量决定。
 */
export const MATCH_TOLERANCE = 0.15;

/**
 * 多歌手写法：`A / B`、`A & B`、`A feat. B`、`A vs B`、`A×B`。
 *
 * 歌单里的歌手字段经常把协作者全塞进一格，而 osu! 侧通常只写主艺人，
 * 或改用另一种连接词。拆开后逐个比对，才不会因为写法不同就判为不匹配。
 */
const ARTIST_SEPARATORS =
  /\s*(?:\/|&|、|，|,|;|；|\bfeat\.?(?=\s|$)|\bft\.?(?=\s|$)|\bvs\.?(?=\s|$)|×|\bx\b)\s*/gi;

/** osu! 里这两种状态都算「上架」，旧谱面可能仍标为 approved。 */
const RANKED_STATUSES: ReadonlySet<string> = new Set(["ranked", "approved"]);

/** 是否属于「已上架」。复核界面与择优逻辑共用同一个判断，避免两处标准不一致。 */
export function isRankedStatus(status: string | undefined): boolean {
  return status ? RANKED_STATUSES.has(status) : false;
}

/** 把歌单文本按行解析成条目，忽略空行。 */
export function parsePlaylistText(text: string): PlaylistEntry[] {
  const entries: PlaylistEntry[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(LEADING_INDEX, "").trim();
    if (!line) return;
    const parts = line
      .split(ENTRY_SEPARATOR)
      .map((part) => part.trim())
      .filter(Boolean);
    if (!parts.length) return;
    entries.push({
      title: parts[0],
      artist: parts.slice(1).join(" "),
      line: index + 1,
    });
  });
  return entries;
}

/**
 * 从网易云歌单链接、分享文案或纯数字中提取歌单 ID。
 *
 * 无法识别时返回 null，调用方应把输入当作歌单文本处理。
 * 这样「粘贴链接」与「粘贴文本」两条路径可以由同一个入口自动分流。
 */
export function parsePlaylistId(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (/^\d{4,}$/.test(value)) return value;

  // 依次匹配 playlist?id=、playlist/、以及兜底的 ?id= / &id=。
  // 兜底规则不会命中 userid=，因为 [\?&] 必须紧挨着 id。
  const patterns = [
    /playlist\?[^\s#]*?\bid=(\d{4,})/i,
    /playlist\/(\d{4,})/i,
    /[?&]id=(\d{4,})/i,
  ];
  for (const pattern of patterns) {
    const matched = value.match(pattern)?.[1];
    if (matched) return matched;
  }
  // 只在输入明显是链接时才接受纯数字兜底，避免把普通文本里的数字当成 ID。
  if (!/^https?:\/\//i.test(value)) return null;
  return value.match(/(\d{4,})/)?.[1] ?? null;
}

/** 把歌手字段拆成多个艺人名，去重并保持原顺序。 */
export function splitArtists(artist: string): string[] {
  const parts = artist
    .split(ARTIST_SEPARATORS)
    .map((part) => part.trim())
    .filter(Boolean);
  return [...new Set(parts)];
}

/**
 * 归一化用于比较的曲名文本：忽略大小写、括号内的版本标记与所有标点。
 *
 * 中英日混排很常见（同一首歌可能写作「打上花火」「Uchiage Hanabi」或两者并列），
 * 统一成小写字母数字序列后，包含关系才能被稳定识别。
 */
export function normalizeSongText(value: string): string {
  return value
    .toLowerCase()
    .replace(BRACKETS, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function textSimilarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.includes(right) || right.includes(left)) return 0.7;
  const leftWords = new Set(left.split(" "));
  const rightWords = new Set(right.split(" "));
  const shared = [...leftWords].filter((word) => rightWords.has(word)).length;
  return shared === 0 ? 0 : shared / Math.max(leftWords.size, rightWords.size);
}

function bestSimilarity(
  value: string,
  candidates: Array<string | undefined>,
): number {
  return candidates.reduce((best, candidate) => {
    if (!candidate) return best;
    return Math.max(best, textSimilarity(value, normalizeSongText(candidate)));
  }, 0);
}

/** 两组艺人名两两比对，取最高分。任一侧为空时返回 0。 */
function bestCrossSimilarity(left: string[], right: string[]): number {
  let best = 0;
  for (const a of left) {
    for (const b of right) {
      best = Math.max(best, textSimilarity(a, b));
    }
  }
  return best;
}

/** 计算一首歌与一个候选谱面集的匹配度。 */
/**
 * 歌手完全不沾边时的衰减系数。
 *
 * 标题相同、艺人对不上，大概率是同名不同曲（`REFLECTION` 与 `リフレクション` 这种：
 * 罗马字后完全一样，实际是两位不同艺人的不同作品）。0.75 × 0.6 = 0.45，
 * 落到自动收录阈值以下，变成「待确认」，但候选仍留在换选列表里。
 */
export const ARTIST_MISMATCH_FACTOR = 0.6;

/**
 * 时长差异分档。
 *
 * 用户决策：**TV Size 与完整版算同一首歌**，所以这里只降权、不否决。
 * 分档依据是"同名不同曲通常差 30 秒以上，剪辑版差 60~120 秒"。
 */
const DURATION_PENALTIES: Array<{ maxDiffSeconds: number; factor: number }> = [
  { maxDiffSeconds: 15, factor: 1 },
  { maxDiffSeconds: 60, factor: 0.85 },
  { maxDiffSeconds: 150, factor: 0.6 },
  { maxDiffSeconds: Number.POSITIVE_INFINITY, factor: 0.25 },
];

/**
 * 按时长差给出的衰减系数；没有时长信息时不做任何衰减。
 *
 * 谱面集可能同时包含 TV Size 与完整版，所以取**最接近的那个难度**作为比较基准——
 * 只要有一档时长对得上，就认为版本一致。
 */
export function durationPenalty(
  durationMs: number | undefined,
  beatmapset: OnlineBeatmapset,
): number {
  if (!durationMs || durationMs <= 0) return 1;
  const lengths = (beatmapset.beatmaps ?? [])
    .map((beatmap) => beatmap.total_length)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  if (!lengths.length) return 1;
  const seconds = durationMs / 1000;
  const closest = Math.min(...lengths.map((length) => Math.abs(seconds - length)));
  return DURATION_PENALTIES.find((tier) => closest <= tier.maxDiffSeconds)?.factor ?? 1;
}

export function matchScore(
  entry: PlaylistEntry,
  beatmapset: OnlineBeatmapset,
): number {
  const titleScore = bestSimilarity(normalizeSongText(entry.title), [
    beatmapset.title,
    beatmapset.title_unicode,
  ]);
  // 标题不构成全等或包含关系时直接判为不匹配：歌手分再高也救不回来。
  // 这类候选仍会出现在换选列表里，用户想收可以手动选，但不会自动被收录。
  if (titleScore < TITLE_FLOOR) return 0;
  const mine = splitArtists(entry.artist)
    .map(normalizeSongText)
    .filter(Boolean);
  // 两边都拆成艺人名再两两比对：歌单写「A / B」而 osu! 写「A feat. B」时，
  // 只要有一个艺人名对得上，就应该拿到对应分数。
  const theirs = [beatmapset.artist, beatmapset.artist_unicode]
    .flatMap((value) => (value ? splitArtists(value) : []))
    .map(normalizeSongText)
    .filter(Boolean);

  let score = titleScore;
  if (mine.length && theirs.length) {
    const artistScore = bestCrossSimilarity(mine, theirs);
    score = titleScore * TITLE_WEIGHT + artistScore * ARTIST_WEIGHT;
    if (artistScore === 0) score *= ARTIST_MISMATCH_FACTOR;
  }
  return score * durationPenalty(entry.durationMs, beatmapset);
}

/** 按匹配度降序排列候选；同分时用 id 保证顺序稳定，便于测试与界面刷新。 */
export function rankCandidates(
  entry: PlaylistEntry,
  beatmapsets: OnlineBeatmapset[],
  limit = 3,
): PlaylistCandidate[] {
  return beatmapsets
    .map((beatmapset) => ({
      entry,
      beatmapset,
      score: matchScore(entry, beatmapset),
    }))
    .sort(
      (left, right) =>
        right.score - left.score || left.beatmapset.id - right.beatmapset.id,
    )
    .slice(0, Math.max(0, limit));
}

export interface PickOptions {
  /** 低于该分数视为没有匹配，返回 null。 */
  threshold?: number;
  /** 分数接近带，带内的候选交给收藏量决定。 */
  tolerance?: number;
  /** 只接受上架谱面（ranked / approved），默认 true。 */
  rankedOnly?: boolean;
}

/**
 * 为一首歌挑选唯一的谱面集，没有合格候选时返回 null。
 *
 * 选法分两步，顺序不能颠倒：
 *
 * 1. **先保证是同一首歌**：只保留分数不低于阈值的候选，并找出最高分。
 * 2. **再在同像的版本里挑热门**：把与最高分相差不超过 tolerance 的候选视为
 *    等价，其中取收藏量最高者。
 *
 * 若直接用收藏量排序，一首收藏量极高但歌名只是「有点像」的谱面会被误收，
 * 而这类错误用户很难事后发现。匹配度负责「对不对」，收藏量只负责「同一首歌
 * 的多个版本里挑哪个」。
 */
export function pickBestCandidate(
  entry: PlaylistEntry,
  beatmapsets: OnlineBeatmapset[],
  options: PickOptions = {},
): PlaylistCandidate | null {
  const threshold = options.threshold ?? MATCH_CONFIDENCE_THRESHOLD;
  const tolerance = options.tolerance ?? MATCH_TOLERANCE;
  const rankedOnly = options.rankedOnly ?? true;

  const pool = rankedOnly
    ? beatmapsets.filter((item) => isRankedStatus(item.status))
    : beatmapsets;
  const scored = pool.map((beatmapset) => ({
    entry,
    beatmapset,
    score: matchScore(entry, beatmapset),
  }));
  if (!scored.length) return null;

  const best = Math.max(...scored.map((item) => item.score));
  if (best < threshold) return null;

  const finalists = scored.filter((item) => item.score >= best - tolerance);
  finalists.sort(
    (left, right) =>
      (right.beatmapset.favourite_count ?? 0) -
        (left.beatmapset.favourite_count ?? 0) ||
      left.beatmapset.id - right.beatmapset.id,
  );
  return finalists[0];
}

/**
 * 用于服务端检索的标题：去掉括号内的版本标记。
 *
 * osu! 的 title 字段存的是曲目本身，不含 `(TV Size)`、`(Extended)` 这类备注。
 * 带着括号去搜会显著降低召回，这是搜索词与比较文本必须分开处理的原因。
 */
export function playlistSearchTitle(entry: PlaylistEntry): string {
  return entry.title.replace(BRACKETS, " ").replace(/\s+/g, " ").trim();
}

/** 一次搜索尝试。按顺序尝试，前一步拿到可信结果就不再继续。 */
export interface PlaylistSearchPlan {
  /** 这一步在试什么，用于日志与测试断言。 */
  label: "title+artist" | "title-unicode" | "title-only";
  query: OnlineBeatmapSearchQuery;
}

/**
 * 为一首歌构造按精确度递减的搜索计划。
 *
 * 关键点：使用 osu! 的**字段级搜索语法**（`title="..." artist="..."`）而不是自由文本。
 * 实测对比同一首歌：
 *
 * | 搜索式 | 前 5 条结果 |
 * | --- | --- |
 * | `RPG Yooh`（全文） | 两条无关谱面，正确的 `Yooh — RPG` 只排到第 3 |
 * | `title="RPG" artist="Yooh"` | 5 条全是 `Yooh — RPG` |
 *
 * 全文搜索把歌名和歌手当成两个关键词，任何包含其中之一的谱面都会混进来；
 * 字段过滤要求两个字段各自命中，噪声几乎为零。
 *
 * 三级降级各有明确的存在理由，不是"多试几次"：
 *
 * 1. `title + artist` —— 最精确，大多数歌在这里就命中。
 * 2. `title_unicode` —— 歌单给的是日文/中文原题而 osu! 的 `title` 存罗马字时，
 *    只有 unicode 字段能对上（`ΩΩPARTS` 这类）。
 * 3. `title`（不带 artist）—— 歌手写法差异过大时（客串、feat.、罗马字拼法）兜底。
 */
export function buildPlaylistSearchPlans(
  entry: PlaylistEntry,
  ruleset: Ruleset,
): PlaylistSearchPlan[] {
  const title = playlistSearchTitle(entry);
  if (!title) return [];
  const primaryArtist = splitArtists(entry.artist)[0] ?? "";
  const base: OnlineBeatmapSearchQuery = {
    ...createDefaultSearchQuery(ruleset),
    query: "",
    status: "ranked",
    sort: "relevance_desc",
  };
  const plans: PlaylistSearchPlan[] = [];
  if (primaryArtist) {
    plans.push({
      label: "title+artist",
      query: { ...base, title, artist: primaryArtist },
    });
  }
  // 非 ASCII 标题才需要试 unicode 字段：纯英文标题两个字段内容一致，再搜一次是浪费。
  if (/[^\x20-\x7e]/.test(title)) {
    plans.push({
      label: "title-unicode",
      query: { ...base, title: "", title_unicode: title },
    });
  }
  plans.push({ label: "title-only", query: { ...base, title } });
  return plans;
}
