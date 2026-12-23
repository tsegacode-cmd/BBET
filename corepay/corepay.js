const METHOD_NAMES = {
    telebirr: 'Telebirr',
    cbe: 'CBE BIRR',
    ebirr: 'KAAFIEBIRR',
    kaafiebirr: 'KAAFIEBIRR',
    coopayebirr: 'COOPAYEBIRR',
    mpesa: 'MPESA',
    boa: 'BOA',
    zemen: 'ZEMEN',
    siinqee: 'SIINQEE',
    bank: 'Bank / Wallet'
};
const PAGE_SIZE = 50;
const pageQuery = new URLSearchParams(window.location.search);
const profilePopupMode = pageQuery.get('profilePopup') === '1';
const onlineOwnShopOnly = pageQuery.get('recipientRule') === 'online-own-shop';
const masterAgentPayoutMode = pageQuery.get('agentPayout') === '1';
let adminAgentPayoutContext = pageQuery.get('portal') === 'admin';
if (!adminAgentPayoutContext) {
    try {
        adminAgentPayoutContext = window.top.location.pathname.startsWith('/admin/');
    } catch (error) {
        adminAgentPayoutContext = false;
    }
}
let masterAgentAvailableBalance = 0;
let masterAgentWithdrawalAvailable = false;
let masterAgentPayoutAccounts = [];
let receiptScanInProgress = false;
let corepayPayoutUserRole = '';
let currentAssignmentToken = '';
const state = {
    agents: [],
    agentId: null,
    paymentOptions: [],
    selectedPaymentOptionKey: '',
    assigningPaymentOption: false,
    type: 'deposit',
    guideStep: 0,
    requestPage: 1,
    requestTotalPages: 1,
    payoutPage: 1,
    payoutTotalPages: 1,
    language: (localStorage.getItem('selectedLanguage') || localStorage.getItem('siteLanguage') ||
        localStorage.getItem('corepayLanguage')) === 'am' ? 'am' : 'en'
};

function agentPortalHeaders(headers = {}) {
    return adminAgentPayoutContext
        ? { ...headers, 'X-Agent-Portal': 'admin' }
        : headers;
}

