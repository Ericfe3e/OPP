import { describe, expect, it } from "vitest";

import type { OnlineBeatmapset } from "../../shared/types/osu";
import type { PlaylistEntry } from "./playlistModel";
import {
  attentionRows,
  chooseRowCandidate,
  createRows,
  entriesFromTracks,
  markRowFailed,
  markRowSearching,
  applySearchResult,
  resolvePlaylistInput,
  searchProgress,
  summarizeRows,
  toggleRowSkipped,
  toCollectionCandidates,
  type PlaylistRow,
} from "./playlistImportModel";

function entry(title: string, artist: string, line = 1): PlaylistEntry {
  return { title, artist, line };
}

function beatmapset(
  id: number,
  title: string,
  artist: string,
  extra: Partial<OnlineBeatmapset> = {},
): OnlineBeatmapset {
  return { id, title, artist, creator: `mapper-${id}`, status: "ranked", ...extra };
}

const song = entry("Duplicity Shade", "Sennzai / HyuN", 12);

describe("resolvePlaylistInput", () => {
  it("treats a playlist link as an id instead of text", () => {
    expect(resolvePlaylistInput("https://music.163.com/playlist?id=8671635818")).toEqual({
      kind: "playlist",
      playlistId: "8671635818",
    });
  });

  it("falls back to line parsing when the input is not a link", () => {
    const resolved = resolvePlaylistInput("OOPARTS - かめりあ\nRPG - Yooh");
    expect(resolved.kind).toBe("text");
    expect(resolved.kind === "text" && resolved.entries).toHaveLength(2);
  });

  it("reports empty input instead of inventing an entry", () => {
    expect(resolvePlaylistInput("   \n\n  ")).toEqual({ kind: "empty" });
  });
});

describe("entriesFromTracks", () => {
  it("numbers tracks by their position so the ui can point at a row", () => {
    expect(
      entriesFromTracks([
        { title: "A", artist: "a" },
        { title: "B", artist: "b" },
      ]),
    ).toEqual([
      { title: "A", artist: "a", line: 1 },
      { title: "B", artist: "b", line: 2 },
    ]);
  });
});

describe("applySearchResult", () => {
  it("selects the closest set and keeps ranked alternatives for re-picking", () => {
    const rows = applySearchResult(createRows([song]), "entry-12", [
      beatmapset(1, "Duplicity Shade", "HyuN feat. Sennzai"),
      beatmapset(2, "Duplicity Shade (Extended)", "Sennzai"),
    ]);
    expect(rows[0].status).toBe("matched");
    expect(rows[0].selected?.beatmapset.id).toBe(1);
    expect(rows[0].candidates).toHaveLength(2);
    expect(rows[0].manual).toBe(false);
  });

  it("marks the row unmatched when every candidate is a loose text match", () => {
    const rows = applySearchResult(createRows([song]), "entry-12", [
      beatmapset(9, "Complete Unrelated Track", "Nobody", { favourite_count: 90000 }),
    ]);
    expect(rows[0].status).toBe("unmatched");
    expect(rows[0].selected).toBeNull();
    expect(rows[0].candidates).toHaveLength(1);
  });

  it("ignores sets that are not ranked even when the title matches exactly", () => {
    const rows = applySearchResult(createRows([song]), "entry-12", [
      beatmapset(3, "Duplicity Shade", "Sennzai", { status: "graveyard" }),
    ]);
    expect(rows[0].status).toBe("unmatched");
    expect(rows[0].candidates).toHaveLength(0);
  });

  it("keeps approved sets, because old uploads are still playable", () => {
    const rows = applySearchResult(createRows([song]), "entry-12", [
      beatmapset(4, "Duplicity Shade", "Sennzai", { status: "approved" }),
    ]);
    expect(rows[0].status).toBe("matched");
  });

  it("leaves other rows untouched", () => {
    const rows = applySearchResult(createRows([song, entry("RPG", "Yooh", 13)]), "entry-12", [
      beatmapset(1, "Duplicity Shade", "Sennzai"),
    ]);
    expect(rows[1].status).toBe("pending");
  });
});

describe("chooseRowCandidate", () => {
  const searched = () =>
    applySearchResult(createRows([song]), "entry-12", [
      beatmapset(1, "Duplicity Shade", "HyuN feat. Sennzai"),
      beatmapset(2, "Duplicity Shade", "Sennzai"),
    ]);

  it("lets the user override the automatic pick and flags it as manual", () => {
    const rows = chooseRowCandidate(searched(), "entry-12", 2);
    expect(rows[0].selected?.beatmapset.id).toBe(2);
    expect(rows[0].manual).toBe(true);
  });

  it("refuses a set that was never returned by the search", () => {
    const before = searched();
    const rows = chooseRowCandidate(before, "entry-12", 999);
    expect(rows[0]).toBe(before[0]);
  });

  it("clears the selection without dropping the candidates", () => {
    const rows = chooseRowCandidate(searched(), "entry-12", null);
    expect(rows[0].selected).toBeNull();
    expect(rows[0].status).toBe("unmatched");
    expect(rows[0].candidates).toHaveLength(2);
  });
});

