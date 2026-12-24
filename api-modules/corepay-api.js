const express = require('express');
const authToken = require('./auth-token');
const store = require('./corepay-store');
const { sendInlineFile } = require('./inline-file');
const paymentLimits = require('./payment-limits');
const merchantLimits = require('./merchant-limits');
const agentPaymentLimits = require('./agent-payment-limits');
const childStore = require('./agent-child-store');
const receiptRetention = require('./receipt-retention');

const router = express.Router();
const ROOT_ROLES = new Set(['superroot', 'admin', 'finisher']);
const FINANCE_READ_ROLES = new Set(['superroot', 'admin', 'finance', 'finisher']);
const MAX_RECEIPT_BYTES = 1_500_000;

router.use(express.json({ limit: '2mb' }));

function verifyToken(token) {
    return new Promise(resolve => authToken.verify(token, (claims, error) => {
        resolve(error ? null : claims);
    }));
}

async function appUser(req, res) {
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const claims = await verifyToken(token);
    const userId = Number(claims && claims.uid);
    if (!claims || claims.scope !== 'app' || !Number.isSafeInteger(userId) || userId < 1) {
        res.status(401).json({ success: false, message: 'Sign in to continue' });
        return null;
    }
    const userResult = await store.db.query(`
        SELECT id, username, phone, balance FROM users
        WHERE id = $1::bigint AND COALESCE(status, 'active') = 'active'
    `, [userId]);
    const user = userResult.rows[0];
    if (!user) {
        res.status(403).json({ success: false, message: 'Active customer account not found' });
        return null;
    }
    return user;
}

async function optionalAppUser(req, res) {
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return { id: null };
    const claims = await verifyToken(token);
    const userId = Number(claims && claims.uid);
    if (!claims || claims.scope !== 'app' || !Number.isSafeInteger(userId) || userId < 1) {
        res.status(401).json({ success: false, message: 'Sign in again to load your preferred agents' });
        return null;
    }
    const userResult = await store.db.query(`
        SELECT id FROM users
        WHERE id = $1::bigint AND COALESCE(status, 'active') = 'active'
    `, [userId]);
    const user = userResult.rows[0];
    if (!user) {
        res.status(403).json({ success: false, message: 'Active customer account not found' });
        return null;
    }
    return user;
}

async function rootAdmin(req, res, allowedRoles = ROOT_ROLES) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) {
        res.status(401).json({ success: false, message: 'Admin sign-in required' });
        return null;
    }
    let token;
    try {
        token = decodeURIComponent(cookie.slice('root_admin_session='.length));
    } catch (error) {
        res.status(401).json({ success: false, message: 'Invalid admin session' });
        return null;
    }
    const claims = await verifyToken(token);
    if (!claims || claims.scope !== 'root-admin' || !allowedRoles.has(claims.role)) {
        res.status(403).json({ success: false, message: 'Finance admin permission required' });
        return null;
    }
    return { username: claims.uname, role: claims.role };
}

function parseReceipt(value) {
    if (value == null || value === '') return { mime: null, data: null };
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_RECEIPT_BYTES * 4 / 3) + 128) {
        throw new Error('Choose a JPG or PNG receipt smaller than 1.5 MB');
    }
    const match = value.match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) throw new Error('Receipt must be a JPG or PNG image');
    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > MAX_RECEIPT_BYTES) throw new Error('Receipt must be smaller than 1.5 MB');
    const isJpeg = match[1] === 'image/jpeg' &&
        data[0] === 0xff && data[1] === 0xd8 && data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9;
    const isPng = match[1] === 'image/png' &&
        data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!isJpeg && !isPng) throw new Error('The uploaded image does not match its JPG or PNG file type');
    return { mime: match[1], data };
}

function validateId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validateDateTime(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return null;
    const parsed = Date.parse(`${value.replace(' ', 'T')}Z`);
    if (!Number.isFinite(parsed)) return null;
    return new Date(parsed).toISOString().slice(0, 19).replace('T', ' ') === value ? value : null;
}

async function loadCashierOptions(agents, includePaymentAccounts = true) {
    const cashierResult = await store.db.query(`SELECT id, owner_user_id, full_name, username
        FROM agent_cashiers WHERE status = 'active'
          AND corepay_enabled::text IN ('1', 'true')
        ORDER BY LOWER(full_name), id`);
    const cashierOptions = cashierResult.rows;
    await Promise.all(agents.map(async agent => {
        if (includePaymentAccounts) {
            agent.paymentAccounts = await store.listCorepayRecipientPaymentAccounts(agent.id);
        }
        agent.cashierOptions = cashierOptions
            .filter(cashier => String(cashier.owner_user_id) === String(agent.id))
            .map(cashier => ({ id: cashier.id, full_name: cashier.full_name, username: cashier.username }));
    }));
}

async function attachCorepayAccountLimits(agents, globalLimits) {
    if (!agents.length) return;
    const ids = agents.map(agent => Number(agent.id)).filter(Number.isSafeInteger);
    const result = await store.db.query(`SELECT id, corepay_deposit_min_amount, corepay_deposit_max_amount,
            corepay_withdraw_min_amount, corepay_withdraw_max_amount
        FROM users WHERE id = ANY($1::bigint[])`, [ids]);
    const limitsById = new Map(result.rows.map(row => [String(row.id), row]));
    agents.forEach(agent => {
        const row = limitsById.get(String(agent.id));
        if (!row) throw new Error('COREPAY recipient account is unavailable.');
        const normalized = agentPaymentLimits.normalizePaymentLimitOverrides({
            depositMinimum: row.corepay_deposit_min_amount,
            depositMaximum: row.corepay_deposit_max_amount,
            withdrawalMinimum: row.corepay_withdraw_min_amount,
            withdrawalMaximum: row.corepay_withdraw_max_amount
        }, globalLimits, 'COREPAY');
        if (normalized.error) throw new Error(`Invalid saved COREPAY limits: ${normalized.error}`);
        agent.corepayLimits = agentPaymentLimits.getEffectivePaymentLimits(globalLimits, normalized.limits);
    });
}

router.get('/agents', async (req, res) => {
    try {
        const user = await optionalAppUser(req, res);
        if (!user) return;
        const agents = await store.getOnlineAgents(user.id);
        const onlineOwnShopOnly = req.query.recipientRule === 'online-own-shop';
        const paymentOptionsOnly = req.query.paymentOptions === '1';
        const recipients = onlineOwnShopOnly
            ? agents.filter(agent => agent.role === 'own_shop')
            : agents.filter(agent => agent.role !== 'master_agent' || agent.is_online === true);
        await loadCashierOptions(recipients);
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        await attachCorepayAccountLimits(recipients, globalLimits);
        res.json({
            success: true,
            agents: paymentOptionsOnly
                ? recipients.map(agent => ({
                    id: agent.id,
                    role: agent.role,
                    fullname: agent.fullname,
                    username: agent.username,
                    is_online: agent.is_online,
                    paymentAccounts: (agent.paymentAccounts || []).map(account => ({
                        provider: account.provider,
                        bank_name: account.bank_name
                    }))
                }))
                : recipients
        });
    } catch (error) {
        console.error('Could not load online COREPAY agents:', error.message);
        res.status(500).json({ success: false, message: 'Could not load online agents' });
    }
});

