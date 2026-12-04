(() => {
    'use strict';

    // Injected into the page's MAIN world at document_start, only while the extension is enabled
    // (registered by service-worker.js). `active` can also be switched live via 'cts:state'.
    if (window.__ctsProtection) return;
    Object.defineProperty(window, '__ctsProtection', { value: true });

    let active = true;
    document.addEventListener('cts:state', (e) => { active = e.detail === true; });

    const eventNames = [
        'visibilitychange', 'webkitvisibilitychange', 'mozvisibilitychange',
        'pagehide', 'pageshow', 'blur', 'focus', 'focusin', 'focusout',
        'mouseleave', 'mouseenter', 'mouseout', 'freeze', 'resume'
    ];
    const blockedNames = new Set(eventNames);

    // ---- State spoofing (falls back to the real value when disabled) -----
    const spoof = (obj, prop, fake) => {
        const desc = Object.getOwnPropertyDescriptor(obj, prop);
        if (!desc || !desc.get) return;
        const real = desc.get;
        try {
            Object.defineProperty(obj, prop, {
                get() { return active ? fake : real.call(this); },
                set() {},
                configurable: true,
                enumerable: desc.enumerable
            });
        } catch (_) { /* ignore */ }
    };
    spoof(Document.prototype, 'visibilityState', 'visible');
    spoof(Document.prototype, 'webkitVisibilityState', 'visible');
    spoof(Document.prototype, 'hidden', false);
    spoof(Document.prototype, 'webkitHidden', false);

    const realHasFocus = Document.prototype.hasFocus;
    Object.defineProperty(Document.prototype, 'hasFocus', {
        value: new Proxy(realHasFocus, {
            apply(target, receiver, args) {
                return active ? true : Reflect.apply(target, receiver, args);
            }
        }),
        configurable: true,
        writable: true
    });

    // ---- Event suppression ----------------------------------------------
    const isRoot = (t) =>
        t === window || t === document || t === document.documentElement || t === document.body;

    const shouldBlock = (e) => {
        if (!active || !blockedNames.has(e.type)) return false;
        const t = e.target;
        switch (e.type) {
            case 'mouseleave':
            case 'mouseenter':
            case 'mouseout':
                return isRoot(t) && !e.relatedTarget;
            case 'focusin':
            case 'focusout':
            case 'focus':
            case 'blur':
                return t === window || t === document;
            default:
                return true;
        }
    };

    const stopper = (e) => {
        if (shouldBlock(e)) e.stopImmediatePropagation();
    };
    for (const type of eventNames) {
        window.addEventListener(type, stopper, true);
        document.addEventListener(type, stopper, true);
    }

    // Inline handlers (window.onblur = ...). Stored when disabled, ignored while enabled.
    const handlerProps = [
        'onblur', 'onfocus', 'onvisibilitychange', 'onpagehide', 'onpageshow',
        'onfocusin', 'onfocusout', 'onmouseleave', 'onmouseenter', 'onwebkitvisibilitychange'
    ];
    for (const target of [window, document]) {
        for (const prop of handlerProps) {
            const desc = Object.getOwnPropertyDescriptor(target, prop) ||
                Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), prop) ||
                Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
            if (!desc || !desc.get || !desc.set) continue;
            try {
                Object.defineProperty(target, prop, {
                    get() { return active ? null : desc.get.call(this); },
                    set(v) { if (!active) desc.set.call(this, v); },
                    configurable: true
                });
            } catch (_) { /* ignore */ }
        }
    }
    // Inline handlers assigned while enabled still can't run: the capture-phase stopper
    // above halts the events before they reach the target's own handler.

    // Drop lifecycle listeners registered while enabled (never reach the page's code).
    const dropTypes = new Set([
        'visibilitychange', 'webkitvisibilitychange', 'mozvisibilitychange',
        'pagehide', 'pageshow', 'blur', 'focus', 'freeze', 'resume'
    ]);
    const original = EventTarget.prototype.addEventListener;
    Object.defineProperty(EventTarget.prototype, 'addEventListener', {
        value: new Proxy(original, {
            apply(target, receiver, args) {
                if (active && (receiver === window || receiver === document) &&
                    dropTypes.has(args[0])) {
                    return undefined;
                }
                return Reflect.apply(target, receiver, args);
            }
        }),
        configurable: true,
        writable: true
    });
})();
