// The column defaults to 'pending', so on its own it can't tell "waiting for review" from
// "nothing sent yet". Needs the providers table joined as p.
const kycStatusSql = `CASE WHEN p.user_id IS NULL OR (p.kyc_status = 'pending' AND p.kyc_doc_front IS NULL)
	THEN 'not_submitted' ELSE p.kyc_status END`;

module.exports = { kycStatusSql };