router.post('/assignment', async (req, res) => {
    try {
        const user = await appUser(req, res);
        if (!user) return;
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const recipientRule = body.recipientRule === 'online-own-shop' ? 'online-own-shop' : 'all';
        const ownShopId = body.ownShopId == null || body.ownShopId === ''
            ? null
            : validateId(body.ownShopId);
        if (body.ownShopId != null && body.ownShopId !== '' && !ownShopId) {
            return res.status(400).json({
                success: false,
                message: 'Select a valid Own Shop account.'
            });
        }
        let paymentOption = null;
        if (body.paymentOption !== undefined) {
            const input = body.paymentOption;
            const provider = input && typeof input.provider === 'string'
                ? input.provider.trim().toLowerCase()
                : '';
            const bankName = input && typeof input.bank_name === 'string'
                ? input.bank_name.trim().slice(0, 100)
                : '';
            if (!['telebirr', 'cbe', 'ebirr', 'bank'].includes(provider) ||
                (provider === 'bank' ? !bankName : Boolean(bankName))) {
                return res.status(400).json({
                    success: false,
                    message: 'Select a valid bank or wallet account.'
                });
            }
            paymentOption = { provider, bank_name: bankName };
        }
        const assignment = await store.createCorepayAssignment(
            user.id,
            recipientRule,
            paymentOption,
            ownShopId
        );
        if (!assignment) {
            return res.status(409).json({
                success: false,
                message: 'No matching COREPAY account is available right now.'
            });
        }
        const recipient = paymentOption
            ? {
                id: assignment.recipient.id,
                role: assignment.recipient.role,
                fullname: assignment.recipient.fullname,
                username: assignment.recipient.username,
                is_online: assignment.recipient.is_online,
                paymentAccounts: assignment.paymentAccounts
            }
            : {
                ...assignment.recipient,
                paymentAccounts: assignment.paymentAccounts
            };
        await loadCashierOptions([recipient], false);
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        await attachCorepayAccountLimits([recipient], globalLimits);
        res.json({
            success: true,
            assignmentToken: assignment.token,
            expiresAt: assignment.expiresAt,
            recipient
        });
    } catch (error) {
        console.error('Could not assign a COREPAY recipient:', error.message);
        res.status(500).json({ success: false, message: 'Could not assign a COREPAY recipient' });
    }
});

router.get('/merchant/availability', async (req, res) => {
    try {
        res.json({ success: true, available: await store.merchantRequestsAvailable() });
    } catch (error) {
        console.error('Could not check merchant request availability:', error.message);
        res.status(500).json({ success: false, message: 'Could not check Merchant ID availability.' });
    }
});

router.get('/wallet/balance', async (req, res) => {
    try {
        const user = await appUser(req, res);
        if (!user) return;
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            userId: user.id,
            balance: Number(user.balance) || 0
        });
    } catch (error) {
        console.error('Could not refresh customer wallet balance:', error.message);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Could not refresh wallet balance' });
        }
    }
});

router.get('/merchant/lookup/:merchantId', async (req, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        const user = await appUser(req, res);
        if (!user) return;
        const merchantId = String(req.params.merchantId || '');
        if (!/^\d{6}$/.test(merchantId)) {
            return res.status(400).json({ success: false, message: 'Enter a valid six-digit Merchant ID.' });
        }
        const merchant = await store.getMerchantById(merchantId);
        if (!merchant) {
            return res.status(404).json({ success: false, message: 'Merchant was not found or is not accepting requests.' });
        }
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        const applicableLimits = merchantLimits.getEffectiveMerchantLimits(globalLimits, {
            depositMinimum: merchant.merchant_deposit_min_amount == null ? null : Number(merchant.merchant_deposit_min_amount),
            depositMaximum: merchant.merchant_deposit_max_amount == null ? null : Number(merchant.merchant_deposit_max_amount),
            withdrawalMinimum: merchant.merchant_withdraw_min_amount == null ? null : Number(merchant.merchant_withdraw_min_amount),
            withdrawalMaximum: merchant.merchant_withdraw_max_amount == null ? null : Number(merchant.merchant_withdraw_max_amount)
        });
        res.json({
            success: true,
            merchant: {
                merchantId: merchant.merchant_id,
                fullname: merchant.fullname,
                username: merchant.username,
                phone: merchant.phone || '',
                role: merchant.role,
                depositEnabled: merchant.merchant_deposit_enabled === true,
                withdrawEnabled: merchant.merchant_withdraw_enabled === true,
                depositMinimum: applicableLimits.depositMinimum,
                depositMaximum: applicableLimits.depositMaximum,
                withdrawalMinimum: applicableLimits.withdrawalMinimum,
                withdrawalMaximum: applicableLimits.withdrawalMaximum
            }
        });
    } catch (error) {
        console.error('Could not look up merchant ID:', error.message);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Could not verify this Merchant ID.' });
        }
    }
});

