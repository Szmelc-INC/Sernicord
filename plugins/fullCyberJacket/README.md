# FullCyberJacket

Audits messages for anything that breaks Discord's rules on **Hateful Conduct**, **Violent Speech**, **Self-Harm** encouragement
and **Violent Extremism**, including the usual ways people dodge filters. It then lines them up for you to review
and report **by hand**.

> **Hard rule:** FullCyberJacket never calls Discord's reporting endpoints, has no "report all" button and never
> fills in a report for you. Every finding is a jump link. You read it in context, then right-click → Report in
> Discord's own dialog. Discord's Trust & Safety reviews reports by hand. One accurate report per real violation
> works. Automated or bulk reports from one account read as report abuse.

## What it scans

| Scope | How |
| --- | --- |
| User, this channel | Discord search with `author_id` |
| User, this server / server by ID | Guild search with `author_id` |
| User, everywhere | Every server you share (from their profile, falls back to all your servers) plus your DMs and group DMs with them |
| Everyone, this channel / server | Channel history, 100 per page (slow on big servers) |

With a user set, nothing walks the history: Discord's own search ("from: user") lists exactly their messages,
25 per page, so 6 400 messages are about 257 requests. Pages go backwards by `max_id`, with no 5000-hit offset
cap, and the status line shows the total Discord reports with an estimate of the time left at the current
delay.

You can start a scan from the settings panel, from the right-click menu on a user, message or server, or with
`/cyberjacket scope:<channel|server|everywhere> [user]`. Review the results with `/cyberjacket-results`.

Each message is read in full: its text, forwarded copies, the text of rich embeds (bots, webhooks), poll
question and answers, and attachment file names. Link, image and video previews of other sites are skipped,
because they are not the author's words.

## Pacing, rate limits, pause and resume

Discord's own HTTP layer normally queues and retries rate-limited requests silently, so a scan used to keep
hitting the search rate limit every few seconds. FullCyberJacket now turns that queue off for its requests and
handles every limit itself:

- **Random delay, FROM–TO.** Every request (search page, history page, profile lookup) waits a fresh random
  time between `Delay FROM` and `Delay TO` (default 2000–5000 ms).
