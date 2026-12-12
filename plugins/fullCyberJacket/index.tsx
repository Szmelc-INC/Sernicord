/*
 * Sernicord FullCyberJacket — audits a user's or a server's messages for hate speech, threats, self-harm
 * encouragement and violent extremism (leet / homoglyph / spacing evasion aware) and lines every finding up
 * for MANUAL review and reporting.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Hard rule: this plugin never calls Discord's reporting endpoints and never reports anything on its own.
 * Every finding is a jump link; reporting stays a human decision made in Discord's own report dialog.
 */

import { ApplicationCommandInputType, ApplicationCommandOptionType, sendBotMessage } from "@api/Commands";
import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { copyWithToast } from "@utils/discord";
import definePlugin, { OptionType } from "@utils/types";
import { saveFile } from "@utils/web";
import { RenderModalProps } from "@vencord/discord-types";
import {
    ChannelStore,
    GuildStore,
    Menu,
    Modal,
    NavigationRouter,
    openModal,
    React,
    SelectedChannelStore,
    SelectedGuildStore,
    showToast,
    SnowflakeUtils,
    TextInput,
    UserStore,
    useState
} from "@webpack/common";
import { strToU8, zipSync } from "fflate";

import { searchEta } from "../szmelc/authorSearch";
import { cx, Empty, Pill, Sx, Tabs } from "../szmelc/kit";
import { COOLDOWN_FLOOR_MS, fmtMs, Pacer, PacerState, rangeOf, Stopped } from "../szmelc/pace";
import { CONF_RANK, detect, DetectOptions, Hit, mask } from "./detect";
import { CATEGORIES, Category, Confidence } from "./lexicon";
import { Bounds, guildChannels, messages, messageText, mutualGuilds, privateChannelsWith, Source, sourceKey } from "./scan";

const RESULTS_KEY = "FullCyberJacket_results";
const CHECKPOINT_KEY = "FullCyberJacket_checkpoint";
const COVERAGE_KEY = "FullCyberJacket_coverage";
const RESULTS_CAP = 20_000;
const ACCENT = 0x105c5c;
const DANGER = 0x750f0f;
const WEBHOOK_RE = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

const DEFAULT_CUSTOM = `# Extra rules, one per line. Same syntax as the built-in lexicon (see README):
#   stem(a|b|)  optional suffixes     stem*  open tail     word word  phrase
# Optional "=> category tier", e.g.:
#   someslur(s|) => hate_race slur
#   somegroup* => hate_origin group     (hit only near an aggravator)`;

const DEFAULT_ALLOW = `# Phrases that must never count as a hit, one per line (matched after normalization), e.g.:
# niger river`;

export const settings = definePluginSettings({
    about: {
        type: OptionType.COMPONENT,
        component: () => (
            <Paragraph>
                FullCyberJacket audits messages for hateful conduct, violent speech, self-harm encouragement and
                violent extremism, including the usual filter dodges: leet speak, look-alike letters, spacing,
                zero-width characters and repeated letters. It <b>never reports anything</b>. You review each
                finding, jump to it and report it yourself through Discord's own menu. Neutral words about a group
                (e.g. "Żydzi", "Jews", "geje") only count next to an insult, dehumanizing word or call for violence.
                Every confidence level is recorded; the review filter decides what you see.
            </Paragraph>
        )
    },
    catHateRace: { type: OptionType.BOOLEAN, description: "Detect: race / ethnicity", default: true },
    catHateReligion: { type: OptionType.BOOLEAN, description: "Detect: religion", default: true },
    catHateLgbt: { type: OptionType.BOOLEAN, description: "Detect: sexual orientation / gender identity", default: true },
    catHateDisability: { type: OptionType.BOOLEAN, description: "Detect: disability slurs (many are casual insults; review carefully)", default: false },
    catHateOrigin: { type: OptionType.BOOLEAN, description: "Detect: national origin / immigration status", default: true },
    catViolence: { type: OptionType.BOOLEAN, description: "Detect: threats of violence", default: true },
    catSelfHarm: { type: OptionType.BOOLEAN, description: "Detect: encouraging self-harm (kys, kill yourself, zabij się)", default: true },
    catExtremism: { type: OptionType.BOOLEAN, description: "Detect: violent extremism (Nazi slogans, Holocaust denial)", default: true },
    sensitivity: {
        type: OptionType.SELECT,
        description: "Sensitivity",
        options: [
            { label: "Balanced: ambiguous words (asfalt, chink, parch, retard) count only next to an aggravator", value: "balanced", default: true },
            { label: "Paranoid: ambiguous words also count on their own (as low confidence)", value: "paranoid" }
        ]
    },
    minConfidence: {
        type: OptionType.SELECT,
        description: "Default confidence filter in the review and for the webhook (scans always record every level)",
        options: [
            { label: "High only", value: "high" },
            { label: "Medium and up", value: "medium", default: true },
            { label: "Everything", value: "low" }
        ]
    },
    contextWindow: {
        type: OptionType.NUMBER,
        description: "Group terms and ambiguous slurs count only within this many words of an aggravator",
        default: 6
    },
    skipQuotes: {
        type: OptionType.BOOLEAN,
        description: "Ignore quoted lines (\"> ...\"); people quoting someone else are not the author",
        default: true
    },
    customRules: {
        type: OptionType.STRING,
        description: "Extra detection rules",
        default: DEFAULT_CUSTOM,
        multiline: true
    },
    allowlist: {
        type: OptionType.STRING,
        description: "Allowlist: phrases that never count",
        default: DEFAULT_ALLOW,
        multiline: true
    },
    sinceDays: {
        type: OptionType.NUMBER,
        description: "Only messages newer than N days (0 = whole history)",
        default: 0
    },
    delayMinMs: {
        type: OptionType.NUMBER,
        description: "Delay between requests: FROM (ms). Every request waits a random time between FROM and TO",
        default: 2000
    },
    delayMaxMs: {
        type: OptionType.NUMBER,
        description: "Delay between requests: TO (ms)",
        default: 5000
    },
    cooldownMinSec: {
        type: OptionType.NUMBER,
        description: "Rate limit cooldown: FROM (seconds, at least 30). On any rate limit the scan stops at once for a random time between FROM and TO",
        default: 30
    },
    cooldownMaxSec: {
        type: OptionType.NUMBER,
        description: "Rate limit cooldown: TO (seconds)",
        default: 300
    },
    webhookUrl: {
        type: OptionType.STRING,
        description: "Optional: webhook of a private log channel you own. Findings are posted there as embeds (your account posts nothing).",
        default: "",
        placeholder: "https://discord.com/api/webhooks/..."
    },
    webhookAuto: {
        type: OptionType.BOOLEAN,
        description: "Post new findings to the webhook automatically while scanning",
        default: true
    },
    webhookContent: {
        type: OptionType.SELECT,
        description: "How the message text appears in webhook embeds",
        options: [
            { label: "Full text behind a spoiler", value: "spoiler", default: true },
            { label: "Matched words masked (n***a)", value: "masked" },
            { label: "Full text, plain", value: "plain" }
        ]
    },
    panel: {
        type: OptionType.COMPONENT,
        component: ScanPanel
    }
});