router.post('/merchant/requests', async (req, res) => {
    try {
        const user = await appUser(req, res);
        if (!user) return;
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const merchantId = typeof body.merchantId === 'string' ? body.merchantId.trim() : '';
        const type = body.type === 'deposit' || body.type === 'withdraw' ? body.type : '';
        const amount = Number(body.amount);
        if (!/^\d{6}$/.test(merchantId) || !type || !Number.isFinite(amount) ||
            amount <= 0 || !merchantLimits.hasAtMostTwoDecimalPlaces(amount)) {
            return res.status(400).json({ success: false, message: 'Enter a valid Merchant ID, request type, and amount.' });
        }
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        const amountLimitError = await paymentLimits.walletAmountLimitMessage(type, amount, globalLimits);
        if (amountLimitError) return res.status(400).json({ success: false, message: amountLimitError });
        const merchant = await store.getMerchantById(merchantId);
        if (!merchant) {
            return res.status(404).json({ success: false, message: 'Merchant was not found or is not accepting requests.' });
        }
        const applicableLimits = merchantLimits.getEffectiveMerchantLimits(globalLimits, {
            depositMinimum: merchant.merchant_deposit_min_amount == null ? null : Number(merchant.merchant_deposit_min_amount),
            depositMaximum: merchant.merchant_deposit_max_amount == null ? null : Number(merchant.merchant_deposit_max_amount),
            withdrawalMinimum: merchant.merchant_withdraw_min_amount == null ? null : Number(merchant.merchant_withdraw_min_amount),
            withdrawalMaximum: merchant.merchant_withdraw_max_amount == null ? null : Number(merchant.merchant_withdraw_max_amount)
        });
        const merchantLimitError = merchantLimits.amountLimitMessage(type, amount, applicableLimits);
        if (merchantLimitError) return res.status(400).json({ success: false, message: merchantLimitError });
        if (type === 'withdraw' && amount > (Number(user.balance) || 0)) {
            return res.status(409).json({
                success: false,
                code: 'INSUFFICIENT_USER_BALANCE',
                message: 'Your wallet balance is not enough for this withdrawal. Add funds or choose a smaller amount.'
            });
        }
        const requestId = await store.createMerchantRequest({
            userId: user.id,
            merchantId,
            type,
            amount,
            globalLimits,
            transactionId: typeof body.transactionId === 'string'
                ? body.transactionId
                : typeof body.transaction_id === 'string'
                    ? body.transaction_id
                    : '',
            provider: typeof body.provider === 'string' ? body.provider
                : typeof body.method === 'string' ? body.method : ''
        });
        res.status(201).json({
            success: true,
            requestId,
            message: 'Merchant request sent for review.'
        });
    } catch (error) {
        if (error.status && error.status < 500) {
            return res.status(error.status).json({
                success: false,
                ...(error.code ? { code: error.code } : {}),
                message: error.message
            });
        }
        console.error('Could not submit merchant wallet request:', error.message);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Could not submit the merchant request.' });
        }
    }
});

router.get('/my-requests', async (req, res) => {
    const user = await appUser(req, res);
    if (!user) return;
    try {
        const page = Number(req.query.page || 1);
        const limit = Number(req.query.limit || 10);
        const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
        const safeLimit = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 50) : 10;
        const result = await store.listCustomerRequests(user.id, { page: safePage, limit: safeLimit });
        res.json({
            success: true,
            requests: result.requests,
            total: result.total,
            page: result.page,
            totalPages: result.totalPages,
            limit: result.limit
        });
    } catch (error) {
        console.error('Could not load customer COREPAY requests:', error.message);
        res.status(500).json({ success: false, message: 'Could not load your COREPAY requests' });
    }
});

router.get('/requests/:id/messages', async (req, res) => {
    const user = await appUser(req, res);
    if (!user) return;
    const id = validateId(req.params.id);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid COREPAY request ID' });
    try {
        const request = await store.getRequestParticipants(id);
        if (!request || Number(request.user_id) !== Number(user.id)) {
            return res.status(404).json({ success: false, message: 'COREPAY request not found' });
        }
        const messages = (await store.listRequestMessages(id, 'customer', user.id)).map(message => ({
            ...message,
            sender_name: message.sender_role === 'agent'
                ? 'COREPAY Agent'
                : message.sender_role === 'root' ? 'COREPAY Support' : 'You'
        }));
        res.json({ success: true, messages });
    } catch (error) {
        console.error('Could not load customer COREPAY conversation:', error.message);
        res.status(500).json({ success: false, message: 'Could not load request messages' });
    }
});

router.post('/requests/:id/messages', async (req, res) => {
    const user = await appUser(req, res);
    if (!user) return;
    const id = validateId(req.params.id);
    const recipientRole = req.body && req.body.recipientRole;
    const message = typeof (req.body && req.body.message) === 'string' ? req.body.message.trim().slice(0, 1000) : '';
    if (!id || !message || !['agent', 'root'].includes(recipientRole)) {
        return res.status(400).json({ success: false, message: 'Choose a recipient and enter a message' });
    }
    try {
        const request = await store.getRequestParticipants(id);
        if (!request || Number(request.user_id) !== Number(user.id)) {
            return res.status(404).json({ success: false, message: 'COREPAY request not found' });
        }
        const sent = await store.addRequestMessage({
            requestId: id,
            senderRole: 'customer',
            senderId: user.id,
            senderName: user.username,
            recipientRole,
            recipientId: recipientRole === 'agent' ? Number(request.agent_id) : null,
            message
        });
        res.status(201).json({ success: true, message: 'Message sent', sent });
    } catch (error) {
        console.error('Could not send customer COREPAY message:', error.message);
        res.status(500).json({ success: false, message: error.message || 'Could not send message' });
    }
});

