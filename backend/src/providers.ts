import { Clock, Context, Effect, Layer, Option } from "effect";
import { PROBE_TIMEOUT_MS } from "../../src/lib/provider-probes";
import {
  DIRECTORY_URL,
  FALLBACK_DOMAINS,
  PROVIDERS_FILE_URL,
  PROVIDER_TIERS,
  buildEmbedUrl,
  parseActiveDomains,
  parseProvidersFile,
} from "../../src/lib/providers";
import type { Provider, ProviderSpec, ProvidersFile } from "../../src/lib/providers";
import type { ContentType } from "../../src/lib/types";
import { Cache } from "./cache";
import { Http, HttpError } from "./http";
import type { HttpShape } from "./http";
import { ProviderList } from "./provider-list";

// The provider facts (hosts, URL shapes, tiers, directory parsers) live in
// src/lib/providers, because the refresh script needs them without Effect.
// This module adds the layer that talks HTTP through the Effect runtime.
export interface Stream {
  readonly url: string;
  readonly provider: string;
}

// A fresh refresh file answers alone. Older than this, the file still serves
// when the directory is down, but a live directory wins.
const PROVIDERS_TTL_MS = 60 * 60 * 1000;
export const PROVIDERS_STALE_MS = 48 * 60 * 60 * 1000;
// A chosen provider is remembered briefly, so "Get another stream link" moves on.
const STREAM_TTL_MS = 5 * 60 * 1000;

const LOAD_TIMEOUT_MS = 5000;

// One slow tier must not stall the lookup: each tier gets 2s, the whole
// selectStream 5s. Effect.timeout owns every deadline; no AbortSignal.timeout.
export const TIER_TIMEOUT_MS = 2000;
export const SELECT_TIMEOUT_MS = 5000;

// A stored VidSrc domain carries no shape: the default /embed one is the rule
// for that list, so this constructor takes no template to lose.
const defaultAt = (baseUrl: string): Provider => ({
  name: new URL(baseUrl).host,
  baseUrl,
  // VidSrc answers 403 to Worker egress; the user's browser can still load it.
  allowForbidden: true,
});

// A listed mirror keeps its provider's own shape and alive check.
const mirrorAt =
  (template: Provider) =>
  (baseUrl: string): Provider => ({
    ...template,
    name: new URL(baseUrl).host,
    baseUrl,
  });

const toProviders = (baseUrls: ReadonlyArray<string>): Array<Provider> => baseUrls.map(defaultAt);

const withTimeout = <A, E, R>(url: string, duration: number, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.timeoutOrElse({ duration, orElse: () => Effect.fail(new HttpError({ url })) }),
  );

const fetchParsed = (http: HttpShape, url: string, parse: (html: string) => Array<string>) =>
  withTimeout(url, LOAD_TIMEOUT_MS, http.getText(url)).pipe(
    Effect.map(parse),
    Effect.orElseSucceed((): Array<string> => []),
  );

const fetchDirectoryDomains = (http: HttpShape) =>
  fetchParsed(http, DIRECTORY_URL, parseActiveDomains);

const loadProvidersFile = (http: HttpShape) =>
  withTimeout(PROVIDERS_FILE_URL, LOAD_TIMEOUT_MS, http.getText(PROVIDERS_FILE_URL)).pipe(
    Effect.map((text): Option.Option<ProvidersFile> => {
      try {
        return parseProvidersFile(JSON.parse(text) as unknown);
      } catch {
        return Option.none();
      }
    }),
    Effect.orElseSucceed(() => Option.none<ProvidersFile>()),
  );

