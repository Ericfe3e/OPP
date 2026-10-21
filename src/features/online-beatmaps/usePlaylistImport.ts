import { useCallback, useRef, useState } from "react";
import { desktopApi } from "../../shared/lib/tauri";
import { errorMessage } from "../../shared/lib/format";
import type { OnlineBeatmapset, Ruleset } from "../../shared/types/osu";
import {
  buildPlaylistSearchPlans,
  isRankedStatus,
  pickBestCandidate,
  type PlaylistEntry,
} from "./playlistModel";
import {
  MAX_CONSECUTIVE_FAILURES,
  MAX_SEARCH_REQUESTS,
  applySearchResult,
  createRows,
  entriesFromTracks,
  isRateLimitError,
  markRowFailed,
  markRowSearching,
  resolvePlaylistInput,
  type PlaylistRow,
} from "./playlistImportModel";

/**
 * 歌单导入的编排层：负责拉歌单、逐首搜索、维护进度。
 *
 * 匹配与状态迁移都在 `playlistImportModel.ts` 里以纯函数实现，这里只处理副作用，
 * 这样界面上任何一行显示成什么样，都能脱离网络单独验证。
 */

export type PlaylistImportPhase = "idle" | "loading" | "searching" | "done";

/**
 * 并发上限。
 *
 * osu! 官方接口限流约 1200 次/分钟，3 路并发远低于阈值；更重要的是单曲搜索会打到
 * 同一套后端，串行等待会让 58 首的歌单拖到一两分钟。3 是「够快又不冒烟」的折中。
 */
const SEARCH_CONCURRENCY = 3;

/** 固定并发的任务池：按顺序取任务，任何一个失败都不影响其它任务继续。 */
async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await worker(item);
    }
  });
  await Promise.all(runners);
}

export type PlaylistStopReason = "rate-limit" | "too-many-requests" | "network";

