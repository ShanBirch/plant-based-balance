(() => {
    const picker = document.querySelector('.offer-picker');
    const options = Array.from(picker.querySelectorAll('[data-offer]'));
    const panels = options.map(option => document.getElementById(option.dataset.offer));
    const aliases = { 'zoom-pt': 'zoom', 'programming-nutrition': 'online', 'ongoing-coaching': 'online' };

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
    for(const link of document.querySelectorAll('#face-to-face .pt-sign, #zoom .pt-sign')){
        const url=new URL(link.href),tier=url.searchParams.get('tier');
        if(!['local','zoom'].includes(tier))continue;
        const card=link.closest('section');
        const label=document.createElement('label'),select=document.createElement('select');
        label.textContent='Extra 45-min PT sessions · A$90/week each';
        label.style.cssText='display:block;font-size:15px;line-height:1.4;margin-block:8px';
        select.style.cssText='display:block;min-height:46px;width:100%;font:inherit;font-size:16px;color:#382916;background:#fffaf2;border:1px solid #967241;border-radius:10px;padding-inline:8px;margin-top:6px';
        select.autocomplete='off';
        for(let i=0;i<=4;i++)select.add(new Option(i?'+'+i+' · '+(i+1)+' sessions/week':'None · 1 included',String(i)));
        label.append(select);card.querySelector('small').replaceWith(label);
        const first=card.querySelector('li'),base=first.textContent;
        const n=incoming.get(tier+'_extras');
        select.value=/^[1-4]$/.test(n)?n:'0';
        const update=()=>{
            const extras=Number(select.value),weekly=125+90*extras;
            if(extras)url.searchParams.set('extras',select.value);else url.searchParams.delete('extras');
            link.href=url.href;
            first.textContent=extras?(1+extras)+' × 45-minute '+(tier==='zoom'?'live Zoom':'in-person')+' PT sessions each week':base;
            card.querySelector('.pt-rate strong').textContent='A$'+weekly;
            const totals=card.querySelectorAll('.pt-cost strong');
            totals[0].textContent='A$'+(weekly+99)+' initially';
            totals[1].textContent='A$'+(weekly*12+99).toLocaleString('en-AU')+' minimum total';
        };
        select.onchange=update;update();
    }
    function selectFromUrl() {
        const fragment = location.hash.slice(1);
        const offer = Object.hasOwn(aliases, fragment) ? aliases[fragment] : fragment;
        const selected = options.findIndex(option => option.dataset.offer === offer);
        const index = selected === -1 ? 0 : selected;
        options.forEach((option, position) => {
            option.setAttribute('aria-current', String(position === index));
            panels[position].hidden = position !== index;
        });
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
