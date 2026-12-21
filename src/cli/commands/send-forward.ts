import { CliError } from '../../errors.ts';
import type { Message } from '../../models.ts';
import { readIdentity } from '../../auth/identity.ts';
import { databasePath } from '../../runtime/paths.ts';
import { resolveConversation } from '../../store/resolve.ts';
import { openDatabase } from '../../store/database.ts';
import { getMessage, upsertMessages } from '../../store/messages.ts';
import { createTeamsClient } from '../../teams/client.ts';
import { forwardMessage } from '../../teams/send.ts';
import type { Command } from '../command.ts';
import { renderHuman, renderMessageDetail } from '../output.ts';
import { teamsSession } from '../session.ts';

type SendResult = Message | { sent: true; clientMessageId: string };

const command: Command<SendResult> = {
  name: 'send forward',
  summary: 'Forward one or more messages to another chat, as Teams does',
  usage: '<message-id>... --from-chat ID (--to TARGET | --chat ID) [--message TEXT]',
  arguments: '<message-id>...  Ids of the messages to forward, sent together as one message',
  options: {
    'from-chat': { type: 'string' },
    to: { type: 'string' },
    chat: { type: 'string' },
    message: { type: 'string' },
  },
  optionHelp: {
    'from-chat': { valueName: 'ID', description: 'Chat or channel that holds the messages (id, short id or name).' },
    to: { valueName: 'TARGET', description: 'Chat or person to forward to by id or name.' },
    chat: { valueName: 'ID', description: 'Chat to forward to (id, short id or name).' },
    message: { valueName: 'TEXT', description: 'Optional markdown comment shown above the forwarded messages.' },
  },
  maxPositionals: Infinity,
  mutates: true,
  async run(ctx, { positionals, values }) {
    const messageIds = positionals;
    const from = typeof values['from-chat'] === 'string' ? values['from-chat'] : undefined;
    const to = typeof values.to === 'string' ? values.to : undefined;
    const chat = typeof values.chat === 'string' ? values.chat : undefined;
    const text = typeof values.message === 'string' ? values.message : undefined;
    if (messageIds.length === 0 || messageIds.some((id) => !id)) throw new CliError('usage', 'Missing the message id to forward.');
    if (!from) throw new CliError('usage', 'Missing --from-chat: the chat or channel that holds the messages.');
    if ((to === undefined) === (chat === undefined)) throw new CliError('usage', 'Choose one destination: pass exactly one of --to or --chat.');

    const db = openDatabase(databasePath(ctx.home, ctx.account));
    try {
      const session = teamsSession(ctx);
      const identity = readIdentity(ctx.home, ctx.account);
      const selfId = identity?.userId ?? (await session.account()).userId;
      const source = resolveConversation(db, from, selfId);
      const target = resolveConversation(db, to ?? chat!, selfId);
      // shortcut: forwarding into channels is not validated; chats only until it is.
      if (target.kind === 'channel') throw new CliError('usage', 'send forward supports chats, group chats and meetings as destinations only.');

      const client = createTeamsClient({ fetch: ctx.fetch, session });
      const result = await forwardMessage(client, await session.endpoints(), {
        sourceConversationId: source.id,
        messageIds,
        conversationId: target.id,
        ...(text?.trim() ? { text } : {}),
      });
      if (!result.message) {
        ctx.log('Teams accepted the message, but it was not found in the first page; the local store was not updated.');
        return { sent: true, clientMessageId: result.clientMessageId };
      }
      const senderName = result.message.senderName ?? (identity?.displayName || null);
      upsertMessages(db, [{ ...result.message, senderName }]);
      return getMessage(db, target.id, result.message.id) ?? result.message;
    } finally {
      db.close();
    }
  },
  render: (result) => 'sent' in result ? renderHuman(result) : renderMessageDetail(result),
};

export default command;
