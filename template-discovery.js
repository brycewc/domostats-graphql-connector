// =====================================
// Approval Template Discovery
// =====================================
// Populates the Exclude Templates tree parameter with every approval template
// in the user's Domo instance via the approval GraphQL endpoint.

(function () {
	const accessToken = metadata.account.accessToken;
	const instance = metadata.account.instance;
	const url = `https://${instance}.domo.com/api/synapse/approval/graphql`;

	httprequest.addHeader('X-DOMO-Developer-Token', accessToken);
	httprequest.addHeader('Content-Type', 'application/json');

	const body = {
		operationName: 'listTemplates',
		query: 'query listTemplates {\n  templates {\n    id\n    title\n  }\n}'
	};

	const raw = httprequest.post(url, JSON.stringify(body));
	const status = httprequest.getStatusCode();

	if (status !== 200 || !raw) {
		DOMO.log('listTemplates request failed with status ' + status);
		return;
	}

	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch (e) {
		DOMO.log('Failed to parse listTemplates response: ' + e);
		return;
	}

	const envelope = Array.isArray(parsed) ? parsed[0] : parsed;

	if (envelope && envelope.errors && envelope.errors.length > 0) {
		DOMO.log(
			'GraphQL errors: ' + envelope.errors.map((e) => e.message).join('; ')
		);
		return;
	}

	const templates =
		envelope && envelope.data && envelope.data.templates
			? envelope.data.templates
			: [];

	const valid = templates.filter((t) => t && t.id);

	valid.sort((a, b) => {
		const an = (a.title || '').toLowerCase();
		const bn = (b.title || '').toLowerCase();
		if (an < bn) return -1;
		if (an > bn) return 1;
		return 0;
	});

	// Leaves carry only a display name, so the ID is embedded for main.js to parse back out.
	for (let i = 0; i < valid.length; i++) {
		const t = valid[i];
		discovery.addLeaf(discovery.tree, (t.title || '(untitled)') + ' [' + t.id + ']');
	}

	discovery.publishTree();
})();
