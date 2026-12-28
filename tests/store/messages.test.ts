import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/store/database.ts';
import { countUnread, getMessage, listMessages, listThread, listUnreadMessages, upsertMessages } from '../../src/store/messages.ts';
import { upsertConversations } from '../../src/store/conversations.ts';
import { upsertPeople } from '../../src/store/people.ts';
import { searchMessages } from '../../src/store/search.ts';
import { aConversation, aMessage } from '../helpers/builders.ts';

test('upsert is idempotent and an older version cannot regress a message', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  const current = aMessage({ conversationId: 'chat-1', id: 'm1', text: 'Edited', version: 2 });
  upsertMessages(db, [current, current]);
  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', text: 'Old', version: 1 })]);

  assert.equal(db.prepare('SELECT count(*) AS count FROM messages').get()?.count, 1);
  assert.equal(getMessage(db, 'chat-1', 'm1')?.text, 'Edited');
  assert.equal(getMessage(db, 'missing', 'm1'), null);
});

test('upsert updates the FTS index on edits and stores soft deletes', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', text: 'Initial phrase', senderName: 'Alice Example', version: 1 })]);
  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', content: 'Changed', text: 'Changed phrase', senderName: null, editedAt: '2026-01-02T00:00:00.000Z', version: 2 })]);

  const search = (term: string) => db.prepare('SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?').all(term);
  assert.equal(search('Initial').length, 0);
  assert.equal(search('Changed').length, 1);
  assert.equal(getMessage(db, 'chat-1', 'm1')?.senderName, 'Alice Example');

  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', content: '', text: '', senderName: null, editedAt: null, deletedAt: '2026-01-03T00:00:00.000Z', version: 3 })]);
  assert.equal(getMessage(db, 'chat-1', 'm1')?.content, '');
  const deleted = getMessage(db, 'chat-1', 'm1');
  assert.equal(deleted?.senderName, 'Alice Example');
  assert.equal(deleted?.editedAt, '2026-01-02T00:00:00.000Z');
  assert.equal(deleted?.deletedAt, '2026-01-03T00:00:00.000Z');
});

test('upsert rejects an unknown conversation through the foreign key', () => {
  const db = openDatabase(':memory:');
  assert.throws(() => upsertMessages(db, [aMessage({ conversationId: 'missing' })]), /FOREIGN KEY constraint failed/);
  assert.equal(db.prepare('SELECT count(*) AS count FROM conversations').get()?.count, 0);
});

test('list returns the newest matching page in chronological order and thread includes root and replies', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  upsertMessages(db, [
    aMessage({ conversationId: 'chat-1', id: 'm3', createdAt: '2026-01-03T00:00:00.000Z' }),
    aMessage({ conversationId: 'chat-1', id: 'reply-late', parentId: 'root', createdAt: '2026-01-04T00:00:00.000Z' }),
    aMessage({ conversationId: 'chat-1', id: 'm1', createdAt: '2026-01-01T00:00:00.000Z' }),
    aMessage({ conversationId: 'chat-1', id: 'root', createdAt: '2026-01-02T00:00:00.000Z' }),
    aMessage({ conversationId: 'chat-1', id: 'reply-early', parentId: 'root', createdAt: '2026-01-03T12:00:00.000Z' }),
  ]);

  assert.deepEqual(listMessages(db, { conversationId: 'chat-1', limit: 2 }).map((message) => message.id), ['reply-early', 'reply-late']);
  assert.deepEqual(listMessages(db, { conversationId: 'chat-1', limit: 5, after: '2026-01-02T00:00:00.000Z', before: '2026-01-04T00:00:00.000Z' }).map((message) => message.id), ['m3', 'reply-early']);
  assert.deepEqual(listThread(db, 'chat-1', 'root').map((message) => message.id), ['root', 'reply-early', 'reply-late']);
});

test('unread counts messages from others after the read horizon, in chats, group chats and meetings only', () => {
  const db = openDatabase(':memory:');
  const horizon = '2026-01-02T00:00:00.000Z';
  upsertConversations(db, [
    aConversation({ id: 'chat', kind: 'chat', readUpTo: horizon }),
    aConversation({ id: 'meeting', kind: 'meeting', readUpTo: horizon }),
    aConversation({ id: 'channel', kind: 'channel', readUpTo: horizon }),
    aConversation({ id: 'no-horizon', kind: 'group', readUpTo: null }),
  ]);
  const after = '2026-01-03T00:00:00.000Z';
  upsertMessages(db, [
    aMessage({ conversationId: 'chat', id: 'read', createdAt: horizon }),
    aMessage({ conversationId: 'chat', id: 'new', createdAt: after }),
    aMessage({ conversationId: 'chat', id: 'card', type: 'RichText/Media_Card', createdAt: '2026-01-04T00:00:00.000Z' }),
    aMessage({ conversationId: 'chat', id: 'mine', senderId: 'self', createdAt: after }),
    aMessage({ conversationId: 'chat', id: 'gone', deletedAt: after, createdAt: after }),
    aMessage({ conversationId: 'meeting', id: 'recording', type: 'RichText/Media_CallRecording', createdAt: after }),
    aMessage({ conversationId: 'meeting', id: 'call', type: 'Event/Call', createdAt: after }),
    aMessage({ conversationId: 'channel', id: 'post', createdAt: after }),
    aMessage({ conversationId: 'no-horizon', id: 'unknown', createdAt: after }),
  ]);

  assert.deepEqual([...countUnread(db, 'self')], [['chat', 2]]);
  assert.deepEqual([...countUnread(db, null)], [['chat', 3]]);
  assert.deepEqual(listUnreadMessages(db, { selfId: 'self', limit: 10 }).map(({ id }) => id), ['new', 'card']);
  assert.deepEqual(listUnreadMessages(db, { conversationId: 'meeting', selfId: 'self', limit: 10 }), []);
  assert.deepEqual(listUnreadMessages(db, { selfId: 'self', limit: 1 }).map(({ id }) => id), ['card']);
});

