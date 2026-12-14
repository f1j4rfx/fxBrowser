// ==UserScript==
// @name         Edit Element (Click to Edit)
// @namespace    element_editor_wrap
// @version      1.4
// @description  Click any element to edit HTML. Links won't navigate. Textarea wraps text.
// @match        *://*/*
// @grant        GM_addStyle
// @run-at       document-end
// @transient
// ==/UserScript==
(function() {
  'use strict';
    let editMode = false;
    let currentHover = null;

    GM_addStyle(`
        #edit-tool-toggle {
            position: fixed; bottom: 20px; right: 20px;
            width: 50px; height: 50px; border-radius: 50%;
            background: #2a7ab0; color: white; border: none;
            box-shadow: 0 2px 10px rgba(0,0,0,0.3); font-size: 24px;
            cursor: pointer; z-index: 9999999;
            display: flex; align-items: center; justify-content: center;
            user-select: none; transition: all 0.3s ease;
        }
        #edit-tool-toggle:hover { transform: scale(1.1); }
        #edit-tool-toggle.active {
            background: #28a745;
            box-shadow: 0 0 15px rgba(40,167,69,0.6);
        }
        #edit-tool-toggle .tooltip {
            position: absolute; right: 60px;
            background: rgba(0,0,0,0.85); color: white;
            padding: 5px 10px; border-radius: 4px; font-size: 13px;
            white-space: nowrap; opacity: 0; transition: 0.2s;
            pointer-events: none;
        }
        #edit-tool-toggle:hover .tooltip { opacity: 1; }
        .edit-mode-highlight {
            outline: 2px dashed #28a745 !important;
            outline-offset: 2px !important;
            background: rgba(40,167,69,0.1) !important;
        }
        body.edit-on, body.edit-on * { cursor: crosshair !important; }
    `);

    // --- Toggle button ---
    const btn = document.createElement('button');
    btn.id = 'edit-tool-toggle';
    btn.innerHTML = '✎<span class="tooltip">Edit OFF</span>';
    document.body.appendChild(btn);

    function updateUI() {
        const tip = btn.querySelector('.tooltip');
        if (editMode) {
            btn.classList.add('active');
            tip.textContent = 'Click element · ESC cancel';
            document.body.classList.add('edit-on');
        } else {
            btn.classList.remove('active');
            tip.textContent = 'Edit OFF';
            document.body.classList.remove('edit-on');
            clearHover();
        }
    }

    function toggle(e) {
        if (e) { e.stopPropagation(); e.preventDefault(); }
        editMode = !editMode;
        updateUI();
    }
        btn.addEventListener('click', toggle);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && editMode) toggle();
    });

    // --- Hover highlight ---
    function clearHover() {
        if (currentHover) {
            currentHover.classList.remove('edit-mode-highlight');
            currentHover = null;
        }
    }
    document.addEventListener('mouseover', e => {
        if (!editMode || e.target === btn || btn.contains(e.target)) return;
        clearHover();
        currentHover = e.target;
        currentHover.classList.add('edit-mode-highlight');
    });
    

    // --- Capture-phase click handler (blocks links + opens editor) ---
    document.addEventListener('click', function(e) {
        if (e.target === btn || btn.contains(e.target)) return;
        if (!editMode) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const target = e.target;
        if (target === document.body || target === document.documentElement) {
            alert('Click a child element, not the whole page.');
            return;
        }

        editMode = false;
        updateUI();
        openEditor(target);
    }, true);

    // Block middle-click / ctrl-click new tabs
    document.addEventListener('auxclick', e => {
        if (editMode && !(e.target === btn || btn.contains(e.target))) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
        }
    }, true);

        // --- Editor popup (callable from anywhere, onClose fired on dismiss) ---
    function showEditor(el, onClose) {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed; inset: 0;
            background: rgba(0,0,0,0.5); z-index: 9999998;
            display: flex; justify-content: center; align-items: center;
            backdrop-filter: blur(3px);
        `;
        const box = document.createElement('div');
        box.style.cssText = `
            background: #fff; border-radius: 10px; padding: 20px;
            width: 85%; max-width: 700px; max-height: 90vh;
            display: flex; flex-direction: column;
            box-shadow: 0 10px 40px rgba(0,0,0,0.3);
        `;

                const tag = el.tagName.toLowerCase();
        const id = el.id ? '#' + el.id : '';
        // SVG elements expose className as SVGAnimatedString, not a string.
        let rawCls = '';
        if (typeof el.className === 'string') {
            rawCls = el.className;
        } else if (el.className && typeof el.className.baseVal === 'string') {
            rawCls = el.className.baseVal;
        }
        const firstTwo = rawCls.trim().split(/\s+/).filter(Boolean).slice(0, 2);
        const cls = firstTwo.length ? '.' + firstTwo.join('.') : '';

        const meta = document.createElement('div');
        meta.style.cssText = 'font:12px monospace; color:#666; margin-bottom:8px;';
        meta.textContent = `<${tag}>${id}${cls}`;

        const title = document.createElement('div');
        title.style.cssText = 'font-weight:700; margin-bottom:10px;';
        title.textContent = 'Edit HTML (innerHTML):';

        const ta = document.createElement('textarea');
        ta.spellcheck = false;
        // ✅ THE FIX: wrap lines + preserve breaks/indentation
        ta.style.cssText = `
            width: 100%; height: 350px; padding: 10px;
            font: 13px Consolas, Monaco, monospace;
            border: 1px solid #ccc; border-radius: 6px;
            resize: vertical; box-sizing: border-box;
            /* ↓↓↓ THESE 3 LINES ENABLE PROPER WRAPPING ↓↓↓ */
            white-space: pre-wrap;    /* wrap long lines + keep your line breaks */
            overflow-wrap: break-word;/* wrap very long words/URLs too */
            word-break: break-word;   /* extra safety for edge cases */
        `;
        ta.value = el.innerHTML;

        const row = document.createElement('div');
        row.style.cssText = 'display:flex; gap:10px; margin-top:15px; justify-content:flex-end;';

        const up = document.createElement('button');
        up.textContent = '⬆ Parent';
        up.style.cssText = 'padding:8px 14px; border:1px solid #ccc; border-radius:5px; background:#f5f5f5; cursor:pointer; margin-right:auto;';
        up.onclick = () => {
            if (el.parentElement && el.parentElement !== document.body) {
                overlay.remove();
                openEditor(el.parentElement);
            }
        };

        const cancel = document.createElement('button');
        cancel.textContent = 'Cancel';
        cancel.style.cssText = 'padding:8px 20px; border:none; border-radius:5px; background:#6c757d; color:#fff; cursor:pointer;';

        const apply = document.createElement('button');
        apply.textContent = '✓ Apply';
        apply.style.cssText = 'padding:8px 20px; border:none; border-radius:5px; background:#28a745; color:#fff; cursor:pointer; font-weight:700;';

        row.append(up, cancel, apply);
        box.append(meta, title, ta, row);
        overlay.append(box);
                document.body.append(overlay);
        ta.focus();

        const close = () => {
            overlay.remove();
            if (typeof onClose === 'function') {
                try { onClose(); } catch (e) {}
            }
        };
        cancel.onclick = close;
        apply.onclick = () => { el.innerHTML = ta.value; close(); };
        overlay.onclick = e => { if (e.target === overlay) close(); };

        const esc = e => {
            if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); }
        };
        document.addEventListener('keydown', esc);
    }

        // Thin wrapper kept for the click-handler call site.
    function openEditor(el) {
        showEditor(el, null);
    }

    updateUI();
})();
