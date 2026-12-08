// Universal Header Loader
// Dynamically loads the universal header into any page

(function() {
    'use strict';
    
    // Load header HTML
    async function loadUniversalHeader() {
        try {
            // Determine the correct path to components folder
            const basePath = getBasePath();
            const headerPath = `${basePath}components/universal-header.html`;
            
            console.log('📦 Loading Universal Header from:', headerPath);
            
            const response = await fetch(headerPath);
            if (!response.ok) {
                throw new Error(`Failed to load header: ${response.status}`);
            }
            
            const headerHTML = await response.text();
            
            // Insert header at the beginning of body
            const headerContainer = document.createElement('div');
            headerContainer.id = 'universal-header-container';
            headerContainer.innerHTML = headerHTML;
            
            // Insert as first child of body
            if (document.body.firstChild) {
                document.body.insertBefore(headerContainer, document.body.firstChild);
            } else {
                document.body.appendChild(headerContainer);
            }
            
            console.log('✅ Universal Header loaded successfully');
            
            // Load header JavaScript
            loadHeaderScript(basePath);
            loadSiteSettingsScript(basePath);
            
        } catch (error) {
            console.error('❌ Error loading Universal Header:', error);
        }
    }
    
    function loadHeaderScript(basePath) {
        const script = document.createElement('script');
        script.src = `${basePath}components/universal-header.js?v=20261112183000`;
        script.onload = () => console.log('✅ Universal Header script loaded');
        script.onerror = () => console.error('❌ Failed to load Universal Header script');
        document.head.appendChild(script);
    }

    function loadSiteSettingsScript(basePath) {
        const script = document.createElement('script');
        script.src = `${basePath}public/js/site-settings.js?v=20261204-country-flag-ui-2`;
        script.onerror = () => console.error('❌ Failed to load site settings script');
        document.head.appendChild(script);
    }
    
    function getBasePath() {
        // Get the current path
        const path = window.location.pathname;
        
        // If we're in the root or index.html
        if (path === '/' || path.endsWith('index.html') && !path.includes('/pages/')) {
            return '/';
        }
        
        // Count how many levels deep we are
        const depth = (path.match(/\//g) || []).length - 1;
        
        // If we're in pages/game/
        if (path.includes('/pages/') && !path.includes('/select/') && !path.includes('/play/')) {
            return '../../';
        }
        
        // If we're in pages/game/select/ or pages/game/play/
        if (path.includes('/select/') || path.includes('/play/')) {
            return '../../../';
        }
        
        // Default to root
        return '/';
    }
    
    // Auto-load when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', loadUniversalHeader);
    } else {
        loadUniversalHeader();
    }
    
})();
