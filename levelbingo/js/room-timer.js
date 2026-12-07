(function () {
    'use strict';

    function connect(level, elementId) {
        var timerElement = document.getElementById(elementId);
        if (!timerElement || typeof io !== 'function') return;

        var socket = io();
        var serverOffset = 0;
        var timerEndTime = null;

        function render() {
            if (!timerEndTime) {
                timerElement.textContent = '--:--';
                return;
            }

            var seconds = Math.max(0, Math.ceil((timerEndTime - (Date.now() + serverOffset)) / 1000));
            var minutes = Math.floor(seconds / 60);
            timerElement.textContent = minutes + ':' + String(seconds % 60).padStart(2, '0');
        }

        function update(room, serverTime) {
            if (!room || !Number.isFinite(Number(room.timerEndTime))) return;
            if (Number.isFinite(Number(serverTime))) serverOffset = Number(serverTime) - Date.now();
            timerEndTime = Number(room.timerEndTime);
            render();
        }

        function requestRoomState() {
            socket.emit('request_game_state', { gameType: 'levelBingo' });
        }

        socket.on('connect', requestRoomState);

        socket.on('initial_state', function (data) {
            if (data && data.gameType && data.gameType !== 'levelBingo') return;
            update(data && data.rooms && data.rooms[level], data && data.serverTime);
        });

        socket.on('timer_update', function (data) {
            if (!data || data.gameType !== 'levelBingo' || !data.rooms) return;
            update(data.rooms[level], data.serverTime);
        });

        socket.on('game_state_update', function (data) {
            if (!data || data.gameType !== 'levelBingo' || Number(data.roomId) !== Number(level)) return;
            update(data.state, data.state && data.state.serverTime);
        });

        socket.on('connect_error', function () {
            timerElement.textContent = '--:--';
        });

        window.setInterval(render, 250);
        window.setInterval(requestRoomState, 500);
    }

    window.LevelBingoRoomTimer = { connect: connect };
})();
