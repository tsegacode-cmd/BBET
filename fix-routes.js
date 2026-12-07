const fs = require('fs');
let s = fs.readFileSync('server.js', 'utf8');

// --- POST: Create a new user ---
const postStartMarker = '// POST - Create a new user';
const putStartMarker = '// PUT - Update an existing user';

const postStart = s.indexOf(postStartMarker);
const putStart = s.indexOf(putStartMarker);

if (postStart === -1 || putStart === -1) {
    console.error('Markers not found in server.js');
    process.exit(1);
}

const postBlock = s.slice(postStart, putStart);

const postNew = `${postStartMarker}
app.post('/api/admin/users', requireAuth, async (req, res) => {
    const { fullname, username, phone, email, password, balance, role, status } = req.body;

    if (!username || !phone) {
        return res.status(400).json({ success: false, message: 'Username and phone are required' });
    }

    const existingUser = await dbGet('SELECT id FROM users WHERE username = ?', [username]);
    if (existingUser) {
        return res.status(400).json({ success: false, message: 'Username already exists' });
    }

    const existingPhone = await dbGet('SELECT id FROM users WHERE phone = ?', [phone]);
    if (existingPhone) {
        return res.status(400).json({ success: false, message: 'Phone number already registered' });
    }

    const initialBalance = typeof balance === 'number' ? balance : 0;
    const hashedPassword = crypto.createHash('sha256').update(password).digest('hex');

    const info = await dbRun(
        \`INSERT INTO users (fullname, username, phone, email, password, balance, role, status, created_at) 
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)\`,
        [fullname || username, username, phone, email || '', hashedPassword, initialBalance, role || 'user', status || 'active']
    );

    console.log('Created user ID: ' + info.lastID);
    res.json({
        success: true,
        message: 'User created successfully',
        user: {
            id: info.lastID,
            username: username,
            phone: phone,
            email: email || '',
            balance: initialBalance,
            role: role || 'user',
            status: status || 'active'
        }
    });
});

`;

if (!s.includes(postBlock)) {
    console.error('Post block not found for replacement');
    process.exit(1);
}

s = s.replace(postBlock, postNew);
fs.writeFileSync('server.js', s);
console.log('POST replaced.');
