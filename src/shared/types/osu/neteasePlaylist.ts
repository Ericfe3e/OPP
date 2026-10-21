/** 网易云歌单导入相关类型。 */

/** 网易云歌单里的一首歌，由后端完成新旧字段归一后的结果。 */
export interface NeteasePlaylistTrack {
  song_id: number;
  title: string;
  /** 多歌手以 " / " 连接，可直接交给 playlistModel 的 splitArtists。 */
  artist: string;
  album: string;
  duration_ms: number;
}

export interface NeteasePlaylist {
  playlist_id: string;
  name: string;
  cover_url: string | null;
  /** 歌单声明的曲目总数。 */
  total: number;
  /** 下架或无版权、拿不到详情的曲目数。 */
  unavailable_count: number;
  /** 顺序与歌单页面一致。 */
  tracks: NeteasePlaylistTrack[];
}
