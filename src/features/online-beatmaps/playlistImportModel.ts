import type {
  CollectionCandidate,
  OnlineBeatmapset,
  Ruleset,
} from "../../shared/types/osu";
import {
  isRankedStatus,
  parsePlaylistId,
  parsePlaylistText,
  pickBestCandidate,
  rankCandidates,
  type PickOptions,
  type PlaylistCandidate,
  type PlaylistEntry,
} from "./playlistModel";

/**
 * 复核界面的纯状态逻辑。
 *
 * 这里不依赖 React、Tauri 与网络：把「一次搜索结果如何变成一行复核记录」「用户改选
 * 之后状态怎么变」「最终写出哪些 CollectionCandidate」都写成纯函数，便于直接单元测试。
 * 真正的搜索与拉歌单由 `usePlaylistImport` 负责。
 */

/** 换选下拉里最多列出几个候选。太多会让界面变成第二个搜索结果页。 */
export const ALTERNATIVE_LIMIT = 5;

/**
 * 一行的搜索状态。
 *
 * `unmatched` 与 `failed` 必须分开：前者是「搜到了但没有可信的匹配」，后者是
 * 「搜索本身出错」。把两者混成一个「失败」会让用户分不清该改歌名还是该重试。
 */
export type PlaylistRowStatus =
  | "pending"
  | "searching"
  | "matched"
  | "unmatched"
  | "failed";

/** 复核列表里的一行：一首歌 + 它的候选谱面 + 用户当前的选择。 */
export interface PlaylistRow {
  /** 稳定标识，用作 React key 与状态更新定位。 */
  key: string;
  entry: PlaylistEntry;
  status: PlaylistRowStatus;
  /** 按分数降序的候选，供用户换选。已按「只要上架」过滤。 */
  candidates: PlaylistCandidate[];
  /** 当前选中的候选；未匹配或用户清空时为 null。 */
  selected: PlaylistCandidate | null;
  /** 搜索失败原因；仅在 `status === "failed"` 时有值。 */
  error: string | null;
  /** 用户主动排除这首歌。与搜索状态正交，取消排除后能回到原状态。 */
  skipped: boolean;
  /** 是否是用户手动改选的结果（而非自动择优）。用于在界面上标注。 */
  manual: boolean;
}

/** 输入框内容解析结果。链接与文本共用同一个入口，识别出链接就优先当歌单 ID。 */
export type ResolvedPlaylistInput =
  | { kind: "playlist"; playlistId: string }
  | { kind: "text"; entries: PlaylistEntry[] }
  | { kind: "empty" };

export function resolvePlaylistInput(input: string): ResolvedPlaylistInput {
  const playlistId = parsePlaylistId(input);
  if (playlistId) return { kind: "playlist", playlistId };
  const entries = parsePlaylistText(input);
  return entries.length ? { kind: "text", entries } : { kind: "empty" };
}

/** 歌单曲目转换为复核条目。行号即歌单里的顺序，用于界面上定位。 */
export function entriesFromTracks(
  tracks: Array<{ title: string; artist: string }>,
): PlaylistEntry[] {
  return tracks.map((track, index) => ({
    title: track.title,
    artist: track.artist,
    line: index + 1,
  }));
}

export function createRows(entries: PlaylistEntry[]): PlaylistRow[] {
  return entries.map((entry) => ({
    key: `entry-${entry.line}`,
    entry,
    status: "pending",
    candidates: [],
    selected: null,
    error: null,
    skipped: false,
    manual: false,
  }));
}

function replaceRow(
  rows: PlaylistRow[],
  key: string,
  update: (row: PlaylistRow) => PlaylistRow,
): PlaylistRow[] {
  return rows.map((row) => (row.key === key ? update(row) : row));
}

export function markRowSearching(rows: PlaylistRow[], key: string): PlaylistRow[] {
  return replaceRow(rows, key, (row) => ({ ...row, status: "searching", error: null }));
}

export function markRowFailed(
  rows: PlaylistRow[],
  key: string,
  message: string,
): PlaylistRow[] {
  return replaceRow(rows, key, (row) => ({
    ...row,
    status: "failed",
    candidates: [],
    selected: null,
    error: message,
  }));
}

/**
 * 把一次搜索结果写进对应行。
 *
 * 候选与择优都只看「已上架」的谱面集（ranked / approved）：歌单导入只关心能正常
 * 计分的谱面，graveyard 与 pending 收进收藏夹没有意义。候选池先在本地过滤一次，
 * 是为了让换选列表和自动择优使用同一个池子——否则会出现「自动选中的那个不在
 * 换选列表里」这种自相矛盾的界面。
 */