const amharic = {
    'Back to Shop': 'ወደ ሱቅ ተመለስ',
    'Back to Agent Dashboard': 'ወደ ወኪል ዳሽቦርድ ተመለስ',
    'MASTER AGENT WALLET TRANSFER': 'የዋና ወኪል የኪስ ቦርሳ ማስተላለፍ',
    'Send a withdrawal to an Own Shop': 'ወደ ራስ ሱቅ የወጪ ጥያቄ ይላኩ',
    'After the Own Shop approves, the amount is deducted from your Master Agent wallet and credited to the Own Shop wallet. The Own Shop does not need to fund this transfer.': 'የራስ ሱቁ ካጸደቀ በኋላ መጠኑ ከዋና ወኪሉ የኪስ ቦርሳ ይቀነሳል እና ወደ ራስ ሱቁ ይገባል። ሱቁ ይህን ማስተላለፍ አስቀድሞ መክፈል አያስፈልገውም።',
    'Available wallet balance:': 'የሚገኝ የኪስ ቦርሳ ቀሪ ሂሳብ፦',
    'Own Shop account': 'የራስ ሱቅ መለያ',
    'Payout method': 'የክፍያ ዘዴ',
    'Send to Own Shop for review': 'ለግምገማ ወደ ራስ ሱቅ ይላኩ',
    'Checking Master Agent access…': 'የዋና ወኪል መዳረሻን በማረጋገጥ ላይ…',
    'Select an Own Shop': 'ራስ ሱቅ ይምረጡ',
    'Loading Own Shops…': 'ራስ ሱቆችን በመጫን ላይ…',
    'AGENT-ASSISTED PAYMENTS': 'በወኪል የሚታገዙ ክፍያዎች',
    'GOBEZ': 'GOBEZ',
    'GAMES': 'GAMES',
    'Choose a unique online bank or wallet brand to view its protected account details.': 'የተጠበቀውን የመለያ መረጃ ለማየት በመስመር ላይ ያለ ልዩ የባንክ ወይም የኪስ ቦርሳ ስም ይምረጡ።',
    'Each online bank or wallet brand is listed once. Choose a protected account to view its payment details.': 'እያንዳንዱ በመስመር ላይ ያለ የባንክ ወይም የኪስ ቦርሳ ስም አንድ ጊዜ ብቻ ይታያል። የክፍያ ዝርዝሩን ለማየት የተጠበቀ መለያ ይምረጡ።',
    'Choose a bank or wallet to view its protected account details.': 'የተጠበቀውን የመለያ መረጃ ለማየት ባንክ ወይም የኪስ ቦርሳ ይምረጡ።',
    'No online bank or wallet accounts are available right now. Refresh this page later to try again.': 'አሁን በመስመር ላይ ያሉ የባንክ ወይም የኪስ ቦርሳ መለያዎች የሉም። በኋላ ገጹን አድስና እንደገና ሞክር።',
    'Loading available bank and wallet accounts…': 'የሚገኙ የባንክ እና የኪስ ቦርሳ መለያዎችን በመጫን ላይ…',
    'Available online': 'በመስመር ላይ ይገኛል',
    'Choose account': 'መለያ ይምረጡ',
    'Choose a bank or wallet first': 'መጀመሪያ ባንክ ወይም የኪስ ቦርሳ ይምረጡ',
    'Choose an available bank or wallet before making a payment.': 'ክፍያ ከመፈጸምዎ በፊት የሚገኝ ባንክ ወይም የኪስ ቦርሳ ይምረጡ።',
    'Submit the request and wait for the recipient to review it.': 'ጥያቄውን ያስገቡ እና ተቀባዩ እስኪገመግመው ይጠብቁ።',
    'The wallet is credited only after the recipient reviews and accepts your request.': 'ተቀባዩ ጥያቄዎን ከገመገመ እና ከተቀበለ በኋላ ብቻ ወረቱ ይጨምራል።',
    'Pay or request a withdrawal with an available COREPAY recipient. Requests to offline Own Shops wait for review until they come online.': 'በCOREPAY ተቀባይ ገንዘብ ይክፈሉ ወይም የወጪ ጥያቄ ያቅርቡ። ወደ ከመስመር ውጭ ያሉ የራስ ሱቆች የሚላኩ ጥያቄዎች ሱቁ እስኪገናኝ ድረስ ለግምገማ ይጠብቃሉ።',
    'COREPAY request type': 'የCOREPAY ጥያቄ አይነት',
    'Return to Shop': 'ወደ ሱቅ ተመለስ',
    'COREPAY logo': 'የCOREPAY አርማ',
    'Select an online agent and a payment method.': 'በመስመር ላይ ያለ ወኪል እና የክፍያ ዘዴ ይምረጡ።',
    "Send the exact amount to that agent's displayed phone number using the selected service.": 'የተመረጠውን አገልግሎት በመጠቀም ትክክለኛውን መጠን በወኪሉ ስልክ ቁጥር ይላኩ።',
    'Enter the amount and attach a JPG/PNG receipt. A transaction ID is optional.': 'መጠኑን ያስገቡ እና JPG/PNG ደረሰኝ ያያይዙ። የግብይት መለያ አማራጭ ነው።',
    'Submit the request and wait for the agent to review it.': 'ጥያቄውን ያስገቡ እና ወኪሉ እስኪገመግመው ይጠብቁ።',
    'Never share your password, PIN, or one-time code.': 'የይለፍ ቃልዎን፣ PIN ወይም የአንድ ጊዜ ኮድዎን ፈጽሞ አያጋሩ።',
    "Follow each step and wait patiently for the agent's review. Thank you for using COREPAY. Best regards.": 'እያንዳንዱን ደረጃ ይከተሉ እና ወኪሉ እስኪገመግም በትዕግስት ይጠብቁ። COREPAYን ስለተጠቀሙ እናመሰግናለን። ከሰላምታ ጋር።',
    'The wallet is credited only after the assigned agent accepts your request.': 'የተመደበው ወኪል ጥያቄዎን ከተቀበለ በኋላ ብቻ ወረቱ ይጨምራል።',
    'AGENT WITHDRAWALS': 'የወኪል ወጪዎች',
    'Agent withdrawal requests are routed to one Own Shop. Its online or offline status is shown; Master Agents are not shown.': 'የወኪል የወጪ ጥያቄዎች ወደ አንድ የራስ ሱቅ ይላካሉ። የመስመር ላይ ሁኔታው ይታያል፤ ዋና ወኪሎች አይታዩም።',
    'The Own Shop is shown whether online or offline. Offline requests wait until the shop is back online.': 'የራስ ሱቁ በመስመር ላይም ሆነ ከመስመር ውጭ ሁኔታ ይታያል። ከመስመር ውጭ ያሉ ጥያቄዎች ሱቁ እስኪገናኝ ይጠብቃሉ።',
    "The player's parent account is preferred when online; otherwise requests are balanced across all eligible online recipients.": 'የተጫዋቹ ወላጅ መለያ በመስመር ላይ ሲሆን ቅድሚያ ይሰጠዋል፤ ካልሆነ ጥያቄዎች በሁሉም ብቁ የመስመር ላይ ተቀባዮች መካከል በሚዛን ይመደባሉ።',
    'Deposit': 'ገቢ ማድረግ',
    'Withdraw': 'ወጪ ማድረግ',
    'Time left for deposit reminder:': 'ለገቢ ማስታወሻ የቀረው ጊዜ፦',
    'COREPAY recipients': 'የCOREPAY ተቀባዮች',
    'Select a recipient. Online status is shown for each agent and Own Shop.': 'ተቀባይ ይምረጡ። የእያንዳንዱ ወኪል እና የራስ ሱቅ ሁኔታ ይታያል።',
    'Refresh': 'አድስ',
    'Search by agent name or phone': 'በወኪል ስም ወይም ስልክ ይፈልጉ',
    'Enter a name or phone number': 'ስም ወይም ስልክ ቁጥር ያስገቡ',
    'Agent availability': 'የወኪል መገኘት ሁኔታ',
    'All agents': 'ሁሉም ወኪሎች',
    'Finding online agents…': 'በመስመር ላይ ያሉ ወኪሎችን በመፈለግ ላይ…',
    'Finding the Own Shop…': 'የራስ ሱቁን በመፈለግ ላይ…',
    'No Own Shop recipient is available. Refresh this page later to try again.': 'የራስ ሱቅ ተቀባይ አልተገኘም። እንደገና ለመሞከር ገጹን በኋላ ያድሱ።',
    'No agents are online right now. Refresh this page later to try again.': 'አሁን በመስመር ላይ ያሉ ወኪሎች የሉም። እንደገና ለመሞከር ገጹን በኋላ ያድሱ።',
    'No recipients match your search.': 'ከፍለጋዎ ጋር የሚዛመድ ተቀባይ የለም።',
    'PAYMENT INSTRUCTIONS': 'የክፍያ መመሪያዎች',
    'Pay only the online agent shown above': 'ከላይ ለታየው በመስመር ላይ ያለ ወኪል ብቻ ይክፈሉ',
    'Payment method': 'የክፍያ ዘዴ',
    'Telebirr': 'ቴሌብር',
    'CBE BIRR': 'ሲቢኢ ብር',
    'E-BIRR': 'ኢ-ብር',
    'Guaranteed': 'ዋስትና ያለው',
    'Protected & Guaranteed by Partner': 'በአጋር የተጠበቀ እና ዋስትና ያለው',
    'Online': 'በመስመር ላይ',
    'Offline': 'ከመስመር ውጭ',
    'Master Agent': 'ዋና ወኪል',
    'Own Shop · Gobez Games': 'የራስ ሱቅ · Gobez Games',
    'Select agent': 'ወኪል ይምረጡ',
    'Selected': 'ተመርጧል',
    'Selected · Offline': 'ተመርጧል · ከመስመር ውጭ',
    'Select offline shop': 'ከመስመር ውጭ ያለውን ሱቅ ይምረጡ',
    'Verified': 'የተረጋገጠ',
    'One Own Shop recipient is shown': 'አንድ የራስ ሱቅ ተቀባይ ታይቷል',
    'requests can be queued while offline': 'ከመስመር ውጭ ሳለ ጥያቄዎች በወረፋ ሊጠብቁ ይችላሉ',
    'online recipient': 'በመስመር ላይ ያለ ተቀባይ',
    'online recipients': 'በመስመር ላይ ያሉ ተቀባዮች',
    'available.': 'ይገኛሉ።',
    'Offline Own Shop requests can be queued.': 'ከመስመር ውጭ ያሉ የራስ ሱቅ ጥያቄዎች በወረፋ ሊጠብቁ ይችላሉ።',
    'No recipients match your search.': 'ከፍለጋዎ ጋር የሚዛመድ ተቀባይ የለም።',
    'Submit a deposit request': 'የገቢ ጥያቄ ያስገቡ',
    'Submit a withdrawal request': 'የወጪ ጥያቄ ያስገቡ',
    'The wallet is credited only after the assigned agent accepts your request.': 'የተመደበው ወኪል ጥያቄዎን ከተቀበለ በኋላ ብቻ ወረቱ ይጨምራል።',
    'Enter the bank or wallet and account holder for your payout. If accepted, the requested amount is deducted from your wallet and transferred to the assigned agent for payout.': 'ለክፍያዎ የባንክ ወይም የኪስ ቦርሳ መረጃን እና የመለያ ባለቤትን ያስገቡ። ከተቀበለ የተጠየቀው መጠን ከወረትዎ ይቀነሳል እና ለክፍያ ወደ ወኪሉ ይተላለፋል።',
    'Amount (ETB)': 'መጠን (ETB)',
    'Transaction ID': 'የግብይት መለያ',
    '(optional)': '(አማራጭ)',
    'Payment reference': 'የክፍያ ማጣቀሻ',
    'Bank or wallet name': 'የባንክ ወይም የኪስ ቦርሳ ስም',
    'Select your payout bank or wallet': 'ለክፍያዎ ባንክ ወይም የኪስ ቦርሳ ይምረጡ',
    'Choose a bank or wallet': 'ባንክ ወይም የኪስ ቦርሳ ይምረጡ',
    'Other bank or wallet': 'ሌላ ባንክ ወይም የኪስ ቦርሳ',
    'Other bank or wallet name': 'የሌላ ባንክ ወይም የኪስ ቦርሳ ስም',
    'Ethiopian wallets': 'የኢትዮጵያ የኪስ ቦርሳዎች',
    'Ethiopian banks': 'የኢትዮጵያ ባንኮች',
    'Account or wallet number': 'የመለያ ወይም የኪስ ቦርሳ ቁጥር',
    'Account holder name': 'የመለያ ባለቤት ስም',
    'Saved payout account (optional)': 'የተቀመጠ የክፍያ መለያ (አማራጭ)',
    'Enter account details below': 'የመለያ ዝርዝሮችን ከታች ያስገቡ',
    'Receipt': 'ደረሰኝ',
    '(required JPG/PNG, max 1.5 MB)': '(JPG/PNG ያስፈልጋል፣ ከፍተኛው 1.5 MB)',
    'Send deposit request': 'የገቢ ጥያቄ ላክ',
    'Send withdrawal request': 'የወጪ ጥያቄ ላክ',
    'Your request history': 'የጥያቄዎ ታሪክ',
    'Only your account requests, agent decisions, receipts, and messages': 'የመለያዎ ጥያቄዎች፣ የወኪል ውሳኔዎች፣ ደረሰኞች እና መልዕክቶች ብቻ',
    'Loading your requests…': 'ጥያቄዎችዎን በመጫን ላይ…',
    'COREPAY DEPOSIT REMINDER': 'የCOREPAY ገቢ ማስታወሻ',
    'Please complete your deposit': 'እባክዎ ገቢ ማድረጉን ያጠናቅቁ',
    'Follow these steps to submit your deposit request:': 'የገቢ ጥያቄዎን ለማስገባት እነዚህን ደረጃዎች ይከተሉ፦',
    'Continue deposit': 'ገቢ ማድረጉን ቀጥል',
    'COREPAY messages': 'የCOREPAY መልዕክቶች',
    'Message': 'መልዕክት',
    'Write a message': 'መልዕክት ይጻፉ',
    'Send message': 'መልዕክት ላክ',
    'Close': 'ዝጋ',
    'COREPAY AI assistant': 'የCOREPAY AI አጋዥ',
    'COREPAY assistant': 'የCOREPAY አጋዥ',
    'Step-by-step guide': 'ደረጃ በደረጃ መመሪያ',
    'Next step': 'ቀጣይ ደረጃ',
    'Start again': 'እንደገና ጀምር',
    'not selected': 'አልተመረጠም',
    'not assigned': 'አልተመደበም',
    'In the Transaction / Payment Reference field, enter the genuine full SMS text, the complete bank reference (FT.../TXN ID), or the original receipt link when available. Never invent, alter, or copy another person’s reference.': 'በTransaction / Payment Reference መስኩ እውነተኛውን ሙሉ SMS፣ ሙሉ የባንክ ማጣቀሻ (FT.../TXN ID) ወይም ካለ የመጀመሪያውን የደረሰኝ ሊንክ ያስገቡ። የሐሰት ወይም የተቀየረ ማጣቀሻ አይጠቀሙ።',
    'CBE: Provide the FT... reference number, or the full SMS or original receipt link. Older FT references may also rely on matching the receiver account.': 'CBE: የFT... ማጣቀሻ ቁጥሩን፣ ወይም ሙሉ SMS/የመጀመሪያውን የደረሰኝ ሊንክ ያቅርቡ። የቆዩ FT ማጣቀሻዎች የተቀባዩ መለያ መዛመድንም ሊፈልጉ ይችላሉ።',
    'Telebirr: Provide the Transaction/Reference ID and the full SMS or receipt details if requested.': 'Telebirr: የTransaction/Reference ID እና ከተጠየቀ ሙሉ SMS ወይም የደረሰኝ ዝርዝር ያቅርቡ።',
    'CBE Birr: Provide the Transaction/Reference ID and the full SMS or receipt details if requested.': 'CBE Birr: የTransaction/Reference ID እና ከተጠየቀ ሙሉ SMS ወይም የደረሰኝ ዝርዝር ያቅርቡ።',
    'KAAFIEBIRR: Provide the Transaction/Reference ID and the full SMS or receipt details if requested.': 'KAAFIEBIRR: የTransaction/Reference ID እና ከተጠየቀ ሙሉ SMS ወይም የደረሰኝ ዝርዝር ያቅርቡ።',
    'If verification is pending or Verify.ET reports not_found, your deposit stays under review while it is checked; this is not an automatic rejection.': 'ማረጋገጫው በመጠባበቅ ላይ ከሆነ ወይም Verify.ET not_found ካሳየ፣ ተቀማጩ እየተጣራ በግምገማ ላይ ይቆያል፤ በራስ-ሰር ውድቅ አይደረግም።',
    'No COREPAY requests yet.': 'እስካሁን የCOREPAY ጥያቄዎች የሉም።',
    'No receipt uploaded': 'ደረሰኝ አልተጫነም',
    'No messages yet.': 'እስካሁን መልዕክት የለም።',
    'Agent message': 'የወኪል መልዕክት',
    'Root message': 'የRoot መልዕክት',
    'Message agent': 'ለወኪሉ መልዕክት ላክ',
    'Message Root': 'ለRoot መልዕክት ላክ',
    'Agent:': 'ወኪል፦',
    'Submitted:': 'የቀረበበት ጊዜ፦',
    'Page': 'ገጽ',
    'of': 'ከ',
    'Prev': 'ቀዳሚ',
    'Next': 'ቀጣይ',
    'Deposit': 'ገቢ ማድረግ',
    'Withdraw': 'ወጪ ማድረግ',
    'Estimated response time': 'የምላሽ ጊዜ ግምት',
    'This is an estimate, not a guarantee.': 'ይህ ግምት ነው፣ ዋስትና አይደለም።'
};
Object.assign(amharic, {
    'Close deposit reminder': 'የገቢ ማስታወሻን ዝጋ',
    'Return to Agent Dashboard': 'ወደ ወኪል ዳሽቦርድ ተመለስ',
    'Close messages': 'መልዕክቶችን ዝጋ',
    'Close receipt': 'ደረሰኙን ዝጋ',
    'COREPAY receipt': 'የCOREPAY ደረሰኝ',
    'COREPAY payout receipt': 'የCOREPAY ክፍያ ደረሰኝ',
    'COREPAY guided assistant': 'የCOREPAY የሚመራ አጋዥ',
    'Select an online agent and a payment method.': 'በመስመር ላይ ያለ ወኪል እና የክፍያ ዘዴ ይምረጡ።',
    'Send the exact amount to that agent\'s displayed phone number using the selected service.': 'የተመረጠውን አገልግሎት በመጠቀም ትክክለኛውን መጠን በወኪሉ ስልክ ቁጥር ይላኩ።',
    'Enter the amount and attach a JPG/PNG receipt. A transaction ID is optional.': 'መጠኑን ያስገቡ እና JPG/PNG ደረሰኝ ያያይዙ። የግብይት መለያ አማራጭ ነው።',
    'Submit the request and wait for the agent to review it.': 'ጥያቄውን ያስገቡ እና ወኪሉ እስኪገመግመው ይጠብቁ።',
    'Return to Shop': 'ወደ ሱቅ ተመለስ',
    'Find COREPAY recipients': 'የCOREPAY ተቀባዮችን ፈልግ',
    'Send or request a payout securely through COREPAY.': 'በCOREPAY በደህንነት ይላኩ ወይም ክፍያ ይጠይቁ።'
});
document.getElementById('masterAgentPayoutMethod').addEventListener('change', updateCorepayBankInstructions);
document.getElementById('masterAgentPayoutBankName').addEventListener('input', updateCorepayBankInstructions);
Object.assign(amharic, {
    'Close deposit reminder': 'የገቢ ማስታወሻን ዝጋ',
    'Return to Agent Dashboard': 'ወደ ወኪል ዳሽቦርድ ተመለስ',
    'Close messages': 'መልዕክቶችን ዝጋ',
    'Close receipt': 'ደረሰኙን ዝጋ',
    'COREPAY receipt': 'የCOREPAY ደረሰኝ',
    'COREPAY payout receipt': 'የCOREPAY ክፍያ ደረሰኝ',
    'COREPAY guided assistant': 'የCOREPAY የሚመራ አጋዥ',
    'Select an online agent before making a payment.': 'ክፍያ ከማድረግዎ በፊት በመስመር ላይ ያለ ወኪል ይምረጡ።',
    'Amount deducted from wallet': 'ከወረት የተቀነሰ መጠን',
    'Wallet deduction': 'የወረት ቅነሳ',
    'Amount deducted if accepted': 'ከተቀበለ ከወረት የሚቀነስ መጠን',
    'Not deducted': 'አልተቀነሰም',
    'Payout bank/wallet:': 'የክፍያ ባንክ/ኪስ ቦርሳ፦',
    'Account/wallet number:': 'የመለያ/ኪስ ቦርሳ ቁጥር፦',
    'Account holder:': 'የመለያ ባለቤት፦',
    'Transaction ID:': 'የግብይት መለያ፦',
    'Phone number unavailable': 'የስልክ ቁጥር አይገኝም',
    'Own Shop': 'የራስ ሱቅ',
    'SEND MONEY TO THIS PARTNER': 'ገንዘብ ወደዚህ አጋር ይላኩ',
    'SELECTED WITHDRAWAL PARTNER': 'የተመረጠው የወጪ አጋር',
    'PAYMENT METHOD:': 'የክፍያ ዘዴ፦',
    'PAYOUT METHOD:': 'የክፍያ ዘዴ፦',
    'SEND MONEY TO': 'ገንዘብ ወደዚህ ይላኩ',
    'COREPAY PARTNER': 'የCOREPAY አጋር',
    'PAYMENT PROVIDER': 'የክፍያ አቅራቢ',
    'PAYOUT PROVIDER': 'የክፍያ አቅራቢ',
    'Own Shop is OFFLINE': 'የራስ ሱቅ ከመስመር ውጭ ነው',
    'Partner is ONLINE': 'አጋሩ በመስመር ላይ ነው',
    'Please sign in again before sending a COREPAY request.': 'COREPAY ጥያቄ ከመላክዎ በፊት እባክዎ እንደገና ይግቡ።',
    'Choose an available COREPAY recipient first.': 'መጀመሪያ የሚገኝ COREPAY ተቀባይ ይምረጡ።',
    'Enter an amount from 10 ETB to 1,000,000 ETB.': 'ከ10 ETB እስከ 1,000,000 ETB ያለ መጠን ያስገቡ።',
    'Upload a JPG or PNG receipt before sending the request.': 'ጥያቄውን ከመላክዎ በፊት JPG ወይም PNG ደረሰኝ ያስገቡ።',
    'Choose a bank or wallet and enter its account number and the account holder name for your payout.': 'ለክፍያዎ ባንክ ወይም የኪስ ቦርሳ ይምረጡ፣ የመለያ ቁጥር እና የመለያ ባለቤት ስም ያስገቡ።',
    'Submitting your request…': 'ጥያቄዎን በማስገባት ላይ…',
    'Message sent.': 'መልዕክቱ ተልኳል።',
    'Sign in to see your COREPAY request history.': 'የCOREPAY ጥያቄ ታሪክዎን ለማየት ይግቡ።',
    'Sign in again to view messages.': 'መልዕክቶችን ለማየት እንደገና ይግቡ።',
    'Sign in again to view this receipt.': 'ይህን ደረሰኝ ለማየት እንደገና ይግቡ።',
    'Loading messages…': 'መልዕክቶችን በመጫን ላይ…',
    'Loading your COREPAY requests…': 'የCOREPAY ጥያቄዎችዎን በመጫን ላይ…',
    'Could not submit your request.': 'ጥያቄዎን ማስገባት አልተቻለም።',
    'No receipt uploaded': 'ደረሰኝ አልተጫነም'
});
Object.assign(amharic, {
    'Search by account holder, bank, or account number': 'በመለያ ባለቤት፣ ባንክ ወይም ቁጥር ይፈልጉ',
    '1. Choose an available recipient and confirm the saved account holder and number.': '1. ያለ ተቀባይ ይምረጡ እና የመለያ ባለቤቱንና ቁጥሩን ያረጋግጡ።',
    '2. Select one of the recipient’s saved wallets or bank accounts and pay the exact amount.': '2. ከተቀባዩ የተቀመጡ የኪስ ቦርሳ ወይም የባንክ ሂሳቦች አንዱን ይምረጡ እና ትክክለኛውን መጠን ይክፈሉ።',
    '3. Submit the amount with a JPG/PNG receipt. A transaction ID is optional.': '3. መጠኑን ከJPG/PNG ደረሰኝ ጋር ያስገቡ። የግብይት መለያ አማራጭ ነው።',
    '4. Wait for the agent to accept or reject the request. Never share your PIN, password, or one-time code.': '4. ወኪሉ ጥያቄውን እስኪቀበል ወይም እስኪከለክል ይጠብቁ። PIN፣ የይለፍ ቃል ወይም የአንድ ጊዜ ኮድዎን ፈጽሞ አያጋሩ።',
    '1. Choose an agent marked online and select your preferred payment service.': '1. በመስመር ላይ የተመለከተ ወኪል እና የሚመርጡትን የክፍያ አገልግሎት ይምረጡ።',
    '2. Enter the amount, bank or wallet name, and account holder name for the payout.': '2. መጠኑን፣ የባንክ ወይም የኪስ ቦርሳ ስምን እና የመለያ ባለቤት ስምን ያስገቡ።',
    '3. Submit the request and wait for the agent to review it. No receipt or transaction ID is needed.': '3. ጥያቄውን ያስገቡ እና ወኪሉ እስኪገመግመው ይጠብቁ። ደረሰኝ ወይም የግብይት መለያ አያስፈልግም።',
    '4. If accepted, your requested withdrawal amount is deducted from your wallet and transferred to the assigned agent wallet for payout. COREPAY does not request your PIN or one-time code.': '4. ከተቀበለ፣ የተጠየቀው የወጪ መጠን ከወረትዎ ተቀንሶ ለክፍያ ወደ ተመደበው ወኪል ይተላለፋል። COREPAY PIN ወይም የአንድ ጊዜ ኮድ አይጠይቅም።',
    'COREPAY DEPOSIT REMINDER': 'የCOREPAY ገቢ ማስታወሻ',
    'Close deposit reminder': 'የገቢ ማስታወሻን ዝጋ',
    'Verified': 'የተረጋገጠ'
});
Object.assign(amharic, {
    'View deposit receipt': 'የገቢ ደረሰኝ ይመልከቱ',
    'View payout receipt': 'የክፍያ ደረሰኝ ይመልከቱ',
    'View payout receipt (PDF)': 'የክፍያ ደረሰኝ ይመልከቱ (PDF)',
    'Sign in to continue': 'ለመቀጠል ይግቡ',
    'Sign in again to load your preferred agents': 'የመረጧቸውን ወኪሎች ለመጫን እንደገና ይግቡ',
    'Active customer account not found': 'ንቁ የደንበኛ መለያ አልተገኘም',
    'Could not load online agents': 'በመስመር ላይ ያሉ ወኪሎችን መጫን አልተቻለም',
    'Could not load your COREPAY requests': 'የCOREPAY ጥያቄዎችዎን መጫን አልተቻለም',
    'Could not load request messages': 'የጥያቄ መልዕክቶችን መጫን አልተቻለም',
    'Choose a recipient and enter a message': 'ተቀባይ ይምረጡ እና መልዕክት ያስገቡ',
    'Could not send message': 'መልዕክቱን መላክ አልተቻለም',
    'Enter a valid request type, payment method, online agent, and amount from 10 ETB to 1,000,000 ETB': 'ትክክለኛ የጥያቄ አይነት፣ የክፍያ ዘዴ፣ በመስመር ላይ ያለ ወኪል እና ከ10 ETB እስከ 1,000,000 ETB መጠን ያስገቡ',
    'Enter the bank or wallet name, account or wallet number, and account holder name for your withdrawal': 'ለወጪዎ የባንክ ወይም የኪስ ቦርሳ ስም፣ የመለያ ቁጥር እና የመለያ ባለቤት ስም ያስገቡ',
    'Withdrawal amount is greater than your available balance': 'የወጪ መጠኑ ካለው ቀሪ ሂሳብ ይበልጣል',
    'Choose the Own Shop recipient and refresh the list before continuing.': 'ከመቀጠልዎ በፊት የራስ ሱቅ ተቀባይን ይምረጡ እና ዝርዝሩን ያድሱ።',
    'That recipient is no longer available for your account. Refresh the recipient list and choose another.': 'ያ ተቀባይ ለመለያዎ ከእንግዲህ አይገኝም። የተቀባዮችን ዝርዝር ያድሱ እና ሌላ ይምረጡ።',
    'Could not submit the COREPAY request': 'የCOREPAY ጥያቄውን ማስገባት አልተቻለም',
    'No receipt was attached': 'ደረሰኝ አልተያያዘም'
});
Object.assign(amharic, {
    'No reason provided.': 'ምንም ምክንያት አልተሰጠም።',
    'Could not read the selected screenshot.': 'የተመረጠውን ስክሪንሾት ማንበብ አልተቻለም።',
    'The uploaded image does not match its JPG or PNG file type': 'የተጫነው ምስል JPG ወይም PNG የፋይል አይነት ጋር አይዛመድም።',
    'Choose a JPG or PNG screenshot smaller than 1.5 MB.': 'ከ1.5 MB ያነሰ JPG ወይም PNG ስክሪንሾት ይምረጡ።',
    'Choose a JPG or PNG receipt smaller than 1.5 MB': 'ከ1.5 MB ያነሰ JPG ወይም PNG ደረሰኝ ይምረጡ።',
    'Receipt must be a JPG or PNG image': 'ደረሰኙ JPG ወይም PNG ምስል መሆን አለበት።',
    'Receipt must be smaller than 1.5 MB': 'ደረሰኙ ከ1.5 MB ያነሰ መሆን አለበት።',
    'Failed to fetch': 'ከአገልጋዩ ጋር መገናኘት አልተቻለም።',
    'Enter the bank or wallet name, account or wallet number, and account holder name for the payout.': 'ለክፍያው የባንክ ወይም የኪስ ቦርሳ ስም፣ የመለያ ቁጥር እና የመለያ ባለቤት ስም ያስገቡ።',
    'Agent message:': 'የወኪል መልዕክት፦',
    'Root message:': 'የRoot መልዕክት፦',
    'Only pending or rejected requests can be deleted': 'በመጠባበቅ ላይ ወይም ውድቅ የተደረጉ ጥያቄዎች ብቻ ሊሰረዙ ይችላሉ',
    'Could not load receipt': 'ደረሰኙን መጫን አልተቻለም',
    'Could not load request messages': 'የጥያቄ መልዕክቶችን መጫን አልተቻለም',
    'Invalid COREPAY request ID': 'የCOREPAY ጥያቄ መለያ ልክ አይደለም',
    'COREPAY request not found': 'የCOREPAY ጥያቄ አልተገኘም',
    'Could not load your COREPAY request history': 'የCOREPAY ጥያቄ ታሪክዎን መጫን አልተቻለም'
});
const translatableNodes = new WeakMap();
const translatableAttributes = new WeakMap();
const responseEstimateConfig = (() => {
    const parse = (value, fallback) => {
        const number = Number(value);
        return Number.isInteger(number) ? Math.min(25, Math.max(1, number)) : fallback;
    };
    const minDays = parse(document.body.dataset.responseEstimateMinDays, 1);
    const maxDays = Math.max(minDays, parse(document.body.dataset.responseEstimateMaxDays, 25));
    return { minDays, maxDays };
})();

