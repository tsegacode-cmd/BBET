(() => {
  const path = decodeURIComponent(window.location.pathname).toLowerCase();
  const gameKey = document.body.dataset.cashierGameKey || (path.includes('redkeno') || path.includes('red-keno')
    ? 'red-keno'
    : path.includes('spinwin') ? 'spin-win-vr'
      : path.includes('bingo') ? 'bingo'
        : path.includes('virtual football') || path.includes('virtual-football') ? 'virtual-football'
          : path.includes('dog-racing') ? 'dog-racing'
            : path.includes('horse-racing') ? 'horse-racing'
              : path.includes('car-racing') ? 'car-racing'
                : '');
  if (!gameKey) return;

  const panel = document.createElement('aside');
  panel.setAttribute('aria-live', 'polite');
  panel.style.cssText = [
    'position:sticky',
    'top:0',
    'z-index:9999',
    'display:flex',
    'flex-wrap:wrap',
    'align-items:center',
    'justify-content:space-between',
    'gap:8px 18px',
    'padding:9px 16px',
    'background:#101a29',
    'border-bottom:1px solid #536274',
    'color:#f3f6fa',
    'font:600 13px Arial,sans-serif'
  ].join(';');
  const info = document.createElement('span');
  info.className = 'cashier-wallet-balance-info';
  info.id = 'cashier-wallet-balance-info';
  panel.className = 'cashier-wallet-balance-header';
  panel.setAttribute('aria-label', 'Cashier wallet balances');
  info.textContent = 'Loading game package and collected balances…';
  const fundLink = document.createElement('a');
  fundLink.href = '/cashier/shop-dashboard/#reports';
  fundLink.textContent = 'Cashier reports';
  fundLink.style.cssText = 'color:#ffd76d;text-decoration:underline';
  panel.append(info, fundLink);
  document.body.insertBefore(panel, document.body.firstChild);

  const fundingModal = document.createElement('div');
  fundingModal.hidden = true;
  fundingModal.setAttribute('role', 'dialog');
  fundingModal.setAttribute('aria-modal', 'true');
  fundingModal.style.cssText = 'position:fixed;inset:0;z-index:10000;display:none;place-items:center;padding:20px;background:#000a';
  const fundingCard = document.createElement('section');
  fundingCard.style.cssText = 'width:min(440px,100%);padding:24px;border:1px solid #536274;border-radius:16px;background:#101a29;color:#f3f6fa;font:15px Arial,sans-serif;box-shadow:0 16px 48px #0008';
  const fundingTitle = document.createElement('h2');
  fundingTitle.textContent = 'Cashier ticket limit';
  const fundingMessage = document.createElement('p');
  fundingMessage.textContent = 'This ticket was not booked because it exceeds the cashier ticket stake limit. Contact your Root Admin to change the limit.';
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.textContent = 'Close';
  closeButton.style.cssText = 'padding:10px 16px;border:0;border-radius:8px;background:#ffd76d;color:#101a29;font-weight:700;cursor:pointer';
  closeButton.addEventListener('click', () => {
    fundingModal.hidden = true;
    fundingModal.style.display = 'none';
  });
  fundingCard.append(fundingTitle, fundingMessage, closeButton);
  fundingModal.appendChild(fundingCard);
  document.body.appendChild(fundingModal);

  const originalFetch = window.fetch.bind(window);
  const refreshWalletPanel = async () => {
    try {
      const response = await originalFetch('/api/cashier/game-wallets', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || `Wallet request failed (${response.status})`);
      const wallet = (result.wallets || []).find(item => item.gameKey === gameKey);
      const collected = gameKey === 'red-keno'
        ? Number(result.redKenoCollectedBalance) || 0
        : Number(result.collectedBalance) || 0;
      const maxTicketStake = wallet && wallet.maxTicketStake != null
        ? `Max ticket stake: ${Number(wallet.maxTicketStake).toFixed(2)} ETB`
        : 'Max ticket stake: unlimited';
      const walletMode = wallet && wallet.walletMode || result.walletMode;
      const packageDescription = result.packageMode === 'shared'
        ? `Grand package balance (usable by all games): ${Number(result.grandPackageBalance || 0).toFixed(2)} ETB`
        : `${gameKey === 'sportsbook' ? 'Sportsbook' : gameKey} package balance: ${Number(wallet && wallet.packageBalance || 0).toFixed(2)} ETB`;
      info.textContent = `${walletMode === 'package' ? 'Package mode' : 'Cash collection mode'} · ${packageDescription} · ` +
        `Cash counted: ${collected.toFixed(2)} ETB · ${maxTicketStake}`;
    } catch (error) {
      console.error('Could not load cashier wallet balances:', error);
      info.textContent = `Wallet status unavailable: ${error.message}`;
    }
  };
  window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    const request = args[0];
    const url = typeof request === 'string' ? request : request && request.url;
    let requestPath = '';
    try {
      requestPath = new URL(url || '', window.location.href).pathname;
    } catch (error) {
      console.warn('Could not inspect cashier API request URL:', error);
    }
    const method = String(args[1] && args[1].method || request && request.method || 'GET').toUpperCase();
    if (response.status === 409) {
      try {
        const result = await response.clone().json();
        if (typeof result.message === 'string' && /insufficient .* package balance/i.test(result.message)) {
          fundingTitle.textContent = 'Game package funds needed';
          fundingMessage.textContent = 'This ticket was not booked because the game package balance is too low. Ask your agent or Root Admin to add funds, then try again.';
          fundingModal.hidden = false;
          fundingModal.style.display = 'grid';
          closeButton.focus();
        } else if (typeof result.message === 'string' && /ticket stake exceeds/i.test(result.message)) {
          fundingTitle.textContent = 'Cashier ticket limit';
          fundingMessage.textContent = `${result.message} Contact your Root Admin to adjust this limit.`;
          fundingModal.hidden = false;
          fundingModal.style.display = 'grid';
          closeButton.focus();
        }
      } catch (error) {
        console.warn('Could not inspect package-funding response:', error);
      }
    }
    if (response.ok && ['POST', 'PUT', 'PATCH'].includes(method) &&
        /^\/api\/cashier\//.test(requestPath) && !/\/(?:login|logout)(?:\/|$)/.test(requestPath)) {
      window.setTimeout(refreshWalletPanel, 0);
    }
    return response;
  };

  refreshWalletPanel();
})();
