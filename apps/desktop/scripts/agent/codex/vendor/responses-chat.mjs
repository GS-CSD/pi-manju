// packages/model-compat/src/upstream/adapters/empty-tool-output-annotation.ts
var EMPTY_TOOL_OUTPUT_ANNOTATION = "[ocx] empty tool output: the tool ran but produced no stdout or return value; do not treat this as success, failure, or user-provided input.";
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
var TEXT_PART_TYPES = /* @__PURE__ */ new Set(["text", "input_text", "output_text"]);
function isWhitespaceOnlyTextPartArray(parts) {
  if (parts.length === 0) return true;
  let joined = "";
  for (const part of parts) {
    if (!isPlainObject(part)) return false;
    if (typeof part.type === "string" && TEXT_PART_TYPES.has(part.type) && typeof part.text === "string") {
      joined += part.text;
      continue;
    }
    if (part.type === "refusal" && typeof part.refusal === "string") {
      joined += part.refusal;
      continue;
    }
    return false;
  }
  return joined.trim() === "";
}

// packages/model-compat/src/upstream/adapters/openai-responses.ts
function isPlainObject2(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function isToolOutputEmpty(output) {
  if (typeof output === "string") return output.trim() === "";
  if (Array.isArray(output)) {
    return isWhitespaceOnlyTextPartArray(output);
  }
  return false;
}
function annotateEmptyResponsesToolOutputs(body, enabled) {
  if (!enabled || !isPlainObject2(body) || !Array.isArray(body.input)) return body;
  let changed = false;
  const input = body.input.map((item) => {
    if (!isPlainObject2(item) || item.type !== "function_call_output" && item.type !== "custom_tool_call_output") return item;
    if (!isToolOutputEmpty(item.output)) return item;
    changed = true;
    return { ...item, output: EMPTY_TOOL_OUTPUT_ANNOTATION };
  });
  return changed ? { ...body, input } : body;
}
function backfillWebSearchQueries(body) {
  if (!isPlainObject2(body) || !Array.isArray(body.input)) return body;
  let changed = false;
  const input = body.input.map((item) => {
    if (!isPlainObject2(item) || item.type !== "web_search_call") return item;
    const action = item.action;
    if (!isPlainObject2(action) || action.type !== "search") return item;
    const rep = { ...action };
    let itemChanged = false;
    const hasQuery = typeof action.query === "string";
    const queries = Array.isArray(action.queries) ? action.queries : void 0;
    if (queries !== void 0 && queries.length === 0) {
      const query = hasQuery ? action.query : "";
      rep.query = query;
      rep.queries = [query];
      itemChanged = true;
    } else if (!hasQuery && queries !== void 0) {
      if (queries.every((entry) => typeof entry === "string")) {
        rep.query = queries[0];
        itemChanged = true;
      }
    } else if (hasQuery && queries === void 0) {
      rep.queries = [action.query];
      itemChanged = true;
    }
    if (itemChanged) changed = true;
    return itemChanged ? { ...item, action: rep } : item;
  });
  return changed ? { ...body, input } : body;
}
function normalizeResponsesToolResultAdjacency(body) {
  if (!isPlainObject2(body) || !Array.isArray(body.input)) return body;
  const input = body.input;
  const calls = /* @__PURE__ */ new Map();
  const outputs = /* @__PURE__ */ new Map();
  const appendIndex = (map, key, index) => {
    const existing = map.get(key);
    if (existing) existing.push(index);
    else map.set(key, [index]);
  };
  for (let index = 0; index < input.length; index += 1) {
    const item = input[index];
    if (!isPlainObject2(item) || typeof item.call_id !== "string" || item.call_id.length === 0) continue;
    if (item.type === "function_call" || item.type === "local_shell_call") {
      appendIndex(calls, `function:${item.call_id}`, index);
    } else if (item.type === "custom_tool_call") {
      appendIndex(calls, `custom:${item.call_id}`, index);
    } else if (item.type === "function_call_output") {
      appendIndex(outputs, `function:${item.call_id}`, index);
    } else if (item.type === "custom_tool_call_output") {
      appendIndex(outputs, `custom:${item.call_id}`, index);
    }
  }
  const pairs = [];
  for (const [key, callIndices] of calls) {
    const outputIndices = outputs.get(key);
    if (!outputIndices) return body;
    if (callIndices.length !== 1 || outputIndices.length !== 1) return body;
    const callIndex = callIndices[0];
    const outputIndex = outputIndices[0];
    if (outputIndex <= callIndex) return body;
    pairs.push({ callIndex, outputIndex });
  }
  for (const [key, outputIndices] of outputs) {
    const callIndices = calls.get(key);
    if (!callIndices || callIndices.length !== 1 || outputIndices.length !== 1) return body;
  }
  pairs.sort((left, right) => left.callIndex - right.callIndex);
  const movedIndices = /* @__PURE__ */ new Set();
  const batchAt = /* @__PURE__ */ new Map();
  for (let cursor = 0; cursor < pairs.length; ) {
    const group = [pairs[cursor]];
    let firstOutputIndex = pairs[cursor].outputIndex;
    let next = cursor + 1;
    while (next < pairs.length && pairs[next].callIndex < firstOutputIndex) {
      group.push(pairs[next]);
      firstOutputIndex = Math.min(firstOutputIndex, pairs[next].outputIndex);
      next += 1;
    }
    for (let groupIndex = 1; groupIndex < group.length; groupIndex += 1) {
      if (group[groupIndex].outputIndex < group[groupIndex - 1].outputIndex) return body;
    }
    const batch = [
      ...group.map((pair) => input[pair.callIndex]),
      ...group.map((pair) => input[pair.outputIndex])
    ];
    const anchor = group[0].callIndex;
    const alreadyContiguous = batch.every((item, offset) => input[anchor + offset] === item);
    if (!alreadyContiguous) {
      batchAt.set(anchor, batch);
      for (const pair of group) {
        movedIndices.add(pair.callIndex);
        movedIndices.add(pair.outputIndex);
      }
    }
    cursor = next;
  }
  if (batchAt.size === 0) return body;
  const normalized = [];
  for (let index = 0; index < input.length; index += 1) {
    const batch = batchAt.get(index);
    if (batch) normalized.push(...batch);
    if (!movedIndices.has(index)) normalized.push(input[index]);
  }
  return { ...body, input: normalized };
}

// packages/model-compat/src/upstream/server/relay.ts
var MAX_COMPLETED_OUTPUT_ITEM_SOURCE_BYTES = 8 * 1024 * 1024;

// packages/model-compat/src/upstream/types/tools.ts
var LEGACY_SHELL_BRIDGE_TOOL_NAMES = ["exec_command", "shell_command"];
var CODE_MODE_HELPER_TOOL_NAMES = [
  ...LEGACY_SHELL_BRIDGE_TOOL_NAMES,
  "write_stdin",
  "apply_patch"
];
function modelInList(list, modelId) {
  if (!list || list.length === 0) return false;
  if (list.includes(modelId)) return true;
  const colon = modelId.indexOf(":");
  return colon > 0 && list.includes(modelId.slice(0, colon));
}

// packages/model-compat/src/upstream/lib/translator-budget.ts
var TRANSLATOR_MAX_CALL_ARGUMENT_BYTES = 2 * 1024 * 1024;
var TRANSLATOR_MAX_TURN_BYTES = 32 * 1024 * 1024;
var TRANSLATOR_MAX_SSE_EVENT_BYTES = 32 * 1024 * 1024;
var CURSOR_MAX_CONNECT_FRAME_BYTES = 32 * 1024 * 1024;
var CURSOR_MAX_EFFECTIVE_CONNECT_PAYLOAD_BYTES = 16 * 1024 * 1024;
var CURSOR_TRANSPORT_MAX_BUFFERED_BYTES = 32 * 1024 * 1024;
var CURSOR_TRANSPORT_RESUME_BYTES = 16 * 1024 * 1024;

// packages/model-compat/src/upstream/server/responses-tool-search-repair.ts
var MAX_PENDING_ARGUMENT_BYTES = 1024 * 1024;
var MAX_CLASSIFIED_ITEM_ID_BYTES = 256 * 1024;

// packages/model-compat/src/responses.ts
var MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

// packages/model-compat/src/upstream/providers/xai-transport.ts
var XAI_RESPONSES_HOSTS = /* @__PURE__ */ new Set(["api.x.ai", "cli-chat-proxy.grok.com"]);
function isXaiResponsesDestination(provider) {
  try {
    const url = new URL(provider.baseUrl);
    return url.protocol === "https:" && XAI_RESPONSES_HOSTS.has(url.hostname.toLowerCase()) && (url.port === "" || url.port === "443");
  } catch {
    return false;
  }
}

// packages/model-compat/src/upstream/adapters/xai-web-search.ts
var CODEX_WEB_SEARCH_TOOL = "web_search";
var CODEX_WEB_SEARCH_PREVIEW_TOOL = "web_search_preview";
function isPlainObject4(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function isCodexWebSearchToolType(value) {
  return value === CODEX_WEB_SEARCH_TOOL || value === CODEX_WEB_SEARCH_PREVIEW_TOOL;
}
function normalizeToolGroup(tools) {
  const normalized = [];
  let changed = false;
  for (const tool of tools) {
    if (!isPlainObject4(tool) || !isCodexWebSearchToolType(tool.type)) {
      normalized.push(tool);
      continue;
    }
    const hasExternalAccess = Object.hasOwn(tool, "external_web_access");
    if (hasExternalAccess && tool.external_web_access !== true) {
      changed = true;
      continue;
    }
    const searchContentTypes = Array.isArray(tool.search_content_types) ? tool.search_content_types : void 0;
    const enableImageSearch = searchContentTypes?.includes("image") === true;
    const next = { ...tool, type: CODEX_WEB_SEARCH_TOOL };
    delete next.external_web_access;
    delete next.index_gated_web_access;
    delete next.search_context_size;
    if (enableImageSearch && !Object.hasOwn(next, "enable_image_search")) {
      next.enable_image_search = true;
    }
    const toolChanged = Object.keys(next).length !== Object.keys(tool).length || Object.entries(next).some(([key, value]) => tool[key] !== value);
    changed ||= toolChanged;
    normalized.push(toolChanged ? next : tool);
  }
  return { tools: changed ? normalized : tools, changed };
}
function hasWebSearchTool(body) {
  if (Array.isArray(body.tools) && body.tools.some(
    (tool) => isPlainObject4(tool) && isCodexWebSearchToolType(tool.type)
  )) return true;
  return Array.isArray(body.input) && body.input.some(
    (item) => isPlainObject4(item) && item.type === "additional_tools" && Array.isArray(item.tools) && item.tools.some((tool) => isPlainObject4(tool) && isCodexWebSearchToolType(tool.type))
  );
}
function hasAnyDeclaredTool(body) {
  if (Array.isArray(body.tools) && body.tools.length > 0) return true;
  return Array.isArray(body.input) && body.input.some(
    (item) => isPlainObject4(item) && item.type === "additional_tools" && Array.isArray(item.tools) && item.tools.length > 0
  );
}
function normalizeToolChoice(body) {
  const choice = body.tool_choice;
  if (choice === void 0) return body;
  const hasSearch = hasWebSearchTool(body);
  if (isPlainObject4(choice) && isCodexWebSearchToolType(choice.type)) {
    if (!hasSearch) return { ...body, tool_choice: "none" };
    return choice.type === CODEX_WEB_SEARCH_TOOL ? body : { ...body, tool_choice: { ...choice, type: CODEX_WEB_SEARCH_TOOL } };
  }
  if (isPlainObject4(choice) && choice.type === "allowed_tools" && Array.isArray(choice.tools)) {
    let changed = false;
    const tools = [];
    for (const tool of choice.tools) {
      if (!isPlainObject4(tool) || !isCodexWebSearchToolType(tool.type)) {
        tools.push(tool);
        continue;
      }
      if (!hasSearch) {
        changed = true;
        continue;
      }
      if (tool.type === CODEX_WEB_SEARCH_PREVIEW_TOOL) {
        tools.push({ ...tool, type: CODEX_WEB_SEARCH_TOOL });
        changed = true;
      } else {
        tools.push(tool);
      }
    }
    if (!changed) return body;
    return {
      ...body,
      tool_choice: tools.length > 0 ? { ...choice, tools } : "none"
    };
  }
  if (choice === "required" && !hasAnyDeclaredTool(body)) {
    return { ...body, tool_choice: "none" };
  }
  return body;
}
function normalizeXaiResponsesWebSearch(body, provider) {
  if (!isXaiResponsesDestination(provider) || !isPlainObject4(body)) return body;
  let next = body;
  if (Array.isArray(body.tools)) {
    const rewritten = normalizeToolGroup(body.tools);
    if (rewritten.changed) {
      next = { ...next };
      if (rewritten.tools.length > 0) next.tools = rewritten.tools;
      else delete next.tools;
    }
  }
  if (Array.isArray(next.input)) {
    let inputChanged = false;
    const input = [];
    for (const item of next.input) {
      if (!isPlainObject4(item) || item.type !== "additional_tools" || !Array.isArray(item.tools)) {
        input.push(item);
        continue;
      }
      const rewritten = normalizeToolGroup(item.tools);
      if (!rewritten.changed) {
        input.push(item);
        continue;
      }
      inputChanged = true;
      if (rewritten.tools.length > 0) input.push({ ...item, tools: rewritten.tools });
    }
    if (inputChanged) next = { ...next, input };
  }
  return normalizeToolChoice(next);
}

// packages/model-compat/src/upstream/adapters/xai-schema-analysis.ts
function isSchemaObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function decodeJsonPointerToken(token) {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}
function lookupLocalJsonPointer(root, ref) {
  if (ref === "#" || ref === "#/") return root;
  if (!ref.startsWith("#/")) return void 0;
  let current = root;
  for (const token of ref.slice(2).split("/").map(decodeJsonPointerToken)) {
    if (!isSchemaObject(current) || !Object.hasOwn(current, token)) return void 0;
    current = current[token];
  }
  return current;
}
function xaiLiteralValues(schema) {
  if (!isSchemaObject(schema)) return void 0;
  if (Object.hasOwn(schema, "const")) return [schema.const];
  if (Array.isArray(schema.enum)) return schema.enum;
  return void 0;
}
function xaiJsonTypeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "string") return "string";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return "object";
}
function xaiDeclaredTypes(schema) {
  if (!isSchemaObject(schema)) return void 0;
  const type = schema.type;
  if (typeof type === "string") return /* @__PURE__ */ new Set([type]);
  if (Array.isArray(type) && type.every((item) => typeof item === "string")) return new Set(type);
  return void 0;
}
function xaiTypesOverlap(left, right) {
  if (left === right) return true;
  return left === "integer" && right === "number" || left === "number" && right === "integer";
}
function xaiSchemasAreProvablyDisjoint(left, right) {
  const leftValues = xaiLiteralValues(left);
  const rightValues = xaiLiteralValues(right);
  if (leftValues && rightValues) {
    const seen = new Set(rightValues.map((value) => JSON.stringify(value)));
    return leftValues.every((value) => !seen.has(JSON.stringify(value)));
  }
  const leftTypes = xaiDeclaredTypes(left);
  const rightTypes = xaiDeclaredTypes(right);
  const literalsExcludedByTypes = (values, types) => values.every((value) => ![...types].some((type) => xaiTypesOverlap(xaiJsonTypeOf(value), type)));
  if (leftValues && rightTypes) return literalsExcludedByTypes(leftValues, rightTypes);
  if (rightValues && leftTypes) return literalsExcludedByTypes(rightValues, leftTypes);
  if (leftTypes && rightTypes) {
    return ![...leftTypes].some((leftType) => [...rightTypes].some((rightType) => xaiTypesOverlap(leftType, rightType)));
  }
  return false;
}
function xaiSchemasArePairwiseDisjoint(schemas) {
  for (let i = 0; i < schemas.length; i += 1) {
    for (let j = i + 1; j < schemas.length; j += 1) {
      if (!xaiSchemasAreProvablyDisjoint(schemas[i], schemas[j])) return false;
    }
  }
  return true;
}

// packages/model-compat/src/upstream/adapters/xai-tool-schema.ts
function isXaiSchemaTarget(provider) {
  try {
    return new URL(provider.baseUrl).hostname === "cli-chat-proxy.grok.com";
  } catch {
    return false;
  }
}
function stringRequiredFields(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
var XAI_VARIANT_MERGE_KEYS = /* @__PURE__ */ new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "description",
  "title",
  "$comment",
  "$defs",
  "definitions"
]);
var XAI_MAX_SCHEMA_DEPTH = 64;
var XAI_MAX_SCHEMA_NODES = 4096;
var XAI_MAX_ROOT_VARIANTS = 256;
function createXaiSchemaBudget() {
  return { remainingNodes: XAI_MAX_SCHEMA_NODES, remainingVariants: XAI_MAX_ROOT_VARIANTS };
}
function resolveXaiSchemaRefs(schema, root, budget, stack = /* @__PURE__ */ new Set(), depth = 0) {
  if (!isSchemaObject(schema)) return schema;
  if (depth >= XAI_MAX_SCHEMA_DEPTH || budget.remainingNodes <= 0) return void 0;
  budget.remainingNodes -= 1;
  if (typeof schema.$ref === "string") {
    const ref = schema.$ref;
    if (stack.has(ref)) return void 0;
    const target = lookupLocalJsonPointer(root, ref);
    if (target === void 0) return void 0;
    stack.add(ref);
    const resolvedTarget = resolveXaiSchemaRefs(target, root, budget, stack, depth + 1);
    stack.delete(ref);
    if (resolvedTarget === void 0) return void 0;
    const rest = { ...schema };
    delete rest.$ref;
    if (Object.keys(rest).length === 0) return resolvedTarget;
    const resolvedRest = resolveXaiSchemaRefs(rest, root, budget, stack, depth + 1);
    if (resolvedRest === void 0 || !isSchemaObject(resolvedTarget) || !isSchemaObject(resolvedRest)) {
      return void 0;
    }
    return composeXaiObjectSchemas(resolvedTarget, resolvedRest);
  }
  const resolved = {};
  for (const [key, value] of Object.entries(schema)) {
    if ((key === "oneOf" || key === "anyOf") && Array.isArray(value)) {
      const items = [];
      for (const item of value) {
        const next = resolveXaiSchemaRefs(item, root, budget, stack, depth + 1);
        if (next === void 0) return void 0;
        items.push(next);
      }
      resolved[key] = items;
      continue;
    }
    if (key === "properties" && isSchemaObject(value)) {
      const properties = {};
      for (const [name, property] of Object.entries(value)) {
        const next = resolveXaiSchemaRefs(property, root, budget, stack, depth + 1);
        if (next === void 0) return void 0;
        properties[name] = next;
      }
      resolved[key] = properties;
      continue;
    }
    resolved[key] = value;
  }
  return resolved;
}
function xaiVariantIsConcreteObject(variant) {
  if (variant.type !== void 0 && variant.type !== "object") return false;
  return Object.keys(variant).every((key) => XAI_VARIANT_MERGE_KEYS.has(key));
}
function variantProperties(variant) {
  return isSchemaObject(variant.properties) ? variant.properties : {};
}
function xaiPropertyMergeIsLossless(variants) {
  const names = /* @__PURE__ */ new Set();
  const props = variants.map((variant) => {
    const properties = variantProperties(variant);
    for (const name of Object.keys(properties)) names.add(name);
    return properties;
  });
  let schemaConflicts = 0;
  for (const name of names) {
    const values = props.map((property) => property[name]);
    if (values.some((value) => value === void 0)) return false;
    if (values.some((value) => JSON.stringify(value) !== JSON.stringify(values[0]))) schemaConflicts += 1;
  }
  return schemaConflicts <= 1;
}
function xaiRequiredSetsMatch(variants) {
  const serialized = variants.map((variant) => [...stringRequiredFields(variant.required)].sort().join("\0"));
  return serialized.every((value) => value === serialized[0]);
}
function uniqueXaiSchemas(values) {
  const unique = [];
  const serialized = /* @__PURE__ */ new Set();
  for (const value of values) {
    const key = JSON.stringify(value);
    if (serialized.has(key)) continue;
    serialized.add(key);
    unique.push(value);
  }
  return unique;
}
function mergeXaiAdditionalProperties(variants) {
  const values = variants.map((variant) => variant.additionalProperties);
  const explicit = values.filter((value) => value !== void 0);
  if (explicit.length === 0) return { ok: true };
  if (explicit.length !== values.length) return { ok: false };
  const hasFalse = explicit.some((value) => value === false);
  const permissive = explicit.filter((value) => value !== false);
  if (hasFalse && permissive.length > 0) return { ok: false };
  if (hasFalse) return { ok: true, value: false };
  const unique = uniqueXaiSchemas(permissive);
  if (unique.length !== 1) return { ok: false };
  return { ok: true, value: unique[0] };
}
function composeXaiObjectSchemas(inherited, branch) {
  const composed = { ...inherited, ...branch };
  const inheritedProps = isSchemaObject(inherited.properties) ? inherited.properties : void 0;
  const branchProps = isSchemaObject(branch.properties) ? branch.properties : void 0;
  if (inheritedProps || branchProps) {
    const properties = { ...inheritedProps ?? {} };
    for (const [name, value] of Object.entries(branchProps ?? {})) {
      const inheritedValue = inheritedProps?.[name];
      properties[name] = inheritedValue !== void 0 && JSON.stringify(inheritedValue) !== JSON.stringify(value) ? { allOf: [inheritedValue, value] } : value;
    }
    composed.properties = properties;
  }
  const required = [.../* @__PURE__ */ new Set([
    ...stringRequiredFields(inherited.required),
    ...stringRequiredFields(branch.required)
  ])];
  if (required.length > 0) composed.required = required;
  else delete composed.required;
  return composed;
}
function expandXaiRootObjectSchemas(schema, budget, depth = 0) {
  if (!isSchemaObject(schema) || depth >= XAI_MAX_SCHEMA_DEPTH) return void 0;
  const compositionKey = ["oneOf", "anyOf"].find((key) => Array.isArray(schema[key]));
  if (!compositionKey) {
    if (schema.type !== void 0 && schema.type !== "object") return void 0;
    if (budget.remainingVariants <= 0) return void 0;
    budget.remainingVariants -= 1;
    return { variants: [{ ...schema, type: "object" }], isUnion: false, exclusive: false, nestedUnion: false };
  }
  const siblings = Object.fromEntries(Object.entries(schema).filter(([key]) => key !== compositionKey));
  const branches = schema[compositionKey];
  if (!Array.isArray(branches)) return void 0;
  const expanded = [];
  let exclusive = compositionKey === "oneOf";
  let nestedUnion = false;
  for (const branch of branches) {
    const nested = expandXaiRootObjectSchemas(branch, budget, depth + 1);
    if (!nested) return void 0;
    exclusive ||= nested.exclusive;
    nestedUnion ||= nested.isUnion || nested.nestedUnion;
    for (const variant of nested.variants) expanded.push(composeXaiObjectSchemas(siblings, variant));
  }
  return expanded.length > 0 ? { variants: expanded, isUnion: true, exclusive, nestedUnion } : void 0;
}
function normalizeXaiToolParameters(parameters) {
  if (!isSchemaObject(parameters)) return void 0;
  const budget = createXaiSchemaBudget();
  const resolved = resolveXaiSchemaRefs(parameters, parameters, budget);
  if (!isSchemaObject(resolved)) return void 0;
  const normalizedRoot = { ...resolved };
  delete normalizedRoot.$schema;
  const expansion = expandXaiRootObjectSchemas(normalizedRoot, budget);
  if (!expansion) return void 0;
  const { variants, exclusive, nestedUnion } = expansion;
  if (variants.length === 1) {
    return xaiVariantIsConcreteObject(variants[0]) ? variants[0] : void 0;
  }
  if (!variants.every(xaiVariantIsConcreteObject) || !xaiRequiredSetsMatch(variants)) return void 0;
  const additionalProperties = mergeXaiAdditionalProperties(variants);
  if (!additionalProperties.ok) return void 0;
  if (!xaiPropertyMergeIsLossless(variants)) return void 0;
  const metadata = Object.fromEntries(Object.entries(normalizedRoot).filter(([key]) => key !== "oneOf" && key !== "anyOf" && key !== "type"));
  delete metadata.properties;
  delete metadata.required;
  delete metadata.additionalProperties;
  const propertyValues = /* @__PURE__ */ new Map();
  for (const variant of variants) {
    if (!isSchemaObject(variant.properties)) continue;
    for (const [name, value] of Object.entries(variant.properties)) {
      const values = propertyValues.get(name) ?? [];
      values.push(value);
      propertyValues.set(name, values);
    }
  }
  const properties = {};
  const differingNames = [];
  for (const [name, values] of propertyValues) {
    const unique = uniqueXaiSchemas(values);
    if (unique.length === 1) {
      properties[name] = unique[0];
      continue;
    }
    if (exclusive && nestedUnion) return void 0;
    differingNames.push(name);
    properties[name] = exclusive && !xaiSchemasArePairwiseDisjoint(unique) ? { oneOf: unique } : { anyOf: unique };
  }
  let required = stringRequiredFields(variants[0]?.required);
  if (exclusive && differingNames.length > 0) {
    required = [.../* @__PURE__ */ new Set([...required, ...differingNames])];
  }
  return {
    ...metadata,
    type: "object",
    properties,
    ...required.length > 0 ? { required } : {},
    ..."value" in additionalProperties ? { additionalProperties: additionalProperties.value } : {}
  };
}

