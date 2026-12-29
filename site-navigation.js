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
        const books = [...nav.querySelectorAll('a[href]')].filter(link =>
            ['/book', '/tweed-south', '/book-now'].includes(new URL(link.href, location.origin).pathname.replace(/\.html$/, '')));
        const book = books.shift() || document.createElement('a');
        book.href = '/book-now';
        book.textContent = 'Book now';
        if (!book.parentNode) nav.append(book);
        books.forEach(link => link.remove());
        // Keep the same order as the Home menu, including on older cached pages.
        const levelUp = findDestination('/level-up') || document.createElement('a');
        levelUp.href = '/level-up';
        levelUp.textContent = 'Level Up Challenge';
        if (!levelUp.parentNode) nav.append(levelUp);
        const menuPaths = ['/bio', '/level-up', '/coaching', '/founders', '/clients', '/journey', '/', '/book-now', '/account'];
        for (const path of menuPaths) {
            const link = findDestination(path);
            if (link) nav.append(link);
        }
        const current = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
        const destination = ['/book', '/tweed-south', '/book-now'].includes(current) ? '/book-now'
            : current === '/plant-based-fitness' ? '/founders'
            : ['/fitness', '/fitness-coaching'].includes(current) ? '/coaching'
            : current === '/balance' ? '/' : current;
        for (const link of nav.querySelectorAll('a')) {
            if (new URL(link.href, location.origin).pathname.replace(/\.html$/, '') === destination) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        }
    }
    toggle.addEventListener('click', () => {
        drawer.showModal();
        drawer.scrollTop = 0;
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
