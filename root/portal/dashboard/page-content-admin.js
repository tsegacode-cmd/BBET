(function () {
    'use strict';

    const API = '/api/page-content';
    function apiUrl(path) {
        if (typeof window.rootAdminAPIPath === 'function') return window.rootAdminAPIPath(path);
        if (window.location.port === '3100') {
            return `${window.location.protocol}//${window.location.hostname}:3000${path}`;
        }
        return path;
    }

    const PAGE_OPTIONS = [
        ['home', 'Homepage'],
        ['bingo', 'Bingo'],
        ['speed-bingo', 'Speed Bingo'],
        ['spinwin', 'Spin Win'],
        ['spin-win-vr', 'Spin Win Virtual'],
        ['boom-mines', 'Boom Mines'],
        ['keshkesh', 'Kesh Kesh'],
        ['plinko', 'Plinko'],
        ['plinko-cup', 'Plinko Cup'],
        ['ptop-game', 'PTOP Game'],
        ['fast-keno', 'Fast Keno'],
        ['red-keno', 'Red Keno'],
        ['virtual-football', 'Virtual Football'],
        ['sport-prediction', 'Sport Prediction'],
        ['sportbet', 'Sport Bet'],
        ['virtual-casino', 'Virtual Casino'],
        ['virtual-sports', 'Virtual Sports'],
        ['virtuals', 'Virtual Games'],
        ['fund', 'Fund'],
        ['corepay', 'COREPAY'],
        ['manual-pay', 'Manual Pay'],
        ['lucky', 'Drink'],
        ['support-lucky', 'Lucky Support'],
        ['minesweeper', 'Minesweeper'],
        ['how-to-play', 'How to Play'],
        ['free-gift', 'Free Gift'],
        ['daily-gift', 'Daily Gift'],
        ['bingo-bonus', 'Bingo Bonus'],
        ['cashback-bonus', 'Cashback Bonus'],
        ['free-spin', 'Free Spin'],
        ['promo-code', 'Promo Code'],
        ['referral', 'Referral'],
        ['tournament', 'Tournament']
    ];
    const FEATURE_PAGES = [
        ['campaigns', 'Campaigns'],
        ['promotions', 'Promotions'],
        ['banner-slider', 'Banner Slider'],
        ['leaderboard', 'Leaderboard'],
        ['level-bingo', 'Level Bingo'],
        ['bonus', 'Bonus']
    ];
    const FONTS = ['inherit', 'Arial', 'Georgia', 'Tahoma', 'Trebuchet MS', 'Verdana', 'system-ui'];
    const ANIMATIONS = ['none', 'fade', 'slide', 'pulse', 'glow'];
    const labels = Object.fromEntries(PAGE_OPTIONS.concat(FEATURE_PAGES));
    let entries = [];
    let editingId = null;
    let selectedManager = null;

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function addStyles() {
        if (document.querySelector('link[data-page-content-admin-styles]')) return;
        const stylesheet = document.createElement('link');
        stylesheet.rel = 'stylesheet';
        stylesheet.href = '/public/css/page-content-admin.css?v=20261112183000';
        stylesheet.dataset.pageContentAdminStyles = 'true';
        document.head.appendChild(stylesheet);
    }

    function pageOptions(options, selected) {
        return options.map(([key, label]) =>
            `<option value="${key}"${key === selected ? ' selected' : ''}>${label}</option>`
        ).join('');
    }

    async function loadPageLabels(target) {
        try {
            const response = await fetch(apiUrl(`${API}/settings`), { credentials: 'include', cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.message || 'Could not load navigation labels.');
            }
            target.querySelector('[name="lucky_balance_label"]').value = result.data.lucky_balance_label || 'Bag and Drinking Money · የመጠጥ ቦርሳ እና ገንዘብ';
        } catch (error) {
            const statusElement = target.querySelector('.page-content-admin-label-status');
            if (statusElement) {
                statusElement.textContent = error.message;
                statusElement.classList.add('is-error');
            }
        }
    }

    async function savePageLabels(target) {
        const balanceInput = target.querySelector('[name="lucky_balance_label"]');
        const statusElement = target.querySelector('.page-content-admin-label-status');
        const payload = {
            lucky_balance_label: balanceInput.value.trim()
        };
        if (!payload.lucky_balance_label || payload.lucky_balance_label.length > 200) {
            statusElement.textContent = 'Enter a live banner title (1–200 characters).';
            statusElement.classList.add('is-error');
            return;
        }

        statusElement.textContent = 'Saving labels…';
        statusElement.classList.remove('is-error');
        try {
            const response = await fetch(apiUrl(`${API}/settings`), {
                method: 'PUT',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || 'Could not save labels.');
            notifyPageContentPublished();
            statusElement.textContent = 'Labels saved.';
        } catch (error) {
            statusElement.textContent = error.message;
            statusElement.classList.add('is-error');
        }
    }

    function renderManager(target, pageKey) {
        const idSuffix = target.id.replace(/[^a-z0-9]/gi, '');
        const fixedPage = pageKey || '';
        const pageControl = fixedPage
            ? `<input type="hidden" id="${idSuffix}Page" value="${fixedPage}">`
            : `<label>Page<select id="${idSuffix}Page" class="page-content-admin-input" required>${pageOptions(PAGE_OPTIONS, 'home')}</select></label>`;
        const labelSettings = fixedPage ? '' : `
            <section class="page-content-admin-card page-content-admin-labels">
                <h3>Bag and Drinking Money title</h3>
                <div class="page-content-admin-form">
                    <label>Lucky / Drink live banner title<input name="lucky_balance_label" class="page-content-admin-input" maxlength="200" value="Bag and Drinking Money · የመጠጥ ቦርሳ እና ገንዘብ"></label>
                    <div class="page-content-admin-actions page-content-admin-wide">
                        <button class="btn-primary" type="button" data-label-settings-save>Save labels</button>
                        <span class="page-content-admin-label-status" role="status" aria-live="polite"></span>
                    </div>
                </div>
            </section>`;
        target.innerHTML = `
            ${labelSettings}
            <section class="page-content-admin-card" data-manager="${escapeHtml(fixedPage || 'all')}">
                <h3>${fixedPage ? `Text settings · ${escapeHtml(labels[fixedPage])}` : 'Manage page text'}</h3>
                <form class="page-content-admin-form" id="${idSuffix}Form">
                    ${pageControl}
                    <label>Content type<select name="content_type" class="page-content-admin-input">
                        <option value="title">Title</option><option value="subtitle">Subtitle</option>
                        <option value="body">Body text</option><option value="button">Action button</option>
                    </select></label>
                    <label>Title<input name="title" class="page-content-admin-input" maxlength="200"></label>
                    <label>Subtitle<input name="subtitle" class="page-content-admin-input" maxlength="300"></label>
                    <label class="page-content-admin-wide">Body text<textarea name="body" class="page-content-admin-input" rows="3" maxlength="4000"></textarea></label>
                    <label>Button label<input name="button_text" class="page-content-admin-input" maxlength="100"></label>
                    <label>Button destination<input name="button_url" class="page-content-admin-input" maxlength="2048" placeholder="/index.html#/fund"></label>
                    <label>Text color<input name="text_color" class="page-content-admin-input page-content-admin-color" type="color" value="#ffffff"></label>
                    <label>Font family<select name="font_family" class="page-content-admin-input">${FONTS.map(font => `<option value="${font}">${font}</option>`).join('')}</select></label>
                    <label>Font size (px)<input name="font_size" class="page-content-admin-input" type="number" min="10" max="72" value="18"></label>
                    <label>Animation<select name="animation" class="page-content-admin-input">${ANIMATIONS.map(animation => `<option value="${animation}">${animation}</option>`).join('')}</select></label>
                    <label class="page-content-admin-check"><input name="bold" type="checkbox"> Bold</label>
                    <label class="page-content-admin-check"><input name="italic" type="checkbox"> Italic</label>
                    <label class="page-content-admin-check"><input name="three_d" type="checkbox"> 3D text</label>
                    <label>Display order<input name="sort_order" class="page-content-admin-input" type="number" min="0" max="10000" value="0"></label>
                    <label>Status<select name="status" class="page-content-admin-input"><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
                    <div class="page-content-admin-actions page-content-admin-wide">
                        <button class="btn-primary" type="submit">Save text</button>
                        <button class="btn-secondary" type="button" data-action="clear">Clear</button>
                        <span class="page-content-admin-status" role="status" aria-live="polite"></span>
                    </div>
                </form>
                <div class="page-content-admin-list" aria-live="polite"></div>
            </section>`;

        const form = target.querySelector('form');
        form.addEventListener('submit', event => saveEntry(event, target, fixedPage));
        form.querySelector('[data-action="clear"]').addEventListener('click', () => resetForm(target, fixedPage));
        const labelsSaveButton = target.querySelector('[data-label-settings-save]');
        if (labelsSaveButton) {
            labelsSaveButton.addEventListener('click', () => savePageLabels(target));
            loadPageLabels(target);
        }
        if (!selectedManager) selectedManager = target;
        drawList(target, fixedPage);
    }

    function status(target, message, error) {
        const element = target.querySelector('.page-content-admin-status');
        if (!element) return;
        element.textContent = message;
        element.classList.toggle('is-error', Boolean(error));
    }

    function notifyPageContentPublished() {
        try {
            localStorage.setItem('pageContentPublishedAt', String(Date.now()));
        } catch (error) {
            console.error('Could not notify open pages that homepage text changed:', error);
        }
        window.dispatchEvent(new Event('pageContentPublished'));
    }

    function readForm(form, fixedPage) {
        const data = new FormData(form);
        const pageInput = form.querySelector('[id$="Page"]');
        return {
            page_key: fixedPage || (pageInput && pageInput.value),
            content_type: data.get('content_type'),
            title: data.get('title') || '',
            subtitle: data.get('subtitle') || '',
            body: data.get('body') || '',
            button_text: data.get('button_text') || '',
            button_url: data.get('button_url') || '',
            text_color: data.get('text_color') || '#ffffff',
            font_family: data.get('font_family') || 'inherit',
            font_size: Number(data.get('font_size') || 18),
            bold: form.elements.bold.checked,
            italic: form.elements.italic.checked,
            animation: data.get('animation') || 'none',
            three_d: form.elements.three_d.checked,
            status: data.get('status') || 'active',
            sort_order: Number(data.get('sort_order') || 0)
        };
    }

    async function saveEntry(event, target, fixedPage) {
        event.preventDefault();
        const form = event.currentTarget;
        const payload = readForm(form, fixedPage);
        if (!payload.page_key) return status(target, 'Select a page.', true);
        if (payload.content_type === 'title' && !payload.title.trim()) return status(target, 'Enter a title.', true);
        if (payload.content_type === 'subtitle' && !payload.subtitle.trim()) return status(target, 'Enter a subtitle.', true);
        if (payload.content_type === 'body' && !payload.body.trim()) return status(target, 'Enter body text.', true);
        if (payload.content_type === 'button' && (!payload.button_text.trim() || !payload.button_url.trim())) {
            return status(target, 'Enter both a button label and destination.', true);
        }
        status(target, editingId ? 'Updating text…' : 'Saving text…');
        try {
            const response = await fetch(apiUrl(editingId ? `${API}/${editingId}` : API), {
                method: editingId ? 'PUT' : 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || 'Could not save this entry.');
            notifyPageContentPublished();
            status(target, editingId ? 'Text updated.' : 'Text saved.');
            editingId = null;
            resetForm(target, fixedPage, false);
            await loadEntries();
        } catch (error) {
            status(target, error.message, true);
        }
    }

    function resetForm(target, fixedPage, clearStatus = true) {
        const form = target.querySelector('form');
        if (form) form.reset();
        const pageInput = form && form.querySelector('[id$="Page"]');
        if (fixedPage && pageInput) pageInput.value = fixedPage;
        const color = form && form.querySelector('[name="text_color"]');
        if (color) color.value = '#ffffff';
        const size = form && form.querySelector('[name="font_size"]');
        if (size) size.value = '18';
        const order = form && form.querySelector('[name="sort_order"]');
        if (order) order.value = '0';
        editingId = null;
        if (clearStatus) status(target, '');
    }

    function drawList(target, fixedPage) {
        const list = target.querySelector('.page-content-admin-list');
        if (!list) return;
        const pageInput = target.querySelector('[id$="Page"]');
        const currentPage = fixedPage || (pageInput && pageInput.value) || '';
        const filtered = entries.filter(entry => !currentPage || entry.page_key === currentPage);
        if (!filtered.length) {
            list.innerHTML = '<p class="page-content-admin-empty">No text entries have been added for this page.</p>';
            return;
        }
        list.innerHTML = `<h4>Text settings list</h4>${filtered.map(entry => `
            <article class="page-content-admin-row" data-id="${entry.id}">
                <div>
                    <strong>${escapeHtml(labels[entry.page_key] || entry.page_key)} · ${escapeHtml(entry.content_type)}</strong>
                    <p>${escapeHtml(entry.title || entry.subtitle || entry.body || entry.button_text)}</p>
                    <small>${entry.status === 'active' ? 'Active' : 'Inactive'} · ${escapeHtml(entry.font_family)}, ${Number(entry.font_size)}px · ${escapeHtml(entry.animation)}${Number(entry.three_d) ? ' · 3D' : ''}</small>
                </div>
                <div class="page-content-admin-row-actions">
                    <button class="btn-small" type="button" data-row-action="edit">Edit</button>
                    <button class="btn-small" type="button" data-row-action="activate"${entry.status === 'active' ? ' disabled' : ''}>Activate</button>
                    <button class="btn-small" type="button" data-row-action="deactivate"${entry.status === 'inactive' ? ' disabled' : ''}>Deactivate</button>
                    <button class="btn-small" type="button" data-row-action="delete">Delete</button>
                </div>
            </article>`).join('')}`;
        list.querySelectorAll('.page-content-admin-row').forEach(row => {
            const id = Number(row.dataset.id);
            row.querySelector('[data-row-action="edit"]').addEventListener('click', () => editEntry(target, fixedPage, id));
            row.querySelector('[data-row-action="activate"]').addEventListener('click', () => setEntryStatus(target, id, 'active'));
            row.querySelector('[data-row-action="deactivate"]').addEventListener('click', () => setEntryStatus(target, id, 'inactive'));
            row.querySelector('[data-row-action="delete"]').addEventListener('click', () => deleteEntry(target, id));
        });
    }

    function editEntry(target, fixedPage, id) {
        const entry = entries.find(item => Number(item.id) === id);
        if (!entry) return;
        const form = target.querySelector('form');
        if (!form) return;
        editingId = id;
        Object.keys(entry).forEach(key => {
            const input = form.elements.namedItem(key);
            if (!input) return;
            if (input.type === 'checkbox') input.checked = Boolean(Number(entry[key]));
            else input.value = entry[key] == null ? '' : entry[key];
        });
        const pageInput = form.querySelector('[id$="Page"]');
        if (pageInput) pageInput.value = fixedPage || entry.page_key;
        status(target, `Editing ${entry.content_type} #${id}.`);
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async function setEntryStatus(target, id, value) {
        await mutateEntry(target, `${API}/${id}/status`, 'PATCH', { status: value });
    }

    async function deleteEntry(target, id) {
        if (!await confirmAction('Delete this text entry? This cannot be undone.', { confirmLabel: 'Delete' })) return;
        await mutateEntry(target, `${API}/${id}`, 'DELETE');
    }

    async function mutateEntry(target, url, method, body) {
        try {
            const response = await fetch(apiUrl(url), {
                method,
                credentials: 'include',
                headers: body ? { 'Content-Type': 'application/json' } : {},
                body: body ? JSON.stringify(body) : undefined
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || 'Could not update this entry.');
            notifyPageContentPublished();
            status(target, 'Text settings updated.');
            await loadEntries();
        } catch (error) {
            status(target, error.message, true);
        }
    }

    async function loadEntries() {
        try {
            const response = await fetch(apiUrl(`${API}/admin`), { credentials: 'include', cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.data)) {
                throw new Error(result.message || 'Could not load text settings.');
            }
            entries = result.data;
            document.querySelectorAll('[data-manager]').forEach(target => {
                const fixedPage = target.dataset.manager === 'all' ? '' : target.dataset.manager;
                drawList(target, fixedPage);
            });
        } catch (error) {
            document.querySelectorAll('[data-manager] .page-content-admin-list').forEach(list => {
                list.textContent = error.message;
            });
        }
    }

    function initialize() {
        addStyles();
        const main = document.getElementById('pageContentManager-main');
        if (main) renderManager(main, '');
        [
            ['campaigns-tab', 'campaigns'],
            ['promotions-tab', 'promotions'],
            ['leaderboard-tab', 'leaderboard'],
            ['banner-slider-tab', 'banner-slider'],
            ['bonus-overview-tab', 'bonus'],
            ['bonus-overview-tab', 'sport-prediction'],
            ['bonus-free-bonus-tab', 'free-gift'],
            ['bonus-referral-tab', 'referral'],
            ['bonus-free-spin-tab', 'free-spin'],
            ['bonus-daily-streak-tab', 'daily-gift'],
            ['bonus-bingo-bonus-tab', 'bingo-bonus'],
            ['bonus-promo-code-tab', 'promo-code'],
            ['bonus-cashback-tab', 'cashback-bonus'],
            ['bonus-level-bingo-tab', 'level-bingo']
        ].forEach(([targetId, pageKey]) => {
            const tab = document.getElementById(targetId);
            if (!tab) return;
            const target = document.createElement('div');
            target.id = `pageContentManager-${pageKey}`;
            tab.appendChild(target);
            renderManager(target, pageKey);
        });
        document.querySelectorAll('#pageContentManager-main select[id$="Page"]').forEach(select => {
            select.addEventListener('change', () => drawList(main, ''));
        });
        loadEntries();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize);
    else initialize();
})();
