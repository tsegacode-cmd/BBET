(() => {
  'use strict';
  const STORAGE_KEY = 'selam-bingo-card-marker-v1';
  const LETTERS = ['B', 'I', 'N', 'G', 'O'];
  const RANGES = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75]];
  const MAX_SELECTED = 4;
  const state = { cards: [], selectedIds: [], marks: {}, installPrompt: null };
  const $ = id => document.getElementById(id);

  function seededRandom(seed) {
    let value = seed >>> 0;
    return () => {
      value = (value * 1664525 + 1013904223) >>> 0;
      return value / 0x100000000;
    };
  }

  function shuffled(values, random) {
    const result = values.slice();
    for (let index = result.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [result[index], result[swap]] = [result[swap], result[index]];
    }
    return result;
  }

  function makeCard(cardId) {
    const random = seededRandom(cardId * 7919 + 104729);
    const columns = RANGES.map(([first, last]) =>
      shuffled(Array.from({ length: last - first + 1 }, (_, index) => first + index), random).slice(0, 5));
    const card = Array.from({ length: 5 }, (_, row) =>
      Array.from({ length: 5 }, (_, column) => columns[column][row]));
    card[2][2] = null;
    return { cardId, numbers: card };
  }

  function setStatus(message, error = false) {
    const status = $('app-status');
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        selectedIds: state.selectedIds,
        marks: state.marks
      }));
      setStatus('Your selected cards and marks are saved on this device.');
    } catch (error) {
      setStatus(`Could not save your cards on this device: ${error.message}`, true);
    }
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') throw new Error('Saved card data is invalid.');
      const knownIds = new Set(state.cards.map(card => card.cardId));
      state.selectedIds = Array.isArray(saved.selectedIds)
        ? [...new Set(saved.selectedIds.map(Number).filter(id => knownIds.has(id)))].slice(0, MAX_SELECTED)
        : [];
      state.marks = {};
      if (saved.marks && typeof saved.marks === 'object' && !Array.isArray(saved.marks)) {
        state.selectedIds.forEach(cardId => {
          const validNumbers = new Set(state.cards[cardId - 1].numbers.flat().filter(Number.isInteger));
          state.marks[cardId] = Array.isArray(saved.marks[cardId])
            ? [...new Set(saved.marks[cardId].map(Number).filter(number => validNumbers.has(number)))]
            : [];
        });
      }
    } catch (error) {
      setStatus(`Could not restore saved cards: ${error.message}`, true);
    }
  }

  function cellButton(cardId, number) {
    const cell = document.createElement(number == null ? 'span' : 'button');
    cell.className = `bingo-cell${number == null ? ' free' : ''}`;
    if (number == null) {
      cell.textContent = 'FREE';
      cell.setAttribute('aria-label', 'Free space');
      return cell;
    }
    cell.type = 'button';
    cell.dataset.cardId = String(cardId);
    cell.dataset.number = String(number);
    cell.textContent = String(number);
    const marked = (state.marks[cardId] || []).includes(number);
    cell.classList.toggle('marked', marked);
    cell.setAttribute('aria-pressed', String(marked));
    cell.setAttribute('aria-label', `${number}${marked ? ', marked' : ', not marked'}`);
    return cell;
  }

  function renderSelected() {
    $('selected-count').textContent = `${state.selectedIds.length} / ${MAX_SELECTED}`;
    $('clear-marks').disabled = state.selectedIds.length === 0;
    const container = $('selected-cards');
    if (!state.selectedIds.length) {
      container.innerHTML = '<p class="empty-state">Choose a card below to get started.</p>';
      return;
    }
    const fragment = document.createDocumentFragment();
    state.selectedIds.forEach(cardId => {
      const card = state.cards[cardId - 1];
      const panel = document.createElement('article');
      panel.className = 'bingo-card-panel';
      const header = document.createElement('header');
      header.className = 'bingo-card-head';
      const title = document.createElement('strong');
      title.textContent = `CARD ${cardId}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove-card';
      remove.dataset.removeCard = String(cardId);
      remove.textContent = 'REMOVE';
      remove.setAttribute('aria-label', `Remove card ${cardId}`);
      header.append(title, remove);
      const grid = document.createElement('div');
      grid.className = 'bingo-card-grid';
      LETTERS.forEach(letter => {
        const heading = document.createElement('span');
        heading.className = 'bingo-cell header';
        heading.textContent = letter;
        grid.appendChild(heading);
      });
      card.numbers.flat().forEach(number => grid.appendChild(cellButton(cardId, number)));
      panel.append(header, grid);
      fragment.appendChild(panel);
    });
    container.replaceChildren(fragment);
  }

  function renderCatalog(filter = '') {
    const query = filter.trim();
    const selected = new Set(state.selectedIds);
    const fragment = document.createDocumentFragment();
    state.cards.forEach(card => {
      if (query && !String(card.cardId).includes(query)) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `catalog-card${selected.has(card.cardId) ? ' selected' : ''}`;
      button.dataset.selectCard = String(card.cardId);
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(selected.has(card.cardId)));
      button.disabled = !selected.has(card.cardId) && state.selectedIds.length >= MAX_SELECTED;
      button.textContent = String(card.cardId);
      fragment.appendChild(button);
    });
    const catalog = $('card-catalog');
    if (!fragment.childNodes.length) {
      catalog.innerHTML = '<p class="empty-state">No card number matches your search.</p>';
    } else {
      catalog.replaceChildren(fragment);
    }
    $('catalog-hint').textContent = state.selectedIds.length >= MAX_SELECTED
      ? 'You have selected the maximum of 4 cards. Remove one to choose a different card.'
      : 'Tap a card number to add it. Maximum 4 cards.';
  }

  function render() {
    renderSelected();
    renderCatalog($('card-search').value);
  }

  function toggleCard(cardId) {
    const index = state.selectedIds.indexOf(cardId);
    if (index >= 0) {
      state.selectedIds.splice(index, 1);
      delete state.marks[cardId];
    } else if (state.selectedIds.length < MAX_SELECTED) {
      state.selectedIds.push(cardId);
      state.marks[cardId] = [];
    } else {
      setStatus('You can select up to 4 cards. Remove one card before adding another.', true);
      return;
    }
    render();
    save();
  }

  $('card-catalog').addEventListener('click', event => {
    const button = event.target.closest('[data-select-card]');
    if (button) toggleCard(Number(button.dataset.selectCard));
  });
  $('card-search').addEventListener('input', event => renderCatalog(event.target.value));
  $('selected-cards').addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-card]');
    if (remove) {
      toggleCard(Number(remove.dataset.removeCard));
      return;
    }
    const cell = event.target.closest('[data-card-id][data-number]');
    if (!cell) return;
    const cardId = Number(cell.dataset.cardId);
    const number = Number(cell.dataset.number);
    const marks = new Set(state.marks[cardId] || []);
    if (marks.has(number)) marks.delete(number);
    else marks.add(number);
    state.marks[cardId] = [...marks].sort((a, b) => a - b);
    cell.classList.toggle('marked', marks.has(number));
    cell.setAttribute('aria-pressed', String(marks.has(number)));
    cell.setAttribute('aria-label', `${number}${marks.has(number) ? ', marked' : ', not marked'}`);
    save();
  });
  $('clear-marks').addEventListener('click', () => {
    state.selectedIds.forEach(cardId => { state.marks[cardId] = []; });
    renderSelected();
    save();
    setStatus('Marks cleared from all selected cards.');
  });

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    state.installPrompt = event;
    $('install-app').hidden = false;
  });
  $('install-app').addEventListener('click', async () => {
    if (!state.installPrompt) {
      setStatus('To add this app, open your browser menu and choose Install app or Add to Home Screen.');
      return;
    }
    state.installPrompt.prompt();
    const choice = await state.installPrompt.userChoice;
    setStatus(choice.outcome === 'accepted' ? 'App installed.' : 'Installation was not completed.');
    state.installPrompt = null;
    $('install-app').hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    $('install-app').hidden = true;
    setStatus('Selam Bingo Cards has been installed.');
  });

  state.cards = Array.from({ length: 400 }, (_, index) => makeCard(index + 1));
  loadSaved();
  render();
  const nativeApp = new URLSearchParams(window.location.search).has('native');
  if (!nativeApp && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/bingo-cards-app/sw.js')
      .catch(error => setStatus(`Offline app setup failed: ${error.message}`, true));
  }
})();
