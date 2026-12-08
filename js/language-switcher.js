// Language Switcher System
const translations = {
    en: {
        // Header & Navigation
        'family_earn_title': 'Family Earn',
        'open_family_earn': 'Open Family Earn',
        'family_profile_help': 'Create child accounts, unlock game earning cards, and track family earnings.',
        'family_reward_center': 'FAMILY REWARD CENTER',
        'family_account': 'Family account',
        'share_child_invitation': 'Share child invitation',
        'family_children': 'Children',
        'family_daily_plays': 'Daily plays',
        'family_earned': 'Family earned',
        'family_game_unlocks': 'GAME UNLOCKS',
        'family_playing_cards': 'Playing cards',
        'family_unlock_instructions': 'How unlocking works',
        'family_earning_period': 'Earning period',
        'family_period_hint': 'Longer periods unlock as game cards unlock.',
        'family_child_accounts': 'CHILD ACCOUNTS',
        'family_players': 'Family players',
        'family_create_child': 'Create child',
        'family_earn_history': 'EARN HISTORY',
        'family_recent_rewards': 'Recent rewards',
        'family_history_pages': 'Family earning history pages',
        'family_invite_child': 'INVITE A CHILD',
        'family_share_link_title': 'Share your invitation link',
        'family_share_link_help': 'Copy this link and share it with the person creating a child account.',
        'family_invitation_link': 'Invitation link',
        'family_copy_invitation': 'Copy invitation link',
        'family_invitation_copied': 'Invitation link copied.',
        'family_copy_unavailable': 'Copy is unavailable. The link is selected; copy it manually.',
        'family_close_dialog': 'Close invitation dialog',
        'family_close_confirmation': 'Close confirmation',
        'family_close': 'Close',
        'family_no_child': 'No child account yet',
        'family_create_first_child': 'Create or invite your first child account.',
        'family_not_playing': 'Not playing',
        'family_earned_label': 'Earned',
        'family_reward_label': 'Family reward',
        'family_no_earnings': 'No earnings yet',
        'family_default': 'DEFAULT',
        'family_unlocked': 'UNLOCKED',
        'family_locked': 'LOCKED',
        'home': 'HOME',
        'bingo': 'BINGO',
        'speed': 'SPEED',
        'speed_bingo': 'Speed Bingo',
        'spin': 'SPIN',
        'spin_win': 'Spin & Win',
        'keshkesh': 'KESHKESH',
        'leaders': 'LEADERS',
        'leaderboard': 'Leaderboard',
        'keno': 'KENO',
        'red': 'RED',
        'mines': 'MINES',
        'lucky': 'LUCKY',
        'fund': 'FUND',
        'how_to_play': 'How to Play',
        'sport_prediction': 'Sport Prediction',
        'sport_bet': 'Sport Bet',
        'virtual_casino': 'Virtual Casino',
        'slot_machine_casino': 'Slot Machine Casino',
        'virtual_sports': 'Virtual Sports',
        'virtual_football': 'Virtual Football',
        'free_spin': 'Free Spin',
        'red_keno': 'Red Keno',
        'boom_mines': 'Boom Mines',
        'wheel_color_sort': 'Wheel Color Sort',
        'level_bingo_tournament': 'Level Bingo Tournament',
        'bingo_bonus': 'Bingo Bonus',
        'quiz_bonus': 'Quiz Bonus',
        'bingo_tournament': 'Bingo Tournament',
        'level_bingo': 'Level Bingo',
        'referral': 'Referral',
        'shop': 'Shop',
        'daily_gift': 'Daily Gift',
        'daily_streak': 'Daily Streak',
        'cashback_bonus': 'Cashback Bonus',
        'free_gift': 'Free Gift',
        'promo_code': 'Promo Code',
        'fund_wallet': 'Fund Wallet',
        'games': 'GAMES',
        'bonus': 'BONUS',
        'promotions': 'Promotions',
        'view_promotions': 'View active promotions',
        'deposit': 'Deposit',
        'telegram_bot': 'Telegram Bot',
        'live_chat': 'LIVE CHAT',
        'sign_up': 'SIGN UP',
        'login': 'LOGIN',
        'theme': 'Theme',
        
        // Home Page
        'top_games': 'Top Games',
        'welcome_message': 'Welcome to Gobez Games',
        'play_now': '▶ Play Now',
        'coming_soon': 'Coming Soon',
        
        // Games
        'classic_bingo': 'BINGO',
        'speed_bingo': 'Speed Bingo',
        'spin_win': 'Spin & Win',
        'kesh_kesh': 'Kesh Kesh',
        'fast_keno': 'Fast Keno',
        'minesweeper': 'Minesweeper',
        'lucky_game': 'Lucky Game',
        
        // Live Chat
        'live_support': 'Live Support',
        'welcome_support': 'Welcome to Gobez Games Support!',
        'how_help': 'How can we help you today?',
        'type_message': 'Type your message...',
        'send': 'Send',
        
        // Common
        'balance': 'Balance',
        'profile': 'Profile',
        'open_profile': 'Open profile',
        'logout': 'Logout',
        'settings': 'Settings',
        'help': 'Help',
        'about': 'About',
        'contact': 'Contact',
        'terms': 'Terms & Conditions',
        'privacy': 'Privacy Policy',
        'language': 'Language',
        'refresh_app': 'Refresh app',
        'scan_ticket': 'Scan ticket',
        'back_to_home': 'Back to Home',
        'deposit_bonus': 'Deposit Bonus',
        'deposit_bonus_offer': 'Deposit Bonus: 50% on First Deposit',
        'deposit_bonus_limits': 'Min: 100 ETB | Max Bonus: 5,000 ETB',
        'minimum': 'Minimum',
        'maximum_bonus': 'Maximum Bonus',
        'responsible_gaming': 'Responsible Gaming',
        'guide_title': 'How to Play',
        'guide_responsible_banner': '21+ PLAY RESPONSIBLY',
        'guide_welcome_title': 'Welcome to Gobez Games',
        'guide_welcome_choose_game': 'Choose a game from the Games menu or home page. Open a game to see its rooms, rules, and available ways to play.',
        'guide_welcome_menu': 'Use the top menu to find your profile, notifications, promotions, language, and display settings.',
        'guide_bingo_title': 'Bingo, Speed Bingo & Spin & Win',
        'guide_bingo_rooms': 'Select an available room and review its entry cost and rules before joining. Confirm your selection, then follow the round on screen.',
        'guide_bingo_numbers': 'For number games, watch the called numbers and the displayed win conditions. Game controls and results appear in each game.',
        'guide_casino_title': 'Casino, Keno & Virtual Games',
        'guide_casino_instructions': 'Open a game to view its instructions first. Choose your play options, check the stake, and confirm only when you are ready.',
        'guide_casino_rules': 'Each game has its own rules and results. Play within your limits; outcomes are not guaranteed.',
        'guide_sports_title': 'Sports, bonuses & your wallet',
        'guide_sports_explore': 'Explore Sport Bet, Sport Prediction, Leaderboard, and current Promotions from the navigation menu. Read terms and deadlines before joining offers.',
        'guide_sports_fund': 'Use Fund to review deposit and withdrawal options. Check your balance and transaction details in your profile.',
        'guide_responsible_title': 'Keep play responsible',
        'guide_responsible_age': 'For adults aged 21 and over. Set a budget and time limit, never chase losses, and take a break whenever play stops being fun.',
        'guide_responsible_support': 'Do not play with money needed for essentials. If gambling is causing harm, stop and seek support from someone you trust.',
        'guide_open_full': 'Open the full guide →',
        'guide_page_label': 'Guide page',
        'guide_done': 'Done',
        'guide_close': 'Close How to Play guide',

        // Common game and form controls
        'loading': 'Loading...',
        'error': 'Error',
        'success': 'Success',
        'cancel': 'Cancel',
        'confirm': 'Confirm',
        'close': 'Close',
        'back': 'Back',
        'next': 'Next',
        'previous': 'Previous',
        'submit': 'Submit',
        'save': 'Save',
        'edit': 'Edit',
        'delete': 'Delete',
        'refresh': 'Refresh',
        'yes': 'Yes',
        'no': 'No',
        'search': 'Search',
        'select_game': 'Select a game',
        'game': 'Game',
        'points': 'Points',
        'score': 'Score',
        'wins': 'Wins',
        'games_played': 'Games played',
        'player': 'Player',
        'players': 'Players',
        'rank': 'Rank',
        'username': 'Username',
        'password': 'Password',
        'email': 'Email',
        'phone_number': 'Phone number',
        'amount': 'Amount',
        'total': 'Total',
        'history': 'History',
        'no_history': 'No history available',
        'withdraw': 'Withdraw',
        'wallet': 'Wallet',
        'available_balance': 'Available balance',
        'current_balance': 'Current balance',
        'place_bet': 'Place bet',
        'stake': 'Stake',
        'start': 'Start',
        'start_game': 'Start game',
        'play': 'Play',
        'play_again': 'Play again',
        'game_over': 'Game over',
        'winner': 'Winner',
        'waiting_for_players': 'Waiting for players...',
        'claim': 'Claim',
        'buy': 'Buy',
        'free': 'Free',
        'try_again': 'Try again',
        'network_error': 'Network error. Please try again.',
        'server_error': 'The server could not complete your request.',
        'contact_support': 'Contact support',
        'actions': 'Actions',
        'bonus_menu': 'Bonus Menu',
        'games_menu': 'Games Menu',
        'new': 'NEW',
        'play_smart_win_big': 'Play Smart. Win Big.',
        'status': 'Status',
        'status_colon': 'Status:',
        'active': 'Active',
        'inactive': 'Inactive',
        'enabled': 'Enabled',
        'available': 'Available',
        'approved': 'Approved',
        'rejected': 'Rejected',
        'pending': 'Pending',
        'published': 'Published',
        'suspended': 'Suspended',
        'visible': 'Visible',
        'on': 'ON',
        'off': 'OFF',
        'from': 'From',
        'to': 'To',
        'today': 'Today',
        'tomorrow': 'TOMORROW',
        'all': 'All',
        'all_caps': 'ALL',
        'all_status': 'All Status',
        'all_time': 'All time',
        'this_week': 'This week',
        'period': 'Period',
        'date': 'Date',
        'description': 'Description',
        'category': 'Category',
        'league': 'League',
        'leagues': 'Leagues',
        'role': 'Role',
        'action': 'Action',
        'request': 'Request',
        'phone': 'Phone',
        'full_name': 'Full name',
        'id': 'ID',
        'message': 'Message',
        'overview': 'Overview',
        'total_cost': 'Total Cost:',
        'selected_card': 'Selected Card:',
        'players_colon': 'Players:',
        'clear': 'CLEAR',
        'checking': 'Checking...',
        'connecting': 'Connecting…',
        'healthy': 'Healthy',
        'enable': 'Enable',
        'disable': 'Disable',
        'sign_out': 'Sign out',
        'cashier_home': 'Cashier home',
        'cashier_desk': 'CASHIER DESK',
        'select_card': 'SELECT CARD',
        'waiting': 'WAITING',
        'place_bet_caps': 'PLACE BET',
        'stake_caps': 'STAKE',
        'stake_limit_exceeded': 'STAKE LIMIT EXCEEDED',
        'health': 'Health',
        'stats': 'Stats',
        'fullscreen': 'Fullscreen',
        'all_access_attempts_logged': 'All access attempts are logged',
        'unauthorized_access': 'Unauthorized access is prohibited',
        'restricted_area': 'This is a restricted area',
        'use_strong_passwords': 'Use strong passwords',
        'loading_cashier_account': 'Loading cashier account…',
        'car_racing': 'Car Racing',
        'dog_racing': 'Dog Racing',
        'horse_racing': 'Horse Racing',
        'basketball': 'Basketball',
        'ice_hockey': 'Ice Hockey',
        'baseball': 'Baseball',
        'tennis': 'Tennis',
        'volleyball': 'Volleyball',
        'handball': 'Handball',
        'virtual_football_game': 'Virtual Football',
        'spinwin_vr': 'Spin Win VR',
        'master_agent': 'Master Agent',
        'agent_account': 'Agent account',
        'shop_dashboard': 'Shop dashboard',
        'launch_display': 'Launch display',
        'calendar_period': 'Calendar period',
        'room_one': 'Room 1',
        'round_one': 'Round 1',
        'round_one_select_cards': 'Round 1 - Select Your Cards!',
        'cards_available': 'Cards Available:',
        'no_selection_yet': 'no selection yet',
        'total_cost_short': 'Total Cost:',
        'possible_win': 'Possible win',
        'betting_closes_in': 'BETTING CLOSES IN',
        'connect_status': 'CONNECTING',
        'hot': 'HOT',
        'free_bonus': 'Free Bonus',
        'special_offers': 'Special Offers',
        'promotional_posts': 'Promotional Posts',
        'common_questions': 'Common Questions',
        'country': 'Country:',
        'ticket_number': 'Ticket number',
        'select_club': 'Select Club',
        'menu': 'Menu',
        'receipt': 'Receipt',
        'tomorrow_upper': 'TOMORROW',
        'today_upper': 'TODAY'
    },
    am: {
        // Header & Navigation
        'family_earn_title': 'የቤተሰብ ገቢ',
        'open_family_earn': 'የቤተሰብ ገቢን ክፈት',
        'family_profile_help': 'የልጆች መለያ ይፍጠሩ፣ የጨዋታ ገቢ ካርዶችን ይክፈቱ እና የቤተሰብ ገቢን ይከታተሉ።',
        'family_reward_center': 'የቤተሰብ ሽልማት ማዕከል',
        'family_account': 'የቤተሰብ መለያ',
        'share_child_invitation': 'የልጅ ግብዣ አጋራ',
        'family_children': 'ልጆች',
        'family_daily_plays': 'ዕለታዊ ጨዋታዎች',
        'family_earned': 'የቤተሰብ ገቢ',
        'family_game_unlocks': 'የጨዋታ ክፈቻዎች',
        'family_playing_cards': 'የጨዋታ ካርዶች',
        'family_unlock_instructions': 'ክፈቻው እንዴት ይሰራል',
        'family_earning_period': 'የገቢ ጊዜ',
        'family_period_hint': 'የጨዋታ ካርዶች ሲከፈቱ ረዘም ያሉ ጊዜያት ይከፈታሉ።',
        'family_child_accounts': 'የልጆች መለያዎች',
        'family_players': 'የቤተሰብ ተጫዋቾች',
        'family_create_child': 'የልጅ መለያ ፍጠር',
        'family_earn_history': 'የገቢ ታሪክ',
        'family_recent_rewards': 'የቅርብ ጊዜ ሽልማቶች',
        'family_history_pages': 'የቤተሰብ ገቢ ታሪክ ገጾች',
        'family_invite_child': 'ልጅን ጋብዝ',
        'family_share_link_title': 'የግብዣ አገናኝዎን ያጋሩ',
        'family_share_link_help': 'ይህን አገናኝ ቅዳ እና የልጅ መለያ ለሚፈጥረው ሰው ላክ።',
        'family_invitation_link': 'የግብዣ አገናኝ',
        'family_copy_invitation': 'የግብዣ አገናኙን ቅዳ',
        'family_invitation_copied': 'የግብዣ አገናኙ ተቀድቷል።',
        'family_copy_unavailable': 'መቅዳት አልተቻለም። አገናኙ ተመርጧል፤ እባክዎ በእጅ ይቅዱት።',
        'family_close_dialog': 'የግብዣ መስኮቱን ዝጋ',
        'family_close_confirmation': 'ማረጋገጫውን ዝጋ',
        'family_close': 'ዝጋ',
        'family_no_child': 'እስካሁን የልጅ መለያ የለም',
        'family_create_first_child': 'የመጀመሪያውን የልጅ መለያ ይፍጠሩ ወይም ይጋብዙ።',
        'family_not_playing': 'አሁን አይጫወትም',
        'family_earned_label': 'የተገኘ',
        'family_reward_label': 'የቤተሰብ ሽልማት',
        'family_no_earnings': 'እስካሁን ገቢ የለም',
        'family_default': 'ነባሪ',
        'family_unlocked': 'ተከፍቷል',
        'family_locked': 'ተቆልፏል',
        'home': 'መነሻ',
        'bingo': 'ቢንጎ',
        'speed': 'ፈጣን',
        'speed_bingo': 'ፈጣን ቢንጎ',
        'spin': 'ሽክርክር',
        'spin_win': 'ይሽከርክሩ እና ያሸንፉ',
        'keshkesh': 'ቀሽቀሽ',
        'leaders': 'መሪዎች',
        'leaderboard': 'የደረጃ ሰንጠረዥ',
        'keno': 'ኬኖ',
        'red': 'ቀይ',
        'mines': 'ፈንጂዎች',
        'lucky': 'እድለኛ',
        'fund': 'ገንዘብ',
        'how_to_play': 'እንዴት መጫወት እንደሚቻል',
        'sport_prediction': 'የስፖርት ትንበያ',
        'sport_bet': 'የስፖርት ውርርድ',
        'virtual_casino': 'ቨርቹዋል ካሲኖ',
        'slot_machine_casino': 'ስሎት ማሽን ካሲኖ',
        'virtual_sports': 'ቨርቹዋል ስፖርቶች',
        'virtual_football': 'ቨርቹዋል እግር ኳስ',
        'free_spin': 'ነፃ ዙር',
        'red_keno': 'ቀይ ኬኖ',
        'boom_mines': 'ቦምብ ማዕድናት',
        'wheel_color_sort': 'የቀለም ጎማ ማስተካከያ',
        'level_bingo_tournament': 'የደረጃ ቢንጎ ውድድር',
        'bingo_bonus': 'የቢንጎ ቦነስ',
        'quiz_bonus': 'የጥያቄ ሽልማት',
        'bingo_tournament': 'የቢንጎ ውድድር',
        'level_bingo': 'የደረጃ ቢንጎ',
        'referral': 'የሪፈራል ገቢ',
        'shop': 'ሱቅ',
        'daily_gift': 'የዕለት ስጦታ',
        'daily_streak': 'የዕለት ተከታታይ ስጦታ',
        'cashback_bonus': 'ካሽባክ ቦነስ',
        'free_gift': 'ነፃ ስጦታ',
        'promo_code': 'የማስተዋወቂያ ኮድ',
        'fund_wallet': 'የኪስ ቦርሳ ገንዘብ',
        'games': 'ጨዋታዎች',
        'bonus': 'ቦነስ',
        'promotions': 'ማስታወቂያዎች',
        'view_promotions': 'ንቁ ማስታወቂያዎችን ይመልከቱ',
        'deposit': 'ተቀማጭ',
        'telegram_bot': 'ቴሌግራም ቦት',
        'live_chat': 'ቀጥታ ውይይት',
        'sign_up': 'ይመዝገቡ',
        'login': 'ግባ',
        'theme': 'ገጽታ',
        
        // Home Page
        'top_games': 'ምርጥ ጨዋታዎች',
        'welcome_message': 'ወደ ጎበዝ ጨዋታዎች እንኳን በደህና መጡ',
        'play_now': 'አሁን ተጫወት',
        'coming_soon': 'በቅርቡ',
        
        // Games
        'classic_bingo': 'BINGO',
        'speed_bingo': 'ፈጣን ቢንጎ',
        'spin_win': 'አሽከርክር እና አሸንፍ',
        'kesh_kesh': 'ቀሽቀሽ',
        'fast_keno': 'ፈጣን ኬኖ',
        'minesweeper': 'ፈንጂ ጠራጊ',
        'lucky_game': 'እድለኛ ጨዋታ',
        
        // Live Chat
        'live_support': 'ቀጥታ ድጋፍ',
        'welcome_support': 'ወደ ጎበዝ ጨዋታዎች ድጋፍ እንኳን በደህና መጡ!',
        'how_help': 'ዛሬ እንዴት ልንረዳዎ እንችላለን?',
        'type_message': 'መልእክትዎን ይተይቡ...',
        'send': 'ላክ',
        
        // Common
        'balance': 'ቀሪ ሂሳብ',
        'profile': 'መገለጫ',
        'open_profile': 'መገለጫን ክፈት',
        'logout': 'ውጣ',
        'settings': 'ቅንብሮች',
        'help': 'እገዛ',
        'about': 'ስለ እኛ',
        'contact': 'አግኙን',
        'terms': 'ውሎች እና ሁኔታዎች',
        'privacy': 'የግላዊነት ፖሊሲ',
        'language': 'ቋንቋ',
        'refresh_app': 'መተግበሪያውን አድስ',
        'scan_ticket': 'ቲኬት ይቃኙ',
        'back_to_home': 'ወደ መነሻ ተመለስ',
        'deposit_bonus': 'የተቀማጭ ጉርሻ',
        'deposit_bonus_offer': 'የተቀማጭ ጉርሻ፦ በመጀመሪያ ተቀማጭ ላይ 50%',
        'deposit_bonus_limits': 'ዝቅተኛ፦ 100 ETB | ከፍተኛ ጉርሻ፦ 5,000 ETB',
        'minimum': 'ዝቅተኛ',
        'maximum_bonus': 'ከፍተኛ ጉርሻ',
        'responsible_gaming': 'ኃላፊነት ያለው ጨዋታ',
        'guide_title': 'እንዴት መጫወት እንደሚቻል',
        'guide_responsible_banner': '21+ በኃላፊነት ይጫወቱ',
        'guide_welcome_title': 'ወደ ጎበዝ ጨዋታዎች እንኳን በደህና መጡ',
        'guide_welcome_choose_game': 'ከጨዋታዎች ምናሌ ወይም ከመነሻ ገጽ ጨዋታ ይምረጡ። ክፍሎቹን፣ ደንቦቹን እና የመጫወቻ መንገዶችን ለማየት ጨዋታውን ይክፈቱ።',
        'guide_welcome_menu': 'መገለጫዎን፣ ማሳወቂያዎችን፣ ማስታወቂያዎችን፣ ቋንቋን እና የማሳያ ቅንብሮችን ከላይኛው ምናሌ ያግኙ።',
        'guide_bingo_title': 'ቢንጎ፣ ፈጣን ቢንጎ እና ይሽከርክሩ እና ያሸንፉ',
        'guide_bingo_rooms': 'የሚገኝ ክፍል ይምረጡ፤ ከመቀላቀልዎ በፊት የመግቢያ ዋጋውን እና ደንቦቹን ይመልከቱ። ምርጫዎን ያረጋግጡ እና ዙሩን በስክሪኑ ላይ ይከታተሉ።',
        'guide_bingo_numbers': 'በቁጥር ጨዋታዎች የሚጠሩትን ቁጥሮች እና የማሸነፍ ሁኔታዎችን ይከታተሉ። የጨዋታ መቆጣጠሪያዎችና ውጤቶች በእያንዳንዱ ጨዋታ ይታያሉ።',
        'guide_casino_title': 'ካሲኖ፣ ኬኖ እና ቨርቹዋል ጨዋታዎች',
        'guide_casino_instructions': 'መጀመሪያ መመሪያውን ለማየት ጨዋታውን ይክፈቱ። የመጫወቻ አማራጮችን ይምረጡ፣ የውርርድ መጠኑን ያረጋግጡ፣ ዝግጁ ሲሆኑ ብቻ ያረጋግጡ።',
        'guide_casino_rules': 'እያንዳንዱ ጨዋታ የራሱ ደንቦችና ውጤቶች አሉት። በአቅምዎ መጠን ይጫወቱ፤ ውጤቶች ዋስትና የላቸውም።',
        'guide_sports_title': 'ስፖርት፣ ቦነሶች እና የኪስ ቦርሳዎ',
        'guide_sports_explore': 'ከአሰሳ ምናሌው የስፖርት ውርርድ፣ የስፖርት ትንበያ፣ የደረጃ ሰንጠረዥ እና ወቅታዊ ማስታወቂያዎችን ይመልከቱ። ቅናሾችን ከመቀበልዎ በፊት ውሎችንና የመጨረሻ ቀኖችን ያንብቡ።',
        'guide_sports_fund': 'የተቀማጭ እና የማውጣት አማራጮችን ለማየት ገንዘብን ይጠቀሙ። ቀሪ ሂሳብዎንና የግብይት ዝርዝሮችን በመገለጫዎ ይመልከቱ።',
        'guide_responsible_title': 'በኃላፊነት ይጫወቱ',
        'guide_responsible_age': 'ዕድሜያቸው 21 እና ከዚያ በላይ ለሆኑ አዋቂዎች ብቻ። የገንዘብና የጊዜ ገደብ ያዘጋጁ፣ ኪሳራን ለመመለስ አትጫወቱ፣ መጫወት አስደሳች መሆኑ ሲያቆም እረፍት ይውሰዱ።',
        'guide_responsible_support': 'ለመሠረታዊ ፍላጎቶች የሚያስፈልግ ገንዘብ አይጠቀሙ። ቁማር ጉዳት እያስከተለ ከሆነ ያቁሙና የሚያምኑትን ሰው ድጋፍ ይጠይቁ።',
        'guide_open_full': 'ሙሉ መመሪያውን ይክፈቱ →',
        'guide_page_label': 'የመመሪያ ገጽ',
        'guide_done': 'ጨርስ',
        'guide_close': 'የእንዴት መጫወት መመሪያውን ዝጋ',

        // Common game and form controls
        'loading': 'በመጫን ላይ...',
        'error': 'ስህተት',
        'success': 'ተሳክቷል',
        'cancel': 'ሰርዝ',
        'confirm': 'አረጋግጥ',
        'close': 'ዝጋ',
        'back': 'ተመለስ',
        'next': 'ቀጣይ',
        'previous': 'ቀዳሚ',
        'submit': 'አስገባ',
        'save': 'አስቀምጥ',
        'edit': 'አስተካክል',
        'delete': 'ሰርዝ',
        'refresh': 'አድስ',
        'yes': 'አዎ',
        'no': 'አይ',
        'search': 'ፈልግ',
        'select_game': 'ጨዋታ ይምረጡ',
        'game': 'ጨዋታ',
        'points': 'ነጥቦች',
        'score': 'ውጤት',
        'wins': 'ድሎች',
        'games_played': 'የተጫወቱ ጨዋታዎች',
        'player': 'ተጫዋች',
        'players': 'ተጫዋቾች',
        'rank': 'ደረጃ',
        'username': 'የተጠቃሚ ስም',
        'password': 'የይለፍ ቃል',
        'email': 'ኢሜይል',
        'phone_number': 'ስልክ ቁጥር',
        'amount': 'መጠን',
        'total': 'ጠቅላላ',
        'history': 'ታሪክ',
        'no_history': 'ምንም ታሪክ የለም',
        'withdraw': 'ገንዘብ አውጣ',
        'wallet': 'የኪስ ቦርሳ',
        'available_balance': 'ያለው ቀሪ ሂሳብ',
        'current_balance': 'የአሁኑ ቀሪ ሂሳብ',
        'place_bet': 'ውርርድ ያስገቡ',
        'stake': 'የውርርድ መጠን',
        'start': 'ጀምር',
        'start_game': 'ጨዋታውን ጀምር',
        'play': 'ተጫወት',
        'play_again': 'እንደገና ተጫወት',
        'game_over': 'ጨዋታው ተጠናቋል',
        'winner': 'አሸናፊ',
        'waiting_for_players': 'ተጫዋቾችን በመጠበቅ ላይ...',
        'claim': 'ተቀበል',
        'buy': 'ግዛ',
        'free': 'ነፃ',
        'try_again': 'እንደገና ይሞክሩ',
        'network_error': 'የኔትወርክ ስህተት። እባክዎ እንደገና ይሞክሩ።',
        'server_error': 'አገልጋዩ ጥያቄዎን ማጠናቀቅ አልቻለም።',
        'contact_support': 'ድጋፍን ያግኙ',
        'actions': 'እርምጃዎች',
        'bonus_menu': 'የቦነስ ምናሌ',
        'games_menu': 'የጨዋታዎች ምናሌ',
        'new': 'አዲስ',
        'play_smart_win_big': 'በጥበብ ይጫወቱ። ትልቅ ያሸንፉ።',
        'status': 'ሁኔታ',
        'status_colon': 'ሁኔታ፦',
        'active': 'ንቁ',
        'inactive': 'ቦዝኗል',
        'enabled': 'ነቅቷል',
        'available': 'ይገኛል',
        'approved': 'ጸድቋል',
        'rejected': 'ውድቅ ተደርጓል',
        'pending': 'በመጠባበቅ ላይ',
        'published': 'ታትሟል',
        'suspended': 'ታግዷል',
        'visible': 'የሚታይ',
        'on': 'አብራ',
        'off': 'አጥፋ',
        'from': 'ከ',
        'to': 'ወደ',
        'today': 'ዛሬ',
        'tomorrow': 'ነገ',
        'all': 'ሁሉም',
        'all_caps': 'ሁሉም',
        'all_status': 'ሁሉም ሁኔታዎች',
        'all_time': 'ሁልጊዜ',
        'this_week': 'በዚህ ሳምንት',
        'period': 'ጊዜ',
        'date': 'ቀን',
        'description': 'መግለጫ',
        'category': 'ምድብ',
        'league': 'ሊግ',
        'leagues': 'ሊጎች',
        'role': 'ሚና',
        'action': 'እርምጃ',
        'request': 'ጥያቄ',
        'phone': 'ስልክ',
        'full_name': 'ሙሉ ስም',
        'id': 'መለያ',
        'message': 'መልእክት',
        'overview': 'አጠቃላይ እይታ',
        'total_cost': 'ጠቅላላ ወጪ፦',
        'selected_card': 'የተመረጠው ካርድ፦',
        'players_colon': 'ተጫዋቾች፦',
        'clear': 'አጽዳ',
        'checking': 'በመፈተሽ ላይ...',
        'connecting': 'በመገናኘት ላይ…',
        'healthy': 'ጤናማ',
        'enable': 'አንቃ',
        'disable': 'አሰናክል',
        'sign_out': 'ውጣ',
        'cashier_home': 'የገንዘብ ተቀባይ መነሻ',
        'cashier_desk': 'የገንዘብ ተቀባይ ዴስክ',
        'select_card': 'ካርድ ይምረጡ',
        'waiting': 'በመጠባበቅ ላይ',
        'place_bet_caps': 'ውርርድ ያስገቡ',
        'stake_caps': 'የውርርድ መጠን',
        'stake_limit_exceeded': 'የውርርድ ገደብ አልፏል',
        'health': 'ጤና',
        'stats': 'ስታቲስቲክስ',
        'fullscreen': 'ሙሉ ማያ ገጽ',
        'all_access_attempts_logged': 'ሁሉም የመዳረሻ ሙከራዎች ይመዘገባሉ',
        'unauthorized_access': 'ያልተፈቀደ መዳረሻ አይፈቀድም',
        'restricted_area': 'ይህ የተገደበ ክፍል ነው',
        'use_strong_passwords': 'ጠንካራ የይለፍ ቃሎችን ይጠቀሙ',
        'loading_cashier_account': 'የገንዘብ ተቀባይ መለያን በመጫን ላይ…',
        'car_racing': 'የመኪና ውድድር',
        'dog_racing': 'የውሻ ውድድር',
        'horse_racing': 'የፈረስ ውድድር',
        'basketball': 'ቅርጫት ኳስ',
        'ice_hockey': 'የበረዶ ሆኪ',
        'baseball': 'ቤዝቦል',
        'tennis': 'ቴኒስ',
        'volleyball': 'መረብ ኳስ',
        'handball': 'የእጅ ኳስ',
        'virtual_football_game': 'ቨርቹዋል እግር ኳስ',
        'spinwin_vr': 'ስፒን ዊን VR',
        'master_agent': 'ዋና ወኪል',
        'agent_account': 'የወኪል መለያ',
        'shop_dashboard': 'የሱቅ ዳሽቦርድ',
        'launch_display': 'ማሳያን አስጀምር',
        'calendar_period': 'የቀን መቁጠሪያ ጊዜ',
        'room_one': 'ክፍል 1',
        'round_one': 'ዙር 1',
        'round_one_select_cards': 'ዙር 1 - ካርዶችዎን ይምረጡ!',
        'cards_available': 'የሚገኙ ካርዶች፦',
        'no_selection_yet': 'እስካሁን ምርጫ የለም',
        'total_cost_short': 'ጠቅላላ ወጪ፦',
        'possible_win': 'ሊያሸንፉት የሚችሉት',
        'betting_closes_in': 'ውርርድ የሚዘጋበት ጊዜ',
        'connect_status': 'በመገናኘት ላይ',
        'hot': 'ተወዳጅ',
        'free_bonus': 'ነፃ ጉርሻ',
        'special_offers': 'ልዩ ቅናሾች',
        'promotional_posts': 'የማስተዋወቂያ ልጥፎች',
        'common_questions': 'ተደጋጋሚ ጥያቄዎች',
        'country': 'አገር፦',
        'ticket_number': 'የቲኬት ቁጥር',
        'select_club': 'ክለብ ይምረጡ',
        'menu': 'ምናሌ',
        'receipt': 'ደረሰኝ',
        'tomorrow_upper': 'ነገ',
        'today_upper': 'ዛሬ'
    }
};