function translate(value) {
    if (state.language !== 'am') return value;
    if (amharic[value]) return amharic[value];
    let match = value.match(/^Finding an online account for (.+)…$/);
    if (match) return `${translate(match[1])} የመስመር ላይ መለያ በመፈለግ ላይ…`;
    match = value.match(/^Selected bank\/wallet: (.+)\. Assigned account: (.+)\.$/);
    if (match) return `የተመረጠው ባንክ/ኪስ ቦርሳ፦ ${translate(match[1])}። የተመደበው መለያ፦ ${match[2] === 'not assigned' ? translate(match[2]) : match[2]}።`;
    match = value.match(/^Pay the exact amount in ETB to the assigned account\. Keep it within the deposit limits: ([\d,]+) to ([\d,]+) ETB\.$/);
    if (match) return `ትክክለኛውን መጠን በETB ወደ ተመደበው መለያ ይክፈሉ። በገቢ ገደቡ ውስጥ ይቆዩ፦ ${match[1]} እስከ ${match[2]} ETB።`;
    match = value.match(/^Bank transfer \((.+)\): Provide the transaction\/FT reference and make sure the transferred amount matches exactly\.$/);
    if (match) return `የባንክ ማስተላለፍ (${translate(match[1])})፦ የግብይት/FT ማጣቀሻውን ያቅርቡ እና የተላከው መጠን በትክክል መዛመዱን ያረጋግጡ።`;
    match = value.match(/^(.+) selected\. Review the account details before sending\.$/);
    if (match) return `${translate(match[1])} ተመርጧል። ከመላክዎ በፊት የመለያ ዝርዝሩን ያረጋግጡ።`;
    match = value.match(/^Send payment using (.+)$/);
    if (match) return `ክፍያን በ${translate(match[1])} ይላኩ`;
    match = value.match(/^Request withdrawal using (.+)$/);
    if (match) return `በ${translate(match[1])} የወጪ ጥያቄ ያቅርቡ`;
    match = value.match(/^Your withdrawal will be routed to the owner of the selected (.+) account\.$/);
    if (match) return `የወጪ ጥያቄዎ የተመረጠውን ${translate(match[1])} መለያ ባለቤት ይደርሳል።`;
    if (value === 'Recipient is ONLINE') return 'ተቀባዩ በመስመር ላይ ነው';
    match = value.match(/^(\d+) online recipient(s?) available\.$/);
    if (match) return `${match[1]} በመስመር ላይ ያሉ ተቀባዮች ይገኛሉ።`;
    match = value.match(/^Request #(\d+) was submitted successfully\. Please wait while the assigned agent reviews it\. Thank you for using (.+)\. Best regards, (.+) Team\.$/);
    if (match) return `ጥያቄ #${match[1]} በተሳካ ሁኔታ ቀርቧል። የተመደበው ወኪል እስኪገመግመው በትዕግስት ይጠብቁ። ${match[2]}ን ስለተጠቀሙ እናመሰግናለን። ከሰላምታ ጋር፣ የ${match[3]} ቡድን።`;
    match = value.match(/^Request #(\d+) was submitted successfully\. The Own Shop is offline\. Please wait until it is back online for review\. Thank you for using (.+)\. Best regards, (.+) Team\.$/);
    if (match) return `ጥያቄ #${match[1]} በተሳካ ሁኔታ ቀርቧል። የራስ ሱቁ ከመስመር ውጭ ነው፤ ለግምገማ በመስመር ላይ እስኪሆን ይጠብቁ። ${match[2]}ን ስለተጠቀሙ እናመሰግናለን። ከሰላምታ ጋር፣ የ${match[3]} ቡድን።`;
    match = value.match(/^(\d+) matching recipient(s?) · (\d+) online · (\d+) offline\.$/);
    if (match) return `ከፍለጋው ጋር የተዛመደ ${match[1]} ${match[1] === '1' ? 'ተቀባይ' : 'ተቀባዮች'} · ${match[3]} በመስመር ላይ · ${match[4]} ከመስመር ውጭ።`;
    match = value.match(/^One Own Shop recipient is shown · (Online|Offline)( · requests can be queued while offline)?\.$/);
    if (match) return `አንድ የራስ ሱቅ ተቀባይ ታይቷል · ${match[1] === 'Online' ? 'በመስመር ላይ' : 'ከመስመር ውጭ'}${match[2] ? ' · ከመስመር ውጭ ሳለ ጥያቄዎች በወረፋ ሊጠብቁ ይችላሉ' : ''}።`;
    match = value.match(/^Showing (\d+) of (\d+) request\(s\) for your account\.$/);
    if (match) return `ከመለያዎ ጥያቄዎች ${match[2]} ውስጥ ${match[1]} እየታዩ ነው።`;
    match = value.match(/^Page (\d+) of (\d+)$/);
    if (match) return `ገጽ ${match[1]} ከ ${match[2]}`;
    match = value.match(/^Could not load agents: (.*)$/);
    if (match) return `ወኪሎችን መጫን አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^Request #(\d+) was sent to the Own Shop\. It can be reviewed when the shop is back online\.$/);
    if (match) return `ጥያቄ #${match[1]} ወደ የራስ ሱቅ ተልኳል። ሱቁ በመስመር ላይ ሲሆን ይገመገማል።`;
    match = value.match(/^Request #(\d+) was sent to the agent\. Wait for the agent's review before assuming the wallet has changed\.$/);
    if (match) return `ጥያቄ #${match[1]} ወደ ወኪሉ ተልኳል። ወረቱ ተቀይሯል ብለው ከመገመትዎ በፊት የወኪሉን ግምገማ ይጠብቁ።`;
    match = value.match(/^Could not submit your request(?:: (.*))?\.?$/);
    if (match) return `ጥያቄዎን ማስገባት አልተቻለም${match[1] ? `፦ ${translate(match[1])}` : '።'}`;
    match = value.match(/^(\d+) matching recipient(s?) · (\d+) online · (\d+) offline\.$/);
    if (match) return `ከፍለጋው ጋር የተዛመደ ${match[1]} ${match[1] === '1' ? 'ተቀባይ' : 'ተቀባዮች'} · ${match[3]} በመስመር ላይ · ${match[4]} ከመስመር ውጭ።`;
    match = value.match(/^COREPAY request for (.+) \(offline\)$/);
    if (match) return `የCOREPAY ጥያቄ ለ${match[1]} (ከመስመር ውጭ)`;
    match = value.match(/^Send (Telebirr|CBE BIRR|E-BIRR) payment to (.+)$/);
    if (match) return `${translate(match[1])} ክፍያን ለ${match[2]} ይላኩ`;
    match = value.match(/^Request withdrawal from (.+)$/);
    if (match) return `ከ${match[1]} የወጪ ጥያቄ ያቅርቡ`;
    match = value.match(/^Send money to (.+) at (.+) using (.+)\.$/);
    if (match) return `በ${match[3]} በመጠቀም ገንዘብን ወደ ${match[1]} (${match[2]}) ይላኩ።`;
    match = value.match(/^Pay the exact amount using (.+)\.$/);
    if (match) return `ትክክለኛውን መጠን በ${match[1]} ይክፈሉ።`;
    match = value.match(/^Wait until the Own Shop is online, then confirm its phone number and payment method before sending money\.$/);
    if (match) return 'ገንዘብ ከመላክዎ በፊት የራስ ሱቁ በመስመር ላይ እስኪሆን ይጠብቁ፣ ከዚያ ስልክ ቁጥሩን እና የክፍያ ዘዴውን ያረጋግጡ።';
    match = value.match(/^Return here, enter the amount, and attach a JPG\/PNG receipt\. A transaction ID is optional\.$/);
    if (match) return 'ወደዚህ ተመልሰው መጠኑን ያስገቡ እና JPG/PNG ደረሰኝ ያያይዙ። የግብይት መለያ አማራጭ ነው።';
    match = value.match(/^Submit the request for (.+); it will be available for review when the Own Shop is back online\.$/);
    if (match) return `ጥያቄውን ለ${match[1]} ያስገቡ፤ የራስ ሱቁ በመስመር ላይ ሲሆን ለግምገማ ይቀርባል።`;
    match = value.match(/^Estimated response time: (\d+)–(\d+) days after confirmation\. This is an estimate, not a guarantee\.$/);
    if (match) return `የምላሽ ጊዜ ግምት፦ ${match[1]}–${match[2]} ቀናት ከማረጋገጫ በኋላ። ይህ ግምት ነው፣ ዋስትና አይደለም።`;
    match = value.match(/^(\d+) days? after confirmation\. This is an estimate, not a guarantee\.$/);
    if (match) return `ከማረጋገጫ በኋላ ${match[1]} ቀናት። ይህ ግምት ነው፣ ዋስትና አይደለም።`;
    match = value.match(/^Could not load messages: (.*)$/);
    if (match) return `መልዕክቶችን መጫን አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^Could not send message: (.*)$/);
    if (match) return `መልዕክት መላክ አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^Could not open receipt: (.*)$/);
    if (match) return `ደረሰኙን መክፈት አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^Could not load your requests: (.*)$/);
    if (match) return `ጥያቄዎችዎን መጫን አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^Request failed \((\d+)\)$/);
    if (match) return `ጥያቄው አልተሳካም (${match[1]})`;
    match = value.match(/^Receipt request failed \((\d+)\)$/);
    if (match) return `የደረሰኝ ጥያቄ አልተሳካም (${match[1]})`;
    match = value.match(/^COREPAY (deposit|withdraw) request failed$/);
    if (match) return `የCOREPAY ${match[1] === 'deposit' ? 'ገቢ' : 'ወጪ'} ጥያቄ አልተሳካም`;
    match = value.match(/^#(\d+) · (deposit|withdraw) · (.+) ETB$/);
    if (match) return `#${match[1]} · ${match[2] === 'deposit' ? 'ገቢ' : 'ወጪ'} · ${match[3]} ETB`;
    match = value.match(/^(pending|accepted|rejected)$/);
    if (match) return ({ pending: 'በመጠባበቅ ላይ', accepted: 'ተቀባይነት አግኝቷል', rejected: 'ውድቅ ተደርጓል' })[match[1]];
    match = value.match(/^refunded by Root$/);
    if (match) return 'በRoot ተመላሽ ተደርጓል';
    match = value.match(/^Messages with (Root|agent) · Request #(\d+)$/);
    if (match) return `መልዕክቶች ከ${match[1] === 'Root' ? 'Root' : 'ወኪሉ'} ጋር · ጥያቄ #${match[2]}`;
    match = value.match(/^(.+) · (customer|agent|root) → (agent|root)$/);
    if (match) return `${match[1]} · ${match[2] === 'customer' ? 'ደንበኛ' : match[2] === 'agent' ? 'ወኪል' : 'Root'} → ${match[3] === 'agent' ? 'ወኪል' : 'Root'}`;
    match = value.match(/^(.+) is offline\. Do not send money yet\. You may submit the request, then confirm the Own Shop is online and verify its phone number before paying\.$/);
    if (match) return `${match[1]} ከመስመር ውጭ ነው። ገንዘብ ገና አይላኩ። ጥያቄውን ማስገባት ይችላሉ፣ ከዚያ ክፍያ ከመፈጸምዎ በፊት የራስ ሱቁ በመስመር ላይ መሆኑንና ስልኩን ያረጋግጡ።`;
    match = value.match(/^(.+) is offline\. You may submit a withdrawal request; the Own Shop can review it when online\.$/);
    if (match) return `${match[1]} ከመስመር ውጭ ነው። የወጪ ጥያቄ ማስገባት ይችላሉ፤ የራስ ሱቁ በመስመር ላይ ሲሆን ይገመግመዋል።`;
    match = value.match(/^Your withdrawal will be handled by (.+)\. Confirm the selected payout method, (.+), before submitting\.$/);
    if (match) return `የወጪ ጥያቄዎን ${match[1]} ያስተናግዳል። ከማስገባትዎ በፊት የተመረጠውን የክፍያ ዘዴ ${translate(match[2])} ያረጋግጡ።`;
    match = value.match(/^Enter your payout details and use (.+) as the requested payout method\.$/);
    if (match) return `የክፍያ መረጃዎን ያስገቡ እና ${translate(match[1])} እንደ የክፍያ ዘዴ ይምረጡ።`;
    match = value.match(/^Submit the request and wait for (.+) to review it( when the Own Shop is back online)?\. If accepted, your requested amount is deducted from your wallet and paid to the payout account you provided\.$/);
    if (match) return `ጥያቄውን ያስገቡ እና ${match[1]} እስኪገመግመው ይጠብቁ${match[2] ? ' የራስ ሱቁ እንደገና በመስመር ላይ ሲሆን' : ''}። ከተቀበለ የተጠየቀው መጠን ከወረትዎ ተቀንሶ ወደ ያቀረቡት የክፍያ መለያ ይላካል።`;
    match = value.match(/^Submit the request and wait for the selected agent to review it\.$/);
    if (match) return 'ጥያቄውን ያስገቡ እና የተመረጠው ወኪል እስኪገመግመው ይጠብቁ።';
    match = value.match(/^Choose an online agent and confirm their phone number before sending money\.$/);
    if (match) return 'ገንዘብ ከመላክዎ በፊት በመስመር ላይ ያለ ወኪል ይምረጡ እና ስልክ ቁጥሩን ያረጋግጡ።';
    match = value.match(/^Enter the amount and attach a JPG or PNG receipt\. A transaction ID is optional\.$/);
    if (match) return 'መጠኑን ያስገቡ እና JPG ወይም PNG ደረሰኝ ያያይዙ። የግብይት መለያ አማራጭ ነው።';
    match = value.match(/^Submit the request and wait for the agent to accept or reject it\. Never share your PIN, password, or one-time code\.$/);
    if (match) return 'ጥያቄውን ያስገቡ እና ወኪሉ እስኪቀበል ወይም እስኪከለክል ይጠብቁ። PIN፣ የይለፍ ቃል ወይም የአንድ ጊዜ ኮድዎን አያጋሩ።';
    match = value.match(/^(.+): (.+)$/);
    if (match && amharic[`${match[1]}:`]) return `${amharic[`${match[1]}:`]} ${match[2]}`;
    match = value.match(/^(.*?) · Agent: (.*?) · Submitted: (.*)$/);
    if (match) return `${translate(match[1])} · ወኪል፦ ${match[2]} · የቀረበበት ጊዜ፦ ${match[3]}`;
    match = value.match(/^Transaction ID: (.*)$/);
    if (match) return `የግብይት መለያ፦ ${match[1]}`;
    match = value.match(/^Payout bank\/wallet: (.*?) · Account\/wallet number: (.*?) · Account holder: (.*?)(?: · Payout transaction ID: (.*))?$/);
    if (match) return `የክፍያ ባንክ/ኪስ ቦርሳ፦ ${match[1]} · የመለያ/ኪስ ቦርሳ ቁጥር፦ ${match[2]} · የመለያ ባለቤት፦ ${match[3]}${match[4] ? ` · የክፍያ ግብይት መለያ፦ ${match[4]}` : ''}`;
    match = value.match(/^Root refunded this withdrawal\. Reason: (.*)$/);
    if (match) return `Root ይህን የወጪ ጥያቄ መልሷል። ምክንያት፦ ${match[1]}`;
    match = value.match(/^Could not open receipt: (.*)$/);
    if (match) return `ደረሰኙን መክፈት አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^Could not load your requests: (.*)$/);
    if (match) return `ጥያቄዎችዎን መጫን አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^Could not load agents: (.*)$/);
    if (match) return `ወኪሎችን መጫን አልተቻለም፦ ${translate(match[1])}`;
    match = value.match(/^(PAYMENT PROVIDER|PAYOUT PROVIDER|PAYMENT METHOD|PAYOUT METHOD): (.+)$/);
    if (match) {
        const label = match[1] === 'PAYMENT PROVIDER' ? 'የክፍያ አቅራቢ' : 'የክፍያ ዘዴ';
        return `${label}፦ ${translate(match[2])}`;
    }
    if (value === 'TELEBIRR') return 'ቴሌብር';
    if (value === 'CBE BIRR') return 'ሲቢኢ ብር';
    if (value === 'E-BIRR') return 'ኢ-ብር';
    match = value.match(/^(.+) is offline$/);
    if (match) return `${match[1]} ከመስመር ውጭ ነው`;
    return value;
}

function translateTree(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
        if (!translatableNodes.has(node)) translatableNodes.set(node, node.nodeValue);
        const original = translatableNodes.get(node);
        const leading = (original.match(/^\s*/) || [''])[0];
        const trailing = (original.match(/\s*$/) || [''])[0];
        node.nodeValue = `${leading}${translate(original.trim())}${trailing}`;
    }
    translateAttributes(root);
}

function translateAttributes(root) {
    const elements = [];
    if (root.nodeType === Node.ELEMENT_NODE) elements.push(root);
    if (root.querySelectorAll) elements.push(...root.querySelectorAll('[aria-label], [title], [placeholder], [alt]'));
    elements.forEach(element => {
        let originals = translatableAttributes.get(element);
        if (!originals) {
            originals = {};
            translatableAttributes.set(element, originals);
        }
        ['aria-label', 'title', 'placeholder', 'alt'].forEach(attribute => {
            const value = element.getAttribute(attribute);
            if (value === null) return;
            if (!(attribute in originals)) originals[attribute] = value;
            element.setAttribute(attribute, translate(originals[attribute]));
        });
    });
}

function getWebsiteName() {
    const titleParts = document.title.split(/\s+[|–—]\s+/);
    return titleParts.length > 1 ? titleParts[titleParts.length - 1].trim() : 'Gobez Games';
}

function applyLanguage() {
    document.documentElement.lang = state.language === 'am' ? 'am' : 'en';
    const toggle = document.getElementById('languageToggle');
    if (toggle) {
        toggle.textContent = state.language === 'am' ? 'English' : 'አማርኛ';
        toggle.lang = state.language === 'am' ? 'en' : 'am';
    }
    translateTree(document.body);
    if (toggle) toggle.setAttribute('aria-label', state.language === 'am' ? 'Switch language to English' : 'Switch language to Amharic');
    const search = document.getElementById('agentSearch');
    if (search) search.placeholder = state.language === 'am'
        ? 'የመለያ ባለቤት፣ ባንክ ወይም ቁጥር ያስገቡ'
        : 'Enter a holder name, bank, or number';
    transactionIdInput.placeholder = state.language === 'am' ? 'የክፍያ ማጣቀሻ (አማራጭ)' : 'Payment reference (optional)';
    updateAssistant();
}

const translationObserver = new MutationObserver(records => {
    records.forEach(record => {
        record.addedNodes.forEach(node => {
            if (node.nodeType === Node.TEXT_NODE) {
                if (!translatableNodes.has(node)) translatableNodes.set(node, node.nodeValue);
                const original = translatableNodes.get(node);
                const leading = (original.match(/^\s*/) || [''])[0];
                const trailing = (original.match(/\s*$/) || [''])[0];
                node.nodeValue = `${leading}${translate(original.trim())}${trailing}`;
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                translateTree(node);
            }
        });
    });
});
translationObserver.observe(document.body, { childList: true, subtree: true });
if (onlineOwnShopOnly) {
    document.body.classList.add('agent-ownshop-corepay');
    const agentDashboardUrl = '/agent/dashboard/#withdrawals';
    const brandLink = document.getElementById('corepayBrandLink');
    const backLink = document.getElementById('corepayBackLink');
    const logoLink = document.getElementById('corepayLogoLink');
    if (brandLink) brandLink.href = agentDashboardUrl;
    if (backLink) {
        backLink.href = agentDashboardUrl;
        backLink.textContent = 'Back to Agent Dashboard';
    }
    if (logoLink) {
        logoLink.href = agentDashboardUrl;
        logoLink.setAttribute('aria-label', 'Return to Agent Dashboard');
    }
}

const agentList = document.getElementById('agentList');
const agentStatus = document.getElementById('agentStatus');
const agentSearch = document.getElementById('agentSearch');
const agentAvailabilityFilter = document.getElementById('agentAvailabilityFilter');
const formStatus = document.getElementById('formStatus');
const amountInput = document.getElementById('amount');
const amountLimitsNote = document.getElementById('amountLimits');
const methodSelect = document.getElementById('paymentMethod');
const receiptInput = document.getElementById('receipt');
const transactionIdInput = document.getElementById('transactionId');
const scanReceiptButton = document.getElementById('scanReceiptButton');
const receiptParserStatus = document.getElementById('receiptParserStatus');
const depositBankInstruction = document.getElementById('corepayDepositBankInstruction');
const withdrawalBankInstruction = document.getElementById('corepayWithdrawalBankInstruction');
const masterAgentPayoutBankInstruction = document.getElementById('masterAgentPayoutBankInstruction');
const bankNameInput = document.getElementById('bankName');
const payoutProviderSelect = document.getElementById('payoutProvider');
const payoutProviderPreview = document.getElementById('payoutProviderPreview');
const customPayoutProviderField = document.getElementById('customPayoutProviderField');
const customPayoutProviderInput = document.getElementById('customPayoutProvider');
const accountNumberInput = document.getElementById('accountNumber');
const accountHolderInput = document.getElementById('accountHolder');
const recipientAccountElement = document.getElementById('corepayRecipientPaymentAccount');
const cashierField = document.getElementById('corepayCashierField');
const cashierSelect = document.getElementById('corepayCashier');
const depositCountdown = document.getElementById('depositCountdown');
const depositReminder = document.getElementById('depositReminder');
if (!masterAgentPayoutMode) {
    agentSearch.hidden = true;
    agentAvailabilityFilter.hidden = true;
    document.querySelector('label[for="agentSearch"]').hidden = true;
    document.querySelector('label[for="agentAvailabilityFilter"]').hidden = true;
}
if (onlineOwnShopOnly) {
    const pageDescription = document.querySelector('.page-heading-copy > p:last-child');
    const recipientHelp = document.querySelector('#agentsCard .section-title p');
    if (pageDescription) {
        pageDescription.textContent =
            'Agent withdrawal requests are routed to one Own Shop. Its online or offline status is shown; Master Agents are not shown.';
    }
    if (recipientHelp) {
        recipientHelp.textContent = 'The Own Shop is shown whether online or offline. Offline requests wait until the shop is back online.';
    }
}
const depositReminderModal = document.getElementById('depositReminderModal');
let depositReminderSeconds = 15 * 60;
const savedPayoutAccountSelect = document.getElementById('savedPayoutAccount');
EthiopianPaymentProviders.populateSelect(payoutProviderSelect, {
    placeholder: 'Choose a bank or wallet',
    includeOther: true
});

function updateCorepayBankInstructions() {
    const account = getSelectedPaymentAccount();
    const depositBank = account
        ? account.provider === 'bank' ? account.bank_name : paymentAccountName(account)
        : '';
    BankSelectionInstructions.render(depositBankInstruction, depositBank, 'deposit');

    const payoutProvider = EthiopianPaymentProviders.find(payoutProviderSelect.value);
    BankSelectionInstructions.render(
        withdrawalBankInstruction,
        payoutProvider ? payoutProvider.name : customPayoutProviderInput.value,
        'withdraw'
    );

    const payoutMethod = document.getElementById('masterAgentPayoutMethod').value;
    const payoutBankName = document.getElementById('masterAgentPayoutBankName').value;
    const payoutInstructionBank = payoutMethod === 'bank'
        ? payoutBankName
        : payoutMethod === 'cbe'
            ? 'CBE Birr'
            : payoutMethod;
    BankSelectionInstructions.render(
        masterAgentPayoutBankInstruction,
        payoutInstructionBank,
        'withdraw'
    );
}

function updatePayoutProviderSelection() {
    const selection = EthiopianPaymentProviders.find(payoutProviderSelect.value);
    const isCustom = payoutProviderSelect.value === 'other';
    customPayoutProviderField.hidden = !isCustom;
    customPayoutProviderInput.hidden = !isCustom;
    customPayoutProviderInput.required = isCustom && state.type === 'withdraw';
    bankNameInput.value = isCustom
        ? customPayoutProviderInput.value.trim()
        : selection ? selection.name : '';
    EthiopianPaymentProviders.renderBrand(
        payoutProviderPreview,
        isCustom ? customPayoutProviderInput.value.trim() : selection ? selection.id : ''
    );
    updateCorepayBankInstructions();
}

function selectPayoutProviderByName(name) {
    const providerName = String(name || '').trim();
    const selection = EthiopianPaymentProviders.find(name);
    payoutProviderSelect.value = selection ? selection.id : providerName ? 'other' : '';
    customPayoutProviderInput.value = selection ? '' : providerName;
    updatePayoutProviderSelection();
}

payoutProviderSelect.addEventListener('change', updatePayoutProviderSelection);
customPayoutProviderInput.addEventListener('input', updatePayoutProviderSelection);
updatePayoutProviderSelection();
let depositSecondsRemaining = depositReminderSeconds;
let depositTimerDeadline = Date.now() + depositReminderSeconds * 1000;
let walletPaymentLimits = {
    depositMinimum: 10,
    depositMaximum: 1000000,
    withdrawalMinimum: 10,
    withdrawalMaximum: 1000000
};
let corepayDepositTransactionVisible = true;
let corepayDepositTransactionRequired = false;
let corepayDepositReceiptVisible = true;
let corepayDepositReceiptRequired = true;
let requesterCorepayLimits = null;

const assistantSteps = {
    withdraw: [
        '1. Choose an agent marked online and select your preferred payment service.',
        '2. Enter the amount, bank or wallet name, and account holder name for the payout.',
        '3. Submit the request and wait for the agent to review it. No receipt or transaction ID is needed.',
        '4. If accepted, your requested withdrawal amount is deducted from your wallet and transferred to the assigned agent wallet for payout. COREPAY does not request your PIN or one-time code.'
    ]
};

function getDepositAssistantProviderName(account) {
    if (!account) return 'not selected';
    const provider = String(account.provider || '').trim().toLowerCase();
    const bankName = String(account.bank_name || '').trim();
    if (provider === 'bank' && /\bcbe\s*birr\b/i.test(bankName)) {
        return 'CBE Birr';
    }
    if (provider === 'bank' &&
        /cbe|commercial bank of ethiopia/i.test(bankName) &&
        !/\bbirr\b/i.test(bankName)) {
        return 'CBE';
    }
    if (provider === 'cbe') return 'CBE Birr';
    if (provider === 'telebirr') return 'Telebirr';
    if (provider === 'ebirr') return 'KAAFIEBIRR';
    return bankName || paymentAccountName(account);
}

function getDepositAssistantProviderGuidance(account) {
    if (!account) return 'Select a bank or wallet to see its transaction reference requirements.';
    const provider = String(account.provider || '').trim().toLowerCase();
    const bankName = String(account.bank_name || '').trim();
    if (provider === 'bank' &&
        /cbe|commercial bank of ethiopia/i.test(bankName) &&
        !/\bbirr\b/i.test(bankName)) {
        return 'CBE: Provide the FT... reference number, or the full SMS or original receipt link. Older FT references may also rely on matching the receiver account.';
    }
    if (provider === 'telebirr') {
        return 'Telebirr: Provide the Transaction/Reference ID and the full SMS or receipt details if requested.';
    }
    if (provider === 'cbe' ||
        provider === 'bank' && /\bcbe\s*birr\b/i.test(bankName)) {
        return 'CBE Birr: Provide the Transaction/Reference ID and the full SMS or receipt details if requested.';
    }
    if (provider === 'ebirr') {
        return 'KAAFIEBIRR: Provide the Transaction/Reference ID and the full SMS or receipt details if requested.';
    }
    return `Bank transfer (${getDepositAssistantProviderName(account)}): Provide the transaction/FT reference and make sure the transferred amount matches exactly.`;
}

function getDepositAssistantSteps() {
    const account = getSelectedPaymentAccount();
    const agent = state.agents.find(item => item.id === state.agentId);
    const limits = agent && agent.corepayLimits
        ? agent.corepayLimits
        : walletPaymentLimits;
    const minimum = Number(limits.depositMinimum) || 10;
    const maximum = Number(limits.depositMaximum) || 1000000;
    return [
        `Selected bank/wallet: ${getDepositAssistantProviderName(account)}. Assigned account: ${account ? account.account_number : 'not assigned'}.`,
        `Pay the exact amount in ETB to the assigned account. Keep it within the deposit limits: ${minimum.toLocaleString()} to ${maximum.toLocaleString()} ETB.`,
        'In the Transaction / Payment Reference field, enter the genuine full SMS text, the complete bank reference (FT.../TXN ID), or the original receipt link when available. Never invent, alter, or copy another person’s reference.',
        getDepositAssistantProviderGuidance(account),
        'If verification is pending or Verify.ET reports not_found, your deposit stays under review while it is checked; this is not an automatic rejection.'
    ];
}
let customerConversationRefreshTimer = null;
let customerReceiptObjectUrl = null;

function sessionToken() {
    return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
}

async function loadConfiguredPaymentTimer() {
    const response = await fetch('/api/deposit-settings', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (!response.ok || !result.success || !result.settings) {
        throw new Error(result.message || `Could not load payment timer settings (HTTP ${response.status}).`);
    }
    walletPaymentLimits = {
        depositMinimum: Number(result.settings.wallet_deposit_min_amount) || 10,
        depositMaximum: Number(result.settings.wallet_deposit_max_amount) || 1000000,
        withdrawalMinimum: Number(result.settings.wallet_withdraw_min_amount) || 10,
        withdrawalMaximum: Number(result.settings.wallet_withdraw_max_amount) || 1000000
    };
    corepayDepositTransactionVisible = String(result.settings.corepay_deposit_transaction_visible) !== 'false';
    corepayDepositTransactionRequired = String(result.settings.corepay_deposit_transaction_required) === 'true';
    corepayDepositReceiptVisible = String(result.settings.corepay_deposit_receipt_visible) !== 'false';
    corepayDepositReceiptRequired = String(result.settings.corepay_deposit_receipt_required) !== 'false';
    updateAmountLimitFields();
    const minutes = Number(result.settings.corepay_payment_timer_minutes || 15);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
        throw new Error('The configured COREPAY timer is invalid.');
    }
    depositReminderSeconds = minutes * 60;
    depositSecondsRemaining = depositReminderSeconds;
    depositTimerDeadline = Date.now() + depositReminderSeconds * 1000;
    depositCountdown.textContent = formatCountdown(depositSecondsRemaining);
}

async function loadSavedPayoutAccounts() {
    const token = sessionToken();
    if (!token) return;
    const response = await fetch('/api/player/payout-accounts', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    const result = await response.json();
    if (!response.ok || !result.success || !Array.isArray(result.accounts)) {
        throw new Error(result.message || `Could not load saved payout accounts (HTTP ${response.status}).`);
    }
    result.accounts.forEach((account, index) => {
        savedPayoutAccountSelect.appendChild(new Option(
            `${account.provider_name} · ${account.holder_name} · ${account.account_number}`,
            String(index)
        ));
    });
    savedPayoutAccountSelect.dataset.accounts = JSON.stringify(result.accounts);
}

savedPayoutAccountSelect.addEventListener('change', () => {
    if (savedPayoutAccountSelect.value === '') {
        selectPayoutProviderByName('');
        return;
    }
    let accounts = [];
    try {
        accounts = JSON.parse(savedPayoutAccountSelect.dataset.accounts || '[]');
    } catch (error) {
        console.error('Could not read the selected saved payout account:', error);
        document.getElementById('formStatus').textContent = 'Could not load the saved payout account. Enter details manually.';
        return;
    }
    const account = accounts[Number(savedPayoutAccountSelect.value)];
    if (!account) return;
    selectPayoutProviderByName(account.provider_name);
    accountNumberInput.value = account.account_number;
    accountHolderInput.value = account.holder_name;
});

function formatCountdown(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function updateDepositCountdown() {
    depositReminder.hidden = state.type !== 'deposit';
    if (state.type !== 'deposit') return;

    depositSecondsRemaining = Math.max(0, Math.ceil((depositTimerDeadline - Date.now()) / 1000));
    depositCountdown.textContent = formatCountdown(depositSecondsRemaining);
    if (depositSecondsRemaining > 0) return;

    depositSecondsRemaining = depositReminderSeconds;
    depositTimerDeadline = Date.now() + depositReminderSeconds * 1000;
    depositCountdown.textContent = formatCountdown(depositSecondsRemaining);
    showDepositReminder();
}

function showDepositReminder() {
    const agent = state.agents.find(item => item.id === state.agentId);
    const account = getSelectedPaymentAccount(agent);
    const steps = [
        agent && account
            ? `Send money to ${account.account_holder} at ${account.account_number} using ${paymentAccountName(account)}.`
            : 'Choose an available COREPAY recipient and one of their saved payment accounts.',
        `Pay the exact amount using ${selectedPaymentMethodName()}.`,
        'Enter the amount and attach a JPG or PNG receipt. A transaction ID is optional.',
        'Submit the request and wait for the agent to accept or reject it. Never share your PIN, password, or one-time code.'
    ];
    const list = document.getElementById('depositReminderSteps');
    list.replaceChildren(...steps.map(text => {
        const item = document.createElement('li');
        item.textContent = text;
        return item;
    }));
    depositReminderModal.hidden = false;
    document.getElementById('dismissDepositReminder').focus();
}

function paymentAccountName(account) {
    return account.provider === 'bank' ? account.bank_name : (METHOD_NAMES[account.provider] || account.provider);
}

function getSelectedPaymentAccount(agent = state.agents.find(item => item.id === state.agentId)) {
    if (!agent || !Array.isArray(agent.paymentAccounts)) return null;
    return agent.paymentAccounts.find(account => String(account.id) === methodSelect.value) || null;
}

function selectedPaymentMethodName() {
    const account = getSelectedPaymentAccount();
    return account ? paymentAccountName(account) : 'selected payment account';
}

function updatePaymentMethodOptions(agent) {
    const previousValue = methodSelect.value;
    methodSelect.replaceChildren();
    const accounts = agent && Array.isArray(agent.paymentAccounts) ? agent.paymentAccounts : [];
    if (!accounts.length) {
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = masterAgentPayoutMode
            ? 'Select a recipient first'
            : 'Select a bank or wallet first';
        methodSelect.appendChild(placeholder);
        methodSelect.disabled = true;
        updateCorepayBankInstructions();
        return;
    }
    accounts.forEach(account => {
        const option = document.createElement('option');
        option.value = String(account.id);
        option.textContent = masterAgentPayoutMode
            ? `${paymentAccountName(account)} · ${account.account_number}`
            : `${account.account_holder} · ${account.account_number}`;
        methodSelect.appendChild(option);
    });
    methodSelect.disabled = false;
    methodSelect.value = accounts.some(account => String(account.id) === previousValue)
        ? previousValue
        : String(accounts[0].id);
    updateCorepayBankInstructions();
}

function closeDepositReminder() {
    depositReminderModal.hidden = true;
}

function resetDepositCountdown() {
    depositSecondsRemaining = depositReminderSeconds;
    depositTimerDeadline = Date.now() + depositReminderSeconds * 1000;
    depositCountdown.textContent = formatCountdown(depositSecondsRemaining);
}

function updateAmountLimitFields() {
    const deposit = state.type === 'deposit';
    const selectedAgent = state.agents.find(agent => Number(agent.id) === Number(state.agentId));
    const limits = (masterAgentPayoutMode && requesterCorepayLimits)
        ? requesterCorepayLimits
        : selectedAgent && selectedAgent.corepayLimits
            ? selectedAgent.corepayLimits
            : walletPaymentLimits;
    const minimum = deposit ? limits.depositMinimum : limits.withdrawalMinimum;
    const maximum = deposit ? limits.depositMaximum : limits.withdrawalMaximum;
    amountInput.min = String(minimum);
    amountInput.max = String(maximum);
    if (!amountLimitsNote) return;

    const amount = Number(amountInput.value);
    const range = `${minimum.toLocaleString()}–${maximum.toLocaleString()} ETB`;
    const label = deposit ? 'deposit' : 'withdrawal';
    if (!amountInput.value) {
        amountLimitsNote.textContent = state.language === 'am'
            ? `የ${deposit ? 'ገቢ' : 'ወጪ'} ገደብ፦ ${range}።`
            : `${deposit ? 'Deposit' : 'Withdrawal'} limits: ${range}.`;
    } else if (amount < minimum) {
        amountLimitsNote.textContent = `The minimum ${label} is ${minimum.toLocaleString()} ETB.`;
    } else if (amount > maximum) {
        amountLimitsNote.textContent = `The maximum ${label} is ${maximum.toLocaleString()} ETB.`;
    } else {
        amountLimitsNote.textContent = `${deposit ? 'Deposit' : 'Withdrawal'} limits: ${range}.`;
    }
    amountLimitsNote.style.color = amountInput.value && (amount < minimum || amount > maximum)
        ? '#ff8078'
        : '#9aa3b5';
}

function setRequestType(type) {
    const previousType = state.type;
    state.type = type === 'withdraw' ? 'withdraw' : 'deposit';
    if (state.type === 'withdraw') {
        depositSecondsRemaining = Math.max(0, Math.ceil((depositTimerDeadline - Date.now()) / 1000));
        closeDepositReminder();
    } else {
        depositTimerDeadline = Date.now() + depositSecondsRemaining * 1000;
    }
    depositReminder.hidden = state.type !== 'deposit';
    state.guideStep = 0;
    if (previousType !== state.type) document.getElementById('responseEstimate').hidden = true;
    document.getElementById('requestType').value = state.type;
    document.getElementById('formTitle').textContent = state.type === 'deposit'
        ? 'Submit a deposit request'
        : 'Submit a withdrawal request';
    document.getElementById('formDescription').textContent = state.type === 'deposit'
        ? 'The wallet is credited only after the recipient reviews and accepts your request.'
        : 'Enter the bank or wallet and account holder for your payout. If accepted, the requested amount is deducted from your wallet and sent to the selected recipient for payout.';
    document.getElementById('submitRequest').textContent = `Send ${state.type} request`;
    const isWithdraw = state.type === 'withdraw';
    document.getElementById('transactionField').hidden = isWithdraw || !corepayDepositTransactionVisible;
    transactionIdInput.required = !isWithdraw && corepayDepositTransactionVisible && corepayDepositTransactionRequired;
    document.getElementById('receiptField').hidden = isWithdraw || !corepayDepositReceiptVisible;
    receiptInput.required = !isWithdraw && corepayDepositReceiptVisible && corepayDepositReceiptRequired;
    document.getElementById('bankNameWrap').hidden = !isWithdraw;
    document.getElementById('accountNumberWrap').hidden = !isWithdraw;
    document.getElementById('accountHolderWrap').hidden = !isWithdraw;
    document.getElementById('savedPayoutAccountField').hidden = !isWithdraw;
    bankNameInput.required = false;
    payoutProviderSelect.required = isWithdraw;
    accountNumberInput.required = isWithdraw;
    accountHolderInput.required = isWithdraw;
    updatePayoutProviderSelection();
    updateAmountLimitFields();
    document.querySelectorAll('.flow-tab').forEach(button => {
        const active = button.dataset.flow === state.type;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
    });
    updateAssistant();
    updateTransactionRequirement();
    updateInstructions();
}

function configureMasterAgentPayoutMode() {
    document.getElementById('corepayFlowTabs').hidden = true;
    document.getElementById('depositReminder').hidden = true;
    state.type = 'withdraw';
    document.body.classList.add('master-agent-payout-corepay');
    const grid = document.querySelector('.workflow-grid');
    const payoutWorkflow = document.getElementById('masterAgentPayoutWorkflow');
    grid.classList.add('master-payout-workflow');
    grid.insertBefore(payoutWorkflow, document.querySelector('.history-card'));
    payoutWorkflow.hidden = false;
    document.querySelector('.instructions').hidden = false;
    document.querySelector('.workflow-grid > .request-card:not(#masterAgentPayoutWorkflow)').hidden = true;
    document.querySelector('.history-card').hidden = false;
    document.querySelector('#requestHistoryTitle').textContent = 'COREPAY withdrawal history';
    document.querySelector('#requestHistoryTitle + p').textContent =
        'Your submitted withdrawal requests, reviewer decisions, and payout details';
    document.getElementById('agentAvailabilityFilter').value = 'all';
    document.querySelector('#agentsCard .section-title p').textContent =
        'Select your assigned reviewer shown below.';
    document.querySelector('#agentsCard .section-title h2').textContent = 'Withdrawal reviewer';
    document.getElementById('agentSearch').placeholder =
        'Search reviewer name or phone';
    document.getElementById('assistantToggle').hidden = true;
    document.getElementById('assistantPanel').hidden = true;
    document.getElementById('corepayBackLink').href = '/admin/portal.html#withdrawals';
    document.getElementById('corepayBackLink').textContent = 'Back to Agent Dashboard';
    document.getElementById('corepayBrandLink').href = '/admin/portal.html';
    document.getElementById('corepayLogoLink').href = '/admin/portal.html#withdrawals';
    document.querySelector('.page-heading-copy .eyebrow').textContent = 'AGENT WALLET WITHDRAWAL';
    document.querySelector('.page-heading-copy p:not(.eyebrow)').textContent =
        'Submit a withdrawal request to your assigned reviewer. The withdrawal limit set by Root is enforced.';
}

async function loadMasterAgentPayoutOptions() {
    const recipientInput = document.getElementById('masterAgentPayoutRecipient');
    const selectedRecipient = document.getElementById('masterAgentPayoutSelectedRecipient');
    const availableBalance = document.getElementById('masterAgentPayoutAvailableBalance');
    const status = document.getElementById('masterAgentPayoutStatus');
    const submit = document.getElementById('masterAgentPayoutSubmit');
    submit.disabled = true;
    status.textContent = 'Checking agent access and available withdrawal funds…';
    try {
    let sessionResponse = await fetch(adminAgentPayoutContext
        ? '/api/agent-portal/session?portal=admin'
        : '/api/agent-portal/session', {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
    let session = await sessionResponse.json();
    if (!adminAgentPayoutContext && sessionResponse.status === 403) {
        sessionResponse = await fetch('/api/agent-portal/session?portal=admin', {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        session = await sessionResponse.json();
    }
        if (!sessionResponse.ok || !session.success || !session.user) {
        throw new Error(session.message || 'Sign in to your agent account to continue.');
        }
    corepayPayoutUserRole = session.user.role;
    if (!['master_agent', 'agent'].includes(corepayPayoutUserRole)) {
        throw new Error('This withdrawal page is available to Master Agents and Child Agents.');
        }
        const availabilityFilter = document.getElementById('agentAvailabilityFilter');
        const availabilityLabel = document.querySelector('label[for="agentAvailabilityFilter"]');
        const childAgentPayout = corepayPayoutUserRole === 'agent';
        availabilityFilter.value = 'all';
        availabilityFilter.hidden = childAgentPayout;
        availabilityLabel.hidden = childAgentPayout;
        status.textContent = childAgentPayout
            ? 'Checking assigned reviewer and available earned profit…'
            : 'Checking Own Shop options and available wallet balance…';

        const [recipientResponse, summaryResponse] = await Promise.all([
            fetch('/api/agent-portal/profit-payout/recipients', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: agentPortalHeaders({ Accept: 'application/json' })
            }),
            fetch('/api/agent-portal/wallet/profit-summary', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: agentPortalHeaders({ Accept: 'application/json' })
            })
        ]);
        const recipientResult = await recipientResponse.json();
        const summaryResult = await summaryResponse.json();
        if (!recipientResponse.ok || !recipientResult.success || !Array.isArray(recipientResult.recipients)) {
            throw new Error(recipientResult.message || `Could not load reviewers (${recipientResponse.status})`);
        }
        if (!summaryResponse.ok || !summaryResult.success || !summaryResult.summary) {
            throw new Error(summaryResult.message || `Could not load wallet balance (${summaryResponse.status})`);
        }
        if (!recipientResult.requesterCorepayLimits) {
            throw new Error('Could not verify your COREPAY account limits.');
        }
        requesterCorepayLimits = recipientResult.requesterCorepayLimits;
        updateAmountLimitFields();
        if (!summaryResult.withdrawalPolicy ||
            typeof summaryResult.withdrawalPolicy.available !== 'boolean') {
            throw new Error('Could not verify withdrawal availability.');
        }

        masterAgentAvailableBalance = Number(childAgentPayout
            ? summaryResult.summary.availableProfit
            : summaryResult.summary.availableWalletBalance) || 0;
        masterAgentWithdrawalAvailable = summaryResult.withdrawalPolicy.available;
        document.getElementById('masterAgentPayoutAvailableLabel').textContent =
            childAgentPayout ? 'Available earned profit for withdrawal' : 'Available wallet balance';
        availableBalance.textContent = `${masterAgentAvailableBalance.toLocaleString('en-ET', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        })} ETB`;
        recipientInput.value = '';
        selectedRecipient.textContent = corepayPayoutUserRole === 'agent'
            ? 'Select your Master Agent reviewer.'
            : 'Select an Own Shop account card.';
        state.agents = recipientResult.recipients.map(recipient => ({
            id: Number(recipient.id),
            role: recipient.role || (corepayPayoutUserRole === 'agent' ? 'master_agent' : 'own_shop'),
            is_online: recipient.is_online === true,
            fullname: recipient.fullname || '',
            username: recipient.username || '',
            phone: recipient.phone || '',
            paymentAccounts: Array.isArray(recipient.paymentAccounts) ? recipient.paymentAccounts : [],
            cashierOptions: []
        }));
        state.agentId = null;
        document.getElementById('agentAvailabilityFilter').value = 'all';
        renderAgents();
        submit.disabled = state.agents.length === 0 || masterAgentAvailableBalance < 10 ||
            !masterAgentWithdrawalAvailable;
        status.textContent = !masterAgentWithdrawalAvailable
            ? summaryResult.withdrawalPolicy.pending
                ? 'A withdrawal request is pending review. Wait for it to be resolved before requesting another.'
                : summaryResult.withdrawalPolicy.used
                    ? `Your ${summaryResult.withdrawalPolicy.period} withdrawal is already used for this period.`
                    : 'Withdrawals are currently unavailable for this account.'
            : masterAgentAvailableBalance < 10
                ? childAgentPayout
                    ? 'At least 10 ETB of available earned profit is required to request a withdrawal.'
                    : 'At least 10 ETB of available wallet balance is required to request a withdrawal.'
                : recipientResult.recipients.length
                ? corepayPayoutUserRole === 'agent'
                    ? state.agents[0].is_online
                        ? 'Your assigned Master Agent will review this request and arrange the selected payout method.'
                        : 'Your assigned Master Agent is offline. You can still submit; the request will wait for their review.'
                    : 'Select any online or offline Own Shop, confirm it, and enter an amount within your available wallet balance.'
            : corepayPayoutUserRole === 'agent'
                ? 'Your assigned Master Agent is unavailable.'
                : 'No active Own Shop account is available right now.';
        document.querySelector('#agentsCard .section-title p').textContent =
            corepayPayoutUserRole === 'agent'
                ? 'Your assigned Master Agent reviews Child Agent withdrawal requests.'
                : 'Select an online or offline Own Shop account shown below.';
        document.querySelector('#masterAgentPayoutWorkflow h2').textContent =
            corepayPayoutUserRole === 'agent'
                ? 'Request a Child Agent withdrawal'
                : 'Send a withdrawal to an Own Shop';
        document.querySelector('#masterAgentPayoutWorkflow > p:not(.eyebrow)').textContent =
            corepayPayoutUserRole === 'agent'
                ? 'Your Master Agent reviews the request, then pays using the method and account you provide. The amount is reserved until the request is approved or rejected.'
                : 'After the Own Shop approves, the amount is deducted from your Master Agent wallet and credited to the Own Shop wallet. The Own Shop does not need to fund this transfer.';
        document.getElementById('masterAgentPayoutSubmit').textContent =
            corepayPayoutUserRole === 'agent' ? 'Send to Master Agent for review' : 'Send to Own Shop for review';
        const dashboardPath = corepayPayoutUserRole === 'agent'
            ? '/admin/portal.html#withdrawals'
            : '/agent/dashboard/index.html#withdrawals';
        const dashboardHomePath = corepayPayoutUserRole === 'agent'
            ? '/admin/portal.html'
            : '/agent/dashboard/index.html';
        document.getElementById('masterAgentPayoutBackLink').href = dashboardPath;
        document.getElementById('corepayBackLink').href = dashboardPath;
        document.getElementById('corepayBrandLink').href = dashboardHomePath;
        document.getElementById('corepayLogoLink').href = dashboardPath;
        await loadMasterAgentSavedPayoutAccounts();
    } catch (error) {
        console.error('Could not prepare Master Agent COREPAY payout:', error);
        availableBalance.textContent = 'Unavailable';
        status.textContent = error.message || 'Could not load Master Agent payout details.';
        recipientInput.value = '';
        selectedRecipient.textContent = 'Reviewer account list unavailable.';
        document.getElementById('masterAgentPayoutSavedAccount').replaceChildren(
            new Option('Sign in to load saved accounts', '')
        );
        document.getElementById('masterAgentPayoutAccountStatus').textContent =
            'Sign in to load your saved payout accounts.';
    }
}

async function loadMasterAgentSavedPayoutAccounts() {
    const select = document.getElementById('masterAgentPayoutSavedAccount');
    const status = document.getElementById('masterAgentPayoutAccountStatus');
    select.replaceChildren(new Option('Loading saved accounts…', ''));
    status.textContent = '';
    try {
        const response = await fetch('/api/agent-portal/wallet/payout-accounts', {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: agentPortalHeaders({ Accept: 'application/json' })
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.accounts)) {
            throw new Error(result.message || `Could not load saved accounts (${response.status})`);
        }

        masterAgentPayoutAccounts = result.accounts;
        select.replaceChildren(new Option(
            result.accounts.length
                ? 'Select a saved account or enter details manually'
                : 'No saved accounts - enter details manually',
            ''
        ));
        result.accounts.forEach(account => {
            const provider = EthiopianPaymentProviders.findForAccount(account);
            const providerName = provider
                ? provider.name
                : account.bank_name || account.provider || 'Payment account';
            const option = new Option(
                `${providerName} · ${account.account_holder} · ${account.account_number}`,
                String(account.id)
            );
            select.appendChild(option);
        });
        status.textContent = result.accounts.length
            ? `${result.accounts.length} saved payout account(s) loaded from your account.`
            : 'No saved accounts found. Add one under Agent Dashboard > Finance, or enter details manually.';
    } catch (error) {
        console.error('Could not load agent payout accounts:', error);
        masterAgentPayoutAccounts = [];
        select.replaceChildren(new Option('Saved accounts unavailable - enter details manually', ''));
        status.textContent = `Could not load saved accounts: ${error.message}`;
    }
}

async function loadMasterAgentPayoutHistory() {
    if (!masterAgentPayoutMode) return;
    const status = document.getElementById('requestHistoryStatus');
    const history = document.getElementById('requestHistory');
    status.textContent = 'Loading your withdrawal history…';
    try {
        const response = await fetch(
            `/api/agent-portal/profit-payout/requests?page=${state.payoutPage}&pageSize=${PAGE_SIZE}`,
            {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: agentPortalHeaders({ Accept: 'application/json' })
            }
        );
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.requests)) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }
        state.payoutPage = Number(result.page) || 1;
        state.payoutTotalPages = Number(result.totalPages) || 1;
        history.replaceChildren();
        if (!result.requests.length) {
            const empty = document.createElement('p');
            empty.className = 'request-empty';
            empty.textContent = 'No COREPAY withdrawal requests yet.';
            history.appendChild(empty);
        } else {
            result.requests.forEach(request => {
                const card = document.createElement('article');
                card.className = 'customer-request';
                const heading = document.createElement('div');
                heading.className = 'customer-request-heading';
                const title = document.createElement('strong');
                title.textContent = `#${request.id} · Withdrawal · ${Number(request.amount).toLocaleString()} ETB`;
                const badge = document.createElement('span');
                badge.className = `request-status ${request.status}`;
                badge.textContent = request.status;
                heading.append(title, badge);
                card.appendChild(heading);
                const details = document.createElement('p');
                details.textContent =
                    `Reviewer: ${request.own_shop_full_name || request.own_shop_username || '—'} · ` +
                    `Method: ${METHOD_NAMES[request.method] || request.method} · ` +
                    `Bank/wallet: ${request.bank_name || '—'} · ` +
                    `Holder: ${request.account_holder || '—'} · ` +
                    `Account: ${request.account_number || '—'}`;
                card.appendChild(details);
                const submitted = document.createElement('p');
                submitted.textContent = `Submitted: ${request.created_at || '—'}`;
                card.appendChild(submitted);
                if (request.review_message) {
                    const review = document.createElement('p');
                    review.textContent = `Reviewer note: ${request.review_message}`;
                    card.appendChild(review);
                }
                history.appendChild(card);
            });
        }
        const nav = document.createElement('div');
        nav.className = 'request-pagination';
        const prev = document.createElement('button');
        prev.type = 'button';
        prev.textContent = 'Prev';
        prev.disabled = state.payoutPage <= 1;
        prev.addEventListener('click', () => {
            if (state.payoutPage > 1) {
                state.payoutPage -= 1;
                loadMasterAgentPayoutHistory();
            }
        });
        const pageInfo = document.createElement('span');
        pageInfo.textContent = `Page ${state.payoutPage} of ${state.payoutTotalPages}`;
        const next = document.createElement('button');
        next.type = 'button';
        next.textContent = 'Next';
        next.disabled = state.payoutPage >= state.payoutTotalPages;
        next.addEventListener('click', () => {
            if (state.payoutPage < state.payoutTotalPages) {
                state.payoutPage += 1;
                loadMasterAgentPayoutHistory();
            }
        });
        nav.append(prev, pageInfo, next);
        history.appendChild(nav);
        status.textContent = `${result.total || 0} withdrawal request(s).`;
    } catch (error) {
        console.error('Could not load Master Agent payout history:', error);
        status.textContent = `Could not load withdrawal history: ${error.message}`;
        history.replaceChildren();
    }
}

document.getElementById('masterAgentPayoutSavedAccount').addEventListener('change', event => {
    const account = masterAgentPayoutAccounts.find(item => String(item.id) === event.currentTarget.value);
    if (!account) return;

    const method = ['telebirr', 'cbe', 'ebirr', 'kaafiebirr', 'coopayebirr', 'mpesa', 'boa', 'zemen', 'siinqee'].includes(account.provider)
        ? account.provider
        : 'bank';
    const provider = EthiopianPaymentProviders.findForAccount(account);
    document.getElementById('masterAgentPayoutMethod').value = method;
    document.getElementById('masterAgentPayoutBankName').value = provider
        ? provider.name
        : account.bank_name || account.provider || '';
    document.getElementById('masterAgentPayoutAccountHolder').value = account.account_holder || '';
    document.getElementById('masterAgentPayoutAccountNumber').value = account.account_number || '';
    EthiopianPaymentProviders.renderBrand(
        document.getElementById('masterAgentPayoutAccountPreview'),
        account
    );
    document.getElementById('masterAgentPayoutAccountStatus').textContent =
        'Payout details filled from your saved account. You can edit them before sending.';
    updateCorepayBankInstructions();
});

document.getElementById('masterAgentPayoutForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const recipientId = Number(form.elements.ownShopId.value);
    const amount = Number(form.elements.amount.value);
    const method = form.elements.method.value;
    const bankName = form.elements.bankName.value.trim();
    const accountHolder = form.elements.accountHolder.value.trim();
    const accountNumber = form.elements.accountNumber.value.trim();
    const status = document.getElementById('masterAgentPayoutStatus');
    const submit = document.getElementById('masterAgentPayoutSubmit');
    if (!Number.isSafeInteger(recipientId) || recipientId < 1 || !bankName ||
        !accountHolder || !accountNumber ||
        !Number.isFinite(amount) || amount < 10 || amount > 1000000 ||
        Math.round(amount * 100) !== amount * 100) {
        status.textContent = 'Select a reviewer and enter the bank/wallet name, holder name, account number, and amount from 10 ETB to 1,000,000 ETB.';
        return;
    }
    if (!masterAgentWithdrawalAvailable) {
        status.textContent = 'Withdrawals are currently unavailable for this account. Check the withdrawal availability setting in your dashboard.';
        return;
    }
    if (amount > masterAgentAvailableBalance) {
        const balanceDescription = corepayPayoutUserRole === 'agent'
            ? 'available earned profit'
            : 'available wallet balance';
        status.textContent = `The request exceeds your ${balanceDescription} of ${masterAgentAvailableBalance.toFixed(2)} ETB.`;
        return;
    }
    const selectedRecipient = document.getElementById('masterAgentPayoutSelectedRecipient');
    const recipientName = selectedRecipient ? selectedRecipient.textContent.replace(/^Selected:\s*/, '') : 'the selected reviewer';
    const confirmed = typeof window.confirmAction === 'function'
        ? await window.confirmAction(`Send ${amount.toFixed(2)} ETB to ${recipientName}? The request reserves this amount until the assigned reviewer approves or rejects it.`, {
            kind: 'primary',
            confirmLabel: 'Confirm and send'
        })
        : window.confirm(`Send ${amount.toFixed(2)} ETB to ${recipientName}?`);
    if (!confirmed) {
        status.textContent = 'Sending cancelled. Confirm a recipient and amount to continue.';
        return;
    }
    submit.disabled = true;
    status.textContent = 'Sending withdrawal request to the assigned reviewer…';
    try {
        const response = await fetch('/api/agent-portal/profit-payout/requests', {
            method: 'POST',
            credentials: 'same-origin',
            headers: agentPortalHeaders({ 'Content-Type': 'application/json', Accept: 'application/json' }),
            body: JSON.stringify({
                ownShopId: recipientId, amount, method, bankName, accountHolder, accountNumber,
                ...(adminAgentPayoutContext ? { portal: 'admin' } : {})
            })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }
        form.elements.amount.value = '';
        form.elements.bankName.value = '';
        form.elements.accountHolder.value = '';
        form.elements.accountNumber.value = '';
        document.getElementById('masterAgentPayoutSavedAccount').value = '';
        EthiopianPaymentProviders.renderBrand(
            document.getElementById('masterAgentPayoutAccountPreview'),
            null
        );
        status.textContent = corepayPayoutUserRole === 'agent'
            ? `Request #${result.requestId} sent to your Master Agent for review. The requested amount is reserved until a decision is made.`
            : `Request #${result.requestId} sent. When approved, the amount will be deducted from your Master Agent wallet and credited to the Own Shop.`;
        await loadMasterAgentPayoutOptions();
        await loadMasterAgentPayoutHistory();
    } catch (error) {
        console.error('Could not submit Master Agent COREPAY payout:', error);
        status.textContent = error.message || 'Could not submit the wallet withdrawal request.';
        if (/withdrawal request is already pending|Root allows one withdrawal/i.test(error.message || '')) {
            masterAgentWithdrawalAvailable = false;
        }
        submit.disabled = !masterAgentWithdrawalAvailable ||
            state.agents.length === 0 || masterAgentAvailableBalance < 10;
    }
});

function renderPaymentOptions() {
    agentList.replaceChildren();
    const options = state.paymentOptions;
    if (!options.length) return;

    options.forEach(paymentOption => {
        const key = CorepayPaymentOptions.selectionKey(paymentOption);
        const card = document.createElement('article');
        card.className = `payment-option-card${key === state.selectedPaymentOptionKey ? ' selected' : ''}`;
        card.setAttribute('role', 'button');
        card.tabIndex = 0;
        card.setAttribute('aria-pressed', String(key === state.selectedPaymentOptionKey));
        card.setAttribute('aria-disabled', String(state.assigningPaymentOption));
        card.setAttribute('aria-label', `${key === state.selectedPaymentOptionKey ? 'Selected' : 'Choose'}: ${paymentAccountName(paymentOption)}`);

        const brand = document.createElement('div');
        brand.className = 'payment-option-brand';
        EthiopianPaymentProviders.renderBrand(brand, paymentOption);

        const details = document.createElement('div');
        details.className = 'payment-option-details';
        if (paymentOption.ownShopId != null) {
            const ownShop = document.createElement('span');
            ownShop.className = 'payment-option-own-shop';
            ownShop.textContent = `${translate('Own Shop')} · ${paymentOption.ownShopName}`;
            details.appendChild(ownShop);
        }
        const protectedPartner = document.createElement('span');
        protectedPartner.className = 'recipient-protected-badge';
        const shield = document.createElement('span');
        shield.className = 'recipient-protected-icon';
        shield.setAttribute('aria-hidden', 'true');
        shield.textContent = '✓';
        protectedPartner.append(shield, document.createTextNode('Protected & Guaranteed by Partner'));
        const online = document.createElement('span');
        online.className = 'online-indicator';
        online.textContent = paymentOption.onlineAvailable
            ? 'Available online'
            : 'Offline Own Shop · request waits until online';
        if (!paymentOption.onlineAvailable) online.classList.add('offline-indicator');
        details.append(protectedPartner, online);

        const activate = () => {
            if (!state.assigningPaymentOption) assignPaymentOption(paymentOption);
        };
        card.addEventListener('click', activate);
        card.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                activate();
            }
        });

        card.append(brand, details);
        agentList.appendChild(card);
    });
}

