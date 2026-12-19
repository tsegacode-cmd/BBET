-- Seed Data for the platform database

-- Insert Admin Users (passwords should be hashed in production)
INSERT INTO admin_users (username, password_hash, email, role, permissions, status) VALUES
('admin', '$2b$10$example_hash_Admin@2024!', 'admin@kasagames.com', 'superadmin', 'all', 'active'),
('root', '$2b$10$example_hash_Root@2024!', 'root@kasagames.com', 'superadmin', 'all', 'active'),
('superadmin', '$2b$10$example_hash_SuperAdmin@2024!', 'superadmin@kasagames.com', 'superadmin', 'all', 'active'),
('tsega', '$2b$10$example_hash_Tsega@2024!', 'tsega@kasagames.com', 'admin', 'all', 'active'),
('kasagames', '$2b$10$example_hash_KasaGames@2024!', 'info@kasagames.com', 'admin', 'all', 'active');

-- Insert Sample Users
INSERT INTO users (username, email, password_hash, full_name, phone, balance, status) VALUES
('john_doe', 'john@example.com', '$2b$10$example_hash', 'John Doe', '+251911234567', 1500.00, 'active'),
('jane_smith', 'jane@example.com', '$2b$10$example_hash', 'Jane Smith', '+251922345678', 2300.00, 'active'),
('champion_player', 'champion@example.com', '$2b$10$example_hash', 'Champion Player', '+251933456789', 45600.00, 'active'),
('lucky_winner', 'lucky@example.com', '$2b$10$example_hash', 'Lucky Winner', '+251944567890', 38900.00, 'active'),
('pro_gamer', 'pro@example.com', '$2b$10$example_hash', 'Pro Gamer', '+251955678901', 32400.00, 'active');

-- Insert Bingo Rooms
INSERT INTO bingo_rooms (room_number, name, stake, prize_pool, status, current_players, round_number) VALUES
(1, 'Room 1', 10.00, 0.00, 'waiting', 0, 1),
(2, 'Room 2', 20.00, 0.00, 'waiting', 0, 1),
(3, 'Room 3', 50.00, 0.00, 'waiting', 0, 1),
(4, 'Room 4', 100.00, 0.00, 'waiting', 0, 1),
(5, 'Room 5', 200.00, 0.00, 'waiting', 0, 1),
(6, 'Room 6', 500.00, 0.00, 'waiting', 0, 1),
(7, 'Room 7', 1000.00, 0.00, 'waiting', 0, 1),
(8, 'Room 8', 1500.00, 0.00, 'waiting', 0, 1),
(9, 'Room 9', 2000.00, 0.00, 'waiting', 0, 1),
(10, 'Kesh Kesh', 2500.00, 0.00, 'waiting', 0, 1);

-- Insert Kesh Kesh Rooms
INSERT INTO keshkesh_rooms (room_number, name, stake, prize_pool, status, current_players, round_number) VALUES
(1, 'Room 1', 10.00, 0.00, 'waiting', 0, 1),
(2, 'Room 2', 20.00, 0.00, 'waiting', 0, 1),
(3, 'Room 3', 50.00, 0.00, 'waiting', 0, 1),
(4, 'Room 4', 100.00, 0.00, 'waiting', 0, 1),
(5, 'Room 5', 200.00, 0.00, 'waiting', 0, 1),
(6, 'Room 6', 500.00, 0.00, 'waiting', 0, 1),
(7, 'Room 7', 1000.00, 0.00, 'waiting', 0, 1),
(8, 'Room 8', 1500.00, 0.00, 'waiting', 0, 1),
(9, 'Room 9', 2000.00, 0.00, 'waiting', 0, 1);

-- Insert Sample Transactions
INSERT INTO transactions (user_id, transaction_type, amount, balance_before, balance_after, description, status) VALUES
(1, 'deposit', 500.00, 1000.00, 1500.00, 'Deposit via bank transfer', 'completed'),
(2, 'deposit', 1000.00, 1300.00, 2300.00, 'Deposit via mobile money', 'completed'),
(1, 'withdrawal', 200.00, 1500.00, 1300.00, 'Withdrawal to bank account', 'completed'),
(3, 'win', 5000.00, 40600.00, 45600.00, 'Won Bingo Room 5', 'completed'),
(4, 'win', 3000.00, 35900.00, 38900.00, 'Won Kesh Kesh Room 3', 'completed');

