const router = require("express").Router();
const swagger = require("swagger-ui-express");
const spec = require("./openapi");

router.get("/openapi.json", (_req, res) => res.json(spec));
router.use("/docs", swagger.serve, swagger.setup(spec, { customSiteTitle: "TaskGenie API" }));

module.exports = router;
