# Runtime Context

`packages/runtime` owns deterministic domain rules shared by the Studio host and browser.

## Video Studio boundaries

- `videoStudio/model.ts` and `schema.ts`: serialized project, nodes, assets and timeline contracts.
- `capabilityRegistry.ts`, `graph.ts` and `projectOperationSchema.ts`: node ports, graph validation and safe patch operations.
- `provider*.ts` and `jobs.ts`: provider manifests, capability verification, request construction, submission and polling contracts.
- `planner.ts`, `productionGovernance.ts`, `workflow.ts` and `productionFlow.ts`: review plans, production gates and flow scheduling rules.
- `timeline.ts`, `dissolve.ts` and `visualTransform.ts`: deterministic edit operations and constraints.

Runtime modules must remain independent from renderer components, desktop IPC and local secret storage. Keep provider-specific HTTP and credentials behind the desktop host adapters. Schema changes need parsing, migration/compatibility, and boundary tests.

`videoStudio/browser.ts` is the browser-safe entry. Node-only `projectStore.ts` (filesystem) and `jobs.ts` (crypto and job execution) are host/runtime entrypoints and must not enter the renderer dependency graph.
