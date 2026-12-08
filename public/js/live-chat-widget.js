(function () {
    'use strict';

    if (!document.querySelector('link[data-live-chat-styles]')) {
        const stylesheet = document.createElement('link');
        stylesheet.rel = 'stylesheet';
        stylesheet.href = '/public/css/live-chat-widget.css?v=20261206-verified-badges-1';
        stylesheet.dataset.liveChatStyles = 'true';
        document.head.appendChild(stylesheet);
    }

    if (!document.getElementById('liveChatLauncher') && !document.getElementById('liveChatWidget')) {
        document.body.insertAdjacentHTML('beforeend', `
            <div id="liveChatWidget" class="live-chat-widget" role="dialog" aria-label="የድጋፍ አጋዥ" aria-hidden="true" style="display: none;">
                <div class="live-chat-header">
                    <div class="live-chat-title">
                        <span class="live-chat-icon">💬</span>
                        <span>የድጋፍ አጋዥ</span>
                    </div>
                    <button class="live-chat-close" type="button" aria-label="የድጋፍ አጋዥን ዝጋ" onclick="closeLiveChat()">×</button>
                </div>
                <div class="live-chat-messages" id="liveChatMessages">
                    <div class="live-chat-welcome">
                        <div class="welcome-icon">👋</div>
                        <h3>ሰላም! ወደ እኛ የድጋፍ አጋዥ በደህና መጡ!</h3>
                        <p>ምን ልንረዳዎ እንችላለን?</p>
                    </div>
                </div>
                <div id="liveChatStatus" class="live-chat-status" role="status" aria-live="polite"></div>
                <div class="live-chat-input">
                    <textarea id="userChatInput" placeholder="መልእክትዎን ይጻፉ..." rows="2" maxlength="2000"></textarea>
                    <button id="sendChatButton" type="button" aria-label="መልእክት ላክ"><span>📤</span></button>
                </div>
            </div>
            <button type="button" id="liveChatLauncher" class="live-chat-launcher" aria-label="Show Live Chat" aria-expanded="false" title="Show Live Chat">
                <span class="live-chat-launcher-label">Show Live Chat</span>
                <span id="liveChatUnreadBadge" class="live-chat-unread-badge" aria-live="polite" hidden></span>
            </button>
        `);
    }

    const launcher = document.getElementById('liveChatLauncher');
    const widget = document.getElementById('liveChatWidget');
    const messageList = document.getElementById('liveChatMessages');
    const status = document.getElementById('liveChatStatus');
    const input = document.getElementById('userChatInput');
    const sendButton = document.getElementById('sendChatButton');
    const launcherLabel = launcher && launcher.querySelector('.live-chat-launcher-label');
    let unreadBadge = document.getElementById('liveChatUnreadBadge');
    let refreshTimer = null;
    let unreadCountRequest = false;
    let loadingMessages = false;
    let messageLoadPromise = null;
    let sendingMessage = false;
    let persistentStatus = false;
    let messagesLoaded = false;

    if (!launcher || !widget || !messageList || !input || !sendButton) return;
    if (!unreadBadge) {
        unreadBadge = document.createElement('span');
        unreadBadge.id = 'liveChatUnreadBadge';
        unreadBadge.className = 'live-chat-unread-badge';
        unreadBadge.setAttribute('aria-live', 'polite');
        unreadBadge.hidden = true;
        launcher.appendChild(unreadBadge);
    }

    function getSessionToken() {
        return sessionStorage.getItem('appSessionToken') ||
            localStorage.getItem('appSessionToken') || '';
    }

    function isAmharicText(value) {
        return /[\u1200-\u137F]/.test(String(value || '')) || /\b(ሰላም|አማርኛ|በደህና|ጨዋታ|ድጋፍ|አጋዥ|ምን|እንዴት)\b/i.test(String(value || ''));
    }

    function getLocalizedStatus(message, fallback) {
        if (!message) return fallback;
        if (isAmharicText(message)) return message;
        const lower = String(message).toLowerCase();
        if (lower.includes('sign in')) return 'እባክዎ ለድጋፍ አጋዥ መግቢያዎን ያጠናቅቁ።';
        if (lower.includes('sending message')) return 'መልእክት በመላክ ላይ...';
        if (lower.includes('please sign in')) return 'እባክዎ ለድጋፍ አጋዥ ይግቡ።';
        if (lower.includes('message sent')) return 'መልእክት ተልኳል።';
        if (lower.includes('unable to contact')) return 'ለድጋፍ አጋዥ መገናኘት አልተቻለም።';
        return fallback;
    }

    function isLoggedIn() {
        return localStorage.getItem('isLoggedIn') === 'true' ||
            sessionStorage.getItem('isLoggedIn') === 'true';
    }

    function updateLauncherLanguage(language) {
        const selectedLanguage = language === 'am' ? 'am' :
            language === 'en' ? 'en' :
                (localStorage.getItem('selectedLanguage') || localStorage.getItem('siteLanguage')) === 'am' ? 'am' : 'en';
        const label = selectedLanguage === 'am' ? 'ቀጥታ ውይይት ክፈት' : 'Show Live Chat';
        if (launcherLabel) launcherLabel.textContent = label;
        launcher.setAttribute('aria-label', label);
        launcher.title = label;
    }

    function updateLauncherVisibility() {
        const pathname = window.location.pathname.toLowerCase();
        const isHomeDocument = ['/', '/index.html', '/home', '/home/', '/home/index.html'].includes(pathname);
        const currentRoute = String(window.location.hash.slice(1) || '/').replace(/^#/, '').toLowerCase();
        const activePage = String(document.body.dataset.page || '').toLowerCase();
        const isHomeRoute = isHomeDocument &&
            ['', '/', '/home', 'home'].includes(currentRoute) &&
            (!activePage || activePage === 'home');
        launcher.hidden = !isHomeRoute;
        if (!isHomeRoute && widget.style.display !== 'none') closeLiveChat();
    }

    function updateUnreadCount(count) {
        const unreadCount = Math.max(0, Number(count) || 0);
        unreadBadge.hidden = unreadCount === 0;
        unreadBadge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
        launcher.setAttribute('aria-label', unreadCount
            ? `የድጋፍ አጋዥን ይክፈቱ፣ ${unreadCount} ያልተነበቡ መልእክቶች`
            : 'የድጋፍ አጋዥን ክፈት');
        launcher.title = unreadCount
            ? `${unreadCount} ያልተነበቡ የድጋፍ አጋዥ መልእክት`
            : 'የድጋፍ አጋዥ';
    }

    async function refreshUnreadCount() {
        if (unreadCountRequest) return;
        if (!isLoggedIn() || !getSessionToken()) {
            updateUnreadCount(0);
            return;
        }
        if (widget.style.display !== 'none') {
            updateUnreadCount(0);
            return;
        }
        unreadCountRequest = true;
        try {
            const data = await request('/player/unread-count');
            updateUnreadCount(data.unreadCount);
        } catch (error) {
            console.error('Unable to refresh live chat unread count:', error.message);
        } finally {
            unreadCountRequest = false;
        }
    }

    function setStatus(message, isError, persist) {
        const localizedMessage = getLocalizedStatus(message, message || '');
        status.textContent = localizedMessage || '';
        status.classList.toggle('visible', Boolean(localizedMessage));
        status.classList.toggle('error', Boolean(localizedMessage) && Boolean(isError));
        status.classList.toggle('success', Boolean(localizedMessage) && !isError);
        persistentStatus = Boolean(localizedMessage) && Boolean(persist);
    }

    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, character => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[character]);
    }

    function formatTime(value) {
        const date = new Date(value);
        return Number.isNaN(date.getTime())
            ? ''
            : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    async function request(path, options) {
        const token = getSessionToken();
        if (!isLoggedIn() || !token) {
            throw new Error('Please sign in to chat with the Support Assistant.');
        }
        const response = await fetch(`/api/live-chat${path}`, {
            ...options,
            headers: {
                ...(options && options.headers),
                Authorization: `Bearer ${token}`
            }
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Unable to contact the Support Assistant right now.');
        }
        return data;
    }

    function renderMessages(messages) {
        if (!messages.length) {
            messageList.innerHTML = `
                <div class="live-chat-welcome">
                    <div class="welcome-icon">👋</div>
                    <h3>Welcome to Gobez Games Support Assistant!</h3>
                    <p>Send a message to the Support Assistant for help.</p>
                </div>
            `;
            messagesLoaded = true;
            return;
        }
        const shouldScrollToBottom = !messagesLoaded ||
            messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight < 48;
        messageList.innerHTML = messages.map(message => {
            const senderType = ['user', 'ai', 'admin'].includes(message.sender_type)
                ? message.sender_type
                : 'admin';
            const isUser = senderType === 'user';
            const senderName = isUser
                ? 'እርስዎ'
                : senderType === 'ai'
                    ? 'AI አጋዥ'
                    : message.username || 'የድጋፍ ቡድን';
            const initials = isUser ? 'እር' : senderType === 'ai' ? 'AI' : 'ድጋ';
            const verifiedSender = senderType === 'admin'
                ? '<span class="verified-check-badge" role="img" aria-label="Verified Root support" title="Verified Root support">✓</span>'
                : '';
            return `
                <div class="chat-message-item ${senderType}">
                    <div class="chat-message-avatar-small">${initials}</div>
                    <div class="chat-message-content-small">
                        <div class="chat-message-sender-small">${escapeHtml(senderName)}${verifiedSender}</div>
                        <div class="chat-message-bubble-small">${escapeHtml(message.message || '').replace(/\n/g, '<br>')}</div>
                        <div class="chat-message-time-small">${escapeHtml(formatTime(message.timestamp))}</div>
                    </div>
                </div>
            `;
        }).join('');
        messagesLoaded = true;
        if (shouldScrollToBottom) messageList.scrollTop = messageList.scrollHeight;
    }

    async function loadMessages(forceRefresh) {
        if (widget.style.display === 'none') return;
        if (loadingMessages) {
            await messageLoadPromise;
            if (forceRefresh && widget.style.display !== 'none') return loadMessages(false);
            return;
        }
        if (!isLoggedIn() || !getSessionToken()) {
            setStatus('Please sign in to chat with the Support Assistant.', true);
            input.disabled = true;
            sendButton.disabled = true;
            return;
        }
        loadingMessages = true;
        messageLoadPromise = (async () => {
            try {
                const data = await request('/player/messages');
                input.disabled = false;
                sendButton.disabled = sendingMessage;
                if (!persistentStatus) setStatus('');
                renderMessages(data.messages || []);
                updateUnreadCount(0);
            } catch (error) {
                setStatus(error.message, true);
            } finally {
                loadingMessages = false;
                messageLoadPromise = null;
            }
        })();
        return messageLoadPromise;
    }

    function openLiveChat() {
        widget.style.display = 'flex';
        widget.setAttribute('aria-hidden', 'false');
        launcher.setAttribute('aria-expanded', 'true');
        updateUnreadCount(0);
        setStatus('');
        loadMessages();
        if (refreshTimer) window.clearInterval(refreshTimer);
        refreshTimer = window.setInterval(loadMessages, 2000);
        input.focus();
    }

    function closeLiveChat() {
        widget.style.display = 'none';
        widget.setAttribute('aria-hidden', 'true');
        launcher.setAttribute('aria-expanded', 'false');
        setStatus('');
        if (refreshTimer) {
            window.clearInterval(refreshTimer);
            refreshTimer = null;
        }
        refreshUnreadCount();
    }

    async function sendMessage() {
        const message = input.value.trim();
        if (!message || sendButton.disabled || sendingMessage) return;
        sendingMessage = true;
        sendButton.disabled = true;
        setStatus('Sending message…');
        try {
            const result = await request('/player/messages', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message })
            });
            input.value = '';
            await loadMessages(true);
            if (result.notice) {
                setStatus(result.notice, false, true);
            } else if (result.assistantReplied) {
                setStatus('Message sent. The Support Assistant replied; a human operator can continue the conversation.', false, true);
            } else {
                setStatus('Message sent to the Support Assistant.', false, true);
            }
        } catch (error) {
            setStatus(error.message, true);
        } finally {
            sendingMessage = false;
            sendButton.disabled = !isLoggedIn() || !getSessionToken();
        }
    }

    launcher.addEventListener('click', openLiveChat);
    sendButton.addEventListener('click', sendMessage);
    document.addEventListener('click', event => {
        if (widget.style.display !== 'none' &&
            !widget.contains(event.target) &&
            !launcher.contains(event.target)) {
            closeLiveChat();
        }
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && widget.style.display !== 'none') {
            closeLiveChat();
        }
    });
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            sendMessage();
        }
    });
    window.addEventListener('hashchange', updateLauncherVisibility);
    window.addEventListener('popstate', updateLauncherVisibility);
    window.addEventListener('languageChanged', event => {
        updateLauncherLanguage(event.detail && event.detail.language);
    });
    window.addEventListener('focus', refreshUnreadCount);
    window.addEventListener('authStateChanged', event => {
        if (event.detail && event.detail.isLoggedIn) {
            if (widget.style.display !== 'none') loadMessages();
            else refreshUnreadCount();
        } else {
            updateUnreadCount(0);
        }
    });
    window.addEventListener('storage', event => {
        if (event.key === 'isLoggedIn' || event.key === 'appSessionToken') refreshUnreadCount();
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refreshUnreadCount();
    });
    if (window.MutationObserver) {
        const routeObserver = new MutationObserver(updateLauncherVisibility);
        routeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-page'] });
    }
    window.openLiveChat = openLiveChat;
    window.closeLiveChat = closeLiveChat;
    updateLauncherVisibility();
    updateLauncherLanguage();
    refreshUnreadCount();
    window.setInterval(refreshUnreadCount, 5000);
})();