const probe = (http: HttpShape, provider: Provider, type: ContentType, id: string) => {
  const url = buildEmbedUrl(provider, type, id);
  const { alive, allowForbidden } = provider;
  // A host with no body check is alive on a 2xx alone, so read the status and
  // drop the body. VidSrc player pages run to tens of KB and can take seconds;
  // reading them would lose the tier race to smaller pages.
  const check =
    alive === undefined
      ? http.getOk(url)
      : http.getText(url).pipe(
          // A 2xx is not proof of a title: some hosts answer a not-found page with 200.
          Effect.filterOrFail(alive, () => new HttpError({ url })),
        );
  const reachable = allowForbidden
    ? check.pipe(
        // A 403 from VidSrc is a Worker-egress block, not a dead link.
        Effect.catchTag("HttpError", (error) =>
          error.status === 403 ? Effect.void : Effect.fail(error),
        ),
      )
    : check;
  return withTimeout(url, PROBE_TIMEOUT_MS, reachable).pipe(
    Effect.as({ url, provider: provider.name }),
  );
};

export interface SelectStreamArgs {
  readonly type: ContentType;
  readonly id: string;
  readonly exclude?: string;
  readonly prefer?: string;
}

export interface ProvidersShape {
  readonly selectStream: (args: SelectStreamArgs) => Effect.Effect<Option.Option<Stream>>;
}

// Cache holds strings, so a domain list travels newline-joined (URLs never
// contain a newline).
// v2 drops a list cached before the committed-file fallback.
const DOMAINS_KEY = "providers:domains:v2";
const mirrorKey = (template: Provider) => `providers:mirror:${template.name}`;
const streamKey = (type: ContentType, id: string) => `providers:stream:${type}:${id}`;

