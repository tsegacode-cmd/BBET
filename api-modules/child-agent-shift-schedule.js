'use strict';

const MINUTES_PER_DAY = 24 * 60;
const MINUTES_PER_FOUR_HOURS = 4 * 60;
const MAX_AGENTS_PER_SHIFT_GROUP = MINUTES_PER_DAY / MINUTES_PER_FOUR_HOURS;

function buildBalancedChildAgentShifts(agentCount) {
    if (!Number.isInteger(agentCount) || agentCount < 0) {
        throw new TypeError('A non-negative agent count is required.');
    }

    if (agentCount === 0) return [];

    return Array.from({ length: agentCount }, (_, index) => {
        const groupNumber = Math.floor(index / MAX_AGENTS_PER_SHIFT_GROUP) + 1;
        const groupIndex = index % MAX_AGENTS_PER_SHIFT_GROUP;
        const groupStartIndex = (groupNumber - 1) * MAX_AGENTS_PER_SHIFT_GROUP;
        const agentsInGroup = Math.min(
            MAX_AGENTS_PER_SHIFT_GROUP,
            agentCount - groupStartIndex
        );
        const durationMinutes = MINUTES_PER_DAY / agentsInGroup;
        const startMinute = groupIndex * durationMinutes;
        const hours = String(Math.floor(startMinute / 60)).padStart(2, '0');
        const minutes = String(startMinute % 60).padStart(2, '0');
        return {
            groupNumber,
            shiftStart: `${hours}:${minutes}`,
            durationMinutes
        };
    });
}

function getCorepayEligibleChildAgents(agents) {
    return agents.filter(agent => agent.corepay_account_ready === true);
}

module.exports = {
    buildBalancedChildAgentShifts,
    getCorepayEligibleChildAgents
};
