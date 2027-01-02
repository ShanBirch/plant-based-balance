// Invoked only after Stripe signature verification. The same invoice can arrive through
// invoice.paid first. Reuse the existing agreement, booking and welcome idempotency keys.
export async function coachingCheckoutEvent(event, stripe, alert, fulfill) {
    const session = event.data.object;
    const meta = session.metadata;
    if (!['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed'].includes(event.type) ||
        !meta?.agreement_id || !/^standard_(voice|zoom|local)_coaching_weekly$/.test(meta.balance_plan) ||
        session.mode !== 'subscription' || session.livemode !== true || session.currency !== 'aud') return;
    if (event.type === 'checkout.session.completed') {
        if (session.payment_status !== 'paid') return 'Awaiting coaching payment';
        return; // Existing instant card path.
    }
    const current = await stripe.guestSession(session.id);
    if (current.id !== session.id || current.livemode !== true || current.status !== 'complete' ||
        current.metadata?.agreement_id !== meta.agreement_id || !current.subscription ||
        current.subscription !== session.subscription || current.customer !== session.customer ||
        current.currency !== 'aud' || current.mode !== 'subscription' || !current.invoice) throw Error('Checkout mismatch');
    const [subscription, invoice] = await Promise.all([
        stripe.subscriptions.retrieve(current.subscription), stripe.invoices.retrieve(current.invoice)
    ]);
    if (subscription.id !== current.subscription || subscription.livemode !== true ||
        subscription.metadata?.agreement_id !== meta.agreement_id || subscription.metadata.balance_plan !== meta.balance_plan ||
        subscription.customer !== current.customer || invoice.customer !== current.customer ||
        invoice.id !== current.invoice || invoice.livemode !== true || invoice.currency !== 'aud' ||
        invoice.billing_reason !== 'subscription_create' ||
        (invoice.subscription || invoice.parent?.subscription_details?.subscription) !== subscription.id)
        throw Error('Invoice mismatch');
    if (event.type === 'checkout.session.async_payment_failed') {
        if (invoice.status === 'paid' || current.payment_status === 'paid') return 'Payment already recovered';
        // Keep the original agreement and subscription locked for Stripe invoice recovery.
        await alert({
            idempotency_key:'coaching-debit-failed:'+current.id,
            coach_id:'00a6605e-8edb-4917-85ba-24a23f179059',
            alert_type:'subscription_sale', priority:'urgent', status:'pending',
            title:'Coaching payment failed',
            description:'Review the original invoice in Stripe and use its recovery flow. Check the payment status before offering a new checkout.',
            data:{stripe_subscription_id:subscription.id, stripe_invoice_id:invoice.id, stripe_event_id:event.id}
        });
        return 'Coaching payment needs review';
    }
    if (current.payment_status !== 'paid' || invoice.status !== 'paid' ||
        !current.amount_total || invoice.amount_paid !== current.amount_total) throw Error('Payment not confirmed');
    if (subscription.status === 'active') await fulfill(current, subscription, invoice);
    else if (subscription.status === 'incomplete') throw Error('Subscription not active yet');
    return 'Coaching payment reconciled';
}
