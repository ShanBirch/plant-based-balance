// The planner never receives a Supabase credential, row ID, storage path or callable code.
// Only this signed-in app can execute an action, through fixed, owner-scoped tools.
(function(root) {
    'use strict';
    const owner = '00a6605e-8edb-4917-85ba-24a23f179059';
    const screens = new Set(['movement','workout-builder','workout-library','calorie-tracker','meal-plan',
        'meal-builder','recent-meals','weigh-in','dashboard','feed','coach','daily-quiz','mood-check','ask-balance']);
    const questions = {
        food:'What did you eat and roughly how much?',portion:'How much did you have?',
        'body-weight':'What did you weigh?',unit:'Was that in kilos or pounds?',exercise:'Which exercise?',
        reps:'How many reps per set?',load:'What weight did you use?',sets:'How many sets?',
        'which-weight':'Is that your body weight or the weight you lifted?',
        'which-action':'Which action would you like first?',unsupported:'I can open app screens, check your records or track a meal, weigh-in or workout.',
        confirm:'What would you like to confirm?',skip:'Which exercise would you like next?',
        pain:'Pause your workout and check how you feel before continuing.'
    };
    const normalize = s=>s.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu,' ').trim().replace(/\.$/,'');
    const unverified = 'I couldn’t verify that entry. Check your tracker before trying again.';
    const recent = [];
    let lastTurn = 0, replacement = null, writing = false;
    function clear() { recent.length = 0; replacement = null; }
    async function session(valid) {
        const session = (await root.supabaseClient.auth.getSession())?.data?.session;
        if (!valid() || !session?.access_token || session.user?.id !== owner || root.currentUser?.id !== owner ||
            root.isAdminViewing || root.guestMode || root.balanceClientFrame || root._pbbAuthGuardPending) throw Error();
        return session.access_token;
    }
    async function query(request) {
        const {data,error} = await request;
        if (error) throw error;
        return data;
    }
    function select(table,fields) {
        return root.supabaseClient.from(table).select(fields).eq('user_id',owner);
    }
    function dateFor(day) {
        const now = new Date();
        if (day === 'yesterday') now.setDate(now.getDate()-1);
        else if (day !== 'today') throw Error();
        return root.getLocalDateString(now);
    }
    async function read({topic,day},workout) {
        if (topic === 'story-media') {
            // Metadata only. Do not mint a signed URL or send images/filenames to the model.
            const items = await query(root.supabaseClient.storage.from('story-media').list(owner+'/stories',{limit:100,sortBy:{column:'created_at',order:'desc'}}));
            const latest = items.find(x=>x.id && x.created_at);
            return latest ? 'Latest story upload: '+new Date(latest.created_at).toLocaleDateString()+'.' : 'No story uploads found in your folder.';
        }
        if (topic === 'recent-workout') {
            const rows = await query(select('workouts','workout_date,exercise_name,reps,weight_kg')
                .eq('workout_type','history').order('workout_date',{ascending:false}).order('created_at',{ascending:false}).limit(3));
            return rows.length ? 'Recent sets: '+rows.map(x=>x.exercise_name+' '+x.reps+' reps'+(x.weight_kg?' at '+x.weight_kg+' kg':'')).join(', ')+'.' : 'No recent sets found.';
        }
        const date = dateFor(day);
        if (topic === 'weight') {
            const row = await weighIn(date);
            return row ? 'Your weigh-in for '+date+' was '+row.weight_kg+' kg.' : 'No weigh-in for '+date+'.';
        }
        if (topic === 'meals') {
            const rows = await query(select('meal_logs','meal_type,meal_description,calories,protein_g').eq('meal_date',date).neq('meal_type','water').limit(100));
            const sum = key=>Math.round(rows.reduce((total,x)=>total+Number(x[key]||0),0));
            return rows.length ? 'For '+day+': '+rows.map(x=>(x.meal_description || x.meal_type || 'meal').slice(0,65)).join(', ').slice(0,300)+
                '. About '+sum('calories')+' calories and '+sum('protein_g')+' g protein.' : 'No meals logged for '+day+'.';
        }
        return workout();
    }
    const weighIn = date=>query(select('daily_weigh_ins','weight_kg').eq('weigh_in_date',date).maybeSingle());

    // Confirm a value we cannot tie to the utterance. Never substitute a suggested
    // training load or a target from the account for a spoken weigh-in.
    function spokenAmount(text,amount) {
        const units = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
        const tens = 'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
        function words(n) {
            if (n<20) return units[n];
            if (n<100) return tens[Math.floor(n/10)]+(n%10?' '+units[n%10]:'');
            return words(Math.floor(n/100))+' hundred'+(n%100?' '+words(n%100):'');
        }
        const [whole,fraction] = String(amount).split('.');
        const spelled = words(Number(whole))+(fraction?' point '+[...fraction].map(d=>units[d]).join(' '):'');
        const normalized = ' '+normalize(text).replace(/ hundred and /g,' hundred ')+' ';
        return normalized.includes(' '+amount+' ') || normalized.includes(' '+spelled+' ');
    }
    async function weight(args,valid,prior,text) {
        const {amount,unit,day} = args;
        if (!Number.isFinite(amount) || !['default','lb','kg'].includes(unit)) return questions['body-weight'];
        const lb = unit==='lb' || (unit==='default' && localStorage.getItem('weightUnitPreference')==='lbs');
        const kg = Number((lb ? amount*0.453592 : amount).toFixed(1));
        if (kg<20 || kg>500) return questions['body-weight'];
        const date = dateFor(day);
        if (!prior && !spokenAmount(text,amount)) {
            replacement = {args,date,verify:true};
            return 'Did you weigh '+kg+' kg '+day+'? Say confirm or cancel.';
        }
        if (prior?.verify) prior = null;
        const current = await weighIn(date);
        if (Number(current?.weight_kg)===kg) return 'Already recorded '+kg+' kg for '+date+'.';
        if (current && (prior?.date!==date || prior.previous!==Number(current.weight_kg))) {
            replacement = {args,date,previous:Number(current.weight_kg)};
            return 'Replace '+current.weight_kg+' kg with '+kg+' kg for '+date+'? Say confirm or cancel.';
        }
        if (prior && (!current || prior.date!==date)) return 'Your weigh-in changed. Check it before trying again.';
        await session(valid);
        try { await root.db.weighIns.save(owner,date,kg); } catch { /* reconcile an uncertain response */ }
        await session(valid);
        const saved = await weighIn(date);
        if (Number(saved?.weight_kg)!==kg) return unverified;
        if (valid()) Promise.resolve(root.refreshWeighInDisplays?.()).catch(()=>{});
        return 'Recorded '+kg+' kg for '+date+'.';
    }

    // A repeated utterance, timeout or concurrent tab must address the same diary row.
    async function mealId(date,slot,description) {
        const bytes = new TextEncoder().encode([owner,'voice',date,slot,normalize(description)].join('|'));
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
        hash[6] = (hash[6]&15)|80;
        hash[8] = (hash[8]&63)|128;
        const hex = Array.from(hash.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
        return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
    }
    async function meal({description,slot,day},valid) {
        if (!description?.trim() || /[<>]|https?:|www\./i.test(description)) return questions.food;
        await root.ensureMealTrackerScripts?.();
        const mealType = slot==='auto' ? root.autoDetectMealType() : slot;
        if (!['breakfast','lunch','dinner','snack'].includes(mealType)) throw Error();
        const date = dateFor(day);
        const id = await mealId(date,mealType,description);
        const lookup = ()=>query(select('meal_logs','id,meal_date,meal_type,meal_description,calories,protein_g')
            .eq('id',id).maybeSingle());
        const matches = row=>row?.id===id && row.meal_date===date && row.meal_type===mealType &&
            normalize(row.meal_description || '')===normalize(description);
        const existing = await lookup();
        if (existing) {
            if (!matches(existing)) return unverified;
            if (valid()) {
                try { await root.recalculateDailyNutrition(date); if (valid()) await root.loadTodayNutrition(); } catch {}
            }
            return 'Already in your diary for '+day+': '+description+'.';
        }
        const token = await session(valid);
        const res = await fetch('/.netlify/functions/analyze-meal-text',{method:'POST',cache:'no-store',
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
            body:JSON.stringify({description,mealType}),signal:AbortSignal.timeout(30000)});
        const analyzed = res.ok && await res.json();
        const nutrition = analyzed?.data;
        const totals = nutrition?.totals;
        if (!analyzed.success || !Array.isArray(nutrition?.foodItems) || !nutrition.foodItems.length ||
            !['calories','protein_g','carbs_g','fat_g'].every(k=>Number.isFinite(totals?.[k]) && totals[k]>=0))
            return 'I couldn’t analyse that meal. Nothing added.';
        await session(valid);
        try {
            await root.saveMealLogWithType({nativeEntry:{userId:owner,id},suppressSharePrompt:true,
                mealDescription:description,mealType,clientDate:date,inputMethod:'text',
                foodItems:nutrition.foodItems,totals,micronutrients:nutrition.micronutrients||{},
                confidence:nutrition.confidence||'medium',notes:description});
        } catch { /* a conflicting primary key or a lost acknowledgement requires readback */ }
        await session(valid);
        const saved = await lookup();
        if (!matches(saved) || saved.calories==null || saved.protein_g==null ||
            Math.abs(Number(saved.calories)-totals.calories)>.01 || Math.abs(Number(saved.protein_g)-totals.protein_g)>.01) return unverified;
        if (valid()) {
            try { await root.recalculateDailyNutrition(date); if (valid()) await root.loadTodayNutrition(); } catch {}
        }
        return 'Added to '+mealType+' for '+day+': '+description+'. Estimated '+Math.round(saved.calories)+' calories.';
    }
    function navigate(screen,context) {
        if (screen==='today-workout') {
            if (context.screen==='workout') return 'You’re in a workout already.';
            root.handleBalanceShortcutAction('movement');
            return startToday();
        }
        if (screen==='insights') root.openInsightsView();
        else if (screen==='learning' || screen==='profile') root.switchAppTab(screen);
        else if (screens.has(screen)) root.handleBalanceShortcutAction(screen);
        else return questions.unsupported;
        return 'Opening '+screen.replaceAll('-',' ')+'.';
    }
    async function startToday() {
        // Wait for the current Movement render, including any calendar swap.
        for (let i=0;i<80;i++) {
            await new Promise(resolve=>setTimeout(resolve,125));
            const card = document.getElementById('today-workout-card');
            if (!root.BalanceVoiceAllowed?.() || document.hidden || !document.getElementById('movement-tab')?.getClientRects().length) return;
            if (card?.getClientRects().length && card.voiceReady?.()) {
                await session(()=>root.BalanceVoiceAllowed() && !document.hidden && card.isConnected && !!card.getClientRects().length);
                if (!card.voiceReady()) continue;
                root.BalanceVoiceTools.startRequested = Date.now();
                card.click();
                return;
            }
        }
        if (root.BalanceVoiceAllowed?.()) root.showToast?.('Open today’s session from Movement when it’s ready.');
    }

    async function run({text,context,valid,workout,interruptDraft}) {
        if (writing) return 'Checking your last entry. Please wait.';
        if (Date.now()-lastTurn>300000) clear();
        if (text.length>800) return 'Please break that into shorter requests.';
        lastTurn = Date.now();
        const prior = replacement;
        replacement = null;
        let call;
        if (/^(cancel|never mind|start over)[.!]?$/i.test(text)) { clear(); return 'Cancelled.'; }
        const confirmed = prior && /^(yes|yeah|yep|confirm|replace it|that['’]?s right|yes please)[.!]?$/i.test(text.trim());
        if (confirmed) call={tool:'weight',args:prior.args};
        else {
            const token = await session(valid);
            let response;
            try {
                response = await fetch('/.netlify/functions/balance-voice',{method:'POST',cache:'no-store',
                    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
                    body:JSON.stringify({text,context,recent}),signal:AbortSignal.timeout(18000)});
            } catch { return null; }
            if (response.status===401 || response.status===403) throw Error();
            if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
            call = await response.json();
        }
        await session(valid);
        const {tool,args} = call;
        if (['open','meal','weight'].includes(tool) ||
            (tool==='clarify' && ['food','portion','body-weight','unit','pain'].includes(args.missing))) interruptDraft?.();
        try { root.trackBalanceActivity?.('voice_coach_plan',{variant:'private_v1',action:tool}); } catch {}
        let reply;
        if (tool==='open') { clear(); return navigate(args.screen,context); }
        if (['meal','weight','sets','finish'].includes(tool)) {
            if (/\b(?:do not|don['’]?t|didn['’]?t|maybe|might|hypothetical|tomorrow|planning to|not yet)\b/i.test(text))
                return 'Nothing added. Tell me what you actually want to record.';
            if (tool==='meal') {
                if (typeof args.description!=='string' || !args.description.trim()) return questions.food;
                const source = normalize([...recent.map(x=>x.heard),text].join(' ')).split(' ');
                if (!normalize(args.description).split(' ').some(term=>term.length>1 && !['track','log','this','my','meal','had','for','breakfast','lunch','dinner','snack','the','with'].includes(term) && source.includes(term)))
                    return questions.food;
            }
        }
        if (tool==='clarify' && args.missing==='cancel') { clear(); return 'Cancelled.'; }
        if (tool==='clarify' && args.missing==='skip' && context.screen==='workout') return workout(call);
        if (tool==='clarify' && args.missing==='repeat') return context.prompt || questions.unsupported;
        if (tool==='clarify' && Object.hasOwn(questions,args.missing)) reply = questions[args.missing];
        else if (tool==='read') reply = await read(args,()=>workout(call));
        else if (tool==='weight' || tool==='meal') {
            if (writing) return 'Checking your last entry. Please wait.';
            writing = true;
            try { reply = tool==='weight' ? await weight(args,valid,confirmed ? prior : null,text) : await meal(args,valid); }
            catch { reply = unverified; }
            finally { writing = false; }
        } else {
            if (['sets','finish','move'].includes(tool)) recent.length = 0;
            reply = await workout(call);
        }
        if (valid() && reply) {
            // Only retain user details for unfinished turns. No result from a
            // tracker or exercise target can become evidence for a future write.
            if (tool==='clarify' || (tool==='sets' && reply.endsWith('?')))
                recent.push({heard:text,reply:reply.slice(0,280)});
            else {
                recent.length = 0;
                recent.push({heard:'',reply:tool==='read' ? 'Read '+args.topic : 'Handled '+tool});
            }
            if (recent.length>5) recent.shift();
        }
        return reply;
    }
    root.BalanceVoiceTools = {run,clear};
})(window);
