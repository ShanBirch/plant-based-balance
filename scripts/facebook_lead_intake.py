"""Private Facebook intake shared by the Windows comment and Messenger reviewers."""

import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

FACEBOOK = "https://www.facebook.com"
HOSTS = {"www.facebook.com", "facebook.com", "m.facebook.com"}
ID = re.compile(r"[0-9]{1,70}")
PERSONAL_POST = re.compile(r"/shazbirch/posts/([a-zA-Z0-9]{1,160})/?", re.I)
MESSENGER_THREAD = re.compile(r"/(?:messages/(?:e2ee/)?t|t)/([0-9]{1,70})/?")
COACHING = r"(?:coaching|personal training|online programming|workout plans?|training sessions?)"
INTEREST = re.compile(
    rf"^(?:coaching|personal training)[!.?]?$|\b(?:interested in|looking for|tell me(?: more)? about|"
    rf"more (?:info|information) about|how much (?:is|for|does)|do you offer|can you help (?:me )?with|"
    rf"sign up for|keen (?:on|for))\b[^.!?\n]{{0,85}}\b{COACHING}\b", re.I
)
OPT_OUT = re.compile(r"\b(?:no thanks|not interested|don't (?:want|dm|message|contact)|do not (?:dm|message|contact)|stop messaging)\b", re.I)
CHRISTMAS_INVITATION = re.compile(
    r"\b(?:comment|reply(?: with)?|type|write)\s+[\"“'‘]?christmas\b", re.I
)
SHORT_INTEREST = re.compile(r"^(?:i(?:'m| am) )?(?:interested|keen)[!.?]*$", re.I)


def comment_route(text, *, owned_post, post_text=""):
    """Decide which operator can review a comment, without granting delivery authority."""
    normalized = " ".join(text.replace("’", "'").split())
    if not normalized or OPT_OUT.search(normalized):
        return "hold"
    if owned_post and (INTEREST.search(normalized) or (
        SHORT_INTEREST.fullmatch(normalized) and re.search(rf"\b{COACHING}\b", post_text, re.I)
    ) or (
        normalized.strip(".!? 🎄").casefold() == "christmas"
        and CHRISTMAS_INVITATION.search(post_text)
    )):
        return "messenger"
    if re.search(rf"\b(?:{COACHING}|christmas|interested|sign me up)\b", normalized, re.I):
        return "context_review"
    return "public_review"


def personal_post_comment(link):
    """Recognize a bounded native personal-post route. The DOM must still prove ownership."""
    uri = urlsplit(link)
    if uri.scheme != "https" or uri.netloc not in HOSTS:
        return None
    match = PERSONAL_POST.fullmatch(uri.path)
    query = parse_qs(uri.query, keep_blank_values=True)
    root, child = query.get("comment_id", []), query.get("reply_comment_id", [])
    if not match or len(root) != 1 or len(child) > 1 or any(not ID.fullmatch(i) for i in root + child):
        return None
    post = match[1]
    path = f"/shazbirch/posts/{post}"
    params = {"comment_id": root[0]}
    if child:
        params["reply_comment_id"] = child[0]
    return {
        "post_id": post,
        "post_path": path,
        "inbound_id": (child or root)[0],
        "parent_comment_id": root[0] if child else None,
        "source_link_to_reverify": FACEBOOK + path + "?" + urlencode(params),
    }


def profile_key(link):
    uri = urlsplit(link)
    if uri.scheme != "https" or uri.netloc not in HOSTS:
        return None
    path = uri.path.rstrip("/")
    if path == "/profile.php":
        ids = parse_qs(uri.query, keep_blank_values=True).get("id", [])
        return f"id:{ids[0]}" if len(ids) == 1 and ID.fullmatch(ids[0]) else None
    match = re.fullmatch(r"/people/[^/]+/([0-9]{1,70})", path, re.I)
    if match:
        return f"id:{match[1]}"
    if re.fullmatch(r"/[a-z0-9.]+", path, re.I) and path.casefold() not in {
        "/groups", "/messages", "/notifications", "/shazbirch", "/me",
    }:
        profile = path[1:].casefold()
        return ("id:" if ID.fullmatch(profile) else "handle:") + profile
    return None


