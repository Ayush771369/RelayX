export const ProviderOutcomeType = Object.freeze({
    DEFINITIVE_SUCCESS: 'DEFINITIVE_SUCCESS',
    DEFINITIVE_FAILURE: 'DEFINITIVE_FAILURE',
    OUTCOME_UNKNOWN: 'OUTCOME_UNKNOWN'
});

export function providerSuccess(details = {}) {
    return { outcome: ProviderOutcomeType.DEFINITIVE_SUCCESS, details };
}

export function providerFailure(error, details = {}) {
    return {
        outcome: ProviderOutcomeType.DEFINITIVE_FAILURE,
        error: error instanceof Error ? error.message : String(error),
        details
    };
}

export function providerUnknown(error, details = {}) {
    return {
        outcome: ProviderOutcomeType.OUTCOME_UNKNOWN,
        error: error instanceof Error ? error.message : String(error),
        details
    };
}