// packages/model-compat/src/upstream/adapters/responses-tool-schema.ts
var SCHEMA_NAME_BAG_KEYS = /* @__PURE__ */ new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependencies",
  "dependentSchemas",
  "dependentRequired"
]);
var SCHEMA_LITERAL_VALUE_KEYS = /* @__PURE__ */ new Set(["const", "default", "enum", "examples"]);
function stripResponsesOnlyEncryptedMarker(node, inNameBag = false) {
  let result;
  const stack = [{ node, inNameBag, assign: (value) => {
    result = value;
  } }];
  while (stack.length > 0) {
    const frame = stack.pop();
    const current = frame.node;
    if (Array.isArray(current)) {
      const out2 = new Array(current.length);
      frame.assign(out2);
      for (let i = current.length - 1; i >= 0; i--) {
        stack.push({ node: current[i], inNameBag: false, assign: (value) => {
          out2[i] = value;
        } });
      }
      continue;
    }
    if (!current || typeof current !== "object") {
      frame.assign(current);
      continue;
    }
    const out = /* @__PURE__ */ Object.create(null);
    frame.assign(out);
    for (const [key, value] of Object.entries(current)) {
      if (frame.inNameBag) {
        stack.push({ node: value, inNameBag: false, assign: (v) => {
          out[key] = v;
        } });
      } else if (key !== "encrypted") {
        if (SCHEMA_LITERAL_VALUE_KEYS.has(key)) {
          out[key] = value;
        } else {
          const childInNameBag = SCHEMA_NAME_BAG_KEYS.has(key);
          stack.push({ node: value, inNameBag: childInNameBag, assign: (v) => {
            out[key] = v;
          } });
        }
      }
    }
  }
  return result;
}

// packages/model-compat/src/upstream/adapters/google-tool-schema.ts
var BUDGET_EXHAUSTED = Symbol("schema-budget-exhausted");

// packages/model-compat/src/object.ts
function isPlainObject5(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// packages/model-compat/src/upstream/reasoning-effort.ts
var CODEX_REASONING_LEVELS = [
  { effort: "low", description: "Fast responses with lighter reasoning" },
  { effort: "medium", description: "Balances speed and reasoning depth for everyday tasks" },
  { effort: "high", description: "Greater reasoning depth for complex problems" },
  { effort: "xhigh", description: "Extra high reasoning depth for complex problems" },
  { effort: "max", description: "Maximum reasoning depth for the hardest problems" },
  { effort: "ultra", description: "Maximum reasoning with automatic task delegation" }
];
var CODEX_REASONING_ORDER = CODEX_REASONING_LEVELS.map((l) => l.effort);
var CODEX_REASONING_SET = new Set(CODEX_REASONING_ORDER);
var REASONING_EFFORT_OMIT_SENTINEL = "__omit__";
function isCodexReasoningEffort(effort) {
  return CODEX_REASONING_SET.has(effort);
}
function modelRecordValue(record, modelId) {
  if (!record) return void 0;
  if (Object.prototype.hasOwnProperty.call(record, modelId)) return record[modelId];
  const colon = modelId.indexOf(":");
  if (colon > 0) {
    const family = modelId.slice(0, colon);
    if (Object.prototype.hasOwnProperty.call(record, family)) return record[family];
  }
  const folded = modelId.toLowerCase();
  for (const [key, value] of Object.entries(record)) {
    if (key.toLowerCase() === folded) return value;
  }
  return void 0;
}
function sanitizeCodexReasoningEfforts(efforts) {
  if (efforts === void 0) return void 0;
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const effort of efforts) {
    if (effort !== "none" && effort !== "minimal" && !CODEX_REASONING_SET.has(effort) || seen.has(effort)) continue;
    seen.add(effort);
    out.push(effort);
  }
  return out.sort((a, b) => CODEX_REASONING_ORDER.indexOf(a) - CODEX_REASONING_ORDER.indexOf(b));
}
function configuredReasoningEfforts(provider, modelId) {
  if (modelInList(provider.noReasoningModels, modelId)) return [];
  const modelEfforts = modelRecordValue(provider.modelReasoningEfforts, modelId);
  if (modelEfforts !== void 0) return healMappedTiers(provider, modelId, sanitizeCodexReasoningEfforts(modelEfforts) ?? []);
  if (provider.reasoningEfforts !== void 0) return healMappedTiers(provider, modelId, sanitizeCodexReasoningEfforts(provider.reasoningEfforts) ?? []);
  return void 0;
}
function healMappedTiers(provider, modelId, efforts) {
  if (efforts.length === 0) return efforts;
  const wireMap = reasoningEffortMapFor(provider, modelId);
  if (!wireMap) return efforts;
  const mappedTiers = Object.values(wireMap).filter(isCodexReasoningEffort);
  if (mappedTiers.length === 0) return efforts;
  return sanitizeCodexReasoningEfforts([...efforts, ...mappedTiers]) ?? efforts;
}
function requestToCodexEffort(requested) {
  if (requested === "none") return void 0;
  if (requested === "minimal") return "low";
  return CODEX_REASONING_SET.has(requested) ? requested : void 0;
}
function clampToSupportedCodexEffort(requested, supported) {
  if (supported.length === 0) return void 0;
  const codex = requestToCodexEffort(requested);
  if (!codex) return void 0;
  if (supported.includes(codex)) return codex;
  const requestedRank = CODEX_REASONING_ORDER.indexOf(codex);
  let best = supported[0];
  let bestRank = CODEX_REASONING_ORDER.indexOf(best);
  for (const effort of supported) {
    const rank = CODEX_REASONING_ORDER.indexOf(effort);
    if (rank <= requestedRank && rank >= bestRank) {
      best = effort;
      bestRank = rank;
    }
  }
  return best;
}
function reasoningEffortMapFor(provider, modelId) {
  return modelRecordValue(provider.modelReasoningEffortMap, modelId) ?? provider.reasoningEffortMap;
}
function mapReasoningEffort(provider, modelId, requested) {
  if (!requested) return void 0;
  if (modelInList(provider.noReasoningModels, modelId)) return void 0;
  const boundary = requested === "ultra" ? "max" : requested;
  const wireMap = reasoningEffortMapFor(provider, modelId);
  if (wireMap && Object.prototype.hasOwnProperty.call(wireMap, boundary)) {
    const mapped = wireMap[boundary];
    return mapped === REASONING_EFFORT_OMIT_SENTINEL ? void 0 : mapped;
  }
  const supported = configuredReasoningEfforts(provider, modelId);
  const codexEffort = supported !== void 0 ? clampToSupportedCodexEffort(boundary, supported) : requestToCodexEffort(boundary);
  if (!codexEffort) return void 0;
  const wire = codexEffort === "ultra" ? "max" : codexEffort;
  if (wireMap && Object.prototype.hasOwnProperty.call(wireMap, wire)) {
    const mapped = wireMap[wire];
    return mapped === REASONING_EFFORT_OMIT_SENTINEL ? void 0 : mapped;
  }
  if (wire === REASONING_EFFORT_OMIT_SENTINEL) return void 0;
  return wire;
}

