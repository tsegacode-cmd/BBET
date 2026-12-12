(function () {
    'use strict';

    const DEFAULT_STATUS = 'No file chosen, yet!';
    let generatedId = 0;

    function ensureInputId(input) {
        if (input.id) return input.id;
        let id;
        do {
            generatedId += 1;
            id = `app-file-upload-${generatedId}`;
        } while (document.getElementById(id));
        input.id = id;
        return id;
    }

    function createIcon() {
        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.setAttribute('class', 'app-file-upload-icon');
        icon.setAttribute('viewBox', '0 0 120 90');
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = '<path fill="currentColor" d="M91 39a25 25 0 0 0-39-21A31 31 0 0 0 3 43a22 22 0 0 0 9 42h78a24 24 0 0 0 1-46Z"></path><path fill="#fff" d="M67 68H53V48L43 58l-9-9 26-26 26 26-9 9-10-10v20Z"></path>';
        return icon;
    }

    function createControl(input) {
        const label = input.closest('label');
        const control = document.createElement(label ? 'span' : 'label');
        control.className = 'app-file-upload-control';
        if (input.dataset.paymentLogo !== undefined || input.closest('.manual-provider-logo-upload')) {
            control.classList.add('is-compact');
        }
        if (!label) control.htmlFor = ensureInputId(input);
        control.setAttribute('data-file-upload-control', '');

        const dropzone = document.createElement('span');
        dropzone.className = 'app-file-upload-dropzone';

        const status = document.createElement('span');
        status.className = 'app-file-upload-status';
        status.setAttribute('aria-live', 'polite');
        status.textContent = DEFAULT_STATUS;

        dropzone.append(createIcon(), status);

        const button = document.createElement('span');
        button.className = 'app-file-upload-button';
        button.textContent = 'Choose a file';

        control.append(dropzone, button);
        input.insertAdjacentElement('afterend', control);

        return { control, status };
    }

    function fileMatchesAccept(file, accept) {
        if (!accept) return true;
        const name = file.name.toLowerCase();
        const type = (file.type || '').toLowerCase();

        return accept.split(',').some(entry => {
            const rule = entry.trim().toLowerCase();
            if (!rule) return false;
            if (rule.startsWith('.')) return name.endsWith(rule);
            if (rule.endsWith('/*')) return type.startsWith(rule.slice(0, -1));
            return type === rule;
        });
    }

    function updateStatus(input, status) {
        const files = Array.from(input.files || []);
        status.textContent = files.length === 0
            ? DEFAULT_STATUS
            : files.length > 3
                ? `${files.length} files selected`
                : files.map(file => file.name).join(', ');
    }

    function enhanceInput(input) {
        if (input.dataset.fileUploadEnhanced === 'true' || input.hidden || input.type !== 'file') return;
        if (window.getComputedStyle(input).display === 'none') return;

        input.dataset.fileUploadEnhanced = 'true';
        input.classList.add('app-file-upload-input');

        const { control, status } = createControl(input);
        input.addEventListener('change', () => updateStatus(input, status));

        control.addEventListener('dragover', event => {
            if (input.disabled) return;
            event.preventDefault();
            control.classList.add('is-dragging');
        });
        control.addEventListener('dragleave', event => {
            if (!control.contains(event.relatedTarget)) {
                control.classList.remove('is-dragging');
            }
        });
        control.addEventListener('drop', event => {
            event.preventDefault();
            control.classList.remove('is-dragging');
            if (input.disabled) return;

            const droppedFiles = Array.from(event.dataTransfer.files || []);
            const acceptedFiles = droppedFiles.filter(file => fileMatchesAccept(file, input.accept));
            const files = input.multiple ? acceptedFiles : acceptedFiles.slice(0, 1);
            if (files.length === 0) {
                status.textContent = 'No supported files dropped. Choose a file type accepted here.';
                return;
            }

            try {
                const transfer = new DataTransfer();
                files.forEach(file => transfer.items.add(file));
                input.files = transfer.files;
                input.dispatchEvent(new Event('change', { bubbles: true }));
            } catch (error) {
                console.error('Could not attach dropped file:', error);
                status.textContent = 'Could not attach the dropped file. Please choose a file instead.';
            }
        });
    }

    function enhanceFileInputs(root) {
        if (root.matches && root.matches('input[type="file"]')) enhanceInput(root);
        if (root.querySelectorAll) {
            root.querySelectorAll('input[type="file"]').forEach(enhanceInput);
        }
    }

    function initialize() {
        enhanceFileInputs(document);
        const observer = new MutationObserver(records => {
            records.forEach(record => {
                record.addedNodes.forEach(node => {
                    if (node.nodeType === Node.ELEMENT_NODE) enhanceFileInputs(node);
                });
            });
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize, { once: true });
    } else {
        initialize();
    }
}());
