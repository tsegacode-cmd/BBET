(function (global) {
    const wallets = [
        { id: 'telebirr', name: 'Telebirr', provider: 'telebirr', mark: 'T', color: '#078b51', logo: '/media/Telebirrlogo.png' },
        { id: 'kaafiebirr', name: 'KAAFIEBIRR', provider: 'ebirr', mark: 'KA', color: '#168b64', logo: '/media/EBIRR.png' },
        { id: 'coopayebirr', name: 'COOPAYEBIRR', provider: 'bank', mark: 'CO', color: '#18834a' },
        { id: 'cbe', name: 'CBE Birr', provider: 'cbe', mark: 'CBE', color: '#2b7cba', logo: '/media/cbebirr.png' },
        { id: 'wallet-amole', name: 'Amole (Dashen Bank)', provider: 'bank', mark: 'A', color: '#d89b20' },
        { id: 'wallet-coopay', name: 'Coopay (Cooperative Bank of Oromia)', provider: 'bank', mark: 'CO', color: '#18834a' },
        { id: 'wallet-hellocash', name: 'HelloCash', provider: 'bank', mark: 'HC', color: '#269cc1' },
        { id: 'wallet-kacha', name: 'Kacha', provider: 'bank', mark: 'K', color: '#7655c7' },
        { id: 'wallet-mbirr', name: 'M-Birr', provider: 'bank', mark: 'MB', color: '#2e8b57' },
        { id: 'wallet-mpesa', name: 'MPESA', provider: 'bank', mark: 'M', color: '#df2530' },
        { id: 'wallet-yaya', name: 'Yaya Wallet', provider: 'bank', mark: 'Y', color: '#2056a0' }
    ];

    const banks = [
        ['Abay Bank', 'AB', '#087b42'],
        ['Addis International Bank', 'AIB', '#2d74b9'],
        ['Ahadu Bank', 'AH', '#279568'],
        ['Amhara Bank', 'AM', '#0a7f4e'],
        ['Awash Bank', 'AW', '#1b8754'],
        ['BOA', 'BOA', '#d2a42b'],
        ['Bank of Abyssinia', 'BOA', '#d2a42b'],
        ['Berhan Bank', 'BB', '#2588aa'],
        ['Bunna Bank', 'BU', '#398951'],
        ['Commercial Bank of Ethiopia (CBE)', 'CBE', '#2075b8'],
        ['Cooperative Bank of Oromia', 'CBO', '#1a8548'],
        ['Dashen Bank', 'DB', '#d9a51f'],
        ['Debub Global Bank', 'DGB', '#177c5a'],
        ['Enat Bank', 'EN', '#c23972'],
        ['Gadaa Bank', 'GB', '#138a5b'],
        ['Goh Betoch Bank', 'GB', '#278e58'],
        ['Hibret Bank', 'HB', '#1b82a5'],
        ['Hijra Bank', 'HJ', '#17805e'],
        ['Lion International Bank', 'LIB', '#b68824'],
        ['Nib International Bank', 'NIB', '#166fa9'],
        ['Omo Bank', 'OM', '#16815b'],
        ['Oromia International Bank', 'OIB', '#0a8654'],
        ['Rammis Bank', 'RB', '#247d9c'],
        ['Shabelle Bank', 'SB', '#298954'],
        ['Sidama Bank', 'SDB', '#298a5c'],
        ['Siket Bank', 'SK', '#187ba3'],
        ['SIINQEE', 'SI', '#138458'],
        ['Siinqee Bank', 'SI', '#138458'],
        ['Tsehay Bank', 'TB', '#e3a728'],
        ['Tsedey Bank', 'TD', '#188258'],
        ['United Bank', 'UB', '#267d59'],
        ['Wegagen Bank', 'WB', '#259657'],
        ['ZamZam Bank', 'ZZ', '#18845f'],
        ['ZEMEN', 'ZB', '#3482a5'],
        ['Zemen Bank', 'ZB', '#3482a5']
    ].map(([name, mark, color]) => ({
        id: `bank-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name,
        provider: 'bank',
        mark,
        color,
        type: 'bank'
    }));

    wallets.forEach(wallet => { wallet.type = 'wallet'; });
    const providers = [...wallets, ...banks];
    const byId = new Map(providers.map(provider => [provider.id, provider]));
    const byName = new Map(providers.map(provider => [provider.name.toLocaleLowerCase(), provider]));
    const manualLogoIdsByName = new Map([
        ['telebirr', 'telebirr'],
        ['e-birr', 'e-birr'],
        ['ebirr', 'ebirr'],
        ['kaafiebirr', 'kaafiebirr'],
        ['coopayebirr', 'coopayebirr'],
        ['mpesa', 'mpesa-ethiopia'],
        ['boa', 'abyssinia'],
        ['siinqee', 'siinqee'],
        ['zemen', 'zemen'],
        ['cbe birr', 'cbe-birr'],
        ['amole (dashen bank)', 'amole'],
        ['coopay (cooperative bank of oromia)', 'coopay'],
        ['hellocash', 'hello-cash'],
        ['kacha', 'kacha'],
        ['m-birr', 'm-birr'],
        ['m-pesa', 'm-pesa-ethiopia'],
        ['yaya wallet', 'yaya-wallet'],
        ['commercial bank of ethiopia (cbe)', 'cbe'],
        ['bank of abyssinia', 'abyssinia'],
        ['abay bank', 'abay'],
        ['addis international bank', 'addis-international'],
        ['ahadu bank', 'ahadu'],
        ['amhara bank', 'amhara'],
        ['awash bank', 'awash'],
        ['berhan bank', 'berhan'],
        ['bunna bank', 'bunna'],
        ['cooperative bank of oromia', 'cooperative-bank-of-oromia'],
        ['dashen bank', 'dashen'],
        ['debub global bank', 'debub-global'],
        ['enat bank', 'enat'],
        ['gadaa bank', 'gadaa'],
        ['goh betoch bank', 'goh-betoch'],
        ['hibret bank', 'hibret'],
        ['hijra bank', 'hijra'],
        ['lion international bank', 'lion'],
        ['nib international bank', 'nib'],
        ['omo bank', 'omo'],
        ['oromia international bank', 'oromia-international'],
        ['oromia bank', 'oromia-bank'],
        ['rammis bank', 'rammis'],
        ['shabelle bank', 'shabelle'],
        ['sidama bank', 'sidama'],
        ['siket bank', 'siket'],
        ['siinqee bank', 'siinqee'],
        ['tsehay bank', 'tsehay'],
        ['tsedey bank', 'tsedey'],
        ['united bank', 'united'],
        ['wegagen bank', 'wegagen'],
        ['zamzam bank', 'zamzam'],
        ['zemen bank', 'zemen']
    ]);
    const legacyLogoIdsByName = new Map([
        ['telebirr', 'logo_telebirr'],
        ['e-birr', 'logo_ebirr'],
        ['cbe birr', 'logo_cbe_birr'],
        ['commercial bank of ethiopia (cbe)', 'logo_cbe_bank'],
        ['awash bank', 'logo_awash_bank'],
        ['bank of abyssinia', 'logo_abyssinia_bank'],
        ['dashen bank', 'logo_dashen_bank']
    ]);
    let savedLogos = {};
    let logoLoadPromise = null;
    let logosLoaded = false;

    function loadProviderLogos() {
        if (!logoLoadPromise) {
            if (typeof global.fetch !== 'function') {
                logosLoaded = true;
                logoLoadPromise = Promise.resolve();
                return logoLoadPromise;
            }
            logoLoadPromise = global.fetch('/api/deposit-settings', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            }).then(async response => {
                const result = await response.json();
                if (!response.ok || !result.success || !result.settings) {
                    throw new Error(result.message || `Payment logo settings failed (${response.status})`);
                }
                savedLogos = result.settings;
                logosLoaded = true;
            }).catch(error => {
                logosLoaded = true;
                console.error('Could not load payment provider logos:', error);
            });
        }
        return logoLoadPromise;
    }

    function getLogo(value, settings = savedLogos) {
        const provider = typeof value === 'string'
            ? find(value)
            : value && value.id && value.name ? value : findForAccount(value);
        const providerName = provider && provider.name ||
            value && (value.bank_name || value.name || value.provider) ||
            (typeof value === 'string' ? value : '');
        if (!providerName) return '';
        const name = String(providerName).trim().toLocaleLowerCase();
        const providerId = provider && provider.id
            ? String(provider.id).replace(/^bank-/, '')
            : '';
        const logoIds = [
            manualLogoIdsByName.get(name),
            providerId,
            name.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
        ].filter(Boolean);
        for (const logoId of logoIds) {
            if (settings[`logo_manual_${logoId}`]) return settings[`logo_manual_${logoId}`];
        }
        return settings[legacyLogoIdsByName.get(name)] ||
            (provider && provider.logo) ||
            '';
    }

    function find(value) {
        const raw = String(value || '').trim();
        const normalized = raw.toLocaleLowerCase();
        if (normalized === 'ebirr' || normalized === 'e-birr') return byId.get('kaafiebirr');
        return byId.get(raw) || byName.get(normalized) || null;
    }

    function findForAccount(account) {
        if (!account) return null;
        return account.provider === 'bank'
            ? find(account.bank_name)
            : find(account.provider);
    }

    function populateSelect(select, { placeholder = 'Select a bank or wallet', includeOther = false } = {}) {
        select.replaceChildren(new Option(placeholder, ''));
        const walletGroup = document.createElement('optgroup');
        walletGroup.label = 'Ethiopian wallets';
        wallets.forEach(provider => walletGroup.appendChild(new Option(provider.name, provider.id)));
        const bankGroup = document.createElement('optgroup');
        bankGroup.label = 'Ethiopian banks';
        banks.forEach(provider => bankGroup.appendChild(new Option(provider.name, provider.id)));
        select.append(walletGroup, bankGroup);
        if (includeOther) select.appendChild(new Option('Other bank or wallet', 'other'));
    }

    function renderBrand(container, providerOrAccount) {
        let provider = typeof providerOrAccount === 'string'
            ? find(providerOrAccount)
            : findForAccount(providerOrAccount);
        if (!provider) {
            const name = typeof providerOrAccount === 'string'
                ? providerOrAccount.trim()
                : providerOrAccount && (providerOrAccount.bank_name || providerOrAccount.provider);
            if (name) {
                provider = {
                    name,
                    mark: String(name).split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase(),
                    color: '#347b62'
                };
            }
        }
        container.replaceChildren();
        if (!provider) {
            container.hidden = true;
            return;
        }

        container.hidden = false;
        container.classList.add('payment-provider-preview');
        if (!logosLoaded) {
            loadProviderLogos().then(() => {
                if (container.isConnected) renderBrand(container, providerOrAccount);
            });
        }
        const mark = document.createElement('span');
        mark.className = 'payment-provider-mark';
        mark.style.setProperty('--provider-color', provider.color);
        mark.textContent = provider.mark;
        const logo = getLogo(provider);
        if (logo) {
            const image = document.createElement('img');
            image.className = 'payment-provider-logo';
            image.src = logo;
            image.alt = `${provider.name} logo`;
            image.addEventListener('error', () => image.replaceWith(mark), { once: true });
            container.appendChild(image);
        } else {
            container.appendChild(mark);
        }
        const name = document.createElement('strong');
        name.textContent = provider.name;
        container.appendChild(name);
    }

    loadProviderLogos();
    global.EthiopianPaymentProviders = Object.freeze({
        providers, find, findForAccount, populateSelect, renderBrand, getLogo
    });
})(window);
