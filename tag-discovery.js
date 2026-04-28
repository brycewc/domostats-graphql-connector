// =====================================
// Tag (Category) Discovery
// =====================================
// Populates the tag-filter parameter dropdown with all categories
// available in the user's Domo instance via the approval GraphQL endpoint.

(function () {
	const accessToken = metadata.account.accessToken;
	const instance = metadata.account.instance;
	const url = `https://${instance}.domo.com/api/synapse/approval/graphql`;

	httprequest.addHeader('X-DOMO-Developer-Token', accessToken);
	httprequest.addHeader('Content-Type', 'application/json');

	const body = [
		{
			operationName: 'getCategories',
			variables: {},
			query:
				'query getCategories {\n  categories {\n    id\n    name\n    __typename\n  }\n}'
		}
	];

	const raw = httprequest.post(url, JSON.stringify(body));
	const status = httprequest.getStatusCode();

	if (status !== 200 || !raw) {
		DOMO.log('getCategories request failed with status ' + status);
		return;
	}

	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch (e) {
		DOMO.log('Failed to parse getCategories response: ' + e);
		return;
	}

	// Response is wrapped in an array: [{ data: { categories: [...] } }]
	const envelope = Array.isArray(parsed) ? parsed[0] : parsed;
	const categories =
		envelope && envelope.data && envelope.data.categories
			? envelope.data.categories
			: [];

	if (envelope && envelope.errors && envelope.errors.length > 0) {
		DOMO.log(
			'GraphQL errors: ' + envelope.errors.map((e) => e.message).join('; ')
		);
		return;
	}

	// Sort alphabetically by name for a friendlier dropdown
	categories.sort((a, b) => {
		const an = (a.name || '').toLowerCase();
		const bn = (b.name || '').toLowerCase();
		if (an < bn) return -1;
		if (an > bn) return 1;
		return 0;
	});

	for (let i = 0; i < categories.length; i++) {
		const cat = categories[i];
		if (!cat || !cat.id || !cat.name) continue;
		discovery.addOption(cat.id, cat.name);
	}
})();