const supportedLanguages = ['en', 'am'];
let currentLanguage = supportedLanguages.includes(localStorage.getItem('selectedLanguage'))
    ? localStorage.getItem('selectedLanguage')
    : supportedLanguages.includes(localStorage.getItem('siteLanguage'))
        ? localStorage.getItem('siteLanguage')
        : 'en';

const englishPhraseKeys = new Map();
const translatedAttributeSources = new WeakMap();
Object.entries(translations.en).forEach(([key, value]) => {
    const phrase = String(value).trim().toLocaleLowerCase();
    if (phrase && translations.am[key] && !englishPhraseKeys.has(phrase)) {
        englishPhraseKeys.set(phrase, key);
    }
});

function bilingualText(english, amharic) {
    const en = String(english || '').trim();
    const am = String(amharic || '').trim();
    if (!en) return am;
    if (!am || en === am) return en;
    return currentLanguage === 'am' ? am : en;
}

function translationForKey(key) {
    const english = translations.en[key];
    const amharic = translations.am[key];
    if (english && amharic) return bilingualText(english, amharic);
    return currentLanguage === 'am' ? (amharic || english || key) : (english || amharic || key);
}

function localizedText(english, amharic) {
    return bilingualText(english, amharic);
}

function translationForElement(key, element) {
    const english = translations.en[key];
    const amharic = translations.am[key];
    if (english && amharic) return localizedText(english, amharic, element);
    return currentLanguage === 'am' ? (amharic || english || key) : (english || amharic || key);
}

