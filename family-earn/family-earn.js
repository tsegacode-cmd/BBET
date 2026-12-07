(function () {
  const token = () => sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
  let state = null;
  let historyPage = 1;

  const money = value => `${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} ETB`;
  const isAmharic = () =>
    (localStorage.getItem('selectedLanguage') || localStorage.getItem('siteLanguage')) === 'am';
  const text = (english, amharic) => isAmharic() ? amharic : english;

  async function request(path, options = {}) {
    const response = await fetch(`/api/family-earn${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    const contentType = response.headers.get('content-type') || '';
    const body = await response.text();
    if (!contentType.toLowerCase().includes('application/json')) {
      throw new Error(`Family Earn API returned a non-JSON response (HTTP ${response.status}).`);
    }
    let data;
    try {
      data = JSON.parse(body);
    } catch (error) {
      throw new Error('Family Earn API returned invalid JSON.');
    }
    if (!response.ok || data.success === false) throw new Error(data.message || 'Family Earn request failed');
    return data;
  }

  function renderChildren(data) {
    const host = document.getElementById('familyChildrenList');
    if (!data.children.length) {
      host.innerHTML = `<div class="family-child"><div><strong>${text('No child account yet', 'እስካሁን የልጅ መለያ የለም')}</strong><br>
        <span>${text('Create or invite your first child account.', 'የመጀመሪያውን የልጅ መለያ ይፍጠሩ ወይም ይጋብዙ።')}</span></div></div>`;
      return;
    }
    host.innerHTML = data.children.map(child => `
      <div class="family-child">
        <div><strong>${escapeHtml(child.fullname || child.username)}</strong><br>
          <span>@${escapeHtml(child.username)} · ${escapeHtml(child.current_game || text('Not playing', 'አሁን አይጫወትም'))}</span></div>
        <div><strong>${money(child.family_earned)}</strong><br><span>${text('Earned', 'የተገኘ')}</span></div>
      </div>
    `).join('');
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  }

  function renderCards(data) {
    const host = document.getElementById('familyGameCards');
    const playRequirements = String(data.settings.unlock_play_requirements || '5,10,15,20')
      .split(',')
      .map(value => Number(value.trim()))
      .filter(value => Number.isInteger(value) && value > 0);
    host.innerHTML = data.cards.map(card => {
      let status = '';
      let className = 'family-game-card locked';
      let label = text('LOCKED', 'ተቆልፏል');
      if (card.open) {
        const date = new Date(`${String(card.expiresAt).replace(' ', 'T')}Z`)
          .toLocaleString(isAmharic() ? 'am-ET' : 'en');
        status = text(`Earning open until ${date}`, `ገቢው እስከ ${date} ክፍት ነው`);
        className = 'family-game-card';
        label = text('UNLOCKED & ACTIVE', 'ተከፍቷል እና ንቁ ነው');
      } else if (card.unlocked) {
        status = text(
          `Earning paused · complete ${card.requiredPlaysToRenew} plays of this game to reopen`,
          `ገቢው ቆሟል · እንደገና ለመክፈት ይህን ጨዋታ ${card.requiredPlaysToRenew} ጊዜ ያጠናቅቁ`
        );
        className = 'family-game-card earning-paused';
        label = text('UNLOCKED · EARNING PAUSED', 'ተከፍቷል · ገቢው ቆሟል');
      } else {
        status = text(
          `Unlock after ${card.requiredGames} qualifying plays`,
          `ከ${card.requiredGames} ብቁ ጨዋታዎች በኋላ ይከፈታል`
        );
      }
      return `<button type="button" class="${className}" ${card.unlocked ? `onclick="location.hash='#${card.route}'"` : ''}>
        <span>${card.position}. ${card.icon}</span>
        <strong>${escapeHtml(card.name)}</strong>
        <b>${label}</b>
        <span>${escapeHtml(status)}</span>
      </button>`;
    }).join('');

    const durationHost = document.getElementById('familyDurationCards');
    const durations = String(data.settings.unlock_hours || '4,8,16,24')
      .split(',')
      .map(value => Number(value.trim()))
      .filter(value => Number.isFinite(value) && value > 0);
    const unlockedCount = Number(data.unlockedCount) || 0;
    durationHost.innerHTML = durations.map((hours, index) => {
      const available = index === 0 || unlockedCount >= index;
      const label = index === 0
        ? text('DEFAULT', 'ነባሪ')
        : available ? text('UNLOCKED', 'ተከፍቷል') : text('LOCKED', 'ተቆልፏል');
      const requiredPlays = playRequirements[index] || playRequirements[playRequirements.length - 1] || 5;
      const renewal = text(
        `${requiredPlays} completed plays to renew after expiry`,
        `ጊዜው ካበቃ በኋላ ለማደስ ${requiredPlays} ጨዋታዎችን ያጠናቅቁ`
      );
      const detail = index === 0 || available
        ? renewal
        : text(
          `Unlock ${index} game card${index === 1 ? '' : 's'} first · ${renewal}`,
          `መጀመሪያ ${index} የጨዋታ ካርድ ይክፈቱ · ${renewal}`
        );
      return `<div class="family-duration-card${available ? ' available' : ' locked'}">
        <strong>${escapeHtml(String(hours))} ${text('hours', 'ሰዓት')}</strong>
        <b>${label}</b>
        <span>${escapeHtml(detail)}</span>
      </div>`;
    }).join('');
  }

  async function loadHistory(page = 1) {
    historyPage = page;
    const data = await request(`/history?page=${page}`);
    const host = document.getElementById('familyHistoryList');
    host.innerHTML = data.history.length ? data.history.map(row => `
      <div class="family-history-item">
      <div><strong>${escapeHtml(row.username)}</strong><br><span>${escapeHtml(row.game_type || text('Game', 'ጨዋታ'))} · ${escapeHtml(row.created_at)}</span></div>
      <div><strong>${money(row.earn_amount)}</strong><br><span>${text('Family reward', 'የቤተሰብ ሽልማት')}</span></div>
      </div>
    `).join('') : `<div class="family-history-item"><div><strong>${text('No earnings yet', 'እስካሁን ገቢ የለም')}</strong></div></div>`;
    const pagination = document.getElementById('familyHistoryPagination');
    pagination.innerHTML = '';
    for (let number = 1; number <= data.pages; number += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = String(number);
      button.className = number === data.page ? 'active' : '';
      button.onclick = () => loadHistory(number);
      pagination.appendChild(button);
    }
  }

  async function load() {
    try {
      state = await request('/me');
      renderFamilyName();
      document.getElementById('familyChildCount').textContent = state.children.length;
      document.getElementById('familyDailyPlays').textContent = state.summary.qualifyingToday;
      document.getElementById('familyEarned').textContent = money(state.summary.familyEarned);
      updateUnlockInstruction();
      renderChildren(state);
      renderCards(state);
      await loadHistory(historyPage);
      return true;
    } catch (error) {
      document.getElementById('familyParentName').textContent = error.message;
      return false;
    }
  }

  function renderFamilyName() {
    if (!state) return;
    const name = state.parent.fullname || state.parent.username || 'User';
    document.getElementById('familyParentName').textContent = text(
      `Family of ${name}`,
      `የ${name} ቤተሰብ`
    );
  }

  function updateUnlockInstruction() {
    if (!state) return;
    const nextCard = state.cards.find(card => !card.unlocked);
    if (!nextCard) {
      document.getElementById('familyUnlockRule').textContent = text(
        'All game cards are unlocked. Eligible plays still require the minimum stake shown in settings.',
        'ሁሉም የጨዋታ ካርዶች ተከፍተዋል። ብቁ ጨዋታዎች አሁንም በቅንብሩ የተገለጸውን ዝቅተኛ ውርርድ ማሟላት አለባቸው።'
      );
      return;
    }
    const plays = Number(nextCard.requiredGames);
    const minimumStake = money(state.settings.minimum_stake);
    document.getElementById('familyUnlockRule').textContent = text(
      `Complete ${plays} eligible plays today across any game to unlock ${nextCard.name}. Each play must have a stake of at least ${minimumStake}. Open or pending plays do not count.`,
      `${nextCard.name} ካርድን ለመክፈት ዛሬ በማንኛውም ጨዋታ ${plays} ብቁ ጨዋታዎችን ያጠናቅቁ። እያንዳንዱ ጨዋታ ቢያንስ ${minimumStake} ውርርድ ሊኖረው ይገባል። ክፍት ወይም በመጠባበቅ ላይ ያሉ ጨዋታዎች አይቆጠሩም።`
    );
  }

  const shareDialog = document.getElementById('familyShareDialog');
  const noticeDialog = document.getElementById('familyNoticeDialog');
  const shareLink = document.getElementById('familyShareLink');
  const shareStatus = document.getElementById('familyShareStatus');

  function showFamilyNotice(title, message) {
    document.getElementById('familyNoticeTitle').textContent = title;
    document.getElementById('familyNoticeMessage').textContent = message;
    noticeDialog.hidden = false;
    noticeDialog.querySelector('.family-share-modal').focus();
  }

  document.getElementById('familyShareBtn').addEventListener('click', () => {
    if (!state) return;
    const url = new URL(state.shareUrl, window.location.origin).toString();
    shareLink.value = url;
    shareStatus.textContent = '';
    shareDialog.hidden = false;
    shareDialog.querySelector('.family-share-modal').focus();
  });
  shareDialog.addEventListener('click', event => {
    if (event.target === shareDialog || event.target.closest('[data-family-share-close]')) {
      shareDialog.hidden = true;
      document.getElementById('familyShareBtn').focus();
    }
  });
  noticeDialog.addEventListener('click', event => {
    if (event.target === noticeDialog || event.target.closest('[data-family-notice-close]')) {
      noticeDialog.hidden = true;
      document.getElementById('familyCreateBtn').focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !shareDialog.hidden) {
      shareDialog.hidden = true;
      document.getElementById('familyShareBtn').focus();
    }
    if (event.key === 'Escape' && !noticeDialog.hidden) {
      noticeDialog.hidden = true;
      document.getElementById('familyCreateBtn').focus();
    }
  });
  document.getElementById('familyCopyInviteBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shareLink.value);
      shareStatus.textContent = text('Invitation link copied.', 'የግብዣ አገናኙ ተቀድቷል።');
    } catch (error) {
      shareLink.focus();
      shareLink.select();
      try {
        if (document.execCommand('copy')) {
          shareStatus.textContent = text('Invitation link copied.', 'የግብዣ አገናኙ ተቀድቷል።');
          return;
        }
      } catch (copyError) {
        console.error('Could not copy Family Earn invitation:', copyError);
      }
      shareStatus.textContent = text(
        'Copy is unavailable. The link is selected; copy it manually.',
        'መቅዳት አልተቻለም። አገናኙ ተመርጧል፤ እባክዎ በእጅ ይቅዱት።'
      );
    }
  });
  document.getElementById('familyCreateBtn').addEventListener('click', () => {
    if (!state) return;
    const invitation = document.createElement('a');
    invitation.href = state.shareUrl;
    invitation.target = '_blank';
    invitation.rel = 'noopener noreferrer';
    invitation.click();
  });

  window.addEventListener('storage', event => {
    if (event.key !== 'familyEarnChildCreatedAt') return;
    load().then(loaded => {
      if (loaded) {
        showFamilyNotice(
          text('Child account created', 'የልጅ መለያ ተፈጥሯል'),
          text(
            'The new child account is now on your Family Players list.',
            'አዲሱ የልጅ መለያ አሁን በቤተሰብ ተጫዋቾች ዝርዝርዎ ውስጥ ተጨምሯል።'
          )
        );
      }
    });
  });

  window.addEventListener('languageChanged', () => {
    if (!state) return;
    renderFamilyName();
    updateUnlockInstruction();
    renderChildren(state);
    renderCards(state);
    loadHistory(historyPage).catch(error => {
      document.getElementById('familyHistoryStatus').textContent = error.message;
    });
  });

  load().then(loaded => {
    if (!loaded || sessionStorage.getItem('familyEarnSignupCompleted') !== 'true') return;
    sessionStorage.removeItem('familyEarnSignupCompleted');
    showFamilyNotice(
      text('Account created successfully', 'መለያው በተሳካ ሁኔታ ተፈጥሯል'),
      text(
        'You are signed in. Your parent can now see your account in Family Earn.',
        'ገብተዋል። ወላጅዎ አሁን በቤተሰብ ገቢ ውስጥ መለያዎን ማየት ይችላል።'
      )
    );
  });
  window.setInterval(() => {
    if (window.location.hash === '#/family-earn') load();
  }, 30000);
})();