/* ---------- results store ---------- */

type Status = "new" | "reported" | "dismissed";

interface Finding {
    id: string;
    channelId: string;
    guildId?: string;
    authorId: string;
    author: string;
    where: string;
    at: string;
    /** message text plus forwarded / embed / poll / file-name parts (see messageText); hit offsets point here */
    content: string;
    hits: Hit[];
    status: Status;
    posted?: boolean;
}

let results: Finding[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
// The running job's status changes several times a second; only status widgets listen to it.
const jobListeners = new Set<() => void>();
const emitJob = () => jobListeners.forEach(l => l());

async function load() {
    if (loaded) return;
    results = (await DataStore.get<Finding[]>(RESULTS_KEY)) ?? [];
    checkpoint = (await DataStore.get<Checkpoint>(CHECKPOINT_KEY)) ?? null;
    coverage = (await DataStore.get<Coverage>(COVERAGE_KEY)) ?? null;
    loaded = true;
}

/**
 * Over the cap the least useful findings go first, oldest first within a rank: dismissed, then new low, new
 * medium, new high; reported ones last. Low-confidence noise from a big scan never pushes out the audit trail.
 */
function capResults(list: Finding[]): Finding[] {
    if (list.length <= RESULTS_CAP) return list;
    const rank = (f: Finding) => (f.status === "dismissed" ? 0 : f.status === "reported" ? 9 : 1 + CONF_RANK[topConf(f)]);
    const drop = new Set([...list]
        .sort((a, b) => rank(a) - rank(b) || a.at.localeCompare(b.at))
        .slice(0, list.length - RESULTS_CAP)
        .map(f => f.id));
    return list.filter(f => !drop.has(f.id));
}

async function persist() {
    results = capResults(results);
    await DataStore.set(RESULTS_KEY, results);
    emit();
}

function useResults() {
    const [, force] = useState(0);
    React.useEffect(() => {
        const l = () => force(x => x + 1);
        listeners.add(l);
        load().then(l);
        return () => void listeners.delete(l);
    }, []);
    return results;
}

function useJob() {
    const [, force] = useState(0);
    React.useEffect(() => {
        const l = () => force(x => x + 1);
        jobListeners.add(l);
        return () => void jobListeners.delete(l);
    }, []);
}

const jumpUrl = (f: Pick<Finding, "guildId" | "channelId" | "id">) =>
    `https://discord.com/channels/${f.guildId ?? "@me"}/${f.channelId}/${f.id}`;

/* ---------- detection glue ---------- */

const minConf = (): Confidence => (settings.store.minConfidence as Confidence) ?? "medium";
const topConf = (f: Finding): Confidence => f.hits.reduce<Confidence>((a, h) => (CONF_RANK[h.conf] > CONF_RANK[a] ? h.conf : a), "low");
const visibleAt = (f: Finding, c: Confidence) => f.hits.some(h => CONF_RANK[h.conf] >= CONF_RANK[c]);
const isSevere = (h: Hit) => h.cat === "violence" || h.cat === "extremism" || h.cat === "self_harm" || h.policy.includes("Violent");
const severity = (f: Finding) => Math.max(...f.hits.map(h => (isSevere(h) ? 6 : h.tier === "slur" ? 3 : 0) + CONF_RANK[h.conf]));

function detectOptions(): DetectOptions {
    const s = settings.store;
    const lines = (src: string) => src.split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#"));
    return {
        categories: {
            hate_race: s.catHateRace,
            hate_religion: s.catHateReligion,
            hate_lgbt: s.catHateLgbt,
            hate_disability: s.catHateDisability,
            hate_origin: s.catHateOrigin,
            violence: s.catViolence,
            self_harm: s.catSelfHarm,
            extremism: s.catExtremism
        },
        window: Math.max(1, s.contextWindow),
        skipQuotes: s.skipQuotes,
        allowlist: lines(s.allowlist ?? ""),
        ctxAlone: s.sensitivity === "paranoid"
    };
}

/** Every confidence level is kept: scanning is the slow part, filtering is free. */
const scanText = (content: string): Hit[] => detect(content, detectOptions(), settings.store.customRules ?? "");

/* ---------- webhook ---------- */

function webhookText(f: Finding): string {
    const mode = settings.store.webhookContent;
    let text = f.content;
    if (mode === "masked") {
        // Replace from the end so earlier offsets stay valid.
        for (const h of [...f.hits].sort((a, b) => b.start - a.start))
            text = text.slice(0, h.start) + mask(h.canonical) + text.slice(h.end);
    }
    text = text.length > 3500 ? text.slice(0, 3500) + "…" : text;
    return mode === "spoiler" ? `||${text.replace(/\|\|/g, "|​|")}||` : text;
}

function embedFor(f: Finding) {
    const shown = f.hits.filter(h => CONF_RANK[h.conf] >= CONF_RANK[minConf()]);
    const hits = shown.length ? shown : f.hits;
    const h = hits[0];
    const ts = Math.floor(new Date(f.at).getTime() / 1000);
    return {
        title: `${h.policy}: ${h.detail}`.slice(0, 256),
        url: jumpUrl(f),
        color: hits.some(isSevere) ? DANGER : ACCENT,
        description: webhookText(f),
        fields: [
            { name: "Author", value: `<@${f.authorId}> (${f.author}, \`${f.authorId}\`)`, inline: true },
            { name: "Where", value: f.where.slice(0, 1024) || "?", inline: true },
            { name: "Sent", value: `<t:${ts}:f>`, inline: true },
            {
                name: hits.length > 1 ? `Matches (${hits.length})` : "Match",
                value: hits.map(x =>
                    `**${x.policy}**: \`${mask(x.canonical)}\`${x.evasion ? " (evasion)" : ""} · ${x.conf}` +
                    (x.context ? ` · next to \`${mask(x.context)}\`` : "")
                ).join("\n").slice(0, 1024)
            },
            { name: "Message link", value: jumpUrl(f) }
        ],
        footer: { text: "FullCyberJacket · review, then report it yourself in Discord" }
    };
}

async function postWebhook(batch: Finding[]) {
    const url = (settings.store.webhookUrl ?? "").trim();
    if (!WEBHOOK_RE.test(url)) throw new Error("webhook URL is not a discord.com/api/webhooks/... URL");
    for (let tries = 0; ; tries++) {
        const res = await fetch(`${url}?wait=true`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "FullCyberJacket", allowed_mentions: { parse: [] }, embeds: batch.map(embedFor) })
        });
        if (res.status === 429 && tries < 6) {
            const body = await res.json().catch(() => ({}));
            await new Promise(r => setTimeout(r, Math.min(Number(body?.retry_after ?? 2), 60) * 1000 + 250));
            continue;
        }
        if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
        batch.forEach(f => { f.posted = true; });
        return;
    }
}

