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

For operator review, run the installed facebook_lead_intake.py against
BalanceFara/runs/facebook-lead-intake.sqlite3. Use --count for a summary without
private identifiers. Queue rows do not authorize sending. Settle exact sources
only after native review or verified delivery. The installed private Messenger
guard currently requires a native inbound batch. A comment-only first contact
therefore needs a distinct verified-source reservation under the same owner and
ledger before it can use an unattended sender.
