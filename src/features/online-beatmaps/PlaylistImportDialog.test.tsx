import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { desktopApi } from "../../shared/lib/tauri";
import type { CollectionCandidate, OnlineBeatmapset } from "../../shared/types/osu";
import { collectionAddEvent } from "../collections/events";
import { PlaylistImportDialog } from "./PlaylistImportDialog";

const duplicity: OnlineBeatmapset = {
  id: 1,
  artist: "HyuN feat. Sennzai",
  title: "Duplicity Shade",
  creator: "Mapper",
  status: "ranked",
  favourite_count: 1200,
  beatmaps: [
    { id: 10, beatmapset_id: 1, difficulty_rating: 5, mode: "osu", status: "ranked", total_length: 200, version: "Insane" },
  ],
};

afterEach(() => vi.restoreAllMocks());

async function openWithPlaylist(rows: OnlineBeatmapset[]) {
  vi.spyOn(desktopApi, "searchOnlineBeatmapsets").mockResolvedValue({ beatmapsets: rows });
  const user = userEvent.setup();
  render(<PlaylistImportDialog ruleset="osu" />);
  await user.click(screen.getByRole("button", { name: /歌单导入/ }));
  await user.type(screen.getByLabelText("歌单链接或曲目列表"), "Duplicity Shade - Sennzai / HyuN");
  await user.click(screen.getByRole("button", { name: /解析并匹配/ }));
  return user;
}

describe("PlaylistImportDialog", () => {
  it("matches pasted lines against osu! and hands the confirmed set to the collection dialog", async () => {
    const received: CollectionCandidate[][] = [];
    const listener = (event: Event) => received.push((event as CustomEvent<CollectionCandidate[]>).detail);
    window.addEventListener(collectionAddEvent, listener);
    const user = await openWithPlaylist([duplicity]);

    expect(await screen.findByText(/已匹配/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /加入收藏夹/ }));
    expect(received).toHaveLength(1);
    expect(received[0]).toHaveLength(1);
    expect(received[0][0]).toMatchObject({ beatmapset_id: 1, beatmap_id: 10, difficulty_name: "Insane" });
    window.removeEventListener(collectionAddEvent, listener);
  });

  it("keeps the review list when the panel is closed and reopened", async () => {
    const user = await openWithPlaylist([duplicity]);
    expect(await screen.findByText(/已匹配/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "关闭歌单导入" }));
    await user.click(screen.getByRole("button", { name: "歌单导入" }));

    // 匹配结果由外层持有，误关面板不该丢掉整轮工作。
    expect(await screen.findByText(/已匹配/)).toBeTruthy();
  });

  it("keeps unmatched songs out of the collection but still tells the user", async () => {
    const received: CollectionCandidate[][] = [];
    const listener = (event: Event) => received.push((event as CustomEvent<CollectionCandidate[]>).detail);
    window.addEventListener(collectionAddEvent, listener);
    const user = await openWithPlaylist([]);

    expect(await screen.findByText(/没有确定结果/)).toBeTruthy();
    const submit = screen.getByRole("button", { name: /加入收藏夹/ }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await user.click(submit);
    expect(received).toHaveLength(0);
    window.removeEventListener(collectionAddEvent, listener);
  });
});
