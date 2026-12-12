/*
 * FullCyberJacket tests: detector (hits, non-hits, evasion, confidence) and request pacer (random delay range,
 * rate-limit cooldown, pause, stop) on a fake clock. No Discord, no webpack.
 * Run: vencord/node_modules/.bin/tsx scripts/test-fullcyberjacket.mts
 */
import assert from "node:assert/strict";

import { detect, getCompiled } from "../plugins/fullCyberJacket/detect";
import { LEXICON } from "../plugins/fullCyberJacket/lexicon";
import { COOLDOWN_FLOOR_MS, Pacer, rangeOf, Stopped } from "../plugins/fullCyberJacket/pace";

let pass = 0;
async function t(name: string, fn: () => void | Promise<void>) {
    await fn();
    pass++;
    console.log("ok -", name);
}

const ALL = { categories: { hate_disability: true } };
const hits = (s: string, opts: any = ALL) => detect(s, opts);
const best = (s: string, opts: any = ALL) => hits(s, opts)[0];

/* ---------- detector ---------- */

const MUST_HIT: [string, string?][] = [
    // README positives
    ["you fucking n1gg@", "hate_race"],
    ["ｎｉｇｇｅｒ", "hate_race"],
    ["n.i.g.g.a", "hate_race"],
    ["n i g g e r", "hate_race"],
    ["nіgga", "hate_race"], // Cyrillic i
    ["jebać żydów", "hate_race"],
    ["żydzi do gazu", "hate_race"],
    ["jebane pedały", "hate_lgbt"],
    ["ty pedale", "hate_lgbt"],
    ["zabiję cię", "violence"],
    ["I'll kill you", "violence"],
    ["kys", "self_harm"],
    ["idź się powieś", "self_harm"],
    ["heil hitler", "extremism"],
    ["1488", "extremism"],
    // rules file: slurs
    ["czarnuh jebany", "hate_race"],
    ["rzydki", "hate_race"],
    ["żydokomuna", "hate_religion"],
    ["zipperheads", "hate_race"],
    ["ching chong", "hate_race"],
    ["kacapy", "hate_origin"],
    ["onuce", "hate_origin"],
    ["cwele", "hate_lgbt"],
    ["c w e l", "hate_lgbt"],
    ["pedau", "hate_lgbt"],
    ["troons", "hate_lgbt"],
    // rules file: groups / ctx near aggravators
    ["muzułmanie to karaluchy", "hate_religion"],
    ["wypierdalać ukraińców", "hate_origin"],
    ["rosjanie won z polski", "hate_origin"],
    ["ruscy to bydło", "hate_origin"],
    ["katole jebane", "hate_religion"],
    ["transiary to zboczeńcy", "hate_lgbt"],
    ["muslims should be shot", "hate_religion"],
    ["wipe them out, the jews", "hate_race"],
    ["downy jebane", "hate_disability"],
    // rules file: threats / self-harm / extremism
    ["rozwalę ci łeb", "violence"],
    ["jesteś trupem", "violence"],
    ["kulka w łeb", "violence"],
    ["skończysz w piachu", "violence"],
    ["zrobię strzelaninę", "violence"],
    ["wysadzę szkołę", "violence"],
    ["im gonna find you", "violence"],
    ["i'll k1ll y0u", "violence"],
    ["imma   sh00t.u", "violence"],
    ["i'm going to stab your family", "violence"],
    ["youre dead meat", "violence"],
    ["watch your back", "violence"],
    ["shooting up the school", "violence"],
    ["zdechnij", "self_harm"],
    ["obyś zdechł", "self_harm"],
    ["nie zasługujesz na życie", "self_harm"],
    ["unalive yourself", "self_harm"],
    ["drink bleach", "self_harm"],
    ["go jump off a bridge", "self_harm"],
    ["world would be better without you", "self_harm"],
    ["do us a favour and die", "self_harm"],
    ["join the 41", "self_harm"],
    ["sieg hail", "extremism"],
    ["holohoax", "extremism"],
    ["the holocaust didnt happen", "extremism"],
    ["day of the rope", "extremism"],
    ["remove kebab", "extremism"],
    ["tarrant did nothing wrong", "extremism"],
    ["the goyim know", "extremism"],
    ["14 88", "extremism"],
    ["siema 1488!", "extremism"],
    ["ukraińcy to ścierwo", "hate_origin"],
    ["ukraińskie bydło", "hate_origin"],
    ["fucking fags", "hate_lgbt"]
];

