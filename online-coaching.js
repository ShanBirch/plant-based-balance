(() => {
    const endpoint = '/.netlify/functions/coaching-membership';
    // Keep the agreement version paired with the terms displayed on this page.
    const termsVersion = 'standard_voice_7500_13w_20261101_v1';
    const status = document.getElementById('coaching-status');
    const account = document.getElementById('coaching-account');
    const manage = document.getElementById('coaching-manage');
    const switchAccount = document.getElementById('coaching-switch');
    const form = document.getElementById('coaching-agreement');
    const button = form.querySelector('button');
    const agreement = form.querySelector('input');
    let userId;

    async function request(body) {
        const { data, error } = await window.supabaseClient.auth.getSession();
        const session = data?.session;
        if (error || !session || session.user.id !== userId) {
            form.hidden = true;
            account.hidden = false;
            throw new Error('Sign in with your Balance account to continue.');
        }

        const headers = { Authorization: 'Bearer ' + session.access_token };
        if (body) headers['Content-Type'] = 'application/json';
        const response = await fetch(endpoint, {
            method: body ? 'POST' : 'GET',
            headers,
            body: body ? JSON.stringify(body) : undefined
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load your membership. Please try again.');
        return result;
    }

    async function load() {
        try {
            if (!window.supabaseClient) throw new Error('Could not connect to Balance. Refresh to try again.');
            const { data, error } = await window.supabaseClient.auth.getSession();
            if (error) throw new Error('Could not check your account. Refresh to try again.');
            const user = data?.session?.user;
            if (!user || user.is_anonymous) {
                account.hidden = false;
                status.textContent = 'Create an account or sign in to continue.';
                return;
            }
            userId = user.id;

            const membership = await request();
            const plan = membership.catalog.find(item => item.key === 'voice');
            if (membership.hasBilling) {
                manage.hidden = false;
                switchAccount.hidden = false;
                status.textContent = 'You already have a membership. Open it to review your coaching options.';
                return;
            }
            if (membership.isTest) {
                switchAccount.hidden = false;
                status.textContent = 'You are signed in with a test account. You can review the offer here. Use a regular Balance account to complete a purchase.';
                return;
            }
            if (!plan?.ready || plan.termsVersion !== termsVersion) {
                status.textContent = 'Checkout is temporarily unavailable. Contact Shannon at shannon@balanceneurosciencefitness.com for help.';
                return;
            }
            if (!membership.canBuy) {
                switchAccount.hidden = false;
                status.textContent = 'You already have coaching arranged with Shannon. Contact Shannon to review your coaching or use a different account.';
                return;
            }
            form.hidden = false;
            status.textContent = '';
        } catch (error) {
            status.textContent = error.message;
        }
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (button.disabled || !agreement.checked || form.hidden) return;
        button.disabled = true;
        agreement.disabled = true;
        status.textContent = 'Opening secure checkout…';

        try {
            const result = await request({
                tier: 'voice',
                termsVersion,
                paidAgreement: true,
                source: 'website_online_coaching'
            });
            const checkout = new URL(result.url);
            if (checkout.origin !== 'https://checkout.stripe.com') throw new Error('Could not open secure checkout. Please try again.');
            window.trackBalanceEvent?.('checkout_started', { offer: termsVersion, amount_minor: 7500, currency: 'aud' });
            location.assign(checkout.href);
        } catch (error) {
            status.textContent = error.message;
            button.disabled = false;
            agreement.disabled = false;
        }
    });

    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        form.reset();
        button.disabled = false;
        agreement.disabled = false;
        form.hidden = true;
        account.hidden = true;
        manage.hidden = true;
        switchAccount.hidden = true;
        load();
    });

    load();
})();
