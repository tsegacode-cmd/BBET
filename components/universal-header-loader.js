// Universal Header Loader
(function() {
    // Load the universal header
    fetch('/components/universal-header-nav.html')
        .then(response => response.text())
        .then(html => {
            // Insert header at the beginning of body
            document.body.insertAdjacentHTML('afterbegin', html);
            
            // Initialize auth buttons after header is loaded
            if (typeof initializeAuthButtons === 'function') {
                initializeAuthButtons();
            }
        })
        .catch(error => {
            console.error('Error loading universal header:', error);
        });
})();
