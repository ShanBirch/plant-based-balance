// January 2027 coaching is a separate, member-confirmed snapshot. No account plan writes.
(function (w) {
    'use strict';
    const days = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
    const fields = {
        goal: 'What would you like to achieve in 21 days?',
        equipment: 'Where do you train and what equipment can you use?',
        limits: 'Any training limitations or exercises to avoid?',
        meals: 'What foods, meals and dietary preferences should I plan around?',
        allergies: 'Any food allergies or intolerances?'
    };
    const byId = id => document.getElementById(id);
    const owner = () => !w.guestMode && !w.isAdminViewing && w.currentUser?.id;
    const cutoff = Date.parse('2027-02-08T00:00:00+10:00');
    let member, covered = false, generation = 0, dialog;
    function node(tag, text, parent) {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        parent?.append(el);
        return el;
    }
    function button(parent, label, action) {
        const el = node('button',label,parent);
        el.type = 'button';
        el.onclick = action;
        return el;
    }
    function clean(value) {
        if (Array.isArray(value)) return value.map(clean).filter(Boolean).join(', ');
        return typeof value === 'string' ? value.trim().replace(/_/g,' ') : '';
    }
    function defaults(p = {}) {
        const selected = clean(p.days).toLowerCase().split(/[,; ]+/);
        return {
            days: days.filter(day=>selected.includes(day) || selected.includes(day.slice(0,3))),
            times:p.times || {}, goal:clean(p.goal), limits:clean(p.limits), equipment:clean(p.equipment),
            allergies:clean(p.allergies),
            meals:[clean(p.diet),clean(p.requirements),clean(p.favorites) && 'Likes '+clean(p.favorites),
                clean(p.dislikes) && 'Avoid '+clean(p.dislikes)].filter(Boolean).join('. ')
        };
    }
    async function rpc(uid, name, args) {
        if (!uid || owner()!==uid) throw Error('Account changed');
        const {data,error} = await w.supabaseClient.rpc(name,args);
        if (error || !data || owner()!==uid) throw Error('Check account');
        return data;
    }
    async function load(uid,details=false) {
        if (!uid || owner()!==uid || Date.now()>=cutoff) return {};
        const data = await rpc(uid,'my_level_up_coaching',{expected:uid,details});
        member = uid;
        covered = data.covered === true;
        return data;
    }
    function close() {
        generation++;
        if (!dialog) return;
        const current = dialog;
        dialog = null;
        current.close();
        current.remove();
        if (w.navigationStack?.at(-1)?.viewId===current.id) w.popNavigationState?.();
    }
    function open(title) {
        close();
        dialog = node('dialog',null,document.body);
        dialog.id='level-up-setup';
        dialog.setAttribute('aria-labelledby','lu-form-title');
        const head=node('header',null,dialog);
        node('h2',title,head).id='lu-form-title';
        button(head,'Close',close);
        dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
        const body=node('div',null,dialog);
        body.className='lu-content';
        dialog.showModal();
        w.pushNavigationState?.(dialog.id,close);
        return body;
    }
    function formFor(root, uid, data) {
        const saved=data.answers || defaults(data.prefill);
        node('p',data.answers?'Review your answers. Changes send your plans back for review.':
            'You’re in. Confirm your details so Shannon can prepare your workouts and meal plan. Check any answers from your Balance profile.',root);
        const form=node('form',null,root);
        const schedule=node('fieldset',null,form);
        node('legend','Your usual training days and local times',schedule);
        const rows=days.map(day=>{
            const row=node('div',null,schedule);
            const label=node('label',null,row);
            const tick=node('input',null,label);
            tick.type='checkbox';
            tick.checked=saved.days.includes(day);
            label.append(day[0].toUpperCase()+day.slice(1));
            const time=node('input',null,row);
            time.type='time';
            time.setAttribute('aria-label',day+' training time');
            const old=saved.times[day];
            if (typeof old==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(old)) time.value=old;
            function selectDay() {
                time.hidden=time.disabled=!tick.checked;
                time.required=tick.checked;
                rows?.[0]?.tick.setCustomValidity('');
            }
            tick.onchange=selectDay;
            time.hidden=time.disabled=!tick.checked;
            time.required=tick.checked;
            return {tick,day,time};
        });
        const inputs={};
        for (const [key,text] of Object.entries(fields)) {
            const label=node('label',text,form);
            const area=node('textarea',null,label);
            area.rows=2;
            area.required=true;
            area.maxLength=600;
            area.value=saved[key] || '';
            if (key==='allergies'||key==='limits') area.placeholder='Write “None” if there are none';
            area.oninput=()=>area.setCustomValidity('');
            inputs[key]=area;
        }
        const label=node('label',null,form);
        const consent=node('input',null,label);
        consent.type='checkbox'; consent.required=true;
        label.append('I confirm these details and agree to share them privately with Shannon for challenge coaching, including any limitations and allergies.');
        const status=node('p','',form);
        status.setAttribute('role','status');
        const save=node('button',data.version?'Confirm details':'Send to Shannon',form);
        save.type='submit';
        form.onsubmit=async event=>{
            event.preventDefault();
            if (save.disabled) return;
            const picked=rows.filter(r=>r.tick.checked);
            if (!picked.length) {
                rows[0].tick.setCustomValidity('Choose a training day.');
                return form.reportValidity();
            }
            const changes={days:picked.map(r=>r.day),times:Object.fromEntries(picked.map(r=>[r.day,r.time.value])),confirm:consent.checked};
            for (const [key,input] of Object.entries(inputs)) {
                changes[key]=input.value.trim();
                if (!changes[key] || changes[key].length>600) {
                    input.setCustomValidity('Please enter 1 to 600 characters.');
                    return form.reportValidity();
                }
            }
            save.disabled=true;
            status.textContent='Saving…';
            try {
                const result=await rpc(uid,'my_level_up_coaching',{expected:uid,version:data.version,changes});
                if (!result.version || !root.isConnected) return;
                root.replaceChildren();
                node('h3','Coaching details confirmed',root);
                node('p','Shannon can now review your details. Your weekly check-in is through the Balance app.',root);
                button(root,'Back to Home',close);
                root.scrollTop=0;
                w.refreshJanuaryLevelUp?.();
            } catch {
                status.textContent='Couldn’t confirm the update. Check your connection and account. Reopen to load the latest details.';
                save.disabled=false;
            }
        };
    }
    async function intake(uid) {
        const root=open('Coaching setup');
        root.textContent='Loading your details…';
        try {
            const data=await load(uid,true);
            if (!root.isConnected) return;
            root.replaceChildren();
            if (data.joined) formFor(root,uid,data);
            else node('p','Check your account and join the challenge first.',root);
        } catch { root.textContent='Unable to load your details. Close and try again.'; }
    }
    async function queue(uid,args={}) {
        const root=open('Coaching queue');
        root.textContent='Checking registrations…';
        try {
            const entries=await rpc(uid,'level_up_coach_queue',args);
            if (!root.isConnected) return;
            root.replaceChildren();
            node('p','January 2027 · Check setup before preparing both plans. These ticks only track your work. Nothing is published or sent.',root);
            if (!entries.length) node('p','No entries yet.',root);
            for(const item of entries) {
                const row=node('details',null,root);
                const summary=node('summary',item.name || item.email,row);
                node('strong',item.status,summary);
                node('p',item.email+' · '+item.entry,row);
                if (!item.answers) continue;
                const a=item.answers;
                node('h3','Training · member’s local time',row);
                node('p',a.days.map(day=>day+' '+a.times[day]).join(' · '),row);
                for(const [key,name] of Object.entries(fields)) {
                    node('b',name,row);
                    node('p',a[key],row);
                }
                for(const task of ['workout','meals']) {
                    const title=task==='workout'?'workout program':'meal plan';
                    button(row,(item[task]?'Reopen ':'Mark prepared · ')+title,()=>queue(uid,{
                        target:item.member,version:item.version,task,done:!item[task]
                    }));
                }
            }
        } catch {
            root.textContent='No changes confirmed. Refresh and review the current details.';
            button(root,'Refresh',()=>queue(uid));
        }
    }
    async function attach(uid,joined,justJoined) {
        const sequence=++generation;
        const edit=byId('lu-edit'), manage=byId('lu-queue'), action=byId('level-up-join');
        if (!edit || !manage) return;
        edit.hidden=manage.hidden=true;
        if (joined) action.disabled=true;
        let data;
        try { data=await load(uid); }
        catch {
            if (owner()===uid && joined && sequence===generation) {
                action.disabled=false;
                action.textContent='Retry setup check';
                action.onclick=()=>w.refreshJanuaryLevelUp();
            }
            return;
        }
        if (sequence!==generation || uid!==owner() || !data) return;
        manage.hidden=!data.manager;
        manage.onclick=()=>queue(uid);
        if (!joined) {
            if (data.covered && !data.joined) byId('level-up-status').textContent='Entry verified. Tap Join to confirm your coaching details.';
            return;
        }
        action.disabled=false;
        if (!data.joined) {
            action.textContent='Check entry again';
            action.onclick=()=>w.refreshJanuaryLevelUp();
            return;
        }
        if (data.version) {
            edit.hidden=false;
            edit.onclick=()=>intake(uid);
        } else {
            action.textContent='Complete coaching setup';
            action.onclick=()=>intake(uid);
            byId('level-up-status').textContent='Confirm your training and food preferences for Shannon.';
            if (justJoined) await intake(uid);
        }
    }
    function resetControls() {
        generation++;
        if (member!==owner()) {
            close();
            covered=false;
        }
        for (const id of ['lu-edit','lu-queue']) {
            const control=byId(id);
            if (control) {control.hidden=true;control.onclick=null;}
        }
    }
    w.LevelUpCoaching={load,attach,resetControls,close,defaults,queue,managed:()=>covered && member===owner() && Date.now()<cutoff};
    w.addEventListener('pagehide',close);
    w.addEventListener('focus',()=>{if(dialog && member!==owner()) close();});
    w.addEventListener('pbbInitComplete',()=>{if(dialog && member!==owner()) close();});
})(window);