-- Insert Lucky Draws
INSERT INTO lucky_draws (draw_code, name, description, prize_pool, entry_fee, max_participants, current_participants, draw_date, status) VALUES
('LD001', 'Daily Jackpot', 'Win big every day!', 5000.00, 10.00, 1000, 456, CURRENT_TIMESTAMP + INTERVAL '1 day', 'active'),
('LD002', 'Weekend Special', 'Double your chances on weekends', 10000.00, 20.00, 2000, 892, CURRENT_TIMESTAMP + INTERVAL '2 days', 'active'),
('LD003', 'Mega Prize', 'The biggest prize of the month', 50000.00, 50.00, 5000, 2108, CURRENT_TIMESTAMP + INTERVAL '6 days', 'scheduled');

-- Insert Sample Winners
INSERT INTO winners (user_id, game_type, room_id, prize_amount, card_numbers, win_type) VALUES
(3, 'bingo', 5, 5000.00, '12,23,34,45,56', 'full_house'),
(4, 'keshkesh', 3, 3000.00, '7,14,21,28,35', 'line'),
(5, 'bingo', 7, 8000.00, '5,15,25,35,45', 'full_house');

-- Insert Leaderboard Data
INSERT INTO leaderboard (user_id, game_type, total_wins, total_winnings, total_games, win_rate, rank_position, period) VALUES
(3, 'bingo', 156, 45600.00, 320, 48.75, 1, 'all_time'),
(4, 'keshkesh', 142, 38900.00, 298, 47.65, 2, 'all_time'),
(5, 'bingo', 128, 32400.00, 275, 46.55, 3, 'all_time');

-- Insert Marketing Campaigns
INSERT INTO marketing_campaigns (name, description, campaign_type, bonus_amount, bonus_percentage, start_date, end_date, status, conversion_count) VALUES
('Welcome Bonus', 'New user registration bonus', 'signup', 100.00, NULL, CURRENT_TIMESTAMP - INTERVAL '30 days', CURRENT_TIMESTAMP + INTERVAL '30 days', 'active', 234),
('Weekend Special', 'Double rewards on weekends', 'weekend', NULL, 100.00, CURRENT_TIMESTAMP - INTERVAL '7 days', CURRENT_TIMESTAMP + INTERVAL '7 days', 'active', 567),
('Referral Program', 'Refer a friend and earn', 'referral', 50.00, NULL, CURRENT_TIMESTAMP - INTERVAL '60 days', CURRENT_TIMESTAMP + INTERVAL '60 days', 'active', 123);

-- Insert System Settings
INSERT INTO system_settings (setting_key, setting_value, setting_type, description) VALUES
('site_status', 'online', 'boolean', 'Website online/offline status'),
('maintenance_mode', 'false', 'boolean', 'Maintenance mode status'),
('new_registrations', 'true', 'boolean', 'Allow new user registrations'),
('bingo_enabled', 'true', 'boolean', 'Bingo game rooms enabled'),
('keshkesh_enabled', 'true', 'boolean', 'Kesh Kesh game rooms enabled'),
('casino_enabled', 'true', 'boolean', 'Casino games enabled'),
('min_deposit', '50.00', 'decimal', 'Minimum deposit amount'),
('min_withdrawal', '100.00', 'decimal', 'Minimum withdrawal amount'),
('max_withdrawal', '50000.00', 'decimal', 'Maximum withdrawal amount'),
('house_commission', '20.00', 'decimal', 'House commission percentage');

-- Insert Sample Activity Logs
INSERT INTO activity_logs (user_id, action, description, ip_address) VALUES
(1, 'login', 'User logged in', '192.168.1.100'),
(2, 'deposit', 'User deposited 1000 ETB', '192.168.1.101'),
(3, 'game_win', 'User won 5000 ETB in Bingo Room 5', '192.168.1.102'),
(1, 'withdrawal', 'User requested withdrawal of 200 ETB', '192.168.1.100');

