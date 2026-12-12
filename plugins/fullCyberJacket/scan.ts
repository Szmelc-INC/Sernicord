/*
 * Sernicord FullCyberJacket — message sources (Discord search / channel history)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Every request runs through the job's Pacer with Discord's own retry queue switched off
 * (retries: 0, failImmediatelyWhenRateLimited), so a 429 reaches the Pacer at once and stops the whole
 * job for a random cooldown instead of being retried silently every few seconds behind our back.
 */

import { ChannelStore, GuildStore, RestAPI } from "@webpack/common";

import { Pacer, Stopped } from "../szmelc/pace";

export type Source =
    | { kind: "guild-search"; id: string; label: string; channelId?: string; }
    | { kind: "channel-search"; id: string; label: string; }
    | { kind: "history"; id: string; label: string; };

/** Stable key of a source, for checkpoints and the coverage report. */
export const sourceKey = (s: Source) => `${s.kind}:${s.id}${s.kind === "guild-search" && s.channelId ? `:${s.channelId}` : ""}`;

export interface Bounds {
    authorId?: string;
    minId?: string;
    /** resume point: only messages older than this id */
    maxId?: string;
    pacer: Pacer;
    /** after every page: where to continue from and, for search, Discord's hit count for that query (this page included) */
    onPage?: (cursor: string, total?: number, pageSize?: number) => void;
}

function get(pacer: Pacer, url: string, query?: Record<string, any>): Promise<any> {
    return pacer.request(() => RestAPI.get({ url, query, retries: 0, failImmediatelyWhenRateLimited: true } as any));
}

// Text, announcement, voice-chat and thread channels carry messages.
const MESSAGE_CHANNEL_TYPES = new Set([0, 2, 5, 10, 11, 12]);

export function guildChannels(guildId: string): Source[] {
    return Object.values(ChannelStore.getMutableGuildChannelsForGuild(guildId) ?? {})
        .filter((c: any) => MESSAGE_CHANNEL_TYPES.has(c.type))
        .map((c: any) => ({ kind: "history" as const, id: c.id, label: `#${c.name}` }));
}

export function privateChannelsWith(userId: string): Source[] {
    return ChannelStore.getSortedPrivateChannels()
        .filter((c: any) => (c.recipients ?? []).includes(userId))
        .map((c: any) => ({ kind: "channel-search" as const, id: c.id, label: c.name || (c.type === 1 ? "DM" : "group DM") }));
}

/** Servers you share with the user; falls back to every server you are in. */
export async function mutualGuilds(userId: string, pacer: Pacer): Promise<Source[]> {
    const all = GuildStore.getGuilds();
    try {
        const { body } = await get(pacer, `/users/${userId}/profile`, { with_mutual_guilds: true, with_mutual_friends_count: false });
        const ids: string[] = (body?.mutual_guilds ?? []).map((g: any) => g.id);
        if (ids.length) return ids.map(id => ({ kind: "guild-search" as const, id, label: all[id]?.name ?? id }));
    } catch (e: any) {
        if (e instanceof Stopped) throw e;
        // Profile can be hidden (no mutual friend / blocked); searching every server still works.
    }
    return Object.values(all).map((g: any) => ({ kind: "guild-search" as const, id: g.id, label: g.name }));
}

// Discord search returns 25 hits per page; page backwards with max_id so the 10k offset cap never bites.
async function* search(src: Source, b: Bounds) {
    let { maxId } = b;
    const seen = new Set<string>();
    const url = src.kind === "guild-search" ? `/guilds/${src.id}/messages/search` : `/channels/${src.id}/messages/search`;
    for (; ;) {
        // Paging by max_id needs newest-first by time, not relevance.
        const query: Record<string, string> = { include_nsfw: "true", sort_by: "timestamp", sort_order: "desc" };
        if (b.authorId) query.author_id = b.authorId;
        if (src.kind === "guild-search" && src.channelId) query.channel_id = src.channelId;
        if (maxId) query.max_id = maxId;
        if (b.minId) query.min_id = b.minId;
        const res: any = await get(b.pacer, url, query);
        if (res.status === 202) {
            // Index still building on Discord's side.
            await b.pacer.wait(Math.max(2, Number(res.body?.retry_after) || 2) * 1000, "delay");
            continue;
        }
        const hits: any[] = (res.body?.messages ?? []).map((group: any[]) => group.find(m => m.hit) ?? group[0]);
        const fresh = hits.filter(m => m && !seen.has(m.id));
        if (!fresh.length) return;
        for (const m of fresh) {
            seen.add(m.id);
            yield m;
        }
        // max_id is exclusive ("before"): the oldest hit itself is the next bound; `seen` drops a repeat.
        maxId = String(fresh.reduce((a, m) => (BigInt(m.id) < a ? BigInt(m.id) : a), BigInt(fresh[0].id)));
        b.onPage?.(maxId, Number(res.body?.total_results) || undefined, fresh.length);
    }
}

// Plain history, 100 per page, newest first. Used when there is no author to search for.
async function* history(src: Source, b: Bounds) {
    let before = b.maxId;
    for (; ;) {
        const query: Record<string, string | number> = { limit: 100 };
        if (before) query.before = before;
        const res: any = await get(b.pacer, `/channels/${src.id}/messages`, query);
        const page: any[] = res.body ?? [];
        if (!page.length) return;
        for (const m of page) {
            if (b.minId && BigInt(m.id) <= BigInt(b.minId)) return;
            if (!b.authorId || m.author?.id === b.authorId) yield m;
        }
        before = page[page.length - 1].id;
        b.onPage?.(before!);
        if (page.length < 100) return;
    }
}

export function messages(src: Source, b: Bounds): AsyncGenerator<any> {
    return src.kind === "history" ? history(src, b) : search(src, b);
}

/**
 * Everything a message says in words: its text, forwarded copies, embed text (bots, webhooks, link previews
 * the author wrote), poll question and answers, attachment file names. Extra parts follow the text on their own
 * line with a marker, so hit offsets stay valid against the stored string.
 */
export function messageText(m: any): string {
    const parts: string[] = [];
    if (m?.content) parts.push(m.content);
    for (const s of m?.message_snapshots ?? []) {
        const c = s?.message?.content;
        if (c) parts.push(`⤷ forwarded: ${c}`);
    }
    for (const e of m?.embeds ?? []) {
        // Link / image / video previews of other sites are not the author's words.
        if (e?.type && e.type !== "rich") continue;
        const bits = [e?.author?.name, e?.title, e?.description, ...(e?.fields ?? []).flatMap((f: any) => [f?.name, f?.value]), e?.footer?.text]
            .filter(Boolean);
        if (bits.length) parts.push(`⤷ embed: ${bits.join(" · ")}`);
    }
    const poll = m?.poll;
    if (poll?.question?.text) {
        parts.push(`⤷ poll: ${poll.question.text}${(poll.answers ?? []).map((a: any) => a?.poll_media?.text).filter(Boolean).map((t: string) => ` / ${t}`).join("")}`);
    }
    const files = (m?.attachments ?? []).map((a: any) => a?.filename).filter(Boolean);
    if (files.length) parts.push(`⤷ files: ${files.join(", ")}`);
    return parts.join("\n");
}
