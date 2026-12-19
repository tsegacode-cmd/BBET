(function () {
    'use strict';

    const apiBase = window.location.port === '3100'
        ? `${window.location.protocol}//${window.location.hostname}:3000`
        : '';
    const products = [];
    let partners = [];

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[character]);
    }

    function money(value) {
        return `${(Number(value) || 0).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        })} ETB`;
    }

    async function request(path, options) {
        const requestOptions = options || {};
        const response = await fetch(`${apiBase}${path}`, Object.assign({}, requestOptions, {
            credentials: 'include',
            cache: 'no-store',
            headers: Object.assign({ Accept: 'application/json' }, requestOptions.headers)
        }));
        let result;
        try {
            result = await response.json();
        } catch (error) {
            throw new Error('The provider API returned an unreadable response.');
        }
        if (!response.ok || !result.success || result.ok === false) {
            throw new Error(result.message || result.error || `Provider API request failed (${response.status}).`);
        }
        return result;
    }

    function setStatus(message, isError) {
        const status = document.getElementById('providerCreateStatus');
        if (status) {
            status.textContent = message;
            status.style.color = isError ? 'var(--danger-ink)' : 'var(--success-ink)';
        }
    }

    function renderProductPicker(containerId, selectedProducts) {
        const container = document.getElementById(containerId);
        if (!container) return;
        const selected = new Set(selectedProducts || products.map(product => product.id));
        const categories = new Map();
        products.forEach(product => {
            if (!categories.has(product.category)) categories.set(product.category, []);
            categories.get(product.category).push(product);
        });
        if (!products.length) {
            container.textContent = 'No products are available.';
            return;
        }
        container.innerHTML = `
            <div style="grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn-small" type="button" data-provider-product-preset="all">Select all games</button>
                <button class="btn-small" type="button" data-provider-product-preset="none">Clear selection</button>
            </div>
            ${Array.from(categories.entries()).map(([category, entries]) => `
            <fieldset style="border:1px solid var(--border);border-radius:8px;padding:8px;">
                <legend style="padding:0 6px;text-transform:capitalize;">${escapeHtml(category.replace(/-/g, ' '))}</legend>
                ${entries.map(product => `
                    <label style="display:flex;gap:7px;align-items:center;margin:5px 0;">
                        <input type="checkbox" name="${containerId}-product" value="${escapeHtml(product.id)}"${selected.has(product.id) ? ' checked' : ''}>
                        <span>${escapeHtml(product.name)} <code>${escapeHtml(product.id)}</code></span>
                    </label>
                `).join('')}
            </fieldset>
        `).join('')}
        `;
        container.querySelectorAll('[data-provider-product-preset]').forEach(button => {
            button.addEventListener('click', () => {
                const checkAll = button.dataset.providerProductPreset === 'all';
                container.querySelectorAll('input[type="checkbox"]').forEach(input => {
                    input.checked = checkAll;
                });
            });
        });
    }

    function selectedProducts(containerId) {
        const container = document.getElementById(containerId);
        return container
            ? Array.from(container.querySelectorAll('input[type="checkbox"]:checked')).map(input => input.value)
            : [];
    }

    function renderSummary() {
        const productionPartners = partners.filter(partner => partner.environment !== 'sandbox');
        const playerCount = productionPartners.reduce((sum, partner) => sum + partner.playerCount, 0);
        const report = productionPartners.reduce((sum, partner) => {
            sum.ggr += Number(partner.report.ggr) || 0;
            sum.fees += Number(partner.report.providerFee) || 0;
            return sum;
        }, { ggr: 0, fees: 0 });
        document.getElementById('providerPartnerCount').textContent = String(productionPartners.length);
        document.getElementById('providerPlayerCount').textContent = playerCount.toLocaleString();
        document.getElementById('providerGgrTotal').textContent = money(report.ggr);
        document.getElementById('providerFeeTotal').textContent = money(report.fees);
    }

    function renderPartners() {
        const container = document.getElementById('providerPartnersList');
        if (!container) return;
        if (!partners.length) {
            container.textContent = 'No buyer systems have been created.';
            return;
        }
        container.innerHTML = partners.map(partner => `
            <article style="border:1px solid var(--border);border-radius:10px;padding:16px;margin:12px 0;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
                    <div>
                        <h4 style="margin:0 0 6px;">${escapeHtml(partner.name)}</h4>
                        <span>${partner.environment === 'sandbox' ? '🧪 Free sandbox' : '🌐 Production'} · ${partner.status === 'deleted' ? '🗑 Deleted' : partner.status === 'active' ? '🟢 Active' : '⛔ Suspended'} · API key prefix <code>${escapeHtml(partner.keyPrefix)}</code></span>
                        <div style="color:var(--text-3);margin-top:5px;">${partner.environment === 'sandbox' ? 'No fee · isolated test wallet' : `Fee ${Number(partner.feePercent).toFixed(2)}% of GGR`} · ${partner.playerCount.toLocaleString()} players</div>
                    </div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        ${partner.status === 'deleted' ? '' : `
                            <button class="btn-small" type="button" data-provider-action="edit" data-provider-id="${partner.id}">Edit</button>
                            <button class="btn-small" type="button" data-provider-action="toggle" data-provider-id="${partner.id}">${partner.status === 'active' ? 'Suspend' : 'Enable'}</button>
                            <button class="btn-small" type="button" data-provider-action="rotate" data-provider-id="${partner.id}">Rotate API key</button>
                            <button class="btn-small" type="button" data-provider-action="delete" data-provider-id="${partner.id}">Delete</button>
                        `}
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px;">
                    <div><small>Stakes</small><div>${money(partner.report.stakes)}</div></div>
                    <div><small>Payouts</small><div>${money(partner.report.payouts)}</div></div>
                    <div><small>Net GGR</small><div>${money(partner.report.ggr)}</div></div>
                    <div><small>Provider fee</small><div>${money(partner.report.providerFee)}</div></div>
                    <div><small>Deposits / withdrawals</small><div>${money(partner.report.deposits)} / ${money(partner.report.withdrawals)}</div></div>
                </div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:10px;">
                    ${partner.products.map(id => {
                        const product = products.find(item => item.id === id);
                        return `<span style="padding:3px 7px;border-radius:12px;background:var(--surface-2);">${escapeHtml(product ? product.name : id)}</span>`;
                    }).join('')}
                </div>
            </article>
        `).join('');
    }

    function renderTransactions(rows) {
        const body = document.getElementById('providerLedgerBody');
        if (!body) return;
        if (!rows.length) {
            body.innerHTML = '<tr><td colspan="8">No wallet transactions yet.</td></tr>';
            return;
        }
        body.innerHTML = rows.map(row => `
            <tr>
                <td>${escapeHtml(row.created_at)}</td>
                <td>${escapeHtml(row.partner_name)}${row.environment === 'sandbox' ? ' · Sandbox' : ''}</td>
                <td>${escapeHtml(row.external_player_id)}</td>
                <td>${escapeHtml(row.operation)}</td>
                <td>${money(row.amount)}</td>
                <td>${money(row.ggr_delta)}</td>
                <td>${escapeHtml(row.product_id || '—')}</td>
                <td><code>${escapeHtml(row.reference)}</code></td>
            </tr>
        `).join('');
    }

    async function refreshProviderApi() {
        const partnerList = document.getElementById('providerPartnersList');
        if (partnerList) partnerList.textContent = 'Loading provider accounts…';
        const from = document.getElementById('providerReportFrom').value;
        const to = document.getElementById('providerReportTo').value;
        if (from && to && from > to) {
            if (partnerList) partnerList.textContent = 'The report start date must be on or before the end date.';
            return;
        }
        try {
            const reportParams = new URLSearchParams();
            if (from) reportParams.set('from', from);
            if (to) reportParams.set('to', to);
            const [catalog, partnerResult, transactionResult, reportResult] = await Promise.all([
                request('/api/admin/provider-api/catalog'),
                request('/api/admin/provider-api/partners'),
                request('/api/admin/provider-api/transactions?limit=50'),
                request(`/api/admin/provider-api/reports${reportParams.toString() ? `?${reportParams}` : ''}`)
            ]);
            products.splice(0, products.length, ...(Array.isArray(catalog.products) ? catalog.products : []));
            const reports = new Map((Array.isArray(reportResult.partners) ? reportResult.partners : [])
                .filter(report => report && report.partnerId != null)
                .map(report => [report.partnerId, report]));
            partners = (Array.isArray(partnerResult.partners) ? partnerResult.partners : [])
                .filter(partner => partner && typeof partner === 'object')
                .map(partner => ({
                ...partner,
                products: Array.isArray(partner.products) ? partner.products : [],
                playerCount: Number(partner.playerCount) || 0,
                report: {
                    stakes: 0,
                    payouts: 0,
                    ggr: 0,
                    providerFee: 0,
                    deposits: 0,
                    withdrawals: 0,
                    transactions: 0,
                    ...(reports.get(partner.id) || {})
                }
            }));
            renderProductPicker('providerProductPicker');
            renderPartners();
            renderSummary();
            renderTransactions(Array.isArray(transactionResult.transactions) ? transactionResult.transactions : []);
        } catch (error) {
            console.error('Could not load provider API data:', error);
            if (partnerList) partnerList.textContent = `Could not load provider data: ${error.message}`;
            if (typeof showNotification === 'function') showNotification(error.message, 'error');
        }
    }

    function showIssuedKey(apiKey, environment) {
        document.getElementById('providerIssuedKeyValue').textContent = apiKey;
        document.getElementById('providerIssuedKey').hidden = false;
        const testButton = document.getElementById('providerRunSandboxTest');
        testButton.hidden = environment !== 'sandbox';
        document.getElementById('providerSandboxTestStatus').textContent = '';
        document.getElementById('providerIssuedKey').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async function sandboxRequest(apiKey, path, body) {
        const response = await fetch(`${apiBase}/api/provider/v1${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            cache: 'no-store',
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${apiKey}`,
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
            },
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        const result = await response.json();
        if (!response.ok || !result.success || result.ok === false) {
            throw new Error(result.message || result.error || `Sandbox API request failed (${response.status}).`);
        }
        return result;
    }

    async function runSandboxApiTest() {
        const apiKey = document.getElementById('providerIssuedKeyValue').textContent.trim();
        const button = document.getElementById('providerRunSandboxTest');
        const status = document.getElementById('providerSandboxTestStatus');
        if (!apiKey.startsWith('kgp_test_')) {
            status.textContent = 'Generate a sandbox key before running the test.';
            return;
        }
        button.disabled = true;
        status.textContent = 'Testing each enabled product, isolated wallet, idempotency, rollback, and reports…';
        status.style.color = 'var(--text-3)';
        try {
            const catalog = await sandboxRequest(apiKey, '/products');
            if (catalog.environment !== 'sandbox' || catalog.launch_supported !== false || !catalog.products.length) {
                throw new Error('The sandbox product catalog is not configured correctly.');
            }
            const externalPlayerId = `root-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const referencePrefix = `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            await sandboxRequest(apiKey, '/players', { external_player_id: externalPlayerId });
            await sandboxRequest(apiKey, '/wallet/transactions', {
                external_player_id: externalPlayerId,
                operation: 'deposit',
                amount: 1000,
                reference: `${referencePrefix}-deposit`
            });
            for (const product of catalog.products) {
                const debit = {
                    external_player_id: externalPlayerId,
                    operation: 'debit',
                    amount: 1,
                    product_id: product.id,
                    round_reference: `${referencePrefix}-${product.id}`,
                    reference: `${referencePrefix}-${product.id}-debit`
                };
                const debitResult = await sandboxRequest(apiKey, '/wallet/transactions', debit);
                await sandboxRequest(apiKey, '/wallet/transactions', {
                    external_player_id: externalPlayerId,
                    operation: 'credit',
                    amount: 1,
                    product_id: product.id,
                    round_reference: debit.round_reference,
                    reference: `${referencePrefix}-${product.id}-credit`
                });
                if (product === catalog.products[0]) {
                    const duplicateResult = await sandboxRequest(apiKey, '/wallet/transactions', debit);
                    if (duplicateResult.duplicate !== true || debitResult.balance !== 999) {
                        throw new Error(`Sandbox debit or idempotency verification failed for ${product.id}.`);
                    }
                    await sandboxRequest(apiKey, '/wallet/transactions', {
                        external_player_id: externalPlayerId,
                        operation: 'rollback',
                        amount: 1,
                        original_reference: debit.reference,
                        reference: `${referencePrefix}-${product.id}-rollback-debit`
                    });
                    await sandboxRequest(apiKey, '/wallet/transactions', {
                        external_player_id: externalPlayerId,
                        operation: 'rollback',
                        amount: 1,
                        original_reference: `${referencePrefix}-${product.id}-credit`,
                        reference: `${referencePrefix}-${product.id}-rollback-credit`
                    });
                }
            }
            const wallet = await sandboxRequest(
                apiKey,
                `/players/${encodeURIComponent(externalPlayerId)}/wallet`
            );
            const report = await sandboxRequest(apiKey, '/reports');
            if (wallet.balance !== 1000 || report.environment !== 'sandbox' || report.fee_percent !== 0) {
                throw new Error('Sandbox balance isolation or free-fee verification failed.');
            }
            status.textContent = `Sandbox test passed for all ${catalog.products.length} enabled products; real wallets and production reports were not changed.`;
            status.style.color = 'var(--success-ink)';
        } catch (error) {
            status.textContent = `Sandbox test failed: ${error.message}`;
            status.style.color = 'var(--danger-ink)';
        } finally {
            button.disabled = false;
        }
    }

    async function createPartner(event) {
        event.preventDefault();
        const name = document.getElementById('providerPartnerName').value.trim();
        const feePercent = Number(document.getElementById('providerFeePercent').value);
        const selected = selectedProducts('providerProductPicker');
        if (!selected.length) {
            setStatus('Select at least one product.', true);
            return;
        }
        setStatus('Creating buyer system…', false);
        try {
            const result = await request('/api/admin/provider-api/partners', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, feePercent, products: selected })
            });
            showIssuedKey(result.apiKey, 'production');
            document.getElementById('providerCreateForm').reset();
            document.getElementById('providerFeePercent').value = '10';
            renderProductPicker('providerProductPicker');
            setStatus('Buyer system created. Store the API key securely.', false);
            await refreshProviderApi();
        } catch (error) {
            setStatus(error.message, true);
        }
    }

    async function createSandboxPartner() {
        const buyerName = document.getElementById('providerPartnerName').value.trim() || 'Free buyer sandbox';
        const name = `${buyerName.slice(0, 110)} (Sandbox)`;
        const selected = selectedProducts('providerProductPicker');
        if (!selected.length) {
            setStatus('Select at least one product for the sandbox.', true);
            return;
        }
        setStatus('Generating isolated sandbox key…', false);
        try {
            const result = await request('/api/admin/provider-api/partners/sandbox', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, products: selected })
            });
            showIssuedKey(result.apiKey, 'sandbox');
            setStatus('Free sandbox created. Test wallets are isolated from production.', false);
            await refreshProviderApi();
        } catch (error) {
            setStatus(error.message, true);
        }
    }

    function closeProviderEditor() {
        document.getElementById('providerPartnerEditor').hidden = true;
    }

    function editPartner(id) {
        const partner = partners.find(item => item.id === id);
        if (!partner) return;
        document.getElementById('providerEditId').value = String(partner.id);
        document.getElementById('providerEditName').value = partner.name;
        document.getElementById('providerEditFee').value = String(partner.feePercent);
        renderProductPicker('providerEditProductPicker', partner.products);
        document.getElementById('providerPartnerEditor').hidden = false;
        document.getElementById('providerPartnerEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function savePartner(event) {
        event.preventDefault();
        const id = document.getElementById('providerEditId').value;
        const payload = {
            name: document.getElementById('providerEditName').value.trim(),
            feePercent: Number(document.getElementById('providerEditFee').value),
            products: selectedProducts('providerEditProductPicker')
        };
        try {
            await request(`/api/admin/provider-api/partners/${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            closeProviderEditor();
            await refreshProviderApi();
        } catch (error) {
            if (typeof showNotification === 'function') showNotification(`Could not save buyer: ${error.message}`, 'error');
        }
    }

    async function handlePartnerAction(event) {
        const button = event.target.closest('[data-provider-action]');
        if (!button) return;
        const id = Number(button.dataset.providerId);
        const partner = partners.find(item => item.id === id);
        if (!partner || partner.status === 'deleted') return;
        if (button.dataset.providerAction === 'edit') return editPartner(id);
        if (button.dataset.providerAction === 'toggle') {
            const status = partner.status === 'active' ? 'disabled' : 'active';
            if (!await confirmAction(`${status === 'disabled' ? 'Disable' : 'Enable'} ${partner.name}?`, { confirmLabel: status === 'disabled' ? 'Disable' : 'Enable' })) return;
            try {
                await request(`/api/admin/provider-api/partners/${id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status })
                });
                await refreshProviderApi();
            } catch (error) {
                if (typeof showNotification === 'function') showNotification(error.message, 'error');
            }
            return;
        }
        if (button.dataset.providerAction === 'rotate') {
            if (!await confirmAction(`Rotate the API key for ${partner.name}? The current key will stop working immediately.`, { confirmLabel: 'Rotate key' })) return;
            try {
                const result = await request(`/api/admin/provider-api/partners/${id}/rotate-key`, { method: 'POST' });
                showIssuedKey(result.apiKey, partner.environment);
                await refreshProviderApi();
            } catch (error) {
                if (typeof showNotification === 'function') showNotification(error.message, 'error');
            }
            return;
        }
        if (button.dataset.providerAction === 'delete') {
            if (!await confirmAction(`Delete ${partner.name}? Its API connection will be revoked immediately. Accounting history will be retained.`, { confirmLabel: 'Delete' })) return;
            try {
                await request(`/api/admin/provider-api/partners/${id}`, { method: 'DELETE' });
                await refreshProviderApi();
            } catch (error) {
                if (typeof showNotification === 'function') showNotification(error.message, 'error');
            }
        }
    }

    async function copyProviderApiKey() {
        const value = document.getElementById('providerIssuedKeyValue').textContent;
        try {
            await navigator.clipboard.writeText(value);
            if (typeof showNotification === 'function') showNotification('API key copied.', 'success');
        } catch (error) {
            if (typeof showNotification === 'function') {
                showNotification('Could not copy the API key. Select and copy it manually.', 'error');
            }
        }
    }

    document.getElementById('providerCreateForm').addEventListener('submit', createPartner);
    document.getElementById('providerCreateSandboxButton').addEventListener('click', createSandboxPartner);
    document.getElementById('providerRunSandboxTest').addEventListener('click', runSandboxApiTest);
    document.getElementById('providerEditForm').addEventListener('submit', savePartner);
    document.getElementById('providerPartnersList').addEventListener('click', handlePartnerAction);
    window.refreshProviderApi = refreshProviderApi;
    window.closeProviderEditor = closeProviderEditor;
    window.copyProviderApiKey = copyProviderApiKey;
    if (document.getElementById('provider-api-section').classList.contains('active')) {
        refreshProviderApi();
    }
})();