async function flushWebhook(onlyNew = true) {
    if (!(settings.store.webhookUrl ?? "").trim()) return toast("Set a webhook URL first", "critical");
    await load();
    const queue = results.filter(f => !f.posted && visibleAt(f, minConf()) && (!onlyNew || f.status === "new"));
    let sent = 0;
    try {
        for (let i = 0; i < queue.length; i += 10) {
            await postWebhook(queue.slice(i, i + 10));
            sent += Math.min(10, queue.length - i);
            setProgress(`Webhook: posted ${sent}/${queue.length}`);
            await new Promise(r => setTimeout(r, 1200));
        }
    } catch (e: any) {
        toast(`Webhook failed: ${e?.message ?? e}`, "critical");
    } finally {
        await persist();
    }
    setProgress(`Webhook: posted ${sent}/${queue.length}`);
}

/* ---------- scan job ---------- */

type Scope = "channel" | "guild" | "everywhere";

interface TargetParams {
    scope: Scope;
    authorId?: string;
    guildId?: string;
    channelId?: string;
}

interface Target extends TargetParams {
    label: string;
    sources: (pacer: Pacer) => Promise<Source[]>;
}

/** Where an interrupted scan stands, so Resume picks it up instead of starting over. */
interface Checkpoint extends TargetParams {
    label: string;
    minId?: string;
    startedAt: string;
    done: string[];
    cursors: Record<string, string>;
}

interface SourceReport {
    key: string;
    label: string;
    state: "done" | "partial" | "no access" | "error" | "skipped (done before)";
    scanned: number;
    found: number;
    total?: number;
    error?: string;
}

/** What the last scan covered: the audit trail that goes into the export. */
interface Coverage {
    label: string;
    startedAt: string;
    endedAt?: string;
    outcome: "running" | "done" | "stopped" | "failed";
    settings: string;
    sources: SourceReport[];
    scanned: number;
    found: number;
    requests: number;
    rateLimits: number;
    cooldownMs: number;
}

let checkpoint: Checkpoint | null = null;
let coverage: Coverage | null = null;

const job = {
    running: false,
    pacer: null as Pacer | null,
    progress: "Idle",
    state: null as PacerState | null,
    startedAt: 0
};

function setProgress(s: string) {
    job.progress = s;
    emitJob();
}

function statusLine(): string {
    const p = job.pacer, s = job.state;
    if (!job.running || !p || !s) return job.progress;
    const lim = s.rateLimits ? ` · 429×${s.rateLimits}` : "";
    if (s.phase === "cooldown") return `Rate limited: scan stopped, resuming in ${fmtMs(s.left)}${p.paused ? " (then paused)" : ""}${lim} · ${job.progress}`;
    if (p.paused) return `⏸ Paused${lim} · ${job.progress}`;
    if (s.phase === "delay" && s.left > 500) return `${job.progress} · next request in ${fmtMs(s.left)}${lim}`;
    if (s.phase === "retry") return `${job.progress} · network error, retrying in ${fmtMs(s.left)}${lim}`;
    return `${job.progress}${lim}`;
}

function toast(text: string, variant: "default" | "success" | "critical" = "default") {
    showToast({ text: `FullCyberJacket: ${text}`, variant });
}

function targetFor(scope: Scope, authorId?: string, guildId?: string, channelId?: string): Target | string {
    const cid = channelId ?? SelectedChannelStore.getChannelId();
    const gid = guildId ?? (scope === "guild" ? SelectedGuildStore.getGuildId() : undefined);
    const who = authorId ? (UserStore.getUser(authorId)?.username ?? authorId) : "everyone";
    switch (scope) {
        case "channel": {
            if (!cid) return "Open a channel first";
            const ch = ChannelStore.getChannel(cid);
            const label = ch?.name ? `#${ch.name}` : cid;
            // Channel search only exists for DMs; guild channels are searched through the guild with channel_id.
            const src: Source = !authorId ? { kind: "history", id: cid, label }
                : ch?.guild_id ? { kind: "guild-search", id: ch.guild_id, channelId: cid, label }
                    : { kind: "channel-search", id: cid, label };
            return { scope, authorId, channelId: cid, label: `${who} in ${label}`, sources: async () => [src] };
        }
        case "guild":
            if (!gid) return "Open a server first";
            return {
                scope,
                authorId,
                guildId: gid,
                label: `${who} in ${GuildStore.getGuild(gid)?.name ?? gid}`,
                sources: async () => authorId
                    ? [{ kind: "guild-search", id: gid, label: GuildStore.getGuild(gid)?.name ?? gid }]
                    // Guild search needs a filter; without an author walk every channel's history instead.
                    : guildChannels(gid)
            };
        case "everywhere":
            if (!authorId) return "Scanning everywhere needs a user";
            return {
                scope,
                authorId,
                label: `${who} in every shared server and DM`,
                sources: async pacer => [...await mutualGuilds(authorId, pacer), ...privateChannelsWith(authorId)]
            };
    }
}

function whereLabel(m: any, src: Source): string {
    const ch = ChannelStore.getChannel(m.channel_id);
    const guild = m.guild_id ?? ch?.guild_id;
    const g = guild ? GuildStore.getGuild(guild)?.name : undefined;
    const c = ch?.name ? `#${ch.name}` : src.kind === "history" ? src.label : `channel ${m.channel_id}`;
    return g ? `${g} › ${c}` : ch?.isPrivate?.() ? (ch.name || "DM") : c;
}

function settingsSummary(): string {
    const s = settings.store;
    const d = rangeOf(s.delayMinMs, s.delayMaxMs);
    const c = rangeOf(s.cooldownMinSec, s.cooldownMaxSec);
    const cats = Object.entries(detectOptions().categories ?? {}).filter(([, on]) => on).map(([k]) => k).join(", ");
    return `delay ${d.min}-${d.max} ms; cooldown ${Math.max(30, c.min)}-${Math.max(30, c.max)} s; sensitivity ${s.sensitivity}; ` +
        `context window ${s.contextWindow}; quotes ${s.skipQuotes ? "skipped" : "scanned"}; since ${s.sinceDays > 0 ? `${s.sinceDays} days` : "all time"}; categories: ${cats}`;
}

