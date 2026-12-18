(() => {
    const showcase = document.querySelector('.character-showcase');
    if (!showcase || !('IntersectionObserver' in window)) return;

    const videos = [...showcase.querySelectorAll('video[data-src]')];
    const toggle = showcase.querySelector('.character-motion-toggle');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let paused = false;
    let inView = false;

    function update() {
        const shouldPlay = inView && !paused && !reducedMotion.matches && !document.hidden;
        toggle.hidden = reducedMotion.matches;
        toggle.textContent = paused ? 'Play animations' : 'Pause animations';

        videos.forEach(video => {
            if (shouldPlay) {
                if (!video.hasAttribute('src')) video.src = video.dataset.src;
                video.play().catch(() => {});
            } else {
                video.pause();
                if (reducedMotion.matches) video.hidden = true;
            }
        });
    }

    videos.forEach(video => {
        video.addEventListener('playing', () => {
            if (!reducedMotion.matches) video.hidden = false;
        });
        video.addEventListener('error', () => { video.hidden = true; });
    });

    toggle.addEventListener('click', () => {
        paused = !paused;
        update();
    });
    reducedMotion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);

    const observer = new IntersectionObserver(entries => {
        inView = entries.some(entry => entry.isIntersecting);
        update();
    });
    observer.observe(showcase.querySelector('.character-evolution-list'));
    update();
})();
