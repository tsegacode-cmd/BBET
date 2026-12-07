// ========================================
// FUND CHAT API ENDPOINTS
// ========================================

// Get fund chat history
app.get('/api/fund/chat/:causeId', (req, res) => {
    try {
        const { causeId } = req.params;
        const { limit = 100 } = req.query;
        
        if (!database.fundChat) database.fundChat = [];
        
        let messages = database.fundChat
            .filter(m => String(m.cause_id) === String(causeId))
            .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
            .slice(-parseInt(limit));
        
        res.json({ success: true, data: messages });
    } catch (error) {
        res.json({ success: false, message: error.message, data: [] });
    }
});

// Send fund chat message
app.post('/api/fund/chat/:causeId', (req, res) => {
    try {
        const { causeId } = req.params;
        const { body, username, direction, sender_id } = req.body;
        
        if (!database.fundChat) database.fundChat = [];
        
        if (!body || !username) {
            return res.json({ success: false, message: 'Message body and username required' });
        }
        
        const message = {
            id: database.fundChat.length > 0 ? Math.max(...database.fundChat.map(m => m.id)) + 1 : 1,
            cause_id: parseInt(causeId),
            body,
            sender_name: username,
            sender_id: sender_id || null,
            direction: direction || 'to_contact',
            created_at: new Date().toISOString()
        };
        
        database.fundChat.push(message);
        
        // Save to database file
        const fs = require('fs');
        const path = require('path');
        const dbPath = path.join(__dirname, 'kasa_games_db.json');
        fs.writeFileSync(dbPath, JSON.stringify(database, null, 2));
        
        // Emit to socket room for real-time delivery
        io.to(`fund-chat-${causeId}`).emit('fundChatMessage', {
            causeId: parseInt(causeId),
            body,
            sender_name: username,
            sender_id: sender_id || null,
            direction: direction || 'to_contact',
            created_at: message.created_at,
            id: message.id
        });
        
        console.log(`💬 [FUND CHAT] Message saved and broadcasted for cause ${causeId}`);
        
        res.json({ success: true, message });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// Get fund chat auth token (for passwordless auth)
app.post('/api/fund/chat/token', (req, res) => {
    try {
        const { session, username, password } = req.body;
        
        // If session token provided, verify it
        if (session) {
            // In a real app, verify session against database
            // For now, generate a simple token
            const token = 'fund_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            res.json({ success: true, token });
        } else if (username && password) {
            // Verify credentials
            const user = database.users.find(u => u.username === username);
            if (user && bcrypt.compareSync(password, user.password)) {
                const token = 'fund_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
                res.json({ success: true, token });
            } else {
                res.json({ success: false, message: 'Invalid credentials' });
            }
        } else {
            res.json({ success: false, message: 'No auth method provided' });
        }
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// Get persons for a user (causes they interact with)
app.get('/api/fund/persons', (req, res) => {
    try {
        const { user_id } = req.query;
        
        if (!database.fundDonations) database.fundDonations = [];
        if (!database.fundCauses) database.fundCauses = [];
        
        // Get all causes the user has donated to
        const userDonations = database.fundDonations.filter(d => String(d.user_id) === String(user_id));
        const causeIds = [...new Set(userDonations.map(d => d.cause_id))];
        
        const persons = causeIds.map(causeId => {
            const cause = database.fundCauses.find(c => c.id === causeId);
            const donations = userDonations.filter(d => d.cause_id === causeId);
            const totalRaised = database.fundDonations
                .filter(d => d.cause_id === causeId)
                .reduce((sum, d) => sum + (d.amount || 0), 0);
            const directDonations = donations.filter(d => d.source === 'manual');
            const gamingDonations = donations.filter(d => d.source === 'auto');
            
            return {
                cause_id: causeId,
                cause_name: cause ? cause.name : 'Unknown Cause',
                category: cause ? cause.category : 'healthy',
                goal: cause ? cause.goal : 0,
                raised: totalRaised,
                contact_name: cause ? (cause.contact_name || 'Unassigned') : 'Unassigned',
                contact_phone: cause ? (cause.contact_phone || '') : '',
                contact_note: cause ? (cause.contact_note || '') : '',
                contact_status: cause ? (cause.contact_status || 'unknown') : 'unknown',
                direct_total: directDonations.reduce((sum, d) => sum + (d.amount || 0), 0),
                gaming_total: gamingDonations.reduce((sum, d) => sum + (d.amount || 0), 0),
                my_total: donations.reduce((sum, d) => sum + (d.amount || 0), 0)
            };
        });
        
        res.json({ success: true, data: persons });
    } catch (error) {
        res.json({ success: false, message: error.message, data: [] });
    }
});

// ========================================
// FUND COMPLETION NOTIFICATIONS
// ========================================

// Check if a cause has reached its goal and notify participants
function checkFundCompletion(causeId) {
    try {
        if (!database.fundCauses || !database.fundDonations) return;
        
        const cause = database.fundCauses.find(c => c.id === causeId);
        if (!cause) return;
        
        const totalRaised = database.fundDonations
            .filter(d => d.cause_id === causeId)
            .reduce((sum, d) => sum + (d.amount || 0), 0);
        
        const wasCompleted = cause.completed || false;
        const isCompleted = cause.goal > 0 && totalRaised >= cause.goal;
        
        // If just completed now (was not completed before, but is now)
        if (isCompleted && !wasCompleted) {
            cause.completed = true;
            cause.completed_at = new Date().toISOString();
            
            // Get all donors
            const donors = database.fundDonations
                .filter(d => d.cause_id === causeId)
                .map(d => d.user_id);
            const uniqueDonors = [...new Set(donors)];
            
            // Get causer (the person who created the cause)
            const causerId = cause.request_user_id || cause.created_by_request_user_id;
            
            // Send completion notification to causer
            if (causerId) {
                sendCompletionNotification(causerId, cause, 'causer');
            }
            
            // Send completion notification to all donors
            uniqueDonors.forEach(donorId => {
                if (donorId !== causerId) {
                    sendCompletionNotification(donorId, cause, 'funder');
                }
            });
            
            // Broadcast to chat room
            io.to(`fund-chat-${causeId}`).emit('fundCompleted', {
                causeId,
                causeName: cause.name,
                goal: cause.goal,
                raised: totalRaised,
                message: `🎉 Goal completed! ${cause.name} has reached its goal of ${cause.goal.toLocaleString()} ETB!`
            });
            
            // Save to database
            const fs = require('fs');
            const path = require('path');
            const dbPath = path.join(__dirname, 'kasa_games_db.json');
            fs.writeFileSync(dbPath, JSON.stringify(database, null, 2));
            
            console.log(`🎉 [FUND] Cause ${causeId} (${cause.name}) completed! Notified ${uniqueDonors.length + (causerId ? 1 : 0)} users.`);
        }
    } catch (error) {
        console.error('Error checking fund completion:', error);
    }
}

// Send completion notification to a user
function sendCompletionNotification(userId, cause, role) {
    try {
        if (!database.fundNotifications) database.fundNotifications = [];
        
        const user = database.users.find(u => u.id === userId);
        const userName = user ? user.username : 'User';
        
        const message = role === 'causer'
            ? `🎉 Congratulations! Your cause "${cause.name}" has reached its goal of ${cause.goal.toLocaleString()} ETB! Thank you to all donors.`
            : `🎉 A cause you supported "${cause.name}" has reached its goal of ${cause.goal.toLocaleString()} ETB! Your contribution helped make it happen.`;
        
        const notification = {
            id: database.fundNotifications.length > 0 ? Math.max(...database.fundNotifications.map(n => n.id)) + 1 : 1,
            user_id: userId,
            cause_id: cause.id,
            cause_name: cause.name,
            role: role, // 'causer' or 'funder'
            message,
            read: false,
            created_at: new Date().toISOString()
        };
        
        database.fundNotifications.push(notification);
        
        // Save to database file
        const fs = require('fs');
        const path = require('path');
        const dbPath = path.join(__dirname, 'kasa_games_db.json');
        fs.writeFileSync(dbPath, JSON.stringify(database, null, 2));
        
        // Also add to fund chat as a system message
        if (!database.fundChat) database.fundChat = [];
        const chatMessage = {
            id: database.fundChat.length > 0 ? Math.max(...database.fundChat.map(m => m.id)) + 1 : 1,
            cause_id: cause.id,
            body: message,
            sender_name: 'System',
            sender_id: 0,
            direction: 'system',
            created_at: new Date().toISOString()
        };
        database.fundChat.push(chatMessage);
        
        // Emit to user's socket if connected
        io.to(`user-${userId}`).emit('fundNotification', notification);
        
        // Also emit to fund chat room
        io.to(`fund-chat-${cause.id}`).emit('fundChatMessage', chatMessage);
        
        console.log(`📬 [FUND NOTIFICATION] Sent completion notification to user ${userId} (${role}) for cause ${cause.id}`);
    } catch (error) {
        console.error('Error sending completion notification:', error);
    }
}

// Get user's fund notifications
app.get('/api/fund/notifications/:userId', (req, res) => {
    try {
        const { userId } = req.params;
        const { unread } = req.query;
        
        if (!database.fundNotifications) database.fundNotifications = [];
        
        let notifications = database.fundNotifications
            .filter(n => n.user_id == userId)
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        
        if (unread === 'true') {
            notifications = notifications.filter(n => !n.read);
        }
        
        res.json({ success: true, data: notifications });
    } catch (error) {
        res.json({ success: false, message: error.message, data: [] });
    }
});

// Mark notification as read
app.post('/api/fund/notifications/:notificationId/read', (req, res) => {
    try {
        const { notificationId } = req.params;
        
        if (!database.fundNotifications) database.fundNotifications = [];
        
        const notification = database.fundNotifications.find(n => n.id == notificationId);
        if (notification) {
            notification.read = true;
            notification.read_at = new Date().toISOString();
            
            const fs = require('fs');
            const path = require('path');
            const dbPath = path.join(__dirname, 'kasa_games_db.json');
            fs.writeFileSync(dbPath, JSON.stringify(database, null, 2));
            
            res.json({ success: true });
        } else {
            res.json({ success: false, message: 'Notification not found' });
        }
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});