async function saveCheckpoint() {
    if (checkpoint) await DataStore.set(CHECKPOINT_KEY, checkpoint);
    else await DataStore.del(CHECKPOINT_KEY);
}

async function saveCoverage() {
    if (coverage) await DataStore.set(COVERAGE_KEY, coverage);
}

async function runScan(t: Target, resume?: Checkpoint) {
    if (job.running) return toast("a scan is already running");
    await load();
    const s = settings.store;
    const minId = resume ? resume.minId
        : s.sinceDays > 0 ? SnowflakeUtils.fromTimestamp(Date.now() - s.sinceDays * 86_400_000) : undefined;
    const known = new Map(results.map(f => [f.id, f]));
    const autoPost = s.webhookAuto && WEBHOOK_RE.test((s.webhookUrl ?? "").trim());
    let scanned = 0, found = 0;
    const pending: Finding[] = [];
    let lastSig = "";

    const delay = rangeOf(s.delayMinMs, s.delayMaxMs);
    const cool = rangeOf(s.cooldownMinSec * 1000, s.cooldownMaxSec * 1000);
    const pacer = new Pacer({
        delay,
        cooldown: { min: Math.max(COOLDOWN_FLOOR_MS, cool.min), max: Math.max(COOLDOWN_FLOOR_MS, cool.max) },
        onState: st => {
            job.state = st;
            // Re-render once per visible change (phase, countdown second, pause), not on every 250 ms tick.
            const sig = `${st.phase}:${Math.ceil(st.left / 1000)}:${st.rateLimits}:${job.pacer?.paused}`;
            if (sig !== lastSig) {
                lastSig = sig;
                emitJob();
            }
        }
    });

    const flush = async (force = false) => {
        if (!autoPost || !pending.length || (!force && pending.length < 10)) return;
        const batch = pending.splice(0, 10);
        try {
            await postWebhook(batch);
        } catch (e: any) {
            toast(`webhook failed: ${e?.message ?? e}`, "critical");
        }
    };

    checkpoint = resume ?? {
        scope: t.scope, authorId: t.authorId, guildId: t.guildId, channelId: t.channelId,
        label: t.label, minId, startedAt: new Date().toISOString(), done: [], cursors: {}
    };
    coverage = {
        label: t.label + (resume ? " (resumed)" : ""), startedAt: new Date().toISOString(), outcome: "running",
        settings: settingsSummary(), sources: [], scanned: 0, found: 0, requests: 0, rateLimits: 0, cooldownMs: 0
    };
    const cp = checkpoint;

    job.running = true;
    job.pacer = pacer;
    job.state = pacer.state;
    job.startedAt = Date.now();
    setProgress(`Resolving sources for ${t.label}…`);
    try {
        const sources = await t.sources(pacer);
        await saveCheckpoint();
        for (const [i, src] of sources.entries()) {
            const key = sourceKey(src);
            const rep: SourceReport = { key, label: src.label, state: "partial", scanned: 0, found: 0 };
            coverage.sources.push(rep);
            if (cp.done.includes(key)) {
                rep.state = "skipped (done before)";
                continue;
            }
            const show = () => {
                // Search sources know their size up front: 25 hits per page at the average request delay.
                const eta = rep.total ? searchEta(rep.total - rep.scanned, (delay.min + delay.max) / 2 + 400) : 0;
                setProgress(`[${i + 1}/${sources.length}] ${src.label}: ${rep.scanned}${rep.total ? `/${rep.total}` : ""} scanned` +
                    `${eta > 0 ? ` (~${fmtMs(eta)} left without rate limits)` : ""} · total ${scanned} scanned, ${found} found`);
            };
            show();
            const bounds: Bounds = {
                authorId: t.authorId,
                minId,
                maxId: cp.cursors[key],
                pacer,
                onPage: (cursor, total, pageSize = 0) => {
                    cp.cursors[key] = cursor;
                    // The first page's count already includes that page.
                    if (total && rep.total == null) rep.total = total + rep.scanned - pageSize;
                    void saveCheckpoint();
                    show();
                }
            };
            try {
                for await (const m of messages(src, bounds)) {
                    scanned++;
                    rep.scanned++;
                    if (known.has(m.id)) continue;
                    const text = messageText(m);
                    if (!text) continue;
                    const hits = scanText(text);
                    if (!hits.length) continue;
                    const f: Finding = {
                        id: m.id,
                        channelId: m.channel_id,
                        guildId: m.guild_id ?? ChannelStore.getChannel(m.channel_id)?.guild_id ?? (src.kind === "guild-search" ? src.id : undefined),
                        authorId: m.author?.id,
                        author: m.author?.global_name || m.author?.username || m.author?.id,
                        where: whereLabel(m, src),
                        at: m.timestamp,
                        content: text,
                        hits,
                        status: "new"
                    };
                    results.push(f);
                    known.set(f.id, f);
                    found++;
                    rep.found++;
                    if (visibleAt(f, minConf())) {
                        pending.push(f);
                        await flush();
                    }
                    if (found % 25 === 0) await persist();
                    show();
                }
                rep.state = "done";
                cp.done.push(key);
                delete cp.cursors[key];
                await saveCheckpoint();
            } catch (e: any) {
                if (e instanceof Stopped) throw e;
                const status = Number(e?.status ?? 0);
                // 403 / 50001 = no access to that server or channel; carry on with the rest.
                rep.state = status === 403 || e?.body?.code === 50001 ? "no access" : "error";
                rep.error = `${status || ""} ${e?.body?.message ?? e?.message ?? ""}`.trim();
            }
        }
        if (autoPost) while (pending.length) await flush(true);
        coverage.outcome = "done";
        checkpoint = null;
    } catch (e: any) {
        if (e instanceof Stopped) {
            coverage.outcome = "stopped";
        } else {
            coverage.outcome = "failed";
            toast(`scan failed: ${e?.message ?? e}`, "critical");
        }
    } finally {
        Object.assign(coverage, {
            endedAt: new Date().toISOString(), scanned, found,
            requests: pacer.state.requests, rateLimits: pacer.state.rateLimits, cooldownMs: pacer.state.cooldownMs
        });
        await saveCheckpoint();
        await saveCoverage();
        await persist();
        job.running = false;
        job.pacer = null;
        job.state = null;
        const bad = coverage.sources.filter(r => r.state === "no access" || r.state === "error").length;
        const summary = `${coverage.outcome === "done" ? "Done" : coverage.outcome === "stopped" ? "Stopped (Resume continues where it stopped)" : "Failed"}: ` +
            `${t.label}: scanned ${scanned}, found ${found}` +
            `${pacer.state.rateLimits ? `, rate limited ×${pacer.state.rateLimits} (${fmtMs(pacer.state.cooldownMs)} cooling down)` : ""}` +
            `${bad ? `, ${bad} source(s) not scanned` : ""}`;
        setProgress(summary);
        emit();
        toast(summary, found ? "success" : "default");
    }
}

