import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { AlertTriangle, ExternalLink, ListMusic, Loader2, RotateCcw, SkipForward, Undo2, X } from "lucide-react";
import { desktopApi } from "../../shared/lib/tauri";
import { errorMessage } from "../../shared/lib/format";
import type { OnlineBeatmapset, Ruleset } from "../../shared/types/osu";
import { openCollectionDialog } from "../collections/events";
import { usePlaylistImport } from "./usePlaylistImport";
import {
  attentionRows,
  chooseRowCandidate,
  searchProgress,
  summarizeRows,
  toggleRowSkipped,
  toCollectionCandidates,
  type PlaylistRow,
} from "./playlistImportModel";
import "./playlistImport.css";

const STATUS_LABEL: Record<PlaylistRow["status"], string> = {
  pending: "待搜索",
  searching: "搜索中",
  matched: "已匹配",
  unmatched: "未找到",
  failed: "搜索失败",
};

function setTitle(set: OnlineBeatmapset) {
  return set.title_unicode || set.title;
}

function setArtist(set: OnlineBeatmapset) {
  return set.artist_unicode || set.artist;
}

function scorePercent(score: number) {
  return `${Math.round(score * 100)}%`;
}

function RowStatus({ row }: { row: PlaylistRow }) {
  if (row.status === "matched" && row.selected) {
    return <span className="pl-status" data-status="matched">{STATUS_LABEL.matched} {scorePercent(row.selected.score)}{row.manual ? " · 手动" : ""}</span>;
  }
  return <span className="pl-status" data-status={row.status}>{row.status === "searching" ? <><Loader2 className="pl-spin" />{STATUS_LABEL.searching}</> : STATUS_LABEL[row.status]}</span>;
}

/** 一行：歌单原条目 → 匹配结果 → 换选 / 排除。 */
function ReviewRow({ row, onChange, onSkip, onRetry, onOpenSite }: {
  row: PlaylistRow;
  onChange: (beatmapsetId: number | null) => void;
  onSkip: () => void;
  onRetry: () => void;
  onOpenSite: (beatmapsetId: number) => void;
}) {
  const selected = row.selected?.beatmapset ?? null;
  const cover = selected?.covers?.list ?? selected?.covers?.card ?? null;
  return <li className="pl-row" data-status={row.status} data-skipped={row.skipped || undefined}>
    <span className="pl-index" aria-hidden="true">{row.entry.line}</span>
    <div className="pl-source">
      <strong title={row.entry.title}>{row.entry.title}</strong>
      <small>{row.entry.artist || "歌单未写歌手"}</small>
    </div>
    <div className="pl-match">
      <RowStatus row={row} />
      {row.status === "failed" && row.error ? <small className="pl-error">{row.error}</small> : null}
      {!selected && row.status === "unmatched" ? <small className="pl-hint">{row.candidates.length ? "分数过低，需手动确认" : "搜索没有返回候选"}</small> : null}
      {selected ? <div className="pl-selected">
        {cover ? <img src={cover} alt="" loading="lazy" /> : null}
        <span>
          <strong title={setTitle(selected)}>{setTitle(selected)}</strong>
          <small>{setArtist(selected)} · {selected.creator} · ♥ {selected.favourite_count ?? 0}</small>
        </span>
      </div> : null}
    </div>
    <div className="pl-actions">
      {row.candidates.length ? <select
        aria-label={`为「${row.entry.title}」换选谱面`}
        value={selected?.id ?? ""}
        onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
      >
        <option value="">不收录</option>
        {row.candidates.map((candidate) => <option key={candidate.beatmapset.id} value={candidate.beatmapset.id}>
          {setTitle(candidate.beatmapset)} — {candidate.beatmapset.creator}（{scorePercent(candidate.score)}）
        </option>)}
      </select> : null}
      {selected ? <button aria-label="在浏览器中打开该谱面" title="在浏览器打开" onClick={() => onOpenSite(selected.id)}><ExternalLink /></button> : null}
      {row.status === "failed" ? <button onClick={onRetry} title="重新搜索这一首"><RotateCcw /></button> : null}
      <button aria-pressed={row.skipped} onClick={onSkip} title={row.skipped ? "恢复收录" : "本次不收录"}>
        {row.skipped ? <Undo2 /> : <SkipForward />}
      </button>
    </div>
  </li>;
}

type PlaylistImporter = ReturnType<typeof usePlaylistImport>;

/**
 * 面板内容。
 *
 * 状态（`importer` 与输入框文本）由外层持有：Radix 的 Dialog.Content 在关闭时会
 * 卸载子树，若把 hook 放在这里，用户误关一次面板就会丢掉整轮匹配结果。
 */