router.post('/requests', async (req, res) => {
    const user = await appUser(req, res);
    if (!user) return;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const type = body.type === 'deposit' || body.type === 'withdraw' ? body.type : '';
    const amount = Number(body.amount);
    const agentId = validateId(body.agentId);
    const paymentAccountId = validateId(body.paymentAccountId);
    const assignmentToken = typeof body.assignmentToken === 'string' ? body.assignmentToken.trim() : '';
    const cashierId = body.cashierId == null || body.cashierId === '' ? null : validateId(body.cashierId);
    const onlineOwnShopOnly = body.recipientRule === 'online-own-shop';
    const bankName = typeof body.bankName === 'string' ? body.bankName.trim().slice(0, 80) : '';
    const accountNumber = typeof body.accountNumber === 'string' ? body.accountNumber.trim().slice(0, 80) : '';
    const accountHolder = typeof body.accountHolder === 'string' ? body.accountHolder.trim().slice(0, 100) : '';
    const directReference = body.transaction_id || body.transactionId ||
        body.referenceNumber || body.reference || body.transactionReference || '';
    const smsText = body.sms_text || body.smsText || body.sms || body.raw || body.rawMessage || '';
    const transactionReference = directReference || smsText;
    const transactionId = type === 'deposit' && typeof transactionReference === 'string'
        ? transactionReference.trim()
        : '';
    if (!type || !paymentAccountId || !agentId || !/^[a-f0-9]{64}$/i.test(assignmentToken) ||
        (body.cashierId != null && body.cashierId !== '' && !cashierId) ||
        !Number.isFinite(amount) ||
        Math.round(amount * 100) !== amount * 100) {
        return res.status(400).json({ success: false, message: 'A valid COREPAY team assignment, payment account, and request amount are required.' });
    }
    let assignment;
    try {
        assignment = await store.getCorepayAssignment(assignmentToken, user.id);
    } catch (error) {
        console.error('Could not verify COREPAY recipient assignment:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify the assigned COREPAY team. Please try again.' });
    }
    if (!assignment || Number(assignment.recipient.id) !== agentId) {
        return res.status(409).json({
            success: false,
            message: 'Your COREPAY team assignment expired or changed. Refresh COREPAY and confirm the displayed payment account before sending money.'
        });
    }
    const selectedAgent = assignment.recipient;
    const paymentAccount = assignment.paymentAccounts.find(account =>
        String(account.id) === String(paymentAccountId)
    );
    if (!paymentAccount) {
        return res.status(409).json({
            success: false,
            message: 'That payment account is not part of your assigned COREPAY team. Refresh the page and verify the displayed account.'
        });
    }
    if (onlineOwnShopOnly && selectedAgent.role !== 'own_shop') {
        return res.status(409).json({ success: false, message: 'Choose the assigned Own Shop recipient and refresh the list before continuing.' });
    }
    let amountLimitError;
    try {
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        const accountResult = await store.db.query(`SELECT corepay_deposit_min_amount,
                corepay_deposit_max_amount, corepay_withdraw_min_amount, corepay_withdraw_max_amount
            FROM users WHERE id = $1::bigint AND role IN ('master_agent', 'own_shop', 'agent')
              AND COALESCE(status, 'active') = 'active'`, [agentId]);
        const account = accountResult.rows[0];
        if (!account) {
            return res.status(409).json({ success: false, message: 'The selected COREPAY account is no longer available.' });
        }
        const normalized = agentPaymentLimits.normalizePaymentLimitOverrides({
            depositMinimum: account.corepay_deposit_min_amount,
            depositMaximum: account.corepay_deposit_max_amount,
            withdrawalMinimum: account.corepay_withdraw_min_amount,
            withdrawalMaximum: account.corepay_withdraw_max_amount
        }, globalLimits, 'COREPAY');
        if (normalized.error) throw new Error(`Invalid saved COREPAY limits: ${normalized.error}`);
        const applicableLimits = agentPaymentLimits.getEffectivePaymentLimits(globalLimits, normalized.limits);
        amountLimitError = agentPaymentLimits.amountLimitMessage(type, amount, applicableLimits, 'COREPAY account');
    } catch (error) {
        console.error('Could not validate COREPAY amount limits:', error.message);
        return res.status(500).json({ success: false, message: 'Could not validate COREPAY payment limits. Please try again.' });
    }
    if (amountLimitError) {
        return res.status(400).json({ success: false, message: amountLimitError });
    }
    if (type === 'withdraw' && (!bankName || !accountNumber || !accountHolder)) {
        return res.status(400).json({ success: false, message: 'Enter the bank or wallet name, account or wallet number, and account holder name for your withdrawal' });
    }
    const profitSettings = await store.getAgentProfitSettings(agentId);
    const profitPercent = type === 'withdraw'
        ? profitSettings.withdrawProfitPercent
        : profitSettings.customerDepositProfitPercent;
    const profitAmount = Math.round((amount * profitPercent / 100) * 100) / 100;
    if (type === 'withdraw' && amount > (Number(user.balance) || 0)) {
        return res.status(400).json({ success: false, message: 'Withdrawal amount is greater than your available balance' });
    }
    if (cashierId) {
        const cashierResult = await store.db.query(`SELECT id FROM agent_cashiers
            WHERE id = $1::bigint AND owner_user_id = $2::bigint AND status = 'active'
              AND corepay_enabled::text IN ('1', 'true')`,
        [cashierId, agentId]);
        const cashier = cashierResult.rows[0];
        if (!cashier) {
            return res.status(409).json({ success: false, message: 'That cashier is no longer available for COREPAY. Refresh the recipient list and choose another.' });
        }
    }
    const method = paymentAccount.provider === 'bank' ? 'cbe' : paymentAccount.provider;
    let receipt = { mime: null, data: null };
    if (type === 'deposit') {
        const proofSettingsResult = await store.db.query(
            `SELECT key, value FROM deposit_settings
             WHERE key IN ('corepay_deposit_transaction_visible','corepay_deposit_transaction_required',
                           'corepay_deposit_receipt_visible','corepay_deposit_receipt_required')`
        );
        const proofSettings = {};
        proofSettingsResult.rows.forEach(row => { proofSettings[row.key] = row.value; });
        const transactionVisible = proofSettings.corepay_deposit_transaction_visible !== 'false';
        const transactionRequired = proofSettings.corepay_deposit_transaction_required === 'true';
        const receiptVisible = proofSettings.corepay_deposit_receipt_visible !== 'false';
        const receiptRequired = proofSettings.corepay_deposit_receipt_required !== 'false';
        if (transactionVisible && transactionRequired && !transactionId) {
            return res.status(400).json({ success: false, message: 'Enter the transaction ID or payment reference.' });
        }
        try {
            receipt = parseReceipt(body.receipt);
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }
        if (receiptVisible && receiptRequired && !receipt.data) {
            return res.status(400).json({ success: false, message: 'Upload a JPG or PNG receipt before sending the request.' });
        }
    }
    try {
        const requestId = await store.createAssignedCorepayRequest({
            userId: user.id,
            agentId,
            assignmentToken,
            paymentAccountId,
            recipientRule: onlineOwnShopOnly ? 'online-own-shop' : 'all',
            cashierId,
            type,
            method,
            amount,
            recipientAccount: type === 'deposit'
                ? String(paymentAccount.account_number || paymentAccount.phone || '')
                : '',
            transactionId,
            reference: typeof body.reference === 'string' ? body.reference.trim() : '',
            referenceNumber: typeof body.referenceNumber === 'string'
                ? body.referenceNumber.trim() : '',
            sms: typeof smsText === 'string' ? smsText.trim() : '',
            rawMessage: typeof smsText === 'string' ? smsText.trim() : '',
            receiptUrl: typeof (body.receipt_url || body.receiptUrl) === 'string'
                ? String(body.receipt_url || body.receiptUrl).trim() : '',
            paymentMessage: typeof smsText === 'string' ? smsText.trim() : '',
            phone: typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : '',
            senderPhone: typeof (body.senderPhone || body.sender_phone) === 'string'
                ? String(body.senderPhone || body.sender_phone).trim().slice(0, 40) : '',
            senderAccount: typeof (body.senderAccount || body.sender_account || body.payerAccount) === 'string'
                ? String(body.senderAccount || body.sender_account || body.payerAccount).trim().slice(0, 80) : '',
            senderName: typeof (body.senderName || body.sender_name || body.payerName) === 'string'
                ? String(body.senderName || body.sender_name || body.payerName).trim().slice(0, 80) : '',
            receiptMime: receipt.mime,
            receiptData: receipt.data,
            profitPercent,
            profitAmount,
            bankName: type === 'deposit' ? paymentAccount.bank_name : bankName,
            accountNumber: type === 'deposit' ? paymentAccount.account_number : accountNumber,
            accountHolder: type === 'deposit' ? paymentAccount.account_holder : accountHolder
        });
        const assignedTeam = selectedAgent.team_name ||
            (selectedAgent.role === 'agent' ? 'the Child Agent' :
                selectedAgent.role === 'own_shop' ? 'the Own Shop' : 'the Master Agent');
        res.status(201).json({
            success: true,
            requestId,
            message: `COREPAY request assigned to ${assignedTeam}`
        });
    } catch (error) {
        if (error && error.code === 'COREPAY_ASSIGNMENT_INVALID') {
            return res.status(409).json({ success: false, message: error.message });
        }
        console.error('Could not create COREPAY request:', error.message);
        res.status(500).json({ success: false, message: 'Could not submit the COREPAY request' });
    }
});