function start(scope: Scope, authorId?: string, guildId?: string, channelId?: string) {
    const t = targetFor(scope, authorId?.trim() || undefined, guildId, channelId);
    if (typeof t === "string") return toast(t, "critical");
    runScan(t);
}

async function resumeLast() {
    await load();
    const cp = checkpoint;
    if (!cp) return toast("no interrupted scan to resume");
    const t = targetFor(cp.scope, cp.authorId, cp.guildId, cp.channelId);
    if (typeof t === "string") return toast(t, "critical");
    runScan(t, cp);
}

function togglePause() {
    const p = job.pacer;
    if (!job.running || !p) return;
    p.paused = !p.paused;
    if (p.paused) void persist();
    toast(p.paused ? "paused" : "resumed");
    emitJob();
}

function stopScan() {
    job.pacer?.stop();
    emitJob();
}

/* ---------- export ---------- */

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

function evidence(f: Finding): string {
    const policies = [...new Set(f.hits.map(h => `${h.policy}: ${h.detail}`))].join(" | ");
    const quote = f.content.length > 500 ? f.content.slice(0, 500) + "…" : f.content;
    return `${jumpUrl(f)}\n${policies}\nAuthor: ${f.author} (${f.authorId})\nWhere: ${f.where}\nSent: ${f.at}\n` +
        `Message ID: ${f.id}\nText: ${quote.replace(/\n/g, " ⏎ ")}`;
}

function coverageText(): string {
    const c = coverage;
    if (!c) return "No scan recorded.\n";
    const rows = c.sources.map(r =>
        `${r.state.padEnd(22)} ${String(r.scanned).padStart(7)} scanned ${String(r.found).padStart(5)} found  ${r.label}  [${r.key}]${r.error ? `  (${r.error})` : ""}`);
    return [
        `Scan: ${c.label}`,
        `Outcome: ${c.outcome}`,
        `Started: ${c.startedAt}`,
        `Ended: ${c.endedAt ?? "-"}`,
        `Messages scanned: ${c.scanned}, findings: ${c.found}`,
        `Requests: ${c.requests}, rate limits: ${c.rateLimits}, time in cooldown: ${fmtMs(c.cooldownMs)}`,
        `Settings: ${c.settings}`,
        "",
        "Sources:",
        ...rows,
        ""
    ].join("\n");
}

async function exportFindings() {
    await load();
    const rows = results.filter(f => f.status !== "dismissed");
    if (!rows.length) return toast("nothing to export");
    const flat = rows.map(f => ({
        link: jumpUrl(f),
        author: f.author,
        author_id: f.authorId,
        where: f.where,
        sent_at: f.at,
        status: f.status,
        confidence: topConf(f),
        policies: [...new Set(f.hits.map(h => h.policy))].join("; "),
        matches: f.hits.map(h => `${h.raw} -> ${h.canonical} [${h.tier}/${h.conf}${h.evasion ? "/evasion" : ""}]${h.context ? ` next to ${h.context}` : ""}`).join("; "),
        content: f.content
    }));
    const head = Object.keys(flat[0]);
    const csv = [head.join(","), ...flat.map(r => head.map(k => csvCell((r as any)[k])).join(","))].join("\n");
    const txt = rows.map(f =>
        `${jumpUrl(f)}\n  ${[...new Set(f.hits.map(h => `${h.policy}: ${h.detail}`))].join(" | ")} (${topConf(f)})\n  ${f.author} (${f.authorId}), ${f.where}, ${f.at}\n`
    ).join("\n");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const zip = zipSync({
        "findings.json": strToU8(JSON.stringify(rows, null, 2)),
        "findings.csv": strToU8(csv),
        "links.txt": strToU8(txt),
        "coverage.txt": strToU8(coverageText())
    });
    saveFile(new File([zip], `fullcyberjacket-${stamp}.zip`, { type: "application/zip" }));
}

/* ---------- review UI ---------- */

function JobBar() {
    useJob();
    if (!job.running) return null;
    const paused = !!job.pacer?.paused;
    const cooling = job.state?.phase === "cooldown";
    return (
        <div className="vc-sx-card">
            <div className="vc-sx-row nowrap">
                {cooling ? <Pill tone="danger">rate limited</Pill> : paused ? <Pill>paused</Pill> : <Pill tone="aqua">scanning</Pill>}
                <span className="vc-sx-mono vc-sx-muted vc-sx-grow">{statusLine()}</span>
                <Button size="small" variant="secondary" onClick={togglePause}>{paused ? "Resume" : "Pause"}</Button>
                <Button size="small" variant="dangerPrimary" onClick={stopScan}>Stop</Button>
            </div>
        </div>
    );
}

function Highlighted({ f }: { f: Finding; }) {
    const parts: React.ReactNode[] = [];
    let at = 0;
    for (const [i, h] of [...f.hits].sort((a, b) => a.start - b.start).entries()) {
        if (h.start < at) continue;
        parts.push(f.content.slice(at, h.start));
        parts.push(<mark key={i} className="vc-sx-hit">{f.content.slice(h.start, h.end)}</mark>);
        at = h.end;
    }
    parts.push(f.content.slice(at));
    return <div className="vc-sx-pre vc-sx-code" style={{ fontFamily: "inherit", fontSize: 14 }}>{parts}</div>;
}

const confTone = (c: Confidence) => (c === "high" ? "danger" : c === "medium" ? "accent" : "outline") as "danger" | "accent" | "outline";