function PlaylistImportContents({ ruleset, importer, input, onInputChange, onDone }: {
  ruleset: Ruleset;
  importer: PlaylistImporter;
  input: string;
  onInputChange: (value: string) => void;
  onDone: () => void;
}) {
  const { rows, setRows, phase, playlistName, declaredTotal, unavailableCount, error, setError, start, retryRow, cancel, reset } = importer;
  const summary = summarizeRows(rows);
  const progress = searchProgress(rows);
  const busy = phase === "loading" || phase === "searching";
  const attention = attentionRows(rows);
  const candidates = toCollectionCandidates(rows, ruleset);

  const submit = () => {
    if (!candidates.length) return;
    // 落库沿用已有的收藏夹对话框：它负责选文件夹、创建文件夹与写入，
    // 这里不重复实现写 collection.db 的逻辑。
    openCollectionDialog(candidates);
    onDone();
  };

  return <>
    <div className="pl-input">
      <label htmlFor="playlist-import-input">歌单链接或曲目列表</label>
      <textarea
        id="playlist-import-input"
        value={input}
        disabled={busy}
        onChange={(event) => onInputChange(event.target.value)}
        placeholder={"粘贴网易云歌单链接，例如 https://music.163.com/playlist?id=8671635818\n或直接粘贴歌词单，每行一首：\nOOPARTS - かめりあ\nDuplicity Shade - Sennzai / HyuN"}
        rows={4}
      />
      <div className="pl-input-actions">
        <small>识别到歌单链接时自动读取整张歌单；否则按「歌名 - 歌手」逐行解析。</small>
        <button className="is-primary" disabled={busy || !input.trim()} onClick={() => void start(input)}>
          <ListMusic />{busy ? "处理中…" : "解析并匹配"}
        </button>
      </div>
    </div>

    {error ? <p className="online-notice" role="alert">{error}<button onClick={() => setError(null)}>知道了</button></p> : null}

    {playlistName || rows.length ? <div className="pl-meta">
      <span>{playlistName ?? "粘贴的曲目列表"} · 共 {declaredTotal ?? rows.length} 首{unavailableCount ? ` · ${unavailableCount} 首因下架等原因未能读取` : ""}</span>
      {phase === "searching" ? <span role="status">搜索中 {progress.done}/{progress.total}<progress max={progress.total || 1} value={progress.done} /></span> : null}
    </div> : null}

    {rows.length ? <>
      <ul className="pl-summary" aria-label="匹配汇总">
        <li data-tone="ok">已选 <strong>{summary.selected}</strong></li>
        <li data-tone={summary.unmatched ? "warn" : undefined}>未找到 <strong>{summary.unmatched}</strong></li>
        <li data-tone={summary.failed ? "warn" : undefined}>搜索失败 <strong>{summary.failed}</strong></li>
        <li>已排除 <strong>{summary.skipped}</strong></li>
      </ul>

      {attention.length ? <p className="pl-attention" role="status">
        <AlertTriangle />有 {attention.length} 首没有确定结果，已在上方列表中标记。它们不会被写入收藏夹，请逐条确认或改选。
      </p> : null}

      <ul className="pl-rows">
        {rows.map((row) => <ReviewRow
          key={row.key}
          row={row}
          onChange={(beatmapsetId) => setRows((current) => chooseRowCandidate(current, row.key, beatmapsetId))}
          onSkip={() => setRows((current) => toggleRowSkipped(current, row.key))}
          onRetry={() => void retryRow(row.key)}
          onOpenSite={(id) => { void desktopApi.openExternal(`https://osu.ppy.sh/beatmapsets/${id}`).catch((caught) => setError(errorMessage(caught))); }}
        />)}
      </ul>
    </> : <p className="online-empty">还没有解析任何曲目。粘贴链接或列表后点「解析并匹配」。</p>}

    <footer className="pl-footer">
      <div>
        {busy ? <button onClick={cancel}>停止匹配</button> : null}
        {rows.length && !busy ? <button onClick={reset}><X />清空</button> : null}
      </div>
      <button className="is-primary" disabled={!candidates.length} onClick={submit}>
        加入收藏夹 · {summary.selected} 首（{candidates.length} 个难度）
      </button>
    </footer>
  </>;
}

export function PlaylistImportDialog({ ruleset }: { ruleset: Ruleset }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  // hook 放在这里而不是 Dialog.Content 内部，关闭面板时匹配结果与进度都不会丢失。
  const importer = usePlaylistImport(ruleset);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild>
      <button className="playlist-import-trigger"><ListMusic />歌单导入</button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="online-dialog-overlay" />
      <Dialog.Content className="online-dialog online-playlist-dialog">
        <Dialog.Title>从网易云歌单导入</Dialog.Title>
        <Dialog.Description>读取你粘贴的歌单，逐首在 osu! 检索，确认后再写入收藏夹。全程只在本地进行。</Dialog.Description>
        <Dialog.Close className="online-dialog-close" aria-label="关闭歌单导入"><X /></Dialog.Close>
        <PlaylistImportContents ruleset={ruleset} importer={importer} input={input} onInputChange={setInput} onDone={() => setOpen(false)} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