// packages/model-compat/src/upstream-profiles.json
var upstream_profiles_default = [
  {
    id: "openai",
    adapter: "openai-responses",
    baseUrl: "https://chatgpt.com/backend-api/codex",
    authKind: "forward"
  },
  {
    id: "cursor",
    adapter: "cursor",
    baseUrl: "https://api2.cursor.sh",
    authKind: "oauth"
  },
  {
    id: "xai",
    adapter: "openai-chat",
    baseUrl: "https://api.x.ai/v1",
    authKind: "oauth",
    supportsOpenAiWebSearchToolFields: false,
    supportsResponsesCustomTools: false,
    parallelToolCalls: true,
    modelSupportsVerbosity: {
      "grok-4.6": false,
      "grok-4.5": false,
      "grok-4.3": false,
      "grok-4.20-multi-agent-0309": false,
      "grok-4.20-0309-reasoning": false,
      "grok-4.20-0309-non-reasoning": false,
      "grok-build-0.1": false,
      "grok-composer-2.5-fast": false
    },
    supportsVerbosity: false,
    modelWireDefaults: {
      "grok-4.6": {
        wire: "openai-responses",
        inbound: [
          "responses"
        ],
        authModes: [
          "oauth"
        ],
        forwardCallerServiceTier: false
      },
      "grok-4.5": {
        wire: "openai-responses",
        inbound: [
          "responses"
        ],
        authModes: [
          "oauth"
        ],
        forwardCallerServiceTier: false
      },
      "grok-4.20-multi-agent-0309": {
        wire: "openai-responses",
        inbound: [
          "responses",
          "chat",
          "anthropic"
        ],
        forwardCallerServiceTier: false
      }
    },
    noReasoningModels: [
      "grok-4.20-0309-non-reasoning",
      "grok-build-0.1",
      "grok-composer-2.5-fast"
    ],
    preserveReasoningContentModels: [
      "grok-4.6",
      "grok-4.5",
      "grok-4.3",
      "grok-4.20-0309-reasoning"
    ]
  },
  {
    id: "command-code",
    adapter: "command-code",
    baseUrl: "https://api.commandcode.ai",
    authKind: "oauth",
    parallelToolCalls: false
  },
  {
    id: "orcarouter-oauth",
    adapter: "openai-chat",
    baseUrl: "https://api.orcarouter.ai/v1",
    authKind: "oauth",
    modelReasoningEffortMap: {
      "deepseek/deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    preserveReasoningContentModels: [
      "deepseek/deepseek-v4-pro"
    ]
  },
  {
    id: "anthropic",
    adapter: "anthropic",
    baseUrl: "https://api.anthropic.com",
    authKind: "oauth"
  },
  {
    id: "anthropic-apikey",
    adapter: "anthropic",
    baseUrl: "https://api.anthropic.com",
    authKind: "key"
  },
  {
    id: "kimi",
    adapter: "openai-chat",
    baseUrl: "https://api.kimi.com/coding/v1",
    authKind: "oauth",
    modelSuffixBracketStrip: true,
    promptCacheKey: true,
    noReasoningModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    modelReasoningEffortMap: {
      k3: {
        none: "none",
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "max",
        max: "max"
      },
      "k3[1m]": {
        none: "none",
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "max",
        max: "max"
      }
    },
    noTemperatureModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    noTopPModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    noPenaltyModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    autoToolChoiceOnlyModels: [
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-for-coding"
    ],
    preserveReasoningContentModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ]
  },
  {
    id: "kiro",
    adapter: "kiro",
    baseUrl: "https://runtime.us-east-1.kiro.dev",
    authKind: "oauth",
    modelSupportsVerbosity: {
      "kiro-auto": false,
      "gpt-5.6-sol": false,
      "gpt-5.6-terra": false,
      "gpt-5.6-luna": false,
      "claude-sonnet-5": false,
      "claude-opus-5": false,
      "claude-opus-4.8": false,
      "claude-opus-4.7": false,
      "claude-opus-4.6": false,
      "claude-opus-4.5": false,
      "claude-sonnet-4.6": false,
      "claude-sonnet-4.5": false,
      "claude-sonnet-4.0": false,
      "claude-haiku-4.5": false,
      "deepseek-3.2": false,
      "minimax-m2.5": false,
      "minimax-m2.1": false,
      "glm-5": false,
      "qwen3-coder-next": false
    }
  },
  {
    id: "nous",
    adapter: "openai-chat",
    baseUrl: "https://inference-api.nousresearch.com/v1",
    authKind: "oauth"
  },
  {
    id: "openai-apikey",
    adapter: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    authKind: "key"
  },
  {
    id: "meta-model",
    adapter: "openai-responses",
    baseUrl: "https://api.meta.ai/v1",
    authKind: "key",
    modelReasoningEffortMap: {
      "muse-spark-1.3": {
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh"
      },
      "muse-spark-1.3-contributor": {
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh"
      }
    }
  },
  {
    id: "meta-muse",
    adapter: "openai-responses",
    baseUrl: "https://api.meta.ai/v1",
    authKind: "oauth",
    modelReasoningEffortMap: {
      "muse-spark-1.3": {
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh"
      },
      "muse-spark-1.3-contributor": {
        minimal: "minimal",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh"
      }
    }
  },
  {
    id: "umans",
    adapter: "anthropic",
    baseUrl: "https://api.code.umans.ai",
    authKind: "key",
    escapeBuiltinToolNames: true
  },
  {
    id: "opencode-go",
    adapter: "openai-chat",
    baseUrl: "https://opencode.ai/zen/go/v1",
    authKind: "key",
    openaiChatEofTolerance: true,
    statelessResponses: true,
    modelWireDefaults: {
      "gpt-5.6-luna": "openai-responses",
      "grok-4.6": "openai-responses",
      "muse-spark-1.3-contributor": "openai-responses",
      "muse-spark-1.2-contributor": "openai-responses"
    },
    modelReasoningEffortMap: {
      "kimi-k3": {
        none: "none",
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "max",
        max: "max"
      },
      "mimo-v2.5": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "mimo-v2.5-pro": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "mimo-v2.6-pro": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "mimo-v2.6-flash": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-5": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-5.1": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      },
      "deepseek-v4-flash": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    modelSupportsReasoningSummaries: {
      "glm-5.3": true,
      "glm-5.3-flash": true,
      "glm-5.2": true,
      "glm-5.1": true,
      "glm-5": true,
      "deepseek-v4-pro": true,
      "deepseek-v4-flash": true
    },
    thinkingToggleModels: [
      "mimo-v2.6-pro",
      "mimo-v2.6-flash",
      "mimo-v2.5",
      "mimo-v2.5-pro",
      "glm-5",
      "glm-5.1"
    ],
    thinkingBudgetModels: [
      "qwen3.5-397b",
      "qwen3.6-35b",
      "qwen3.5-plus",
      "qwen3.6-plus",
      "qwen3.7-max",
      "qwen3.7-plus"
    ],
    noReasoningModels: [
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed"
    ],
    noTemperatureModels: [
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed"
    ],
    noTopPModels: [
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed"
    ],
    noPenaltyModels: [
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed"
    ],
    autoToolChoiceOnlyModels: [
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed"
    ],
    preserveReasoningContentModels: [
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5.2",
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "deepseek-v4-pro",
      "deepseek-v4-flash"
    ]
  },
  {
    id: "neuralwatt",
    adapter: "openai-chat",
    baseUrl: "https://api.neuralwatt.com/v1",
    authKind: "key",
    thinkingBudgetModels: [
      "qwen3.5-397b",
      "qwen3.6-35b",
      "qwen3.5-plus",
      "qwen3.6-plus",
      "qwen3.7-max",
      "qwen3.7-plus"
    ],
    noReasoningModels: [
      "glm-5.3-fast",
      "glm-5.3-short-fast",
      "glm-5.2-fast",
      "glm-5.2-short-fast",
      "kimi-k2.6-fast",
      "qwen3.5-397b-fast",
      "qwen3.6-35b-fast"
    ],
    noTemperatureModels: [
      "kimi-k2.7-code"
    ],
    noTopPModels: [
      "kimi-k2.7-code"
    ],
    noPenaltyModels: [
      "kimi-k2.7-code"
    ],
    autoToolChoiceOnlyModels: [
      "kimi-k2.7-code"
    ],
    preserveReasoningContentModels: [
      "glm-5.3",
      "glm-5.3-short",
      "glm-5.3-flash",
      "glm-5.2",
      "glm-5.2-short",
      "kimi-k2.6",
      "kimi-k2.7-code",
      "qwen3.5-397b",
      "qwen3.6-35b"
    ]
  },
  {
    id: "openrouter",
    adapter: "openai-chat",
    baseUrl: "https://openrouter.ai/api/v1",
    authKind: "key"
  },
  {
    id: "cline-pass",
    adapter: "openai-chat",
    baseUrl: "https://api.cline.bot/api/v1",
    authKind: "key",
    reasoningWireFormat: "gateway-object"
  },
  {
    id: "cline",
    adapter: "openai-chat",
    baseUrl: "https://api.cline.bot/api/v1",
    authKind: "key"
  },
  {
    id: "orcarouter",
    adapter: "openai-chat",
    baseUrl: "https://api.orcarouter.ai/v1",
    authKind: "key",
    modelReasoningEffortMap: {
      "deepseek/deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    preserveReasoningContentModels: [
      "deepseek/deepseek-v4-pro"
    ]
  },
  {
    id: "packycode",
    adapter: "openai-chat",
    baseUrl: "https://cf.api.fan/v1",
    authKind: "key"
  },
  {
    id: "bizrouter",
    adapter: "openai-chat",
    baseUrl: "https://api.bizrouter.ai/v1",
    authKind: "key"
  },
  {
    id: "groq",
    adapter: "openai-chat",
    baseUrl: "https://api.groq.com/openai/v1",
    authKind: "key"
  },
  {
    id: "google",
    adapter: "google",
    baseUrl: "https://generativelanguage.googleapis.com",
    authKind: "key"
  },
  {
    id: "google-vertex",
    adapter: "google",
    baseUrl: "https://aiplatform.googleapis.com",
    authKind: "key",
    googleMode: "vertex"
  },
  {
    id: "google-antigravity",
    adapter: "google",
    baseUrl: "https://daily-cloudcode-pa.googleapis.com",
    authKind: "oauth",
    googleMode: "cloud-code-assist"
  },
  {
    id: "azure-openai",
    adapter: "azure-openai",
    baseUrl: "https://{resource}.openai.azure.com/openai",
    authKind: "key"
  },
  {
    id: "ollama",
    adapter: "openai-chat",
    baseUrl: "http://localhost:11434/v1",
    authKind: "local"
  },
  {
    id: "vllm",
    adapter: "openai-chat",
    baseUrl: "http://localhost:8000/v1",
    authKind: "local"
  },
  {
    id: "lm-studio",
    adapter: "openai-chat",
    baseUrl: "http://localhost:1234/v1",
    authKind: "local"
  },
  {
    id: "deepseek",
    baseUrl: "https://api.deepseek.com",
    adapter: "openai-chat",
    authKind: "key",
    modelWireDefaults: {
      "deepseek-flash": {
        wire: "openai-responses",
        inbound: [
          "responses"
        ]
      },
      "deepseek-v4-flash": {
        wire: "openai-responses",
        inbound: [
          "responses"
        ]
      },
      "deepseek-v4-pro": {
        wire: "openai-responses",
        inbound: [
          "responses"
        ]
      }
    },
    modelResponsesTerminalRepair: {
      "deepseek-flash": {
        graceMs: 5e3
      },
      "deepseek-v4-flash": {
        graceMs: 5e3
      },
      "deepseek-v4-pro": {
        graceMs: 5e3
      }
    },
    responsesItemIdRepair: {
      repairInvalidIds: true,
      repairMissingTerminalIds: true
    },
    responsesPath: "/responses",
    preserveResponsesReasoningContent: true,
    statelessResponses: true,
    requiresAdjacentResponsesToolResults: true,
    annotateEmptyToolOutputs: true,
    modelReasoningEffortMap: {
      "deepseek-flash": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      },
      "deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      },
      "deepseek-v4-flash": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    modelSupportsReasoningSummaries: {
      "deepseek-flash": true,
      "deepseek-v4-pro": true,
      "deepseek-v4-flash": true
    },
    preserveReasoningContentModels: [
      "deepseek-flash",
      "deepseek-v4-pro",
      "deepseek-v4-flash"
    ]
  },
  {
    id: "cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "chutes",
    baseUrl: "https://llm.chutes.ai/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "deepinfra",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "hyperbolic",
    baseUrl: "https://api.hyperbolic.xyz/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "nscale",
    baseUrl: "https://inference.api.nscale.com/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "vultr",
    baseUrl: "https://api.vultrinference.com/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "baseten",
    baseUrl: "https://inference.baseten.co/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: true,
    modelReasoningEffortMap: {
      "deepseek-ai/DeepSeek-V4-Pro": {
        none: "none",
        minimal: "minimal"
      },
      "thinkingmachines/inkling": {
        none: "none",
        minimal: "minimal"
      },
      "openai/gpt-oss-120b": {
        none: "none",
        minimal: "minimal"
      },
      "moonshotai/Kimi-K3": {
        none: "none"
      },
      "zai-org/GLM-5.3": {
        none: "none"
      },
      "zai-org/GLM-5.3-Fast": {
        none: "none"
      },
      "zai-org/GLM-5.2": {
        none: "none"
      },
      "zai-org/GLM-5.2-Fast": {
        none: "none"
      }
    }
  },
  {
    id: "commandcode",
    adapter: "openai-chat",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    authKind: "key",
    promptCacheKey: true
  },
  {
    id: "sambanova",
    baseUrl: "https://api.sambanova.ai/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "nebius",
    baseUrl: "https://api.tokenfactory.nebius.com/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "digitalocean",
    baseUrl: "https://inference.do-ai.run/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "scaleway",
    baseUrl: "https://api.scaleway.ai/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "featherless",
    baseUrl: "https://api.featherless.ai/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "novita",
    baseUrl: "https://api.novita.ai/openai/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false
  },
  {
    id: "together",
    baseUrl: "https://api.together.xyz/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "fireworks",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "firepass",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "moonshot",
    baseUrl: "https://api.moonshot.ai/v1",
    adapter: "openai-chat",
    authKind: "key",
    noReasoningModels: [
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5"
    ],
    noTemperatureModels: [
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5"
    ],
    noTopPModels: [
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5"
    ],
    noPenaltyModels: [
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5"
    ],
    autoToolChoiceOnlyModels: [
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed"
    ],
    preserveReasoningContentModels: [
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5"
    ]
  },
  {
    id: "huggingface",
    baseUrl: "https://router.huggingface.co/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "nvidia",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    adapter: "openai-chat",
    authKind: "key",
    parallelToolCalls: false,
    noReasoningModels: [
      "moonshotai/kimi-k2.6",
      "moonshotai/kimi-k2.5",
      "moonshotai/kimi-k2-thinking",
      "moonshotai/kimi-k2-instruct",
      "moonshotai/kimi-k2-instruct-0905"
    ],
    preserveReasoningContentModels: [
      "moonshotai/kimi-k2.6",
      "moonshotai/kimi-k2.5",
      "moonshotai/kimi-k2-thinking"
    ]
  },
  {
    id: "venice",
    baseUrl: "https://api.venice.ai/api/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "zai",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    adapter: "openai-chat",
    authKind: "key",
    modelSuffixBracketStrip: true,
    modelSupportsReasoningSummaries: {
      "glm-5.3": true,
      "glm-5.3[1m]": true,
      "glm-5.3-flash": true,
      "glm-5.2": true,
      "glm-5.2[1m]": true
    },
    preserveReasoningContentModels: [
      "glm-5.3",
      "glm-5.3[1m]",
      "glm-5.3-flash",
      "glm-5.2",
      "glm-5.2[1m]"
    ]
  },
  {
    id: "zhipu-bigmodel",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    adapter: "openai-chat",
    authKind: "key",
    thinkingToggleModels: [
      "glm-4.6",
      "glm-4.7",
      "glm-5",
      "glm-5.1",
      "glm-5.2",
      "glm-5.3",
      "glm-5.3-flash"
    ],
    modelReasoningEffortMap: {
      "glm-4.6": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-4.7": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-5": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-5.1": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-5.2": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-5.3": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "glm-5.3-flash": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      }
    },
    modelSupportsReasoningSummaries: {
      "glm-4.6": true,
      "glm-4.7": true,
      "glm-5": true,
      "glm-5.1": true,
      "glm-5.2": true,
      "glm-5.3": true,
      "glm-5.3-flash": true
    },
    preserveReasoningContentModels: [
      "glm-4.6",
      "glm-4.7",
      "glm-5",
      "glm-5.1",
      "glm-5.2",
      "glm-5.3",
      "glm-5.3-flash"
    ],
    requiresReasoningPlaceholderModels: []
  },
  {
    id: "zhipu-bigmodel-coding",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    adapter: "openai-chat",
    authKind: "key",
    modelSuffixBracketStrip: true,
    modelSupportsReasoningSummaries: {
      "glm-5.3": true,
      "glm-5.3[1m]": true,
      "glm-5.3-flash": true,
      "glm-5.2": true,
      "glm-5.2[1m]": true
    },
    preserveReasoningContentModels: [
      "glm-5.3",
      "glm-5.3[1m]",
      "glm-5.3-flash",
      "glm-5.2",
      "glm-5.2[1m]"
    ]
  },
  {
    id: "zhipu-bigmodel-responses",
    baseUrl: "https://open.bigmodel.cn/api/v1",
    adapter: "openai-responses",
    authKind: "key",
    modelSupportsReasoningSummaries: {
      "glm-5.3": true,
      "glm-5.3-flash": true,
      "glm-5-turbo": true
    },
    preserveResponsesReasoningContent: true
  },
  {
    id: "nanogpt",
    baseUrl: "https://nano-gpt.com/api/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "synthetic",
    baseUrl: "https://api.synthetic.new/openai/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "siliconflow",
    baseUrl: "https://api.siliconflow.cn/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "qwen-cloud",
    baseUrl: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "tencent-coding-plan",
    baseUrl: "https://api.lkeap.cloud.tencent.com/coding/v3",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "volcengine",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    adapter: "openai-chat",
    authKind: "key",
    modelReasoningEffortMap: {
      "doubao-seed-2-1-pro-260628": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "doubao-seed-2-1-turbo-260628": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      },
      "doubao-seed-evolving": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "enabled",
        high: "enabled",
        xhigh: "enabled",
        max: "enabled"
      }
    },
    thinkingToggleModels: [
      "doubao-seed-2-1-pro-260628",
      "doubao-seed-2-1-turbo-260628",
      "doubao-seed-evolving"
    ],
    preserveReasoningContentModels: [
      "deepseek-v4-pro-260425",
      "deepseek-v4-flash-260425",
      "glm-5-2-260617",
      "glm-4-7-251222"
    ]
  },
  {
    id: "volcengine-coding-plan",
    baseUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
    adapter: "openai-chat",
    authKind: "key",
    modelReasoningEffortMap: {
      "deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      },
      "deepseek-v4-flash": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    preserveReasoningContentModels: [
      "deepseek-v4-pro",
      "deepseek-v4-flash"
    ]
  },
  {
    id: "volcengine-agent-plan",
    baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
    responsesPath: "/responses",
    adapter: "openai-responses",
    authKind: "key"
  },
  {
    id: "qianfan",
    baseUrl: "https://qianfan.baidubce.com/v2",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "alibaba",
    baseUrl: "https://coding-intl.dashscope.aliyuncs.com/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "alibaba-token-plan",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    adapter: "openai-chat",
    authKind: "key",
    modelReasoningEffortMap: {
      "deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    directReasoningEffortModels: [
      "qwen3.8-max"
    ],
    thinkingBudgetModels: [
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.6-flash"
    ],
    preserveReasoningContentModels: [
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5.2",
      "deepseek-v4-pro",
      "qwen3.8-max",
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.6-flash"
    ]
  },
  {
    id: "alibaba-token-plan-intl",
    baseUrl: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    adapter: "openai-chat",
    authKind: "key",
    modelReasoningEffortMap: {
      "deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      },
      "deepseek-v4-flash": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    directReasoningEffortModels: [
      "qwen3.8-max"
    ],
    thinkingBudgetModels: [
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.6-plus",
      "qwen3.6-flash"
    ],
    preserveReasoningContentModels: [
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5.2",
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "qwen3.8-max",
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.6-plus",
      "qwen3.6-flash"
    ],
    noReasoningModels: [
      "kimi-k2.7-code",
      "kimi-k2.6",
      "kimi-k2.5",
      "deepseek-v3.2",
      "glm-5.1",
      "glm-5",
      "MiniMax-M2.5"
    ]
  },
  {
    id: "parallel",
    baseUrl: "https://platform.parallel.ai",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "zenmux",
    baseUrl: "https://zenmux.ai/api/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "litellm",
    baseUrl: "http://localhost:4000/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "ollama-cloud",
    baseUrl: "https://ollama.com/v1",
    adapter: "ollama-native",
    authKind: "key",
    supportsVerbosity: false
  },
  {
    id: "mistral",
    baseUrl: "https://api.mistral.ai/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "minimax",
    baseUrl: "https://api.minimax.io/v1",
    adapter: "openai-chat",
    authKind: "key",
    modelReasoningEffortMap: {
      "MiniMax-M3": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "adaptive",
        high: "adaptive",
        xhigh: "adaptive",
        max: "adaptive"
      }
    },
    preserveReasoningContentModels: [
      "MiniMax-M3",
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2"
    ],
    requiresReasoningPlaceholderModels: [],
    reasoningSplitModels: [
      "MiniMax-M3",
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2"
    ],
    reasoningDetailsModels: [
      "MiniMax-M3",
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2"
    ],
    thinkingToggleModels: [
      "MiniMax-M3"
    ]
  },
  {
    id: "minimax-cn",
    baseUrl: "https://api.minimaxi.com/v1",
    adapter: "openai-chat",
    authKind: "key",
    modelReasoningEffortMap: {
      "MiniMax-M3": {
        none: "disabled",
        minimal: "disabled",
        low: "disabled",
        medium: "adaptive",
        high: "adaptive",
        xhigh: "adaptive",
        max: "adaptive"
      }
    },
    preserveReasoningContentModels: [
      "MiniMax-M3",
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2"
    ],
    requiresReasoningPlaceholderModels: [],
    reasoningSplitModels: [
      "MiniMax-M3",
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2"
    ],
    reasoningDetailsModels: [
      "MiniMax-M3",
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2"
    ],
    thinkingToggleModels: [
      "MiniMax-M3"
    ]
  },
  {
    id: "kimi-code",
    baseUrl: "https://api.kimi.com/coding/v1",
    adapter: "openai-chat",
    authKind: "key",
    modelSuffixBracketStrip: true,
    promptCacheKey: true,
    noReasoningModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    modelReasoningEffortMap: {
      k3: {
        none: "none",
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "max",
        max: "max"
      },
      "k3[1m]": {
        none: "none",
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "max",
        max: "max"
      }
    },
    noTemperatureModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    noTopPModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    noPenaltyModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ],
    autoToolChoiceOnlyModels: [
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-for-coding"
    ],
    preserveReasoningContentModels: [
      "k3",
      "k3[1m]",
      "kimi-k2.7-code",
      "kimi-k2.7-code-highspeed",
      "kimi-k2.6",
      "kimi-k2.5",
      "kimi-for-coding"
    ]
  },
  {
    id: "opencode-zen",
    baseUrl: "https://opencode.ai/zen/v1",
    adapter: "openai-chat",
    authKind: "key",
    modelReasoningEffortMap: {
      "deepseek-v4-pro": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      },
      "deepseek-v4-flash": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      },
      "deepseek-v4-flash-free": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    preserveReasoningContentModels: [
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "deepseek-v4-flash-free"
    ]
  },
  {
    id: "vercel-ai-gateway",
    baseUrl: "https://ai-gateway.vercel.sh/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "opencode-free",
    adapter: "openai-chat",
    baseUrl: "https://opencode.ai/zen/v1",
    authKind: "key",
    modelReasoningEffortMap: {
      "deepseek-v4-flash-free": {
        low: "low",
        medium: "high",
        high: "high",
        xhigh: "high",
        max: "max"
      }
    },
    preserveReasoningContentModels: [
      "deepseek-v4-flash-free"
    ]
  },
  {
    id: "xiaomi",
    baseUrl: "https://api.xiaomimimo.com/anthropic",
    adapter: "anthropic",
    authKind: "key"
  },
  {
    id: "xiaomi-mimo",
    baseUrl: "https://api.xiaomimimo.com/v1",
    adapter: "openai-chat",
    authKind: "key",
    reasoningEffortMap: {
      xhigh: "high",
      max: "high",
      ultra: "high"
    }
  },
  {
    id: "kilo",
    baseUrl: "https://api.kilo.ai/api/gateway",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "mimo-free",
    adapter: "mimo-free",
    baseUrl: "https://api.xiaomimimo.com/api/free-ai/openai/chat",
    authKind: "key",
    reasoningEffortMap: {
      xhigh: "high",
      max: "high",
      ultra: "high"
    }
  },
  {
    id: "mimo",
    baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
    adapter: "openai-chat",
    authKind: "key",
    reasoningEffortMap: {
      xhigh: "high",
      max: "high",
      ultra: "high"
    }
  },
  {
    id: "cloudflare-ai-gateway",
    baseUrl: "https://gateway.ai.cloudflare.com/v1/{account-id}/{gateway}/anthropic",
    adapter: "anthropic",
    authKind: "key"
  },
  {
    id: "cloudflare-workers-ai",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "github-copilot",
    baseUrl: "https://api.githubcopilot.com",
    adapter: "openai-chat",
    authKind: "oauth",
    modelWireDefaults: {
      "gpt-5.3-codex": "openai-responses",
      "gpt-5.4": "openai-responses",
      "gpt-5.4-mini": "openai-responses",
      "gpt-5.5": "openai-responses",
      "gpt-5.6-luna": "openai-responses",
      "gpt-5.6-sol": "openai-responses",
      "gpt-5.6-terra": "openai-responses",
      "gpt-6-astra": "openai-responses",
      "grok-4.5": "openai-responses",
      "grok-4.6": "openai-responses",
      "mai-code-1.1-flash": "openai-responses",
      "mai-code-1-flash-picker": "openai-responses"
    }
  },
  {
    id: "gitlab-duo",
    baseUrl: "https://cloud.gitlab.com/ai/v1/proxy/openai/v1",
    adapter: "openai-chat",
    authKind: "key"
  },
  {
    id: "qoder",
    adapter: "qoder",
    baseUrl: "https://qoder.com",
    authKind: "key"
  },
  {
    id: "qoder-cn",
    adapter: "qoder",
    baseUrl: "https://qoder.cn",
    authKind: "key"
  },
  {
    id: "codebuddy",
    adapter: "codebuddy",
    baseUrl: "https://www.codebuddy.ai",
    authKind: "key"
  },
  {
    id: "codebuddy-cn",
    adapter: "codebuddy",
    baseUrl: "https://www.codebuddy.cn",
    authKind: "key"
  }
];

