(() => {
    const toggle = document.querySelector('.balance-menu-toggle');
    const drawer = document.querySelector('.balance-menu-drawer');
    if (!toggle || !drawer) return;
    // Keep older cached pages connected to newly available public destinations.
    const nav = drawer.querySelector('nav');
    const findDestination = (pathname) => Array.from(nav?.querySelectorAll('a[href]') || []).find(link => new URL(link.href, location.origin).pathname.replace(/\.html$/, '') === pathname);
    if (nav) {
        const challenge = findDestination('/plant-based-challenge');
        if (challenge) challenge.remove();
        const coaching = findDestination('/coaching');
        if (coaching) coaching.textContent = 'Coaching';
        const story = findDestination('/journey');
        if (story) story.textContent = "Shannon's Story";
        const book = findDestination('/book');
        if (book) {
            const url = new URL(book.href, location.origin);
            if (url.searchParams.get('source') === 'plant_based_challenge') url.searchParams.delete('source');
            book.href = url.pathname + url.search;
            book.textContent = 'Book a call';
        }
        if (!findDestination('/tweed-south')) {
            const session = document.createElement('a');
            session.href = '/tweed-south';
            session.textContent = 'Book a session';
            if (book) book.after(session);
            else nav.append(session);
        }
        const current = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
        const destination = current === '/plant-based-fitness' ? '/founders'
            : ['/fitness', '/fitness-coaching'].includes(current) ? '/coaching'
            : current === '/balance' ? '/' : current;
        for (const link of nav.querySelectorAll('a')) {
            if (new URL(link.href, location.origin).pathname.replace(/\.html$/, '') === destination) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        }
    }
    toggle.addEventListener('click', () => {
        drawer.showModal();
        toggle.setAttribute('aria-expanded', 'true');
    });
    drawer.querySelector('.balance-menu-close').addEventListener('click', () => drawer.close());
    drawer.addEventListener('click', (event) => {
        const bounds = drawer.getBoundingClientRect();
        if (event.target === drawer && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) drawer.close();
        if (event.target.closest('a')) drawer.close();
    });
    drawer.addEventListener('close', () => {
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus({ preventScroll: true });
    });
    window.addEventListener('pageshow', (event) => { if (event.persisted && drawer.open) drawer.close(); });
})();