function translateDynamicText(value, element) {
    const newCount = value.match(/^NEW\s+(\d+)$/i);
    if (newCount) return localizedText(`NEW ${newCount[1]}`, `አዲስ ${newCount[1]}`, element);

    const playerStats = value.match(/^(\d+)\s+games?\s*·\s*(\d+)\s+wins?\s*·\s*([\d.]+%)\s+win rate$/i);
    if (playerStats) {
        const [, games, wins, rate] = playerStats;
        const gameLabel = Number(games) === 1 ? 'game' : 'games';
        const winLabel = Number(wins) === 1 ? 'win' : 'wins';
        const amharicGames = Number(games) === 1 ? 'ጨዋታ' : 'ጨዋታዎች';
        const amharicWins = Number(wins) === 1 ? 'ድል' : 'ድሎች';
        return localizedText(
            `${games} ${gameLabel} · ${wins} ${winLabel} · ${rate} win rate`,
            `${games} ${amharicGames} · ${wins} ${amharicWins} · ${rate} የማሸነፍ መጠን`,
            element
        );
    }

    const settled = value.match(/^Settled\s+(.+)$/i);
    if (settled) return localizedText(`Settled ${settled[1]}`, `ተጠናቋል ${settled[1]}`, element);
    return null;
}

function translateKnownText(root) {
    if (!root || !document.createTreeWalker) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (!parent || parent.closest('script, style, textarea, code, pre')) continue;
        if (typeof node.__bilingualOriginal !== 'string') {
            node.__bilingualOriginal = node.nodeValue;
        }

        const original = node.__bilingualOriginal;
        const trimmed = original.trim();
        const key = englishPhraseKeys.get(trimmed.toLocaleLowerCase());
        const translated = key ? translationForElement(key, parent) : translateDynamicText(trimmed, parent);
        if (!translated) continue;

        const leading = original.match(/^\s*/)[0];
        const trailing = original.match(/\s*$/)[0];
        node.nodeValue = `${leading}${translated}${trailing}`;
    }
}

