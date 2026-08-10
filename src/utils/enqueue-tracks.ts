import {ChatInputCommandInteraction, GuildMember} from 'discord.js';
import type Player from '../services/player.js';
import {STATUS, type QueuedSong} from '../services/player-types.js';
import {getMemberVoiceChannel, getMostPopularVoiceChannel} from './channels.js';

/**
 * Fork addition.
 *
 * Adds already-resolved tracks to the queue and starts playback if nothing is
 * running. This mirrors the tail of AddQueryToQueue.addToQueue() — that service
 * exists to turn *text* into tracks, which we don't need, since playlists and
 * history store fully resolved ones.
 *
 * Shared by `/playlist play` and `/history play`.
 */
export const enqueueTracks = async ({
  interaction,
  player,
  songs,
  immediate = false,
}: {
  interaction: ChatInputCommandInteraction;
  player: Player;
  songs: QueuedSong[];
  immediate?: boolean;
}): Promise<void> => {
  songs.forEach((song, index) => {
    player.add(song, {immediate, immediateOffset: index});
  });

  const [targetVoiceChannel]
    = getMemberVoiceChannel(interaction.member as GuildMember)
    ?? getMostPopularVoiceChannel(interaction.guild!);

  if (player.voiceConnection === null) {
    await player.connect(targetVoiceChannel);
    await player.play();
  } else if (player.status === STATUS.IDLE) {
    await player.play();
  }
};
