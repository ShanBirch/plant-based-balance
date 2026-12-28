(() => {
    const picker = document.querySelector('.offer-picker');
    const options = Array.from(picker.querySelectorAll('[data-offer]'));
    const panels = options.map(option => document.getElementById(option.dataset.offer));
    const aliases = { 'zoom-pt': 'zoom', 'programming-nutrition': 'online', 'ongoing-coaching': 'online', 'online-foundation': 'online' };

    if (new URLSearchParams(location.search).has('practice')) {
        document.querySelector('h1').textContent = 'Preview packages · No charge';
        for (const link of document.querySelectorAll('#starting-packages a:not([data-offer])')) {
            if (!link.classList.contains('pt-sign')) {
                link.remove();
                continue;
            }
            const url = new URL(link.href);
            url.searchParams.set('practice','1');
            link.href = url.href;
            link.textContent = 'Preview & sign · No charge';
        }
        document.querySelector('.pt-intro')?.remove();
    }

    const incoming=new URLSearchParams(location.search);
    for(const link of document.querySelectorAll('#face-to-face .pt-sign, #zoom .pt-sign, #online .pt-sign')){
        const url=new URL(link.href),tier=url.searchParams.get('tier');
        if(!['local','zoom','voice'].includes(tier))continue;
        const card=link.closest('section');
        const label=document.createElement('label'),select=document.createElement('select');
        label.textContent='Extra 45-min PT sessions · A$90/week each';
        label.style.cssText='display:block;font-size:15px;line-height:1.4;margin-block:8px';
        select.style.cssText='display:block;min-height:46px;width:100%;font:inherit;font-size:16px;color:#382916;background:#fffaf2;border:1px solid #967241;border-radius:10px;padding-inline:8px;margin-top:6px';
        select.autocomplete='off';
        for(let i=0;i<=4;i++)select.add(new Option(i?'+'+i+' · '+(i+1)+' sessions/week':'None · 1 included',String(i)));
        label.append(select);
        if(tier!=='voice')card.querySelector('small').replaceWith(label);
        const learn=document.createElement('label'),toggle=document.createElement('input');
        toggle.type='checkbox';toggle.autocomplete='off';
        toggle.style.cssText='width:22px;height:22px;accent-color:#73511e';
        learn.style.cssText='display:flex;align-items:center;gap:8px;min-height:46px;font-weight:600;cursor:pointer';
        learn.append(toggle,'Add Balance Learn');
        const choice=document.createElement('select');
        choice.style.cssText=select.style.cssText;choice.setAttribute('aria-label','Balance Learn support and payment');
        choice.autocomplete='off';
        for(const [key,text] of [['','Choose one option'],['weekly','A$30/wk · check-in'],['upfront','A$249 upfront'],['call','A$90/wk + 1 hr call']])choice.add(new Option(text,key));
        link.before(learn,choice);
        link.addEventListener('click',event=>{
            if(!toggle.checked||choice.value)return;
            event.preventDefault();
            choice.focus();
            choice.reportValidity();
        });
        const cost=card.querySelector('.pt-cost');
        const baseCost=cost.innerHTML;
        const headline=card.querySelector('.pt-rate'),price=headline.querySelector('strong');
        headline.setAttribute('aria-live','polite');
        const period=document.createElement('span'),after=document.createElement('span');
        after.style.cssText='display:block;font-size:1rem;font-weight:650;line-height:1.4';
        headline.replaceChildren(price,period,after);
        const first=card.querySelector('li'),base=first.textContent;
        const editing=incoming.get('tier')===tier&&incoming.get('style')===url.searchParams.get('style');
        const n=editing?incoming.get('extras'):incoming.get(tier+'_extras');
        if(editing){
            const selected=incoming.get('learn');
            if(['weekly','upfront','call'].includes(selected)){
                toggle.checked=true;choice.value=selected;
            }
            if(incoming.get('guest')==='1')url.searchParams.set('guest','1');
            window.addEventListener('load',()=>card.scrollIntoView({block:'center'}),{once:true});
        }
        select.value=/^[1-4]$/.test(n)?n:'0';
        const update=()=>{
            const extras=Number(select.value),weekly=(tier==='voice'?75:125)+90*extras;
            const plan=toggle.checked?choice.value:'';
            choice.style.display=toggle.checked?'block':'none';choice.required=toggle.checked;
            if(!toggle.checked)choice.value='';
            if(plan)url.searchParams.set('learn',plan);else url.searchParams.delete('learn');
            if(plan==='call'&&editing&&incoming.get('call'))url.searchParams.set('call',incoming.get('call'));else url.searchParams.delete('call');
            if((editing||(!incoming.has('tier')&&tier==='local'))&&incoming.get('times'))url.searchParams.set('times',incoming.get('times').split(',').slice(0,1+extras).join(','));
            const once=plan==='upfront'?249:0,rate=plan==='call'?90:plan==='weekly'?30:0;
            cost.innerHTML=baseCost;
            if(extras)url.searchParams.set('extras',select.value);else url.searchParams.delete('extras');
            link.href=toggle.checked&&!plan?'#'+(tier==='local'?'face-to-face':tier==='voice'?'online':'zoom'):url.href;
            first.textContent=extras?base+' Plus '+extras+' × 45-minute extra PT session'+(extras>1?'s':'')+'.':base;
            price.textContent='A$'+(weekly+rate);
            period.textContent=plan?'/week for 12 weeks':' per week';
            after.textContent=once?'Plus A$249 once for Learn':'';
            const totals=card.querySelectorAll('.pt-cost strong');
            totals[0].textContent='A$'+(weekly+99+once+rate)+' initially';
            totals[1].textContent='A$'+(weekly*12+99+once+rate*12).toLocaleString('en-AU')+' minimum total';
            if(once)totals[0].nextSibling.textContent=' including week one and Learn';
        };
        select.onchange=toggle.onchange=choice.onchange=update;update();
    }
    function selectFromUrl() {
        const fragment = location.hash.slice(1);
        const offer = Object.hasOwn(aliases, fragment) ? aliases[fragment] : fragment;
        const selected = options.findIndex(option => option.dataset.offer === offer);
        const index = selected === -1 ? 0 : selected;
        const mode = options[index].dataset.offer === 'online' ? 'online' : 'pt';
        for (const part of document.querySelectorAll('[data-foundation]')) {
            part.hidden = part.dataset.foundation !== mode;
        }
        options.forEach((option, position) => {
            option.setAttribute('aria-current', String(position === index));
            panels[position].hidden = position !== index;
        });
        // The online label is hidden until the offer has been selected.
        if (fragment === 'online-foundation') document.getElementById('online-foundation').scrollIntoView();
    }

    picker.addEventListener('click', event => {
        const option = event.target.closest('[data-offer]');
        if (!option || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const target = option.getAttribute('href');
        if (location.hash !== target) history.pushState(null, '', target);
        selectFromUrl();
    });

    window.addEventListener('popstate', selectFromUrl);
    window.addEventListener('hashchange', selectFromUrl);
    selectFromUrl();
    document.documentElement.classList.add('packages-ready');
})();

// Keep the poster still for reduced motion and leave playback controls available.
const lectureClip = document.querySelector('.pt-mri video');
if (lectureClip && 'IntersectionObserver' in window) {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const visibility = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) lectureClip.pause();
        else if (!reducedMotion.matches) lectureClip.play().catch(() => {});
    });
    visibility.observe(lectureClip);
    reducedMotion.addEventListener('change', () => {
        if (reducedMotion.matches) lectureClip.pause();
    });
}