function translateKnownAttributes(root) {
    if (!root || !root.querySelectorAll) return;
    const elements = [];
    if (root.nodeType === Node.ELEMENT_NODE) elements.push(root);
    elements.push(...root.querySelectorAll('[placeholder], [title], [aria-label]'));

    elements.forEach(element => {
        const attributeState = translatedAttributeSources.get(element) || {};
        ['placeholder', 'title', 'aria-label'].forEach(attribute => {
            const current = element.getAttribute(attribute);
            if (!current) return;

            const previous = attributeState[attribute];
            const source = previous && current === previous.applied ? previous.source : current;
            const trimmed = source.trim();
            const key = englishPhraseKeys.get(trimmed.toLocaleLowerCase());
            const menuCount = trimmed.match(/^(Games|Bonus) Menu,\s*(\d+)\s+new$/i);
            const promotionCount = trimmed.match(/^Promotions,\s*(\d+)\s+new$/i);
            const translated = menuCount
                ? localizedText(
                    `${menuCount[1]} Menu, ${menuCount[2]} new`,
                    `${translations.am[`${menuCount[1].toLowerCase()}_menu`]}፣ ${menuCount[2]} አዲስ`,
                    element
                )
                : promotionCount
                    ? localizedText(
                        `Promotions, ${promotionCount[1]} new`,
                        `${translations.am.promotions}፣ ${promotionCount[1]} አዲስ`,
                        element
                    )
                : key ? translationForElement(key, element) : null;
            if (!translated) return;

            attributeState[attribute] = { source, applied: translated };
            if (current !== translated) element.setAttribute(attribute, translated);
        });
        translatedAttributeSources.set(element, attributeState);
    });
}

