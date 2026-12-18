const SITE = "https://balanceneurosciencefitness.com";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendWebsiteCoachingHandoff({ stripe, subscription, invoice, syncResult, env, fetcher = fetch }) {
    if (subscription?.metadata?.signup_source !== "website_online_coaching"
        || subscription.metadata.balance_plan !== "standard_voice_coaching_weekly"
        || subscription.status !== "active"
        || invoice?.status !== "paid"
        || invoice.billing_reason !== "subscription_create"
        || !(invoice.amount_paid > 0)) return;

    const owner = syncResult?.patchedUsers?.find(user => user.id === subscription.metadata.user_id);
    if (!owner || !EMAIL_RE.test(owner.email || "")) throw new Error("Website coaching account email is unavailable");

    // Retrieve current markers so duplicate Stripe events and retries do not resend accepted emails.
    const current = await stripe.subscriptions.retrieve(subscription.id);
    if (current.status !== "active") return;
    const metadata = current.metadata || {};
    const apiKey = env.get("RESEND_API_KEY");
    const from = env.get("BOOKING_EMAIL_FROM");
    const messages = [
        {
            key: "website_coaching_client_email",
            to: owner.email,
            subject: "Welcome to Balance online coaching",
            text: [
                "Your payment is confirmed. Welcome to Balance coaching!",
                "Download Balance:",
                "iPhone: https://apps.apple.com/app/balance-fitness-gamified/id6761238161",
                "Android: https://play.google.com/store/apps/details?id=com.fitgotchi.app",
                "Sign in using the same Balance account you used to sign up and complete your app setup. Shannon will review your goals and prepare your personalised coaching.",
                "You can also use Balance on the web: " + SITE + "/dashboard.html",
                "Need a hand? Reply to this email or contact shannon@balanceneurosciencefitness.com."
            ].join("\n\n")
        },
        {
            key: "website_coaching_coach_email",
            to: env.get("BOOKING_NOTIFY_EMAIL"),
            subject: "New paid Balance online coaching client",
            text: [
                "A new online coaching client has paid for the $75/week Voice support membership.",
                "Balance account email: " + owner.email,
                "Their coaching access is linked to their account. The client has been given app download and setup instructions.",
                "Open Balance to review the client and prepare their personalised plan: " + SITE + "/dashboard.html"
            ].join("\n\n")
        }
    ];

    for (const message of messages) {
        if (metadata[message.key]) continue;
        if (!apiKey || !from || !EMAIL_RE.test(message.to || "")) throw new Error("Website coaching email delivery is not configured");
        const response = await fetcher("https://api.resend.com/emails", {
            method: "POST",
            headers: {
                Authorization: "Bearer " + apiKey,
                "Content-Type": "application/json",
                "Idempotency-Key": subscription.id + "-" + message.key
            },
            body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text })
        });
        if (!response.ok) throw new Error("Website coaching email delivery was rejected");
        await stripe.subscriptions.update(subscription.id, { metadata: { [message.key]: "accepted" } });
    }
}