async function assignPaymentOption(paymentOption) {
    currentAssignmentToken = '';
    state.agentId = null;
    state.cashierId = null;
    state.selectedPaymentOptionKey = '';
    state.assigningPaymentOption = true;
    cashierField.hidden = true;
    cashierSelect.replaceChildren(new Option('Send to agent', ''));
    document.getElementById('submitRequest').disabled = true;
    agentStatus.textContent = `Finding an online account for ${paymentAccountName(paymentOption)}…`;
    renderPaymentOptions();
    updatePaymentMethodOptions(null);
    updateInstructions();

    try {
        const token = sessionToken();
        const response = await fetch('/api/corepay/assignment', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
                recipientRule: onlineOwnShopOnly ? 'online-own-shop' : 'all',
                paymentOption,
                ...(paymentOption.ownShopId != null
                    ? { ownShopId: paymentOption.ownShopId }
                    : {})
            })
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.recipient ||
            !Array.isArray(result.recipient.paymentAccounts) ||
            !result.recipient.paymentAccounts.length ||
            !result.recipient.paymentAccounts.every(account =>
                CorepayPaymentOptions.matches(account, paymentOption)
            ) ||
            !/^[a-f0-9]{64}$/i.test(result.assignmentToken || '')) {
            throw new Error(result.message || `Assignment request failed (${response.status})`);
        }
        currentAssignmentToken = result.assignmentToken;
        state.agents = [result.recipient];
        state.agentId = result.recipient.id;
        updateAmountLimitFields();
        state.cashierId = result.recipient.cashierOptions &&
            result.recipient.cashierOptions.length
            ? result.recipient.cashierOptions[0].id
            : null;
        state.selectedPaymentOptionKey = CorepayPaymentOptions.selectionKey(paymentOption);
        const cashierOptions = Array.isArray(result.recipient.cashierOptions)
            ? result.recipient.cashierOptions
            : [];
        cashierField.hidden = !cashierOptions.length;
        cashierSelect.replaceChildren(new Option('Send to agent', ''));
        cashierOptions.forEach(cashier => {
            cashierSelect.add(new Option(`${cashier.full_name} · @${cashier.username}`, String(cashier.id)));
        });
        cashierSelect.value = state.cashierId == null ? '' : String(state.cashierId);
        updatePaymentMethodOptions(result.recipient);
        renderPaymentOptions();
        updateInstructions();
        document.getElementById('submitRequest').disabled = false;
        agentStatus.textContent = result.recipient.is_online === false
            ? `${paymentAccountName(paymentOption)} selected from an offline Own Shop. Your request will wait until the shop is online for review.`
            : `${paymentAccountName(paymentOption)} selected. Review the account details before sending.`;
    } catch (error) {
        console.error('Could not assign a COREPAY payment account:', error);
        currentAssignmentToken = '';
        state.agents = [];
        state.agentId = null;
        cashierField.hidden = true;
        cashierSelect.replaceChildren(new Option('Send to agent', ''));
        updatePaymentMethodOptions(null);
        updateInstructions();
        agentStatus.textContent = error.message || 'Could not select this payment account.';
    } finally {
        state.assigningPaymentOption = false;
        renderPaymentOptions();
    }
}

