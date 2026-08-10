import {SlashCommandBuilder} from '@discordjs/builders';
import {APIEmbedField, AutocompleteInteraction, ChatInputCommandInteraction} from 'discord.js';
import {inject, injectable} from 'inversify';
import shuffleArray from 'array-shuffle';
import {Pagination} from 'pagination.djs';
import Command from './index.js';
import PlayerManager from '../managers/player.js';
import {TYPES} from '../types.js';
import {prisma} from '../utils/db.js';
import {toQueuedSong, toStoredPlaylistColumns} from '../utils/stored-track.js';
import {enqueueTracks} from '../utils/enqueue-tracks.js';
import {prettyTime} from '../utils/time.js';
import {truncate} from '../utils/string.js';

/** Discord shows at most 25 autocomplete suggestions. */
const AUTOCOMPLETE_LIMIT = 25;

/** Keeps names readable in embeds and avoids unbounded rows. */
const MAX_NAME_LENGTH = 100;

const assertValidName = (name: string) => {
  if (name.length === 0) {
    throw new Error('a playlist name can\'t be empty');
  }

  if (name.length > MAX_NAME_LENGTH) {
    throw new Error(`that name is too long (max ${MAX_NAME_LENGTH} characters)`);
  }
};

@injectable()
export default class implements Command {
  public readonly slashCommand = new SlashCommandBuilder()
    .setName('playlist')
    .setDescription('save the current queue as a named playlist and replay it later')
    .addSubcommand(subcommand => subcommand
      .setName('save')
      .setDescription('save everything currently queued as a playlist')
      .addStringOption(option => option
        .setName('name')
        .setDescription('what to call this playlist')
        .setRequired(true))
      .addBooleanOption(option => option
        .setName('overwrite')
        .setDescription('replace an existing playlist with the same name')))
    .addSubcommand(subcommand => subcommand
      .setName('play')
      .setDescription('add a saved playlist to the queue')
      .addStringOption(option => option
        .setName('name')
        .setDescription('name of the playlist')
        .setRequired(true)
        .setAutocomplete(true))
      .addBooleanOption(option => option
        .setName('shuffle')
        .setDescription('shuffle the playlist before queueing it'))
      .addBooleanOption(option => option
        .setName('immediate')
        .setDescription('add to the front of the queue')))
    .addSubcommand(subcommand => subcommand
      .setName('list')
      .setDescription('show all saved playlists')
      .addBooleanOption(option => option
        .setName('mine')
        .setDescription('only show playlists you created')))
    .addSubcommand(subcommand => subcommand
      .setName('show')
      .setDescription('show the songs inside a playlist')
      .addStringOption(option => option
        .setName('name')
        .setDescription('name of the playlist')
        .setRequired(true)
        .setAutocomplete(true)))
    .addSubcommand(subcommand => subcommand
      .setName('rename')
      .setDescription('rename a playlist')
      .addStringOption(option => option
        .setName('name')
        .setDescription('current name')
        .setRequired(true)
        .setAutocomplete(true))
      .addStringOption(option => option
        .setName('new-name')
        .setDescription('what to call it instead')
        .setRequired(true)))
    .addSubcommand(subcommand => subcommand
      .setName('delete')
      .setDescription('delete a playlist')
      .addStringOption(option => option
        .setName('name')
        .setDescription('name of the playlist')
        .setRequired(true)
        .setAutocomplete(true)));

  constructor(@inject(TYPES.Managers.Player) private readonly playerManager: PlayerManager) {}

  // Only `play` touches voice; the rest are pure bookkeeping.
  requiresVC = (interaction: ChatInputCommandInteraction) => interaction.options.getSubcommand() === 'play';

