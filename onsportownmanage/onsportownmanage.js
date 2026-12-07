(function () {
    'use strict';

    // ==================== DOM HELPERS ====================
    function $(id) { return document.getElementById(id); }
    function $$(sel) { return document.querySelectorAll(sel); }

    // ==================== PERSISTENCE ====================
    const STORAGE_KEY = 'som_state_v1';

    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) return JSON.parse(raw);
        } catch (e) {
            console.warn('Failed to load state', e);
        }
        return getDefaultState();
    }

    function saveState(state) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (e) {
            console.warn('Failed to save state', e);
        }
    }

    function getDefaultState() {
        return {
            leagues: [],
            tournaments: [],
            matches: [],
            odds: [],
            activities: [],
            settings: {
                currentMonth: new Date().getMonth(),
                currentYear: new Date().getFullYear(),
                selectedDate: null,
                dateFilter: 'all'
            }
        };
    }

    let state = loadState();

    // ==================== TOAST ====================
    function showToast(message, type = 'info') {
        const container = $('somToastContainer');
        if (!container) return;
        const toast = document.createElement('div');
        toast.className = `som-toast som-toast-${type}`;
        toast.innerHTML = `
            <span>${message}</span>
            <button class="som-toast-close" type="button" aria-label="Close">&times;</button>
        `;
        container.appendChild(toast);
        toast.querySelector('.som-toast-close').addEventListener('click', () => {
            toast.remove();
        });
        setTimeout(() => {
            if (toast.parentNode) toast.remove();
        }, 4000);
    }

    // ==================== ACTIVITY LOG ====================
    function logActivity(text) {
        state.activities = state.activities || [];
        state.activities.unshift({
            text,
            time: new Date().toISOString()
        });
        if (state.activities.length > 50) state.activities = state.activities.slice(0, 50);
        saveState(state);
        renderActivity();
    }

    // ==================== STATS ====================
    function updateStats() {
        const leagues = state.leagues || [];
        const tournaments = state.tournaments || [];
        const matches = state.matches || [];
        const published = matches.filter(m => m.is_published === 1 || m.status === 'published').length;
        const draft = matches.length - published;

        const elLeagues = $('somStatLeagues');
        const elTournaments = $('somStatTournaments');
        const elDraft = $('somStatDraft');
        const elPublished = $('somStatPublished');

        if (elLeagues) elLeagues.textContent = String(leagues.length);
        if (elTournaments) elTournaments.textContent = String(tournaments.length);
        if (elDraft) elDraft.textContent = String(draft);
        if (elPublished) elPublished.textContent = String(published);
    }

    function renderActivity() {
        const container = $('somActivityList');
        if (!container) return;
        const items = state.activities || [];
        if (items.length === 0) {
            container.innerHTML = '<div class="som-empty">No activity yet</div>';
            return;
        }
        container.innerHTML = items.slice(0, 20).map(item => {
            const date = new Date(item.time);
            const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            return `<div class="som-activity-item"><span><strong>${escapeHtml(item.text)}</strong></span><span>${timeStr}</span></div>`;
        }).join('');
    }

    // ==================== UTILS ====================
    function escapeHtml(text) {
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function generateId() {
        return 'id_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now();
    }

    function formatDate(dateStr) {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric'
        });
    }

    function formatTime(dateStr) {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    // ==================== API INTEGRATION (mock + future real API) ====================
    async function apiGet(path) {
        try {
            const res = await fetch(`/api${path}`);
            if (!res.ok) throw new Error('API error');
            return await res.json();
        } catch (e) {
            console.warn('API GET fallback:', path, e);
            return { success: false, error: e.message };
        }
    }

    async function apiPost(path, body) {
        try {
            const res = await fetch(`/api${path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            if (!res.ok) throw new Error('API error');
            return await res.json();
        } catch (e) {
            console.warn('API POST fallback:', path, e);
            return { success: false, error: e.message };
        }
    }

    // Use mock API by default until backend routes exist
    async function publishToMain(matchIds, options = {}) {
        const payload = {
            match_ids: matchIds,
            include_odds: options.includeOdds !== false,
            notify: options.notify || false,
            published_at: new Date().toISOString()
        };

        const result = await apiPost('/sport-own-manage/publish', payload);
        if (result && result.success) {
            return result;
        }

        // Fallback local publish
        (state.matches || []).forEach(match => {
            if (matchIds.includes(match.id)) {
                match.is_published = 1;
                match.published_at = new Date().toISOString();
                match.status = match.status || 'published';
            }
        });
        saveState(state);
        return { success: true, published: matchIds.length };
    }

    // ==================== LEAGUE API ====================
    const SPORT_PREDICTION_API = '/api/sport-prediction';

    async function fetchLeaguesFromAPI(sport = '') {
        try {
            const params = new URLSearchParams();
            if (sport) params.append('sport', sport);
            const url = `${SPORT_PREDICTION_API}/leagues?${params.toString()}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error('Failed to fetch leagues');
            const data = await res.json();
            if (data.success && Array.isArray(data.data) && data.data.length) {
                return data.data;
            }
            return [];
        } catch (e) {
            console.warn('Fetch leagues fallback:', e);
            return [];
        }
    }

    function getLocalLeagues(sport) {
        const leagues = (state.leagues || []).filter(l => !sport || l.sport === sport);
        if (leagues.length) return leagues;
        const tournaments = (state.tournaments || []).filter(t => !sport || t.sport === sport);
        return tournaments.map(t => ({ code: t.code, name: t.name, sport: t.sport }));
    }

    function getLocalClubs(sport, leagueCode) {
        const matches = (state.matches || []);
        const clubSet = new Map();
        matches.forEach(m => {
            if (sport && m.sport !== sport) return;
            if (leagueCode && m.league_code !== leagueCode) return;
            [
                { code: m.home_team_code, name: m.home_team_name },
                { code: m.away_team_code, name: m.away_team_name }
            ].forEach(c => {
                if (!clubSet.has(c.code)) clubSet.set(c.code, c);
            });
        });
        return Array.from(clubSet.values()).map(c => ({
            club_code: c.code,
            club_name: c.name,
            sport: sport || 'football',
            league_code: leagueCode || ''
        }));
    }

    function populateLeagueDropdown(leagues) {
        const select = $('somAddMatchLeagueCode');
        const searchInput = $('somAddMatchLeagueSearch');
        if (!select) return;

        const currentValue = select.value;
        select.innerHTML = '<option value="">Select League</option>';

        const items = Array.isArray(leagues) ? leagues : [];
        items.forEach(league => {
            const code = league.league_code || league.code || '';
            const name = league.league_name || league.name || '';
            if (!code) return;
            const option = document.createElement('option');
            option.value = code;
            option.textContent = `${name} (${code})`;
            option.dataset.leagueName = name;
            option.dataset.leagueCode = code;
            select.appendChild(option);
        });

        // Add "Add New League" option
        const newOption = document.createElement('option');
        newOption.value = '__new__';
        newOption.textContent = '+ Add New League...';
        newOption.style.fontWeight = 'bold';
        newOption.style.color = '#10b981';
        select.appendChild(newOption);

        if (currentValue && currentValue !== '__new__') {
            select.value = currentValue;
            updateLeagueNameDisplay(currentValue);
        }

        if (searchInput) {
            searchInput.value = '';
            searchInput.addEventListener('input', () => {
                const term = searchInput.value.toLowerCase();
                Array.from(select.options).forEach(opt => {
                    if (opt.value === '' || opt.value === '__new__') return;
                    const text = opt.textContent.toLowerCase();
                    opt.style.display = text.includes(term) ? '' : 'none';
                });
            });
        }
    }

    function updateLeagueNameDisplay(leagueCode) {
        const select = $('somAddMatchLeagueCode');
        const nameInput = $('somAddMatchLeagueName');
        if (!select || !nameInput) return;

        const option = select.querySelector(`option[value="${leagueCode}"]`);
        if (option) {
            nameInput.value = option.dataset.leagueName || '';
        } else {
            nameInput.value = '';
        }
    }

    // ==================== CLUB/TEAM API ====================
    let clubsCache = [];

    async function fetchClubsFromAPI(sport = '', leagueCode = '', search = '') {
        try {
            const params = new URLSearchParams();
            if (sport) params.append('sport', sport);
            if (leagueCode) params.append('league_code', leagueCode);
            if (search) params.append('search', search);
            params.append('limit', '200');

            const url = `/api/sport-own-manage/clubs?${params.toString()}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error('Failed to fetch clubs');
            const data = await res.json();
            if (data.success && data.data) {
                return data.data;
            }
            return [];
        } catch (e) {
            console.warn('Fetch clubs fallback:', e);
            return [];
        }
    }

    async function createClubAPI(clubData) {
        try {
            const res = await fetch('/api/sport-own-manage/clubs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(clubData)
            });
            const data = await res.json();
            return data;
        } catch (e) {
            console.warn('Create club API error:', e);
            return { success: false, message: e.message };
        }
    }

    function readClubLogoFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Could not read the club logo.'));
            reader.readAsDataURL(file);
        });
    }

    function populateClubDropdown(selectId, searchInputId, clubs, selectedClub = null) {
        const select = $(selectId);
        const searchInput = $(searchInputId);
        if (!select) return;

        const currentValue = select.value;
        select.innerHTML = '<option value="">Select Club</option>';

        clubs.forEach(club => {
            const option = document.createElement('option');
            option.value = club.club_name;
            option.textContent = `${club.club_name} (${club.club_code})`;
            option.dataset.clubCode = club.club_code;
            option.dataset.clubName = club.club_name;
            option.dataset.clubLeague = club.league_code || '';
            option.dataset.clubCountry = club.country || '';
            select.appendChild(option);
        });

        // Add "Add New Club" option at the end
        const newOption = document.createElement('option');
        newOption.value = '__new__';
        newOption.textContent = '+ Add New Club...';
        newOption.style.fontWeight = 'bold';
        newOption.style.color = '#10b981';
        select.appendChild(newOption);

        if (currentValue && currentValue !== '__new__') {
            select.value = currentValue;
        } else if (selectedClub) {
            select.value = selectedClub.club_name;
            updateClubCodeDisplay(selectId, selectedClub.club_code);
        }

        // Setup search filter
        if (searchInput) {
            searchInput.addEventListener('input', () => {
                const term = searchInput.value.toLowerCase();
                Array.from(select.options).forEach(opt => {
                    if (opt.value === '' || opt.value === '__new__') return;
                    const text = opt.textContent.toLowerCase();
                    opt.style.display = text.includes(term) ? '' : 'none';
                });
            });
        }
    }

    function updateClubCodeDisplay(selectId, clubCode) {
        const select = $(selectId);
        const codeInput = selectId === 'somAddMatchHomeClub' ? $('somAddMatchHomeCode') : $('somAddMatchAwayCode');
        if (!select || !codeInput) return;

        const option = select.querySelector(`option[value="${select.value}"]`);
        if (option && option.dataset.clubCode) {
            codeInput.value = option.dataset.clubCode;
        } else if (clubCode) {
            codeInput.value = clubCode;
        }
    }

    function handleClubSelectChange(selectId) {
        const select = $(selectId);
        const codeInput = selectId === 'somAddMatchHomeClub' ? $('somAddMatchHomeCode') : $('somAddMatchAwayCode');
        if (!select || !codeInput) return;

        if (select.value === '__new__') {
            // Show new club form
            showNewClubForm(selectId);
            select.value = ''; // Reset selection
        } else {
            hideNewClubForm();
            updateClubCodeDisplay(selectId);
        }
    }

    function showNewClubForm(triggerSelectId) {
        const newClubRow = $('somAddMatchNewClubRow');
        const newClubLeagueSelect = $('somAddMatchNewClubLeague');
        if (!newClubRow || !newClubLeagueSelect) return;

        // Populate league dropdown for new club
        newClubLeagueSelect.innerHTML = '<option value="">Select League for Club</option>';
        leaguesCache.forEach(league => {
            const option = document.createElement('option');
            option.value = league.league_code;
            option.textContent = `${league.league_name} (${league.league_code})`;
            newClubLeagueSelect.appendChild(option);
        });

        // Pre-select the league from the match form if available
        const matchLeagueCode = $('somAddMatchLeagueCode')?.value;
        if (matchLeagueCode) {
            newClubLeagueSelect.value = matchLeagueCode;
        }

        newClubRow.hidden = false;
        // Store which select triggered the new club form
        newClubRow.dataset.triggerSelect = triggerSelectId;
    }

    function hideNewClubForm() {
        const newClubRow = $('somAddMatchNewClubRow');
        if (newClubRow) {
            newClubRow.hidden = true;
            // Reset form
            $('somAddMatchNewClubName').value = '';
            $('somAddMatchNewClubCode').value = '';
            $('somAddMatchNewClubLeague').value = '';
            $('somAddMatchNewClubCountry').value = '';
            if ($('somAddMatchNewClubLogo')) $('somAddMatchNewClubLogo').value = '';
            const logoPreview = $('somAddMatchNewClubLogoPreview');
            if (logoPreview) {
                logoPreview.hidden = true;
                logoPreview.removeAttribute('src');
            }
            $('somAddMatchNewClubPrimaryColor').value = '#334155';
            $('somAddMatchNewClubSecondaryColor').value = '#94a3b8';
            $('somAddMatchNewClubKitType').value = 'solid';
        }
    }

    function showNewLeagueForm() {
        const newLeagueRow = $('somAddMatchNewLeagueRow');
        if (!newLeagueRow) return;

        // Pre-fill sport from match form
        const matchSport = $('somAddMatchSport')?.value || 'football';
        const sportSelect = $('somAddMatchNewLeagueSport');
        if (sportSelect) sportSelect.value = matchSport;

        newLeagueRow.hidden = false;
    }

    function hideNewLeagueForm() {
        const newLeagueRow = $('somAddMatchNewLeagueRow');
        if (newLeagueRow) {
            newLeagueRow.hidden = true;
            $('somAddMatchNewLeagueCode').value = '';
            $('somAddMatchNewLeagueName').value = '';
            $('somAddMatchNewLeagueSport').value = 'football';
            $('somAddMatchNewLeagueCountry').value = '';
        }
    }

    async function saveNewLeagueFromMatch() {
        if (!state.leagues) state.leagues = [];
        const code = $('somAddMatchNewLeagueCode')?.value?.trim().toUpperCase();
        const name = $('somAddMatchNewLeagueName')?.value?.trim();
        const sport = $('somAddMatchNewLeagueSport')?.value || 'football';
        const country = $('somAddMatchNewLeagueCountry')?.value?.trim() || null;

        if (!code || !name) {
            showToast('League code and name are required', 'error');
            return;
        }

        const leagueData = {
            sport,
            league_code: code,
            league_name: name,
            country: country || null,
            is_active: 1
        };

        // Try to save via API first
        let saved = false;
        try {
            const res = await fetch('/api/sport-prediction/clubs/league', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(leagueData)
            });
            const result = await res.json();
            if (result && result.success) {
                saved = true;
            }
        } catch (e) {
            console.warn('League API save failed, using local state:', e);
        }

        // Fallback: add to local state
        if (!saved) {
            const existing = (state.leagues || []).find(l => l.code === code);
            if (existing) {
                Object.assign(existing, leagueData, { updated_at: new Date().toISOString() });
            } else {
                state.leagues.push({
                    id: generateId(),
                    code,
                    name,
                    sport,
                    leagueType: 'league',
                    country: country || '',
                    is_active: 1,
                    is_published: 0,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                });
            }
            saveState(state);
        }

        // Update leagues cache and dropdown
        leaguesCache.push({ league_code: code, league_name: name, sport });
        populateLeagueDropdown(leaguesCache);
        $('somAddMatchLeagueCode').value = code;
        updateLeagueNameDisplay(code);
        hideNewLeagueForm();
        loadClubsForModal();
        showToast('League added', 'success');
    }

    async function saveNewClub() {
        const newClubRow = $('somAddMatchNewClubRow');
        if (!newClubRow) return;

        const triggerSelectId = newClubRow.dataset.triggerSelect;
        if (!triggerSelectId) return;

        let logoUrl = '';
        const logoInput = $('somAddMatchNewClubLogo');
        if (logoInput && logoInput.files && logoInput.files[0]) {
            const logoFile = logoInput.files[0];
            if (logoFile.size > 1.5 * 1024 * 1024) {
                showToast('Club logo must be 1.5 MB or smaller', 'error');
                return;
            }
            if (!/^image\/(?:png|jpeg|jpg|webp|svg\+xml)$/i.test(logoFile.type)) {
                showToast('Upload a PNG, JPG, WEBP or SVG club logo', 'error');
                return;
            }
            logoUrl = await readClubLogoFile(logoFile);
        }

        const clubData = {
            sport: $('somAddMatchSport')?.value || 'football',
            league_code: $('somAddMatchNewClubLeague')?.value || null,
            league_name: null, // Will be filled from leaguesCache
            club_code: $('somAddMatchNewClubCode')?.value?.toUpperCase().slice(0, 5) || '',
            club_name: $('somAddMatchNewClubName')?.value?.trim() || '',
            country: $('somAddMatchNewClubCountry')?.value?.trim() || null,
            logo_url: logoUrl,
            primary_color: $('somAddMatchNewClubPrimaryColor')?.value || '#334155',
            secondary_color: $('somAddMatchNewClubSecondaryColor')?.value || '#94a3b8',
            kit_type: $('somAddMatchNewClubKitType')?.value || 'solid'
        };

        if (!clubData.club_code || !clubData.club_name) {
            showToast('Club code and name are required', 'error');
            return;
        }

        // Find league name
        const league = leaguesCache.find(l => l.league_code === clubData.league_code);
        if (league) clubData.league_name = league.league_name;

        const result = await createClubAPI(clubData);
        if (result.success && result.data) {
            const newClub = result.data;
            showToast('Club created successfully', 'success');
            hideNewClubForm();

            // Refresh clubs and update dropdown
            const sport = clubData.sport;
            const leagueCode = clubData.league_code;
            clubsCache = await fetchClubsFromAPI(sport, leagueCode);
            populateClubDropdown(triggerSelectId, triggerSelectId.replace('Club', 'Search'), clubsCache, newClub);
        } else {
            showToast(result.message || 'Failed to create club', 'error');
        }
    }

    async function loadClubsForModal() {
        const sport = $('somAddMatchSport')?.value || 'football';
        const leagueCode = $('somAddMatchLeagueCode')?.value || '';
        clubsCache = await fetchClubsFromAPI(sport, leagueCode);

        if (!clubsCache.length) {
            clubsCache = getLocalClubs(sport, leagueCode);
        }

        populateClubDropdown('somAddMatchHomeClub', 'somAddMatchHomeSearch', clubsCache);
        populateClubDropdown('somAddMatchAwayClub', 'somAddMatchAwaySearch', clubsCache);
    }

    // ==================== CALENDAR ====================
    function renderCalendar() {
        const year = state.settings.currentYear;
        const month = state.settings.currentMonth;
        const monthLabel = $('somCalMonthYear');
        const grid = $('somCalGrid');
        const weekdays = $('somCalWeekdays');

        if (!grid || !monthLabel) return;

        const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
        const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

        monthLabel.textContent = `${monthNames[month]} ${year}`;

        if (weekdays) {
            weekdays.innerHTML = dayNames.map(d => `<div>${d}</div>`).join('');
        }

        const firstDay = new Date(year, month, 1).getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();

        const matches = state.matches || [];
        const datesWithMatches = new Set();
        matches.forEach(m => {
            if (!m.kickoff) return;
            const d = new Date(m.kickoff);
            if (d.getFullYear() === year && d.getMonth() === month) {
                datesWithMatches.add(d.getDate());
            }
        });

        const today = new Date();
        const todayStr = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;
        const selected = state.settings.selectedDate;

        let html = '';
        for (let i = 0; i < firstDay; i++) {
            html += '<div class="som-calendar-day is-empty"></div>';
        }
        for (let day = 1; day <= daysInMonth; day++) {
            const dateStr = `${year}-${month}-${day}`;
            const isToday = today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;
            const isSelected = selected === dateStr;
            const hasMatches = datesWithMatches.has(day);
            let cls = 'som-calendar-day';
            if (isToday) cls += ' is-today';
            if (isSelected) cls += ' is-selected';
            if (hasMatches) cls += ' has-matches';
            html += `<button class="${cls}" data-date="${dateStr}" type="button">${day}</button>`;
        }

        grid.innerHTML = html;

        grid.querySelectorAll('.som-calendar-day:not(.is-empty)').forEach(btn => {
            btn.addEventListener('click', () => {
                state.settings.selectedDate = btn.dataset.date;
                saveState(state);
                renderCalendar();
                renderMatchGroups();
            });
        });
    }

    function initCalendarNav() {
        const prevBtn = $('somCalPrevMonth');
        const nextBtn = $('somCalNextMonth');
        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                let { currentMonth, currentYear } = state.settings;
                currentMonth -= 1;
                if (currentMonth < 0) {
                    currentMonth = 11;
                    currentYear -= 1;
                }
                state.settings.currentMonth = currentMonth;
                state.settings.currentYear = currentYear;
                saveState(state);
                renderCalendar();
            });
        }
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                let { currentMonth, currentYear } = state.settings;
                currentMonth += 1;
                if (currentMonth > 11) {
                    currentMonth = 0;
                    currentYear += 1;
                }
                state.settings.currentMonth = currentMonth;
                state.settings.currentYear = currentYear;
                saveState(state);
                renderCalendar();
            });
        }
    }

    // ==================== MATCHES ====================
    function getFilteredMatches() {
        let matches = state.matches || [];
        const filter = state.settings.dateFilter || 'all';
        const selected = state.settings.selectedDate;

        if (selected) {
            const selDate = new Date(selected);
            matches = matches.filter(m => {
                if (!m.kickoff) return false;
                const d = new Date(m.kickoff);
                return d.getFullYear() === selDate.getFullYear() &&
                       d.getMonth() === selDate.getMonth() &&
                       d.getDate() === selDate.getDate();
            });
        } else if (filter !== 'all') {
            const now = new Date();
            const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const endOfDay = new Date(startOfDay);
            endOfDay.setDate(endOfDay.getDate() + 1);
            const endOfWeek = new Date(startOfDay);
            endOfWeek.setDate(endOfWeek.getDate() + 7);
            const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

            if (filter === 'today') {
                matches = matches.filter(m => {
                    if (!m.kickoff) return false;
                    const d = new Date(m.kickoff);
                    return d >= startOfDay && d < endOfDay;
                });
            } else if (filter === 'tomorrow') {
                const tomorrowStart = new Date(endOfDay);
                const tomorrowEnd = new Date(tomorrowStart);
                tomorrowEnd.setDate(tomorrowEnd.getDate() + 1);
                matches = matches.filter(m => {
                    if (!m.kickoff) return false;
                    const d = new Date(m.kickoff);
                    return d >= tomorrowStart && d < tomorrowEnd;
                });
            } else if (filter === 'week') {
                matches = matches.filter(m => {
                    if (!m.kickoff) return false;
                    const d = new Date(m.kickoff);
                    return d >= startOfDay && d < endOfWeek;
                });
            } else if (filter === 'month') {
                matches = matches.filter(m => {
                    if (!m.kickoff) return false;
                    const d = new Date(m.kickoff);
                    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
                });
            }
        }

        return matches.sort((a, b) => new Date(a.kickoff) - new Date(b.kickoff));
    }

    function renderMatchGroups() {
        const container = $('somMatchGroups');
        if (!container) return;

        const matches = getFilteredMatches();
        const leagues = state.leagues || [];
        const tournaments = state.tournaments || [];

        const grouped = {};
        matches.forEach(m => {
            const key = m.league_code || 'UNKNOWN';
            if (!grouped[key]) {
                grouped[key] = [];
            }
            grouped[key].push(m);
        });

        if (matches.length === 0) {
            container.innerHTML = '<div class="som-empty">No matches found for selected filters.</div>';
            return;
        }

        let html = '';
        Object.keys(grouped).sort().forEach(code => {
            const league = leagues.find(l => l.code === code) || tournaments.find(t => t.code === code);
            const title = league ? league.name : code;
            const sport = league ? league.sport : '';
            html += `
                <div class="som-match-group" data-league="${escapeHtml(code)}">
                    <div class="som-match-group-head">
                        <div>
                            <div class="som-match-group-title">${escapeHtml(title)}</div>
                            <div class="som-match-group-meta">${escapeHtml(sport)} · ${grouped[code].length} match(es)</div>
                        </div>
                        <div class="som-match-group-actions">
                            <button class="som-match-group-action" data-action="publish-group" data-code="${escapeHtml(code)}" type="button">Publish Group</button>
                            <button class="som-match-group-action" data-action="add-match" data-code="${escapeHtml(code)}" type="button">Add Match</button>
                        </div>
                    </div>
                    <div class="som-match-list">
            `;

            grouped[code].forEach(m => {
                const isPublished = m.is_published === 1 || m.status === 'published';
                const statusLabel = isPublished ? 'Published' : 'Draft';
                const statusClass = isPublished ? 'is-published' : 'is-draft';
                const kickoff = m.kickoff ? `${formatDate(m.kickoff)} ${formatTime(m.kickoff)}` : 'TBD';
                const odds = state.odds || [];
                const matchOdds = odds.filter(o => o.match_id === m.id);
                const marketCount = matchOdds.length;

                html += `
                    <div class="som-match-item ${isPublished ? 'is-published' : 'is-draft'}" data-match-id="${m.id}">
                        <div class="som-match-main">
                            <div class="som-match-time">${escapeHtml(kickoff)}</div>
                            <div class="som-match-teams">${escapeHtml(m.home_team_name || m.home_team_code)} vs ${escapeHtml(m.away_team_name || m.away_team_code)}</div>
                            <div class="som-match-market-summary">${marketCount} market(s) configured</div>
                        </div>
                        <span class="som-match-status-badge ${statusClass}">${escapeHtml(statusLabel)}</span>
                        <div class="som-match-actions">
                            <button class="som-match-action" data-action="edit-odds" data-match-id="${m.id}" type="button" title="Edit odds">✎</button>
                            <button class="som-match-action" data-action="publish-match" data-match-id="${m.id}" type="button" title="Publish">▲</button>
                            <button class="som-match-action" data-action="delete-match" data-match-id="${m.id}" type="button" title="Delete">🗑</button>
                        </div>
                    </div>
                `;
            });

            html += `
                    </div>
                </div>
            `;
        });

        container.innerHTML = html;

        container.querySelectorAll('.som-match-action').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.dataset.action;
                const matchId = btn.dataset.matchId;
                handleMatchAction(action, matchId);
            });
        });

        container.querySelectorAll('.som-match-group-action').forEach(btn => {
            btn.addEventListener('click', () => {
                const action = btn.dataset.action;
                const code = btn.dataset.code;
                handleGroupAction(action, code);
            });
        });

        container.querySelectorAll('.som-match-item').forEach(item => {
            item.addEventListener('click', () => {
                const matchId = item.dataset.matchId;
                openMatchOddsModal(matchId);
            });
        });
    }

    function handleMatchAction(action, matchId) {
        if (action === 'edit-odds') {
            openMatchOddsModal(matchId);
        } else if (action === 'publish-match') {
            publishMatches([matchId]);
        } else if (action === 'delete-match') {
            deleteMatch(matchId);
        }
    }

    function handleGroupAction(action, code) {
        if (action === 'add-match') {
            openAddMatchModal(code);
        } else if (action === 'publish-group') {
            const groupMatches = (state.matches || []).filter(m => m.league_code === code);
            const ids = groupMatches.map(m => m.id);
            if (ids.length) publishMatches(ids);
        }
    }

    function deleteMatch(matchId) {
        if (!confirm('Delete this match and its odds?')) return;
        state.matches = (state.matches || []).filter(m => m.id !== matchId);
        state.odds = (state.odds || []).filter(o => o.match_id !== matchId);
        saveState(state);
        logActivity(`Deleted match ${matchId}`);
        renderMatchGroups();
        updateStats();
        showToast('Match deleted', 'info');
    }

    // ==================== MATCH MODAL / ODDS ====================
    let currentEditMatchId = null;

    async function openMatchOddsModal(matchId) {
        currentEditMatchId = matchId;
        const modal = $('somMatchModal');
        const body = $('somMatchModalBody');
        if (!modal || !body) return;

        const match = (state.matches || []).find(m => m.id === matchId);
        if (!match) {
            showToast('Match not found', 'error');
            return;
        }

        // Try to load odds from API first, fallback to state
        let odds = (state.odds || []).filter(o => o.match_id === matchId);
        if (!odds.length) {
            try {
                const res = await fetch(`${SPORT_PREDICTION_API}/matches/${matchId}/odds`);
                const data = await res.json();
                if (data.success && data.data) {
                    odds = data.data;
                    // Merge into state
                    odds.forEach(o => {
                        if (!state.odds.find(s => s.id === o.id)) {
                            state.odds.push(o);
                        }
                    });
                    saveState(state);
                }
            } catch (e) {
                console.warn('Failed to load odds from API:', e);
            }
        }

        const markets = {};
        odds.forEach(o => {
            if (!markets[o.market_key]) {
                markets[o.market_key] = [];
            }
            markets[o.market_key].push(o);
        });

        let html = `
            <div class="som-market-list">
                <div class="som-market-block">
                    <div class="som-market-title">Match Info</div>
                    <div class="som-market-odds-grid">
                        <div class="som-market-odd-item">
                            <span class="som-market-odd-label">Kickoff</span>
                            <input class="som-market-odd-input" id="somEditKickoff" type="datetime-local" value="${match.kickoff ? match.kickoff.slice(0, 16) : ''}">
                        </div>
                        <div class="som-market-odd-item">
                            <span class="som-market-odd-label">Status</span>
                            <select class="som-market-odd-input" id="somEditStatus">
                                <option value="scheduled" ${match.status === 'scheduled' ? 'selected' : ''}>Scheduled</option>
                                <option value="live" ${match.status === 'live' ? 'selected' : ''}>Live</option>
                                <option value="ended" ${match.status === 'ended' ? 'selected' : ''}>Ended</option>
                                <option value="cancelled" ${match.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
                                <option value="published" ${match.status === 'published' ? 'selected' : ''}>Published</option>
                            </select>
                        </div>
                        <div class="som-market-odd-item">
                            <span class="som-market-odd-label">Home Team</span>
                            <input class="som-market-odd-input" id="somEditHomeTeam" type="text" value="${escapeHtml(match.home_team_name || match.home_team_code || '')}">
                        </div>
                        <div class="som-market-odd-item">
                            <span class="som-market-odd-label">Away Team</span>
                            <input class="som-market-odd-input" id="somEditAwayTeam" type="text" value="${escapeHtml(match.away_team_name || match.away_team_code || '')}">
                        </div>
                    </div>
                </div>
        `;

        const marketLabels = {
            winner: '1X2 / Winner',
            chance: 'Chance',
            goals: 'Over/Under Goals',
            combo: 'Combo',
            cards: 'Cards',
            corners: 'Corners',
            handball: 'Handball',
            btts: 'Both Teams To Score',
            score: 'Correct Score'
        };

        Object.keys(markets).sort().forEach(key => {
            html += `
                <div class="som-market-block" data-market="${escapeHtml(key)}">
                    <div class="som-market-title">${escapeHtml(marketLabels[key] || key)}</div>
                    <div class="som-market-odds-grid">
            `;
            markets[key].forEach(o => {
                html += `
                    <div class="som-market-odd-item">
                        <span class="som-market-odd-label">${escapeHtml(o.pick_label || o.pick_key)}</span>
                        <input class="som-market-odd-input" type="number" step="0.01" min="1.01" data-odd-id="${o.id}" value="${Number(o.odds_value).toFixed(2)}">
                    </div>
                `;
            });
            html += `
                    </div>
                </div>
            `;
        });

        html += '</div>';
        body.innerHTML = html;
        modal.hidden = false;
    }

    function closeMatchOddsModal() {
        const modal = $('somMatchModal');
        if (modal) modal.hidden = true;
        currentEditMatchId = null;
    }

    async function saveMatchOdds(publish = false) {
        if (!currentEditMatchId) return;
        const match = (state.matches || []).find(m => m.id === currentEditMatchId);
        if (!match) {
            showToast('Match not found', 'error');
            return;
        }

        const kickoffEl = $('somEditKickoff');
        const statusEl = $('somEditStatus');
        const homeTeamEl = $('somEditHomeTeam');
        const awayTeamEl = $('somEditAwayTeam');

        if (kickoffEl && kickoffEl.value) match.kickoff = new Date(kickoffEl.value).toISOString();
        if (statusEl) match.status = statusEl.value;
        if (homeTeamEl) match.home_team_name = homeTeamEl.value;
        if (awayTeamEl) match.away_team_name = awayTeamEl.value;

        const oddInputs = $$('#somMatchModalBody input[data-odd-id]');
        const oddsUpdates = [];
        oddInputs.forEach(input => {
            const oddId = input.dataset.oddId;
            const value = parseFloat(input.value);
            if (!isNaN(value) && value > 0) {
                const odd = (state.odds || []).find(o => o.id === oddId);
                if (odd) {
                    odd.odds_value = value;
                    oddsUpdates.push(odd);
                }
            }
        });

        // Persist odds to API
        for (const odd of oddsUpdates) {
            try {
                await fetch(`${SPORT_PREDICTION_API}/odds`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        match_id: currentEditMatchId,
                        market_key: odd.market_key,
                        pick_key: odd.pick_key,
                        pick_label: odd.pick_label,
                        odds_value: odd.odds_value,
                        is_active: 1
                    })
                });
            } catch (e) {
                console.warn('Failed to save odd to API:', e);
            }
        }

        if (publish) {
            match.is_published = 1;
            match.published_at = new Date().toISOString();
            match.status = match.status || 'published';
        }

        saveState(state);
        logActivity(publish ? `Published match ${match.id}` : `Saved match ${match.id}`);
        renderMatchGroups();
        updateStats();
        renderCalendar();
        closeMatchOddsModal();
        showToast(publish ? 'Match published to main page' : 'Match saved', 'success');
    }

    // ==================== ADD MATCH MODAL ====================
    let leaguesCache = [];

    async function openAddMatchModal(leagueCode) {
        const modal = $('somAddMatchModal');
        if (!modal) return;

        const sportSelect = $('somAddMatchSport');
        const sport = sportSelect ? sportSelect.value : 'football';

        if (leaguesCache.length === 0) {
            leaguesCache = await fetchLeaguesFromAPI(sport);
        }

        if (!leaguesCache.length) {
            leaguesCache = getLocalLeagues(sport).map(l => ({ league_code: l.code, league_name: l.name }));
        }

        populateLeagueDropdown(leaguesCache);

        const leagueCodeInput = $('somAddMatchLeagueCode');
        if (leagueCodeInput && leagueCode) {
            leagueCodeInput.value = leagueCode;
            updateLeagueNameDisplay(leagueCode);
        }

        await loadClubsForModal();

        modal.hidden = false;
    }

    function closeAddMatchModal() {
        const modal = $('somAddMatchModal');
        const form = $('somAddMatchForm');
        if (form) form.reset();
        const nameInput = $('somAddMatchLeagueName');
        if (nameInput) nameInput.value = '';
        const searchInput = $('somAddMatchLeagueSearch');
        if (searchInput) searchInput.value = '';
        hideNewClubForm();
        hideNewLeagueForm();
        if (modal) modal.hidden = true;
    }

    async function createMatchFromForm() {
        const form = $('somAddMatchForm');
        if (!form) return;

        const leagueCode = $('somAddMatchLeagueCode')?.value || '';
        const leagueName = $('somAddMatchLeagueName')?.value || '';
        const homeTeamName = $('somAddMatchHomeClub')?.value || '';
        const awayTeamName = $('somAddMatchAwayClub')?.value || '';
        const homeTeamCode = $('somAddMatchHomeCode')?.value || homeTeamName.slice(0, 3).toUpperCase();
        const awayTeamCode = $('somAddMatchAwayCode')?.value || awayTeamName.slice(0, 3).toUpperCase();
        const kickoff = form.kickoff?.value || '';
        const sport = form.sport?.value || 'football';

        if (!leagueCode || !homeTeamName || !awayTeamName || !kickoff) {
            showToast('Please fill all required fields', 'error');
            return;
        }

        const matchData = {
            sport,
            league_code: leagueCode,
            league_name: leagueName,
            home_team_code: homeTeamCode,
            home_team_name: homeTeamName,
            away_team_code: awayTeamCode,
            away_team_name: awayTeamName,
            kickoff: new Date(kickoff).toISOString()
        };

        try {
            const res = await fetch(`${SPORT_PREDICTION_API}/matches`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(matchData)
            });
            const result = await res.json();

            if (result.success) {
                const matchId = result.data?.id || result.id;
                const defaultMarkets = [
                    { key: 'winner', picks: [{ key: '1', label: 'Home' }, { key: 'X', label: 'Draw' }, { key: '2', label: 'Away' }] },
                    { key: 'btts', picks: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }] },
                    { key: 'goals', picks: [{ key: 'O2.5', label: 'Over 2.5' }, { key: 'U2.5', label: 'Under 2.5' }] }
                ];

                for (const market of defaultMarkets) {
                    for (const pick of market.picks) {
                        await fetch(`${SPORT_PREDICTION_API}/odds`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                match_id: matchId,
                                market_key: market.key,
                                pick_key: pick.key,
                                pick_label: pick.label,
                                odds_value: 2.00,
                                is_active: 1
                            })
                        });
                    }
                }

                await refreshMatchesFromAPI();
                logActivity(`Added match ${homeTeamName} vs ${awayTeamName}`);
                renderMatchGroups();
                updateStats();
                renderCalendar();
                closeAddMatchModal();
                showToast('Match added and saved to database', 'success');
            } else {
                showToast(result.message || 'Failed to create match', 'error');
            }
        } catch (e) {
            console.error('Create match error:', e);
            showToast('Error saving match to server', 'error');
        }
    }

    async function refreshMatchesFromAPI() {
        try {
            const res = await fetch(`${SPORT_PREDICTION_API}/matches?limit=500`);
            const data = await res.json();
            if (data.success && data.data) {
                state.matches = data.data;
                saveState(state);
            }
        } catch (e) {
            console.warn('Failed to refresh matches:', e);
        }
    }

    // ==================== PUBLISH ====================
    async function publishMatches(ids) {
        if (!ids || !ids.length) {
            showToast('No matches selected', 'error');
            return;
        }
        const result = await publishToMain(ids, { includeOdds: true, notify: true });
        if (result && result.success) {
            logActivity(`Published ${ids.length} match(es) to main page`);
            renderMatchGroups();
            updateStats();
            showToast(`Published ${ids.length} match(es) to main page`, 'success');
        } else {
            showToast('Publish failed', 'error');
        }
    }

    // ==================== LEAGUE / TOURNAMENT MODAL ====================
    function openLeagueModal(type, editId) {
        const modal = $('somLeagueModal');
        const title = $('somLeagueModalTitle');
        const form = $('somLeagueForm');
        if (!modal || !title || !form) return;

        form.reset();
        $('somLeagueEditId').value = '';
        $('somLeagueType').value = type;

        if (editId) {
            const collection = type === 'league' ? state.leagues : state.tournaments;
            const item = collection.find(x => x.id === editId);
            if (item) {
                title.textContent = type === 'league' ? 'Edit League' : 'Edit Tournament';
                $('somLeagueEditId').value = item.id;
                $('somLeagueType').value = type;
                form.code.value = item.code || '';
                form.name.value = item.name || '';
                form.sport.value = item.sport || 'football';
                form.leagueType.value = item.leagueType || type;
                form.country.value = item.country || '';
                form.season.value = item.season || '';
                form.isActive.checked = item.is_active !== 0;
                form.isPublished.checked = item.is_published === 1;
            }
        } else {
            title.textContent = type === 'league' ? 'Add League' : 'Add Tournament';
        }

        modal.hidden = false;
    }

    function closeLeagueModal() {
        const modal = $('somLeagueModal');
        if (modal) modal.hidden = true;
    }

    function saveLeagueFromForm() {
        const form = $('somLeagueForm');
        if (!form) return;
        const type = $('somLeagueType').value;
        const editId = $('somLeagueEditId').value;
        const collection = type === 'league' ? state.leagues : state.tournaments;

        const data = {
            id: editId || generateId(),
            code: form.code.value.trim(),
            name: form.name.value.trim(),
            sport: form.sport.value,
            leagueType: form.leagueType.value,
            country: form.country.value.trim(),
            season: form.season.value.trim(),
            is_active: form.isActive.checked ? 1 : 0,
            is_published: form.isPublished.checked ? 1 : 0,
            updated_at: new Date().toISOString()
        };

        if (!data.code || !data.name) {
            showToast('Code and name are required', 'error');
            return;
        }

        if (editId) {
            const idx = collection.findIndex(x => x.id === editId);
            if (idx >= 0) {
                collection[idx] = { ...collection[idx], ...data };
            }
        } else {
            data.created_at = new Date().toISOString();
            collection.push(data);
        }

        saveState(state);
        logActivity(editId ? `Updated ${type} ${data.name}` : `Added ${type} ${data.name}`);
        renderTree();
        updateStats();
        renderMatchGroups();
        closeLeagueModal();
        showToast(editId ? 'Saved' : 'Added', 'success');
    }

    function deleteLeague(type, id) {
        if (!confirm(`Delete this ${type} and its matches?`)) return;
        if (type === 'league') {
            const code = state.leagues.find(l => l.id === id)?.code;
            state.matches = (state.matches || []).filter(m => m.league_code !== code);
            state.odds = (state.odds || []).filter(o => {
                const match = state.matches.find(m => m.id === o.match_id);
                return !match || match.league_code !== code;
            });
            state.leagues = state.leagues.filter(l => l.id !== id);
        } else {
            const code = state.tournaments.find(t => t.id === id)?.code;
            state.matches = (state.matches || []).filter(m => m.league_code !== code);
            state.odds = (state.odds || []).filter(o => {
                const match = state.matches.find(m => m.id === o.match_id);
                return !match || match.league_code !== code;
            });
            state.tournaments = state.tournaments.filter(t => t.id !== id);
        }
        saveState(state);
        logActivity(`Deleted ${type} ${id}`);
        renderTree();
        renderMatchGroups();
        updateStats();
        showToast('Deleted', 'info');
    }

    // ==================== TREE ====================
    function renderTree() {
        const container = $('somTree');
        if (!container) return;

        const leagues = state.leagues || [];
        const tournaments = state.tournaments || [];
        const matches = state.matches || [];

        let html = '';

        if (leagues.length) {
            html += '<div class="som-tree-section-title">LEAGUES</div>';
            html += leagues.map(league => renderLeagueNode(league, matches)).join('');
        }

        if (tournaments.length) {
            html += '<div class="som-tree-section-title">TOURNAMENTS</div>';
            html += tournaments.map(t => renderLeagueNode(t, matches)).join('');
        }

        if (!html) {
            html = '<div class="som-empty">No leagues yet. Add your first league.</div>';
        }

        container.innerHTML = html;

        container.querySelectorAll('.som-tree-item-header').forEach(header => {
            header.addEventListener('click', () => {
                const code = header.dataset.code;
                const children = header.nextElementSibling;
                const isHidden = children.hasAttribute('hidden');
                if (isHidden) {
                    children.removeAttribute('hidden');
                } else {
                    children.setAttribute('hidden', '');
                }
            });
        });

        container.querySelectorAll('[data-action="edit-league"]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const type = btn.dataset.type;
                const id = btn.dataset.id;
                openLeagueModal(type, id);
            });
        });

        container.querySelectorAll('[data-action="delete-league"]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const type = btn.dataset.type;
                const id = btn.dataset.id;
                deleteLeague(type, id);
            });
        });
    }

    function renderLeagueNode(league, matches) {
        const leagueMatches = matches.filter(m => m.league_code === league.code);
        const publishedCount = leagueMatches.filter(m => m.is_published === 1 || m.status === 'published').length;

        let matchesHtml = '';
        leagueMatches.slice(0, 20).forEach(m => {
            const isPublished = m.is_published === 1 || m.status === 'published';
            matchesHtml += `
                <div class="som-tree-match-item ${isPublished ? 'is-published' : ''}" data-match-id="${m.id}">
                    <div class="som-tree-match-info">
                        <div class="som-tree-match-title">${escapeHtml(m.home_team_name || m.home_team_code)} vs ${escapeHtml(m.away_team_name || m.away_team_code)}</div>
                        <div class="som-tree-match-meta">${formatDate(m.kickoff)} ${formatTime(m.kickoff)}</div>
                    </div>
                    <span class="som-tree-match-status ${isPublished ? 'is-published' : ''}">${isPublished ? 'Published' : 'Draft'}</span>
                </div>
            `;
        });

        if (leagueMatches.length > 20) {
            matchesHtml += `<div class="som-empty" style="padding:6px 8px;">+${leagueMatches.length - 20} more</div>`;
        }

        return `
            <div class="som-tree-item" data-code="${escapeHtml(league.code)}">
                <div class="som-tree-item-header" data-code="${escapeHtml(league.code)}">
                    <div>
                        <div class="som-tree-item-title">${escapeHtml(league.name)}</div>
                        <div class="som-tree-item-meta">${escapeHtml(league.sport)} · ${leagueMatches.length} match(es) · ${publishedCount} published</div>
                    </div>
                    <div class="som-tree-item-actions">
                        <button class="som-tree-item-action" data-action="edit-league" data-type="${league.leagueType || 'league'}" data-id="${league.id}" type="button" title="Edit">✎</button>
                        <button class="som-tree-item-action" data-action="delete-league" data-type="${league.leagueType || 'league'}" data-id="${league.id}" type="button" title="Delete">🗑</button>
                    </div>
                </div>
                <div class="som-tree-item-children" ${leagueMatches ? '' : 'hidden'}>
                    ${matchesHtml || '<div class="som-empty">No matches</div>'}
                </div>
            </div>
        `;
    }

    // ==================== SEARCH ====================
    function initSearch() {
        const input = $('somSearchInput');
        const results = $('somSearchResults');
        if (!input || !results) return;

        input.addEventListener('input', () => {
            const term = input.value.trim().toLowerCase();
            if (!term) {
                results.hidden = true;
                results.innerHTML = '';
                return;
            }

            const leagues = (state.leagues || []).filter(l => (l.name || '').toLowerCase().includes(term) || (l.code || '').toLowerCase().includes(term));
            const tournaments = (state.tournaments || []).filter(t => (t.name || '').toLowerCase().includes(term) || (t.code || '').toLowerCase().includes(term));
            const matches = (state.matches || []).filter(m => (m.home_team_name || '').toLowerCase().includes(term) || (m.away_team_name || '').toLowerCase().includes(term) || (m.league_name || '').toLowerCase().includes(term));

            let html = '';
            leagues.forEach(l => {
                html += `<div class="som-search-item" data-type="league" data-id="${l.id}">League: ${escapeHtml(l.name)}</div>`;
            });
            tournaments.forEach(t => {
                html += `<div class="som-search-item" data-type="tournament" data-id="${t.id}">Tournament: ${escapeHtml(t.name)}</div>`;
            });
            matches.forEach(m => {
                html += `<div class="som-search-item" data-type="match" data-id="${m.id}">Match: ${escapeHtml(m.home_team_name || m.home_team_code)} vs ${escapeHtml(m.away_team_name || m.away_team_code)}</div>`;
            });

            if (!html) {
                html = '<div class="som-empty">No results</div>';
            }

            results.innerHTML = html;
            results.hidden = false;

            results.querySelectorAll('.som-search-item').forEach(item => {
                item.addEventListener('click', () => {
                    const type = item.dataset.type;
                    const id = item.dataset.id;
                    if (type === 'match') {
                        openMatchOddsModal(id);
                    } else {
                        const itemObj = (type === 'league' ? state.leagues : state.tournaments).find(x => x.id === id);
                        if (itemObj) {
                            openLeagueModal(type, id);
                        }
                    }
                    results.hidden = true;
                    input.value = '';
                });
            });
        });
    }

    // ==================== DATE FILTERS ====================
    function initDateFilters() {
        const container = $('somDateFilters');
        if (!container) return;
        container.querySelectorAll('.som-date-filter-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                container.querySelectorAll('.som-date-filter-btn').forEach(b => b.classList.remove('is-on'));
                btn.classList.add('is-on');
                state.settings.dateFilter = btn.dataset.filter;
                saveState(state);
                renderMatchGroups();
            });
        });
    }

    // ==================== BULK PUBLISH MODAL ====================
    function openBulkPublishModal() {
        const matches = getFilteredMatches();
        const draft = matches.filter(m => m.is_published !== 1 && m.status !== 'published');
        const countEl = $('somBulkCount');
        if (countEl) countEl.textContent = String(draft.length);
        const modal = $('somBulkPublishModal');
        if (modal) modal.hidden = false;
    }

    function closeBulkPublishModal() {
        const modal = $('somBulkPublishModal');
        if (modal) modal.hidden = true;
    }

    async function confirmBulkPublish() {
        const matches = getFilteredMatches();
        const draft = matches.filter(m => m.is_published !== 1 && m.status !== 'published');
        const includeOdds = $('somBulkIncludeOdds')?.checked !== false;
        const notify = $('somBulkNotify')?.checked || false;

        if (!draft.length) {
            showToast('No draft matches to publish', 'error');
            return;
        }

        const ids = draft.map(m => m.id);
        const result = await publishToMain(ids, { includeOdds, notify });
        if (result && result.success) {
            logActivity(`Bulk published ${ids.length} match(es)`);
            renderMatchGroups();
            updateStats();
            showToast(`Published ${ids.length} match(es)`, 'success');
        } else {
            showToast('Bulk publish failed', 'error');
        }
        closeBulkPublishModal();
    }

    // ==================== PICKED MULTIPLE CARDS / RISK ====================
    let pickedCards = [];

    function adminMatchOptions() {
        const now = Date.now();
        return (state.matches || []).filter(match => {
            const kickoff = new Date(match.kickoff).getTime();
            return Number(match.is_published) === 1 &&
                ['scheduled', 'published'].includes(String(match.status)) &&
                Number.isFinite(kickoff) && kickoff > now &&
                (match.odds || []).some(odd =>
                    odd.market_key === 'winner' && Number(odd.is_active) === 1);
        }).sort((first, second) =>
            new Date(first.kickoff).getTime() - new Date(second.kickoff).getTime() ||
            String(first.id).localeCompare(String(second.id)));
    }

    function winnerOddsForMatch(matchId) {
        const match = (state.matches || []).find(item => String(item.id) === String(matchId));
        return match ? (match.odds || []).filter(odd =>
            odd.market_key === 'winner' && Number(odd.is_active) === 1 &&
            Number(odd.odds_value) >= 1.01).sort((first, second) =>
                Number(first.odds_value) - Number(second.odds_value) ||
                String(first.pick_key).localeCompare(String(second.pick_key))) : [];
    }

    function renderPickedMatchRows(selections = []) {
        const container = $('somPickedMatchRows');
        if (!container) return;
        const matches = adminMatchOptions();
        const initialSelections = selections.length ? selections : matches.slice(0, 5).map(match => {
            const lowestOdd = winnerOddsForMatch(match.id)[0];
            return lowestOdd ? { match_id: match.id, pick_key: lowestOdd.pick_key } : {};
        });
        container.innerHTML = '';
        for (let index = 0; index < 5; index++) {
            const saved = initialSelections[index] || {};
            const row = document.createElement('div');
            row.className = 'som-picked-row';
            const number = document.createElement('span');
            number.className = 'som-picked-row-index';
            number.textContent = String(index + 1);
            const matchSelect = document.createElement('select');
            matchSelect.dataset.pickedMatch = '';
            matchSelect.setAttribute('aria-label', `Match ${index + 1}`);
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = matches.length
                ? 'Select an upcoming posted match'
                : 'No posted match with winner odds';
            matchSelect.appendChild(placeholder);
            matches.forEach(match => {
                const option = document.createElement('option');
                option.value = String(match.id);
                option.textContent = `${match.home_team_name || match.home_team_code} vs ${match.away_team_name || match.away_team_code} · ${formatDate(match.kickoff)} ${formatTime(match.kickoff)}`;
                matchSelect.appendChild(option);
            });
            matchSelect.value = String(saved.match_id || '');

            const pickSelect = document.createElement('select');
            pickSelect.dataset.pickedPick = '';
            pickSelect.setAttribute('aria-label', `Winner selection ${index + 1}`);
            row.append(number, matchSelect, pickSelect);
            container.appendChild(row);
            const updatePicks = (selectDefault = false) => {
                const currentValue = selectDefault ? '' : pickSelect.value || String(saved.pick_key || '');
                pickSelect.innerHTML = '';
                const odds = winnerOddsForMatch(matchSelect.value);
                const pickPlaceholder = document.createElement('option');
                pickPlaceholder.value = '';
                pickPlaceholder.textContent = matchSelect.value ? 'Select Home / Draw / Away' : 'Choose a match first';
                pickSelect.appendChild(pickPlaceholder);
                odds.forEach(odd => {
                    const option = document.createElement('option');
                    option.value = odd.pick_key;
                    option.textContent = `${odd.pick_label || odd.pick_key} · ${Number(odd.odds_value).toFixed(2)}`;
                    pickSelect.appendChild(option);
                });
                if (odds.some(odd => String(odd.pick_key) === currentValue)) {
                    pickSelect.value = currentValue;
                } else if (odds.length) {
                    pickSelect.value = String(odds[0].pick_key);
                }
            };
            matchSelect.addEventListener('change', () => updatePicks(true));
            updatePicks();
        }
    }

    async function manageApi(path, method = 'GET', body) {
        const response = await fetch(path, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined
        });
        const payload = await response.json();
        if (!response.ok || !payload.success) {
            throw new Error(payload.error || payload.message || `Request failed (${response.status}).`);
        }
        return payload;
    }

    function renderPickedCards() {
        const container = $('somPickedCardsList');
        if (!container) return;
        if (!pickedCards.length) {
            container.innerHTML = '<div class="som-empty">No multiple cards created yet.</div>';
            return;
        }
        container.innerHTML = pickedCards.map(card => {
            const published = Number(card.is_published) === 1;
            const selections = (card.selections || []).map(selection =>
                `<div>${escapeHtml(selection.home_team_name || selection.match_id)} vs ${escapeHtml(selection.away_team_name || '')} · ${escapeHtml(selection.pick_label || selection.pick_key)} @ ${Number(selection.odds_value).toFixed(2)}</div>`
            ).join('');
            return `
                <article class="som-picked-card" data-card-id="${escapeHtml(card.id)}">
                    <div class="som-picked-card-head">
                        <h4 class="som-picked-card-title">${escapeHtml(card.title)}</h4>
                        <span class="som-picked-card-status ${published ? 'is-published' : ''}">${published ? 'Published' : 'Unpublished'}</span>
                    </div>
                    <div class="som-picked-card-selections">${selections || '<div>Selections unavailable</div>'}</div>
                    <div class="som-picked-card-actions">
                        <button class="som-btn som-btn-secondary" data-picked-action="edit" type="button">Edit</button>
                        <button class="som-btn ${published ? 'som-btn-secondary' : 'som-btn-success'}" data-picked-action="publish" type="button">${published ? 'Unpublish' : 'Publish'}</button>
                        <button class="som-btn som-btn-secondary" data-picked-action="delete" type="button">Delete</button>
                    </div>
                </article>`;
        }).join('');
        container.querySelectorAll('[data-picked-action]').forEach(button => {
            button.addEventListener('click', async () => {
                const cardElement = button.closest('[data-card-id]');
                const card = pickedCards.find(item => String(item.id) === cardElement.dataset.cardId);
                if (!card) return;
                const action = button.dataset.pickedAction;
                try {
                    if (action === 'edit') {
                        $('somPickedCardId').value = card.id;
                        $('somPickedCardTitle').value = card.title;
                        renderPickedMatchRows(card.selections);
                        $('somPickedCardSave').textContent = 'Save & Publish Card';
                        $('somPickedCardCancel').hidden = false;
                        $('somPickedPanel').scrollTop = 0;
                    } else if (action === 'publish') {
                        const nextState = publishedCardState(card) ? 0 : 1;
                        await manageApi(`/api/sport-own-manage/picked-cards/${encodeURIComponent(card.id)}/publish`, 'PUT', {
                            is_published: nextState
                        });
                        await refreshPickedCards();
                        showToast(nextState ? 'Card published' : 'Card unpublished', 'success');
                    } else if (action === 'delete' && confirm('Delete this multiple card?')) {
                        await manageApi(`/api/sport-own-manage/picked-cards/${encodeURIComponent(card.id)}`, 'DELETE');
                        await refreshPickedCards();
                        showToast('Card deleted', 'success');
                    }
                } catch (error) {
                    showToast(error.message || 'Could not update multiple card.', 'error');
                }
            });
        });
    }

    function publishedCardState(card) {
        return Number(card.is_published) === 1;
    }

    async function refreshPickedCards() {
        try {
            const result = await manageApi('/api/sport-own-manage/picked-cards');
            pickedCards = Array.isArray(result.data) ? result.data : [];
            renderPickedCards();
        } catch (error) {
            showToast(error.message || 'Could not load multiple cards.', 'error');
        }
    }

    function clearPickedCardForm() {
        const form = $('somPickedCardForm');
        if (form) form.reset();
        $('somPickedCardId').value = '';
        $('somPickedCardTitle').value = '';
        $('somPickedCardSave').textContent = 'Save & Publish Card';
        $('somPickedCardCancel').hidden = true;
        renderPickedMatchRows();
    }

    async function savePickedCard(event) {
        event.preventDefault();
        const selections = Array.from($$('#somPickedMatchRows [data-picked-match]')).map((matchInput, index) => {
            const row = matchInput.closest('.som-picked-row');
            return {
                match_id: matchInput.value,
                market_key: 'winner',
                pick_key: row.querySelector('[data-picked-pick]').value,
                position: index + 1
            };
        });
        if (selections.some(selection => !selection.match_id || !selection.pick_key)) {
            showToast('Choose a posted match and a winner for all five rows.', 'error');
            return;
        }
        const id = $('somPickedCardId').value;
        const path = id
            ? `/api/sport-own-manage/picked-cards/${encodeURIComponent(id)}`
            : '/api/sport-own-manage/picked-cards';
        try {
            await manageApi(path, id ? 'PUT' : 'POST', {
                title: $('somPickedCardTitle').value,
                selections
            });
            clearPickedCardForm();
            await refreshPickedCards();
            showToast('Five-match card saved and published.', 'success');
        } catch (error) {
            showToast(error.message || 'Could not save multiple card.', 'error');
        }
    }

    async function loadRiskSettings() {
        try {
            const result = await manageApi('/api/sport-own-manage/settings');
            $('somRiskLiabilityLimit').value = result.settings.max_selection_liability;
            $('somRiskEnabled').checked = Boolean(result.settings.risk_minimizer_enabled);
            $('somAutoOddsEnabled').checked = Boolean(result.settings.auto_odds_enabled);
            $('somAutoRiskOddsEnabled').checked = result.settings.auto_risk_odds_enabled === undefined
                ? Boolean(result.settings.auto_odds_enabled)
                : Boolean(result.settings.auto_risk_odds_enabled);
        } catch (error) {
            showToast(error.message || 'Could not load odds and risk settings.', 'error');
        }
    }

    async function saveRiskSettings(event) {
        event.preventDefault();
        const limit = Number($('somRiskLiabilityLimit').value);
        if (!Number.isFinite(limit) || limit < 1 || limit > 1000000000) {
            showToast('Maximum selection liability must be between 1 and 1,000,000,000 ETB.', 'error');
            return;
        }
        try {
            await manageApi('/api/sport-own-manage/settings', 'PUT', {
                max_selection_liability: limit,
                risk_minimizer_enabled: $('somRiskEnabled').checked,
                auto_odds_enabled: $('somAutoOddsEnabled').checked,
                auto_risk_odds_enabled: $('somAutoRiskOddsEnabled').checked
            });
            showToast('Odd and risk settings saved.', 'success');
        } catch (error) {
            showToast(error.message || 'Could not save odds and risk settings.', 'error');
        }
    }

    function setMainTab(tab) {
        const matchesTab = tab === 'matches';
        $('somCalendarBar').hidden = !matchesTab;
        $('somDateFilters').hidden = !matchesTab;
        $('somMatchGroups').hidden = !matchesTab;
        $('somPickedPanel').hidden = tab !== 'picked';
        $('somRiskPanel').hidden = tab !== 'risk';
        $$('.som-main-tab').forEach(button => {
            const selected = button.dataset.mainTab === tab;
            button.classList.toggle('is-on', selected);
            button.setAttribute('aria-selected', String(selected));
        });
        if (tab === 'picked') {
            if (!$('somPickedMatchRows').children.length) renderPickedMatchRows();
            refreshPickedCards();
        } else if (tab === 'risk') {
            loadRiskSettings();
        }
    }

    // ==================== EVENT BINDINGS ====================
    function bindEvents() {
        $$('.som-main-tab').forEach(button => {
            button.addEventListener('click', () => setMainTab(button.dataset.mainTab));
        });
        $('somPickedCardForm').addEventListener('submit', savePickedCard);
        $('somPickedCardCancel').addEventListener('click', clearPickedCardForm);
        $('somPickedCardsRefresh').addEventListener('click', refreshPickedCards);
        $('somRiskSettingsForm').addEventListener('submit', saveRiskSettings);

        const addLeagueBtn = $('somAddLeagueBtn');
        const addTournamentBtn = $('somAddTournamentBtn');
        if (addLeagueBtn) addLeagueBtn.addEventListener('click', () => openLeagueModal('league'));
        if (addTournamentBtn) addTournamentBtn.addEventListener('click', () => openLeagueModal('tournament'));

        const leagueClose = $('somLeagueModalClose');
        const leagueCancel = $('somLeagueCancelBtn');
        const leagueBackdrop = $('somLeagueModalBackdrop');
        if (leagueClose) leagueClose.addEventListener('click', closeLeagueModal);
        if (leagueCancel) leagueCancel.addEventListener('click', closeLeagueModal);
        if (leagueBackdrop) leagueBackdrop.addEventListener('click', closeLeagueModal);

        const leagueForm = $('somLeagueForm');
        if (leagueForm) leagueForm.addEventListener('submit', (e) => {
            e.preventDefault();
            saveLeagueFromForm();
        });

        const matchClose = $('somMatchModalClose');
        const matchBackdrop = $('somMatchModalBackdrop');
        const matchCancel = $('somMatchCancelBtn');
        const matchSave = $('somMatchSaveBtn');
        const matchPublish = $('somMatchPublishBtn');

        if (matchClose) matchClose.addEventListener('click', closeMatchOddsModal);
        if (matchBackdrop) matchBackdrop.addEventListener('click', closeMatchOddsModal);
        if (matchCancel) matchCancel.addEventListener('click', closeMatchOddsModal);
        if (matchSave) matchSave.addEventListener('click', () => saveMatchOdds(false));
        if (matchPublish) matchPublish.addEventListener('click', () => saveMatchOdds(true));

        // Add Match Modal events
        const addMatchClose = $('somAddMatchModalClose');
        const addMatchBackdrop = $('somAddMatchModalBackdrop');
        const addMatchCancel = $('somAddMatchCancelBtn');
        const addMatchForm = $('somAddMatchForm');
        const addMatchLeagueCode = $('somAddMatchLeagueCode');
        const addMatchSport = $('somAddMatchSport');

        if (addMatchClose) addMatchClose.addEventListener('click', closeAddMatchModal);
        if (addMatchBackdrop) addMatchBackdrop.addEventListener('click', closeAddMatchModal);
        if (addMatchCancel) addMatchCancel.addEventListener('click', closeAddMatchModal);
        if (addMatchForm) addMatchForm.addEventListener('submit', (e) => {
            e.preventDefault();
            createMatchFromForm();
        });
        if (addMatchLeagueCode) addMatchLeagueCode.addEventListener('change', () => {
            if (addMatchLeagueCode.value === '__new__') {
                showNewLeagueForm();
                addMatchLeagueCode.value = '';
            } else {
                hideNewLeagueForm();
                updateLeagueNameDisplay(addMatchLeagueCode.value);
                // Reload clubs for the new league
                loadClubsForModal();
            }
        });
        if (addMatchSport) addMatchSport.addEventListener('change', async () => {
            leaguesCache = [];
            await openAddMatchModal();
        });

        // Club select events
        const homeClubSelect = $('somAddMatchHomeClub');
        const awayClubSelect = $('somAddMatchAwayClub');
        if (homeClubSelect) homeClubSelect.addEventListener('change', () => {
            handleClubSelectChange('somAddMatchHomeClub');
        });
        if (awayClubSelect) awayClubSelect.addEventListener('change', () => {
            handleClubSelectChange('somAddMatchAwayClub');
        });

        // New club form events
        const saveNewClubBtn = $('somAddMatchSaveNewClub');
        const cancelNewClubBtn = $('somAddMatchCancelNewClub');
        const clubLogoInput = $('somAddMatchNewClubLogo');
        if (saveNewClubBtn) saveNewClubBtn.addEventListener('click', saveNewClub);
        if (cancelNewClubBtn) cancelNewClubBtn.addEventListener('click', hideNewClubForm);
        if (clubLogoInput) {
            clubLogoInput.addEventListener('change', () => {
                const preview = $('somAddMatchNewClubLogoPreview');
                if (!preview) return;
                const file = clubLogoInput.files && clubLogoInput.files[0];
                if (!file) {
                    preview.hidden = true;
                    preview.removeAttribute('src');
                    return;
                }
                if (file.size > 1.5 * 1024 * 1024) {
                    showToast('Club logo must be 1.5 MB or smaller', 'error');
                    clubLogoInput.value = '';
                    preview.hidden = true;
                    return;
                }
                preview.src = URL.createObjectURL(file);
                preview.hidden = false;
            });
        }

        // New league form events
        const saveNewLeagueBtn = $('somAddMatchSaveNewLeague');
        const cancelNewLeagueBtn = $('somAddMatchCancelNewLeague');
        if (saveNewLeagueBtn) saveNewLeagueBtn.addEventListener('click', saveNewLeagueFromMatch);
        if (cancelNewLeagueBtn) cancelNewLeagueBtn.addEventListener('click', hideNewLeagueForm);

        const publishAllBtn = $('somPublishAll');
        if (publishAllBtn) publishAllBtn.addEventListener('click', openBulkPublishModal);

        const bulkClose = $('somBulkPublishClose');
        const bulkBackdrop = $('somBulkPublishBackdrop');
        const bulkCancel = $('somBulkCancelBtn');
        const bulkConfirm = $('somBulkConfirmBtn');

        if (bulkClose) bulkClose.addEventListener('click', closeBulkPublishModal);
        if (bulkBackdrop) bulkBackdrop.addEventListener('click', closeBulkPublishModal);
        if (bulkCancel) bulkCancel.addEventListener('click', closeBulkPublishModal);
        if (bulkConfirm) bulkConfirm.addEventListener('click', confirmBulkPublish);

        const logoutBtn = $('somLogoutBtn');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', () => {
                if (window.router && window.router.navigate) {
                    window.router.navigate('/');
                } else {
                    window.location.href = '/';
                }
            });
        }
    }

    // ==================== QUICK ACTIONS ====================
    function initQuickActions() {
        const addMatchBtn = $('somActionAddMatch');
        const validateBtn = $('somActionValidate');
        const autoOddsBtn = $('somActionAutoOdds');
        const clearDraftsBtn = $('somActionClearDrafts');
        const importBtn = $('somActionImport');
        const exportBtn = $('somActionExport');

        if (addMatchBtn) {
            addMatchBtn.addEventListener('click', () => openAddMatchModal());
        }
        if (validateBtn) {
            validateBtn.addEventListener('click', () => {
                const issues = [];
                (state.matches || []).forEach(m => {
                    if (!m.kickoff) issues.push(`Match ${m.id} missing kickoff`);
                    const matchOdds = (state.odds || []).filter(o => o.match_id === m.id);
                    if (!matchOdds.length) issues.push(`Match ${m.id} has no odds`);
                });
                if (issues.length) {
                    showToast(`Validation issues: ${issues.length}`, 'error');
                    console.warn(issues);
                } else {
                    showToast('All matches look valid', 'success');
                }
            });
        }
        if (autoOddsBtn) {
            autoOddsBtn.addEventListener('click', async () => {
                const odds = state.odds || [];
                let updated = 0;
                for (const o of odds) {
                    if (o.odds_value && o.odds_value > 0) {
                        const variance = (Math.random() - 0.5) * 0.4;
                        o.odds_value = Math.max(1.01, +(o.odds_value + variance).toFixed(2));
                        // Persist to API
                        try {
                            await fetch(`${SPORT_PREDICTION_API}/odds`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    match_id: o.match_id,
                                    market_key: o.market_key,
                                    pick_key: o.pick_key,
                                    pick_label: o.pick_label,
                                    odds_value: o.odds_value,
                                    is_active: 1
                                })
                            });
                            updated++;
                        } catch (e) {
                            console.warn('Failed to auto-update odd:', e);
                        }
                    }
                }
                saveState(state);
                renderMatchGroups();
                logActivity('Auto adjusted odds');
                showToast(`Odds auto adjusted (${updated} updated)`, 'success');
            });
        }
        if (clearDraftsBtn) {
            clearDraftsBtn.addEventListener('click', () => {
                if (!confirm('Delete all draft matches?')) return;
                state.matches = (state.matches || []).filter(m => m.is_published === 1 || m.status === 'published');
                saveState(state);
                renderMatchGroups();
                updateStats();
                showToast('Drafts cleared', 'info');
            });
        }
        if (importBtn) {
            importBtn.addEventListener('click', () => {
                showToast('Import coming soon', 'info');
            });
        }
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                const data = JSON.stringify(state, null, 2);
                const blob = new Blob([data], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'sport-own-manage-export.json';
                a.click();
                URL.revokeObjectURL(url);
                logActivity('Exported data');
                showToast('Exported', 'success');
            });
        }
    }

    // ==================== SEED DEMO DATA ====================
    function seedDemoData() {
        // Only seed if no leagues exist (fresh start)
        if ((state.leagues || []).length) return;

        state.leagues = [
            { id: generateId(), code: 'EPL', name: 'Premier League', sport: 'football', leagueType: 'league', country: 'England', season: '2025/26', is_active: 1, is_published: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
            { id: generateId(), code: 'UCL', name: 'Champions League', sport: 'football', leagueType: 'tournament', country: 'International', season: '2025/26', is_active: 1, is_published: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
        ];

        // Only create demo matches if no matches exist from API
        if ((state.matches || []).length === 0) {
            const createMatch = (leagueCode, home, away, hoursFromNow) => {
                const id = generateId();
                const kickoff = new Date(Date.now() + hoursFromNow * 60 * 60 * 1000).toISOString();
                state.matches.push({
                    id,
                    sport: 'football',
                    league_code: leagueCode,
                    league_name: state.leagues.find(l => l.code === leagueCode)?.name || leagueCode,
                    home_team_code: home.slice(0, 3).toUpperCase(),
                    home_team_name: home,
                    away_team_code: away.slice(0, 3).toUpperCase(),
                    away_team_name: away,
                    kickoff,
                    status: 'scheduled',
                    phase: 'pre',
                    home_score: 0,
                    away_score: 0,
                    is_published: 0,
                    published_at: null,
                    metadata: null
                });

                [
                    { key: 'winner', picks: [{ key: '1', label: 'Home' }, { key: 'X', label: 'Draw' }, { key: '2', label: 'Away' }] },
                    { key: 'btts', picks: [{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }] },
                    { key: 'goals', picks: [{ key: 'O2.5', label: 'Over 2.5' }, { key: 'U2.5', label: 'Under 2.5' }] }
                ].forEach(market => {
                    market.picks.forEach(pick => {
                        state.odds.push({
                            id: generateId(),
                            match_id: id,
                            market_key: market.key,
                            pick_key: pick.key,
                            pick_label: pick.label,
                            odds_value: +(1.8 + Math.random() * 1.2).toFixed(2),
                            is_active: 1
                        });
                    });
                });
            };

            createMatch('EPL', 'Arsenal', 'Chelsea', 2);
            createMatch('EPL', 'Liverpool', 'Man City', 26);
            createMatch('UCL', 'Real Madrid', 'Bayern', 50);
        }

        saveState(state);
    }

    // ==================== INIT ====================
    async function init() {
        // Try to load matches from API first
        await refreshMatchesFromAPI();
        seedDemoData();
        renderCalendar();
        initCalendarNav();
        renderTree();
        renderMatchGroups();
        updateStats();
        renderActivity();
        initSearch();
        initDateFilters();
        initQuickActions();
        bindEvents();

        const statusEl = $('somStatus');
        if (statusEl) statusEl.textContent = 'Ready';
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
