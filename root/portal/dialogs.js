/* Shared server-confirmation popups and in-page confirm/notice dialogs for
   the root portal, main app, and game pages. */

// Server confirmations arrive as a decorated popup: a type-coloured card with an
// icon, a heading, the message and a timed progress bar. One shared stack, so
// several confirmations in quick succession queue instead of overlapping.
const NOTIFICATION_STYLES = {
    success: { icon: '✓', title: 'Success' },
    error: { icon: '✕', title: 'Failed' },
    warning: { icon: '!', title: 'Warning' },
    info: { icon: 'i', title: 'Working' }
};

let dialogServerConfig = null;

async function loadDialogServerConfig() {
    if (dialogServerConfig) return dialogServerConfig;
    try {
        const response = await fetch('/api/dialog-config', { credentials: 'same-origin', cache: 'no-store' });
        const result = await response.json();
        if (response.ok && result.success && result.data) dialogServerConfig = result.data;
    } catch (error) {
        console.warn('Could not load server dialog configuration:', error);
    }
    return dialogServerConfig;
}

loadDialogServerConfig();

// Most callers prefix their message with a status emoji. The popup draws its
// own icon, so a leading status mark is stripped to avoid showing it twice.
// Only status marks are removed: a subject emoji such as the 💾 in "Backup
// created" carries meaning, so it stays.
const LEADING_MARK = /^\s*(?:✅|❌|⚠️?|ℹ️?|⛔|🔒|⏸|❗|💥)\s*/u;

function getNotificationStack() {
    let stack = document.getElementById('notificationStack');
    if (!stack) {
        stack = document.createElement('div');
        stack.id = 'notificationStack';
        stack.className = 'notification-stack';
        document.body.appendChild(stack);
    }
    return stack;
}

function showNotification(message, type = 'info') {
    const look = { ...(NOTIFICATION_STYLES[type] || NOTIFICATION_STYLES.info) };
    if (dialogServerConfig) {
        look.title = dialogServerConfig[`${type}Title`] || look.title;
    }
    const known = Object.prototype.hasOwnProperty.call(NOTIFICATION_STYLES, type);
    const text = String(message == null ? '' : message).replace(LEADING_MARK, '').trim() || 'Done';

    const notification = document.createElement('div');
    notification.className = `notification notification-${known ? type : 'info'}`;
    notification.setAttribute('role', type === 'error' || type === 'warning' ? 'alert' : 'status');
    notification.innerHTML = `
        <span class="notification-icon" aria-hidden="true">${look.icon}</span>
        <div class="notification-body">
            <div class="notification-title">${look.title}</div>
            <div class="notification-message"></div>
        </div>
        <button type="button" class="notification-close" aria-label="Dismiss">&times;</button>
        <span class="notification-bar" aria-hidden="true"></span>
    `;
    notification.querySelector('.notification-message').textContent = text;

    let dismissed = false;
    let timer = null;
    const dismiss = () => {
        if (dismissed) return;
        dismissed = true;
        if (timer) clearTimeout(timer);
        notification.classList.add('notification-hide');
        // Removed after the exit transition; guarded because a stack re-render
        // may already have taken it.
        setTimeout(() => notification.remove(), 260);
    };

    notification.querySelector('.notification-close').addEventListener('click', dismiss);
    // Hovering pauses the countdown so a long message can be read.
    notification.addEventListener('mouseenter', () => {
        if (timer) clearTimeout(timer);
        notification.classList.add('notification-paused');
    });
    notification.addEventListener('mouseleave', () => {
        if (dismissed) return;
        notification.classList.remove('notification-paused');
        const duration = Number(dialogServerConfig && dialogServerConfig.notificationDurationMs) || 3000;
        timer = setTimeout(dismiss, duration);
    });

    const stack = getNotificationStack();
    stack.appendChild(notification);
    // Keep the stack short so a burst of confirmations cannot fill the screen.
    while (stack.children.length > 4) stack.firstElementChild.remove();

    timer = setTimeout(dismiss, 3000);
    return notification;
}


