document.addEventListener('DOMContentLoaded', () => {
  const navLinks = Array.from(document.querySelectorAll('.side-nav a'));
  const dashboardShell = document.querySelector('.dashboard-shell');
  const sidebarToggle = document.getElementById('cashier-sidebar-toggle');
  const dashboardOverview = document.getElementById('dashboard-overview');
  const sportsbookView = document.getElementById('sportsbook-view');
  const reportsView = document.getElementById('reportsContent');
  const salesView = document.getElementById('sales-view');
  const staffView = document.getElementById('staff-view');
  const corepayView = document.getElementById('corepay-view');
  let loadCashierReports = null;
  try {
    loadCashierReports = window.initCashierReports();
  } catch (error) {
    console.error('Could not initialize cashier reports:', error);
    const reportStatus = document.getElementById('cashierReportStatus');
    if (reportStatus) reportStatus.textContent = `Reports could not be initialized: ${error.message}`;
  }
  const sportsbookCheckerButton = document.getElementById('sportsbook-open-checker');
  const sportsbookCheckerDialog = document.getElementById('sportsbook-checker-dialog');
  const sportsbookCheckerClose = document.getElementById('sportsbook-checker-close');
  const sportsbookCheckerInput = document.getElementById('sportsbook-checker-ticket');
  const sportsbookCheckerSubmit = document.getElementById('sportsbook-checker-submit');
  const sportsbookCheckerRedeemInput = document.getElementById('sportsbook-checker-redeem-ticket');
  const sportsbookCheckerRedeem = document.getElementById('sportsbook-checker-redeem');
  const sportsbookCheckerResult = document.getElementById('sportsbook-checker-result');
  const sportsbookCheckerPayout = document.getElementById('sportsbook-checker-payout');
  const pageTitle = document.getElementById('cashier-page-title');
  const profile = document.getElementById('cashier-profile');
  const shopName = document.getElementById('cashier-shop-name');
  const activeNavKey = 'cashierShopDashboardActiveNav';
  const sidebarStateKey = 'cashierShopDashboardSidebarCollapsed';
  const periodSelect = document.getElementById('sportsbook-period');
  const fromInput = document.getElementById('sportsbook-from');
  const toInput = document.getElementById('sportsbook-to');
  const searchInput = document.getElementById('sportsbook-ticket-search');
  const ticketRows = document.getElementById('sportsbook-ticket-rows');
  const ticketPagination = document.getElementById('sportsbook-pagination');
  const matchDetailDialog = document.getElementById('sportsbook-match-detail-dialog');
  const matchDetailContent = document.getElementById('sportsbook-match-detail-content');
  const bookingStakeInput = document.getElementById('sportsbook-booking-stake');
  const depositDialog = document.getElementById('cashier-customer-deposit-dialog');
  const depositOpenButton = document.getElementById('cashier-open-deposit');
  const depositForm = document.getElementById('cashier-customer-deposit-form');
  const depositIdentifier = document.getElementById('cashier-deposit-identifier');
  const depositAmount = document.getElementById('cashier-deposit-amount');
  const depositReviewButton = document.getElementById('cashier-deposit-review');
  const depositSubmitButton = document.getElementById('cashier-deposit-submit');
  const depositMessage = document.getElementById('cashier-deposit-message');
  const depositCustomer = document.getElementById('cashier-deposit-customer');
  let sportsbookTaxRatePercent = 15;
  let sportsbookWinTaxRatePercent = 15;
  let reviewedDepositCustomer = null;
  let reviewedDepositIdentifier = '';
  let cashierName = '';
  let cashierLocation = '';
  let cashierShopName = '';
  let agentName = '';
  let cashierSessionLoaded = false;
  let activeDashboardView = 'overview';
  let customerDepositsEnabled = true;
  let currentTickets = [];
  let currentTicketPage = 1;
  let totalTicketPages = 1;
  let claimedTicket = null;
  let claimedCashBalance = 0;
  let pendingPaperSlip = null;
  let pendingRebookTicket = null;
  let pendingBookingRequestId = null;
  let cashierCorepayReviewRequestId = null;

  const setSidebarCollapsed = (collapsed) => {
    dashboardShell.classList.toggle('sidebar-collapsed', collapsed);
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
    sidebarToggle.setAttribute('aria-label', collapsed ? 'Show sidebar' : 'Hide sidebar');
    sidebarToggle.title = collapsed ? 'Show sidebar' : 'Hide sidebar';
  };
  setSidebarCollapsed(localStorage.getItem(sidebarStateKey) === 'true');
  sidebarToggle.addEventListener('click', () => {
    const collapsed = !dashboardShell.classList.contains('sidebar-collapsed');
    setSidebarCollapsed(collapsed);
    localStorage.setItem(sidebarStateKey, String(collapsed));
  });

  function showView(view, activeLink) {
    activeDashboardView = view;
    dashboardOverview.hidden = view !== 'overview';
    sportsbookView.hidden = view !== 'sportsbook';
    reportsView.hidden = view !== 'reports';
    salesView.hidden = view !== 'sales';
    staffView.hidden = view !== 'staff';
    corepayView.hidden = view !== 'corepay';
    sportsbookCheckerButton.hidden = view !== 'sportsbook';
    if (view !== 'sportsbook' && sportsbookCheckerDialog.open) sportsbookCheckerDialog.close();
    const titles = {
      overview: 'Overview',
      sales: 'My sales',
      sportsbook: 'Sportsbook tickets',
      reports: 'Reports',
      staff: 'Cashier staff',
      corepay: 'COREPAY requests'
    };
    pageTitle.textContent = titles[view] || titles.overview;
    navLinks.forEach(link => {
      const active = link === activeLink;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const activeIndex = navLinks.indexOf(activeLink);
    if (activeIndex >= 0) sessionStorage.setItem(activeNavKey, String(activeIndex));
    if (view === 'sportsbook' && cashierSessionLoaded) {
      loadSportsbookTickets().catch(showSportsbookError);
    }
    if (view === 'reports' && cashierSessionLoaded && loadCashierReports) loadCashierReports();
    if (view === 'sales' && cashierSessionLoaded) loadCashierSales();
    if (view === 'staff' && cashierSessionLoaded) loadCashierStaff();
    if (view === 'corepay' && cashierSessionLoaded) loadCashierCorepayRequests();
  }

  const supportedViews = new Set(['overview', 'sales', 'sportsbook', 'reports', 'staff', 'corepay']);
  const initialView = supportedViews.has(window.location.hash.slice(1))
    ? window.location.hash.slice(1)
    : 'overview';
  const initialLink = navLinks.find(link => link.getAttribute('href') === `#${initialView}`) ||
    navLinks.find(link => link.getAttribute('href') === '#overview');
  showView(initialView, initialLink);
  navLinks.forEach(link => {
    if (!link.getAttribute('href').startsWith('#')) return;
    link.addEventListener('click', event => {
      event.preventDefault();
      const view = link.getAttribute('href').slice(1);
      if (!supportedViews.has(view)) return;
      window.history.replaceState(null, '', `#${view}`);
      showView(view, link);
    });
  });
  window.addEventListener('hashchange', () => {
    const view = supportedViews.has(window.location.hash.slice(1))
      ? window.location.hash.slice(1)
      : 'overview';
    const activeLink = navLinks.find(link => link.getAttribute('href') === `#${view}`) ||
      navLinks.find(link => link.getAttribute('href') === '#overview');
    showView(view, activeLink);
  });

  document.getElementById('refresh-cashier-sales').addEventListener('click', () => {
    if (cashierSessionLoaded) loadCashierSales();
  });
  document.getElementById('refresh-cashier-staff').addEventListener('click', () => {
    if (cashierSessionLoaded) loadCashierStaff();
  });
  document.getElementById('refresh-cashier-corepay').addEventListener('click', () => {
    if (cashierSessionLoaded) loadCashierCorepayRequests();
  });
  document.getElementById('cashier-corepay-payout-receipt').addEventListener('change', async event => {
    const file = event.currentTarget.files && event.currentTarget.files[0];
    if (!file || !cashierCorepayReviewRequestId) {
      cashierCorepayReviewRequestId = null;
      return;
    }
    const requestId = cashierCorepayReviewRequestId;
    cashierCorepayReviewRequestId = null;
    event.currentTarget.value = '';
    await reviewCashierCorepayRequest(requestId, 'accept', file);
  });

  fetch('/api/cashier/session', { credentials: 'same-origin', cache: 'no-store' })
    .then(async response => {
      const result = await response.json();
      if (!response.ok || !result.success || !result.cashier) {
        window.location.replace('/cashier/');
        return;
      }
      const cashier = result.cashier;
      const corepayLink = navLinks.find(link => link.getAttribute('href') === '#corepay');
      if (corepayLink) corepayLink.hidden = Number(cashier.corepay_enabled) !== 1;
      if (activeDashboardView === 'corepay' && Number(cashier.corepay_enabled) !== 1) {
        const overviewLink = navLinks.find(link => link.getAttribute('href') === '#overview');
        showView('overview', overviewLink);
      }
      sportsbookTaxRatePercent = Number(result.sportsbookTaxRatePercent);
      sportsbookWinTaxRatePercent = Number(result.winTaxRatePercent);
      if (!Number.isFinite(sportsbookTaxRatePercent) || sportsbookTaxRatePercent < 0 || sportsbookTaxRatePercent > 100 ||
          !Number.isFinite(sportsbookWinTaxRatePercent) || sportsbookWinTaxRatePercent < 0 || sportsbookWinTaxRatePercent > 100) {
        throw new Error('Sportsbook tax setting is invalid.');
      }
      cashierName = cashier.full_name;
      cashierLocation = cashier.location || '';
      cashierShopName = cashier.shop_name || '';
      agentName = cashier.owner_full_name || '';
      customerDepositsEnabled = cashier.customer_deposits_enabled !== 0;
      depositOpenButton.disabled = !customerDepositsEnabled;
      depositOpenButton.title = customerDepositsEnabled
        ? 'Deposit to an online customer'
        : 'Customer deposits are disabled by your agent';
      profile.textContent = `${cashier.full_name} · ${cashier.location || 'Location not set'}`;
      profile.title = `${cashier.full_name} · ${cashier.username} · ${cashier.shop_name} · ${cashier.location || 'Location not set'}`;
      shopName.textContent = cashier.shop_name;
      document.getElementById('cashier-welcome-title').textContent = `Welcome, ${cashier.full_name}`;
      document.getElementById('cashier-welcome-copy').textContent =
        `${cashier.shop_name || 'Your shop'}${cashier.location ? ` · ${cashier.location}` : ''}` +
        `${agentName ? ` · Managed by ${agentName}` : ''}. View your own sales, tickets, reports, and agent team.`;
      cashierSessionLoaded = true;
      const updateCashierPresence = async () => {
        try {
          const response = await fetch('/api/cashier/presence', {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
          });
          const result = await response.json();
          if (response.status === 401) {
            window.location.replace('/cashier/');
            return;
          }
          if (!response.ok || !result.success) {
            throw new Error(result.message || `Presence request failed (${response.status})`);
          }
        } catch (error) {
          console.error('Could not update cashier presence:', error);
        }
      };
      updateCashierPresence();
      window.setInterval(updateCashierPresence, 30000);
      window.setInterval(() => {
        if (activeDashboardView === 'sportsbook') {
          loadSportsbookTickets(currentTicketPage).catch(showSportsbookError);
        }
      }, 10000);
      document.getElementById('sportsbook-tax-rate').textContent = String(sportsbookTaxRatePercent);
      document.getElementById('sportsbook-win-tax-rate').textContent = String(sportsbookWinTaxRatePercent);
      document.getElementById('sportsbook-tax-rate-preview').textContent = String(sportsbookTaxRatePercent);
      document.getElementById('sportsbook-win-tax-rate-preview').textContent = String(sportsbookWinTaxRatePercent);
      loadSportsbookTickets().catch(showSportsbookError);
      if (!reportsView.hidden && loadCashierReports) loadCashierReports();
      if (activeDashboardView === 'sales') loadCashierSales();
      if (activeDashboardView === 'staff') loadCashierStaff();
      if (activeDashboardView === 'corepay' && Number(cashier.corepay_enabled) === 1) loadCashierCorepayRequests();
    })
    .catch(error => {
      console.error('Could not load cashier account:', error);
      profile.textContent = 'Could not load cashier account';
    });

  async function loadCashierSales() {
    const status = document.getElementById('cashier-sales-status');
    const rows = document.getElementById('cashier-sales-rows');
    status.textContent = "Loading today's sales…";
    rows.replaceChildren();
    const today = localDateString(new Date());
    document.getElementById('cashier-sales-date').textContent = new Date().toLocaleDateString();
    const params = new URLSearchParams({
      from: today,
      to: today,
      timezoneOffset: String(new Date().getTimezoneOffset()),
      page: '1',
      pageSize: '8'
    });
    try {
      const response = await fetch(`/api/cashier/reports?${params}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (response.status === 401) {
        window.location.replace('/cashier/');
        return;
      }
      if (!response.ok || !result.success || !result.summary || !Array.isArray(result.tickets)) {
        throw new Error(result.message || `Sales request failed (${response.status})`);
      }
      const summary = result.summary;
      document.getElementById('cashier-sales-stake').textContent = `ETB ${formatMoney(summary.stake)}`;
      document.getElementById('cashier-sales-count').textContent =
        Number(summary.ticketCount || 0).toLocaleString();
      document.getElementById('cashier-sales-payout').textContent = `ETB ${formatMoney(summary.payout)}`;
      document.getElementById('cashier-sales-net').textContent = `ETB ${formatMoney(summary.net)}`;

      if (!result.tickets.length) {
        const row = rows.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 6;
        cell.className = 'sportsbook-empty';
        cell.textContent = 'No tickets have been sold today.';
      } else {
        const gameLabels = {
          sportsbook: 'Sportsbook',
          'red-keno': 'Red Keno',
          'spin-win-vr': 'Spin Win VR',
          bingo: 'Bingo',
          'virtual-football': 'Virtual Football',
          'dog-racing': 'Dog Racing',
          'horse-racing': 'Horse Racing',
          'car-racing': 'Car Racing'
        };
        result.tickets.forEach(ticket => {
          const row = rows.insertRow();
          row.insertCell().textContent = gameLabels[ticket.game] || ticket.game || '—';
          row.insertCell().textContent = ticket.ticketCode || '—';
          row.insertCell().textContent = `ETB ${formatMoney(ticket.stake)}`;
          row.insertCell().textContent = `ETB ${formatMoney(ticket.payout)}`;
          row.appendChild(createStatusCell(ticket.status));
          row.insertCell().textContent = formatDate(ticket.createdAt);
        });
      }
      status.textContent = '';
    } catch (error) {
      console.error('Could not load cashier sales overview:', error);
      status.textContent = `Could not load today's sales: ${error.message}`;
      rows.replaceChildren();
      const row = rows.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 6;
      cell.className = 'sportsbook-empty';
      cell.textContent = 'Sales data could not be loaded.';
    }
  }

  async function loadCashierStaff() {
    const status = document.getElementById('cashier-staff-status');
    const rows = document.getElementById('cashier-staff-rows');
    status.textContent = 'Loading cashier staff…';
    rows.replaceChildren();
    try {
      const response = await fetch('/api/cashier/staff', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (response.status === 401) {
        window.location.replace('/cashier/');
        return;
      }
      if (!response.ok || !result.success || !Array.isArray(result.staff)) {
        throw new Error(result.message || `Staff request failed (${response.status})`);
      }
      if (!result.staff.length) {
        const row = rows.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 2;
        cell.className = 'sportsbook-empty';
        cell.textContent = 'No active cashiers are assigned to this agent.';
      } else {
        result.staff.forEach(member => {
          const row = rows.insertRow();
          row.insertCell().textContent = member.fullName || '—';
          row.insertCell().textContent = member.location || 'Location not set';
        });
      }
      status.textContent = `${result.staff.length} active cashier${result.staff.length === 1 ? '' : 's'} managed by your agent.`;
    } catch (error) {
      console.error('Could not load cashier staff:', error);
      status.textContent = `Could not load cashier staff: ${error.message}`;
      rows.replaceChildren();
      const row = rows.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 2;
      cell.className = 'sportsbook-empty';
      cell.textContent = 'Staff data could not be loaded.';
    }
  }

  async function loadCashierCorepayRequests() {
    const status = document.getElementById('cashier-corepay-status');
    const rows = document.getElementById('cashier-corepay-rows');
    status.textContent = 'Loading COREPAY requests…';
    rows.replaceChildren();
    try {
      const response = await fetch('/api/cashier/corepay/requests', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (response.status === 401) {
        window.location.replace('/cashier/');
        return;
      }
      if (!response.ok || !result.success || !Array.isArray(result.requests)) {
        throw new Error(result.message || `COREPAY request failed (${response.status})`);
      }
      if (!result.requests.length) {
        const row = rows.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 8;
        cell.className = 'sportsbook-empty';
        cell.textContent = 'No COREPAY requests are assigned to this cashier.';
      }
      result.requests.forEach(request => {
        const row = rows.insertRow();
        row.insertCell().textContent = `#${request.id} · ${request.type}`;
        row.insertCell().textContent = [request.customer_full_name, request.customer_username && `@${request.customer_username}`, request.customer_phone]
          .filter(Boolean).join(' · ') || 'Customer';
        row.insertCell().textContent = `${Number(request.amount).toFixed(2)} ETB`;
        row.insertCell().textContent = [request.method, request.account_holder, request.account_number]
          .filter(Boolean).join(' · ') || '—';
        const receiptCell = row.insertCell();
        if (Number(request.has_receipt) === 1) {
          const receipt = document.createElement('a');
          receipt.href = `/api/cashier/corepay/requests/${encodeURIComponent(request.id)}/receipt`;
          receipt.target = '_blank';
          receipt.rel = 'noopener noreferrer';
          receipt.textContent = 'View receipt';
          receiptCell.appendChild(receipt);
        } else {
          receiptCell.textContent = 'No receipt';
        }
        row.insertCell().textContent = request.status;
        row.insertCell().textContent = request.created_at || '—';
        const actions = row.insertCell();
        if (request.status !== 'pending') {
          actions.textContent = 'Reviewed';
          return;
        }
        const accept = document.createElement('button');
        accept.type = 'button';
        accept.className = 'soft-btn';
        accept.textContent = 'Accept';
        accept.addEventListener('click', async () => {
          if (!(await window.confirmAction(`Accept COREPAY ${request.type} request #${request.id}?`, { kind: 'primary', confirmLabel: 'Accept request' }))) return;
          if (request.type === 'withdraw') {
            cashierCorepayReviewRequestId = request.id;
            document.getElementById('cashier-corepay-payout-receipt').click();
          } else {
            reviewCashierCorepayRequest(request.id, 'accept');
          }
        });
        const reject = document.createElement('button');
        reject.type = 'button';
        reject.className = 'soft-btn';
        reject.textContent = 'Reject';
        reject.addEventListener('click', async () => {
          if (await window.confirmAction(`Reject COREPAY request #${request.id}?`, { kind: 'danger', confirmLabel: 'Reject request' })) {
            reviewCashierCorepayRequest(request.id, 'reject');
          }
        });
        actions.append(accept, reject);
      });
      status.textContent = `${result.requests.length} directly assigned COREPAY request(s).`;
    } catch (error) {
      console.error('Could not load cashier COREPAY requests:', error);
      status.textContent = `Could not load COREPAY requests: ${error.message}`;
      rows.replaceChildren();
      const row = rows.insertRow();
      const cell = row.insertCell();
      cell.colSpan = 8;
      cell.className = 'sportsbook-empty';
      cell.textContent = 'COREPAY requests could not be loaded.';
    }
  }

  async function reviewCashierCorepayRequest(requestId, decision, receiptFile) {
    const status = document.getElementById('cashier-corepay-status');
    status.textContent = 'Saving COREPAY review…';
    try {
      let payoutReceipt = '';
      if (receiptFile) {
        if (receiptFile.size > 1_500_000 ||
            !['image/jpeg', 'image/png', 'application/pdf'].includes(receiptFile.type)) {
          throw new Error('Choose a JPG, PNG, or PDF payout receipt smaller than 1.5 MB.');
        }
        payoutReceipt = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => reject(new Error('Could not read the payout receipt.'));
          reader.readAsDataURL(receiptFile);
        });
      }
      const response = await fetch(`/api/cashier/corepay/requests/${encodeURIComponent(requestId)}/review`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ decision, payoutReceipt })
      });
      const result = await response.json();
      if (response.status === 401) {
        window.location.replace('/cashier/');
        return;
      }
      if (!response.ok || !result.success) throw new Error(result.message || `Review failed (${response.status})`);
      status.textContent = result.message;
      await loadCashierCorepayRequests();
    } catch (error) {
      console.error('Could not review cashier COREPAY request:', error);
      status.textContent = `Could not review COREPAY request: ${error.message}`;
    }
  }

  document.getElementById('cashier-signout').addEventListener('click', async () => {
    try {
      const response = await fetch('/api/cashier/logout', {
        method: 'POST',
        credentials: 'same-origin'
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not sign out.');
      window.location.replace('/cashier/');
    } catch (error) {
      console.error('Cashier sign-out failed:', error);
      profile.textContent = `Sign-out failed: ${error.message}`;
    }
  });

  depositOpenButton.addEventListener('click', () => {
    if (!customerDepositsEnabled) return;
    depositForm.reset();
    reviewedDepositCustomer = null;
    reviewedDepositIdentifier = '';
    depositCustomer.hidden = true;
    depositCustomer.textContent = '';
    document.querySelector('.cashier-deposit-amount-label').hidden = true;
    depositAmount.hidden = true;
    depositSubmitButton.hidden = true;
    depositMessage.className = 'sportsbook-checker-result';
    depositMessage.textContent = 'Find a customer to review their account and the cashier drawer balance.';
    depositDialog.showModal();
    depositIdentifier.focus();
  });
  document.getElementById('cashier-deposit-close').addEventListener('click', () => depositDialog.close());
  depositReviewButton.addEventListener('click', reviewCustomerDeposit);
  depositIdentifier.addEventListener('input', () => {
    reviewedDepositCustomer = null;
    reviewedDepositIdentifier = '';
    depositCustomer.hidden = true;
    document.querySelector('.cashier-deposit-amount-label').hidden = true;
    depositAmount.hidden = true;
    depositSubmitButton.hidden = true;
  });
  depositForm.addEventListener('submit', event => {
    event.preventDefault();
    submitCustomerDeposit();
  });

  periodSelect.addEventListener('change', updateCustomDateVisibility);
  document.getElementById('sportsbook-apply').addEventListener('click', () => {
    loadSportsbookTickets(1).catch(showSportsbookError);
  });
  document.getElementById('sportsbook-refresh').addEventListener('click', () => {
    loadSportsbookTickets().catch(showSportsbookError);
  });
  const ticketFindButton = document.getElementById('sportsbook-ticket-find');
  ticketFindButton.addEventListener('click', async () => {
    ticketFindButton.disabled = true;
    ticketFindButton.textContent = 'Checking…';
    try {
      await findTicket();
    } finally {
      ticketFindButton.disabled = false;
      ticketFindButton.textContent = 'Find / claim';
    }
  });
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') findTicket();
  });
  sportsbookCheckerButton.addEventListener('click', () => {
    sportsbookCheckerInput.value = '';
    sportsbookCheckerRedeemInput.value = '';
    claimedTicket = null;
    sportsbookCheckerPayout.hidden = true;
    sportsbookCheckerResult.className = 'sportsbook-checker-result';
    sportsbookCheckerResult.textContent = 'Enter a Bet ID or ticket number to check its booking and result.';
    if (!sportsbookCheckerDialog.open) sportsbookCheckerDialog.showModal();
    sportsbookCheckerInput.focus();
  });
  sportsbookCheckerClose.addEventListener('click', () => sportsbookCheckerDialog.close());
  sportsbookCheckerSubmit.addEventListener('click', () => findTicket(sportsbookCheckerInput, sportsbookCheckerResult));
  sportsbookCheckerRedeem.addEventListener('click', redeemTicketFromChecker);
  sportsbookCheckerInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      findTicket(sportsbookCheckerInput, sportsbookCheckerResult);
    }
  });
  sportsbookCheckerRedeemInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      redeemTicketFromChecker();
    }
  });
  document.getElementById('sportsbook-paper-book').addEventListener('click', bookPaperSlipAndPrint);
  bookingStakeInput.addEventListener('input', updateBookingPreview);
  document.getElementById('sportsbook-payout').addEventListener('click', event => payWinningTicket(event.currentTarget));
  sportsbookCheckerPayout.addEventListener('click', event => payWinningTicket(event.currentTarget, true));
  document.getElementById('sportsbook-claim-close').addEventListener('click', () => {
    document.getElementById('sportsbook-claim-result').close();
  });
  document.getElementById('sportsbook-match-detail-close').addEventListener('click', () => {
    matchDetailDialog.close();
  });
  ticketRows.addEventListener('click', event => {
    const detailsButton = event.target.closest('[data-ticket-details]');
    if (detailsButton) {
      const ticket = currentTickets.find(item => item.ticket_code === detailsButton.dataset.ticketDetails);
      if (ticket) showTicketDetails(ticket);
      return;
    }
    const printButton = event.target.closest('[data-print-slip]');
    if (!printButton) return;
    const ticket = currentTickets.find(item => item.ticket_code === printButton.dataset.printSlip);
    if (ticket) printTicket(ticket, printButton);
  });
  ticketPagination.addEventListener('click', event => {
    const button = event.target.closest('[data-ticket-page]');
    if (!button || button.disabled) return;
    loadSportsbookTickets(Number(button.dataset.ticketPage)).catch(showSportsbookError);
  });
  updateCustomDateVisibility();

  function updateCustomDateVisibility() {
    const isCustom = periodSelect.value === 'custom';
    document.getElementById('sportsbook-from-wrap').hidden = !isCustom;
    document.getElementById('sportsbook-to-wrap').hidden = !isCustom;
  }

  function localDateString(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function selectedDateRange() {
    const today = new Date();
    const to = localDateString(today);
    if (periodSelect.value === 'custom') return { from: fromInput.value, to: toInput.value };
    const days = periodSelect.value === 'today' ? 1 : periodSelect.value === '30days' ? 30 : 7;
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    start.setDate(start.getDate() - days + 1);
    return { from: localDateString(start), to };
  }

  async function loadSportsbookTickets(page = currentTicketPage) {
    const message = document.getElementById('sportsbook-message');
    message.textContent = '';
    ticketPagination.replaceChildren();
    ticketRows.innerHTML = '<tr><td colspan="10" class="sportsbook-empty">Loading booked tickets…</td></tr>';
    const range = selectedDateRange();
    if (range.from && range.to && range.to < range.from) {
      throw new Error('The end date must be on or after the start date.');
    }
    const params = new URLSearchParams();
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    params.set('timezoneOffset', String(new Date().getTimezoneOffset()));
    params.set('page', String(page));
    const response = await fetch(`/api/cashier/sportsbook/tickets?${params}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.message || 'Could not load sportsbook tickets.');
    }
    document.getElementById('cashier-today-total').textContent =
      `ETB ${formatMoney(result.summary.todayCashCollected)}`;
    currentTickets = Array.isArray(result.tickets) ? result.tickets : [];
    currentTicketPage = Number(result.pagination?.page) || 1;
    totalTicketPages = Number(result.pagination?.totalPages) || 1;
    if (Number.isFinite(Number(result.summary.sportsbookTaxRatePercent))) {
      sportsbookTaxRatePercent = Number(result.summary.sportsbookTaxRatePercent);
      sportsbookWinTaxRatePercent = Number(result.summary.winTaxRatePercent);
      document.getElementById('sportsbook-tax-rate').textContent = String(sportsbookTaxRatePercent);
      document.getElementById('sportsbook-win-tax-rate').textContent = String(sportsbookWinTaxRatePercent);
      document.getElementById('sportsbook-tax-rate-preview').textContent = String(sportsbookTaxRatePercent);
      document.getElementById('sportsbook-win-tax-rate-preview').textContent = String(sportsbookWinTaxRatePercent);
    }
    document.getElementById('sportsbook-cash-collected').textContent =
      `ETB ${Number(result.summary.cashCollected || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    document.getElementById('sportsbook-ticket-total').textContent =
      Number(result.summary.ticketCount || 0).toLocaleString();
    document.getElementById('sportsbook-printed-total').textContent =
      Number(result.summary.printedTicketCount || 0).toLocaleString();
    document.getElementById('sportsbook-paid-total').textContent =
      `ETB ${formatMoney(result.summary.paidOut)}`;
    document.getElementById('sportsbook-customer-deposit-total').textContent =
      `ETB ${formatMoney(result.summary.customerDepositTotal)}`;
    document.getElementById('sportsbook-customer-deposit-count').textContent =
      Number(result.summary.customerDepositCount || 0).toLocaleString();
    document.getElementById('sportsbook-tax-total').textContent =
      `ETB ${formatMoney(result.summary.sportsbookTax)}`;
    document.getElementById('sportsbook-taxable-stake').textContent =
      `ETB ${formatMoney(result.summary.stakeTaxableStake)}`;
    document.getElementById('sportsbook-total-stakes').textContent =
      `ETB ${formatMoney(result.summary.cashCollected)}`;
    document.getElementById('sportsbook-analysis-tax').textContent =
      `ETB ${formatMoney(result.summary.stakeTaxAmount)}`;
    document.getElementById('sportsbook-win-tax-base').textContent =
      `ETB ${formatMoney(result.summary.winTaxableWins)}`;
    document.getElementById('sportsbook-win-tax-amount').textContent =
      `ETB ${formatMoney(result.summary.winTaxAmount)}`;
    document.getElementById('sportsbook-total-booked-tax').textContent =
      `ETB ${formatMoney(result.summary.sportsbookTax)}`;
    document.getElementById('sportsbook-effective-tax-rate').textContent =
      `${Number(result.summary.effectiveTaxRatePercent || 0).toFixed(2)}%`;
    document.getElementById('sportsbook-effective-win-tax-rate').textContent =
      `${Number(result.summary.effectiveWinTaxRatePercent || 0).toFixed(2)}%`;
    document.getElementById('sportsbook-drawer-balance').textContent =
      `ETB ${formatMoney(result.summary.cashDrawerBalance)}`;
    document.getElementById('sportsbook-net-balance').textContent =
      `ETB ${formatMoney(result.summary.sportsbookCashBalance)}`;
    document.getElementById('sportsbook-result-count').textContent =
      `${Number(result.pagination?.total || 0).toLocaleString()} ${Number(result.pagination?.total || 0) === 1 ? 'ticket' : 'tickets'}`;
    renderTickets(currentTickets);
    renderTicketPagination();
    message.classList.remove('success');
  }

  function renderTicketPagination() {
    ticketPagination.replaceChildren();
    if (totalTicketPages <= 1) return;
    const addButton = (label, page, disabled, current = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.ticketPage = String(page);
      button.textContent = label;
      button.disabled = disabled;
      if (current) button.setAttribute('aria-current', 'page');
      ticketPagination.append(button);
    };
    addButton('Previous', currentTicketPage - 1, currentTicketPage <= 1);
    const firstPage = Math.max(1, Math.min(currentTicketPage - 2, totalTicketPages - 4));
    const lastPage = Math.min(totalTicketPages, firstPage + 4);
    for (let page = firstPage; page <= lastPage; page += 1) {
      addButton(String(page), page, page === currentTicketPage, page === currentTicketPage);
    }
    addButton('Next', currentTicketPage + 1, currentTicketPage >= totalTicketPages);
  }

  function renderTickets(tickets) {
    ticketRows.replaceChildren();
    if (!tickets.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 10;
      cell.className = 'sportsbook-empty';
      cell.textContent = 'No booked tickets found for this period.';
      row.append(cell);
      ticketRows.append(row);
      return;
    }
    tickets.forEach(ticket => {
      const row = document.createElement('tr');
      const slip = createCell(ticket.ticket_code, 'sportsbook-slip-id');
      slip.title = ticket.ticket_code;
      row.append(slip);
      const actionCell = document.createElement('td');
      const printButton = document.createElement('button');
      printButton.type = 'button';
      printButton.className = 'sportsbook-print-btn';
      printButton.dataset.printSlip = ticket.ticket_code;
      printButton.textContent = 'Print copy';
      actionCell.append(printButton);
      row.append(actionCell);
      const selectionsCell = document.createElement('td');
      selectionsCell.className = 'sportsbook-selections';
      const selectionList = document.createElement('div');
      selectionList.className = 'sportsbook-selection-list';
      const selections = Array.isArray(ticket.selections) ? ticket.selections : [];
      const selection = selections[0];
      if (selection) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'sportsbook-selection-item';
        item.dataset.ticketDetails = ticket.ticket_code;
        const teams = [selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs ');
        const match = document.createElement('strong');
        match.className = 'sportsbook-selection-match';
        match.textContent = teams || selection.league_code || 'Match';
        const pick = document.createElement('span');
        pick.className = 'sportsbook-selection-pick';
        pick.textContent = `${selection.market_key || 'Pick'} · ${selection.pick_label || 'Selection'}`;
        const result = document.createElement('span');
        result.className = 'sportsbook-selection-outcome';
        const hasResult = selection.result_pick_key != null;
        const outcome = !hasResult ? 'pending' :
          String(selection.result_pick_key) === String(selection.pick_key) ? 'won' : 'lost';
        item.classList.add(outcome);
        result.textContent = outcome === 'won' ? 'WIN' : outcome === 'lost' ? 'LOSE' : 'PENDING';
        const remainingMatches = selections.length - 1;
        const moreDescription = remainingMatches
          ? ` and ${remainingMatches} more match${remainingMatches === 1 ? '' : 'es'}`
          : '';
        item.setAttribute('aria-label', `${ticket.ticket_code}: ${teams || selection.league_code || 'Match'}${moreDescription}. Open booked ticket slip.`);
        item.append(match, pick, result);
        if (selections.length > 1) {
          const more = document.createElement('span');
          more.className = 'sportsbook-selection-more';
          more.textContent = `+${selections.length - 1} more · Open ticket`;
          item.append(more);
        } else {
          const open = document.createElement('span');
          open.className = 'sportsbook-selection-more';
          open.textContent = 'Open ticket';
          item.append(open);
        }
        selectionList.append(item);
      }
      if (!selectionList.childElementCount) {
        selectionList.textContent = 'No match details';
      }
      selectionsCell.append(selectionList);
      row.append(selectionsCell);
      row.append(createCell(`ETB ${formatMoney(ticket.stake)}`));
      row.append(createCell(Number(ticket.total_odds || 0).toFixed(2)));
      const tax = ticketTaxBreakdown(ticket);
      row.append(createCell(
        `Stake ${Number(tax.stakeRate).toFixed(2)}%: ETB ${formatMoney(tax.stakeAmount)}\nWin ${Number(tax.winRate).toFixed(2)}%: ETB ${formatMoney(tax.winAmount)}`
      ));
      row.append(createCell(`ETB ${formatMoney(ticket.potential_win)}`));
      row.append(createStatusCell(ticket.status));
      row.append(createCell(Number(ticket.print_count || 0).toLocaleString()));
      row.append(createCell(formatDate(ticket.created_at)));
      ticketRows.append(row);
    });
  }

  function createCell(text, className) {
    const cell = document.createElement('td');
    cell.textContent = text == null ? '' : String(text);
    if (className) cell.className = className;
    return cell;
  }

  function showTicketDetails(ticket) {
    document.getElementById('sportsbook-match-detail-title').textContent = `Ticket ${ticket.ticket_code}`;
    matchDetailContent.replaceChildren();

    const tax = ticketTaxBreakdown(ticket);
    const summary = document.createElement('dl');
    summary.className = 'sportsbook-match-detail-list';
    [
      ['Ticket status', String(ticket.status || 'unknown').replace(/[_-]+/g, ' ')],
      ['Stake', `ETB ${formatMoney(ticket.stake)}`],
      ['Total odds', Number(ticket.total_odds || 0).toFixed(2)],
      ['Stake tax', `${Number(tax.stakeRate).toFixed(2)}% · ETB ${formatMoney(tax.stakeAmount)}`],
      ['Possible-win tax', `${Number(tax.winRate).toFixed(2)}% · ETB ${formatMoney(tax.winAmount)}`],
      ['After-tax possible win', `ETB ${formatMoney(ticket.potential_win)}`],
      ['Booked', formatDate(ticket.created_at)]
    ].forEach(([label, value]) => {
      const group = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const description = document.createElement('dd');
      description.textContent = String(value);
      group.append(term, description);
      summary.append(group);
    });
    matchDetailContent.append(summary);

    const heading = document.createElement('h3');
    heading.className = 'sportsbook-ticket-detail-heading';
    heading.textContent = `All matches (${(ticket.selections || []).length})`;
    matchDetailContent.append(heading);

    const matchList = document.createElement('div');
    matchList.className = 'sportsbook-ticket-detail-matches';
    (ticket.selections || []).forEach(selection => {
      const hasResult = selection.result_pick_key != null;
      const outcome = !hasResult ? 'pending' :
        String(selection.result_pick_key) === String(selection.pick_key) ? 'won' : 'lost';
      const outcomeLabel = outcome === 'won' ? 'WIN' : outcome === 'lost' ? 'LOSE' : 'PENDING';
      const match = document.createElement('article');
      match.className = `sportsbook-ticket-detail-match ${outcome}`;
      const title = document.createElement('strong');
      title.textContent = [selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs ') ||
        selection.league_code || `Match #${selection.match_id || ''}`;
      const result = document.createElement('span');
      result.className = 'sportsbook-ticket-detail-result';
      result.textContent = outcomeLabel;
      match.append(title, result);
      const details = document.createElement('dl');
      details.className = 'sportsbook-ticket-detail-fields';
      const score = selection.home_score != null && selection.away_score != null
        ? `${selection.home_score} - ${selection.away_score}` : 'Not available';
      [
        ['League', selection.league_code || 'Not available'],
        ['Market', selection.market_key || 'Not available'],
        ['Pick', selection.pick_label || selection.pick_key || 'Not available'],
        ['Odds', Number.isFinite(Number(selection.odds_value)) ? Number(selection.odds_value).toFixed(2) : 'Not available'],
        ['Kickoff', selection.kickoff ? formatDate(selection.kickoff) : 'Not available'],
        ['Match status', selection.match_status || selection.match_phase || 'Not available'],
        ['Score', score],
        ['Result pick', selection.result_pick_key || 'Pending']
      ].forEach(([label, value]) => {
        const field = document.createElement('div');
        const term = document.createElement('dt');
        term.textContent = label;
        const description = document.createElement('dd');
        description.textContent = String(value);
        field.append(term, description);
        details.append(field);
      });
      match.append(details);
      matchList.append(match);
    });
    matchDetailContent.append(matchList);
    matchDetailDialog.showModal();
  }

  function createStatusCell(status) {
    const cell = document.createElement('td');
    const badge = document.createElement('span');
    const normalized = String(status || 'unknown').toLowerCase();
    badge.className = `sportsbook-status status-${normalized.replace(/[^a-z0-9_-]/g, '')}`;
    badge.textContent = normalized.replace(/[_-]+/g, ' ');
    cell.append(badge);
    return cell;
  }

  function formatMoney(value) {
    return (Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleString();
  }

  async function findTicket(sourceInput = searchInput, resultTarget = null) {
    const ticketCode = sourceInput.value.trim().replace(/[\s*]/g, '');
    sourceInput.value = ticketCode;
    const setLookupMessage = (message, success = false) => {
      document.getElementById('sportsbook-message').textContent = message;
      document.getElementById('sportsbook-message').classList.toggle('success', success);
      if (resultTarget) {
        resultTarget.textContent = message;
        resultTarget.className = `sportsbook-checker-result${success ? ' success' : ''}${!success && message !== 'Checking ticket…' ? ' error' : ''}`;
        sportsbookCheckerPayout.hidden = true;
      }
    };
    if (!ticketCode) {
      setLookupMessage('Enter a Bet ID or scan a shop ticket number first.');
      return;
    }
    if (!/^(?:SHOPBETID[0-9]{8}|[0-9]{19})$/.test(ticketCode)) {
      setLookupMessage('Enter the SHOPBETID and its 8 digits, or a shop ticket number.');
      return;
    }
    setLookupMessage('Checking ticket…');
    try {
      const paperResponse = await fetch(`/api/cashier/sportsbook/paper-slips/${encodeURIComponent(ticketCode)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      if (paperResponse.ok) {
        const paperResult = await paperResponse.json();
        if (!paperResult.success || !paperResult.paperSlip) {
          throw new Error(paperResult.message || 'Could not load paper Bet ID.');
        }
        if (paperResult.paperSlip.status === 'booked') {
          setLookupMessage(`Bet ID already booked as shop ticket ${paperResult.ticket.ticket_code}.`, true);
          if (resultTarget) showTicketInChecker(paperResult.ticket, paperResult.cashBalance);
          else showClaimResult(paperResult.ticket, paperResult.cashBalance, true);
          return;
        }
        setLookupMessage('Paper Bet ID found. Review the selections and stake, collect the stake, then book and print.', true);
        if (resultTarget && sportsbookCheckerDialog.open) sportsbookCheckerDialog.close();
        showPaperSlipResult(paperResult.paperSlip);
        return;
      }
      if (paperResponse.status !== 404) {
        const paperError = await paperResponse.json();
        throw new Error(paperError.message || 'Could not verify paper Bet ID.');
      }

      const response = await fetch(`/api/cashier/sportsbook/tickets/${encodeURIComponent(ticketCode)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Shop ticket was not found.');
      setLookupMessage('Shop ticket verified. Check its result and claim a settled winning payout.', true);
      if (resultTarget) showTicketInChecker(result.ticket, result.cashBalance);
      else showClaimResult(result.ticket, result.cashBalance);
      loadSportsbookTickets().catch(showSportsbookError);
    } catch (error) {
      claimedTicket = null;
      pendingPaperSlip = null;
      pendingRebookTicket = null;
      const claimDialog = document.getElementById('sportsbook-claim-result');
      if (claimDialog.open) claimDialog.close();
      document.getElementById('sportsbook-paper-book').hidden = true;
      document.getElementById('sportsbook-payout').hidden = true;
      setLookupMessage(error.message || 'Could not verify shop ticket.');
    }
  }

  function showPaperSlipResult(paperSlip) {
    pendingPaperSlip = paperSlip;
    pendingRebookTicket = null;
    pendingBookingRequestId = null;
    claimedTicket = null;
    claimedCashBalance = 0;
    document.getElementById('sportsbook-claim-status').textContent =
      `Bet ID ${paperSlip.paper_slip_id} · NOT BOOKED`;
    document.getElementById('sportsbook-claim-identity').textContent =
      `Player: ${paperSlip.player_name || 'Player'} · Created: ${formatDate(paperSlip.created_at)}`;
    bookingStakeInput.value = Number(paperSlip.stake).toFixed(2);
    document.getElementById('sportsbook-booking-calc').hidden = false;
    document.getElementById('sportsbook-booking-message').textContent = '';
    updateBookingPreview();
    document.getElementById('sportsbook-payout').hidden = true;
    const bookButton = document.getElementById('sportsbook-paper-book');
    bookButton.hidden = false;
    bookButton.disabled = false;
    bookButton.textContent = 'Take stake · Book & print';
    const panel = document.getElementById('sportsbook-claim-result');
    if (!panel.open) panel.showModal();
  }

  function updateBookingPreview() {
    const selections = pendingPaperSlip
      ? pendingPaperSlip.selections || []
      : pendingRebookTicket
        ? pendingRebookTicket.selections || []
        : [];
    const stake = Number(bookingStakeInput.value);
    const totalOdds = selections.reduce((odds, selection) => odds * Number(selection.odds_value), 1);
    const quote = Number.isFinite(stake) && stake > 0 && Number.isFinite(totalOdds)
      ? calculateTicketQuote(stake, totalOdds)
      : { gross: 0, stakeTax: 0, winTax: 0, tax: 0, net: 0 };
    document.getElementById('sportsbook-preview-odds').textContent =
      Number.isFinite(totalOdds) && totalOdds > 0 ? totalOdds.toFixed(2) : '—';
    document.getElementById('sportsbook-preview-gross').textContent = `ETB ${formatMoney(quote.gross)}`;
    document.getElementById('sportsbook-preview-stake-tax').textContent = `ETB ${formatMoney(quote.stakeTax)}`;
    document.getElementById('sportsbook-preview-win-tax').textContent = `ETB ${formatMoney(quote.winTax)}`;
    document.getElementById('sportsbook-preview-net').textContent = `ETB ${formatMoney(quote.net)}`;
    if (Number.isFinite(stake) && stake > 0) {
      document.getElementById('sportsbook-booking-message').textContent = '';
    }

    if (pendingPaperSlip) {
      renderTicketViewer(document.getElementById('sportsbook-claim-details'), {
        ...pendingPaperSlip,
        ticket_code: pendingPaperSlip.paper_slip_id,
        status: 'open',
        stake: Number.isFinite(stake) ? stake : 0,
        total_odds: totalOdds,
        gross_potential_win: quote.gross,
        tax_basis: 'dual',
        tax_amount: quote.tax,
        stake_tax_amount: quote.stakeTax,
        stake_tax_rate_percent: sportsbookTaxRatePercent,
        win_tax_amount: quote.winTax,
        win_tax_rate_percent: sportsbookWinTaxRatePercent,
        potential_win: quote.net
      }, 0, 'Collect the entered stake, then book and print this ticket.');
    }
  }

  function calculateTicketQuote(stake, totalOdds) {
    const gross = Math.round(stake * totalOdds * 100) / 100;
    const stakeTax = Math.round(stake * sportsbookTaxRatePercent / 100 * 100) / 100;
    const winTax = Math.round(gross * sportsbookWinTaxRatePercent / 100 * 100) / 100;
    const tax = Math.round((stakeTax + winTax) * 100) / 100;
    return { gross, stakeTax, winTax, tax, net: Math.round((gross - tax) * 100) / 100 };
  }

  function ticketTaxBreakdown(ticket) {
    const taxAmount = Number(ticket.tax_amount) || 0;
    if (ticket.tax_basis === 'dual') {
      return {
        stakeAmount: Number(ticket.stake_tax_amount) || 0,
        stakeRate: Number(ticket.stake_tax_rate_percent ?? sportsbookTaxRatePercent),
        winAmount: Number(ticket.win_tax_amount) || 0,
        winRate: Number(ticket.win_tax_rate_percent ?? sportsbookWinTaxRatePercent)
      };
    }
    if (ticket.tax_basis === 'stake') {
      return {
        stakeAmount: Number(ticket.stake_tax_amount) || taxAmount,
        stakeRate: Number(ticket.stake_tax_rate_percent ?? ticket.tax_rate_percent ?? sportsbookTaxRatePercent),
        winAmount: 0,
        winRate: 0
      };
    }
    return {
      stakeAmount: 0,
      stakeRate: 0,
      winAmount: Number(ticket.win_tax_amount) || taxAmount,
      winRate: Number(ticket.win_tax_rate_percent ?? ticket.tax_rate_percent ?? sportsbookWinTaxRatePercent)
    };
  }

  async function reviewCustomerDeposit() {
    const identifier = depositIdentifier.value.trim();
    if (!identifier) {
      setDepositMessage('Enter the customer username or phone number.', true);
      depositIdentifier.focus();
      return;
    }
    depositReviewButton.disabled = true;
    depositReviewButton.textContent = 'Finding…';
    setDepositMessage('Looking up customer…');
    try {
      const response = await fetch(`/api/cashier/customers/lookup?identifier=${encodeURIComponent(identifier)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.customer) {
        throw new Error(result.message || 'Could not find customer.');
      }
      reviewedDepositCustomer = result.customer;
      reviewedDepositIdentifier = identifier;
      depositCustomer.textContent =
        `${result.customer.fullName} · @${result.customer.username}` +
        `${result.customer.phone ? ` · ${result.customer.phone}` : ''} · Current balance ETB ${formatMoney(result.customer.balance)} · Cash drawer ETB ${formatMoney(result.cashierBalance)}`;
      depositCustomer.hidden = false;
      document.querySelector('.cashier-deposit-amount-label').hidden = false;
      depositAmount.hidden = false;
      depositSubmitButton.hidden = false;
      depositMessage.className = 'sportsbook-checker-result success';
      depositMessage.textContent = 'Verify the customer and enter the amount to deposit.';
      depositAmount.focus();
    } catch (error) {
      reviewedDepositCustomer = null;
      setDepositMessage(error.message || 'Could not find customer.', true);
    } finally {
      depositReviewButton.disabled = false;
      depositReviewButton.textContent = 'Find customer';
    }
  }

  async function submitCustomerDeposit() {
    if (!reviewedDepositCustomer || depositIdentifier.value.trim() !== reviewedDepositIdentifier) {
      setDepositMessage('Find and verify the customer again before depositing.', true);
      return;
    }
    const amount = Number(depositAmount.value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) {
      setDepositMessage('Enter a deposit amount greater than 0 and no more than ETB 1,000,000.', true);
      depositAmount.focus();
      return;
    }
    depositSubmitButton.disabled = true;
    depositSubmitButton.textContent = 'Depositing…';
    setDepositMessage('Processing customer deposit…');
    try {
      const response = await fetch('/api/cashier/customers/deposit', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ identifier: depositIdentifier.value.trim(), amount })
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.customer) {
        throw new Error(result.message || 'Could not complete the deposit.');
      }
      reviewedDepositCustomer = { ...reviewedDepositCustomer, ...result.customer };
      depositCustomer.textContent =
        `${result.customer.fullName} · @${result.customer.username} · New balance ETB ${formatMoney(result.customer.balance)} · Cash drawer ETB ${formatMoney(result.cashierBalance)}`;
      depositMessage.className = 'sportsbook-checker-result success';
      depositMessage.textContent = `Deposited ETB ${formatMoney(result.amount)} to ${result.customer.username}.`;
      depositAmount.value = '';
      loadSportsbookTickets().catch(showSportsbookError);
    } catch (error) {
      setDepositMessage(error.message || 'Could not complete the deposit.', true);
    } finally {
      depositSubmitButton.disabled = false;
      depositSubmitButton.textContent = 'Confirm deposit';
    }
  }

  function setDepositMessage(message, isError = false) {
    depositMessage.className = `sportsbook-checker-result${isError ? ' error' : ''}`;
    depositMessage.textContent = message;
  }

  async function bookPaperSlipAndPrint() {
    if (!pendingPaperSlip && !pendingRebookTicket) return;
    const paperSlip = pendingPaperSlip;
    const sourceTicket = pendingRebookTicket;
    const button = document.getElementById('sportsbook-paper-book');
    const stake = Number(bookingStakeInput.value);
    if (!Number.isFinite(stake) || stake <= 0 || stake > 1000000 ||
        Math.abs(stake * 100 - Math.round(stake * 100)) > 0.0001) {
      document.getElementById('sportsbook-booking-message').textContent =
        'Enter a stake greater than 0 and no more than ETB 1,000,000.';
      bookingStakeInput.focus();
      return;
    }
    button.disabled = true;
    button.textContent = 'Collecting stake · booking…';
    try {
      const requestId = paperSlip
        ? `PAPER_${paperSlip.paper_slip_id}`
        : pendingBookingRequestId || (pendingBookingRequestId =
          `REBOOK_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
      const booking = paperSlip
        ? { paperSlipId: paperSlip.paper_slip_id, stake, requestId }
        : {
          stake,
          requestId,
          selections: (sourceTicket.selections || []).map(selection => ({
            match_id: selection.match_id,
            market_key: selection.market_key,
            pick_key: selection.pick_key,
            expected_odds: Number(selection.odds_value)
          }))
        };
      const response = await fetch('/api/cashier/sportsbook/tickets', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(booking)
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.ticket) {
        throw new Error(result.message || 'Could not book paper ticket.');
      }
      pendingPaperSlip = null;
      pendingRebookTicket = null;
      pendingBookingRequestId = null;
      searchInput.value = result.ticket.ticket_code;
      document.getElementById('sportsbook-message').textContent =
        `Bet ID booked as shop ticket ${result.ticket.ticket_code}.`;
      document.getElementById('sportsbook-message').classList.add('success');
      showClaimResult(result.ticket, result.cashBalance, true);
      loadSportsbookTickets().catch(showSportsbookError);
      const claimDialog = document.getElementById('sportsbook-claim-result');
      if (claimDialog.open) claimDialog.close();
      try {
        await printTicket(result.ticket, null);
      } finally {
        showClaimResult(result.ticket, result.cashBalance, true);
      }
    } catch (error) {
      console.error('Could not book paper Bet ID:', error);
      document.getElementById('sportsbook-booking-message').textContent = error.message || 'Could not book paper ticket.';
      button.disabled = false;
      button.textContent = sourceTicket ? 'Print again · collect stake & book new ticket' : 'Take stake · Book & print';
    }
  }

  function showSportsbookError(error) {
    console.error('Could not load sportsbook tickets:', error);
    document.getElementById('sportsbook-message').textContent = error.message || 'Could not load sportsbook tickets.';
    ticketRows.innerHTML = '<tr><td colspan="10" class="sportsbook-empty">Ticket data is unavailable.</td></tr>';
    ticketPagination.replaceChildren();
  }

  async function printTicket(ticket, button) {
    if (button) button.disabled = true;
    const printRoot = document.getElementById('sportsbook-print-root');
    let printStyle;
    let claimDialogWasOpen = false;
    let cleanedUp = false;
    let cleanupTimer;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.clearTimeout(cleanupTimer);
      window.removeEventListener('afterprint', cleanup);
      if (printStyle) printStyle.remove();
      printRoot.replaceChildren();
      printRoot.hidden = true;
      printRoot.setAttribute('aria-hidden', 'true');
      const claimDialog = document.getElementById('sportsbook-claim-result');
      if (claimDialogWasOpen && !claimDialog.open) claimDialog.showModal();
    };
    try {
      const ticketCode = ticket.ticket_code;
      const response = await fetch(`/api/cashier/sportsbook/tickets/${encodeURIComponent(ticketCode)}/print`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not record ticket print.');

      const selections = (ticket.selections || []).map(selection =>
        `<li><strong>${escapeHtml([selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs ') || selection.league_code || 'Match')}</strong>` +
        `<span>${escapeHtml(selection.market_key || 'Market')} · ${escapeHtml(selection.pick_label || 'Selection')} @ ${escapeHtml(selection.odds_value)}</span></li>`
      ).join('');
      const paperWidthInput = document.getElementById('sportsbook-paper-width');
      const paperWidth = paperWidthInput && paperWidthInput.value === '60' ? 60 : 80;
      const tax = ticketTaxBreakdown(ticket);
      const siteName = document.documentElement.dataset.siteBrandName || '';
      const poweredByName = document.documentElement.dataset.sitePoweredByName || '';
      const siteLogo = document.documentElement.dataset.siteBrandLogo || '/media/logo22.png';
      printRoot.innerHTML = `<article class="sportsbook-print-ticket">
        <header class="sportsbook-print-header">
          <div class="sportsbook-print-brand">
            <img class="sportsbook-print-logo" data-site-brand-logo src="${escapeHtml(siteLogo)}" alt="${escapeHtml(siteName)}">
            <small class="sportsbook-print-site-name">${escapeHtml(siteName)}</small>
            <strong>SPORT PREDICTION</strong>
          </div>
          <img class="sportsbook-print-qr" src="/api/cashier/ticket-qr/${encodeURIComponent(ticketCode)}" alt="Scan ticket to check results">
        </header>
        <div class="sportsbook-print-details">
          <div><span>TICKET NUMBER</span><strong>${escapeHtml(ticketCode)}</strong></div>
          ${ticket.paper_slip_id ? `<div><span>PAPER BET ID</span><strong>${escapeHtml(ticket.paper_slip_id)}</strong></div>` : ''}
          <div><span>SHOP NAME</span><strong>${escapeHtml(cashierShopName || '—')}</strong></div>
          <div><span>CASHIER NAME</span><strong>${escapeHtml(cashierName || '—')}</strong></div>
          <div><span>PRINTED</span><strong>${escapeHtml(formatDate(new Date().toISOString()))}</strong></div>
          <div class="sportsbook-print-location"><span>LOCATION</span><strong>${escapeHtml(cashierLocation || '—')}</strong></div>
        </div>
        <div class="sportsbook-print-selections"><h2>SELECTIONS</h2><ul>${selections}</ul></div>
        <div class="sportsbook-print-totals">
          <div><span>TOTAL ODDS</span><strong>${escapeHtml(Number(ticket.total_odds || 0).toFixed(2))}</strong></div>
          <div><span>STAKE</span><strong>ETB ${escapeHtml(formatMoney(ticket.stake))}</strong></div>
          <div><span>GROSS POSSIBLE WIN</span><strong>ETB ${escapeHtml(formatMoney(ticket.gross_potential_win || ticket.potential_win))}</strong></div>
          <div><span>STAKE TAX (${escapeHtml(Number(tax.stakeRate).toFixed(2))}% OF STAKE)</span><strong>ETB ${escapeHtml(formatMoney(tax.stakeAmount))}</strong></div>
          <div><span>PLAYER WIN TAX (${escapeHtml(Number(tax.winRate).toFixed(2))}% OF POSSIBLE WIN)</span><strong>ETB ${escapeHtml(formatMoney(tax.winAmount))}</strong></div>
          <div><span>TOTAL TAX DEDUCTED</span><strong>ETB ${escapeHtml(formatMoney(tax.stakeAmount + tax.winAmount))}</strong></div>
          <div class="sportsbook-print-net"><span>AFTER-TAX POSSIBLE WIN</span><strong>ETB ${escapeHtml(formatMoney(ticket.potential_win))}</strong></div>
        </div>
        <div class="sportsbook-print-barcode">
          <span>SCAN BARCODE FOR TICKET NUMBER</span>
          ${code128Barcode(ticketCode)}
          <strong>${escapeHtml(ticketCode)}</strong>
        </div>
        <footer class="sportsbook-print-terms">18+ ONLY · PLEASE PLAY RESPONSIBLY · Keep this ticket safe. Check results and claim winning tickets at the issuing cashier.
          ${poweredByName ? `<small>Powered by ${escapeHtml(poweredByName)}</small>` : ''}
        </footer>
      </article>`;
      printRoot.hidden = false;
      printRoot.setAttribute('aria-hidden', 'false');
      printStyle = document.createElement('style');
      printStyle.textContent = `#sportsbook-print-root { display: none !important; }
      @media print {
        @page { size: ${paperWidth}mm auto; margin: 0; }
        html, body { width: ${paperWidth}mm !important; margin: 0 !important; padding: 0 !important; background: #fff !important; }
        body > :not(#sportsbook-print-root) { display: none !important; }
        #sportsbook-print-root { display: block !important; width: ${paperWidth}mm !important; margin: 0 !important; padding: 0 3mm !important; color: #111 !important; background: #fff !important; font: 8pt/1.3 Arial, Helvetica, sans-serif !important; }
        #sportsbook-print-root .sportsbook-print-ticket { width: 100%; }
        #sportsbook-print-root .sportsbook-print-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 2mm; margin: 2mm 0; }
        #sportsbook-print-root .sportsbook-print-brand { display: flex; min-width: 0; flex-direction: column; align-items: flex-start; gap: 1mm; }
        #sportsbook-print-root .sportsbook-print-logo { display: block; width: 34mm; height: 13mm; object-fit: contain; object-position: center; }
        #sportsbook-print-root .sportsbook-print-site-name { font-size: 7pt; font-weight: 700; overflow-wrap: anywhere; }
        #sportsbook-print-root .sportsbook-print-brand > strong { font-size: 13pt; letter-spacing: .5mm; }
        #sportsbook-print-root .sportsbook-print-qr { display: block; flex: 0 0 13mm; width: 13mm; height: 13mm; object-fit: contain; }
        #sportsbook-print-root .sportsbook-print-details { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.3mm 2mm; padding: 2mm 0; border-top: 1px dashed #555; border-bottom: 1px dashed #555; }
        #sportsbook-print-root .sportsbook-print-details > div { display: flex; min-width: 0; flex-direction: column; overflow-wrap: anywhere; }
        #sportsbook-print-root .sportsbook-print-details span,
        #sportsbook-print-root .sportsbook-print-selections h2 { margin: 0; color: #444; font-size: 6pt; font-weight: 700; }
        #sportsbook-print-root .sportsbook-print-details strong { font-size: 7pt; }
        #sportsbook-print-root .sportsbook-print-location { grid-column: 1 / -1; }
        #sportsbook-print-root .sportsbook-print-selections { margin-top: 2mm; }
        #sportsbook-print-root .sportsbook-print-selections ul { display: grid; gap: 1.5mm; margin: 1mm 0 0; padding: 0; list-style: none; }
        #sportsbook-print-root .sportsbook-print-selections li { display: grid; gap: .5mm; padding: 1.5mm 0; border-bottom: 1px dashed #777; break-inside: avoid; }
        #sportsbook-print-root .sportsbook-print-selections li strong { font-size: 8pt; }
        #sportsbook-print-root .sportsbook-print-selections li span { font-size: 7pt; }
        #sportsbook-print-root .sportsbook-print-totals { display: grid; gap: 1mm; margin-top: 2mm; padding: 2mm 0; border-top: 1px solid #222; border-bottom: 1px dashed #555; }
        #sportsbook-print-root .sportsbook-print-totals > div { display: flex; align-items: baseline; justify-content: space-between; gap: 2mm; }
        #sportsbook-print-root .sportsbook-print-totals span { font-size: 6.5pt; font-weight: 700; }
        #sportsbook-print-root .sportsbook-print-totals strong { font-size: 8pt; text-align: right; }
        #sportsbook-print-root .sportsbook-print-net { padding-top: 1mm; border-top: 1px dashed #555; }
        #sportsbook-print-root .sportsbook-print-barcode { display: grid; justify-items: center; gap: 1mm; width: 100%; margin-top: 2.5mm; }
        #sportsbook-print-root .sportsbook-print-barcode > span { font-size: 6pt; font-weight: 700; letter-spacing: .3mm; text-align: center; }
        #sportsbook-print-root .sportsbook-print-barcode svg { display: block; width: 100%; height: 18mm; overflow: visible; shape-rendering: crispEdges; fill: #000; }
        #sportsbook-print-root .sportsbook-print-barcode > strong { font: 700 10pt/1.2 monospace; letter-spacing: .7mm; text-align: center; }
        #sportsbook-print-root .sportsbook-print-terms { margin-top: 2mm; padding-top: 1.5mm; border-top: 1px dashed #555; font-size: 6pt; text-align: center; }
        #sportsbook-print-root .sportsbook-print-terms small { display: block; margin-top: 1mm; }
      }`;
      document.head.appendChild(printStyle);
      const printImages = Array.from(printRoot.querySelectorAll('img'));
      await Promise.all(printImages.map(image => {
        if (image.complete) return Promise.resolve();
        return new Promise(resolve => {
          image.addEventListener('load', resolve, { once: true });
          image.addEventListener('error', resolve, { once: true });
        });
      }));
      const printLogo = printRoot.querySelector('.sportsbook-print-logo');
      if (printLogo && !printLogo.naturalWidth) printLogo.remove();
      const printQr = printRoot.querySelector('.sportsbook-print-qr');
      if (printQr && !printQr.naturalWidth) printQr.remove();
      const claimDialog = document.getElementById('sportsbook-claim-result');
      claimDialogWasOpen = claimDialog.open;
      if (claimDialogWasOpen) claimDialog.close();
      if (button && button.closest('tr')) {
        const printedCount = document.createElement('span');
        printedCount.textContent = String(result.printCount);
        button.closest('tr').children[8].replaceChildren(printedCount);
      }
      document.getElementById('sportsbook-message').textContent = `Opening printer dialog for ticket ${ticketCode}…`;
      window.addEventListener('afterprint', cleanup, { once: true });
      cleanupTimer = window.setTimeout(cleanup, 60000);
      await new Promise(resolve => window.setTimeout(resolve, 100));
      window.print();
      if (!cleanedUp) {
        document.getElementById('sportsbook-message').textContent = `Print request sent for ticket ${ticketCode}.`;
      }
      loadSportsbookTickets().catch(showSportsbookError);
    } catch (error) {
      cleanup();
      document.getElementById('sportsbook-message').textContent = error.message || 'Could not print ticket.';
      console.error('Could not print sportsbook ticket:', error);
    } finally {
      if (button) button.disabled = false;
    }
  }

  function showClaimResult(ticket, cashBalance = claimedCashBalance, allowRebook = false) {
    claimedTicket = ticket;
    pendingPaperSlip = null;
    pendingRebookTicket = allowRebook ? ticket : null;
    pendingBookingRequestId = null;
    claimedCashBalance = Number(cashBalance) || 0;
    const panel = document.getElementById('sportsbook-claim-result');
    const status = String(ticket.status || 'open').toLowerCase();
    const statusCopy = {
      open: 'PENDING — match results are not all settled yet.',
      won: `WIN — payout due: ETB ${formatMoney(ticket.potential_win)}. Collected Sportsbook cash available: ETB ${formatMoney(claimedCashBalance)}.`,
      lost: 'LOST — no payout is due.',
      paid: `PAID — ETB ${formatMoney(ticket.payout)} paid${ticket.paid_at ? ` at ${formatDate(ticket.paid_at)}` : ''}.`
    };
    document.getElementById('sportsbook-claim-status').textContent =
      `Slip ${ticket.ticket_code} · ${status.toUpperCase()}`;
    document.getElementById('sportsbook-claim-identity').textContent =
      `Cashier: ${cashierName || 'Cashier'} · Agent: ${agentName || cashierShopName || 'Shop'} · Location: ${cashierLocation || 'Not set'}`;
    const details = document.getElementById('sportsbook-claim-details');
    renderTicketViewer(details, ticket, claimedCashBalance, statusCopy[status] || `Status: ${status}`);
    const payoutButton = document.getElementById('sportsbook-payout');
    document.getElementById('sportsbook-paper-book').hidden = true;
    document.getElementById('sportsbook-booking-calc').hidden = !allowRebook;
    if (allowRebook) {
      bookingStakeInput.value = Number(ticket.stake).toFixed(2);
      document.getElementById('sportsbook-booking-message').textContent = '';
      updateBookingPreview();
    }
    const bookButton = document.getElementById('sportsbook-paper-book');
    bookButton.hidden = !allowRebook;
    bookButton.disabled = false;
    bookButton.textContent = 'Print again · collect stake & book new ticket';
    payoutButton.hidden = status !== 'won';
    payoutButton.disabled = false;
    payoutButton.textContent = 'Pay winning ticket';
    if (!panel.open) panel.showModal();
  }

  function showTicketInChecker(ticket, cashBalance = 0) {
    claimedTicket = ticket;
    pendingPaperSlip = null;
    claimedCashBalance = Number(cashBalance) || 0;
    sportsbookCheckerResult.className = `sportsbook-checker-result has-ticket status-${String(ticket.status || 'open').toLowerCase()}`;
    renderTicketViewer(sportsbookCheckerResult, ticket, claimedCashBalance);
    sportsbookCheckerPayout.hidden = String(ticket.status || '').toLowerCase() !== 'won';
    sportsbookCheckerPayout.disabled = false;
    sportsbookCheckerPayout.textContent = 'Pay winning ticket';
  }

  function renderTicketViewer(container, ticket, cashBalance, statusMessage) {
    container.replaceChildren();
    const status = String(ticket.status || 'open').toLowerCase();
    const viewer = document.createElement('div');
    viewer.className = `sportsbook-ticket-view status-${status}`;

    const summary = document.createElement('div');
    summary.className = 'sportsbook-ticket-summary';
    const heading = document.createElement('div');
    heading.className = 'sportsbook-ticket-summary-head';
    const code = document.createElement('strong');
    code.textContent = ticket.ticket_code || ticket.paper_slip_id || 'Sportsbook ticket';
    const badge = document.createElement('span');
    badge.className = 'sportsbook-ticket-status';
    badge.textContent = status === 'won' ? 'WIN' : status === 'lost' ? 'LOSE' :
      status === 'paid' ? 'PAID' : 'PENDING';
    heading.append(code, badge);
    summary.appendChild(heading);

    const metrics = document.createElement('div');
    metrics.className = 'sportsbook-ticket-metrics';
    const grossPotentialWin = Number(ticket.gross_potential_win) || Number(ticket.potential_win) || 0;
    const tax = ticketTaxBreakdown(ticket);
    [
      ['Stake', `ETB ${formatMoney(ticket.stake)}`],
      ['Total odds', Number(ticket.total_odds || 0).toFixed(2)],
      ['Gross possible win', `ETB ${formatMoney(grossPotentialWin)}`],
      [`${Number(tax.stakeRate).toFixed(2)}% stake tax`, `ETB ${formatMoney(tax.stakeAmount)}`],
      [`${Number(tax.winRate).toFixed(2)}% possible-win tax`, `ETB ${formatMoney(tax.winAmount)}`],
      ['Total tax deducted', `ETB ${formatMoney(tax.stakeAmount + tax.winAmount)}`],
      ['After-tax possible win', `ETB ${formatMoney(ticket.potential_win)}`]
    ].forEach(([label, value]) => {
      const metric = document.createElement('span');
      metric.textContent = `${label}: ${value}`;
      metrics.appendChild(metric);
    });
    if (status === 'paid') {
      const paid = document.createElement('span');
      paid.textContent = `Paid: ETB ${formatMoney(ticket.payout)}`;
      metrics.appendChild(paid);
    }
    summary.appendChild(metrics);
    if (statusMessage) {
      const message = document.createElement('p');
      message.className = 'sportsbook-ticket-message';
      message.textContent = statusMessage;
      summary.appendChild(message);
    }
    if (status === 'won' && cashBalance > 0) {
      const balance = document.createElement('p');
      balance.className = 'sportsbook-ticket-message';
      balance.textContent = `Collected Sportsbook cash available: ETB ${formatMoney(cashBalance)}.`;
      summary.appendChild(balance);
    }
    viewer.appendChild(summary);

    const selections = Array.isArray(ticket.selections) ? ticket.selections : [];
    const list = document.createElement('div');
    list.className = 'sportsbook-ticket-selection-list';
    if (!selections.length) {
      const empty = document.createElement('p');
      empty.className = 'sportsbook-ticket-empty';
      empty.textContent = 'No match details are available for this ticket.';
      list.appendChild(empty);
    }
    selections.forEach(selection => {
      const hasResult = selection.result_pick_key != null;
      const outcome = !hasResult ? 'pending' :
        String(selection.result_pick_key) === String(selection.pick_key) ? 'won' : 'lost';
      const item = document.createElement('article');
      item.className = `sportsbook-ticket-selection ${outcome}`;
      const match = document.createElement('strong');
      match.textContent = [selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs ') || `Match #${selection.match_id || ''}`;
      const pick = document.createElement('span');
      pick.textContent = `${selection.market_key || 'Market'} · ${selection.pick_label || selection.pick_key || 'Selection'} @ ${formatMoney(selection.odds_value)}`;
      const matchStatus = document.createElement('span');
      const score = selection.home_score != null && selection.away_score != null
        ? ` · ${selection.home_score}-${selection.away_score}` : '';
      matchStatus.textContent = `${selection.match_status || selection.match_phase || 'unknown'}${score}`;
      const result = document.createElement('span');
      result.className = 'sportsbook-ticket-selection-result';
      result.textContent = outcome === 'won' ? 'WIN' : outcome === 'lost' ? 'LOSE' : 'PENDING';
      item.append(match, pick, matchStatus, result);
      list.appendChild(item);
    });
    viewer.appendChild(list);
    container.appendChild(viewer);
  }

  async function payWinningTicket(button, showInChecker = false) {
    if (!claimedTicket || claimedTicket.status !== 'won') return;
    button.disabled = true;
    button.textContent = 'Paying…';
    try {
      const response = await fetch(`/api/cashier/sportsbook/tickets/${encodeURIComponent(claimedTicket.ticket_code)}/payout`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        if (result.ticket) {
          if (showInChecker) showTicketInChecker(result.ticket, result.sportsbookCashBalance);
          else showClaimResult(result.ticket, result.sportsbookCashBalance);
        }
        throw new Error(result.message || 'Could not pay winning ticket.');
      }
      if (showInChecker) showTicketInChecker(result.ticket, result.sportsbookCashBalance);
      else showClaimResult(result.ticket, result.sportsbookCashBalance);
      document.getElementById('sportsbook-message').textContent =
        `Paid ETB ${formatMoney(result.payout)} for ticket ${result.ticket.ticket_code}. Sportsbook cash available: ETB ${formatMoney(result.sportsbookCashBalance)}.`;
      document.getElementById('sportsbook-message').classList.add('success');
      loadSportsbookTickets().catch(showSportsbookError);
    } catch (error) {
      document.getElementById('sportsbook-message').textContent = error.message || 'Could not pay winning ticket.';
      button.disabled = false;
      button.textContent = 'Pay winning ticket';
    }
  }

  async function redeemTicketFromChecker() {
    const ticketCode = sportsbookCheckerRedeemInput.value.trim().replace(/[\s*]/g, '');
    sportsbookCheckerRedeemInput.value = ticketCode;
    sportsbookCheckerResult.className = 'sportsbook-checker-result';
    sportsbookCheckerResult.textContent = '';
    sportsbookCheckerPayout.hidden = true;
    if (!/^[0-9]{19}$/.test(ticketCode)) {
      sportsbookCheckerResult.classList.add('error');
      sportsbookCheckerResult.textContent = 'Scan or enter a valid 19-digit shop ticket number.';
      sportsbookCheckerRedeemInput.focus();
      return;
    }

    sportsbookCheckerRedeem.disabled = true;
    sportsbookCheckerRedeem.textContent = 'Checking…';
    try {
      const response = await fetch(`/api/cashier/sportsbook/tickets/${encodeURIComponent(ticketCode)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.ticket) {
        throw new Error(result.message || 'Shop ticket was not found.');
      }

      showTicketInChecker(result.ticket, result.cashBalance);
      if (String(result.ticket.status || '').toLowerCase() === 'won') {
        await payWinningTicket(sportsbookCheckerPayout, true);
      }
      loadSportsbookTickets().catch(showSportsbookError);
    } catch (error) {
      claimedTicket = null;
      sportsbookCheckerResult.className = 'sportsbook-checker-result error';
      sportsbookCheckerResult.textContent = error.message || 'Could not redeem shop ticket.';
    } finally {
      sportsbookCheckerRedeem.disabled = false;
      sportsbookCheckerRedeem.textContent = 'Redeem ticket';
    }
  }

  function code128Barcode(value) {
    const patterns = [
      '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
      '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
      '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
      '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
      '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
      '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
      '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
      '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
      '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
      '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
      '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
      '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
      '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
      '211214', '211232', '2331112'
    ];
    if (!/^[0-9]{19}$/.test(String(value))) {
      throw new Error('Ticket number must contain exactly 19 digits to print a barcode.');
    }

    const symbols = [105];
    for (let index = 0; index < value.length - 1; index += 2) {
      symbols.push(Number(value.slice(index, index + 2)));
    }
    symbols.push(100, Number(value.slice(-1)) + 16);
    symbols.push(symbols.reduce((sum, symbol, index) => sum + symbol * (index || 1), 0) % 103, 106);

    let position = 10;
    const bars = [];
    symbols.forEach(symbol => {
      const pattern = patterns[symbol];
      for (let index = 0; index < pattern.length; index += 1) {
        const width = Number(pattern[index]);
        if (index % 2 === 0) bars.push(`<rect x="${position}" y="0" width="${width}" height="60"/>`);
        position += width;
      }
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${position + 10} 60" preserveAspectRatio="none" role="img" aria-label="Code 128 barcode for ticket number ${escapeHtml(value)}">${bars.join('')}</svg>`;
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
});
