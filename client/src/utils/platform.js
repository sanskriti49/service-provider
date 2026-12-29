// Default platform_settings.commission_rate. The API doesn't expose the live value
// to providers, so every figure built on it is labelled as an estimate.
export const PLATFORM_FEE = 0.15;
export const PLATFORM_FEE_LABEL = `${Math.round(PLATFORM_FEE * 100)}%`;
export const estimateFee = (price) => Math.round((Number(price) || 0) * PLATFORM_FEE);
export const estimateNet = (price) => (Number(price) || 0) - estimateFee(price);
