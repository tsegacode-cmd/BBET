from pathlib import Path

p = Path(r'C:\tsega webapp project\selam games\corepay\corepay.js')
text = p.read_text(encoding='utf-8')

text = text.replace(
    "const METHOD_NAMES = { telebirr: 'Telebirr', cbe: 'CBE BIRR', ebirr: 'E-BIRR' };\nconst state = { agents: [], agentId: null, type: 'deposit', guideStep: 0 };\nconst agentList = document.getElementById('agentList');\nconst agentStatus = document.getElementById('agentStatus');\nconst formStatus = document.getElementById('formStatus');\nconst methodSelect = document.getElementById('paymentMethod');\n",
    "const METHOD_NAMES = { telebirr: 'Telebirr', cbe: 'CBE BIRR', ebirr: 'E-BIRR' };\nconst PAGE_SIZE = 10;\nconst state = { agents: [], agentId: null, type: 'deposit', guideStep: 0, requestPage: 1, requestTotalPages: 1, requestItems: [] };\nconst agentList = document.getElementById('agentList');\nconst agentStatus = document.getElementById('agentStatus');\nconst formStatus = document.getElementById('formStatus');\nconst methodSelect = document.getElementById('paymentMethod');\nconst receiptInput = document.getElementById('receipt');\nconst transactionIdInput = document.getElementById('transactionId');\n"
)

start = text.index('async function loadMyRequests()')
end = text.index("document.querySelectorAll('.flow-tab').forEach(button => {")
new_block = '''
function renderRequestPagination() {
    const history = document.getElementById('requestHistory');
    const totalPages = Math.max(1, Number(state.requestTotalPages) || 1);
    const currentPage = Math.min(Math.max(1, Number(state.requestPage) || 1), totalPages);
    const nav = document.createElement('div');
    nav.className = 'request-pagination';

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.textContent = 'Prev';
    prev.disabled = currentPage <= 1;
    prev.addEventListener('click', () => {
        if (state.requestPage > 1) {
            state.requestPage -= 1;
            loadMyRequests();
        }
    });

    const pageInfo = document.createElement('span');
    pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;

    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'Next';
    next.disabled = currentPage >= totalPages;
    next.addEventListener('click', () => {
        if (state.requestPage < totalPages) {
            state.requestPage += 1;
            loadMyRequests();
        }
    });

    nav.append(prev, pageInfo, next);
    history.appendChild(nav);
}

function renderRequestCards(requests) {
    const history = document.getElementById('requestHistory');
    history.replaceChildren();

    if (!requests.length) {
        const empty = document.createElement('p');
        empty.className = 'request-empty';
        empty.textContent = 'No COREPAY requests yet.';
        history.appendChild(empty);
        return;
    }

    requests.forEach(request => {
        const card = document.createElement('article');
        card.className = 'customer-request';

        const heading = document.createElement('div');
        heading.className = 'customer-request-heading';
        const title = document.createElement('strong');
        title.textContent = `#${request.id} · ${request.type} · ${Number(request.amount).toLocaleString()} ETB`;
        const badge = document.createElement('span');
        badge.className = `request-status ${request.status}`;
        badge.textContent = request.status;
        heading.append(title, badge);
        card.appendChild(heading);

        const details = document.createElement('p');
        details.textContent = `${String(request.method).toUpperCase()} · Agent: ${request.agent_username || '—'} · Submitted: ${request.created_at || '—'}`;
        card.appendChild(details);

        const meta = document.createElement('p');
        meta.textContent = `Transaction ID: ${request.transaction_id || '—'}${request.recipient_account ? ` · Recipient: ${request.recipient_account}` : ''}`;
        card.appendChild(meta);

        const receiptWrap = document.createElement('button');
        receiptWrap.type = 'button';
        receiptWrap.className = 'receipt-preview';
        receiptWrap.title = request.has_receipt ? 'Open receipt image' : 'No receipt uploaded';
        receiptWrap.disabled = !request.has_receipt;
        if (request.has_receipt) {
            const receiptUrl = `/api/corepay/requests/${request.id}/receipt`;
            receiptWrap.style.backgroundImage = `url("${receiptUrl}")`;
            receiptWrap.addEventListener('click', () => {
                window.open(receiptUrl, '_blank', 'noopener,noreferrer');
            });
        } else {
            const emptyText = document.createElement('span');
            emptyText.textContent = 'No receipt';
            receiptWrap.appendChild(emptyText);
        }
        card.appendChild(receiptWrap);

        if (request.agent_message) {
            const message = document.createElement('p');
            message.textContent = `Agent message: ${request.agent_message}`;
            card.appendChild(message);
        }
        history.appendChild(card);
    });

    renderRequestPagination();
}

async function loadMyRequests() {
    const status = document.getElementById('requestHistoryStatus');
    const history = document.getElementById('requestHistory');
    if (!sessionToken()) {
        status.textContent = 'Sign in to see your COREPAY request history.';
        history.replaceChildren();
        return;
    }
    status.textContent = 'Loading your COREPAY requests…';
    try {
        const response = await fetch(`/api/corepay/my-requests?page=${state.requestPage}&limit=${PAGE_SIZE}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                Authorization: `Bearer ${sessionToken()}`,
                Accept: 'application/json'
            }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.requests)) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }
        state.requestItems = result.requests;
        state.requestPage = Number(result.page) || state.requestPage || 1;
        state.requestTotalPages = Number(result.totalPages) || 1;
        renderRequestCards(result.requests);
        const total = Number(result.total || 0);
        status.textContent = total
            ? `Showing ${result.requests.length} of ${total} recent request(s).`
            : 'No COREPAY requests yet.';
    } catch (error) {
        console.error('Could not load COREPAY request history:', error);
        status.textContent = `Could not load your requests: ${error.message}`;
        history.replaceChildren();
    }
}
'''
text = text[:start] + '\n' + new_block + '\n' + text[end:]

