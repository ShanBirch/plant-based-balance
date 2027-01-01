// Multi-set reports are separate from the one-set confirmation flow.
function readWorkoutReport(text, names, prior = {}, current = '') {
    const digits = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
    const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
    const clean = s => s.toLowerCase().replace(/[.,!?]+$/,'').replace(/[-,]/g,' ').replace(/\s+/g,' ').trim();
    let s = clean(text);
    if (/^(cancel|never mind|start over)$/.test(s)) return {cancel:true};
    if (/\b(?:maybe|or|might|should|could|want|tomorrow|not|didn't|don't|plan|if|would|going to|can i|how many)\b/.test(s))
        return {ask:'What did you actually complete?', fields:prior};
    s = s.replace(/\b([a-z]+)\b/g, word => {
        if (digits.includes(word)) return digits.indexOf(word);
        if (tens.includes(word)) return (tens.indexOf(word)+2)*10;
        return word;
    }).replace(/\b([2-9]0) ([1-9])\b/g,(_,a,b)=>Number(a)+Number(b));
    const fields = {...prior};
    const retry = {ask:'Tell me one exercise, the number of sets and reps per set.',fields:prior};
    if (/[-−]\d|\d\.\d+(?!\d*\s*(?:kg|kilos?))/.test(text) || /\b(?:and|to|plus|minus|negative|hundred|pounds?|lbs?)\b/.test(s)) return retry;
    s = s.replace(/^(?:(?:i )?(?:did|got|completed|finished|performed)|add|log|record) /,'');
    const weight = s.match(/(?:^| )(?:at |with |using )?(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilos?|kilograms?)\b/);
    if (weight) {
        if (+weight[1] > 500) return retry;
        fields.kg = +weight[1];
        s = s.replace(weight[0],' ').trim();
    }
    const both = s.match(/\b(\d+)\s*(?:sets? (?:of |for )?|x|by|times)\s*(\d+)(?: reps?)?\b/);
    if (both) {
        fields.sets = +both[1];
        fields.reps = +both[2];
        s = s.replace(both[0],' ');
    } else {
        s = s.replace(/\b(\d+) sets?\b/,(_,n)=>{ fields.sets=+n; return ' '; })
             .replace(/\b(\d+) reps?\b/,(_,n)=>{ fields.reps=+n; return ' '; });
        if (/^\d+$/.test(s) && prior.name) {
            if (!prior.sets) fields.sets = +s;
            else if (!prior.reps) fields.reps = +s;
            else return retry;
            s = '';
        }
    }
    if (/\d/.test(s) || fields.sets > 20 || fields.sets === 0 || fields.reps > 100 || fields.reps === 0) return retry;
    const phrase = clean(s.replace(/\b(?:with|of|on|the|for|at|each|per set|please)\b/g,' '));
    if (phrase) {
        const aliases = {bench:'barbell bench press','bench press':'barbell bench press','dumbbell bench':'dumbbell bench press',
            'barbell bench':'barbell bench press',squats:'barbell squat',deadlifts:'barbell deadlift'};
        const target = /^(bench|bench press)$/.test(phrase) && /bench press/i.test(current) ? clean(current) : Object.hasOwn(aliases,phrase) ? aliases[phrase] : phrase;
        const match = names.find(n=>clean(n)===target) || names.find(n=>clean(n)===phrase);
        if (!match) {
            fields.name = null;
            const options = names.filter(n=>clean(n).includes(phrase)).slice(0,3);
            return {fields,ask:options.length ? 'Which exercise? ' + options.join(', ') + '?' : 'Which exercise? Say its full name.'};
        }
        fields.name = match;
    } else if (fields.name === undefined && current) fields.name = current;
    if (!fields.name) return {fields,ask:'Which exercise did you do?'};
    if (!fields.sets) return {fields,ask:'How many sets of ' + fields.name + '?'};
    if (!fields.reps) return {fields,ask:'How many reps per set?'};
    return {fields};
}

