# Universal Compact Header Component

A constant, reusable header component for the entire website.

## Features

- ✅ Compact design (35px height on desktop, 50px on mobile)
- ✅ Dark navy background (#1a1d2e) with gold border (#FFD700)
- ✅ Fixed position - stays at top during scroll
- ✅ Responsive - adapts to mobile screens
- ✅ Active navigation state - highlights current page
- ✅ Authentication support - shows login/profile based on state
- ✅ Theme toggle - dark/light mode
- ✅ Mobile hamburger menu
- ✅ Wallet balance display for logged-in users

## Files

1. **universal-header.html** - The header HTML structure
2. **universal-header.js** - Header functionality (auth, navigation, theme)
3. **load-universal-header.js** - Loader script to include header in any page

## Usage

### Method 1: Auto-load (Recommended)

Add this single line to any page's `<head>` section:

```html
<script src="/components/load-universal-header.js"></script>
```

The header will automatically load and position itself at the top of the page.

### Method 2: Manual Include

For index.html or pages that need more control:

```html
<!-- In <head> -->
<link rel="stylesheet" href="/components/universal-header.css">

<!-- At the start of <body> -->
<div id="universal-header-container"></div>

<!-- Before </body> -->
<script src="/components/universal-header.js"></script>
<script>
    // Manually load header HTML
    fetch('/components/universal-header.html')
        .then(r => r.text())
        .then(html => {
            document.getElementById('universal-header-container').innerHTML = html;
        });
</script>
```

## Styling

The header automatically adds `padding-top` to the body to prevent content from being hidden under the fixed header:

- Desktop: 45px
- Mobile: 60px

## Navigation

Navigation links use hash routing:
- `/#/` - Home
- `/#/bingo` - Bingo
- `/#/keshkesh` - Keshkesh
- `/#/speed-bingo` - Speed Bingo
- `/#/spin-win` - Spin Win
- etc.

## Active State

The header automatically updates the active navigation link based on the current route. The active link has:
- Background: #FFD700 (gold)
- Text color: #000 (black)
- Font weight: 700 (bold)

## Authentication

The header detects login state from localStorage and shows:
- **Logged out**: Create Account + Login buttons
- **Logged in**: Theme toggle + Wallet balance + Profile button

## API

### JavaScript Functions

```javascript
// Update auth buttons (call after login/logout)
window.UniversalHeader.updateAuthButtons();

// Update active navigation (call after route change)
window.UniversalHeader.updateActiveNavigation();

// Toggle theme
window.toggleUniversalTheme();

// Show profile popup
window.showUniversalProfile();

// Toggle mobile menu
window.toggleUniversalMobileMenu();
```

### Events

The header listens to:
- `walletUpdated` - Updates wallet balance
- `storage` - Updates auth state
- `hashchange` - Updates active navigation
- `routeChanged` - Updates active navigation

## Mobile Responsive

On screens ≤768px:
- Logo size reduced
- Most navigation links hidden
- Hamburger menu button shown
- Mobile menu overlay available

## Customization

To customize colors, edit the inline styles in `universal-header.html`:

```css
background: #1a1d2e;  /* Header background */
border-bottom: 3px solid #FFD700;  /* Border color */
color: #FFD700;  /* Link color */
```

## Browser Support

- Chrome/Edge: ✅
- Firefox: ✅
- Safari: ✅
- Mobile browsers: ✅

## Notes

- The header is fixed position and always visible
- Z-index is set to 1000 to stay above most content
- Works with both direct page access and router-based navigation
- Compatible with existing authentication and wallet systems
