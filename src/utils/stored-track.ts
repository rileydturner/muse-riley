import type {Snowflake} from 'discord.js';
import {MediaSource, type QueuedSong, type SongMetadata} from '../services/player-types.js';

/**
 * Fork addition.
 *
 * Playlists and play history both persist resolved tracks rather than the text the
 * user originally typed. That means replaying one re-queues the exact same track
 * instantly and costs zero YouTube API quota, and can't silently drift to a
 * different song if search results change later.
 *
 * Both tables carry the same SongMetadata-shaped columns so these helpers serve
 * each of them.
 */

/** The SongMetadata-shaped columns shared by PlaylistTrack and PlayHistory. */
export interface StoredTrackColumns {
  title: string;
  artist: string;
  url: string;
  length: number;
  offset: number;
  isLive: boolean;
  thumbnailUrl: string | null;
  source: number;
}

/** PlaylistTrack additionally remembers which playlist a track came from. */
export interface StoredPlaylistColumns {
  playlistTitle: string | null;
  playlistSource: string | null;
}

export interface QueuedSongContext {
  addedInChannelId: Snowflake;
  requestedBy: string;
}

/**
 * MediaSource is a TypeScript numeric enum, so it round-trips through an Int
 * column. Guard on read anyway: a row written by a future version with a source
 * this build doesn't know about would otherwise produce an out-of-range value
 * that fails much further downstream.
 */
const toMediaSource = (value: number): MediaSource =>
  value === MediaSource.HLS ? MediaSource.HLS : MediaSource.Youtube;

/** Flatten a track into the columns shared by both tables. */
export const toStoredColumns = (song: SongMetadata): StoredTrackColumns => ({
  title: song.title,
  artist: song.artist,
  url: song.url,
  length: song.length,
  offset: song.offset,
  isLive: song.isLive,
  thumbnailUrl: song.thumbnailUrl,
  source: song.source as number,
});

/** Flatten a track for PlaylistTrack, preserving its originating playlist. */
export const toStoredPlaylistColumns = (song: SongMetadata): StoredTrackColumns & StoredPlaylistColumns => ({
  ...toStoredColumns(song),
  playlistTitle: song.playlist?.title ?? null,
  playlistSource: song.playlist?.source ?? null,
});

/** Rebuild a playable QueuedSong from a stored row. */
export const toQueuedSong = (
  row: StoredTrackColumns & Partial<StoredPlaylistColumns>,
  context: QueuedSongContext,
): QueuedSong => ({
  title: row.title,
  artist: row.artist,
  url: row.url,
  length: row.length,
  offset: row.offset,
  isLive: row.isLive,
  thumbnailUrl: row.thumbnailUrl,
  source: toMediaSource(row.source),
  playlist: row.playlistTitle
    ? {title: row.playlistTitle, source: row.playlistSource ?? ''}
    : null,
  addedInChannelId: context.addedInChannelId,
  requestedBy: context.requestedBy,
});