- **Rate limit = full stop.** On the first rate limit (HTTP 429, including Discord's own queued rejection) the
  whole scan stops at once for a random cooldown between `Cooldown FROM` and `Cooldown TO` (default 30–300 s,
  never under 30 s and never under the `retry_after` Discord asks for). Then it sends the same request again,
  so no page is skipped. Rate limits in a row raise the lower end of the draw, and the request delay widens for
  a while after each one.
- **Empty bucket.** When a response says the bucket is empty (`x-ratelimit-remaining: 0`), the next request
  waits out the reset instead of walking into a 429.
- **Pause / Resume.** Pause holds the scan before its next request and saves the findings so far. A cooldown
  keeps counting down while paused. Stop works at any moment, including inside a cooldown.
- **Resume after Stop.** The scan saves a checkpoint after every page (finished sources plus the page cursor of
  the current one). After Stop, a crash or a restart, **Resume interrupted scan** continues where it stopped.

The status line shows the current source, messages scanned out of Discord's total, the countdown to the next
request or the end of a cooldown, and the 429 count. Control a scan from the settings panel, the review
window, the right-click menu (Pause / Resume / Stop) or `/cyberjacket-control action:<pause|stop|resume-last|status>`.

## Coverage report

Every scan records which sources it covered: done, partial (stopped), done in an earlier run, no access (403)
or error. The settings panel shows the summary and the sources it could not scan. The export contains the full
list in `coverage.txt`, with the message count, rate limits, time in cooldown and the settings used, so an
audit states what it did and did not look at.

## Detection

Text is normalized before matching:

- zero-width, soft-hyphen and bidi characters are removed (`nig​ger`)
- NFKD folds fullwidth, math-bold and circled letters (`ｎｉｇｇｅｒ`)
- diacritics are stripped and Cyrillic, Greek and IPA look-alikes are folded (`nіgga` with a Cyrillic `і`)
- links, mentions, custom emoji and (optionally) quoted lines are ignored

Each lexicon entry compiles into a fuzzy regex that accepts:

- leet substitutions (`4/@ → a`, `1/!/| → i`, `3 → e`, `0 → o`, `5/$ → s`, `7/+ → t`, `9/6 → g`)
- repeated letters (`niiiggaaa`)
- punctuation between letters (`n.i.g.g.a`, `n-i-g-g-a`)
- fully spaced-out words (`n i g g e r`)

Word boundaries are Unicode-aware, so `Nigeria`, `kniga`, `snigger` and `niggardly` do not match.

Entries come in tiers, which keeps the reports accurate:

| Tier | Counts when | Examples |
| --- | --- | --- |
| `slur` | always | n-word, `czarnuch`, `ciapaty`, `kike`, `faggot`, `ty pedale` |
| `ctx` | near an aggravator | `pedały`, `chink`, `parch`, `retard` |
| `group` | near an aggravator | `Żydzi`, `Jews`, `murzyni`, `geje`, `muzułmanie`, `Ukraińcy` |
| `aggr` | never alone | `jebać`, `wypierdalać`, `do gazu`, `wymordować`, `podludzie`, `vermin`, `kill` |
| `phrase` | always | threats (`zabiję cię`, `I'll kill you`), self-harm encouragement (`kys`, `idź się powieś`), extremism (`heil hitler`, `1488`, Holocaust denial) |

So `historia Żydów`, `cmentarz żydowski`, `jebać poniedziałki` and `pedałować na rowerze` are not hits, while
`jebać żydów`, `żydzi do gazu` and `jebane pedały` are. When the aggravator is a call for violence, the finding is
tagged `Hateful Conduct + Violent Speech`.

### Confidence

Every finding has a confidence level: `high`, `medium` or `low`. **A scan records all three.** The review
filter and the webhook threshold decide what you see, so you can scan once and widen the filter later.

- Words that are also ordinary words are recorded as `low` on their own: `zabić` (kill time), `zajebię`
  (zajebisty), `spalić` (calories), `do pieca`, `kill you` (games), `powiesz się`, `banderowcy` (history).
- A group or ambiguous term next to a **weak** aggravator (`śmieci`, `zwierzęta`, `rak`, `animals`, `trash`,
  `mentally ill`) is at most `low`. Next to a firm insult it is `medium`, next to a call for violence it is
  tagged Violent Speech.
- **Sensitivity: Paranoid** also records ambiguous terms (tier `ctx`: `asfalt`, `parch`, `chink`, `retard`,
  `pedały`, `katole`, `szwaby`) when no aggravator is near, as `low`. Group words never count on their own.

### Lexicon coverage

The built-in lexicon covers, in Polish and English, with misspellings (`rzyd`, `czarnuh`, `pedau`, `zdehnij`):

- slurs by race, ethnicity, religion, national origin, sexual orientation, gender identity and disability
- aggravators: profanity, dehumanization (`podludzie`, `karaluchy`, `bydło`, `vermin`, `cockroaches`),
  exclusion (`won z`, `wracajcie do`, `go back to`, `deport`) and calls for violence (`do gazu`,
  `should be shot`, `wipe them out`, `ethnic cleansing`)
- threats (`rozwalę ci łeb`, `kulka w łeb`, `skończysz w piachu`, `wysadzę szkołę`, `I'm gonna find you`,
  `you're dead meat`, `shooting up the school`, rape threats)
- self-harm encouragement (`zdechnij`, `obyś zdechł`, `nie zasługujesz na życie`, `unalive yourself`,
  `drink bleach`, `world would be better without you`, `join the 41`)
- extremism (`sieg heil`, `holohoax`, Holocaust denial, `day of the rope`, `rahowa`, `remove kebab`,
  praise of mass shooters, `the goyim know`, the 14 words)

Entries that would hit everyday words are written narrowly on purpose: `Nigeria`, `niggardly`, `zajebiście`,
`gejzer`, `brat cioteczny`, `transport`, `ruskie pierogi`, `skocz zobaczyć`, `bateria zaraz zdechnie`,
`na Ukrainie`, `gotuj w ukropie` and `fag break` are not hits. Number codes (`1488`, `14 88`) match only as
standalone numbers, not in `IMG_1488.jpg`, `14,88 zł` or `114888`. `scripts/test-fullcyberjacket.mts` holds the hit and non-hit lists; run it after changing the lexicon:

```sh
vencord/node_modules/.bin/tsx scripts/test-fullcyberjacket.mts
```

Each finding records:

- the policy and reason
- the exact text as written and its decoded reading (`n1gg@ → nigga`), with an **evasion** flag
- the aggravator that triggered it
- a confidence level
- author, place, time and a jump link

Known limits:

- Context is word-level, not semantic. A history lesson that says "Żydów mordowano w komorach gazowych" is a
  group + aggravator hit, so read every finding before you report it.
- Multi-word phrases spelled out letter by letter are not matched.
- Images and attachment contents are not scanned (file names and embed text are).
- Threads are only covered by the server-wide search, not by the every-author history walk.

## Settings

- **Categories**: each policy area can be switched off. Disability slurs are off by default because most are used
  as casual insults.
- **Sensitivity**: Balanced (default) or Paranoid (see Confidence).
- **Default confidence filter** for the review and the webhook. Scans always record every level.
- **Context window** (in words) for group and ambiguous terms.
- **Delay FROM / TO** (ms) between requests, and **Cooldown FROM / TO** (s, at least 30) after a rate limit.
- **Custom rules**, one per line, using the lexicon syntax: `stem(a|y|)` for suffixes, `stem*` for an open tail,
  `word word` for a phrase, optionally followed by `=> category tier`. Example: `someword(s|) => hate_race slur`.
- **Allowlist**: phrases that never count, e.g. `niger river`.
- **Webhook** (optional): the webhook URL of a private log channel you own. Findings are posted there as embeds,
  automatically while scanning or on demand. The text sits behind a spoiler, is masked, or is plain. Your own
  account posts nothing.

## Review and export

The review window shows the running scan with Pause / Resume / Stop, and filters by status (new / reported /
dismissed), confidence (high / medium+ / everything), category and free text (author, ID, place or message
text). It sorts by newest, oldest or severity, and has a **By author** view that counts findings per author.
**Copy N links** copies the links of everything the filter shows. Each row offers:

- **Jump**
- **Copy link**
- **Copy evidence**: link, policy, author and ID, place, time, message ID and text, ready to paste into a ticket
- **Mark reported**
- **Dismiss (false positive)**

Results persist locally (up to 20 000). When full, dismissed findings go first, then new low-, medium- and
high-confidence ones, oldest first; findings marked reported go last. **Export ZIP** saves `findings.json`, `findings.csv` (with confidence and
every match), `links.txt` and `coverage.txt`. This is useful for handing evidence to server staff or for a
single consolidated ticket at dis.gd/report.