  public async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    switch (interaction.options.getSubcommand()) {
      case 'save':
        await this.save(interaction);
        break;
      case 'play':
        await this.play(interaction);
        break;
      case 'list':
        await this.list(interaction);
        break;
      case 'show':
        await this.show(interaction);
        break;
      case 'rename':
        await this.rename(interaction);
        break;
      case 'delete':
        await this.delete(interaction);
        break;
      default:
        throw new Error('unknown subcommand');
    }
  }

  public async handleAutocompleteInteraction(interaction: AutocompleteInteraction): Promise<void> {
    const query = interaction.options.getString('name')?.trim().toLowerCase() ?? '';

    const playlists = await prisma.playlist.findMany({
      where: {guildId: interaction.guild!.id},
      orderBy: {name: 'asc'},
    });

    const matches = query === ''
      ? playlists
      : playlists.filter(playlist => playlist.name.toLowerCase().startsWith(query));

    await interaction.respond(
      matches.slice(0, AUTOCOMPLETE_LIMIT).map(playlist => ({
        name: playlist.name,
        value: playlist.name,
      })),
    );
  }

  private async save(interaction: ChatInputCommandInteraction): Promise<void> {
    const name = interaction.options.getString('name')!.trim();
    const overwrite = interaction.options.getBoolean('overwrite') ?? false;
    const guildId = interaction.guild!.id;

    assertValidName(name);

    const player = this.playerManager.get(guildId);

    // Note that getQueue() returns upcoming tracks only, excluding what's playing.
    // Snapshotting it alone would therefore silently drop the current song.
    const currentSong = player.getCurrent();
    const snapshot = currentSong ? [currentSong, ...player.getQueue()] : player.getQueue();

    if (snapshot.length === 0) {
      throw new Error('the queue is empty — queue some songs first, then save');
    }

    const existing = await prisma.playlist.findFirst({where: {guildId, name}});

    if (existing && !overwrite) {
      throw new Error(`a playlist named "${name}" already exists — run it again with overwrite:true to replace it`);
    }

    await interaction.deferReply();

    // Deleting cascades to PlaylistTrack, so this replaces rather than merges.
    if (existing) {
      await prisma.playlist.delete({where: {id: existing.id}});
    }

    await prisma.playlist.create({
      data: {
        guildId,
        authorId: interaction.member!.user.id,
        name,
        tracks: {
          create: snapshot.map((song, position) => ({
            position,
            ...toStoredPlaylistColumns(song),
          })),
        },
      },
    });

    await interaction.editReply(
      `👍 ${existing ? 'replaced' : 'saved'} **${name}** with ${snapshot.length} track${snapshot.length === 1 ? '' : 's'}`,
    );
  }

  private async play(interaction: ChatInputCommandInteraction): Promise<void> {
    const name = interaction.options.getString('name')!.trim();
    const guildId = interaction.guild!.id;

    const playlist = await prisma.playlist.findFirst({
      where: {guildId, name},
      include: {tracks: {orderBy: {position: 'asc'}}},
    });

    if (!playlist) {
      throw new Error(`there's no playlist named "${name}"`);
    }

    if (playlist.tracks.length === 0) {
      throw new Error(`**${name}** is empty`);
    }

    await interaction.deferReply();

    let songs = playlist.tracks.map(track => toQueuedSong(track, {
      addedInChannelId: interaction.channel!.id,
      requestedBy: interaction.member!.user.id,
    }));

    if (interaction.options.getBoolean('shuffle') ?? false) {
      songs = shuffleArray(songs);
    }

    await enqueueTracks({
      interaction,
      player: this.playerManager.get(guildId),
      songs,
      immediate: interaction.options.getBoolean('immediate') ?? false,
    });

    await interaction.editReply(
      `👍 queued ${songs.length} track${songs.length === 1 ? '' : 's'} from **${name}**`,
    );
  }

  private async list(interaction: ChatInputCommandInteraction): Promise<void> {
    const onlyMine = interaction.options.getBoolean('mine') ?? false;

    const playlists = await prisma.playlist.findMany({
      where: {
        guildId: interaction.guild!.id,
        ...(onlyMine ? {authorId: interaction.member!.user.id} : {}),
      },
      include: {_count: {select: {tracks: true}}},
      orderBy: {name: 'asc'},
    });

    if (playlists.length === 0) {
      await interaction.reply(onlyMine
        ? 'you haven\'t saved any playlists yet'
        : 'there aren\'t any playlists yet — queue some songs and run `/playlist save`');
      return;
    }

    const fields: APIEmbedField[] = playlists.map(playlist => ({
      inline: false,
      name: playlist.name,
      value: `${playlist._count.tracks} track${playlist._count.tracks === 1 ? '' : 's'} · added by <@${playlist.authorId}>`,
    }));

    await new Pagination(
      interaction as ChatInputCommandInteraction<'cached'>,
      {ephemeral: true, limit: 10},
    )
      .setFields(fields)
      .paginateFields(true)
      .render();
  }

  private async show(interaction: ChatInputCommandInteraction): Promise<void> {
    const name = interaction.options.getString('name')!.trim();

    const playlist = await prisma.playlist.findFirst({
      where: {guildId: interaction.guild!.id, name},
      include: {tracks: {orderBy: {position: 'asc'}}},
    });

    if (!playlist) {
      throw new Error(`there's no playlist named "${name}"`);
    }

    if (playlist.tracks.length === 0) {
      await interaction.reply(`**${name}** is empty`);
      return;
    }

    const fields: APIEmbedField[] = playlist.tracks.map((track, index) => ({
      inline: false,
      name: `${index + 1}. ${truncate(track.title, 80)}`,
      value: `${track.artist} · ${track.isLive ? 'live' : prettyTime(track.length)}`,
    }));

    await new Pagination(
      interaction as ChatInputCommandInteraction<'cached'>,
      {ephemeral: true, limit: 10},
    )
      .setFields(fields)
      .paginateFields(true)
      .render();
  }

  private async rename(interaction: ChatInputCommandInteraction): Promise<void> {
    const name = interaction.options.getString('name')!.trim();
    const newName = interaction.options.getString('new-name')!.trim();
    const guildId = interaction.guild!.id;

    assertValidName(newName);

    const playlist = await prisma.playlist.findFirst({where: {guildId, name}});

    if (!playlist) {
      throw new Error(`there's no playlist named "${name}"`);
    }

    if (name === newName) {
      throw new Error('that\'s already its name');
    }

    const collision = await prisma.playlist.findFirst({where: {guildId, name: newName}});

    if (collision) {
      throw new Error(`a playlist named "${newName}" already exists`);
    }

    await prisma.playlist.update({
      where: {id: playlist.id},
      data: {name: newName},
    });

    await interaction.reply(`👍 renamed **${name}** to **${newName}**`);
  }

  private async delete(interaction: ChatInputCommandInteraction): Promise<void> {
    const name = interaction.options.getString('name')!.trim();

    const playlist = await prisma.playlist.findFirst({
      where: {guildId: interaction.guild!.id, name},
    });

    if (!playlist) {
      throw new Error(`there's no playlist named "${name}"`);
    }

    // Cascade removes the tracks along with it.
    await prisma.playlist.delete({where: {id: playlist.id}});

    await interaction.reply(`👍 deleted **${name}**`);
  }
}