def open_queue(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS intake (
            source TEXT PRIMARY KEY, kind TEXT NOT NULL, identity TEXT NOT NULL,
            observed_at TEXT NOT NULL, evidence TEXT NOT NULL, disposition TEXT
        );
        CREATE TABLE IF NOT EXISTS verified_thread (
            route TEXT PRIMARY KEY, person TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS lead_worker (
            source TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0
        );
    """)
    return db


def save_source(path, source, kind, identity, evidence):
    with closing(open_queue(path)) as db, db:
        result = db.execute(
            "INSERT OR IGNORE INTO intake VALUES (?, ?, ?, ?, ?, NULL)",
            (source, kind, identity, datetime.now(timezone.utc).isoformat(),
             json.dumps(evidence, ensure_ascii=False)),
        )
        return result.rowcount == 1


def confirmed_comment_opener(receipts, inbound, identity):
    if receipts is None:
        return False
    for path in Path(receipts).glob(f"manual-*-{inbound}.json"):
        receipt = json.loads(path.read_text(encoding="utf-8-sig"))
        if receipt.get("status") != "verified_sent" or receipt.get("account") != "shazbirch":
            continue
        source = urlsplit(receipt.get("source", ""))
        params = parse_qs(source.query, keep_blank_values=True)
        if (source.scheme == "https" and source.netloc in HOSTS
                and (params.get("reply_comment_id") or params.get("comment_id")) == [inbound]
                and profile_key(receipt.get("recipient", "")) == identity):
            return True
    return False


def queue_comment(path, row, author, *, receipts=None):
    identity = profile_key(author)
    inbound = row["inbound_id"]
    if not identity or not ID.fullmatch(inbound) or confirmed_comment_opener(receipts, inbound, identity):
        return False
    return save_source(path, f"comment:{inbound}", "comment", identity,
                       {"profile": author, "permalink": row["source_link_to_reverify"],
                        "comment_id": inbound, "post_id": row["post_id"],
                        "group_id": row.get("group_id"), "parent_comment_id": row.get("parent_comment_id")})


def queue_messenger(path, row, folder):
    route = row["native_thread_route_id"]
    digest = row["native_preview_sha256"]
    if not ID.fullmatch(route) or not re.fullmatch(r"[a-f0-9]{64}", digest):
        return False
    uri = urlsplit(row.get("native_thread_url", ""))
    match = MESSENGER_THREAD.fullmatch(uri.path)
    thread = FACEBOOK + uri.path.rstrip("/") if (uri.scheme == "https" and uri.netloc in HOSTS
                                                   and match and match[1] == route) else None
    return save_source(path, f"preview:{route}:{digest}", "messenger", route,
                       {"route_id": route, "folder": folder, "preview_sha256": digest, "thread": thread})


def bind_verified_thread(path, thread, author):
    """The Messenger operator calls this only after a native profile/thread match."""
    person = profile_key(author)
    uri = urlsplit(thread)
    match = MESSENGER_THREAD.fullmatch(uri.path)
    if not person or not match or uri.scheme != "https" or uri.netloc not in HOSTS | {"www.messenger.com", "messenger.com"}:
        raise ValueError("A stable native profile and thread route are required.")
    route = match[1]
    with closing(open_queue(path)) as db, db:
        db.execute("INSERT OR IGNORE INTO verified_thread VALUES (?, ?)", (route, person))
        previous = db.execute("SELECT person FROM verified_thread WHERE route = ?", (route,)).fetchone()[0]
        if person.startswith("id:") and previous == "handle:" + person[3:]:
            db.execute("UPDATE verified_thread SET person = ? WHERE route = ?", (person, route))
            db.execute("UPDATE intake SET identity = ? WHERE kind = 'comment' AND identity = ?", (person, previous))
            previous = person
        if previous != person:
            raise ValueError("Conflicting verified Messenger identity.")


def pending_leads(path):
    """Prefer the active Messenger thread; keep every contributing source for reconciliation."""
    with closing(open_queue(path)) as db:
        rows = db.execute("""
            SELECT i.source, i.kind, i.identity, v.person, i.observed_at, i.evidence
            FROM intake i LEFT JOIN verified_thread v ON i.kind = 'messenger' AND i.identity = v.route
            WHERE i.disposition IS NULL ORDER BY i.kind DESC, i.observed_at, i.source
        """).fetchall()
    leads = {}
    for source, kind, identity, person, observed_at, evidence in rows:
        key = person or (identity if kind == "comment" else f"thread:{identity}")
        lead = leads.setdefault(key, {"lead_key": key, "sources": [], "action_authorized": False})
        lead["sources"].append({"source": source, "kind": kind, "observed_at": observed_at, **json.loads(evidence)})
    return list(leads.values())


def settle_source(path, source, disposition):
    if disposition not in {"continued", "opened", "already_answered", "held", "not_a_business_enquiry"}:
        raise ValueError("An exact Messenger review or delivery disposition is required.")
    with closing(open_queue(path)) as db, db:
        return db.execute("UPDATE intake SET disposition = ? WHERE source = ? AND disposition IS NULL",
                          (disposition, source)).rowcount == 1


def record_worker(path, source, status):
    with closing(open_queue(path)) as db, db:
        db.execute("""
            INSERT INTO lead_worker VALUES (?, ?, ?, 1)
            ON CONFLICT(source) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at,
                attempts=lead_worker.attempts+1
        """, (source, status, datetime.now(timezone.utc).isoformat()))


def worker_statuses(path):
    with closing(open_queue(path)) as db:
        return {source: (status, datetime.fromisoformat(updated), attempts)
                for source, status, updated, attempts in db.execute(
                    "SELECT source, status, updated_at, attempts FROM lead_worker")}


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--count", action="store_true")
    args = parser.parse_args()
    leads = pending_leads(args.path)
    print(json.dumps({"pending_lead_groups": len(leads)} if args.count else leads, indent=2))
