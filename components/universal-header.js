// Universal Header Component JavaScript
// Handles authentication, theme toggle, and navigation

(function() {
    'use strict';
    
    // Initialize header when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initUniversalHeader);
    } else {
        initUniversalHeader();
    }
    
    function initUniversalHeader() {
        console.log('🎯 Initializing Universal Header');
        updateAuthButtons();
        updateActiveNavigation();
        waitForDropdowns();
        waitForNavLinks();
        
        // Listen for auth changes
        window.addEventListener('walletUpdated', updateAuthButtons);
        window.addEventListener('storage', updateAuthButtons);
        window.addEventListener('hashchange', updateActiveNavigation);
        // Listen for router navigation
        window.addEventListener('routeChanged', updateActiveNavigation);
    }
    
    function waitForNavLinks(attempts = 0) {
        const navLinks = document.querySelectorAll('.nav-link[data-route], .mobile-menu-list a[data-route], .mobile-bottom-nav-item[data-route]');
        
        if (navLinks.length > 0) {
            console.log('✅ Navigation links found, attaching handlers to', navLinks.length, 'links');
            attachNavHandlers(navLinks);
            return;
        }
        
        if (attempts >= 30) {
            console.warn('⚠️ Navigation links not found after 30 attempts');
            return;
        }
        
        // Retry after 100ms
        setTimeout(() => waitForNavLinks(attempts + 1), 100);
    }
    
    function attachNavHandlers(navLinks) {
        navLinks.forEach(link => {
            // Avoid double-attaching
            if (link.dataset.navHandlerAttached) return;
            link.dataset.navHandlerAttached = 'true';
            
            link.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();
                
                const route = this.getAttribute('data-route');
                console.log('🔗 Navigation clicked:', route);
                
                // Close mobile menu if open
                const mobileMenu = document.getElementById('mobileMenuOverlay');
                if (mobileMenu) {
                    mobileMenu.style.display = 'none';
                    // Also reset hamburger button
                    const hamburgerBtn = document.querySelector('.hamburger-menu-btn');
                    if (hamburgerBtn) {
                        hamburgerBtn.classList.remove('active');
                    }
                    document.body.style.overflow = '';
                }
                
                // Update active states
                updateActiveNavigation();
                
                // Use router to navigate
                if (window.router) {
                    window.router.navigate(route, true);
                } else {
                    window.location.hash = route;
                }
                
                return false;
            });
        });
    }
    
    function updateAuthButtons() {
        const authContainer = document.getElementById('authButtonsContainer');
        if (!authContainer) return;
        
        const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        
        if (isLoggedIn && currentUser.username) {
            authContainer.innerHTML = `
                <div style="display: flex; align-items: center; gap: 2px; padding: 2px 4px; background: rgba(255, 215, 0, 0.1); border: 1px solid rgba(255, 215, 0, 0.3); border-radius: 8px; height: 16px; min-width: 80px; max-width: 80px; width: 80px;">
                    <span style="color: #FFD700; font-weight: 600; font-size: 0.4rem; text-transform: uppercase; letter-spacing: 0.1px; flex-shrink: 0;">BAL</span>
                    <span id="walletDisplay" style="color: #fff; font-weight: 700; font-size: 0.45rem; flex: 1; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; display: block;">${(currentUser.balance || 0).toLocaleString()}</span>
                </div>
                <button onclick="if(window.profileManager) window.profileManager.showProfilePopup()" style="padding: 2px 5px; border-radius: 8px; font-size: 0.45rem; font-weight: 700; border: none; background: linear-gradient(135deg, #FFD700, #FFA500); color: #000; cursor: pointer; white-space: nowrap; height: 16px; text-transform: uppercase; letter-spacing: 0.1px; display: flex; align-items: center; gap: 2px; min-width: 60px;">
                    <span style="width: 11px; height: 11px; border-radius: 50%; background: #000; color: #FFD700; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 0.45rem; flex-shrink: 0;">${currentUser.username.charAt(0).toUpperCase()}</span>
                    <span style="max-width: 45px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${currentUser.username}</span>
                </button>
            `;
        } else {
            authContainer.innerHTML = `
                <button id="createAccountBtn" onclick="if(window.authSystem) window.authSystem.showSignup()" style="padding: 2px 5px; border-radius: 8px; font-size: 0.45rem; font-weight: 700; border: none; background: #FFD700; color: #000; cursor: pointer; white-space: nowrap; height: 16px; text-transform: uppercase; letter-spacing: 0.1px;">SIGN UP</button>
                <button id="loginBtn" onclick="if(window.authSystem) window.authSystem.showLogin()" style="padding: 2px 5px; border-radius: 8px; font-size: 0.45rem; font-weight: 600; border: 1px solid rgba(255, 255, 255, 0.3); background: rgba(0, 0, 0, 0.2); color: #ffffff; cursor: pointer; white-space: nowrap; height: 16px; text-transform: uppercase; letter-spacing: 0.1px;">LOGIN</button>
            `;
        }
        
        // Update theme icon based on current theme
        updateThemeIcon();
    }
    
    function updateActiveNavigation() {
        const currentHash = window.location.hash.slice(1) || '/';
        
        // Remove active class from all nav links
        document.querySelectorAll('.nav-link').forEach(link => {
            link.classList.remove('active');
            link.style.background = 'transparent';
            link.style.color = '#FFD700';
            link.style.fontWeight = 'normal';
        });
        
        // Add active class to current route
        const activeLink = document.querySelector(`.nav-link[data-route="${currentHash}"]`);
        if (activeLink) {
            activeLink.classList.add('active');
            activeLink.style.background = '#FFD700';
            activeLink.style.color = '#000';
            activeLink.style.fontWeight = '700';
        }
        
        // Also sync bottom navigation
        syncBottomNavigation(currentHash);
    }
    
    function syncBottomNavigation(route) {
        const bottomNavItems = document.querySelectorAll('.mobile-bottom-nav-item');
        bottomNavItems.forEach(item => {
            item.classList.remove('active');
            if (item.getAttribute('data-route') === route) {
                item.classList.add('active');
            }
        });
    }
    
    function updateThemeIcon() {
        const theme = document.documentElement.getAttribute('data-theme') || 'dark';
        const themeIcon = document.getElementById('themeIcon');
        const themeText = document.getElementById('themeText');
        const themeToggle = document.getElementById('themeToggle');
        
        if (themeIcon && themeText) {
            if (theme === 'dark') {
                themeIcon.textContent = '🌙';
                themeText.textContent = 'Light';
                if (themeToggle) {
                    themeToggle.style.setProperty('background', '#000000', 'important');
                    themeToggle.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.3)', 'important');
                    themeToggle.style.setProperty('color', 'white', 'important');
                }
            } else {
                themeIcon.textContent = '☀️';
                themeText.textContent = 'Dark';
                if (themeToggle) {
                    themeToggle.style.setProperty('background', '#ffffff', 'important');
                    themeToggle.style.setProperty('border', '2px solid #2e7d32', 'important');
                    themeToggle.style.setProperty('color', '#1b5e20', 'important');
                }
            }
        }
    }
    
    // Global functions
    window.toggleUniversalTheme = function() {
        if (window.themeSystem) {
            window.themeSystem.toggleTheme();
        } else {
            // Fallback if themeSystem not loaded yet
            const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
            const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
            
            document.documentElement.setAttribute('data-theme', newTheme);
            if (window.siteThemePresets && window.siteThemePresets.saveTheme) {
                window.siteThemePresets.saveTheme(newTheme === 'light' ? 'pure-white' : 'dark-blue');
            } else {
                localStorage.setItem('gobezTheme:player-site', newTheme === 'light' ? 'pure-white' : 'dark-blue');
                localStorage.setItem('gobezColorScheme:player-site', newTheme);
            }
            
            updateThemeIcon();
            
            // Trigger theme change event
            window.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme: newTheme } }));
        }
    };
    
    window.showUniversalProfile = function() {
        if (window.profileManager && typeof window.profileManager.showProfilePopup === 'function') {
            window.profileManager.showProfilePopup();
        } else {
            console.log('Profile manager not available');
        }
    };
    
    window.toggleUniversalMobileMenu = function() {
        const overlay = document.getElementById('mobileMenuOverlay');
        if (overlay) {
            overlay.style.display = overlay.style.display === 'none' ? 'flex' : 'none';
        }
    };

    window.toggleMobileMenu = function() {
        console.log('🍔 toggleMobileMenu called');
        const overlay = document.getElementById('mobileMenuOverlay');
        const hamburgerBtn = document.querySelector('.hamburger-menu-btn');
        console.log('🍔 Overlay found:', !!overlay, 'Hamburger btn found:', !!hamburgerBtn);
        if (overlay) {
            const isOpen = overlay.style.display === 'flex';
            console.log('🍔 Is open:', isOpen, 'current display:', overlay.style.display);
            overlay.style.display = isOpen ? 'none' : 'flex';
            console.log('🍔 New display:', overlay.style.display);
            if (hamburgerBtn) {
                hamburgerBtn.classList.toggle('active', !isOpen);
            }
            // Prevent body scroll when menu is open
            document.body.style.overflow = isOpen ? '' : 'hidden';
        } else {
            console.error('🍔 mobileMenuOverlay NOT FOUND!');
        }
    };
    
