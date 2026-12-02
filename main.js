// =====================================
// Dynamic GraphQL Report Executor
// =====================================
// Goal: Easily add future report types by only updating the reportsConfig.
// Supported modes:
//   pagination  - standard limit/offset loop (Approvals style)
//   multiFetch  - fetch a list, then fetch details per item (Approval Templates)
//   simple      - single request that returns all data (no pagination)
// Anything truly unique can be implemented with a custom execute override.

const report = metadata.report; // Name selected in UI
const accessToken = metadata.account.accessToken;
const instance = metadata.account.instance;
const instanceUrl = `https://${instance}.domo.com`;
const baseUrl = `${instanceUrl}/api`;
const url = baseUrl + '/synapse/approval/graphql';

httprequest.addHeader('X-DOMO-Developer-Token', accessToken);
httprequest.addHeader('Content-Type', 'application/json');

const EXCLUDE_TEMPLATES_PARAM = 'Exclude Approval Templates';

const TEMPLATE_LEAF_ID_PATTERN = /\[([^\[\]]+)\]\s*$/;

function readExcludedTemplateIds() {
	const params = metadata.parameters || {};
	let selected = params[EXCLUDE_TEMPLATES_PARAM];
	if (typeof selected === 'string') {
		try {
			selected = JSON.parse(selected);
		} catch (e) {
			selected = selected ? [selected] : [];
		}
	}
	const lookup = {};
	let count = 0;
	if (Array.isArray(selected)) {
		for (let i = 0; i < selected.length; i++) {
			const match = TEMPLATE_LEAF_ID_PATTERN.exec(String(selected[i] || ''));
			if (!match) {
				DOMO.log('Ignoring template selection without an ID: ' + selected[i]);
				continue;
			}
			lookup[match[1].trim()] = true;
			count++;
		}
	}
	return { lookup, count };
}

const excludedTemplates = readExcludedTemplateIds();

function isExcludedTemplate(templateId) {
	return !!templateId && excludedTemplates.lookup[templateId] === true;
}

function lookupApprovalTemplateIds(approvalIds) {
	const result = {};
	if (approvalIds.length === 0) return result;
	const fields = approvalIds
		.map((id, i) => `a${i}: approval(id: ${JSON.stringify(id)}) { templateID }`)
		.join('\n');
	const resp = safePost({
		operationName: 'approvalTemplateIds',
		query: `query approvalTemplateIds {\n${fields}\n}`
	});
	const data = resp.json && resp.json.data;
	if (data) {
		approvalIds.forEach((id, i) => {
			if (data['a' + i]) result[id] = data['a' + i].templateID;
		});
		return result;
	}
	// One missing approval nulls the whole batch, so retry individually to isolate it.
	if (approvalIds.length === 1) {
		DOMO.log('Template lookup failed for approval ' + approvalIds[0] + ': ' + resp.error);
		return result;
	}
	approvalIds.forEach((id) => Object.assign(result, lookupApprovalTemplateIds([id])));
	return result;
}

// ------------------------------
// Utility helpers
// ------------------------------
function safePost(bodyObj) {
	try {
		const raw = httprequest.post(url, JSON.stringify(bodyObj));
		const status = httprequest.getStatusCode();
		let json = null;
		if (raw && status === 200) {
			try {
				json = JSON.parse(raw);
			} catch (e) {
				return { status, error: 'Invalid JSON: ' + e, raw };
			}
		}
		if (status !== 200) {
			return { status, error: 'HTTP ' + status, raw, json };
		}
		if (json && json.errors && json.errors.length > 0) {
			return {
				status,
				error: 'GraphQL: ' + json.errors.map((e) => e.message).join('; '),
				raw,
				json
			};
		}
		return { status, json, raw };
	} catch (err) {
		return {
			status: httprequest.getStatusCode(),
			error: 'Request exception: ' + err
		};
	}
}

function getPath(obj, path) {
	if (!obj || !path) return undefined;
	const parts = path.split('.');
	let cur = obj;
	for (let i = 0; i < parts.length; i++) {
		if (cur == null) return undefined;
		cur = cur[parts[i]];
	}
	return cur;
}