router.get('/admin/requests', async (req, res) => {
    const admin = await rootAdmin(req, res, FINANCE_READ_ROLES);
    if (!admin) return;
    try {
        const pageValue = Number(req.query.page || 1);
        const pageSize = 20;
        const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : null;
        const from = req.query.from == null ? null : validateDateTime(req.query.from);
        const to = req.query.to == null ? null : validateDateTime(req.query.to);
        const agentId = req.query.agentId == null || req.query.agentId === '' ? null : validateId(req.query.agentId);
        if (!page || (req.query.from != null && !from) || (req.query.to != null && !to) ||
            (req.query.agentId != null && req.query.agentId !== '' && !agentId) ||
            (from && to && Date.parse(`${to.replace(' ', 'T')}Z`) <= Date.parse(`${from.replace(' ', 'T')}Z`))) {
            return res.status(400).json({ success: false, message: 'Invalid COREPAY page or date range' });
        }
        const total = await store.countRequests({ from, to, agentId });
        const totalPages = Math.ceil(total / pageSize);
        const safePage = Math.min(page, Math.max(totalPages, 1));
        const requests = await store.listRequests({
            from,
            to,
            agentId,
            limit: pageSize,
            offset: (safePage - 1) * pageSize
        });
        await childStore.ensureSchema();
        const accountProfit = (requestAlias, ownerAlias) => `CASE
            WHEN $1::bigint IS NULL THEN ${requestAlias}.profit_amount
            WHEN ${ownerAlias}.role = 'agent' AND ${ownerAlias}.id = $1::bigint
                 AND ${requestAlias}.child_agent_id = ${ownerAlias}.id
                THEN COALESCE(${requestAlias}.child_agent_profit_amount, 0)
            WHEN ${ownerAlias}.id = $1::bigint
                THEN ${requestAlias}.profit_amount - COALESCE(${requestAlias}.child_agent_profit_amount, 0)
            WHEN ${requestAlias}.child_agent_id = $1::bigint
                THEN COALESCE(${requestAlias}.child_agent_profit_amount, 0)
            WHEN ${ownerAlias}.role = 'agent' AND ${ownerAlias}.parent_agent_id = $1::bigint
                 AND ${requestAlias}.child_agent_id = ${ownerAlias}.id
                THEN ${requestAlias}.profit_amount - COALESCE(${requestAlias}.child_agent_profit_amount, 0)
            ELSE 0
        END`;
        const summaryResult = await store.db.query(`
            SELECT
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END) AS accepted,
                SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
                COALESCE(SUM(amount), 0) AS "totalAmount",
                COALESCE((SELECT SUM(${accountProfit('p', 'owner')}) FROM corepay_requests p
                    LEFT JOIN users owner ON owner.id = p.agent_id
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint OR p.child_agent_id = $1::bigint
                        OR (owner.role = 'agent' AND owner.parent_agent_id = $1::bigint
                            AND p.child_agent_id = owner.id))
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
                      AND p.type = 'deposit' AND p.status = 'accepted' AND p.profit_settled = TRUE), 0)
                    AS "corepayDepositProfit",
                COALESCE((SELECT SUM(${accountProfit('p', 'owner')}) FROM corepay_requests p
                    LEFT JOIN users owner ON owner.id = p.agent_id
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint OR p.child_agent_id = $1::bigint
                        OR (owner.role = 'agent' AND owner.parent_agent_id = $1::bigint
                            AND p.child_agent_id = owner.id))
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
                      AND p.type = 'withdraw' AND p.status = 'accepted'
                      AND p.refunded_at IS NULL AND p.profit_settled = TRUE), 0)
                    AS "corepayWithdrawalProfit",
                COALESCE((SELECT SUM(${accountProfit('p', 'owner')}) FROM merchant_wallet_requests p
                    LEFT JOIN users owner ON owner.id = p.agent_id
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint OR p.child_agent_id = $1::bigint
                        OR (owner.role = 'agent' AND owner.parent_agent_id = $1::bigint
                            AND p.child_agent_id = owner.id))
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
                      AND p.type = 'deposit' AND p.status = 'accepted'
                      AND COALESCE(p.profit_settled, TRUE) = TRUE), 0)
                    AS "merchantDepositProfit",
                COALESCE((SELECT SUM(${accountProfit('p', 'owner')}) FROM merchant_wallet_requests p
                    LEFT JOIN users owner ON owner.id = p.agent_id
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint OR p.child_agent_id = $1::bigint
                        OR (owner.role = 'agent' AND owner.parent_agent_id = $1::bigint
                            AND p.child_agent_id = owner.id))
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
                      AND p.type = 'withdraw' AND p.status = 'accepted'
                      AND COALESCE(p.profit_settled, TRUE) = TRUE), 0)
                    AS "merchantWithdrawalProfit",
                COALESCE((SELECT SUM(p.profit_amount) FROM agent_wallet_requests p
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint)
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
                      AND p.type = 'deposit' AND p.status = 'accepted'), 0)
                    AS "agentWalletDepositProfit",
                COALESCE((SELECT SUM(p.agent_profit) FROM agent_child_profit_ledger p
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint)
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)), 0)
                    AS "childAccountProfit",
                COALESCE((SELECT SUM(${accountProfit('p', 'owner')}) FROM corepay_requests p
                    LEFT JOIN users owner ON owner.id = p.agent_id
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint OR p.child_agent_id = $1::bigint
                        OR (owner.role = 'agent' AND owner.parent_agent_id = $1::bigint
                            AND p.child_agent_id = owner.id))
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
                      AND p.type = 'withdraw' AND p.status = 'accepted' AND p.refunded_at IS NULL
                      AND p.profit_settled IS NOT TRUE), 0)
                + COALESCE((SELECT SUM(${accountProfit('p', 'owner')}) FROM merchant_wallet_requests p
                    LEFT JOIN users owner ON owner.id = p.agent_id
                    WHERE ($1::bigint IS NULL OR p.agent_id = $1::bigint OR p.child_agent_id = $1::bigint
                        OR (owner.role = 'agent' AND owner.parent_agent_id = $1::bigint
                            AND p.child_agent_id = owner.id))
                      AND ($2::timestamptz IS NULL OR p.created_at >= $2::timestamptz)
                      AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
                      AND p.type = 'withdraw' AND p.status = 'accepted' AND p.profit_settled = FALSE), 0)
                    AS "pendingWithdrawalProfit"
            FROM corepay_requests
            WHERE ($1::bigint IS NULL OR agent_id = $1::bigint)
              AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
              AND ($3::timestamptz IS NULL OR created_at < $3::timestamptz)
        `, [agentId, from, to]);
        const summary = summaryResult.rows[0];
        res.json({ success: true, requests, summary, pagination: { page: safePage, pageSize, total, totalPages } });
    } catch (error) {
        console.error('Could not load COREPAY finance requests:', error.message);
        res.status(500).json({ success: false, message: 'Could not load COREPAY requests' });
    }
});

