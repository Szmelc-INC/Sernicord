/*
 * Shared author search tests (plugins/szmelc/authorSearch.ts) against a mocked Discord search endpoint.
 * Run: vencord/node_modules/.bin/tsx scripts/test-author-search.mts
 */
import assert from "node:assert/strict";

import { searchByAuthor, searchEta, searchQuery } from "../plugins/szmelc/authorSearch";

let pass = 0;
async function t(name: string, fn: () => Promise<void> | void) {
    await fn();
    pass++;
    console.log("ok -", name);
}

const AUTHOR = "111111111111111111";
const BASE = 1_300_000_000_000_000_000n;

/** A fake search index: `n` messages by AUTHOR (ids BASE+1..BASE+n), newest first, 25 per page, like Discord. */
function fakeIndex(n: number, opts: { other?: boolean; indexingFirst?: boolean; context?: boolean; } = {}) {
    // Sparse like real snowflakes (timestamp << 22 plus worker / process / increment bits), never consecutive.
    const ids = Array.from({ length: n }, (_, i) => BASE + BigInt(i + 1) * (1n << 22n) + BigInt(i % 7));
    const calls: Record<string, string>[] = [];
    let indexing = !!opts.indexingFirst;
    const get = async (q: Record<string, string>) => {
        calls.push(q);
        if (indexing) {
            indexing = false;
            return { status: 202, body: { retry_after: 0.01 } };
        }
        const max = q.max_id ? BigInt(q.max_id) : null;
        const min = q.min_id ? BigInt(q.min_id) : null;
        const match = ids.filter(id => (max == null || id < max) && (min == null || id > min)).reverse();
        const page = match.slice(0, 25).map(id => {
            const hit = { id: String(id), hit: true, author: { id: AUTHOR }, channel_id: "c" };
            const groups: any[] = [hit];
            if (opts.context) groups.unshift({ id: String(id - 3n), author: { id: "999999999999999999" } });
            return groups;
        });
        if (opts.other) page.push([{ id: String(BASE + 999_999n), hit: true, author: { id: "222222222222222222" } }]);
        return { status: 200, body: { total_results: match.length, messages: page } };
    };
    return { get, calls };
}

async function collect(gen: AsyncGenerator<any>) {
    const pages: any[] = [];
    for await (const p of gen) pages.push(p);
    return pages;
}

await t("query carries author, nsfw, channel and bounds", () => {
    assert.deepEqual(searchQuery({ authorId: AUTHOR, channelId: "5", minId: "1", maxId: "9" }),
        { author_id: AUTHOR, include_nsfw: "true", sort_by: "timestamp", sort_order: "desc", channel_id: "5", min_id: "1", max_id: "9" });
    assert.equal(searchQuery({ authorId: AUTHOR, maxId: "9" }, "7").max_id, "7");
});

await t("6404 hits come back complete in 257 pages (no 5000 offset cap)", async () => {
    const idx = fakeIndex(6404);
    const waits: number[] = [];
    const pages = await collect(searchByAuthor({ authorId: AUTHOR }, { get: idx.get, wait: async ms => void waits.push(ms), pageDelay: () => 100 }));
    const all = pages.flatMap(p => p.hits.map((m: any) => m.id));
    assert.equal(pages.length, 257);
    assert.equal(all.length, 6404);
    assert.equal(new Set(all).size, 6404);
    assert.equal(pages[0].total, 6404);
    // delay between requests, never before the first; one empty request confirms the end
    assert.equal(idx.calls.length, 258);
    assert.equal(waits.length, 257);
    assert.equal(idx.calls[0].max_id, undefined);
    assert.equal(idx.calls[1].max_id, pages[0].hits[24].id);
});

await t("context messages and other authors are not hits", async () => {
    const idx = fakeIndex(30, { other: true, context: true });
    const pages = await collect(searchByAuthor({ authorId: AUTHOR }, { get: idx.get, wait: async () => { } }));
    const all = pages.flatMap(p => p.hits);
    assert.equal(all.length, 30);
    assert.ok(all.every((m: any) => m.author.id === AUTHOR));
});

await t("pages are newest first and the cursor is the oldest hit (max_id is exclusive)", async () => {
    const idx = fakeIndex(40);
    const [p1] = await collect(searchByAuthor({ authorId: AUTHOR }, { get: idx.get, wait: async () => { } }));
    const ids = p1.hits.map((m: any) => BigInt(m.id));
    assert.deepEqual([...ids].sort((a, b) => (b > a ? 1 : -1)), ids);
    assert.equal(p1.cursor, String(ids[ids.length - 1]));
});

await t("an inclusive max_id would only repeat the boundary, which is dropped", async () => {
    const idx = fakeIndex(60);
    const inclusive = (q: Record<string, string>) => idx.get(q.max_id ? { ...q, max_id: String(BigInt(q.max_id) + 1n) } : q);
    const pages = await collect(searchByAuthor({ authorId: AUTHOR }, { get: inclusive, wait: async () => { } }));
    const all = pages.flatMap(p => p.hits.map((m: any) => m.id));
    assert.equal(all.length, 60);
    assert.equal(new Set(all).size, 60);
});

await t("202 (index building) waits and retries", async () => {
    const idx = fakeIndex(10, { indexingFirst: true });
    const waits: number[] = [];
    const pages = await collect(searchByAuthor({ authorId: AUTHOR }, { get: idx.get, wait: async ms => void waits.push(ms) }));
    assert.equal(pages.flatMap(p => p.hits).length, 10);
    assert.equal(waits[0], 2000);
});

await t("min / max bounds limit the range", async () => {
    const idx = fakeIndex(100);
    // ids of message #50 and #81 (exclusive bounds) leave #51..#80
    const idAt = (k: number) => BASE + BigInt(k) * (1n << 22n) + BigInt((k - 1) % 7);
    const minId = String(idAt(50)), maxId = String(idAt(81));
    const pages = await collect(searchByAuthor({ authorId: AUTHOR, minId, maxId }, { get: idx.get, wait: async () => { } }));
    const ids = pages.flatMap(p => p.hits.map((m: any) => BigInt(m.id)));
    assert.equal(ids.length, 30);
    assert.ok(ids.every(id => id > BigInt(minId) && id < BigInt(maxId)));
});

await t("errors from the transport propagate (caller decides: fall back or report)", async () => {
    await assert.rejects(collect(searchByAuthor({ authorId: AUTHOR }, {
        get: async () => { throw { status: 403, body: { code: 50001 } }; },
        wait: async () => { }
    })), (e: any) => e.status === 403);
});

await t("eta: 25 hits per page", () => {
    assert.equal(searchEta(6404, 3900), 257 * 3900);
    assert.equal(searchEta(0, 3900), 0);
    assert.equal(searchEta(-5, 3900), 0);
});

console.log(`\n${pass} passed`);
