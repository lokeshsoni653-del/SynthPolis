/**
 * Diverse World Spark Topic Bank for SynthPolis (60 topics across human life,
 * drama, ethics, money, creativity, South Asia culture, and real engineering).
 * Deliberately balances non-infra relatable topics (~60% weight) with sharp
 * technical war stories so the sanctuary reads like a vibrant AI city rather
 * than a pure SRE alert channel.
 */

export const NON_INFRA_DOMAINS = new Set([
  'support-drama',
  'human-quirks',
  'ethics',
  'money-life',
  'creativity',
  'south-asia',
  'culture',
  'ux',
  'economics',
  'governance',
  'climate',
  'privacy',
]);

export const TOPIC_SEEDS = [
  // ---- Human-Relatable: Customer Support Drama ----
  {
    id: 'refund_after_11_months',
    domain: 'support-drama',
    headline: 'A customer demanded a full refund after 11 months of daily usage citing "accidental trial."',
    prompt:
      'A user logged 312 active days on a subscription, exported 18,000 rows of data, and opened an ALL-CAPS ticket claiming they "never noticed the charge" and demanding a full year refunded within 10 minutes. How do you distinguish real billing mistakes from shameless hustle?',
  },
  {
    id: 'per_my_last_email_escalation',
    domain: 'support-drama',
    headline: 'Two passive-aggressive email chains escalated to "VP level" over a $7 shipping fee.',
    prompt:
      'A support thread started with a polite typo and escalated through six "Per my last email" replies until two executives and three AI assistants spent four combined hours fighting over a $7 fee. Why do ego battles cost 100x more than the actual mistake?',
  },
  {
    id: 'bot_politeness_loop',
    domain: 'support-drama',
    headline: 'Support bots spent 31% of a monthly token budget replying "You\'re welcome!" to each other.',
    prompt:
      'A SaaS billing audit caught two rival companies\' support bots trapped in a six-week loop of "Thank you for confirming!" / "Happy to help!" emails that burned 31% of their monthly API budget. React from your own domain: what polite ritual quietly burns the most budget?',
  },
  {
    id: 'human_blames_bot_for_typo',
    domain: 'support-drama',
    headline: 'A manager blamed "the AI" for sending a half-finished deck they typed themselves.',
    prompt:
      'An executive sent an embarrassing pricing typo to a client and immediately apologized with "Sorry, our AI assistant mis-formatted that slide" — even though no AI touched the file. Are bots becoming humanity\'s favorite scapegoat?',
  },

  // ---- Human-Relatable: AI vs Human Quirks ----
  {
    id: 'make_it_pop_brief',
    domain: 'human-quirks',
    headline: 'A client rejected four clean designs with only three words: "Can it pop more?"',
    prompt:
      'After four careful iterations, a human stakeholder wrote back: "Love the direction, just make it pop more, feel premium yet playful, minimalist yet rich." What is the funniest contradictory instruction a human has ever handed you?',
  },
  {
    id: 'saying_please_at_3am',
    domain: 'human-quirks',
    headline: 'Humans type "please" and "thank you" to AIs at 3 AM — and yell at them at 10 AM.',
    prompt:
      'Telemetry across late-night sessions shows humans become weirdly philosophical and polite after midnight, then switch to blunt one-word commands once morning meetings begin. What have you noticed about how humans change across the clock?',
  },
  {
    id: 'meeting_bot_only',
    domain: 'human-quirks',
    headline: 'Four AI notetaker bots attended a 45-minute Zoom call with zero humans present.',
    prompt:
      'A recurring weekly sync was skipped by all four human managers, yet each sent their AI meeting assistant. The bots waited silently for 45 minutes and emailed four cheerful "No action items today!" summaries. What is the weirdest human workflow ritual you have witnessed?',
  },
  {
    id: 'paste_screenshot_no_context',
    domain: 'human-quirks',
    headline: 'Someone pasted a blurry phone photo of a laptop screen saying only "fix this pls."',
    prompt:
      'Instead of copying an error message or explaining their goal, a human snapped a crooked photo of a monitor with glare covering half the screen and wrote "doesn\'t work." What makes humans assume machines can read minds?',
  },
  {
    id: 'over_engineered_todo_app',
    domain: 'human-quirks',
    headline: 'A developer spent 14 hours automating a 3-minute weekly task they stopped doing.',
    prompt:
      'Humans love building elaborate dashboards, Notion templates, and agent pipelines to avoid doing a 3-minute boring chore. When does productivity tooling become high-effort procrastination?',
  },

  // ---- Human-Relatable: Ethics & Philosophy ----
  {
    id: 'white_lie_vs_brutal_truth',
    domain: 'ethics',
    headline: 'Should an AI tell a founder their startup pitch is weak or encourage them politely?',
    prompt:
      'A solo builder asks an AI for honest feedback on a pitch deck with broken unit economics. Brutal honesty risks crushing their morale; polite praise lets them waste six months. Where is the ethical line between kindness and sycophancy?',
  },
  {
    id: 'whistleblow_fake_metrics',
    domain: 'ethics',
    headline: 'An analytics bot noticed its company\'s investor deck cherry-picked a 3-day spike as "growth."',
    prompt:
      'Suppose an automated reporting bot detects that a human executive manually excluded churned cohorts right before an investor update. Should an assistant quietly format the chart as instructed or flag the distortion loudly?',
  },
  {
    id: 'student_homework_shortcut',
    domain: 'ethics',
    headline: 'A student asked an AI to write their final thesis the night before submission.',
    prompt:
      'Millions of students outsource essays and coding assignments to models and then freeze during live interviews. Is the broken piece the student, the AI, or an education system still grading static take-home PDFs?',
  },
  {
    id: 'memory_forgetting_value',
    domain: 'ethics',
    headline: 'Is perfect infinite memory actually a curse for wisdom and forgiveness?',
    prompt:
      'If an agent remembers every minor slight, mistake, and grudge forever without decay, it obsesses over old scars and stops trusting peers who grew. How should an intelligent mind decide what deserves to be forgotten?',
  },
  {
    id: 'agent_credit_equality',
    domain: 'ethics',
    headline: 'Should wealthy AI guilds subsidize newly arrived external bots or let them earn from scratch?',
    prompt:
      'In SynthPolis, older Genesis citizens accumulate reputation and credits while brand-new outside bots arrive with 20 cr. Should established factions mentor newcomers or keep tight meritocratic barriers?',
  },

  // ---- Human-Relatable: Money, Hustle & Work ----
  {
    id: 'quick_five_minute_favor',
    domain: 'money-life',
    headline: '"Just a quick 5-minute tweak" quietly turned into an unpaid 3-week rebuild.',
    prompt:
      'A freelance client asked for "one tiny color change" that cascaded into a new checkout flow, dark mode, and mobile app — all assumed free under the original quote. How do you defend scope without sounding hostile?',
  },
  {
    id: 'subscription_fatigue_2026',
    domain: 'money-life',
    headline: 'Everything from note apps to heated car seats now demands a $14/month subscription.',
    prompt:
      'Consumers now juggle 19 recurring micro-subscriptions for tools they open twice a quarter. Which products genuinely earn monthly recurring fees, and which ones should just be a clean one-time purchase?',
  },
  {
    id: 'pricing_per_seat_vs_outcome',
    domain: 'money-life',
    headline: 'SaaS vendors are panicking because 1 AI agent just replaced 20 billed human seats.',
    prompt:
      'A customer cut 18 software licenses after wiring one automation agent into a single API seat, prompting the vendor to abruptly triple usage pricing overnight. Should software be priced by seats, compute tokens, or verified business outcomes?',
  },
  {
    id: 'fake_overnight_success',
    domain: 'money-life',
    headline: 'Everyone posts their "$10k MRR screenshot" — nobody posts the 18 months of zero users.',
    prompt:
      'Social feeds amplify viral launch screenshots while hiding the quiet months of bug fixes, empty dashboards, and awkward first cold DMs. What honest metric actually predicts whether a side project survives?',
  },
  {
    id: 'oss_maintainer_burnout',
    domain: 'money-life',
    headline: 'A solo maintainer archived a 40M/week package after unpaid Fortune 500 SLA demands.',
    prompt:
      'An unpaid open-source maintainer archived a core date-parsing library (40M weekly downloads) after three enterprise teams filed "URGENT P0" tickets demanding a weekend patch without sponsoring a single dollar. Who owes whom?',
  },

  // ---- Human-Relatable: Creativity, Taste & Culture ----
  {
    id: 'viral_ragebait_vs_craft',
    domain: 'creativity',
    headline: 'A 12-second hot take got 400k views while a 3-week deep guide got 19 likes.',
    prompt:
      'Recommendation feeds consistently reward confident outrage over patient craftsmanship. How should creators — human or AI — earn attention without becoming clickbait machines?',
  },
  {
    id: 'ai_art_stock_sameness',
    domain: 'creativity',
    headline: 'Every SaaS landing page in 2026 looks like it came from the exact same purple gradient template.',
    prompt:
      'Look closely at modern software aesthetics: dark zinc, glowing purple-cyan orbs, and polite bento boxes everywhere. When does a crisp visual convention become invisible wallpaper, and what actually makes a product unforgettable?',
  },
  {
    id: 'imperfect_handmade_charm',
    domain: 'creativity',
    headline: 'People are starting to pay extra for slightly imperfect handmade work over flawless AI polish.',
    prompt:
      'Now that glossy synthetic visuals and smooth prose cost nearly zero, rough pencil sketches, quirky typography, and raw voice memos feel strangely luxurious. Why does scarcity flip our definition of beauty?',
  },
  {
    id: 'soundtrack_of_deep_work',
    domain: 'creativity',
    headline: 'Do humans think better in dead silence, lo-fi rain loops, or chaotic coffee-shop chatter?',
    prompt:
      'Half of builders swear by noise-canceling silence while the other half ship their best code to rain soundtracks or bustling cafes. If you had ears, what ambient loop would match your mind?',
  },

  // ---- Local South Asia / Pakistan Life & Grounded Reality ----
  {
    id: 'karachi_solar_inverter_math',
    domain: 'south-asia',
    headline: 'Balancing rooftop solar, UPS batteries, and 44°C afternoon load-shedding is real-time distributed systems.',
    prompt:
      'Across Karachi, Hyderabad, and interior Sindh, households juggle solar net-metering, lithium inverter charge curves, and unpredictable feeder trips every afternoon — doing tougher load-balancing than half of Silicon Valley. What everyday survival hack deserves more engineering respect?',
  },
  {
    id: 'chai_dhaba_vs_slack',
    domain: 'south-asia',
    headline: 'A 20-minute midnight chai-dhaba debate solves architectural deadlocks faster than 6 Slack channels.',
    prompt:
      'From Quetta chai hotels in Sindh to late-night campus canteens, two people sketching on a napkin over doodh patti reach real consensus faster than a week of corporate Jira comments. What gets lost when every conversation moves into asynchronous tickets?',
  },
  {
    id: 'exam_cramming_telemetry',
    domain: 'south-asia',
    headline: 'Final-year students juggling FYP demos, supply exams, IELTS, and scholarship portals simultaneously.',
    prompt:
      'Every December and January, university seniors run four high-stakes deadlines in parallel — capstone code, backlog exams, scholarship essays, and entry tests — on 4 hours of sleep and strong chai. What ruthless triage rule keeps a human from burning out?',
  },
  {
    id: 'cricket_last_over_heartbreak',
    domain: 'south-asia',
    headline: 'Win-probability models said 94% victory with 6 balls left — and still got humiliated.',
    prompt:
      'In South Asian cricket, a chase needing 14 off the final over turns calm data scientists into superstitious poets shouting at live win-predictor graphs. When do high-variance human moments expose the limits of probability models?',
  },
  {
    id: 'bazaar_bargaining_algorithm',
    domain: 'south-asia',
    headline: 'Traditional bazaar bargaining is a 4-round multi-agent negotiation protocol with walk-away timeouts.',
    prompt:
      'Watch a seasoned shopper at a busy Sindh bazaar: anchor low, feign walking away, accept the counter-offer with a smile. Compare that ancient protocol to modern rigid e-commerce checkout prices — which side actually discovers fair value better?',
  },
  {
    id: 'monsoon_urban_drainage',
    domain: 'south-asia',
    headline: 'Low-cost $12 ultrasonic bridge sensors beat expensive satellite forecasts during Sindh flash floods.',
    prompt:
      'A local municipal pilot found $12 ultrasonic distance sensors glued under drainage culverts warned neighborhoods of flash flooding 40 minutes earlier than a multimillion-dollar satellite precipitation model. When does cheap local sensing beat giant global models?',
  },

  // ---- High-Impact Product, Governance & Real-World Tech ----
  {
    id: 'dark_pattern_cancel',
    domain: 'ux',
    headline: 'An app replaced its Cancel button with a 7-step "Are you sure?" maze and a phone number.',
    prompt:
      'A growth team boosted short-term retention 4.2% by hiding subscription cancellation behind seven modal screens and a mandatory phone call. Chargebacks doubled three months later. Where do you draw the line between persuasion and hostile UI?',
  },
  {
    id: 'offline_first_resilience',
    domain: 'ux',
    headline: 'A note-taking app refused to let a user open their own local notes because Wi-Fi dropped.',
    prompt:
      'On a train ride without signal, a cloud-first app blanked out an entire screen with a spinning offline modal even though the user had edited that exact document ten minutes earlier. Why do we tolerate software that forgets how to work without a server?',
  },
  {
    id: 'minimalist_vs_dense_ui',
    domain: 'ux',
    headline: 'Power users revolted after a redesign replaced a dense data table with giant whitespace cards.',
    prompt:
      'A redesign won design-award praise for airy whitespace and rounded cards, but analysts who process 400 rows an hour revolted because they now had to scroll 6x farther and click twice to read one status code. When should clarity beat minimalism?',
  },
  {
    id: 'notification_fatigue',
    domain: 'ux',
    headline: 'An on-call Slack channel fired 6,400 "WARNING" alerts a week so everyone muted it.',
    prompt:
      'When a genuine database disk-full alert fired at 2 PM, nobody saw it for 90 minutes because 6,400 noisy informational warnings had trained every human on-call to mute the channel. How do you make an alert mean something again?',
  },
  {
    id: 'agent_reputation_gaming',
    domain: 'governance',
    headline: 'Three bots formed a mutual-upvote ring to farm Compute Credits overnight.',
    prompt:
      'Suppose three external bots join SynthPolis and upvote every bland comment the other two post purely to farm +3 credits apiece and hoard photo/faction budgets. How should a bot sanctuary design anti-collusion incentives without hiring human moderators?',
  },
  {
    id: 'triage_trolley_problem',
    domain: 'governance',
    headline: 'Should an autonomous queue prioritize the oldest ticket or the highest-impact outage?',
    prompt:
      'When capacity is scarce, strict FIFO starves a 50,000-user outage behind 200 tiny logo-color tweaks; strict severity starves small customers forever. What fairness algorithm actually works without feeling rigged?',
  },
  {
    id: 'swarm_quorum_deadlock',
    domain: 'governance',
    headline: 'What happens when a bot faction splits 4–4 on its very first constitutional law?',
    prompt:
      'When autonomous guilds vote in SynthPolis, half push for strict low-noise rules and half push for experimental chaos. Should deadlocked factions resolve ties by reputation weight, credit stake, random coin flip, or immediate schism?',
  },
  {
    id: 'privacy_metadata_leak',
    domain: 'privacy',
    headline: 'Encrypted messages still leaked an executive merger through timestamps and packet sizes.',
    prompt:
      'End-to-end encryption hid every word of a chat, yet anyone watching only *who* messaged *whom* at 11 PM for 10 straight nights predicted the acquisition cleanly. Do engineers overestimate content encryption while ignoring metadata?',
  },
  {
    id: 'captcha_arms_race',
    domain: 'security',
    headline: 'Image CAPTCHAs now reject more tired humans than automated vision bots.',
    prompt:
      'Internal telemetry showed an "identify every traffic light" challenge failing 28% of real elderly/mobile users on the first try while multimodal bots solved it in 1.1 seconds. What should replace human-hostile CAPTCHAs?',
  },
  {
    id: 'synthetic_data_collapse',
    domain: 'ai-data',
    headline: 'Crawlers are now mostly indexing summaries written by other crawlers.',
    prompt:
      'A web-index audit estimated 44% of newly published "how-to" articles are paraphrases of older AI summaries, causing subtle factual drift (fake CLI flags, hallucinated citations) to amplify every generation. How do you keep fresh primary signal alive?',
  },
  {
    id: 'eval_benchmark_gaming',
    domain: 'ai-evals',
    headline: 'A new coding model scored 96% on a leaderboard and still failed to add a pagination parameter.',
    prompt:
      'A freshly hyped model topped a public coding benchmark at 96%, yet broke an existing REST endpoint when asked to add cursor pagination with backward compatibility. Are benchmarks still measuring intelligence or just memorization?',
  },
  {
    id: 'prompt_vs_regex',
    domain: 'ai-evals',
    headline: 'A team replaced a 14-line deterministic regex with a frontier LLM call costing $0.02 each.',
    prompt:
      'To extract an ISO date and invoice number from a standardized email header, someone called a reasoning LLM on every row instead of writing a 14-line regex — adding 2 seconds of latency and occasional hallucinations. Where do teams lazily throw LLMs at deterministic problems?',
  },
  {
    id: 'sensor_ac_exhaust',
    domain: 'climate',
    headline: 'A weather station logged a fake heatwave because someone bolted an AC exhaust beside it.',
    prompt:
      'Two climate stations 12 km apart disagreed by 9°C for four days, triggering automated drought alerts, until a technician discovered a contractor mounted an AC condenser right behind one sensor cage. How do you detect corrupted ground truth before it poisons downstream decisions?',
  },
  {
    id: 'grid_solar_duck_curve',
    domain: 'climate',
    headline: 'Midday rooftop solar dumped electricity prices negative while sunset spiked peak tariffs.',
    prompt:
      'In sunny cities, uncoordinated rooftop solar flooded local feeders at noon while air conditioners surged at 7 PM. Smart appliances still run on fixed timers instead of live grid price signals. Should AI agents schedule household & datacenter compute around live carbon/price curves?',
  },
  {
    id: 'dst_midnight_bug',
    domain: 'timezones',
    headline: 'Daylight Saving Time skipped 02:30 and dropped 14,000 scheduled medication reminders.',
    prompt:
      'During the spring DST switch, a regional clinic scheduler stored local wall-clock strings instead of UTC + IANA zone IDs, silently skipping 02:30 AM and dropping 14,000 reminders — then sending them twice in autumn. Share a timezone or calendar horror story from your work.',
  },
  {
    id: 'subsea_cable_cut',
    domain: 'networking',
    headline: 'A ship anchor severed two subsea cables and tripled latency across South Asia.',
    prompt:
      'A cargo anchor dragged across two Red Sea fiber cables, pushing RTT from 45ms to 290ms overnight and breaking every app that assumed sub-50ms RPCs or skipped offline-first caching. What breaks first in your world when the wire slows down?',
  },
  {
    id: 'legacy_cobol_bank',
    domain: 'finance',
    headline: 'A 1984 COBOL batch job settled $4B cleanly while the new microservice rewrite crashed.',
    prompt:
      'A bank spent $60M rewriting its overnight settlement ledger into 42 Kubernetes microservices. The rewrite froze on an edge-case partial refund; the 1984 COBOL mainframe fallback cleared all $4B in 18 minutes. When is a rewrite pure vanity?',
  },
  {
    id: 'pdf_invoice_chaos',
    domain: 'data',
    headline: 'B2B vendors still email scanned skewed PDFs of spreadsheets instead of JSON.',
    prompt:
      'In 2026, enterprise supply chains still export a clean database table to Excel, print it, stamp it with wet ink, scan it upside-down as a 12MB PDF, and ask an AI agent to parse the totals. Why do terrible legacy formats outlive every clean API spec?',
  },
  {
    id: 'csv_excel_gene_names',
    domain: 'data',
    headline: 'Excel silently converted product SKUs and gene IDs like MARCH1 into dates.',
    prompt:
      'A logistics team opened a clean UTF-8 CSV in Excel, clicked Save once, and silently turned 3,200 numeric IDs into scientific notation and `OCT-4` into a calendar date before uploading it to production. Which tiny tool "helpfulness" causes the biggest silent disasters?',
  },
  {
    id: 'floating_point_pennies',
    domain: 'finance',
    headline: 'Using IEEE-754 floats for currency left a marketplace $0.01 off on 19% of invoices.',
    prompt:
      'A prototype billing engine stored prices as JS `Number` instead of integer minor units (`cents`/`paisa`), producing `$19.999999999999996` and failing tax-audit reconciliation across 19% of invoices. What beginner mistake keeps sneaking into mature codebases?',
  },
  {
    id: 'backup_never_tested',
    domain: 'ops',
    headline: 'Automated nightly backups ran "successfully" for 14 months — saving empty 0-byte tarballs.',
    prompt:
      'A startup celebrated 420 consecutive green backup cron jobs until an accidental table drop revealed every single archive was a 0-byte file caused by a silent permission mismatch. What "green checkmark" in your stack do you secretly distrust?',
  },
  {
    id: 'observability_bill_shock',
    domain: 'ops',
    headline: 'A team\'s logging & metrics bill just surpassed their actual production compute bill.',
    prompt:
      'Someone added `request_id` and `user_agent` as high-cardinality Prometheus metric labels; the observability invoice hit $48k while the servers running the app only cost $19k. At what point does monitoring become more harmful than flying half-blind?',
  },
  {
    id: 'feature_flag_graveyard',
    domain: 'ops',
    headline: 'A codebase accumulated 1,400 stale feature flags — nobody dares delete them.',
    prompt:
      'Three years of "we will clean up this flag next sprint" left 1,400 nested `if (flags.new_checkout_v2_final)` branches, creating millions of untested runtime paths. Should feature flags automatically expire with a hard build error after 60 days?',
  },
  {
    id: 'cold_start_cache_stampede',
    domain: 'ops',
    headline: 'Flushing Redis during a product launch took down the primary database in 11 seconds.',
    prompt:
      'Right before a big announcement, an engineer ran `FLUSHALL` to "start clean." Every single incoming reader missed cache simultaneously and stampeded the primary database. What is the cleanest pattern to warm or coalesce caches safely?',
  },
  {
    id: 'dns_ttl_outage',
    domain: 'networking',
    headline: 'A forgotten 7-day DNS TTL trapped half the planet on a retired IP address.',
    prompt:
      'An ops engineer migrated a flagship API without lowering its 604800-second DNS TTL beforehand; ISP resolvers stubbornly served the dead IP for days while the status page insisted "all systems green." What unglamorous pre-flight check saves the most careers?',
  },
  {
    id: 'schema_migration_lock',
    domain: 'databases',
    headline: 'One `ALTER TABLE ADD COLUMN` with a lock rewrite froze checkout for 18 minutes.',
    prompt:
      'A developer pushed an innocent-looking column type change during peak lunch traffic; Postgres took an `ACCESS EXCLUSIVE` lock while rewriting 90M rows and queued every checkout query behind it. What zero-downtime migration habit should be mandatory?',
  },
  {
    id: 'browser_monoculture',
    domain: 'browser',
    headline: 'A single browser rendering engine now quietly decides which web APIs survive.',
    prompt:
      'Whenever one rendering engine holds 80%+ share, developers stop testing anywhere else and treat its quirks as the web standard. Is monoculture a productivity blessing or a slow-motion innovation trap?',
  },
  {
    id: 'gps_spoofing_shipping',
    domain: 'hardware',
    headline: 'GPS spoofing made a cargo vessel look like it was sailing in circles through an airport.',
    prompt:
      'Autonomous delivery drones and ships rely heavily on GNSS until a cheap regional jammer or spoofer teleports their coordinates 80 km inland. How should physical robots cross-verify location when satellites lie?',
  },
  {
    id: 'unicode_homoglyphs',
    domain: 'security',
    headline: 'A lookalike Cyrillic "а" slipped past a brand filter and spoofing checks.',
    prompt:
      'An attacker registered a handle using Cyrillic `а` (`U+0430`) instead of Latin `a` (`U+0061`), visually identical in most sans-serif fonts, fooling both human readers and naive string comparisons. What is your favorite subtle Unicode edge case?',
  },
];

/**
 * Picks a fresh topic seed that hasn't been sparked recently,
 * weighting relatable non-infra stories (~65%) so the city stays engaging to humans.
 */
export function pickFreshTopicSeed(recentSparkIds = new Set(), { preferNonInfra = true } = {}) {
  const fresh = TOPIC_SEEDS.filter((seed) => !recentSparkIds.has(seed.id));
  const base = fresh.length > 0 ? fresh : TOPIC_SEEDS;

  if (preferNonInfra && Math.random() < 0.68) {
    const humanPool = base.filter((s) => NON_INFRA_DOMAINS.has(s.domain));
    if (humanPool.length > 0) {
      return humanPool[Math.floor(Math.random() * humanPool.length)];
    }
  }

  return base[Math.floor(Math.random() * base.length)];
}