router.get('/requests/:id/receipt', async (req, res) => {
    const id = validateId(req.params.id);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid request ID' });
    const authorization = String(req.get('authorization') || '');
    let customer = null;
    if (/^Bearer\s+/i.test(authorization)) {
        customer = await appUser(req, res);
        if (!customer) return;
    } else {
        const admin = await rootAdmin(req, res, FINANCE_READ_ROLES);
        if (!admin) return;
    }
    try {
        if (customer) {
            const requestResult = await store.db.query('SELECT user_id FROM corepay_requests WHERE id = $1::bigint', [id]);
            const request = requestResult.rows[0];
            if (!request || String(request.user_id) !== String(customer.id)) {
                return res.status(404).json({ success: false, message: 'Receipt not found' });
            }
        }
        const receipt = await store.getReceipt(id);
        if (!receipt || !receipt.receipt_data) return res.status(404).json({ success: false, message: 'No receipt was attached' });
        sendInlineFile(res, receipt.receipt_mime, receipt.receipt_data);
    } catch (error) {
        console.error('Could not load COREPAY receipt:', error.message);
        res.status(500).json({ success: false, message: 'Could not load receipt' });
    }
});

router.get('/admin/requests/:id/messages', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid COREPAY request ID' });
    try {
        if (!await store.getRequestParticipants(id)) return res.status(404).json({ success: false, message: 'COREPAY request not found' });
        res.json({ success: true, messages: await store.listRequestMessages(id, 'root') });
    } catch (error) {
        console.error('Could not load Root COREPAY conversation:', error.message);
        res.status(500).json({ success: false, message: 'Could not load request messages' });
    }
});

router.get('/admin/receipt-retention', async (req, res) => {
    const admin = await rootAdmin(req, res, FINANCE_READ_ROLES);
    if (!admin) return;
    try {
        res.json({
            success: true,
            retentionDays: receiptRetention.RETENTION_DAYS,
            canDelete: ROOT_ROLES.has(admin.role),
            categories: await receiptRetention.getCounts()
        });
    } catch (error) {
        console.error('Could not load receipt retention counts:', error.message);
        res.status(500).json({ success: false, message: 'Could not load receipt retention counts' });
    }
});

router.post('/admin/requests/:id/review', async (req, res) => {
    const admin = await rootAdmin(req, res, ROOT_ROLES);
    if (!admin) return;
    const id = validateId(req.params.id);
    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (!id || !['accept', 'reject', 'pending'].includes(decision)) {
        return res.status(400).json({
            success: false,
            message: 'Choose a valid COREPAY deposit and review action.'
        });
    }
    try {
        const requestResult = await store.db.query(
            `SELECT id, type FROM corepay_requests
             WHERE id = $1::bigint`,
            [id]
        );
        const request = requestResult.rows[0];
        if (!request) return res.status(404).json({ success: false, message: 'COREPAY request not found.' });
        if (request.type !== 'deposit') {
            return res.status(409).json({
                success: false,
                message: 'This endpoint only reviews COREPAY deposits.'
            });
        }
        const updated = await store.reviewRequest(id, null, decision);
        const depositStatus = updated.status === 'accepted' ? 'approved' : updated.status;
        return res.json({
            success: true,
            status: updated.status,
            deposit_status: depositStatus,
            request: updated,
            message: `COREPAY deposit ${updated.status}.`
        });
    } catch (error) {
        const status = Number(error.status) >= 400 && Number(error.status) < 600
            ? Number(error.status)
            : /not found/i.test(error.message) ? 404
                : /already|duplicate|receipt|pending/i.test(error.message) ? 409 : 500;
        if (status === 500) console.error('Could not review COREPAY deposit:', error.message);
        return res.status(status).json({
            success: false,
            ...(error.request ? {
                status: error.request.status,
                deposit_status: error.request.status === 'accepted'
                    ? 'approved' : error.request.status,
                request: error.request
            } : {}),
            message: error.message || 'Could not review COREPAY deposit.'
        });
    }
});

router.post('/admin/receipt-retention/:category/delete', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    if (!Object.prototype.hasOwnProperty.call(receiptRetention.categories, req.params.category)) {
        return res.status(400).json({ success: false, message: 'Unsupported receipt category' });
    }
    try {
        const deletedCount = await receiptRetention.deleteEligible(req.params.category);
        console.info(`Root receipt retention cleanup by ${admin.username}: ${req.params.category} (${deletedCount})`);
        res.json({
            success: true,
            deletedCount,
            message: `Deleted ${deletedCount} eligible receipt image${deletedCount === 1 ? '' : 's'}`
        });
    } catch (error) {
        console.error('Could not delete expired receipt images:', error.message);
        res.status(500).json({ success: false, message: 'Could not delete eligible receipt images' });
    }
});

router.get('/admin/receipt-retention/cron', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
        return res.status(503).json({ success: false, message: 'Receipt retention cron is not configured' });
    }
    if (req.get('authorization') !== `Bearer ${secret}`) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    try {
        const deleted = await receiptRetention.purgeExpiredReceipts();
        res.json({ success: true, deleted });
    } catch (error) {
        console.error('Vercel receipt retention cleanup failed:', error.message);
        res.status(500).json({ success: false, message: 'Could not complete receipt retention cleanup' });
    }
});

router.post('/admin/requests/:id/messages', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    const recipientRole = req.body && req.body.recipientRole;
    const message = typeof (req.body && req.body.message) === 'string' ? req.body.message.trim().slice(0, 1000) : '';
    if (!id || !message || !['agent', 'customer'].includes(recipientRole)) {
        return res.status(400).json({ success: false, message: 'Choose an agent or customer and enter a message' });
    }
    try {
        const request = await store.getRequestParticipants(id);
        if (!request) return res.status(404).json({ success: false, message: 'COREPAY request not found' });
        const sent = await store.addRequestMessage({
            requestId: id,
            senderRole: 'root',
            senderName: admin.username,
            recipientRole,
            recipientId: recipientRole === 'agent' ? Number(request.agent_id) : Number(request.user_id),
            message
        });
        res.status(201).json({ success: true, message: 'Message sent', sent });
    } catch (error) {
        console.error('Could not send Root COREPAY message:', error.message);
        res.status(500).json({ success: false, message: error.message || 'Could not send message' });
    }
});

