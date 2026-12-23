window.initCashierReports = function () {
  const pageSize = 50;
  let currentPage = 1;
  let totalPages = 1;
  let currentWinningPage = 1;
  let totalWinningPages = 1;
  let currentUnclaimedPage = 1;
  let totalUnclaimedPages = 1;
  let unclaimedReportsEnabled = true;

  function cleanCashierPrintHtml(html) {
    return String(html || '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<(?:nav|aside)\b[^>]*>[\s\S]*?<\/(?:nav|aside)>/gi, '')
      .replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, '')
      .replace(/<div\b[^>]*class="[^"]*\btoolbar\b[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '')
      .replace(/\sstyle="[^"]*"/gi, '')
      .replace(/\bhidden\b(?:="[^"]*")?/gi, '')
      .replace(/\baria-hidden="[^"]*"/gi, '');
  }

  function directCashierPrint(title) {
    const grandView = document.getElementById('cashierGrandReportView');
    const activeRoot = grandView && !grandView.hidden
      ? grandView
      : document.getElementById('cashierAllReportsView')?.hidden === false
        ? document.getElementById('cashierAllReportsView')
        : document.getElementById('cashierUnclaimedView') || document.getElementById('cashierAllReportsView');
    if (!activeRoot) {
      directCashierEmptyPrint(title);
      return;
    }
    const clone = activeRoot.cloneNode(true);
    clone.querySelectorAll('button,nav,aside,footer,.report-pagination,.toolbar,[hidden],[aria-hidden="true"],style,script').forEach(element => element.remove());
    clone.querySelectorAll('[style]').forEach(element => element.removeAttribute('style'));
    const summary = document.querySelector('.report-summary')?.cloneNode(true);
    if (summary) {
      summary.querySelectorAll('button,nav,aside,footer,.toolbar').forEach(element => element.remove());
      summary.querySelectorAll('[style]').forEach(element => element.removeAttribute('style'));
    }
    const tables = Array.from(clone.querySelectorAll('table')).filter(table => {
      const text = table.textContent.replace(/\s+/g, ' ').trim();
      return text && !/loading/i.test(text);
    });
    if (!tables.length) {
      directCashierEmptyPrint(title);
      return;
    }
    tables.forEach(table => {
      table.querySelectorAll('button,a').forEach(element => element.remove());
      const headers = Array.from(table.querySelectorAll('thead th'));
      const actionIndexes = headers
        .map((header, index) => /print|action|navigation/i.test(header.textContent) ? index : -1)
        .filter(index => index >= 0);
      if (actionIndexes.length) {
        Array.from(table.querySelectorAll('tr')).forEach(row => {
          actionIndexes.slice().reverse().forEach(index => row.children[index]?.remove());
        });
      }
    });
    const iframe = document.createElement('iframe');
    iframe.hidden = true;
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
      <style>
        body{font-family:Arial,sans-serif;color:#111;margin:12mm;font-size:10pt}
        h1{font-size:16pt;margin:0 0 8px;border-bottom:1px solid #333;padding-bottom:6px}
        .report-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:10px}
        .report-summary article{border:1px solid #777;padding:6px}
        table{width:100%;border-collapse:collapse;table-layout:auto}
        th,td{border:1px solid #777;padding:5px;text-align:left;vertical-align:top}
        thead th{background:#eee}
        @page{size:landscape;margin:10mm}
      </style></head><body><h1>${escapeHtml(title)}</h1>
      ${summary ? summary.outerHTML : ''}
      ${tables.map(table => table.outerHTML).join('')}
      </body></html>`);
    doc.close();
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => iframe.remove(), 1000);
  }

  function directCashierEmptyPrint(title) {
    const iframe = document.createElement('iframe');
    iframe.hidden = true;
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1><p><strong>No data available to print</strong></p></body></html>`);
    doc.close();
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => iframe.remove(), 1000);
  }

  function localDateString(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function reportDateRange() {
    const period = document.getElementById('cashierReportPeriod').value;
    if (period === 'all') return { from: '', to: '' };
    if (period === 'custom') {
      const from = document.getElementById('cashierReportFrom').value;
      const to = document.getElementById('cashierReportTo').value;
      if (!from || !to) throw new Error('Choose both dates for the calendar period');
      if (to < from) throw new Error('The end date must be on or after the start date');
      return {
        from,
        to
      };
    }
    const end = new Date();
    const start = new Date(end);
    if (period === 'today') start.setDate(end.getDate());
    else if (period === 'week') start.setDate(end.getDate() - ((end.getDay() + 6) % 7));
    else start.setDate(end.getDate() - (Number(period) - 1));
    return { from: localDateString(start), to: localDateString(end) };
  }

  function reportQuery(page, size, winningPage, unclaimedPage, filterSnapshot) {
    if (filterSnapshot) {
      const params = new URLSearchParams(filterSnapshot);
      params.set('page', String(page));
      params.set('pageSize', String(size));
      params.set('winningPage', String(winningPage || currentWinningPage));
      params.set('unclaimedPage', String(unclaimedPage || currentUnclaimedPage));
      return params;
    }
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(size),
      winningPage: String(winningPage || currentWinningPage),
      unclaimedPage: String(unclaimedPage || currentUnclaimedPage),
      game: document.getElementById('cashierReportGame').value,
      search: document.getElementById('cashierReportSearch').value.trim(),
      timezoneOffset: String(new Date().getTimezoneOffset())
    });
    const range = reportDateRange();
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    return params;
  }

  async function fetchReportPage(page, size, winningPage, unclaimedPage, filterSnapshot) {
    const response = await fetch(`/api/cashier/reports?${reportQuery(page, size, winningPage, unclaimedPage, filterSnapshot)}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error(`Reports API returned an unexpected response (${response.status}).`);
    }
    const result = await response.json();
    if (!response.ok || !result.success) {
      if (response.status === 401) window.location.assign('/cashier/');
      throw new Error(result.message || `Report request failed (${response.status})`);
    }
    return result;
  }

  function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  function money(value) {
    return `${Number(value || 0).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} ETB`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[character]));
  }

  function printableDetails(value, label) {
    if (value == null || value === '') return [];
    if (Array.isArray(value)) {
      if (!value.length) return [];
      if (value.every(item => typeof item !== 'object' || item == null)) {
        return [`${label}: ${value.map(item => String(item)).join(', ')}`];
      }
      return value.flatMap((item, index) => printableDetails(item, `${label} ${index + 1}`));
    }
    if (typeof value === 'object') {
      return Object.entries(value).flatMap(([key, item]) =>
        printableDetails(item, `${label ? `${label} · ` : ''}${key.replace(/([A-Z])/g, ' $1')}`));
    }
    return [`${label}: ${String(value)}`];
  }

  function printTicketCopy(ticket) {
    const printWindow = window.open('', 'cashierTicketCopy', 'popup=yes,width=420,height=720');
    if (!printWindow) {
      document.getElementById('cashierReportStatus').textContent = 'Allow pop-ups to print a ticket copy.';
      return;
    }
    const labels = {
      sportsbook: 'Sportsbook',
      'red-keno': 'Red Keno',
      'spin-win-vr': 'Spin Win',
      bingo: 'Bingo',
      'virtual-football': 'Virtual Football',
      'dog-racing': 'Dog Racing',
      'horse-racing': 'Horse Racing',
      'car-racing': 'Car Racing'
    };
    const detailLines = printableDetails(ticket.details, '');
    const detailMarkup = detailLines.map(line => `<li>${escapeHtml(line)}</li>`).join('');
    const cashierLines = [
      ticket.shopName || ticket.shop_name,
      ticket.cashierName || ticket.cashier_name,
      ticket.location
    ].filter(Boolean);
    const body = `<article class="ticket">
      <header><img src="${escapeHtml(document.documentElement.dataset.siteBrandLogo || '/media/logo22.png')}" alt="Brand logo">
        <div><small>CASHIER COPY</small><h1>${escapeHtml(labels[ticket.game] || ticket.game)}</h1></div>
        <img class="ticket-qr" src="/api/cashier/ticket-qr/${encodeURIComponent(ticket.ticketCode || '')}" alt="Scan ticket number"></header>
      <dl>
        <div><dt>TICKET NUMBER</dt><dd>${escapeHtml(ticket.ticketCode || '—')}</dd></div>
        <div><dt>TICKET ID</dt><dd>${escapeHtml(ticket.ticketId)}</dd></div>
        <div><dt>ROUND</dt><dd>${escapeHtml(ticket.round || '—')}</dd></div>
        <div><dt>CUSTOMER</dt><dd>${escapeHtml(ticket.customer || '—')}</dd></div>
        <div><dt>STAKE</dt><dd>${escapeHtml(money(ticket.stake))}</dd></div>
        <div><dt>PAYOUT / WIN</dt><dd>${escapeHtml(money(ticket.winAmount || ticket.payout))}</dd></div>
        <div><dt>STATUS</dt><dd>${escapeHtml(ticket.expired ? 'Expired — redemption blocked' : ticket.claimStatus || ticket.status || '—')}</dd></div>
        <div><dt>REDEEM BY</dt><dd>${escapeHtml(ticket.redemptionDeadline || 'Not set')}</dd></div>
        <div><dt>ISSUED</dt><dd>${escapeHtml(ticket.createdAt || '—')}</dd></div>
      </dl>
      ${cashierLines.length ? `<p class="cashier-meta">${cashierLines.map(escapeHtml).join(' · ')}</p>` : ''}
      ${detailMarkup ? `<h2>Ticket details</h2><ul>${detailMarkup}</ul>` : ''}
      <footer>Scan ticket number to check results. COPY ONLY · No new ticket is booked and no balance is changed.
        ${document.documentElement.dataset.sitePoweredByName
          ? `<small>Powered by ${escapeHtml(document.documentElement.dataset.sitePoweredByName)}</small>`
          : ''}
      </footer>
    </article>`;
    printWindow.document.open();
    printWindow.document.write(cleanCashierPrintHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Ticket copy ${escapeHtml(ticket.ticketCode)}</title>
      <style>
        *{box-sizing:border-box}@page{size:80mm auto;margin:2mm}
        body{width:76mm;margin:0 auto;padding:0;color:#111;font:8pt/1.3 Arial,sans-serif}
        .ticket{width:100%;margin:0 auto}header{display:flex;align-items:center;justify-content:space-between;gap:2mm;border-bottom:1px dashed #555;padding-bottom:2mm}
        header>img{width:13mm;height:9mm;object-fit:contain}header .ticket-qr{width:13mm;height:13mm}
        header div{min-width:0;text-align:center}h1{font-size:10pt;margin:1mm 0}header small{font-size:6pt;font-weight:bold}
        dl{margin:2mm 0}dl div{display:flex;justify-content:space-between;gap:2mm;padding:1mm 0;border-bottom:1px dotted #bbb}
        dt{font-size:10px;font-weight:bold;color:#444}dd{margin:0;text-align:right;font-weight:bold;overflow-wrap:anywhere}
        dt{font-size:6pt}dd{font-size:7pt}h2{font-size:8pt;margin:2mm 0 1mm}ul{padding-left:4mm}li{margin:1mm 0;overflow-wrap:anywhere}
        .cashier-meta{margin:1mm 0;font-size:7pt;text-align:center}
        footer{margin-top:2mm;padding-top:2mm;border-top:1px dashed #555;text-align:center;font-size:6pt}
        footer small{display:block;margin-top:1mm}
        @media screen{body{margin:10px auto}}
      </style></head><body>${body}<script>window.onload=()=>{window.focus();window.print();};window.onafterprint=()=>window.close();</script></body></html>`));
    printWindow.document.close();
  }

  function makePrintButton(ticket) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-btn soft-btn report-copy-button';
    button.textContent = 'Print copy';
    button.addEventListener('click', () => printTicketCopy(ticket));
    return button;
  }

  function renderWinningTickets(result) {
    const rows = document.getElementById('cashierWinningRows');
    const wins = result.winningTickets || [];
    rows.replaceChildren();
    if (!wins.length) {
      const empty = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 13;
      cell.textContent = 'No winning tickets match these filters.';
      empty.appendChild(cell);
      rows.appendChild(empty);
    } else {
      const labels = {
        sportsbook: 'Sportsbook',
        'red-keno': 'Red Keno',
        'spin-win-vr': 'Spin Win',
        bingo: 'Bingo',
        'virtual-football': 'Virtual Football',
        'dog-racing': 'Dog Racing',
        'horse-racing': 'Horse Racing',
        'car-racing': 'Car Racing'
      };
      wins.forEach(ticket => {
        const row = document.createElement('tr');
        [
          labels[ticket.game] || ticket.game,
          ticket.ticketCode,
          ticket.game === 'bingo' && ticket.details && Number(ticket.details.cardId)
            ? `#${Number(ticket.details.cardId)}`
            : '—',
          ticket.ticketId,
          ticket.round || '—',
          ticket.customer || '—',
          money(ticket.stake),
          money(ticket.winAmount),
          ticket.status,
          ticket.expired ? 'Expired — redemption blocked' : ticket.claimStatus === 'unclaimed' ? 'Unclaimed' : 'Claimed',
          ticket.createdAt || '—',
          ticket.redemptionDeadline || '—'
        ].forEach(value => {
          const cell = document.createElement('td');
          cell.textContent = String(value);
          row.appendChild(cell);
        });
        const printCell = document.createElement('td');
        printCell.appendChild(makePrintButton(ticket));
        row.appendChild(printCell);
        rows.appendChild(row);
      });
    }
    const pagination = result.winningPagination || { page: 1, totalPages: 0, total: wins.length };
    currentWinningPage = pagination.page || 1;
    totalWinningPages = Math.max(1, pagination.totalPages || 1);
    setText('cashierWinningCount', `${Number(pagination.total || 0).toLocaleString()} tickets`);
    setText('cashierWinningPageInfo', `Page ${currentWinningPage} of ${totalWinningPages}`);
    document.getElementById('cashierWinningPrevious').disabled = currentWinningPage <= 1;
    document.getElementById('cashierWinningNext').disabled = currentWinningPage >= totalWinningPages;
  }

  function renderUnclaimedTickets(result) {
    const rows = document.getElementById('cashierUnclaimedRows');
    const tickets = result.unclaimedTickets || [];
    rows.replaceChildren();
    if (!tickets.length) {
      const empty = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 12;
      cell.textContent = 'No unclaimed or unredeemed winning tickets match these filters.';
      empty.appendChild(cell);
      rows.appendChild(empty);
    } else {
      const labels = {
        sportsbook: 'Sportsbook',
        'red-keno': 'Red Keno',
        'spin-win-vr': 'Spin Win',
        bingo: 'Bingo',
        'virtual-football': 'Virtual Football',
        'dog-racing': 'Dog Racing',
        'horse-racing': 'Horse Racing',
        'car-racing': 'Car Racing'
      };
      tickets.forEach(ticket => {
        const row = document.createElement('tr');
        [
          labels[ticket.game] || ticket.game,
          ticket.ticketCode,
          ticket.game === 'bingo' && ticket.details && Number(ticket.details.cardId)
            ? `#${Number(ticket.details.cardId)}`
            : '—',
          ticket.ticketId,
          ticket.round || '—',
          ticket.customer || '—',
          money(ticket.stake),
          money(ticket.winAmount),
          ticket.expired ? 'Expired — redemption blocked' : 'Unclaimed',
          ticket.createdAt || '—',
          ticket.redemptionDeadline || '—'
        ].forEach(value => {
          const cell = document.createElement('td');
          cell.textContent = String(value);
          row.appendChild(cell);
        });
        const printCell = document.createElement('td');
        printCell.appendChild(makePrintButton(ticket));
        row.appendChild(printCell);
        rows.appendChild(row);
      });
    }
    const pagination = result.unclaimedPagination || { page: 1, totalPages: 0, total: tickets.length };
    currentUnclaimedPage = pagination.page || 1;
    totalUnclaimedPages = Math.max(1, pagination.totalPages || 1);
    setText('cashierUnclaimedCount', `${Number(pagination.total || 0).toLocaleString()} tickets`);
    setText('cashierUnclaimedPageInfo', `Page ${currentUnclaimedPage} of ${totalUnclaimedPages}`);
    document.getElementById('cashierUnclaimedPrevious').disabled = currentUnclaimedPage <= 1;
    document.getElementById('cashierUnclaimedNext').disabled = currentUnclaimedPage >= totalUnclaimedPages;
  }

  function renderReports(result) {
    unclaimedReportsEnabled = result.unclaimedReportsEnabled !== false;
    const unclaimedTab = document.getElementById('cashierUnclaimedTab');
    unclaimedTab.hidden = !unclaimedReportsEnabled;
    if (!unclaimedReportsEnabled) {
      document.getElementById('cashierAllReportsView').hidden = false;
      document.getElementById('cashierUnclaimedView').hidden = true;
      document.querySelectorAll('[data-report-tab]').forEach(tab => {
        const active = tab.dataset.reportTab === 'all';
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
      });
    }
    const rows = document.getElementById('cashierReportRows');
    rows.replaceChildren();
    if (!result.tickets.length) {
      const empty = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 12;
      cell.textContent = 'No tickets match these filters.';
      empty.appendChild(cell);
      rows.appendChild(empty);
    } else {
      const labels = {
        sportsbook: 'Sportsbook',
        'red-keno': 'Red Keno',
        'spin-win-vr': 'Spin Win',
        bingo: 'Bingo',
        'virtual-football': 'Virtual Football',
        'dog-racing': 'Dog Racing',
        'horse-racing': 'Horse Racing',
        'car-racing': 'Car Racing'
      };
      result.tickets.forEach(ticket => {
        const row = document.createElement('tr');
        [
          labels[ticket.game] || ticket.game,
          ticket.ticketCode,
          ticket.game === 'bingo' && ticket.details && Number(ticket.details.cardId)
            ? `#${Number(ticket.details.cardId)}`
            : '—',
          ticket.ticketId,
          ticket.round || '—',
          ticket.customer || '—',
          money(ticket.stake),
          money(ticket.payout),
          ticket.status,
          ticket.createdAt || '—',
          ticket.redemptionDeadline || '—'
        ].forEach(value => {
          const cell = document.createElement('td');
          cell.textContent = String(value);
          row.appendChild(cell);
        });
        const printCell = document.createElement('td');
        printCell.appendChild(makePrintButton(ticket));
        row.appendChild(printCell);
        rows.appendChild(row);
      });
    }

    setText('cashierReportTicketCount', Number(result.summary.ticketCount || 0).toLocaleString());
    setText('cashierReportStake', money(result.summary.stake));
    setText('cashierReportPayout', money(result.summary.payout));
    setText('cashierReportNet', money(result.summary.net));
    renderWinningTickets(result);
    renderUnclaimedTickets(result);
    currentPage = result.pagination.page;
    totalPages = Math.max(1, result.pagination.totalPages);
    setText('cashierReportPageInfo', `Page ${currentPage} of ${totalPages} · ${result.pagination.total} tickets`);
    document.getElementById('cashierReportPrevious').disabled = currentPage <= 1;
    document.getElementById('cashierReportNext').disabled = currentPage >= totalPages;
  }

  async function getCurrentWalletBalances(allGames = false) {
    const response = await fetch('/api/cashier/game-wallets', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error(`Wallet API returned an unexpected response (${response.status}).`);
    }
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.message || `Wallet request failed (${response.status})`);
    }
    const game = allGames ? '' : document.getElementById('cashierReportGame').value;
    const wallets = result.wallets || [];
    const packageMode = result.packageMode || 'per_game';
    const grandPackageBalance = Number(result.grandPackageBalance) || 0;
    const packageBalance = packageMode === 'shared'
      ? grandPackageBalance
      : game
        ? Number((wallets.find(wallet => wallet.gameKey === game) || {}).packageBalance) || 0
        : wallets.reduce((total, wallet) => total + (Number(wallet.packageBalance) || 0), 0);
    const cashBalance = game === 'red-keno'
      ? Number(result.redKenoCollectedBalance) || 0
      : game
        ? Number(result.collectedBalance) || 0
        : (Number(result.collectedBalance) || 0) + (Number(result.redKenoCollectedBalance) || 0);
    return {
      packageBalance,
      grandPackageBalance,
      packageMode,
      wallets,
      cashCollectedBalance: cashBalance
    };
  }

  function renderCashierPackageBalances(balances) {
    const rows = document.getElementById('cashierGrandPackageRows');
    if (!rows) return;
    rows.replaceChildren();
    const packageRows = balances.packageMode === 'shared'
      ? [{ label: 'Grand package · all games', balance: balances.grandPackageBalance }]
      : (balances.wallets || []).map(wallet => ({
          label: wallet.gameKey,
          balance: Number(wallet.packageBalance) || 0
        }));
    if (!packageRows.length) {
      const row = rows.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 2;
      cell.textContent = 'No package funds are currently allocated.';
      return;
    }
    packageRows.forEach(item => {
      const row = rows.insertRow();
      row.insertCell().textContent = item.label;
      row.insertCell().textContent = money(item.balance);
    });
  }

  async function loadCurrentWalletBalances() {
    const balances = await getCurrentWalletBalances();
    setText('cashierReportPackageBalance', money(balances.packageBalance));
    setText('cashierReportGrandPackageBalance', money(balances.grandPackageBalance));
    setText('cashierReportPackageMode', balances.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages');
    renderCashierPackageBalances(balances);
    setText('cashierReportCashBalance', money(balances.cashCollectedBalance));
  }

  async function loadCashierReports(page, winningPage) {
    const status = document.getElementById('cashierReportStatus');
    currentWinningPage = winningPage || currentWinningPage || 1;
    status.textContent = 'Loading reports…';
    try {
      const result = await fetchReportPage(page, pageSize, currentWinningPage);
      renderReports(result);
      try {
        await loadCurrentWalletBalances();
      } catch (error) {
        setText('cashierReportPackageBalance', 'Unavailable');
        setText('cashierReportCashBalance', 'Unavailable');
        console.error('Could not load cashier report balances:', error);
      }
      status.textContent = `Showing ${result.tickets.length} ticket${result.tickets.length === 1 ? '' : 's'} on this page.${
        unclaimedReportsEnabled ? '' : ' Unclaimed ticket reports are disabled by your agent.'
      }`;
    } catch (error) {
      console.error('Could not load cashier reports:', error);
      status.textContent = `Could not load reports: ${error.message}`;
    }
  }

  function csvCell(value) {
    let text = String(value == null ? '' : value);
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  async function loadAllReportTickets(unclaimed) {
    const filterSnapshot = reportQuery(1, 100, 1, 1);
    const firstPage = await fetchReportPage(1, 100, 1, 1, filterSnapshot);
    const pageInfo = unclaimed ? firstPage.unclaimedPagination : firstPage.pagination;
    const tickets = [...(unclaimed ? firstPage.unclaimedTickets || [] : firstPage.tickets)];
    for (let page = 2; page <= pageInfo.totalPages; page += 1) {
      const result = await fetchReportPage(
        unclaimed ? 1 : page, 100, 1, unclaimed ? page : 1, filterSnapshot
      );
      tickets.push(...(unclaimed ? result.unclaimedTickets || [] : result.tickets));
    }
    return { firstPage, tickets };
  }

  function cashierGrandReportRange() {
    const period = document.getElementById('cashierGrandReportPeriod').value;
    if (period === 'all') return { from: '', to: '' };
    if (period === 'custom') {
      const from = document.getElementById('cashierGrandReportFrom').value;
      const to = document.getElementById('cashierGrandReportTo').value;
      if (!from || !to) throw new Error('Choose both dates for the grand report calendar period');
      if (to < from) throw new Error('The end date must be on or after the start date');
      return { from, to };
    }
    const end = new Date();
    const start = new Date(end);
    if (period === 'today') start.setDate(end.getDate());
    else if (period === 'week') start.setDate(end.getDate() - ((end.getDay() + 6) % 7));
    else start.setDate(end.getDate() - (Number(period) - 1));
    return { from: localDateString(start), to: localDateString(end) };
  }

  function cashierGrandReportPeriodLabel(range) {
    const period = document.getElementById('cashierGrandReportPeriod');
    if (!range.from || !range.to) return period.selectedOptions[0]?.text || period.value;
    return `${range.from} to ${range.to} (inclusive)`;
  }

  async function loadAllCashierGrandReportTickets() {
    const range = cashierGrandReportRange();
    const periodLabel = cashierGrandReportPeriodLabel(range);
    const filterSnapshot = new URLSearchParams({
      page: '1',
      pageSize: '100',
      winningPage: '1',
      unclaimedPage: '1',
      game: '',
      search: '',
      timezoneOffset: String(new Date().getTimezoneOffset())
    });
    if (range.from) filterSnapshot.set('from', range.from);
    if (range.to) filterSnapshot.set('to', range.to);
    const firstPage = await fetchReportPage(1, 100, 1, 1, filterSnapshot);
    const tickets = [...firstPage.tickets];
    for (let page = 2; page <= firstPage.pagination.totalPages; page += 1) {
      const result = await fetchReportPage(page, 100, 1, 1, filterSnapshot);
      tickets.push(...result.tickets);
    }
    const summary = tickets.reduce((totals, ticket) => {
      totals.stake += Number(ticket.stake) || 0;
      totals.payout += Number(ticket.payout) || 0;
      return totals;
    }, { count: tickets.length, stake: 0, payout: 0 });
    const balances = await getCurrentWalletBalances(true);
    summary.packageBalance = Number(balances.packageBalance) || 0;
    summary.grandPackageBalance = Number(balances.grandPackageBalance) || 0;
    summary.packageMode = balances.packageMode || 'per_game';
    summary.cashBalance = Number(balances.cashCollectedBalance) || 0;
    summary.wallets = balances.wallets || [];
    return {
      range,
      periodLabel,
      cashierName: firstPage.cashierName || 'Cashier',
      tickets,
      summary
    };
  }

  function renderCashierGrandReport(report) {
    const { summary } = report;
    setText('cashierGrandReportCount', summary.count.toLocaleString());
    setText('cashierGrandReportStake', money(summary.stake));
    setText('cashierGrandReportPayout', money(summary.payout));
    setText('cashierGrandReportNet', money(summary.stake - summary.payout));
    setText('cashierGrandReportPackageBalance', money(summary.packageBalance));
    setText('cashierGrandReportGrandPackageBalance', money(summary.grandPackageBalance));
    setText('cashierGrandReportPackageMode', summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages');
    renderCashierPackageBalances({
      packageMode: summary.packageMode,
      grandPackageBalance: summary.grandPackageBalance,
      wallets: summary.wallets
    });
    setText('cashierGrandReportCashBalance', money(summary.cashBalance));
    const rows = document.getElementById('cashierGrandReportRows');
    rows.replaceChildren();
    const row = rows.insertRow();
    [report.cashierName, report.periodLabel, summary.count.toLocaleString(), money(summary.stake), money(summary.payout),
      money(summary.stake - summary.payout), money(summary.packageBalance), money(summary.grandPackageBalance),
      summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages', money(summary.cashBalance)]
      .forEach(value => { row.insertCell().textContent = value; });
    const printCell = row.insertCell();
    const printButton = document.createElement('button');
    printButton.type = 'button';
    printButton.className = 'soft-btn report-copy-button';
    printButton.textContent = 'Print row';
    printButton.addEventListener('click', printCashierGrandReport);
    printCell.appendChild(printButton);
    const totals = document.getElementById('cashierGrandReportTotals');
    totals.replaceChildren();
    const totalRow = totals.insertRow();
    ['Grand total', report.periodLabel, summary.count.toLocaleString(), money(summary.stake), money(summary.payout),
      money(summary.stake - summary.payout), money(summary.packageBalance), money(summary.grandPackageBalance),
      summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages',
      money(summary.cashBalance), '']
      .forEach(value => { totalRow.insertCell().textContent = value; });
  }

  async function refreshCashierGrandReport() {
    const status = document.getElementById('cashierGrandReportStatus');
    status.textContent = 'Loading grand sales report…';
    try {
      const report = await loadAllCashierGrandReportTickets();
      renderCashierGrandReport(report);
      status.textContent = `${report.summary.count.toLocaleString()} tickets included for the selected period.`;
      return report;
    } catch (error) {
      console.error('Could not load cashier grand report:', error);
      status.textContent = `Could not load grand report: ${error.message}`;
      throw error;
    }
  }

  async function exportCashierGrandReport() {
    const button = document.getElementById('exportCashierGrandReport');
    const status = document.getElementById('cashierGrandReportStatus');
    button.disabled = true;
    try {
      const report = await refreshCashierGrandReport();
      const rows = [
        ['Cashier Grand Sales Report'],
        ['Cashier', report.cashierName],
        ['Period', report.periodLabel],
        ['Total tickets', report.summary.count],
        ['Total stakes / sales ETB', report.summary.stake.toFixed(2)],
        ['Total payouts ETB', report.summary.payout.toFixed(2)],
        ['Net sales ETB', (report.summary.stake - report.summary.payout).toFixed(2)],
        ['Grand package balance ETB', report.summary.grandPackageBalance.toFixed(2)],
        ['Package mode', report.summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages'],
        [],
        ['Cashier', 'Report period', 'Tickets sold', 'Total stakes / sales ETB', 'Total payouts ETB', 'Net sales ETB',
          'Current package balance ETB', 'Grand package balance ETB', 'Package mode', 'Current cash balance ETB'],
        [report.cashierName, report.periodLabel, report.summary.count, report.summary.stake.toFixed(2), report.summary.payout.toFixed(2),
          (report.summary.stake - report.summary.payout).toFixed(2), report.summary.packageBalance.toFixed(2),
          report.summary.grandPackageBalance.toFixed(2),
          report.summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages',
          report.summary.cashBalance.toFixed(2)],
        ['Grand total', report.periodLabel, report.summary.count, report.summary.stake.toFixed(2), report.summary.payout.toFixed(2),
          (report.summary.stake - report.summary.payout).toFixed(2), report.summary.packageBalance.toFixed(2),
          report.summary.grandPackageBalance.toFixed(2),
          report.summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages',
          report.summary.cashBalance.toFixed(2)]
      ];
      downloadCsv(`cashier-grand-sales-${localDateString(new Date())}.csv`, rows);
      status.textContent = `Exported grand sales report for ${report.summary.count.toLocaleString()} tickets.`;
    } catch (error) {
      status.textContent = `Could not export grand report: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  }

  async function printCashierGrandReport() {
    const status = document.getElementById('cashierGrandReportStatus');
    const printWindow = window.open('about:blank', '_blank', 'popup=yes,width=420,height=720');
    if (!printWindow) {
      status.textContent = 'Allow pop-ups to print the grand report.';
      return;
    }
    try {
      const report = await refreshCashierGrandReport();
      const brand = document.querySelector('[data-site-brand-name]')?.textContent || 'BETKI BET';
      const emptyState = report.summary.count === 0
        ? '<p><strong>No data available to print</strong></p>'
        : '';
      const preview = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(brand)} grand sales report</title>
        <style>
          *{box-sizing:border-box}
          html,body{width:76mm;max-width:76mm;margin:0 auto;padding:0;background:#fff;color:#111;font:8pt/1.35 Arial,Helvetica,sans-serif}
          body{padding:2mm}.report{width:100%}.toolbar{display:flex;gap:2mm;margin:0 0 3mm;padding:2mm;background:#eee}
          .toolbar button{padding:1.5mm 3mm}.heading{padding-bottom:2mm;border-bottom:1px solid #222}
          h1{margin:0;font-size:11pt;line-height:1.2}.meta{margin:1.5mm 0;font-size:7pt}
          .totals{margin:2mm 0;padding:1.5mm 0;border-bottom:1px dashed #555}
          .line{display:flex;justify-content:space-between;gap:2mm;margin:1mm 0;font-size:7pt}
          .line strong{text-align:right;overflow-wrap:anywhere}.row{padding:2mm 0;border-bottom:1px dashed #555}
          .row h2{margin:0 0 1mm;font-size:8pt}.footer{margin-top:2mm;text-align:center;font-size:6pt}
          @page{size:80mm auto;margin:2mm}
          @media print{html,body{width:76mm;max-width:76mm;margin:0 auto;padding:0}.toolbar{display:none!important}.row{break-inside:avoid;page-break-inside:avoid}}
        </style></head><body>
        <main class="report">
          <div class="toolbar"><button onclick="window.print()">Print report</button><button onclick="window.close()">Close</button></div>
          <header class="heading"><h1>${escapeHtml(brand)} · Grand sales report</h1>
            <p class="meta">Cashier: ${escapeHtml(report.cashierName)}</p>
            <p class="meta">Period: ${escapeHtml(report.periodLabel)}</p>
            <p class="meta">Printed: ${escapeHtml(new Date().toLocaleString())}</p></header>
          ${emptyState}
          <section class="totals">
            <div class="line"><span>Total tickets</span><strong>${report.summary.count.toLocaleString()}</strong></div>
            <div class="line"><span>Total stakes / sales</span><strong>${escapeHtml(money(report.summary.stake))}</strong></div>
            <div class="line"><span>Total payouts</span><strong>${escapeHtml(money(report.summary.payout))}</strong></div>
            <div class="line"><span>Net sales</span><strong>${escapeHtml(money(report.summary.stake - report.summary.payout))}</strong></div>
            <div class="line"><span>Current package balance</span><strong>${escapeHtml(money(report.summary.packageBalance))}</strong></div>
            <div class="line"><span>Grand package · all games</span><strong>${escapeHtml(money(report.summary.grandPackageBalance))}</strong></div>
            <div class="line"><span>Package mode</span><strong>${report.summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages'}</strong></div>
            <div class="line"><span>Current cash balance</span><strong>${escapeHtml(money(report.summary.cashBalance))}</strong></div>
          </section>
          <section class="row"><h2>${escapeHtml(report.cashierName)} · Grand total for selected period</h2>
            <div class="line"><span>Cashier</span><strong>${escapeHtml(report.cashierName)}</strong></div>
            <div class="line"><span>Report period</span><strong>${escapeHtml(report.periodLabel)}</strong></div>
            <div class="line"><span>Tickets</span><strong>${report.summary.count.toLocaleString()}</strong></div>
            <div class="line"><span>Stakes / sales</span><strong>${escapeHtml(money(report.summary.stake))}</strong></div>
            <div class="line"><span>Payouts</span><strong>${escapeHtml(money(report.summary.payout))}</strong></div>
            <div class="line"><span>Net</span><strong>${escapeHtml(money(report.summary.stake - report.summary.payout))}</strong></div>
            <div class="line"><span>Package balance</span><strong>${escapeHtml(money(report.summary.packageBalance))}</strong></div>
            <div class="line"><span>Grand package · all games</span><strong>${escapeHtml(money(report.summary.grandPackageBalance))}</strong></div>
            <div class="line"><span>Package mode</span><strong>${report.summary.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages'}</strong></div>
            <div class="line"><span>Cash balance</span><strong>${escapeHtml(money(report.summary.cashBalance))}</strong></div>
          </section>
          <footer class="footer">Period sales report · Current balances are not period-limited.</footer>
        </main>
        </body></html>`;
      printWindow.document.open();
      printWindow.document.write(cleanCashierPrintHtml(preview));
      printWindow.document.close();
      printWindow.focus();
      status.textContent = 'Grand sales report is ready to print.';
    } catch (error) {
      printWindow.close();
      status.textContent = `Could not print grand report: ${error.message}`;
    }
  }

  function downloadCsv(filename, rows) {
    const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 1000);
  }

  async function exportCashierReports(unclaimed = false) {
    const button = document.getElementById(unclaimed ? 'exportCashierUnclaimedReports' : 'exportCashierReports');
    const status = document.getElementById('cashierReportStatus');
    button.disabled = true;
    status.textContent = 'Preparing filtered Excel-compatible report…';
    try {
      const { firstPage, tickets } = await loadAllReportTickets(unclaimed);
      const stakeTotal = unclaimed
        ? tickets.reduce((sum, ticket) => sum + Number(ticket.stake || 0), 0)
        : Number(firstPage.summary.stake || 0);
      const payoutTotal = unclaimed
        ? tickets.reduce((sum, ticket) => sum + Number(ticket.winAmount || 0), 0)
        : Number(firstPage.summary.payout || 0);
      const rows = [
        [unclaimed ? 'Cashier Unclaimed Ticket Report' : 'Cashier Ticket Report'],
        ['Report period', `${document.getElementById('cashierReportPeriod').value === 'custom'
          ? `${document.getElementById('cashierReportFrom').value || '—'} to ${document.getElementById('cashierReportTo').value || '—'}`
          : document.getElementById('cashierReportPeriod').options[document.getElementById('cashierReportPeriod').selectedIndex].text}`],
        ['Game', document.getElementById('cashierReportGame').selectedOptions[0]?.text || 'All games'],
        ['Filtered ticket count', tickets.length],
        ['Total stake ETB', stakeTotal.toFixed(2)],
        [unclaimed ? 'Unclaimed prize ETB' : 'Total payout ETB', payoutTotal.toFixed(2)],
        ['Net ETB', (stakeTotal - payoutTotal).toFixed(2)]
      ];
      if (!unclaimed) {
        const balances = firstPage.currentBalances || { packageBalance: 0, cashCollectedBalance: 0 };
        rows.push(['Current package balance ETB', Number(balances.packageBalance || 0).toFixed(2)]);
        rows.push(['Grand package balance ETB', Number(balances.grandPackageBalance || 0).toFixed(2)]);
        rows.push(['Package mode', balances.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages']);
        rows.push(['Current cash balance ETB', Number(balances.cashCollectedBalance || 0).toFixed(2)]);
      }
      rows.push([]);
      rows.push(['Game', 'Ticket / Booking Number', 'Ticket ID', 'Round', 'Customer', 'Stake ETB',
        'Payout ETB', 'Win Amount ETB', 'Claim Status', 'Status', 'Date', 'Redeem by']);
      rows.push(...tickets.map(ticket => [
        ticket.game, ticket.ticketCode, ticket.ticketId, ticket.round, ticket.customer,
        ticket.stake, ticket.payout, ticket.winAmount, ticket.claimStatus,
        unclaimed && ticket.expired ? 'Expired — redemption blocked' : ticket.status,
        ticket.createdAt, ticket.redemptionDeadline
      ]));
      downloadCsv(`cashier-${unclaimed ? 'unclaimed-' : ''}report-${localDateString(new Date())}.csv`, rows);
      status.textContent = `Exported ${tickets.length} filtered ticket(s); totals include every matching page.`;
    } catch (error) {
      console.error('Could not export cashier reports:', error);
      status.textContent = `Could not export reports: ${error.message}`;
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function printCashierReports(unclaimed = false) {
    const status = document.getElementById('cashierReportStatus');
    const period = document.getElementById('cashierReportPeriod');
    const periodLabel = period.value === 'custom'
      ? `${document.getElementById('cashierReportFrom').value || '—'} to ${document.getElementById('cashierReportTo').value || '—'}`
      : period.selectedOptions[0]?.text || period.value;
    const game = document.getElementById('cashierReportGame').selectedOptions[0]?.text || 'All games';
    const search = document.getElementById('cashierReportSearch').value.trim() || 'None';
    const printWindow = window.open('', '_blank', 'popup=yes,width=1200,height=900');
    if (!printWindow) {
      status.textContent = 'Allow pop-ups to print this report.';
      return;
    }
    status.textContent = 'Preparing the filtered table for printing…';
    try {
      const { firstPage, tickets } = await loadAllReportTickets(unclaimed);
      const stake = tickets.reduce((sum, ticket) => sum + Number(ticket.stake || 0), 0);
      const payout = tickets.reduce((sum, ticket) =>
        sum + Number(unclaimed ? ticket.winAmount || 0 : ticket.payout || 0), 0);
      const brand = document.querySelector('[data-site-brand-name]')?.textContent || 'BETKI BET';
      const poweredByName = document.documentElement.dataset.sitePoweredByName || '';
      const gameNames = {
        sportsbook: 'Sportsbook',
        'red-keno': 'Red Keno',
        'spin-win-vr': 'Spin Win',
        bingo: 'Bingo',
        'virtual-football': 'Virtual Football',
        'dog-racing': 'Dog Racing',
        'horse-racing': 'Horse Racing',
        'car-racing': 'Car Racing'
      };
      const balances = firstPage.currentBalances || {};
      const tableRows = tickets.map(ticket => {
        const statusText = unclaimed && ticket.expired
          ? 'Expired — redemption blocked'
          : ticket.status || '—';
        const card = ticket.game === 'bingo' && ticket.details && Number(ticket.details.cardId)
          ? `#${Number(ticket.details.cardId)}`
          : '—';
        const values = [
          gameNames[ticket.game] || ticket.game || '—',
          ticket.ticketCode || '—',
          card,
          ticket.ticketId || '—',
          ticket.round || '—',
          ticket.customer || '—',
          money(ticket.stake),
          money(unclaimed ? ticket.winAmount : ticket.payout),
          ticket.claimStatus || '—',
          statusText,
          ticket.createdAt || '—',
          ticket.redemptionDeadline || '—'
        ];
        return `<tr>${values.map(value => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`;
      }).join('');
      const rowsHtml = tableRows || '<tr><td colspan="12"><strong>No data available to print</strong></td></tr>';
      const filtersHtml = [
        ['Period', periodLabel],
        ['Game', game],
        ['Search', search],
        ['Report', unclaimed ? 'Unclaimed / unredeemed' : 'All tickets'],
        ['Tickets', String(tickets.length)],
        ['Total stake', money(stake)],
        [unclaimed ? 'Unclaimed prize' : 'Total payout', money(payout)],
        ['Net', money(stake - payout)],
        ...(!unclaimed ? [
          ['Current package balance', money(balances.packageBalance)],
          ['Grand package · all games', money(balances.grandPackageBalance)],
          ['Package mode', balances.packageMode === 'shared' ? 'Shared across all games' : 'Separate game packages'],
          ['Current cash balance', money(balances.cashCollectedBalance)]
        ] : [])
      ].map(([label, value]) => `<div class="meta-row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('');
      const headers = ['Game', 'Ticket / booking number', 'Card', 'ID', 'Round', 'Customer',
        'Stake', unclaimed ? 'Win amount' : 'Payout', 'Claim status', 'Status', 'Date', 'Redeem by'];
      const previewHtml = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(brand)} cashier report</title>
        <style>
          *{box-sizing:border-box}
          body{margin:0;padding:12px;background:#fff;color:#111;font:9pt/1.3 Arial,Helvetica,sans-serif}
          .print-page{width:100%;margin:0 auto}
          .toolbar{display:flex;gap:8px;margin:0 0 12px;padding:8px;background:#eee}
          .toolbar button{padding:6px 12px}
          .report-top{margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid #222}
          h1{margin:0;font-size:16pt;line-height:1.2}
          .report-date{margin:4px 0 0;font-size:8pt}
          .report-meta{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px 12px;padding:8px 0;border-bottom:1px solid #777}
          .meta-row{display:flex;justify-content:space-between;gap:6px;font-size:8pt}
          .meta-row strong{text-align:right;overflow-wrap:anywhere}
          .ticket-table{width:100%;margin-top:12px;border-collapse:collapse;table-layout:fixed;font-size:7pt}
          th,td{border:1px solid #777;padding:4px;text-align:left;overflow-wrap:anywhere;vertical-align:top}
          th{background:#eee}
          tfoot{font-weight:bold;background:#f3f3f3}
          .empty{text-align:center;padding:12px}
          .powered-by{margin-top:12px;padding-top:8px;border-top:1px solid #777;font-size:7pt;text-align:center}
          @page{size:A4 landscape;margin:10mm}
          @media print{body{padding:0}.toolbar{display:none!important}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}}
        </style></head><body>
        <main class="print-page">
          <div class="toolbar"><button type="button" onclick="window.print()">Print report</button>
          <button type="button" onclick="window.close()">Close preview</button></div>
          <header class="report-top">
            <h1>${escapeHtml(brand)} · ${unclaimed ? 'Unclaimed tickets' : 'Cashier ticket report'}</h1>
            <p class="report-date">${escapeHtml(new Date().toLocaleString())}</p>
          </header>
          <section class="report-meta">${filtersHtml}</section>
          <table class="ticket-table">
            <thead><tr>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot><tr><td colspan="6">Totals (${tickets.length} tickets)</td><td>${escapeHtml(money(stake))}</td>
              <td>${escapeHtml(money(payout))}</td><td colspan="4">Net: ${escapeHtml(money(stake - payout))}</td></tr></tfoot>
          </table>
          ${poweredByName ? `<footer class="powered-by">Powered by ${escapeHtml(poweredByName)}</footer>` : ''}
        </main>
        </body></html>`;
      printWindow.document.open();
      printWindow.document.write(cleanCashierPrintHtml(previewHtml));
      printWindow.document.close();
      printWindow.focus();
      status.textContent = `Prepared ${tickets.length} filtered ticket(s) for printing.`;
    } catch (error) {
      console.error('Could not print cashier report:', error);
      status.textContent = `Could not prepare print report: ${error.message}`;
      printWindow.close();
    }
  }

  document.getElementById('refreshCashierReports').addEventListener('click', () => loadCashierReports(currentPage, currentWinningPage));
  document.getElementById('applyCashierReportFilters').addEventListener('click', () => {
    currentUnclaimedPage = 1;
    loadCashierReports(1, 1);
  });
  document.getElementById('cashierReportSearch').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      currentUnclaimedPage = 1;
      loadCashierReports(1, 1);
    }
  });
  document.getElementById('cashierReportPeriod').addEventListener('change', event => {
    const showDates = event.currentTarget.value === 'custom';
    document.querySelectorAll('.cashier-report-date').forEach(element => { element.hidden = !showDates; });
  });
  if (document.getElementById('cashierGrandReportPeriod')) {
    document.getElementById('cashierGrandReportPeriod').addEventListener('change', event => {
      const showDates = event.currentTarget.value === 'custom';
      document.querySelectorAll('.cashier-grand-report-date').forEach(element => { element.hidden = !showDates; });
    });
    document.getElementById('applyCashierGrandReportFilters').addEventListener('click', () => {
      refreshCashierGrandReport().catch(error => console.error('Grand report filter failed:', error.message));
    });
    document.getElementById('refreshCashierGrandReport').addEventListener('click', () => {
      refreshCashierGrandReport().catch(error => console.error('Grand report refresh failed:', error.message));
    });
    document.getElementById('exportCashierGrandReport').addEventListener('click', exportCashierGrandReport);
    document.getElementById('printCashierGrandReport').addEventListener('click', () => directCashierPrint('Cashier Grand Sales Report'));
    document.querySelectorAll('[data-cashier-report-view]').forEach(tab => {
      tab.addEventListener('click', () => {
        const grand = tab.dataset.cashierReportView === 'grand';
        document.getElementById('cashierTicketReportContent').hidden = grand;
        document.getElementById('cashierGrandReportView').hidden = !grand;
        document.querySelectorAll('[data-cashier-report-view]').forEach(item => {
          const active = item === tab;
          item.classList.toggle('active', active);
          item.setAttribute('aria-selected', String(active));
        });
        if (grand) refreshCashierGrandReport().catch(error => console.error('Grand report load failed:', error.message));
      });
    });
  }
  document.getElementById('cashierReportPrevious').addEventListener('click', () => {
    if (currentPage > 1) loadCashierReports(currentPage - 1);
  });
  document.getElementById('cashierReportNext').addEventListener('click', () => {
    if (currentPage < totalPages) loadCashierReports(currentPage + 1);
  });
  document.getElementById('cashierUnclaimedPrevious').addEventListener('click', () => {
    if (currentUnclaimedPage > 1) {
      currentUnclaimedPage -= 1;
      loadCashierReports(currentPage, currentWinningPage);
    }
  });
  document.getElementById('cashierUnclaimedNext').addEventListener('click', () => {
    if (currentUnclaimedPage < totalUnclaimedPages) {
      currentUnclaimedPage += 1;
      loadCashierReports(currentPage, currentWinningPage);
    }
  });
  document.querySelectorAll('[data-report-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      if (tab.dataset.reportTab === 'unclaimed' && !unclaimedReportsEnabled) return;
      const unclaimed = tab.dataset.reportTab === 'unclaimed';
      document.getElementById('cashierAllReportsView').hidden = unclaimed;
      document.getElementById('cashierUnclaimedView').hidden = !unclaimed;
      document.querySelectorAll('[data-report-tab]').forEach(item => {
        const active = item === tab;
        item.classList.toggle('active', active);
        item.setAttribute('aria-selected', String(active));
      });
    });
  });
  const winningPrevious = document.getElementById('cashierWinningPrevious');
  if (winningPrevious) {
    winningPrevious.addEventListener('click', () => {
      if (currentWinningPage > 1) loadCashierReports(currentPage, currentWinningPage - 1);
    });
  }
  const winningNext = document.getElementById('cashierWinningNext');
  if (winningNext) {
    winningNext.addEventListener('click', () => {
      if (currentWinningPage < totalWinningPages) loadCashierReports(currentPage, currentWinningPage + 1);
    });
  }
  document.getElementById('exportCashierReports').addEventListener('click', () => exportCashierReports(false));
  document.getElementById('printCashierReports').addEventListener('click', () => directCashierPrint('Cashier Report'));
  document.getElementById('exportCashierUnclaimedReports').addEventListener('click', () => exportCashierReports(true));
  document.getElementById('printCashierUnclaimedReports').addEventListener('click', () => directCashierPrint('Unclaimed Cashier Report'));
  return () => loadCashierReports(currentPage || 1);
};