function renderAgents() {
    if (!masterAgentPayoutMode) {
        renderPaymentOptions();
        return;
    }
    agentList.replaceChildren();
    if (!state.agents.length) {
        agentStatus.textContent = onlineOwnShopOnly
            ? 'No Own Shop recipient is available. Refresh this page later to try again.'
            : masterAgentPayoutMode
                ? 'No active Own Shop accounts are available.'
                : 'No agents are online right now. Refresh this page later to try again.';
        state.agentId = null;
        updatePaymentMethodOptions(null);
        updateInstructions();
        return;
    }
    const query = document.getElementById('agentSearch').value.trim().toLocaleLowerCase();
    const availability = document.getElementById('agentAvailabilityFilter').value;
    const visibleAgents = state.agents.filter(agent =>
        (availability === 'all' ||
            (availability === 'online'
                ? agent.is_online !== false || agent.role === 'own_shop'
                : agent.is_online === false)) &&
        (!query || [
            agent.fullname,
            agent.username,
            agent.phone,
            ...agent.paymentAccounts.flatMap(account =>
                [account.account_holder, account.bank_name, account.account_number, paymentAccountName(account)])
        ].some(value => String(value || '').toLocaleLowerCase().includes(query)))
    );
    if (state.agentId && !visibleAgents.some(agent =>
        agent.id === state.agentId && (agent.is_online !== false || agent.role === 'own_shop' ||
            (masterAgentPayoutMode && corepayPayoutUserRole === 'agent' && agent.role === 'master_agent'))
    )) {
        state.agentId = null;
        document.getElementById('responseEstimate').hidden = true;
    }
    if (!visibleAgents.length) {
        agentStatus.textContent = 'No recipients match your search.';
        updatePaymentMethodOptions(null);
        updateInstructions();
        return;
    }
    const selectedAgent = visibleAgents.find(agent => agent.id === state.agentId) || null;
    cashierSelect.replaceChildren(new Option('Send to agent', ''));
    const cashierOptions = selectedAgent && Array.isArray(selectedAgent.cashierOptions)
        ? selectedAgent.cashierOptions
        : [];
    cashierField.hidden = !cashierOptions.length;
    cashierOptions.forEach(cashier => {
        cashierSelect.add(new Option(`${cashier.full_name} · @${cashier.username}`, String(cashier.id)));
    });
    if (cashierOptions.some(cashier => String(cashier.id) === String(state.cashierId))) {
        cashierSelect.value = String(state.cashierId);
    } else {
        state.cashierId = null;
        cashierSelect.value = '';
    }
    updatePaymentMethodOptions(selectedAgent);
    const onlineCount = visibleAgents.filter(agent => agent.is_online !== false).length;
    const offlineCount = visibleAgents.length - onlineCount;
    agentStatus.textContent = !masterAgentPayoutMode && selectedAgent
        ? `Automatically assigned to ${selectedAgent.team_name || (selectedAgent.role === 'agent' ? 'Child Agent' : selectedAgent.role === 'own_shop' ? 'Own Shop' : 'Master Agent')}. ${translate("The player's parent account is preferred when online; otherwise requests are balanced across all eligible online recipients.")}`
        : `${visibleAgents.length} matching recipient${visibleAgents.length === 1 ? '' : 's'} · ${onlineCount} online · ${offlineCount} offline.`;
    visibleAgents.forEach(agent => {
        const card = document.createElement('article');
        card.className = `agent-card${agent.id === state.agentId ? ' selected' : ''}`;

        const details = document.createElement('div');
        details.className = 'agent-details';

        const nameRow = document.createElement('div');
        nameRow.className = 'agent-name-row';
        const name = document.createElement('strong');
        const recipientRole = agent.role === 'agent'
            ? 'Child Agent'
            : agent.role === 'own_shop' ? 'Own Shop' : 'Master Agent';
        name.textContent = masterAgentPayoutMode
            ? (agent.fullname || agent.username
                ? `${agent.fullname || (agent.role === 'master_agent' ? 'Master Agent' : 'Own Shop')}${agent.username ? ` · @${agent.username}` : ''}`
                : agent.role === 'master_agent' ? 'Master Agent account' : 'Own Shop account')
            : `${agent.team_name || recipientRole} · ${recipientRole}`;
        const verified = document.createElement('span');
        verified.className = 'recipient-verified-badge';
        verified.textContent = '✓';
        verified.setAttribute('role', 'img');
        verified.setAttribute('aria-label', 'Verified');
        verified.title = 'Verified';
        nameRow.append(name, verified);
        const protectedPartner = document.createElement('span');
        protectedPartner.className = 'recipient-protected-badge';
        const shield = document.createElement('span');
        shield.className = 'recipient-protected-icon';
        shield.setAttribute('aria-hidden', 'true');
        shield.textContent = '✓';
        protectedPartner.append(shield, document.createTextNode('Protected & Guaranteed by Partner'));
        nameRow.appendChild(protectedPartner);
        const online = document.createElement('span');
        online.className = 'online-indicator';
        const isOnline = agent.is_online !== false;
        online.textContent = isOnline ? 'Online' : 'Offline';
        if (!isOnline) online.classList.add('offline-indicator');
        nameRow.appendChild(online);

        const paymentAccounts = document.createElement('div');
        paymentAccounts.className = 'recipient-payment-accounts';
        agent.paymentAccounts.forEach(account => {
            const detail = document.createElement('div');
            detail.className = 'recipient-payment-account';
            const brand = document.createElement('div');
            EthiopianPaymentProviders.renderBrand(brand, account);
            const accountInformation = document.createElement('span');
            accountInformation.textContent = `${account.account_holder} · ${account.account_number}`;
            detail.append(brand, accountInformation);
            paymentAccounts.appendChild(detail);
        });
        details.append(nameRow, paymentAccounts);

        const select = document.createElement('button');
        select.type = 'button';
        const canSelect = masterAgentPayoutMode
            ? isOnline || agent.role === 'own_shop' ||
                (corepayPayoutUserRole === 'agent' && agent.role === 'master_agent')
            : false;
        select.disabled = !canSelect;
        if (!masterAgentPayoutMode) select.classList.add('assigned-recipient-button');
        select.textContent = masterAgentPayoutMode
            ? agent.id === state.agentId
                ? `Selected · ${isOnline ? 'Online' : 'Offline'}`
                : `Select ${agent.role === 'master_agent' ? 'Master Agent' : 'Own Shop'} · ${isOnline ? 'Online' : 'Offline'}`
            : `Assigned automatically · ${isOnline ? 'Online' : 'Offline'}`;
        select.setAttribute('aria-pressed', String(
            agent.id === state.agentId && (!masterAgentPayoutMode || canSelect)
        ));
        if (!isOnline && !canSelect) {
            select.setAttribute('aria-label', 'COREPAY recipient is offline');
        }
        select.addEventListener('click', () => {
            if (!canSelect) return;
            state.agentId = agent.id;
            updateAmountLimitFields();
            if (masterAgentPayoutMode) {
                const recipientInput = document.getElementById('masterAgentPayoutRecipient');
                const selectedRecipient = document.getElementById('masterAgentPayoutSelectedRecipient');
                const submit = document.getElementById('masterAgentPayoutSubmit');
                recipientInput.value = String(agent.id);
                const name = agent.fullname || agent.username ||
                    (agent.role === 'master_agent' ? 'Master Agent' : 'Own Shop');
                selectedRecipient.textContent =
                    `Selected: ${name} · ${agent.is_online !== false ? 'Online' : 'Offline'}`;
                submit.disabled = masterAgentAvailableBalance < 10 || !masterAgentWithdrawalAvailable;
            }
            state.cashierId = Array.isArray(agent.cashierOptions) && agent.cashierOptions.length
                ? agent.cashierOptions[0].id
                : null;
            updatePaymentMethodOptions(agent);
            document.getElementById('responseEstimate').hidden = true;
            formStatus.textContent = '';
            renderAgents();
            updateInstructions();
        });

        card.append(details, select);
        agentList.appendChild(card);
    });
    updateInstructions();
}

