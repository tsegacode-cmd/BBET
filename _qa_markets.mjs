export default async function run(page) {
  return await page.evaluate(async () => {
    const result = {};
    result.fnLoaded = typeof window.initSportOwnMatch === 'function';

    try { initSportOwnMatch(); } catch (e) { result.initErr = String(e && e.message || e); }

    const match = {
      id: 'm1', status: 'scheduled', is_published: 0, post_id: null, sport: 'football',
      league_code: 'EPL', league_name: 'Premier League',
      home_team_name: 'Arsenal', away_team_name: 'Chelsea',
      home_team_code: 'ARS', away_team_code: 'CHE',
      kickoff: '2026-10-20T14:30:00.000Z'
    };
    try { somState.matches = [match]; somState.odds = []; } catch (e) { result.stateErr = String(e.message); }
    window.somApiGet = async () => ({ success: true, data: [] });

    try { await somOpenMatchOddsModal('m1'); } catch (e) { result.openErr = String(e && e.message || e); }

    result.tabs = Array.from(document.querySelectorAll('#somMatchModalBody .som-market-tab')).map(t => t.textContent);

    const counts = {};
    document.querySelectorAll('#somMatchModalBody .som-market-panel').forEach(p => {
      counts[p.dataset.marketPanel] = p.querySelectorAll('.som-market-editor-row').length;
    });
    result.pickCounts = counts;

    const labelsOf = key => {
      const panel = document.querySelector('[data-market-panel="' + key + '"]');
      return panel ? Array.from(panel.querySelectorAll('.som-market-odd-label-input')).map(i => i.value) : [];
    };
    const scoreLabels = labelsOf('score');
    result.scoreHas0to7 = scoreLabels.includes('0 - 7');
    result.scoreHas7to0 = scoreLabels.includes('7 - 0');
    result.scoreTotal = scoreLabels.length;

    const goalsLabels = labelsOf('goals');
    result.goalsHasOver7_5 = goalsLabels.includes('OVER 7.5');
    result.goalsHasExact7 = goalsLabels.includes('EXACTLY 7 GOALS');
    result.goalsTotal = goalsLabels.length;

    const comboLabels = labelsOf('combo');
    result.comboHasDCx35 = comboLabels.includes('X2 + OVER 3.5');
    result.comboTotal = comboLabels.length;

    const scorePanel = document.querySelector('[data-market-panel="score"]');
    const filter = scorePanel ? scorePanel.querySelector('.som-market-filter') : null;
    result.hasFilter = !!filter;
    if (filter) {
      filter.value = '7 - ';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      result.visibleAfterFilter = Array.from(scorePanel.querySelectorAll('.som-market-editor-row')).filter(r => !r.hidden).length;
      filter.value = '';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      result.visibleAfterClear = Array.from(scorePanel.querySelectorAll('.som-market-editor-row')).filter(r => !r.hidden).length;
    }

    const moreLabels = labelsOf('more');
    result.moreHasHandicap = moreLabels.some(l => /HOME -1.5/.test(l));
    result.moreHasHalfTime = moreLabels.some(l => /HALF TIME - Draw/.test(l));
    result.moreHasHTFT = moreLabels.some(l => /HT\/FT/.test(l));
    result.moreHasHTGoals = moreLabels.some(l => /HT OVER 1.5/.test(l));
    result.moreHasDNB = moreLabels.some(l => /DRAW NO BET/.test(l));
    result.moreTotal = moreLabels.length;

    const moreTab = Array.from(document.querySelectorAll('.som-market-tab')).find(t => t.textContent === 'More');
    const morePanel = document.querySelector('[data-market-panel="more"]');
    if (moreTab && morePanel) {
      moreTab.click();
      result.moreTabActive = moreTab.classList.contains('is-active');
      result.morePanelVisible = !morePanel.hidden;
      result.scorePanelHiddenAfter = document.querySelector('[data-market-panel="score"]').hidden;
    }

    return result;
  });
}
