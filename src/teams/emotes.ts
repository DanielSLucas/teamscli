import type { Endpoints, TeamsClient } from './client.ts';

/** Teams media object id of each emote, by the name used between colons (`:parrot:`). */
export type Emotes = Map<string, string>;

/** Names written as `:name:` in `text`; `10:30:45` is a time, not an emote. */
export function emoteNames(text: string): string[] {
  return [...new Set([...text.matchAll(/:(?!\d+:)([\p{L}\p{N}_-]+)(?=:)/gu)].map((match) => match[1]!))];
}

/** The organization's custom emoji. */
export async function fetchCustomEmoji(client: TeamsClient, endpoints: Endpoints): Promise<Emotes> {
  const response = await client.json<{ categories?: Array<{ emoticons?: Array<{ documentId?: unknown; isDeleted?: unknown; shortcuts?: unknown }> | null }> | null } | null>(
    'csa',
    `${endpoints.csa}/api/v1/customemoji/metadata`,
  );
  const emotes: Emotes = new Map();
  for (const { documentId, isDeleted, shortcuts } of (response?.categories ?? []).flatMap((category) => category.emoticons ?? [])) {
    if (typeof documentId !== 'string' || isDeleted === true || !Array.isArray(shortcuts)) continue;
    for (const name of shortcuts) if (typeof name === 'string' && name) emotes.set(name, documentId);
  }
  return emotes;
}