function arraysToStrings(obj) {
	if (Array.isArray(obj)) {
		return obj.map((item) => arraysToStrings(item));
	} else if (obj !== null && typeof obj === 'object') {
		for (const key in obj) {
			if (Array.isArray(obj[key])) {
				obj[key] = JSON.stringify(obj[key]);
			} else if (obj[key] && typeof obj[key] === 'object') {
				obj[key] = arraysToStrings(obj[key]);
			}
		}
	}
	return obj;
}

function outputRows(rows) {
	if (!rows) return;
	const arr = Array.isArray(rows) ? rows : [rows];
	if (arr.length === 0) return;
	const transformed = arraysToStrings(arr);
	datagrid.magicParseJSON(JSON.stringify(transformed));
}

// ------------------------------
// Report Config Definitions
// ------------------------------
// To add a new report:
// 1. Add an entry with either mode: 'pagination' or 'multiFetch'.
// 2. Supply builders / paths. Keep queries tight for performance.
// 3. (Optional) Provide transformItems(items, context) for row-level shaping.

const reportsConfig = {
	// ========================= Approvals (Cursor Pagination) =========================
	Approvals: {
		mode: 'cursorPagination',
		// buildRequest receives { cursor } and returns GraphQL body
		buildRequest: ({ cursor }) => ({
			operationName: 'searchApprovalRequests',
			variables: {
				query: {
					active: null,
					submitterId: null,
					approverId: null,
					templateIds: null,
					title: null,
					lastModifiedBefore: null
				},
				after: cursor || null,
				reverseSort: false
			},
			query: `query searchApprovalRequests($query: QueryRequest!, $after: ID, $reverseSort: Boolean) {
      workflowSearch(
        query: $query
        type: "AC"
        after: $after
        reverseSort: $reverseSort
      ) {
        edges {
          cursor
          node {
            approval {
              id
              title
              templateID
              templateTitle
              status
							submittedTime
              modifiedTime
              version
              providerName
              approvalChainIdx
							buzzChannelId
              pendingApprover: pendingApproverEx {
                id
                type
                displayName
								... on User {
									isDeleted
								}
              }
              submitter {
                id
                type
                displayName
                isDeleted
              }
							attachments {
								id
								name
								type
							}
							categories { 
								id 
								name
							}
							observers {
								id
                type
                displayName
							}
							history {
								actor {
									id
									type
									displayName
									isDeleted
								}
								status
								time
							}
							fields {
								type
								name
								required
								data
								key
							}
            }
          }
        }
        pageInfo {
          hasNextPage
          hasPreviousPage
          startCursor
          endCursor
        }
      }
    }`
		}),
		// Path to edges array
		edgesPath: 'data.workflowSearch.edges',
		pageInfoPath: 'data.workflowSearch.pageInfo',
		// Map edges -> row objects output. Flatten approval node for dataset rows.
		transformEdges: (edges) => {
			const rows = [];
			for (let i = 0; i < edges.length; i++) {
				const e = edges[i];
				if (!e || !e.node || !e.node.approval) continue;
				// Spread approval fields; retain cursor for lineage if desired
				const row = e.node.approval;
				if (isExcludedTemplate(row.templateID)) continue;
				row._edgeCursor = e.cursor; // optional metadata column
				rows.push(row);
			}
			return rows;
		}
	},
	// ========================= Approval Actions (Cursor Pagination) =========================
	'Approval Actions': {
		mode: 'cursorPagination',
		// buildRequest receives { cursor } and returns GraphQL body
		buildRequest: ({ cursor }) => ({
			operationName: 'actionConnection',
			variables: {
				after: cursor || null
			},
			query: `query actionConnection($after: ID) {
				actionConnection(
					after: $after
				) {
					edges {
						cursor
						node {
							id
							lastViewed
							viewed
							title
							templateTitle
							action
							time
							buzzChannelId
							buzzMessageId
							actor {
								type
								id
								displayName
								isDeleted
							}
						}
					}
					pageInfo {
						hasNextPage
						hasPreviousPage
						startCursor
						endCursor
					}
				}
			}`
		}),
		// Path to edges array
		edgesPath: 'data.actionConnection.edges',
		pageInfoPath: 'data.actionConnection.pageInfo',
		// Map edges -> row objects output. Flatten node for dataset rows.
		transformEdges: (edges) => {
			// Action nodes have no template ID, but node.id is the approval ID.
			const templateIdByApproval =
				excludedTemplates.count > 0
					? lookupApprovalTemplateIds(
							edges.filter((e) => e && e.node).map((e) => e.node.id)
						)
					: {};
			const rows = [];
			for (let i = 0; i < edges.length; i++) {
				const e = edges[i];
				if (!e || !e.node) continue;
				if (isExcludedTemplate(templateIdByApproval[e.node.id])) continue;
				// Spread fields; retain cursor for lineage if desired
				const row = e.node;
				row._edgeCursor = e.cursor; // optional metadata column
				rows.push(row);
			}
			return rows;
		}
	},
	// ========================= Approval Templates (List + Detail) =========================
	'Approval Templates': {
		mode: 'multiFetch',
		list: {
			buildRequest: () => ({
				operationName: 'listTemplates',
				query: `query listTemplates {
					templates {
						id
						title
					}
				}`
			}),
			listPath: 'data.templates',
			skip: (template) => isExcludedTemplate(template.id)
		},
		detail: {
			buildRequest: (template) => ({
				operationName: 'getTemplateForEdit',
				variables: { id: template.id },
				query: `query getTemplateForEdit($id: ID!) {
					template(id: $id) {
						id
						title
						description
						providerName
						isPublic
						chainIsLocked
						isPublished
						useCount
						datasetId
						fields {
							key 
							type 
							name 
							required 
							isPrivate
						}
						approvers {
							type 
							key
							... on ApproverGroup {
                groupId
                approverId
                type
                key
                groupDetails {
                    isDeleted
                }
							}
							... on ApproverPerson {
								approverId
								type
								key
								userDetails {
										isDeleted
								}
							}
						}
						owner {
							id
							type
							displayName
							isDeleted
						}
						categories {
							id
							name
						}
						observers {
							id
							type
							displayName
							... on User {
								isDeleted
							}
						}
					}
				}`
			}),
			detailPath: 'data.template',
			idField: 'id'
		}
	},
	// ========================= Certification Templates for Cards (Simple) =========================
	'Certification Templates for Cards': {
		mode: 'simple',
		// buildRequest returns GraphQL body for single request
		buildRequest: () => ({
			operationName: 'getCertifiedTemplates',
			variables: {
				type: 'CC:CARD',
				includeUnpublished: true
			},
			query: `query getCertifiedTemplates($type: String, $includeUnpublished: Boolean) {
			  templates(type: $type, includeUnpublished: $includeUnpublished) {
			    type
			    id
			    title
			    description
					instructions
			    isPublic
			    isPublished
			    owner {
			      id
			      displayName
			      isDeleted
			    }
					approverCount
			    useCount
			  }
			}`
		}),
		// Path to the data array
		dataPath: 'data.templates'
	},
	// ========================= Certification Templates for DataSets (Simple) =========================
	'Certification Templates for DataSets': {
		mode: 'simple',
		// buildRequest returns GraphQL body for single request
		buildRequest: () => ({
			operationName: 'getCertifiedTemplates',
			variables: {
				type: 'CC:DSET',
				includeUnpublished: true
			},
			query: `query getCertifiedTemplates($type: String, $includeUnpublished: Boolean) {
			  templates(type: $type, includeUnpublished: $includeUnpublished) {
			    type
			    id
			    title
			    description
					instructions
			    isPublic
			    isPublished
			    owner {
			      id
			      displayName
			      isDeleted
			    }
					approverCount
			    useCount
			  }
			}`
		}),
		// Path to the data array
		dataPath: 'data.templates'
	},
	// ========================= Certified Cards (Cursor Pagination) =========================
	'Certified Cards': {
		mode: 'cursorPagination',
		// buildRequest receives { cursor } and should returns GraphQL body
		buildRequest: ({ cursor }) => ({
			operationName: 'getCertifiedEntities',
			variables: {
				type: 'CC:CARD',
				after: cursor || null,
				searchTerm: '',
				stateFilter: null //null, PENDING, EXPIRED, CERTIFIED, or REQUESTED
			},
			query: `query getCertifiedEntities($type: String!, $after: ID, $searchTerm: String, $stateFilter: CertifyState) {
				certifyEntitiesConnection(
					type: $type
					after: $after
					searchTerm: $searchTerm
					stateFilter: $stateFilter
				) {
					edges {
						cursor
						node {
							id
							title
							entityType
							description
							processType
							dateCertified
							certifyState
							certifyApprovalId
						}
					}
					pageInfo {
						hasNextPage
						endCursor
						startCursor
					}
				}
			}`
		}),
		// Path to edges array
		edgesPath: 'data.certifyEntitiesConnection.edges',
		pageInfoPath: 'data.certifyEntitiesConnection.pageInfo',
		// Map edges -> row objects output. Flatten node for dataset rows.
		transformEdges: (edges) => {
			const rows = [];
			for (let i = 0; i < edges.length; i++) {
				const e = edges[i];
				if (!e || !e.node) continue;
				// Spread fields; retain cursor for lineage if desired
				const row = e.node;
				row._edgeCursor = e.cursor; // optional metadata column
				rows.push(row);
			}
			return rows;
		}
	},
	// ========================= Certified DataSets (Cursor Pagination) =========================
	'Certified DataSets': {
		mode: 'cursorPagination',
		// buildRequest receives { cursor } and should returns GraphQL body
		buildRequest: ({ cursor }) => ({
			operationName: 'getCertifiedEntities',
			variables: {
				type: 'CC:DSET',
				after: cursor || null,
				searchTerm: '',
				stateFilter: null //null, PENDING, EXPIRED, CERTIFIED, or REQUESTED
			},
			query: `query getCertifiedEntities($type: String!, $after: ID, $searchTerm: String, $stateFilter: CertifyState) {
				certifyEntitiesConnection(
					type: $type
					after: $after
					searchTerm: $searchTerm
					stateFilter: $stateFilter
				) {
					edges {
						cursor
						node {
							id
							title
							entityType
							description
							processType
							dateCertified
							certifyState
							certifyApprovalId
						}
					}
					pageInfo {
						hasNextPage
						endCursor
						startCursor
					}
				}
			}`
		}),
		// Path to edges array
		edgesPath: 'data.certifyEntitiesConnection.edges',
		pageInfoPath: 'data.certifyEntitiesConnection.pageInfo',
		// Map edges -> row objects output. Flatten node for dataset rows.
		transformEdges: (edges) => {
			const rows = [];
			for (let i = 0; i < edges.length; i++) {
				const e = edges[i];
				if (!e || !e.node) continue;
				// Spread fields; retain cursor for lineage if desired
				const row = e.node;
				row._edgeCursor = e.cursor; // optional metadata column
				rows.push(row);
			}
			return rows;
		}
	}
};