// Export for external use
    window.UniversalHeader = {
        updateAuthButtons,
        updateActiveNavigation,
        updateThemeIcon,
        syncBottomNavigation
    };
    
    // ============ DROPDOWN MENU FUNCTIONALITY ============
    function waitForDropdowns(attempts = 0) {
        const dropdowns = document.querySelectorAll('.nav-dropdown');
        
        if (dropdowns.length > 0) {
            console.log('✅ Dropdown elements found, initializing...');
            initDropdowns();
            return;
        }
        
        if (attempts >= 20) {
            console.warn('⚠️ Dropdown elements not found after 20 attempts');
            return;
        }
        
        // Retry after 100ms
        setTimeout(() => waitForDropdowns(attempts + 1), 100);
    }
    
    function initDropdowns() {
        const dropdowns = document.querySelectorAll('.nav-dropdown');
        
        dropdowns.forEach(dropdown => {
            const toggle = dropdown.querySelector('.dropdown-toggle');
            const menu = dropdown.querySelector('.dropdown-menu');
            
            if (toggle && menu) {
                // Click to toggle
                toggle.addEventListener('click', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    
                    // Close other dropdowns
                    document.querySelectorAll('.dropdown-menu').forEach(m => {
                        if (m !== menu) m.style.display = 'none';
                    });
                    
                    // Toggle current
                    menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
                });
                
                // Close on click outside
                document.addEventListener('click', function(e) {
                    if (!dropdown.contains(e.target)) {
                        menu.style.display = 'none';
                    }
                });
                
                // Close on escape key
                document.addEventListener('keydown', function(e) {
                    if (e.key === 'Escape') {
                        menu.style.display = 'none';
                    }
                });
            }
        });
    }

})();