submit_start = text.index("document.getElementById('corepayForm').addEventListener('submit', async event => {")
submit_end = text.index("const initialFlow = new URLSearchParams(window.location.search).get('flow');")
new_submit = '''
document.getElementById('corepayForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!sessionToken()) {
        formStatus.textContent = 'Please sign in again before sending a COREPAY request.';
        return;
    }
    if (!state.agentId || !state.agents.some(agent => agent.id === state.agentId)) {
        formStatus.textContent = 'Choose an online agent first.';
        return;
    }
    const amount = Number(document.getElementById('amount').value);
    if (!Number.isFinite(amount) || amount < 10 || amount > 1_000_000) {
        formStatus.textContent = 'Enter an amount from 10 ETB to 1,000,000 ETB.';
        return;
    }
    const hasReceipt = Boolean(receiptInput.files && receiptInput.files[0]);
    const transactionIdValue = transactionIdInput.value.trim();
    if (!hasReceipt && !transactionIdValue) {
        formStatus.textContent = 'Enter a transaction ID or upload a JPG/PNG receipt.';
        transactionIdInput.focus();
        return;
    }
    const submit = document.getElementById('submitRequest');
    submit.disabled = true;
    formStatus.textContent = 'Submitting your request…';
    try {
        const receipt = await readReceipt(receiptInput.files[0]);
        const response = await fetch('/api/corepay/requests', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                Authorization: `Bearer ${sessionToken()}`,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({
                type: state.type,
                amount,
                method: methodSelect.value,
                agentId: state.agentId,
                transactionId: transactionIdValue,
                recipientAccount: document.getElementById('recipientAccount').value,
                receipt
            })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
        formStatus.textContent = `Request #${result.requestId} was sent to the agent. Wait for the agent's review before assuming the wallet has changed.`;
        await loadMyRequests();
        document.getElementById('corepayForm').reset();
        methodSelect.value = 'telebirr';
        updateInstructions();
        updateTransactionRequirement();
        if (window.history.replaceState) {
            const url = new URL(window.location.href);
            url.searchParams.set('flow', state.type);
            window.history.replaceState({}, '', url);
        }
    } catch (error) {
        console.error('Could not submit COREPAY request:', error);
        formStatus.textContent = error.message || 'Could not submit your request.';
    } finally {
        submit.disabled = false;
    }
});
'''
text = text[:submit_start] + '\n' + new_submit + '\n' + text[submit_end:]

text = text.replace("methodSelect.addEventListener('change', updateInstructions);", "methodSelect.addEventListener('change', () => { updateInstructions(); updateTransactionRequirement(); });\ntransactionIdInput.addEventListener('input', updateTransactionRequirement);\nreceiptInput.addEventListener('change', updateTransactionRequirement);")
text = text.replace("document.getElementById('refreshRequests').addEventListener('click', loadMyRequests);", "document.getElementById('refreshRequests').addEventListener('click', () => { state.requestPage = 1; loadMyRequests(); });")

p.write_text(text, encoding='utf-8')
print('patched corepay.js')
