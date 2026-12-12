/*
 * Sernicord shared author search (pure, no Discord imports; testable in node)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * When the target is one author, Discord's own search ("from: user") lists exactly their messages:
 * 25 per page, a few hundred pages for thousands of messages, instead of walking every channel's whole
 * history 100 messages at a time. Pages go backwards by max_id, so there is no offset cap (offset paging
 * stops at 5000 hits) and a run can resume from any cursor.
 */

export interface SearchQuery {
    authorId: string;
    /** guild search: only this channel or thread */
    channelId?: string;
    /** exclusive bounds, as Discord's min_id / max_id */
    minId?: string;
    maxId?: string;
}

export interface SearchPage {
    /** the matched messages of this page, newest first */
    hits: any[];
    /** Discord's hit count for the query of this page (this page included) */
    total?: number;
    /** max_id to continue from */
    cursor: string;
}

export interface SearchDeps {
    /** one GET of the search endpoint with these query params; resolves with { status?, body } */
    get: (query: Record<string, string>) => Promise<{ status?: number; body?: any; }>;
    /** abortable wait (index still building, pacing between pages) */
    wait: (ms: number) => Promise<void>;
    /** pause between pages in ms; 0 / missing when the transport paces itself */
    pageDelay?: () => number;
}

export function searchQuery(q: SearchQuery, maxId?: string): Record<string, string> {
    // Paging by max_id needs newest-first by time; never rely on the default (relevance) order.
    const query: Record<string, string> = { author_id: q.authorId, include_nsfw: "true", sort_by: "timestamp", sort_order: "desc" };
    if (q.channelId) query.channel_id = q.channelId;
    if (q.minId) query.min_id = q.minId;
    if (maxId ?? q.maxId) query.max_id = (maxId ?? q.maxId)!;
    return query;
}

/** The matched message of a result group (the others are context around it). */
export const hitOf = (group: any) => (Array.isArray(group) ? group.find(m => m?.hit) ?? group[0] : group);

export async function* searchByAuthor(q: SearchQuery, d: SearchDeps): AsyncGenerator<SearchPage> {
    let maxId = q.maxId;
    const seen = new Set<string>();
    let paced = false;
    for (; ;) {
        if (paced) {
            const ms = d.pageDelay?.() ?? 0;
            if (ms > 0) await d.wait(ms);
        }
        paced = true;
        const res = await d.get(searchQuery(q, maxId));
        if (res.status === 202) {
            // Discord is still indexing that server or channel.
            await d.wait(Math.max(2, Number(res.body?.retry_after) || 2) * 1000);
            paced = false;
            continue;
        }
        const hits = (res.body?.messages ?? [])
            .map(hitOf)
            .filter((m: any) => m?.id && m.author?.id === q.authorId && !seen.has(m.id));
        if (!hits.length) return;
        hits.forEach((m: any) => seen.add(m.id));
        hits.sort((a: any, b: any) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
        // max_id is exclusive ("before"), so the oldest hit itself is the next bound; were it inclusive, the
        // repeated boundary message is dropped by `seen`.
        maxId = String(hits[hits.length - 1].id);
        yield { hits, total: Number(res.body?.total_results) || undefined, cursor: maxId };
        if (q.minId && BigInt(maxId) <= BigInt(q.minId) + 1n) return;
    }
}

/** Estimated time left for `remaining` hits at 25 per page and `msPerPage` per page. */
export const searchEta = (remaining: number, msPerPage: number) => Math.ceil(Math.max(0, remaining) / 25) * msPerPage;