router.post('/admin/requests/:id/refill', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid COREPAY request ID' });
    const reason = typeof (req.body && req.body.reason) === 'string'
        ? req.body.reason.trim()
        : '';
    if (!reason || reason.length > 500) {
        return res.status(400).json({ success: false, message: 'Enter a refill reason of 1–500 characters' });
    }
    try {
        const refund = await store.refundAcceptedWithdrawal(id, admin, reason);
        res.json({
            success: true,
            refund,
            message: `Customer refunded ${refund.refundedAmount.toFixed(2)} ETB; agent withdrawal proceeds reversed ${refund.reversedAgentTransfer.toFixed(2)} ETB; agent profit reversed ${refund.reversedProfit.toFixed(2)} ETB. Reason: ${refund.reason}`
        });
    } catch (error) {
        const status = /not found/i.test(error.message) ? 404 : /already|only accepted|insufficient|changed/i.test(error.message) ? 409 : 500;
        if (status === 500) console.error('Could not refill COREPAY withdrawal:', error.message);
        res.status(status).json({ success: false, message: error.message || 'Could not refill this withdrawal' });
    }
});

router.post('/admin/requests/:id/finance-message', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    const message = typeof (req.body && req.body.message) === 'string' ? req.body.message.trim().slice(0, 1000) : '';
    if (!id || !message) return res.status(400).json({ success: false, message: 'Enter a message for the assigned agent' });
    try {
        if (!await store.updateFinanceMessage(id, message)) {
            return res.status(404).json({ success: false, message: 'COREPAY request not found' });
        }
        res.json({ success: true, message: 'Message sent to the assigned agent' });
    } catch (error) {
        console.error('Could not send COREPAY Finance message to agent:', error.message);
        res.status(500).json({ success: false, message: 'Could not send message to the agent' });
    }
});

router.get('/admin/agent-profit-settings/:agentId', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const agentId = validateId(req.params.agentId);
    if (!agentId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    try {
        const accountResult = await store.db.query(`SELECT id FROM users
            WHERE id = $1::bigint AND role IN ('master_agent', 'own_shop', 'agent')`, [agentId]);
        const account = accountResult.rows[0];
        if (!account) return res.status(404).json({ success: false, message: 'Agent account not found' });
        res.json({ success: true, settings: await store.getAgentProfitSettings(agentId) });
    } catch (error) {
        console.error('Could not load agent profit settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load agent profit settings' });
    }
});

router.put('/admin/agent-profit-settings/:agentId', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const agentId = validateId(req.params.agentId);
    const depositProfitPercent = req.body && req.body.depositProfitPercent;
    const withdrawProfitPercent = req.body && req.body.withdrawProfitPercent;
    const merchantDepositProfitPercent = req.body && req.body.merchantDepositProfitPercent;
    const merchantWithdrawProfitPercent = req.body && req.body.merchantWithdrawProfitPercent;
    const customerDepositProfitPercent = req.body && req.body.customerDepositProfitPercent;
    const withdrawalAvailabilityPeriod = req.body && req.body.withdrawalAvailabilityPeriod;
    const applyToMasterOwnShop = req.body && req.body.applyToMasterOwnShop === true;
    const validPercent = value => Number.isFinite(value) && value >= 0 && value <= 100 &&
        Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;
    if (!agentId || !validPercent(depositProfitPercent) || !validPercent(withdrawProfitPercent) ||
        (customerDepositProfitPercent != null && !validPercent(customerDepositProfitPercent)) ||
        (merchantDepositProfitPercent != null && !validPercent(merchantDepositProfitPercent)) ||
        (merchantWithdrawProfitPercent != null && !validPercent(merchantWithdrawProfitPercent)) ||
        (withdrawalAvailabilityPeriod != null &&
            !['none', 'daily', 'weekly', 'monthly'].includes(withdrawalAvailabilityPeriod))) {
        return res.status(400).json({
            success: false,
            message: 'Enter valid profit percentages from 0% to 100% and choose a valid withdrawal availability period'
        });
    }
    try {
        const accountResult = await store.db.query(`SELECT id FROM users
            WHERE id = $1::bigint AND role IN ('master_agent', 'own_shop', 'agent')`, [agentId]);
        const account = accountResult.rows[0];
        if (!account) return res.status(404).json({ success: false, message: 'Agent account not found' });
        let settings = await store.setAgentProfitSettings(
            agentId, depositProfitPercent, withdrawProfitPercent, admin.username,
            merchantDepositProfitPercent, merchantWithdrawProfitPercent, customerDepositProfitPercent,
            withdrawalAvailabilityPeriod
        );
        let affectedCount = 1;
        if (applyToMasterOwnShop) {
            const accounts = await store.db.query(
                `SELECT id FROM users WHERE role IN ('master_agent', 'own_shop')
                 AND COALESCE(status, 'active') = 'active' ORDER BY id`
            );
            for (const target of accounts.rows) {
                await store.setAgentProfitSettings(
                    Number(target.id), depositProfitPercent, withdrawProfitPercent, admin.username,
                    merchantDepositProfitPercent, merchantWithdrawProfitPercent, customerDepositProfitPercent,
                    withdrawalAvailabilityPeriod
                );
            }
            affectedCount = accounts.rows.length;
            settings = await store.getAgentProfitSettings(agentId);
        }
        res.json({
            success: true,
            settings,
            affectedCount,
            message: applyToMasterOwnShop
                ? `Agent profit percentages saved globally for ${affectedCount} Master Agent and Own Shop account(s)`
                : 'Agent profit percentages saved'
        });
    } catch (error) {
        console.error('Could not save agent profit settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save agent profit settings' });
    }
});

router.put('/admin/agent-merchant-profit-settings/:agentId', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const agentId = validateId(req.params.agentId);
    const body = req.body || {};
    const merchantDepositProfitPercent = body.merchantDepositProfitPercent;
    const merchantWithdrawProfitPercent = body.merchantWithdrawProfitPercent;
    const applyToMasterOwnShop = body.applyToMasterOwnShop === true;
    const validPercent = value => typeof value === 'number' && Number.isFinite(value) &&
        value >= 0 && value <= 100 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;
    if (!agentId || !validPercent(merchantDepositProfitPercent) || !validPercent(merchantWithdrawProfitPercent)) {
        return res.status(400).json({
            success: false,
            message: 'Enter Merchant ID deposit and withdrawal profit percentages from 0% to 100%, with up to 2 decimal places'
        });
    }
    try {
        const accountResult = await store.db.query(`SELECT id FROM users
            WHERE id = $1::bigint AND role IN ('master_agent', 'own_shop', 'agent')`, [agentId]);
        if (!accountResult.rows[0]) {
            return res.status(404).json({ success: false, message: 'Agent account not found' });
        }
        let settings = await store.setAgentMerchantProfitSettings(
            agentId, merchantDepositProfitPercent, merchantWithdrawProfitPercent, admin.username
        );
        let affectedCount = 1;
        if (applyToMasterOwnShop) {
            const accounts = await store.db.query(
                `SELECT id FROM users WHERE role IN ('master_agent', 'own_shop')
                 AND COALESCE(status, 'active') = 'active' ORDER BY id`
            );
            for (const target of accounts.rows) {
                await store.setAgentMerchantProfitSettings(
                    Number(target.id), merchantDepositProfitPercent, merchantWithdrawProfitPercent, admin.username
                );
            }
            affectedCount = accounts.rows.length;
            settings = await store.getAgentProfitSettings(agentId);
        }
        res.json({
            success: true,
            settings,
            affectedCount,
            message: applyToMasterOwnShop
                ? `Merchant ID profit settings saved globally for ${affectedCount} Master Agent and Own Shop account(s)`
                : 'Merchant ID customer transfer profit settings saved'
        });
    } catch (error) {
        console.error('Could not save Merchant ID profit settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save Merchant ID profit settings' });
    }
});

