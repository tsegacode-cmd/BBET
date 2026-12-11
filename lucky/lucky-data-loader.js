// Lucky Data Loader - Loads equipment and prizes from database
console.log('🍀 Lucky Data Loader initialized');

// Load equipment from database
async function loadEquipmentFromDatabase() {
    try {
        const response = await fetch('/api/lucky.php?action=get_equipment');
        const data = await response.json();
        
        if (data.success && data.data) {
            // Filter only visible and enabled items
            const activeEquipment = data.data.filter(item => {
                const isVisible = item.visible == 1;
                const isEnabled = item.enabled == 1;
                const isScheduled = item.scheduled_date && new Date(item.scheduled_date) > new Date();
                
                // Show if visible, enabled, and either not scheduled or schedule date has passed
                return isVisible && isEnabled && !isScheduled;
            });
            
            console.log('✅ Loaded equipment from database:', activeEquipment.length);
            return activeEquipment;
        }
    } catch (error) {
        console.error('❌ Error loading equipment:', error);
    }
    
    // Fallback to localStorage
    return JSON.parse(localStorage.getItem('equipmentLuckyItems') || '[]');
}

// Load prizes from database
async function loadPrizesFromDatabase() {
    try {
        const response = await fetch('/api/lucky.php?action=get_prizes');
        const data = await response.json();
        
        if (data.success && data.data) {
            // Filter only visible and enabled items
            const activePrizes = data.data.filter(item => {
                const isVisible = item.visible == 1;
                const isEnabled = item.enabled == 1;
                const isScheduled = item.scheduled_date && new Date(item.scheduled_date) > new Date();
                
                return isVisible && isEnabled && !isScheduled;
            });
            
            console.log('✅ Loaded prizes from database:', activePrizes.length);
            return activePrizes;
        }
    } catch (error) {
        console.error('❌ Error loading prizes:', error);
    }
    
    // Fallback to localStorage
    return JSON.parse(localStorage.getItem('prizeLuckyItems') || '[]');
}

// Render equipment cards on the page
async function renderEquipmentCards() {
    const equipment = await loadEquipmentFromDatabase();
    
    if (equipment.length === 0) {
        console.log('No equipment to display');
        return;
    }
    
    // Find the equipment container (you may need to adjust the selector)
    const container = document.querySelector('.equipment-cards-container');
    
    if (!container) {
        console.warn('Equipment container not found');
        return;
    }
    
    container.innerHTML = '';
    
    equipment.forEach(item => {
        const progress = item.max_target > 0 ? Math.round((item.current_participants / item.max_target) * 100) : 0;
        
        const card = document.createElement('div');
        card.className = 'equipment-card';
        card.innerHTML = `
            <div class="equipment-card" style="background: linear-gradient(135deg, rgba(255, 140, 0, 0.15), rgba(255, 165, 0, 0.1)); border: 2px solid rgba(255, 140, 0, 0.4); border-radius: 6px; padding: 8px; transition: all 0.3s ease;">
                <div style="margin-bottom: 6px;">
                    <h3 style="color: #FFD700; font-size: 0.75rem; font-weight: 700; margin: 0;">${item.name}</h3>
                    <p style="color: #e0e0e0; font-size: 0.6rem; margin: 0;">${item.description || 'Win this amazing prize!'}</p>
                </div>
                
                <div style="display: flex; justify-content: center; margin-bottom: 8px;">
                    <img src="${item.image || 'https://via.placeholder.com/80'}" alt="${item.name}" style="width: 80px; height: 80px; border-radius: 8px; object-fit: cover; border: 2px solid rgba(255, 215, 0, 0.3);">
                </div>
                
                <div style="margin-bottom: 6px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                        <span style="color: #FF8C00; font-size: 0.55rem; font-weight: 600;">Booked: ${progress}%</span>
                        <span style="color: #FFD700; font-size: 0.55rem; font-weight: 600;">Target: 100%</span>
                    </div>
                    <div style="background: rgba(0, 0, 0, 0.3); border-radius: 4px; height: 4px; overflow: hidden;">
                        <div style="background: linear-gradient(90deg, #FF8C00, #FFD700); width: ${progress}%; height: 100%; border-radius: 4px;"></div>
                    </div>
                </div>
                
                <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 4px; margin-bottom: 6px; text-align: center;">
                    <div style="color: #FFD700; font-size: 0.6rem; font-weight: 600;">Ticket Cost</div>
                    <div style="color: white; font-size: 0.75rem; font-weight: 700;">${item.entry_fee} ETB</div>
                </div>
                
                <div style="display: flex; gap: 4px;">
                    <button onclick="openTicketPopup('${item.id}')" style="flex: 1; background: linear-gradient(135deg, #FF8C00, #FFD700); color: #0B1020; border: none; padding: 4px; border-radius: 4px; font-weight: 700; font-size: 0.6rem; cursor: pointer;">📋 Book</button>
                </div>
            </div>
        `;
        
        container.appendChild(card);
    });
    
    console.log('✅ Equipment cards rendered');
}