-- Insert Sample Deposits
INSERT INTO deposits (user_id, amount, payment_method, transaction_id, status, processed_at) VALUES
(1, 500.00, 'bank_transfer', 'TXN001', 'completed', CURRENT_TIMESTAMP - INTERVAL '1 day'),
(2, 1000.00, 'mobile_money', 'TXN002', 'completed', CURRENT_TIMESTAMP - INTERVAL '2 days'),
(3, 2000.00, 'bank_transfer', 'TXN003', 'pending', NULL);

-- Insert Sample Withdrawals
INSERT INTO withdrawals (user_id, amount, payment_method, account_details, status, processed_at, processed_by) VALUES
(1, 200.00, 'bank_transfer', '{"bank": "CBE", "account": "1234567890"}', 'completed', CURRENT_TIMESTAMP - INTERVAL '1 day', 1),
(2, 1200.00, 'mobile_money', '{"phone": "+251911234567"}', 'pending', NULL, NULL);

-- Free Gifts Seed Data
INSERT INTO free_gifts (id, title, description, icon, reward_type, reward_amount, status, expires_at) VALUES
(1, 'Welcome Bonus', 'Claim your welcome gift!', '🎁', 'balance', 100, 'available', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(2, 'Referral Bonus', 'Invite friends and get free credits!', '👥', 'balance', 150, 'available', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(3, 'Birthday Gift', 'Special birthday surprise!', '🎂', 'balance', 500, 'available', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(4, 'Loyalty Reward', 'Thanks for being a loyal player!', '🏆', 'coins', 1000, 'available', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(5, 'New Game Bonus', 'Claim your lucky number round bonus!', '🎱', 'tickets', 5, 'available', CURRENT_TIMESTAMP + INTERVAL '1 day'),
(6, 'New User Gift', 'Extra coins for new registered users', '🎁', 'coins', 250, 'claimed', CURRENT_TIMESTAMP + INTERVAL '5 days');

-- Daily Gifts Seed Data
INSERT INTO daily_gifts (day_number, title, description, icon, reward_type, reward_amount) VALUES
(1, 'Monday Reward', 'Start your week strong with extra coins!', '🎁', 'coins', 100),
(2, 'Tuesday Boost', 'Keep the streak going! Bonus to your balance.', '💰', 'balance', 200),
(3, 'Wednesday Surprise', 'Mid-week treat - free bingo tickets!', '🎫', 'tickets', 3),
(4, 'Thursday Thrills', 'Get bonus points for more rewards.', '⭐', 'bonus', 300),
(5, 'Friday Freebie', 'Weekend is here - extra coins!', '🪙', 'coins', 400),
(6, 'Saturday Special', 'Double rewards for weekend players!', '🎪', 'coins', 500),
(7, 'Sunday Jackpot', 'Weekly SPECIAL BONUS! 2000 coins + bonus!', '🎉', 'bonus', 2000);

-- Bingo Bonuses Seed Data
INSERT INTO bingo_bonuses (id, title, description, icon, game_type, reward_type, reward_amount, min_stake, status, expires_at) VALUES
(1, 'Bingo Welcome Bonus', 'Free coins for new bingo players. Join any bingo room!', '🎁', 'bingo', 'coins', 500, 'Any', 'available', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(2, 'Full House Jackpot', 'Extra prize pool for Full House wins today!', '🏆', 'bingo', 'bonus', 1000, '10 ETB', 'available', CURRENT_TIMESTAMP + INTERVAL '1 day'),
(3, 'Speed Bingo Rush', 'Win tickets on Speed Bingo - limited time!', '⚡', 'speed-bingo', 'tickets', 10, '20 ETB', 'available', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(4, 'Level Bingo Master', 'Bonus for reaching level 10 in Level Bingo.', '⭐', 'level-bingo', 'balance', 750, '100 ETB', 'available', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(5, 'Weekend Bingo Fever', 'Special weekend rewards! Extra coins and free spins.', '🎪', 'all', 'coins', 300, 'Any', 'available', CURRENT_TIMESTAMP + INTERVAL '1 day'),
(6, 'Multi-Game Combo', 'Win across bingo variants for extra rewards.', '🔗', 'all', 'tickets', 25, '100 ETB', 'available', CURRENT_TIMESTAMP + INTERVAL '7 days');

-- Promo Codes Seed Data
INSERT INTO promo_codes (id, code, title, description, icon, reward_type, reward_amount, min_bet, status, expires_at) VALUES
(1, 'WELCOME100', 'Welcome Bonus', 'Get 100 bonus coins just for signing up!', '🎁', 'coins', 100, 'Any', 'active', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(2, 'BINGO2024', 'Bingo Bonus', 'Free bingo tickets + extra coins on your next Bingo game.', '🎱', 'tickets', 10, '10 ETB', 'active', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(3, 'SPIN500', 'Spin Win Free Spins', 'Get 25 free spins on Spin & Win! Double your chances.', '🎰', 'spins', 25, '20 ETB', 'active', CURRENT_TIMESTAMP + INTERVAL '1 day'),
(4, 'LUCKY777', 'Lucky Jackpot', 'Lucky draw entry + 500 bonus coins.', '🍀', 'coins', 500, '50 ETB', 'active', CURRENT_TIMESTAMP + INTERVAL '7 days'),
(5, 'FREEBINGO', 'Free Bingo Tickets', '5 free bingo tickets for your next game.', '🎫', 'tickets', 5, 'Any', 'active', CURRENT_TIMESTAMP + INTERVAL '1 day'),
(6, 'WEEKENDER', 'Weekend Special', 'Special weekend rewards! Extra coins and free spins.', '🎪', 'coins', 300, 'Any', 'active', CURRENT_TIMESTAMP + INTERVAL '7 days');

-- Tournaments Seed Data
INSERT INTO tournaments (id, title, description, game_type, reward_amount, reward_type, min_players, max_players, current_players, status, start_time, end_time, is_live) VALUES
(1, 'Daily Bingo Clash', 'Compete in our daily Bingo tournament! First to Full House wins.', 'bingo', 5000, 'ETB', 10, 100, 78, 'active', CURRENT_TIMESTAMP + INTERVAL '4 hours', CURRENT_TIMESTAMP + INTERVAL '8 hours', TRUE),
(2, 'Speed Bingo Rush', 'Fast-paced Speed Bingo tournament. 3 rounds of 5-minute games.', 'speed-bingo', 3500, 'ETB', 20, 200, 156, 'active', CURRENT_TIMESTAMP + INTERVAL '1 day', CURRENT_TIMESTAMP + INTERVAL '2 days', FALSE),
(3, 'Level Bingo Championship', 'Prove your skill in Level Bingo! Monthly championship with tiered rewards.', 'level-bingo', 15000, 'ETB', 50, 500, 342, 'upcoming', CURRENT_TIMESTAMP + INTERVAL '5 days', CURRENT_TIMESTAMP + INTERVAL '12 days', FALSE),
(4, 'Weekly Spin Win Cup', 'Spin your way to victory! Complete challenges in Spin & Win for points.', 'spin-win', 8000, 'ETB', 30, 300, 89, 'active', CURRENT_TIMESTAMP + INTERVAL '1 day', CURRENT_TIMESTAMP + INTERVAL '3 days', FALSE),
(5, 'Lucky Draw Grand', 'Mega lucky draw with a massive jackpot! Entry is free.', 'lucky', 50000, 'ETB', 100, 1000, 567, 'upcoming', CURRENT_TIMESTAMP + INTERVAL '2 days', CURRENT_TIMESTAMP + INTERVAL '5 days', FALSE),
(6, 'Kesh Kesh Battle', 'Test your pattern skills in Kesh Kesh tournaments.', 'kesh-kesh', 2500, 'ETB', 10, 150, 43, 'ended', CURRENT_TIMESTAMP - INTERVAL '1 day', CURRENT_TIMESTAMP, FALSE),
(7, 'Plinko Drop Challenge', 'Drop your way to the top of the Plinko leaderboard!', 'plinko', 4500, 'ETB', 15, 200, 123, 'active', CURRENT_TIMESTAMP + INTERVAL '3 days', CURRENT_TIMESTAMP + INTERVAL '5 days', FALSE);