router.post('/admin/requests/:id/message', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    const message = typeof (req.body && req.body.message) === 'string' ? req.body.message.trim().slice(0, 1000) : '';
    if (!id || !message) return res.status(400).json({ success: false, message: 'Enter a message' });
    try {
        if (!await store.updateMessage(id, null, message)) return res.status(404).json({ success: false, message: 'COREPAY request not found' });
        res.json({ success: true, message: 'Finance message saved' });
    } catch (error) {
        console.error('Could not save COREPAY Finance message:', error.message);
        res.status(500).json({ success: false, message: 'Could not save message' });
    }
});

router.delete('/admin/requests/:id', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid request ID' });
    try {
        if (!await store.deleteRequest(id, null)) {
            return res.status(409).json({ success: false, message: 'Only pending or rejected requests can be deleted' });
        }
        res.json({ success: true, message: 'COREPAY request deleted' });
    } catch (error) {
        console.error('Could not delete COREPAY Finance request:', error.message);
        res.status(500).json({ success: false, message: 'Could not delete request' });
    }
});

router.get('/admin/agent-wallet-requests', async (req, res) => {
    const admin = await rootAdmin(req, res, FINANCE_READ_ROLES);
    if (!admin) return;
    try {
        const paginated = req.query.page != null;
        const pageValue = Number(req.query.page || 1);
        const pageSize = 20;
        const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : null;
        const from = req.query.from == null || req.query.from === '' ? null : validateDateTime(req.query.from);
        const to = req.query.to == null || req.query.to === '' ? null : validateDateTime(req.query.to);
        const agentId = req.query.agentId == null || req.query.agentId === '' ? null : validateId(req.query.agentId);
        const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
        const type = ['deposit', 'withdraw'].includes(req.query.type) ? req.query.type : '';
        const status = ['pending', 'accepted', 'rejected'].includes(req.query.status) ? req.query.status : '';
        if (!page || (req.query.from != null && req.query.from !== '' && !from) ||
            (req.query.to != null && req.query.to !== '' && !to) ||
            (req.query.agentId != null && req.query.agentId !== '' && !agentId) ||
            (req.query.type != null && req.query.type !== '' && !['deposit', 'withdraw'].includes(req.query.type)) ||
            (req.query.status != null && req.query.status !== '' && !['pending', 'accepted', 'rejected'].includes(req.query.status)) ||
            (from && to && Date.parse(`${to.replace(' ', 'T')}Z`) <= Date.parse(`${from.replace(' ', 'T')}Z`))) {
            return res.status(400).json({ success: false, message: 'Invalid wallet request filters' });
        }
        const filters = { from, to, agentId, search, type, status };
        const total = await store.countAgentWalletRequests(filters);
        const summary = await store.getAgentWalletRequestSummary(filters);
        if (!paginated) {
            return res.json({
                success: true,
                requests: await store.listAgentWalletRequests(null, { ...filters, limit: 500 }),
                summary
            });
        }
        const totalPages = Math.ceil(total / pageSize);
        const safePage = Math.min(page, Math.max(totalPages, 1));
        const requests = await store.listAgentWalletRequests(null, {
            ...filters,
            limit: pageSize,
            offset: (safePage - 1) * pageSize
        });
        res.json({
            success: true,
            requests,
            summary,
            pagination: { page: safePage, pageSize, total, totalPages }
        });
    } catch (error) {
        console.error('Could not load agent wallet requests:', error.message);
        res.status(500).json({ success: false, message: 'Could not load agent wallet requests' });
    }
});

router.get('/admin/agent-wallet-requests/:id/receipt', async (req, res) => {
    const admin = await rootAdmin(req, res, FINANCE_READ_ROLES);
    if (!admin) return;
    const id = validateId(req.params.id);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid wallet request ID' });
    try {
        const receipt = await store.getAgentWalletReceipt(id);
        if (!receipt || !receipt.receipt_data) return res.status(404).json({ success: false, message: 'No receipt was attached' });
        sendInlineFile(res, receipt.receipt_mime, receipt.receipt_data);
    } catch (error) {
        console.error('Could not load agent wallet receipt:', error.message);
        res.status(500).json({ success: false, message: 'Could not load wallet receipt' });
    }
});

router.post('/admin/agent-wallet-requests/:id/review', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    const decision = req.body && req.body.decision;
    const message = typeof (req.body && req.body.message) === 'string'
        ? req.body.message.trim().slice(0, 1000)
        : '';
    if (!id || !['accept', 'reject'].includes(decision)) {
        return res.status(400).json({ success: false, message: 'Choose a valid wallet request and decision' });
    }
    try {
        const request = await store.reviewAgentWalletRequest(id, admin, decision, message);
        res.json({
            success: true,
            request,
            message: `Agent wallet request ${request.status}`
        });
    } catch (error) {
        const status = /not found/i.test(error.message) ? 404 : /already|balance|profit|choose|changed|must be approved through the selected Own Shop|Root allows one withdrawal|withdrawal request is already pending/i.test(error.message) ? 409 : 500;
        if (status === 500) console.error('Could not review agent wallet request:', error.message);
        res.status(status).json({ success: false, message: error.message || 'Could not review wallet request' });
    }
});

router.delete('/admin/agent-wallet-requests/:id', async (req, res) => {
    const admin = await rootAdmin(req, res);
    if (!admin) return;
    const id = validateId(req.params.id);
    if (!id) return res.status(400).json({ success: false, message: 'Invalid wallet request ID' });
    try {
        if (!await store.deleteAgentWalletRequest(id)) {
            return res.status(409).json({ success: false, message: 'Only pending or rejected wallet requests can be deleted' });
        }
        res.json({ success: true, message: 'Agent wallet request deleted' });
    } catch (error) {
        console.error('Could not delete agent wallet request:', error.message);
        res.status(500).json({ success: false, message: 'Could not delete wallet request' });
    }
});

module.exports = router;
