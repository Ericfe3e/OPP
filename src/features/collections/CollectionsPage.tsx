import { PaginatedList } from "../../shared/components/PaginatedList";
import * as Dialog from "@radix-ui/react-dialog";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useBeforeUnload, useLocation, useNavigate } from "react-router-dom";
import {
  FileInput,
  FolderPlus,
  RefreshCw,
  Save,
  Share2,
  X,
} from "lucide-react";
import { Button } from "../../shared/components/ui";
import { NotificationCard } from "../../shared/components/notifications";
import { AppDialog } from "../../shared/components/AppDialog";
import { APP_TIME_ZONE } from "../../shared/lib/format";
import { CollectionExplorer } from "./CollectionExplorer";
import { LazerExportDialog, type LazerExportOptions } from "./LazerExportDialog";
import { StableExportDialog, type StableExportOptions } from "./StableExportDialog";
import { desktopApi } from "../../shared/lib/tauri";
import type {
  CollectionSharePreview,
  BeatmapDownloadProgress,
  BeatmapDownloadResult,
  CollectionDownloadItem,
  CommandError,
  Ruleset,
} from "../../shared/types/osu";
import { resolveDefaultDownloadProvider } from "../online-beatmaps/downloadProvider";
import { createDownloadProgressDisplay } from "../online-beatmaps/downloadProgressDisplay";
import { collectionsQueryKey, collectionSummariesKey, collectionEntriesKey, useCollectionSummaries, useRefreshCollections } from "./api";
import { beginCollectionTask, throwIfCollectionTaskCancelled, updateCollectionTask } from "./taskStatus";
import { ImportRulesetPicker } from "./ImportRulesetPicker";
import { ALL_IMPORT_RULESETS, filterEntriesByRuleset, readImportRulesets, writeImportRulesets } from "./importRuleset";

