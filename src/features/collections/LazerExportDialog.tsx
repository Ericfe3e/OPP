import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";

import { Button } from "../../shared/components/ui";
import type { CollectionFolderSummary } from "../../shared/types/osu";

/**
 * 导出给 lazer 时选择收藏夹。
 *
 * 由父组件按需挂载（`open ? <LazerExportDialog/> : null`），因此默认全选只需在
 * 初始化时算一次：每次打开都是一次全新选择，卸载即重置。
 */
export function LazerExportDialog({
  folders,
  busy,
  onCancel,
  onConfirm,
}: {
  folders: CollectionFolderSummary[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (folderIds: string[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>(() => folders.map((folder) => folder.id));
  const toggle = (id: string) => {
    setSelected((previous) =>
      previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id],
    );
  };

  return (
    <Dialog.Root open onOpenChange={(next) => { if (!next && !busy) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="collection-dialog-overlay" />
        <Dialog.Content className="collection-modal" onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}>
          <Dialog.Title>选择要导出到 lazer 的收藏夹</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-slate-300">
            谱面会一并复制进导出目录。lazer 的设置向导会先导入谱面，再按名称合并收藏夹。
          </Dialog.Description>
          <div className="mt-4 flex items-center gap-3 text-xs">
            <button type="button" onClick={() => setSelected(folders.map((folder) => folder.id))}>全选</button>
            <button type="button" onClick={() => setSelected([])}>清空</button>
            <span className="ml-auto text-slate-400">已选 {selected.length} / {folders.length}</span>
          </div>
          <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-white/10">
            {folders.length === 0 ? (
              <p className="p-3 text-sm text-slate-400">还没有收藏夹可导出。</p>
            ) : (
              folders.map((folder) => (
                <label className="flex cursor-pointer items-center gap-3 border-b border-white/5 px-3 py-2 text-sm last:border-0" key={folder.id}>
                  <input
                    checked={selected.includes(folder.id)}
                    className="size-4 shrink-0"
                    onChange={() => toggle(folder.id)}
                    type="checkbox"
                  />
                  <span className="truncate">{folder.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-slate-400">{folder.entry_count} 个难度</span>
                </label>
              ))
            )}
          </div>
          <div className="collection-modal-actions">
            <Button disabled={busy} onClick={onCancel} variant="ghost">取消</Button>
            <Button disabled={busy || selected.length === 0} onClick={() => onConfirm(selected)}>
              选择导出目录
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