// ------------------------------
// Executors
// ------------------------------
function executePagination(cfg) {
	let offset = 0;
	const limit = cfg.limit || 100;
	let page = 0;
	while (true) {
		const body = cfg.buildRequest({ offset, limit, page });
		const resp = safePost(body);
		if (resp.error) {
			DOMO.log('Pagination request failed: ' + resp.error);
			if (resp.status) datagrid.error(resp.status, resp.error);
			else datagrid.error(500, resp.error);
			return; // stop on error
		}
		const items = getPath(resp.json, cfg.dataPath) || [];
		if (!Array.isArray(items) || items.length === 0) {
			// No more rows
			return;
		}
		let out = items;
		if (cfg.transformItems) {
			try {
				out = cfg.transformItems(items, { offset, page, json: resp.json });
			} catch (e) {
				DOMO.log('transformItems error: ' + e);
			}
		}
		outputRows(out);
		const total = cfg.totalPath ? getPath(resp.json, cfg.totalPath) : undefined;
		if (!cfg.hasMore({ items, total, offset, limit, page, json: resp.json })) {
			return;
		}
		offset += limit;
		page += 1;
	}
}

function executeMultiFetch(cfg) {
	// 1. Fetch list
	const listResp = safePost(cfg.list.buildRequest());
	if (listResp.error) {
		DOMO.log('List request failed: ' + listResp.error);
		datagrid.error(listResp.status || 500, listResp.error);
		return;
	}
	const list = getPath(listResp.json, cfg.list.listPath) || [];
	if (!Array.isArray(list) || list.length === 0) {
		DOMO.log('No items returned for multiFetch list: ' + cfg.list.listPath);
		return; // Not an error, just empty
	}
	for (let i = 0; i < list.length; i++) {
		const item = list[i];
		const idField = cfg.detail.idField || 'id';
		if (!item || !item[idField]) {
			DOMO.log('Skipping item missing idField ' + idField + ' at index ' + i);
			continue;
		}
		if (cfg.list.skip && cfg.list.skip(item)) continue;
		const detailBody = cfg.detail.buildRequest(item);
		const detailResp = safePost(detailBody);
		if (detailResp.error) {
			DOMO.log(
				'Detail fetch failed for ' + item[idField] + ': ' + detailResp.error
			);
			continue; // skip; don't abort whole run
		}
		const detailObj = getPath(detailResp.json, cfg.detail.detailPath);
		if (!detailObj) {
			DOMO.log('No detail object found for ' + item[idField]);
			continue;
		}
		outputRows(detailObj);
	}
}

