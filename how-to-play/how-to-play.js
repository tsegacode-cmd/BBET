(function() {
  'use strict';

  const page = document.querySelector('.how-to-play-page');
  if (!page || page.dataset.initialized === 'true') return;
  page.dataset.initialized = 'true';

  const tabs = Array.from(page.querySelectorAll('[data-guide-tab]'));
  const panels = Array.from(page.querySelectorAll('[data-guide-panel]'));

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const nextIndex = event.key === 'Home' ? 0
        : event.key === 'End' ? tabs.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      tabs[nextIndex].focus();
      activateTab(tabs[nextIndex]);
    });
  });

  activateTab(tabs.find(tab => tab.getAttribute('aria-selected') === 'true') || tabs[0]);

  function activateTab(selectedTab) {
    const activeName = selectedTab.dataset.guideTab;
    tabs.forEach(tab => {
      const active = tab === selectedTab;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    panels.forEach(panel => {
      const active = panel.dataset.guidePanel === activeName;
      panel.hidden = !active;
      panel.classList.toggle('active', active);
    });
  }

  const depositButton = page.querySelector('[data-guide-deposit]');
  depositButton?.addEventListener('click', () => {
    if (typeof window.requireSignIn === 'function' && !window.requireSignIn()) return;
    if (typeof window.openDepositModal === 'function') window.openDepositModal();
  });

  const referralInput = page.querySelector('#howToPlayReferralLink');
  const copyButton = page.querySelector('#copyHowToPlayReferral');
  const whatsappLink = page.querySelector('#shareReferralWhatsApp');
  const telegramLink = page.querySelector('#shareReferralTelegram');
  const status = page.querySelector('#referralShareStatus');

  function setShareStatus(message) {
    if (status) status.textContent = message;
  }

  function disableShareLinks() {
    [whatsappLink, telegramLink].forEach(link => {
      if (!link) return;
      link.href = '#';
      link.setAttribute('aria-disabled', 'true');
    });
  }

  [whatsappLink, telegramLink].forEach(link => {
    link?.addEventListener('click', event => {
      if (link.getAttribute('aria-disabled') === 'true') event.preventDefault();
    });
  });

  copyButton?.addEventListener('click', async () => {
    if (!referralInput?.value) return;
    try {
      await navigator.clipboard.writeText(referralInput.value);
      setShareStatus('Referral link copied.');
    } catch (error) {
      referralInput.focus();
      referralInput.select();
      if (!document.execCommand('copy')) {
        setShareStatus('Could not copy the link. Select and copy it manually.');
        return;
      }
      setShareStatus('Referral link copied.');
    }
  });

  async function loadReferralLink() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    if (!token) {
      setShareStatus('Sign in to share your personal referral link.');
      disableShareLinks();
      return;
    }

    try {
      const response = await fetch('/api/referrals/me', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.code) {
        throw new Error(result.message || `Could not load referral link (${response.status}).`);
      }

      const referralUrl = new URL('/auth.html', window.location.origin);
      referralUrl.searchParams.set('ref', result.code);
      const link = referralUrl.toString();
      const shareText = `Join me on Gobez Games: ${link}`;
      if (referralInput) referralInput.value = link;
      if (copyButton) copyButton.disabled = false;
      if (whatsappLink) {
        whatsappLink.href = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
        whatsappLink.setAttribute('aria-disabled', 'false');
      }
      if (telegramLink) {
        telegramLink.href = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('Join me on Gobez Games')}`;
        telegramLink.setAttribute('aria-disabled', 'false');
      }
      setShareStatus('Your referral link is ready to share.');
    } catch (error) {
      console.error('Could not load referral link for sharing:', error);
      disableShareLinks();
      setShareStatus(error.message || 'Could not load your referral link. Please try again.');
    }
  }

  loadReferralLink();
})();
