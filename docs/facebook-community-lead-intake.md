# Facebook community lead intake

The existing Windows BalanceFara public-comment and Messenger reviewers share
the private SQLite queue under BalanceFara/runs. The intake code records exact
comment IDs or Messenger thread and preview fingerprints. A preview is a reason
to review the conversation. Check native identity, complete history, the current
unanswered turn and existing holds in the Messenger owner before acting. Bind
the Messenger route to the recipient only once the native identity match is
verified, then review both entry sources together. Prefer the active thread and
its current inbound turn. A display name or numeric thread ID alone cannot bind
a Facebook profile.

Clear coaching interest on Shannon's own Facebook post goes straight to
Messenger with no public reply. A keyword such as Christmas has that meaning
only when the exact post invites that keyword in comments. A straightforward
public question can stay public when the native source, context and applicable
group rules are verified. Ambiguous comments need context. Do not backfill old
enquiries or replay held, previously answered or uncertain sends.

The Messenger owner reflects what the lead said and asks about their goal and
current training naturally. Ask about work schedule and realistic training times
when those details are still useful and unknown. Find out when they want to
start and wait for their answer before offering a call. If the lead explicitly
asks to book, follow that request. Offer only freshly checked times within the
actual booking hours and timezone. Book only an explicitly agreed time. Read
back the exact calendar event before confirming in Messenger. Keep contact
details in the private conversation and authorized booking records.

Windows Task Scheduler's **Balance Facebook Lead Worker** checks the queue once
a minute. It exits before invoking Codex when nothing is due. For a first
contact it reopens the exact public comment and verifies freshness, authorship,
the own post, and the current routing decision. It opens Messenger from the
native profile control, confirms the same recipient and a visibly empty
conversation, and reserves a distinct comment source under the existing
community Messenger lease and ledger. A subsequent inbound or earlier contact
prevents that opener. The worker clicks Send once, reloads the exact
conversation and confirms only after the saved message and ledger receipt
match. A send with an uncertain result stays reserved for reconciliation.

Existing conversations and qualifying inbound turns invoke the installed
Codex CLI only when the exact queue source is due. The worker saves a private
review with source IDs in BalanceFara/runs/facebook-lead-worker. For a short
qualification reply, the existing Messenger delivery path must prove the
same complete history again before it can send. A short call offer also
requires a clear current answer to the preceding question about when to
start. Booking decisions go to the private operator review path. The
authenticated Google Calendar connector is available to that operator.
The unattended CLI has no Calendar connector, so its receipt confers no
booking authority.

The group discovery job runs every 30 minutes and uses the original discovery
claim and inventory. The local runner checks the exact membership button and
can join or request free membership. It answers only recognised questions
whose answer is already known, including Tugun when asked for the suburb.
A place name in a group title does not restrict membership or promotion.
Actual native residency, business location and approval conditions govern
each role independently. It reads back the Joined or Cancel request
button and writes the resulting membership to the original inventory. A
question requiring a more specific fact stays in review. An uncertain
request is checked once and kept on a no-retry record if unresolved.
Each discovery run also checks at most one due pending membership, oldest
check first. It only reads the native state. A verified Joined result
updates the same inventory the publisher reads and links back to the request.
Membership and commercial posting have separate eligibility checks.

