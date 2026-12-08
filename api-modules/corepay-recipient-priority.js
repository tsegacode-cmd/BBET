function prioritizeAvailableCorepayRecipients(recipients, recipientRule = 'all') {
    const eligible = recipientRule === 'online-own-shop'
        ? recipients.filter(recipient => recipient.role === 'own_shop')
        : recipients;
    const parents = eligible.filter(recipient => recipient.is_parent === true);
    const otherEligible = eligible.filter(recipient => recipient.is_parent !== true);
    return [...parents, ...otherEligible];
}

function selectCorepayRecipient(recipients, requestsByAgent, reservationsByAgent, parentId) {
    const parent = recipients.find(recipient => String(recipient.id) === String(parentId));
    if (parent) return parent;

    return recipients.reduce((selected, recipient) => {
        if (!selected) return recipient;
        const recipientId = String(recipient.id);
        const selectedId = String(selected.id);
        const recipientTotal = (requestsByAgent.get(recipientId) || 0) +
            (reservationsByAgent.get(recipientId) || 0);
        const selectedTotal = (requestsByAgent.get(selectedId) || 0) +
            (reservationsByAgent.get(selectedId) || 0);
        return recipientTotal < selectedTotal ||
            (recipientTotal === selectedTotal && Number(recipient.id) < Number(selected.id))
            ? recipient
            : selected;
    }, null);
}

module.exports = {
    prioritizeAvailableCorepayRecipients,
    selectCorepayRecipient
};
