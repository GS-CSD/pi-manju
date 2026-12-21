import type { LookupAddress } from "node:dns";
import type { ClientRequest, IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";

export type PinnedProviderLookup = (
  hostname: string,
  options: { all: true; verbatim: true }
) => Promise<LookupAddress[]>;

export type PinnedProviderRequest = (
  url: URL,
  options: RequestOptions,
  onResponse: (response: IncomingMessage) => void
) => ClientRequest;

export type PinnedProviderFetchDependencies = {
  publicMedia?: boolean;
  connectTimeoutMs?: number;
  lookupImpl?: PinnedProviderLookup;
  requestImpl?: PinnedProviderRequest;
};

export declare function createPinnedProviderFetch(
  dependencies?: PinnedProviderFetchDependencies
): typeof fetch;