export class Providers extends Context.Service<Providers, ProvidersShape>()(
  "watch/backend/Providers",
) {
  static readonly layer: Layer.Layer<Providers, never, Http | Cache | ProviderList> = Layer.effect(
    Providers,
    Effect.gen(function* () {
      const http = yield* Http;
      const cache = yield* Cache;
      const providerList = yield* ProviderList;

      // A directory replaces its template's single host with the live mirrors.
      // A down page falls back to the template's own host, so nothing is lost.
      const loadMirrors = Effect.fnUntraced(function* (
        template: Provider,
        directory: NonNullable<ProviderSpec["directory"]>,
      ) {
        const at = mirrorAt(template);
        const key = mirrorKey(template);
        const cached = yield* cache.get(key);
        if (Option.isSome(cached)) {
          return cached.value.split("\n").map(at);
        }
        const live = yield* fetchParsed(http, directory.url, directory.parse).pipe(
          Effect.map((origins) =>
            origins.filter((origin) => origin !== new URL(directory.url).origin),
          ),
        );
        // Cache the fallback too, so a down page costs one fetch, not one per lookup.
        const origins = live.length ? live : [template.baseUrl];
        yield* cache.set(key, origins.join("\n"), PROVIDERS_TTL_MS);
        return origins.map(at);
      });

      const loadTier = (tier: ReadonlyArray<ProviderSpec>) =>
        Effect.forEach(tier, (spec) =>
          spec.directory === undefined
            ? Effect.succeed([spec.provider])
            : loadMirrors(spec.provider, spec.directory),
        ).pipe(Effect.map((lists) => lists.flat()));

      const loadProviders = Effect.fnUntraced(function* () {
        const cached = yield* cache.get(DOMAINS_KEY);
        if (Option.isSome(cached)) {
          return toProviders(cached.value.split("\n"));
        }

        // Shared storage first; the live directory fills when the stored
        // list is stale or missing.
        const stored = yield* providerList.load;
        if (Option.isSome(stored)) {
          const bases = stored.value.providers.map((entry) => entry.baseUrl);
          const updatedAt = Date.parse(stored.value.updatedAt);
          // An unparseable timestamp is stale, not fresh.
          const age = (yield* Clock.currentTimeMillis) - updatedAt;
          if (!Number.isNaN(age) && age <= PROVIDERS_STALE_MS) {
            yield* cache.set(DOMAINS_KEY, bases.join("\n"), PROVIDERS_TTL_MS);
            return toProviders(bases);
          }
        }

        // The committed file is refreshed from the directory by a GitHub
        // Action, which is not on Worker egress.
        const file = yield* loadProvidersFile(http);
        if (Option.isSome(file)) {
          const bases = file.value.providers.map((entry) => entry.baseUrl);
          const updatedAt = Date.parse(file.value.updatedAt);
          const age = (yield* Clock.currentTimeMillis) - updatedAt;
          if (!Number.isNaN(age) && age <= PROVIDERS_STALE_MS) {
            yield* cache.set(DOMAINS_KEY, bases.join("\n"), PROVIDERS_TTL_MS);
            return toProviders(bases);
          }
        }

        const live = yield* fetchDirectoryDomains(http);
        if (live.length) {
          yield* cache.set(DOMAINS_KEY, live.join("\n"), PROVIDERS_TTL_MS);
          return toProviders(live);
        }

        // The directory answers 403 to Worker egress. Use the last file, then
        // the seed mirrors, so VidSrc stays primary; the probe vets each host.
        return toProviders(
          Option.isSome(file)
            ? file.value.providers.map((entry) => entry.baseUrl)
            : FALLBACK_DOMAINS,
        );
      });

      const selectStream = Effect.fnUntraced(function* (args: SelectStreamArgs) {
        const key = streamKey(args.type, args.id);
        // The whole lookup, directory loads included, answers within 5s.
        return yield* Effect.gen(function* () {
          const providers = yield* loadProviders();
          const staticTiers = yield* Effect.forEach(PROVIDER_TIERS, loadTier);
          const tiers: ReadonlyArray<ReadonlyArray<Provider>> = [providers, ...staticTiers];
          // A retry leaves a whole directory: another mirror of the same host is
          // not another stream. A static tier keeps its siblings.
          const directoryTiers = new Set<ReadonlyArray<Provider>>([
            providers,
            ...staticTiers.filter((_, index) =>
              PROVIDER_TIERS[index]?.some((spec) => spec.directory !== undefined),
            ),
          ]);
          const cachedName = yield* cache.get(key);
          // A repeat lookup probes its remembered provider first; a fresh
          // lookup with a prefer hint probes that host first instead. The
          // first probe keeps the tier timeout, so a dead hint costs one
          // tier wait before the normal tiers run.
          const remembered = Option.isSome(cachedName) ? cachedName.value : args.prefer;
          const known = tiers.flat();
          const first =
            remembered === undefined
              ? undefined
              : known.find((provider) => provider.name === remembered);
          const order = (first === undefined ? tiers : [[first], ...tiers]).filter(
            (tier) =>
              args.exclude === undefined ||
              !(
                directoryTiers.has(tier) && tier.some((provider) => provider.name === args.exclude)
              ),
          );

          // The directory fleet is the primary provider. A fallback that wins
          // after it fails is a signal worth logging, not a silent success.
          let primaryMissed = false;
          for (const tier of order) {
            const candidates = tier.filter((provider) => provider.name !== args.exclude);
            if (!candidates.length) {
              continue;
            }
            // raceAll interrupts the losers, and the fetch layer forwards that
            // to the wire via the tryPromise AbortSignal. A tier that answers
            // nothing in 2s loses to the next tier.
            const winner = yield* Effect.raceAll(
              candidates.map((provider) => probe(http, provider, args.type, args.id)),
            ).pipe((race) => withTimeout("tier", TIER_TIMEOUT_MS, race), Effect.option);
            if (Option.isSome(winner)) {
              if (primaryMissed) {
                yield* Effect.logWarning("vidsrc fleet answered nothing; using a fallback", {
                  provider: winner.value.provider,
                });
              }
              yield* cache.set(key, winner.value.provider, STREAM_TTL_MS);
              return winner;
            }
            if (tier === providers) {
              primaryMissed = true;
            }
          }
          yield* Effect.logWarning("no provider answered", { type: args.type, id: args.id });
          return Option.none<Stream>();
        }).pipe(
          (run) => withTimeout(key, SELECT_TIMEOUT_MS, run),
          Effect.option,
          Effect.map(Option.flatten),
        );
      });

      return Providers.of({ selectStream });
    }),
  );
}