// Initialize language on page load
function initLanguage() {
    const savedLang = supportedLanguages.includes(localStorage.getItem('selectedLanguage'))
        ? localStorage.getItem('selectedLanguage')
        : supportedLanguages.includes(localStorage.getItem('siteLanguage'))
            ? localStorage.getItem('siteLanguage')
            : 'en';
    setLanguage(savedLang);
    
    // Update language selector
    document.querySelectorAll('#languageSelector, #langSelect').forEach(selector => {
        selector.value = savedLang;
    });
    
    // Set up mutation observer to translate dynamically added content
    setupMutationObserver();
}

// Set up mutation observer for dynamic content
function setupMutationObserver() {
    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            if (mutation.type === 'attributes') {
                translateKnownAttributes(mutation.target);
                return;
            }
            mutation.addedNodes.forEach(node => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    translateElement(node);
                } else if (node.nodeType === Node.TEXT_NODE) {
                    translateKnownText(mutation.target);
                }
            });
        });
    });
    
    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['placeholder', 'title', 'aria-label']
    });
}

// Translate a specific element and its children
function translateElement(element) {
    // Translate elements with data-translate attribute
    if (element.hasAttribute && element.hasAttribute('data-translate')) {
        const key = element.getAttribute('data-translate');
        if (translations.en[key] || translations.am[key]) {
            setTranslatedText(element, translationForElement(key, element));
        }
    }
    
    // Translate placeholders
    if (element.hasAttribute && element.hasAttribute('data-translate-placeholder')) {
        const key = element.getAttribute('data-translate-placeholder');
        if (translations.en[key] || translations.am[key]) element.placeholder = translationForElement(key, element);
    }
    
    // Translate titles
    if (element.hasAttribute && element.hasAttribute('data-translate-title')) {
        const key = element.getAttribute('data-translate-title');
        if (translations.en[key] || translations.am[key]) element.title = translationForElement(key, element);
    }

    if (element.hasAttribute && element.hasAttribute('data-translate-aria-label')) {
        const key = element.getAttribute('data-translate-aria-label');
        if (translations.en[key] || translations.am[key]) element.setAttribute('aria-label', translationForElement(key, element));
    }
    
    // Translate children
    if (element.querySelectorAll) {
        element.querySelectorAll('[data-translate]').forEach(el => {
            const key = el.getAttribute('data-translate');
            if (translations.en[key] || translations.am[key]) {
                setTranslatedText(el, translationForElement(key, el));
            }
        });
        
        element.querySelectorAll('[data-translate-placeholder]').forEach(el => {
            const key = el.getAttribute('data-translate-placeholder');
            if (translations.en[key] || translations.am[key]) el.placeholder = translationForElement(key, el);
        });
        
        element.querySelectorAll('[data-translate-title]').forEach(el => {
            const key = el.getAttribute('data-translate-title');
            if (translations.en[key] || translations.am[key]) el.title = translationForElement(key, el);
        });

        element.querySelectorAll('[data-translate-aria-label]').forEach(el => {
            const key = el.getAttribute('data-translate-aria-label');
            if (translations.en[key] || translations.am[key]) el.setAttribute('aria-label', translationForElement(key, el));
        });
    }

    translateKnownText(element);
    translateKnownAttributes(element);
}

