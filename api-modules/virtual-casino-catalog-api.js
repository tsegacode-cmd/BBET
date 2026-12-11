const express = require('express');
const { pool } = require('../database/db');

const router = express.Router();

const games = [
    { id: 'spin-win', title: 'Spin & Win', icon: '🎡', category: 'Roulette', provider: 'Kasa Games', route: '/spin-win', featured: true },
    { id: 'spin-win-vr', title: 'Spin Win VR', icon: '🎰', category: 'Roulette', provider: 'Kasa Games', route: '/spin-win-vr' },
    { id: 'boom-mines', title: 'Boom Mines', icon: '💎', category: 'Arcade', provider: 'Kasa Games', route: '/boom-mines', featured: true },
    { id: 'slot-machine-casino', title: 'Slot Machine Casino', icon: '🎰', category: 'Slots', provider: 'Kasa Games', route: '/slot-machine-casino', featured: true },
    { id: 'plinko', title: 'Plinko', icon: '🎯', category: 'Arcade', provider: 'Kasa Games', route: '/plinko', featured: true },
    { id: 'virtual-football', title: 'Virtual Football', icon: '⚽', category: 'Virtual Sports', provider: 'Kasa Games', route: '/virtual-football' }
];

router.get('/games', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const table = await pool.query(
            "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'game_control'"
        );
        if (!table.rows.length) return res.json({ success: true, data: games });
        const visibilityResult = await pool.query(
            'SELECT game_name, visible FROM game_control WHERE game_name = ANY($1::text[])',
            [['slot-machine-casino', 'plinko']]
        );
        const visibility = new Map(visibilityResult.rows.map(row => [row.game_name, Number(row.visible)]));
        let data = games;
        if (visibility.get('slot-machine-casino') === 0) data = data.filter(game => game.id !== 'slot-machine-casino');
        if (visibility.get('plinko') === 0) data = data.filter(game => game.id !== 'plinko');
        res.json({ success: true, data });
    } catch (error) {
        console.error('Could not load virtual casino visibility settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load casino games.' });
    }
});

module.exports = router;
