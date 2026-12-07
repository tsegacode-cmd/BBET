(() => {
  'use strict';

  const suffix = 'ETHWOLDBMWSTKH';

  const formatRoundId = value => {
    const text = value == null ? '' : String(value).trim();
    if (!text || text === '—') return '—';

    const labeledRound = text.match(/^([a-z]{3})(\d+)(ethwoldbmwstkh)?$/i);
    if (labeledRound) {
      return `${labeledRound[1].toUpperCase()}${labeledRound[2]}${suffix}`;
    }

    const digits = text.replace(/^#/, '').replace(/,/g, '');
    if (!/^\d+$/.test(digits)) return text;
    const roundNumber = digits.replace(/^0+(?=\d)/, '');
    if (roundNumber === '0') return '—';
    return `AAA${roundNumber}${suffix}`;
  };
  window.formatRoundId = formatRoundId;
  window.formatCashierRoundId = formatRoundId;
})();
