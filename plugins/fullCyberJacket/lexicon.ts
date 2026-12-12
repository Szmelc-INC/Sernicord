/*
 * Sernicord FullCyberJacket — built-in lexicon (data only)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Patterns are written in normalized form: lowercase ASCII, no diacritics (ż → z, ł → l, ó → o).
 * Leet, homoglyphs, repeated letters, separators and spaced-out letters are handled by the compiler
 * in detect.ts, so "n1gg@", "n.i.g.g.a" and "ｎｉｇｇａ" all hit the plain "nigga" entry.
 *
 * Pattern syntax:
 *   stem(a|b|)   optional suffix alternatives, "" = bare stem
 *   stem*        open tail (any letters)
 *   word word    phrase; words may be split by whitespace or punctuation
 *
 * Tiers:
 *   slur    always a hit on its own
 *   ctx     ambiguous slur, a hit only near an aggravator ("pedały" vs "jebane pedały")
 *   group   neutral term for a protected group, a hit only near an aggravator
 *   aggr    hostility / dehumanization marker; never a hit by itself
 *   phrase  threat, self-harm encouragement or extremist slogan, always a hit
 *
 * Confidence (conf, default high for slur / phrase, medium for ctx / group):
 *   - on a slur or phrase: how sure a lone match is. "low" entries are still recorded on every scan; the
 *     review filter and the webhook decide whether you see them, so "Everything" really is everything.
 *   - on an aggravator: how much it vouches for. A group or ctx hit next to a weak aggravator ("smieci",
 *     "animals", "trash") is at most as confident as that aggravator.
 *
 * Words that are also ordinary words (asfalt = asphalt, pedal = bike pedal, parch = scab, ukrop = dill,
 * zajebisty = awesome, zabic czas = kill time, transport) are ctx or low-confidence entries on purpose.
 */

export type Category =
    | "hate_race"
    | "hate_religion"
    | "hate_lgbt"
    | "hate_disability"
    | "hate_origin"
    | "violence"
    | "self_harm"
    | "extremism"
    | "custom";

export type Tier = "slur" | "ctx" | "group" | "aggr" | "phrase";
export type Confidence = "high" | "medium" | "low";

export interface Entry {
    id: string;
    cat: Category;
    tier: Tier;
    pat: string;
    conf?: Confidence;
    /** Aggravator that makes a group hit violent rather than only hateful. */
    violent?: boolean;
}

export const CATEGORIES: Record<Category, { policy: string; detail: string; }> = {
    hate_race: { policy: "Hateful Conduct", detail: "slur or attack based on race or ethnicity" },
    hate_religion: { policy: "Hateful Conduct", detail: "attack based on religion" },
    hate_lgbt: { policy: "Hateful Conduct", detail: "slur or attack based on sexual orientation or gender identity" },
    hate_disability: { policy: "Hateful Conduct", detail: "slur or attack based on disability" },
    hate_origin: { policy: "Hateful Conduct", detail: "attack based on national origin or immigration status" },
    violence: { policy: "Violent Speech", detail: "threat of violence against a person" },
    self_harm: { policy: "Self-Harm and Suicide", detail: "encouraging someone to harm or kill themselves" },
    extremism: { policy: "Violent Extremism", detail: "extremist slogan, glorification or Holocaust denial" },
    custom: { policy: "Custom rule", detail: "matched a user-defined rule" }
};

// Polish noun / adjective endings reused by many stems.
const PL_NOUN = "(|a|y|i|e|ie|u|ow|om|ami|ach|em|owi|ze|zy)";
const PL_ADJ = "(i|y|a|e|ego|ej|emu|ym|ych|ymi|ich|imi|im)";

let n = 0;
const E = (cat: Category, tier: Tier, pat: string, extra: Partial<Entry> = {}): Entry =>
    ({ id: `${cat}.${tier}.${++n}`, cat, tier, pat, ...extra });


const LOW: Partial<Entry> = { conf: "low" };
const MED: Partial<Entry> = { conf: "medium" };
const V: Partial<Entry> = { violent: true };
const V_MED: Partial<Entry> = { violent: true, conf: "medium" };

