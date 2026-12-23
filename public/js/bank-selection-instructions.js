(function (global) {
    const instructions = {
        cbe: {
            name: 'CBE',
            deposit: {
                text: 'Enter the receipt ID or mbreciept.cbe.com.et URL. Legacy FT references also need the receiver account (13 digits or last 8).',
                example: 'FT24123456789 or receipt link'
            },
            withdraw: {
                text: 'Enter the 13-digit account number and full account holder name.',
                example: '1001234567890 · Full Name'
            }
        },
        boa: {
            name: 'BOA',
            deposit: {
                text: 'Enter the reference or receipt and sender account (8–16 digits or last 5).',
                example: 'AB1234567 + 54321'
            },
            withdraw: {
                text: 'Enter the 8–16 digit account number and account holder name.',
                example: '12345678 · Full Name'
            }
        },
        telebirr: {
            name: 'Telebirr',
            deposit: {
                text: 'Enter the transaction number or reference.',
                example: 'CI98K7L6M5'
            },
            withdraw: {
                text: 'Enter the phone number registered with Telebirr.',
                example: '0911223344'
            }
        },
        mpesa: {
            name: 'MPESA',
            deposit: {
                text: 'Enter the transaction number, receipt URL, or complete SMS text.',
                example: 'SDE45F6G7H'
            },
            withdraw: {
                text: 'Enter the phone number registered with MPESA.',
                example: '0711223344'
            }
        },
        cbebirr: {
            name: 'CBE Birr',
            deposit: {
                text: 'Enter the receipt number or reference and the phone number used for payment.',
                example: '987654321 + 0911223344'
            },
            withdraw: {
                text: 'Enter the phone number registered with CBE Birr.',
                example: '0911223344'
            }
        },
        dashen: {
            name: 'Dashen Bank',
            deposit: {
                text: 'Enter the reference or receipt number, or a supported receipt URL/token.',
                example: 'REF123456'
            },
            withdraw: {
                text: 'Enter the account number and full account holder name.',
                example: '1234567890123 · Full Name'
            }
        },
        awash: {
            name: 'Awash Bank',
            deposit: {
                text: 'Enter the reference or receipt number, or a supported receipt URL/token.',
                example: 'REF123456'
            },
            withdraw: {
                text: 'Enter the account number and full account holder name.',
                example: '1234567890123 · Full Name'
            }
        },
        siinqee: {
            name: 'Siinqee',
            deposit: {
                text: 'Enter the reference or receipt number, or a supported receipt URL/token.',
                example: 'REF123456'
            },
            withdraw: {
                text: 'Enter the account number and full account holder name.',
                example: '1234567890123 · Full Name'
            }
        },
        kaafiebirr: {
            name: 'KAAFIEBIRR',
            deposit: {
                text: 'Enter the reference or full receipt URL. The phone number is optional.',
                example: 'REF123456 or full receipt URL'
            },
            withdraw: {
                text: 'Enter the phone number or account number for KAAFIEBIRR.',
                example: '0911223344'
            }
        },
        coopayebirr: {
            name: 'COOPAYEBIRR',
            deposit: {
                text: 'Enter a receipt.ebirr.com/coopay/ link, token, or the full SMS.',
                example: 'https://receipt.ebirr.com/coopay/AbCdEf12',
                warning: 'SMS Ref alone is not enough.'
            },
            withdraw: {
                text: 'Enter the phone number or account number for COOPAYEBIRR.',
                example: '0911223344'
            }
        },
        zemen: {
            name: 'Zemen Bank',
            deposit: {
                text: 'Direct auto-verification is unsupported for Zemen; the transaction must be checked manually.',
                example: 'REF123456',
                warning: 'Manual check only.'
            },
            withdraw: {
                text: 'Enter the account number and full account holder name.',
                example: '1234567890123 · Full Name'
            }
        }
    };

    const aliases = {
        cbe: ['cbe', 'cbe bank', 'cbe-bank', 'commercial bank of ethiopia', 'commercial bank of ethiopia cbe'],
        boa: ['boa', 'bank of abyssinia', 'abyssinia bank'],
        telebirr: ['telebirr'],
        mpesa: ['mpesa', 'm-pesa', 'mpesa ethiopia'],
        cbebirr: ['cbe birr', 'cbe-birr', 'cbebirr'],
        dashen: ['dashen', 'dashen bank', 'amole', 'amole dashen bank'],
        awash: ['awash', 'awash bank'],
        siinqee: ['siinqee', 'siinqee bank'],
        kaafiebirr: ['kaafiebirr', 'kaafie birr', 'ebirr', 'e-birr'],
        coopayebirr: ['coopayebirr', 'coopaye birr', 'coopay ebirr'],
        zemen: ['zemen', 'zemen bank']
    };

    const bankByAlias = new Map();
    Object.keys(aliases).forEach(key => {
        aliases[key].forEach(alias => {
            bankByAlias.set(alias.toLowerCase().replace(/[^a-z0-9]/g, ''), key);
        });
    });

    function resolve(bank, mode) {
        if (mode !== 'deposit' && mode !== 'withdraw') return null;
        const normalized = String(bank || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const key = bankByAlias.get(normalized);
        return key ? { bank: key, ...instructions[key][mode] } : null;
    }

    function render(target, bank, mode) {
        if (!target) return;
        const entry = resolve(bank, mode);
        target.replaceChildren();
        target.hidden = !entry;
        if (!entry) return;

        const title = global.document.createElement('strong');
        title.textContent = entry.name;
        const message = global.document.createElement('span');
        message.textContent = ` ${entry.text} Example: `;
        const example = global.document.createElement('code');
        example.textContent = entry.example;
        target.append(title, message, example);
        if (entry.warning) {
            const warning = global.document.createElement('strong');
            warning.className = 'bank-selection-instruction-warning';
            warning.textContent = ` ${entry.warning}`;
            target.appendChild(warning);
        }
    }

    global.BankSelectionInstructions = { resolve, render };
})(window);
