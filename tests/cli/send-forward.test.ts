import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTestCli } from '../helpers/cli.ts';
import { authenticatedFetch, chatCalls, chatService, env, messagePage, rawMessage, removeHome, seed, signedInHome } from './message-mutation-setup.ts';

const sourceId = 'chat-source';
const targetId = 'chat-target';
const base = (id: string) => `${chatService}/v1/users/ME/conversations/${id}`;

test('send forward posts the original as a forward and stores the result', async (t) => {
  const home = signedInHome();
  t.after(() => removeHome(home));
  seed(home, sourceId, 'group', []);
  seed(home, targetId, 'group', []);
  const fake = authenticatedFetch([
    { url: `${base(sourceId)}/messages/1767261600000`, json: rawMessage(sourceId, '1767261600000', { content: '<p>Original</p>' }) },
    { url: `${base(sourceId)}?view=msnp24Equivalent`, json: { threadProperties: { threadType: 'chat' } } },
    { method: 'POST', url: `${base(targetId)}/messages`, status: 201, json: {} },
  ]);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (String(input) !== messagePage(targetId)) return fake.fetch(input, init);
    const posted = chatCalls(fake.calls).find((call) => call.method === 'POST')?.body as Record<string, unknown>;
    return new Response(JSON.stringify({ messages: [rawMessage(targetId, '1767261700000', { content: posted.content, clientmessageid: posted.clientmessageid })], _metadata: {} }));
  };

  const run = await runTestCli(['--store', home, '--account', 'work', '--json', 'send', 'forward', '1767261600000', '--from-chat', sourceId, '--chat', targetId, '--message', 'See this'], { env, fetch });

  assert.equal(run.code, 0, run.stderr);
  const sent = JSON.parse(run.stdout).data;
  assert.equal(sent.id, '1767261700000');
  assert.equal(sent.conversationId, targetId);
  const body = chatCalls(fake.calls).find((call) => call.method === 'POST')?.body as Record<string, any>;
  assert.equal(body.content, '<p>See this</p><blockquote itemtype="http://schema.skype.com/Forward"><p>Original</p></blockquote>');
  assert.equal(body.properties.originalMessageContext.originalThreadId, sourceId);
});

test('send forward validates its options and refuses channel destinations', async (t) => {
  const home = signedInHome();
  t.after(() => removeHome(home));
  seed(home, sourceId, 'group', []);
  seed(home, 'channel-target', 'channel', []);
  const cases = [
    { args: ['--from-chat', sourceId, '--chat', sourceId], message: /message id/ },
    { args: ['1', '--chat', sourceId], message: /--from-chat/ },
    { args: ['1', '--from-chat', sourceId], message: /exactly one/ },
    { args: ['1', '--from-chat', sourceId, '--chat', 'channel-target'], message: /destinations only/ },
  ];
  for (const { args, message } of cases) {
    const run = await runTestCli(['--store', home, '--account', 'work', '--json', 'send', 'forward', ...args], { env, fetch: authenticatedFetch([]).fetch });
    assert.equal(run.code, 2, run.stderr);
    assert.match(JSON.parse(run.stdout).error.message, message);
  }
});
