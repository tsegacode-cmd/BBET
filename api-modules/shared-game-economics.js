function sharedGamePlatformProfit(stake, rtp) {
    const stakeAmount = Number(stake);
    const returnToPlayer = Number(rtp);
    if (!Number.isFinite(stakeAmount) || stakeAmount < 0 ||
        !Number.isFinite(returnToPlayer) || returnToPlayer < 0 || returnToPlayer > 99) {
        throw new RangeError('Shared-game stake and RTP must be valid values.');
    }

    return Math.max(0, stakeAmount - Math.floor(stakeAmount * returnToPlayer / 100));
}

module.exports = { sharedGamePlatformProfit };
