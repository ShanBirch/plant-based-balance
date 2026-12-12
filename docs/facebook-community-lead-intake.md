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

The existing public reply job can submit a current group reply from a Gemma
draft once it verifies the exact comment, joined group, current rules,
unanswered source and approved composer. The current publisher can submit
the configured Gold Coast local-business proposal when the verified rules,
prior posts, pacing, moderation and approved asset agree. A group with an
unmatched native publication is deferred. Both paths keep the existing shared
group claim and native reload receipts. Other group proposals remain in review.

For queue health, run the installed facebook_lead_intake.py against
BalanceFara/runs/facebook-lead-intake.sqlite3 with --count. A successful
Windows task result records a completed check. Live delivery requires the
native and canonical receipts.