function ImportPreviewDialog({
  preview,
  busy,
  importRulesets,
  onImportRulesetsChange,
  onCancel,
  onConfirm,
}: {
  preview: CollectionSharePreview | null;
  busy: boolean;
  importRulesets: readonly Ruleset[];
  onImportRulesetsChange: (next: Ruleset[]) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const rulesetInvalid = Boolean(preview?.downloadable_count) && importRulesets.length === 0;
  return (
    <Dialog.Root onOpenChange={(open) => !open && onCancel()} open={Boolean(preview)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[260] bg-black/70 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[270] flex max-h-[min(760px,calc(100vh-32px))] w-[min(720px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-cyan-300/20 bg-[#101724] shadow-2xl outline-none">
          {preview ? (
            <>
              <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] p-6">
                <div>
                  <Dialog.Title className="text-lg font-semibold text-white">导入预览：{preview.name}</Dialog.Title>
                  <Dialog.Description className="mt-1 text-sm text-slate-400">
                    创建者 {preview.creator || "未署名"} · {new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", timeZone: APP_TIME_ZONE }).format(new Date(preview.created_at))}
                  </Dialog.Description>
                </div>
                <Dialog.Close className="text-slate-500 hover:text-white"><X className="size-5" /></Dialog.Close>
              </div>
              <div className="grid grid-cols-3 gap-3 border-b border-white/[0.08] p-5 text-center text-sm">
                <span className="rounded-lg bg-black/15 p-3 text-slate-200">{preview.entries.length}<small className="mt-1 block text-slate-500">难度</small></span>
                <span className="rounded-lg bg-black/15 p-3 text-emerald-200">{preview.downloadable_count}<small className="mt-1 block text-slate-500">可下载</small></span>
                <span className="rounded-lg bg-black/15 p-3 text-amber-200">{preview.unresolved_count}<small className="mt-1 block text-slate-500">无法下载</small></span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <p className="mb-3 text-xs text-slate-500">将导入以下难度（在线分享码为保持短小，只保存精确谱面 ID）：</p>
                <PaginatedList items={preview.entries} pageSize={50} label="导入预览">{(entries) => <div className="space-y-1.5">
                  {entries.map((entry, index) => (
                    <div className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-black/10 px-3 py-2.5" key={entry.id}>
                      <span className={`size-2 rounded-full ${entry.resolved ? "bg-emerald-300" : entry.beatmapset_id ? "bg-cyan-300" : "bg-amber-300"}`} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-slate-200">{entry.title || `谱面 #${entry.beatmap_id ?? index + 1}`} <span className="text-slate-500">[{entry.difficulty_name}]</span></p>
                        <p className="truncate text-xs text-slate-600">{entry.beatmapset_id ? `谱面集 #${entry.beatmapset_id} · 难度 #${entry.beatmap_id}` : entry.artist || "本地谱面引用"}</p>
                      </div>
                    </div>
                  ))}
                </div>}</PaginatedList>
              </div>
              {preview.downloadable_count > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] px-5 py-3">
                  <span className="text-xs font-medium text-slate-300">补齐模式范围</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <ImportRulesetPicker value={importRulesets} onChange={onImportRulesetsChange} />
                    {rulesetInvalid ? <small className="text-xs text-amber-300">请至少选择一种模式</small> : null}
                  </div>
                </div>
              ) : null}
              <div className="flex justify-end gap-2 border-t border-white/[0.08] p-5">
                <Button disabled={busy} onClick={onCancel} variant="ghost">取消</Button>
                <Button
                  disabled={rulesetInvalid}
                  loading={busy}
                  onClick={onConfirm}
                  title={rulesetInvalid ? "请至少选择一种模式" : undefined}
                  variant="primary"
                >
                  {preview.downloadable_count ? "导入并自动补齐" : "确认导入为新收藏夹"}
                </Button>
              </div>
            </>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function CollectionsPage() {
  const queryClient = useQueryClient();
  const collections = useCollectionSummaries();
  const refreshCollections = useRefreshCollections();
  const [manageOpen, setManageOpen] = useState(false);
  const [name, setName] = useState("");
  const [shareCode, setShareCode] = useState("");
  const [preview, setPreview] = useState<CollectionSharePreview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lazerExportOpen, setLazerExportOpen] = useState(false);
  const [stableExportOpen, setStableExportOpen] = useState(false);
  // 补齐 / 写入流程的模式范围：四项全选为默认（与历史行为一致），持久化在独立 key，
  // 与 ModeContext 的全局浏览模式（opp.global-ruleset）语义不同、互不影响。
  const [importRulesets, setImportRulesets] = useState<Ruleset[]>(readImportRulesets);
  const toggleImportRulesets = (next: Ruleset[]) => { setImportRulesets(next); writeImportRulesets(next); };
  const refresh = async (client: "stable" | "lazer") => {
    setBusy(true);
    setNotice(null);
    try {
      await refreshCollections(client);
      setNotice(`已读取 ${client === "lazer" ? "lazer" : "Stable"} 收藏夹。`);
    } catch (caught) {
      setNotice((caught as CommandError).message ?? String(caught));
    } finally {
      setBusy(false);
    }
  };
  const collectionDownloadActive = useRef(false);
  // downloadFoldersToGame 在「无事可做」时留下的原因文案，finalize 沿用而不是覆盖成笼统提示。
  const emptyDownloadNoticeRef = useRef<string | null>(null);
  const [leavePrompt, setLeavePrompt] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const handledAutoDownloadRef = useRef<string | null>(null);
  const hasUnsavedChanges = collections.data?.folders.some((folder) => folder.pending_write && folder.stable_sync !== false) ?? false;

  useEffect(() => {
    const interceptNavigation = (event: MouseEvent) => {
      if (!hasUnsavedChanges || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href]");
      const target = anchor?.getAttribute("href");
      if (!anchor || anchor.target || anchor.download || !target?.startsWith("/") || target === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingNavigation(target);
      setLeavePrompt(true);
    };
    window.addEventListener("click", interceptNavigation, true);
    return () => window.removeEventListener("click", interceptNavigation, true);
  }, [hasUnsavedChanges]);
  useBeforeUnload((event) => {
    if (!hasUnsavedChanges) return;
    event.preventDefault();
    event.returnValue = "";
  });

  useEffect(() => {
    let dispose: (() => void) | undefined;
    let active = true;
    // 并行下载会交替上报各自的曲名，经状态适配器固定为一个进行中的条目，避免提示来回闪烁。
    const progressDisplay = createDownloadProgressDisplay();
    void desktopApi.onBeatmapDownloadProgress((progress: BeatmapDownloadProgress) => {
      if (!collectionDownloadActive.current) return;
      if (progress.phase === "finished") {
        setNotice(`曲包下载完成（成功 ${progress.completed}、跳过 ${progress.skipped}、失败 ${progress.failed}），正在准备安装…`);
        return;
      }
      if (progress.phase === "cancelled") {
        setNotice("缺失曲包下载已取消。");
        return;
      }
      const visible = progressDisplay.update(progress);
      const current = Math.min(progress.total, progress.processed + (progress.phase === "downloading" ? 1 : 0));
      setNotice(`正在下载缺失曲包 ${current}/${progress.total}${visible?.current_title ? `：${visible.current_title}` : ""}`);
    }).then((unlisten) => { if (active) dispose = unlisten; else unlisten(); });
    return () => { active = false; dispose?.(); };
  }, []);

  const changed = useCallback(async (folderId?: string, entryId?: string) => {
    if (!folderId) {
      await queryClient.invalidateQueries({ queryKey: collectionsQueryKey });
      await queryClient.invalidateQueries({ queryKey: ["collection-entries"] });
      return;
    }
    try {
      if (entryId) await desktopApi.removeCollectionEntry(folderId, entryId);
      else await desktopApi.deleteCollection(folderId);
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: collectionSummariesKey }),
        queryClient.invalidateQueries({ queryKey: collectionEntriesKey(folderId) }),
        queryClient.invalidateQueries({ queryKey: collectionsQueryKey }),
      ]);
    }
  }, [queryClient]);
  /**
   * 模式范围筛选：四项全选时直通（与历史行为完全一致，零额外请求）；部分选中时
   * 分页读出各收藏夹条目，取「所选模式 + ruleset 为 null 的老条目」所属的谱面集，
   * 只补齐这些集的缺失曲包。Stable 补齐与 lazer 导出补齐共用同一套纯筛选逻辑。
   */
  const filterDownloadItemsByRuleset = useCallback(async (
    folderIds: string[],
    detectedItems: CollectionDownloadItem[],
  ): Promise<{ items: CollectionDownloadItem[]; rulesetFiltered: CollectionDownloadItem[] | null }> => {
    let rulesetFiltered: CollectionDownloadItem[] | null = null;
    if (importRulesets.length === 0) {
      rulesetFiltered = [];
    } else if (importRulesets.length !== ALL_IMPORT_RULESETS.length) {
      const revisions = new Map((collections.data?.folders ?? []).map((folder) => [folder.id, folder.revision]));
      const allowedSets = new Set<number>();
      for (const folderId of folderIds) {
        let offset = 0;
        for (;;) {
          const page = await desktopApi.queryCollectionEntries(folderId, offset, 200, revisions.get(folderId) ?? 0);
          for (const entry of filterEntriesByRuleset(page.items, importRulesets)) {
            if (entry.beatmapset_id != null) allowedSets.add(entry.beatmapset_id);
          }
          if (!page.items.length || offset + page.items.length >= page.total) break;
          offset += page.items.length;
        }
      }
      rulesetFiltered = detectedItems.filter((item) => allowedSets.has(item.beatmapset_id));
    }
    const effectiveItems = rulesetFiltered ?? detectedItems;
    const items = [...new Map(effectiveItems.map((item) => [item.beatmapset_id, item])).values()];
    return { items, rulesetFiltered };
  }, [collections.data, importRulesets]);

  const downloadFoldersToGame = useCallback(async (
    folderIds: string[],
    options?: { deleteArchives?: boolean },
  ) => {
    const deleteArchives = options?.deleteArchives ?? true;
    await desktopApi.beginCollectionTask();
    setNotice("正在检查收藏夹中的缺失谱面…");
    beginCollectionTask({ phase: "checking", message: "正在检查收藏夹中的缺失谱面和旧 MD5…", processed: 0, total: 0, errors: [] });
    const detectedItems = await desktopApi.getCollectionDownloadItems(folderIds);
    throwIfCollectionTaskCancelled();
    const { items, rulesetFiltered } = await filterDownloadItemsByRuleset(folderIds, detectedItems);
    if (!items.length) {
      // 两种「无事可做」分开说：真没有缺失（原行为），或缺失全被模式筛掉（新增，不许静默成功）。
      const rulesetEmpty = rulesetFiltered !== null && detectedItems.length > 0;
      const message = rulesetEmpty ? "所选模式下没有需要补齐的谱面" : "没有需要下载的缺失曲包";
      emptyDownloadNoticeRef.current = rulesetEmpty ? message : null;
      if (rulesetEmpty) setNotice(message);
      updateCollectionTask({ phase: "completed", message });
      return null;
    }

    const stable = (await desktopApi.getLocalSources()).find((source) => source.client === "stable");
    if (!stable?.valid || !stable.install_root) {
      throw new Error("请先在设置中配置有效的 osu!stable 安装目录，才能将线上谱面自动下载到游戏。");
    }

    const settings = await desktopApi.getSettings();
    const root = stable.install_root.replace(/[\\/]+$/, "");
    // 开启自动删除 .osz 时统一下载到游戏目录内隔离缓存，避免污染用户桌面或常规下载目录。
    const destination = deleteArchives
      ? `${root}\\.opp-stable-cache`
      : (settings.beatmap_download_directory || `${root}\\OPP Downloads`);
    collectionDownloadActive.current = true;
    setNotice(`准备下载 ${items.length} 个缺失曲包…`);
    updateCollectionTask({ phase: "downloading", message: `准备下载 ${items.length} 个缺失曲包…`, processed: 0, total: items.length });
    try {
      // 单次批量下载与单次安装各限 500 个：缺失很多（如备份恢复）时
      // 按批次顺序执行，逐批下载并回填 MD5，聚合结果供后续统一处理。
      const BATCH_LIMIT = 500;
      const batches: (typeof items)[] = [];
      for (let offset = 0; offset < items.length; offset += BATCH_LIMIT) batches.push(items.slice(offset, offset + BATCH_LIMIT));
      let completed = 0;
      let skipped = 0;
      let failed = 0;
      const failures: BeatmapDownloadResult["failures"] = [];
      const archivePaths: string[] = [];
      let installedSets = 0;
      let extractedSets = 0;
      let resolvedEntries = 0;
      let unresolvedEntries = 0;
      for (let index = 0; index < batches.length; index++) {
        const download = await desktopApi.downloadOnlineBeatmapsets({
          destination,
          provider: resolveDefaultDownloadProvider(settings),
          overwrite: false,
          include_video: settings.include_video_in_beatmap_downloads,
          open_after_download: false,
          items: batches[index],
        });
        throwIfCollectionTaskCancelled();
        completed += download.completed;
        skipped += download.skipped;
        failed += download.failed;
        failures.push(...download.failures);
        const paths = download.completed_paths ?? [];
        archivePaths.push(...paths);
        updateCollectionTask({
          phase: "downloading",
          message: `已下载 ${index + 1}/${batches.length} 批，累计 ${archivePaths.length} 个曲包…`,
          processed: Math.min(items.length, completed + skipped + failed),
          total: items.length,
        });
        if (!paths.length) continue;
        setNotice(`正在解压本批 ${paths.length} 个曲包进 Songs（累计 ${archivePaths.length} 个）并计算收藏难度 MD5…`);
        updateCollectionTask({
          phase: "installing",
          message: `正在解压第 ${index + 1}/${batches.length} 批的 ${paths.length} 个曲包进 Songs…`,
          processed: 0,
          total: paths.length,
          errors: failures.map((failure) => `#${failure.beatmapset_id} ${failure.title}：${failure.message}`),
        });
        const install = await desktopApi.installCollectionDownloads(folderIds, paths, deleteArchives);
        throwIfCollectionTaskCancelled();
        installedSets += install.installed_sets;
        extractedSets += install.extracted_sets;
        resolvedEntries += install.resolved_entries;
        unresolvedEntries += install.unresolved_entries;
      }
      if (!archivePaths.length) {
        throw new Error(failed ? "缺失曲包下载失败，请检查下载源后重试。" : "没有找到可用于补齐收藏夹的曲包文件。");
      }
      changed();
      return {
        download: { destination, total: items.length, completed, skipped, failed, cancelled: false, failures, completed_paths: archivePaths },
        install: { installed_sets: installedSets, extracted_sets: extractedSets, resolved_entries: resolvedEntries, unresolved_entries: unresolvedEntries },
        deleteArchives,
      };
    } finally {
      collectionDownloadActive.current = false;
    }
  }, [changed, filterDownloadItemsByRuleset]);
  const downloadMissingBeatmapsToGame = useCallback(() => downloadFoldersToGame((collections.data?.folders ?? []).filter((folder) => folder.source !== "lazer" && folder.stable_sync !== false).map((folder) => folder.id)), [collections.data?.folders, downloadFoldersToGame]);
  const finalizeCollections = useCallback(async (
    completed: Awaited<ReturnType<typeof downloadFoldersToGame>>,
    options?: { launchStable?: boolean },
  ) => {
    const rebuildOsuDb = Boolean(completed && completed.install.extracted_sets > 0);
    const launchStable = options?.launchStable ?? false;
    setBusy(true);
    try {
      throwIfCollectionTaskCancelled();
      setNotice("正在安全写回 osu!stable/collection.db…");
      updateCollectionTask({ phase: "writing", message: "曲包 MD5 已准备完成，正在统一写回 collection.db…", processed: 0, total: 1 });
      // osu! 运行中写 collection.db 会被游戏退出时覆盖（且无法安全重建 osu!.db），此时延期：
      // 下载与解压已完成，写回由 StableWriteBackWatcher 在游戏退出后自动补上。
      let written: Awaited<ReturnType<typeof desktopApi.writeStableCollections>> | null = null;
      let deferred = false;
      try {
        written = await desktopApi.writeStableCollections({ rebuildOsuDb, launchStable });
      } catch (caught) {
        // 游戏运行中：延期由全局监视器在游戏退出后补写。
        if ((caught as CommandError)?.code === "GAME_RUNNING") {
          deferred = true;
        } else if ((caught as CommandError)?.code === "COLLECTION_CONFLICT") {
          // osu! 退出时会重写 collection.db 导致指纹过期（常见且必然发生）：
          // 先合并游戏侧收藏再重试一次，免去用户手动“读取 Stable”。
          await desktopApi.refreshCollections("stable");
          throwIfCollectionTaskCancelled();
          written = await desktopApi.writeStableCollections({ rebuildOsuDb, launchStable });
        } else {
          throw caught;
        }
      }
      throwIfCollectionTaskCancelled();
      if (deferred) {
        const message = completed
          ? `${completed.install.extracted_sets} 个曲包已解压进 Songs；检测到 osu!stable 正在运行，请先关闭游戏，OPP 会在退出后自动写回收藏夹（如需让新曲包完整入库，关闭游戏后再点一次“导出给 Stable”）。`
          : "检测到 osu!stable 正在运行，收藏夹更改将在游戏退出后自动写回（重启 osu! 后在游戏内生效）。";
        setNotice(message);
        updateCollectionTask({ phase: "completed", message, processed: 1, total: 1 });
        changed();
        return true;
      }
      if (!completed) {
        // downloadFoldersToGame 在「无事可做」时已把原因写进 emptyDownloadNoticeRef
        // （含「缺失全被模式筛掉」的情况），这里沿用，不覆盖成笼统提示。
        const fallback = `已写回 ${written!.written_folders} 个收藏夹，没有需要下载的缺失曲包${launchStable ? "，已自动启动 osu!stable" : ""}。`;
        const message = emptyDownloadNoticeRef.current ?? fallback;
        emptyDownloadNoticeRef.current = null;
        setNotice(message);
        updateCollectionTask({ phase: "completed", message, processed: 1, total: 1 });
        changed();
        return true;
      }
      // 曲包已在 install 步骤解压进 Songs，并按需完成 osu!.db 备份重建与自动清理 .osz：
      // 部分下载失败不影响整体完成态，失败项仍列在错误信息里供逐个处理。
      const extracted = completed.install.extracted_sets;
      const errors = completed.download.failures.map((failure) => `#${failure.beatmapset_id} ${failure.title}：${failure.message}`);
      const cleanupHint = completed.deleteArchives ? "并自动清理临时 .osz 曲包" : "";
      const rebuildHint = rebuildOsuDb ? "，已自动备份并移走 osu!.db 以触发全量入库（旧库留作 osu!.db.opp-bak）" : "";
      const launchHint = launchStable ? "，已自动启动 osu!stable 载入新谱面与收藏夹" : "；启动 osu!stable 后将自动全量扫描入库";
      const message = `已写回 ${written!.written_folders} 个收藏夹，${extracted} 个曲包已解压进 Songs${cleanupHint}${rebuildHint}${launchHint}${errors.length ? `；${errors.length} 项下载失败` : ""}。`;
      setNotice(message);
      updateCollectionTask({ phase: "completed", message, processed: completed.download.total, total: completed.download.total, errors });
      changed();
      return errors.length === 0;
    } catch (caught) {
      const message = (caught as CommandError).message ?? String(caught);
      setNotice(message);
      updateCollectionTask({ phase: "failed", message: "写回收藏夹失败", errors: [message] });
      return false;
    } finally {
      setBusy(false);
    }
  }, [changed]);
  const downloadOneFolder = useCallback(async (folderId: string) => {
    try {
      if (collections.data?.folders.find((folder) => folder.id === folderId)?.stable_sync === false) {
        await desktopApi.enableCollectionStableSync(folderId);
        await changed();
      }
      const result = await downloadFoldersToGame([folderId]);
      await finalizeCollections(result);
    } catch (caught) {
      const message = (caught as CommandError).message ?? String(caught);
      updateCollectionTask({ phase: "failed", message: "收藏夹补齐失败", errors: [message] });
      throw caught;
    }
  }, [changed, collections.data?.folders, downloadFoldersToGame, finalizeCollections]);

  // 歌单导入页勾选「写入后自动补齐缺失谱面」跳转过来时，自动启动该收藏夹补齐，并立即清空路由 state 防刷新重跑。
  useEffect(() => {
    const folderId = (location.state as { autoDownloadFolderId?: string } | null)?.autoDownloadFolderId;
    if (!folderId || !collections.data || handledAutoDownloadRef.current === folderId) return;
    handledAutoDownloadRef.current = folderId;
    navigate("/collections", { replace: true, state: null });
    void downloadOneFolder(folderId).catch(() => undefined);
  }, [collections.data, downloadOneFolder, location.state, navigate]);

  useEffect(() => {
    if (!collections.data) return;
    let cancelled = false;
    void desktopApi.getCollectionSyncStatus().then((status) => {
      if (cancelled) return;
      if (!status.in_sync) {
        setNotice(status.game_changed ? "游戏收藏夹已变更，点击“读取 Stable”将重新读取 Stable 数据。" : "软件收藏夹有待写回的更改。");
      }
      if (status.missing_downloadable_count > 0) {
        setNotice(`收藏夹发现 ${status.missing_downloadable_count} 个缺失谱面集，可点击“导出给 Stable”处理。`);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [collections.data]);
  const create = async () => { if (!name.trim()) return; setBusy(true); try { await desktopApi.createCollection(name.trim(), ""); setName(""); changed(); } finally { setBusy(false); } };
  const importShare = async () => { setBusy(true); try { setPreview(await desktopApi.previewCollectionShare(shareCode)); } catch (caught) { setNotice((caught as CommandError).message ?? String(caught)); } finally { setBusy(false); } };
  const importArchive = async () => {
    const path = await open({ multiple: false, filters: [{ name: "谱面压缩包", extensions: ["osz", "zip"] }] });
    if (typeof path !== "string") return;
    setBusy(true);
    try {
      const folder = await desktopApi.importCollectionArchive(path);
      await queryClient.invalidateQueries({ queryKey: collectionsQueryKey });
      setNotice(`已从压缩包创建“${folder.name}”，导入 ${folder.entries.length} 个难度。`);
    } catch (caught) { setNotice((caught as CommandError).message ?? String(caught)); }
    finally { setBusy(false); }
  };
  const confirmImport = async () => { setBusy(true); try { const shouldDownload = Boolean(preview?.downloadable_count); const imported = await desktopApi.importCollectionShare(shareCode); setShareCode(""); setPreview(null); changed(); if (shouldDownload) { const result = await downloadFoldersToGame([imported.id]); await finalizeCollections(result); } else { const message = `已导入“${imported.name}”，包含 ${imported.entries.length} 个难度。`; setNotice(message); updateCollectionTask({ phase: "completed", message }); } } catch (caught) { const message = (caught as CommandError).message ?? String(caught); setNotice(message); updateCollectionTask({ phase: "failed", message: "分享码导入补齐失败", errors: [message] }); } finally { setBusy(false); } };
  const writeWithAutoDownload = async () => {
    setBusy(true);
    try {
      const completed = await downloadMissingBeatmapsToGame();
      return await finalizeCollections(completed);
    } catch (caught) {
      const message = (caught as CommandError).message ?? String(caught);
      setNotice(message);
      updateCollectionTask({ phase: "failed", message: "收藏夹同步失败", errors: [message] });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const exportToStable = async (folderIds: string[], options: StableExportOptions) => {
    setStableExportOpen(false);
    setBusy(true);
    try {
      const folderMap = new Map((collections.data?.folders ?? []).map((folder) => [folder.id, folder]));
      for (const folderId of folderIds) {
        if (folderMap.get(folderId)?.stable_sync === false) {
          await desktopApi.enableCollectionStableSync(folderId);
        }
      }
      const completed = await downloadFoldersToGame(folderIds, { deleteArchives: options.deleteArchives });
      return await finalizeCollections(completed, { launchStable: options.autoLaunch });
    } catch (caught) {
      const message = (caught as CommandError).message ?? String(caught);
      setNotice(message);
      updateCollectionTask({ phase: "failed", message: "导出给 Stable 失败", errors: [message] });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const exportToLazer = async (folderIds: string[], options: LazerExportOptions) => {
    setLazerExportOpen(false);
    const directory = await open({ directory: true, multiple: false });
    if (typeof directory !== "string") return;
    setBusy(true);
    let taskStarted = false;
    try {
      const archivePaths: string[] = [];
      const downloadFailures: BeatmapDownloadResult["failures"] = [];
      let rulesetEmpty = false;
      if (options.downloadMissing && importRulesets.length > 0) {
        await desktopApi.beginCollectionTask();
        taskStarted = true;
        setNotice("正在检查所选收藏夹的缺失谱面…");
        beginCollectionTask({ phase: "checking", message: "正在检查要导出到 lazer 的缺失谱面…", processed: 0, total: 0, errors: [] });
        const detectedItems = await desktopApi.getCollectionDownloadItems(folderIds);
        throwIfCollectionTaskCancelled();
        const { items, rulesetFiltered } = await filterDownloadItemsByRuleset(folderIds, detectedItems);
        rulesetEmpty = rulesetFiltered !== null && detectedItems.length > 0 && items.length === 0;
        if (items.length > 0) {
          const settings = await desktopApi.getSettings();
          const trimmedDir = directory.replace(/[\\/]+$/, "");
          // 开启自动删除 .osz 时固定下载到导出目录内临时缓存，绝不污染用户桌面或默认下载目录。
          const destination = options.deleteArchives
            ? `${trimmedDir}\\.opp-lazer-cache`
            : (settings.beatmap_download_directory || `${trimmedDir}\\.opp-lazer-cache`);
          collectionDownloadActive.current = true;
          try {
            const BATCH_LIMIT = 500;
            const batches: (typeof items)[] = [];
            for (let offset = 0; offset < items.length; offset += BATCH_LIMIT) batches.push(items.slice(offset, offset + BATCH_LIMIT));
            let processed = 0;
            setNotice(`正在下载 ${items.length} 个缺失曲包，准备打包到 lazer 导出目录…`);
            updateCollectionTask({ phase: "downloading", message: `准备下载 ${items.length} 个缺失曲包…`, processed: 0, total: items.length });
            for (let index = 0; index < batches.length; index++) {
              const download = await desktopApi.downloadOnlineBeatmapsets({
                destination,
                provider: resolveDefaultDownloadProvider(settings),
                overwrite: false,
                include_video: settings.include_video_in_beatmap_downloads,
                open_after_download: false,
                items: batches[index],
              });
              throwIfCollectionTaskCancelled();
              processed += download.completed + download.skipped + download.failed;
              downloadFailures.push(...download.failures);
              archivePaths.push(...(download.completed_paths ?? []));
              updateCollectionTask({
                phase: "downloading",
                message: `已下载 ${index + 1}/${batches.length} 批，累计 ${archivePaths.length} 个曲包…`,
                processed: Math.min(items.length, processed),
                total: items.length,
                errors: downloadFailures.map((failure) => `#${failure.beatmapset_id} ${failure.title}：${failure.message}`),
              });
            }
          } finally {
            collectionDownloadActive.current = false;
          }
        }
        setNotice("正在解压曲包并生成 lazer 导入目录…");
        updateCollectionTask({ phase: "installing", message: "正在解压曲包、回填精确 MD5 并写出 collection.db…", processed: 0, total: Math.max(1, archivePaths.length) });
      }
      const result = await desktopApi.exportLazerBundle(
        directory,
        folderIds,
        archivePaths.length ? archivePaths : undefined,
        options.deleteArchives,
      );
      if (archivePaths.length) {
        await changed();
      }
      const cleanupHint = options.deleteArchives && archivePaths.length > 0
        ? "，并已自动清理临时 .osz 曲包"
        : "";
      const rulesetHint = rulesetEmpty
        ? "；所选模式下没有需要补齐的谱面"
        : "";
      const failedHint = downloadFailures.length > 0
        ? `；${downloadFailures.length} 个曲包下载失败`
        : "";
      const missing = result.missing_maps > 0
        ? `；另有 ${result.missing_maps} 个难度本地没有文件，未随行`
        : "";
      const message = `已导出 ${result.written_folders} 个收藏夹、${result.copied_sets} 个谱面集到 ${result.directory}${cleanupHint}${rulesetHint}${failedHint}${missing}。打开 osu!lazer → 设置 → 常规 → 运行设置向导，下一步到“导入”并选择该文件夹，谱面会先导入，收藏夹随后合并。`;
      setNotice(message);
      if (taskStarted) {
        updateCollectionTask({
          phase: "completed",
          message,
          processed: 1,
          total: 1,
          errors: downloadFailures.map((failure) => `#${failure.beatmapset_id} ${failure.title}：${failure.message}`),
        });
      }
    } catch (caught) {
      const message = (caught as CommandError).message ?? String(caught);
      setNotice(message);
      if (taskStarted) {
        updateCollectionTask({ phase: "failed", message: "导出给 lazer 失败", errors: [message] });
      }
    } finally {
      setBusy(false);
    }
  };
  const completeLeave = () => { const target = pendingNavigation; setLeavePrompt(false); setPendingNavigation(null); if (target) navigate(target); };
  const saveAndLeave = async () => { if (await writeWithAutoDownload()) completeLeave(); };
  const discardAndLeave = completeLeave;
  const stay = () => { setLeavePrompt(false); setPendingNavigation(null); };

  return <>
    <CollectionExplorer folders={collections.data?.folders ?? []} loading={collections.isLoading} failed={collections.isError} onRetry={() => void collections.refetch()} onChanged={changed} onDownload={downloadOneFolder} onNotice={setNotice} toolbar={<>
      <Button onClick={() => setManageOpen(true)} size="sm" variant="secondary"><FolderPlus className="size-4" />新建 / 导入</Button>
      <Button disabled={busy} onClick={() => void refresh("stable")} size="sm" variant="secondary"><RefreshCw className="size-3.5" />读取 Stable</Button>
      <Button disabled={busy} onClick={() => void refresh("lazer")} size="sm" variant="secondary"><RefreshCw className="size-3.5" />读取 lazer</Button>
      <Button disabled={busy} onClick={() => setLazerExportOpen(true)} size="sm" variant="secondary"><Share2 className="size-3.5" />导出给 lazer</Button>
      <Button loading={busy} onClick={() => setStableExportOpen(true)} size="sm" variant="secondary"><Save className="size-3.5" />导出给 Stable</Button>
    </>} />
    {notice ? <NotificationCard className="fixed bottom-5 left-1/2 z-[100] -translate-x-1/2" description={notice} onClose={() => setNotice(null)} title="收藏夹提示" tone="info" /> : null}
    <Dialog.Root open={manageOpen} onOpenChange={setManageOpen}><Dialog.Portal><Dialog.Overlay className="collection-dialog-overlay" /><Dialog.Content className="collection-modal"><Dialog.Title>新建与导入</Dialog.Title><Dialog.Description>创建自己的收藏夹，或导入分享码和谱面压缩包。</Dialog.Description>
      <form onSubmit={(event) => { event.preventDefault(); void create().catch((error) => setNotice(String(error))); }}><label className="text-sm">收藏夹名称<input className="mt-2" value={name} onChange={(e) => setName(e.target.value)} placeholder="我的练习曲包" maxLength={120} /></label><Button className="mt-3" disabled={busy || !name.trim()} type="submit">创建收藏夹</Button></form>
      <div className="mt-6 border-t border-white/10 pt-5"><h3 className="text-sm">导入分享码</h3><textarea className="mt-3 h-24 w-full rounded-lg bg-black/20 p-3 text-xs" value={shareCode} onChange={(e) => { setShareCode(e.target.value); setPreview(null); }} placeholder="粘贴 OPPC2.… 分享码" /><Button disabled={busy || !shareCode.trim()} onClick={() => void importShare()} className="mt-2" variant="secondary">解析分享码</Button></div>
      <div className="mt-6 border-t border-white/10 pt-5"><Button disabled={busy} onClick={() => void importArchive()} variant="secondary"><FileInput className="size-4" />导入压缩包</Button><p className="mt-2 text-xs text-slate-400">支持 .osz 和含 .osu 的 .zip 文件。</p></div>
      <div className="mt-5 text-xs text-slate-400">{collections.data?.sources.map((source) => <p className="mt-2" key={source.client}>{source.client}: {source.message}</p>)}</div>
      <div className="collection-modal-actions"><Dialog.Close>完成</Dialog.Close></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
    <ImportPreviewDialog
      busy={busy}
      importRulesets={importRulesets}
      onCancel={() => setPreview(null)}
      onConfirm={() => void confirmImport()}
      onImportRulesetsChange={toggleImportRulesets}
      preview={preview}
    />
    {lazerExportOpen ? (
      <LazerExportDialog
        busy={busy}
        folders={collections.data?.folders ?? []}
        importRulesets={importRulesets}
        onCancel={() => setLazerExportOpen(false)}
        onConfirm={(folderIds, options) => void exportToLazer(folderIds, options)}
        onImportRulesetsChange={toggleImportRulesets}
      />
    ) : null}
    {stableExportOpen ? (
      <StableExportDialog
        busy={busy}
        folders={collections.data?.folders ?? []}
        importRulesets={importRulesets}
        onCancel={() => setStableExportOpen(false)}
        onConfirm={(folderIds, options) => void exportToStable(folderIds, options)}
        onImportRulesetsChange={toggleImportRulesets}
      />
    ) : null}
    <AppDialog closeDisabled={busy} description="收藏夹修改已保存在 OPP。离开前是否写回 osu!stable？" footer={<><Button disabled={busy} onClick={stay} variant="ghost">留在此页</Button><Button disabled={busy} onClick={discardAndLeave} variant="secondary">暂不写回</Button><Button loading={busy} onClick={() => void saveAndLeave()}><Save className="size-4" />写回并离开</Button></>} onOpenChange={(open) => { if (!open && !busy) stay(); }} open={leavePrompt} size="sm" title="收藏夹尚未写回游戏"><p className="text-sm leading-6 text-slate-300">选择暂不写回只会离开当前页面，不会丢失 OPP 中的修改。</p></AppDialog>
  </>;
}