async function mountBuilderTalk(view, add) {
    const id = '00a6605e-8edb-4917-85ba-24a23f179059';
    const allowed = () => window.currentUser?.id === id && !window.isAdminViewing &&
        !window.guestMode && !window._pbbAuthGuardPending && view.getClientRects().length &&
        !/[?&](view_as|onboarding_replay|onboarding_source)=/.test(location.search);
    if (!allowed()) return;
    const auth = window.supabaseClient?.auth;
    const session = (await auth?.getSession())?.data?.session;
    if (!allowed() || session?.user?.id !== id || !session.access_token) return;
    const res = await fetch('/.netlify/functions/coaching-support-preview?replay=1',{
        headers:{Authorization:'Bearer '+session.access_token},cache:'no-store',signal:AbortSignal.timeout(8000)
    });
    if (!res.ok) return;
    const check = await res.json();
    if (!allowed() || check.adminPreview !== true || check.userId !== id || view.querySelector('#builder-talk')) return;
    const panel = document.createElement('form');
    panel.id = 'builder-talk';
    panel.innerHTML = '<button type="button">Tap to talk</button><div role="status">Try “I did five sets of ten with bench.”</div><input aria-label="Exercise report" placeholder="Or type your sets"><button>Add</button>';
    view.querySelector('#builder-library-list').before(panel);
    const mic = panel.querySelector('button'), status = panel.querySelector('div'), input = panel.querySelector('input');
    let repeat = null, awaitingRepeat = false;
    let fields, capture, timer, epoch=0, busy=false;
    const valid = () => allowed() && panel.isConnected && !document.hidden && !window._pbbStartingCustomBuilderWorkout;
    function stop() {
        epoch++;
        clearTimeout(timer);
        const old = capture;
        capture = null;
        old?.abort();
        if (busy) status.textContent = 'Mic off';
        busy = false;
        mic.textContent = 'Tap to talk';
    }
    function submit(text) {
        stop();
        if (!valid() || !text.trim()) return;
        if (awaitingRepeat && repeat && /^add more[.!]?$/i.test(text.trim())) {
            status.textContent = add(repeat);
            repeat = null;
            awaitingRepeat = false;
            return;
        }
        awaitingRepeat = false;
        const result = readWorkoutReport(text,Object.keys(EXERCISE_VIDEOS),fields);
        if (repeat && result.fields && !result.ask && JSON.stringify(result.fields) === JSON.stringify(repeat)) {
            awaitingRepeat = true;
            status.textContent = 'Those sets are already here. Say “add more” to repeat them or “cancel”.';
            fields = undefined;
            return;
        }
        fields = result.fields;
        if (result.cancel) { repeat = null; status.textContent = 'Cancelled.'; }
        else if (result.ask) status.textContent = result.ask;
        else {
            repeat = fields;
            status.textContent = add(fields);
            fields = undefined;
        }
    }
    panel.onsubmit = event => {
        event.preventDefault();
        submit(input.value);
        input.value = '';
    };
    const key = 'balance.voice.local.en.v1';
    mic.onclick = async event => {
        if (!event.isTrusted || !valid()) return;
        if (busy) return stop();
        const android = window.NativePermissions || window.Capacitor?.getPlatform?.()==='android' || /FitGotchi-Native|Android.*; wv\)/i.test(navigator.userAgent);
        const token = ++epoch;
        try {
            let R = !android && (window.SpeechRecognition || window.webkitSpeechRecognition);
            if (!R?.prototype || !('processLocally' in R.prototype)) {
                if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
                    status.textContent = 'Mic unavailable. Type your sets below.';
                    return;
                }
                if (!localStorage.getItem(key) && !mic.dataset.enable) {
                    mic.dataset.enable = 'yes';
                    mic.textContent = 'Enable phone mic · 45 MB';
                    status.textContent = 'Download local English recognition. Audio stays on this device.';
                    return;
                }
                busy = true;
                mic.textContent = 'Cancel';
                status.textContent = 'Loading local speech · mic off';
                const module = await import('./workout-phone-mic.js?v=1');
                if (!valid() || token !== epoch) return;
                R = await module.loadPhoneSpeech();
                if (!valid() || token !== epoch) return;
                localStorage.setItem(key,'enabled');
            }
            busy = true;
            mic.textContent = 'Cancel mic';
            status.textContent = 'Opening mic';
            const r = capture = new R();
            r.lang = 'en-US';
            r.processLocally = true;
            r.onstart = () => {
                if (token !== epoch) return;
                if (!valid() || !document.hasFocus()) return stop();
                status.textContent = 'Listening';
            };
            r.onspeechstart = r.onspeechend = () => {};
            r.onresult = e => {
                if (token === epoch && e.results[0]?.isFinal) submit(e.results[0][0].transcript);
            };
            r.onerror = r.onend = () => {
                if (token !== epoch) return;
                stop();
                status.textContent = 'Mic off. Try again or type your sets.';
            };
            timer = setTimeout(r.onend,12000);
            r.start();
        } catch {
            if (token === epoch) {
                stop();
                status.textContent = 'Mic unavailable. Type your sets below.';
            }
        }
    };
    const observer = new MutationObserver(()=>{ if (!allowed()) dispose(); });
    observer.observe(view,{attributes:true,attributeFilter:['style','class']});
    const blur = () => { if (!capture || capture.stream || !window.NativePermissions || document.hidden) stop(); };
    window.addEventListener('blur',blur);
    window.addEventListener('pagehide',stop);
    document.addEventListener('visibilitychange',stop);
    const subscription = auth.onAuthStateChange((event,s)=>{ if (event==='SIGNED_OUT' || s?.user?.id!==id) dispose(); });
    function dispose() {
        stop();
        observer.disconnect();
        window.removeEventListener('blur',blur);
        window.removeEventListener('pagehide',stop);
        document.removeEventListener('visibilitychange',stop);
        subscription?.data?.subscription?.unsubscribe();
        panel.remove();
    }
}

if (typeof module !== 'undefined') module.exports = {readWorkoutReport};
if (typeof window !== 'undefined') window.BalanceReports = {mountBuilderTalk,readWorkoutReport};
