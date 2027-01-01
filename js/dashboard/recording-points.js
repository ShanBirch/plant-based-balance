/** Bind only after a chart renders. Replacing its SVG also releases its selection. */
function bindRecordingPoints(container, describe) {
    const svg = container.querySelector('circle[data-record]')?.ownerSVGElement;
    if (!svg) return;
    const dots = Array.from(svg.querySelectorAll('circle[data-record]'));
    const output = document.createElement('div');
    output.setAttribute('role', 'status');
    output.style.cssText = 'margin:6px 0 12px;padding:9px 6px;border-radius:10px;background:var(--pbb-insights-soft-bg,rgba(128,128,128,.12));color:var(--text-main);-webkit-text-fill-color:currentColor;text-align:center;font-size:.82rem;font-weight:650;line-height:1.45';
    output.style.scrollMarginBottom = 'max(36px, env(safe-area-inset-bottom, 0px))';
    svg.after(output);
    svg.setAttribute('role', 'group');
    const ring = document.createElementNS(svg.namespaceURI, 'circle');
    ring.setAttribute('r', 9);
    ring.setAttribute('fill', 'none');
    ring.setAttribute('stroke', 'var(--text-main, currentColor)');
    ring.setAttribute('stroke-width', 2);
    ring.style.pointerEvents = 'none';
    const formatDate = key => new Date(String(key).slice(0, 10) + 'T12:00:00')
        .toLocaleDateString('en-AU', { weekday:'short', day:'numeric', month:'short', year:'numeric' });

    let selected;
    function select(dot) {
        selected?.setAttribute('aria-pressed', 'false');
        selected = dot;
        if (!dot) {
            ring.remove();
            output.textContent = 'Tap a point to see the recording';
            return;
        }
        dot.setAttribute('aria-pressed', 'true');
        ring.setAttribute('cx', dot.getAttribute('cx'));
        ring.setAttribute('cy', dot.getAttribute('cy'));
        svg.append(ring);
        output.textContent = dot.getAttribute('aria-label');
        output.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    select(null);
    dots.forEach(dot => {
        dot.setAttribute('tabindex', '0');
        dot.setAttribute('role', 'button');
        dot.setAttribute('aria-pressed', 'false');
        dot.setAttribute('aria-label', describe(Number(dot.dataset.record), formatDate));
        dot.style.cursor = 'pointer';
        dot.addEventListener('keydown', event => {
            if (event.key === 'Escape') select(null);
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                select(dot);
            }
        });
    });
    // Measure in screen pixels so small phones have the same tap tolerance.
    svg.addEventListener('click', event => {
        let nearest = null;
        let distance = 24;
        for (const dot of dots) {
            if (dot === event.target) { nearest = dot; break; }
            const box = dot.getBoundingClientRect();
            const delta = Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2);
            if (delta < distance) {
                nearest = dot;
                distance = delta;
            }
        }
        select(nearest);
    });
}
