// Home Page JavaScript

console.log('🏠 Home page loaded');

// Game card slider variables
let currentCardIndex = 0;
let cardSliderInterval = null;
const cardSlideDelay = 3000; // 3 seconds

// Initialize home page
function initHomePage() {
    console.log('🏠 Initializing home page...');
    
    // Setup cycling slider for game cards (desktop only)
    if (window.innerWidth >= 769) {
        setupGameCardSlider();
    }
}

// Setup cycling slider for game cards
function setupGameCardSlider() {
    const gameGrid = document.querySelector('.game-grid');
    const gameCards = document.querySelectorAll('.game-card');
    
    if (!gameGrid || gameCards.length === 0) {
        console.warn('⚠️ Game grid or cards not found');
        return;
    }
    
    // Wrap cards in slider container
    const sliderWrapper = document.createElement('div');
    sliderWrapper.className = 'game-grid-slider';
    
    gameCards.forEach(card => {
        card.classList.add('game-card-slide');
        sliderWrapper.appendChild(card);
    });
    
    gameGrid.innerHTML = '';
    gameGrid.appendChild(sliderWrapper);
    
    // Start auto-cycling
    startCardSlider();
    
    // Pause on hover
    gameGrid.addEventListener('mouseenter', stopCardSlider);
    gameGrid.addEventListener('mouseleave', startCardSlider);
    
    console.log('✅ Game card slider initialized with', gameCards.length, 'cards');
}

// Start automatic card cycling
function startCardSlider() {
    cardSliderInterval = setInterval(() => {
        nextCardSlide();
    }, cardSlideDelay);
}

// Stop automatic card cycling
function stopCardSlider() {
    if (cardSliderInterval) {
        clearInterval(cardSliderInterval);
        cardSliderInterval = null;
    }
}

// Move to next card slide
function nextCardSlide() {
    const slider = document.querySelector('.game-grid-slider');
    const cards = document.querySelectorAll('.game-card-slide');
    
    if (!slider || cards.length === 0) return;
    
    // Move to next set of 3 cards
    currentCardIndex = (currentCardIndex + 1) % Math.ceil(cards.length / 3);
    
    // Calculate transform
    const translateX = -(currentCardIndex * 100);
    slider.style.transform = `translateX(${translateX}%)`;
    
    console.log('📸 Card slider moved to position', currentCardIndex);
}

// Initialize promotional slider
function initPromoSlider() {
    const slides = document.querySelectorAll('.promo-slide');
    const dots = document.querySelectorAll('.dot');
    
    if (slides.length === 0) return;
    
    // Start auto-slide
    startAutoSlide();
    
    // Add click handlers to CTA buttons
    const ctaButtons = document.querySelectorAll('.promo-cta');
    ctaButtons.forEach((button, index) => {
        button.addEventListener('click', () => {
            handlePromoCTA(index);
        });
    });
    
    console.log('🎠 Promotional slider initialized with', slides.length, 'slides');
}

// Start automatic sliding
function startAutoSlide() {
    slideInterval = setInterval(() => {
        nextSlide();
    }, slideDelay);
}

// Stop automatic sliding
function stopAutoSlide() {
    if (slideInterval) {
        clearInterval(slideInterval);
        slideInterval = null;
    }
}

// Go to next slide
function nextSlide() {
    const slides = document.querySelectorAll('.promo-slide');
    const dots = document.querySelectorAll('.dot');
    
    if (slides.length === 0) return;
    
    // Remove active class from current slide and dot
    slides[currentSlideIndex].classList.remove('active');
    dots[currentSlideIndex].classList.remove('active');
    
    // Move to next slide
    currentSlideIndex = (currentSlideIndex + 1) % slides.length;
    
    // Add active class to new slide and dot
    slides[currentSlideIndex].classList.add('active');
    dots[currentSlideIndex].classList.add('active');
}

// Go to specific slide
function currentPromoSlide(slideNumber) {
    const slides = document.querySelectorAll('.promo-slide');
    const dots = document.querySelectorAll('.dot');
    
    if (slides.length === 0 || slideNumber < 1 || slideNumber > slides.length) return;
    
    // Stop auto-slide temporarily
    stopAutoSlide();
    
    // Remove active class from current slide and dot
    slides[currentSlideIndex].classList.remove('active');
    dots[currentSlideIndex].classList.remove('active');
    
    // Set new slide index
    currentSlideIndex = slideNumber - 1;
    
    // Add active class to new slide and dot
    slides[currentSlideIndex].classList.add('active');
    dots[currentSlideIndex].classList.add('active');
    
    // Restart auto-slide after 2 seconds
    setTimeout(() => {
        startAutoSlide();
    }, 2000);
}

// Handle promotional CTA clicks
function handlePromoCTA(slideIndex) {
    console.log(`🎯 Promo CTA clicked for slide ${slideIndex + 1}`);
    
    switch(slideIndex) {
        case 0: // Mega Jackpot Weekend
            alert('🎰 MEGA JACKPOT WEEKEND!\n\nJoin our special weekend tournaments and win up to 1,000,000 ETB!\n\nClick OK to start playing!');
            // Could navigate to specific game or tournament page
            break;
            
        case 1: // New Bingo Rooms
            alert('🎱 NEW BINGO ROOMS!\n\nPremium bingo rooms are now open with bigger prizes and faster games!\n\nClick OK to join now!');
            // Could navigate to bingo page
            if (typeof router !== 'undefined') {
                router.navigate('/bingo');
            }
            break;
            
        case 2: // Daily Leaderboard
            alert('🏆 DAILY LEADERBOARD REWARDS!\n\nClimb the leaderboard and earn exclusive bonuses every day!\n\nClick OK to compete!');
            // Could navigate to leaderboard page
            if (typeof router !== 'undefined') {
                router.navigate('/leaderboard');
            }
            break;
            
        case 3: // Fast Keno
            alert('🎯 FAST KENO LIGHTNING ROUNDS!\n\nQuick games, instant wins - perfect for players on the go!\n\nClick OK to play fast!');
            // Could navigate to fast keno page
            if (typeof router !== 'undefined') {
                router.navigate('/fast-keno');
            }
            break;
            
        default:
            alert('🎮 Welcome!\n\nExplore our exciting games and win big prizes!');
    }
}

// Pause slider on hover
function pauseSliderOnHover() {
    const sliderContainer = document.querySelector('.promo-slider-container');
    if (sliderContainer) {
        sliderContainer.addEventListener('mouseenter', stopAutoSlide);
        sliderContainer.addEventListener('mouseleave', startAutoSlide);
    }
}

// Listen for page load event
window.addEventListener('pageLoaded', (e) => {
    if (e.detail.page === 'home') {
        initHomePage();
        // Add hover pause functionality
        setTimeout(pauseSliderOnHover, 100);
    }
});

// Export for global use
window.homePage = {
    init: initHomePage,
    nextSlide: nextSlide,
    currentSlide: currentPromoSlide
};

// Make currentPromoSlide globally available for onclick handlers
window.currentPromoSlide = currentPromoSlide;