export function applySearchResult(
  rows: PlaylistRow[],
  key: string,
  beatmapsets: OnlineBeatmapset[],
  options: PickOptions = {},
): PlaylistRow[] {
  return replaceRow(rows, key, (row) => {
    const pool = beatmapsets.filter((item) => isRankedStatus(item.status));
    const selected = pickBestCandidate(row.entry, pool, options);
    return {
      ...row,
      status: selected ? "matched" : "unmatched",
      candidates: rankCandidates(row.entry, pool, ALTERNATIVE_LIMIT),
      selected,
      error: null,
      manual: false,
    };
  });
}

/**
 * 用户手动改选。`beatmapsetId` 为 null 表示清空选择。
 *
 * 只能从已经列出的候选里选：允许自由输入会让用户录进一个从未被搜索验证过的谱面集，
 * 那等于绕过了整条匹配链路。
 */
export function chooseRowCandidate(
  rows: PlaylistRow[],
  key: string,
  beatmapsetId: number | null,
): PlaylistRow[] {
  return replaceRow(rows, key, (row) => {
    if (beatmapsetId === null) {
      return {
        ...row,
        status: row.candidates.length ? "unmatched" : row.status,
        selected: null,
        manual: false,
      };
    }
    const picked = row.candidates.find(
      (candidate) => candidate.beatmapset.id === beatmapsetId,
    );
    if (!picked) return row;
    return { ...row, status: "matched", selected: picked, manual: true };
  });
}

/** 排除 / 恢复一首歌。与搜索状态互不影响，用户可以反复切换。 */
export function toggleRowSkipped(rows: PlaylistRow[], key: string): PlaylistRow[] {
  return replaceRow(rows, key, (row) => ({ ...row, skipped: !row.skipped }));
}

export interface PlaylistImportSummary {
  total: number;
  /** 尚未开始搜索。 */
  pending: number;
  searching: number;
  matched: number;
  unmatched: number;
  failed: number;
  /** 用户主动排除的数量。 */
  skipped: number;
  /** 实际会写入收藏夹的曲目数（已排除跳过项）。 */
  selected: number;
}

export function summarizeRows(rows: PlaylistRow[]): PlaylistImportSummary {
  const summary: PlaylistImportSummary = {
    total: rows.length,
    pending: 0,
    searching: 0,
    matched: 0,
    unmatched: 0,
    failed: 0,
    skipped: 0,
    selected: 0,
  };
  for (const row of rows) {
    summary[row.status] += 1;
    if (row.skipped) summary.skipped += 1;
    else if (row.selected) summary.selected += 1;
  }
  return summary;
}

/** 搜索进度。`done` 只统计已经出结果（成功或失败）的行。 */
export function searchProgress(rows: PlaylistRow[]): { done: number; total: number } {
  const total = rows.length;
  const done = rows.filter(
    (row) => row.status !== "pending" && row.status !== "searching",
  ).length;
  return { done, total };
}

/** 未匹配与搜索失败的行，界面必须单独列出来，而不是让用户以为全导进去了。 */
export function attentionRows(rows: PlaylistRow[]): PlaylistRow[] {
  return rows.filter(
    (row) => !row.skipped && (row.status === "unmatched" || row.status === "failed"),
  );
}

/**
 * 生成交给收藏夹对话框的候选列表。
 *
 * 规则与在线谱面页的「加入收藏夹」保持一致：选中的谱面集贡献它全部难度的条目。
 * 同一谱面集只取一次（两首歌可能匹配到同一张谱面），避免收藏夹里出现重复项。
 */
export function toCollectionCandidates(
  rows: PlaylistRow[],
  ruleset: Ruleset,
): CollectionCandidate[] {
  const seenSets = new Set<number>();
  const seenBeatmaps = new Set<number>();
  const result: CollectionCandidate[] = [];

  for (const row of rows) {
    if (row.skipped || !row.selected) continue;
    const set = row.selected.beatmapset;
    if (seenSets.has(set.id)) continue;
    seenSets.add(set.id);

    const title = set.title_unicode ?? set.title;
    const artist = set.artist_unicode ?? set.artist;
    const beatmaps = set.beatmaps ?? [];
    if (!beatmaps.length) {
      result.push({
        beatmap_id: null,
        beatmapset_id: set.id,
        checksum: null,
        ruleset,
        difficulty_name: "（谱面集）",
        title,
        artist,
        creator: set.creator,
      });
      continue;
    }
    for (const beatmap of beatmaps) {
      if (seenBeatmaps.has(beatmap.id)) continue;
      seenBeatmaps.add(beatmap.id);
      result.push({
        beatmap_id: beatmap.id,
        beatmapset_id: set.id,
        checksum: beatmap.checksum ?? null,
        ruleset: beatmap.mode ?? ruleset,
        difficulty_name: beatmap.version,
        title,
        artist,
        creator: set.creator,
      });
    }
  }
  return result;
}