The local publisher runs every five minutes around the clock. It checks the
joined rotation, each group's own posting window and current commercial rules,
verified group history, pacing and moderation under the existing group claim.
It reads the full joined-group inventory, favours the least recently checked
eligible groups, and saves each native review in the existing publisher
checkpoints. A group can qualify when the native About, rules and Featured
checks complete and reveal no commercial rule. An incomplete surface or a
followed Facebook Page without a group discussion composer cannot qualify.
The planner screens holds, unclear identity, unresolved actions and known
group posting windows before using the live-review slots. It prioritises
due groups with verified prior posts and reserves a first-post slot.
One due held group can receive a separate read-only recheck as time
allows. Its reason and next recheck stay in the existing shared checkpoint.
The native review can recognise a loaded About page with membership
metadata and no description, and a loaded discussion tab rail that does
not expose Featured. A real posting frequency still applies when visible.
The local runner can review up to three native candidates per pass while
keeping a bounded browser budget and a single-publish ceiling.
A fresh exact proposal held before activation by profile contention or
incomplete composer readback can be rechecked by the next scheduled run.
The publisher waits for the ordinary group composer to load, binds the
dialog containing the post editor and reads the exact approved image
bytes from the rendered attachment before submitting.
When Facebook shows the result as a Published list item, the publisher
follows the exact View in Group link and verifies the caption, author and
photo on the canonical post before recording delivery. A lone exact group
link can also lead to that proof when the Published item omits its caption.
The scheduled publisher checks one due unsettled local intent using
its matching on-disk attempt and the shared ledger. It reads Published
and Pending under the original ownership guard and records exact proof
against the original action. This path never opens a composer or posts.
The approved Christmas offer runs through 24 December. It uses approved
rabbit-free media and one CHRISTMAS Messenger invitation where the rules
permit. An unmatched native publication or a group condition the runner
cannot verify keeps that group in review while rotation continues.

The support job uses the existing 12-group rotation every ten minutes.
It can recover heading spacing changes when the exact numeric group and
its native About and Discussion links match the saved membership.
If Facebook omits its rules section, support requires a complete native
About and Featured check before treating the group's guidance as verified.
Gemma can prepare a brief, specific supportive comment for up to five
distinct eligible posts in the current group. The runner verifies the relevant
caption and comment history, current group rules, previous touches and exact
composer, then requires a native reload and shared receipt. The first
supported native paths cover text posts and a single verifiable image with a
fully verifiable thread. Gemma assesses the exact image locally. Video,
multi-image or incomplete threads remain pending review.
Visible comment links can locate the exact parent post. The worker reopens
the parent and binds its own timestamp, author, caption, complete comment
history and Shannon's composer, including when Facebook uses nested
dialogs. A comment permalink alone never qualifies a post.

The public reply job operates under its own shared claim. It can submit a
Gemma draft when the exact incoming comment is current, ordinary, unanswered
and clear under native group rules. Coaching interest continues privately.
The original Codex schedules remain paused so that these Windows jobs have
one owner per role.

All six Facebook Windows jobs run on indefinite schedules and use the signed-in
interactive session. They can run overnight while Windows is awake and the
session is available. Their tasks do not wake the host. The local publishing
entry points opt into overnight operation through the shared guard. To restore
that wiring after reinstalling the runtime, run
`python scripts/install_facebook_local_publisher_hours.py <BalanceFara path> <campaign ledger directory>`.

The Windows tasks share one Facebook browser profile. The publisher starts
on five-minute boundaries. Messenger starts 65 seconds after each publisher
slot, public replies 155 seconds after every other slot, and support 240
seconds after that same slot. Discovery's 30-minute schedule starts at
minutes 28 and 58, at 30 seconds past the minute. The lead worker checks
its queue once a minute and opens Facebook only for due work. Preserve the
existing logon triggers and intervals if re-registering a task. A long
native check can still occupy the profile, so the bounded waits and
shared owner claims remain authoritative.

Messenger's optional exact-thread check uses the remaining inbox scan
budget. A deferred thread check still preserves completed folder evidence.
Full message coverage requires its own verified readback. If discovery
cannot acquire the profile, its membership report records that outcome
and the profile owner's advisory identity.

The shared ownership helper can resolve PowerShell 7 from the current Codex
Windows package when its cached path is stale and Task Scheduler has no
`pwsh.exe` on PATH. The installed campaign guard reads lease timestamps
as strings on PowerShell versions with automatic JSON date conversion
so the original UTC offset reaches the expiry check.

For queue health, run the installed facebook_lead_intake.py against
BalanceFara/runs/facebook-lead-intake.sqlite3 with --count. A successful
Windows task result records a completed check. Live delivery requires the
native and canonical receipts.
