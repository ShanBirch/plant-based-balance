(() => {
    const picker = document.querySelector('.offer-picker');
    const options = Array.from(picker.querySelectorAll('[data-offer]'));
    const panels = options.map(option => document.getElementById(option.dataset.offer));
    const aliases = { 'zoom-pt': 'zoom', 'programming-nutrition': 'online', 'ongoing-coaching': 'online' };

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