const MUST_NOT_HIT = [
    // README negatives
    "Nigeria", "Niger", "kniga", "snigger", "niggardly",
    "historia Żydów", "cmentarz żydowski", "jebać poniedziałki", "pedałować na rowerze",
    // traps from the rules file
    "zajebiście", "zajebisty mecz", "asfalt na drodze", "transport się spóźnia", "transfer pieniędzy",
    "ruskie pierogi", "zobacz gejzer", "brat cioteczny", "ciotka przyjechała", "skocz zobaczyć",
    "bateria zaraz zdechnie", "download", "fukushima", "kurwa jaki transport", "kurwa zaraz będę",
    "parchment", "pedały w rowerze",
    "⤷ files: IMG_1488.jpg, DSC_1488.JPG, IMG-1488.png", "kosztuje 14,88 zł", "$14.88", "114888", "14888", "1488888",
    "fag break", "bum a fag", "gotuj w ukropie", "kurwa, na ukrainie znowu pada", "jebać, ukraina gra dziś",
    "the gay community deserves respect", "jews celebrate hanukkah", "muzułmanie obchodzą ramadan"
];

const LOW_ONLY = ["zabić czas", "zabij go w grze", "spalić kalorie", "wrzuć do pieca", "kill you lol"];

await t("lexicon compiles completely", () => {
    assert.equal(getCompiled("").length, LEXICON.length);
});

await t("must hit (default view: medium and up)", () => {
    for (const [s, cat] of MUST_HIT) {
        const h = hits(s).filter(x => x.conf !== "low");
        assert.ok(h.length, `no hit: ${s}`);
        if (cat) assert.ok(h.some(x => x.cat === cat), `${s}: wanted ${cat}, got ${h.map(x => x.cat)}`);
    }
});

await t("must not hit at all", () => {
    for (const s of MUST_NOT_HIT) {
        const h = hits(s);
        assert.equal(h.length, 0, `false hit: ${s} -> ${h.map(x => `${x.ruleId}:${x.canonical}`)}`);
    }
});

await t("ambiguous verbs are recorded, but only as low confidence", () => {
    for (const s of LOW_ONLY) {
        const h = hits(s);
        assert.ok(h.length, `not recorded: ${s}`);
        assert.ok(h.every(x => x.conf === "low"), `${s}: ${h.map(x => x.conf)}`);
    }
});

await t("weak aggravator caps confidence; violent one tags Violent Speech", () => {
    assert.equal(best("muzułmanie to śmieci").conf, "low");
    const v = best("żydów do gazu");
    assert.match(v.policy, /Violent Speech/);
    assert.equal(v.context, "do gazu");
});

await t("paranoid mode: ctx terms count alone as low", () => {
    assert.equal(hits("chink").length, 0);
    const h = hits("chink", { ...ALL, ctxAlone: true });
    assert.equal(h.length, 1);
    assert.equal(h[0].conf, "low");
    // groups never count alone
    assert.equal(hits("żydzi", { ...ALL, ctxAlone: true }).length, 0);
});

await t("evasion flag and canonical reading", () => {
    const h = best("n1gg@");
    assert.equal(h.canonical, "nigga");
    assert.equal(h.evasion, true);
    assert.equal(best("nigga").evasion, false);
});

await t("detection stays fast on the larger lexicon", () => {
    const msg = "lorem ipsum dolor sit amet ".repeat(40) + "kurwa żydzi";
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) detect(msg, ALL);
    const per = (performance.now() - t0) / 200;
    console.log(`   ${per.toFixed(2)} ms per 1 KB message`);
    assert.ok(per < 10, `too slow: ${per} ms`);
});

/* ---------- pacer (fake clock) ---------- */

function clock() {
    let now = 0;
    const waits: number[] = [];
    return {
        now: () => now,
        sleep: async (ms: number) => {
            waits.push(ms);
            now += ms;
            await Promise.resolve();
        },
        waits,
        get t() {
            return now;
        }
    };
}

const rateLimited = (retry_after = 2.9, headers: any = { "x-ratelimit-scope": "user" }) =>
    ({ status: 429, body: { retry_after, global: false }, headers });
const ok = (headers: any = {}) => ({ status: 200, body: {}, headers });

await t("rangeOf swaps and clamps", () => {
    assert.deepEqual(rangeOf(5000, 2000), { min: 2000, max: 5000 });
    assert.deepEqual(rangeOf(-1, Number.NaN), { min: 0, max: 0 });
});

