import Player from './player.js';
import type {AgeRestrictedFallbackResolver} from './player-types.js';
import type FileCacheProvider from './file-cache.js';
import {prisma} from '../utils/db.js';
import {toStoredColumns} from '../utils/stored-track.js';
import debug from '../utils/debug.js';

/** Newest N history rows kept per guild. Older rows are pruned on write. */
const HISTORY_LIMIT = 500;

/** Only prune once we're meaningfully over the limit, so we don't query every track. */
const PRUNE_SLACK = 50;

/**
 * Fork addition: records what actually played, for `/history`.
 *
 * Deliberately a subclass rather than an edit to Player. `player.ts` is large and
 * changes often upstream, so hooking it directly would make every rebase painful.
 * Player exposes no events (`PlayerEvents` is declared as a type but nothing emits),
 * so overriding the two public entry points into playback is the available seam:
 *
 *   - `play()`    — manual starts and resumes
 *   - `forward()` — skips, and crucially auto-advance, which `onAudioPlayerIdle`
 *                   routes through `this.forward(1)`
 *
 * Both are public and called via `this.`, so dynamic dispatch lands here.
 *
 * Dedupe is by queue entry id: pause/resume re-enters `play()` without changing the
 * entry, so it must not produce a second row.
 */
export default class RecordingPlayer extends Player {
  private readonly recordingGuildId: string;
  private lastRecordedEntryId: number | null = null;

  constructor(
    fileCache: FileCacheProvider,
    guildId: string,
    ageRestrictedFallbackResolver?: AgeRestrictedFallbackResolver,
  ) {
    super(fileCache, guildId, ageRestrictedFallbackResolver);
    // Player keeps its own guildId private, so hold a copy for our queries.
    this.recordingGuildId = guildId;
  }

  override async play(allowAgeRestrictedFallback = true): Promise<void> {
    await super.play(allowAgeRestrictedFallback);
    await this.recordCurrentTrack();
  }

  override async forward(skip: number): Promise<void> {
    await super.forward(skip);
    await this.recordCurrentTrack();
  }

  /**
   * Never let history bookkeeping break playback — a failed write here should cost
   * the user a missing history row, not their music.
   */
  private async recordCurrentTrack(): Promise<void> {
    try {
      const entryId = this.getCurrentQueueEntryId();
      const song = this.getCurrent();

      if (entryId === null || !song || entryId === this.lastRecordedEntryId) {
        return;
      }

      this.lastRecordedEntryId = entryId;

      await prisma.playHistory.create({
        data: {
          guildId: this.recordingGuildId,
          requestedBy: song.requestedBy,
          ...toStoredColumns(song),
        },
      });

      await this.pruneHistory();
    } catch (error) {
      debug(`Failed to record play history for guild ${this.recordingGuildId}:`, error);
    }
  }

  private async pruneHistory(): Promise<void> {
    const total = await prisma.playHistory.count({
      where: {guildId: this.recordingGuildId},
    });

    if (total <= HISTORY_LIMIT + PRUNE_SLACK) {
      return;
    }

    // Find the oldest row we intend to keep, then drop everything before it.
    const [oldestKept] = await prisma.playHistory.findMany({
      where: {guildId: this.recordingGuildId},
      orderBy: {playedAt: 'desc'},
      skip: HISTORY_LIMIT - 1,
      take: 1,
      select: {playedAt: true},
    });

    if (!oldestKept) {
      return;
    }

    await prisma.playHistory.deleteMany({
      where: {
        guildId: this.recordingGuildId,
        playedAt: {lt: oldestKept.playedAt},
      },
    });
  }
}
