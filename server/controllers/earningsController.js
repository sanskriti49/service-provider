const db = require("../config/db");
const financialLedger = require("../services/financialLedger");

const getProviderEarningsSummary = async (req, res) => {
	try {
		const summary = await financialLedger.getProviderLedgerSummary(db, req.user.id);
		return res.json(summary);
	} catch (err) {
		console.error("Provider Earnings Summary Error:", err);
		return res.status(500).json({ error: "Server error parsing earnings summary statistics" });
	}
};

const getProviderMonthlyChartData = async (req, res) => {
	try {
		const rows = await financialLedger.getProviderMonthlyLedger(db, req.user.id);
		return res.json(rows);
	} catch (err) {
		console.error("Monthly Chart Analytics Error:", err);
		return res.status(500).json({ error: "Server error compiling chart breakdown data" });
	}
};

const getProviderTransactionsList = async (req, res) => {
	try {
		const result = await financialLedger.getProviderLedgerTransactions(db, req.user.id, {
			page: req.query.page,
			limit: req.query.limit,
		});
		return res.json(result);
	} catch (err) {
		console.error("Transactions Pagination Error:", err);
		return res.status(500).json({
			error: "Server error retrieving paginated transactional ledger",
		});
	}
};

const getProviderSettlementsList = async (req, res) => {
	try {
		const result = await financialLedger.getProviderSettlements(db, req.user.id, {
			page: req.query.page,
			limit: req.query.limit,
		});
		return res.json(result);
	} catch (err) {
		console.error("Provider Settlements Error:", err);
		return res.status(500).json({
			error: "Server error retrieving settlement records",
		});
	}
};

module.exports = {
	getProviderEarningsSummary,
	getProviderMonthlyChartData,
	getProviderTransactionsList,
	getProviderSettlementsList,
};