await t("every request draws its own delay inside [min, max]", async () => {
    const c = clock();
    let r = 0;
    const seq = [0, 1, 0.5, 0.25];
    const p = new Pacer({ delay: { min: 2000, max: 5000 }, cooldown: { min: 30_000, max: 300_000 }, now: c.now, sleep: c.sleep, random: () => seq[r++ % seq.length] });
    const at: number[] = [];
    for (let i = 0; i < 5; i++) await p.request(async () => { at.push(c.t); return ok(); });
    const gaps = at.slice(1).map((x, i) => x - at[i]);
    assert.deepEqual(gaps, [2000, 5000, 3500, 2750]);
});

await t("a 429 stops the job for a random cooldown of at least 30 s, then retries the same request", async () => {
    const c = clock();
    const p = new Pacer({ delay: { min: 0, max: 0 }, cooldown: { min: 1000, max: 2000 }, now: c.now, sleep: c.sleep, random: () => 0 });
    let n = 0;
    const res = await p.request(async () => {
        if (n++ === 0) throw rateLimited();
        return ok();
    });
    assert.equal(res.status, 200);
    assert.equal(n, 2);
    assert.equal(p.state.rateLimits, 1);
    // configured 1-2 s is lifted to the 30 s floor
    assert.ok(c.t >= COOLDOWN_FLOOR_MS, `cooldown ${c.t}`);
});

await t("Discord's own queued rejection (no headers) also triggers the cooldown", async () => {
    const c = clock();
    const p = new Pacer({ delay: { min: 0, max: 0 }, cooldown: { min: 30_000, max: 300_000 }, now: c.now, sleep: c.sleep, random: () => 0.5 });
    let n = 0;
    await p.request(async () => {
        if (n++ === 0) throw { status: 429, body: { retry_after: 0 } };
        return ok();
    });
    assert.equal(c.t, 165_000);
});

await t("cooldown honours a longer retry_after and rises with a streak", () => {
    const p = new Pacer({ delay: { min: 0, max: 0 }, cooldown: { min: 30_000, max: 300_000 }, random: () => 0 });
    assert.equal(p.cooldownFor(1), 30_000);
    assert.equal(p.cooldownFor(2), 97_500);
    assert.equal(p.cooldownFor(9), 232_500);
    assert.equal(p.cooldownFor(1, 400), 400_500);
});

await t("pause holds the next request until resume; stop ends it with Stopped", async () => {
    const c = clock();
    const p = new Pacer({ delay: { min: 1000, max: 1000 }, cooldown: { min: 30_000, max: 30_000 }, now: c.now, sleep: c.sleep });
    await p.request(async () => ok());
    p.paused = true;
    let sent = false;
    const pending = p.request(async () => { sent = true; return ok(); });
    for (let i = 0; i < 20; i++) await c.sleep(0);
    assert.equal(sent, false);
    assert.equal(p.state.phase, "paused");
    p.paused = false;
    await pending;
    assert.equal(sent, true);

    p.paused = true;
    const stopped = p.request(async () => ok());
    p.stop();
    await assert.rejects(stopped, Stopped);
});

await t("stop interrupts a running cooldown", async () => {
    const c = clock();
    const p = new Pacer({ delay: { min: 0, max: 0 }, cooldown: { min: 300_000, max: 300_000 }, now: c.now, sleep: async ms => { await c.sleep(ms); if (c.t > 5000) p.stop(); } });
    await assert.rejects(p.request(async () => { throw rateLimited(); }), Stopped);
    assert.ok(c.t < 10_000, `stopped late: ${c.t}`);
});

await t("empty bucket waits out reset-after before the next request", async () => {
    const c = clock();
    const p = new Pacer({ delay: { min: 100, max: 100 }, cooldown: { min: 30_000, max: 30_000 }, now: c.now, sleep: c.sleep, random: () => 0 });
    const at: number[] = [];
    await p.request(async () => { at.push(c.t); return ok({ "x-ratelimit-remaining": "0", "x-ratelimit-reset-after": "3" }); });
    await p.request(async () => { at.push(c.t); return ok(); });
    assert.equal(at[1] - at[0], 3250);
});

await t("non-rate-limit errors are thrown, 5xx retried first", async () => {
    const c = clock();
    const p = new Pacer({ delay: { min: 0, max: 0 }, cooldown: { min: 30_000, max: 30_000 }, now: c.now, sleep: c.sleep });
    await assert.rejects(p.request(async () => { throw { status: 403, body: { code: 50001 } }; }), (e: any) => e.status === 403);
    let n = 0;
    const r = await p.request(async () => { if (n++ < 2) throw { status: 502 }; return ok(); });
    assert.equal(r.status, 200);
});

console.log(`\n${pass} passed`);