/* ============================================================================
   In-page confirm and notice popups, replacing the browser's native
   confirm()/alert() dialogs ("localhost:3000 says ...").
   ========================================================================= */

const DIALOG_STYLES = {
    danger: { icon: '!', title: 'Are you sure?' },
    warning: { icon: '!', title: 'Please confirm' },
    info: { icon: 'i', title: 'Please confirm' },
    primary: { icon: 'i', title: 'Please confirm' },
    notice: { icon: 'i', title: 'Notice' },
    input: { icon: 'i', title: 'Enter a value' }
};

// Renders a message as safe DOM. Blank lines become paragraph breaks, and lines
// starting with "- " or "• " become bullet items, so the multi-line confirm
// messages keep their shape. Never interpolated as HTML.
function fillDialogLines(target, message) {
    target.textContent = '';
    String(message == null ? '' : message).split('\n').forEach(raw => {
        const line = raw.trim();
        if (!line) return;
        const bullet = line.match(/^[-•*]\s+(.*)$/);
        const el = document.createElement('div');
        el.className = bullet ? 'dialog-line dialog-bullet' : 'dialog-line';
        el.textContent = bullet ? bullet[1] : line;
        target.appendChild(el);
    });
}

// A single shared dialog: a second request while one is open resolves the first
// as cancelled rather than stacking two modals on top of each other.
let activeDialog = null;

function openDialog(kind, message, opts) {
    const look = DIALOG_STYLES[kind] || DIALOG_STYLES.info;
    const options = opts || {};
    if (dialogServerConfig) {
        const kindTitleKey = kind === 'notice' ? 'noticeTitle'
            : kind === 'danger' ? 'confirmTitle'
                : kind === 'warning' ? 'warningTitle'
                    : kind === 'primary' ? 'successTitle' : 'confirmTitle';
        options.title = options.title || dialogServerConfig[kindTitleKey] || look.title;
        options.cancelLabel = options.cancelLabel || dialogServerConfig.cancelLabel || 'Cancel';
        options.confirmLabel = options.confirmLabel || (
            kind === 'danger' ? dialogServerConfig.deleteLabel
                : dialogServerConfig.confirmLabel
        ) || (kind === 'danger' ? 'Delete' : 'Confirm');
        if (kind === 'notice') options.cancelLabel = options.cancelLabel || dialogServerConfig.closeLabel || 'Close';
    }

    if (activeDialog) activeDialog.settle(activeDialog.cancelValue);

    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = `dialog-overlay dialog-${kind}`;
        overlay.innerHTML = `
            <div class="dialog-card" role="${kind === 'danger' ? 'alertdialog' : 'dialog'}" aria-modal="true">
                <span class="dialog-icon" aria-hidden="true">${look.icon}</span>
                <div class="dialog-body">
                    <div class="dialog-title"></div>
                    <div class="dialog-message"></div>
                </div>
                <div class="dialog-actions"></div>
            </div>
        `;
        overlay.querySelector('.dialog-title').textContent = options.title || look.title;
        // The dialog draws its own icon, so a leading status mark is stripped.
        fillDialogLines(overlay.querySelector('.dialog-message'),
            String(message == null ? '' : message).replace(LEADING_MARK, ''));

        let inputElement = null;
        if (kind === 'input') {
            const inputOptions = options.input || {};
            inputElement = document.createElement(inputOptions.multiline ? 'textarea' : 'input');
            inputElement.className = 'dialog-input';
            inputElement.setAttribute('aria-label', inputOptions.label || options.title || look.title);
            if (inputOptions.multiline) {
                inputElement.rows = Number(inputOptions.rows) || 3;
            } else {
                inputElement.type = inputOptions.type || 'text';
            }
            inputElement.placeholder = inputOptions.placeholder || '';
            inputElement.value = inputOptions.value == null ? '' : String(inputOptions.value);
            overlay.querySelector('.dialog-body').appendChild(inputElement);
        }

        const actions = overlay.querySelector('.dialog-actions');
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'dialog-btn dialog-btn-cancel';
        cancelBtn.textContent = options.cancelLabel || 'Cancel';
        actions.appendChild(cancelBtn);

        let confirmBtn = null;
        if (kind !== 'notice') {
            confirmBtn = document.createElement('button');
            confirmBtn.type = 'button';
            confirmBtn.className = 'dialog-btn dialog-btn-confirm';
            confirmBtn.textContent = options.confirmLabel || (kind === 'danger' ? 'Delete' : 'Confirm');
            actions.appendChild(confirmBtn);
        }

        const prevFocus = document.activeElement;
        let done = false;
        const cancelValue = kind === 'input' ? null : false;
        const confirmValue = () => inputElement ? inputElement.value : true;
        const settle = value => {
            if (done) return;
            done = true;
            overlay.classList.add('dialog-hide');
            setTimeout(() => overlay.remove(), 180);
            document.removeEventListener('keydown', onKey, true);
            if (activeDialog && activeDialog.overlay === overlay) activeDialog = null;
            if (prevFocus && prevFocus.focus) prevFocus.focus();
            resolve(value);
        };
        const onKey = e => {
            if (e.key === 'Escape') { e.preventDefault(); settle(cancelValue); }
            else if (e.key === 'Enter' && confirmBtn && e.target.tagName !== 'TEXTAREA') {
                e.preventDefault();
                settle(confirmValue());
            }
        };

        cancelBtn.addEventListener('click', () => settle(cancelValue));
        if (confirmBtn) confirmBtn.addEventListener('click', () => settle(confirmValue()));
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) settle(cancelValue); });
        document.addEventListener('keydown', onKey, true);

        document.body.appendChild(overlay);
        activeDialog = { overlay, settle, cancelValue };

        // Focus is on the safe option, so a stray Enter or Space cannot confirm
        // a destructive action.
        (inputElement || cancelBtn).focus();
    });
}

