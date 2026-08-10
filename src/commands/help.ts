import {SlashCommandBuilder} from '@discordjs/builders';
import {ChatInputCommandInteraction, EmbedBuilder} from 'discord.js';
import {injectable} from 'inversify';
import Command from './index.js';
import {TYPES} from '../types.js';

/**
 * Fork addition: a grouped, readable command list.
 *
 * Built from the live inversify registry rather than a hardcoded list, so it can't
 * drift out of date as commands are added or removed upstream.
 */

/** Commands are shown in this order; anything unlisted falls into "Other". */
const GROUPS: Array<{title: string; commands: string[]}> = [
  {
    title: '▶️  Playback',
    commands: ['play', 'pause', 'resume', 'skip', 'next', 'unskip', 'replay', 'seek', 'fseek', 'stop', 'disconnect'],
  },
  {
    title: '📋  Queue',
    commands: ['queue', 'now-playing', 'shuffle', 'move', 'remove', 'clear', 'loop', 'loop-queue'],
  },
  {
    title: '💾  Saved music',
    commands: ['playlist', 'favorites', 'history'],
  },
  {
    title: '⚙️  Settings',
    commands: ['config', 'volume'],
  },
];

const OTHER_GROUP_TITLE = '❓  Other';

@injectable()
export default class implements Command {
  public readonly slashCommand = new SlashCommandBuilder()
    .setName('help')
    .setDescription('show every command this bot understands');

  public async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    // Imported lazily: this command is itself registered in inversify.config.ts, so
    // resolving the container at construction time would be circular. By the time
    // execute() runs, the module graph is fully initialised.
    const {default: container} = await import('../inversify.config.js');

    const descriptions = new Map<string, string>();
    for (const command of container.getAll<Command>(TYPES.Command)) {
      const json = command.slashCommand.toJSON();
      // Context-menu commands carry no description, so narrow rather than assume one.
      descriptions.set(json.name, 'description' in json ? json.description : '');
    }

    const embed = new EmbedBuilder()
      .setTitle('Commands')
      .setDescription('Type `/` in any channel and pick a command from the menu — it has to be selected from the list, not typed out as plain text.');

    const grouped = new Set<string>();

    for (const group of GROUPS) {
      const lines = group.commands
        .filter(name => descriptions.has(name))
        .map(name => {
          grouped.add(name);
          return `\`/${name}\` — ${descriptions.get(name)!}`;
        });

      if (lines.length > 0) {
        embed.addFields({name: group.title, value: lines.join('\n'), inline: false});
      }
    }

    // Anything the groups above don't mention — including commands added upstream
    // after this file was written — still gets listed.
    const ungrouped = [...descriptions.keys()]
      .filter(name => !grouped.has(name))
      .sort();

    if (ungrouped.length > 0) {
      embed.addFields({
        name: OTHER_GROUP_TITLE,
        value: ungrouped.map(name => `\`/${name}\` — ${descriptions.get(name)!}`).join('\n'),
        inline: false,
      });
    }

    await interaction.reply({embeds: [embed], ephemeral: true});
  }
}