// Render prize cards on the page
async function renderPrizeCards() {
    const prizes = await loadPrizesFromDatabase();
    
    if (prizes.length === 0) {
        console.log('No prizes to display');
        return;
    }
    
    // Find the prize container (you may need to adjust the selector)
    const container = document.querySelector('.prize-cards-container');
    
    if (!container) {
        console.warn('Prize container not found');
        return;
    }
    
    container.innerHTML = '';
    
    prizes.forEach(item => {
        const progress = item.max_target > 0 ? Math.round((item.current_participants / item.max_target) * 100) : 0;
        const borderColor = item.type === 'cash' ? '#FF1493' : '#9370DB';
        const bgColor = item.type === 'cash' ? 'rgba(255, 20, 147, 0.15)' : 'rgba(147, 112, 219, 0.15)';
        
        const card = document.createElement('div');
        card.className = 'prize-card';
        card.innerHTML = `
            <div class="prize-card" style="background: linear-gradient(135deg, ${bgColor}, rgba(199, 21, 133, 0.1)); border: 2px solid ${borderColor}; border-radius: 8px; padding: 10px; transition: all 0.3s ease;">
                <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 8px;">
                    <span style="font-size: 1.5rem;">ETB</span>
                    <div style="flex: 1; min-width: 0;">
                        <h3 style="color: #FFD700; font-size: 0.85rem; font-weight: 700; margin: 0;">${item.name}</h3>
                        <p style="color: #e0e0e0; font-size: 0.65rem; margin: 0;">${item.description || 'Win cash prize!'}</p>
                    </div>
                </div>
                
                <div style="background: linear-gradient(135deg, rgba(255, 215, 0, 0.2), rgba(255, 165, 0, 0.15)); border: 2px solid #FFD700; border-radius: 8px; padding: 8px; margin-bottom: 8px; text-align: center;">
                    <div style="color: #FFD700; font-size: 0.7rem; font-weight: 600; margin-bottom: 3px;">Prize Amount (ETB)</div>
                    <div style="color: white; font-size: 1rem; font-weight: 700;">${parseInt(item.value).toLocaleString()} ETB</div>
                </div>
                
                <div style="margin-bottom: 8px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                        <span style="color: ${borderColor}; font-size: 0.6rem; font-weight: 600;">Booked: ${progress}%</span>
                        <span style="color: #FFD700; font-size: 0.6rem; font-weight: 600;">Target: 100%</span>
                    </div>
                    <div style="background: rgba(0, 0, 0, 0.3); border-radius: 6px; height: 5px; overflow: hidden;">
                        <div style="background: linear-gradient(90deg, ${borderColor}, #FFD700); width: ${progress}%; height: 100%; border-radius: 6px;"></div>
                    </div>
                </div>
                
                <div style="background: rgba(0, 0, 0, 0.2); border-radius: 6px; padding: 6px; margin-bottom: 8px; text-align: center;">
                    <div style="color: #FFD700; font-size: 0.65rem; font-weight: 600;">Ticket Cost</div>
                    <div style="color: white; font-size: 0.85rem; font-weight: 700;">${item.entry_fee} ETB</div>
                </div>
                
                <div style="display: flex; gap: 4px;">
                    <button onclick="openPrizeTicketPopup('${item.id}')" style="flex: 1; background: linear-gradient(135deg, ${borderColor}, #FFD700); color: #0B1020; border: none; padding: 5px; border-radius: 5px; font-weight: 700; font-size: 0.65rem; cursor: pointer;">📋 Book Ticket</button>
                </div>
            </div>
        `;
        
        container.appendChild(card);
    });
    
    console.log('✅ Prize cards rendered');
}

// Auto-refresh data every 30 seconds
setInterval(() => {
    renderEquipmentCards();
    renderPrizeCards();
}, 30000);

// Listen for updates from dashboard
window.addEventListener('luckyDataUpdated', function(event) {
    console.log('🔄 Lucky data updated, refreshing...');
    renderEquipmentCards();
    renderPrizeCards();
});

// Initialize on page load
document.addEventListener('DOMContentLoaded', function() {
    console.log('🍀 Initializing lucky data loader...');
    renderEquipmentCards();
    renderPrizeCards();
});

console.log('✅ Lucky Data Loader ready');
