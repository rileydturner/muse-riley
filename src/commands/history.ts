import {SlashCommandBuilder} from '@discordjs/builders';
import {APIEmbedField, ChatInputCommandInteraction} from 'discord.js';
import {inject, injectable} from 'inversify';
import {Pagination} from 'pagination.djs';
import Command from './index.js';
import PlayerManager from '../managers/player.js';
import {TYPES} from '../types.js';
import {prisma} from '../utils/db.js';
import {toQueuedSong} from '../utils/stored-track.js';
import {enqueueTracks} from '../utils/enqueue-tracks.js';
import {truncate} from '../utils/string.js';

const DEFAULT_COUNT = 10;
const MAX_COUNT = 100;

/** Discord renders this as a live "5 minutes ago" that localises itself. */
const relativeTimestamp = (date: Date) => `<t:${Math.floor(date.getTime() / 1000)}:R>`;

@injectable()
export default class implements Command {
  public readonly slashCommand = new SlashCommandBuilder()
    .setName('history')
    .setDescription('see what has already played, and queue any of it again')
    .addSubcommand(subcommand => subcommand
      .setName('list')
      .setDescription('show recently played tracks, newest first')
      .addIntegerOption(option => option
        .setName('count')
        .setDescription(`how many to show [default: ${DEFAULT_COUNT}]`)
        .setMinValue(1)
        .setMaxValue(MAX_COUNT)))
    .addSubcommand(subcommand => subcommand
      .setName('play')
      .setDescription('queue a track from history again')
      .addIntegerOption(option => option
        .setName('number')
        .setDescription('the number shown next to it in /history list')
        .setMinValue(1)
        .setRequired(true)));

  constructor(@inject(TYPES.Managers.Player) private readonly playerManager: PlayerManager) {}

  requiresVC = (interaction: ChatInputCommandInteraction) => interaction.options.getSubcommand() === 'play';

  public async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    switch (interaction.options.getSubcommand()) {
      case 'list':
        await this.list(interaction);
        break;
      case 'play':
        await this.play(interaction);
        break;
      default:
        throw new Error('unknown subcommand');
    }
  }

  private async list(interaction: ChatInputCommandInteraction): Promise<void> {
    const count = interaction.options.getInteger('count') ?? DEFAULT_COUNT;

    const entries = await prisma.playHistory.findMany({
      where: {guildId: interaction.guild!.id},
      orderBy: {playedAt: 'desc'},
      take: count,
    });

    if (entries.length === 0) {
      await interaction.reply('nothing has played yet');
      return;
    }

    const fields: APIEmbedField[] = entries.map((entry, index) => ({
      inline: false,
      // The index here is what `/history play <number>` expects, so both
      // read from the same newest-first ordering.
      name: `${index + 1}. ${truncate(entry.title, 80)}`,
      value: `${entry.artist} · <@${entry.requestedBy}> · ${relativeTimestamp(entry.playedAt)}`,
    }));

    await new Pagination(
      interaction as ChatInputCommandInteraction<'cached'>,
      {ephemeral: true, limit: 10},
    )
      .setFields(fields)
      .paginateFields(true)
      .render();
  }

  private async play(interaction: ChatInputCommandInteraction): Promise<void> {
    const position = interaction.options.getInteger('number')!;
    const guildId = interaction.guild!.id;

    // Same newest-first ordering as `list`, so the number the user read still maps
    // to the same track.
    const [entry] = await prisma.playHistory.findMany({
      where: {guildId},
      orderBy: {playedAt: 'desc'},
      skip: position - 1,
      take: 1,
    });

    if (!entry) {
      throw new Error(`there's nothing at number ${position} in the history`);
    }

    await interaction.deferReply();

    const song = toQueuedSong(entry, {
      addedInChannelId: interaction.channel!.id,
      requestedBy: interaction.member!.user.id,
    });

    await enqueueTracks({
      interaction,
      player: this.playerManager.get(guildId),
      songs: [song],
    });

    await interaction.editReply(`👍 queued **${entry.title}** again`);
  }
}
