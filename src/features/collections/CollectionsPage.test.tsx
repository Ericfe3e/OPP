import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { open } from "@tauri-apps/plugin-dialog";
import { desktopApi } from "../../shared/lib/tauri";
import { CollectionsPage } from "./CollectionsPage";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

vi.mock("../../shared/lib/tauri", async (original) => {
  const real = await original<typeof import("../../shared/lib/tauri")>();
  return { ...real, desktopApi: { ...real.desktopApi,
    listCollectionSummaries: vi.fn().mockResolvedValue({ folders: [], sources: [] }),
    refreshCollectionSummaries: vi.fn().mockRejectedValue({ code: "COLLECTION_SOURCE_UNAVAILABLE", message: "未配置 osu!lazer 数据目录" }),
    onBeatmapDownloadProgress: vi.fn().mockResolvedValue(() => undefined),
    beginCollectionTask: vi.fn().mockResolvedValue(undefined),
    getCollectionDownloadItems: vi.fn().mockResolvedValue([]),
    getLocalSources: vi.fn().mockResolvedValue([
      { client: "stable", valid: true, install_root: "C:\\osu!" },
    ]),
    getSettings: vi.fn().mockResolvedValue({
      default_beatmap_download_provider: "sayobot",
      beatmap_download_directory: "C:\\Users\\Player\\Desktop",
      include_video_in_beatmap_downloads: true,
    }),
    downloadOnlineBeatmapsets: vi.fn(),
    installCollectionDownloads: vi.fn(),
    writeStableCollections: vi.fn(),
    enableCollectionStableSync: vi.fn().mockResolvedValue(undefined),
    exportLazerBundle: vi.fn(),
  } };
});

it("工具栏不再平铺模式选择器，并将按钮改名为导出给 Stable", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><CollectionsPage /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("还没有收藏夹");
  await userEvent.click(screen.getByRole("button", { name: "读取 lazer" }));
  expect(desktopApi.refreshCollectionSummaries).toHaveBeenCalledWith("lazer");
  expect(await screen.findByText("未配置 osu!lazer 数据目录")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "导出给 Stable" })).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "导入模式范围" })).toBeNull();
  client.clear();
});

it("opens the lazer export picker from the toolbar", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><CollectionsPage /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("还没有收藏夹");

  await userEvent.click(screen.getByRole("button", { name: "导出给 lazer" }));

  // 点击后必须出现选择收藏夹与模式范围的对话框。
  expect(await screen.findByText("选择要导出到 lazer 的收藏夹")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "导入模式范围" })).toBeInTheDocument();
  client.clear();
});

it("导出给 lazer 开启自动清理时将临时 .osz 下载到隔离缓存而非桌面并通知后端删除", async () => {
  vi.mocked(desktopApi.listCollectionSummaries).mockResolvedValueOnce({
    folders: [{
      id: "pl-1",
      name: "网易云歌单",
      creator: "",
      source: "opp",
      read_only: false,
      pending_write: true,
      stable_sync: true,
      entry_count: 2,
      missing_count: 2,
      beatmapset_count: 1,
      revision: 1,
    }],
    sources: [],
  });
  vi.mocked(open).mockResolvedValueOnce("D:\\LazerExport");
  vi.mocked(desktopApi.getCollectionDownloadItems).mockResolvedValueOnce([
    { beatmapset_id: 500, artist: "Artist", title: "Song Title" },
  ]);
  vi.mocked(desktopApi.downloadOnlineBeatmapsets).mockResolvedValueOnce({
    destination: "D:\\LazerExport\\.opp-lazer-cache",
    total: 1,
    completed: 1,
    skipped: 0,
    failed: 0,
    cancelled: false,
    failures: [],
    completed_paths: ["D:\\LazerExport\\.opp-lazer-cache\\500 Artist - Song Title.osz"],
  });
  vi.mocked(desktopApi.exportLazerBundle).mockResolvedValueOnce({
    written_folders: 1,
    skipped_entries: 0,
    copied_sets: 1,
    missing_maps: 0,
    directory: "D:\\LazerExport",
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><CollectionsPage /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("网易云歌单");

  await userEvent.click(screen.getByRole("button", { name: "导出给 lazer" }));
  await screen.findByText("选择要导出到 lazer 的收藏夹");
  await userEvent.click(screen.getByRole("button", { name: "选择导出目录" }));

  await waitFor(() => {
    expect(desktopApi.downloadOnlineBeatmapsets).toHaveBeenCalledWith(expect.objectContaining({
      destination: "D:\\LazerExport\\.opp-lazer-cache",
      items: [{ beatmapset_id: 500, artist: "Artist", title: "Song Title" }],
    }));
    expect(desktopApi.exportLazerBundle).toHaveBeenCalledWith(
      "D:\\LazerExport",
      ["pl-1"],
      ["D:\\LazerExport\\.opp-lazer-cache\\500 Artist - Song Title.osz"],
      true,
    );
  });
  client.clear();
});

it("点击导出给 Stable 选完收藏夹后一键完成下载、清理 .osz、备份重建 osu!.db 与启动游戏", async () => {
  vi.mocked(desktopApi.listCollectionSummaries).mockResolvedValueOnce({
    folders: [{
      id: "pl-stable",
      name: "电音歌单",
      creator: "",
      source: "opp",
      read_only: false,
      pending_write: true,
      stable_sync: true,
      entry_count: 3,
      missing_count: 1,
      beatmapset_count: 1,
      revision: 1,
    }],
    sources: [],
  });
  vi.mocked(desktopApi.getCollectionDownloadItems).mockResolvedValueOnce([
    { beatmapset_id: 888, artist: "DJ", title: "Track" },
  ]);
  vi.mocked(desktopApi.downloadOnlineBeatmapsets).mockResolvedValueOnce({
    destination: "C:\\osu!\\.opp-stable-cache",
    total: 1,
    completed: 1,
    skipped: 0,
    failed: 0,
    cancelled: false,
    failures: [],
    completed_paths: ["C:\\osu!\\.opp-stable-cache\\888 DJ - Track.osz"],
  });
  vi.mocked(desktopApi.installCollectionDownloads).mockResolvedValueOnce({
    installed_sets: 1,
    extracted_sets: 1,
    resolved_entries: 3,
    unresolved_entries: 0,
  });
  vi.mocked(desktopApi.writeStableCollections).mockResolvedValueOnce({
    written_folders: 1,
    skipped_entries: 0,
    backup_path: "C:\\osu!\\collection.db.bak",
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><CollectionsPage /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("电音歌单");

  await userEvent.click(screen.getByRole("button", { name: "导出给 Stable" }));
  await screen.findByText("选择要导出到 osu!stable 的收藏夹");
  expect(screen.getByRole("group", { name: "导入模式范围" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "开始导出给 Stable" }));

  await waitFor(() => {
    expect(desktopApi.downloadOnlineBeatmapsets).toHaveBeenCalledWith(expect.objectContaining({
      destination: "C:\\osu!\\.opp-stable-cache",
      items: [{ beatmapset_id: 888, artist: "DJ", title: "Track" }],
    }));
    expect(desktopApi.installCollectionDownloads).toHaveBeenCalledWith(
      ["pl-stable"],
      ["C:\\osu!\\.opp-stable-cache\\888 DJ - Track.osz"],
      true,
    );
    expect(desktopApi.writeStableCollections).toHaveBeenCalledWith({
      rebuildOsuDb: true,
      launchStable: true,
    });
  });
  client.clear();
});