export function usePlaylistImport(ruleset: Ruleset) {
  const [rows, setRows] = useState<PlaylistRow[]>([]);
  const [phase, setPhase] = useState<PlaylistImportPhase>("idle");
  const [playlistName, setPlaylistName] = useState<string | null>(null);
  const [declaredTotal, setDeclaredTotal] = useState<number | null>(null);
  const [unavailableCount, setUnavailableCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** 本轮已发出的请求数，用于界面提示与上限判断。 */
  const [requestCount, setRequestCount] = useState(0);
  const [stopReason, setStopReason] = useState<PlaylistStopReason | null>(null);
  /**
   * 运行令牌。每次开始或取消都会自增，异步回调只在自己仍是当前令牌时写状态。
   * 这样用户中途换歌单或关闭面板时，上一轮迟到的搜索结果不会写进新一轮的行里。
   */
  const runRef = useRef(0);
  /** 计数器用 ref：state 更新是异步的，并发 worker 里必须读到即时值。 */
  const requestRef = useRef(0);
  const failureRef = useRef(0);
  /** 熔断开关。置位后所有 worker 在下一个检查点退出。 */
  const stopRef = useRef(false);

  const halt = useCallback((reason: PlaylistStopReason, message: string) => {
    stopRef.current = true;
    setStopReason(reason);
    setError(message);
    setPhase("done");
  }, []);

  /**
   * 逐级搜索一首歌：按「精确 → 宽松」的计划依次尝试，第一次拿到可信匹配就停。
   *
   * 只有失败才会继续下一级，所以正常歌单的请求数几乎不增加；而卡在召回阶段的那些歌
   * （写法差异、罗马字与原文不一致）多出的请求正好用在这里。已返回的候选全部合并
   * 写进同一行，用户换选时能看到每一级搜到的东西。
   */
  const searchOne = useCallback(
    async (row: PlaylistRow, token: number) => {
      const plans = buildPlaylistSearchPlans(row.entry, ruleset);
      const collected: OnlineBeatmapset[] = [];
      let lastError: unknown = null;
      for (const plan of plans) {
        if (token !== runRef.current || stopRef.current) return;
        if (requestRef.current >= MAX_SEARCH_REQUESTS) {
          halt(
            "too-many-requests",
            `本次导入已发出 ${MAX_SEARCH_REQUESTS} 次请求，为保护接口额度已停止核对。已完成的匹配结果保留，可直接继续使用或下次接着导。`,
          );
          return;
        }
        try {
          const page = await desktopApi.searchOnlineBeatmapsets(plan.query);
          requestRef.current += 1;
          setRequestCount(requestRef.current);
          failureRef.current = 0;
          collected.push(...(page.beatmapsets ?? []));
          const confident = pickBestCandidate(
            row.entry,
            collected.filter((set) => isRankedStatus(set.status)),
          );
          if (confident) break;
        } catch (caught) {
          requestRef.current += 1;
          setRequestCount(requestRef.current);
          failureRef.current += 1;
          lastError = caught;
          const message = errorMessage(caught);
          if (isRateLimitError(message)) {
            halt(
              "rate-limit",
              "osu! 接口返回「请求过于频繁」（429），已停止核对。约 1 分钟后重新点「解析并匹配」即可继续，已完成的匹配结果不受影响。",
            );
            return;
          }
          if (failureRef.current >= MAX_CONSECUTIVE_FAILURES) {
            halt(
              "network",
              `连续 ${MAX_CONSECUTIVE_FAILURES} 次请求失败，已停止核对，避免继续发出注定失败的请求。请检查网络或代理后重试。最后一次错误：${message}`,
            );
            return;
          }
        }
      }
      if (token !== runRef.current) return;
      if (collected.length) {
        setRows((current) => applySearchResult(current, row.key, collected));
        return;
      }
      // 一级都没抛错却拿不到结果，说明"这首歌在 osu! 里没有上架谱面"，
      // 属于未匹配而不是失败——把两者混为一谈会让用户去点一个永远没用处的重试。
      setRows((current) =>
        lastError
          ? markRowFailed(current, row.key, errorMessage(lastError))
          : applySearchResult(current, row.key, []),
      );
    },
    [halt, ruleset],
  );

  const searchAll = useCallback(
    async (initial: PlaylistRow[], token: number) => {
      await runPool(initial, SEARCH_CONCURRENCY, async (row) => {
        if (token !== runRef.current) return;
        setRows((current) => markRowSearching(current, row.key));
        await searchOne(row, token);
      });
      if (token === runRef.current) setPhase("done");
    },
    [searchOne],
  );

  const start = useCallback(
    async (input: string) => {
      const resolved = resolvePlaylistInput(input);
      if (resolved.kind === "empty") {
        setError("没解析出任何曲目。请粘贴歌单链接，或每行一首「歌名 - 歌手」。");
        return;
      }
      const token = runRef.current + 1;
      runRef.current = token;
      stopRef.current = false;
      requestRef.current = 0;
      failureRef.current = 0;
      setRequestCount(0);
      setStopReason(null);
      setError(null);
      setRows([]);
      setPlaylistName(null);
      setDeclaredTotal(null);
      setUnavailableCount(0);
      setPhase("loading");

      let entries: PlaylistEntry[];
      if (resolved.kind === "playlist") {
        try {
          const playlist = await desktopApi.fetchNeteasePlaylist(resolved.playlistId);
          if (token !== runRef.current) return;
          entries = entriesFromTracks(playlist.tracks);
          setPlaylistName(playlist.name || null);
          setDeclaredTotal(playlist.total || null);
          setUnavailableCount(playlist.unavailable_count);
        } catch (caught) {
          if (token !== runRef.current) return;
          setError(errorMessage(caught));
          setPhase("idle");
          return;
        }
        if (!entries.length) {
          setError("这个歌单里没有可读取的曲目。");
          setPhase("idle");
          return;
        }
      } else {
        entries = resolved.entries;
      }

      const initial = createRows(entries);
      setRows(initial);
      setPhase("searching");
      await searchAll(initial, token);
    },
    [searchAll],
  );

  /** 重试单首（搜索失败的项），同样走完整的降级链。 */
  const retryRow = useCallback(
    async (key: string) => {
      const row = rows.find((item) => item.key === key);
      if (!row) return;
      const token = runRef.current;
      setRows((current) => markRowSearching(current, key));
      await searchOne(row, token);
    },
    [rows, searchOne],
  );

  /** 取消当前这一轮：迟到的结果会被令牌拦掉，已出的结果保留。 */
  const cancel = useCallback(() => {
    runRef.current += 1;
    setPhase((current) => (current === "searching" || current === "loading" ? "done" : current));
    setRows((current) => current.map((row) => (row.status === "searching" ? { ...row, status: "pending" } : row)));
  }, []);

  const reset = useCallback(() => {
    runRef.current += 1;
    stopRef.current = true;
    requestRef.current = 0;
    failureRef.current = 0;
    setRequestCount(0);
    setStopReason(null);
    setRows([]);
    setPhase("idle");
    setPlaylistName(null);
    setDeclaredTotal(null);
    setUnavailableCount(0);
    setError(null);
  }, []);

  return {
    rows,
    setRows,
    phase,
    playlistName,
    declaredTotal,
    unavailableCount,
    error,
    setError,
    requestCount,
    stopReason,
    start,
    retryRow,
    cancel,
    reset,
  };
}
