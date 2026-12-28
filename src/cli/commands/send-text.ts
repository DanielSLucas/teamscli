import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { CliError } from '../../errors.ts';
import type { Message } from '../../models.ts';
import { readIdentity } from '../../auth/identity.ts';
import { runCommand } from '../../runtime/exec.ts';
import { databasePath } from '../../runtime/paths.ts';
import { svgToPng } from '../../runtime/svg.ts';
import { resolveConversation, resolvePerson } from '../../store/resolve.ts';
import { openDatabase } from '../../store/database.ts';
import { getMessage, upsertMessages } from '../../store/messages.ts';
import { getPersonName } from '../../store/people.ts';
import { createTeamsClient } from '../../teams/client.ts';
import { emoteNames, fetchCustomEmoji, type Emotes } from '../../teams/emotes.ts';
import { uploadImage } from '../../teams/files.ts';
import { sendText } from '../../teams/send.ts';
import type { Command } from '../command.ts';
import { renderHuman, renderMessageDetail } from '../output.ts';
import { teamsSession } from '../session.ts';

type SendResult = Message | { sent: true; clientMessageId: string };

const command: Command<SendResult> = {
  name: 'send text',
  summary: 'Send a text message to a chat or reply in a channel thread',
  usage: '(--to TARGET | --chat ID | --channel ID) [TEXT | --message TEXT] [--mention PERSON] [--emote NAME=PATH] [--reply-to ID] [--quote ID]',
  arguments: '[TEXT]  Optional message text after the destination options',
  options: {
    to: { type: 'string' },
    chat: { type: 'string' },
    channel: { type: 'string' },
    message: { type: 'string' },
    'reply-to': { type: 'string' },
    quote: { type: 'string' },
    mention: { type: 'string', multiple: true },
    emote: { type: 'string', multiple: true },
  },
  optionHelp: {
    to: { valueName: 'TARGET', description: 'Chat or person to message by id or name.' },
    chat: { valueName: 'ID', description: 'Chat to message (id, short id or name).' },
    channel: { valueName: 'ID', description: 'Channel to post or reply in (id, short id or name).' },
    message: { valueName: 'TEXT', description: 'Message text; alternatively pass it after the options.' },
    'reply-to': { valueName: 'ID', description: 'Reply to this channel message.' },
    quote: { valueName: 'ID', description: 'Quote this locally stored chat message.' },
    mention: { valueName: 'PERSON', description: 'Mention a person from the local data; may be repeated.' },
    emote: { valueName: 'NAME=PATH', description: 'Image (png, jpg, gif, webp, svg) shown where the text says :NAME:; may be repeated. Your organization\'s custom emoji need no option.' },
  },
  maxPositionals: 1,
  mutates: true,
  async run(ctx, { positionals, values }) {
    if (ctx.options.events) throw new CliError('usage', 'send text does not support --events.');
    const to = option(values, 'to');
    const chat = option(values, 'chat');
    const channel = option(values, 'channel');
    const positionalText = positionals[0];
    const optionText = option(values, 'message');
    const replyTo = option(values, 'reply-to');
    const quoteId = option(values, 'quote');
    const targets = [to, chat, channel].filter((value) => value !== undefined);
    if (targets.length === 0) throw new CliError('usage', 'Missing the destination: pass --to TARGET, --chat ID or --channel ID (id, short id or name).');
    if (targets.length > 1) throw new CliError('usage', 'Choose one destination: pass exactly one of --to, --chat or --channel.');
    if (positionalText !== undefined && optionText !== undefined) {
      throw new CliError('usage', 'Pass the message text either after the options or with --message, not both.');
    }
    const messageText = optionText ?? positionalText;
    if (!messageText?.trim()) throw new CliError('usage', 'Missing the message text: pass it after the options or with --message.');
    if (replyTo === '' || quoteId === '') throw new CliError('usage', '--reply-to and --quote must not be empty.');

    const images = await readEmotes(stringOptions(values, 'emote'), messageText);

    const db = openDatabase(databasePath(ctx.home, ctx.account));
    try {
      const session = teamsSession(ctx);
      const identity = readIdentity(ctx.home, ctx.account);
      const query = to ?? chat ?? channel ?? '';
      let selfId = identity?.userId ?? null;
      if (to !== undefined && selfId === null) selfId = (await session.account()).userId;
      const conversation = resolveConversation(db, query, selfId);
      const mentions = stringOptions(values, 'mention').map((mention) => {
        const person = resolvePerson(db, mention);
        if (!person.displayName?.trim()) throw new CliError('usage', 'The person has no display name in local data; sync the chat or choose another person.');
        return { query: mention, mri: person.id, displayName: person.displayName };
      });
      if (channel !== undefined && conversation.kind !== 'channel') throw new CliError('usage', '--channel must name a channel in the local data.');
      if (chat !== undefined && conversation.kind === 'channel') throw new CliError('usage', '--chat must name a chat in the local data.');

      if (conversation.kind !== 'channel' && replyTo !== undefined) {
        throw new CliError('usage', '--reply-to is only supported for channel messages.');
      }
      // shortcut: uploaded images were only validated in chats.
      if (conversation.kind === 'channel' && images.length > 0) throw new CliError('usage', '--emote is only supported in chats.');
      if (conversation.kind === 'channel' && quoteId !== undefined) {
        throw new CliError('usage', '--quote is only supported in chats.');
      }

      const reply = replyTo === undefined ? null : getMessage(db, conversation.id, replyTo);
      if (replyTo !== undefined && !reply) throw new CliError('not_found', 'Reply target not found in the local channel.');
      const quoted = quoteId === undefined ? null : getMessage(db, conversation.id, quoteId);
      if (quoteId !== undefined && !quoted) throw new CliError('not_found', 'Quoted message not found in the local chat.');
      if (quoted && (!quoted.senderId || !quoted.senderName)) {
        throw new CliError('usage', 'The quoted message has no sender details in local data.');
      }

      if (quoted) ctx.log('The quoted message is not verified by Teams.');
      const client = createTeamsClient({ fetch: ctx.fetch, session });
      const endpoints = await session.endpoints();
      let emotes: Emotes = new Map();
      const names = emoteNames(messageText);
      if (names.some((name) => !images.some((image) => image.name === name))) {
        try {
          const custom = await fetchCustomEmoji(client, endpoints);
          // Only names `emoteNames` accepts: an emoji called `30` must not replace part of `10:30:45`.
          emotes = new Map(names.flatMap((name) => custom.has(name) ? [[name, custom.get(name)!]] : []));
          const unknown = names.filter((name) => !custom.has(name) && !images.some((image) => image.name === name));
          if (unknown.length > 0) ctx.log(`Not a custom emoji of your organization, sent as text: ${unknown.map((name) => `:${name}:`).join(' ')}`);
        } catch (error) {
          if (!(error instanceof CliError) || (error.code !== 'remote' && error.code !== 'rate_limited')) throw error;
          ctx.log('Could not read the custom emoji of your organization; their names are sent as text.');
        }
      }
      const uploads: string[] = [];
      for (const { name, file, data } of images) {
        const { id } = await uploadImage(client, conversation.id, file, data);
        emotes.set(name, id);
        uploads.push(id);
      }
      const result = await sendText(client, endpoints, {
        conversationId: conversation.id,
        ...(reply ? { replyTo: reply.parentId ?? reply.id } : {}),
        channelPost: conversation.kind === 'channel' && replyTo === undefined,
        text: messageText,
        ...(mentions.length > 0 ? { mentions } : {}),
        emotes,
        uploads,
        ...(quoted ? { quote: { id: quoted.id, senderId: quoted.senderId!, senderName: quoted.senderName!, text: quoted.text } } : {}),
      });
      if (!result.message) {
        ctx.log('Teams accepted the message, but it was not found in the first page; the local store was not updated.');
        return { sent: true, clientMessageId: result.clientMessageId };
      }
      let message = result.message;
      if (message.senderName === null) {
        let senderName = identity?.displayName || null;
        if (senderName === null) {
          const account = await session.account();
          senderName = getPersonName(db, account.userId) ?? account.displayName;
        }
        if (senderName !== null) message = { ...message, senderName };
      }
      upsertMessages(db, [message]);
      return getMessage(db, conversation.id, message.id) ?? message;
    } finally {
      db.close();
    }
  },
  render: (result) => 'sent' in result ? renderHuman(result) : renderMessageDetail(result),
};

