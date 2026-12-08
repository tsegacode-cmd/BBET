// Loading Animation Script for Gobez Games
// Theme-aware loading screen that matches the webapp theme

(function() {
    'use strict';

    // Theme-aware color definitions (match main.css variables)
    const themeColors = {
        dark: {
            bgStart: '#0B1020',
            bgMid: '#0a0f1e',
            bgEnd: '#0B1020',
            textPrimary: '#ffffff',
            textAccent: '#FFD700',
            textMuted: '#b0b0b0',
            borderAccent: '#FFD700',
            accentPrimary: '#FFD700',
            accentSecondary: '#00CED1',
            particleColor: '#FFD700',
            progressBg: 'rgba(255, 255, 255, 0.1)',
            progressGradient: 'linear-gradient(90deg, #FFD700, #00CED1, #FFD700)',
            logoShadow: 'rgba(255, 165, 0, 0.5)',
        },
        light: {
            bgStart: '#e8e8e8',
            bgMid: '#f0f0f0',
            bgEnd: '#e8e8e8',
            textPrimary: '#000000',
            textAccent: '#0d7a3f',
            textMuted: '#666666',
            borderAccent: '#0d7a3f',
            accentPrimary: '#0d7a3f',
            accentSecondary: '#0f8f4a',
            particleColor: '#0d7a3f',
            progressBg: 'rgba(0, 0, 0, 0.1)',
            progressGradient: 'linear-gradient(90deg, #0d7a3f, #0f8f4a, #0d7a3f)',
            logoShadow: 'rgba(13, 122, 63, 0.5)',
        }
    };

    function getThemeColors() {
        const preset = window.siteThemePresets &&
            window.siteThemePresets.resolve(document.documentElement.dataset.themePalette);
        if (!preset) {
            const isLight = document.documentElement.getAttribute('data-theme') === 'light' ||
                document.body.getAttribute('data-theme') === 'light';
            return isLight ? themeColors.light : themeColors.dark;
        }

        const toRgba = (hex, alpha) => {
            const value = hex.replace('#', '');
            const color = value.length === 3
                ? value.split('').map(channel => channel + channel).join('')
                : value;
            const number = parseInt(color, 16);
            return `rgba(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255}, ${alpha})`;
        };

        return {
            bgStart: preset.pageBg,
            bgMid: preset.scheme === 'light' ? '#ffffff' : preset.shellDeep,
            bgEnd: preset.pageBg,
            textPrimary: preset.pageText,
            textAccent: preset.accent,
            textMuted: preset.pageMuted,
            borderAccent: preset.accent,
            accentPrimary: preset.accent,
            accentSecondary: preset.shellDeep,
            particleColor: preset.accent,
            progressBg: toRgba(preset.pageText, 0.14),
            progressGradient: `linear-gradient(90deg, ${preset.accent}, ${preset.shellDeep}, ${preset.accent})`,
            logoShadow: toRgba(preset.accent, 0.4),
        };
    }

    function generateParticles(colors) {
        let particles = '';
        const positions = [10, 20, 30, 40, 50, 60, 70, 80, 90];
        positions.forEach((pos, index) => {
            particles += `<div style="
                position: absolute;
                width: 4px;
                height: 4px;
                background: ${colors.particleColor};
                border-radius: 50%;
                left: ${pos}%;
                animation: floatParticle 3s ease-in-out infinite ${index * 0.5}s;
            "></div>`;
        });
        return particles;
    }

    // Create loading screen HTML
    function createLoadingHTML() {
        const c = getThemeColors();
        return `
            <div id="gobez-loading-screen" style="
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: radial-gradient(ellipse at center, ${c.bgMid} 0%, ${c.bgStart} 58%, ${c.bgEnd} 100%);
                display: flex;
                flex-direction: column;
                justify-content: center;
                align-items: center;
                z-index: 99999;
                transition: opacity 0.5s ease, visibility 0.5s ease;
                color: ${c.textPrimary};
            ">
                <!-- Floating Particles -->
                ${generateParticles(c)}

                <!-- Logo Container -->
                <div class="gobez-loading-logo-wrap" style="position: relative; animation: fadeInScale 1s ease-out;">
                    <!-- Logo Image -->
                    <img class="gobez-loading-logo" src="/media/logo22.png" alt="Gobez Games" style="
                        width: 300px;
                        max-width: 76vw;
                        height: auto;
                        animation: logoShakeZoom 1.8s ease-in-out infinite;
                        filter: drop-shadow(0 0 24px ${c.logoShadow}) drop-shadow(0 0 54px ${c.logoShadow});
                    " onerror="this.style.display='none'">
                </div>

                <!-- Progress Bar -->
                <div style="
                    width: 300px;
                    max-width: 76vw;
                    height: 6px;
                    background: ${c.progressBg};
                    border-radius: 10px;
                    margin-top: 30px;
                    overflow: hidden;
                    animation: fadeInUp 1s ease-out 0.5s both;
                ">
                    <div id="gobez-progress-bar" style="
                        height: 100%;
                        width: 0%;
                        background: ${c.progressGradient};
                        background-size: 200% 100%;
                        border-radius: 10px;
                        animation: progressLoad 2s ease-out forwards, shimmerBar 1.5s linear infinite;
                    "></div>
                </div>
            </div>
        `;
    }

    // Add CSS animations
    const loadingCSS = `
        <style id="gobez-loading-styles">
            @keyframes fadeInScale {
                from { opacity: 0; transform: scale(0.5); }
                to { opacity: 1; transform: scale(1); }
            }

            @keyframes logoShakeZoom {
                0%, 100% { transform: scale(1) rotate(0deg); }
                18% { transform: scale(1.04) rotate(-2deg); }
                36% { transform: scale(1.08) rotate(2deg); }
                54% { transform: scale(1.04) rotate(-1deg); }
                72% { transform: scale(1.06) rotate(1deg); }
            }

            @keyframes fadeInUp {
                from { opacity: 0; transform: translateY(20px); }
                to { opacity: 1; transform: translateY(0); }
            }

            @keyframes blinkDot {
                0%, 20%, 50%, 80%, 100% { opacity: 1; }
                40%, 60% { opacity: 0.3; }
            }

            @keyframes progressLoad {
                from { width: 0%; }
                to { width: 100%; }
            }

            @keyframes shimmerBar {
                0% { background-position: 0% 0%; }
                100% { background-position: 200% 0%; }
            }

            @keyframes floatParticle {
                0% { opacity: 0; transform: translateY(100vh); }
                50% { opacity: 1; }
                100% { opacity: 0; transform: translateY(-100px); }
            }

            #gobez-loading-screen.hidden {
                opacity: 0;
                visibility: hidden;
            }

            @media (max-width: 768px) {
                #gobez-loading-screen img {
                    width: 240px !important;
                }
                #gobez-loading-screen .gobez-loading-logo {
                    width: 240px !important;
                    max-width: 76vw;
                }
            }
            @media (prefers-reduced-motion: reduce) {
                #gobez-loading-screen .gobez-loading-logo { animation: none !important; }
            }
        </style>
    `;

    // Initialize loading screen
    function initLoadingScreen() {
        if (document.getElementById('gobez-loading-screen')) return;

        // Add CSS
        if (!document.getElementById('gobez-loading-styles')) {
            document.head.insertAdjacentHTML('beforeend', loadingCSS);
        }
        
        // Add loading screen to body
        document.body.insertAdjacentHTML('afterbegin', createLoadingHTML());
        
        // Hide loading screen after page loads
        window.addEventListener('load', hideLoadingScreen);
        
        // Fallback: Hide after 5 seconds max
        setTimeout(hideLoadingScreen, 5000);
    }

    // Hide loading screen
    function hideLoadingScreen() {
        const loadingScreen = document.getElementById('gobez-loading-screen');
        if (loadingScreen && !loadingScreen.classList.contains('hidden')) {
            setTimeout(function() {
                loadingScreen.classList.add('hidden');
                
                // Remove from DOM after transition
                setTimeout(function() {
                    loadingScreen.remove();
                    // Remove styles
                    const styles = document.getElementById('gobez-loading-styles');
                    if (styles) styles.remove();
                }, 500);
            }, 2000); // Show for 2 seconds minimum
        }
    }

    // Auto-initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initLoadingScreen);
    } else {
        initLoadingScreen();
    }

    // Export for manual control
    window.GobezLoading = {
        show: initLoadingScreen,
        hide: hideLoadingScreen
    };

})();

console.log('🎮 Gobez Games Loading Animation Initialized');
