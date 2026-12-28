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
