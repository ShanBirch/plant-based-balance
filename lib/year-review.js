// The private bucket grants read access only to the signed-in recipient.
(() => {
    const host = document.getElementById('year-review');
    if (!host) return;
    let modal, generation = 0;

    function reset() {
        generation++;
        modal?.close();
        modal?.remove();
        modal = null;
        host.replaceChildren();
    }

    function show(html, title) {
        const dialog = document.createElement('dialog');
        modal = dialog;
        dialog.setAttribute('aria-label', title);
        dialog.style.cssText = 'position:fixed;inset:0;margin:0;border:none;padding:0;width:100%;height:100%;max-width:none;max-height:none;background:#16102c;overflow:hidden';
        const frame = document.createElement('iframe');
        frame.title = title;
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
        // Keep the slideshow in an opaque origin without access to app data.
        const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'">`;
        frame.srcdoc = html.replace(/<html[^>]*>/i, tag => tag + policy)
            .replace('<button id=replay>', `<button onclick="parent.postMessage('year-review-home','*')">Back to home</button><button id=replay>`);
        const home = event => {
            if (event.source === frame.contentWindow && event.data === 'year-review-home') dialog.close();
        };
        window.addEventListener('message', home);
        dialog.onclose = () => {
            window.removeEventListener('message', home);
            dialog.remove();
            if (modal === dialog) modal = null;
        };
        dialog.append(frame);
        document.body.append(dialog);
        dialog.showModal();
        frame.focus();
    }

    async function refresh() {
        reset();
        const version = generation;
        const client = window.supabaseClient;
        const id = (await client.auth.getSession()).data?.session?.user?.id;
        if (!id || version !== generation || (window.currentUser?.id && window.currentUser.id !== id)) return;
        const storage = client.storage.from('private-year-reviews');
        const { data } = await storage.list(id, { sortBy: { column: 'name', order: 'desc' } });
        const file = data?.find(item => /^\d{4}\.bin$/.test(item.name));
        if (!file || version !== generation) return;
        const card = document.createElement('button');
        const title = 'Your ' + file.name.slice(0, 4) + ' Year Wrapped';
        card.type = 'button';
        card.style.cssText = 'display:block;margin:0 25px 14px;width:calc(100% - 50px);padding:22px;border:0;border-radius:20px;background:linear-gradient(125deg,#191031,#52248e);color:white;-webkit-text-fill-color:white;font:800 20px system-ui;cursor:pointer';
        card.textContent = '▶  ' + title;
        card.onclick = async () => {
            card.disabled = true;
            card.textContent = 'Opening your year…';
            try {
                const { data: blob } = await storage.download(id + '/' + file.name);
                const html = await blob.text();
                if (version !== generation || !html.includes('<button id=replay>')) throw Error();
                show(html, title);
                card.textContent = '▶  ' + title;
            } catch {
                card.textContent = 'Couldn’t open your year. Tap to retry';
            } finally {
                card.disabled = false;
            }
        };
        host.replaceChildren(card);
    }

    function init() {
        if (!window.supabaseClient?.auth) return setTimeout(init, 500);
        window.supabaseClient.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_OUT') reset();
            if (event === 'SIGNED_IN' && !modal) setTimeout(() => refresh().catch(reset), 0);
        });
        refresh().catch(reset);
    }
    init();
})();
