(() => {
    'use strict';
    const coach = '00a6605e-8edb-4917-85ba-24a23f179059';
    const view = document.getElementById('coach-workouts');
    const directory = document.body.classList.contains('settings-directory');
    const entry = document.getElementById('coach-entry');
    const allowed = () => (directory ? window.directoryCoachId : window.currentUser?.id) === coach && !window.isAdminViewing;
    let port, revision = 0, dirty = false, saving = false;
    const el = (tag, text, cls) => {
        const node = document.createElement(tag);
        if (text != null) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    };
    function button(text, action, cls) {
        const b = el('button', text, cls);
        b.type = 'button';
        b.onclick = action;
        return b;
    }
    async function request(body) {
        const owner = revision;
        const {data} = await window.supabaseClient.auth.getSession();
        if (owner !== revision || !allowed() || data?.session?.user?.id !== coach) throw Error('Sign in as coach again.');
        const response = await fetch('/.netlify/functions/coach-workouts', {
            method:'POST', headers:{Authorization:'Bearer ' + data.session.access_token, 'Content-Type':'application/json'},
            body:JSON.stringify(body), signal:AbortSignal.timeout(25000)
        });
        const result = await response.json();
        if (owner === revision && (response.status === 401 || response.status === 403)) {
            reset();
            window.showToast?.(result.error || 'Client access ended.');
        }
        if (!response.ok) throw Error(result.error || 'Please try again.');
        return result;
    }
    function canLeave() {
        return !saving && (!dirty || confirm('Discard the unsaved workout for this client?'));
    }
    function reset() {
        port?.close();
        revision++;
        dirty = saving = false;
        view.close();
        view.replaceChildren();
    }
    function close() {
        if (!view.open || !canLeave()) return;
        window.syncAndroidHistoryAfterSwipe?.(view.id);
        reset();
    }
    window.closeCoachWorkouts = close;
    view.oncancel = e => { e.preventDefault(); close(); };
    function refresh() {
        if (!entry) return;
        entry.hidden = !allowed();
        if (entry.hidden && view.open) reset();
    }
    document.addEventListener('pbbInitComplete', refresh);
    window.supabaseClient?.auth?.onAuthStateChange?.((event,session) => {
        if (view.open && (event === 'SIGNED_OUT' || session?.user?.id !== coach)) reset();
    });
    window.addEventListener('focus', refresh);
    if (entry) new MutationObserver(refresh).observe(document.getElementById('view-profile'), {attributes:true, attributeFilter:['style','class']});
    refresh();

    function screen(client) {
        port?.close();
        revision++;
        dirty = false;
        const head = el('header');
        const identity = el('div');
        identity.append(el('small', client ? 'COACHING' : 'COACH TOOLS'), el('strong', client?.name || client?.email || 'Users'));
        if (client?.name) identity.append(el('span', client.email));
        head.append(identity);
        if (client) head.append(button('Switch', choose));
        const exit = client ? button('Back to my account', () => {
            if (!canLeave()) return;
            window.syncAndroidHistoryAfterSwipe?.(view.id);
            reset();
            if (directory) location.replace('/dashboard.html');
            else window.switchAppTab('dashboard',document.querySelector('.bottom-nav .nav-item'));
        },'cw-return') : button('×', close);
        if (!client) exit.setAttribute('aria-label','Close to Settings');
        head.append(exit);
        const main = el('div', null, 'cw-body');
        view.replaceChildren(head, main);
        if (!view.open) {
            view.showModal();
            window.pushNavigationState?.(view.id, close);
        }
        return main;
    }

    async function load(client, body, render) {
        if (!canLeave()) return;
        const main = screen(client), current = revision;
        main.append(el('p','Loading…'));
        try {
            const data = await request(body);
            if (current !== revision || !allowed()) return;
            main.replaceChildren();
            await render(main, data);
        } catch (err) {
            if (current === revision) main.replaceChildren(el('p',err.message), button('Try again', () => load(client, body, render)));
        }
    }
    function choose() {
        if (directory) {
            if (canLeave()) {
                reset();
                document.getElementById('users').classList.remove('show-detail');
                const search = document.getElementById('user-directory-search');
                search.value = '';
                search.dispatchEvent(new Event('input'));
                search.focus();
            }
            return;
        }
        if (window.isBalanceAdminEmail?.(window.currentUser?.email,window.currentUser?.id)) {
            location.replace('/admin-dashboard.html?tab=users&from=settings');
            return;
        }
        load(null, {action:'list'}, (main, {clients}) => {
            const search = el('input');
            search.type = 'search';
            search.placeholder = 'Search by name or email';
            search.setAttribute('aria-label', search.placeholder);
            const results = el('div');
            clients.sort((a,b) => (a.name || a.email).localeCompare(b.name || b.email));
            search.oninput = () => {
                results.replaceChildren();
                for (const c of clients) {
                    if (!(c.name + ' ' + c.email).toLowerCase().includes(search.value.trim().toLowerCase())) continue;
                    const b = button(c.name || c.email, () => openClient(c), 'cw-client');
                    if (c.name) b.append(el('span',c.email));
                    results.append(b);
                }
                if (!results.children.length) results.append(el('p','No matching active clients.'));
            };
            main.append(search,results);
            search.oninput();
        });
    }
    if (directory) {
        if (!allowed()) return;
        window.openDirectoryProfile = async user => {
            if (!allowed()) return;
            await load(user,{action:'list'},(main,{clients}) => {
                const match = clients.find(c => c.id === user.id);
                if (match) return openClient(match);
                location.replace('/dashboard.html?view_as=' + encodeURIComponent(user.id) + '&qa=1');
            });
        };
    } else document.getElementById('coach-choose').onclick = choose;

    function review(main, rows, saved = false) {
        const groups = new Map();
        for (const row of rows) {
            const key = row.template_data?.workout_session_id || row.workout_date + row.template_name;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(row);
        }
        for (const sets of [...groups.values()].slice(0,10)) {
            const details = el('details'), first = sets[0];
            details.open = saved;
            details.append(el('summary', String(first.workout_date).slice(0,10) + ' · ' + (first.template_name || 'Workout') + ' · ' + sets.length + (sets.length === 1 ? ' set' : ' sets')));
            sets.sort((a,b) => (a.template_data?.exercise_order ?? 0) - (b.template_data?.exercise_order ?? 0) || a.set_number - b.set_number);
            for (const s of sets) {
                const actual = [s.reps && s.reps + ' reps', s.weight_kg && s.weight_kg + ' kg', s.time_duration && s.time_duration + ' sec'];
                details.append(el('p',s.exercise_name + ' · ' + s.set_number + ' — ' + actual.filter(Boolean).join(' · ')));
                if (s.is_drop_set) {
                    const weights = String(s.drop_set_weights || '').split(',');
                    String(s.drop_set_reps || '').split(',').forEach((reps,i) =>
                        details.append(el('p','Drop ' + (i+1) + ' · ' + reps + ' reps · ' + weights[i] + ' kg')));
                }
                if (s.template_data?.exercise_note) details.append(el('p',s.template_data.exercise_note));
                if (s.template_data?.session_note) details.append(el('p','Note · ' + s.template_data.session_note));
            }
            if (first.template_data?.coach_id === coach) details.append(el('small','Logged by Coach Shannon'));
            main.append(details);
        }
    }
    // Load the complete Admin > View Account document. In the opaque frame
    // only the data transport changes. Never give the frame a session token.
    async function dashboardSource(id) {
        const search = '?view_as=' + encodeURIComponent(id) + '&qa=1';
        const response = await fetch('/dashboard.html' + search, {credentials:'omit'});
        if (!response.ok) throw Error('Could not load Balance.');
        const html = await response.text();
        const loader = /<script src="js\/dashboard\/script_part_2\.js[^"]*"><\/script>/;
        if (!loader.test(html)) throw Error('Refresh Balance to update the dashboard.');
        const theme = document.documentElement.dataset.pbbTheme === 'light' ? 'light' : 'dark';
        const policy = "default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; " +
            "script-src 'unsafe-inline' " + location.origin + "; style-src 'unsafe-inline' https:; img-src data: blob: https:; media-src blob: https:; font-src data: https:";
        return html.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
            '<script src="/js/dashboard/coach-client-view.js?v=3" data-search="' + search + '" data-theme="' + theme + '"></script>')
            .replace(loader,'<script src="/lib/supabase.js?v=20261221-coach-identity"></script><script src="/lib/auth-guard.js?v=20261228-preview-theme"></script>')
            .replace(/<script src="js\/dashboard\/coach-workouts.js[^"]*"><\/script>/,'')
            .replace('</body>','<link rel="stylesheet" href="/css/dashboard/coach-client-view.css?v=3"></body>');
    }

    function openClient(client) {
        load(client, {action:'open', client:client.id}, async (main, data) => {
            if (data.client.id !== client.id) throw Error('Client mismatch.');
            const current = revision;
            const frame = el('iframe');
            frame.title = 'Balance · ' + (client.name || client.email);
            frame.setAttribute('sandbox','allow-scripts');
            frame.referrerPolicy = 'no-referrer';
            const [source,session,...sections] = await Promise.all([
                dashboardSource(client.id), window.supabaseClient.auth.getSession(),
                ...['dashboard','learning','meals','friends'].map(tab => request({action:'tab',client:client.id,tab}))
            ]);
            const user = session.data?.session?.user;
            if (user?.id !== coach || sections.some(r => r.id !== client.id)) throw Error('Client mismatch.');
            data.viewer = {id:user.id,email:user.email};
            Object.assign(data,...sections.map(r => r.data));
            frame.srcdoc = source;
            if (current !== revision || !allowed()) return;
            const channel = new MessageChannel();
            port = channel.port1;
            const sessions = new Map();
            frame.addEventListener('load', () => {
                if (current === revision) frame.contentWindow.postMessage({type:'balance-client', data}, '*', [channel.port2]);
            }, {once:true});
            port.onmessage = async ({data:msg}) => {
                if (current !== revision || !allowed() || msg.client !== client.id) return;
                if (msg.type === 'ready') { clearTimeout(timeout); return; }
                if (msg.type === 'active') { dirty = true; return; }
                if (msg.type === 'cancel') {
                    if (canLeave()) openClientAfterDiscard();
                    return;
                }
                if (msg.type !== 'finish' || saving || !dirty) return;
                const slot = data.program?.weekly_schedule.find(s => s.key && s.key === msg.key);
                const workout = slot?.workout || data.program?.replacements?.find(s => s.key && s.key === msg.key)?.replacement_workout;
                if (!workout || !Array.isArray(msg.sets) || !msg.sets.length) return;
                if (!sessions.has(msg.key)) sessions.set(msg.key,crypto.randomUUID());
                const repeat = data.history.some(r => r.workout_date === data.date && r.template_name === workout.name);
                const prompt = (repeat ? 'Already logged today. Save another session?\n' : '') +
                    'Save ' + msg.sets.length + ' sets of ' + workout.name + ' to ' + (client.name || client.email) + '’s history?';
                if (!confirm(prompt)) { channel.port1.postMessage({cancelled:true}); return; }
                saving = true;
                try {
                    const result = await request({action:'finish',session:sessions.get(msg.key),client:client.id,
                        key:msg.key,sets:msg.sets,note:msg.note || ''});
                    if (current !== revision || !allowed()) return;
                    dirty = saving = false;
                    const receipt = screen(client);
                    receipt.append(el('h2','Saved to client history'));
                    review(receipt,result.rows,true);
                    receipt.append(button('Return to Movement',() => openClient(client),'cw-primary'));
                } catch (err) {
                    if (current !== revision) return;
                    saving = false;
                    channel.port1.postMessage({error:err.message});
                }
            };
            function openClientAfterDiscard() { dirty = false; openClient(client); }
            const timeout = setTimeout(() => {
                if (current !== revision || dirty) return;
                const error = screen(client);
                error.append(el('p','Could not open the client dashboard.'),button('Try again',() => openClient(client)));
            },30000);
            main.classList.add('cw-frame');
            main.replaceChildren(frame);
        });
    }
})();
