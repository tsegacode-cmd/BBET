document.addEventListener('DOMContentLoaded', () => {
  const navLinks = document.querySelectorAll('.portal-nav a');
  const reportLink = document.querySelector('[data-cashier-view="reports"]');
  const overviewContent = document.getElementById('overviewContent');
  const reportsContent = document.getElementById('reportsContent');
  function showReportView(showReports, selectedLink) {
    overviewContent.hidden = showReports;
    reportsContent.hidden = !showReports;
    const activeLink = selectedLink || (showReports
      ? reportLink
      : document.querySelector('.portal-nav a[href="index.html"]'));
    navLinks.forEach(link => link.classList.toggle('active', link === activeLink));
    if (showReports) loadReports();
  }

  const loadReports = window.initCashierReports();
  const savedIndex = Number(sessionStorage.getItem('cashierPortalActiveNav'));
  if (Number.isInteger(savedIndex) && navLinks[savedIndex] && window.location.hash !== '#reports') {
    navLinks.forEach((item, index) => item.classList.toggle('active', index === savedIndex));
  }
  navLinks.forEach((link, index) => {
    link.addEventListener('click', event => {
      sessionStorage.setItem('cashierPortalActiveNav', String(index));
      if (link === reportLink) {
        event.preventDefault();
        window.history.replaceState(null, '', '#reports');
        showReportView(true, link);
      } else {
        showReportView(false, link);
      }
    });
  });
  window.addEventListener('hashchange', () => showReportView(window.location.hash === '#reports'));
  document.getElementById('cashierLogout').addEventListener('click', async () => {
    try {
      await fetch('/api/cashier/logout', { method: 'POST', credentials: 'same-origin' });
    } catch (error) {
      console.error('Could not end cashier session cleanly:', error);
    }
    window.location.assign('/cashier/');
  });
  showReportView(window.location.hash === '#reports');
});