function executeSimple(cfg) {
	// Single request to fetch all data
	const body = cfg.buildRequest();
	const resp = safePost(body);
	if (resp.error) {
		DOMO.log('Simple request failed: ' + resp.error);
		datagrid.error(resp.status || 500, resp.error);
		return;
	}
	const items = getPath(resp.json, cfg.dataPath) || [];
	if (!Array.isArray(items)) {
		DOMO.log(
			'Expected array at path ' + cfg.dataPath + ' but got: ' + typeof items
		);
		return;
	}
	if (items.length === 0) {
		DOMO.log('No items returned for simple fetch at path: ' + cfg.dataPath);
		return; // Not an error, just empty
	}
	let rows = items;
	if (cfg.transformItems) {
		try {
			rows = cfg.transformItems(items, { json: resp.json });
		} catch (e) {
			DOMO.log('transformItems error: ' + e);
		}
	}
	outputRows(rows);
}

function executeCursorPagination(cfg) {
	let cursor = null;
	let page = 0;
	while (true) {
		const body = cfg.buildRequest({ cursor });
		const resp = safePost(body);
		if (resp.error) {
			DOMO.log('Cursor pagination request failed: ' + resp.error);
			datagrid.error(resp.status || 500, resp.error);
			return;
		}
		const edges = getPath(resp.json, cfg.edgesPath) || [];
		if (!Array.isArray(edges) || edges.length === 0) {
			return; // no more
		}
		let rows = edges;
		if (cfg.transformEdges) {
			try {
				rows = cfg.transformEdges(edges);
			} catch (e) {
				DOMO.log('transformEdges error: ' + e);
			}
		}
		outputRows(rows);
		const pageInfo = getPath(resp.json, cfg.pageInfoPath) || {};
		if (!pageInfo.hasNextPage) return;
		cursor = pageInfo.endCursor;
		if (!cursor) return; // safety
		page += 1;
	}
}

function executeReport(name) {
	const cfg = reportsConfig[name];
	if (!cfg) {
		datagrid.error(0, name + ' is not a supported report');
		return;
	}
	try {
		if (cfg.execute) return cfg.execute();
		switch (cfg.mode) {
			case 'pagination':
				executePagination(cfg);
				break;
			case 'cursorPagination':
				executeCursorPagination(cfg);
				break;
			case 'multiFetch':
				executeMultiFetch(cfg);
				break;
			case 'simple':
				executeSimple(cfg);
				break;
			default:
				datagrid.error(500, 'Unsupported mode for report: ' + name);
		}
	} catch (err) {
		DOMO.log('Unexpected error executing report ' + name + ': ' + err);
		datagrid.error(500, 'Unexpected error: ' + err);
	}
}

// Execute selected report
executeReport(report);