function FindingRow({ f, close }: { f: Finding; close: () => void; }) {
    const set = async (status: Status) => {
        f.status = f.status === status ? "new" : status;
        await persist();
    };
    return (
        <div className={cx("vc-sx-card", f.status === "dismissed" && "dim", f.status === "reported" && "active")}>
            <div className="vc-sx-row between">
                <div className="vc-sx-muted"><b style={{ color: "var(--header-primary)" }}>{f.author}</b> · {f.where} · {new Date(f.at).toLocaleString()}</div>
                <div className="vc-sx-pills">
                    <Pill tone={confTone(topConf(f))}>{topConf(f)}</Pill>
                    {f.status !== "new" && <Pill tone={f.status === "reported" ? "accent" : "grey"}>{f.status}</Pill>}
                </div>
            </div>
            <Highlighted f={f} />
            <div className="vc-sx-pills">
                {f.hits.map((h, i) => (
                    <React.Fragment key={i}>
                        <Pill tone={isSevere(h) ? "danger" : "accent"}>{h.policy}</Pill>
                        <Pill tone="outline" title={`${h.ruleId} · ${h.tier}`}>{h.raw} → {h.canonical}</Pill>
                        {h.evasion && <Pill tone="aqua">evasion</Pill>}
                        {h.context && <Pill tone="outline">next to: {h.context}</Pill>}
                        <Pill tone="outline">{h.conf}</Pill>
                    </React.Fragment>
                ))}
            </div>
            <div className="vc-sx-row">
                <Button size="small" onClick={() => {
                    NavigationRouter.transitionTo(`/channels/${f.guildId ?? "@me"}/${f.channelId}/${f.id}`);
                    close();
                }}>Jump</Button>
                <Button size="small" variant="secondary" onClick={() => copyWithToast(jumpUrl(f), "Link copied")}>Copy link</Button>
                <Button size="small" variant="secondary" onClick={() => copyWithToast(evidence(f), "Evidence copied")}>Copy evidence</Button>
                <span className="vc-sx-spacer" />
                <Button size="small" variant={f.status === "reported" ? "primary" : "secondary"} onClick={() => set("reported")}>
                    {f.status === "reported" ? "✓ Reported" : "Mark reported"}
                </Button>
                <Button size="small" variant="secondary" onClick={() => set("dismissed")}>
                    {f.status === "dismissed" ? "Restore" : "Dismiss (false positive)"}
                </Button>
            </div>
        </div>
    );
}

type Sort = "newest" | "oldest" | "severity";
type View = "findings" | "authors";