// Replaces the native confirm(). Resolves true when the user confirms.
function confirmAction(message, opts) {
    return openDialog((opts && opts.kind) || 'danger', message, opts);
}

// Replaces the native alertAction(). Resolves when the user dismisses it.
// A short first line is lifted into the heading, which reads better than
// repeating it in the body: "Security Logs" becomes the title of a dialog whose
// body is the detail underneath.
function alertAction(message, opts) {
    const options = Object.assign({ cancelLabel: 'Close' }, opts || {});
    let text = String(message == null ? '' : message).replace(LEADING_MARK, '').trim();

    if (!options.title) {
        const nl = text.indexOf('\n');
        const first = nl === -1 ? text : text.slice(0, nl).trim();
        if (nl !== -1 && first && first.length <= 40) {
            options.title = first;
            text = text.slice(nl + 1).trim();
        }
    }
    if (!text) text = 'Done';
    return openDialog('notice', text, options);
}

function promptAction(message, opts) {
    const options = Object.assign({
        title: 'Enter a value',
        cancelLabel: 'Cancel',
        confirmLabel: 'Continue'
    }, opts || {});
    return openDialog('input', message, options);
}

function showInsufficientBalancePopup(message) {
    return openDialog('warning', message || 'Your wallet balance is not enough to complete this game action.', {
        title: 'Insufficient balance',
        cancelLabel: 'Close',
        confirmLabel: 'Add funds'
    }).then(addFunds => {
        if (addFunds) window.location.assign('/user-profile.html?tab=deposit');
        return addFunds;
    });
}

// Exposed on window so inline onclick handlers in the generated HTML can use them.
window.showNotification = showNotification;
window.confirmAction = confirmAction;
window.alertAction = alertAction;
window.promptAction = promptAction;
window.showInsufficientBalancePopup = showInsufficientBalancePopup;