cashierSelect.addEventListener('change', () => {
    const agent = state.agents.find(item => item.id === state.agentId);
    const cashier = (agent && agent.cashierOptions || [])
        .find(item => String(item.id) === cashierSelect.value);
    state.cashierId = cashier ? cashier.id : null;
});

async function loadAgents() {
    if (!masterAgentPayoutMode) {
        currentAssignmentToken = '';
        state.agentId = null;
        state.agents = [];
        state.paymentOptions = [];
        state.selectedPaymentOptionKey = '';
        state.assigningPaymentOption = false;
        cashierField.hidden = true;
        cashierSelect.replaceChildren(new Option('Send to agent', ''));
        document.getElementById('submitRequest').disabled = true;
        agentStatus.textContent = 'Loading available bank and wallet accounts…';
        updatePaymentMethodOptions(null);
        updateInstructions();
        try {
            const token = sessionToken();
            const params = new URLSearchParams({ paymentOptions: '1' });
            if (onlineOwnShopOnly) params.set('recipientRule', 'online-own-shop');
            const query = `?${params.toString()}`;
            const response = await fetch(`/api/corepay/agents${query}`, {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                    Accept: 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                }
            });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.agents)) {
                throw new Error(result.message || `Request failed (${response.status})`);
            }
            state.paymentOptions = CorepayPaymentOptions.uniqueOptions(result.agents);
            renderAgents();
            agentStatus.textContent = state.paymentOptions.length
                ? 'Choose a bank or wallet to view its protected account details.'
                : 'No online bank or wallet accounts are available right now. Refresh this page later to try again.';
        } catch (error) {
            console.error('Could not load COREPAY payment accounts:', error);
            currentAssignmentToken = '';
            state.paymentOptions = [];
            renderPaymentOptions();
            agentStatus.textContent = `Could not load payment accounts: ${error.message}`;
        }
        return;
    }

    agentStatus.textContent = 'Finding available recipients…';
    try {
        const token = sessionToken();
        const query = onlineOwnShopOnly ? '?recipientRule=online-own-shop' : '';
        const response = await fetch(`/api/corepay/agents${query}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                Accept: 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.agents)) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }
        state.agents = result.agents.filter(agent =>
            Number.isSafeInteger(Number(agent.id)) && Array.isArray(agent.paymentAccounts) &&
            agent.paymentAccounts.length > 0 &&
            (!onlineOwnShopOnly || agent.role === 'own_shop')
        );
        renderAgents();
    } catch (error) {
        console.error('Could not load COREPAY agents:', error);
        agentStatus.textContent = `Could not load agents: ${error.message}`;
        agentList.replaceChildren();
    }
}

function updateInstructions() {
    updateCorepayBankInstructions();
    const agent = state.agents.find(item => item.id === state.agentId);
    const account = getSelectedPaymentAccount(agent);
    const heading = document.getElementById('instructionsTitle');
    const paymentHighlight = document.getElementById('corepayRecipientPaymentHighlight');
    const paymentBrand = document.getElementById('corepayRecipientPaymentBrand');
    const paymentLabel = document.getElementById('corepayRecipientPaymentLabel');
    const paymentName = document.getElementById('corepayRecipientPaymentName');
    const paymentMethod = document.getElementById('corepayRecipientPaymentMethod');
    if (masterAgentPayoutMode) {
        if (heading) heading.textContent = agent
            ? `Send withdrawal to ${agent.fullname || agent.username || 'the selected reviewer'}`
            : 'Select a withdrawal reviewer';
        const list = document.querySelector('.instructions ol');
        if (list) {
            const selectedName = agent ? (agent.fullname || agent.username || 'the selected reviewer') : 'a reviewer';
            const selectedStatus = agent
                ? (agent.is_online !== false ? 'Online' : 'Offline')
                : '';
            list.replaceChildren(
                [corepayPayoutUserRole === 'agent'
                    ? 'Select your assigned Master Agent reviewer.'
                    : 'Select an online or offline Own Shop account card.',
                 `The selected recipient is ${selectedName}${selectedStatus ? ` · ${selectedStatus}` : ''}.`,
                 'Choose the payout method and enter the withdrawal amount.',
                 corepayPayoutUserRole === 'agent'
                    ? 'Confirm the request. It reserves the amount until your Master Agent accepts or rejects it.'
                    : 'Confirm the request. It reserves the amount until the Own Shop accepts or rejects it.']
                    .map(text => {
                        const item = document.createElement('li');
                        item.textContent = text;
                        return item;
                    })
            );
        }
        if (paymentHighlight && paymentLabel && paymentName && recipientAccountElement && paymentMethod) {
            paymentHighlight.hidden = !agent || !account;
            if (agent && account) {
                paymentLabel.textContent = 'SELECTED OWN SHOP';
                paymentName.textContent = agent.fullname || agent.username || 'Own Shop';
                recipientAccountElement.textContent = account.account_number;
                paymentMethod.textContent = `PAYMENT ACCOUNT: ${paymentAccountName(account)} · ${account.account_holder}`;
            }
        }
        return;
    }
    if (paymentHighlight && paymentLabel && paymentName && recipientAccountElement && paymentMethod) {
        paymentHighlight.hidden = !agent || !account;
        if (agent && account) {
            paymentHighlight.classList.remove('recipient-payment-highlight-pulse');
            void paymentHighlight.offsetWidth;
            paymentHighlight.classList.add('recipient-payment-highlight-pulse');
            paymentLabel.textContent = state.type === 'deposit'
                ? 'SEND MONEY TO THIS ACCOUNT'
                : 'SELECTED COREPAY PAYMENT ACCOUNT';
            paymentName.textContent = account.account_holder;
            recipientAccountElement.textContent = account.account_number;
            paymentMethod.textContent = state.type === 'deposit'
                ? `PAYMENT METHOD: ${paymentAccountName(account)}`
                : `PAYOUT METHOD: ${paymentAccountName(account)}`;
            EthiopianPaymentProviders.renderBrand(paymentBrand, account);
        }
    }
    if (heading) {
        heading.textContent = agent && account
            ? state.type === 'deposit'
                ? `Send payment using ${paymentAccountName(account)}`
                : `Request withdrawal using ${paymentAccountName(account)}`
            : 'Choose a bank or wallet';
    }
    const list = document.querySelector('.instructions ol');
    if (!list) return;
    const steps = [
        agent && account && state.type === 'deposit'
            ? `Send money to ${account.account_holder} at ${account.account_number} using ${paymentAccountName(account)}.`
            : agent && state.type === 'withdraw'
                ? `Your withdrawal will be routed to the owner of the selected ${selectedPaymentMethodName()} account.`
                : 'Choose an available bank or wallet before making a payment.',
        state.type === 'deposit'
            ? `Pay the exact amount using ${selectedPaymentMethodName()}.`
            : `Enter your payout details and use ${selectedPaymentMethodName()} as the requested payout method.`,
        state.type === 'withdraw'
            ? 'Enter the bank or wallet name, account or wallet number, and account holder name for the payout.'
            : 'Return here, enter the amount, and attach a JPG/PNG receipt. A transaction ID is optional.',
        state.type === 'withdraw' && agent
            ? 'Submit the request and wait for the recipient to review it. If accepted, the amount is deducted from your wallet and paid to the payout account you provided.'
            : 'Submit the request and wait for the recipient to review it.'
    ];
    list.replaceChildren(...steps.map((text, index) => {
        const item = document.createElement('li');
        if (index === 0 && agent) {
            item.className = 'payment-instruction-highlight';
            const instruction = document.createElement('div');
            instruction.className = 'payment-instruction-card';
            const heading = document.createElement('span');
            heading.className = 'payment-instruction-heading';
            heading.textContent = state.type === 'deposit' ? 'SEND MONEY TO' : 'COREPAY PAYMENT ACCOUNT';
            const name = document.createElement('strong');
            name.className = 'payment-instruction-name';
            name.textContent = account ? account.account_holder : 'Select a saved payment account';
            const accountNumber = document.createElement('strong');
            accountNumber.className = 'payment-instruction-phone';
            accountNumber.textContent = account ? account.account_number : '';
            const provider = document.createElement('strong');
            provider.className = 'payment-instruction-provider';
            provider.textContent = `${state.type === 'deposit' ? 'PAYMENT PROVIDER' : 'PAYOUT PROVIDER'}: ${account ? paymentAccountName(account) : selectedPaymentMethodName()}`;
            instruction.append(heading, name, accountNumber, provider);
            const status = document.createElement('span');
            status.className = 'payment-instruction-status';
            const isOnline = agent.is_online !== false;
            status.textContent = isOnline
                ? 'Recipient is ONLINE'
                : 'Recipient is OFFLINE. Request waits until the Own Shop is online.';
            if (!isOnline) status.classList.add('is-offline');
            instruction.appendChild(status);
            item.replaceChildren(instruction);
        } else {
            item.textContent = text;
        }
        return item;
    }));
    updateAssistant();
}

function updateTransactionRequirement() {
    const isDeposit = state.type === 'deposit';
    transactionIdInput.placeholder = state.language === 'am'
        ? `የክፍያ ማጣቀሻ (${corepayDepositTransactionRequired ? 'የግድ' : 'አማራጭ'})`
        : `Payment reference (${corepayDepositTransactionRequired ? 'required' : 'optional'})`;
    transactionIdInput.required = isDeposit && corepayDepositTransactionVisible && corepayDepositTransactionRequired;
    if (transactionIdInput.required) transactionIdInput.setAttribute('aria-required', 'true');
    else transactionIdInput.removeAttribute('aria-required');
    receiptInput.required = isDeposit && corepayDepositReceiptVisible && corepayDepositReceiptRequired;
}

function getSelectedCorepayBank() {
    const account = getSelectedPaymentAccount();
    return account
        ? account.provider === 'bank' ? account.bank_name : paymentAccountName(account)
        : '';
}

function showReceiptParserStatus(message) {
    receiptParserStatus.textContent = message || '';
}

function applyParsedReceiptReference(result, source) {
    const reference = result && result.fields && result.fields.reference;
    if (!reference || result.lowConfidence) {
        showReceiptParserStatus(result && result.warning
            ? result.warning
            : 'Could not confidently identify a reference. Enter it manually.');
        return false;
    }
    if (transactionIdInput.maxLength > 0 && reference.length > transactionIdInput.maxLength) {
        showReceiptParserStatus('The detected text is too long for the reference field. Enter the reference manually.');
        return false;
    }
    if (transactionIdInput.value.trim()) {
        showReceiptParserStatus('The reference field already contains text. Check it manually before changing it.');
        return false;
    }

    transactionIdInput.value = reference;
    updateTransactionRequirement();
    const note = source === 'sms'
        ? 'Extracted from SMS — please verify before submitting.'
        : 'Detected from receipt — please verify before submitting.';
    const extraDetails = [];
    if (result.fields.receiverAccount) {
        extraDetails.push(`Receiver account detected: ${result.fields.receiverAccount}.`);
    }
    if (result.fields.senderAccount) {
        extraDetails.push(`Sender account detected: ${result.fields.senderAccount}.`);
    }
    if (result.fields.phone) extraDetails.push(`Phone detected: ${result.fields.phone}.`);
    if (result.warning) extraDetails.push(result.warning);
    showReceiptParserStatus([note, ...extraDetails].join(' '));
    return true;
}

async function scanDepositReceipt() {
    if (receiptScanInProgress || state.type !== 'deposit') return;
    const file = receiptInput.files && receiptInput.files[0];
    if (!file) {
        showReceiptParserStatus('Choose a receipt image before scanning.');
        return;
    }
    const bank = getSelectedCorepayBank();
    if (!bank) {
        showReceiptParserStatus('Select a bank or wallet before scanning the receipt.');
        return;
    }

    receiptScanInProgress = true;
    scanReceiptButton.disabled = true;
    showReceiptParserStatus('Scanning receipt on this device…');
    try {
        const result = await scanReceiptImageByBank(bank, file);
        applyParsedReceiptReference(result, 'receipt');
    } catch (error) {
        console.warn('Could not scan the selected deposit receipt:', error);
        showReceiptParserStatus(error.message || 'Receipt scan failed. Enter the details manually.');
    } finally {
        receiptScanInProgress = false;
        scanReceiptButton.disabled = false;
    }
}

function updateAssistant() {
    const steps = state.type === 'deposit'
        ? getDepositAssistantSteps()
        : assistantSteps.withdraw;
    document.getElementById('assistantContent').textContent = state.type === 'deposit'
        ? translate(steps[state.guideStep])
        : steps[state.guideStep];
    document.getElementById('assistantNext').textContent =
        state.guideStep === steps.length - 1 ? 'Start again' : 'Next step';
}

function readReceipt(file) {
    if (!file) return Promise.resolve('');
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 1_500_000) {
        return Promise.reject(new Error('Choose a JPG or PNG screenshot smaller than 1.5 MB.'));
    }
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener('load', () => resolve(String(reader.result || '')));
        reader.addEventListener('error', () => reject(new Error('Could not read the selected screenshot.')));
        reader.readAsDataURL(file);
    });
}

function renderRequestPagination() {
    const history = document.getElementById('requestHistory');
    const totalPages = Math.max(1, Number(state.requestTotalPages) || 1);
    const currentPage = Math.min(Math.max(1, Number(state.requestPage) || 1), totalPages);

    const nav = document.createElement('div');
    nav.className = 'request-pagination';

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.textContent = 'Prev';
    prev.disabled = currentPage <= 1;
    prev.addEventListener('click', () => {
        if (state.requestPage > 1) {
            state.requestPage -= 1;
            loadMyRequests();
        }
    });

    const pageInfo = document.createElement('span');
    pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;

    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'Next';
    next.disabled = currentPage >= totalPages;
    next.addEventListener('click', () => {
        if (state.requestPage < totalPages) {
            state.requestPage += 1;
            loadMyRequests();
        }
    });

    nav.append(prev, pageInfo, next);
    history.appendChild(nav);
}

function renderRequestCards(requests) {
    const history = document.getElementById('requestHistory');
    history.replaceChildren();

    if (!requests.length) {
        const empty = document.createElement('p');
        empty.className = 'request-empty';
        empty.textContent = 'No COREPAY requests yet.';
        history.appendChild(empty);
        return;
    }

    requests.forEach(request => {
        const card = document.createElement('article');
        card.className = 'customer-request';

        const heading = document.createElement('div');
        heading.className = 'customer-request-heading';

        const title = document.createElement('strong');
        title.textContent = `#${request.id} · ${request.type} · ${Number(request.amount).toLocaleString()} ETB`;

        const badge = document.createElement('span');
        badge.className = `request-status ${request.status}`;
        badge.textContent = request.refunded_at ? 'refunded by Root' : request.status;
        heading.append(title, badge);
        card.appendChild(heading);

        const details = document.createElement('p');
        const paymentAccount = request.type === 'deposit' && request.account_number
            ? ` · Payment account: ${request.bank_name || String(request.method).toUpperCase()} · ${request.account_holder || '—'} · ${request.account_number}`
            : '';
        details.textContent = `${String(request.method).toUpperCase()}${paymentAccount} · Submitted: ${request.created_at || '—'}`;
        card.appendChild(details);
        if (request.refunded_at) {
            const notice = document.createElement('div');
            notice.className = 'corepay-refund-notice';
            notice.setAttribute('role', 'alert');
            notice.textContent = `Root refunded this withdrawal. Reason: ${request.refund_reason || 'No reason provided.'}`;
            card.appendChild(notice);
        }

        const meta = document.createElement('p');
        meta.textContent = request.type === 'withdraw'
            ? `Payout bank/wallet: ${request.bank_name || '—'} · Account/wallet number: ${request.account_number || '—'} · Account holder: ${request.account_holder || '—'}${request.transaction_id ? ` · Payout transaction ID: ${request.transaction_id}` : ''}`
            : `Transaction ID: ${request.transaction_id || '—'}`;
        card.appendChild(meta);
        if (request.type === 'withdraw') {
            const breakdown = document.createElement('dl');
            breakdown.className = 'withdrawal-breakdown';
            const rows = [[
                request.status === 'accepted' ? 'Amount deducted from wallet' :
                    request.status === 'rejected' ? 'Wallet deduction' : 'Amount deducted if accepted',
                request.status === 'rejected' ? 'Not deducted' : `${Number(request.amount).toFixed(2)} ETB`
            ]];
            rows.forEach(([label, value]) => {
                const row = document.createElement('div');
                row.className = 'withdrawal-breakdown-row';
                const term = document.createElement('dt');
                term.textContent = label;
                const amount = document.createElement('dd');
                amount.textContent = value;
                row.append(term, amount);
                breakdown.appendChild(row);
            });
            card.appendChild(breakdown);
        }

        if (request.has_receipt && (request.type === 'deposit' || request.status === 'accepted')) {
            const receiptButton = document.createElement('button');
            receiptButton.type = 'button';
            receiptButton.className = 'secondary-button';
            receiptButton.textContent = request.type === 'withdraw'
                ? `View payout receipt${request.receipt_mime === 'application/pdf' ? ' (PDF)' : ''}`
                : 'View deposit receipt';
            receiptButton.addEventListener('click', () => openCustomerReceipt(request.id, receiptButton));
            card.appendChild(receiptButton);
        } else if (request.type === 'deposit') {
            const emptyText = document.createElement('p');
            emptyText.textContent = 'No receipt uploaded';
            card.appendChild(emptyText);
        }

        [
            ['Agent message', request.latest_agent_message],
            ['Root message', request.latest_root_message]
        ].forEach(([label, text]) => {
            if (!text) return;
            const message = document.createElement('p');
            message.className = 'customer-request-message';
            message.textContent = `${label}: ${text}`;
            card.appendChild(message);
        });
        if (request.type === 'withdraw') {
            const actions = document.createElement('div');
            actions.className = 'customer-request-actions';
            [['Message agent', 'agent'], ['Message Root', 'root']].forEach(([label, recipientRole]) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'secondary-button';
                button.textContent = label;
                button.addEventListener('click', () => openCustomerCorepayConversation(request.id, recipientRole));
                actions.appendChild(button);
            });
            card.appendChild(actions);
        }

        history.appendChild(card);
    });

    renderRequestPagination();
}