// packages/model-compat/src/profiles.ts
function servesEndpoint(base, actual) {
  try {
    const expected = new URL(base);
    const target = new URL(actual);
    const prefix = expected.pathname.replace(/\/+$/, "");
    return expected.origin === target.origin && (target.pathname === prefix || target.pathname.startsWith(prefix + "/"));
  } catch {
    return false;
  }
}
function policySignature(profile) {
  const canonical = (value) => {
    if (Array.isArray(value)) return value.map(canonical);
    if (!isPlainObject5(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  };
  const policy = Object.fromEntries(Object.entries(profile).filter(([key]) => key !== "id" && key !== "authKind"));
  return JSON.stringify(canonical(policy));
}
function resolveProviderCompatibilityProfile(route) {
  const mimoModels = ["mimo-v2.6-pro", "mimo-v2.6-flash", "mimo-v2.6-pro-ultraspeed"];
  const mimoBase = route.protocol === "openai-chat" && mimoModels.includes(route.model) ? ["api", "token-plan-cn", "token-plan-ams", "token-plan-sgp"].map((host) => `https://${host}.xiaomimimo.com/v1`).find((base) => servesEndpoint(base, route.upstreamBase)) : void 0;
  if (mimoBase) return {
    id: "cindy-mimo-v2.6-chat",
    baseUrl: mimoBase,
    adapter: "openai-chat",
    thinkingToggleModels: mimoModels,
    modelReasoningEffortMap: Object.fromEntries(mimoModels.map((model) => [model, {
      none: "disabled",
      off: "disabled",
      minimal: "enabled",
      low: "enabled",
      medium: "enabled",
      high: "enabled",
      xhigh: "enabled",
      max: "enabled"
    }]))
  };
  if (isXaiSchemaTarget({ baseUrl: route.upstreamBase })) {
    return upstream_profiles_default.find((profile) => profile.id === "xai") ?? null;
  }
  const matches = upstream_profiles_default.filter((profile) => servesEndpoint(profile.baseUrl, route.upstreamBase));
  matches.sort((a, b) => b.baseUrl.length - a.baseUrl.length);
  if (!matches.length) return null;
  let candidates = matches.filter((profile) => profile.baseUrl === matches[0].baseUrl);
  const authKind = route.authMode === "api-key" ? "key" : route.authMode;
  if (authKind) {
    const authenticated = candidates.filter((profile) => profile.authKind === authKind);
    if (authenticated.length) candidates = authenticated;
  }
  const first = candidates[0];
  return candidates.every((profile) => policySignature(profile) === policySignature(first)) ? first : null;
}
function profileModelValue(value, model) {
  if (!isPlainObject5(value)) return void 0;
  return modelRecordValue(value, model);
}
function profileModelListed(value, model) {
  if (!Array.isArray(value)) return false;
  return value.includes(model) || model.includes(":") && value.includes(model.slice(0, model.indexOf(":")));
}

// packages/model-compat/src/cindy/proxy/headers.ts
var STABLE_THREAD_ID_HEADERS = [
  "x-claude-code-session-id",
  "thread-id"
];
var DEFAULT_THREAD_ID_HEADERS = [
  ...STABLE_THREAD_ID_HEADERS,
  "x-client-request-id"
];

// packages/model-compat/src/cindy/tool-context.ts
import { Buffer as Buffer2 } from "node:buffer";
import { createHash } from "node:crypto";
var CHAT_TOOL_NAME_MAX_LENGTH = 64;
var TOOL_SEARCH_CHAT_NAME = "tool_search";
var BUILTIN_FUNCTIONS_NAMESPACE = "functions";
var CODE_MODE_EXEC_TOOL_NAME2 = "exec";
var CUSTOM_TOOL_INPUT_DESCRIPTION = "Raw string input for the original custom tool. Preserve formatting exactly.";
var CUSTOM_EXEC_DESCRIPTION_MAX_BYTES = 32 * 1024;
var COMPACT_CUSTOM_EXEC_DESCRIPTION = [
  "Execute JavaScript in the Code Mode runtime. Pass the complete JavaScript source in `input`.",
  "Call tools on the global `tools` object with `await tools.<name>(...)`; namespace tools use",
  "the flattened `await tools.<namespace>__<name>(...)` form.",
  "Inspect `ALL_TOOLS` for available shell, patch, plugin, connector, and MCP tools.",
  "Use `yield_control()` to yield while execution continues, and `exit()` to stop early.",
  "Return user-visible output with `text(...)`, `image(...)`, `audio(...)`, or",
  "`generatedImage(...)`. Share serializable state across exec calls with `store(key, value)`",
  "and `load(key)`, and report progress with `notify(value)`."
].join(" ");
function isPlainObject6(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function shortHash(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}
function clampChatToolName(name) {
  const illegal = /[^A-Za-z0-9_-]/.test(name);
  if (!illegal && name.length <= CHAT_TOOL_NAME_MAX_LENGTH) return name;
  const suffix = `__${shortHash(name)}`;
  const head = illegal ? name.replace(/[^A-Za-z0-9_-]/g, "_") : name;
  return `${head.slice(0, CHAT_TOOL_NAME_MAX_LENGTH - suffix.length)}${suffix}`;
}
function normalizeFunctionParameters(parameters) {
  if (!isPlainObject6(parameters)) return { type: "object", properties: {} };
  return parameters.type === "object" ? { ...parameters } : { ...parameters, type: "object" };
}
function stableToolDescription(tool) {
  const metadata = { ...tool };
  delete metadata.description;
  try {
    return `Original Responses custom tool metadata:
${JSON.stringify(metadata)}`;
  } catch {
    return "Original Responses custom tool metadata is unavailable.";
  }
}
function chatCustomToolDescription(tool, namespace) {
  const metadata = stableToolDescription(tool);
  if (typeof tool.description !== "string") return metadata;
  if (!tool.description) return metadata;
  const description = namespace === void 0 && tool.name === "exec" && Buffer2.byteLength(tool.description, "utf8") > CUSTOM_EXEC_DESCRIPTION_MAX_BYTES ? COMPACT_CUSTOM_EXEC_DESCRIPTION : tool.description;
  return `${description}

${metadata}`;
}
function responseToolIdentity(kind, name, namespace) {
  return `${kind}\0${namespace ?? ""}\0${name}`;
}
function indexOfCurrentTurnInlineTools(input) {
  if (!Array.isArray(input)) return -1;
  for (let index = input.length - 1; index >= 0; index -= 1) {
    const item = input[index];
    if (isPlainObject6(item) && item.type === "additional_tools" && Array.isArray(item.tools)) {
      return index;
    }
  }
  return -1;
}
function specIdentity(spec) {
  const kind = spec.kind === "custom" || spec.kind === "tool_search" ? spec.kind : "function";
  return responseToolIdentity(kind, spec.name, spec.namespace);
}
var ChatBridgeToolContext = class _ChatBridgeToolContext {
  chatToolsValue = [];
  specsByChatName = /* @__PURE__ */ new Map();
  chatNamesByResponseName = /* @__PURE__ */ new Map();
  /** Current-turn bare selector -> Chat name; null means the bare name is ambiguous. */
  currentSelectors = /* @__PURE__ */ new Map();
  /** Bare declarations only; a reserved `functions` selector may match just these. */
  currentBareSelectors = /* @__PURE__ */ new Map();
  /** Exact identities of this turn's declarations, for kind-aware selector resolution. */
  currentIdentities = /* @__PURE__ */ new Map();
  static fromRequest(request) {
    const context = new _ChatBridgeToolContext();
    for (const tool of request.tools ?? []) context.addResponseTool(tool);
    context.addCurrentInlineTools(request.input);
    context.addToolSearchForLoadedInput(request.input);
    context.addLoadedToolSearchTools(request.input);
    context.recordCurrentSelectors();
    context.collectHistoryTools(request.input);
    return context;
  }
  get chatTools() {
    return this.chatToolsValue.length > 0 ? this.chatToolsValue : void 0;
  }
  lookupChatName(chatName) {
    return this.specsByChatName.get(chatName);
  }
  /** Whether a streamed name may still resolve to a longer catalogued Chat tool name. */
  hasChatNamePrefix(prefix) {
    if (!prefix) return false;
    for (const chatName of this.specsByChatName.keys()) {
      if (chatName !== prefix && chatName.startsWith(prefix)) return true;
    }
    return false;
  }
  chatNameForResponse(name, namespace, kind = "function") {
    return this.chatNamesByResponseName.get(responseToolIdentity(kind, name, namespace)) ?? clampChatToolName(namespace ? `${namespace}__${name}` : name);
  }
  /**
   * Resolve a `tool_choice` selector to the Chat name this turn actually declares.
   *
   * An unqualified selector may name a child of a namespaced group declared in this turn's
   * inline catalog. Resolve it only when exactly one catalogued tool carries that bare name:
   * two matches mean the caller must say which group it meant, so it stays unqualified.
   * Response restoration keeps using chatNameForResponse and is unaffected.
   */
  chatNameForToolChoice(name, namespace, kind = "function") {
    const selectorKind = kind === "custom" ? "custom" : "function";
    if (namespace === BUILTIN_FUNCTIONS_NAMESPACE) {
      const bareDecl = this.currentBareSelectors.get(`${selectorKind}\0${name}`);
      return clampChatToolName(bareDecl === void 0 ? name : bareDecl);
    }
    const selectorName = namespace === void 0 ? name : namespace + "." + name;
    const recorded = this.currentSelectors.get(`${selectorKind}\0${selectorName}`);
    if (recorded) return recorded;
    const fallbackName = clampChatToolName(namespace === void 0 ? name : `${namespace}__${name}`);
    const advertised = this.specsByChatName.get(fallbackName);
    const currentIdentity = this.currentIdentities.get(kind + "\0" + (namespace === void 0 ? "" : namespace) + "\0" + name);
    if (advertised !== void 0 && advertised.kind === selectorKind) return advertised.chatName;
    if (currentIdentity !== void 0) return currentIdentity;
    if (namespace !== void 0) return fallbackName;
    return clampChatToolName(name);
  }
  reserveName(preferred, identity) {
    const clamped = clampChatToolName(preferred);
    const existing = this.specsByChatName.get(clamped);
    if (!existing) return clamped;
    if (specIdentity(existing) === identity) return clamped;
    for (let attempt = 0; ; attempt += 1) {
      const suffix = `__${shortHash(attempt === 0 ? identity : `${identity}\0${attempt}`)}`;
      const candidate = `${clamped.slice(0, CHAT_TOOL_NAME_MAX_LENGTH - suffix.length)}${suffix}`;
      const occupant = this.specsByChatName.get(candidate);
      if (!occupant || specIdentity(occupant) === identity) return candidate;
    }
  }
  addFunction(tool, namespace) {
    const nested = isPlainObject6(tool.function) ? tool.function : void 0;
    const source = nested ? { ...tool, ...nested } : tool;
    if (typeof source.name !== "string" || source.name.trim().length === 0) return;
    if (source.description !== void 0 && typeof source.description !== "string") {
      delete source.description;
    }
    const identity = responseToolIdentity("function", source.name, namespace);
    const chatName = this.reserveName(namespace ? `${namespace}__${source.name}` : source.name, identity);
    if (this.specsByChatName.has(chatName)) return;
    const spec = {
      kind: namespace ? "namespace" : "function",
      chatName,
      name: source.name,
      ...namespace ? { namespace } : {}
    };
    this.specsByChatName.set(chatName, spec);
    this.chatNamesByResponseName.set(identity, chatName);
    this.chatToolsValue.push({
      type: "function",
      function: {
        name: chatName,
        ...source.description ? { description: source.description } : {},
        parameters: normalizeFunctionParameters(source.parameters),
        ...typeof source.strict === "boolean" ? { strict: source.strict } : {}
      }
    });
  }
  addCustom(tool, namespace) {
    if (typeof tool.name !== "string" || tool.name.trim().length === 0) return;
    const identity = responseToolIdentity("custom", tool.name, namespace);
    const chatName = this.reserveName(namespace ? `${namespace}__${tool.name}` : tool.name, identity);
    if (this.specsByChatName.has(chatName)) return;
    const spec = {
      kind: "custom",
      chatName,
      name: tool.name,
      ...namespace ? { namespace } : {}
    };
    this.specsByChatName.set(chatName, spec);
    this.chatNamesByResponseName.set(identity, chatName);
    this.chatToolsValue.push({
      type: "function",
      function: {
        name: chatName,
        description: chatCustomToolDescription(tool, namespace),
        parameters: {
          type: "object",
          properties: {
            input: {
              type: "string",
              description: CUSTOM_TOOL_INPUT_DESCRIPTION
            }
          },
          required: ["input"]
        }
      }
    });
  }
  addToolSearch() {
    const identity = responseToolIdentity("tool_search", TOOL_SEARCH_CHAT_NAME);
    const chatName = this.reserveName(TOOL_SEARCH_CHAT_NAME, identity);
    if (this.specsByChatName.has(chatName)) return;
    const spec = {
      kind: "tool_search",
      chatName,
      name: TOOL_SEARCH_CHAT_NAME
    };
    this.specsByChatName.set(chatName, spec);
    this.chatNamesByResponseName.set(identity, chatName);
    this.chatToolsValue.push({
      type: "function",
      function: {
        name: chatName,
        description: "Search and load Codex tools, plugins, connectors, and MCP namespaces.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query for tools or connectors to load." },
            limit: { type: "integer", description: "Maximum number of tool groups to return." }
          },
          required: ["query"]
        }
      }
    });
  }
  addNamespace(tool) {
    if (typeof tool.name !== "string" || tool.name.trim().length === 0) return;
    const namespace = tool.name === BUILTIN_FUNCTIONS_NAMESPACE ? void 0 : tool.name;
    const children = tool.tools ?? tool.children;
    if (!Array.isArray(children)) return;
    for (const child of children) {
      if (!isPlainObject6(child) || typeof child.name !== "string") continue;
      if (child.type === "function") this.addFunction(child, namespace);
      if (child.type === "custom") this.addCustom(child, namespace);
    }
  }
  addResponseTool(tool) {
    if (typeof tool === "string") {
      this.addCustom({ type: "custom", name: tool });
      return;
    }
    if (!isPlainObject6(tool)) return;
    if (tool.type === "function") this.addFunction(tool);
    if (tool.type === "custom") this.addCustom(tool);
    if (tool.type === "tool_search") this.addToolSearch();
    if (tool.type === "namespace") this.addNamespace(tool);
  }
  /**
   * Snapshot the selectors this turn's own declarations may answer.
   *
   * Taken from the catalog after the current declarations are registered, so the snapshot names
   * are the ones actually advertised. Replayed history is excluded: a name that only appears
   * there must not become a forced selector.
   */
  recordCurrentSelectors() {
    for (const [identity, chatName] of this.chatNamesByResponseName) {
      const [kind, namespace, name] = identity.split("\0");
      if (!name) continue;
      const identityKey = kind + "\0" + (namespace === void 0 ? "" : namespace) + "\0" + name;
      this.currentIdentities.set(identityKey, chatName);
      if (!namespace) {
        this.recordCurrentSelector(kind, name, chatName);
        this.currentBareSelectors.set(kind + "\0" + name, chatName);
        continue;
      }
      if (name !== CODE_MODE_EXEC_TOOL_NAME2) this.recordCurrentSelector(kind, name, chatName);
      this.recordCurrentSelector(kind, namespace + "." + name, chatName);
      this.recordCurrentSelector(kind, `${namespace}__${name}`, chatName);
    }
  }
  recordCurrentSelector(kind, selector, chatName) {
    const key = kind + "\0" + selector;
    const existing = this.currentSelectors.get(key);
    this.currentSelectors.set(key, existing === void 0 || existing === chatName ? chatName : null);
  }
  /** Reserve the tool_search adapter ahead of the definitions it carries. */
  addToolSearchForLoadedInput(input) {
    if (!Array.isArray(input)) return;
    const boundary = indexOfCurrentTurnInlineTools(input);
    for (let index = 0; index < input.length; index += 1) {
      const item = input[index];
      if (!isPlainObject6(item)) continue;
      if (item.type !== "tool_search_call") continue;
      if (boundary >= 0 && index < boundary) continue;
      this.addToolSearch();
      return;
    }
  }
  addLoadedToolSearchTools(input) {
    if (!Array.isArray(input)) return;
    const boundary = indexOfCurrentTurnInlineTools(input);
    for (let index = 0; index < input.length; index += 1) {
      const item = input[index];
      if (!isPlainObject6(item)) continue;
      if (item.type !== "tool_search_output" && item.type !== "tool_search_call_output") continue;
      const loaded = item.tools;
      if (!Array.isArray(loaded)) continue;
      if (boundary >= 0 && index < boundary) continue;
      for (const tool of loaded) this.addResponseTool(tool);
    }
  }
  addCurrentInlineTools(input) {
    if (!Array.isArray(input)) return;
    const index = indexOfCurrentTurnInlineTools(input);
    if (index < 0) return;
    const declared = input[index].tools;
    if (!Array.isArray(declared)) return;
    for (const tool of declared) this.addResponseTool(tool);
  }
  collectHistoryTools(input) {
    if (!Array.isArray(input)) return;
    const currentBoundary = indexOfCurrentTurnInlineTools(input);
    for (let index = 0; index < input.length; index += 1) {
      const item = input[index];
      if (!isPlainObject6(item)) continue;
      if (item.type === "tool_search_call") this.addToolSearch();
      if (item.type === "custom_tool_call" && typeof item.name === "string") {
        this.addCustom(
          { type: "custom", name: item.name },
          typeof item.namespace === "string" ? item.namespace : void 0
        );
      }
      if ((item.type === "tool_search_output" || item.type === "tool_search_call_output") && Array.isArray(item.tools)) {
        if (currentBoundary >= 0 && index < currentBoundary) {
          for (const tool of item.tools) this.addResponseTool(tool);
        }
      }
    }
  }
};

// packages/model-compat/src/cindy/custom-tool-function-adapter.ts
var MAX_PENDING_BYTES = 16 * 1024 * 1024;
var MAX_RESPONSE_ARGUMENT_BYTES = 16 * 1024 * 1024;
var PENDING_REQUEST_TTL_MS = 15 * 60 * 1e3;

// packages/model-compat/src/cindy/types.ts
var UNSUPPORTED_RESPONSES_FEATURE_MESSAGE_PREFIX = "Responses feature is not supported by the Chat Completions bridge: ";
var RESPONSES_IMAGE_CONTENT_PART_TYPES = /* @__PURE__ */ new Set(["input_image", "image_url", "image"]);
function isResponsesImageContentPartType(value) {
  return typeof value === "string" && RESPONSES_IMAGE_CONTENT_PART_TYPES.has(value);
}
var UnsupportedResponsesFeatureError = class extends Error {
  feature;
  constructor(feature) {
    super(`${UNSUPPORTED_RESPONSES_FEATURE_MESSAGE_PREFIX}${feature}`);
    this.name = "UnsupportedResponsesFeatureError";
    this.feature = feature;
  }
};

// packages/model-compat/src/cindy/responses-null-array-repair.ts
var MAX_PENDING_FRAME_BYTES = 16 * 1024 * 1024;

// packages/model-compat/src/cindy/proxy/xai-model-input.ts
var XAI_PASSTHROUGH_INPUT_TYPES = /* @__PURE__ */ new Set([
  "web_search_call",
  "file_search_call",
  "code_interpreter_call",
  "code_execution_call",
  "code_execution_call_output",
  "x_search_call",
  "collections_search_call",
  "shell_call",
  "shell_call_output",
  "local_shell_call",
  "local_shell_call_output",
  "computer_call",
  "computer_call_output",
  "mcp_call",
  "mcp_list_tools",
  "mcp_approval_request",
  "mcp_approval_response"
]);
var XAI_MODEL_INPUT_TYPES = /* @__PURE__ */ new Set([
  "message",
  "function_call",
  "function_call_output",
  "reasoning",
  ...XAI_PASSTHROUGH_INPUT_TYPES
]);