describe("summarizeRows", () => {
  const rows: PlaylistRow[] = [
    ...applySearchResult(createRows([song]), "entry-12", [
      beatmapset(1, "Duplicity Shade", "Sennzai"),
    ]),
    ...markRowFailed(createRows([entry("Ghost", "Nobody", 13)]), "entry-13", "网络错误"),
    ...applySearchResult(createRows([entry("Nope", "Nobody", 14)]), "entry-14", [
      beatmapset(7, "Something Else", "Other"),
    ]),
  ];

  it("counts each status separately", () => {
    expect(summarizeRows(rows)).toEqual({
      total: 3,
      pending: 0,
      searching: 0,
      matched: 1,
      unmatched: 1,
      failed: 1,
      skipped: 0,
      selected: 1,
    });
  });

  it("excludes skipped rows from the final selection count", () => {
    const skipped = toggleRowSkipped(rows, "entry-12");
    expect(summarizeRows(skipped).selected).toBe(0);
    expect(summarizeRows(skipped).skipped).toBe(1);
  });

  it("does not count a failed row as selected even after being skipped and restored", () => {
    const toggled = toggleRowSkipped(toggleRowSkipped(rows, "entry-13"), "entry-13");
    expect(summarizeRows(toggled).selected).toBe(1);
    expect(summarizeRows(toggled).skipped).toBe(0);
  });
});

describe("searchProgress", () => {
  it("only counts rows that already produced a result", () => {
    const rows = [
      ...createRows([entry("A", "a", 1)]),
      ...markRowSearching(createRows([entry("B", "b", 2)]), "entry-2"),
      ...applySearchResult(createRows([entry("C", "c", 3)]), "entry-3", []),
    ];
    expect(searchProgress(rows)).toEqual({ done: 1, total: 3 });
  });
});

describe("attentionRows", () => {
  it("lists unmatched and failed rows but not the ones the user excluded", () => {
    const rows = [
      ...applySearchResult(createRows([song]), "entry-12", []),
      ...markRowFailed(createRows([entry("Ghost", "Nobody", 13)]), "entry-13", "超时"),
      ...applySearchResult(createRows([entry("Fine", "Artist", 14)]), "entry-14", [
        beatmapset(5, "Fine", "Artist"),
      ]),
    ];
    expect(attentionRows(rows).map((row) => row.key)).toEqual(["entry-12", "entry-13"]);
    expect(attentionRows(toggleRowSkipped(rows, "entry-13")).map((row) => row.key)).toEqual([
      "entry-12",
    ]);
  });
});

describe("toCollectionCandidates", () => {
  const withDifficulties = (id: number, title: string) =>
    beatmapset(id, title, "Sennzai", {
      title_unicode: `${title} 原题`,
      artist_unicode: "Sennzai 原唱",
      beatmaps: [
        { id: id * 10, beatmapset_id: id, difficulty_rating: 4, mode: "osu", status: "ranked", total_length: 120, version: "Insane" },
        { id: id * 10 + 1, beatmapset_id: id, difficulty_rating: 6, mode: "osu", status: "ranked", total_length: 120, version: "Extra" },
      ],
    });

  it("emits one entry per difficulty of each selected set", () => {
    const rows = applySearchResult(createRows([song]), "entry-12", [withDifficulties(1, "Duplicity Shade")]);
    const candidates = toCollectionCandidates(rows, "osu");
    expect(candidates.map((item) => item.beatmap_id)).toEqual([10, 11]);
    expect(candidates[0]).toMatchObject({
      beatmapset_id: 1,
      difficulty_name: "Insane",
      title: "Duplicity Shade 原题",
      artist: "Sennzai 原唱",
    });
  });

  it("writes a set twice when two songs map onto it only once", () => {
    const rows = [
      ...applySearchResult(createRows([song]), "entry-12", [withDifficulties(1, "Duplicity Shade")]),
      ...applySearchResult(createRows([entry("Dup", "Sennzai", 13)]), "entry-13", [
        withDifficulties(1, "Duplicity Shade"),
      ]),
    ];
    expect(toCollectionCandidates(rows, "osu")).toHaveLength(2);
  });

  it("skips rows the user excluded or that have no selection", () => {
    const matched = applySearchResult(createRows([song]), "entry-12", [withDifficulties(1, "Duplicity Shade")]);
    expect(toCollectionCandidates(toggleRowSkipped(matched, "entry-12"), "osu")).toHaveLength(0);
    expect(toCollectionCandidates(createRows([song]), "osu")).toHaveLength(0);
  });

  it("still emits a set-level entry when the search result has no difficulty list", () => {
    const rows = applySearchResult(createRows([song]), "entry-12", [beatmapset(2, "Duplicity Shade", "Sennzai")]);
    const candidates = toCollectionCandidates(rows, "mania");
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ beatmap_id: null, beatmapset_id: 2, ruleset: "mania" });
  });
});
