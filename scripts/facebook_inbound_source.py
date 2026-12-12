"""Bind a first inbound or a confirmed Facebook coaching continuation."""

from datetime import datetime
import re

from facebook_lead_intake import comment_route


def build_facebook_inbound(history, action, recipient_verified, reviewed_at):
    if not history or not recipient_verified or history[-1]["direction"] != "in":
        return None
    boundary = next((i for i in range(len(history) - 1, -1, -1)
                     if history[i]["direction"] == "out"), None)
    if boundary is None:
        if action.get("allow_first_coaching_inbound") is not True:
            return None
        outbound, inbound, earlier = None, history, []
        latest_text = " ".join(row["text"] for row in inbound)
        route = comment_route(latest_text, owned_post=True)
        if route == "hold" or (route != "messenger" and latest_text.strip().lower() != "christmas"
                               and action.get("verified_coaching_comment") is not True):
            return None
    else:
        outbound, inbound, earlier = history[boundary], history[boundary + 1:], history[:boundary]
        if outbound["id"] != action["outbound_id"] or outbound["text"] != action["final_text"]:
            return None
    source = inbound[-1]
    try:
        age = (datetime.fromisoformat(reviewed_at) - datetime.fromisoformat(source["time"])).total_seconds()
    except (KeyError, TypeError, ValueError):
        return None
    if not 0 <= age <= 24 * 60 * 60:
        return None
    newest = " ".join(row["text"] for row in inbound)
    booking = re.search(r"\b(?:book\w*|reschedule|call|consultation|appointment|availab\w*|calendar|slot)\b", newest, re.I)
    evidence_ref = "native-messenger:" + source["id"]
    return {"account": "shazbirch", "recipient": action["recipient"], "thread": action["thread"],
            "source_id": source["id"], "evidence_ref": evidence_ref, "reviewed_at": reviewed_at,
            "folder": action.get("folder", "Chats"), "identity_verified": True, "history_reviewed": True,
            "holds_checked": True, "business_enquiry": True, "latest_inbound_unanswered": True,
            "inbound": inbound, "preceding_outbound": outbound,
            "intent": "booking" if booking else "ordinary_business",
            "history_context": {"mode": "complete_native_history", "evidence_ref": evidence_ref, "earlier_turns": earlier}}