function AuthorsView({ list, pick }: { list: Finding[]; pick: (authorId: string) => void; }) {
    const by = new Map<string, Finding[]>();
    for (const f of list) by.set(f.authorId, [...(by.get(f.authorId) ?? []), f]);
    const rows = [...by.values()].sort((a, b) => b.length - a.length);
    if (!rows.length) return <Empty>No findings here.</Empty>;
    return (
        <div className="vc-sx-col">
            {rows.map(fs => {
                const policies = [...new Set(fs.flatMap(f => f.hits.map(h => h.cat)))];
                const latest = fs.reduce((a, f) => (f.at > a ? f.at : a), "");
                return (
                    <div key={fs[0].authorId} className="vc-sx-card">
                        <div className="vc-sx-row between">
                            <div><b style={{ color: "var(--header-primary)" }}>{fs[0].author}</b> <span className="vc-sx-mono vc-sx-muted">{fs[0].authorId}</span></div>
                            <Pill tone={fs.some(f => f.hits.some(isSevere)) ? "danger" : "accent"}>{fs.length} finding{fs.length === 1 ? "" : "s"}</Pill>
                        </div>
                        <div className="vc-sx-row">
                            <div className="vc-sx-pills vc-sx-grow">{policies.map(c => <Pill key={c} tone="outline">{c.replace("_", " ")}</Pill>)}</div>
                            <span className="vc-sx-muted">latest {new Date(latest).toLocaleDateString()}</span>
                            <Button size="small" variant="secondary" onClick={() => pick(fs[0].authorId)}>Show findings</Button>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function ResultsModal({ modalProps }: { modalProps: RenderModalProps; }) {
    const all = useResults();
    const [status, setStatusFilter] = useState<Status | "all">("new");
    const [cat, setCat] = useState<Category | "all">("all");
    const [conf, setConf] = useState<Confidence>(minConf());
    const [sort, setSort] = useState<Sort>("newest");
    const [view, setView] = useState<View>("findings");
    const [q, setQ] = useState("");
    const [limit, setLimit] = useState(100);

    const needle = q.trim().toLowerCase();
    const list = all.filter(f =>
        (status === "all" || f.status === status) &&
        visibleAt(f, conf) &&
        (cat === "all" || f.hits.some(h => h.cat === cat)) &&
        (!needle || `${f.author} ${f.authorId} ${f.where} ${f.content}`.toLowerCase().includes(needle))
    ).sort((a, b) =>
        sort === "oldest" ? a.at.localeCompare(b.at)
            : sort === "severity" ? severity(b) - severity(a) || b.at.localeCompare(a.at)
                : b.at.localeCompare(a.at));
    const count = (s: Status) => all.filter(f => f.status === s && visibleAt(f, conf)).length;
    const cats = (Object.keys(CATEGORIES) as Category[]).filter(c => all.some(f => f.hits.some(h => h.cat === c)));
    const atConf = (c: Confidence) => all.filter(f => (status === "all" || f.status === status) && visibleAt(f, c)).length;

    return (
        <Modal {...modalProps} size="lg" title="FullCyberJacket: findings" subtitle={`${all.length} recorded`}>
            <Sx pad>
                <JobBar />
                <p className="vc-sx-hint">
                    Read each finding in context before reporting: Jump → right-click the message → Report, then pick the
                    reason shown in the tag. Dismiss anything that is a quote, a reclaimed word or a joke between friends.
                </p>
                <Tabs<Status | "all"> label="Status" value={status} onChange={setStatusFilter} tabs={[
                    ["new", "New", count("new")],
                    ["reported", "Reported", count("reported")],
                    ["dismissed", "Dismissed", count("dismissed")],
                    ["all", "All", all.filter(f => visibleAt(f, conf)).length]
                ]} />
                <div className="vc-sx-row">
                    <Tabs<Confidence> inline label="Confidence" value={conf} onChange={setConf} tabs={[
                        ["high", "High", atConf("high")],
                        ["medium", "Medium+", atConf("medium")],
                        ["low", "Everything", atConf("low")]
                    ]} />
                    <Tabs<Sort> inline label="Sort" value={sort} onChange={setSort} tabs={[
                        ["newest", "Newest"], ["oldest", "Oldest"], ["severity", "Severity"]
                    ]} />
                    <Tabs<View> inline label="View" value={view} onChange={setView} tabs={[
                        ["findings", "Findings"], ["authors", "By author"]
                    ]} />
                </div>
                <div className="vc-sx-row nowrap">
                    <div className="vc-sx-grow"><TextInput value={q} onChange={setQ} placeholder="Filter by author, ID, place or text…" /></div>
                    {cats.length > 0 && (
                        <Tabs<Category | "all"> inline label="Category" value={cat} onChange={setCat}
                            tabs={[["all", "Any"], ...cats.map(c => [c, c.replace("_", " ")] as [Category, string])]} />
                    )}
                    <Button size="small" variant="secondary" disabled={!list.length}
                        onClick={() => copyWithToast(list.map(jumpUrl).join("\n"), `${list.length} links copied`)}>
                        Copy {list.length} links
                    </Button>
                </div>
                {view === "authors"
                    ? <AuthorsView list={list} pick={id => { setQ(id); setView("findings"); }} />
                    : (
                        <div className="vc-sx-col">
                            {list.slice(0, limit).map(f => <FindingRow key={f.id} f={f} close={modalProps.onClose} />)}
                            {!list.length && <Empty>No findings here.</Empty>}
                            {list.length > limit && (
                                <div className="vc-sx-row" style={{ justifyContent: "center" }}>
                                    <Button size="small" variant="secondary" onClick={() => setLimit(l => l + 100)}>Show more ({list.length - limit} left)</Button>
                                </div>
                            )}
                        </div>
                    )}
            </Sx>
        </Modal>
    );
}

export function openResults() {
    openModal(props => <ResultsModal modalProps={props} />);
}

function CoverageCard() {
    const c = coverage;
    if (!c) return null;
    const by = (st: SourceReport["state"]) => c.sources.filter(r => r.state === st);
    const missed = c.sources.filter(r => r.state === "no access" || r.state === "error");
    return (
        <section className="vc-sx-card">
            <h4>Last scan coverage <Pill tone={c.outcome === "done" ? "accent" : c.outcome === "running" ? "aqua" : "danger"}>{c.outcome}</Pill></h4>
            <div className="vc-sx-mono vc-sx-muted">
                {c.label} · {c.sources.length} source(s): {by("done").length} done, {by("partial").length} partial,
                {" "}{by("skipped (done before)").length} done earlier, {missed.length} not scanned
                {c.outcome !== "running" && ` · ${c.scanned} messages, ${c.found} findings, ${c.requests} requests, 429×${c.rateLimits} (${fmtMs(c.cooldownMs)} cooldown)`}
            </div>
            {missed.length > 0 && (
                <div className="vc-sx-pills">
                    {missed.slice(0, 30).map(r => <Pill key={r.key} tone="outline" title={r.error}>{r.label}: {r.state}</Pill>)}
                    {missed.length > 30 && <Pill>+{missed.length - 30} more (see coverage.txt in the export)</Pill>}
                </div>
            )}
        </section>
    );
}

function ScanPanel() {
    useResults();
    useJob();
    const [userId, setUserId] = useState("");
    const [guildId, setGuildId] = useState("");
    const btn = (label: string, run: () => void, disabled = job.running) => (
        <Button size="small" disabled={disabled} onClick={run}>{label}</Button>
    );
    const fresh = results.filter(f => f.status === "new");
    const isId = (v: string) => /^\d{15,22}$/.test(v.trim());
    const paused = !!job.pacer?.paused;
    const st = job.state;
    const s = settings.store;
    const d = rangeOf(s.delayMinMs, s.delayMaxMs), c = rangeOf(s.cooldownMinSec, s.cooldownMaxSec);

    return (
        <Sx>
            <section className="vc-sx-card">
                <h4>
                    Scan{" "}
                    {job.running && (st?.phase === "cooldown" ? <Pill tone="danger">rate limited</Pill> : paused ? <Pill>paused</Pill> : <Pill tone="aqua">running</Pill>)}
                </h4>
                <p className="vc-sx-hint">
                    User ID to scan (empty = every author; only for a channel or one server). Right-click a user,
                    message or server for the same actions. Pacing: {d.min}–{d.max} ms between requests, any rate
                    limit stops the scan for {Math.max(30, c.min)}–{Math.max(30, c.max)} s.
                </p>
                <div className="vc-sx-grid" style={{ "--sx-min": "240px" } as React.CSSProperties}>
                    <TextInput value={userId} onChange={setUserId} placeholder="User ID (Developer Mode → Copy User ID)" />
                    <TextInput value={guildId} onChange={setGuildId} placeholder="Server ID (optional, for “Server by ID”)" />
                </div>
                <div className="vc-sx-row">
                    {btn("This channel", () => start("channel", userId))}
                    {btn("This server", () => start("guild", userId))}
                    {btn("Server by ID", () => start("guild", userId, guildId.trim()), job.running || !isId(guildId))}
                    {btn("Everywhere (shared servers + DMs)", () => start("everywhere", userId), job.running || !isId(userId))}
                    <span className="vc-sx-spacer" />
                    <Button size="small" variant="secondary" disabled={!job.running} onClick={togglePause}>{paused ? "Resume" : "Pause"}</Button>
                    <Button size="small" variant="dangerPrimary" disabled={!job.running} onClick={stopScan}>Stop</Button>
                </div>
                {!job.running && checkpoint && (
                    <div className="vc-sx-row">
                        <span className="vc-sx-muted vc-sx-grow">
                            Interrupted: {checkpoint.label} ({checkpoint.done.length} source(s) finished, started {new Date(checkpoint.startedAt).toLocaleString()})
                        </span>
                        <Button size="small" onClick={resumeLast}>Resume interrupted scan</Button>
                        <Button size="small" variant="secondary" onClick={async () => { checkpoint = null; await saveCheckpoint(); emit(); }}>Discard</Button>
                    </div>
                )}
                {<div className="vc-sx-mono vc-sx-muted">{statusLine()}</div>}
                {job.running && st && (
                    <div className="vc-sx-mono vc-sx-muted">
                        {st.requests} requests · 429×{st.rateLimits} · {fmtMs(st.cooldownMs)} in cooldown · running {fmtMs(Date.now() - job.startedAt)}
                    </div>
                )}
            </section>
            <CoverageCard />
            <section className="vc-sx-card">
                <h4>
                    Findings <Pill tone={fresh.length ? "danger" : "grey"}>{fresh.length} new</Pill>
                    <Pill>{fresh.filter(f => topConf(f) === "high").length} high</Pill>
                    <Pill>{fresh.filter(f => topConf(f) === "medium").length} medium</Pill>
                    <Pill tone="outline">{fresh.filter(f => topConf(f) === "low").length} low</Pill>
                    <Pill>{results.length} total</Pill>
                </h4>
                <div className="vc-sx-row">
                    <Button size="small" onClick={openResults}>Review findings</Button>
                    <Button size="small" variant="secondary" onClick={exportFindings}>Export ZIP (json, csv, links, coverage)</Button>
                    <Button size="small" variant="secondary" disabled={job.running} onClick={() => flushWebhook()}>Post unsent to webhook</Button>
                    <span className="vc-sx-spacer" />
                    <Button size="small" variant="dangerSecondary" disabled={job.running || !results.length} onClick={async () => {
                        results = [];
                        await persist();
                    }}>Clear findings</Button>
                </div>
            </section>
        </Sx>
    );
}

/* ---------- context menus ---------- */

type MenuAction = { id: string; label: string; run: () => void; };

function group(items: MenuAction[]) {
    const control: MenuAction[] = job.running
        ? [
            { id: "vc-fcj-pause", label: job.pacer?.paused ? "Resume scan" : "Pause scan", run: togglePause },
            { id: "vc-fcj-stop", label: "Stop scan", run: stopScan }
        ]
        : checkpoint ? [{ id: "vc-fcj-resume", label: "Resume interrupted scan", run: resumeLast }] : [];
    return (
        <Menu.MenuGroup>
            <Menu.MenuItem id="vc-fcj" label="FullCyberJacket">
                {[...(job.running ? [] : items), ...control].map(i => <Menu.MenuItem key={i.id} id={i.id} label={i.label} action={i.run} />)}
                <Menu.MenuItem id="vc-fcj-results" label="Review findings" action={openResults} />
            </Menu.MenuItem>
        </Menu.MenuGroup>
    );
}

const userMenu: NavContextMenuPatchCallback = (children, props) => {
    const uid: string | undefined = props?.user?.id;
    if (!uid || uid === UserStore.getCurrentUser()?.id) return;
    const gid: string | undefined = props?.guildId ?? props?.channel?.guild_id;
    const cid: string | undefined = props?.channel?.id;
    const items: MenuAction[] = [];
    if (cid) items.push({ id: "vc-fcj-user-channel", label: "Scan their messages in this channel", run: () => start("channel", uid, undefined, cid) });
    if (gid) items.push({ id: "vc-fcj-user-guild", label: "Scan their messages in this server", run: () => start("guild", uid, gid) });
    items.push({ id: "vc-fcj-user-all", label: "Scan their messages everywhere", run: () => start("everywhere", uid) });
    children.push(group(items));
};

const messageMenu: NavContextMenuPatchCallback = (children, props) => {
    const uid: string | undefined = props?.message?.author?.id;
    if (!uid || uid === UserStore.getCurrentUser()?.id) return;
    const gid: string | undefined = props?.channel?.guild_id;
    const items: MenuAction[] = [];
    if (gid) items.push({ id: "vc-fcj-msg-guild", label: "Scan this author in this server", run: () => start("guild", uid, gid) });
    items.push({ id: "vc-fcj-msg-all", label: "Scan this author everywhere", run: () => start("everywhere", uid) });
    children.push(group(items));
};

const guildMenu: NavContextMenuPatchCallback = (children, props) => {
    const gid: string | undefined = props?.guild?.id;
    if (!gid) return;
    children.push(group([{ id: "vc-fcj-guild", label: "Scan every author in this server (slow)", run: () => start("guild", undefined, gid) }]));
};

/* ---------- plugin ---------- */

export default definePlugin({
    name: "FullCyberJacket",
    description: "Audits a user's or a server's messages for hate speech, threats, self-harm encouragement and extremist content, including leet / look-alike / spacing evasion, with randomized pacing, rate-limit cooldowns and pause / resume, and lines every finding up for manual review and reporting. Never reports anything itself.",
    authors: [{ name: "sernik", id: 0n }],
    tags: ["Utility", "Chat"],
    searchTerms: ["hate speech", "slur", "moderation", "report", "scan", "audit"],
    dependencies: ["CommandsAPI"],
    settings,

    start() {
        load().then(emit);
    },

    stop() {
        job.pacer?.stop();
    },

    contextMenus: {
        "user-context": userMenu,
        "message": messageMenu,
        "guild-context": guildMenu,
        "guild-header-popout": guildMenu
    },

    commands: [
        {
            name: "cyberjacket",
            description: "FullCyberJacket: scan messages for hate speech, threats and self-harm encouragement",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [
                {
                    name: "scope",
                    description: "Where to scan",
                    type: ApplicationCommandOptionType.STRING,
                    required: true,
                    choices: [
                        { name: "This channel", label: "This channel", value: "channel" },
                        { name: "This server", label: "This server", value: "guild" },
                        { name: "Everywhere (needs user)", label: "Everywhere (needs user)", value: "everywhere" }
                    ]
                },
                { name: "user", description: "Only this user's messages", type: ApplicationCommandOptionType.USER, required: false }
            ],
            execute(args, ctx) {
                const scope = args.find(a => a.name === "scope")?.value as Scope;
                const user = args.find(a => a.name === "user")?.value as string | undefined;
                sendBotMessage(ctx.channel.id, { content: `FullCyberJacket: scanning (${scope}${user ? `, <@${user}>` : ""}). Progress in the plugin settings; control with /cyberjacket-control, review with /cyberjacket-results.` });
                start(scope, user, scope === "guild" ? ctx.guild?.id : undefined, scope === "channel" ? ctx.channel.id : undefined);
            }
        },
        {
            name: "cyberjacket-control",
            description: "FullCyberJacket: pause, resume or stop the running scan, or resume an interrupted one",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [
                {
                    name: "action",
                    description: "What to do",
                    type: ApplicationCommandOptionType.STRING,
                    required: true,
                    choices: [
                        { name: "Pause / resume", label: "Pause / resume", value: "pause" },
                        { name: "Stop", label: "Stop", value: "stop" },
                        { name: "Resume interrupted scan", label: "Resume interrupted scan", value: "resume-last" },
                        { name: "Status", label: "Status", value: "status" }
                    ]
                }
            ],
            async execute(args, ctx) {
                const action = args.find(a => a.name === "action")?.value;
                if (action === "pause") {
                    if (!job.running) return sendBotMessage(ctx.channel.id, { content: "FullCyberJacket: no scan is running." });
                    togglePause();
                } else if (action === "stop") {
                    if (!job.running) return sendBotMessage(ctx.channel.id, { content: "FullCyberJacket: no scan is running." });
                    stopScan();
                } else if (action === "resume-last") {
                    await resumeLast();
                }
                sendBotMessage(ctx.channel.id, { content: `FullCyberJacket: ${statusLine()}` });
            }
        },
        {
            name: "cyberjacket-results",
            description: "FullCyberJacket: review findings",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute() {
                openResults();
            }
        }
    ]
});