function openCustomerCorepayConversation(requestId, recipientRole) {
    if (customerConversationRefreshTimer) window.clearInterval(customerConversationRefreshTimer);
    const modal = document.getElementById('customerCorepayConversationModal');
    const title = document.getElementById('customerCorepayConversationTitle');
    const form = document.getElementById('customerCorepayConversationForm');
    if (!modal || !title || !form) return;
    modal.dataset.requestId = String(requestId);
    modal.dataset.recipientRole = recipientRole;
    title.textContent = `Messages with ${recipientRole === 'root' ? 'Root' : 'agent'} · Request #${requestId}`;
    document.getElementById('customerCorepayConversationInput').value = '';
    document.getElementById('customerCorepayConversationStatus').textContent = '';
    modal.hidden = false;
    form.onsubmit = event => {
        event.preventDefault();
        sendCustomerCorepayMessage();
    };
    loadCustomerCorepayMessages(requestId);
    customerConversationRefreshTimer = window.setInterval(() => {
        if (!modal.hidden) loadCustomerCorepayMessages(requestId);
    }, 5000);
}

function closeCustomerCorepayConversation() {
    const modal = document.getElementById('customerCorepayConversationModal');
    if (modal) modal.hidden = true;
    if (customerConversationRefreshTimer) {
        window.clearInterval(customerConversationRefreshTimer);
        customerConversationRefreshTimer = null;
    }
}