test('upsert keeps attached files', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  const files = [{ name: 'report.pdf', type: 'pdf', url: 'https://example.sharepoint.com/personal/alice/Documents/report.pdf' }];
  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', files })]);
  assert.deepEqual(getMessage(db, 'chat-1', 'm1')?.files, files);
});

test('forwarded origin is stored and its sender name resolved from people at read time', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  const forwardedFrom = { senderId: '8:orgid:original', senderName: null, sentAt: '2026-10-26T20:44:00.000Z' };
  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', text: 'forwarded body', forwardedFrom })]);
  assert.deepEqual(getMessage(db, 'chat-1', 'm1')?.forwardedFrom, forwardedFrom);

  upsertPeople(db, [{ id: '8:orgid:original', displayName: 'Original Person', email: null }]);
  const named = { ...forwardedFrom, senderName: 'Original Person' };
  assert.deepEqual(getMessage(db, 'chat-1', 'm1')?.forwardedFrom, named);
  assert.deepEqual(listMessages(db, { conversationId: 'chat-1', limit: 10 })[0]?.forwardedFrom, named);
  assert.deepEqual(searchMessages(db, 'forwarded', { limit: 10 })[0]?.message.forwardedFrom, named);
});

test('reactions are stored and user names resolved from people at read time', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  const reactions = [{ key: 'heart', emoji: '❤️', users: [{ id: '8:orgid:reactor', name: null, reactedAt: '2026-10-26T20:44:00.000Z' }] }];
  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', text: 'liked body', reactions })]);
  assert.deepEqual(getMessage(db, 'chat-1', 'm1')?.reactions, reactions);

  upsertPeople(db, [{ id: '8:orgid:reactor', displayName: 'Reacting Person', email: null }]);
  const named = [{ ...reactions[0]!, users: [{ ...reactions[0]!.users[0]!, name: 'Reacting Person' }] }];
  assert.deepEqual(getMessage(db, 'chat-1', 'm1')?.reactions, named);
  assert.deepEqual(listMessages(db, { conversationId: 'chat-1', limit: 10 })[0]?.reactions, named);
  assert.deepEqual(searchMessages(db, 'liked', { limit: 10 })[0]?.message.reactions, named);
});

test('a reply quote is stored and read back', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  const quote = { id: 'm0', senderId: '8:orgid:person-1', senderName: 'Alice Example', text: 'the question' };
  upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', quote }), aMessage({ conversationId: 'chat-1', id: 'm2' })]);
  assert.deepEqual(getMessage(db, 'chat-1', 'm1')?.quote, quote);
  assert.equal(getMessage(db, 'chat-1', 'm2')?.quote, null);
});

test('URLs cut in a quote preview are completed from the quoted message', () => {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation({ id: 'chat-1' })]);
  const read = (original: string, preview: string) => {
    const quote = { id: 'm0', senderId: null, senderName: null, text: preview };
    upsertMessages(db, [aMessage({ conversationId: 'chat-1', id: 'm1', quote }), aMessage({ conversationId: 'chat-1', id: 'm0', text: original })]);
    return getMessage(db, 'chat-1', 'm1')?.quote?.text;
  };
  const login = 'https://example.com/auth/callback';
  const logout = 'https://example.com/auth/logout';

  assert.equal(read(`in: ${login} out: ${logout}.`, 'in: https://example.com/auth… out: https://example.com/auth….'), `in: ${login} out: ${logout}.`);
  assert.equal(read(`in: ${login} out: ${logout}`, `in: https://example.com/auth… out: ${logout}`), `in: ${login} out: ${logout}`);
  // Ambiguous or unknown: a cut URL is better than a wrong one.
  assert.equal(read(`${login} ${logout}`, 'https://example.com/auth…'), 'https://example.com/auth…');
  assert.equal(read('edited, no link', 'https://example.com/auth…'), 'https://example.com/auth…');
});
