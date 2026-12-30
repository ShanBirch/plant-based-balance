// Optional English recognition for WebViews without on-device Web Speech.
// The worker downloads model data and caches it in IndexedDB. Only PCM from
// the selected system input is passed to the in-process recognizer.
let engine;
let scriptReady;
function loadScript() {
    if (!scriptReady) scriptReady = new Promise((resolve,reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js';
        script.integrity = 'sha384-nqyY8clHf93uBYFkgkACShMTuvE3U57yXSJaf0Ws+XgzcoUe6OB/1BiOfHqKOWeg';
        script.crossOrigin = 'anonymous';
        script.referrerPolicy = 'no-referrer';
        script.onload = resolve;
        script.onerror = () => { scriptReady = null; reject(new Error('Speech library unavailable')); };
        document.head.append(script);
    });
    return scriptReady;
}

export async function loadPhoneSpeech() {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) throw new Error('No microphone API');
    await loadScript();
    if (!engine) engine = new Promise((resolve,reject) => {
        // Apache 2.0 Vosk small US English model, distributed by vosk-browser.
        const model = new window.Vosk.Model('https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz', -1);
        let finished = false;
        const timer = setTimeout(fail, 120000);
        function fail() {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            model.terminate();
            reject(new Error('Offline model unavailable'));
        }
        model.on('error',fail);
        model.on('load',event => {
            if (!event.result) return fail();
            if (finished) return;
            clearTimeout(timer);
            finished = true;
            resolve(model);
        });
    }).catch(error => { engine = null; throw error; });
    const model = await engine;
    return class PhoneSpeech {
        get processLocally() { return true; }
        set processLocally(value) { if (!value) throw new Error('Local input only'); }
        abort() {
            this.closed = true;
            this.stream?.getTracks().forEach(t=>t.stop());
            if (this.node) {
                this.node.onaudioprocess = null;
                this.node.disconnect();
            }
            this.source?.disconnect();
            this.decoder?.remove();
            this.decoder = null;
            this.context?.close().catch(()=>{});
        }
        async start() {
            try {
                // No Bluetooth device ID is required or retained. Reacquire the
                // current Android default each turn, including after unplugging.
                const stream = await navigator.mediaDevices.getUserMedia({
                    audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},
                    video:false
                });
                if (this.closed) { stream.getTracks().forEach(t=>t.stop()); return; }
                this.stream = stream;
                const track = stream.getAudioTracks()[0];
                track.onended = () => { if (!this.closed) this.onerror({error:'audio-capture'}); };
                const context = this.context = new AudioContext({sampleRate:16000});
                await context.resume();
                if (this.closed) return;
                const decoder = this.decoder = new model.KaldiRecognizer(context.sampleRate);
                decoder.on('partialresult', message => {
                    if (!this.closed && message.result?.partial) this.onspeechstart();
                });
                decoder.on('result',message => {
                    if (this.closed) return;
                    const transcript = message.result?.text?.trim();
                    if (!transcript) { this.onspeechend(); return; }
                    this.onspeechend();
                    this.onresult({results:[Object.assign([{transcript}],{isFinal:true})]});
                });
                // The worklet never plays the microphone back to the speaker.
                const url = URL.createObjectURL(new Blob([processorSource],{type:'application/javascript'}));
                try { await context.audioWorklet.addModule(url); }
                finally { URL.revokeObjectURL(url); }
                if (this.closed) return;
                this.node = new AudioWorkletNode(context,'balance-mono-input');
                this.node.port.onmessage = e => {
                    if (!this.closed) decoder.acceptWaveformFloat(e.data,context.sampleRate);
                };
                this.source = context.createMediaStreamSource(stream);
                this.source.connect(this.node);
                this.node.connect(context.destination);
                this.onstart();
            } catch (error) {
                if (!this.closed) this.onerror({error:error.name==='NotAllowedError'?'not-allowed':'audio-capture'});
            }
        }
    };
}

const processorSource = `
class BalanceMonoInput extends AudioWorkletProcessor {
    constructor() {
        super();
        this.chunk = new Float32Array(2048);
        this.length = 0;
    }
    process(inputs) {
        const samples = inputs[0]?.[0];
        if (!samples) return true;
        for (const value of samples) {
            this.chunk[this.length++] = value;
            if (this.length === this.chunk.length) {
                this.port.postMessage(this.chunk);
                this.length = 0;
            }
        }
        return true;
    }
}
registerProcessor('balance-mono-input', BalanceMonoInput);
`;
