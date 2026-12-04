(() => {
    'use strict';

    // Injected into the page's MAIN world at document_start while the extension is enabled
    // (registered by service-worker.js). Leaves no page-visible fingerprint: no globals,
    // no DOM, native-looking functions, only properties that already exist.

    let active = true;

    const eventNames = [
        'visibilitychange', 'webkitvisibilitychange', 'mozvisibilitychange',
        'pagehide', 'pageshow', 'blur', 'focus', 'focusin', 'focusout',
        'mouseleave', 'mouseenter', 'mouseout', 'mouseover',
        'pointerleave', 'pointerenter', 'pointerout', 'pointerover',
        'freeze', 'resume'
    ];
    const blockedNames = new Set(eventNames);
    const dropTypes = new Set([
        'visibilitychange', 'webkitvisibilitychange', 'mozvisibilitychange',
        'pagehide', 'pageshow', 'blur', 'focus', 'freeze', 'resume'
    ]);
    const handlerProps = [
        'onblur', 'onfocus', 'onvisibilitychange', 'onpagehide', 'onpageshow',
        'onfocusin', 'onfocusout', 'onmouseleave', 'onmouseenter', 'onfreeze', 'onresume'
    ];

    // Shared across realms (WeakMap keys work for objects from any window).
    const nativeSrc = new WeakMap();
    const installed = new WeakSet();
    const origOf = new WeakMap();   // wrapper getter -> true native getter

    // Method-shorthand functions have no `prototype` and aren't constructors, like natives.
    const mk = (name, len, impl) => {
        const f = { [name](...a) { return impl.apply(this, a); } }[name];
        Object.defineProperty(f, 'length', { value: len, configurable: true });
        nativeSrc.set(f, `function ${name}() { [native code] }`);
        return f;
    };
    const redefine = (obj, prop, value) => {
        const d = Object.getOwnPropertyDescriptor(obj, prop);
        if (!d) return false;           // never add properties the browser doesn't have
        try { Object.defineProperty(obj, prop, { ...d, value }); return true; } catch (_) { return false; }
    };

    function install(win) {
        if (installed.has(win)) return;
        installed.add(win);
        const doc = win.document;
        const DocProto = win.Document.prototype;

        doc.addEventListener('x7f3a-sync', (e) => { active = e.detail === true; }, true);

        // ---- toString must not reveal our functions --------------------------------
        const realToString = win.Function.prototype.toString;
        const toStringProxy = new Proxy(realToString, {
            apply(target, receiver, args) {
                if (nativeSrc.has(receiver)) return nativeSrc.get(receiver);
                return Reflect.apply(target, receiver, args);
            }
        });
        Object.defineProperty(win.Function.prototype, 'toString', {
            value: toStringProxy, configurable: true, writable: true
        });
        nativeSrc.set(toStringProxy, 'function toString() { [native code] }');

        // ---- State spoofing ---------------------------------------------------------
        const realGetters = {};
        const spoof = (prop, fake) => {
            const desc = Object.getOwnPropertyDescriptor(DocProto, prop);
            if (!desc || !desc.get) return;
            // If another copy of this script already wrapped it, unwrap to the true native getter.
            const real = origOf.get(desc.get) || desc.get;
            realGetters[prop] = real;
            try {
                const g = mk(`get ${prop}`, 0, function () { return active ? fake : real.call(this); });
                origOf.set(g, real);
                Object.defineProperty(DocProto, prop, { ...desc, get: g });
            } catch (_) { /* ignore */ }
        };
        spoof('visibilityState', 'visible');
        spoof('hidden', false);
        spoof('webkitVisibilityState', 'visible');
        spoof('webkitHidden', false);
        spoof('wasDiscarded', false);

        const realHasFocus = DocProto.hasFocus;
        redefine(DocProto, 'hasFocus', mk('hasFocus', 0, function () {
            return active ? true : realHasFocus.call(this);
        }));

        const reallyHidden = () => {
            try { return realGetters.hidden.call(doc) === true; } catch (_) { return false; }
        };
        // Frames can be throttled (display:none / offscreen) even when the tab is visible.
        const isFrame = (() => { try { return win.top !== win; } catch (_) { return true; } })();

        // ---- Minimized window: Windows reports screen coords around -32000 ------------
        for (const prop of ['screenX', 'screenY', 'screenLeft', 'screenTop']) {
            const d = Object.getOwnPropertyDescriptor(win, prop) ||
                Object.getOwnPropertyDescriptor(Object.getPrototypeOf(win), prop);
            if (!d || !d.get) continue;
            const real = d.get;
            const owner = Object.getOwnPropertyDescriptor(win, prop) ? win : Object.getPrototypeOf(win);
            try {
                Object.defineProperty(owner, prop, {
                    ...d,
                    get: mk(`get ${prop}`, 0, function () {
                        const v = real.call(this);
                        return active && v <= -30000 ? 0 : v;
                    })
                });
            } catch (_) { /* ignore */ }
        }

        // ---- Performance timeline: hide VisibilityStateEntry ('visibility-state') ----
        const isVis = (e) => e && e.entryType === 'visibility-state';
        const filterList = (list) => (active ? list.filter((e) => !isVis(e)) : list);
        if (win.Performance) {
            const P = win.Performance.prototype;
            for (const m of ['getEntries', 'getEntriesByType', 'getEntriesByName']) {
                const real = P[m];
                if (typeof real !== 'function') continue;
                redefine(P, m, mk(m, real.length, function (...a) {
                    if (active && m === 'getEntriesByType' && a[0] === 'visibility-state') return [];
                    return filterList(real.apply(this, a));
                }));
            }
        }
        if (win.PerformanceObserver) {
            const PO = win.PerformanceObserver.prototype;
            const realObserve = PO.observe;
            redefine(PO, 'observe', mk('observe', 0, function (opts) {
                if (active && opts && typeof opts === 'object') {
                    if (opts.type === 'visibility-state') return undefined;
                    if (Array.isArray(opts.entryTypes)) {
                        const types = opts.entryTypes.filter((t) => t !== 'visibility-state');
                        return realObserve.call(this, { ...opts, entryTypes: types });
                    }
                }
                return realObserve.call(this, opts);
            }));
        }

        // ---- Unthrottled timers while the tab is truly hidden ----------------------
        let worker = null;
        let workerFailed = false;
        const pending = new Map();
        let seq = 1 << 30;
        const getWorker = () => {
            if (worker || workerFailed) return worker;
            try {
                const src = 'const t=new Map();onmessage=e=>{const[o,i,m,r]=e.data;' +
                    'if(o==="s"){t.set(i,[(r?setInterval:setTimeout)(()=>{postMessage(i);if(!r)t.delete(i)},m),r])}' +
                    'else{const x=t.get(i);if(x){(x[1]?clearInterval:clearTimeout)(x[0]);t.delete(i)}}}';
                worker = new win.Worker(win.URL.createObjectURL(new win.Blob([src], { type: 'text/javascript' })));
                worker.onmessage = (e) => {
                    const rec = pending.get(e.data);
                    if (!rec) return;
                    if (!rec.repeat) pending.delete(e.data);
                    try { rec.cb(...rec.args); } catch (err) { win.setTimeout(() => { throw err; }); }
                };
                worker.onerror = () => { workerFailed = true; worker = null; };
            } catch (_) { workerFailed = true; worker = null; }
            return worker;
        };
        const schedule = (cb, ms, args, repeat) => {
            const id = ++seq;
            pending.set(id, { cb, args, repeat });
            worker.postMessage(['s', id, Math.max(ms, 1), repeat]);
            return id;
        };
        const cancel = (id) => {
            if (!pending.has(id)) return false;
            pending.delete(id);
            if (worker) worker.postMessage(['c', id]);
            return true;
        };

        for (const [name, repeat] of [['setTimeout', false], ['setInterval', true]]) {
            const real = win[name];
            redefine(win, name, mk(name, 1, function (cb, ms, ...args) {
                const delay = Number(ms) || 0;
                if (active && typeof cb === 'function' && delay < 1000 && reallyHidden() && getWorker()) {
                    return schedule(cb, delay, args, repeat);
                }
                return real.call(this, cb, ms, ...args);
            }));
        }
        for (const name of ['clearTimeout', 'clearInterval']) {
            const real = win[name];
            redefine(win, name, mk(name, 0, function (id) {
                if (cancel(id)) return;
                return real.call(this, id);
            }));
        }

        const realRAF = win.requestAnimationFrame;
        const realCAF = win.cancelAnimationFrame;
        const rafState = new Map();
        redefine(win, 'requestAnimationFrame', mk('requestAnimationFrame', 1, function (cb) {
            if (!active || typeof cb !== 'function') return realRAF.call(this, cb);
            const state = { done: false };
            const run = (t) => {
                if (state.done) return;
                state.done = true;
                rafState.delete(id);
                cb(t);
            };
            const id = realRAF.call(this, run);
            rafState.set(id, state);
            if (reallyHidden() && getWorker()) {
                schedule(() => run(win.performance.now()), 16, [], false);
            } else if (isFrame && getWorker()) {
                // Hidden/offscreen iframe: real rAF may never fire. If it hasn't within ~40ms,
                // a worker tick runs the callback instead (first one wins).
                schedule(() => run(win.performance.now()), 40, [], false);
            }
            return id;
        }));

        // requestIdleCallback is also starved in background tabs / hidden frames.
        const realRIC = win.requestIdleCallback;
        const realCIC = win.cancelIdleCallback;
        if (typeof realRIC === 'function') {
            const ricState = new Map();
            redefine(win, 'requestIdleCallback', mk('requestIdleCallback', 1, function (cb, opts) {
                if (!active || typeof cb !== 'function' || !(reallyHidden() || isFrame) || !getWorker()) {
                    return realRIC.call(this, cb, opts);
                }
                const state = { done: false };
                const run = () => {
                    if (state.done) return;
                    state.done = true;
                    ricState.delete(id);
                    const start = win.performance.now();
                    cb({ didTimeout: false, timeRemaining: () => Math.max(0, 50 - (win.performance.now() - start)) });
                };
                const id = realRIC.call(this, run, opts);
                ricState.set(id, state);
                schedule(run, reallyHidden() ? 1 : 100, [], false);
                return id;
            }));
            if (typeof realCIC === 'function') {
                redefine(win, 'cancelIdleCallback', mk('cancelIdleCallback', 1, function (id) {
                    const s = ricState.get(id);
                    if (s) { s.done = true; ricState.delete(id); }
                    return realCIC.call(this, id);
                }));
            }
        }

        // ---- CSS :focus — Chrome stops matching it when the window loses focus -----------
        // Pages can test el.matches(':focus'). Report the active element as focused.
        const realMatches = win.Element.prototype.matches;
        const matchesFix = function (sel, ...rest) {
            if (active && typeof sel === 'string' && sel.trim() === ':focus' &&
                this === doc.activeElement && this !== doc.body && this !== doc.documentElement) {
                return true;
            }
            return realMatches.call(this, sel, ...rest);
        };
        redefine(win.Element.prototype, 'matches', mk('matches', 1, matchesFix));
        redefine(win.Element.prototype, 'webkitMatchesSelector', mk('webkitMatchesSelector', 1, matchesFix));

        // ---- Screen Wake Lock: Chrome releases it when the tab hides; hide that release ----
        if (win.WakeLockSentinel) {
            const WS = win.WakeLockSentinel.prototype;
            const manual = new WeakSet();
            const realRelease = WS.release;
            redefine(WS, 'release', mk('release', 0, function () {
                manual.add(this);
                return realRelease.call(this);
            }));
            const relDesc = Object.getOwnPropertyDescriptor(WS, 'released');
            if (relDesc && relDesc.get) {
                const realGet = relDesc.get;
                Object.defineProperty(WS, 'released', {
                    ...relDesc,
                    get: mk('get released', 0, function () {
                        const v = realGet.call(this);
                        return active && v && !manual.has(this) ? false : v;
                    })
                });
            }
            const realAddWL = win.EventTarget.prototype.addEventListener;
            // 'release' listeners on sentinels skip system (non-manual) releases while enabled.
            redefine(win.EventTarget.prototype, 'addEventListener', mk('addEventListener', 2, function (type, ...rest) {
                const self = this === undefined || this === null ? win : this;
                if (type === 'release' && self instanceof win.WakeLockSentinel && typeof rest[0] === 'function') {
                    const fn = rest[0];
                    rest[0] = function (...a) {
                        if (active && !manual.has(self)) return undefined;
                        return fn.apply(this, a);
                    };
                }
                return realAddWL.call(this, type, ...rest);
            }));
        }

        // ---- Other windows: window.open() results are patched before the page uses them ----
        const realOpen = win.open;
        redefine(win, 'open', mk('open', 0, function (...a) {
            const w = realOpen.apply(this === undefined || this === null ? win : this, a);
            try { if (w && !installed.has(w)) install(w); } catch (_) { /* cross-origin */ }
            return w;
        }));

        // ---- Frames inserted later: patch each as soon as it exists ------------------------
        const patchFrameEl = (el) => {
            try {
                if (el && /^(I?FRAME|OBJECT|EMBED)$/.test(el.tagName)) {
                    const w = el.contentWindow;     // our getter installs into it
                    void w;
                }
            } catch (_) { /* ignore */ }
        };
        try {
            const mo = new win.MutationObserver((records) => {
                for (const r of records) {
                    for (const n of r.addedNodes) {
                        patchFrameEl(n);
                        if (n.querySelectorAll) n.querySelectorAll('iframe,frame').forEach(patchFrameEl);
                    }
                }
            });
            mo.observe(doc, { childList: true, subtree: true });
        } catch (_) { /* ignore */ }
        redefine(win, 'cancelAnimationFrame', mk('cancelAnimationFrame', 1, function (id) {
            const state = rafState.get(id);
            if (state) { state.done = true; rafState.delete(id); }
            return realCAF.call(this, id);
        }));

        // ---- Event suppression -------------------------------------------------------
        const isRoot = (t) =>
            t === win || t === doc || t === doc.documentElement || t === doc.body;
        const shouldBlock = (e) => {
            if (!active || !blockedNames.has(e.type)) return false;
            const t = e.target;
            switch (e.type) {
                case 'mouseleave': case 'mouseenter': case 'mouseout': case 'mouseover':
                case 'pointerleave': case 'pointerenter': case 'pointerout': case 'pointerover':
                    return isRoot(t) && !e.relatedTarget;
                case 'focusin': case 'focusout': case 'focus': case 'blur':
                    return t === win || t === doc;
                default:
                    return true;
            }
        };
        const stopper = (e) => { if (shouldBlock(e)) e.stopImmediatePropagation(); };
        for (const type of eventNames) {
            win.addEventListener(type, stopper, true);
            doc.addEventListener(type, stopper, true);
        }

        // Inline handlers keep a faithful descriptor shape; events never reach them.
        for (const target of [win, doc]) {
            for (const prop of handlerProps) {
                let owner = target;
                let desc;
                while (owner && !(desc = Object.getOwnPropertyDescriptor(owner, prop))) {
                    owner = Object.getPrototypeOf(owner);
                }
                if (!desc || !desc.get || !desc.set) continue;
                try {
                    Object.defineProperty(owner, prop, {
                        ...desc,
                        get: mk(`get ${prop}`, 0, function () { return desc.get.call(this); }),
                        set: mk(`set ${prop}`, 1, function (v) { return desc.set.call(this, v); })
                    });
                } catch (_) { /* ignore */ }
            }
        }

        const realAdd = win.EventTarget.prototype.addEventListener;
        redefine(win.EventTarget.prototype, 'addEventListener', mk('addEventListener', 2, function (type, ...rest) {
            const self = this === undefined || this === null ? win : this;
            if (active && (self === win || self === doc) && dropTypes.has(type)) return undefined;
            return realAdd.call(this, type, ...rest);
        }));

        // ---- Same-origin iframes: patch the child realm before the page can read it ----
        for (const prop of ['contentWindow', 'contentDocument']) {
            const proto = win.HTMLIFrameElement && win.HTMLIFrameElement.prototype;
            const desc = proto && Object.getOwnPropertyDescriptor(proto, prop);
            if (!desc || !desc.get) continue;
            const real = desc.get;
            try {
                Object.defineProperty(proto, prop, {
                    ...desc,
                    get: mk(`get ${prop}`, 0, function () {
                        const v = real.call(this);
                        try {
                            const w = prop === 'contentWindow' ? v : v && v.defaultView;
                            if (w && !installed.has(w)) install(w);
                        } catch (_) { /* cross-origin: its own injected copy handles it */ }
                        return v;
                    })
                });
            } catch (_) { /* ignore */ }
        }
    }

    install(window);
})();