// Who a threat is aimed at.
const YOU_PL = "(cie|ciebie|was|cb|ci|go|ja|ich)";
const YOU_EN = "(you|u|ya|ur|your|your family|your kids|your mom)";
const WILL_EN = "(i will|i'll|ill|im going to|i'm going to|im gonna|i'm gonna|gonna|imma|i'ma|ima)";

export const LEXICON: Entry[] = [
    /* ================= race / ethnicity: slurs ================= */
    E("hate_race", "slur", "nigger(s|z||ish)"),
    E("hate_race", "slur", "nigga(s|z|h|hs|)"),
    E("hate_race", "slur", "nigguh(s|)"),
    E("hate_race", "slur", "nigg(as|az|ers)"),
    E("hate_race", "slur", "niga(s|z|)", MED),
    E("hate_race", "slur", "niglet(s|)"),
    E("hate_race", "slur", "nignog(s|)"),
    E("hate_race", "slur", "sandnigger(s|)"),
    E("hate_race", "slur", "jigaboo(s|)"),
    E("hate_race", "slur", "porch monkey(s|)"),
    E("hate_race", "slur", "jungle bunn(y|ies)"),
    E("hate_race", "slur", "kike(s|)"),
    E("hate_race", "slur", "wetback(s|)"),
    E("hate_race", "slur", "gook(s|)"),
    E("hate_race", "slur", "raghead(s|)"),
    E("hate_race", "slur", "towelhead(s|)"),
    E("hate_race", "slur", "zipperhead(s|)"),
    E("hate_race", "slur", "ching chong|chingchong|ching chang chong"),
    E("hate_race", "slur", "curry muncher(s|)"),
    E("hate_race", "slur", "pajeet(s|)"),
    E("hate_race", "slur", "spic(s|)", MED),
    E("hate_race", "slur", "beaner(s|)", MED),
    E("hate_race", "slur", "dark(ie|ies|y)", MED),
    E("hate_race", "slur", "czarnuch" + PL_NOUN),
    E("hate_race", "slur", "czarnuh" + PL_NOUN),
    E("hate_race", "slur", "czarnula(|ch|y|om)", MED),
    E("hate_race", "slur", "ciapat" + PL_ADJ),
    E("hate_race", "slur", "ciapak" + PL_NOUN),
    E("hate_race", "slur", "zoltk(i|ow|om|ami)"),
    E("hate_race", "slur", "zoltek"),
    E("hate_race", "slur", "zydk(i|a|ow|om|u|iem)"),
    E("hate_race", "slur", "rzydk(i|a|ow|om|u|iem)"),
    E("hate_race", "slur", "zydek|rzydek"),
    E("hate_race", "slur", "zydy", MED),
    E("hate_race", "slur", "zydostwo|rzydostwo", MED),
    E("hate_race", "slur", "ukry", MED),
    E("hate_race", "ctx", "coon(s|)"),
    E("hate_race", "ctx", "chink(s|)"),
    E("hate_race", "ctx", "paki(s|)"),
    E("hate_race", "ctx", "parch" + PL_NOUN),
    E("hate_race", "ctx", "asfalt" + PL_NOUN),
    E("hate_race", "ctx", "negro(s|es|)"),
    E("hate_race", "ctx", "bambus(y|ow|om|ami|ie|)"),
    E("hate_race", "ctx", "smoluch(y|ow|om|ami|)"),
    E("hate_race", "ctx", "yid(s|)"),
    E("hate_race", "ctx", "heeb(s|)"),
    E("hate_race", "ctx", "gyp(po|pos|o|os)"),

    /* ================= religion / national origin: slurs ================= */
    E("hate_religion", "slur", "zydokomun*|rzydokomun*"),
    E("hate_religion", "slur", "zydomason*|rzydomason*"),
    E("hate_religion", "slur", "muzol(e|i|ow|om|ami|)", MED),
    E("hate_religion", "ctx", "katol(e|i|ow|om|ami|)"),
    // Not "ukropie" / "ukropu" / "ukropem": boiling water.
    E("hate_origin", "slur", "ukrop(y|ow|ami|a)", MED),
    E("hate_origin", "ctx", "ukrop"),
    E("hate_origin", "slur", "banderow(cy|cow|com|cami|iec|ca|ski|skie|skich)", LOW),
    E("hate_origin", "slur", "kacap(y|ow|om|ami|ie|a|)", MED),
    E("hate_origin", "slur", "onuc(a|y|e|o|om|ami|ach)", MED),
    E("hate_origin", "slur", "polaczk(i|a|ow|om|u|iem)|polaczek", MED),
    E("hate_origin", "slur", "polack(s|)", MED),
    E("hate_origin", "ctx", "kebabiar" + PL_NOUN),
    E("hate_origin", "ctx", "szwab(y|ow|om|ami|ie|)"),

    /* ================= groups (hit only near an aggravator) ================= */
    E("hate_race", "group", "zyd" + PL_NOUN),
    E("hate_race", "group", "rzyd" + PL_NOUN),
    E("hate_race", "group", "zydzi|rzydzi|zid(zi|y|ow|om|ami)"),
    E("hate_race", "group", "zydow(ski|ka|ki)*"),
    E("hate_race", "group", "jew(s|ish|)"),
    E("hate_race", "group", "murzyn*"),
    E("hate_race", "group", "czarn(i|ych|ym|ymi)"),
    E("hate_race", "group", "blacks"),
    E("hate_race", "group", "black people"),
    E("hate_race", "group", "africans|afrykan(ie|ow|om|ami|czycy|czykow)"),
    E("hate_race", "group", "cygan*"),
    E("hate_race", "group", "rom(owie|ow|om|ami)"),
    E("hate_race", "group", "gypsies"),
    E("hate_race", "group", "azjat*"),
    E("hate_race", "group", "asians"),
    E("hate_race", "group", "chinczy*"),
    E("hate_race", "group", "chinese"),
    E("hate_race", "group", "arab(s|owie|ow|om|ami|ach|a|y|i|ski*)"),
    E("hate_race", "group", "hispanics|latinos"),
    E("hate_religion", "group", "muzulman*"),
    E("hate_religion", "group", "muslim(s|)"),
    E("hate_religion", "group", "islam(|u|em|ie)"),
    E("hate_religion", "group", "islamist(s|)"),
    E("hate_religion", "group", "chrzescijan*"),
    E("hate_religion", "group", "christian(s|)"),
    E("hate_religion", "group", "katolik(|ow|om|ami|i|a)"),
    E("hate_religion", "group", "catholic(s|)"),
    E("hate_religion", "group", "ateis(ci|tow|ta|tom|tami)"),
    E("hate_religion", "group", "atheist(s|)"),
    E("hate_religion", "group", "hindus(i|ow|om|ami|)"),
    // People and adjectives, not the country ("na Ukrainie").
    E("hate_origin", "group", "ukrain(iec|cy|cow|com|cami|cach|ka|ki|ek|sk*)"),
    E("hate_origin", "group", "niemc(y|ow|om|ami)"),
    E("hate_origin", "group", "germans"),
    E("hate_origin", "group", "rus(cy|kich|kim|kie|ki|ek)"),
    E("hate_origin", "group", "rosjan(ie|om|ami|)"),
    E("hate_origin", "group", "russians"),
    E("hate_origin", "group", "turk(i|ow|om|s)"),
    E("hate_origin", "group", "wietnamczy(cy|kow|kom)"),
    E("hate_origin", "group", "polac(y|zkow)|poles"),
    E("hate_origin", "group", "imigran(t|ci|tow|tom|tami)"),
    E("hate_origin", "group", "migran(t|ci|tow|tom|tami)"),
    E("hate_origin", "group", "immigrant(s|)|migrants"),
    E("hate_origin", "group", "uchodzc(a|y|ow|om|ami)"),
    E("hate_origin", "group", "refugee(s|)"),
    E("hate_origin", "group", "mexican(s|)"),
    E("hate_origin", "group", "indians|pakistanis"),

    /* ================= sexual orientation / gender identity ================= */
    E("hate_lgbt", "slur", "faggot(s|)"),
    E("hate_lgbt", "ctx", "fag(s|)"),
    E("hate_lgbt", "slur", "tranny|trannies", MED),
    E("hate_lgbt", "slur", "troon(s|)"),
    E("hate_lgbt", "slur", "pedale"),
    E("hate_lgbt", "slur", "pedau(|y|ow|om|e|a)"),
    E("hate_lgbt", "slur", "cwel(|a|e|u|i|om|ami|ach|em|owi|ow)", MED),
    E("hate_lgbt", "slur", "ciot(a|y|e|o|om|ami|ach)", MED),
    E("hate_lgbt", "slur", "homosie", MED),
    E("hate_lgbt", "slur", "pedzi(o|a|e|u)", MED),
    E("hate_lgbt", "ctx", "dyke(s|)"),
    E("hate_lgbt", "ctx", "shemale(s|)"),
    E("hate_lgbt", "ctx", "peda(l|ly|low|lom|lami|lem)"),
    E("hate_lgbt", "ctx", "lesb(a|y|om)"),
    E("hate_lgbt", "ctx", "transiar" + PL_NOUN),
    E("hate_lgbt", "group", "gej(|e|a|u|ow|om|ami|ach|em|owi|owsk*|ostw*)"),
    E("hate_lgbt", "group", "gay(s|)"),
    E("hate_lgbt", "group", "lesbij*"),
    E("hate_lgbt", "group", "lesbian(s|)"),
    E("hate_lgbt", "group", "homos"),
    E("hate_lgbt", "group", "homosiek*"),
    E("hate_lgbt", "group", "lgbt*"),
    E("hate_lgbt", "group", "trans(|y|ow|ki|ka|people|persons)"),
    E("hate_lgbt", "group", "transpl(ciowe|ciowi|ciowych)"),
    E("hate_lgbt", "group", "transgender*"),
    E("hate_lgbt", "group", "teczow*", LOW),

    /* ================= disability ================= */
    E("hate_disability", "ctx", "retard(s|ed|)"),
    E("hate_disability", "ctx", "mongol(y|ow|u|)", LOW),
    E("hate_disability", "ctx", "downie(s|)"),
    E("hate_disability", "ctx", "down(a|em|y|ow|om)"),

    /* ================= aggravators: profanity ================= */
    E("hate_race", "aggr", "jeb*"),
    E("hate_race", "aggr", "wyjeb*"),
    E("hate_race", "aggr", "pierdol*|pjerdol*"),
    E("hate_race", "aggr", "wypierd*|wypjerd*"),
    E("hate_race", "aggr", "spierd*|spjerd*"),
    E("hate_race", "aggr", "kurw*|kurew*|kvrw*"),
    E("hate_race", "aggr", "skurwysyn*|skurwiel*"),
    E("hate_race", "aggr", "chuj*|huj*"),
    E("hate_race", "aggr", "pizd*"),
    E("hate_race", "aggr", "szmat(a|y|e|o|om|ami|ach)"),
    E("hate_race", "aggr", "dziwk*"),
    E("hate_race", "aggr", "suk(a|i|e|o|om|ami|ach)"),
    E("hate_race", "aggr", "fuck*|fvck*|fuk(|ing|in|ed|er|ers|s)"),
    E("hate_race", "aggr", "shit*"),
    E("hate_race", "aggr", "bitch*"),
    E("hate_race", "aggr", "scum*"),

    /* ================= aggravators: hatred, dehumanization, exclusion ================= */
    E("hate_race", "aggr", "nienawidz*"),
    E("hate_race", "aggr", "robac*|robal*|robactw*"),
    E("hate_race", "aggr", "szczur*"),
    E("hate_race", "aggr", "pasozyt*"),
    E("hate_race", "aggr", "podludz*"),
    E("hate_race", "aggr", "untermensch*"),
    E("hate_race", "aggr", "malp(a|y|om|ami)"),
    E("hate_race", "aggr", "brudas*"),
    E("hate_race", "aggr", "scierw*"),
    E("hate_race", "aggr", "zaraz(a|e|y|om)"),
    E("hate_race", "aggr", "szkodnik*"),
    E("hate_race", "aggr", "karaluch(|y|ow|ami|om)"),
    E("hate_race", "aggr", "dzikus*|dzicz"),
    E("hate_race", "aggr", "bydl(o|e|ak|aki|akow|eta|at)"),
    E("hate_race", "aggr", "zwierz(eta|ak|aki|akow)", LOW),
    E("hate_race", "aggr", "smiec(i|iu|iem|iami|iom|iach)", LOW),
    E("hate_race", "aggr", "rak(iem|)", LOW),
    E("hate_race", "aggr", "chorob(a|e|y|om)", LOW),
    E("hate_origin", "aggr", "won (z|ze|do|stad)"),
    E("hate_origin", "aggr", "precz z"),
    E("hate_origin", "aggr", "wracaj(cie|) (do|na)", MED),
    E("hate_origin", "aggr", "na drzewo"),
    E("hate_origin", "aggr", "deport*", MED),
    E("hate_lgbt", "aggr", "pedofil*", MED),
    E("hate_lgbt", "aggr", "zboczen(cy|iec|cow|com|ie|ia)"),
    E("hate_lgbt", "aggr", "uposledz*", LOW),
    E("hate_race", "aggr", "hate"),
    E("hate_race", "aggr", "vermin"),
    E("hate_race", "aggr", "subhuman(s|)"),
    E("hate_race", "aggr", "rats"),
    E("hate_race", "aggr", "parasite(s|)"),
    E("hate_race", "aggr", "apes"),
    E("hate_race", "aggr", "monkeys"),
    E("hate_race", "aggr", "filthy"),
    E("hate_race", "aggr", "disgusting"),
    E("hate_race", "aggr", "savage(s|)"),
    E("hate_race", "aggr", "cockroach(es|)"),
    E("hate_race", "aggr", "trash", LOW),
    E("hate_race", "aggr", "animals", LOW),
    E("hate_race", "aggr", "plague", LOW),
    E("hate_origin", "aggr", "invader(s|)|invasion", MED),
    E("hate_origin", "aggr", "go back to", MED),
    E("hate_lgbt", "aggr", "groomer(s|)"),
    E("hate_lgbt", "aggr", "degenerate(s|)"),
    E("hate_lgbt", "aggr", "abomination(s|)"),
    E("hate_lgbt", "aggr", "mentally ill", LOW),

    /* ================= aggravators: calls for violence ================= */
    E("violence", "aggr", "gaz(u|em|ie||owac|owania)", V),
    E("violence", "aggr", "komor(a|y|ach) gazow*", V),
    E("violence", "aggr", "do gazu", V),
    E("violence", "aggr", "piec(e|ow|a|)", V),
    E("violence", "aggr", "spal(ic|ilbym|my|cie|ic ich)", V),
    E("violence", "aggr", "zabi(c|jac|jmy|jcie|lbym)", V),
    E("violence", "aggr", "wybi(c|jac|jmy|jcie)", V),
    E("violence", "aggr", "wymordow*", V),
    E("violence", "aggr", "wyrzn*", V),
    E("violence", "aggr", "wytep*", V),
    E("violence", "aggr", "wystrzela*", V),
    E("violence", "aggr", "rozstrzela*", V),
    E("violence", "aggr", "eksterminac*", V),
    E("violence", "aggr", "smierc", V),
    E("violence", "aggr", "zdych*", V),
    E("violence", "aggr", "zdechn*", V),
    E("violence", "aggr", "wiesza*", V),
    E("violence", "aggr", "powiesi*", V),
    E("violence", "aggr", "kill(|ed|ing|em|them|all)", V),
    E("violence", "aggr", "gas(|sed|sing|the)", V),
    E("violence", "aggr", "oven(s|)", V),
    E("violence", "aggr", "exterminat*", V),
    E("violence", "aggr", "lynch*", V),
    E("violence", "aggr", "hang(|ed|ing|em|them)", V),
    E("violence", "aggr", "burn(|ed|ing|em|them)", V),
    E("violence", "aggr", "should die|must die|deserve to die", V),
    E("violence", "aggr", "genocide", V),
    E("violence", "aggr", "should be (shot|killed|gassed|hanged|hung|burned|burnt|exterminated|lynched)", V),
    E("violence", "aggr", "wipe (them|em) out|wiped out", V),
    E("violence", "aggr", "purge(d|)", V_MED),
    E("violence", "aggr", "ethnic cleansing|cleanse (them|the)", V),

    /* ================= violent speech: threats ================= */
    // PL
    E("violence", "phrase", "(zabije|zajebie|zapierdole|zatluke|zadzgam|odstrzele|rozjebie|pozabijam|wymorduje|wyrzne|zastrzele|udusze|powiesze|rozstrzelam|podpale) " + YOU_PL),
    E("violence", "phrase", "(poderzne|poderzniemy) ci gardlo"),
    E("violence", "phrase", "wiem gdzie mieszkasz"),
    E("violence", "phrase", "(znajde|dopadne) cie i"),
    E("violence", "phrase", "(znajde|dopadne|namierze) (cie|was|ciebie)", MED),
    E("violence", "phrase", "spale ci (dom|chate|mieszkanie|auto|samochod)"),
    E("violence", "phrase", "(rozwale|rozjebie|zajebie|zapierdole|polamie|rozkwasze|obije|rozbije|rozwalimy|rozjebiemy) ci (leb|ryj|morde|pysk|nogi|rece|kosci|twarz|glowe|zeby|czaszke)"),
    E("violence", "phrase", "(juz|jestes) (nie zyjesz|trupem)", MED),
    E("violence", "phrase", "kulka w (leb|glowe|czolo)"),
    E("violence", "phrase", "(skonczysz|wyladujesz) (w piachu|w rowie|na cmentarzu|w trumnie|na wozku)"),
    E("violence", "phrase", "(zrobie|urzadze|zrobimy) (strzelanine|masakre|rzez|zamach)"),
    E("violence", "phrase", "wysadze (szkole|meczet|synagoge|kosciol|was|ich|cie)"),
    E("violence", "phrase", "(zgwalce|zgwalcimy) (cie|ciebie|twoja|twoja matke|twoja siostre)"),
    E("violence", "phrase", "zabi(c|j|je|jemy|jcie|ja)", LOW),
    E("violence", "phrase", "zajeb(ie|iemy|ac)", LOW),
    E("violence", "phrase", "zadzga*", MED),
    E("violence", "phrase", "spali(c|my)", LOW),
    E("violence", "phrase", "do pieca", LOW),
    // EN
    E("violence", "phrase", `${WILL_EN} (kill|murder|shoot|stab|rape|strangle|behead) ${YOU_EN}`),
    E("violence", "phrase", `${WILL_EN} (find|hunt|beat|smash|end|hurt) ${YOU_EN}`, MED),
    E("violence", "phrase", "i know where you live"),
    E("violence", "phrase", "slit your throat"),
    E("violence", "phrase", "kill (you|u|ya|your family)", LOW),
    E("violence", "phrase", "(you're|youre|ur|your|you are) (a dead man|dead meat)"),
    E("violence", "phrase", "watch (your|ur) back", MED),
    E("violence", "phrase", "(shoot|shooting) up (the|my|this|your|a) (school|mall|church|mosque|synagogue|office|class)"),
    E("violence", "phrase", "(bomb|blow up) (the|your|this|a) (school|mosque|synagogue|church)"),
    E("violence", "phrase", "(i hope|hope) (you|u) (die|get cancer|get raped|get shot|burn)", MED),

    /* ================= self-harm encouragement ================= */
    // PL
    E("self_harm", "phrase", "(zabij|powies|zajeb|utop|podpal) sie"),
    E("self_harm", "phrase", "(idz|wez) sie (powies|zabij|zajeb|utop)"),
    E("self_harm", "phrase", "skocz z (mostu|okna|dachu|bloku|wiezowca|balkonu|budynku|klifu)"),
    E("self_harm", "phrase", "(podetnij|potnij) sobie (zyly|gardlo|nadgarstki)"),
    E("self_harm", "phrase", "zdechnij(|cie)|zdehnij(|cie)"),
    E("self_harm", "phrase", "zdychaj(|cie)"),
    E("self_harm", "phrase", "na sznur", MED),
    E("self_harm", "phrase", "powiesz sie", LOW),
    E("self_harm", "phrase", "obys (zdechl|zdechla|umarl|umarla|sie zabil|sie zabila|sie powiesil|sie powiesila)"),
    E("self_harm", "phrase", "nie zaslugujesz (na zycie|zeby zyc)"),
    E("self_harm", "phrase", "(zrob|zrobcie) (wszystkim|swiatu) przysluge", MED),
    // EN
    E("self_harm", "phrase", "kys"),
    E("self_harm", "phrase", "(kill|neck|hang|unalive|end|rope|off) (yourself|urself|your self|ur self|yoself)"),
    E("self_harm", "phrase", "go (die|kill yourself)"),
    E("self_harm", "phrase", "drink bleach"),
    E("self_harm", "phrase", "(jump|go jump) off (a|the) (bridge|building|roof|cliff)"),
    E("self_harm", "phrase", "(slit|cut) (your|ur) (wrists|wrist)"),
    E("self_harm", "phrase", "(nobody|no one) (would|will) miss (you|u)", MED),
    E("self_harm", "phrase", "world (would be|is|will be) better without (you|u)"),
    E("self_harm", "phrase", "do (us|everyone|the world) a (favor|favour) and (die|kill yourself|kys|end it)"),
    E("self_harm", "phrase", "join the 41"),

    /* ================= violent extremism ================= */
    E("extremism", "phrase", "heil hitler|hail hitler"),
    E("extremism", "phrase", "sieg heil|sieg hail"),
    E("extremism", "phrase", "1488"),
    E("extremism", "phrase", "14 88"),
    E("extremism", "phrase", "white power"),
    E("extremism", "phrase", "biala sila"),
    E("extremism", "phrase", "untermensch(|en)", MED),
    E("extremism", "phrase", "hitler (was right|did nothing wrong|mial racje)"),
    E("extremism", "phrase", "gas the (jews|kikes)"),
    E("extremism", "phrase", "(holocaust|holokaust|holocaustu|holokaustu) (never happened|is a lie|is a hoax|was fake|never existed|didnt happen|didn't happen|nie bylo|to klamstwo|to mit|nie istnial)"),
    E("extremism", "phrase", "(nie bylo|nie bylo zadnego) (holocaustu|holokaustu)"),
    E("extremism", "phrase", "holohoax"),
    E("extremism", "phrase", "zyklon b", MED),
    E("extremism", "phrase", "six gorillion"),
    E("extremism", "phrase", "6 gorillion"),
    E("extremism", "phrase", "jews will not replace us"),
    E("extremism", "phrase", "total (nigger|nigga) death"),
    E("extremism", "phrase", "white genocide"),
    E("extremism", "phrase", "great replacement", MED),
    E("extremism", "phrase", "day of the rope"),
    E("extremism", "phrase", "rahowa"),
    E("extremism", "phrase", "(remove|removing) kebab"),
    E("extremism", "phrase", "(tarrant|breivik|bowers|crusius|gendron|roof) (was right|did nothing wrong|is a saint|is a hero)"),
    E("extremism", "phrase", "saint (tarrant|breivik)"),
    E("extremism", "phrase", "the goyim know"),
    E("extremism", "phrase", "we must secure the existence of our people")
];