// packages/model-compat/src/upstream/adapters/openai-chat.ts
function stripBracketedModelSuffix(modelId) {
  const suffixEnd = modelId.trimEnd().length;
  if (suffixEnd === 0 || modelId[suffixEnd - 1] !== "]") return modelId;
  let suffixStart = -1;
  for (let i = suffixEnd - 2; i >= 0 && modelId[i] !== "]"; i--) {
    if (modelId[i] === "[") suffixStart = i;
  }
  return suffixStart === -1 ? modelId : modelId.slice(0, suffixStart);
}
function reasoningDetailSegmentForWire(text) {
  return { type: "reasoning.text", id: "reasoning-text-1", format: "MiniMax-response-v1", index: 0, text };
}
var MOONSHOT_SCHEMA_HOSTNAMES = /* @__PURE__ */ new Set([
  "api.kimi.com",
  "api.moonshot.ai",
  "api.moonshot.cn"
]);
function isMoonshotSchemaTarget(provider) {
  try {
    return MOONSHOT_SCHEMA_HOSTNAMES.has(new URL(provider.baseUrl).hostname);
  } catch {
    return false;
  }
}
function ensureRootObjectType(parameters) {
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) {
    return { type: "object", properties: {} };
  }
  const obj = parameters;
  if (obj.type === "object") return obj;
  return { ...obj, type: "object" };
}
function isXaiObjectSchema(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function moonshotRefTargetKeys(node) {
  return Object.keys(node).filter((key) => key !== "$ref");
}
var MOONSHOT_MAX_REF_EXPANSIONS = 512;
var MOONSHOT_MAX_SCHEMA_DEPTH = 64;
var MOONSHOT_MAX_SCHEMA_NODES = 4096;
function unionRequired(target, sibling) {
  if (!Array.isArray(target) || !Array.isArray(sibling)) return sibling;
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const name of [...target, ...sibling]) {
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}
var MOONSHOT_DATA_VALUED_KEYWORDS = /* @__PURE__ */ new Set(["enum", "const", "default", "examples"]);
var MOONSHOT_BOUND_KEYWORDS = {
  minLength: "max",
  minItems: "max",
  minProperties: "max",
  minimum: "max",
  exclusiveMinimum: "max",
  maxLength: "min",
  maxItems: "min",
  maxProperties: "min",
  maximum: "min",
  exclusiveMaximum: "min"
};
function intersectBound(target, sibling, direction) {
  const a = typeof target === "number" && Number.isFinite(target) ? target : null;
  const b = typeof sibling === "number" && Number.isFinite(sibling) ? sibling : null;
  if (a === null) return b === null ? sibling : sibling;
  if (b === null) return target;
  return direction === "max" ? Math.max(a, b) : Math.min(a, b);
}
function composeProperties(target, sibling) {
  const combined = /* @__PURE__ */ Object.create(null);
  for (const [name, sub] of Object.entries(target)) combined[name] = sub;
  for (const [name, sub] of Object.entries(sibling)) {
    const existing = combined[name];
    if (isXaiObjectSchema(existing) && isXaiObjectSchema(sub)) {
      const member = /* @__PURE__ */ Object.create(null);
      for (const [k, v] of Object.entries(existing)) member[k] = v;
      for (const [k, v] of Object.entries(sub)) {
        if (k === "required") {
          member[k] = unionRequired(member[k], v);
          continue;
        }
        if (k === "properties" && isXaiObjectSchema(member[k]) && isXaiObjectSchema(v)) {
          member[k] = composeProperties(member[k], v);
          continue;
        }
        const boundDirection = MOONSHOT_BOUND_KEYWORDS[k];
        if (boundDirection && k in member) {
          member[k] = intersectBound(member[k], v, boundDirection);
          continue;
        }
        member[k] = v;
      }
      combined[name] = member;
      continue;
    }
    combined[name] = sub;
  }
  return combined;
}
function normalizeMoonshotSchemaNode(node, root, state, depth = 0) {
  if (Array.isArray(node)) {
    if (depth >= MOONSHOT_MAX_SCHEMA_DEPTH) return [];
    return node.map((item) => normalizeMoonshotSchemaNode(item, root, state, depth + 1));
  }
  if (!isXaiObjectSchema(node)) return node;
  if (depth >= MOONSHOT_MAX_SCHEMA_DEPTH || state.remainingNodes <= 0) return {};
  state.remainingNodes -= 1;
  const ref = node.$ref;
  const hasSiblings = moonshotRefTargetKeys(node).length > 0;
  if (typeof ref === "string" && hasSiblings) {
    if (state.activeRefs.has(ref) || state.remainingExpansions <= 0) return { $ref: ref };
    const target = lookupLocalJsonPointer(root, ref);
    if (isXaiObjectSchema(target)) {
      state.remainingExpansions -= 1;
      state.activeRefs.add(ref);
      const resolvedTarget = normalizeMoonshotSchemaNode(target, root, state, depth + 1);
      state.activeRefs.delete(ref);
      const merged = /* @__PURE__ */ Object.create(null);
      if (isXaiObjectSchema(resolvedTarget)) {
        for (const [key, value] of Object.entries(resolvedTarget)) merged[key] = value;
      }
      for (const [key, value] of Object.entries(node)) {
        if (key === "$ref") continue;
        if (MOONSHOT_DATA_VALUED_KEYWORDS.has(key)) {
          merged[key] = value;
          continue;
        }
        const normalized = normalizeMoonshotSchemaNode(value, root, state, depth + 1);
        if (key === "required") {
          merged[key] = unionRequired(merged[key], normalized);
          continue;
        }
        if (key === "properties" && isXaiObjectSchema(merged[key]) && isXaiObjectSchema(normalized)) {
          merged[key] = composeProperties(merged[key], normalized);
          continue;
        }
        const boundDirection = MOONSHOT_BOUND_KEYWORDS[key];
        if (boundDirection && key in merged) {
          merged[key] = intersectBound(merged[key], normalized, boundDirection);
          continue;
        }
        merged[key] = normalized;
      }
      return merged;
    }
    return { $ref: ref };
  }
  const out = /* @__PURE__ */ Object.create(null);
  for (const [key, value] of Object.entries(node)) {
    out[key] = key === "$ref" || MOONSHOT_DATA_VALUED_KEYWORDS.has(key) ? value : normalizeMoonshotSchemaNode(value, root, state, depth + 1);
  }
  return out;
}
function normalizeMoonshotToolParameters(parameters) {
  const rooted = ensureRootObjectType(parameters);
  const normalized = normalizeMoonshotSchemaNode(rooted, rooted, {
    activeRefs: /* @__PURE__ */ new Set(),
    remainingExpansions: MOONSHOT_MAX_REF_EXPANSIONS,
    remainingNodes: MOONSHOT_MAX_SCHEMA_NODES
  });
  return isXaiObjectSchema(normalized) ? normalized : rooted;
}
function thinkingBudgetForEffort(parsed, reasoningEffort, maxOutputTokens) {
  if (parsed.options.reasoning === "minimal") return 0;
  const maxBudget = maxOutputTokens ?? 32768;
  const fractions = {
    low: 0.2,
    medium: 0.5,
    high: 0.75,
    xhigh: 0.9,
    max: 1
  };
  const fraction = fractions[reasoningEffort];
  return fraction === void 0 ? void 0 : Math.max(1, Math.floor(maxBudget * fraction));
}

// packages/model-compat/src/upstream/adapters/opencode-go-additional-tools.ts
function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function normalizeOpenCodeGoAdditionalTools(body, responseUrl) {
  let destination;
  try {
    destination = new URL(responseUrl);
  } catch {
    return body;
  }
  if (destination.origin !== "https://opencode.ai" || destination.pathname !== "/zen/go/v1/responses" || destination.username || destination.password || destination.href.includes("?") || destination.href.includes("#")) return body;
  if (!isRecord(body) || !Array.isArray(body.input)) return body;
  if (body.tools !== void 0 && !Array.isArray(body.tools)) return body;
  const input = [];
  const promoted = [];
  let changed = false;
  for (const item of body.input) {
    if (isRecord(item) && item.type === "additional_tools" && Array.isArray(item.tools)) {
      changed = true;
      for (const tool of item.tools) promoted.push(tool);
    } else {
      input.push(item);
    }
  }
  return changed ? { ...body, input, tools: [...body.tools ?? [], ...promoted] } : body;
}

// packages/model-compat/src/providers/mimo.ts
var HOSTED_SEARCH_TYPES = /* @__PURE__ */ new Set(["web_search", "web_search_preview"]);
var isHostedSearch = (value) => isPlainObject5(value) && typeof value.type === "string" && HOSTED_SEARCH_TYPES.has(value.type);
function normalizeUnsupportedCodexWebSearch(body, route) {
  if (route.harness !== "codex" || route.protocol !== "openai-responses") return body;
  const profile = resolveProviderCompatibilityProfile(route);
  return profile?.id === "xiaomi-mimo" || profile?.id === "mimo" ? normalizeMimoResponsesWebSearch(body) : body;
}
function normalizeMimoResponsesWebSearch(body) {
  let next = body;
  const change = () => next === body ? next = { ...body } : next;
  const tools = Array.isArray(body.tools) ? body.tools.filter((tool) => !isHostedSearch(tool)) : void 0;
  const choice = body.tool_choice;
  if (isHostedSearch(choice)) throw new Error("MiMo Responses does not support tool_choice.web_search");
  if (tools && tools.length !== body.tools.length) {
    if (choice === "required" && tools.length === 0) {
      throw new Error("MiMo Responses cannot satisfy required hosted web search");
    }
    if (tools.length) change().tools = tools;
    else {
      delete change().tools;
      delete change().parallel_tool_calls;
      delete change().tool_choice;
    }
  }
  if (isPlainObject5(choice) && choice.type === "allowed_tools" && Array.isArray(choice.tools)) {
    const allowed = choice.tools.filter((tool) => !isHostedSearch(tool));
    if (allowed.length !== choice.tools.length) {
      if (allowed.length) change().tool_choice = { ...choice, tools: allowed };
      else if (choice.mode === "auto") change().tool_choice = "none";
      else throw new Error("MiMo Responses cannot satisfy allowed hosted web search");
    }
  }
  if (Array.isArray(body.input)) {
    let changed = false;
    const input = body.input.map((item) => {
      if (!isPlainObject5(item) || item.type !== "web_search_call") return item;
      if (item.status !== "completed" || !isPlainObject5(item.action) || typeof item.action.type !== "string") {
        throw new Error("MiMo Responses cannot replay an incomplete web_search_call");
      }
      changed = true;
      return { type: "message", role: "assistant", content: [
        { type: "output_text", text: "[completed web search]\n" + JSON.stringify(item.action) }
      ] };
    });
    if (changed) change().input = input;
  }
  return next;
}

// packages/model-compat/src/request.ts
function normalizeProviderRequest(body, route, options = {}) {
  if (!isPlainObject5(body)) return body;
  const profile = resolveProviderCompatibilityProfile(route);
  let next = normalizeUnsupportedCodexWebSearch(body, route);
  const set = (key, value) => {
    if (next[key] === value) return;
    if (next === body) next = { ...body };
    if (value === void 0) delete next[key];
    else next[key] = value;
  };
  if (route.protocol === "openai-chat" && isMoonshotSchemaTarget({ baseUrl: route.upstreamBase }) && Array.isArray(next.tools)) {
    const tools = next.tools.map((tool) => {
      if (!isPlainObject5(tool) || tool.type !== "function" || !isPlainObject5(tool.function)) return tool;
      return { ...tool, function: { ...tool.function, parameters: normalizeMoonshotToolParameters(tool.function.parameters) } };
    });
    set("tools", tools);
  }
  if (profile) {
    if (profileModelListed(profile.noTemperatureModels, route.model)) set("temperature", void 0);
    if (profileModelListed(profile.noTopPModels, route.model)) set("top_p", void 0);
    if (profileModelListed(profile.noPenaltyModels, route.model)) {
      set("frequency_penalty", void 0);
      set("presence_penalty", void 0);
    }
    const noReasoning = profileModelListed(profile.noReasoningModels, route.model);
    if (route.protocol === "openai-responses") {
      const history = backfillWebSearchQueries(next);
      if (isPlainObject5(history)) next = history;
      if (profile.requiresAdjacentResponsesToolResults === true) {
        const adjacent = normalizeResponsesToolResultAdjacency(next);
        if (isPlainObject5(adjacent)) next = adjacent;
      }
      if (profile.annotateEmptyToolOutputs === true) {
        const annotated = annotateEmptyResponsesToolOutputs(next, true);
        if (isPlainObject5(annotated)) next = annotated;
      }
      if (noReasoning) set("reasoning", void 0);
      if (isPlainObject5(next.reasoning)) {
        const reasoning = { ...next.reasoning };
        if (profileModelValue(profile.modelSupportsReasoningSummaries, route.model) === false) delete reasoning.summary;
        const wire = profileModelValue(profile.modelWireDefaults, route.model);
        if ((profile.adapter === "openai-responses" || isPlainObject5(wire) && wire.wire === "openai-responses") && typeof reasoning.effort === "string") {
          const mapped = mapReasoningEffort(profile, route.model, reasoning.effort);
          if (mapped !== void 0) reasoning.effort = mapped;
        }
        if (JSON.stringify(reasoning) !== JSON.stringify(next.reasoning)) set("reasoning", Object.keys(reasoning).length ? reasoning : void 0);
      }
      if (profile.statelessResponses === true) {
        set("store", false);
        if (typeof next.previous_response_id === "string") throw new Error("stateless provider requires expanded Responses continuation history");
      }
      const verbosity = profileModelValue(profile.modelSupportsVerbosity, route.model) ?? profile.supportsVerbosity;
      if (verbosity === false && isPlainObject5(next.text) && Object.hasOwn(next.text, "verbosity")) {
        const text = { ...next.text };
        delete text.verbosity;
        set("text", Object.keys(text).length ? text : void 0);
      }
    } else if (route.protocol === "openai-chat") {
      if (profile.modelSuffixBracketStrip === true && typeof next.model === "string") set("model", stripBracketedModelSuffix(next.model));
      if (profileModelListed(profile.reasoningSplitModels, route.model)) set("reasoning_split", true);
      if (noReasoning) set("reasoning_effort", void 0);
      const originalEffort = typeof next.reasoning_effort === "string" ? next.reasoning_effort : void 0;
      const omitWithTools = Array.isArray(next.tools) && next.tools.length > 0 && profileModelListed(profile.omitReasoningEffortWithToolsModels, route.model);
      const wireMap = profileModelValue(profile.modelReasoningEffortMap, route.model) ?? profile.reasoningEffortMap;
      const mapped = mapReasoningEffort(profile, route.model, originalEffort);
      const explicitOmission = originalEffort !== void 0 && isPlainObject5(wireMap) && wireMap[originalEffort === "ultra" ? "max" : originalEffort] === REASONING_EFFORT_OMIT_SENTINEL;
      const effort = omitWithTools ? void 0 : options.reasoningEffortAlreadyMapped ? originalEffort : explicitOmission ? void 0 : mapped ?? originalEffort;
      if (effort === void 0 && originalEffort !== void 0) set("reasoning_effort", void 0);
      if (!noReasoning && !omitWithTools && originalEffort === "none" && profile.reasoningWireFormat === "gateway-object") {
        set("reasoning", { enabled: false });
      } else if (effort !== void 0) {
        if (profile.reasoningWireFormat === "gateway-object") {
          set("reasoning", effort === "none" ? { enabled: false } : { enabled: true, effort });
          set("reasoning_effort", void 0);
        } else if (profileModelListed(profile.thinkingBudgetModels, route.model)) {
          const budget = thinkingBudgetForEffort({ options: { reasoning: originalEffort } }, effort, typeof next.max_tokens === "number" ? next.max_tokens : void 0);
          if (budget !== void 0) {
            set("thinking_budget", budget);
            set("reasoning_effort", void 0);
          }
        } else if (profileModelListed(profile.thinkingToggleModels, route.model)) {
          if (["enabled", "disabled", "adaptive"].includes(effort)) {
            set("thinking", { type: effort });
            set("reasoning_effort", void 0);
          }
        } else set("reasoning_effort", effort);
      }
      if (profileModelListed(profile.reasoningDetailsModels, route.model) && Array.isArray(next.messages)) {
        const messages = next.messages.map((message) => {
          if (!isPlainObject5(message) || message.role !== "assistant" || typeof message.reasoning_content !== "string" || message.reasoning_details !== void 0) return message;
          const result = { ...message, reasoning_details: [reasoningDetailSegmentForWire(message.reasoning_content)] };
          delete result.reasoning_content;
          return result;
        });
        if (messages.some((message, index) => message !== next.messages[index])) set("messages", messages);
      }
    }
  }
  if (route.protocol !== "openai-responses") return next;
  const normalized = normalizeXaiResponsesWebSearch(next, { baseUrl: route.upstreamBase });
  if (isPlainObject5(normalized)) next = normalized;
  const promoted = normalizeOpenCodeGoAdditionalTools(next, route.upstreamBase.replace(/\/+$/, "") + "/responses");
  if (isPlainObject5(promoted)) next = promoted;
  if (isXaiSchemaTarget({ baseUrl: route.upstreamBase })) {
    const rewriteTools = (tools) => tools.map((tool) => {
      if (!isPlainObject5(tool) || tool.type !== "function" || !Object.hasOwn(tool, "parameters")) return tool;
      const parameters = normalizeXaiToolParameters(stripResponsesOnlyEncryptedMarker(tool.parameters));
      if (parameters === void 0) throw new Error("xAI subscription cannot represent this function tool schema");
      return { ...tool, parameters };
    });
    if (Array.isArray(next.tools)) next = { ...next, tools: rewriteTools(next.tools) };
    if (Array.isArray(next.input)) next = { ...next, input: next.input.map((item) => isPlainObject5(item) && item.type === "additional_tools" && Array.isArray(item.tools) ? { ...item, tools: rewriteTools(item.tools) } : item) };
  }
  return next;
}

// packages/model-compat/src/chat.ts
function chatCompatibilityCapabilities(route, existing = {}) {
  if (route.protocol !== "openai-chat") return existing;
  const profile = resolveProviderCompatibilityProfile(route);
  if (!profile) return existing;
  const baseline = {};
  const hasEffortPolicy = profileModelValue(profile.modelReasoningEffortMap, route.model) !== void 0 || profile.reasoningEffortMap !== void 0 || profileModelListed(profile.thinkingToggleModels, route.model) || profileModelListed(profile.thinkingBudgetModels, route.model) || profile.reasoningWireFormat === "gateway-object";
  if (hasEffortPolicy && !profileModelListed(profile.noReasoningModels, route.model)) {
    baseline.reasoningField = "reasoning_effort";
  }
  if ((route.model === "glm-5.4" || route.model === "glm-5.4[1m]") && (profile.id === "zai" || profile.id === "zhipu-bigmodel-coding")) {
    baseline.reasoningHistoryField = "reasoning_content";
    baseline.toolCallReasoningPlaceholder = true;
    baseline.reasoningField = "reasoning_effort";
  }
  if (typeof profile.parallelToolCalls === "boolean") baseline.parallelToolCalls = profile.parallelToolCalls;
  if (profileModelListed(profile.preserveReasoningContentModels, route.model)) baseline.reasoningHistoryField = "reasoning_content";
  if (profileModelListed(profile.requiresReasoningPlaceholderModels ?? profile.preserveReasoningContentModels, route.model)) baseline.toolCallReasoningPlaceholder = true;
  if (profileModelListed(profile.autoToolChoiceOnlyModels, route.model)) baseline.forceAutoToolChoice = true;
  return { ...baseline, ...existing };
}

// packages/responses-chat-bridge/src/chat-sse-translator.ts
import { createHash as createHash2 } from "node:crypto";
function isPlainObject7(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stringField(value) {
  return typeof value === "string" ? value : "";
}
function numberField(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function deterministicId(prefix, responseId, index) {
  const digest = createHash2("sha256").update(`${responseId}\0${index}`).digest("hex").slice(0, 24);
  return `${prefix}_${digest}`;
}
function reasoningText(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(reasoningText).filter(Boolean).join("");
  if (!isPlainObject7(value)) return "";
  for (const key of ["reasoning_content", "content", "text", "summary"]) {
    const text = reasoningText(value[key]);
    if (text) return text;
  }
  return "";
}
function extractReasoning(delta) {
  for (const key of ["reasoning_content", "reasoning", "reasoning_details"]) {
    const text = reasoningText(delta[key]);
    if (text) return text;
  }
  return "";
}
function annotationsFrom(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const entry of value) {
    if (!isPlainObject7(entry)) continue;
    const source = isPlainObject7(entry.url_citation) ? entry.url_citation : entry;
    if (typeof source.url !== "string" || !source.url) continue;
    result.push({
      type: "url_citation",
      url: source.url,
      ...typeof source.title === "string" ? { title: source.title } : {},
      start_index: typeof source.start_index === "number" ? source.start_index : 0,
      end_index: typeof source.end_index === "number" ? source.end_index : 0
    });
  }
  return result;
}
function inlineCitationAnnotations(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === "string" && /^https?:\/\//.test(entry)) {
      return [{ type: "url_citation", url: entry, start_index: 0, end_index: 0 }];
    }
    return annotationsFrom([entry]);
  });
}
function customInput(argumentsText) {
  try {
    const parsed = JSON.parse(argumentsText);
    if (isPlainObject7(parsed) && typeof parsed.input === "string") return parsed.input;
  } catch {
  }
  return argumentsText;
}
function toolSearchArguments(argumentsText) {
  try {
    const parsed = JSON.parse(argumentsText);
    return isPlainObject7(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
var ChatSseTranslator = class {
  responseId = "";
  model;
  created = 0;
  started = false;
  terminal = false;
  nextOutputIndex = 0;
  messageOutputIndex = null;
  messageItemId = "";
  messageStarted = false;
  messageDone = false;
  textStarted = false;
  textContentIndex = null;
  text = "";
  refusalStarted = false;
  refusalContentIndex = null;
  refusal = "";
  nextMessageContentIndex = 0;
  pendingFinishReason = null;
  sawTerminalMarker = false;
  reasoningItems = [];
  tools = /* @__PURE__ */ new Map();
  annotations = [];
  usage;
  serviceTier = "";
  inlineThinkMode = "undecided";
  inlineThinkBuffer = "";
  toolContext;
  zeroUsageOnMissing;
  inlineReasoning;
  constructor(model, options = {}) {
    this.model = model;
    this.toolContext = options.toolContext;
    this.zeroUsageOnMissing = options.zeroUsageOnMissing !== false;
    this.inlineReasoning = options.inlineReasoning === true;
  }
  push(raw) {
    if (this.terminal || !isPlainObject7(raw)) return [];
    const out = [];
    const rawId = stringField(raw.id);
    if (rawId && !this.started) this.responseId = rawId;
    const rawModel = stringField(raw.model);
    if (rawModel) this.model = rawModel;
    const rawCreated = numberField(raw.created);
    if (rawCreated) this.created = rawCreated;
    const rawServiceTier = stringField(raw.service_tier);
    if (rawServiceTier) this.serviceTier = rawServiceTier;
    this.ensureStarted(out);
    if (isPlainObject7(raw.error)) {
      const message = stringField(raw.error.message) || "provider returned an error event";
      for (const event of this.fail(message)) out.push(event);
      return out;
    }
    if (isPlainObject7(raw.usage)) this.usage = raw.usage;
    const choices = Array.isArray(raw.choices) ? raw.choices : [];
    for (const choiceValue of choices) {
      if (!isPlainObject7(choiceValue)) continue;
      const delta = isPlainObject7(choiceValue.delta) ? choiceValue.delta : isPlainObject7(choiceValue.message) ? choiceValue.message : {};
      const reasoning = extractReasoning(delta);
      if (reasoning) {
        this.flushInlineThinkAtBoundary(out);
        this.ensureReasoning(out);
        this.appendReasoning(reasoning, out);
      }
      const content = typeof delta.content === "string" ? delta.content : Array.isArray(delta.content) ? delta.content.map((part) => isPlainObject7(part) ? stringField(part.text) : "").join("") : "";
      if (content) this.consumeContent(content, out);
      const refusal = stringField(delta.refusal);
      if (refusal) this.pushRefusal(refusal, out);
      this.annotations.push(
        ...annotationsFrom(delta.annotations),
        ...inlineCitationAnnotations(delta.citations),
        ...annotationsFrom(choiceValue.annotations)
      );
      if (Array.isArray(delta.tool_calls)) {
        this.flushInlineThinkAtBoundary(out);
        for (const [toolIndex, toolCall] of delta.tool_calls.entries()) {
          const normalizedToolCall = isPlainObject7(toolCall) && typeof toolCall.index !== "number" ? { ...toolCall, index: toolIndex } : toolCall;
          this.consumeToolDelta(normalizedToolCall, out);
        }
      }
      const finishReason = typeof choiceValue.finish_reason === "string" ? choiceValue.finish_reason : null;
      if (finishReason) {
        this.pendingFinishReason = finishReason;
        this.sawTerminalMarker = true;
      }
    }
    return out;
  }
  markTerminal() {
    this.sawTerminalMarker = true;
  }
  finish(requireTerminalMarker = false) {
    if (this.terminal) return [];
    if (requireTerminalMarker && !this.sawTerminalMarker) {
      return this.fail("upstream SSE stream ended before a terminal marker");
    }
    const out = [];
    this.ensureStarted(out);
    this.flushInlineThinkAtBoundary(out);
    this.complete(this.pendingFinishReason ?? "stop", out);
    return out;
  }
  fail(message) {
    if (this.terminal) return [];
    const out = [];
    this.ensureStarted(out);
    this.flushInlineThinkAtBoundary(out);
    this.closeOpenItems(out);
    this.terminal = true;
    out.push({
      type: "response.failed",
      response: this.responseObject("failed", { error: { code: "upstream_stream_error", message } })
    });
    return out;
  }
  ensureStarted(out) {
    if (this.started) return;
    this.started = true;
    if (!this.responseId) this.responseId = deterministicId("resp", this.model, 0);
    out.push({ type: "response.created", response: this.responseObject("in_progress") });
    out.push({ type: "response.in_progress", response: this.responseObject("in_progress") });
  }
  ensureReasoning(out) {
    const current = this.reasoningItems.find((item) => !item.done);
    if (current) return current;
    const outputIndex = this.nextOutputIndex++;
    const state = {
      outputIndex,
      itemId: deterministicId("rs", this.responseId, outputIndex),
      text: "",
      added: true,
      done: false
    };
    this.reasoningItems.push(state);
    out.push({
      type: "response.output_item.added",
      response_id: this.responseId,
      output_index: outputIndex,
      item: { id: state.itemId, type: "reasoning", status: "in_progress", summary: [] }
    });
    out.push({
      type: "response.reasoning_summary_part.added",
      item_id: state.itemId,
      output_index: outputIndex,
      summary_index: 0,
      part: { type: "summary_text", text: "" }
    });
    return state;
  }
  appendReasoning(reasoning, out) {
    const state = this.ensureReasoning(out);
    state.text += reasoning;
    out.push({
      type: "response.reasoning_summary_text.delta",
      item_id: state.itemId,
      output_index: state.outputIndex,
      summary_index: 0,
      delta: reasoning
    });
  }
  closeReasoning(state, out) {
    if (state.done) return;
    state.done = true;
    out.push({
      type: "response.reasoning_summary_text.done",
      item_id: state.itemId,
      output_index: state.outputIndex,
      summary_index: 0,
      text: state.text
    });
    out.push({
      type: "response.reasoning_summary_part.done",
      item_id: state.itemId,
      output_index: state.outputIndex,
      summary_index: 0,
      part: { type: "summary_text", text: state.text }
    });
    out.push({
      type: "response.output_item.done",
      response_id: this.responseId,
      output_index: state.outputIndex,
      item: { id: state.itemId, type: "reasoning", summary: [{ type: "summary_text", text: state.text }] }
    });
  }
  closeActiveReasoning(out) {
    const current = this.reasoningItems.find((item) => !item.done);
    if (current) this.closeReasoning(current, out);
  }
  consumeContent(content, out) {
    if (!this.inlineReasoning) {
      this.pushText(content, out);
      return;
    }
    if (this.inlineThinkMode === "text") {
      this.pushText(content, out);
      return;
    }
    this.inlineThinkBuffer += content;
    const trimmed = this.inlineThinkBuffer.trimStart();
    if (this.inlineThinkMode === "undecided") {
      if ("<think>".startsWith(trimmed.toLowerCase())) return;
      if (trimmed.toLowerCase().startsWith("<think>")) {
        this.inlineThinkMode = "reasoning";
        this.inlineThinkBuffer = trimmed.slice("<think>".length);
      } else {
        this.inlineThinkMode = "text";
        const text = this.inlineThinkBuffer;
        this.inlineThinkBuffer = "";
        this.pushText(text, out);
        return;
      }
    }
    const closeTag = "</think>";
    const lower = this.inlineThinkBuffer.toLowerCase();
    const closeIndex = lower.indexOf(closeTag);
    if (closeIndex >= 0) {
      const thinking = this.inlineThinkBuffer.slice(0, closeIndex);
      if (thinking) this.appendReasoning(thinking, out);
      this.closeActiveReasoning(out);
      this.inlineThinkMode = "text";
      const answer = this.inlineThinkBuffer.slice(closeIndex + closeTag.length);
      this.inlineThinkBuffer = "";
      if (answer) this.pushText(answer, out);
      return;
    }
    const keep = closeTag.length - 1;
    const emitLength = Math.max(0, this.inlineThinkBuffer.length - keep);
    if (emitLength > 0) {
      this.appendReasoning(this.inlineThinkBuffer.slice(0, emitLength), out);
      this.inlineThinkBuffer = this.inlineThinkBuffer.slice(emitLength);
    }
  }
  flushInlineThinkAtBoundary(out) {
    if (!this.inlineReasoning) return;
    if (this.inlineThinkMode === "undecided") {
      if (this.inlineThinkBuffer) this.pushText(this.inlineThinkBuffer, out);
    } else if (this.inlineThinkMode === "reasoning") {
      if (this.inlineThinkBuffer) this.appendReasoning(this.inlineThinkBuffer, out);
    }
    this.inlineThinkMode = this.inlineThinkMode === "reasoning" ? "text" : this.inlineThinkMode;
    this.inlineThinkBuffer = "";
  }
  pushText(content, out) {
    this.closeActiveReasoning(out);
    this.ensureText(out);
    this.text += content;
    out.push({
      type: "response.output_text.delta",
      item_id: this.messageItemId,
      response_id: this.responseId,
      output_index: this.messageOutputIndex,
      content_index: this.textContentIndex,
      delta: content
    });
  }
  ensureMessage(out) {
    if (this.messageStarted) return;
    this.messageStarted = true;
    this.messageOutputIndex = this.nextOutputIndex++;
    this.messageItemId = deterministicId("msg", this.responseId, this.messageOutputIndex);
    out.push({
      type: "response.output_item.added",
      response_id: this.responseId,
      output_index: this.messageOutputIndex,
      item: { id: this.messageItemId, type: "message", status: "in_progress", role: "assistant", content: [] }
    });
  }
  ensureText(out) {
    this.ensureMessage(out);
    if (this.textStarted) return;
    this.textStarted = true;
    this.textContentIndex = this.nextMessageContentIndex++;
    out.push({
      type: "response.content_part.added",
      response_id: this.responseId,
      item_id: this.messageItemId,
      output_index: this.messageOutputIndex,
      content_index: this.textContentIndex,
      part: { type: "output_text", text: "", annotations: [] }
    });
  }
  pushRefusal(refusal, out) {
    this.closeActiveReasoning(out);
    this.ensureMessage(out);
    if (!this.refusalStarted) {
      this.refusalStarted = true;
      this.refusalContentIndex = this.nextMessageContentIndex++;
      out.push({
        type: "response.content_part.added",
        response_id: this.responseId,
        item_id: this.messageItemId,
        output_index: this.messageOutputIndex,
        content_index: this.refusalContentIndex,
        part: { type: "refusal", refusal: "" }
      });
    }
    this.refusal += refusal;
    out.push({
      type: "response.refusal.delta",
      response_id: this.responseId,
      item_id: this.messageItemId,
      output_index: this.messageOutputIndex,
      content_index: this.refusalContentIndex,
      delta: refusal
    });
  }
  consumeToolDelta(raw, out) {
    if (!isPlainObject7(raw) || typeof raw.index !== "number") return;
    const index = raw.index;
    let state = this.tools.get(index);
    if (!state) {
      const outputIndex = this.nextOutputIndex++;
      state = {
        outputIndex,
        itemId: deterministicId("fc", this.responseId, index),
        callId: stringField(raw.id) || deterministicId("call", this.responseId, index),
        name: "",
        arguments: "",
        emittedArgumentsLength: 0,
        added: false,
        done: false
      };
      this.tools.set(index, state);
    }
    const callId = stringField(raw.id);
    if (callId && !state.added) state.callId = callId;
    const functionPart = isPlainObject7(raw.function) ? raw.function : {};
    const name = stringField(functionPart.name);
    if (name) state.name += name;
    const args = stringField(functionPart.arguments);
    if (args) state.arguments += args;
    this.addToolWhenReady(state, out);
    if (state.added) {
      const delta = state.arguments.slice(state.emittedArgumentsLength);
      state.emittedArgumentsLength = state.arguments.length;
      if (delta && !this.isCustomOrToolSearch(state.name)) {
        out.push({
          type: "response.function_call_arguments.delta",
          response_id: this.responseId,
          item_id: state.itemId,
          output_index: state.outputIndex,
          delta
        });
      }
    }
  }
  isCustomOrToolSearch(name) {
    const kind = this.toolContext?.lookupChatName(name)?.kind;
    return kind === "custom" || kind === "tool_search";
  }
  toolItem(state, status) {
    const spec = this.toolContext?.lookupChatName(state.name);
    if (spec?.kind === "custom") {
      return {
        id: state.itemId,
        type: "custom_tool_call",
        status,
        call_id: state.callId,
        name: spec.name,
        ...spec.namespace ? { namespace: spec.namespace } : {},
        input: status === "in_progress" ? "" : customInput(state.arguments)
      };
    }
    if (spec?.kind === "tool_search") {
      return {
        id: state.itemId,
        type: "tool_search_call",
        status,
        call_id: state.callId,
        execution: "client",
        arguments: status === "in_progress" ? {} : toolSearchArguments(state.arguments)
      };
    }
    return {
      id: state.itemId,
      type: "function_call",
      status,
      call_id: state.callId,
      name: spec?.name ?? state.name,
      ...spec?.namespace ? { namespace: spec.namespace } : {},
      arguments: status === "in_progress" ? "" : state.arguments
    };
  }
  addToolWhenReady(state, out, force = false) {
    if (state.added || !state.name || !force && !state.arguments && !this.pendingFinishReason) return;
    const spec = this.toolContext?.lookupChatName(state.name);
    if (!force && this.toolContext?.hasChatNamePrefix(state.name)) return;
    const kind = spec?.kind;
    state.itemId = deterministicId(
      kind === "custom" ? "ctc" : kind === "tool_search" ? "tsc" : "fc",
      this.responseId,
      state.outputIndex
    );
    state.added = true;
    out.push({
      type: "response.output_item.added",
      response_id: this.responseId,
      output_index: state.outputIndex,
      item: this.toolItem(state, "in_progress")
    });
  }
  closeMessage(out) {
    if (!this.messageStarted || this.messageDone || this.messageOutputIndex === null) return;
    this.messageDone = true;
    const content = this.messageContent();
    if (this.textStarted && this.textContentIndex !== null) {
      const part = content[this.textContentIndex];
      out.push({
        type: "response.output_text.done",
        response_id: this.responseId,
        item_id: this.messageItemId,
        output_index: this.messageOutputIndex,
        content_index: this.textContentIndex,
        text: this.text
      });
      out.push({
        type: "response.content_part.done",
        response_id: this.responseId,
        item_id: this.messageItemId,
        output_index: this.messageOutputIndex,
        content_index: this.textContentIndex,
        part
      });
    }
    if (this.refusalStarted && this.refusalContentIndex !== null) {
      const part = content[this.refusalContentIndex];
      out.push({
        type: "response.refusal.done",
        response_id: this.responseId,
        item_id: this.messageItemId,
        output_index: this.messageOutputIndex,
        content_index: this.refusalContentIndex,
        refusal: this.refusal
      });
      out.push({
        type: "response.content_part.done",
        response_id: this.responseId,
        item_id: this.messageItemId,
        output_index: this.messageOutputIndex,
        content_index: this.refusalContentIndex,
        part
      });
    }
    out.push({
      type: "response.output_item.done",
      response_id: this.responseId,
      output_index: this.messageOutputIndex,
      item: { id: this.messageItemId, type: "message", status: "completed", role: "assistant", content }
    });
  }
  messageContent() {
    const content = [];
    if (this.textStarted && this.textContentIndex !== null) {
      content.push({
        contentIndex: this.textContentIndex,
        part: { type: "output_text", text: this.text, annotations: this.uniqueAnnotations() }
      });
    }
    if (this.refusalStarted && this.refusalContentIndex !== null) {
      content.push({
        contentIndex: this.refusalContentIndex,
        part: { type: "refusal", refusal: this.refusal }
      });
    }
    return content.sort((a, b) => a.contentIndex - b.contentIndex).map((entry) => entry.part);
  }
  closeTools(out) {
    for (const state of [...this.tools.values()].sort((a, b) => a.outputIndex - b.outputIndex)) {
      if (state.done) continue;
      this.addToolWhenReady(state, out, true);
      state.done = true;
      const item = this.toolItem(state, "completed");
      const kind = this.toolContext?.lookupChatName(state.name)?.kind;
      if (kind === "custom") {
        const input = customInput(state.arguments);
        if (input) out.push({
          type: "response.custom_tool_call_input.delta",
          response_id: this.responseId,
          item_id: state.itemId,
          output_index: state.outputIndex,
          delta: input
        });
        out.push({
          type: "response.custom_tool_call_input.done",
          response_id: this.responseId,
          item_id: state.itemId,
          output_index: state.outputIndex,
          input
        });
      } else if (kind !== "tool_search") {
        out.push({
          type: "response.function_call_arguments.done",
          response_id: this.responseId,
          item_id: state.itemId,
          output_index: state.outputIndex,
          arguments: state.arguments
        });
      }
      out.push({
        type: "response.output_item.done",
        response_id: this.responseId,
        output_index: state.outputIndex,
        item
      });
    }
  }
  closeOpenItems(out) {
    for (const reasoning of this.reasoningItems) this.closeReasoning(reasoning, out);
    this.closeMessage(out);
    this.closeTools(out);
  }
  complete(reason, out) {
    if (this.terminal) return;
    this.closeOpenItems(out);
    this.terminal = true;
    const incomplete = reason === "length" || reason === "content_filter";
    out.push({
      type: incomplete ? "response.incomplete" : "response.completed",
      response: this.responseObject(
        incomplete ? "incomplete" : "completed",
        incomplete ? { incomplete_details: { reason: reason === "length" ? "max_output_tokens" : "content_filter" } } : {}
      )
    });
  }
  uniqueAnnotations() {
    const seen = /* @__PURE__ */ new Set();
    return this.annotations.filter((annotation) => {
      const key = `${annotation.url}\0${annotation.start_index}\0${annotation.end_index}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  responseObject(status, extra = {}) {
    const items = [];
    for (const reasoning of this.reasoningItems) {
      if (reasoning.done) {
        items.push({
          outputIndex: reasoning.outputIndex,
          item: { id: reasoning.itemId, type: "reasoning", summary: [{ type: "summary_text", text: reasoning.text }] }
        });
      }
    }
    if (this.messageDone && this.messageOutputIndex !== null) {
      items.push({
        outputIndex: this.messageOutputIndex,
        item: {
          id: this.messageItemId,
          type: "message",
          status: "completed",
          role: "assistant",
          content: this.messageContent()
        }
      });
    }
    for (const state of this.tools.values()) {
      if (state.done) items.push({ outputIndex: state.outputIndex, item: this.toolItem(state, "completed") });
    }
    const output = items.sort((a, b) => a.outputIndex - b.outputIndex).map((entry) => entry.item);
    const cachedTokens = numberField(
      this.usage?.prompt_tokens_details?.cached_tokens ?? this.usage?.input_tokens_details?.cached_tokens ?? this.usage?.prompt_cache_hit_tokens
    );
    const reportedInputTokens = this.usage?.prompt_tokens ?? this.usage?.input_tokens;
    const inputTokens = reportedInputTokens === void 0 ? numberField(this.usage?.prompt_cache_miss_tokens) + cachedTokens : numberField(reportedInputTokens);
    const outputTokens = numberField(this.usage?.completion_tokens ?? this.usage?.output_tokens);
    const usage = this.usage || this.zeroUsageOnMissing ? {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: numberField(this.usage?.total_tokens) || inputTokens + outputTokens,
      input_tokens_details: {
        cached_tokens: cachedTokens
      },
      output_tokens_details: {
        reasoning_tokens: numberField(
          this.usage?.completion_tokens_details?.reasoning_tokens ?? this.usage?.output_tokens_details?.reasoning_tokens
        )
      }
    } : void 0;
    return {
      id: this.responseId,
      object: "response",
      created_at: this.created,
      status,
      model: this.model,
      output,
      ...this.serviceTier ? { service_tier: this.serviceTier } : {},
      ...usage ? { usage } : {},
      ...extra
    };
  }
};

// packages/responses-chat-bridge/src/session-header.ts
var CONVERSATION_SESSION_HEADER = "x-opencode-session";
var CODEX_THREAD_ID_HEADER = "thread-id";
var CHAT_BRIDGE_USER_AGENT = "Cindy-CodexChatBridge/1";
var SESSION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
function headerValue(headers, name) {
  const direct = headers[name];
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower && typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}
function resolveConversationSessionHeaders(requestHeaders) {
  if (!requestHeaders) return {};
  const explicit = headerValue(requestHeaders, CONVERSATION_SESSION_HEADER);
  const candidate = explicit || headerValue(requestHeaders, CODEX_THREAD_ID_HEADER);
  if (!candidate || !SESSION_ID_PATTERN.test(candidate)) return {};
  return { [CONVERSATION_SESSION_HEADER]: candidate };
}
function withChatBridgeUserAgent(providerHeaders) {
  const hasUserAgent = Object.keys(providerHeaders).some((key) => key.toLowerCase() === "user-agent");
  return hasUserAgent ? { ...providerHeaders } : { ...providerHeaders, "user-agent": CHAT_BRIDGE_USER_AGENT };
}
function overrideHeadersCaseInsensitive(base, overrides) {
  const overridden = new Set(Object.keys(overrides).map((key) => key.toLowerCase()));
  const merged = {};
  for (const [key, value] of Object.entries(base)) {
    if (!overridden.has(key.toLowerCase())) merged[key] = value;
  }
  return { ...merged, ...overrides };
}

// packages/responses-chat-bridge/src/system-order.ts
function classifySystemOrderMessage(message) {
  const text = message.trim();
  if (/^system message must be at the beginning\.?$/i.test(text)) return "prefix";
  if (/system messages? are only supported at the beginning of the conversation/i.test(text)) return "leading";
  return null;
}
function classifySystemOrderError(status, text) {
  if (status !== 400) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  for (let depth = 0; depth < 3; depth += 1) {
    if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
    const error = body.error;
    if (typeof error !== "object" || error === null || Array.isArray(error)) return null;
    const message = error.message;
    if (typeof message !== "string") return null;
    const rejection = classifySystemOrderMessage(message);
    if (rejection) return rejection;
    try {
      body = JSON.parse(message);
    } catch {
      return null;
    }
  }
  return null;
}
function hasConsecutiveSystemPrefix(messages) {
  let prefixLength = 0;
  while (messages[prefixLength]?.role === "system") prefixLength += 1;
  return prefixLength > 1 && messages.every((message, index) => index < prefixLength || message.role !== "system" && message.role !== "developer");
}
function hasNonLeadingSystemMessage(messages) {
  const isSystem = (message) => message.role === "system" || message.role === "developer";
  const systems = messages.filter(isSystem).length;
  if (systems === 0) return false;
  const prefix = messages.findIndex((message) => !isSystem(message));
  if (prefix === -1) return systems > 1;
  return prefix > 1 || messages.slice(prefix).some(isSystem);
}
function shouldRetrySystemNormalization(rejection, messages) {
  return rejection === "prefix" ? hasConsecutiveSystemPrefix(messages) : hasNonLeadingSystemMessage(messages);
}

// packages/responses-chat-bridge/src/translate-request.ts
var TOOL_CALL_REASONING_PLACEHOLDER = "tool call";
var GOOGLE_THOUGHT_SIGNATURE_PLACEHOLDER = "skip_thought_signature_validator";
var TOOL_RESULT_MEDIA_MOVED_MARKER = "[media moved to the following user message]";
var TOOL_RESULT_MEDIA_OMITTED_MARKER = "[media omitted: the current model route does not accept this content type]";
function isPlainObject8(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function contentParts(value) {
  if (Array.isArray(value)) return value;
  return isPlainObject8(value) && typeof value.type === "string" ? [value] : null;
}
function coalesceLeadingSystemMessages(messages) {
  const systems = [];
  const rest = [];
  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") {
      if (message.content) systems.push(message.content);
      continue;
    }
    rest.push(message);
  }
  if (systems.length === 0) return messages;
  return [{ role: "system", content: systems.join("\n\n") }, ...rest];
}
function cloneToolCallExtraContent(value) {
  if (!isPlainObject8(value)) return void 0;
  const { google, ...rest } = value;
  return {
    ...rest,
    ...isPlainObject8(google) ? { google: { ...google } } : {}
  };
}
function normalizeRole(role, developerRole) {
  if (role === "system" || role === "developer") return developerRole;
  return "user";
}
function imagePart(part) {
  if (part.file_id !== void 0) {
    throw new UnsupportedResponsesFeatureError("input_image.file_id");
  }
  const imageUrl = typeof part.image_url === "string" ? part.image_url : isPlainObject8(part.image_url) && typeof part.image_url.url === "string" ? part.image_url.url : void 0;
  if (!imageUrl) return void 0;
  const detail = typeof part.detail === "string" && part.detail ? part.detail : isPlainObject8(part.image_url) && typeof part.image_url.detail === "string" ? part.image_url.detail : void 0;
  return {
    type: "image_url",
    image_url: { url: imageUrl, ...detail ? { detail } : {} }
  };
}
function filePart(part) {
  const source = isPlainObject8(part.file) ? part.file : part;
  if (source.file_id !== void 0) {
    throw new UnsupportedResponsesFeatureError("input_file.file_id");
  }
  const file = {
    ...typeof source.file_data === "string" ? { file_data: source.file_data } : {},
    ...typeof source.file_url === "string" ? { file_url: source.file_url } : {},
    ...typeof source.filename === "string" ? { filename: source.filename } : {}
  };
  return Object.keys(file).length > 0 ? { type: "file", file } : void 0;
}
function audioPart(part) {
  const source = isPlainObject8(part.input_audio) ? part.input_audio : part;
  if (typeof source.data !== "string" || typeof source.format !== "string") return void 0;
  return { type: "input_audio", input_audio: { data: source.data, format: source.format } };
}
function hasImageSource(part) {
  return part.file_id !== void 0 || typeof part.image_url === "string" && part.image_url.length > 0 || isPlainObject8(part.image_url) && typeof part.image_url.url === "string" && part.image_url.url.length > 0;
}
function isImagePartTranslatable(part, capabilities) {
  return capabilities.imageInput === "image_url" && part.file_id === void 0;
}
function hasFileSource(part) {
  const source = isPlainObject8(part.file) ? part.file : part;
  return source.file_id !== void 0 || typeof source.file_data === "string" || typeof source.file_url === "string";
}
function hasAudioSource(part) {
  const source = isPlainObject8(part.input_audio) ? part.input_audio : part;
  return typeof source.data === "string" && typeof source.format === "string";
}
function mediaPart(part, capabilities) {
  if (isResponsesImageContentPartType(part.type)) {
    if (!hasImageSource(part)) return void 0;
    if (capabilities.imageInput !== "image_url") return void 0;
    return imagePart(part);
  }
  if (part.type === "input_file" || part.type === "file") {
    if (!hasFileSource(part)) return void 0;
    if (capabilities.fileInput !== "file") return void 0;
    return filePart(part);
  }
  if (part.type === "input_audio") {
    if (!hasAudioSource(part)) return void 0;
    if (capabilities.audioInput !== "input_audio") return void 0;
    return audioPart(part);
  }
  return void 0;
}
function isEmptyAssistantMessageWithSupportedMetadata(item) {
  if (item.role !== "assistant" || item.content !== null) return false;
  if (item.type !== void 0 && item.type !== "message") return false;
  if (["id", "status", "phase"].some((fieldName) => item[fieldName] !== void 0 && typeof item[fieldName] !== "string")) return false;
  return Object.keys(item).every((fieldName) => fieldName === "type" || fieldName === "id" || fieldName === "role" || fieldName === "content" || fieldName === "status" || fieldName === "phase");
}
function messageContent(item, itemIndex, developerRole, mediaCapabilities, dropUnsupportedHistoricalImages = false) {
  if (typeof item.content === "string") return item.content;
  const rawParts = contentParts(item.content);
  if (!rawParts) {
    throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content`);
  }
  const normalizedRole = item.role === "assistant" ? "assistant" : normalizeRole(item.role, developerRole);
  let text = "";
  let hasMedia = false;
  const content = [];
  for (const rawPart of rawParts) {
    if (!isPlainObject8(rawPart) || typeof rawPart.type !== "string") {
      throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content`);
    }
    if (rawPart.type === "input_text" || rawPart.type === "output_text" || rawPart.type === "text") {
      if (typeof rawPart.text !== "string") {
        throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content.${rawPart.type}`);
      }
      text += rawPart.text;
      content.push({ type: "text", text: rawPart.text });
      continue;
    }
    if (rawPart.type === "refusal" && typeof rawPart.refusal === "string") {
      text += rawPart.refusal;
      content.push({ type: "text", text: rawPart.refusal });
      continue;
    }
    if (dropUnsupportedHistoricalImages && normalizedRole === "user" && isResponsesImageContentPartType(rawPart.type) && hasImageSource(rawPart) && !isImagePartTranslatable(rawPart, mediaCapabilities)) {
      continue;
    }
    const translatedMedia = mediaPart(rawPart, mediaCapabilities);
    if (normalizedRole !== "user" || !translatedMedia) {
      throw new UnsupportedResponsesFeatureError(`input content part '${rawPart.type}'`);
    }
    hasMedia = true;
    content.push(translatedMedia);
  }
  return hasMedia ? content : text;
}
function stringifyToolOutput(output) {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) {
    const textParts = output.map((part) => {
      if (typeof part === "string") return part;
      if (!isPlainObject8(part)) return null;
      if (typeof part.text === "string") return part.text;
      if (typeof part.input_text === "string") return part.input_text;
      if (typeof part.output_text === "string") return part.output_text;
      return null;
    });
    if (textParts.every((part) => part !== null)) return textParts.join("\n");
  }
  try {
    const serialized = JSON.stringify(output);
    return typeof serialized === "string" ? serialized : String(output ?? "");
  } catch {
    return String(output);
  }
}
function isUntranslatableMediaPart(part, capabilities) {
  if (isResponsesImageContentPartType(part.type)) {
    return hasImageSource(part) && !isImagePartTranslatable(part, capabilities);
  }
  if (part.type === "input_file" || part.type === "file") {
    return hasFileSource(part) && capabilities.fileInput !== "file";
  }
  if (part.type === "input_audio") {
    return hasAudioSource(part) && capabilities.audioInput !== "input_audio";
  }
  return false;
}
function replaceToolMedia(value, sink, mediaCapabilities) {
  if (Array.isArray(value)) {
    return value.map((part) => replaceToolMedia(part, sink, mediaCapabilities));
  }
  if (!isPlainObject8(value)) return value;
  const translated = mediaPart(value, mediaCapabilities);
  if (translated) {
    sink.media.push(translated);
    sink.substituted = true;
    return { type: "text", text: TOOL_RESULT_MEDIA_MOVED_MARKER };
  }
  if (isUntranslatableMediaPart(value, mediaCapabilities)) {
    sink.substituted = true;
    return { type: "text", text: TOOL_RESULT_MEDIA_OMITTED_MARKER };
  }
  return Object.fromEntries(
    Object.entries(value).map(
      ([key, child]) => [key, replaceToolMedia(child, sink, mediaCapabilities)]
    )
  );
}
function splitToolOutput(output, mediaCapabilities) {
  const sink = { media: [], substituted: false };
  const replaced = replaceToolMedia(output, sink, mediaCapabilities);
  return {
    content: stringifyToolOutput(sink.substituted ? replaced : output),
    media: sink.media
  };
}
function customToolArguments(input) {
  let rawInput;
  if (typeof input === "string") rawInput = input;
  else {
    try {
      rawInput = JSON.stringify(input ?? "");
    } catch {
      rawInput = String(input ?? "");
    }
  }
  return JSON.stringify({ input: rawInput });
}
function toolArguments(value) {
  if (typeof value === "string") {
    try {
      JSON.parse(value);
      return value;
    } catch {
      return JSON.stringify({ input: value });
    }
  }
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return "{}";
  }
}
function reasoningText2(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(reasoningText2).filter(Boolean).join("");
  if (!isPlainObject8(value)) return "";
  for (const key of ["reasoning_content", "content", "text", "summary"]) {
    const text = reasoningText2(value[key]);
    if (text) return text;
  }
  return "";
}
function agentMessageText(item, itemIndex) {
  const normalizedAuthor = typeof item.author === "string" ? item.author.replace(/\s*[\r\n]+\s*/g, " ").trim() : "";
  const author = normalizedAuthor || "agent";
  let body = "";
  let omittedEncryptedContent = false;
  const rawParts = contentParts(item.content);
  if (typeof item.content === "string") {
    body = item.content;
  } else if (rawParts) {
    const parts = [];
    for (const part of rawParts) {
      if (!isPlainObject8(part) || typeof part.type !== "string") {
        throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content`);
      }
      if (part.type === "encrypted_content") {
        omittedEncryptedContent = true;
        continue;
      }
      if (part.type === "input_text" || part.type === "output_text" || part.type === "text") {
        if (typeof part.text !== "string") {
          throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content.${part.type}`);
        }
        parts.push(part.text);
        continue;
      }
      throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content.${part.type}`);
    }
    body = parts.join("\n");
  } else if (item.content === null || item.content === void 0) {
    body = "";
  } else {
    throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content`);
  }
  return body.trim() ? `[collab ${author}]
${body}` : omittedEncryptedContent ? `[collab message from ${author}; encrypted payload omitted]` : `[collab message from ${author}; empty content]`;
}
function ensureToolCallCompatibility(message, opts) {
  const hasToolCalls = (message.tool_calls?.length ?? 0) > 0;
  if (hasToolCalls && opts.toolCallReasoningPlaceholder && !message.reasoning_content?.trim()) {
    message.reasoning_content = TOOL_CALL_REASONING_PLACEHOLDER;
  }
  if (!hasToolCalls || !opts.googleThoughtSignaturePlaceholder) return;
  const firstCall = message.tool_calls?.[0];
  const signature = firstCall?.extra_content?.google?.thought_signature;
  if (!firstCall || typeof signature === "string" && signature.trim()) return;
  firstCall.extra_content = {
    ...firstCall.extra_content,
    google: {
      ...firstCall.extra_content?.google,
      thought_signature: GOOGLE_THOUGHT_SIGNATURE_PLACEHOLDER
    }
  };
}
function translateInput(input, opts) {
  if (typeof input === "string") return [{ role: "user", content: input }];
  if (!Array.isArray(input)) throw new UnsupportedResponsesFeatureError("input");
  let newestNormalizedUserMessageIndex = -1;
  let newestUserMessageIndex = -1;
  for (let index = input.length - 1; index >= 0; index -= 1) {
    const item = input[index];
    if (!isPlainObject8(item)) continue;
    if (item.type === "additional_tools") continue;
    const role = item.role;
    if (typeof role !== "string") continue;
    if (role === "user") {
      newestUserMessageIndex = index;
      break;
    }
    if (newestNormalizedUserMessageIndex < 0 && role !== "assistant" && normalizeRole(role, opts.developerRole) === "user") newestNormalizedUserMessageIndex = index;
  }
  if (newestUserMessageIndex < 0) newestUserMessageIndex = newestNormalizedUserMessageIndex;
  const messages = [];
  let assistant = null;
  let pendingReasoning = "";
  let pendingToolCalls = [];
  const resolvedToolCallIds = /* @__PURE__ */ new Set();
  let deferredBarriers = [];
  let pendingMedia = [];
  let mintedCallId = 0;
  const mintCallId = (prefix) => `call_bridge_${prefix}_${++mintedCallId}`;
  const attachReasoningToLastAssistant = () => {
    const text = pendingReasoning;
    pendingReasoning = "";
    if (!text.trim()) return;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role !== "assistant") continue;
      message.reasoning_content = message.reasoning_content ? `${message.reasoning_content}${text}` : text;
      return;
    }
  };
  const flushPendingMedia = () => {
    if (pendingMedia.length === 0) return;
    messages.push({
      role: "user",
      content: [
        { type: "text", text: "Media returned by the preceding tool result:" },
        ...pendingMedia
      ]
    });
    pendingMedia = [];
  };
  const releaseDeferredBarriers = () => {
    flushPendingMedia();
    if (deferredBarriers.length === 0) return;
    messages.push(...deferredBarriers);
    deferredBarriers = [];
  };
  const closeUnresolvedToolRound = () => {
    if (pendingToolCalls.length === 0) {
      releaseDeferredBarriers();
      return;
    }
    for (const call of pendingToolCalls) {
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: `No tool result was recorded for "${call.name}"; execution status is unknown. Do not treat this as success, failure, or user-provided input.`
      });
      resolvedToolCallIds.add(call.id);
    }
    pendingToolCalls = [];
    releaseDeferredBarriers();
  };
  const flushAssistant = () => {
    if (!assistant) return;
    const reasoning = pendingReasoning;
    pendingReasoning = "";
    if (reasoning.trim()) {
      assistant.reasoning_content = assistant.reasoning_content ? `${assistant.reasoning_content}${reasoning}` : reasoning;
    }
    const hasToolCalls = (assistant.tool_calls?.length ?? 0) > 0;
    if (assistant.content == null && !hasToolCalls && !assistant.reasoning_content) {
      assistant = null;
      return;
    }
    if (assistant.content == null && !hasToolCalls && assistant.reasoning_content) assistant.content = "";
    ensureToolCallCompatibility(assistant, opts);
    messages.push(assistant);
    if (hasToolCalls) {
      for (const call of assistant.tool_calls ?? []) resolvedToolCallIds.delete(call.id);
    }
    pendingToolCalls = (assistant.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name
    }));
    assistant = null;
  };
  const pushBarrier = (message) => {
    flushAssistant();
    if (pendingReasoning) attachReasoningToLastAssistant();
    if (pendingToolCalls.length > 0) deferredBarriers.push(message);
    else {
      releaseDeferredBarriers();
      messages.push(message);
    }
  };
  const pushToolOutput = (item, output) => {
    let callId = typeof item.call_id === "string" && item.call_id ? item.call_id : typeof item.id === "string" && item.id ? item.id : "";
    const bufferedAssistantReusesCallId = callId ? assistant?.tool_calls?.some((call) => call.id === callId) === true : false;
    if (callId && resolvedToolCallIds.has(callId) && !bufferedAssistantReusesCallId) return;
    flushAssistant();
    if (callId && resolvedToolCallIds.has(callId)) return;
    let matchIndex = callId ? pendingToolCalls.findIndex((call) => call.id === callId) : -1;
    if (matchIndex < 0) {
      closeUnresolvedToolRound();
      if (!callId) callId = mintCallId("orphan");
      const fallbackName = typeof item.name === "string" && item.name ? item.name : "unknown_tool";
      const synthesizedAssistant = {
        role: "assistant",
        content: null,
        tool_calls: [{
          id: callId,
          type: "function",
          function: { name: fallbackName, arguments: "{}" }
        }]
      };
      ensureToolCallCompatibility(synthesizedAssistant, opts);
      messages.push(synthesizedAssistant);
      pendingToolCalls = [{ id: callId, name: fallbackName }];
      matchIndex = 0;
    }
    const transformed = splitToolOutput(output, opts.mediaCapabilities);
    messages.push({ role: "tool", tool_call_id: callId, content: transformed.content });
    pendingMedia.push(...transformed.media);
    pendingToolCalls.splice(matchIndex, 1);
    resolvedToolCallIds.add(callId);
    if (pendingToolCalls.length === 0) releaseDeferredBarriers();
  };
  for (let index = 0; index < input.length; index += 1) {
    const item = input[index];
    if (!isPlainObject8(item)) throw new UnsupportedResponsesFeatureError(`input[${index}]`);
    const record = item;
    if (item.type === "additional_tools") {
      if (Array.isArray(record.tools)) continue;
      throw new UnsupportedResponsesFeatureError(`input[${index}].tools`);
    }
    if ("role" in item && typeof item.role === "string") {
      if (isEmptyAssistantMessageWithSupportedMetadata(record)) continue;
      const content = messageContent(
        item,
        index,
        opts.developerRole,
        opts.mediaCapabilities,
        index < newestUserMessageIndex
      );
      if (item.role === "assistant") {
        if (typeof content !== "string") {
          throw new UnsupportedResponsesFeatureError(`input[${index}].content`);
        }
        if (!assistant && pendingToolCalls.length > 0) closeUnresolvedToolRound();
        assistant ??= { role: "assistant", content: null };
        assistant.content = `${assistant.content ?? ""}${content}`;
        if (opts.reasoningHistoryField === "reasoning_content") {
          const embeddedReasoning = reasoningText2({
            reasoning_content: record.reasoning_content,
            reasoning: record.reasoning
          });
          if (embeddedReasoning) {
            assistant.reasoning_content = `${assistant.reasoning_content ?? ""}${embeddedReasoning}`;
          }
        }
      } else {
        const role = normalizeRole(item.role, opts.developerRole);
        if (role === "user") {
          const isEmptyUser = typeof content === "string" && content.trim().length === 0 || Array.isArray(content) && content.length === 0;
          if (!isEmptyUser) pushBarrier({ role, content });
        } else {
          if (typeof content !== "string") {
            throw new UnsupportedResponsesFeatureError(`input[${index}].content`);
          }
          pushBarrier({ role, content });
        }
      }
      continue;
    }
    if (item.type === "agent_message") {
      const content = agentMessageText(record, index);
      if ((assistant?.tool_calls?.length ?? 0) > 0 || pendingToolCalls.length > 0) {
        pushBarrier({ role: "assistant", content });
      } else {
        assistant ??= { role: "assistant", content: null };
        assistant.content = assistant.content ? `${assistant.content}
${content}` : content;
        const nextItem = input[index + 1];
        if (!isPlainObject8(nextItem) || nextItem.type !== "agent_message") flushAssistant();
      }
      continue;
    }
    if (item.type === "reasoning") {
      if (opts.reasoningHistoryField === "reasoning_content") {
        pendingReasoning += reasoningText2(item);
      }
      continue;
    }
    if (item.type === "web_search_call") {
      if (record.status !== "completed" || !isPlainObject8(record.action) || typeof record.action.type !== "string" || !record.action.type.trim()) throw new UnsupportedResponsesFeatureError("input item 'web_search_call'");
      const message = {
        role: "assistant",
        content: "[completed web search]\n" + JSON.stringify(record.action)
      };
      if ((assistant?.tool_calls?.length ?? 0) > 0 || pendingToolCalls.length > 0) {
        deferredBarriers.push(message);
      } else {
        pushBarrier(message);
      }
      continue;
    }
    if (item.type === "function_call" || item.type === "custom_tool_call" || item.type === "tool_search_call") {
      if (!assistant && pendingToolCalls.length > 0) closeUnresolvedToolRound();
      const callId = typeof record.call_id === "string" && record.call_id ? record.call_id : typeof record.id === "string" && record.id ? record.id : mintCallId("missing");
      let name;
      let args;
      if (item.type === "tool_search_call") {
        name = opts.toolContext.chatNameForResponse("tool_search", void 0, "tool_search");
        args = toolArguments(record.arguments ?? {
          ...typeof record.query === "string" ? { query: record.query } : {},
          ...typeof record.limit === "number" ? { limit: record.limit } : {}
        });
      } else {
        if (typeof item.name !== "string" || !item.name) {
          throw new UnsupportedResponsesFeatureError(`input[${index}].${item.type}`);
        }
        name = opts.toolContext.chatNameForResponse(
          String(record.name),
          typeof record.namespace === "string" ? record.namespace : void 0,
          item.type === "custom_tool_call" ? "custom" : "function"
        );
        args = item.type === "custom_tool_call" ? customToolArguments(record.input) : toolArguments(record.arguments);
      }
      assistant ??= { role: "assistant", content: null, tool_calls: [] };
      assistant.tool_calls ??= [];
      const extraContent = cloneToolCallExtraContent(item.extra_content);
      assistant.tool_calls.push({
        id: callId,
        type: "function",
        function: { name, arguments: args },
        ...extraContent ? { extra_content: extraContent } : {}
      });
      continue;
    }
    if (item.type === "function_call_output" || item.type === "custom_tool_call_output" || item.type === "tool_search_output" || item.type === "tool_search_call_output") {
      const output = record.output !== void 0 ? record.output : item.type === "tool_search_output" || item.type === "tool_search_call_output" ? record.tools : void 0;
      pushToolOutput(record, output);
      continue;
    }
    throw new UnsupportedResponsesFeatureError(`input item '${String(item.type)}'`);
  }
  flushAssistant();
  if (pendingReasoning) attachReasoningToLastAssistant();
  closeUnresolvedToolRound();
  return messages;
}
function reportDroppedTools(tools, onDropped) {
  tools?.forEach((tool, index) => {
    if (typeof tool === "string") return;
    if (isPlainObject8(tool) && ["function", "custom", "namespace", "tool_search"].includes(String(tool.type))) return;
    onDropped?.(isPlainObject8(tool) ? String(tool.type) : typeof tool, index);
  });
}
function currentTurnInlineTools(input) {
  if (!Array.isArray(input)) return [];
  for (let index = input.length - 1; index >= 0; index -= 1) {
    const item = input[index];
    if (isPlainObject8(item) && item.type === "additional_tools" && Array.isArray(item.tools)) return item.tools;
  }
  return [];
}
function hasDroppedWebSearchTool(tools) {
  return (tools ?? []).some((tool) => isPlainObject8(tool) && tool.type === "web_search");
}
function hasRetainedTool(tools, kind, name, namespace, context) {
  for (const tool of tools ?? []) {
    if (typeof tool === "string") {
      if (kind === "custom" && namespace === void 0 && tool === name) return true;
      continue;
    }
    if (!isPlainObject8(tool)) continue;
    const nested = isPlainObject8(tool.function) ? tool.function : void 0;
    const toolName = typeof tool.name === "string" ? tool.name : typeof nested?.name === "string" ? nested.name : void 0;
    if (tool.type === kind && toolName === name && namespace === void 0) return true;
    if (tool.type === "namespace" && tool.name === namespace) {
      const children = Array.isArray(tool.tools) ? tool.tools : tool.children;
      if (Array.isArray(children) && children.some((child) => isPlainObject8(child) && child.type === kind && child.name === name)) return true;
    }
  }
  if (context.chatTools !== void 0) {
    const resolved = context.chatNameForToolChoice(name, namespace, kind);
    if (context.lookupChatName(resolved) !== void 0) return true;
  }
  return false;
}
function explicitlySelectsDroppedWebSearch(tools, choice, context) {
  if (!isPlainObject8(choice)) return false;
  if (choice.type === "web_search") return true;
  if (choice.type !== "function" && choice.type !== "custom") return false;
  const nestedFunction = isPlainObject8(choice.function) ? choice.function : void 0;
  const name = typeof choice.name === "string" ? choice.name : nestedFunction?.name;
  if (name !== "web_search") return false;
  const namespace = typeof choice.namespace === "string" ? choice.namespace : void 0;
  return !hasRetainedTool(tools, choice.type, name, namespace, context);
}
function translateToolChoice(choice, forceAuto, context) {
  if (choice === void 0 || choice === "auto" || choice === "none") return choice;
  if (choice === "required") return forceAuto ? "auto" : choice;
  if (!isPlainObject8(choice)) throw new UnsupportedResponsesFeatureError("tool_choice");
  if (forceAuto) return "auto";
  if ((choice.type === "function" || choice.type === "custom") && typeof choice.name === "string") {
    if ("namespace" in choice && typeof choice.namespace !== "string") {
      throw new UnsupportedResponsesFeatureError("tool_choice.namespace");
    }
    return {
      type: "function",
      function: {
        name: context.chatNameForToolChoice(
          choice.name,
          typeof choice.namespace === "string" ? choice.namespace : void 0,
          choice.type
        )
      }
    };
  }
  if (choice.type === "tool_search") {
    return {
      type: "function",
      function: { name: context.chatNameForResponse("tool_search", void 0, "tool_search") }
    };
  }
  throw new UnsupportedResponsesFeatureError("tool_choice");
}
function applyReasoning(out, input, capabilities) {
  const effort = input.reasoning?.effort;
  const field = capabilities.reasoningField ?? "none";
  if (typeof effort !== "string" || field === "none") return;
  const mapped = capabilities.reasoningEffortMap?.[effort] ?? effort;
  const mappedString = typeof mapped === "string" ? mapped : effort;
  switch (field) {
    case "reasoning_effort":
      out.reasoning_effort = mappedString;
      break;
    case "reasoning.effort":
      out.reasoning = { effort: mappedString };
      break;
    case "thinking.type":
      out.thinking = { type: mappedString };
      break;
    case "enable_thinking":
      out.enable_thinking = typeof mapped === "boolean" ? mapped : !["none", "off", "disabled", "minimal"].includes(String(mapped).toLowerCase());
      break;
    case "reasoning_split":
      out.reasoning_split = typeof mapped === "boolean" ? mapped : !["none", "off", "disabled"].includes(String(mapped).toLowerCase());
      break;
  }
}
function chatResponseFormat(value) {
  if (!isPlainObject8(value) || value.type !== "json_schema" || value.json_schema !== void 0) {
    return value;
  }
  const { type: _type, ...jsonSchema } = value;
  return { type: "json_schema", json_schema: jsonSchema };
}
function applyPassthrough(out, input, fields) {
  for (const field of fields ?? []) {
    const value = field === "response_format" ? chatResponseFormat(input.response_format ?? input.text?.format) : input[field];
    if (value !== void 0) {
      out[field] = value;
    }
  }
}
function translateResponsesRequestWithContext(input, opts = {}) {
  if (!input || typeof input.model !== "string" || input.model.length === 0) {
    throw new UnsupportedResponsesFeatureError("model");
  }
  const capabilities = opts.capabilities ?? {};
  const developerRole = capabilities.developerRole ?? "system";
  const toolContext = ChatBridgeToolContext.fromRequest(input);
  const inlineTools = currentTurnInlineTools(input.input);
  const declaredTools = [
    ...input.tools ?? [],
    ...inlineTools
  ];
  reportDroppedTools(input.tools, opts.onDroppedTool);
  if (hasDroppedWebSearchTool(declaredTools)) {
    const requiresDroppedWebSearch = explicitlySelectsDroppedWebSearch(declaredTools, input.tool_choice, toolContext) || input.tool_choice === "required" && capabilities.forceAutoToolChoice !== true && toolContext.chatTools === void 0;
    if (requiresDroppedWebSearch) {
      throw new UnsupportedResponsesFeatureError("tool_choice.web_search");
    }
  }
  const messages = translateInput(input.input, {
    developerRole,
    mediaCapabilities: capabilities,
    reasoningHistoryField: capabilities.reasoningHistoryField,
    toolCallReasoningPlaceholder: capabilities.toolCallReasoningPlaceholder === true,
    googleThoughtSignaturePlaceholder: capabilities.googleThoughtSignaturePlaceholder === true,
    toolContext
  });
  if (input.instructions) {
    const instructions = typeof input.instructions === "string" ? input.instructions : input.instructions.map((part, index) => {
      if (!isPlainObject8(part) || typeof part.type !== "string") {
        throw new UnsupportedResponsesFeatureError(`instructions[${index}]`);
      }
      if ((part.type === "input_text" || part.type === "output_text" || part.type === "text") && typeof part.text === "string") {
        return part.text;
      }
      if (part.type === "refusal" && typeof part.refusal === "string") {
        return part.refusal;
      }
      throw new UnsupportedResponsesFeatureError(`instructions[${index}].${part.type}`);
    }).join("");
    if (instructions) messages.unshift({ role: developerRole, content: instructions });
  }
  if (capabilities.systemMessagePolicy === "coalesce-leading") {
    const coalesced = coalesceLeadingSystemMessages(messages);
    messages.splice(0, messages.length, ...coalesced);
  }
  const request = {
    model: opts.model ?? input.model,
    messages,
    stream: input.stream !== false
  };
  const tools = toolContext.chatTools;
  if (tools) {
    request.tools = tools;
    const toolChoice = translateToolChoice(
      input.tool_choice,
      capabilities.forceAutoToolChoice === true,
      toolContext
    );
    if (toolChoice !== void 0) request.tool_choice = toolChoice;
    if (capabilities.parallelToolCalls !== false && typeof input.parallel_tool_calls === "boolean") {
      request.parallel_tool_calls = input.parallel_tool_calls;
    }
  }
  if (typeof input.max_output_tokens === "number") {
    switch (capabilities.maxTokensField ?? "omit") {
      case "max_tokens":
        request.max_tokens = input.max_output_tokens;
        break;
      case "max_completion_tokens":
        request.max_completion_tokens = input.max_output_tokens;
        break;
      case "omit":
        break;
    }
  }
  applyReasoning(request, input, capabilities);
  applyPassthrough(request, input, capabilities.passthroughFields);
  if (request.stream && capabilities.streamUsage === true) {
    request.stream_options = { include_usage: true };
  }
  return { request, toolContext };
}

