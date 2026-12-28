import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText } from '../../src/teams/html.ts';

test('strips tags, decodes common and numeric entities, and collapses whitespace', () => {
  assert.equal(htmlToText('<p>Tom &amp; Jerry &#x1F600; &#169; &nbsp; <b>ok</b></p><div>next<br>line</div>'), 'Tom & Jerry 😀 © ok next line');
});

test('keeps mention labels, quoted text, and emoji as readable text', () => {
  const html = '<blockquote>\n  <strong>Alice</strong>\n  <span>quoted &lt;text&gt; 😀</span>\n</blockquote><p>Reply 👋</p>';
  assert.equal(htmlToText(html), 'Alice quoted <text> 😀 Reply 👋');
});

test('returns an empty string for empty markup', () => {
  assert.equal(htmlToText('<p></p><br>  </br>'), '');
});

test('restores the full URL when Teams shortens the link label', () => {
  const link = (label: string) => `<p>PRD: <a href="https://app.example.com/auth/callback?a=1&amp;b=2" itemtype="http://schema.skype.com/HyperLink">${label}</a>.</p>`;
  const expected = 'PRD: https://app.example.com/auth/callback?a=1&b=2.';
  assert.equal(htmlToText(link('https://app.example.com/au…')), expected);
  assert.equal(htmlToText(link('https://app.example.com/au&hellip;')), expected);
  assert.equal(htmlToText(link('https://app.example.com/au...')), expected);
  assert.equal(htmlToText(link('app.example.com/…b=2')), expected);
  assert.equal(htmlToText(link('')), expected);
});

test('shows the target of a named link and does not repeat a URL already in full', () => {
  assert.equal(htmlToText('see <a class="x" href=\'https://example.com/guide\'><b>the guide</b></a> now'), 'see the guide (https://example.com/guide) now');
  assert.equal(htmlToText('<a href="https://example.com/">https://example.com</a>'), 'https://example.com');
  assert.equal(htmlToText('<a href="https://evil.example.com/x">https://example.com/au…</a>'), 'https://example.com/au… (https://evil.example.com/x)');
  assert.equal(htmlToText('<a href="https://a.example.com">one</a> <a href="https://b.example.com">two</a>'), 'one (https://a.example.com) two (https://b.example.com)');
});

test('leaves links without an http target as their label', () => {
  assert.equal(htmlToText('<a href="mailto:alice@example.com">Alice</a> <a>no target</a> <a href="javascript:x">y</a>'), 'Alice no target y');
});