const EMOTE_FORMATS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);

/** Reads each `NAME=PATH`, before anything is sent. */
async function readEmotes(options: string[], text: string): Promise<Array<{ name: string; file: string; data: Uint8Array<ArrayBuffer> }>> {
  const names = emoteNames(text);
  const emotes = [];
  for (const value of options) {
    const [, name, path] = /^([^=]+)=(.+)$/.exec(value) ?? [];
    if (!name || !path) throw new CliError('usage', '--emote must be NAME=PATH.');
    if (!names.includes(name)) throw new CliError('usage', `The message text does not contain :${name}: (letters, digits, _ and - only), where the emote goes.`);
    const format = extname(path).slice(1).toLowerCase();
    if (!EMOTE_FORMATS.has(format)) throw new CliError('usage', '--emote must be a png, jpg, gif, webp or svg image.');
    let data: Uint8Array<ArrayBuffer>;
    try {
      data = new Uint8Array(readFileSync(path));
    } catch (error) {
      throw new CliError('usage', `Could not read the --emote file: ${(error as NodeJS.ErrnoException).code ?? 'unknown error'}.`);
    }
    if (format === 'svg') emotes.push({ name, file: `${name}.png`, data: await svgToPng(path, runCommand) });
    else emotes.push({ name, file: `${name}.${format}`, data });
  }
  return emotes;
}

function option(values: Record<string, string | boolean | string[] | boolean[] | undefined>, name: string): string | undefined {
  const value = values[name];
  return typeof value === 'string' ? value : undefined;
}

function stringOptions(values: Record<string, string | boolean | string[] | boolean[] | undefined>, name: string): string[] {
  const value = values[name];
  if (typeof value === 'string') return [value];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export default command;