// packages/responses-chat-bridge/src/unsupported-feature.ts
function isUnsupportedResponsesFeatureError(error) {
  if (error instanceof UnsupportedResponsesFeatureError) return true;
  return error instanceof Error && error.name === "UnsupportedResponsesFeatureError";
}
function unsupportedFeatureOf(error) {
  const feature = error.feature;
  return typeof feature === "string" && feature ? feature : void 0;
}

// packages/responses-chat-bridge/src/handler.ts
var MAX_ERROR_BODY_CHARS = 16 * 1024;
var MAX_RESPONSE_BODY_BYTES = 16 * 1024 * 1024;
var MAX_SSE_BUFFER_CHARS = 1024 * 1024;
function isPlainObject9(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function classifyUpstreamErrorBody(text) {
  if (!text.trim()) return "empty";
  try {
    JSON.parse(text);
    return "json";
  } catch {
    return "text";
  }
}
function writeJson(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
function writeSse(res, event, sequenceNumber) {
  if (!isPlainObject9(event) || typeof event.type !== "string") return;
  const payload = { ...event, sequence_number: sequenceNumber };
  res.write(`event: ${event.type}
data: ${JSON.stringify(payload)}

`);
}
function trimTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}
function joinUrl(base, path) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const queryIndex = normalizedPath.indexOf("?");
  const pathname = queryIndex === -1 ? normalizedPath : normalizedPath.slice(0, queryIndex);
  const hasEncodedPathSeparator = /%(?:2f|5c)/i.test(pathname);
  const hasDotSegment = pathname.split("/").some((segment) => {
    const normalizedDots = segment.replace(/%2e/gi, ".");
    return normalizedDots === "." || normalizedDots === "..";
  });
  if (normalizedPath.length > 2048 || normalizedPath.startsWith("//") || normalizedPath.includes("#") || normalizedPath.includes("\\") || /[^\u0021-\u007e]/.test(normalizedPath) || !/^\/[A-Za-z0-9\-._~%!$&()*+,;=:@/?]*$/.test(normalizedPath) || /%(?![0-9A-Fa-f]{2})/.test(normalizedPath) || hasEncodedPathSeparator || hasDotSegment) {
    throw new TypeError("invalid chat completions path");
  }
  const url = new URL(base);
  if (url.protocol !== "http:" && url.protocol !== "https:" || url.username || url.password) {
    throw new TypeError("invalid upstream base URL");
  }
  const pathQuery = queryIndex === -1 ? "" : normalizedPath.slice(queryIndex + 1);
  const baseQuery = url.search.slice(1);
  url.pathname = `${trimTrailingSlashes(url.pathname)}${pathname}`;
  url.search = [baseQuery, pathQuery].filter(Boolean).join("&");
  url.hash = "";
  return url.toString();
}
function responsesError(status, code, message) {
  return {
    error: {
      type: status === 401 || status === 403 ? "authentication_error" : status === 429 ? "rate_limit_error" : status >= 500 ? "server_error" : "invalid_request_error",
      code,
      message
    }
  };
}
async function readErrorText(upstream) {
  try {
    return (await upstream.text()).slice(0, MAX_ERROR_BODY_CHARS);
  } catch {
    return "";
  }
}
async function readResponseText(upstream) {
  const reader = upstream.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  const chunks = [];
  let bytesRead = 0;
  try {
    while (bytesRead < MAX_RESPONSE_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        chunks.push(decoder.decode());
        return chunks.join("");
      }
      const remaining = MAX_RESPONSE_BODY_BYTES - bytesRead;
      const bounded = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      bytesRead += bounded.byteLength;
      chunks.push(decoder.decode(bounded, { stream: true }));
      if (bounded.byteLength < value.byteLength || bytesRead >= MAX_RESPONSE_BODY_BYTES) {
        await reader.cancel();
        return chunks.join("");
      }
    }
    await reader.cancel();
    return chunks.join("");
  } catch {
    try {
      await reader.cancel();
    } catch {
    }
    return "";
  } finally {
    reader.releaseLock();
  }
}
function createResponsesChatHandler(provider, opts = {}) {
  const log = opts.logger ?? {};
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    async handle({ parsedBody, res, requestHeaders }) {
      if (!isPlainObject9(parsedBody) || typeof parsedBody.model !== "string") {
        writeJson(res, 400, responsesError(400, "invalid_request", "invalid Responses request body"));
        return;
      }
      const request = parsedBody;
      const realModel = provider.rewriteModel?.(request.model) ?? request.model;
      const compatibilityRoute = { harness: "codex", protocol: "openai-chat", upstreamBase: provider.upstreamBase, model: realModel };
      let translated;
      try {
        translated = translateResponsesRequestWithContext(request, {
          model: realModel,
          capabilities: chatCompatibilityCapabilities(compatibilityRoute, provider.capabilities),
          onDroppedTool: (type, index) => {
            if (type === "web_search") {
              log.warn?.("responses-chat bridge dropped unsupported built-in tool", {
                model: request.model,
                tool: type,
                index,
                action: "continue_without_tool"
              });
              return;
            }
            log.warn?.("responses-chat bridge dropped non-function tool", { type, index });
          }
        });
      } catch (error) {
        if (isUnsupportedResponsesFeatureError(error)) {
          log.warn?.("responses-chat bridge rejected unsupported feature", {
            model: request.model,
            feature: unsupportedFeatureOf(error)
          });
          writeJson(res, 400, responsesError(400, "unsupported_feature", error.message));
          return;
        }
        throw error;
      }
      const { request: chatRequest, toolContext } = translated;
      let upstreamUrl;
      try {
        upstreamUrl = joinUrl(
          provider.upstreamBase,
          provider.chatCompletionsPath ?? "/chat/completions"
        );
      } catch (error) {
        log.error?.("responses-chat bridge invalid upstream configuration", {
          model: request.model,
          error: error instanceof Error ? error.message : String(error)
        });
        writeJson(
          res,
          502,
          responsesError(502, "invalid_upstream_config", "provider upstream configuration is invalid")
        );
        return;
      }
      let providerHeaders;
      try {
        providerHeaders = await provider.buildHeaders();
      } catch (error) {
        log.error?.("responses-chat bridge auth unavailable", {
          model: request.model,
          error: error instanceof Error ? error.message : String(error)
        });
        writeJson(res, 502, responsesError(502, "authentication_unavailable", "provider authentication is unavailable"));
        return;
      }
      const abort = new AbortController();
      const abortUpstream = () => abort.abort();
      res.once("close", abortUpstream);
      let upstream;
      let upstreamErrorText;
      try {
        const sessionHeaders = resolveConversationSessionHeaders(requestHeaders);
        const send = () => fetchImpl(upstreamUrl, {
          method: "POST",
          headers: {
            ...overrideHeadersCaseInsensitive(withChatBridgeUserAgent(providerHeaders), sessionHeaders),
            "content-type": "application/json",
            accept: "text/event-stream"
          },
          body: JSON.stringify(normalizeProviderRequest(chatRequest, compatibilityRoute, { reasoningEffortAlreadyMapped: provider.capabilities?.reasoningEffortMap !== void 0 })),
          signal: abort.signal
        });
        upstream = await send();
        if (!upstream.ok) {
          upstreamErrorText = await readErrorText(upstream);
          const systemOrderRejection = classifySystemOrderError(upstream.status, upstreamErrorText);
          if (provider.capabilities?.systemMessagePolicy === void 0 && provider.capabilities?.developerRole !== "developer" && systemOrderRejection !== null && !abort.signal.aborted && shouldRetrySystemNormalization(systemOrderRejection, chatRequest.messages)) {
            const coalesced = coalesceLeadingSystemMessages(chatRequest.messages);
            if (coalesced !== chatRequest.messages) {
              chatRequest.messages = coalesced;
              upstream = await send();
              upstreamErrorText = upstream.ok ? void 0 : await readErrorText(upstream);
            }
          }
        }
        if (abort.signal.aborted) {
          res.off("close", abortUpstream);
          void upstream.body?.cancel().catch(() => {
          });
          return;
        }
      } catch (error) {
        res.off("close", abortUpstream);
        if (abort.signal.aborted) return;
        log.warn?.("responses-chat bridge upstream unreachable", {
          model: request.model,
          error: error instanceof Error ? error.message : String(error)
        });
        writeJson(res, 502, responsesError(502, "upstream_unreachable", "provider upstream is unreachable"));
        return;
      }
      const reportUpstreamError = async (status, body) => {
        if (!provider.onUpstreamError) return;
        try {
          await provider.onUpstreamError({ status, body, requestHeaders: providerHeaders });
        } catch (error) {
          log.warn?.("responses-chat bridge onUpstreamError failed", {
            model: request.model,
            status,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      };
      if (!upstream.ok || !upstream.body) {
        const text = upstreamErrorText ?? await readErrorText(upstream);
        log.warn?.("responses-chat bridge upstream error", {
          model: request.model,
          status: upstream.status,
          errorKind: classifyUpstreamErrorBody(text)
        });
        await reportUpstreamError(upstream.status, text);
        res.off("close", abortUpstream);
        writeJson(
          res,
          upstream.status,
          responsesError(upstream.status, "upstream_error", text || `provider returned HTTP ${upstream.status}`)
        );
        return;
      }
      const contentType = upstream.headers.get("content-type")?.toLowerCase() ?? "";
      if (!contentType.startsWith("text/event-stream")) {
        const text = await readResponseText(upstream);
        let jsonBody;
        try {
          jsonBody = JSON.parse(text);
        } catch {
          jsonBody = void 0;
        }
        if (isPlainObject9(jsonBody) && Array.isArray(jsonBody.choices)) {
          const translator2 = new ChatSseTranslator(request.model, {
            toolContext,
            zeroUsageOnMissing: provider.capabilities?.zeroUsageOnMissing,
            inlineReasoning: provider.capabilities?.inlineReasoning
          });
          const events = [
            ...translator2.push(jsonBody),
            ...translator2.finish()
          ];
          const terminal = [...events].reverse().find((event) => isPlainObject9(event) && (event.type === "response.completed" || event.type === "response.incomplete" || event.type === "response.failed") && isPlainObject9(event.response));
          if (request.stream !== false) {
            res.writeHead(200, {
              "content-type": "text/event-stream; charset=utf-8",
              "cache-control": "no-cache",
              connection: "keep-alive"
            });
            let sequenceNumber = 0;
            for (const event of events) writeSse(res, event, sequenceNumber++);
            res.end();
            res.off("close", abortUpstream);
            return;
          }
          res.off("close", abortUpstream);
          writeJson(res, 200, terminal && isPlainObject9(terminal.response) ? terminal.response : responsesError(502, "invalid_upstream_response", "provider response could not be translated"));
          return;
        }
        log.warn?.("responses-chat bridge upstream returned non-SSE response", {
          model: request.model,
          status: upstream.status,
          contentType: contentType || "missing"
        });
        res.off("close", abortUpstream);
        writeJson(
          res,
          502,
          responsesError(502, "invalid_upstream_response", text || "provider did not return a streaming SSE response")
        );
        return;
      }
      if (request.stream !== false) {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive"
        });
      }
      const translator = new ChatSseTranslator(request.model, {
        toolContext,
        zeroUsageOnMissing: provider.capabilities?.zeroUsageOnMissing,
        inlineReasoning: provider.capabilities?.inlineReasoning
      });
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamFailed = false;
      let seq = 0;
      let terminalEvent;
      const emit = (output) => {
        if (request.stream === false) {
          if (isPlainObject9(output) && (output.type === "response.completed" || output.type === "response.incomplete" || output.type === "response.failed") && isPlainObject9(output.response)) {
            terminalEvent = output;
          }
          return;
        }
        writeSse(res, output, seq++);
      };
      const parseDataPayload = (payload) => {
        if (!payload) return false;
        if (payload === "[DONE]") {
          // Studio: [DONE] ends this response. Do not turn a later socket
          // reset into a failed turn or wait for a keep-alive proxy to close.
          translator.markTerminal();
          return true;
        }
        let event;
        try {
          event = JSON.parse(payload);
        } catch {
          throw new Error("upstream SSE data frame is malformed");
        }
        const streamedError = isPlainObject9(event) && isPlainObject9(event.error) ? event.error : null;
        if (streamedError) {
          const message = typeof streamedError.message === "string" ? streamedError.message : "provider returned an error event";
          void reportUpstreamError(
            typeof streamedError.status === "number" ? streamedError.status : 502,
            JSON.stringify(streamedError).slice(0, MAX_ERROR_BODY_CHARS)
          );
          for (const output of translator.fail(message)) emit(output);
          return true;
        }
        for (const output of translator.push(event)) emit(output);
        return false;
      };
      let stopReading = false;
      try {
        readLoop: for (; ; ) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let start = 0;
          let newline;
          while ((newline = buffer.indexOf("\n", start)) >= 0) {
            const line = buffer.slice(start, newline).replace(/\r$/, "");
            start = newline + 1;
            if (!line.startsWith("data:")) continue;
            if (parseDataPayload(line.slice(5).trim())) {
              stopReading = true;
              break readLoop;
            }
          }
          if (start > 0) buffer = buffer.slice(start);
          if (buffer.length > MAX_SSE_BUFFER_CHARS) {
            throw new Error("upstream SSE line exceeds 1 MiB");
          }
        }
        if (stopReading) {
          try {
            reader.cancel().catch(() => {
            });
          } catch {
          }
        } else {
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const line of buffer.split(/\r?\n/)) {
              if (!line.startsWith("data:")) continue;
              if (parseDataPayload(line.slice(5).trim())) break;
            }
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          streamFailed = true;
          const message = error instanceof Error ? error.message : String(error);
          log.warn?.("responses-chat bridge stream failed", { model: request.model, error: message });
          for (const output of translator.fail(message)) emit(output);
        }
      } finally {
        res.off("close", abortUpstream);
        if (!streamFailed && !abort.signal.aborted) {
          for (const output of translator.finish(true)) emit(output);
        }
        if (request.stream === false) {
          writeJson(res, 200, terminalEvent && isPlainObject9(terminalEvent.response) ? terminalEvent.response : responsesError(502, "invalid_upstream_response", "provider response could not be translated"));
        } else {
          res.end();
        }
      }
    }
  };
}
export {
  createResponsesChatHandler
};
