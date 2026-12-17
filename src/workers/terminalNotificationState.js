export async function persistTerminalNotificationState({
    prisma,
    notificationId,
    status,
    providerOutcome,
    error
}) {
    await prisma.notification.update({
        where: { id: notificationId },
        data: {
            status,
            provider_outcome: providerOutcome,
            provider_outcome_at: new Date(),
            lastError: error?.message ?? 'Notification delivery failed'
        }
    });
}