function setTranslatedText(element, value) {
    if (!element || !value) return;
    const textNode = Array.from(element.childNodes).find(node =>
        node.nodeType === Node.TEXT_NODE && node.nodeValue.trim()
    );
    if (textNode) {
        textNode.nodeValue = value;
    } else if (element.childElementCount === 0) {
        element.textContent = value;
    }
}

// Set language
function setLanguage(lang) {
    currentLanguage = supportedLanguages.includes(lang) ? lang : 'en';
    localStorage.setItem('siteLanguage', currentLanguage);
    localStorage.setItem('selectedLanguage', currentLanguage);
    document.querySelectorAll('#langSelect, #languageSelector').forEach(selector => {
        selector.value = currentLanguage;
    });
    
    // Update HTML lang attribute
    document.documentElement.lang = currentLanguage;
    
    // Translate all elements with data-translate attribute
    translatePage();
    
    console.log('Language changed to:', currentLanguage === 'en' ? 'English' : 'Amharic');
}

// Translate page
function translatePage() {
    translateElement(document.body);
}

// Change language from selector
function changeLanguage(lang) {
    setLanguage(lang);
    
    // Trigger custom event for other scripts to react
    window.dispatchEvent(new CustomEvent('languageChanged', { detail: { language: lang } }));
}

// Get translation
function t(key) {
    return translationForKey(key);
}

// Initialize on DOM load
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLanguage);
} else {
    // DOM already loaded
    initLanguage();
}

// Export functions
window.changeLanguage = changeLanguage;
window.t = t;
window.bilingualText = bilingualText;
window.initLanguage = initLanguage;
