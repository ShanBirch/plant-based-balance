(() => {
    const assets = '/vendor/balance-pdf-6.5.438/';
    let libraryPromise;
    const loadLibrary = () => libraryPromise || (libraryPromise = import(assets + 'pdf.min.mjs').catch(error => {
        libraryPromise = null;
        throw error;
    }));
    window.openBalancePdf = async function(blob, filename) {
        const dlg = document.createElement('dialog');
        dlg.setAttribute('aria-label', filename);
        dlg.style.cssText = 'width:min(94vw,960px);max-height:90dvh;margin:auto;padding:0;border:1px solid #b78a2e;border-radius:14px;background:#fff8e7;color:#30250f;-webkit-text-fill-color:#30250f;overflow:auto;box-sizing:border-box';
        dlg.innerHTML = '<div style="position:sticky;top:0;z-index:1;background:#fff8e7;padding:10px;display:flex;flex-wrap:wrap;align-items:center;gap:8px;border-bottom:1px solid #b78a2e"><strong data-name style="flex:1 1 160px;overflow-wrap:anywhere"></strong><button type="button" data-save>Save PDF</button><button type="button" data-close>Close</button></div><div style="display:flex;justify-content:center;gap:12px;align-items:center;padding:8px"><button type="button" data-prev disabled aria-label="Previous PDF page">Previous</button><span data-status role="status" aria-live="polite">Opening PDF…</span><button type="button" data-next disabled aria-label="Next PDF page">Next</button></div><canvas style="display:block;width:100%;height:auto;background:white" role="img" hidden></canvas>';
        const $ = q => dlg.querySelector(q);
        $('[data-name]').textContent = filename;
        for (const btn of dlg.querySelectorAll('button')) btn.style.cssText = 'min-height:44px;padding:0 10px;border:1px solid #a78546;border-radius:9px;background:#f2d791;color:#30250f;font-weight:700';
        const file = new File([blob], filename, { type:'application/pdf' });
        const objectUrl = URL.createObjectURL(blob);
        let task, rendered, dead = false, busy = false, selected = 1;
        const cleanup = () => {
            if (dead) return;
            dead = true;
            task?.destroy().catch(() => {});
            URL.revokeObjectURL(objectUrl);
            window.removeEventListener('pagehide', cleanup);
            dlg.remove();
        };
        window.addEventListener('pagehide', cleanup, { once:true });
        dlg.addEventListener('close', cleanup, { once:true });
        $('[data-close]').onclick = () => dlg.close();
        $('[data-save]').onclick = async () => {
            if (navigator.canShare?.({files:[file]})) {
                try { await navigator.share({files:[file], title:filename}); }
                catch (error) { if(error.name!=='AbortError') $('[data-status]').textContent = 'Could not open the save menu.'; }
                return;
            }
            const a = document.createElement('a'); a.href = objectUrl; a.download = filename; dlg.append(a); a.click(); a.remove();
        };
        document.body.append(dlg);
        dlg.showModal();
        const canvas = $('canvas'), status = $('[data-status]');
        const prev = $('[data-prev]'), next = $('[data-next]');
        async function page(number) {
            if (dead || busy || !rendered || number<1 || number>rendered.numPages) return;
            busy = true; prev.disabled = next.disabled = true;
            try {
                const p = await rendered.getPage(number);
                if (dead) return;
                const raw = p.getViewport({scale:1});
                const viewport = p.getViewport({scale:Math.min(1500/raw.width, 2160/raw.height, 2.2)});
                canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
                await p.render({ canvas, viewport }).promise;
                if (dead) return;
                selected = number; canvas.hidden = false;
                canvas.setAttribute('aria-label','PDF page ' + number + ' of ' + rendered.numPages);
                status.textContent = 'Page ' + number + ' of ' + rendered.numPages;
            } catch { if (!dead) status.textContent = 'Could not display this page. Try Save PDF.'; }
            finally { busy = false; if (!dead) { prev.disabled = selected<=1; next.disabled = selected>=rendered.numPages; } }
        }
        prev.onclick = () => page(selected - 1); next.onclick = () => page(selected + 1);
        try {
            const lib = await loadLibrary(); if (dead) return;
            lib.GlobalWorkerOptions.workerSrc = assets + 'pdf.worker.min.mjs';
            lib.GlobalWorkerOptions.rendererSrc = assets + 'pdf.renderer.min.mjs';
            task = lib.getDocument({data:new Uint8Array(await blob.arrayBuffer()), isEvalSupported:false,
                useWasm:false, cMapUrl:assets+'cmaps/', cMapPacked:true, standardFontDataUrl:assets+'standard_fonts/',
                isOffscreenCanvasSupported:false, isImageDecoderSupported:false});
            rendered = await task.promise;
            await page(1);
        } catch { if (!dead) status.textContent = 'Could not display this PDF. Try Save PDF.'; }
    };
})();