async function loadCustomerCorepayMessages(requestId) {
    const list = document.getElementById('customerCorepayConversationList');
    if (!list) return;
    const token = sessionToken();
    if (!token) {
        list.textContent = 'Sign in again to view messages.';
        return;
    }
    list.textContent = 'Loading messages…';
    try {
        const response = await fetch(`/api/corepay/requests/${requestId}/messages`, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.messages)) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }
        list.replaceChildren();
        if (!result.messages.length) {
            list.textContent = 'No messages yet.';
            return;
        }
        result.messages.forEach(message => {
            const item = document.createElement('article');
            item.className = `corepay-message-bubble${message.sender_role === 'customer' ? ' is-sent' : ''}`;
            const heading = document.createElement('strong');
            const sender = message.sender_role === 'customer'
                ? 'You'
                : message.sender_role === 'agent' ? 'COREPAY Agent' : 'COREPAY Support';
            heading.textContent = `${sender} · ${message.sender_role} → ${message.recipient_role}`;
            const text = document.createElement('p');
            text.textContent = message.message;
            const time = document.createElement('time');
            time.textContent = message.created_at || '';
            item.append(heading, text, time);
            list.appendChild(item);
        });
        list.scrollTop = list.scrollHeight;
    } catch (error) {
        console.error('Could not load COREPAY messages:', error);
        list.textContent = `Could not load messages: ${error.message}`;
    }
}

async function sendCustomerCorepayMessage() {
    const modal = document.getElementById('customerCorepayConversationModal');
    const requestId = Number(modal && modal.dataset.requestId);
    const recipientRole = modal && modal.dataset.recipientRole;
    const input = document.getElementById('customerCorepayConversationInput');
    const status = document.getElementById('customerCorepayConversationStatus');
    const button = document.getElementById('customerCorepayConversationSend');
    const message = input ? input.value.trim() : '';
    const token = sessionToken();
    if (!requestId || !message || !token) return;
    button.disabled = true;
    try {
        const response = await fetch(`/api/corepay/requests/${requestId}/messages`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Accept: 'application/json' },
            body: JSON.stringify({ recipientRole, message })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
        input.value = '';
        status.textContent = 'Message sent.';
        await loadCustomerCorepayMessages(requestId);
    } catch (error) {
        console.error('Could not send COREPAY message:', error);
        status.textContent = `Could not send message: ${error.message}`;
    } finally {
        button.disabled = false;
    }
}

async function openCustomerReceipt(requestId, button) {
    const token = sessionToken();
    if (!token) {
        document.getElementById('requestHistoryStatus').textContent = 'Sign in again to view this receipt.';
        return;
    }
    button.disabled = true;
    try {
        const response = await fetch(`/api/corepay/requests/${encodeURIComponent(requestId)}/receipt`, {
            credentials: 'same-origin',
            headers: { Authorization: `Bearer ${token}` }
        });
        if (!response.ok) throw new Error(`Receipt request failed (${response.status})`);
        closeCustomerReceipt();
        customerReceiptObjectUrl = URL.createObjectURL(await response.blob());
        const modal = document.getElementById('customerReceiptModal');
        const image = document.getElementById('customerReceiptImage');
        const pdf = document.getElementById('customerReceiptPdf');
        const contentType = response.headers.get('Content-Type') || '';
        if (contentType.includes('pdf')) {
            image.hidden = true;
            pdf.hidden = false;
            pdf.src = customerReceiptObjectUrl;
        } else {
            pdf.hidden = true;
            image.hidden = false;
            image.src = customerReceiptObjectUrl;
        }
        modal.hidden = false;
    } catch (error) {
        document.getElementById('requestHistoryStatus').textContent = `Could not open receipt: ${error.message}`;
    } finally {
        button.disabled = false;
    }
}

function closeCustomerReceipt() {
    const modal = document.getElementById('customerReceiptModal');
    const image = document.getElementById('customerReceiptImage');
    const pdf = document.getElementById('customerReceiptPdf');
    if (modal) modal.hidden = true;
    if (image) image.removeAttribute('src');
    if (pdf) pdf.src = 'about:blank';
    if (customerReceiptObjectUrl) {
        URL.revokeObjectURL(customerReceiptObjectUrl);
        customerReceiptObjectUrl = null;
    }
}

async function loadMyRequests() {
    const status = document.getElementById('requestHistoryStatus');
    const history = document.getElementById('requestHistory');
    if (!sessionToken()) {
        status.textContent = 'Sign in to see your COREPAY request history.';
        history.replaceChildren();
        return;
    }

    status.textContent = 'Loading your COREPAY requests…';
    try {
        const response = await fetch(`/api/corepay/my-requests?page=${state.requestPage}&limit=${PAGE_SIZE}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                Authorization: `Bearer ${sessionToken()}`,
                Accept: 'application/json'
            }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.requests)) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }

        state.requestPage = Number(result.page) || state.requestPage || 1;
        state.requestTotalPages = Number(result.totalPages) || 1;
        renderRequestCards(result.requests);

        const total = Number(result.total || 0);
        status.textContent = total
            ? `Showing ${result.requests.length} of ${total} request(s) for your account.`
            : 'No COREPAY requests yet.';
    } catch (error) {
        console.error('Could not load COREPAY request history:', error);
        status.textContent = `Could not load your requests: ${error.message}`;
        history.replaceChildren();
    }
}

document.querySelectorAll('.flow-tab').forEach(button => {
    button.addEventListener('click', () => setRequestType(button.dataset.flow));
});
if (profilePopupMode) {
    ['corepayBrandLink', 'corepayBackLink', 'corepayLogoLink'].forEach(id => {
        const link = document.getElementById(id);
        if (!link) return;
        link.addEventListener('click', event => {
            event.preventDefault();
            window.parent.postMessage({ type: 'profile-return-from-corepay' }, window.location.origin);
        });
    });
    document.getElementById('corepayBackLink').textContent = '← Back';
}
document.getElementById('closeDepositReminder').addEventListener('click', closeDepositReminder);
document.getElementById('dismissDepositReminder').addEventListener('click', closeDepositReminder);
depositReminderModal.addEventListener('click', event => {
    if (event.target === depositReminderModal) closeDepositReminder();
});
depositReminderModal.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeDepositReminder();
});

methodSelect.addEventListener('change', () => {
    updateInstructions();
    updateTransactionRequirement();
});
transactionIdInput.addEventListener('input', updateTransactionRequirement);
transactionIdInput.addEventListener('paste', event => {
    if (state.type !== 'deposit') return;
    const smsText = event.clipboardData && event.clipboardData.getData('text');
    if (!smsText) return;

    const result = parseSmsTextByBank(getSelectedCorepayBank(), smsText);
    const reference = result.fields && result.fields.reference;
    if (!reference || result.lowConfidence) {
        if (result.warning) showReceiptParserStatus(result.warning);
        return;
    }
    if (transactionIdInput.maxLength > 0 && reference.length > transactionIdInput.maxLength) {
        showReceiptParserStatus('The extracted text is too long for the reference field. Review it and enter a reference manually.');
        return;
    }

    const replacingWholeValue = transactionIdInput.value &&
        transactionIdInput.selectionStart === 0 &&
        transactionIdInput.selectionEnd === transactionIdInput.value.length;
    if (transactionIdInput.value.trim() && !replacingWholeValue) return;

    event.preventDefault();
    transactionIdInput.value = reference;
    updateTransactionRequirement();
    const details = [];
    if (result.fields.receiverAccount) details.push(`Receiver account detected: ${result.fields.receiverAccount}.`);
    if (result.fields.senderAccount) details.push(`Sender account detected: ${result.fields.senderAccount}.`);
    if (result.fields.phone) details.push(`Phone detected: ${result.fields.phone}.`);
    if (result.warning) details.push(result.warning);
    showReceiptParserStatus([
        'Extracted from SMS — please verify before submitting.',
        ...details
    ].join(' '));
});
receiptInput.addEventListener('change', () => {
    updateTransactionRequirement();
    if (receiptInput.files && receiptInput.files.length) scanDepositReceipt();
});
scanReceiptButton.addEventListener('click', scanDepositReceipt);

document.getElementById('refreshAgents').addEventListener('click', loadAgents);
document.getElementById('agentSearch').addEventListener('input', renderAgents);
document.getElementById('agentAvailabilityFilter').addEventListener('change', renderAgents);
document.getElementById('languageToggle').addEventListener('click', () => {
    state.language = state.language === 'en' ? 'am' : 'en';
    localStorage.setItem('corepayLanguage', state.language);
    localStorage.setItem('selectedLanguage', state.language);
    localStorage.setItem('siteLanguage', state.language);
    applyLanguage();
});
document.getElementById('refreshRequests').addEventListener('click', () => {
    state.requestPage = 1;
    if (masterAgentPayoutMode) {
        state.payoutPage = 1;
        loadMasterAgentPayoutHistory();
    } else {
        loadMyRequests();
    }
});

document.getElementById('assistantToggle').addEventListener('click', event => {
    const panel = document.getElementById('assistantPanel');
    panel.hidden = !panel.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
});

document.getElementById('assistantClose').addEventListener('click', () => {
    document.getElementById('assistantPanel').hidden = true;
    document.getElementById('assistantToggle').setAttribute('aria-expanded', 'false');
});

document.getElementById('assistantNext').addEventListener('click', () => {
    const steps = state.type === 'deposit'
        ? getDepositAssistantSteps()
        : assistantSteps.withdraw;
    state.guideStep = (state.guideStep + 1) % steps.length;
    updateAssistant();
});

const corepayForm = document.getElementById('corepayForm');
const responseEstimate = document.getElementById('responseEstimate');
corepayForm.addEventListener('input', event => {
    responseEstimate.hidden = true;
    if (event.target === amountInput) updateAmountLimitFields();
});
corepayForm.addEventListener('change', () => { responseEstimate.hidden = true; });
corepayForm.addEventListener('submit', async event => {
    event.preventDefault();
    responseEstimate.hidden = true;
    formStatus.classList.remove('submission-confirmation');
    if (!sessionToken()) {
        formStatus.textContent = 'Please sign in again before sending a COREPAY request.';
        return;
    }
    const selectedAgent = state.agents.find(agent => agent.id === state.agentId);
    const selectedAccount = getSelectedPaymentAccount(selectedAgent);
    if (!selectedAgent || (!masterAgentPayoutMode && !currentAssignmentToken) || (onlineOwnShopOnly
        ? selectedAgent.role !== 'own_shop'
        : selectedAgent.is_online === false && selectedAgent.role !== 'own_shop')) {
        formStatus.textContent = 'Choose an available COREPAY recipient first.';
        return;
    }
    if (!selectedAccount) {
        formStatus.textContent = 'Choose one of the recipient’s saved payment accounts.';
        methodSelect.focus();
        return;
    }

    const amount = Number(amountInput.value);
    const minimum = Number(amountInput.min);
    const maximum = Number(amountInput.max);
    if (!Number.isFinite(amount) || amount < minimum || amount > maximum) {
        formStatus.textContent = `Enter an amount from ${minimum.toLocaleString()} ETB to ${maximum.toLocaleString()} ETB.`;
        return;
    }

    const hasReceipt = Boolean(receiptInput.files && receiptInput.files[0]);
    const transactionIdValue = transactionIdInput.value.trim();
    if (state.type === 'deposit' && corepayDepositTransactionVisible && corepayDepositTransactionRequired && !transactionIdValue) {
        formStatus.textContent = 'Enter the transaction ID or payment reference.';
        transactionIdInput.focus();
        return;
    }
    if (state.type === 'deposit' && corepayDepositReceiptVisible && corepayDepositReceiptRequired && !hasReceipt) {
        formStatus.textContent = 'Upload a JPG or PNG receipt before sending the request.';
        receiptInput.focus();
        return;
    }
    if (state.type === 'withdraw' && (!bankNameInput.value.trim() || !accountNumberInput.value.trim() || !accountHolderInput.value.trim())) {
        formStatus.textContent = 'Choose a bank or wallet and enter its account number and the account holder name for your payout.';
        return;
    }

    const recipientName = `${selectedAccount.account_holder} · ${paymentAccountName(selectedAccount)} · ${selectedAccount.account_number}`;
    let confirmation = state.language === 'am'
        ? `እባክዎ ያረጋግጡ፦ ይህን ${state.type === 'deposit' ? 'የገቢ' : 'የወጪ'} ጥያቄ ወደ ${recipientName} (${selectedAgent.phone}) ማስገባት ይፈልጋሉ?${selectedAgent.is_online === false ? '\nተቀባዩ ከመስመር ውጭ ነው፤ ጥያቄው በኋላ ይገመገማል።' : ''}`
        : `Confirm sending this ${state.type} request to the selected COREPAY account (${recipientName})?${selectedAgent.is_online === false ? '\nThis recipient is offline; the request will be reviewed later.' : ''}`;
    if (state.language === 'am') {
        confirmation = `የCOREPAY መለያ ቁጥር ${recipientName} መጠቀም ይፈልጋሉ?`;
    }
    if (!(await window.confirmAction(confirmation, { kind: 'warning', confirmLabel: 'Submit request' }))) return;
    const estimate = responseEstimate;
    estimate.textContent = `Estimated response time: ${responseEstimateConfig.minDays}–${responseEstimateConfig.maxDays} days after confirmation. This is an estimate, not a guarantee.`;
    translateTree(estimate);
    estimate.hidden = false;

    const submit = document.getElementById('submitRequest');
    submit.disabled = true;
    formStatus.textContent = 'Submitting your request…';

    try {
        const receipt = state.type === 'deposit' ? await readReceipt(receiptInput.files[0]) : '';
        const response = await fetch('/api/corepay/requests', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                Authorization: `Bearer ${sessionToken()}`,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({
                type: state.type,
                amount,
                agentId: state.agentId,
                ...(!masterAgentPayoutMode ? { assignmentToken: currentAssignmentToken } : {}),
                ...(state.cashierId ? { cashierId: state.cashierId } : {}),
                paymentAccountId: selectedAccount.id,
                ...(onlineOwnShopOnly ? { recipientRule: 'online-own-shop' } : {}),
                transactionId: state.type === 'deposit' ? transactionIdValue : '',
                bankName: bankNameInput.value.trim(),
                accountNumber: accountNumberInput.value.trim(),
                accountHolder: accountHolderInput.value.trim(),
                receipt
            })
        });

        const result = await response.json();
        if (!response.ok || !result.success) {
            if (response.status === 409 && /assignment/i.test(result.message || '')) {
                currentAssignmentToken = '';
                await loadAgents();
            }
            throw new Error(result.message || `Request failed (${response.status})`);
        }

        const websiteName = getWebsiteName();
        formStatus.classList.add('submission-confirmation');
        formStatus.textContent = selectedAgent.is_online === false
            ? `Request #${result.requestId} was submitted successfully. The Own Shop is offline. Please wait until it is back online for review. Thank you for using ${websiteName}. Best regards, ${websiteName} Team.`
            : `Request #${result.requestId} was submitted successfully. Please wait while the assigned agent reviews it. Thank you for using ${websiteName}. Best regards, ${websiteName} Team.`;
        if (state.type === 'deposit') resetDepositCountdown();
        state.requestPage = 1;
        await loadMyRequests();
        document.getElementById('corepayForm').reset();
        updatePayoutProviderSelection();
        setRequestType(state.type);
        updateTransactionRequirement();
        await loadAgents();

        if (window.history.replaceState) {
            const url = new URL(window.location.href);
            url.searchParams.set('flow', state.type);
            window.history.replaceState({}, '', url);
        }
    } catch (error) {
        console.error('Could not submit COREPAY request:', error);
        formStatus.textContent = error.message || 'Could not submit your request.';
    } finally {
        submit.disabled = !masterAgentPayoutMode && !currentAssignmentToken;
    }
});

const initialFlow = pageQuery.get('flow');
applyLanguage();
if (masterAgentPayoutMode) {
    configureMasterAgentPayoutMode();
    loadMasterAgentPayoutOptions();
    loadMasterAgentPayoutHistory();
} else {
    setRequestType(initialFlow);
    window.setInterval(updateDepositCountdown, 1000);
    updateDepositCountdown();
    loadAgents();
    loadMyRequests();
    updateTransactionRequirement();
    loadConfiguredPaymentTimer().catch(error => {
        console.error('Could not load COREPAY timer settings:', error);
        document.getElementById('formStatus').textContent =
            `COREPAY timer settings are unavailable; using the default 15-minute reminder. ${error.message}`;
    });
    loadSavedPayoutAccounts().catch(error => {
        console.error('Could not load saved payout accounts:', error);
        document.getElementById('formStatus').textContent =
            `Saved payout accounts are unavailable. You can enter account details manually. ${error.message}`;
    });
}
