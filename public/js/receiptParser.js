(function (global) {
    const bankAliases = {
        cbe: ['cbe', 'cbe bank', 'cbe-bank', 'commercial bank of ethiopia', 'commercial bank of ethiopia cbe'],
        boa: ['boa', 'bank of abyssinia', 'bank of abyssinia boa', 'abyssinia bank'],
        telebirr: ['telebirr'],
        mpesa: ['mpesa', 'm-pesa', 'mpesa ethiopia'],
        cbebirr: ['cbe birr', 'cbe-birr', 'cbebirr'],
        dashen: ['dashen', 'dashen bank', 'amole', 'amole dashen bank'],
        awash: ['awash', 'awash bank'],
        siinqee: ['siinqee', 'siinqee bank'],
        kaafiebirr: ['kaafiebirr', 'kaafie birr', 'ebirr', 'e-birr'],
        coopayebirr: ['coopayebirr', 'coopay ebirr', 'coopaye birr'],
        zemen: ['zemen', 'zemen bank']
    };
    const bankByAlias = new Map();
    Object.keys(bankAliases).forEach(bank => {
        bankAliases[bank].forEach(alias => {
            bankByAlias.set(alias.toLowerCase().replace(/[^a-z0-9]/g, ''), bank);
        });
    });

    const TESSERACT_SCRIPT_URL =
        'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
    let tesseractScriptPromise = null;
    let tesseractWorkerPromise = null;

    function normalizeBank(bank) {
        return bankByAlias.get(String(bank || '').toLowerCase().replace(/[^a-z0-9]/g, '')) || '';
    }

    function cleanToken(value) {
        return String(value || '').trim().replace(/^[\s:;,#=-]+|[\s.,;:!?)}\]]+$/g, '');
    }

    function extractUrl(text, pattern) {
        const match = text.match(pattern);
        return match ? cleanToken(match[0]) : '';
    }

    function extractLabeledReference(text) {
        const match = text.match(
            /(?:transaction(?:\s*(?:number|no\.?|id))?|reference(?:\s*(?:number|no\.?|id))?|receipt(?:\s*(?:number|no\.?|id))?|ref(?:\s*(?:no\.?|number))?|txn(?:\s*id)?)\s*[:#=\-]?\s*([A-Z0-9][A-Z0-9._/-]{3,})/i
        );
        return match ? cleanToken(match[1]) : '';
    }

    function extractPhone(text, includeKenya = false) {
        const labeled = text.match(
            /(?:phone|mobile|msisdn)(?:\s*(?:number|no\.?))?\s*[:#=\-]?\s*(\+?\d[\d\s().-]{7,17})/i
        );
        if (labeled) {
            const digits = labeled[1].replace(/[^\d+]/g, '');
            if (/^(?:\+?251)?0?9\d{8}$/.test(digits)) return digits;
            if (includeKenya && /^0?7\d{8}$/.test(digits)) return digits;
        }
        const patterns = includeKenya
            ? [/\b(?:\+?251)?0?9\d{8}\b/, /\b0?7\d{8}\b/]
            : [/\b(?:\+?251)?0?9\d{8}\b/];
        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (match) return match[0].replace(/[^\d+]/g, '');
        }
        return '';
    }

    function extractLabeledAccount(text, roles) {
        const rolePattern = roles.join('|');
        const match = text.match(new RegExp(
            `(?:${rolePattern})\\s*(?:bank\\s*)?(?:account|acct|a/c)(?:\\s*(?:number|no\\.?|last\\s*(?:5|8|13)(?:\\s*digits)?))?(?:\\s*\\(\\s*last\\s*(?:5|8|13)(?:\\s*digits)?\\s*\\))?\\s*[:#=\\-]?\\s*(\\d[\\d\\s-]{4,19})`,
            'i'
        ));
        return match ? match[1].replace(/\D/g, '') : '';
    }

    function extractReceiptUrl(text) {
        return extractUrl(
            text,
            /(?:https?:\/\/)?(?:www\.)?receipt\.ebirr\.com\/coopay\/[^\s<>"']*/i
        );
    }

    function extractGeneralUrl(text) {
        return extractUrl(text, /https?:\/\/[^\s<>"']+/i);
    }

    function extractStandaloneReference(text) {
        const value = cleanToken(text);
        if (/^(?:FT[A-Z0-9]{6,}|CI[A-Z0-9]{6,}|SDE[A-Z0-9]{5,}|AB[A-Z0-9]{5,})$/i.test(value)) {
            return value;
        }
        if (/^\d{8,12}$/.test(value)) return value;
        return '';
    }

    function referenceForBank(bank, text) {
        const cbeUrl = extractUrl(
            text,
            /(?:https?:\/\/)?(?:www\.)?mbrec(?:eipt|iept)\.cbe\.com\.et(?:[/?#][^\s<>"']*)?/i
        );
        const coopayUrl = extractReceiptUrl(text);
        const generalUrl = extractGeneralUrl(text);

        if (bank === 'cbe' && cbeUrl) return { reference: cbeUrl, receiptUrl: cbeUrl, confidence: 0.96 };
        if (bank === 'coopayebirr' && coopayUrl) {
            return { reference: coopayUrl, receiptUrl: coopayUrl, confidence: 0.96 };
        }
        if (generalUrl && ['boa', 'telebirr', 'mpesa', 'cbebirr', 'dashen', 'awash', 'siinqee', 'kaafiebirr'].includes(bank)) {
            return { reference: generalUrl, receiptUrl: generalUrl, confidence: 0.88 };
        }

        const labeled = extractLabeledReference(text);
        if (labeled) return { reference: labeled, confidence: 0.9, labeled: true };

        const bankPatterns = {
            cbe: /\bFT[A-Z0-9]{6,}\b/i,
            boa: /\bAB[A-Z0-9]{5,}\b/i,
            telebirr: /\bCI[A-Z0-9]{6,}\b/i,
            mpesa: /\bSDE[A-Z0-9]{5,}\b/i,
            cbebirr: null,
            dashen: null,
            awash: null,
            siinqee: null,
            kaafiebirr: null,
            coopayebirr: null
        };
        const pattern = bankPatterns[bank];
        const match = pattern && text.match(pattern);
        if (match) return { reference: match[0], confidence: 0.88 };

        if (bank === 'cbebirr') {
            const number = text.match(/\b\d{8,12}\b/);
            const phone = extractPhone(text);
            const receiptNumber = number && number[0] !== phone ? number[0] : '';
            if (receiptNumber) return { reference: receiptNumber, confidence: 0.78 };
        }

        const standalone = extractStandaloneReference(text);
        if (standalone) return { reference: standalone, confidence: 0.72 };
        return null;
    }

    function emptyResult(bank, text, warning) {
        return {
            bank,
            fields: {},
            confidence: 0,
            lowConfidence: true,
            warning: warning || '',
            rawText: text,
            source: 'receipt'
        };
    }

    function parseReceiptTextByBank(bankName, rawText) {
        const bank = normalizeBank(bankName);
        const text = typeof rawText === 'string' ? rawText.trim() : '';
        if (!bank) return emptyResult('', text, 'Select a supported bank to parse this receipt.');
        if (!text) return emptyResult(bank, text, 'No receipt text was detected. Enter the details manually.');
        if (bank === 'zemen') {
            return emptyResult(bank, text, 'Zemen receipts require a manual check; automatic parsing is not supported.');
        }

        if (bank === 'coopayebirr') {
            const receiptUrl = extractReceiptUrl(text);
            if (receiptUrl) {
                return {
                    bank,
                    fields: { reference: receiptUrl, receiptUrl },
                    confidence: 0.96,
                    lowConfidence: false,
                    rawText: text,
                    source: 'receipt'
                };
            }
            if (/^\s*(?:(?:ref(?:erence)?(?:\s*(?:no\.?|number))?)\s*[:#=\-]\s*[A-Z0-9]{5,}|[0-9]{8,12})\s*$/i.test(text)) {
                return emptyResult(bank, text, 'COOPAYEBIRR needs the receipt link, token, or full SMS; a standalone Ref number is not enough.');
            }
            if (/^[A-Z0-9]{5,}$/i.test(text)) {
                return {
                    bank,
                    fields: { reference: text },
                    confidence: 0.78,
                    lowConfidence: false,
                    rawText: text,
                    source: 'receipt'
                };
            }
            return {
                bank,
                fields: { reference: text, smsText: text },
                confidence: text.length >= 12 ? 0.72 : 0.5,
                lowConfidence: text.length < 12,
                rawText: text,
                source: 'receipt'
            };
        }

        const parsedReference = referenceForBank(bank, text);
        if (!parsedReference && bank === 'mpesa' && text.length >= 12) {
            return {
                bank,
                fields: { reference: text, smsText: text },
                confidence: 0.66,
                lowConfidence: false,
                rawText: text,
                source: 'receipt'
            };
        }
        if (!parsedReference) {
            return emptyResult(bank, text, 'Could not confidently identify a reference. Enter it manually.');
        }

        const fields = { reference: parsedReference.reference };
        if (parsedReference.receiptUrl) fields.receiptUrl = parsedReference.receiptUrl;

        if (bank === 'cbe') {
            if (!parsedReference.receiptUrl) fields.receiptId = parsedReference.reference;
            if (/^FT/i.test(parsedReference.reference)) {
                const receiverAccount = extractLabeledAccount(text, ['receiver', 'recipient', 'beneficiary', 'to']);
                if (receiverAccount && /^\d{8,13}$/.test(receiverAccount)) {
                    fields.receiverAccount = receiverAccount;
                }
            }
        } else if (bank === 'boa') {
            fields.referenceNumber = parsedReference.reference;
            let senderAccount = extractLabeledAccount(text, ['sender', 'from', 'payer']);
            if (!senderAccount) {
                const lastDigits = text.match(/(?:sender|from|account)[^\d]{0,20}(\d{5})\b/i) ||
                    text.match(/[+|]\s*(\d{5})\b/);
                senderAccount = lastDigits ? lastDigits[1] : '';
            }
            if (senderAccount && /^\d{5,16}$/.test(senderAccount)) fields.senderAccount = senderAccount;
        } else if (bank === 'cbebirr') {
            const phone = extractPhone(text);
            const receiptNumber = /^\d{8,12}$/.test(parsedReference.reference)
                ? parsedReference.reference
                : '';
            if (receiptNumber) fields.receiptNumber = receiptNumber;
            if (phone) fields.phone = phone;
        } else if (bank === 'telebirr' || bank === 'mpesa') {
            fields.transactionNumber = parsedReference.reference;
            if (bank === 'mpesa' && parsedReference.reference === text) fields.smsText = text;
        } else {
            fields.referenceNumber = parsedReference.reference;
            if (bank === 'kaafiebirr') {
                const phone = extractPhone(text);
                if (phone) fields.phone = phone;
            }
        }

        let warning = '';
        if (bank === 'cbe' && /^FT/i.test(parsedReference.reference) && !fields.receiverAccount) {
            warning = 'Legacy CBE FT references may also require the receiver account; check the receipt before submitting.';
        } else if (bank === 'boa' && !fields.senderAccount) {
            warning = 'BOA sender account details were not detected; enter them manually if required.';
        } else if (bank === 'cbebirr' && !fields.phone) {
            warning = 'CBE Birr phone number was not detected; enter it manually if required.';
        }

        return {
            bank,
            fields,
            confidence: parsedReference.confidence,
            lowConfidence: parsedReference.confidence < 0.6,
            warning,
            rawText: text,
            source: 'receipt'
        };
    }

    function parseSmsTextByBank(bank, smsText) {
        const result = parseReceiptTextByBank(bank, smsText);
        return { ...result, source: 'sms' };
    }

    function loadTesseractScript() {
        if (global.Tesseract) return Promise.resolve(global.Tesseract);
        if (tesseractScriptPromise) return tesseractScriptPromise;
        if (!global.document || !global.document.head) {
            return Promise.reject(new Error('Receipt OCR is unavailable in this browser.'));
        }

        tesseractScriptPromise = new Promise((resolve, reject) => {
            const script = global.document.createElement('script');
            script.src = TESSERACT_SCRIPT_URL;
            script.async = true;
            script.onload = () => global.Tesseract
                ? resolve(global.Tesseract)
                : reject(new Error('Receipt OCR could not be initialized.'));
            script.onerror = () => reject(new Error('Could not load receipt OCR. Enter the details manually.'));
            global.document.head.appendChild(script);
        }).catch(error => {
            tesseractScriptPromise = null;
            throw error;
        });
        return tesseractScriptPromise;
    }

    async function getTesseractWorker() {
        if (!tesseractWorkerPromise) {
            tesseractWorkerPromise = loadTesseractScript()
                .then(Tesseract => Tesseract.createWorker('eng', 1))
                .catch(error => {
                    tesseractWorkerPromise = null;
                    throw error;
                });
        }
        return tesseractWorkerPromise;
    }

    async function scanReceiptImageByBank(bank, file) {
        if (!file || typeof file.type !== 'string' || !/^image\/(?:jpeg|png)$/i.test(file.type)) {
            throw new Error('Choose a JPG or PNG receipt image to scan.');
        }
        const worker = await getTesseractWorker();
        const recognition = await worker.recognize(file);
        const rawText = recognition && recognition.data && typeof recognition.data.text === 'string'
            ? recognition.data.text
            : '';
        const ocrConfidence = Math.max(0, Math.min(1,
            Number(recognition && recognition.data && recognition.data.confidence) / 100 || 0
        ));
        const parsed = parseReceiptTextByBank(bank, rawText);
        const confidence = Math.min(parsed.confidence, ocrConfidence);
        return {
            ...parsed,
            source: 'receipt',
            ocrConfidence,
            confidence,
            lowConfidence: parsed.lowConfidence || confidence < 0.55 || !parsed.fields.reference
        };
    }

    const api = { parseReceiptTextByBank, parseSmsTextByBank, scanReceiptImageByBank };
    global.ReceiptParser = api;
    global.parseReceiptTextByBank = parseReceiptTextByBank;
    global.parseSmsTextByBank = parseSmsTextByBank;
    global.scanReceiptImageByBank = scanReceiptImageByBank;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
